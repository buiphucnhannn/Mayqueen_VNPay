"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AlertTriangle, CheckCircle2, Clock3, Loader2, ShieldCheck, XCircle } from "lucide-react";
import Button from "@/components/ui/Button";
import { useCart } from "@/context/CartContext";
import { href } from "@/i18n";
import { api } from "@/lib/api";
import { formatPrice } from "@/lib/utils";
import { forgetPendingCheckout, pendingCheckout, recalledPhone } from "./vnpay-session";

/** Câu dễ hiểu cho mã kết quả VNPay (vnp_ResponseCode) — bảng mã lỗi chính thức của VNPay */
const REASONS = {
  vi: {
    "07": "Giao dịch đang được VNPay kiểm tra thêm. Chúng tôi sẽ liên hệ khi có kết quả.",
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
    "07": "VNPay is reviewing this transaction. We'll contact you once it's settled.",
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
    checking: "Đang xác nhận kết quả thanh toán với VNPay…",
    paidTitle: "Thanh toán thành công!",
    paidText:
      "Cảm ơn bạn đã tin chọn Mayqueen. Đơn hàng đã được thanh toán, chuyên viên sẽ sớm gọi xác nhận giao hàng.",
    pendingTitle: "Đang chờ VNPay xác nhận",
    pendingText:
      "Giao dịch đang được xử lý, trang sẽ tự cập nhật. Thanh toán thành công, đơn hàng sẽ được tạo và chúng tôi gọi xác nhận với bạn.",
    failedTitle: "Thanh toán chưa thành công",
    failedText: "Bạn chưa bị trừ tiền. Bạn có thể thanh toán lại ngay bây giờ.",
    failedTextCart:
      "Bạn chưa bị trừ tiền và giỏ hàng vẫn được giữ nguyên — thanh toán lại, hoặc quay lại để đổi sang thanh toán khi nhận hàng.",
    backToCart: "Quay lại giỏ hàng",
    expiredTitle: "Phiên thanh toán đã hết hạn",
    expiredText:
      "Bạn chưa bị trừ tiền. Vui lòng đặt hàng lại, hoặc gọi hotline {phone} nếu cần hỗ trợ.",
    expiredTextCart:
      "Bạn chưa bị trừ tiền và giỏ hàng vẫn được giữ nguyên — bấm “Quay lại giỏ hàng” để đặt lại.",
    amount: "Số tiền",
    invalidTitle: "Không xác nhận được giao dịch",
    invalidText:
      "Thông tin thanh toán không hợp lệ hoặc đã bị thay đổi. Nếu tài khoản của bạn đã bị trừ tiền, vui lòng gọi hotline {phone}.",
    errorText: "Chưa kết nối được máy chủ. Vui lòng tải lại trang hoặc gọi hotline {phone}.",
    orderId: "Mã đơn",
    transactionNo: "Mã giao dịch VNPay",
    retry: "Thanh toán lại qua VNPay",
    redirecting: "Đang chuyển sang VNPay…",
    retryError: "Chưa mở được cổng thanh toán, vui lòng thử lại hoặc gọi hotline {phone}.",
    retryExpired: "Phiên thanh toán đã hết hạn — vui lòng quay lại giỏ hàng để đặt lại.",
    track: "Tra cứu đơn hàng",
    continue: "Tiếp tục mua sắm",
    home: "Về trang chủ",
    reload: "Tải lại",
  },
  en: {
    checking: "Confirming your payment with VNPay…",
    paidTitle: "Payment successful!",
    paidText:
      "Thank you for choosing Mayqueen. Your order is paid and our team will call you shortly to arrange delivery.",
    pendingTitle: "Waiting for VNPay to confirm",
    pendingText:
      "Your transaction is being processed and this page updates automatically. Once paid, your order is created and we'll call to confirm.",
    failedTitle: "Payment didn't go through",
    failedText: "You haven't been charged. You can try paying again now.",
    failedTextCart:
      "You haven't been charged and your bag is still saved — pay again, or go back to switch to cash on delivery.",
    backToCart: "Back to my bag",
    expiredTitle: "Payment session expired",
    expiredText:
      "You haven't been charged. Please place your order again, or call {phone} for help.",
    expiredTextCart:
      "You haven't been charged and your bag is still saved — press “Back to my bag” to order again.",
    amount: "Amount",
    invalidTitle: "We couldn't verify this transaction",
    invalidText:
      "The payment details are invalid or were altered. If your account was charged, please call {phone}.",
    errorText: "Couldn't reach our server. Please reload the page or call {phone}.",
    orderId: "Order ID",
    transactionNo: "VNPay transaction no.",
    retry: "Pay again with VNPay",
    redirecting: "Redirecting to VNPay…",
    retryError: "Couldn't open the payment page — please try again or call {phone}.",
    retryExpired: "This payment session has expired — please go back to your bag to order again.",
    track: "Track order",
    continue: "Continue shopping",
    home: "Back to home",
    reload: "Reload",
  },
};

const POLL_MS = 4_000;
const POLL_MAX = 15; // ~1 phút rồi thôi (job đối soát / IPN vẫn chốt kết quả sau đó)

