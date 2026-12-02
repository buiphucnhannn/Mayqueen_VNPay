import Image from "@/components/ui/Img";
import Parallax from "@/components/fx/Parallax";
import CircleLink from "@/components/ui/CircleLink";
import LuxTitle from "@/components/ui/LuxTitle";
import { href } from "@/i18n";
import { cn } from "@/lib/utils";

/**
 * Khối 2 — Câu chuyện thương hiệu "Mất cân nặng được gì" (nội dung khách duyệt), nền tối xanh rêu.
 *
 * Bố cục kiểu tạp chí để bài dài không làm khối quá cao:
 *   tiêu đề → đoạn dẫn (chữ lớn, trải ngang) → thân bài CHIA 2 CỘT theo mạch nội dung
 *   (cột 1: nỗi lo — cột 2: điều nhận được, có câu nhấn) → nút.
 * Máy tính: ảnh sản phẩm tràn nền bên phải, GIỮ ĐÚNG TỶ LỆ (không phóng / cắt → luôn trọn 2 hộp), 4 mép
 * làm mờ tan vào nền bằng mặt nạ trong suốt (không lộ đường viền). Điện thoại / tablet: ảnh trên, 1 cột chữ.
 * data.split = vị trí đoạn bắt đầu cột 2.
 */
export default function BrandStory({ lang, data }) {
  const [lead, ...body] = data.paragraphs;
  const split = Math.max(1, (data.split ?? 4) - 1);
  const columns = [body.slice(0, split), body.slice(split)];

  const para = (p, i) =>
    p.quote ? (
      <p
        key={i}
        className="reveal border-sage-300/70 text-sage-200 border-l-2 py-1 pl-5 font-serif text-[24px] leading-snug italic sm:text-[27px]"
        style={{ "--reveal-delay": `${120 + i * 60}ms` }}
      >
        {p.text}
      </p>
    ) : (
      <p
        key={i}
        className="reveal text-pearl/80 text-[15px] leading-relaxed"
        style={{ "--reveal-delay": `${120 + i * 60}ms` }}
      >
        {p}
      </p>
    );

  const cta = (
    <div className="reveal flex flex-wrap items-center gap-x-8 gap-y-6">
      <CircleLink href={href(lang, "/san-pham")} light>
        {data.cta}
      </CircleLink>
      {/* chưa có tên người ký → ẩn */}
      {data.founder && (
        <p className="border-sage-300/60 border-l-2 pl-4 leading-tight">
          <span className="text-pearl block font-serif text-lg">{data.founder}</span>
          <span className="text-pearl/60 mt-1 block text-[11px] tracking-[0.14em] uppercase">
            {data.founderTitle}
          </span>
        </p>
      )}
    </div>
  );

  return (
    <section id="cau-chuyen" className="bg-moss text-pearl relative scroll-mt-16 overflow-hidden">
      {/* Máy tính: ẢNH NỀN — ảnh sản phẩm đã mở rộng sang trái (cỏ + ánh sáng xanh liền mạch,
          cao thêm phần phông phía trên — public/images/hero/story-combo-scene-v3.jpg). Bề rộng theo vw + neo đáy phải → sản phẩm luôn nằm trọn ở ~45%
          bên phải ở MỌI cỡ màn (không phóng to đè lên chữ); cỏ chạy suốt đáy khối, phía trên tan vào nền tối. */}
      {/* Khung ảnh canh GIỮA trang, rộng tối đa 1920px: màn rất rộng / thu nhỏ trình duyệt (zoom-out) thì ảnh KHÔNG
          phóng to theo bề ngang nữa (trước đây sản phẩm to quá khổ, bị cắt) — giữ đúng bố cục như màn 1920,
          2 mép trái / phải tan vào nền. */}
      <div className="absolute inset-y-0 left-1/2 hidden w-full max-w-[1920px] -translate-x-1/2 min-[1921px]:[mask-image:linear-gradient(to_right,transparent,#000_16%,#000_96%,transparent)] lg:block">
        {/* Parallax: ảnh trôi chậm hơn trang khi cuộn (cảm giác chiều sâu như bản cũ); -bottom-2 = phần dư che mép đáy */}
        <Parallax
          speed={0.1}
          className="absolute right-0 -bottom-[3vw] aspect-[4052/2516] w-full [mask-image:linear-gradient(to_bottom,transparent,#000_18%)] min-[1921px]:-bottom-[58px]"
        >
          <div className="reveal absolute inset-0" data-reveal="zoom">
            <Image
              src={data.wideImage ?? data.image}
              alt=""
              fill
              sizes="(min-width: 1920px) 1920px, 100vw"
              quality={90}
              className="object-cover"
            />
          </div>
        </Parallax>
        {/* trái tối dần cho chữ rõ */}
        <div className="absolute inset-0 bg-gradient-to-r from-[#0b160e]/90 via-[#0b160e]/55 via-40% to-transparent to-65%" />
      </div>

      <div className="relative mx-auto max-w-[1440px] px-5 py-16 sm:px-10 sm:py-20 lg:py-14">
        {/* Điện thoại / tablet: ảnh sản phẩm thành khối riêng phía trên */}
        <div className="relative -mx-5 -mt-16 mb-10 aspect-[4/3] overflow-hidden sm:-mx-10 sm:-mt-20 sm:aspect-[16/9] lg:hidden">
          <Image
            src={data.image}
            alt=""
            fill
            sizes="140vw"
            className="object-cover object-[78%_center]"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0b160e] via-[#0b160e]/10 to-transparent to-50%" />
        </div>

        <div className="lg:max-w-[58%]">
          <LuxTitle
            eyebrow={data.eyebrow}
            title={data.title}
            accent={data.accent}
            light
            className="xl:[&_.accent]:ml-[0.3em] xl:[&_.accent]:inline [&_h2]:text-balance"
          />

          {/* đoạn dẫn: chữ lớn, trải ngang cả 2 cột */}
          <p className="reveal text-pearl mt-5 text-[17px] leading-relaxed text-pretty sm:text-[19px]">
            {lead}
          </p>

          {/* thân bài 2 cột: nỗi lo | điều nhận được */}
          <div className="mt-4 grid gap-4 sm:mt-6 sm:grid-cols-2 sm:gap-x-10">
            {columns.map((col, c) => (
              <div key={c} className="flex flex-col gap-4">
                {col.map((p, i) => para(p, c * 10 + i))}
                {/* nút nằm cuối cột 1 (cột ngắn hơn) → 2 cột cân đáy, khối thấp hơn */}
                {c === 0 && <div className="hidden pt-3 sm:block">{cta}</div>}
              </div>
            ))}
          </div>
          <div className="mt-8 sm:hidden">{cta}</div>
        </div>
      </div>
    </section>
  );
}
