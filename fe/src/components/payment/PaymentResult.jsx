"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Loader2,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import Button from "@/components/ui/Button";
import { useCart } from "@/context/CartContext";
import { href } from "@/i18n";
import { api } from "@/lib/api";
import { cn, formatPrice } from "@/lib/utils";
import { GATEWAY_DOWN, gatewayText } from "./gateways";
import { forgetPendingCheckout, pendingCheckout } from "./vnpay-session";

/**
 * Câu dễ hiểu cho mã kết quả của từng cổng: VNPay (vnp_ResponseCode), MoMo (resultCode), VietQR / payOS (24 = khách
 * bấm hủy trên trang payOS). Mã lạ → câu chung "other".
 */
const MOMO_REASONS = {
  vi: {
    1001: "Tài khoản / ví không đủ số dư.",
    1002: "Giao dịch bị từ chối bởi nhà phát hành.",
    1003: "Giao dịch đã bị hủy.",
    1004: "Số tiền vượt hạn mức thanh toán.",
    1005: "Mã thanh toán đã hết hạn.",
    1006: "Bạn đã từ chối / hủy giao dịch trên MoMo.",
    1007: "Tài khoản MoMo đang bị tạm khóa.",
    1017: "Giao dịch đã bị hủy.",
  },
  en: {
    1001: "Insufficient wallet / account balance.",
    1002: "The transaction was declined by the issuer.",
    1003: "The transaction was cancelled.",
    1004: "The amount exceeds the payment limit.",
    1005: "The payment code has expired.",
    1006: "You declined / cancelled the payment on MoMo.",
    1007: "Your MoMo account is temporarily locked.",
    1017: "The transaction was cancelled.",
  },
};
const REASONS = {
  vi: {
    "07": "Giao dịch đang được kiểm tra thêm. Chúng tôi sẽ liên hệ khi có kết quả.",
    "09": "Thẻ / tài khoản chưa đăng ký dịch vụ Internet Banking.",
    10: "Xác thực thông tin thẻ / tài khoản không đúng quá 3 lần.",
    11: "Đã hết thời gian chờ thanh toán.",
    12: "Thẻ / tài khoản đang bị khóa.",
    13: "Mã xác thực (OTP) không đúng.",
    24: "Bạn đã hủy giao dịch.",
    51: "Tài khoản không đủ số dư.",
    65: "Tài khoản đã vượt hạn mức giao dịch trong ngày.",
    75: "Ngân hàng thanh toán đang bảo trì.",
    79: "Nhập sai mật khẩu thanh toán quá số lần quy định.",
    other: "Giao dịch chưa thành công.",
  },
  en: {
    "07": "This transaction is being reviewed. We'll contact you once it's settled.",
    "09": "Your card / account isn't registered for Internet Banking.",
    10: "Card / account verification failed more than 3 times.",
    11: "The payment window has expired.",
    12: "Your card / account is locked.",
    13: "The one-time password (OTP) was incorrect.",
    24: "You cancelled the payment.",
    51: "Insufficient balance.",
    65: "Your daily transaction limit has been exceeded.",
    75: "The paying bank is under maintenance.",
    79: "Too many wrong payment passwords.",
    other: "The payment didn't go through.",
  },
};

