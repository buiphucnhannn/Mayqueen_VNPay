import { audit } from "../config/logger.js";
import { handleIpn, handleReturn, retryPayment } from "../services/payment.service.js";
import { ok } from "../utils/response.js";

/** Tên miền website khách đang dùng (để VNPay trả khách về đúng tên miền) */
export const requestOrigin = (req) =>
  req.get("origin") ||
  (req.get("x-forwarded-host") &&
    `${(req.get("x-forwarded-proto") || "https").split(",")[0].trim()}://${req.get("x-forwarded-host").split(",")[0].trim()}`) ||
  "";

export const paymentController = {
  /**
   * IPN: VNPay gọi máy chủ → máy chủ (GET). Trả THẲNG {RspCode, Message} (không bọc {success,data}) + HTTP 200.
   * Không bao giờ ném lỗi ra ngoài: lỗi nội bộ → RspCode 99 để VNPay gọi lại sau.
   */
  async ipn(req, res) {
    const result = await handleIpn(req.query);
    audit(
      req,
      "payment.vnpay_ipn",
      { txnRef: String(req.query.vnp_TxnRef ?? ""), rsp: result.RspCode },
      result.RspCode === "00" || result.RspCode === "02" ? "info" : "warn",
    );
    res.set("Cache-Control", "no-store").status(200).json(result);
  },

  /** Trang kết quả gửi nguyên query VNPay trả về → kiểm chữ ký + chốt kết quả */
  async return(req, res) {
    res.set("Cache-Control", "no-store");
    ok(res, await handleReturn(req.query));
  },

  /** "Thanh toán lại qua VNPay" → link VNPay mới (hoặc báo đơn đã được thanh toán) */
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
