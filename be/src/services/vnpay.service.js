import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { env } from "../config/env.js";
import { toVnCompact } from "../utils/time.js";

/**
 * Client cấp thấp cho cổng VNPay (API 2.1.0): dựng URL thanh toán, kiểm chữ ký Return URL / IPN, gọi API truy vấn
 * giao dịch (querydr). KHÔNG đụng DB — logic đơn hàng nằm ở payment.service.js.
 *
 * Tài liệu: https://sandbox.vnpayment.vn/apis/docs/thanh-toan-pay/pay.html
 *           https://sandbox.vnpayment.vn/apis/docs/truy-van-hoan-tien/querydr&refund.html
 *
 * Mọi ngày giờ gửi / nhận từ VNPay là GIỜ VIỆT NAM dạng yyyyMMddHHmmss → luôn qua utils/time.js (không phụ thuộc
 * múi giờ máy chủ — máy chủ UTC mà gửi giờ máy chủ là VNPay báo "giao dịch hết hạn" ngay khi khách vừa mở trang).
 */

export const VNP_VERSION = "2.1.0";

/** Giá trị mã hóa giống bản mẫu Node.js / PHP của VNPay: encodeURIComponent, khoảng trắng → "+" */
const encode = (v) => encodeURIComponent(String(v)).replace(/%20/g, "+");

/**
 * Chuỗi ký của URL thanh toán / Return / IPN: tham số vnp_* sắp xếp tăng dần theo tên, key=value nối bằng &.
 * Giữ cả tham số RỖNG (VD vnp_CardType=) — VNPay ký cả chúng, bỏ đi là lệch chữ ký.
 */
function signData(params) {
  return Object.keys(params)
    .filter(
      (k) =>
        k.startsWith("vnp_") &&
        k !== "vnp_SecureHash" &&
        k !== "vnp_SecureHashType" &&
        params[k] !== undefined &&
        params[k] !== null,
    )
    .sort()
    .map((k) => `${encode(k)}=${encode(params[k])}`)
    .join("&");
}

const hmac512 = (data) =>
  createHmac("sha512", env.vnpay.hashSecret).update(Buffer.from(data, "utf8")).digest("hex");

/** So sánh chữ ký không lộ thời gian (chống dò chữ ký từng ký tự) */
function sameHash(a, b) {
  const x = Buffer.from(String(a ?? "").toLowerCase());
  const y = Buffer.from(String(b ?? "").toLowerCase());
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

/**
 * IP khách gửi VNPay (vnp_IpAddr, bắt buộc 7–45 ký tự).
 * "::ffff:1.2.3.4" → "1.2.3.4"; "::1" / không xác định → "127.0.0.1".
 */
export function normalizeIp(ip) {
  const v = String(ip ?? "")
    .trim()
    .replace(/^::ffff:/i, "");
  if (!isIP(v) || v === "::1") return "127.0.0.1";
  return v;
}

/**
 * Nội dung thanh toán: tiếng Việt KHÔNG DẤU, không ký tự đặc biệt (yêu cầu của VNPay), tối đa 255 ký tự.
 * "Thanh toán đơn MQ7K3P9X" → "Thanh toan don MQ7K3P9X"
 */
export function cleanOrderInfo(text) {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^0-9A-Za-z ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 255);
}

/**
 * Dựng URL thanh toán đã ký. Trả kèm createDate (giờ VN) — PHẢI lưu lại: API truy vấn giao dịch cần đúng giá trị
 * này (vnp_TransactionDate).
 */
export function buildPaymentUrl({ txnRef, amount, orderInfo, ipAddr, locale, returnUrl, now }) {
  if (!env.vnpay.enabled) throw new Error("VNPay chưa được cấu hình");
  if (!Number.isInteger(amount) || amount <= 0) throw new Error("Số tiền không hợp lệ");
  const created = now ?? new Date();
  const expireAt = new Date(created.getTime() + env.vnpay.expireMinutes * 60_000);
  const params = {
    vnp_Version: VNP_VERSION,
    vnp_Command: "pay",
    vnp_TmnCode: env.vnpay.tmnCode,
    vnp_Amount: String(amount * 100), // VNPay nhận số tiền × 100 (không có phần thập phân)
    vnp_CurrCode: "VND",
    vnp_TxnRef: txnRef,
    vnp_OrderInfo: cleanOrderInfo(orderInfo),
    vnp_OrderType: "other",
    vnp_Locale: locale === "en" ? "en" : "vn",
    vnp_ReturnUrl: returnUrl,
    vnp_IpAddr: normalizeIp(ipAddr),
    vnp_CreateDate: toVnCompact(created),
    vnp_ExpireDate: toVnCompact(expireAt),
    // VNPAYQR → mở thẳng màn quét mã QR (VNPay cho phép chính thức qua tham số này). Không gửi → khách tự chọn
    // QR / thẻ ATM nội địa / thẻ quốc tế trên trang VNPay (VNPAY_QR_ONLY=false).
    ...(env.vnpay.qrOnly && { vnp_BankCode: "VNPAYQR" }),
  };
  const query = signData(params);
  return {
    url: `${env.vnpay.paymentUrl}?${query}&vnp_SecureHash=${hmac512(query)}`,
    createDate: params.vnp_CreateDate,
    expireAt,
  };
}

