import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { orderRepository } from "../repositories/order.repository.js";
import { ApiError } from "../utils/ApiError.js";
import { fromVnCompact } from "../utils/time.js";
import { notifyService } from "./notify.service.js";
import { buildPaymentUrl, isSuccess, queryTransaction, verifyCallback } from "./vnpay.service.js";

/**
 * Thanh toán: COD (thu khi giao) hoặc trả trước qua CỔNG VNPAY (QR ngân hàng / thẻ ATM nội địa / thẻ quốc tế).
 *
 * Luồng VNPay:
 *  1. Khách đặt hàng → đơn được tạo với paymentStatus "pending" + link VNPay đã ký → trình duyệt chuyển sang VNPay.
 *  2. VNPay gọi IPN (máy chủ → máy chủ) báo kết quả → ghi nhận "paid" / "failed". ĐÂY là nguồn chính.
 *  3. Khách được đưa về Return URL → kiểm chữ ký, hỏi lại VNPay (querydr) nếu đơn còn "pending" (IPN chưa tới /
 *     máy dev không nhận được IPN) → hiện kết quả.
 *  4. Job đối soát mỗi 5 phút: link hết hạn mà vẫn "pending" → hỏi VNPay để chốt; đơn chưa trả tiền quá
 *     VNPAY_UNPAID_CANCEL_HOURS → tự hủy.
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

/** Đơn VNPay còn cho khách thanh toán (lại) được không */
export const canPayOnline = (order) =>
  order?.paymentMethod === PAYMENT.VNPAY && !isPaid(order) && order.status !== "cancelled";

export const vnpayUnavailable = () =>
  new ApiError(422, "Thanh toán qua VNPay tạm thời chưa hỗ trợ", {
    code: "PAYMENT_METHOD_UNAVAILABLE",
    details: [{ field: "body.paymentMethod" }],
  });

// ---------------------------------------------------------------------------------------------------------------
// Mã thanh toán lại (retryToken): trang kết quả VNPay không biết SĐT khách → server cấp 1 chữ ký theo mã đơn để
// khách bấm "Thanh toán lại" mà không phải nhập SĐT. Chỉ cho phép tạo link trả tiền cho CHÍNH đơn đó (vô hại).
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
const MAX_ATTEMPTS = 30; // mỗi đơn tối đa 30 lần mở cổng (mã giao dịch = mã đơn + 2 số)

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

/** 1 lần mở cổng VNPay cho đơn: mã giao dịch = mã đơn + số thứ tự 2 chữ số (VD MQ7K3P9X01) */
export function newAttempt(order, { attemptNo, ip, lang, origin }) {
  if (!env.vnpay.enabled) throw vnpayUnavailable();
  const txnRef = `${order.code}${String(attemptNo).padStart(2, "0")}`;
  const { url, createDate, expireAt } = buildPaymentUrl({
    txnRef,
    amount: order.total,
    orderInfo: `Thanh toan don hang ${order.code}`,
    ipAddr: ip,
    locale: lang,
    returnUrl: `${returnOrigin(origin)}${RETURN_PATH[lang] ?? RETURN_PATH.vi}`,
  });
  return { txnRef, amount: order.total, createDate, expireAt, url, status: "pending" };
}

/** Link còn dùng được ít nhất 1 phút nữa → trả lại link cũ (khách bấm lại / tải lại trang không sinh mã mới) */
const reusableUrl = (attempt) =>
  attempt?.status === "pending" &&
  attempt.url &&
  new Date(attempt.expireAt).getTime() - Date.now() > 60_000
    ? attempt.url
    : null;

/** Kết quả trả khách khi cần chuyển sang VNPay (đặt hàng / thanh toán lại) */
export function paymentLinkFor(order) {
  if (!canPayOnline(order)) return null;
  return reusableUrl(order.vnpay?.attempts?.at(-1));
}

/**
 * Khách bấm "Thanh toán lại" (trang kết quả / tra cứu đơn). Xác thực bằng SĐT đặt hàng HOẶC retryToken.
 * → { paid: true } nếu thực ra đã trả; { paymentUrl } để chuyển sang VNPay.
 */
