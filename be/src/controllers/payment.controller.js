import { audit } from "../config/logger.js";
import { gatewayStatus } from "../services/gateways/index.js";
import { handleIpn, handleReturn, retryPayment } from "../services/payment.service.js";
import { ok } from "../utils/response.js";

/** Tên miền website khách đang dùng (để cổng thanh toán trả khách về đúng tên miền) */
export const requestOrigin = (req) =>
  req.get("origin") ||
  (req.get("x-forwarded-host") &&
    `${(req.get("x-forwarded-proto") || "https").split(",")[0].trim()}://${req.get("x-forwarded-host").split(",")[0].trim()}`) ||
  "";

/** Mã giao dịch trong IPN của từng cổng (chỉ để ghi log đối soát) */
const ipnRef = (method, req) =>
  String(
    method === "vnpay"
      ? (req.query.vnp_TxnRef ?? "")
      : method === "momo"
        ? (req.body?.orderId ?? "")
        : (req.body?.data?.orderCode ?? ""),
  );

export const paymentController = {
  /** Trang thanh toán hỏi cổng nào đang mở (đã điền key) → cổng chưa mở hiện "đang phát triển" */
  methods(_req, res) {
    res.set("Cache-Control", "no-store");
    ok(res, gatewayStatus());
  },

  /**
   * IPN / webhook: cổng gọi máy chủ → máy chủ. VNPay: GET query · MoMo, payOS: POST JSON.
   * Trả ĐÚNG định dạng cổng yêu cầu (không bọc {success,data}); không bao giờ ném lỗi ra ngoài.
   */
  async ipn(req, res) {
    const { method } = req.params;
    const input = req.method === "GET" ? req.query : req.body;
    const r = await handleIpn(method, input);
    audit(
      req,
      `payment.${method}_ipn`,
      { txnRef: ipnRef(method, req), status: r.status, rsp: r.body?.RspCode },
      r.status < 300 ? "info" : "warn",
    );
    res.set("Cache-Control", "no-store").status(r.status);
    if (r.body === null || r.status === 204) res.end();
    else res.json(r.body);
  },

  /** Trang kết quả gửi nguyên query cổng trả về → kiểm chữ ký / hỏi cổng + chốt kết quả */
  async return(req, res) {
    res.set("Cache-Control", "no-store");
    ok(res, await handleReturn(req.params.method, req.query));
  },

  /** "Thanh toán lại" → link mới của cổng (hoặc báo đã được thanh toán) */
  async retry(req, res) {
    const { orderId, phone, token, lang } = req.validated.body;
    res.set("Cache-Control", "no-store");
    ok(
      res,
      await retryPayment({
        code: orderId,
        phone,
        token,
        lang,
        ip: req.ip,
        origin: requestOrigin(req),
      }),
    );
  },
};
