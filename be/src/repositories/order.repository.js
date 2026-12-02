import { Order } from "../models/order.model.js";
import { BaseRepository } from "./base.repository.js";

/** Đơn VNPay còn chờ khách trả tiền (chưa trả / đang chờ / lỗi / hết hạn) và chưa hủy */
export const AWAITING_VNPAY = {
  paymentMethod: "vnpay",
  paymentStatus: { $in: ["pending", "failed", "expired"] },
  status: { $ne: "cancelled" },
};

class OrderRepository extends BaseRepository {
  constructor() {
    super(Order);
  }

  findByCode(code) {
    return this.model.findOne({ code }).lean();
  }

  /** Đơn kèm link VNPay đã ký của các lần thanh toán (trường ẩn) — dùng khi cần trả lại link cho khách */
  findByCodeWithPaymentUrl(code) {
    return this.model.findOne({ code }).select("+vnpay.attempts.url").lean();
  }

  /** Đơn đã tạo từ cùng 1 lần bấm "Đặt hàng" (gửi lại sau lỗi mạng) */
  findByIdempotencyKey(idempotencyKey) {
    return this.model.findOne({ idempotencyKey }).select("+vnpay.attempts.url").lean();
  }

  /** Đơn chứa giao dịch VNPay có mã vnp_TxnRef này (IPN / Return URL) */
  findByTxnRef(txnRef) {
    return this.model.findOne({ "vnpay.attempts.txnRef": txnRef }).lean();
  }

  /** Số đơn VNPay chưa thanh toán (không tính đơn đã hủy) */
  countAwaitingPayment() {
    return this.model.countDocuments(AWAITING_VNPAY);
  }

  codeExists(code) {
    return this.model.exists({ code });
  }

  /**
   * Thêm 1 lần thanh toán mới (khách "Thanh toán lại"). Chỉ ghi khi đơn vẫn chưa trả tiền, chưa hủy và CHƯA có ai
   * thêm lần khác chen giữa (số lần thanh toán đúng như lúc đọc) → bấm 2 tab cùng lúc không tạo 2 mã cùng số thứ tự.
   */
  pushVnpayAttempt(id, attempt, attemptsCount) {
    return this.model
      .findOneAndUpdate(
        {
          _id: id,
          paymentMethod: "vnpay",
          paymentStatus: { $ne: "paid" },
          status: { $ne: "cancelled" },
          "vnpay.attempts": { $size: attemptsCount },
        },
        {
          $set: {
            paymentStatus: "pending",
            "vnpay.txnRef": attempt.txnRef,
            "vnpay.expireAt": attempt.expireAt,
          },
          // lần mở trang thanh toán chỉ lưu ở vnpay.attempts — không ghi vào lịch sử (không có ý nghĩa với admin)
          $push: { "vnpay.attempts": attempt },
        },
        { returnDocument: "after", runValidators: true },
      )
      .select("+vnpay.attempts.url")
      .lean();
  }

  /**
   * Ghi nhận ĐÃ THANH TOÁN (nguyên tử: chỉ khi đơn chưa "paid" → IPN gửi lại / chạy song song với truy vấn không
   * ghi 2 lần). Đơn đã bị tự hủy mà tiền về muộn → mở lại đơn ("Chờ xác nhận") để shop giao hàng.
   * Trả đơn sau khi ghi, hoặc null nếu đơn đã được ghi nhận trước đó.
   */
  markPaid(order, txnRef, fields, { source, note }) {
    const now = new Date();
    const reopen = order.status === "cancelled";
    return this.model
      .findOneAndUpdate(
        { _id: order._id, paymentStatus: { $ne: "paid" }, "vnpay.attempts.txnRef": txnRef },
        {
          $set: {
            paymentStatus: "paid",
            paidAt: fields.payDate ?? now,
            ...attemptSet("paid", fields),
            ...(reopen && { status: "pending" }),
          },
          $push: {
            paymentHistory: { status: "paid", at: now, source, txnRef, note },
            ...(reopen && { statusHistory: { status: "pending", at: now } }),
          },
        },
        { arrayFilters: [{ "a.txnRef": txnRef }], returnDocument: "after", runValidators: true },
      )
      .lean();
  }