export async function retryPayment({ code, phone, token, ip, lang, origin }) {
  if (!env.vnpay.enabled) throw vnpayUnavailable();
  let order = await orderRepository.findByCodeWithPaymentUrl(code);
  const allowed = order && (order.customer.phone === phone || verifyRetryToken(order.code, token));
  if (!allowed) throw ApiError.notFound("Order not found");
  if (order.paymentMethod !== PAYMENT.VNPAY)
    throw new ApiError(422, "Đơn này không thanh toán qua VNPay", { code: "NOT_VNPAY_ORDER" });
  if (isPaid(order)) return { orderId: order.code, paid: true };
  if (order.status === "cancelled")
    throw new ApiError(409, "Đơn hàng đã bị hủy, vui lòng đặt đơn mới", {
      code: "ORDER_CANCELLED",
    });

  const latest = order.vnpay?.attempts?.at(-1);
  const again = reusableUrl(latest);
  if (again) return { orderId: order.code, paymentUrl: again };

  // Link trước còn "chờ" nhưng đã hết hạn → hỏi VNPay trước (có thể khách đã trả ở tab khác) để không thu 2 lần
  if (latest?.status === "pending") {
    order = (await reconcile(order, { source: "querydr", txnRef: latest.txnRef })) ?? order;
    if (isPaid(order)) return { orderId: order.code, paid: true };
  }

  const count = order.vnpay?.attempts?.length ?? 0;
  if (count >= MAX_ATTEMPTS)
    throw new ApiError(429, "Đơn đã thử thanh toán quá nhiều lần, vui lòng gọi hotline", {
      code: "TOO_MANY_ATTEMPTS",
    });
  const attempt = newAttempt(order, { attemptNo: count + 1, ip, lang: lang ?? order.lang, origin });
  const updated = await orderRepository.pushVnpayAttempt(order._id, attempt, count);
  if (!updated) {
    // tab khác vừa tạo link / tiền vừa về → đọc lại
    const fresh = await orderRepository.findByCodeWithPaymentUrl(code);
    if (isPaid(fresh)) return { orderId: code, paid: true };
    const url = paymentLinkFor(fresh);
    if (url) return { orderId: code, paymentUrl: url };
    throw ApiError.conflict("Đơn vừa được cập nhật, vui lòng thử lại");
  }
  return { orderId: updated.code, paymentUrl: attempt.url };
}

// ---------------------------------------------------------------------------------------------------------------
// Ghi nhận kết quả (dùng chung cho IPN, Return URL, truy vấn giao dịch)
// ---------------------------------------------------------------------------------------------------------------
const SOURCE_LABEL = {
  ipn: "IPN",
  return: "Return URL",
  querydr: "Truy vấn VNPay",
  admin_sync: "Admin kiểm tra lại",
};

/**
 * Áp kết quả 1 giao dịch vào đơn.
 * outcome: "paid" | "failed" | "expired"; data: trường giao dịch từ VNPay (đã kiểm chữ ký).
 * Trả { code, order } — code theo bảng RspCode của IPN: 00 ghi nhận, 01 không có đơn, 02 đã ghi nhận trước đó,
 * 04 sai số tiền.
 */
