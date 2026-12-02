/**
 * Giờ Việt Nam (Asia/Ho_Chi_Minh = UTC+7, KHÔNG có giờ mùa hè) — tính bằng phép cộng cố định, KHÔNG phụ thuộc
 * múi giờ của máy chủ. Máy chủ Render / Vercel / Docker chạy UTC, máy dev có thể đặt múi giờ bất kỳ → mọi chỗ cần
 * "giờ VN dạng chữ" (VNPay vnp_CreateDate / vnp_ExpireDate / vnp_PayDate, tên file sao lưu…) PHẢI đi qua đây,
 * tuyệt đối không dùng getHours() / toLocaleString() không kèm timeZone.
 *
 * Trong DB luôn lưu Date (UTC thật) — chỉ đổi sang giờ VN khi trao đổi với hệ thống ngoài hoặc hiển thị.
 */
export const VN_TIMEZONE = "Asia/Ho_Chi_Minh";
export const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Date → "yyyyMMddHHmmss" theo giờ Việt Nam (định dạng ngày giờ của VNPay) */
export function toVnCompact(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) throw new TypeError("Invalid date");
  // "2026-12-02T03:04:05.678Z" của thời điểm đã cộng 7 giờ → các chữ số chính là giờ VN
  return new Date(d.getTime() + VN_OFFSET_MS).toISOString().replace(/\D/g, "").slice(0, 14);
}

/** "yyyyMMddHHmmss" (giờ Việt Nam, VD vnp_PayDate) → Date UTC thật. Sai định dạng → null */
export function fromVnCompact(value) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(value ?? ""));
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
  const ms = Date.UTC(y, mo - 1, d, h, mi, s) - VN_OFFSET_MS;
  const date = new Date(ms);
  // chặn ngày không tồn tại (VD 20261332…) — Date.UTC tự "tràn" sang tháng sau
  return toVnCompact(date) === String(value) ? date : null;
}

/** Hiển thị cho người đọc: "14:30 02/12/2026" (giờ VN) */
export function formatVn(date = new Date()) {
  const c = toVnCompact(date);
  return `${c.slice(8, 10)}:${c.slice(10, 12)} ${c.slice(6, 8)}/${c.slice(4, 6)}/${c.slice(0, 4)}`;
}
