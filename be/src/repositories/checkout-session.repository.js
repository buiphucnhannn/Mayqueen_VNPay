import { CheckoutSession } from "../models/checkout-session.model.js";
import { BaseRepository } from "./base.repository.js";

/**
 * Phiên thanh toán VNPay. Mọi lần ghi kết quả giao dịch đều NGUYÊN TỬ + có điều kiện trạng thái → IPN gửi lại
 * nhiều lần, chạy song song với trang kết quả / job đối soát cũng không ghi sai, không tạo 2 đơn.
 */
class CheckoutSessionRepository extends BaseRepository {
  constructor() {
    super(CheckoutSession);
  }

  /** withUrl: kèm link VNPay đã ký của các lần thanh toán (trường ẩn) */
  findByCode(code, { withUrl = false } = {}) {
    const q = this.model.findOne({ code });
    return (withUrl ? q.select("+vnpay.attempts.url") : q).lean();
  }

  findByIdempotencyKey(idempotencyKey) {
    return this.model.findOne({ idempotencyKey }).select("+vnpay.attempts.url").lean();
  }

  findByTxnRef(txnRef) {
    return this.model.findOne({ "vnpay.attempts.txnRef": txnRef }).lean();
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
  pushVnpayAttempt(id, attempt, attemptsCount) {
    return this.model
      .findOneAndUpdate(
        {
          _id: id,
          status: "open",
          paymentStatus: { $ne: "paid" },
          "vnpay.attempts": { $size: attemptsCount },
        },
        {
          $set: {
            paymentStatus: "pending",
            "vnpay.txnRef": attempt.txnRef,
            "vnpay.expireAt": attempt.expireAt,
          },
          $push: { "vnpay.attempts": attempt },
        },
        { returnDocument: "after", runValidators: true },
      )
      .select("+vnpay.attempts.url")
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
        { _id: session._id, paymentStatus: { $ne: "paid" }, "vnpay.attempts.txnRef": txnRef },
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

  /** Phiên ĐÃ trả tiền nhưng VNPay báo thêm 1 giao dịch thành công khác (khách trả 2 lần) → lưu lại để hoàn tiền */
  recordExtraPayment(session, txnRef, fields, { source, note }) {
    return this.model
      .findOneAndUpdate(
        {
          _id: session._id,
          "vnpay.attempts": { $elemMatch: { txnRef, status: { $ne: "paid" } } },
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
    const attempts = session.vnpay?.attempts ?? [];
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
            "vnpay.attempts": { ...attemptPending, $size: attempts.length },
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
        { _id: session._id, "vnpay.attempts": attemptPending },
        { $set: attemptSet(status, fields) },
        opts,
      )
      .lean();
  }

  /** Phiên đang "chờ thanh toán" mà link đã hết hạn quá graceMs → hỏi VNPay để chốt */
  findStalePending(now, graceMs, limit = 50) {
    return this.model
      .find({
        paymentStatus: "pending",
        "vnpay.expireAt": { $lt: new Date(now.getTime() - graceMs) },
      })
      .sort({ "vnpay.expireAt": 1 })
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
  const set = { "vnpay.attempts.$[a].status": status };
  for (const key of [
    "responseCode",
    "transactionStatus",
    "transactionNo",
    "bankCode",
    "bankTranNo",
    "cardType",
  ])
    if (f[key]) set[`vnpay.attempts.$[a].${key}`] = f[key];
  if (f.payDate) set["vnpay.attempts.$[a].payDate"] = f.payDate;
  return set;
}

export const checkoutSessionRepository = new CheckoutSessionRepository();