/**
 * Trang VNPay đưa khách về (Return URL). Gửi NGUYÊN query VNPay cho backend kiểm chữ ký + chốt kết quả
 * (backend hỏi lại VNPay nếu IPN chưa tới) — trình duyệt KHÔNG tự tin kết quả trong URL.
 */
export default function VnpayResult(props) {
  // useSearchParams phải nằm trong <Suspense> (cacheComponents)
  return (
    <Suspense fallback={<Checking T={TEXT[props.lang] ?? TEXT.vi} />}>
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

function Result({ lang, hotline }) {
  const T = TEXT[lang] ?? TEXT.vi;
  const R = REASONS[lang] ?? REASONS.vi;
  const params = useSearchParams();
  const query = params.toString();
  const [state, setState] = useState({ status: "loading", data: null });
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState("");
  const polls = useRef(0);
  const fill = (s) => s.replace("{phone}", hotline.phone);
  const { clear } = useCart();

  const load = useCallback(async () => {
    if (!params.get("vnp_TxnRef")) return setState({ status: "invalid", data: null });
    try {
      const res = await api(`/payments/vnpay/return?${query}`, { retry: false, timeout: 25_000 });
      setState({ status: "ready", data: res.data });
    } catch (err) {
      setState({
        status: err.status === 400 || err.status === 404 ? "invalid" : "error",
        data: null,
      });
    }
  }, [params, query]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- gọi API khi trang mở (đọc query sau khi mount)
    load();
  }, [load]);

  // Chưa chốt (VNPay đang xử lý) → hỏi lại vài lần
  const d = state.data;
  // Thanh toán từ CHÍNH giỏ hàng của tab này (giỏ được giữ trong lúc sang VNPay):
  // đã trả tiền → dọn giỏ; phiên hết hạn → bỏ đánh dấu (giỏ giữ nguyên để đặt lại)
  const ownCheckout = state.status === "ready" && pendingCheckout()?.orderId === d.orderId;
  const paid = state.status === "ready" && d.paymentStatus === "paid";
  const expired = state.status === "ready" && !paid && d.paymentStatus !== "pending" && !d.canRetry;
  const settledAs = ownCheckout && (paid ? "paid" : expired ? "expired" : "");
  useEffect(() => {
    if (!settledAs) return;
    if (settledAs === "paid") clear();
    forgetPendingCheckout();
  }, [settledAs, clear]);
  const pending = state.status === "ready" && d.paymentStatus === "pending";
  useEffect(() => {
    if (!pending || polls.current >= POLL_MAX) return;
    const id = setTimeout(() => {
      polls.current += 1;
      load();
    }, POLL_MS);
    return () => clearTimeout(id);
  }, [pending, d, load]);

  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    setRetryError("");
    try {
      const phone = recalledPhone(d.orderId);
      const res = await api("/payments/vnpay/retry", {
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
      setRetryError(err.code === "SESSION_EXPIRED" ? T.retryExpired : fill(T.retryError));
    }
  };

  if (state.status === "loading") return <Checking T={T} />;

  if (state.status !== "ready")
    return (
      <Panel
        tone="red"
        Icon={AlertTriangle}
        title={state.status === "invalid" ? T.invalidTitle : T.failedTitle}
        text={fill(state.status === "invalid" ? T.invalidText : T.errorText)}
      >
        <Actions lang={lang} T={T} />
      </Panel>
    );

  const phone = recalledPhone(d.orderId);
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
        {d.transactionNo && d.responseCode === "00" && (
          <p className="text-ink-muted mt-3 flex items-center justify-center gap-1.5 text-xs">
            <ShieldCheck className="size-3.5" aria-hidden="true" />
            {T.transactionNo}: <span className="tabular-nums">{d.transactionNo}</span>
            {d.bankCode && ` · ${d.bankCode}`}
          </p>
        )}
        <Actions lang={lang} T={T} trackHref={trackHref} />
      </Panel>
    );

  if (pending)
    return (
      <Panel tone="amber" Icon={Clock3} title={T.pendingTitle} text={T.pendingText}>
        {summary}
        <Actions lang={lang} T={T} />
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
          className="mx-auto mt-5 max-w-md rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          role="alert"
        >
          {retryError}
        </p>
      )}
      <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
        {d.canRetry && (
          <Button onClick={retry} disabled={retrying} arrow={!retrying}>
            {retrying ? (
              <span className="inline-flex items-center gap-2">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                {T.redirecting}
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
    <div
      className="mx-auto -my-4 max-w-xl text-center sm:-my-6 lg:-my-8"
      role="status"
      aria-live="polite"
    >
      <span
        className={`mx-auto grid size-20 [animation:popIn_.5s_ease-out] place-items-center rounded-full ${TONES[tone]}`}
      >
        <Icon className="size-10" aria-hidden="true" />
      </span>
      <h2 className="h-display mt-6 text-4xl">{title}</h2>
      <p className="text-ink-soft mx-auto mt-3 max-w-lg text-balance">{text}</p>
      {children}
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