const TEXT = {
  vi: {
    checking: "Đang xác nhận kết quả thanh toán với {name}…",
    paidTitle: "Thanh toán thành công!",
    paidText:
      "Cảm ơn bạn đã tin chọn Mayqueen. Đơn hàng đã được thanh toán, chuyên viên sẽ sớm gọi xác nhận giao hàng.",
    pendingTitle: "Đang chờ {name} xác nhận",
    pendingText:
      "Giao dịch đang được xử lý, trang sẽ tự cập nhật. Khi thanh toán thành công, đơn hàng sẽ được tạo và chuyên viên sẽ gọi xác nhận với bạn.",
    pendingLong:
      "{name} vẫn chưa gửi kết quả. Bạn có thể tải lại trang sau ít phút — nếu tài khoản đã bị trừ tiền, đơn hàng sẽ được tạo tự động và chuyên viên sẽ liên hệ với bạn.",
    failedTitle: "Thanh toán chưa thành công",
    failedText: "Bạn chưa bị trừ tiền. Bạn có thể thanh toán lại ngay bây giờ.",
    failedTextCart:
      "Bạn chưa bị trừ tiền và giỏ hàng vẫn được giữ nguyên — thanh toán lại, hoặc quay lại trang đặt hàng để chọn hình thức thanh toán khác.",
    backToCart: "Quay lại trang đặt hàng",
    expiredTitle: "Phiên thanh toán đã hết hạn",
    expiredText:
      "Bạn chưa bị trừ tiền. Vui lòng đặt hàng lại, hoặc gọi hotline {phone} nếu cần hỗ trợ.",
    expiredTextCart:
      "Bạn chưa bị trừ tiền và giỏ hàng vẫn được giữ nguyên — bấm “Quay lại trang đặt hàng” để đặt lại.",
    amount: "Số tiền",
    invalidTitle: "Không xác nhận được giao dịch",
    invalidText:
      "Thông tin thanh toán không hợp lệ hoặc đã bị thay đổi. Nếu tài khoản của bạn đã bị trừ tiền, vui lòng gọi hotline {phone}.",
    errorTitle: "Chưa kiểm tra được kết quả",
    errorText:
      "Kết nối đang chập chờn nên chưa kiểm tra được kết quả thanh toán. Vui lòng tải lại trang sau giây lát, hoặc gọi hotline {phone} nếu cần hỗ trợ.",
    orderId: "Mã đơn",
    transactionNo: "Mã giao dịch {name}",
    retry: "Thanh toán lại qua {name}",
    retryError: "Chưa mở được cổng thanh toán, vui lòng thử lại hoặc gọi hotline {phone}.",
    retryExpired: "Phiên thanh toán đã hết hạn — vui lòng quay lại trang đặt hàng để đặt lại.",
    retryTooMany:
      "Bạn đã thử thanh toán nhiều lần. Vui lòng quay lại trang đặt hàng để chọn hình thức khác, hoặc gọi hotline {phone} để được hỗ trợ.",
    track: "Tra cứu đơn hàng",
    continue: "Tiếp tục mua sắm",
    home: "Về trang chủ",
    reload: "Tải lại trang",
  },
  en: {
    checking: "Confirming your payment with {name}…",
    paidTitle: "Payment successful!",
    paidText:
      "Thank you for choosing Mayqueen. Your order is paid and our team will call you shortly to arrange delivery.",
    pendingTitle: "Waiting for {name} to confirm",
    pendingText:
      "Your transaction is being processed and this page updates automatically. Once paid, your order is created and our team will call to confirm.",
    pendingLong:
      "{name} hasn't sent the result yet. Please reload this page in a few minutes — if you were charged, your order is created automatically and our team will contact you.",
    failedTitle: "Payment didn't go through",
    failedText: "You haven't been charged. You can try paying again now.",
    failedTextCart:
      "You haven't been charged and your bag is still saved — pay again, or go back to checkout to choose another payment method.",
    backToCart: "Back to checkout",
    expiredTitle: "Payment session expired",
    expiredText:
      "You haven't been charged. Please place your order again, or call {phone} for help.",
    expiredTextCart:
      "You haven't been charged and your bag is still saved — press “Back to checkout” to order again.",
    amount: "Amount",
    invalidTitle: "We couldn't verify this transaction",
    invalidText:
      "The payment details are invalid or were altered. If your account was charged, please call {phone}.",
    errorTitle: "We couldn't check your payment yet",
    errorText:
      "Your connection seems unstable, so we couldn't check your payment result. Please reload this page in a moment, or call {phone} if you need help.",
    orderId: "Order ID",
    transactionNo: "{name} transaction no.",
    retry: "Pay again with {name}",
    retryError: "Couldn't open the payment page — please try again or call {phone}.",
    retryExpired: "This payment session has expired — please go back to checkout to order again.",
    retryTooMany:
      "You've tried to pay several times. Please go back to checkout to choose another method, or call {phone} for help.",
    track: "Track this order",
    continue: "Continue shopping",
    home: "Back to home",
    reload: "Reload page",
  },
};

// Hỏi lại kết quả: 15 lần × 4 giây (1 phút đầu), rồi thưa dần 20 lần × 30 giây (~10 phút) — vừa giới hạn tần suất
// của máy chủ (60 lần / 15 phút / IP). Hết lượt → hiện nút "Tải lại trang".
const POLL_FAST = 15;
const POLL_MAX = 35;
const pollDelay = (n) => (n < POLL_FAST ? 4_000 : 30_000);
// mã chung của cổng, không phải tên ngân hàng → không hiện
const GENERIC_BANK = ["MOMO", "VNPAYQR", "VNBANK", "INTCARD"];

