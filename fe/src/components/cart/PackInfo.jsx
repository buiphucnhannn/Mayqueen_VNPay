import { optionForQty } from "@/lib/pack";
import { cn } from "@/lib/utils";

// mỗi cụm "số + tên" luôn liền nhau khi xuống dòng ("6 Yodetox Extra" không bị tách "6 / Yodetox Extra");
// chỉ ngắt dòng ở dấu "+" giữa các món
const keepNames = (s) =>
  s
    .split(" + ")
    .map((part) => part.replace(/ /g, "\u00a0"))
    .join(" + ");

/**
 * Gói khách chọn — dùng chung cho giỏ hàng, trang thanh toán, tra cứu đơn:
 *   "Combo 1 - 2 lọ · 60 viên"            ← quy cách 1 gói (không nhân theo số lượng)
 *   "Tổng: 4 lọ (120 viên)"               ← chỉ khi mua từ 2, nói rõ khách nhận tổng bao nhiêu
 * Combo: thành phần xuống dòng riêng ("4 Mayqueen Slim + 3 Yodetox Extra").
 */
export default function PackInfo({ line, lang = "vi", className }) {
  const o = optionForQty(line);
  return (
    <div className={cn("text-xs leading-relaxed", className)}>
      {(o.label || o.note) && (
        <p className="text-ink-muted">
          {o.label}
          {o.note &&
            (o.combo ? (
              <span className="block">{keepNames(o.note)}</span>
            ) : (
              <>
                {o.label ? " · " : ""}
                {o.note}
              </>
            ))}
        </p>
      )}
      {o.total && (
        <p className="text-forest font-medium">
          {lang === "en" ? "Total" : "Tổng"}: {keepNames(o.total)}
        </p>
      )}
    </div>
  );
}
