import { notFound } from "next/navigation";
import PageHero from "@/components/layout/PageHero";
import PaymentResult from "@/components/payment/PaymentResult";
import { ONLINE_METHODS, gatewayText } from "@/components/payment/gateways";
import Container from "@/components/ui/Container";
import { siteConfig } from "@/config/site";
import { heroImages } from "@/data/images";
import { ui } from "@/data/ui";
import { LOCALES, href, localize } from "@/i18n";
import { pageMeta } from "@/lib/seo";

/**
 * Trang kết quả thanh toán của từng cổng: /thanh-toan/<vnpay|momo|vietqr> (EN: /en/checkout/<…>) — cổng đưa khách
 * về đây sau khi thanh toán (xem be/src/services/payment.service.js, returnPath).
 */
// Khách tới trang này bằng 1 lần TẢI TRANG ĐẦY ĐỦ (cổng thanh toán chuyển hướng về), không phải bấm link trong web
// → không cần kiểm tra "chuyển trang tức thì" (Instant Navigation) của Next.js cho trang này.
export const instant = false;

export function generateStaticParams() {
  return LOCALES.flatMap((lang) => ONLINE_METHODS.map((gateway) => ({ lang, gateway })));
}

const TITLE = { vi: "Kết quả thanh toán", en: "Payment result" };
// Banner cùng bố cục trang Đặt hàng: dòng nhỏ + tiêu đề 2 màu + câu mô tả
const HERO = {
  vi: {
    eyebrow: "Thanh toán online qua {name}",
    title: "Kết quả",
    accent: "thanh toán",
    text: "Kết quả thanh toán đơn hàng của bạn được xác nhận trực tiếp với cổng thanh toán, ở ngay bên dưới.",
  },
  en: {
    eyebrow: "Online payment with {name}",
    title: "Payment",
    accent: "result",
    text: "Your payment result, confirmed directly with the payment provider, is right below.",
  },
};

export async function generateMetadata({ params }) {
  const { lang, gateway } = await params;
  const path = `/thanh-toan/${gateway}`;
  return {
    ...pageMeta({
      lang,
      path: { vi: path, en: path },
      title: TITLE[lang] ?? TITLE.vi,
      description: TITLE[lang] ?? TITLE.vi,
    }),
    // trang riêng của từng giao dịch → không lên Google, không gửi URL (có tham số giao dịch) sang trang khác
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

export default async function PaymentResultPage({ params }) {
  const { lang, gateway } = await params;
  if (!ONLINE_METHODS.includes(gateway)) notFound();
  const L = localize(ui, lang);
  const site = localize(siteConfig, lang);
  const H = HERO[lang] ?? HERO.vi;

  return (
    <>
      <PageHero
        compact
        image={heroImages.yodetoxDark}
        mobileImage={heroImages.yodetoxSquare}
        mobilePosition="58%"
        crumbs={[
          { label: L.home, href: href(lang, "/") },
          { label: L.checkout.title, href: href(lang, "/thanh-toan") },
          { label: TITLE[lang] ?? TITLE.vi },
        ]}
        eyebrow={H.eyebrow.replace("{name}", gatewayText(lang, gateway).name)}
        title={H.title}
        accent={H.accent}
        text={H.text}
      />
      <section className="bg-cream section-y">
        <Container wide>
          <PaymentResult lang={lang} method={gateway} hotline={{ phone: site.phone }} />
        </Container>
      </section>
    </>
  );
}
