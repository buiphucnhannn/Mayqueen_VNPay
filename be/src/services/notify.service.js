import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import {
  gatewayAlertEmail,
  leadEmail,
  orderEmail,
  paymentAlertEmail,
} from "../emails/templates.js";
import { productRepository } from "../repositories/product.repository.js";
import { unitsFromProducts } from "../utils/pack.js";

/**
 * Thông báo cho admin qua email (Resend API — gửi qua HTTPS cổng 443).
 * Vì sao không dùng SMTP: Render gói Free CHẶN cổng SMTP 25 / 465 / 587 (từ 26/09/2025) → nodemailer + Gmail
 * sẽ không bao giờ gửi được. Resend gọi qua HTTPS nên chạy được trên mọi gói.
 *
 * - Chạy NỀN sau khi đơn / yêu cầu đã lưu → gửi lỗi hay chậm cũng KHÔNG ảnh hưởng khách đặt hàng.
 * - Lỗi tạm thời (mạng, 429, 5xx) → thử lại 3 lần (chờ tăng dần). Idempotency-Key theo mã đơn → thử lại không
 *   gửi trùng email.
 * - Chưa cấu hình (thiếu RESEND_API_KEY / ADMIN_NOTIFY_EMAILS) → bỏ qua, chỉ ghi log.
 */
const ENDPOINT = "https://api.resend.com/emails";
// mạng chập chờn (ECONNRESET), 429, 5xx → thử lại 3 lần; Idempotency-Key đảm bảo không gửi trùng
const RETRY_DELAYS = [2_000, 6_000, 15_000];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Gửi 1 email qua Resend. Trả { id } khi thành công, ném lỗi khi thất bại hẳn. */
export async function sendMail({ subject, html, text, idempotencyKey, to = env.mail.to }) {
  if (!env.mail.resendKey) throw new Error("Chưa cấu hình RESEND_API_KEY");
  if (!to.length) throw new Error("Chưa cấu hình ADMIN_NOTIFY_EMAILS");
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.mail.resendKey}`,
          "Content-Type": "application/json",
          ...(idempotencyKey && { "Idempotency-Key": idempotencyKey }),
        },
        body: JSON.stringify({ from: env.mail.from, to, subject, html, text }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) return { id: data.id };
      const err = new Error(
        `Resend HTTP ${res.status}: ${data.message ?? data.name ?? "lỗi không rõ"}`,
      );
      err.retry = res.status === 429 || res.status >= 500;
      throw err;
    } catch (err) {
      const transient = err.retry || err.name === "TimeoutError" || err.name === "TypeError";
      if (!transient || attempt >= RETRY_DELAYS.length) throw err;
      await sleep(RETRY_DELAYS[attempt]);
    }
  }
}

/** Gửi nền, không chặn request; lỗi chỉ ghi log. build có thể là hàm async. */
function sendLater(kind, ref, build, { key = `${kind}-${ref}`, onSent } = {}) {
  if (!env.mail.enabled) {
    logger.info(
      { event: "notify.skipped", kind, ref },
      `[notify] chưa cấu hình RESEND_API_KEY / ADMIN_NOTIFY_EMAILS — không gửi email ${kind} ${ref}`,
    );
    return;
  }
  setImmediate(async () => {
    try {
      const mail = await build();
      const { id } = await sendMail({ ...mail, idempotencyKey: key });
      logger.info({ event: "notify.sent", kind, ref, id }, `[notify] đã gửi email ${kind} ${ref}`);
      await onSent?.();
    } catch (err) {
      logger.warn(
        { event: "notify.failed", kind, ref, err: err.message },
        `[notify] gửi email ${kind} ${ref} thất bại`,
      );
    }
  });
}

/** Đơn vị kho (lọ / hộp) để email in "Tổng cần chuẩn bị". Lỗi đọc sản phẩm → {} (chỉ thiếu chữ đơn vị). */
const packUnits = () =>
  productRepository
    .findPackUnitsSource()
    .then(unitsFromProducts)
    .catch(() => ({}));

export const notifyService = {
  /**
   * order: bản ghi đơn (code, customer, lines, subtotal, shippingFee, total, createdAt…).
   * COD: gửi ngay khi đặt. VNPay: gửi khi VNPay xác nhận ĐÃ thanh toán (khóa riêng → không trùng email).
   */
  newOrder(order) {
    sendLater(
      "order",
      order.code,
      async () => orderEmail(order, { siteUrl: env.mail.siteUrl, units: await packUnits() }),
      { key: `order-${order.code}${order.paymentStatus === "paid" ? "-paid" : ""}` },
    );
  },
  /** Việc cần admin xử lý tay về tiền: khách trả 2 lần, tiền về sau khi đơn đã hủy… */
  paymentAlert(order, message) {
    sendLater(
      "payment-alert",
      order.code,
      () => paymentAlertEmail(order, message, { siteUrl: env.mail.siteUrl }),
      { key: `payment-alert-${order.code}-${Date.now()}` },
    );
  },
  /** Cổng online không tạo được giao dịch (hết hạn mức, key bị khóa…) → khách đang được mời đổi cách trả */
  gatewayAlert(gateway, reason, { rejected, minutes }) {
    sendLater(
      "gateway-alert",
      gateway.id,
      () => gatewayAlertEmail(gateway, reason, { rejected, minutes, siteUrl: env.mail.siteUrl }),
      { key: `gateway-alert-${gateway.id}-${Date.now()}` },
    );
  },
  /**
   * lead: yêu cầu tư vấn vừa lưu / vừa được khách cập nhật (updated).
   * Mỗi lần báo có khóa riêng (gửi bù / cập nhật không bị Resend coi là trùng lần trước), nhưng cố định trong
   * các lần thử lại của cùng 1 lần báo → không bao giờ nhận 2 email cho 1 sự kiện.
   */
  newLead(lead, { updated = false, onSent } = {}) {
    const ref = String(lead._id ?? lead.id);
    sendLater("lead", ref, () => leadEmail(lead, { siteUrl: env.mail.siteUrl, updated }), {
      key: `lead-${ref}-${Date.now()}`,
      onSent,
    });
  },
};
