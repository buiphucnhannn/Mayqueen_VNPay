import { CheckoutSession } from "../models/checkout-session.model.js";
import { BaseRepository } from "./base.repository.js";

/**
 * Phiên thanh toán online (VNPay / MoMo / VietQR). Mọi lần ghi kết quả giao dịch đều NGUYÊN TỬ + có điều kiện trạng thái → IPN gửi lại
 * nhiều lần, chạy song song với trang kết quả / job đối soát cũng không ghi sai, không tạo 2 đơn.
 */
class CheckoutSessionRepository extends BaseRepository {
  constructor() {
    super(CheckoutSession);
  }

  /** withUrl: kèm link thanh toán đã ký của các lần thanh toán (trường ẩn) */
  findByCode(code, { withUrl = false } = {}) {
    const q = this.model.findOne({ code });
    return (withUrl ? q.select("+gateway.attempts.url") : q).lean();
  }

  findByIdempotencyKey(idempotencyKey) {
    return this.model.findOne({ idempotencyKey }).select("+gateway.attempts.url").lean();
  }

  findByTxnRef(txnRef) {
    return this.model.findOne({ "gateway.attempts.txnRef": txnRef }).lean();
  }

  codeExists(code) {
    return this.model.exists({ code });
  }

  /** Phiên không còn dùng (bị thay thế / quá hạn) → bỏ mã chống trùng để khách đặt lại tạo được phiên mới */
  releaseIdempotencyKey(id) {
    return this.model.updateOne(
      { _id: id, paymentStatus: { $ne: "paid" } },
      { $unset: { idempotencyKey: 1 } },
    );
  }

  /**
   * Thêm 1 lần thanh toán (khách "Thanh toán lại"). Chỉ khi phiên còn mở, chưa trả tiền và CHƯA có ai thêm lần
   * khác chen giữa (số lần đúng như lúc đọc) → bấm 2 tab cùng lúc không tạo 2 mã giao dịch trùng số thứ tự.
   */
  pushAttempt(id, attempt, attemptsCount) {
    return this.model
      .findOneAndUpdate(
        {
          _id: id,
          status: "open",
          paymentStatus: { $ne: "paid" },
          "gateway.attempts": { $size: attemptsCount },
        },
        {
          $set: {
            paymentStatus: "pending",
            "gateway.txnRef": attempt.txnRef,
            "gateway.expireAt": attempt.expireAt,
          },
          $push: { "gateway.attempts": attempt },
        },
        { returnDocument: "after", runValidators: true },
      )
      .select("+gateway.attempts.url")
      .lean();
  }

  /**
   * Ghi nhận ĐÃ THANH TOÁN (nguyên tử: chỉ khi phiên chưa "paid"). Phiên đã bị thay thế mà tiền vẫn về (khách trả
   * ở tab cũ) → vẫn ghi nhận: khách đã trả tiền thì phải có đơn. Trả phiên sau khi ghi, hoặc null nếu đã ghi rồi.
   */
  markPaid(session, txnRef, fields, { source, note }) {
    const now = new Date();
    return this.model
      .findOneAndUpdate(
        { _id: session._id, paymentStatus: { $ne: "paid" }, "gateway.attempts.txnRef": txnRef },
        {
          $set: {
            paymentStatus: "paid",
            paidAt: fields.payDate ?? now,
            status: "completed",
            ...attemptSet("paid", fields),
          },
          $push: { paymentHistory: { status: "paid", at: now, source, txnRef, note } },
        },
        { arrayFilters: [{ "a.txnRef": txnRef }], returnDocument: "after", runValidators: true },
      )
      .lean();
  }

