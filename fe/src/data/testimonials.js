import { t } from "@/i18n";

/**
 * Cảm nhận khách hàng — ẢNH THẬT khách gửi (thư mục "Freeback" trong tài liệu "Khách sửa Lần 1"), đủ 18 ảnh.
 * Ảnh đã chuẩn hoá vuông 1080×1080 (public/images/feedback): ảnh ghép trước / sau giữ trọn, ảnh dọc đặt giữa
 * nền mờ của chính nó (không cắt mất người). Không kèm lời chứng thực / tên / sao viết sẵn — chỉ dùng nội dung thật.
 *
 * ORDER = THỨ TỰ HIỂN THỊ (số file feedback-XX.jpg): ảnh rõ nhất lên đầu — có số kg trước / sau, thấy rõ người,
 * bố cục vuông đầy khung; ảnh ghép nhiều ô, ảnh cận bụng, ảnh trùng người và ảnh có thanh che xếp cuối.
 * Đổi thứ tự / thêm / bớt ảnh: sửa dãy số này (thêm ảnh thì chép file vào public/images/feedback trước).
 */
const ORDER = [3, 13, 14, 7, 6, 2, 1, 11, 10, 16, 12, 4, 15, 8, 5, 9, 17, 18];

export const testimonials = ORDER.map((id, i) => {
  const file = String(id).padStart(2, "0");
  const n = String(i + 1).padStart(2, "0");
  return {
    image: `/images/feedback/feedback-${file}.jpg`,
    alt: t(`Hình ảnh khách hàng Mayqueen ${n}`, `Mayqueen customer photo ${n}`),
  };
});
