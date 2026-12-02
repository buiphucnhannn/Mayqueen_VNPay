import { Order } from "../models/order.model.js";
import { BaseRepository } from "./base.repository.js";

class OrderRepository extends BaseRepository {
  constructor() {
    super(Order);
  }

  findByCode(code) {
    return this.model.findOne({ code }).lean();
  }

  /** Đơn (COD) đã tạo từ cùng 1 lần bấm "Đặt hàng" (gửi lại sau lỗi mạng) */
  findByIdempotencyKey(idempotencyKey) {
    return this.model.findOne({ idempotencyKey }).lean();
  }

  codeExists(code) {
    return this.model.exists({ code });
  }

  /**
   * Tạo ĐƠN HÀNG từ phiên thanh toán VNPay đã trả tiền (cùng mã đơn). Idempotent: đơn mã này đã có (IPN + trang
   * kết quả chạy song song, hoặc chạy lại sau sự cố) → trả đơn đã có. → { order, created }
   */
  async createFromSession(s) {
    const existing = await this.findByCode(s.code);
    if (existing) return { order: existing, created: false };
    try {
      const doc = await this.model.create({
        code: s.code,
        customer: s.customer,
        lines: s.lines,
        consent: s.consent,
        subtotal: s.subtotal,
        shippingFee: s.shippingFee,
        total: s.total,
        paymentMethod: s.paymentMethod,
        paymentStatus: "paid",
        paidAt: s.paidAt,
        gateway: {
          provider: s.gateway.provider ?? s.paymentMethod,
          txnRef: s.gateway.txnRef,
          expireAt: s.gateway.expireAt,
          // bỏ link thanh toán đã ký (không cần nữa)
          attempts: s.gateway.attempts.map(({ url: _url, ...a }) => a),
        },
        paymentHistory: s.paymentHistory,
        adminNote: s.adminNote,
        lang: s.lang,
      });
      return { order: doc.toObject(), created: true };
    } catch (err) {
      if (err?.code === 11000 && err.keyPattern?.code)
        return { order: await this.findByCode(s.code), created: false };
      throw err;
    }
  }

  /** Thêm 1 dòng nhật ký thanh toán vào đơn (VD khách trả trùng → cần hoàn tiền) */
  appendPaymentHistory(code, entry) {
    // lần thanh toán đó (nếu có trong đơn) cũng đổi sang "paid" → khối thanh toán ở admin hiện đúng
    const paidAttempt = entry.status === "paid" && entry.txnRef;
    return this.model
      .findOneAndUpdate(
        { code },
        {
          $push: { paymentHistory: entry },
          ...(paidAttempt && { $set: { "gateway.attempts.$[a].status": "paid" } }),
        },
        {
          returnDocument: "after",
          ...(paidAttempt && { arrayFilters: [{ "a.txnRef": entry.txnRef }] }),
        },
      )
      .lean();
  }

  /** Trong các mã cho trước, mã nào ĐÃ có đơn */
  async existingCodes(codes) {
    const rows = await this.model
      .find({ code: { $in: codes } })
      .select("code")
      .lean();
    return new Set(rows.map((r) => r.code));
  }

  /** [Dữ liệu cũ] đơn trả online CHƯA trả tiền tạo trước khi chuyển sang phiên thanh toán → tự hủy khi quá hạn */
  findLegacyUnpaid(cutoff, limit = 100) {
    return this.model
      .find({
        paymentMethod: { $in: ["vnpay", "momo", "vietqr"] },
        paymentStatus: { $ne: "paid" },
        status: "pending",
        createdAt: { $lt: cutoff },
      })
      .select("_id code")
      .limit(limit)
      .lean();
  }

  cancelUnpaid(id, note) {
    const now = new Date();
    return this.model
      .findOneAndUpdate(
        { _id: id, status: "pending", paymentStatus: { $ne: "paid" } },
        {
          $set: { status: "cancelled" },
          $push: {
            statusHistory: { status: "cancelled", at: now },
            paymentHistory: { status: "expired", at: now, source: "system", note },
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

export const orderRepository = new OrderRepository();
