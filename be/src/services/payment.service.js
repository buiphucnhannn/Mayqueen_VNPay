import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { checkoutSessionRepository as sessions } from "../repositories/checkout-session.repository.js";
import { orderRepository } from "../repositories/order.repository.js";
import { ApiError } from "../utils/ApiError.js";
import {
  GATEWAYS,
  gatewayOf,
  isGatewayDown,
  markGatewayFailure,
  markGatewayUp,
} from "./gateways/index.js";
import { notifyService } from "./notify.service.js";

/**
 * Thanh toán: COD (thu khi giao) hoặc trả trước qua CỔNG THANH TOÁN ONLINE — VNPay, ví MoMo, VietQR (payOS).
 * Mỗi cổng là 1 adapter (services/gateways/) cùng hợp đồng → toàn bộ luồng dưới đây DÙNG CHUNG cho mọi cổng.
 *
 * ĐƠN HÀNG CHỈ ĐƯỢC TẠO KHI ĐÃ TRẢ TIỀN:
 *  1. Khách bấm thanh toán → tạo PHIÊN THANH TOÁN (checkout-session.model.js: giỏ hàng đã chốt + mã đơn giữ sẵn +
 *     link thanh toán) → trình duyệt chuyển sang cổng. Chưa có đơn nào.
 *  2. Cổng gọi IPN / webhook (máy chủ → máy chủ) báo kết quả → trả tiền thành công → TẠO ĐƠN (cùng mã) + email admin.
 *  3. Khách được đưa về trang kết quả → kiểm chữ ký (hoặc hỏi lại cổng nếu cổng không ký dữ liệu trả về), chốt kết
 *     quả nếu IPN chưa tới (máy dev / IPN chậm) → hiện kết quả.
 *  4. Job đối soát mỗi 5 phút: phiên có link đã hết hạn mà vẫn "chờ" → hỏi cổng để chốt.
 * Khách hủy / không trả → không có đơn, admin không thấy gì; phiên tự xóa sau vài ngày.
 * KHÔNG có bước duyệt tay: chỉ dữ liệu có chữ ký / do chính cổng trả về mới đổi được trạng thái tiền.
 */

export const PAYMENT = Object.freeze({
  COD: "cod",
  VNPAY: "vnpay",
  MOMO: "momo",
  VIETQR: "vietqr",
  BANK_LEGACY: "bank_transfer",
});
export const isOnline = (method) => Boolean(GATEWAYS[method]);

/** Đơn rất cũ không có paymentStatus → coi như chưa trả */
export const paymentStatusOf = (order) => order?.paymentStatus ?? "unpaid";
export const isPaid = (order) => paymentStatusOf(order) === "paid";

/** Phí ship: trả trước online (VNPay / MoMo / VietQR) → luôn miễn phí; COD → miễn phí khi đủ ngưỡng */
export function shippingFeeFor(subtotal, paymentMethod) {
  if (isOnline(paymentMethod)) return 0;
  return subtotal >= env.order.freeShipThreshold ? 0 : env.order.shippingFee;
}

/** Phiên còn cho khách thanh toán (lại) được: chưa trả, chưa bị thay thế, chưa quá hạn giữ giỏ */
export const canRetrySession = (s) =>
  Boolean(s) &&
  !isPaid(s) &&
  s.status === "open" &&
  Date.now() - new Date(s.createdAt).getTime() < env.vnpay.unpaidCancelHours * 3600_000;

/** Cổng chưa có key (chưa mở) → hình thức này "đang phát triển" */
export const gatewayUnavailable = (method) =>
  new ApiError(422, `Thanh toán qua ${gatewayOf(method)?.label ?? method} tạm thời chưa hỗ trợ`, {
    code: "PAYMENT_METHOD_UNAVAILABLE",
    details: [{ field: "body.paymentMethod" }],
  });

const sessionExpired = () =>
  new ApiError(409, "Phiên thanh toán đã hết hạn, vui lòng đặt lại", { code: "SESSION_EXPIRED" });