/** Chữ của trang theo ngôn ngữ, đã điền tên cổng ({name}) */
const textFor = (lang, method) => {
  const name = gatewayText(lang, method).name;
  return Object.fromEntries(
    Object.entries(TEXT[lang] ?? TEXT.vi).map(([k, v]) => [k, v.replace("{name}", name)]),
  );
};

/** Mã kết quả có trên URL trả về của từng cổng → biết chắc trang đúng là do cổng đưa về */
const MARKER = { vnpay: "vnp_TxnRef", momo: "orderId", vietqr: "orderCode" };

/**
 * Trang cổng thanh toán (VNPay / MoMo / VietQR) đưa khách về. Gửi NGUYÊN query cổng trả về cho backend kiểm chữ ký /
 * hỏi lại cổng + chốt kết quả — trình duyệt KHÔNG tự tin kết quả trong URL.
 */
export default function PaymentResult(props) {
  // useSearchParams phải nằm trong <Suspense> (cacheComponents)
  return (
    <Suspense fallback={<Checking T={textFor(props.lang, props.method)} />}>
      <Result {...props} />
    </Suspense>
  );
}

function Checking({ T }) {
  return (
    <div className="flex flex-col items-center py-16 text-center" role="status">
      <Loader2 className="text-sage-600 size-10 animate-spin" aria-hidden="true" />
      <p className="text-ink-soft mt-5">{T.checking}</p>
    </div>
  );
}

