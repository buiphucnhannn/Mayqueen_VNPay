import { momoGateway } from "./momo.gateway.js";
import { payosGateway } from "./payos.gateway.js";
import { vnpayGateway } from "./vnpay.gateway.js";

/**
 * Các cổng thanh toán online. Mỗi adapter có CÙNG hợp đồng → luồng phiên thanh toán / tạo đơn khi đã trả tiền /
 * thanh toán lại / đối soát (payment.service.js) dùng chung cho mọi cổng:
 *
 *   id, label                      mã hình thức thanh toán ("vnpay" | "momo" | "vietqr") + tên hiển thị
 *   enabled, sandbox               đã điền đủ key chưa / đang ở môi trường thử nghiệm
 *   linkLifetimeMs()               link thanh toán dùng được bao lâu
 *   makeTxnRef(code, attemptNo)    mã giao dịch gửi cổng (DUY NHẤT)
 *   createPayment({...})           → { url, createDate, expireAt, providerRef }
 *   isLinkCurrent(attempt)         link cũ còn khớp cấu hình hiện tại không (dùng lại được không)
 *   verifyCallback(input)          IPN / webhook đã kiểm chữ ký → { valid, data, outcome }
 *   verifyReturn(query)            trang kết quả → như trên (+ needsQuery nếu cổng không ký dữ liệu trả về)
 *   query(attempt, session)        hỏi trạng thái → { state: paid|failed|expired|pending|notfound|unknown, data }
 *   ipnResponse(code)              phản hồi IPN đúng chuẩn của cổng → { status, body }
 * data chuẩn: { txnRef, amount, responseCode, transactionStatus, transactionNo, bankCode, bankTranNo, cardType, payDate }
 */
export const GATEWAYS = {
  vnpay: vnpayGateway,
  momo: momoGateway,
  vietqr: payosGateway,
};

export const gatewayOf = (method) => GATEWAYS[method] ?? null;

/**
 * Cổng TẠM GIÁN ĐOẠN (không tạo được link: hết hạn mức gói, key bị khóa, cổng sập…). Trong thời gian này trang
 * thanh toán hiện "Tạm gián đoạn" và mời khách chọn hình thức khác, backend không gọi cổng nữa (khách khỏi phải chờ
 * rồi mới báo lỗi). Hết hạn → tự thử lại. Lưu trong bộ nhớ tiến trình (1 instance) — khởi động lại = thử lại ngay.
 */
const health = new Map(); // id → { until, alerted, netFails, lastFail }
const NET_FAIL_WINDOW_MS = 5 * 60_000;
export const isGatewayDown = (id) => (health.get(id)?.until ?? 0) > Date.now();
/**
 * Ghi nhận 1 lần cổng không tạo được giao dịch. Cổng TỪ CHỐI (hết hạn mức, key / tài khoản bị khóa) → tạm ẩn ngay;
 * lỗi mạng → chỉ tạm ẩn khi lặp lại ≥ 2 lần trong 5 phút (1 lần chập chờn không ảnh hưởng khách khác).
 * → { down, alert }: alert = true đúng 1 lần cho mỗi đợt gián đoạn (tới khi cổng chạy lại — markGatewayUp).
 */
export function markGatewayFailure(id, { rejected, downMs }) {
  const now = Date.now();
  const h = health.get(id) ?? { until: 0, alerted: false, netFails: 0, lastFail: 0 };
  h.netFails = rejected ? 0 : now - h.lastFail < NET_FAIL_WINDOW_MS ? h.netFails + 1 : 1;
  h.lastFail = now;
  const down = rejected || h.netFails >= 2;
  if (down) h.until = now + downMs;
  const alert = down && !h.alerted;
  if (alert) h.alerted = true;
  health.set(id, h);
  return { down, alert };
}
/** Cổng tạo giao dịch thành công → hết gián đoạn, lần lỗi sau lại được báo admin */
export const markGatewayUp = (id) => health.delete(id);

/** Trạng thái các cổng cho trang thanh toán: chưa có key → "Sắp ra mắt"; đang lỗi → "Tạm gián đoạn" */
export const gatewayStatus = () =>
  Object.fromEntries(
    Object.values(GATEWAYS).map((g) => [
      g.id,
      { enabled: g.enabled, sandbox: g.sandbox, down: g.enabled && isGatewayDown(g.id) },
    ]),
  );