// Cổng từ chối hẳn (hết hạn mức, key / tài khoản bị khóa) → nghỉ 10 phút; lỗi mạng / cổng không trả lời → 2 phút
const DOWN_REJECTED_MS = 10 * 60_000;
const DOWN_NETWORK_MS = 2 * 60_000;

/** Cổng đang tạm gián đoạn → 503 GATEWAY_UNAVAILABLE; trang thanh toán mời khách chọn hình thức khác */
const gatewayDown = (g) =>
  ApiError.unavailable(
    `Thanh toán qua ${g.label} đang tạm gián đoạn. Bạn chưa bị trừ tiền, giỏ hàng vẫn được giữ nguyên — vui lòng chọn hình thức thanh toán khác nhé`,
    "GATEWAY_UNAVAILABLE",
    [{ field: "body.paymentMethod", method: g.id }],
  );

const gatewayError = (g, err) => {
  // lỗi riêng của yêu cầu này (số tiền ngoài hạn mức của cổng, trùng mã…) → không ảnh hưởng khách khác
  if (err.declined) {
    logger.warn(
      { err: err.message, event: `${g.id}.create_declined` },
      `[${g.id}] cổng không nhận yêu cầu tạo giao dịch này`,
    );
    return new ApiError(
      422,
      `Chưa mở được thanh toán qua ${g.label} cho đơn hàng này. Bạn chưa bị trừ tiền — vui lòng thử lại hoặc chọn hình thức thanh toán khác nhé`,
      { code: "GATEWAY_DECLINED", details: [{ field: "body.paymentMethod", method: g.id }] },
    );
  }
  const rejected = Boolean(err.rejected);
  const ms = rejected ? DOWN_REJECTED_MS : DOWN_NETWORK_MS;
  const { down, alert } = markGatewayFailure(g.id, { rejected, downMs: ms });
  logger.error(
    { err: err.message, event: `${g.id}.create_failed`, rejected, down },
    `[${g.id}] không tạo được link thanh toán${down ? ` — tạm ẩn cổng ${ms / 60_000} phút` : ""}`,
  );
  // báo admin 1 lần mỗi đợt gián đoạn (VD hết hạn mức gói payOS / MoMo → cần gia hạn)
  if (alert) notifyService.gatewayAlert(g, err.message, { rejected, minutes: ms / 60_000 });
  return gatewayDown(g);
};

// ---------------------------------------------------------------------------------------------------------------
// Mã thanh toán lại (retryToken): trang kết quả không biết SĐT khách → server cấp 1 chữ ký theo mã phiên để khách
// bấm "Thanh toán lại" mà không phải nhập SĐT. Chỉ cho phép tạo link trả tiền cho CHÍNH phiên đó (vô hại).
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
/** Trang kết quả của từng cổng (khách được đưa về sau khi thanh toán) */
const returnPath = (method, lang) =>
  lang === "en" ? `/en/checkout/${method}` : `/thanh-toan/${method}`;
const MAX_ATTEMPTS = 30; // mỗi phiên tối đa 30 lần mở cổng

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
  logger.error(
    { event: "payment.not_configured" },
    "[payment] chưa cấu hình PAYMENT_RETURN_ORIGINS / PUBLIC_SITE_URL",
  );
  throw ApiError.unavailable(
    "Thanh toán online tạm thời chưa sẵn sàng. Bạn chưa bị trừ tiền — vui lòng chọn hình thức thanh toán khác nhé",
    "GATEWAY_UNAVAILABLE",
  );
}

/**
 * 1 lần mở cổng thanh toán cho phiên (session: { code, total, paymentMethod, customer }). Cổng gọi API (MoMo,
 * payOS) lỗi → 503 dễ hiểu, phiên / giỏ hàng vẫn giữ nguyên để khách thử lại hoặc chọn hình thức khác.
 */
