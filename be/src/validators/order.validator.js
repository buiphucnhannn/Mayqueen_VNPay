import { z } from "zod";
import { CHECKOUT_PAYMENT_METHODS, ORDER_STATUSES } from "../models/order.model.js";
import {
  consent,
  pageQuery,
  personName,
  phone,
  plainText,
  searchQuery,
} from "./common.validator.js";

// Khớp payload gửi từ fe/src/components/forms/CheckoutForm.jsx.
// KHÔNG nhận giá từ client — giá luôn tính lại ở server.
export const createOrderSchema = z.object({
  customer: z.object({
    name: personName,
    phone,
    address: z.string().trim().min(1, "Vui lòng nhập địa chỉ").max(300),
    province: z.string().trim().max(120).optional().default(""),
    note: plainText(1000).optional().default(""),
  }),
  items: z
    .array(
      z.object({
        slug: z.string().trim().min(1),
        optionId: z.coerce.string().min(1),
        qty: z.coerce.number().int().min(1).max(99),
      }),
    )
    .min(1, "Giỏ hàng trống")
    .max(30),
  // hình thức thanh toán khách chọn (phí ship tính lại ở server theo hình thức này).
  // "bank_transfer" (VietQR cũ) không còn nhận.
  paymentMethod: z.enum(CHECKOUT_PAYMENT_METHODS).optional().default("cod"),
  lang: z.enum(["vi", "en"]).optional().default("vi"),
  consent,
  website: z.string().max(500).optional().default(""), // ô bẫy bot (người dùng không thấy)
  // chống trùng đơn khi gửi lại (UUID do trình duyệt tạo cho mỗi lần đặt)
  idempotencyKey: z
    .string()
    .regex(/^[A-Za-z0-9-]{16,64}$/)
    .optional(),
  // tổng tiền khách đang thấy → lệch với giá hiện tại (admin vừa đổi giá) thì báo khách xem lại, không tự tính khác
  expectedTotal: z.coerce.number().int().min(0).optional(),
  // đơn VNPay chưa thanh toán mà lần đặt này thay thế (khách đổi giỏ / thông tin rồi đặt lại) → hủy đơn đó
  replaceOrderId: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^MQ[0-9A-Z]{6}$/)
    .optional(),
});

export const listOrdersQuery = pageQuery.extend({
  status: z.enum(ORDER_STATUSES).optional(),
  q: searchQuery, // mã đơn / SĐT / tên khách
  // lọc theo thanh toán: cod | vnpay | momo | vietqr | bank_transfer (đơn cũ) | paid
  payment: z.enum(["cod", "vnpay", "momo", "vietqr", "bank_transfer", "paid"]).optional(),
});

export const orderCodeParam = z.object({ code: z.string().trim().min(4).max(20) });

export const updateOrderSchema = z
  .object({
    status: z.enum(ORDER_STATUSES).optional(),
    adminNote: z.string().trim().max(2000).optional(),
    // bản admin đang mở → đơn đã đổi sau đó (người khác / tab khác) thì 409, không ghi đè (utils/stale.js)
    expectedUpdatedAt: z.iso.datetime().optional(),
  })
  .refine((v) => v.status || v.adminNote !== undefined, "Không có gì để cập nhật");

/**
 * Khách bấm "Thanh toán lại" (VNPay / MoMo / VietQR): mã đơn + (SĐT đặt hàng HOẶC retryToken do trang kết quả VNPay cấp).
 */
export const retryPaymentSchema = z
  .object({
    orderId: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^MQ[0-9A-Z]{6}$/, "Mã đơn không hợp lệ"),
    phone: phone.optional(),
    token: z
      .string()
      .regex(/^[A-Za-z0-9_-]{32}$/)
      .optional(),
    lang: z.enum(["vi", "en"]).optional(),
  })
  .refine((v) => v.phone || v.token, "Thiếu số điện thoại");
