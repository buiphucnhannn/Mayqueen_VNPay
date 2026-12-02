import { Router } from "express";
import { z } from "zod";
import { paymentController } from "../controllers/payment.controller.js";
import { limiter } from "../middlewares/rate-limit.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { ONLINE_METHODS } from "../models/order.model.js";
import { retryPaymentSchema } from "../validators/order.validator.js";

/**
 * Cổng thanh toán online (VNPay / MoMo / VietQR) — gắn tại /api/v1/payments.
 * IPN / webhook khai với cổng: https://<tên miền website>/api/v1/payments/<vnpay|momo|vietqr>/ipn
 * (đi qua website → Next.js chuyển tiếp kèm PROXY_SECRET, giống mọi API khác).
 */
const router = Router();
const methodParam = validate({ params: z.object({ method: z.enum(ONLINE_METHODS) }) });

// Trang kết quả: khách F5 vài lần là nhiều — chặn dò / spam truy vấn cổng
const returnLimiter = limiter({ windowMs: 15 * 60_000, limit: 60 });
// Thanh toán lại: mỗi lần có thể tạo 1 giao dịch mới ở cổng
const retryLimiter = limiter({
  windowMs: 15 * 60_000,
  limit: 20,
  skipFailedRequests: true,
  message: "Bạn thao tác quá nhiều lần, vui lòng thử lại sau ít phút hoặc gọi hotline.",
});

router.get("/methods", paymentController.methods);
// IPN / webhook: KHÔNG giới hạn riêng (cổng tự gọi lại), chữ ký HMAC là lớp bảo vệ.
// VNPay gọi GET; MoMo + payOS gọi POST (được miễn kiểm tra chống CSRF — xem origin-guard.middleware.js)
router.get("/:method/ipn", methodParam, paymentController.ipn);
router.post("/:method/ipn", methodParam, paymentController.ipn);
router.get("/:method/return", returnLimiter, methodParam, paymentController.return);
const retry = [retryLimiter, validate({ body: retryPaymentSchema }), paymentController.retry];
router.post("/retry", ...retry);
router.post("/vnpay/retry", ...retry); // đường cũ — tab trình duyệt mở từ bản trước vẫn dùng được

export default router;
