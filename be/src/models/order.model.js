import { Schema, model } from "mongoose";
import { consentSchema, toJSONOptions } from "./shared.schema.js";

export const ORDER_STATUSES = ["pending", "confirmed", "shipping", "completed", "cancelled"];
// cod: thanh toán khi nhận hàng · vnpay: thanh toán trước qua cổng VNPay (services/payment.service.js)
// bank_transfer: chuyển khoản VietQR của phiên bản cũ — CHỈ còn để đọc đơn cũ, không nhận đơn mới.
export const PAYMENT_METHODS = ["cod", "vnpay", "bank_transfer"];
export const CHECKOUT_PAYMENT_METHODS = ["cod", "vnpay"]; // hình thức khách được chọn khi đặt hàng
/**
 * Trạng thái tiền của đơn:
 * - unpaid: COD (thu khi giao) / đơn chuyển khoản cũ chưa nhận tiền
 * - pending: đã tạo link VNPay, đang chờ kết quả
 * - paid: VNPay xác nhận đã trừ tiền (IPN / truy vấn giao dịch) — KHÔNG ai bấm tay được
 * - failed: khách hủy / thẻ lỗi / không đủ tiền… → vẫn "Thanh toán lại" được
 * - expired: hết hạn mà không thanh toán → vẫn "Thanh toán lại" được tới khi đơn tự hủy
 */
export const PAYMENT_STATUSES = ["unpaid", "pending", "paid", "failed", "expired"];
// Nguồn ghi nhận 1 lần đổi trạng thái tiền (đối soát)
export const PAYMENT_SOURCES = ["ipn", "return", "querydr", "admin_sync", "system", "manual"];

/** 1 lần mở cổng VNPay cho đơn (khách thanh toán lại = thêm 1 lần, mã giao dịch mới) */
const vnpayAttemptSchema = new Schema(
  {
    txnRef: { type: String, required: true }, // vnp_TxnRef — DUY NHẤT toàn hệ thống (index ở config/database.js)
    amount: { type: Number, required: true, min: 0 }, // VND tại thời điểm tạo link
    createDate: { type: String, required: true }, // vnp_CreateDate (yyyyMMddHHmmss giờ VN) — cần cho querydr
    expireAt: { type: Date, required: true },
    url: { type: String, select: false }, // link đã ký — dùng lại khi khách bấm lại trong thời hạn
    status: { type: String, enum: ["pending", "paid", "failed", "expired"], default: "pending" },
    responseCode: { type: String, default: "" }, // vnp_ResponseCode
    transactionStatus: { type: String, default: "" }, // vnp_TransactionStatus
    transactionNo: { type: String, default: "" }, // mã giao dịch tại VNPay (tra soát / hoàn tiền)
    bankCode: { type: String, default: "" },
    bankTranNo: { type: String, default: "" },
    cardType: { type: String, default: "" },
    payDate: { type: Date, default: null },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

/** Dòng hàng — LƯU LẠI tên/giá tại thời điểm đặt (đổi giá sản phẩm sau này không ảnh hưởng đơn cũ). */
const orderLineSchema = new Schema(
  {
    product: { type: Schema.Types.ObjectId, ref: "Product", required: true },
    slug: { type: String, required: true },
    name: { type: String, required: true },
    optionId: { type: String, required: true },
    optionLabel: { type: String, default: "" },
    // thành phần gói tại thời điểm đặt (VD "4 Mayqueen Slim + 3 Yodetox Extra") → admin biết đóng gói gì
    optionNote: { type: String, default: "" },
    price: { type: Number, required: true, min: 0 },
    qty: { type: Number, required: true, min: 1, max: 99 },
    lineTotal: { type: Number, required: true, min: 0 },
  },
  { _id: false },
);

const orderSchema = new Schema(
  {
    code: { type: String, required: true, unique: true }, // mã hiển thị cho khách, vd. MQ1ABC2D
    customer: {
      name: { type: String, required: true, trim: true, maxlength: 120 },
      phone: { type: String, required: true, trim: true, index: true },
      address: { type: String, required: true, trim: true, maxlength: 300 },
      province: { type: String, trim: true, default: "" },
      note: { type: String, trim: true, maxlength: 1000, default: "" },
    },
    lines: { type: [orderLineSchema], required: true },
    consent: { type: consentSchema, default: null }, // đồng ý Chính sách bảo mật (phiên bản + lúc nào)
    subtotal: { type: Number, required: true, min: 0 },
    shippingFee: { type: Number, required: true, min: 0 },
    total: { type: Number, required: true, min: 0 },
    paymentMethod: { type: String, enum: PAYMENT_METHODS, default: "cod" },
    // Đơn rất cũ không có trường này → đọc như "unpaid" (xem payment.service paymentStatusOf)
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: "unpaid" },
    paidAt: { type: Date, default: null }, // lúc VNPay ghi nhận trừ tiền (vnp_PayDate)
    // [đơn chuyển khoản cũ] lúc khách bấm "Xác nhận đã thanh toán" — giữ để đọc dữ liệu cũ
    paymentClaimedAt: { type: Date, default: null },
    // Giao dịch VNPay (chỉ đơn paymentMethod = "vnpay"). txnRef / expireAt = lần thanh toán MỚI NHẤT.
    vnpay: {
      type: new Schema(
        {
          txnRef: { type: String, default: "" },
          expireAt: { type: Date, default: null },
          attempts: { type: [vnpayAttemptSchema], default: () => [] },
        },
        { _id: false },
      ),
      default: undefined,
    },
    // Nhật ký trạng thái tiền (đối soát: tiền về lúc nào, do IPN hay truy vấn VNPay, mã giao dịch nào)
    paymentHistory: {
      type: [
        new Schema(
          {
            status: { type: String, enum: PAYMENT_STATUSES },
            at: { type: Date, default: Date.now },
            source: { type: String, enum: PAYMENT_SOURCES },
            txnRef: { type: String },
            note: { type: String, maxlength: 500 },
          },
          { _id: false },
        ),
      ],
      default: () => [],
    },
    status: { type: String, enum: ORDER_STATUSES, default: "pending", index: true },
    // Nhật ký đổi trạng thái (ai cũng thấy được đơn đã đi qua những bước nào, lúc nào)
    statusHistory: {
      type: [
        new Schema(
          { status: { type: String, enum: ORDER_STATUSES }, at: { type: Date, default: Date.now } },
          { _id: false },
        ),
      ],
      default: () => [{ status: "pending" }],
    },
    adminNote: { type: String, trim: true, maxlength: 2000, default: "" }, // ghi chú nội bộ, khách không thấy
    lang: { type: String, enum: ["vi", "en"], default: "vi" },
    // Mã 1 lần đặt hàng do trình duyệt tạo: khách bấm "Đặt hàng" lại sau lỗi mạng → trả đơn đã tạo, không tạo đơn
    // thứ 2. Index unique + sparse tạo ở config/database.js. Không trả ra API.
    idempotencyKey: { type: String, select: false },
  },
  { timestamps: true, toJSON: toJSONOptions },
);

orderSchema.index({ createdAt: -1 });
orderSchema.index({ paymentMethod: 1, paymentStatus: 1 }); // lọc "Chưa thanh toán" + job đối soát VNPay

export const Order = model("Order", orderSchema);