function Result({ lang, method, hotline }) {
  const T = textFor(lang, method);
  // mã kết quả của từng cổng (MoMo / VietQR dùng bảng riêng, không lẫn với mã VNPay)
  const base = REASONS[lang] ?? REASONS.vi;
  const R =
    method === "momo"
      ? { ...(MOMO_REASONS[lang] ?? MOMO_REASONS.vi), other: base.other }
      : method === "vietqr"
        ? { 24: base[24], other: base.other }
        : base;
  const gw = gatewayText(lang, method);
  const params = useSearchParams();
  const query = params.toString();
  const [state, setState] = useState({ status: "loading", data: null });
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState("");
  const [gatewayDown, setGatewayDown] = useState(false); // cổng tạm gián đoạn → ẩn nút thanh toán lại
  const [noRetry, setNoRetry] = useState(false); // thử quá nhiều lần → ẩn nút thanh toán lại
  const [pollDone, setPollDone] = useState(false); // hết lượt tự hỏi lại → hiện nút tải lại
  const polls = useRef(0);
  const fill = (s) => s.replace("{phone}", hotline.phone);
  const { clear } = useCart();

  const load = useCallback(async () => {
    if (!params.get(MARKER[method])) return setState({ status: "invalid", data: null });
    try {
      const res = await api(`/payments/${method}/return?${query}`, {
        retry: false,
        timeout: 25_000,
      });
      setState({ status: "ready", data: res.data });
    } catch (err) {
      const invalid = err.status === 400 || err.status === 404;
      // đang tự hỏi lại mà mạng chập chờn / bị giới hạn tần suất → GIỮ kết quả đã có, không báo lỗi
      setState((prev) =>
        prev.status === "ready" && !invalid
          ? prev
          : { status: invalid ? "invalid" : "error", data: null },
      );
    }
  }, [params, query, method]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- gọi API khi trang mở (đọc query sau khi mount)
    load();
  }, [load]);

  // Khách bấm Back từ trang cổng thanh toán (sau "Thanh toán lại") → trình duyệt khôi phục trang cũ (bfcache):
  // mở khóa nút + hỏi lại kết quả mới nhất
  useEffect(() => {
    const onShow = (e) => {
      if (!e.persisted) return;
      setRetrying(false);
      load();
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, [load]);

  const d = state.data;
  const orderId = d?.orderId;
  // Thanh toán từ CHÍNH giỏ hàng của trình duyệt này (giỏ được giữ trong lúc sang cổng thanh toán). Chụp lại 1 lần
  // theo mã phiên: sau khi dọn (đã trả tiền) vẫn nhớ SĐT cho link "Tra cứu đơn hàng" + đúng câu chữ.
  const own = useMemo(() => {
    const p = orderId ? pendingCheckout() : null;
    return p?.orderId === orderId ? p : null;
  }, [orderId]);
  const ownCheckout = state.status === "ready" && Boolean(own);
  const paid = state.status === "ready" && d.paymentStatus === "paid";
  const expired = state.status === "ready" && !paid && d.paymentStatus !== "pending" && !d.canRetry;
  // Đã trả tiền → dọn giỏ + quên phiên. Hết hạn → GIỮ (giỏ còn nguyên, F5 vẫn thấy nút quay lại trang đặt hàng;
  // lần đặt sau backend tự bỏ phiên hết hạn).
  const settledPaid = ownCheckout && paid;
  useEffect(() => {
    if (!settledPaid) return;
    clear();
    forgetPendingCheckout();
  }, [settledPaid, clear]);
  // Chưa chốt (cổng đang xử lý) → tự hỏi lại
  const pending = state.status === "ready" && d.paymentStatus === "pending";
  useEffect(() => {
    if (!pending || polls.current >= POLL_MAX) return;
    const id = setTimeout(() => {
      polls.current += 1;
      if (polls.current >= POLL_MAX) setPollDone(true);
      load();
    }, pollDelay(polls.current));
    return () => clearTimeout(id);
  }, [pending, d, load]);

  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    setRetryError("");
    try {
      const phone = own?.phone;
      const res = await api("/payments/retry", {
        method: "POST",
        timeout: 20_000,
        body: { orderId: d.orderId, lang, ...(phone ? { phone } : { token: d.retryToken }) },
      });
      if (res.data.paid) {
        setRetrying(false);
        return load();
      }
      window.location.assign(res.data.paymentUrl);
    } catch (err) {
      setRetrying(false);
      const D = GATEWAY_DOWN[lang] ?? GATEWAY_DOWN.vi;
      // cổng tạm gián đoạn / vừa bị tắt → mời chọn hình thức khác (ẩn nút thanh toán lại)
      if (err.code === "GATEWAY_UNAVAILABLE" || err.code === "PAYMENT_METHOD_UNAVAILABLE") {
        setGatewayDown(true);
        return setRetryError(fill(ownCheckout ? D.retry : D.retryOther).replace("{name}", gw.name));
      }
      if (err.code === "GATEWAY_DECLINED")
        return setRetryError(D.declined.replace("{name}", gw.name));
      if (err.code === "TOO_MANY_ATTEMPTS") {
        setNoRetry(true);
        return setRetryError(fill(T.retryTooMany));
      }
      setRetryError(err.code === "SESSION_EXPIRED" ? T.retryExpired : fill(T.retryError));
    }
  };

  if (state.status === "loading") return <Checking T={T} />;

  if (state.status === "invalid")
    return (
      <Panel tone="red" Icon={AlertTriangle} title={T.invalidTitle} text={fill(T.invalidText)}>
        <Actions lang={lang} T={T} />
      </Panel>
    );
  // mất mạng / máy chủ bận: CHƯA biết kết quả → không nói "thất bại", mời tải lại
  if (state.status !== "ready")
    return (
      <Panel tone="amber" Icon={AlertTriangle} title={T.errorTitle} text={fill(T.errorText)}>
        <ReloadButton T={T} />
      </Panel>
    );

  const phone = own?.phone ?? "";
  const trackHref = `${href(lang, "/tra-cuu-don-hang")}?ma=${encodeURIComponent(d.orderId)}${phone ? `&sdt=${encodeURIComponent(phone)}` : ""}`;
  // Chỉ có MÃ ĐƠN khi đã thanh toán (đơn hàng chỉ được tạo lúc đó); chưa trả → chỉ hiện số tiền
  const summary = (
    <p className="bg-sage-50 mt-6 inline-block rounded-full px-5 py-2 text-sm">
      {paid ? (
        <>
          {T.orderId}: <strong className="text-forest">{d.orderId}</strong> -{" "}
        </>
      ) : (
        `${T.amount}: `
      )}
      <strong className="text-forest">{formatPrice(d.total, lang)}</strong>
    </p>
  );

  if (paid)
    return (
      <Panel tone="green" Icon={CheckCircle2} title={T.paidTitle} text={T.paidText}>
        {summary}
        {d.transactionNo && (
          <p className="text-ink-muted mt-3 flex items-center justify-center gap-1.5 text-xs">
            <ShieldCheck className="size-3.5" aria-hidden="true" />
            {T.transactionNo}: <span className="tabular-nums">{d.transactionNo}</span>
            {d.bankCode && !GENERIC_BANK.includes(d.bankCode) && ` · ${d.bankCode}`}
          </p>
        )}
        <Actions lang={lang} T={T} trackHref={trackHref} />
      </Panel>
    );

  if (pending)
    return (
      <Panel
        tone="amber"
        Icon={Clock3}
        title={T.pendingTitle}
        text={pollDone ? T.pendingLong : T.pendingText}
      >
        {summary}
        {pollDone ? <ReloadButton T={T} /> : <Actions lang={lang} T={T} />}
      </Panel>
    );

  // Phiên hết hạn / đã bị thay bằng lần đặt khác → không có đơn, không trừ tiền
  if (expired)
    return (
      <Panel
        tone="red"
        Icon={XCircle}
        title={T.expiredTitle}
        text={ownCheckout ? T.expiredTextCart : fill(T.expiredText)}
      >
        {summary}
        {ownCheckout ? (
          <div className="mt-8 flex justify-center">
            <Button href={href(lang, "/thanh-toan")} arrow>
              {T.backToCart}
            </Button>
          </div>
        ) : (
          <Actions lang={lang} T={T} />
        )}
      </Panel>
    );

  // thất bại / hết hạn — còn thanh toán lại được
  const reason = R[d.responseCode] ?? R.other;
  return (
    <Panel
      tone="red"
      Icon={XCircle}
      title={T.failedTitle}
      text={`${reason} ${ownCheckout ? T.failedTextCart : T.failedText}`}
    >
      {summary}
      {retryError && (
        <p
          className={cn(
            "mx-auto mt-5 max-w-md rounded-2xl border px-4 py-3 text-sm text-pretty",
            gatewayDown
              ? "border-amber-200 bg-amber-50 text-amber-900"
              : "border-red-200 bg-red-50 text-red-700",
          )}
          role="alert"
        >
          {retryError}
        </p>
      )}
      <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
        {d.canRetry && !gatewayDown && !noRetry && (
          <Button onClick={retry} disabled={retrying} arrow={!retrying}>
            {retrying ? (
              <span className="inline-flex items-center gap-2">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                {gw.redirecting}
              </span>
            ) : (
              T.retry
            )}
          </Button>
        )}
        <Button href={href(lang, ownCheckout ? "/thanh-toan" : "/")} variant="outline">
          {ownCheckout ? T.backToCart : T.home}
        </Button>
      </div>
    </Panel>
  );
}

