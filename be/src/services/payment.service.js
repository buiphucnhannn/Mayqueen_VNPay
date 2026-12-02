import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { checkoutSessionRepository as sessions } from "../repositories/checkout-session.repository.js";
import { orderRepository } from "../repositories/order.repository.js";
import { ApiError } from "../utils/ApiError.js";
import { fromVnCompact } from "../utils/time.js";
import { notifyService } from "./notify.service.js";
import { buildPaymentUrl, isSuccess, queryTransaction, verifyCallback } from "./vnpay.service.js";

/**
 * Thanh toán: COD (thu khi giao) hoặc trả trước qua CỔNG VNPAY (QR ngân hàng / thẻ ATM nội địa / thẻ quốc tế).
 *
 * Luồng VNPay — ĐƠN HÀNG CHỈ ĐƯỢC TẠO KHI ĐÃ TRẢ TIỀN:
 *  1. Khách bấm thanh toán → tạo PHIÊN THANH TOÁN (checkout-session.model.js: giỏ hàng đã chốt + mã đơn giữ sẵn +
 *     link VNPay đã ký) → trình duyệt chuyển sang VNPay. Chưa có đơn nào.
 *  2. VNPay gọi IPN (máy chủ → máy chủ) báo kết quả → trả tiền thành công → TẠO ĐƠN (cùng mã) + email admin.
 *  3. Khách được đưa về Return URL → kiểm chữ ký, chốt kết quả nếu IPN chưa tới (máy dev / IPN chậm) → hiện kết quả.
 *  4. Job đối soát mỗi 5 phút: phiên có link đã hết hạn mà vẫn "chờ" → hỏi VNPay để chốt.
 * Khách hủy / không trả → không có đơn, admin không thấy gì; phiên tự xóa sau vài ngày.
 * KHÔNG có bước duyệt tay: chỉ dữ liệu có chữ ký của VNPay mới đổi được trạng thái tiền.
 */

export const PAYMENT = Object.freeze({ COD: "cod", VNPAY: "vnpay", BANK_LEGACY: "bank_transfer" });

/** Đơn rất cũ không có paymentStatus → coi như chưa trả */
export const paymentStatusOf = (order) => order?.paymentStatus ?? "unpaid";
export const isPaid = (order) => paymentStatusOf(order) === "paid";

/** Phí ship: trả trước qua VNPay → luôn miễn phí; COD → miễn phí khi đủ ngưỡng */
export function shippingFeeFor(subtotal, paymentMethod) {
  if (paymentMethod === PAYMENT.VNPAY) return 0;
  return subtotal >= env.order.freeShipThreshold ? 0 : env.order.shippingFee;
}

/** Phiên còn cho khách thanh toán (lại) được: chưa trả, chưa bị thay thế, chưa quá hạn giữ giỏ */
export const canRetrySession = (s) =>
  Boolean(s) &&
  !isPaid(s) &&
  s.status === "open" &&
  Date.now() - new Date(s.createdAt).getTime() < env.vnpay.unpaidCancelHours * 3600_000;

export const vnpayUnavailable = () =>
  new ApiError(422, "Thanh toán qua VNPay tạm thời chưa hỗ trợ", {
    code: "PAYMENT_METHOD_UNAVAILABLE",
    details: [{ field: "body.paymentMethod" }],
  });

const sessionExpired = () =>
  new ApiError(409, "Phiên thanh toán đã hết hạn, vui lòng đặt lại", { code: "SESSION_EXPIRED" });

// ---------------------------------------------------------------------------------------------------------------
// Mã thanh toán lại (retryToken): trang kết quả VNPay không biết SĐT khách → server cấp 1 chữ ký theo mã phiên để
// khách bấm "Thanh toán lại" mà không phải nhập SĐT. Chỉ cho phép tạo link trả tiền cho CHÍNH phiên đó (vô hại).
// ---------------------------------------------------------------------------------------------------------------
const tokenKey = createHmac("sha256", env.jwt.refreshSecret).update("mq-vnpay-retry-v1").digest();
const tokenFor = (code) =>
  createHmac("sha256", tokenKey).update(code).digest("base64url").slice(0, 32);