async function applyResult(order, txnRef, outcome, data, source) {
  const attempt = order.vnpay?.attempts?.find((a) => a.txnRef === txnRef);
  if (!attempt) return { code: "01", order };
  if (Math.round(data.amount) !== attempt.amount) {
    logger.error(
      { event: "vnpay.amount_mismatch", code: order.code, txnRef, got: data.amount },
      `[vnpay] SAI SỐ TIỀN đơn ${order.code}: VNPay báo ${data.amount}, đơn ${attempt.amount}`,
    );
    return { code: "04", order };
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
  const via = SOURCE_LABEL[source] ?? source;

  if (outcome === "paid") {
    if (isPaid(order)) {
      if (attempt.status === "paid") return { code: "02", order };
      // Khách trả 2 lần (2 tab / bấm thanh toán lại khi lần trước đang xử lý) → giữ lại để hoàn tiền
      const note = `Thanh toán trùng: khách trả thêm ${attempt.amount.toLocaleString("vi-VN")}₫ (mã giao dịch VNPay ${data.transactionNo || "?"}) cho đơn đã thanh toán — cần hoàn lại cho khách qua trang quản trị VNPay.`;
      const updated = await orderRepository.recordExtraPayment(order, txnRef, fields, {
        source,
        note,
      });
      if (!updated) return { code: "02", order };
      logger.warn(
        { event: "vnpay.duplicate_payment", code: order.code, txnRef },
        `[vnpay] ${note}`,
      );
      notifyService.paymentAlert(updated, note);
      return { code: "00", order: updated };
    }
    const reopened = order.status === "cancelled";
    // ghi chú cho người đọc (admin / email); nguồn kỹ thuật (IPN / querydr…) đã lưu riêng ở trường source + log
    const bank =
      data.bankCode && !["VNPAYQR", "VNBANK", "INTCARD"].includes(data.bankCode)
        ? ` (${data.bankCode})`
        : "";
    const note = `Khách thanh toán thành công qua VNPay${bank}${reopened ? " — tiền về sau khi đơn đã tự hủy nên đơn được mở lại" : ""}`;
    const updated = await orderRepository.markPaid(order, txnRef, fields, { source, note });
    if (!updated) {
      const fresh = await orderRepository.findByTxnRef(txnRef);
      return { code: "02", order: fresh ?? order };
    }
    logger.info(
      { event: "vnpay.paid", code: order.code, txnRef, source },
      `[vnpay] đơn ${order.code} đã thanh toán (${via})`,
    );
    notifyService.newOrder(updated); // báo admin: đơn VNPay chỉ báo khi ĐÃ có tiền
    if (reopened) notifyService.paymentAlert(updated, note);
    return { code: "00", order: updated };
  }

  // thất bại / hết hạn
  if (attempt.status !== "pending") return { code: "02", order };
  const note =
    outcome === "expired"
      ? "Hết thời gian thanh toán"
      : `Thanh toán chưa thành công (mã ${data.responseCode || data.transactionStatus || "?"})`;
  const updated = await orderRepository.markAttemptUnpaid(order, txnRef, outcome, fields, {
    source,
    note,
  });
  return { code: "00", order: updated ?? order };
}

/** Kết quả IPN / Return URL → outcome */
function callbackOutcome(data) {
  if (isSuccess(data)) return "paid";
  if (data.responseCode === "11") return "expired";
  // 07: "trừ tiền thành công, giao dịch bị nghi ngờ" — KHÔNG tự coi là trả hay hủy, để truy vấn / admin xử lý
  if (data.responseCode === "07" || data.transactionStatus === "07") return null;
  return "failed";
}

const attemptExpired = (attempt) => Date.now() > new Date(attempt.expireAt).getTime() + 60_000;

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
 * Hỏi VNPay (querydr) kết quả 1 lần thanh toán rồi áp vào đơn. Trả đơn mới nhất.
 * Mặc định: lần thanh toán mới nhất còn "pending". admin_sync: hỏi cả lần đã ghi lỗi / hết hạn.
 */
export async function reconcile(order, { source = "querydr", txnRef } = {}) {
  const attempts = order.vnpay?.attempts ?? [];
  const attempt = txnRef ? attempts.find((a) => a.txnRef === txnRef) : attempts.at(-1);
  if (!attempt || attempt.status === "paid") return order;
  if (attempt.status !== "pending" && source !== "admin_sync") return order;
  if (throttled(attempt.txnRef)) return order;

  const r = await queryTransaction({
    txnRef: attempt.txnRef,
    createDate: attempt.createDate,
    orderInfo: `Truy van don hang ${order.code}`,
  });

  if (r.code === "00" && r.data) {
    const s = r.data.transactionStatus;
    if (s === "00") return (await applyResult(order, attempt.txnRef, "paid", r.data, source)).order;
    if (s === "02")
      return (await applyResult(order, attempt.txnRef, "failed", r.data, source)).order;
    if (s === "01" && attemptExpired(attempt))
      return (await applyResult(order, attempt.txnRef, "expired", r.data, source)).order;
    if (s !== "01")
      logger.warn(
        { event: "vnpay.unusual_status", code: order.code, txnRef: attempt.txnRef, status: s },
        `[vnpay] giao dịch ${attempt.txnRef} có trạng thái ${s} — cần kiểm tra trên trang quản trị VNPay`,
      );
    return order;
  }
  // 91: VNPay không có giao dịch này = khách chưa thanh toán (đóng trang / chưa chọn ngân hàng)
  if (r.code === "91" && attemptExpired(attempt))
    return (
      await applyResult(
        order,
        attempt.txnRef,
        "expired",
        { amount: attempt.amount, responseCode: "91" },
        source,
      )
    ).order;
  if (r.code !== "91" && r.code !== "94")
    logger.warn(
      { event: "vnpay.querydr_error", code: order.code, rsp: r.code, msg: r.message },
      `[vnpay] truy vấn giao dịch ${attempt.txnRef} lỗi ${r.code}: ${r.message}`,
    );
  // VNPay không trả lời rõ (API lỗi / sandbox không hỗ trợ truy vấn) mà link đã hết hạn lâu → chốt "hết hạn" để đơn
  // không kẹt "chờ thanh toán" mãi (và tự hủy đúng hạn). An toàn: VNPay không nhận thanh toán sau vnp_ExpireDate;
  // lỡ IPN báo đã trả về muộn → markPaid vẫn ghi nhận + mở lại đơn.
  if (Date.now() > new Date(attempt.expireAt).getTime() + GIVE_UP_AFTER_EXPIRE_MS)
    return (
      await applyResult(
        order,
        attempt.txnRef,
        "expired",
        { amount: attempt.amount, responseCode: "" },
        source,
      )
    ).order;
  return order;
}
const GIVE_UP_AFTER_EXPIRE_MS = 30 * 60_000;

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
    const order = await orderRepository.findByTxnRef(v.data.txnRef);
    if (!order) return ipnReply("01");
    const outcome = callbackOutcome(v.data);
    if (!outcome) {
      logger.warn(
        { event: "vnpay.suspicious", code: order.code, txnRef: v.data.txnRef },
        `[vnpay] IPN báo giao dịch nghi ngờ (07) cho đơn ${order.code} — kiểm tra trên trang quản trị VNPay`,
      );
      return ipnReply("00");
    }
    const { code } = await applyResult(order, v.data.txnRef, outcome, v.data, "ipn");
    return ipnReply(code);
  } catch (err) {
    logger.error({ err, event: "vnpay.ipn_error" }, "[vnpay] lỗi xử lý IPN");
    return ipnReply("99");
  }
}