/**
 * Kiểm chữ ký dữ liệu VNPay gửi về (query của Return URL / IPN).
 * Đúng → { valid: true, data } với data là các trường vnp_* đã chuẩn hoá; sai → { valid: false }.
 */
export function verifyCallback(query) {
  if (!env.vnpay.enabled || !query || typeof query !== "object") return { valid: false };
  // Express có thể đọc 1 tham số lặp lại thành mảng → coi là giả mạo
  const params = {};
  for (const [k, v] of Object.entries(query)) {
    if (!k.startsWith("vnp_")) continue;
    if (typeof v !== "string") return { valid: false };
    params[k] = v;
  }
  if (!sameHash(hmac512(signData(params)), params.vnp_SecureHash)) return { valid: false };
  if (params.vnp_TmnCode !== env.vnpay.tmnCode) return { valid: false };
  return {
    valid: true,
    data: {
      txnRef: params.vnp_TxnRef ?? "",
      amount: Number(params.vnp_Amount) / 100, // VND
      responseCode: params.vnp_ResponseCode ?? "",
      transactionStatus: params.vnp_TransactionStatus ?? "",
      transactionNo: params.vnp_TransactionNo ?? "",
      bankCode: params.vnp_BankCode ?? "",
      bankTranNo: params.vnp_BankTranNo ?? "",
      cardType: params.vnp_CardType ?? "",
      payDate: params.vnp_PayDate ?? "",
    },
  };
}

/** Giao dịch thanh toán THÀNH CÔNG theo quy ước VNPay */
export const isSuccess = ({ responseCode, transactionStatus }) =>
  responseCode === "00" && transactionStatus === "00";

/**
 * API truy vấn kết quả giao dịch (querydr) — nguồn sự thật khi IPN chưa tới (máy dev không có IPN, mạng VNPay
 * chậm…) hoặc khi admin bấm "Kiểm tra lại với VNPay".
 * Trả { ok: true, code, data } (code = vnp_ResponseCode của API: 00 thành công, 91 không tìm thấy, 94 trùng yêu
 * cầu…) hoặc ném lỗi khi mạng lỗi / chữ ký phản hồi sai.
 */
export async function queryTransaction({ txnRef, createDate, orderInfo }) {
  if (!env.vnpay.enabled) throw new Error("VNPay chưa được cấu hình");
  const req = {
    vnp_RequestId: `${Date.now().toString(36)}${randomBytes(6).toString("hex")}`.slice(0, 32),
    vnp_Version: VNP_VERSION,
    vnp_Command: "querydr",
    vnp_TmnCode: env.vnpay.tmnCode,
    vnp_TxnRef: txnRef,
    vnp_OrderInfo: cleanOrderInfo(orderInfo || `Truy van giao dich ${txnRef}`),
    vnp_TransactionDate: createDate, // = vnp_CreateDate lúc tạo link thanh toán (giờ VN)
    vnp_CreateDate: toVnCompact(new Date()),
    vnp_IpAddr: normalizeIp(env.vnpay.serverIp),
  };
  req.vnp_SecureHash = hmac512(
    [
      req.vnp_RequestId,
      req.vnp_Version,
      req.vnp_Command,
      req.vnp_TmnCode,
      req.vnp_TxnRef,
      req.vnp_TransactionDate,
      req.vnp_CreateDate,
      req.vnp_IpAddr,
      req.vnp_OrderInfo,
    ].join("|"),
  );

  const res = await fetch(env.vnpay.apiUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(req),
    signal: AbortSignal.timeout(15_000),
  });
  const r = await res.json().catch(() => null);
  if (!res.ok || !r) throw new Error(`VNPay querydr HTTP ${res.status}`);

  // Phản hồi lỗi định dạng / checksum (02, 03, 97…) có thể không kèm chữ ký → chỉ dùng mã, không dùng dữ liệu
  const code = String(r.vnp_ResponseCode ?? "");
  if (code !== "00") return { ok: true, code, message: r.vnp_Message ?? "", data: null };

  const expected = hmac512(
    [
      r.vnp_ResponseId,
      r.vnp_Command,
      r.vnp_ResponseCode,
      r.vnp_Message,
      r.vnp_TmnCode,
      r.vnp_TxnRef,
      r.vnp_Amount,
      r.vnp_BankCode,
      r.vnp_PayDate,
      r.vnp_TransactionNo,
      r.vnp_TransactionType,
      r.vnp_TransactionStatus,
      r.vnp_OrderInfo,
      r.vnp_PromotionCode,
      r.vnp_PromotionAmount,
    ]
      .map((v) => v ?? "")
      .join("|"),
  );
  if (!sameHash(expected, r.vnp_SecureHash) || r.vnp_TxnRef !== txnRef)
    throw new Error("VNPay querydr: chữ ký phản hồi không hợp lệ");

  return {
    ok: true,
    code,
    message: r.vnp_Message ?? "",
    data: {
      txnRef: r.vnp_TxnRef,
      amount: Number(r.vnp_Amount) / 100,
      responseCode: "00",
      transactionStatus: String(r.vnp_TransactionStatus ?? ""),
      transactionNo: String(r.vnp_TransactionNo ?? ""),
      bankCode: r.vnp_BankCode ?? "",
      bankTranNo: "",
      cardType: "",
      payDate: r.vnp_PayDate ?? "",
    },
  };
}