export function verifyRetryToken(code, token) {
  const want = Buffer.from(tokenFor(code));
  const got = Buffer.from(String(token ?? ""));
  return want.length === got.length && timingSafeEqual(want, got);
}

// ---------------------------------------------------------------------------------------------------------------
// Tạo link thanh toán
// ---------------------------------------------------------------------------------------------------------------
const RETURN_PATH = { vi: "/thanh-toan/vnpay", en: "/en/checkout/vnpay" };
const MAX_ATTEMPTS = 30; // mỗi phiên tối đa 30 lần mở cổng (mã giao dịch = mã đơn + 2 số)

/**
 * Tên miền trả khách về: đúng tên miền khách đang dùng nếu nằm trong danh sách cho phép (2 tên miền
 * mayqueenslim.com / mayqueen.vn), máy dev nhận localhost. KHÔNG tin tên miền tùy ý trong header (chống chuyển
 * hướng khách sang trang lạ sau khi trả tiền).
 */
function returnOrigin(requestOrigin) {
  const list = env.vnpay.returnOrigins;
  const origin = String(requestOrigin ?? "").replace(/\/+$/, "");
  if (origin && list.includes(origin)) return origin;
  if (!env.isProd && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return origin;
  if (list[0]) return list[0];
  if (!env.isProd) return "http://localhost:3000";
  throw ApiError.unavailable(
    "Chưa cấu hình VNPAY_RETURN_ORIGINS / PUBLIC_SITE_URL",
    "VNPAY_NOT_CONFIGURED",
  );
}

/** 1 lần mở cổng VNPay: mã giao dịch = mã đơn + số thứ tự 2 chữ số (VD MQ7K3P9X01) */
export function newAttempt(session, { attemptNo, ip, lang, origin }) {
  if (!env.vnpay.enabled) throw vnpayUnavailable();
  const txnRef = `${session.code}${String(attemptNo).padStart(2, "0")}`;
  const { url, createDate, expireAt } = buildPaymentUrl({
    txnRef,
    amount: session.total,
    orderInfo: `Thanh toan don hang ${session.code}`,
    ipAddr: ip,
    locale: lang,
    returnUrl: `${returnOrigin(origin)}${RETURN_PATH[lang] ?? RETURN_PATH.vi}`,
  });
  return { txnRef, amount: session.total, createDate, expireAt, url, status: "pending" };
}

/**
 * Link còn dùng được ít nhất 1 phút nữa → trả lại link cũ (khách bấm lại / tải lại trang không sinh mã mới).
 * Link phải KHỚP cấu hình hiện tại (mở thẳng QR hay không): đổi VNPAY_QR_ONLY / deploy bản mới thì link tạo trước
 * đó không được dùng lại (VD link cũ ép QR trên sandbox → VNPay báo lỗi 76) → tạo link mới.
 */
const reusableUrl = (attempt) =>
  attempt?.status === "pending" &&
  attempt.url &&
  attempt.url.includes("vnp_BankCode=VNPAYQR") === env.vnpay.qrOnly &&
  new Date(attempt.expireAt).getTime() - Date.now() > 60_000
    ? attempt.url
    : null;

/** Link VNPay còn dùng được của phiên (null → cần xin link mới qua retryPayment) */
export function paymentLinkFor(session) {
  if (!canRetrySession(session)) return null;
  return reusableUrl(session.vnpay?.attempts?.at(-1));
}

/**
 * Khách bấm "Thanh toán lại" (trang kết quả / bấm thanh toán lần nữa ở trang đặt hàng). Xác thực bằng SĐT đặt hàng
 * HOẶC retryToken. → { paid: true } nếu thực ra đã trả; { paymentUrl } để chuyển sang VNPay.
 */
export async function retryPayment({ code, phone, token, ip, lang, origin }) {
  if (!env.vnpay.enabled) throw vnpayUnavailable();
  let s = await sessions.findByCode(code, { withUrl: true });
  const allowed = s && (s.customer.phone === phone || verifyRetryToken(s.code, token));
  if (!allowed) throw ApiError.notFound("Order not found");
  if (isPaid(s)) return { orderId: s.code, paid: true };
  if (!canRetrySession(s)) throw sessionExpired();

  const latest = s.vnpay?.attempts?.at(-1);
  const again = reusableUrl(latest);
  if (again) return { orderId: s.code, paymentUrl: again };

  // Link trước còn "chờ" nhưng đã hết hạn → hỏi VNPay trước (có thể khách đã trả ở tab khác) để không thu 2 lần
  if (latest?.status === "pending") {
    s = (await reconcile(s, { txnRef: latest.txnRef })) ?? s;
    if (isPaid(s)) return { orderId: s.code, paid: true };
  }

  const count = s.vnpay?.attempts?.length ?? 0;
  if (count >= MAX_ATTEMPTS)
    throw new ApiError(429, "Đã thử thanh toán quá nhiều lần, vui lòng gọi hotline", {
      code: "TOO_MANY_ATTEMPTS",
    });
  const attempt = newAttempt(s, { attemptNo: count + 1, ip, lang: lang ?? s.lang, origin });
  const updated = await sessions.pushVnpayAttempt(s._id, attempt, count);
  if (!updated) {
    // tab khác vừa tạo link / tiền vừa về → đọc lại
    const fresh = await sessions.findByCode(code, { withUrl: true });
    if (isPaid(fresh)) return { orderId: code, paid: true };
    const url = paymentLinkFor(fresh);
    if (url) return { orderId: code, paymentUrl: url };
    throw sessionExpired();
  }
  return { orderId: updated.code, paymentUrl: attempt.url };
}

// ---------------------------------------------------------------------------------------------------------------
// Ghi nhận kết quả (dùng chung cho IPN, Return URL, truy vấn giao dịch)
// ---------------------------------------------------------------------------------------------------------------
const SOURCE_LABEL = { ipn: "IPN", return: "Return URL", querydr: "Truy vấn VNPay" };

/** Phiên đã trả tiền → TẠO ĐƠN (idempotent) + email admin đúng 1 lần (chỉ lần thật sự tạo đơn) */
async function ensureOrder(session) {
  const { order, created } = await orderRepository.createFromSession(session);
  if (created) {
    logger.info(
      { event: "order.created_paid", code: order.code },
      `[vnpay] tạo đơn ${order.code} (đã thanh toán)`,
    );
    notifyService.newOrder(order);
  }
  return order;
}

/**
 * Áp kết quả 1 giao dịch vào phiên. outcome: "paid" | "failed" | "expired"; data: trường giao dịch đã kiểm chữ ký.
 * Trả { code, session } — code theo bảng RspCode của IPN: 00 ghi nhận, 01 không có, 02 đã ghi nhận, 04 sai tiền.
 */
async function applyResult(session, txnRef, outcome, data, source) {
  const attempt = session.vnpay?.attempts?.find((a) => a.txnRef === txnRef);
  if (!attempt) return { code: "01", session };
  if (Math.round(data.amount) !== attempt.amount) {
    logger.error(
      { event: "vnpay.amount_mismatch", code: session.code, txnRef, got: data.amount },
      `[vnpay] SAI SỐ TIỀN phiên ${session.code}: VNPay báo ${data.amount}, phiên ${attempt.amount}`,
    );
    return { code: "04", session };
  }
  const fields = {
    responseCode: data.responseCode,
    transactionStatus: data.transactionStatus,
    transactionNo: data.transactionNo,
    bankCode: data.bankCode,
    bankTranNo: data.bankTranNo,
    cardType: data.cardType,
    payDate: fromVnCompact(data.payDate),
  };

  if (outcome === "paid") {
    if (isPaid(session)) {
      await ensureOrder(session); // tự chữa lành: phiên đã trả mà đơn chưa có (sự cố giữa 2 bước)
      if (attempt.status === "paid") return { code: "02", session };
      // Khách trả 2 lần (2 tab / bấm thanh toán lại khi lần trước đang xử lý) → giữ lại để hoàn tiền
      const note = `Thanh toán trùng: khách trả thêm ${attempt.amount.toLocaleString("vi-VN")}₫ (mã giao dịch VNPay ${data.transactionNo || "?"}) cho đơn đã thanh toán — cần hoàn lại cho khách qua trang quản trị VNPay.`;
      const updated = await sessions.recordExtraPayment(session, txnRef, fields, { source, note });
      if (!updated) return { code: "02", session };
      const order = await orderRepository.appendPaymentHistory(session.code, {
        status: "paid",
        at: new Date(),
        source,
        txnRef,
        note,
      });
      logger.warn(
        { event: "vnpay.duplicate_payment", code: session.code, txnRef },
        `[vnpay] ${note}`,
      );
      if (order) notifyService.paymentAlert(order, note);
      return { code: "00", session: updated };
    }
    // ghi chú cho người đọc (admin / email); nguồn kỹ thuật (IPN / querydr…) đã lưu riêng ở trường source + log
    const bank =
      data.bankCode && !["VNPAYQR", "VNBANK", "INTCARD"].includes(data.bankCode)
        ? ` (${data.bankCode})`
        : "";
    const note = `Khách thanh toán thành công qua VNPay${bank}`;
    const updated = await sessions.markPaid(session, txnRef, fields, { source, note });
    const paid = updated ?? (await sessions.findByTxnRef(txnRef));
    if (paid && isPaid(paid)) await ensureOrder(paid);
    if (updated)
      logger.info(
        { event: "vnpay.paid", code: session.code, txnRef, source },
        `[vnpay] phiên ${session.code} đã thanh toán (${SOURCE_LABEL[source] ?? source})`,
      );
    return { code: updated ? "00" : "02", session: paid ?? session };
  }

  // thất bại / hết hạn
  if (attempt.status !== "pending") return { code: "02", session };
  const note =
    outcome === "expired"
      ? "Hết thời gian thanh toán"
      : `Thanh toán chưa thành công (mã ${data.responseCode || data.transactionStatus || "?"})`;
  const updated = await sessions.markAttemptUnpaid(session, txnRef, outcome, fields, {
    source,
    note,
  });
  return { code: "00", session: updated ?? session };
}

/** Kết quả IPN / Return URL → outcome */
function callbackOutcome(data) {
  if (isSuccess(data)) return "paid";
  if (data.responseCode === "11") return "expired";
  // 07: "trừ tiền thành công, giao dịch bị nghi ngờ" — KHÔNG tự coi là trả hay hủy, để truy vấn / VNPay xử lý
  if (data.responseCode === "07" || data.transactionStatus === "07") return null;
  return "failed";
}

const attemptExpired = (attempt) => Date.now() > new Date(attempt.expireAt).getTime() + 60_000;
// VNPay không trả lời rõ (API lỗi / mạng / sandbox không hỗ trợ truy vấn) mà link đã hết hạn lâu → chốt "hết hạn".
// An toàn: VNPay không nhận thanh toán sau vnp_ExpireDate; lỡ IPN báo đã trả về muộn → vẫn ghi nhận + tạo đơn.
const GIVE_UP_AFTER_EXPIRE_MS = 30 * 60_000;

// Không hỏi VNPay về cùng 1 giao dịch dồn dập (khách F5 trang kết quả, IPN + job chạy cùng lúc)
const lastQueried = new Map();
const QUERY_GAP_MS = 8_000;
function throttled(txnRef) {
  const now = Date.now();
  if (now - (lastQueried.get(txnRef) ?? 0) < QUERY_GAP_MS) return true;
  lastQueried.set(txnRef, now);
  if (lastQueried.size > 5_000)
    for (const [k, t] of lastQueried) if (now - t > 10 * 60_000) lastQueried.delete(k);
  return false;
}

/**
 * Hỏi VNPay (querydr) kết quả lần thanh toán còn "chờ" rồi áp vào phiên. Trả phiên mới nhất. KHÔNG ném lỗi:
 * mạng / API VNPay lỗi = "chưa rõ" (giữ nguyên, hoặc chốt hết hạn khi link đã quá hạn lâu).
 */
export async function reconcile(session, { source = "querydr", txnRef } = {}) {
  const attempts = session.vnpay?.attempts ?? [];
  const attempt = txnRef ? attempts.find((a) => a.txnRef === txnRef) : attempts.at(-1);
  if (!attempt || attempt.status !== "pending" || isPaid(session)) return session;
  if (throttled(attempt.txnRef)) return session;

  let r;
  try {
    r = await queryTransaction({
      txnRef: attempt.txnRef,
      createDate: attempt.createDate,
      orderInfo: `Truy van don hang ${session.code}`,
    });
  } catch (err) {
    r = { code: "NETWORK", message: err.message };
  }

  if (r.code === "00" && r.data) {
    const st = r.data.transactionStatus;
    if (st === "00")
      return (await applyResult(session, attempt.txnRef, "paid", r.data, source)).session;
    if (st === "02")
      return (await applyResult(session, attempt.txnRef, "failed", r.data, source)).session;
    if (st === "01" && attemptExpired(attempt))
      return (await applyResult(session, attempt.txnRef, "expired", r.data, source)).session;
    if (st !== "01")
      logger.warn(
        { event: "vnpay.unusual_status", code: session.code, txnRef: attempt.txnRef, status: st },
        `[vnpay] giao dịch ${attempt.txnRef} có trạng thái ${st} — kiểm tra trên trang quản trị VNPay`,
      );
    return session;
  }
  const gaveUp = Date.now() > new Date(attempt.expireAt).getTime() + GIVE_UP_AFTER_EXPIRE_MS;
  // 91: VNPay không có giao dịch này = khách chưa thanh toán (đóng trang / chưa chọn ngân hàng)
  if ((r.code === "91" && attemptExpired(attempt)) || gaveUp)
    return (
      await applyResult(
        session,
        attempt.txnRef,
        "expired",
        { amount: attempt.amount, responseCode: r.code === "91" ? "91" : "" },
        source,
      )
    ).session;
  if (!["91", "94"].includes(r.code))
    logger.warn(
      { event: "vnpay.querydr_error", code: session.code, rsp: r.code, msg: r.message },
      `[vnpay] truy vấn giao dịch ${attempt.txnRef} chưa có kết quả (${r.code}: ${r.message})`,
    );
  return session;
}

// ---------------------------------------------------------------------------------------------------------------
// IPN + Return URL
// ---------------------------------------------------------------------------------------------------------------
const IPN_MESSAGES = {
  "00": "Confirm Success",
  "01": "Order not found",
  "02": "Order already confirmed",
  "04": "invalid amount",
  97: "Invalid signature",
  99: "Unknow error",
};
const ipnReply = (RspCode) => ({ RspCode, Message: IPN_MESSAGES[RspCode] });

/**
 * VNPay gọi IPN (GET, máy chủ → máy chủ). LUÔN trả JSON {RspCode, Message}:
 * 00 / 02 → VNPay dừng; 01 / 04 / 97 / 99 → VNPay gọi lại (tối đa 10 lần, cách 5 phút).
 */
export async function handleIpn(query) {
  try {
    const v = verifyCallback(query);
    if (!v.valid) return ipnReply("97");
    const session = await sessions.findByTxnRef(v.data.txnRef);
    if (!session) return ipnReply("01");
    const outcome = callbackOutcome(v.data);
    if (!outcome) {
      logger.warn(
        { event: "vnpay.suspicious", code: session.code, txnRef: v.data.txnRef },
        `[vnpay] IPN báo giao dịch nghi ngờ (07) cho phiên ${session.code} — kiểm tra trên trang quản trị VNPay`,
      );
      return ipnReply("00");
    }
    const { code } = await applyResult(session, v.data.txnRef, outcome, v.data, "ipn");
    return ipnReply(code);
  } catch (err) {
    logger.error({ err, event: "vnpay.ipn_error" }, "[vnpay] lỗi xử lý IPN");
    return ipnReply("99");
  }
}

/**
 * Khách được VNPay đưa về website. Chữ ký sai → 400. Đúng → chốt kết quả (hỏi VNPay nếu IPN chưa tới; VNPay không
 * trả lời được → dùng chính dữ liệu đã ký trong URL, đã chứng minh do VNPay tạo) rồi trả thông tin hiển thị.
 */
export async function handleReturn(query) {
  const v = verifyCallback(query);
  if (!v.valid)
    throw new ApiError(400, "Dữ liệu thanh toán không hợp lệ", { code: "INVALID_SIGNATURE" });
  let s = await sessions.findByTxnRef(v.data.txnRef);
  if (!s) throw ApiError.notFound("Order not found");

  const stillPending = () =>
    s.vnpay.attempts.find((a) => a.txnRef === v.data.txnRef)?.status === "pending";
  if (stillPending()) s = await reconcile(s, { txnRef: v.data.txnRef });
  if (stillPending()) {
    const outcome = callbackOutcome(v.data);
    if (outcome) s = (await applyResult(s, v.data.txnRef, outcome, v.data, "return")).session;
  }

  const paid = isPaid(s);
  const retry = canRetrySession(s);
  // Trạng thái hiển thị = kết quả của CHÍNH giao dịch trong URL (đã trả bằng lần nào cũng là "paid"). KHÔNG dùng
  // trạng thái chung của phiên: khách hủy lần 1 → bấm "Thanh toán lại" (lần 2 đang chờ) → bấm Back của trình duyệt
  // về lại URL kết quả lần 1 + F5 → phải thấy "chưa thành công" của lần 1, không phải "đang chờ" của lần 2.
  const attemptStatus = s.vnpay.attempts.find((a) => a.txnRef === v.data.txnRef)?.status;
  return {
    orderId: s.code, // đã thanh toán: mã đơn hàng; chưa: chưa có đơn nào
    total: s.total,
    lang: s.lang ?? "vi",
    paymentMethod: PAYMENT.VNPAY,
    paymentStatus: paid ? "paid" : (attemptStatus ?? paymentStatusOf(s)),
    orderCreated: paid, // chỉ có ĐƠN HÀNG khi đã thanh toán
    paidAt: s.paidAt ?? null,
    // kết quả của CHÍNH lần thanh toán khách vừa làm (khách hủy → 24, hết hạn → 11…) để hiện câu dễ hiểu
    responseCode: v.data.responseCode,
    transactionNo: v.data.transactionNo,
    bankCode: v.data.bankCode,
    canRetry: retry,
    ...(retry && { retryToken: tokenFor(s.code) }),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Job đối soát định kỳ
// ---------------------------------------------------------------------------------------------------------------
const RECONCILE_EVERY_MS = 5 * 60_000;
const STALE_GRACE_MS = 2 * 60_000;
let running = false;

export async function runReconcile() {
  if (!env.vnpay.enabled || running) return;
  running = true;
  const now = new Date();
  try {
    for (const s of await sessions.findStalePending(now, STALE_GRACE_MS)) {
      try {
        await reconcile(s);
      } catch (err) {
        logger.warn({ err: err.message, code: s.code }, "[vnpay] đối soát lỗi");
      }
    }
    // dữ liệu cũ: đơn VNPay chưa trả tiền tạo trước khi có phiên thanh toán → tự hủy khi quá hạn
    const hours = env.vnpay.unpaidCancelHours;
    for (const o of await orderRepository.findLegacyUnpaid(new Date(now - hours * 3600_000))) {
      const done = await orderRepository.cancelUnpaid(
        o._id,
        `Tự hủy: quá ${hours} giờ chưa thanh toán VNPay`,
      );
      if (done)
        logger.info({ event: "order.auto_cancel", code: o.code }, `[vnpay] tự hủy đơn ${o.code}`);
    }
  } catch (err) {
    logger.warn({ err, event: "vnpay.reconcile_failed" }, "[vnpay] job đối soát lỗi");
  } finally {
    running = false;
  }
}

export function startReconcileSchedule() {
  if (!env.vnpay.enabled) return;
  setTimeout(runReconcile, 30_000).unref();
  setInterval(runReconcile, RECONCILE_EVERY_MS).unref();
}