  /**
   * Đơn ĐÃ trả tiền nhưng VNPay báo thêm 1 giao dịch thành công khác (khách trả 2 lần ở 2 tab) → chỉ lưu lại giao
   * dịch đó + ghi nhật ký để shop hoàn tiền. Trả null nếu giao dịch này đã được ghi trước đó.
   */
  recordExtraPayment(order, txnRef, fields, { source, note }) {
    return this.model
      .findOneAndUpdate(
        {
          _id: order._id,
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
   * Lần thanh toán thất bại / hết hạn. Là lần MỚI NHẤT (số lần thanh toán không đổi từ lúc đọc) → đổi luôn trạng
   * thái tiền của đơn; lần cũ hơn (khách đã bấm thanh toán lại) → chỉ cập nhật lần đó, không đụng trạng thái đơn.
   */
  async markAttemptUnpaid(order, txnRef, status, fields, { source, note }) {
    const attempts = order.vnpay?.attempts ?? [];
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
            _id: order._id,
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
        { _id: order._id, "vnpay.attempts": attemptPending },
        { $set: attemptSet(status, fields) },
        opts,
      )
      .lean();
  }

  /** Đơn VNPay đang "chờ thanh toán" mà link đã hết hạn quá `graceMs` → cần hỏi VNPay để chốt kết quả */
  findStalePending(now, graceMs, limit = 50) {
    return this.model
      .find({
        paymentMethod: "vnpay",
        paymentStatus: "pending",
        "vnpay.expireAt": { $lt: new Date(now.getTime() - graceMs) },
      })
      .sort({ "vnpay.expireAt": 1 })
      .limit(limit)
      .lean();
  }

  /** Đơn VNPay chưa thanh toán (lỗi / hết hạn), còn "Chờ xác nhận", tạo trước `cutoff` → tự hủy */
  findUnpaidToCancel(cutoff, limit = 100) {
    return this.model
      .find({
        paymentMethod: "vnpay",
        paymentStatus: { $in: ["failed", "expired"] },
        status: "pending",
        createdAt: { $lt: cutoff },
      })
      .select("_id code")
      .limit(limit)
      .lean();
  }

  /** Hủy đơn chưa thanh toán (nguyên tử: tiền vừa về / admin vừa đổi trạng thái → không hủy) */
  cancelUnpaid(id, note) {
    const now = new Date();
    return this.model
      .findOneAndUpdate(
        { _id: id, status: "pending", paymentStatus: { $in: ["failed", "expired"] } },
        {
          $set: { status: "cancelled" },
          $push: {
            statusHistory: { status: "cancelled", at: now },
            paymentHistory: {
              status: "expired",
              at: now,
              source: "system",
              note,
            },
          },
        },
        { returnDocument: "after" },
      )
      .lean();
  }

  /** Đơn đã hủy chưa thanh toán → bỏ mã chống trùng để khách đặt lại (cùng giỏ hàng) tạo được đơn mới */
  releaseIdempotencyKey(id) {
    return this.model.updateOne(
      { _id: id, status: "cancelled", paymentStatus: { $ne: "paid" } },
      { $unset: { idempotencyKey: 1 } },
    );
  }

  /**
   * Hủy đơn VNPay CHƯA trả tiền mà khách vừa thay bằng đơn mới (đổi giỏ / thông tin / hình thức thanh toán).
   * Nguyên tử + chặt: đúng SĐT khách, chưa trả tiền, admin chưa xử lý ("Chờ xác nhận"). Tiền đơn cũ có về muộn
   * thì payment.service tự mở lại đơn + báo admin hoàn tiền.
   */
  cancelReplaced(code, phone, newCode) {
    const now = new Date();
    return this.model
      .findOneAndUpdate(
        {
          code,
          "customer.phone": phone,
          paymentMethod: "vnpay",
          paymentStatus: { $in: ["pending", "failed", "expired"] },
          status: "pending",
        },
        {
          $set: { status: "cancelled" },
          $push: {
            statusHistory: { status: "cancelled", at: now },
            paymentHistory: {
              status: "expired",
              at: now,
              source: "system",
              note: `Tự hủy: khách đã đặt lại thành đơn ${newCode}`,
            },
          },
        },
        { returnDocument: "after" },
      )
      .lean();
  }

  /**
   * Admin cập nhật trạng thái / ghi chú. Đổi trạng thái → thêm 1 dòng statusHistory.
   * (Trạng thái TIỀN không sửa tay được — chỉ VNPay xác nhận, xem payment.service.js)
   */
  async updateAdmin(id, { status, adminNote }) {
    const current = await this.model.findById(id).select("status").lean();
    if (!current) return null;
    const update = { $set: {}, $push: {} };
    if (adminNote !== undefined) update.$set.adminNote = adminNote;
    if (status && status !== current.status) {
      update.$set.status = status;
      update.$push.statusHistory = { status, at: new Date() };
    }
    if (!Object.keys(update.$push).length) delete update.$push;
    return this.model
      .findByIdAndUpdate(id, update, { returnDocument: "after", runValidators: true })
      .lean();
  }

  /** Xóa đơn CHỈ KHI đang ở trạng thái "Đã hủy" (1 lệnh duy nhất → không bị đổi trạng thái chen giữa) */
  deleteCancelled(id) {
    return this.model.findOneAndDelete({ _id: id, status: "cancelled" }).select("code").lean();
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

export const orderRepository = new OrderRepository();
