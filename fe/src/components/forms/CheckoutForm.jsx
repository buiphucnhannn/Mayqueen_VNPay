"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import Honeypot from "@/components/forms/Honeypot";
import Image from "@/components/ui/Img";
import {
  BadgePercent,
  Banknote,
  Check,
  CheckCircle2,
  CreditCard,
  Loader2,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  Truck,
} from "lucide-react";
import QtyStepper from "@/components/cart/QtyStepper";
import Button from "@/components/ui/Button";
import { siteConfig } from "@/config/site";
import { useCart } from "@/context/CartContext";
import { href } from "@/i18n";
import { api } from "@/lib/api";
import CartPackSummary from "@/components/cart/CartPackSummary";
import PackInfo from "@/components/cart/PackInfo";
import ConsentCheckbox, { consentPayload } from "@/components/forms/ConsentCheckbox";
import {
  forgetPendingCheckout,
  pendingCheckout,
  rememberPendingCheckout,
} from "@/components/payment/vnpay-session";
import {
  NAME_MAX,
  cleanName,
  cn,
  formatPrice,
  isValidPhone,
  nameProblem,
  phoneInput,
} from "@/lib/utils";

const initial = { name: "", phone: "", address: "", province: "", note: "" };
const LAST_ORDER = "mq_last_order"; // sessionStorage: đơn vừa đặt (hiện lại khi tải lại trang thành công)

// Thông báo lỗi riêng của trang đặt hàng (theo ngôn ngữ trang)
const MESSAGES = {
  vi: {
    payVnpay: "Thanh toán qua VNPay",
    redirecting: "Đang chuyển sang VNPay…",
    stepsTitle: "Thanh toán chỉ với 3 bước",
    steps: [
      "Bấm nút “Thanh toán qua VNPay”.",
      "Mở app ngân hàng hoặc ví điện tử, quét mã QR trên trang VNPay.",
      "Thanh toán xong, website tự đưa bạn quay lại để xem kết quả đơn hàng.",
    ],
    stepsNote: "Trả tiền xong là đơn được xác nhận ngay, lại còn miễn phí giao hàng.",
    codTitle: "Nhận hàng rồi mới trả tiền",
    codSteps: [
      "Bấm nút “Xác nhận đặt hàng”.",
      "Chuyên viên gọi điện xác nhận đơn trong giờ làm việc.",
      "Kiểm tra hàng khi nhận, rồi trả tiền cho bưu tá.",
    ],
    codFree: "Đơn của bạn được miễn phí giao hàng.",
    codFreeFrom: "Đơn từ {amount} được miễn phí giao hàng.",
    vnpayBoxTitle: "Thanh toán an toàn qua VNPay",
    vnpayBoxText:
      "Bạn sẽ được chuyển sang trang VNPay để quét mã QR. Giao dịch do VNPay xử lý và bảo mật, Mayqueen không lưu thông tin tài khoản của bạn.",
    vnpayHint: "Bạn có 15 phút để hoàn tất thanh toán.",
    network:
      "Mạng chậm hoặc mất kết nối nên chưa nhận được xác nhận. Vui lòng bấm “{button}” lại — hệ thống không tạo trùng đơn — hoặc gọi hotline {phone}.",
    priceChanged:
      "Giá sản phẩm vừa được cập nhật, tổng thanh toán mới là {total}. Vui lòng kiểm tra lại đơn rồi bấm “{button}” để xác nhận.",
    unavailable:
      "Sản phẩm sau vừa ngừng bán nên đã được bỏ khỏi giỏ: {items}. Vui lòng kiểm tra lại đơn trước khi đặt.",
    track: "Tra cứu đơn hàng",
    remove: "Bỏ khỏi đơn",
    payUnavailable:
      "Thanh toán online tạm thời chưa hỗ trợ. Vui lòng chọn thanh toán khi nhận hàng (COD) hoặc gọi hotline {phone}.",
    payLinkError:
      "Chưa mở được trang VNPay. Giỏ hàng vẫn được giữ — bạn bấm thanh toán lại nhé, hoặc gọi hotline {phone}.",
    orPrepay: "Hoặc thanh toán trước qua VNPay để được miễn phí vận chuyển ngay.",
    paidBadge: "Đã thanh toán qua VNPay",
  },
  en: {
    payVnpay: "Pay with VNPay",
    redirecting: "Redirecting to VNPay…",
    stepsTitle: "Pay in just 3 steps",
    steps: [
      "Press “Pay with VNPay”.",
      "Open your banking or e-wallet app and scan the QR code on VNPay.",
      "Once paid, you'll be brought straight back here to see your order status.",
    ],
    stepsNote: "Your order is confirmed as soon as you pay — and shipping is free.",
    codTitle: "Receive first, pay later",
    codSteps: [
      "Press “Place order”.",
      "We'll call to confirm your order during business hours.",
      "Check the parcel on delivery, then pay the courier.",
    ],
    codFree: "Your order ships free.",
    codFreeFrom: "Orders from {amount} ship free.",
    vnpayBoxTitle: "Pay securely with VNPay",
    vnpayBoxText:
      "You'll be taken to VNPay to scan the QR code. VNPay processes and secures the payment — Mayqueen never stores your account details.",
    vnpayHint: "You have 15 minutes to complete your payment.",
    network:
      "Your connection is slow or offline, so we couldn't confirm your order. Please press “{button}” again — you won't be charged twice — or call {phone}.",
    priceChanged:
      "Prices were just updated; your new total is {total}. Please review your order and press “{button}” to confirm.",
    unavailable:
      "These items are no longer available and were removed from your cart: {items}. Please review your order.",
    track: "Track this order",
    remove: "Remove from order",
    payUnavailable:
      "Online payment is temporarily unavailable. Please choose cash on delivery (COD) or call {phone}.",
    payLinkError:
      "We couldn't open VNPay. Your bag is saved — just press pay again, or call {phone}.",
    orPrepay: "Or prepay with VNPay to get free shipping right away.",
    paidBadge: "Paid with VNPay",
  },
};

