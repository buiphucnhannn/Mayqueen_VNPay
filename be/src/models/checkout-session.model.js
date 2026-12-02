import { Schema, model } from "mongoose";
import {
  ONLINE_METHODS,
  customerSchema,
  orderLineSchema,
  paymentHistorySchema,
  gatewaySchema,
} from "./order.model.js";
import { consentSchema } from "./shared.schema.js";

/**
 * PHIÊN THANH TOÁN ONLINE (VNPay / MoMo / VietQR) — "giỏ hàng đã chốt" chờ khách trả tiền. KHÔNG phải đơn hàng.
 *
 * Khách bấm thanh toán → tạo phiên (giá tính lại ở server, giữ sẵn MÃ ĐƠN) → chuyển sang cổng thanh toán.
 * Cổng xác nhận đã trả tiền → tạo ĐƠN HÀNG thật (cùng mã) từ phiên này (payment.service.js). Khách hủy / không
 * trả → không có đơn nào, admin không thấy gì; phiên tự xóa sau PURGE_DAYS ngày (TTL index).
 *
 * Trường tiền / cổng thanh toán đặt TRÙNG TÊN với đơn hàng (paymentStatus, gateway, paymentHistory…) → dùng chung logic ghi
 * nhận kết quả giao dịch.
 */
export const SESSION_STATUSES = [
  "open", // đang chờ khách trả tiền (còn thanh toán lại được)
  "replaced", // khách đổi giỏ / thông tin / hình thức rồi đặt lại → phiên này bỏ
  "completed", // đã trả tiền, đã tạo đơn
];
export const PURGE_DAYS = 7;

const sessionSchema = new Schema(
  {
    code: { type: String, required: true, unique: true }, // mã đơn giữ sẵn — đơn tạo ra sẽ dùng đúng mã này
    customer: { type: customerSchema, required: true },
    lines: { type: [orderLineSchema], required: true },
    consent: { type: consentSchema, default: null },
    subtotal: { type: Number, required: true, min: 0 },
    shippingFee: { type: Number, required: true, min: 0 },
    total: { type: Number, required: true, min: 0 },
    paymentMethod: { type: String, enum: ONLINE_METHODS, required: true },
    paymentStatus: {
      type: String,
      enum: ["pending", "paid", "failed", "expired"],
      default: "pending",
    },
    paidAt: { type: Date, default: null },
    status: { type: String, enum: SESSION_STATUSES, default: "open" },
    gateway: { type: gatewaySchema, required: true },
    paymentHistory: { type: [paymentHistorySchema], default: () => [] },
    adminNote: { type: String, trim: true, maxlength: 2000, default: "" }, // chép sang đơn (VD nghi bot)
    lang: { type: String, enum: ["vi", "en"], default: "vi" },
    // khách bấm thanh toán lại với giỏ + thông tin y hệt → trả lại đúng phiên này (không tạo phiên thứ 2)
    idempotencyKey: { type: String, select: false },
    // MongoDB tự xóa phiên sau thời điểm này (TTL) — đơn hàng đã tạo vẫn giữ đủ dữ liệu
    purgeAt: { type: Date, required: true },
  },
  { timestamps: true },
);

sessionSchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true });
// IPN / Return URL tìm phiên theo mã giao dịch của cổng — DUY NHẤT
sessionSchema.index(
  { "gateway.attempts.txnRef": 1 },
  { unique: true, partialFilterExpression: { "gateway.attempts.txnRef": { $exists: true } } },
);
sessionSchema.index({ paymentStatus: 1, "gateway.expireAt": 1 }); // job đối soát: phiên chờ đã hết hạn link
sessionSchema.index({ "gateway.attempts.status": 1, "gateway.attempts.expireAt": 1 }); // lần thanh toán còn chờ
sessionSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export const CheckoutSession = model("CheckoutSession", sessionSchema);
