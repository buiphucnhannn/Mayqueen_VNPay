/** Nhãn + màu trạng thái — dùng chung cho các trang quản trị (danh mục: xem Categories.jsx) */
export const ORDER_STATUS = {
  pending: { label: "Chờ xác nhận", tone: "amber" },
  confirmed: { label: "Đã xác nhận", tone: "sage" },
  shipping: { label: "Đang giao", tone: "sky" },
  completed: { label: "Hoàn tất", tone: "green" },
  cancelled: { label: "Đã hủy", tone: "neutral" },
};

/** Hình thức thanh toán (khớp PAYMENT_METHODS ở be/src/models/order.model.js) */
export const PAYMENT_METHOD = {
  cod: { label: "COD", full: "Thanh toán khi nhận hàng (COD)" },
  vnpay: { label: "VNPay", full: "Thanh toán online qua VNPay" },
  momo: { label: "MoMo", full: "Thanh toán qua ví MoMo" },
  vietqr: { label: "VietQR", full: "Chuyển khoản VietQR (payOS, xác nhận tự động)" },
  // hình thức của phiên bản cũ — chỉ còn để hiển thị đơn cũ
  bank_transfer: { label: "Chuyển khoản (cũ)", full: "Chuyển khoản VietQR (phiên bản cũ)" },
};

/**
 * Trạng thái tiền của đơn trả trước — khớp PAYMENT_STATUSES ở be/src/models/order.model.js.
 * Do cổng thanh toán (VNPay / MoMo / VietQR) xác nhận tự động, admin KHÔNG sửa tay.
 */
export const PAYMENT_STATUS = {
  pending: { label: "Chờ thanh toán", tone: "amber" },
  failed: { label: "Chưa thanh toán", tone: "neutral" },
  expired: { label: "Hết hạn TT", tone: "neutral" },
  unpaid: { label: "Chưa thanh toán", tone: "amber" },
  paid: { label: "Đã thanh toán", tone: "green" },
};

/** 1 lần mở cổng thanh toán (gateway.attempts[].status) */
export const VNPAY_ATTEMPT_STATUS = {
  pending: { label: "Đang chờ", tone: "amber" },
  paid: { label: "Thành công", tone: "green" },
  failed: { label: "Không thành công", tone: "neutral" },
  expired: { label: "Hết hạn", tone: "neutral" },
};

/** Bộ lọc thanh toán ở trang Đơn hàng (?payment=) — khớp listOrdersQuery ở be/src/validators/order.validator.js */
export const PAYMENT_FILTERS = [
  { value: "", label: "Mọi thanh toán" },
  { value: "cod", label: "COD" },
  { value: "vnpay", label: "VNPay" },
  { value: "momo", label: "MoMo" },
  { value: "vietqr", label: "VietQR" },
  { value: "paid", label: "Đã thanh toán" },
  { value: "bank_transfer", label: "Chuyển khoản (cũ)" },
];

export const LEAD_STATUS = {
  new: { label: "Mới", tone: "amber" },
  contacting: { label: "Đang liên hệ", tone: "sky" },
  contacted: { label: "Đã liên hệ", tone: "green" },
};

/** Tab lọc theo trạng thái kèm số lượng */
export const statusTabs = (map, stats) => [
  { value: "", label: "Tất cả", count: stats?.total },
  ...Object.entries(map).map(([value, s]) => ({
    value,
    label: s.label,
    count: stats ? (stats.byStatus[value] ?? 0) : undefined,
  })),
];