export async function newAttempt(session, { attemptNo, ip, lang, origin }) {
  const g = gatewayOf(session.paymentMethod);
  if (!g?.enabled) throw gatewayUnavailable(session.paymentMethod);
  if (isGatewayDown(g.id)) throw gatewayDown(g);
  const site = returnOrigin(origin);
  const txnRef = g.makeTxnRef(session.code, attemptNo);
  let link;
  try {
    link = await g.createPayment({
      txnRef,
      amount: session.total,
      code: session.code,
      lang,
      ip,
      returnUrl: `${site}${returnPath(g.id, lang)}`,
      ipnUrl: `${site}/api/v1/payments/${g.id}/ipn`,
      buyer: session.customer,
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw gatewayError(g, err);
  }
  markGatewayUp(g.id);
  return {
    txnRef,
    amount: session.total,
    createDate: link.createDate ?? "",
    providerRef: link.providerRef ?? "",
    expireAt: link.expireAt,
    url: link.url,
    status: "pending",
  };
}

/**
 * Link còn dùng được ít nhất 1 phút nữa VÀ khớp cấu hình hiện tại → trả lại link cũ (khách bấm lại / tải lại trang
 * không sinh giao dịch mới). Đổi cấu hình (VD VNPAY_QR_ONLY) / deploy bản mới → link cũ không dùng lại.
 */
function reusableUrl(method, attempt) {
  const g = gatewayOf(method);
  return attempt?.status === "pending" &&
    attempt.url &&
    g?.isLinkCurrent(attempt) &&
    new Date(attempt.expireAt).getTime() - Date.now() > 60_000
    ? attempt.url
    : null;
}

/** Link thanh toán còn dùng được của phiên (null → cần xin link mới qua retryPayment) */
export function paymentLinkFor(session) {
  if (!canRetrySession(session)) return null;
  return reusableUrl(session.paymentMethod, session.gateway?.attempts?.at(-1));
}

/**
 * Khách bấm "Thanh toán lại" (trang kết quả / bấm thanh toán lần nữa ở trang đặt hàng). Xác thực bằng SĐT đặt hàng
 * HOẶC retryToken. → { paid: true } nếu thực ra đã trả; { paymentUrl } để chuyển sang cổng.
 */
export async function retryPayment({ code, phone, token, ip, lang, origin }) {
  let s = await sessions.findByCode(code, { withUrl: true });
  const allowed = s && (s.customer.phone === phone || verifyRetryToken(s.code, token));
  if (!allowed) throw ApiError.notFound("Order not found");
  if (isPaid(s)) return { orderId: s.code, paid: true };
  if (!gatewayOf(s.paymentMethod)?.enabled) throw gatewayUnavailable(s.paymentMethod);
  if (!canRetrySession(s)) throw sessionExpired();

  const latest = s.gateway?.attempts?.at(-1);
  const again = reusableUrl(s.paymentMethod, latest);
  if (again) return { orderId: s.code, paymentUrl: again };

  // Link trước còn "chờ" nhưng đã hết hạn → hỏi cổng trước (có thể khách đã trả ở tab khác) để không thu 2 lần
  if (latest?.status === "pending") {
    s = (await reconcile(s, { txnRef: latest.txnRef })) ?? s;
    if (isPaid(s)) return { orderId: s.code, paid: true };
  }

  const count = s.gateway?.attempts?.length ?? 0;
  if (count >= MAX_ATTEMPTS)
    throw new ApiError(429, "Đã thử thanh toán quá nhiều lần, vui lòng gọi hotline", {
      code: "TOO_MANY_ATTEMPTS",
    });
  const attempt = await newAttempt(s, { attemptNo: count + 1, ip, lang: lang ?? s.lang, origin });
  const updated = await sessions.pushAttempt(s._id, attempt, count);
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
// Ghi nhận kết quả (dùng chung cho IPN, trang kết quả, truy vấn giao dịch — mọi cổng)
// ---------------------------------------------------------------------------------------------------------------

/** Phiên đã trả tiền → TẠO ĐƠN (idempotent) + email admin đúng 1 lần (chỉ lần thật sự tạo đơn) */
export async function ensureOrder(session) {
  const { order, created } = await orderRepository.createFromSession(session);
  if (created) {
    logger.info(
      { event: "order.created_paid", code: order.code, method: order.paymentMethod },
      `[payment] tạo đơn ${order.code} (đã thanh toán qua ${order.paymentMethod})`,
    );
    notifyService.newOrder(order);
  }
  return order;
}

/** Tên ngân hàng / ví hiển thị trong lịch sử (bỏ mã "chung" không phải tên ngân hàng) */
const bankLabel = (code) =>
  code && !["VNPAYQR", "VNBANK", "INTCARD", "MOMO"].includes(code) ? ` (${code})` : "";

/**
 * Áp kết quả 1 giao dịch vào phiên. outcome: "paid" | "failed" | "expired"; data: dữ liệu chuẩn đã kiểm chữ ký /
 * do chính cổng trả về. Trả { code, session } — code: 00 ghi nhận, 01 không có, 02 đã ghi nhận, 04 sai tiền.
 */
async function applyResult(session, txnRef, outcome, data, source) {
  const attempt = session.gateway?.attempts?.find((a) => a.txnRef === txnRef);
  if (!attempt) return { code: "01", session };
  const label = gatewayOf(session.paymentMethod)?.label ?? session.paymentMethod;
  if (outcome === "paid" && Math.round(data.amount) !== attempt.amount) {
    logger.error(
      { event: "payment.amount_mismatch", code: session.code, txnRef, got: data.amount },
      `[payment] SAI SỐ TIỀN phiên ${session.code}: ${label} báo ${data.amount}, phiên ${attempt.amount}`,
    );
    // lần đầu: chốt lần thanh toán này là "lỗi" (thôi hỏi lại mãi) + báo admin đối soát tay
    if (attempt.status === "pending") {
      const note = `Sai số tiền: ${label} báo khách trả ${Number(data.amount).toLocaleString("vi-VN")}₫, đơn cần ${attempt.amount.toLocaleString("vi-VN")}₫ (mã giao dịch ${data.transactionNo || "?"}) — CHƯA tạo đơn, cần kiểm tra và xử lý tay với khách.`;
      await sessions.markAttemptUnpaid(session, txnRef, "failed", {}, { source, note });
      notifyService.paymentAlert(session, note);
    }
    return { code: "04", session };
  }
  const fields = {
    responseCode: data.responseCode,
    transactionStatus: data.transactionStatus,
    transactionNo: data.transactionNo,
    bankCode: data.bankCode,
    bankTranNo: data.bankTranNo,
    cardType: data.cardType,
    payDate: data.payDate ?? null,
  };

  if (outcome === "paid") {
    if (isPaid(session)) {
      await ensureOrder(session); // tự chữa lành: phiên đã trả mà đơn chưa có (sự cố giữa 2 bước)
      if (attempt.status === "paid") return { code: "02", session };
      // Khách trả 2 lần (2 tab / bấm thanh toán lại khi lần trước đang xử lý) → giữ lại để hoàn tiền
      const note = `Thanh toán trùng: khách trả thêm ${attempt.amount.toLocaleString("vi-VN")}₫ qua ${label} (mã giao dịch ${data.transactionNo || "?"}) cho đơn đã thanh toán — cần hoàn lại cho khách qua trang quản trị ${label}.`;
      const updated = await sessions.recordExtraPayment(session, txnRef, fields, { source, note });
      if (!updated) return { code: "02", session };
      const order = await orderRepository.appendPaymentHistory(session.code, {
        status: "paid",
        at: new Date(),
        source,
        txnRef,
        note,
      });
      logger.warn({ event: "payment.duplicate", code: session.code, txnRef }, `[payment] ${note}`);
      if (order) notifyService.paymentAlert(order, note);
      return { code: "00", session: updated };
    }
    // ghi chú cho người đọc (admin / email); nguồn kỹ thuật (IPN / truy vấn…) đã lưu riêng ở trường source + log
    const note = `Khách thanh toán thành công qua ${label}${bankLabel(data.bankCode)}`;
    const updated = await sessions.markPaid(session, txnRef, fields, { source, note });
    const paid = updated ?? (await sessions.findByTxnRef(txnRef));
    // Ghi không được vì 1 lần thanh toán KHÁC của phiên vừa được ghi nhận cùng lúc (2 tab, IPN + job) → lần này là
    // khách trả TRÙNG → xử lý lại như phiên đã trả (lưu + báo admin hoàn tiền), không để "chờ" mãi.
    if (!updated && paid && isPaid(paid)) {
      const mine = paid.gateway?.attempts?.find((a) => a.txnRef === txnRef);
      if (mine && mine.status !== "paid") return applyResult(paid, txnRef, outcome, data, source);
    }
    if (paid && isPaid(paid)) await ensureOrder(paid);
    if (updated)
      logger.info(
        {
          event: "payment.paid",
          code: session.code,
          txnRef,
          source,
          method: session.paymentMethod,
        },
        `[payment] phiên ${session.code} đã thanh toán qua ${label} (${source})`,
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

const attemptExpired = (attempt) => Date.now() > new Date(attempt.expireAt).getTime() + 60_000;
// Cổng không trả lời rõ (API lỗi / mạng / sandbox không hỗ trợ truy vấn) mà link đã hết hạn lâu → chốt "hết hạn".
// An toàn: cổng không nhận thanh toán sau khi link hết hạn; lỡ IPN báo đã trả về muộn → vẫn ghi nhận + tạo đơn.
const GIVE_UP_AFTER_EXPIRE_MS = 30 * 60_000;

// Không hỏi cổng về cùng 1 giao dịch dồn dập (khách F5 trang kết quả, IPN + job chạy cùng lúc)
const lastQueried = new Map();
const QUERY_GAP_MS = 8_000;
const reviewAlerted = new Set(); // giao dịch cần người xem đã báo admin (mỗi giao dịch 1 lần / lần chạy server)
function throttled(txnRef) {
  const now = Date.now();
  if (now - (lastQueried.get(txnRef) ?? 0) < QUERY_GAP_MS) return true;
  lastQueried.set(txnRef, now);
  if (lastQueried.size > 5_000)
    for (const [k, t] of lastQueried) if (now - t > 10 * 60_000) lastQueried.delete(k);
  return false;
}

/**
 * Hỏi cổng trạng thái lần thanh toán còn "chờ" rồi áp vào phiên. Trả phiên mới nhất. KHÔNG ném lỗi:
 * mạng / API cổng lỗi = "chưa rõ" (giữ nguyên, hoặc chốt hết hạn khi link đã quá hạn lâu).
 */
export async function reconcile(session, { source = "query", txnRef } = {}) {
  const attempts = session.gateway?.attempts ?? [];
  const attempt = txnRef ? attempts.find((a) => a.txnRef === txnRef) : attempts.at(-1);
  const g = gatewayOf(session.paymentMethod);
  // (phiên đã trả vẫn hỏi các lần CŨ còn chờ: khách có thể đã trả thêm ở link cũ → cần biết để hoàn tiền)
  if (!g || !attempt || attempt.status !== "pending") return session;
  if (throttled(attempt.txnRef)) return session;

  let r;
  try {
    r = g.enabled ? await g.query(attempt, session) : { state: "unknown", code: "disabled" };
  } catch (err) {
    r = { state: "unknown", code: "NETWORK", message: err.message };
  }
  const apply = async (outcome, data) =>
    (
      await applyResult(
        session,
        attempt.txnRef,
        outcome,
        { amount: attempt.amount, ...data },
        source,
      )
    ).session;

  if (r.state === "paid") return apply("paid", r.data);
  if (r.state === "failed") return apply("failed", r.data);
  if (r.state === "expired") return apply("expired", r.data);
  if (r.state === "pending" && attemptExpired(attempt)) return apply("expired", r.data);
  if (r.state === "notfound" && attemptExpired(attempt)) return apply("expired", {});
  if (r.state === "unknown") {
    logger.warn(
      { event: `${g.id}.query_unknown`, code: session.code, rsp: r.code, msg: r.message },
      `[${g.id}] truy vấn giao dịch ${attempt.txnRef} chưa có kết quả (${r.code}: ${r.message ?? ""})`,
    );
    // Cổng báo khách ĐÃ bị trừ tiền nhưng giao dịch chưa chốt (VNPay 04 / 07) → KHÔNG tự "hết hạn"; báo admin 1 lần
    if (r.review) {
      if (!reviewAlerted.has(attempt.txnRef)) {
        reviewAlerted.add(attempt.txnRef);
        notifyService.paymentAlert(
          session,
          `${g.label} báo giao dịch ${attempt.txnRef} (${attempt.amount.toLocaleString("vi-VN")}₫) đã trừ tiền khách nhưng đang chờ ${g.label} xác minh (${r.code}). Đơn CHƯA được tạo — vui lòng kiểm tra trên trang quản trị ${g.label}.`,
        );
      }
      return session;
    }
    if (Date.now() > new Date(attempt.expireAt).getTime() + GIVE_UP_AFTER_EXPIRE_MS)
      return apply("expired", {});
  }
  return session;
}

// ---------------------------------------------------------------------------------------------------------------
// IPN / webhook + trang kết quả
// ---------------------------------------------------------------------------------------------------------------

/**
 * Cổng gọi IPN / webhook (máy chủ → máy chủ). LUÔN trả đúng định dạng cổng yêu cầu (adapter.ipnResponse):
 * mã 00 / 02 → cổng dừng gửi; 01 / 04 / 97 / 99 → cổng gửi lại (tùy cổng).
 */
export async function handleIpn(method, input) {
  const g = gatewayOf(method);
  if (!g) return { status: 404, body: null };
  try {
    const v = g.verifyCallback(input);
    if (!v.valid) return g.ipnResponse("97");
    const session = await sessions.findByTxnRef(v.data.txnRef);
    if (!session || session.paymentMethod !== g.id) return g.ipnResponse("01");
    if (!v.outcome) {
      logger.warn(
        { event: `${g.id}.ipn_unsettled`, code: session.code, txnRef: v.data.txnRef },
        `[${g.id}] IPN chưa có kết quả chốt (${v.data.responseCode}) cho phiên ${session.code}`,
      );
      return g.ipnResponse("00");
    }
    const { code } = await applyResult(session, v.data.txnRef, v.outcome, v.data, "ipn");
    return g.ipnResponse(code);
  } catch (err) {
    logger.error({ err, event: `${g.id}.ipn_error` }, `[${g.id}] lỗi xử lý IPN`);
    return g.ipnResponse("99");
  }
}

/**
 * Khách được cổng đưa về website. Dữ liệu sai chữ ký → 400. Đúng → chốt kết quả: hỏi cổng nếu IPN chưa tới; cổng
 * ký dữ liệu trả về (VNPay, MoMo) mà hỏi không được → dùng chính dữ liệu đã ký; cổng không ký (payOS) → chỉ tin
 * kết quả hỏi API. Trả thông tin hiển thị.
 */
export async function handleReturn(method, query) {
  const g = gatewayOf(method);
  if (!g) throw ApiError.notFound("Not found");
  const v = g.verifyReturn(query);
  if (!v.valid)
    throw new ApiError(400, "Dữ liệu thanh toán không hợp lệ", { code: "INVALID_SIGNATURE" });
  let s = await sessions.findByTxnRef(v.data.txnRef);
  if (!s || s.paymentMethod !== g.id) throw ApiError.notFound("Order not found");
  // cổng không ký dữ liệu trả về (payOS): phải khớp mã link ngẫu nhiên của chính giao dịch đó
  if (v.linkId !== undefined) {
    const ref = s.gateway.attempts.find((a) => a.txnRef === v.data.txnRef)?.providerRef;
    if (ref && v.linkId !== ref) throw ApiError.notFound("Order not found");
  }

  const stillPending = () =>
    s.gateway.attempts.find((a) => a.txnRef === v.data.txnRef)?.status === "pending";
  if (stillPending()) s = await reconcile(s, { txnRef: v.data.txnRef });
  if (stillPending() && !v.needsQuery && v.outcome)
    s = (await applyResult(s, v.data.txnRef, v.outcome, v.data, "return")).session;

  const paid = isPaid(s);
  const retry = canRetrySession(s);
  // Trạng thái hiển thị = kết quả của CHÍNH giao dịch trong URL (đã trả bằng lần nào cũng là "paid"). KHÔNG dùng
  // trạng thái chung của phiên: khách hủy lần 1 → bấm "Thanh toán lại" (lần 2 đang chờ) → bấm Back của trình duyệt
  // về lại URL kết quả lần 1 + F5 → phải thấy "chưa thành công" của lần 1, không phải "đang chờ" của lần 2.
  const attempt = s.gateway.attempts.find((a) => a.txnRef === v.data.txnRef);
  return {
    orderId: s.code, // đã thanh toán: mã đơn hàng; chưa: chưa có đơn nào
    total: s.total,
    lang: s.lang ?? "vi",
    paymentMethod: s.paymentMethod,
    paymentStatus: paid ? "paid" : (attempt?.status ?? paymentStatusOf(s)),
    orderCreated: paid, // chỉ có ĐƠN HÀNG khi đã thanh toán
    paidAt: s.paidAt ?? null,
    // kết quả của CHÍNH lần thanh toán khách vừa làm (khách hủy → 24, hết hạn → 11…) để hiện câu dễ hiểu
    responseCode: attempt?.responseCode || v.data.responseCode || "",
    transactionNo: attempt?.transactionNo || v.data.transactionNo || "",
    bankCode: attempt?.bankCode || v.data.bankCode || "",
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
  if (running) return;
  running = true;
  const now = new Date();
  try {
    const cutoff = now.getTime() - STALE_GRACE_MS;
    for (const s of await sessions.findStalePending(now, STALE_GRACE_MS)) {
      try {
        // hỏi TỪNG lần thanh toán còn chờ đã hết hạn (cả lần cũ trước khi khách bấm thanh toán lại)
        let cur = s;
        for (const a of s.gateway.attempts)
          if (a.status === "pending" && new Date(a.expireAt).getTime() < cutoff)
            cur = (await reconcile(cur, { txnRef: a.txnRef })) ?? cur;
      } catch (err) {
        logger.warn({ err: err.message, code: s.code }, "[payment] đối soát lỗi");
      }
    }
    // tự chữa: phiên đã trả tiền mà chưa có đơn (tạo đơn lỗi ngay sau lúc ghi nhận tiền) → tạo đơn
    const paidRecently = await sessions.findPaidSince(new Date(now - 3 * 24 * 3600_000));
    if (paidRecently.length) {
      const have = await orderRepository.existingCodes(paidRecently.map((p) => p.code));
      for (const p of paidRecently)
        if (!have.has(p.code))
          await ensureOrder(p).catch((err) =>
            logger.error(
              { err: err.message, code: p.code, event: "payment.order_repair_failed" },
              `[payment] phiên ${p.code} đã trả tiền nhưng chưa tạo được đơn`,
            ),
          );
    }
    // dữ liệu cũ: đơn trả online chưa trả tiền tạo trước khi có phiên thanh toán → tự hủy khi quá hạn
    const hours = env.vnpay.unpaidCancelHours;
    for (const o of await orderRepository.findLegacyUnpaid(new Date(now - hours * 3600_000))) {
      const done = await orderRepository.cancelUnpaid(
        o._id,
        `Tự hủy: quá ${hours} giờ chưa thanh toán`,
      );
      if (done)
        logger.info({ event: "order.auto_cancel", code: o.code }, `[payment] tự hủy đơn ${o.code}`);
    }
  } catch (err) {
    logger.warn({ err, event: "payment.reconcile_failed" }, "[payment] job đối soát lỗi");
  } finally {
    running = false;
  }
}

/** Chạy khi có ít nhất 1 cổng đã điền key */
export function startReconcileSchedule() {
  if (!Object.values(GATEWAYS).some((g) => g.enabled)) return;
  setTimeout(runReconcile, 30_000).unref();
  setInterval(runReconcile, RECONCILE_EVERY_MS).unref();
}
