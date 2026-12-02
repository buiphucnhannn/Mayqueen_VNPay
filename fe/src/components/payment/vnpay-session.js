/**
 * Lần thanh toán online ĐANG DỞ của trình duyệt này (localStorage — app MoMo / ngân hàng hay mở trang kết quả ở TAB
 * MỚI, vẫn phải nhận ra để dọn đúng giỏ hàng): phiên đã tạo, khách đang ở / vừa rời trang của cổng thanh toán.
 *
 * - GIỎ HÀNG ĐƯỢC GIỮ cho tới khi VNPay xác nhận đã trả tiền → khách bấm "Quay lại", hủy trên VNPay, thẻ lỗi…
 *   vẫn còn nguyên giỏ để thanh toán tiếp / đổi sang COD.
 * - Bấm thanh toán lại với giỏ + thông tin y hệt (`sig` trùng) → gửi lại đúng mã chống trùng `key` → backend trả
 *   CHÍNH đơn cũ (không tạo đơn thứ 2) rồi xin link VNPay mới.
 * - Giỏ / thông tin / hình thức thanh toán đã đổi → đơn mới, kèm mã đơn cũ để backend hủy đơn cũ chưa trả tiền.
 * - Trang kết quả VNPay dùng SĐT ở đây cho link "Tra cứu đơn hàng" (backend không trả SĐT ra trang kết quả).
 * Giữ tối đa 24 giờ (= thời hạn tự hủy đơn chưa thanh toán ở backend).
 */
const KEY = "mq_vnpay_checkout";
const TTL = 24 * 3600_000;

/** { orderId, phone, sig, key } */
export function rememberPendingCheckout(v) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...v, at: Date.now() }));
  } catch {}
}

export function pendingCheckout() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return v?.orderId && Date.now() - v.at < TTL ? v : null;
  } catch {
    return null;
  }
}

export function forgetPendingCheckout() {
  try {
    localStorage.removeItem(KEY);
  } catch {}
}

/** SĐT của đơn `orderId` nếu chính trình duyệt này vừa đặt, không thì "" */
export const recalledPhone = (orderId) => {
  const v = pendingCheckout();
  return v?.orderId === orderId ? v.phone : "";
};
