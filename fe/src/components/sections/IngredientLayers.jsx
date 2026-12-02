"use client";

import { useEffect, useRef, useState } from "react";
import Image from "@/components/ui/Img";
import Link from "next/link";
import { ArrowUpRight, Plus } from "lucide-react";
import CircleLink from "@/components/ui/CircleLink";
import LuxTitle from "@/components/ui/LuxTitle";
import { href } from "@/i18n";
import { cn } from "@/lib/utils";

/**
 * Khối 3 — Thành phần (bố cục khối "8 lớp kiến tạo - Công nghệ phía sau" của Kobler):
 * - Cột trái: tiêu đề, tab Mayqueen Slim | Yodetox Extra, hình dải lụa uốn lượn ôm từng nguyên liệu (theo mẫu
 *   khách duyệt), mỗi nguyên liệu nối nét đứt sang dòng thành phần của nó. Vào màn hình thì hình hiện dần, các
 *   dòng trượt vào lần lượt; đổi tab thì chạy lại. Tối đa 5 thành phần hàm lượng cao nhất + 1 dòng "N thành phần khác".
 * - Cột phải: "Quy trình phía sau mỗi sản phẩm" — thẻ ảnh + mũi tên; chiều cao 2 cột tương đương.
 * - Mobile: thành phần dạng lưới 2 cột, thẻ quy trình vuốt ngang.
 */
// Khung hình minh hoạ (theo mẫu khách: dải lụa uốn lượn, mỗi khúc ôm 1 nguyên liệu) — đơn vị theo ảnh gốc 404×965.
// Tâm từng dòng thành phần nằm đúng ngang nguyên liệu trong hình → dòng chữ đặt theo % chiều cao, co giãn theo hình.
const ART_W = 404;
const ART_H = 965;
const ROW_Y = [143, 260, 377, 494, 611, 729];
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const STACK = 14; // khoảng cách giữa các lớp khi còn xếp chồng (đơn vị ảnh gốc)
const FEATHER = 22; // độ tan mép mỗi lớp (đơn vị ảnh gốc), 2 lớp kề nhau hoà vào nhau ở chỗ nối
const LAYER_GAP = 110; // ms giữa 2 lớp
const SOFT = "cubic-bezier(0.16, 1, 0.3, 1)"; // chậm dần rất êm ở cuối

/** Đường dải lụa (SVG) cho tab chưa có hình riêng: uốn qua lại giữa các nguyên liệu */
const RIBBON_D = (() => {
  const pts = [
    [150, -20],
    [345, 80],
    [62, 200],
    [345, 318],
    [62, 436],
    [345, 552],
    [62, 670],
    [345, 790],
    [120, 905],
    [300, 985],
  ];
  return pts
    .map(([x, y], i) => {
      if (!i) return `M${x} ${y}`;
      const [px, py] = pts[i - 1];
      const d = (y - py) * 0.6;
      return `C${px} ${py + d} ${x} ${y - d} ${x} ${y}`;
    })
    .join(" ");
})();

/** Hình minh hoạ cột trái: ảnh khách duyệt (tab.art) hoặc dải lụa vẽ + ảnh nguyên liệu bo tròn mờ viền */
function RibbonArt({ tab, shown, onLoad, onError }) {
  if (tab.art)
    return (
      <Image
        src={tab.art}
        alt=""
        fill
        sizes="(min-width: 1280px) 215px, 180px"
        quality={90}
        onLoad={onLoad}
        onError={onError}
        // ảnh nền trong suốt (WebP alpha) → dải lụa trong, không lộ khung
        className="object-contain"
      />
    );
  return (
    <>
      <svg viewBox={`0 0 ${ART_W} ${ART_H}`} className="absolute inset-0 size-full" fill="none">
        <path
          d={RIBBON_D}
          stroke="#d1dfbb"
          strokeOpacity=".45"
          strokeWidth="38"
          strokeLinecap="round"
        />
        <path
          d={RIBBON_D}
          stroke="#fff"
          strokeOpacity=".9"
          strokeWidth="2"
          transform="translate(0 -12)"
        />
        <path
          d={RIBBON_D}
          stroke="#b3ca93"
          strokeOpacity=".55"
          strokeWidth="1.2"
          transform="translate(0 13)"
        />
      </svg>
      {tab.layers.map((layer, i) =>
        layer.more ? null : (
          <div
            key={i}
            className="absolute aspect-square w-[38%] -translate-x-1/2 -translate-y-1/2"
            style={{
              left: `${i % 2 ? 44 : 56}%`,
              top: `${(ROW_Y[i] / ART_H) * 100}%`,
              opacity: shown ? 1 : 0,
              scale: shown ? "1" : ".85",
              transition: `opacity .8s ease ${i * 90}ms, scale 1s ${EASE} ${i * 90}ms`,
            }}
          >
            <Image
              src={layer.image ?? tab.image}
              alt=""
              fill
              sizes="110px"
              className="rounded-full [mask-image:radial-gradient(circle,#000_52%,transparent_71%)] object-cover"
            />
          </div>
        ),
      )}
    </>
  );
}

