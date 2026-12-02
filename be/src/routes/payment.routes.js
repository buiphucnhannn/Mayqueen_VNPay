import { Router } from "express";
import { paymentController } from "../controllers/payment.controller.js";
import { limiter } from "../middlewares/rate-limit.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { retryPaymentSchema } from "../validators/order.validator.js";

/**
 * Cổng thanh toán VNPay — gắn tại /api/v1/payments.
 * IPN URL khai với VNPay: https://<tên miền website>/api/v1/payments/vnpay/ipn
 * (đi qua website → Next.js chuyển tiếp kèm PROXY_SECRET, giống mọi API khác).
 */
const router = Router();

// Trang kết quả: khách F5 vài lần là nhiều — chặn dò / spam truy vấn VNPay
const returnLimiter = limiter({ windowMs: 15 * 60_000, limit: 60 });
// Thanh toán lại: mỗi lần có thể tạo 1 giao dịch VNPay mới
const retryLimiter = limiter({
  windowMs: 15 * 60_000,
  limit: 20,
  skipFailedRequests: true,
  message: "Bạn thao tác quá nhiều lần, vui lòng thử lại sau ít phút hoặc gọi hotline.",
});

// IPN: KHÔNG giới hạn riêng (VNPay tự gọi lại tối đa 10 lần), chữ ký HMAC-SHA512 là lớp bảo vệ
router.get("/vnpay/ipn", paymentController.ipn);
router.get("/vnpay/return", returnLimiter, paymentController.return);
router.post(
  "/vnpay/retry",
  retryLimiter,
  validate({ body: retryPaymentSchema }),
  paymentController.retry,
);

export default router;
