import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../../config/env.js";

/**
 * Adapter ví MoMo (Payment Gateway API v2). Chuỗi ký lấy theo mã mẫu chính thức của MoMo
 * (github.com/momo-wallet/payment: nodejs/MoMo.js, php/PayMoMo/ipn_momo.php):
 *   tạo giao dịch: accessKey&amount&extraData&ipnUrl&orderId&orderInfo&partnerCode&redirectUrl&requestId&requestType
 *   IPN / redirect: accessKey&amount&extraData&message&orderId&orderInfo&orderType&partnerCode&payType&requestId
 *                   &responseTime&resultCode&transId
 *   truy vấn:       accessKey&orderId&partnerCode&requestId
 * HMAC-SHA256 bằng secretKey, hex.
 */
const sign = (raw) => createHmac("sha256", env.momo.secretKey).update(raw, "utf8").digest("hex");

function sameHash(a, b) {
  const x = Buffer.from(String(a ?? "").toLowerCase());
  const y = Buffer.from(String(b ?? "").toLowerCase());
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/** Không dấu, chỉ chữ / số / khoảng trắng — tránh lệch chữ ký do mã hoá ký tự đặc biệt */
const plain = (s) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^0-9A-Za-z ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

async function post(path, body) {
  const res = await fetch(env.momo.endpoint + path, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=UTF-8", Accept: "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // MoMo trả HTML (VD 403 của tường lửa) → báo rõ
  }
  if (!json) throw new Error(`MoMo HTTP ${res.status}`);
  return json;
}

/**
 * resultCode → kết quả. 0 = thành công; 1000 (đã khởi tạo, chờ khách xác nhận), 7000 / 7002 (đang xử lý), 9000 (đã
 * xác nhận, chờ capture) = "pending"; 1005 = hết hạn; CHỈ các mã khách / ngân hàng từ chối rõ ràng = "failed".
 * Mã khác (bảo trì, lỗi hệ thống MoMo, sai tham số…) = null (CHƯA RÕ): không coi là thất bại — link MoMo có thể vẫn
 * trả được, coi là thất bại sẽ cho tạo link mới → khách có thể trả 2 lần.
 */
const FAILED_CODES = [1001, 1002, 1003, 1004, 1006, 1007, 1017, 1026, 2019, 4001, 4100];
function outcomeOf(code) {
  const c = Number(code);
  if (c === 0) return "paid";
  if ([1000, 7000, 7002, 9000].includes(c)) return "pending";
  if (c === 1005) return "expired";
  if (FAILED_CODES.includes(c)) return "failed";
  return null;
}
// Lỗi khi TẠO giao dịch chỉ do chính yêu cầu này (sai định dạng, số tiền ngoài hạn mức, trùng mã…) — KHÔNG phải cổng
// hỏng → không tạm ẩn MoMo với mọi khách
const REQUEST_ERRORS = [20, 21, 22, 40, 41, 42, 43];

const IPN_FIELDS = [
  "amount",
  "extraData",
  "message",
  "orderId",
  "orderInfo",
  "orderType",
  "partnerCode",
  "payType",
  "requestId",
  "responseTime",
  "resultCode",
  "transId",
];

export const momoGateway = {
  id: "momo",
  label: "MoMo",
  get enabled() {
    return env.momo.enabled;
  },
  get sandbox() {
    return env.momo.sandbox;
  },
  // Link MoMo không tự đặt hạn → coi như còn dùng tối đa 100 phút (mặc định của MoMo); dài hơn thực tế thì chỉ là
  // chờ đối soát lâu hơn, ngắn hơn mới nguy hiểm (tạo link mới trong khi link cũ vẫn trả được → khách trả 2 lần).
  linkLifetimeMs: () => 100 * 60_000,

  makeTxnRef: (code, attemptNo) => `${code}${String(attemptNo).padStart(2, "0")}`,

  async createPayment({ txnRef, amount, code, lang, returnUrl, ipnUrl }) {
    const requestId = `${txnRef}${Date.now()}`;
    const orderInfo = plain(`Thanh toan don hang ${code}`);
    const extraData = "";
    const requestType = env.momo.requestType;
    const raw =
      `accessKey=${env.momo.accessKey}&amount=${amount}&extraData=${extraData}&ipnUrl=${ipnUrl}` +
      `&orderId=${txnRef}&orderInfo=${orderInfo}&partnerCode=${env.momo.partnerCode}` +
      `&redirectUrl=${returnUrl}&requestId=${requestId}&requestType=${requestType}`;
    const r = await post("/v2/gateway/api/create", {
      partnerCode: env.momo.partnerCode,
      partnerName: "Mayqueen Slim",
      storeId: "MayqueenSlim",
      requestId,
      amount,
      orderId: txnRef,
      orderInfo,
      redirectUrl: returnUrl,
      ipnUrl,
      lang: lang === "en" ? "en" : "vi",
      requestType,
      autoCapture: true,
      extraData,
      signature: sign(raw),
    });
    if (Number(r.resultCode) !== 0 || !r.payUrl) {
      const perRequest = REQUEST_ERRORS.includes(Number(r.resultCode));
      // declined: lỗi riêng của yêu cầu này · rejected: cổng từ chối tài khoản (hạn mức, key, bị khóa…)
      throw Object.assign(
        new Error(`MoMo từ chối tạo giao dịch (${r.resultCode}: ${r.message ?? "?"})`),
        perRequest ? { declined: true } : { rejected: true },
      );
    }
    return {
      url: r.payUrl,
      createDate: "",
      expireAt: new Date(Date.now() + this.linkLifetimeMs()),
      providerRef: requestId,
    };
  },

  isLinkCurrent: () => true,

  /** IPN (POST JSON) và redirect (GET query) dùng CHUNG chữ ký */
  verifyCallback(input) {
    if (!env.momo.enabled || !input || typeof input !== "object") return { valid: false };
    const p = {};
    for (const k of [...IPN_FIELDS, "signature"]) {
      const v = input[k];
      if (v !== undefined && typeof v === "object") return { valid: false };
      p[k] = v === undefined || v === null ? "" : String(v);
    }
    const raw = `accessKey=${env.momo.accessKey}&${IPN_FIELDS.map((k) => `${k}=${p[k]}`).join("&")}`;
    if (!sameHash(sign(raw), p.signature) || p.partnerCode !== env.momo.partnerCode)
      return { valid: false };
    const data = {
      txnRef: p.orderId,
      amount: Number(p.amount),
      responseCode: p.resultCode,
      transactionStatus: "",
      transactionNo: p.transId,
      bankCode: "MOMO",
      bankTranNo: "",
      cardType: p.payType, // qr / webApp / app / napas / credit…
      payDate: /^\d{10,13}$/.test(p.responseTime) ? new Date(Number(p.responseTime)) : null,
    };
    const out = outcomeOf(p.resultCode);
    return { valid: true, data, outcome: out === "pending" ? null : out };
  },
  verifyReturn(query) {
    return this.verifyCallback(query);
  },

  async query(attempt) {
    const requestId = `${attempt.txnRef}Q${Date.now()}`;
    const raw = `accessKey=${env.momo.accessKey}&orderId=${attempt.txnRef}&partnerCode=${env.momo.partnerCode}&requestId=${requestId}`;
    const r = await post("/v2/gateway/api/query", {
      partnerCode: env.momo.partnerCode,
      requestId,
      orderId: attempt.txnRef,
      lang: "vi",
      signature: sign(raw),
    });
    const code = r.resultCode ?? r.errorCode;
    if (code === undefined) return { state: "unknown", code: "?", message: r.message };
    if (r.orderId && r.orderId !== attempt.txnRef)
      return { state: "unknown", code: "orderId", message: "MoMo trả về sai mã giao dịch" };
    const data = {
      txnRef: attempt.txnRef,
      amount: Number(r.amount),
      responseCode: String(code),
      transactionStatus: "",
      transactionNo: r.transId ? String(r.transId) : "",
      bankCode: "MOMO",
      bankTranNo: "",
      cardType: r.payType ?? "",
      payDate: r.responseTime ? new Date(Number(r.responseTime)) : null,
    };
    // 42: không tìm thấy giao dịch (khách chưa mở / chưa xác nhận) — coi như "chưa có giao dịch"
    if (Number(code) === 42) return { state: "notfound" };
    const out = outcomeOf(code);
    // báo đã trả mà thiếu số tiền → chưa đủ căn cứ chốt
    if (out === "paid" && !Number.isFinite(data.amount))
      return { state: "unknown", code: "amount", message: "MoMo không trả số tiền" };
    if (out === "paid") return { state: "paid", data };
    if (out === "expired") return { state: "expired", data };
    if (out === "failed") return { state: "failed", data };
    if (out === "pending") return { state: "pending", data };
    return { state: "unknown", code: String(code), message: r.message };
  },

  /** MoMo chỉ cần HTTP 204. Chữ ký sai → 400; lỗi phía website (99) → 500 để MoMo GỬI LẠI IPN */
  ipnResponse: (code) => ({
    status: code === "97" ? 400 : code === "99" ? 500 : 204,
    body: null,
  }),
};