/** Hình dải lụa + danh sách — key theo tab để đổi tab là chạy lại hiệu ứng. */
function LayerDiagram({ tab, lang }) {
  const ref = useRef(null);
  const [shown, setShown] = useState(false);
  const [artReady, setArtReady] = useState(!tab.art);
  const [artFailed, setArtFailed] = useState(false);
  // các lớp đã ghép xong → thay bằng 1 hình liền (không lộ đường nối mảnh giữa các lớp)
  const [settled, setSettled] = useState(false);
  const releaseLayers = shown && artReady;
  const rowY = !artFailed && tab.artRows ? tab.artRows : ROW_Y;
  const artTab = artFailed ? { ...tab, art: undefined } : tab;
  const n = tab.layers.length;

  // chốt an toàn: ảnh chậm báo onLoad (cache, mạng chậm) → vẫn chạy hiệu ứng, không kẹt ở trạng thái ẩn
  useEffect(() => {
    if (!shown || artReady) return;
    const t = setTimeout(() => setArtReady(true), 1500);
    return () => clearTimeout(t);
  }, [shown, artReady]);

  useEffect(() => {
    if (!releaseLayers) return;
    const t = setTimeout(() => setSettled(true), (n - 1) * LAYER_GAP + 1450);
    return () => clearTimeout(t);
  }, [releaseLayers, n]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        // vào màn hình → tách lớp; cuộn ngược lên (khối rơi xuống dưới màn hình) → xếp chồng lại.
        // Đã cuộn qua phía trên thì giữ nguyên trạng thái tách.
        if (e.isIntersecting) setShown(true);
        else if (e.boundingClientRect.top > 0) {
          setShown(false);
          setSettled(false);
        }
      },
      { rootMargin: "0px 0px -20% 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  return (
    // -mt-4: đầu dải lụa luồn dưới thanh tab như hình mẫu
    <div ref={ref} className="relative -mt-4 flex">
      {/* hình minh hoạ: cao theo tỷ lệ ảnh gốc; cột chữ giãn bằng chiều cao này */}
      {/* Hiệu ứng LỚP như bản cũ: hình cắt thành n dải ngang (mỗi dải ôm 1 nguyên liệu, ranh giới ở giữa 2 dòng).
          Chưa tới: các dải XẾP CHỒNG sát nhau ở trên cùng; vào màn hình → trượt xuống đúng chỗ lần lượt từ trên xuống,
          ghép lại liền mạch thành 1 hình. Cuộn ngược lên → thu lại (lớp dưới về trước). */}
      <div
        aria-hidden="true"
        className="relative w-[180px] shrink-0 xl:w-[215px]"
        style={{ aspectRatio: `${ART_W} / ${ART_H}` }}
      >
        {/* hình liền: hiện dần khi các lớp đã ghép xong (hoà mềm, không "nháy" đổi hình) */}
        <div
          className="absolute inset-0"
          style={{ opacity: settled ? 1 : 0, transition: "opacity .6s ease" }}
        >
          <RibbonArt
            tab={artTab}
            shown
            onLoad={() => setArtReady(true)}
            onError={() => {
              setArtFailed(true);
              setArtReady(true);
            }}
          />
        </div>
        {tab.layers.map((_, i) => {
          const top = i ? (rowY[i - 1] + rowY[i]) / 2 : 0;
          const bottom = i < n - 1 ? (rowY[i] + rowY[i + 1]) / 2 : ART_H;
          const stacked = (-(rowY[i] - rowY[0]) + i * STACK) / ART_H; // về sát lớp đầu, cách nhau STACK
          const delay = (releaseLayers ? i : n - 1 - i) * LAYER_GAP;
          // mép lớp tan dần (mặt nạ gradient) thay vì cắt thẳng → không lộ vệt ngang cứng khi các lớp trượt
          const pct = (v) => `${((v / ART_H) * 100).toFixed(2)}%`;
          const mask = `linear-gradient(to bottom, ${
            i ? `transparent ${pct(top - FEATHER)}, #000 ${pct(top + FEATHER)}` : "#000 0%"
          }, ${i < n - 1 ? `#000 ${pct(bottom - FEATHER)}, transparent ${pct(bottom + FEATHER)}` : "#000 100%"})`;
          return (
            <div
              key={i}
              className="absolute inset-0"
              style={{
                zIndex: n - i,
                maskImage: mask,
                WebkitMaskImage: mask,
                opacity: settled || !artReady ? 0 : releaseLayers ? 1 : i ? 0.3 : 1,
                filter: releaseLayers ? "blur(0px)" : `blur(${i ? 3 : 0}px)`,
                transform: `translate3d(0, ${releaseLayers ? 0 : stacked * 100}%, 0)`,
                transition: settled
                  ? "opacity .6s ease"
                  : `transform ${releaseLayers ? 1.4 : 0.9}s ${SOFT} ${delay}ms, opacity 1s ease ${delay}ms, filter 1.1s ease ${delay}ms`,
              }}
            >
              <RibbonArt tab={artTab} shown />
            </div>
          );
        })}
      </div>

      {/* danh sách: tâm mỗi dòng ngang đúng nguyên liệu trong hình */}
      <ol className="relative min-w-0 flex-1">
        {tab.layers.map((layer, i) => (
          <li
            key={i}
            className="absolute inset-x-0 flex -translate-y-1/2 items-center gap-3.5 pl-1 xl:gap-4"
            style={{
              top: `${(rowY[i] / ART_H) * 100}%`,
              opacity: shown ? 1 : 0,
              transform: `translate3d(${shown ? 0 : 14}px, 0, 0)`,
              transition: shown
                ? `opacity .9s ease ${300 + i * LAYER_GAP}ms, transform 1.1s ${SOFT} ${300 + i * LAYER_GAP}ms`
                : `opacity .35s ease, transform .5s ${EASE}`,
            }}
          >
            {/* nét đứt nối nguyên liệu → số thứ tự (như mẫu) */}
            <span
              aria-hidden="true"
              className="border-forest/30 hidden w-10 shrink-0 border-t border-dashed xl:block"
            />
            <LayerBadge
              layer={layer}
              i={i}
              className="size-8 text-[12.5px] xl:size-9 xl:text-[13.5px] [&_svg]:size-3.5"
            />
            {layer.more ? (
              <Link
                href={href(lang, `/san-pham/${layer.urlSlug}`)}
                title={layer.benefit}
                className="group/more min-w-0 flex-1"
              >
                <LayerText layer={layer} more />
              </Link>
            ) : (
              <LayerText layer={layer} />
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** 2 dòng: tên thành phần (in hoa) + dạng chất / hàm lượng (chữ nhỏ, quá dài thì "...") */
function LayerText({ layer, more }) {
  return (
    <span className="block min-w-0 flex-1 leading-tight">
      <span className="flex items-center gap-1.5">
        <span
          className={cn(
            // màn 1024–1279px cột hẹp → 1 dòng chữ nhỏ hơn; từ 1280px chữ lớn như mẫu
            "text-forest truncate text-[13px] leading-snug font-semibold tracking-[0.03em] uppercase xl:text-[15.5px] xl:tracking-[0.07em]",
            more && "group-hover/more:text-sage-700 transition-colors",
          )}
        >
          {layer.name}
        </span>
        {more && <ArrowUpRight className="text-sage-600 size-4 shrink-0" aria-hidden="true" />}
      </span>
      {layer.benefit && (
        <span className="text-ink-muted mt-1 block truncate text-[13px] xl:mt-1.5 xl:text-[14.5px]">
          {layer.benefit}
        </span>
      )}
    </span>
  );
}

/** Số thứ tự; dòng "thành phần khác" dùng dấu + */
function LayerBadge({ layer, i, className }) {
  return layer.more ? (
    <span
      className={cn(
        "border-forest/40 text-forest grid size-6 shrink-0 place-items-center rounded-full border border-dashed",
        className,
      )}
    >
      <Plus className="size-3" aria-hidden="true" />
    </span>
  ) : (
    <span
      className={cn(
        "bg-forest grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold text-white",
        className,
      )}
    >
      {i + 1}
    </span>
  );
}

export default function IngredientLayers({ lang, data, tabs }) {
  const [tabId, setTabId] = useState(tabs?.[0]?.id);
  // Chưa có sản phẩm nào có thành phần (DB mới / trống, admin ẩn hết sản phẩm) → ẩn cả khối, không làm sập trang chủ
  if (!tabs?.length) return null;
  // tab đang chọn không còn (dữ liệu vừa đổi) → về tab đầu
  const tab = tabs.find((t) => t.id === tabId) ?? tabs[0];

  return (
    <section id="thanh-phan" className="bg-pearl section-y relative scroll-mt-16 overflow-hidden">
      <div className="mx-auto grid max-w-[1440px] gap-16 px-5 sm:px-10 lg:grid-cols-[minmax(0,11fr)_minmax(0,13fr)] lg:gap-0">
        {/* ---------- Cột trái: các lớp thành phần ---------- */}
        <div className="min-w-0 lg:pr-8 xl:pr-16">
          <LuxTitle title={data.title} accent={data.accent} size="sm" />

          {/* Tab chọn sản phẩm. Điện thoại: 2 cột chia đều trong khung bo tròn, chữ căn giữa và được xuống dòng
              (liều dùng tiếng Anh dài — "2 sachets per serving, 2–3 times a day" — từng tràn khỏi màn 375px).
              Từ tablet: dạng viên thuốc 1 hàng như cũ. */}
          <div
            role="tablist"
            className="reveal border-forest/10 bg-linen relative z-10 mt-7 grid w-full grid-cols-2 gap-1 rounded-[1.75rem] border p-1 sm:inline-flex sm:w-auto sm:max-w-full sm:rounded-full"
          >
            {tabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                type="button"
                aria-selected={t.id === tab.id}
                onClick={() => setTabId(t.id)}
                className={cn(
                  "flex min-w-0 flex-col items-center justify-center rounded-3xl px-3 py-2.5 text-center leading-tight transition-colors sm:items-start sm:rounded-full sm:px-6 sm:py-2 sm:text-left",
                  t.id === tab.id ? "bg-forest text-white" : "text-ink-soft hover:text-forest",
                )}
              >
                <span className="text-[12px] font-semibold tracking-[0.08em] text-balance uppercase sm:whitespace-nowrap">
                  {t.label}
                </span>
                <span
                  className={cn(
                    "mt-1 text-[11px] leading-snug text-balance sm:mt-0.5 sm:text-[11.5px] sm:leading-tight sm:whitespace-nowrap",
                    t.id === tab.id ? "text-white/70" : "text-ink-muted",
                  )}
                >
                  {t.time}
                </span>
              </button>
            ))}
          </div>

          {/* Desktop: sơ đồ tấm + danh sách */}
          <div className="hidden lg:block">
            <LayerDiagram key={tab.id} tab={tab} lang={lang} />
          </div>

          {/* Mobile / tablet: lưới 2 cột, không cuộn ngang */}
          <ol className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:hidden">
            {tab.layers.map((layer, i) => {
              const body = (
                <>
                  {/* ảnh minh hoạ thành phần (ô "N thành phần khác" không có) */}
                  {layer.image && !layer.more && (
                    <div className="relative -mx-4 -mt-4 mb-3 aspect-[4/3] overflow-hidden rounded-t-xl">
                      <Image
                        src={layer.image}
                        alt={layer.name}
                        fill
                        sizes="(min-width: 640px) 25vw, 50vw"
                        className="object-cover"
                      />
                    </div>
                  )}
                  <LayerBadge layer={layer} i={i} className="size-7" />
                  {/* tên dài ("Chiết xuất trà xanh") trong ô hẹp: chỉ xuống dòng ở khoảng trắng, không bẻ giữa chữ */}
                  <p className="text-forest mt-3 text-[12.5px] leading-snug font-semibold break-normal [overflow-wrap:normal] uppercase sm:text-[13px]">
                    {layer.name}
                  </p>
                  <p
                    className={cn(
                      "text-ink-muted mt-0.5 text-[13px]",
                      layer.more && "line-clamp-4",
                    )}
                  >
                    {layer.benefit}
                  </p>
                </>
              );
              return (
                <li
                  key={`${tab.id}-m-${i}`}
                  data-reveal={tab.id === "yodetox" ? "fade" : undefined}
                  className={cn(
                    "reveal bg-linen rounded-xl border",
                    layer.more
                      ? "border-forest/25 border-dashed"
                      : "border-forest/10 overflow-hidden p-4",
                  )}
                  style={{ "--reveal-delay": `${(i % 2) * 80}ms` }}
                >
                  {layer.more ? (
                    <Link href={href(lang, `/san-pham/${layer.urlSlug}`)} className="block p-4">
                      {body}
                    </Link>
                  ) : (
                    body
                  )}
                </li>
              );
            })}
          </ol>
        </div>

        {/* ---------- Cột phải: quy trình phía sau sản phẩm ---------- */}
        <div className="border-forest/10 flex min-w-0 flex-col lg:border-l lg:pl-12 xl:pl-16">
          <LuxTitle title={data.process.title} accent={data.process.accent} size="sm" />

          {/* 3 thẻ: điện thoại xếp dọc (thẻ ngang, không vuốt); từ tablet trở lên lưới 3 cột.
              Laptop+: thẻ giãn cao lấp đầy cột (lg:flex-1) → đáy cột phải bằng đáy cột trái, nút "Xem chứng
              nhận" nằm giữa ngay dưới thẻ, ngang hàng dòng "N thành phần khác" — 2 cột cân nhau. */}
          <ul className="mt-9 grid gap-4 sm:grid-cols-3 lg:min-h-[300px] lg:flex-1">
            {data.process.cards.map((c, i) => (
              <li
                key={c.title}
                className="reveal group relative aspect-[5/4] overflow-hidden rounded-2xl sm:aspect-[3/4] lg:aspect-auto lg:h-full"
                style={{ "--reveal-delay": `${i * 90}ms` }}
              >
                <Image
                  src={c.image}
                  alt=""
                  fill
                  sizes="(min-width: 1024px) 20vw, (min-width: 640px) 32vw, 92vw"
                  className="object-cover object-[center_30%] transition-transform duration-[1.2s] ease-out group-hover:scale-[1.05] sm:object-top"
                />
                {/* lớp tối phía dưới phủ cao hơn → số + chữ luôn rõ trên mọi ảnh (kể cả ảnh nền sáng) */}
                <div className="absolute inset-0 bg-gradient-to-t from-[#0d1a11]/95 via-[#0d1a11]/55 via-45% to-transparent to-75%" />
                <div className="absolute inset-x-0 bottom-0 p-5 text-white sm:p-4 xl:p-5">
                  {/* Cùng nhịp giữa 3 thẻ: số → tiêu đề (CANH TRÊN, luôn giữ chỗ 2 dòng) → mô tả (giữ chỗ 4 dòng)
                      → số / dòng đầu tiêu đề / dòng đầu mô tả của 3 thẻ thẳng hàng nhau, tiêu đề 1 dòng hay 2
                      dòng đều không làm lệch (trước đây tiêu đề dồn đáy nên số "trôi" khác nhau). */}
                  <span className="flex items-center gap-2 text-[12px] font-semibold tracking-[0.2em] text-white/85">
                    0{i + 1}
                    <span className="h-px w-6 bg-white/50" aria-hidden="true" />
                  </span>
                  <p className="mt-2 text-[13px] leading-snug font-semibold tracking-[0.04em] text-balance uppercase sm:min-h-[2lh] xl:text-[14px]">
                    {c.title}
                  </p>
                  {/* màn 1024–1279px thẻ hẹp (~160px) → mô tả dài tới 7 dòng: giữ chỗ 7 dòng để 3 thẻ vẫn thẳng */}
                  <p className="mt-1.5 text-[13.5px] leading-snug text-white/80 sm:min-h-[4lh] lg:min-h-[7lh] xl:min-h-[4lh]">
                    {c.text}
                  </p>
                </div>
              </li>
            ))}
          </ul>

          {/* nút căn giữa dưới 3 thẻ, sát thẻ (không còn khoảng trống lơ lửng) */}
          <div className="flex justify-center pt-8">
            <CircleLink href={href(lang, "/#chung-nhan")}>{data.process.cta}</CircleLink>
          </div>
        </div>
      </div>
    </section>
  );
}
