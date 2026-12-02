import PageHero from "@/components/layout/PageHero";
import VnpayResult from "@/components/payment/VnpayResult";
import Container from "@/components/ui/Container";
import { siteConfig } from "@/config/site";
import { heroImages } from "@/data/images";
import { ui } from "@/data/ui";
import { href, localize } from "@/i18n";
import { pageMeta } from "@/lib/seo";

const TITLE = { vi: "Kết quả thanh toán", en: "Payment result" };
// Banner cùng bố cục trang Đặt hàng: dòng nhỏ + tiêu đề 2 màu + câu mô tả
const HERO = {
  vi: {
    eyebrow: "Thanh toán online qua VNPay",
    title: "Kết quả",
    accent: "thanh toán",
    text: "Cảm ơn bạn đã tin chọn Mayqueen — kết quả thanh toán đơn hàng của bạn ở ngay bên dưới.",
  },
  en: {
    eyebrow: "Online payment with VNPay",
    title: "Payment",
    accent: "result",
    text: "Thank you for choosing Mayqueen — your order's payment result is right below.",
  },
};

export async function generateMetadata({ params }) {
  const { lang } = await params;
  return {
    ...pageMeta({
      lang,
      path: { vi: "/thanh-toan/vnpay", en: "/thanh-toan/vnpay" },
      title: TITLE[lang] ?? TITLE.vi,
      description: TITLE[lang] ?? TITLE.vi,
    }),
    // trang riêng của từng giao dịch → không lên Google, không gửi URL (có tham số giao dịch) sang trang khác
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

/** VNPay đưa khách về đây (vnp_ReturnUrl) sau khi thanh toán — xem be/src/services/payment.service.js */
export default async function VnpayReturnPage({ params }) {
  const { lang } = await params;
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
        eyebrow={H.eyebrow}
        title={H.title}
        accent={H.accent}
        text={H.text}
      />
      <section className="bg-cream section-y">
        <Container wide>
          <VnpayResult lang={lang} hotline={{ phone: site.phone }} />
        </Container>
      </section>
    </>
  );
}
