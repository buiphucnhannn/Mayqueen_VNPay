import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import { env } from "../../config/env.js";

/**
 * Adapter VietQR qua cổng payOS (payos.vn) — khách quét mã VietQR bằng app ngân hàng bất kỳ, tiền về tài khoản
 * ngân hàng của shop, payOS báo kết quả TỰ ĐỘNG qua webhook (không đối soát tay). Tài liệu: https://payos.vn/docs/
 *   tạo link: chữ ký HMAC-SHA256(checksumKey) của "amount=&cancelUrl=&description=&orderCode=&returnUrl="
 *   webhook:  chữ ký của object data — sắp xếp khóa theo bảng chữ cái, "key=value&…", null/undefined → ""
 *   returnUrl / cancelUrl: KHÔNG có chữ ký → luôn hỏi lại API payOS để chốt kết quả.
 * payOS KHÔNG có môi trường test: chỉ hoạt động với key thật (giao dịch thật, nên thử với số tiền nhỏ).
 */
const hmac = (raw) => createHmac("sha256", env.payos.checksumKey).update(raw, "utf8").digest("hex");

function sameHash(a, b) {
  const x = Buffer.from(String(a ?? "").toLowerCase());
  const y = Buffer.from(String(b ?? "").toLowerCase());
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/** Chuỗi ký của 1 object dữ liệu theo quy tắc payOS */
function dataString(obj) {
  return Object.keys(obj)
    .sort()
    .map((k) => {
      let v = obj[k];
      if (v === null || v === undefined || v === "null" || v === "undefined") v = "";
      else if (Array.isArray(v))
        v = JSON.stringify(
          v.map((it) =>
            it && typeof it === "object"
              ? Object.fromEntries(
                  Object.keys(it)
                    .sort()
                    .map((kk) => [kk, it[kk]]),
                )
              : it,
          ),
        );
      return `${k}=${v}`;
    })
    .join("&");
}

async function api(method, path, body) {
  const res = await fetch(env.payos.endpoint + path, {
    method,
    headers: {
      "x-client-id": env.payos.clientId,
      "x-api-key": env.payos.apiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const json = await res.json().catch(() => null);
  if (!json) throw new Error(`payOS HTTP ${res.status}`);
  return json;
}

/** "2023-02-04 18:25:00" (giờ VN) → Date */
function vnDateTime(s) {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(String(s ?? ""));
  return m ? new Date(`${m[1]}T${m[2]}+07:00`) : null;
}

const fromTransaction = (txnRef, amount, t = {}) => ({
  txnRef,
  amount: Number(amount),
  responseCode: "00",
  transactionStatus: "",
  transactionNo: t.reference ?? "",
  bankCode: t.counterAccountBankName || t.counterAccountBankId || "",
  bankTranNo: "",
  cardType: "VietQR",
  payDate: vnDateTime(t.transactionDateTime),
});

export const payosGateway = {
  id: "vietqr",
  label: "VietQR",
  get enabled() {
    return env.payos.enabled;
  },
  get sandbox() {
    return false;
  },
  linkLifetimeMs: () => env.vnpay.expireMinutes * 60_000,

  /** payOS bắt buộc orderCode là SỐ nguyên, duy nhất → mốc thời gian (ms) × 100 + số ngẫu nhiên (< 2^53) */
  makeTxnRef: () => String(Date.now() * 100 + randomInt(100)),

  async createPayment({ txnRef, amount, code, returnUrl, buyer }) {
    const expireAt = new Date(Date.now() + this.linkLifetimeMs());
    // description: tối đa 9 ký tự với tài khoản ngân hàng không liên kết qua payOS → dùng mã đơn (8 ký tự)
    const body = {
      orderCode: Number(txnRef),
      amount,
      description: code.slice(0, 9),
      returnUrl,
      cancelUrl: returnUrl,
      expiredAt: Math.floor(expireAt.getTime() / 1000),
      ...(buyer?.name && { buyerName: buyer.name }),
      ...(buyer?.phone && { buyerPhone: buyer.phone }),
    };
    body.signature = hmac(
      `amount=${body.amount}&cancelUrl=${body.cancelUrl}&description=${body.description}` +
        `&orderCode=${body.orderCode}&returnUrl=${body.returnUrl}`,
    );
    const r = await api("POST", "/v2/payment-requests", body);
    if (r.code !== "00" || !r.data?.checkoutUrl)
      // declined: lỗi riêng của yêu cầu này (20 sai tham số, 231 trùng mã đơn) · rejected: cổng từ chối tài khoản
      // (hết hạn mức gói, key / kênh bị khóa…) → tạm ẩn VietQR
      throw Object.assign(
        new Error(`payOS từ chối tạo link (${r.code}: ${r.desc ?? "?"})`),
        ["20", "231"].includes(String(r.code)) ? { declined: true } : { rejected: true },
      );
    return {
      url: r.data.checkoutUrl,
      createDate: "",
      expireAt,
      providerRef: r.data.paymentLinkId ?? "",
    };
  },

  isLinkCurrent: () => true,

  /** Webhook (POST JSON {code, desc, success, data, signature}) — chữ ký trên object data */
  verifyCallback(input) {
    if (!env.payos.enabled || !input || typeof input !== "object") return { valid: false };
    const d = input.data;
    if (!d || typeof d !== "object" || !sameHash(hmac(dataString(d)), input.signature))
      return { valid: false };
    const data = fromTransaction(String(d.orderCode), d.amount, d);
    // webhook chỉ gửi khi có tiền vào (code "00"); mã khác → không coi là đã trả
    return { valid: true, data, outcome: d.code === "00" && input.code === "00" ? "paid" : null };
  },

  /** returnUrl / cancelUrl KHÔNG có chữ ký → chỉ lấy mã đơn, kết quả phải hỏi lại API (needsQuery) */
  verifyReturn(query) {
    const orderCode = String(query?.orderCode ?? "");
    if (!/^\d{1,16}$/.test(orderCode)) return { valid: false };
    return {
      valid: true,
      needsQuery: true,
      data: { txnRef: orderCode, responseCode: query.cancel === "true" ? "24" : "", amount: 0 },
      outcome: null,
      // id = paymentLinkId (chuỗi ngẫu nhiên payOS cấp) → chống đoán orderCode để xem / thao tác phiên của người khác
      linkId: String(query?.id ?? ""),
    };
  },

  async query(attempt) {
    const r = await api("GET", `/v2/payment-requests/${attempt.txnRef}`);
    if (r.code !== "00" || !r.data) return { state: "unknown", code: r.code, message: r.desc };
    const d = r.data;
    if (String(d.orderCode) !== attempt.txnRef)
      return { state: "unknown", code: "orderCode", message: "payOS trả về sai mã đơn" };
    const tx = Array.isArray(d.transactions) ? d.transactions.at(-1) : undefined;
    const data = fromTransaction(attempt.txnRef, d.amount, tx);
    switch (d.status) {
      case "PAID":
        // số tiền THỰC NHẬN (amount chỉ là số tiền website yêu cầu)
        return { state: "paid", data: { ...data, amount: Number(d.amountPaid ?? d.amount) } };
      case "CANCELLED":
        return { state: "failed", data: { ...data, responseCode: "24" } };
      case "EXPIRED":
        return { state: "expired", data };
      case "PENDING":
      case "PROCESSING":
        return { state: "pending", data };
      default:
        return { state: "unknown", code: d.status };
    }
  },

  /**
   * payOS chỉ cần HTTP 2xx; chữ ký sai → 400; lỗi phía website (99) → 500 để payOS gửi lại.
   * (Webhook thử khi đăng ký dùng mã đơn mẫu → "01" → vẫn trả 200)
   */
  ipnResponse: (code) => ({
    status: code === "97" ? 400 : code === "99" ? 500 : 200,
    body: { success: code !== "97" && code !== "99" },
  }),
};
