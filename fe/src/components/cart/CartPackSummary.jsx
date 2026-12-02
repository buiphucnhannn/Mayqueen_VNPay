"use client";

import { useMemo } from "react";
import { PackageCheck } from "lucide-react";
import { packSummary, unitsFromProducts } from "@/lib/pack";
import { cn } from "@/lib/utils";

/**
 * Tổng kết nhẹ cuối giỏ hàng / trang thanh toán: khách sẽ nhận tổng cộng bao nhiêu lọ / hộp mỗi sản phẩm
 * (combo được tách ra từng món rồi cộng với hàng lẻ). VD "Bạn sẽ nhận: 6 lọ Mayqueen Slim · 5 hộp Yodetox Extra".
 * Chỉ hiện khi giỏ có TỪ 2 MÓN (1 món thì dòng "Tổng: …" ngay ở món đó đã đủ, không lặp lại).
 */
export default function CartPackSummary({ lines, products, lang = "vi", className }) {
  const units = useMemo(() => unitsFromProducts(products, lang), [products, lang]);
  const worth = lines.length > 1;
  const summary = worth ? packSummary(lines, units) : null;
  if (!summary?.length) return null;
  return (
    <div className={cn("bg-sage-50 rounded-2xl px-4 py-3", className)}>
      <p className="text-forest flex items-center gap-2 text-[11px] font-semibold tracking-[0.12em] uppercase">
        <PackageCheck className="size-4" aria-hidden="true" />
        {lang === "en" ? "You will receive" : "Bạn sẽ nhận"}
      </p>
      <ul className="mt-2 space-y-1 text-sm">
        {summary.map((s) => (
          <li key={s.name} className="flex items-baseline justify-between gap-4">
            <span className="text-ink-soft">{s.name}</span>
            <span className="text-forest font-semibold whitespace-nowrap tabular-nums">
              {s.count} {s.unit}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