const noopSubscribe = () => () => {};

/** Mã ngẫu nhiên cho 1 lần đặt hàng (chống trùng đơn khi gửi lại) */
const newKey = () =>
  globalThis.crypto?.randomUUID?.() ??
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;

/**
 * Tên hình thức thanh toán: phần trong ngoặc "(COD)" giữ NGUYÊN KHỐI — màn hẹp thì cả ngoặc
 * xuống dòng cùng nhau, không bị ngắt giữa ngoặc.
 */
// Từ ghép tiếng Việt KHÔNG được ngắt đôi ("nhận / hàng", "qua / VNPay") → nối bằng khoảng trắng không ngắt dòng
const COMPOUNDS = ["Thanh toán", "nhận hàng", "qua VNPay", "Cash on", "with VNPay"];
const keepWords = (s) => COMPOUNDS.reduce((acc, w) => acc.replace(w, w.replace(/ /g, "\u00a0")), s);

function PayTitle({ text }) {
  const m = /^(.*?)\s*(\([^)]*\))$/.exec(text ?? "");
  if (!m) return keepWords(text ?? "");
  return (
    <>
      {keepWords(m[1])} <span className="whitespace-nowrap">{m[2]}</span>
    </>
  );
}

const PAY_COD = "cod";
const PAY_VNPAY = "vnpay";