const TONES = {
  green: "bg-leaf-soft text-sage-700",
  amber: "bg-amber-50 text-amber-700",
  red: "bg-red-50 text-red-600",
};

function Panel({ tone, Icon, title, text, children }) {
  return (
    <div className="mx-auto -my-4 max-w-xl text-center sm:-my-6 lg:-my-8">
      <span
        className={`mx-auto grid size-20 [animation:popIn_.5s_ease-out] place-items-center rounded-full ${TONES[tone]}`}
      >
        <Icon className="size-10" aria-hidden="true" />
      </span>
      {/* chỉ đọc lại tiêu đề + câu mô tả khi kết quả đổi (không đọc lại cả khối nút) */}
      <div role="status" aria-live="polite">
        <h2 className="h-display mt-6 text-4xl">{title}</h2>
        <p className="text-ink-soft mx-auto mt-3 max-w-lg text-balance">{text}</p>
      </div>
      {children}
    </div>
  );
}

function ReloadButton({ T }) {
  return (
    <div className="mt-8 flex justify-center">
      <Button onClick={() => window.location.reload()}>
        <span className="inline-flex items-center gap-2">
          <RefreshCw className="size-4" aria-hidden="true" />
          {T.reload}
        </span>
      </Button>
    </div>
  );
}

function Actions({ lang, T, trackHref }) {
  return (
    <>
      <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
        <Button href={href(lang, "/san-pham")} arrow>
          {T.continue}
        </Button>
        <Button href={href(lang, "/")} variant="outline">
          {T.home}
        </Button>
      </div>
      {trackHref && (
        <a
          href={trackHref}
          className="text-sage-700 hover:text-forest mt-6 inline-block text-sm font-medium underline-offset-4 hover:underline"
        >
          {T.track} →
        </a>
      )}
    </>
  );
}