/**
 * Khách được VNPay đưa về website. Chữ ký sai → 400. Đúng → chốt kết quả (hỏi VNPay nếu đơn còn chờ) rồi trả
 * thông tin hiển thị. Hỏi VNPay lỗi mạng → dùng chính dữ liệu đã ký trong URL (đã chứng minh do VNPay tạo).
 */
export async function handleReturn(query) {
  const v = verifyCallback(query);
  if (!v.valid)
    throw new ApiError(400, "Dữ liệu thanh toán không hợp lệ", { code: "INVALID_SIGNATURE" });
  let order = await orderRepository.findByTxnRef(v.data.txnRef);
  if (!order) throw ApiError.notFound("Order not found");

  const attempt = order.vnpay.attempts.find((a) => a.txnRef === v.data.txnRef);
  if (attempt?.status === "pending") {
    try {
      order = await reconcile(order, { source: "querydr", txnRef: attempt.txnRef });
    } catch (err) {
      logger.warn({ err: err.message, code: order.code }, "[vnpay] querydr lỗi — dùng Return URL");
    }
    const still = order.vnpay.attempts.find((a) => a.txnRef === v.data.txnRef);
    if (still?.status === "pending") {
      const outcome = callbackOutcome(v.data);
      if (outcome)
        order = (await applyResult(order, v.data.txnRef, outcome, v.data, "return")).order;
    }
  }

  const retry = canPayOnline(order);
  return {
    orderId: order.code,
    total: order.total,
    lang: order.lang ?? "vi",
    paymentMethod: order.paymentMethod,
    paymentStatus: paymentStatusOf(order),
    orderStatus: order.status,
    paidAt: order.paidAt ?? null,
    // kết quả của CHÍNH lần thanh toán khách vừa làm (khách hủy → 24, hết hạn → 11…) để hiện câu dễ hiểu
    responseCode: v.data.responseCode,
    transactionNo: v.data.transactionNo,
    bankCode: v.data.bankCode,
    canRetry: retry,
    ...(retry && { retryToken: tokenFor(order.code) }),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Job đối soát định kỳ
// ---------------------------------------------------------------------------------------------------------------
const RECONCILE_EVERY_MS = 5 * 60_000;
const STALE_GRACE_MS = 2 * 60_000;
const MAX_QUERY_AGE_MS = 7 * 24 * 3600_000; // giao dịch quá 7 ngày không hỏi nữa (VNPay đã chốt từ lâu)
let running = false;

export async function runReconcile() {
  if (!env.vnpay.enabled || running) return;
  running = true;
  const now = new Date();
  try {
    const stale = await orderRepository.findStalePending(now, STALE_GRACE_MS);
    for (const order of stale) {
      if (now - new Date(order.vnpay.expireAt) > MAX_QUERY_AGE_MS) continue;
      try {
        await reconcile(order, { source: "querydr" });
      } catch (err) {
        logger.warn({ err: err.message, code: order.code }, "[vnpay] đối soát lỗi");
      }
    }
    const hours = env.vnpay.unpaidCancelHours;
    const due = await orderRepository.findUnpaidToCancel(
      new Date(now.getTime() - hours * 3600_000),
    );
    for (const o of due) {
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
