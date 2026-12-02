import { env } from "../../config/env.js";
import { fromVnCompact } from "../../utils/time.js";
import { buildPaymentUrl, isSuccess, queryTransaction, verifyCallback } from "../vnpay.service.js";

/**
 * Adapter cổng VNPay (API 2.1.0) — chi tiết ký / kiểm chữ ký / querydr ở ../vnpay.service.js.
 * Hợp đồng adapter dùng chung: xem ./index.js.
 */
const IPN_MESSAGES = {
  "00": "Confirm Success",
  "01": "Order not found",
  "02": "Order already confirmed",
  "04": "invalid amount",
  97: "Invalid signature",
  99: "Unknow error",
};

/** Dữ liệu đã kiểm chữ ký của VNPay → dạng chuẩn của mọi adapter */
const normalize = (d) => ({
  txnRef: d.txnRef,
  amount: d.amount,
  responseCode: d.responseCode,
  transactionStatus: d.transactionStatus,
  transactionNo: d.transactionNo,
  bankCode: d.bankCode,
  bankTranNo: d.bankTranNo,
  cardType: d.cardType,
  payDate: fromVnCompact(d.payDate),
});

/** Kết quả IPN / Return URL → "paid" | "failed" | "expired" | null (chưa rõ, để truy vấn / admin xử lý) */
function outcome(d) {
  if (isSuccess(d)) return "paid";
  if (d.responseCode === "11") return "expired";
  // 07: "trừ tiền thành công, giao dịch bị nghi ngờ" — KHÔNG tự coi là trả hay hủy
  if (d.responseCode === "07" || d.transactionStatus === "07") return null;
  return "failed";
}

export const vnpayGateway = {
  id: "vnpay",
  label: "VNPay",
  get enabled() {
    return env.vnpay.enabled;
  },
  get sandbox() {
    return env.vnpay.sandbox;
  },
  linkLifetimeMs: () => env.vnpay.expireMinutes * 60_000,

  /** Mã giao dịch = mã đơn + số lần 2 chữ số (VD MQ7K3P9X01) */
  makeTxnRef: (code, attemptNo) => `${code}${String(attemptNo).padStart(2, "0")}`,

  async createPayment({ txnRef, amount, code, lang, ip, returnUrl }) {
    const { url, createDate, expireAt } = buildPaymentUrl({
      txnRef,
      amount,
      orderInfo: `Thanh toan don hang ${code}`,
      ipAddr: ip,
      locale: lang,
      returnUrl,
    });
    return { url, createDate, expireAt, providerRef: "" };
  },

  /** Link cũ còn khớp cấu hình hiện tại (mở thẳng QR hay không) — đổi cấu hình thì tạo link mới */
  isLinkCurrent: (attempt) =>
    String(attempt.url ?? "").includes("vnp_BankCode=VNPAYQR") === env.vnpay.qrOnly,

  /** IPN (GET query) & Return URL (GET query) đều có chữ ký HMAC-SHA512 */
  verifyCallback(input) {
    const v = verifyCallback(input);
    if (!v.valid) return { valid: false };
    const data = normalize(v.data);
    return { valid: true, data, outcome: outcome(v.data) };
  },
  verifyReturn(query) {
    return this.verifyCallback(query);
  },

  /** querydr → { state: paid | failed | pending | notfound | unknown, data } */
  async query(attempt, session) {
    const r = await queryTransaction({
      txnRef: attempt.txnRef,
      createDate: attempt.createDate,
      orderInfo: `Truy van don hang ${session.code}`,
    });
    if (r.code === "00" && r.data) {
      const st = r.data.transactionStatus;
      const data = normalize(r.data);
      if (st === "00") return { state: "paid", data };
      if (st === "02") return { state: "failed", data };
      if (st === "01") return { state: "pending", data };
      // 04 (giao dịch đảo: khách đã bị trừ tiền ở ngân hàng) / 07 (trừ tiền thành công, bị nghi ngờ) → cần người xem
      return { state: "unknown", code: `status ${st}`, data, review: ["04", "07"].includes(st) };
    }
    if (r.code === "91") return { state: "notfound" };
    return { state: "unknown", code: r.code, message: r.message };
  },

  /** VNPay cần JSON {RspCode, Message}, HTTP 200 */
  ipnResponse: (code) => ({ status: 200, body: { RspCode: code, Message: IPN_MESSAGES[code] } }),
};