  /** Phiên ĐÃ trả tiền nhưng cổng báo thêm 1 giao dịch thành công khác (khách trả 2 lần) → lưu lại để hoàn tiền */
  recordExtraPayment(session, txnRef, fields, { source, note }) {
    return this.model
      .findOneAndUpdate(
        {
          _id: session._id,
          "gateway.attempts": { $elemMatch: { txnRef, status: { $ne: "paid" } } },
        },
        {
          $set: attemptSet("paid", fields),
          $push: { paymentHistory: { status: "paid", at: new Date(), source, txnRef, note } },
        },
        { arrayFilters: [{ "a.txnRef": txnRef }], returnDocument: "after", runValidators: true },
      )
      .lean();
  }

  /**
   * Lần thanh toán thất bại / hết hạn. Là lần MỚI NHẤT (số lần không đổi từ lúc đọc) → đổi luôn trạng thái tiền
   * của phiên; lần cũ hơn (khách đã bấm thanh toán lại) → chỉ cập nhật lần đó.
   */
  async markAttemptUnpaid(session, txnRef, status, fields, { source, note }) {
    const attempts = session.gateway?.attempts ?? [];
    const isLatest = attempts.at(-1)?.txnRef === txnRef;
    const opts = {
      arrayFilters: [{ "a.txnRef": txnRef }],
      returnDocument: "after",
      runValidators: true,
    };
    const attemptPending = { $elemMatch: { txnRef, status: "pending" } };
    if (isLatest) {
      const updated = await this.model
        .findOneAndUpdate(
          {
            _id: session._id,
            paymentStatus: "pending",
            "gateway.attempts": { ...attemptPending, $size: attempts.length },
          },
          {
            $set: { paymentStatus: status, ...attemptSet(status, fields) },
            $push: { paymentHistory: { status, at: new Date(), source, txnRef, note } },
          },
          opts,
        )
        .lean();
      if (updated) return updated;
    }
    return this.model
      .findOneAndUpdate(
        { _id: session._id, "gateway.attempts": attemptPending },
        { $set: attemptSet(status, fields) },
        opts,
      )
      .lean();
  }

  /**
   * Phiên có ÍT NHẤT 1 lần thanh toán còn "chờ" mà link đã hết hạn quá graceMs (kể cả lần cũ khi khách đã bấm thanh
   * toán lại, kể cả phiên đã trả / bị thay thế — khách có thể trả ở link cũ) → hỏi cổng để chốt
   */
  findStalePending(now, graceMs, limit = 50) {
    return this.model
      .find({
        "gateway.attempts": {
          $elemMatch: { status: "pending", expireAt: { $lt: new Date(now.getTime() - graceMs) } },
        },
      })
      .sort({ updatedAt: 1 })
      .limit(limit)
      .lean();
  }

  /** Phiên đã trả tiền gần đây (job kiểm tra đã có đơn chưa — tự chữa khi tạo đơn lỗi sau lúc ghi nhận tiền) */
  findPaidSince(since, limit = 200) {
    return this.model
      .find({ paymentStatus: "paid", paidAt: { $gte: since } })
      .limit(limit)
      .lean();
  }

  /** Khách đặt lại (đổi giỏ / thông tin / sang COD) → bỏ phiên cũ chưa trả tiền của chính khách (cùng SĐT) */
  replace(code, phone) {
    return this.model.updateOne(
      { code, "customer.phone": phone, status: "open", paymentStatus: { $ne: "paid" } },
      { $set: { status: "replaced" }, $unset: { idempotencyKey: 1 } },
    );
  }
}

/** $set các trường của 1 lần thanh toán (dùng với arrayFilters "a") */
function attemptSet(status, f = {}) {
  const set = { "gateway.attempts.$[a].status": status };
  for (const key of [
    "responseCode",
    "transactionStatus",
    "transactionNo",
    "bankCode",
    "bankTranNo",
    "cardType",
  ])
    if (f[key]) set[`gateway.attempts.$[a].${key}`] = f[key];
  if (f.payDate) set["gateway.attempts.$[a].payDate"] = f.payDate;
  return set;
}

export const checkoutSessionRepository = new CheckoutSessionRepository();