// Trang đặt hàng: thông tin giao hàng + hình thức thanh toán (COD / VNPay) + tóm tắt đơn.
// Gửi tới backend POST /api/v1/orders (be/) — backend tính lại giá + phí ship theo đúng luật bên dưới.
// VNPay: backend trả paymentUrl (link VNPay đã ký) → trình duyệt chuyển sang VNPay; kết quả ở /thanh-toan/vnpay.
export default function CheckoutForm({ labels }) {
  const {
    lang,
    products,
    lines,
    subtotal,
    saved,
    shipping: codShipping,
    setQty,
    clear,
  } = useCart();
  const [paymentMethod, setPaymentMethod] = useState(PAY_COD);
  // Trả trước qua VNPay → miễn phí vận chuyển; COD → theo ngưỡng freeship (giỏ hàng tính sẵn).
  // Giữ ĐỒNG BỘ với shippingFeeFor ở be/src/services/payment.service.js
  const shipping = paymentMethod === PAY_VNPAY ? 0 : codShipping;
  const total = subtotal + shipping;
  // Bấm VNPay → cuộn mượt xuống cho thấy trọn khung VNPay + ô đồng ý + nút thanh toán (đáy khung "Đơn hàng của
  // bạn" chạm đáy màn hình); bấm lại COD → cuộn về đúng chỗ cũ.
  const summaryRef = useRef(null);
  const vnpayBoxRef = useRef(null);
  const scrollIntent = useRef(null); // "toVnpay" | "back" — chỉ cuộn khi khách vừa bấm chọn
  const scrollBefore = useRef(null);
  const selectPayment = (method) => {
    if (method === paymentMethod) return;
    scrollIntent.current = method === PAY_VNPAY ? "toVnpay" : "back";
    setPaymentMethod(method);
  };
  useEffect(() => {
    const intent = scrollIntent.current;
    scrollIntent.current = null;
    if (!intent) return;
    const to = (y) =>
      window.__lenis
        ? window.__lenis.scrollTo(y, { duration: 0.9 })
        : window.scrollTo({ top: y, behavior: "smooth" });
    if (intent === "back") {
      if (scrollBefore.current !== null) to(scrollBefore.current);
      scrollBefore.current = null;
      return;
    }
    // đợi khung VNPay vẽ xong rồi mới đo vị trí
    requestAnimationFrame(() => {
      const form = summaryRef.current?.closest("form")?.getBoundingClientRect();
      const box = vnpayBoxRef.current?.getBoundingClientRect();
      const aside = summaryRef.current?.closest("aside");
      if (!form || !box || !aside) return;
      // Đích: ĐÁY FORM (2 cột cao bằng nhau) chạm đáy màn hình, chừa 24px → thấy trọn khung VNPay, ô đồng ý, nút
      // thanh toán + dòng nhắc; 2 cột kết thúc ngang nhau.
      // Máy tính: cột "Đơn hàng của bạn" DÍNH (sticky) — không trôi theo trang nên không đo theo đáy khung đó được;
      // nó chỉ nhả ra đúng lúc đáy form tới → đo theo đáy form.
      const fitBottom = form.bottom - window.innerHeight + 24;
      // Điện thoại (cột xếp dọc, không dính): không kéo quá làm khung VNPay chui dưới thanh menu
      const sticky = getComputedStyle(aside).position === "sticky";
      const delta = sticky ? fitBottom : Math.min(fitBottom, box.top - 110);
      if (delta < 24) return; // đã thấy đủ → không cuộn (tránh giật)
      scrollBefore.current = window.scrollY;
      to(window.scrollY + delta);
    });
  }, [paymentMethod]);
  // đang chuyển sang VNPay (giữ nút ở trạng thái chờ, không cho bấm lại)
  const [redirecting, setRedirecting] = useState(false);

  const [values, setValues] = useState(initial);
  // ô "Tôi đồng ý … Chính sách bảo mật / đổi trả" — KHÔNG tick sẵn (luật yêu cầu khách chủ động đồng ý)
  const [agree, setAgree] = useState(false);
  const [errors, setErrors] = useState({});
  const [status, setStatus] = useState("idle"); // idle | sending | error
  const [order, setOrder] = useState(null);
  const [formError, setFormError] = useState("");
  // Đã đặt xong (giỏ trống) → đi mua tiếp rồi "Mua ngay" quay lại: component được dùng lại nên vẫn giữ
  // màn "thành công" cũ. Giỏ có hàng trở lại = đơn mới → trả về form đặt hàng.
  if (order && lines.length > 0) {
    setOrder(null);
    setStatus("idle"); // mở khoá nút "Đặt hàng" cho đơn mới (đơn trước giữ ở trạng thái "đang gửi")
  }

  const set = (key) => (e) => {
    // ô SĐT: chỉ nhận số, + và ký tự ngăn cách (chữ, HTML, emoji bị loại ngay khi gõ / dán)
    const value = key === "phone" ? phoneInput(e.target.value) : e.target.value;
    setValues((v) => ({ ...v, [key]: value }));
    if (errors[key]) setErrors((x) => ({ ...x, [key]: undefined }));
  };

  const honeypot = useRef(null);
  // Khóa gửi bằng ref (đổi NGAY, không chờ React vẽ lại) → bấm 2 lần thật nhanh cũng chỉ tạo 1 đơn
  const locked = useRef(false);
  const attempt = useRef(null); // { sig, key } — mã chống trùng của lần đặt hiện tại
  const [accepted, setAccepted] = useState(null); // { sig, total } — tổng mới khách đã được báo
  const router = useRouter();
  const msg = MESSAGES[lang] ?? MESSAGES.vi;
  // chọn VNPay → nút cuối đổi thành "Thanh toán qua VNPay"
  const buttonLabel = paymentMethod === PAY_VNPAY ? msg.payVnpay : labels.placeOrder;
  // false khi render ở server / lần vẽ đầu, true sau khi trình duyệt nhận trang (giỏ hàng đã đọc được)
  const hydrated = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );

  // Đã đặt xong rồi tải lại trang → hiện lại màn "Đặt hàng thành công" kèm mã đơn (giữ 30 phút trong tab này)
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(LAST_ORDER) ?? "null");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- đọc sessionStorage chỉ làm được sau khi mount
      if (saved && Date.now() - saved.at < 30 * 60 * 1000) setOrder(saved);
    } catch {}
  }, []);

  // Đặt xong → cuộn tới ngay khối "Đặt hàng thành công" (mã đơn + tổng tiền). Trước đây cuộn lên đầu trang:
  // điện thoại chỉ thấy ảnh bìa "Điền thông tin giao hàng…", khách phải tự cuộn mới thấy mã đơn.
  const successRef = useRef(null);
  const placedId = order?.orderId;
  // chỉ cuộn khi có ĐƠN MỚI (theo mã đơn) — cập nhật trạng thái thanh toán bên dưới không làm trang giật
  useEffect(() => {
    if (!placedId || !successRef.current) return;
    const y = successRef.current.getBoundingClientRect().top + window.scrollY - 110;
    if (window.__lenis) window.__lenis.scrollTo(y, { immediate: true });
    else window.scrollTo({ top: y });
    successRef.current.focus({ preventScroll: true });
  }, [placedId]);

  /** Lỗi ở ô nào → cuộn tới + đặt con trỏ vào ô đầu tiên (điện thoại: lỗi thường nằm ngoài màn hình) */
  const focusField = (key) =>
    requestAnimationFrame(() => {
      const el = document.getElementById(`co-${key}`);
      if (!el) return;
      const y = el.getBoundingClientRect().top + window.scrollY - 140;
      if (window.__lenis) window.__lenis.scrollTo(y, { duration: 0.6 });
      else window.scrollTo({ top: y, behavior: "smooth" });
      el.focus({ preventScroll: true });
    });

  /** Chuyển sang VNPay. Đơn trả về không kèm link (link cũ hết hạn) → xin link mới bằng mã đơn + SĐT */
  const goToVnpay = async (placed, phone) => {
    let url = placed.paymentUrl;
    if (!url) {
      const res = await api("/payments/vnpay/retry", {
        method: "POST",
        timeout: 20_000,
        body: { orderId: placed.orderId, phone, lang },
      });
      if (res.data.paid) return false; // thực ra đã trả tiền → hiện màn thành công
      url = res.data.paymentUrl;
    }
    if (!url) throw new Error("no payment url");
    setRedirecting(true);
    window.location.assign(url);
    return true;
  };
  // Khách bấm "Quay lại" từ trang VNPay: trình duyệt khôi phục NGUYÊN trang cũ từ bộ nhớ (bfcache) — nút còn kẹt
  // "Đang chuyển sang VNPay…" → mở khóa lại. Giỏ hàng + thông tin vẫn còn nguyên, bấm thanh toán là tiếp tục đúng
  // phiên thanh toán cũ (không tạo phiên mới).
  useEffect(() => {
    const onShow = (e) => {
      if (!e.persisted) return;
      locked.current = false;
      setRedirecting(false);
      setStatus("idle");
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    if (locked.current || status === "sending" || redirecting) return; // chặn bấm đặt hàng 2 lần
    setFormError(""); // bỏ thông báo lỗi của lần bấm trước (không hiện 2 lỗi cùng lúc)
    const next = {};
    const problem = nameProblem(values.name);
    if (problem)
      next.name = { empty: labels.required, short: labels.nameShort, invalid: labels.nameInvalid }[
        problem
      ];
    if (!isValidPhone(values.phone)) next.phone = labels.phoneError;
    if (!values.address.trim()) next.address = labels.required;
    if (!agree) next.consent = true;
    setErrors(next);
    if (Object.keys(next).length) return focusField(Object.keys(next)[0]);

    const items = lines.map(({ slug, optionId, qty }) => ({ slug, optionId, qty }));
    const phone = values.phone.trim();
    const customer = { ...values, name: cleanName(values.name), phone };
    // Mã chống trùng: giữ nguyên khi khách bấm lại với giỏ + thông tin + hình thức thanh toán Y HỆT (lỗi mạng, hoặc
    // quay về từ VNPay rồi bấm thanh toán tiếp) → backend trả CHÍNH phiên / đơn đã tạo, không tạo thêm.
    // Có thay đổi → mã mới, kèm mã phiên VNPay dở dang cũ để backend bỏ phiên đó.
    const sig = JSON.stringify({ items, paymentMethod, customer });
    const pending = pendingCheckout();
    if (attempt.current?.sig !== sig)
      attempt.current = { sig, key: pending?.sig === sig ? pending.key : newKey() };
    const replaceOrderId = pending && pending.sig !== sig ? pending.orderId : undefined;
    // Khách đã được báo giá mới (lỗi PRICE_CHANGED) và bấm đặt lại → đồng ý với tổng mới đó
    const expectedTotal = accepted?.sig === sig ? accepted.total : total;

    locked.current = true;
    setStatus("sending");
    setFormError("");
    let placed = null;
    try {
      const res = await api("/orders", {
        method: "POST",
        timeout: 25_000,
        body: {
          customer,
          items,
          paymentMethod,
          lang,
          consent: consentPayload(),
          idempotencyKey: attempt.current.key,
          expectedTotal,
          ...(replaceOrderId && { replaceOrderId }),
          website: honeypot.current?.value ?? "",
        },
      });
      // giữ SĐT để link "Tra cứu đơn hàng" điền sẵn cả mã đơn lẫn SĐT (khách không phải gõ lại)
      placed = { ...res.data, phone };

      // VNPay chưa trả tiền (mới có phiên thanh toán, CHƯA có đơn) → GIỮ NGUYÊN giỏ hàng + form (khách hủy / quay lại
      // vẫn thanh toán tiếp được), nhớ phiên của tab này rồi chuyển sang VNPay. Giỏ chỉ dọn khi đã trả tiền.
      // (Dọn giỏ ở đây = form biến thành "Giỏ hàng trống", trang co lại → giật xuống footer trước khi chuyển trang.)
      if (placed.paymentMethod === PAY_VNPAY && placed.paymentStatus !== "paid") {
        rememberPendingCheckout({ orderId: placed.orderId, phone, sig, key: attempt.current.key });
        if (await goToVnpay(placed, phone)) return; // giữ "đang chuyển…" tới khi trang chuyển đi
        placed = { ...placed, paymentStatus: "paid" };
      }

      // Đã có đơn (COD vừa đặt / VNPay đã trả) → dọn giỏ, quên phiên dở dang + mã chống trùng
      forgetPendingCheckout();
      attempt.current = null;
      setAccepted(null);
      clear();
      setAgree(false); // đơn sau khách tick lại (mỗi lần gửi thông tin = 1 lần đồng ý)
      setOrder(placed);
      locked.current = false; // màn "thành công" đã thay form → mở khoá sẵn cho lần mua sau
      try {
        sessionStorage.setItem(LAST_ORDER, JSON.stringify({ ...placed, at: Date.now() }));
      } catch {}
    } catch (err) {
      locked.current = false;
      setStatus("error");
      setRedirecting(false);
      // Đã có phiên thanh toán nhưng chưa mở được VNPay → giỏ + form còn nguyên; bấm lại = tiếp tục đúng phiên này.
      // Phiên đã hết hạn → quên phiên + mã chống trùng → lần bấm sau tạo phiên mới.
      if (placed) {
        if (err.code === "SESSION_EXPIRED") {
          forgetPendingCheckout();
          attempt.current = null;
        }
        setFormError(
          err.status === 0
            ? msg.network.replace("{phone}", siteConfig.phone).replace("{button}", buttonLabel)
            : msg.payLinkError.replace("{phone}", siteConfig.phone),
        );
        return;
      }
      // backend kiểm tra lại cùng luật → báo đúng ô sai, câu chữ theo ngôn ngữ trang
      const fields = new Set((Array.isArray(err.details) ? err.details : []).map((d) => d.field));
      // backend bắt buộc có đồng ý Chính sách bảo mật / đổi trả → báo ngay ở ô tick
      if (err.status === 422 && [...fields].some((f) => f.startsWith("body.consent"))) {
        setAgree(false);
        setErrors({ consent: true });
        focusField("consent");
      } else if (
        err.status === 422 &&
        (fields.has("body.customer.name") || fields.has("body.customer.phone"))
      ) {
        setErrors({
          ...(fields.has("body.customer.name") && { name: labels.nameInvalid }),
          ...(fields.has("body.customer.phone") && { phone: labels.phoneError }),
        });
        focusField(fields.has("body.customer.name") ? "name" : "phone");
      } else if (err.code === "ITEM_UNAVAILABLE") {
        // Món vừa ngừng bán / bị ẩn → bỏ khỏi giỏ, nói rõ món nào, tải lại dữ liệu sản phẩm mới nhất
        const gone = err.details.map((d) => `${d.slug}:${d.optionId}`);
        const names = lines.filter((l) => gone.includes(l.key)).map((l) => l.name);
        err.details.forEach((d) => setQty(d.slug, d.optionId, 0));
        router.refresh();
        setFormError(msg.unavailable.replace("{items}", names.join(", ") || "—"));
      } else if (err.code === "PRICE_CHANGED") {
        // Giá vừa đổi → không tự đặt với số tiền khác: báo tổng mới, khách bấm lại = đồng ý
        setAccepted({ sig, total: err.details.total });
        router.refresh();
        setFormError(
          msg.priceChanged
            .replace("{total}", formatPrice(err.details.total, lang))
            .replace("{button}", buttonLabel),
        );
      } else if (err.code === "PAYMENT_METHOD_UNAVAILABLE") {
        setPaymentMethod(PAY_COD);
        setFormError(msg.payUnavailable.replace("{phone}", siteConfig.phone));
      } else if (err.status === 0)
        // mất mạng / quá lâu: đơn CÓ THỂ đã lưu → bấm lại an toàn nhờ mã chống trùng
        setFormError(
          msg.network.replace("{phone}", siteConfig.phone).replace("{button}", buttonLabel),
        );
      else setFormError(err.status === 429 ? labels.rateLimited : labels.error);
    }
  };

  if (order) {
    const paidOnline = order.paymentMethod === PAY_VNPAY && order.paymentStatus === "paid";
    const trackHref = `${href(lang, "/tra-cuu-don-hang")}?ma=${encodeURIComponent(order.orderId)}${order.phone ? `&sdt=${encodeURIComponent(order.phone)}` : ""}`;
    return (
      <div
        ref={successRef}
        tabIndex={-1}
        // khung trang (section-y) đã có lề 64–96px trên/dưới → không thêm lề riêng, kéo gọn bớt 1 chút
        className="mx-auto -my-4 max-w-lg text-center outline-none sm:-my-6 lg:-my-8"
        role="status"
      >
        <span className="bg-leaf-soft text-sage-700 mx-auto grid size-20 [animation:popIn_.5s_ease-out] place-items-center rounded-full">
          <CheckCircle2 className="size-10" aria-hidden="true" />
        </span>
        <h2 className="h-display mt-6 text-4xl">{labels.thanks}</h2>
        <p className="text-ink-soft mx-auto mt-3 max-w-lg">
          {paidOnline ? labels.thanksTextPaid : labels.thanksText}
        </p>
        {paidOnline && (
          <p className="mt-4 inline-flex [animation:popIn_.4s_ease-out] items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-4 py-1.5 text-sm font-semibold text-emerald-800">
            <ShieldCheck className="size-4" aria-hidden="true" />
            {msg.paidBadge}
          </p>
        )}
        <p className="bg-sage-50 mt-6 inline-block rounded-full px-5 py-2 text-sm">
          {labels.orderId}: <strong className="text-forest">{order.orderId}</strong> -{" "}
          {formatPrice(order.total, lang)}
        </p>
        <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Button href={href(lang, "/san-pham")} arrow>
            {labels.continue}
          </Button>
          <Button href={href(lang, "/")} variant="outline">
            {labels.backHome}
          </Button>
        </div>
        <a
          href={trackHref}
          className="text-sage-700 hover:text-forest mt-6 inline-block text-sm font-medium underline-offset-4 hover:underline"
        >
          {msg.track} →
        </a>
      </div>
    );
  }

  // Trước khi đọc xong giỏ hàng (localStorage) → khung chờ, tránh chớp màn "Giỏ hàng trống" khi tải lại trang
  if (!hydrated)
    return (
      <div
        className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:gap-14"
        aria-busy="true"
      >
        <div className="bg-pearl/70 shadow-card h-96 animate-pulse rounded-lg" />
        <div className="bg-pearl/70 shadow-card h-80 animate-pulse rounded-lg" />
      </div>
    );

  if (lines.length === 0)
    return (
      <div className="flex flex-col items-center py-16 text-center">
        <span className="bg-sage-100 text-sage-600 grid size-20 place-items-center rounded-full">
          <ShoppingBag className="size-8" aria-hidden="true" />
        </span>
        <p className="text-forest mt-5 font-serif text-3xl">{labels.empty}</p>
        <Button href={href(lang, "/san-pham")} arrow className="mt-6">
          {labels.continue}
        </Button>
      </div>
    );

  const field = (key, props = {}) => (
    <div className={props.wrapClass}>
      <label htmlFor={`co-${key}`} className="text-ink-soft mb-1.5 block pl-1 text-sm font-medium">
        {labels[key]}
        {props.required && <span className="text-sage-600"> *</span>}
      </label>
      <input
        id={`co-${key}`}
        value={values[key]}
        onChange={set(key)}
        required={props.required}
        aria-required={props.required || undefined}
        aria-invalid={!!errors[key]}
        aria-describedby={errors[key] ? `co-${key}-error` : undefined}
        className={cn("field", errors[key] && "border-red-400")}
        {...props.input}
      />
      {errors[key] && (
        <p id={`co-${key}-error`} className="mt-1.5 pl-2 text-xs text-red-600">
          {errors[key]}
        </p>
      )}
    </div>
  );

  return (
    <form
      onSubmit={submit}
      noValidate
      className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:gap-14"
    >
      <Honeypot ref={honeypot} />
      {/* Cột trái cao bằng hàng của lưới (= cột cao hơn); thẻ "Hình thức thanh toán" dãn phần còn thiếu
          → đáy 2 cột luôn bằng nhau dù giỏ nhiều hay ít món (cột phải vẫn sticky, dừng đúng đáy cột trái) */}
      <div className="flex flex-col gap-8">
        <fieldset className="reveal bg-pearl shadow-card rounded-lg p-6 sm:p-8">
          <legend className="sr-only">{labels.shippingInfo}</legend>
          <h2 className="text-forest font-serif text-2xl">{labels.shippingInfo}</h2>
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            {field("name", {
              required: true,
              input: { autoComplete: "name", maxLength: NAME_MAX },
            })}
            {field("phone", {
              required: true,
              input: { type: "tel", inputMode: "tel", autoComplete: "tel", maxLength: 16 },
            })}
            {field("address", {
              required: true,
              wrapClass: "sm:col-span-2",
              input: { autoComplete: "street-address", maxLength: 300 },
            })}
            {field("province", {
              wrapClass: "sm:col-span-2",
              input: { autoComplete: "address-level1", maxLength: 120 },
            })}
            <div className="sm:col-span-2">
              <label
                htmlFor="co-note"
                className="text-ink-soft mb-1.5 block pl-1 text-sm font-medium"
              >
                {labels.note}
              </label>
              <textarea
                id="co-note"
                rows={3}
                maxLength={1000}
                value={values.note}
                onChange={set("note")}
                className="field resize-none"
              />
            </div>
          </div>
        </fieldset>

        {/* LUÔN dãn cho đáy 2 cột bằng nhau (bấm COD ↔ VNPay thẻ không co giật). VNPay: phần dãn thêm có hướng dẫn
            3 bước bên dưới nên không bị trống */}
        <fieldset className="reveal bg-pearl shadow-card rounded-lg p-5 sm:p-8 lg:flex-1">
          <legend className="sr-only">{labels.payment}</legend>
          <h2 className="text-forest font-serif text-2xl">{labels.payment}</h2>
          {/* Lời nhắc ưu đãi: trả trước được freeship */}
          <p className="text-sage-800 mt-2 flex items-center gap-2 text-sm">
            <Truck className="text-sage-600 size-4 shrink-0" aria-hidden="true" />
            {labels.prepayTip}
          </p>
          {/* 2 thẻ chọn dạng radio thật (bàn phím: Tab vào nhóm, mũi tên để đổi) */}
          <div role="radiogroup" aria-label={labels.payment} className="mt-5 grid gap-3">
            {[
              { value: PAY_COD, Icon: Banknote, title: labels.cod, note: labels.codNote },
              {
                value: PAY_VNPAY,
                Icon: CreditCard,
                title: labels.vnpay,
                note: labels.vnpayNote,
                badge: labels.freeShipBadge,
              },
            ].map(({ value, Icon, title, note, badge }) => {
              const active = paymentMethod === value;
              return (
                <label
                  key={value}
                  className={cn(
                    "flex cursor-pointer items-center gap-3 rounded-3xl border-2 p-3.5 transition-colors sm:gap-4 sm:p-4",
                    "has-[:focus-visible]:ring-sage-300 has-[:focus-visible]:ring-2",
                    active
                      ? "border-sage-600 bg-sage-50"
                      : "border-forest/10 hover:border-sage-300 bg-white",
                  )}
                >
                  <input
                    type="radio"
                    name="paymentMethod"
                    value={value}
                    checked={active}
                    onChange={() => selectPayment(value)}
                    className="sr-only"
                  />
                  <span
                    className={cn(
                      // điện thoại: ẩn icon → tiêu đề hình thức thanh toán đủ chỗ, không rớt 3 dòng
                      "hidden size-10 shrink-0 place-items-center rounded-full min-[420px]:grid sm:size-11",
                      active ? "bg-sage-100 text-sage-700" : "bg-sage-50 text-sage-600",
                    )}
                  >
                    <Icon className="size-[18px] sm:size-5" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="text-forest flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
                      <PayTitle text={title} />
                      {badge && (
                        <span className="bg-leaf-soft text-forest shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold tracking-wide whitespace-nowrap uppercase">
                          {badge}
                        </span>
                      )}
                    </span>
                    <span className="text-ink-muted block text-xs text-pretty">{note}</span>
                  </span>
                  <span
                    className={cn(
                      "grid size-6 shrink-0 place-items-center rounded-full border-2",
                      active ? "border-sage-600 bg-sage-600 text-white" : "border-forest/20",
                    )}
                  >
                    {active && <Check className="size-3.5" aria-hidden="true" />}
                  </span>
                </label>
              );
            })}
          </div>

          {/* Máy tính: hướng dẫn 3 bước theo hình thức đang chọn — lấp phần thẻ được kéo dài cho bằng cột phải
              thay vì để trống. Điện thoại: các thẻ xếp dọc, không có khoảng trống → ẩn. */}
          {(() => {
            const vnpay = paymentMethod === PAY_VNPAY;
            const steps = vnpay ? msg.steps : msg.codSteps;
            const note = vnpay
              ? msg.stepsNote
              : codShipping === 0
                ? msg.codFree
                : msg.codFreeFrom.replace(
                    "{amount}",
                    formatPrice(siteConfig.freeShipThreshold, lang),
                  );
            return (
              <div className="border-forest/10 mt-6 hidden border-t pt-6 lg:block">
                <p className="text-forest text-sm font-semibold">
                  {vnpay ? msg.stepsTitle : msg.codTitle}
                </p>
                <ol className="mt-4 space-y-3.5">
                  {steps.map((step, i) => (
                    <li key={step} className="flex items-start gap-3 text-sm">
                      <span className="bg-sage-100 text-sage-800 grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold">
                        {i + 1}
                      </span>
                      <span className="text-ink-soft pt-0.5 leading-relaxed">{step}</span>
                    </li>
                  ))}
                </ol>
                <p className="bg-sage-50 text-sage-800 mt-5 rounded-xl px-4 py-3 text-xs leading-relaxed text-pretty">
                  {note}
                </p>
              </div>
            );
          })()}
        </fieldset>
      </div>

      <aside className="lg:sticky lg:top-28 lg:self-start">
        <div
          ref={summaryRef}
          style={{ "--reveal-delay": "150ms" }}
          className="reveal bg-pearl shadow-card text-ink rounded-lg p-6 sm:p-8"
        >
          <h2 className="text-forest font-serif text-2xl">{labels.summary}</h2>
          <ul className="divide-forest/10 mt-5 divide-y">
            {lines.map((l) => {
              // giá đã giảm + giá gốc gạch ngang → khách thấy khoản tiết kiệm nằm ngay trong giá món
              const price = (
                <>
                  <span className="text-forest text-sm leading-snug font-semibold whitespace-nowrap">
                    {formatPrice(l.price * l.qty, lang)}
                  </span>
                  {l.compareAt > l.price && (
                    <s className="text-ink-muted mt-0.5 text-xs whitespace-nowrap">
                      {formatPrice(l.compareAt * l.qty, lang)}
                    </s>
                  )}
                </>
              );
              return (
                // Điện thoại: giá xuống HÀNG DƯỚI cạnh nút số lượng → tên sản phẩm trải hết chiều ngang (không bị ép
                // 4–5 dòng). sm+: giá ngang hàng tên như cũ.
                <li key={l.key} className="flex items-start gap-3 py-4 sm:items-center sm:gap-4">
                  <div className="relative size-14 shrink-0 overflow-hidden rounded-2xl sm:size-16">
                    <Image src={l.image} alt={l.name} fill sizes="64px" className="object-cover" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-forest text-sm leading-snug font-semibold text-pretty">
                      {l.name}
                    </p>
                    {/* quy cách 1 gói + "Tổng: 4 lọ (120 viên)" khi mua từ 2 (PackInfo) */}
                    <PackInfo line={l} lang={lang} />
                    {/* điện thoại: bố cục CỐ ĐỊNH cho mọi món — dòng giá riêng (giá bán đậm + giá gốc gạch ngang
                        cùng 1 dòng), rồi mới tới nút số lượng → không còn giá lúc bên phải lúc rớt xuống */}
                    <p className="mt-1.5 flex flex-wrap items-baseline gap-x-2 sm:hidden [&_s]:mt-0">
                      {price}
                    </p>
                    {/* tối thiểu 1 (bấm "−" không vô tình xoá món + mất form); xoá bằng nút thùng rác rõ ràng */}
                    <div className="mt-2 flex items-center gap-3">
                      <QtyStepper
                        size="sm"
                        value={l.qty}
                        onChange={(q) => setQty(l.slug, l.optionId, q)}
                        className="text-forest"
                      />
                      <button
                        type="button"
                        onClick={() => setQty(l.slug, l.optionId, 0)}
                        aria-label={`${msg.remove}: ${l.name}`}
                        title={msg.remove}
                        className="text-ink-muted hover:bg-sage-100 hover:text-forest grid size-8 place-items-center rounded-full transition"
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  {/* sm+: giá NGANG HÀNG tên sản phẩm, giá gạch ngay bên dưới */}
                  <span className="hidden shrink-0 flex-col items-end self-start sm:flex">
                    {price}
                  </span>
                </li>
              );
            })}
          </ul>
          {/* tổng kết: tổng cộng bao nhiêu lọ / hộp mỗi sản phẩm (gộp cả combo) */}
          <CartPackSummary lines={lines} products={products} lang={lang} className="mb-4" />
          <dl className="border-forest/10 space-y-2 border-t pt-5 text-sm">
            <div className="flex justify-between">
              <dt className="text-ink-soft">{labels.subtotal}</dt>
              <dd>{formatPrice(subtotal, lang)}</dd>
            </div>
            {/* Tiết kiệm = ĐÃ trừ sẵn trong giá từng món (Tạm tính đã là giá sau giảm) → không ghi dấu "−",
                kèm ghi chú để khách không hiểu nhầm là sẽ trừ thêm vào tổng */}
            {saved > 0 && (
              <div className="bg-sage-50 text-sage-800 rounded-xl px-4 py-3.5">
                <div className="flex items-center justify-between gap-3">
                  <dt className="flex items-center gap-2 font-medium">
                    <BadgePercent className="size-4 shrink-0" aria-hidden="true" />
                    {labels.saved}
                  </dt>
                  <dd className="font-semibold">{formatPrice(saved, lang)}</dd>
                </div>
                <p className="text-sage-700/90 mt-1 pl-6 text-xs leading-relaxed">
                  {labels.savedNote}
                </p>
              </div>
            )}
            <div className="flex justify-between">
              <dt className="text-ink-soft">{labels.shipping}</dt>
              <dd>{shipping === 0 ? labels.free : formatPrice(shipping, lang)}</dd>
            </div>
            {/* chưa đủ ngưỡng miễn phí vận chuyển → nhắc số tiền còn thiếu (giống giỏ hàng) */}
            {shipping > 0 && (
              <p className="bg-sage-50 text-sage-800 -mt-1 rounded-xl px-3 py-2 text-xs leading-relaxed">
                {(lang === "en"
                  ? "Add {amount} more to get free shipping."
                  : "Mua thêm {amount} để được miễn phí vận chuyển."
                ).replace(
                  "{amount}",
                  formatPrice(siteConfig.freeShipThreshold - subtotal, lang),
                )}{" "}
                <button
                  type="button"
                  onClick={() => selectPayment(PAY_VNPAY)}
                  className="text-forest hover:text-sage-700 font-semibold transition-colors"
                >
                  {msg.orPrepay}
                </button>
              </p>
            )}
            {/* trả trước qua VNPay làm phí ship về 0 (dù chưa đủ ngưỡng) → nói rõ lý do */}
            {paymentMethod === PAY_VNPAY && codShipping > 0 && (
              <p className="bg-sage-50 text-sage-800 -mt-1 rounded-xl px-3 py-2 text-xs leading-relaxed">
                {labels.prepayFreeShip}
              </p>
            )}
            <div className="border-forest/10 flex items-baseline justify-between border-t pt-4">
              <dt className="text-forest font-semibold">{labels.total}</dt>
              <dd className="text-forest font-serif text-3xl">{formatPrice(total, lang)}</dd>
            </div>
          </dl>
          {/* Chọn VNPay → khung giới thiệu ngay dưới "Tổng cộng", sát nút thanh toán */}
          {paymentMethod === PAY_VNPAY && (
            <div
              ref={vnpayBoxRef}
              className="border-sage-200 bg-sage-50/50 mt-5 flex gap-3 rounded-3xl border p-4 text-left"
              aria-live="polite"
            >
              <span className="bg-sage-100 text-sage-700 grid size-10 shrink-0 place-items-center rounded-full">
                <ShieldCheck className="size-5" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-forest text-[15px] font-semibold">{msg.vnpayBoxTitle}</p>
                <p className="text-ink-soft mt-1 text-xs leading-relaxed">{msg.vnpayBoxText}</p>
              </div>
            </div>
          )}
          {status === "error" && formError && (
            <p
              className="mt-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
              role="alert"
            >
              {formError}
            </p>
          )}
          <ConsentCheckbox
            id="co-consent"
            lang={lang}
            purpose="order"
            checked={agree}
            onChange={(v) => {
              setAgree(v);
              if (errors.consent) setErrors((x) => ({ ...x, consent: undefined }));
            }}
            error={!!errors.consent}
            className="mt-6"
          />
          <Button
            type="submit"
            size="lg"
            arrow
            className="mt-5 w-full"
            disabled={status === "sending" || redirecting}
          >
            {redirecting ? (
              <span className="inline-flex items-center gap-2">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                {msg.redirecting}
              </span>
            ) : status === "sending" ? (
              labels.sending
            ) : (
              buttonLabel
            )}
          </Button>
          {/* VNPay: nhắc thời hạn thanh toán (thay dòng "thông tin được bảo mật") */}
          <p
            className={cn(
              "mt-3 text-center text-xs",
              paymentMethod === PAY_VNPAY ? "text-sage-800 font-medium" : "text-ink-muted",
            )}
          >
            {paymentMethod === PAY_VNPAY ? msg.vnpayHint : labels.secure}
          </p>
        </div>
      </aside>
    </form>
  );
}
