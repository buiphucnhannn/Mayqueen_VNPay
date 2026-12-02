"use client";

import { useEffect, useRef, useState } from "react";
import {
  Ban,
  BadgeCheck,
  Check,
  CheckCircle2,
  Clock3,
  Copy,
  CreditCard,
  MapPin,
  MessageSquareText,
  PackageCheck,
  Phone,
  RefreshCw,
  RotateCcw,
  StickyNote,
  Trash2,
  Truck,
  Undo2,
} from "lucide-react";
import { api } from "@/lib/api";
import { cn, formatPrice } from "@/lib/utils";
import { isComboNote, packSummary, packText, unitsFromProducts } from "@/lib/pack";
import {
  ORDER_STATUS,
  PAYMENT_FILTERS,
  PAYMENT_METHOD,
  PAYMENT_STATUS,
  VNPAY_ATTEMPT_STATUS,
  statusTabs,
} from "./constants";
import {
  Badge,
  Button,
  Drawer,
  ErrorNote,
  FilterTabs,
  IconButton,
  PageHeader,
  Pagination,
  RefreshButton,
  SearchBox,
  Select,
  TableShell,
  Textarea,
  dateTime,
  dateTimeFull,
  td,
  tdc,
  th,
  thc,
  useConfirm,
  useToast,
} from "./ui";
import { emptyMessage, useAdminList, useStats } from "./useAdminList";

// Đơn hàng là chứng từ bán hàng → chỉ xóa được đơn "Đã hủy" (backend cũng chặn)
const canDelete = (order) => order.status === "cancelled";

const DELETE_HINT = "Chỉ xóa được đơn đã hủy — chuyển đơn sang “Đã hủy” trước";

/** Quy trình xử lý đơn theo thứ tự (Hủy đơn tách riêng — không phải 1 bước) */
const FLOW = [
  ["pending", Clock3],
  ["confirmed", CheckCircle2],
  ["shipping", Truck],
  ["completed", PackageCheck],
];

/**
 * Chọn trạng thái dạng thanh tiến trình: bước hiện tại tô đậm, bước đã qua tô nhạt + đường nối,
 * bấm bước bất kỳ để chuyển. "Hủy đơn" là nút riêng (đỏ); đơn đã hủy → "Mở lại đơn".
 */
function StatusPicker({ value, onChange }) {
  const cancelled = value === "cancelled";
  const current = FLOW.findIndex(([v]) => v === value);
  return (
    <div>
      <ol className={cn("grid grid-cols-4 gap-1.5", cancelled && "opacity-45")}>
        {FLOW.map(([v, Icon], i) => {
          const active = i === current;
          const done = !cancelled && i < current;
          return (
            <li key={v} className="relative">
              {/* đường nối sang bước sau */}
              {i < FLOW.length - 1 && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute top-[22px] left-[calc(50%+24px)] h-0.5 w-[calc(100%-48px+6px)] rounded-full",
                    !cancelled && i < current ? "bg-sage-500" : "bg-forest/12",
                  )}
                />
              )}
              <button
                type="button"
                onClick={() => onChange(v)}
                aria-pressed={active}
                className="group flex w-full flex-col items-center gap-1.5 rounded-xl px-1 py-1 text-center"
              >
                <span
                  className={cn(
                    "grid size-11 place-items-center rounded-full border-2 transition-colors",
                    active
                      ? "bg-forest border-forest text-white shadow-[0_6px_16px_-6px_rgba(30,58,40,.6)]"
                      : done
                        ? "bg-sage-100 border-sage-300 text-sage-700"
                        : "border-forest/15 text-ink-muted group-hover:border-forest/40 group-hover:text-forest bg-white",
                  )}
                >
                  <Icon className="size-5" aria-hidden="true" />
                </span>
                <span
                  className={cn(
                    "text-[11.5px] leading-tight font-semibold",
                    active ? "text-forest" : done ? "text-sage-700" : "text-ink-muted",
                  )}
                >
                  {ORDER_STATUS[v].label}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      <div className="border-forest/10 mt-4 flex items-center justify-between gap-3 border-t pt-3">
        <span
          className={cn("text-xs", cancelled ? "font-semibold text-red-700" : "text-ink-muted")}
        >
          {cancelled ? "Đơn đã hủy" : "Khách đổi ý / không liên lạc được?"}
        </span>
        {cancelled ? (
          <button
            type="button"
            onClick={() => onChange("pending")}
            className="text-forest border-forest/20 hover:border-forest inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" /> Mở lại đơn
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onChange("cancelled")}
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-red-200 px-3 text-xs font-semibold text-red-700 transition-colors hover:bg-red-50"
          >
            <Ban className="size-3.5" aria-hidden="true" /> Hủy đơn
          </button>
        )}
      </div>
    </div>
  );
}

const StatusBadge = ({ status }) => (
  <Badge tone={ORDER_STATUS[status]?.tone}>{ORDER_STATUS[status]?.label ?? status}</Badge>
);

/**
 * Tóm tắt sản phẩm của 1 đơn (bảng + thẻ điện thoại): hàng lẻ 1 dòng "2 lọ Mayqueen Slim";
 * combo "Combo 3 × 2" + dòng nhỏ tổng món cần lấy.
 */
function LinesSummary({ lines }) {
  return (
    <div className="space-y-1.5">
      {lines.map((l) => {
        const combo = isComboNote(l.optionNote);
        const need = packText(l);
        return (
          <div
            key={`${l.slug}:${l.optionId}`}
            title={`${l.name} — ${l.optionLabel} × ${l.qty}`}
            className="text-xs"
          >
            <span className="text-ink block truncate font-medium">
              {combo ? (
                <>
                  {l.optionLabel} <span className="text-ink-muted">× {l.qty}</span>
                </>
              ) : (
                need
              )}
            </span>
            {combo && <span className="text-ink-muted block truncate text-[11px]">{need}</span>}
          </div>
        );
      })}
    </div>
  );
}

// Đơn trả trước: VNPay (hiện tại) hoặc chuyển khoản VietQR (đơn cũ)
const isPrepaid = (order) =>
  order?.paymentMethod === "vnpay" || order?.paymentMethod === "bank_transfer";
const isVnpay = (order) => order?.paymentMethod === "vnpay";
// đơn rất cũ không có paymentStatus → coi là chưa nhận tiền
const paymentStatusOf = (order) => order?.paymentStatus ?? "unpaid";
const isPaidOrder = (order) => paymentStatusOf(order) === "paid";

/** Nhãn thanh toán: COD (xám) · VNPay chờ / chưa thanh toán (vàng / xám) · Đã thanh toán (xanh) */
function PaymentBadge({ order }) {
  if (!isPrepaid(order)) return <Badge>{PAYMENT_METHOD.cod.label}</Badge>;
  const s = PAYMENT_STATUS[paymentStatusOf(order)] ?? PAYMENT_STATUS.unpaid;
  const label = isVnpay(order) ? s.label : `CK cũ · ${s.label}`;
  return (
    <Badge tone={order.status === "cancelled" && !isPaidOrder(order) ? "neutral" : s.tone}>
      {label}
    </Badge>
  );
}

/** Lý do VNPay báo giao dịch không thành công (vnp_ResponseCode) → câu dễ hiểu */
const VNPAY_REASON = {
  "09": "Thẻ chưa đăng ký Internet Banking",
  10: "Xác thực thẻ sai quá 3 lần",
  11: "Hết thời gian thanh toán",
  12: "Thẻ / tài khoản bị khóa",
  13: "Nhập sai mã OTP",
  24: "Khách hủy giao dịch",
  51: "Tài khoản không đủ số dư",
  65: "Vượt hạn mức giao dịch trong ngày",
  75: "Ngân hàng đang bảo trì",
  79: "Nhập sai mật khẩu thanh toán quá số lần",
  91: "Khách chưa thanh toán",
};
const reasonOf = (a) =>
  a.status === "expired"
    ? "Hết thời gian thanh toán"
    : (VNPAY_REASON[a.responseCode] ??
      (a.status === "failed" ? "Thanh toán không thành công" : ""));

/** "NCB" + "ATM" → "Ngân hàng NCB · Thẻ ATM nội địa"; "VNPAYQR" → "Quét mã VNPAY-QR" */
function payMeans(a) {
  const card = String(a.cardType ?? "").toUpperCase();
  const bank = String(a.bankCode ?? "").toUpperCase();
  const cardLabel =
    card === "ATM"
      ? "Thẻ ATM nội địa"
      : card === "QRCODE" || bank === "VNPAYQR"
        ? "Quét mã QR"
        : ["VISA", "MASTERCARD", "JCB", "AMEX", "CUP"].includes(card)
          ? `Thẻ quốc tế ${card === "MASTERCARD" ? "Mastercard" : card}`
          : "";
  const bankLabel =
    bank && !["VNPAYQR", "VNBANK", "INTCARD"].includes(bank) ? `Ngân hàng ${bank}` : "";
  return [bankLabel, cardLabel].filter(Boolean).join(" · ");
}

/** Nút chép (mã giao dịch) — bấm xong đổi thành "Đã chép" 1,5 giây */
function CopyChip({ value }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(String(value));
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {}
      }}
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors",
        done
          ? "border-emerald-600 bg-emerald-600 text-white"
          : "border-forest/15 text-forest hover:border-forest bg-white",
      )}
    >
      {done ? (
        <Check className="size-3" aria-hidden="true" />
      ) : (
        <Copy className="size-3" aria-hidden="true" />
      )}
      {done ? "Đã chép" : "Chép"}
    </button>
  );
}

/**
 * Khối thanh toán trong ngăn chi tiết (đơn trả trước). CHỈ ĐỌC: trạng thái tiền do VNPay xác nhận tự động.
 * - Đã thanh toán: số tiền, lúc nào, bằng gì, mã giao dịch VNPay (để hoàn tiền / tra soát). Không có nút gì.
 * - Chưa thanh toán: tình trạng dễ hiểu + nút "Hỏi lại VNPay" (dùng khi khách báo đã trả mà đơn chưa cập nhật).
 */
function PaymentSection({ order, onSaved }) {
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState(null);
  const toast = useToast();
  const paid = isPaidOrder(order);
  const attempts = order.vnpay?.attempts ?? []; // cũ → mới
  const paidAttempts = attempts.filter((a) => a.status === "paid");
  const paidAttempt = paidAttempts[0];
  const latest = attempts.at(-1);
  const cancelled = order.status === "cancelled";

  const sync = async () => {
    setSyncing(true);
    setError(null);
    try {
      const res = await api(`/orders/${order.id}/vnpay/sync`, { method: "POST" });
      onSaved(res.data);
      toast(
        res.data.paymentStatus === "paid"
          ? `VNPay xác nhận đơn ${order.code} đã được thanh toán — đơn đã được cập nhật`
          : `VNPay chưa ghi nhận khoản thanh toán nào cho đơn ${order.code}`,
      );
    } catch (err) {
      setError(err);
    } finally {
      setSyncing(false);
    }
  };

  // Tình trạng khi CHƯA thanh toán, viết như người nói
  const unpaidText = (() => {
    if (cancelled) return "Đơn đã hủy, khách chưa thanh toán.";
    if (paymentStatusOf(order) === "pending" && latest && new Date(latest.expireAt) > new Date())
      return `Khách đang ở trang thanh toán VNPay (còn hạn đến ${dateTime(latest.expireAt).split(" ")[0]}).`;
    const r = latest ? reasonOf(latest) : "";
    return `Khách chưa thanh toán${r && r !== "Khách chưa thanh toán" ? ` — ${r.toLowerCase()}` : ""}.`;
  })();

  if (!isVnpay(order))
    return (
      <section className="rounded-2xl border border-amber-200 bg-amber-50/50 p-5 text-center">
        <div className="flex items-center justify-between gap-3">
          <h3 className="eyebrow flex items-center gap-1.5">
            <CreditCard className="size-3.5" aria-hidden="true" /> Chuyển khoản (phiên bản cũ)
          </h3>
          <PaymentBadge order={order} />
        </div>
        <p className="text-forest mt-3 text-2xl font-semibold tabular-nums">
          {formatPrice(order.total)}
        </p>
        <p className="text-ink-soft mt-2 text-xs leading-relaxed text-balance">
          Website không còn nhận hình thức này. Đối chiếu sao kê với nội dung{" "}
          <strong>{order.code}</strong> và ghi kết quả vào ghi chú nội bộ.
        </p>
      </section>
    );

  return (
    <section
      className={cn(
        "rounded-2xl border p-5",
        paid ? "border-emerald-200 bg-emerald-50/50" : "border-amber-200 bg-amber-50/50",
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <h3 className="eyebrow flex items-center gap-1.5 whitespace-nowrap">
          <CreditCard className="size-3.5" aria-hidden="true" /> Thanh toán qua VNPay
        </h3>
        <span className="shrink-0">
          <PaymentBadge order={order} />
        </span>
      </div>

      {/* Phần chính — căn giữa */}
      <div className="mt-4 text-center">
        <p className="text-forest text-3xl font-semibold tabular-nums">
          {formatPrice(order.total)}
        </p>
        {paid ? (
          <>
            {order.paidAt && (
              <p className="text-ink-soft mt-1.5 text-sm">
                Khách đã thanh toán lúc{" "}
                <strong className="text-forest">{dateTimeFull(order.paidAt)}</strong>
              </p>
            )}
            {paidAttempt && payMeans(paidAttempt) && (
              <p className="text-ink-muted mt-0.5 text-xs">qua {payMeans(paidAttempt)}</p>
            )}
            {paidAttempt?.transactionNo && (
              <div className="mx-auto mt-4 max-w-xs rounded-xl bg-white/80 px-4 py-3">
                <p className="text-ink-muted text-[11px] tracking-wide uppercase">
                  Mã giao dịch VNPay
                </p>
                <p className="mt-1 flex items-center justify-center gap-2">
                  <span className="text-forest text-lg font-semibold tracking-wider tabular-nums">
                    {paidAttempt.transactionNo}
                  </span>
                  <CopyChip value={paidAttempt.transactionNo} />
                </p>
                <p className="text-ink-muted mt-1 text-[11px]">
                  Dùng khi cần hoàn tiền / tra soát với VNPay
                </p>
              </div>
            )}
            {paidAttempts.length > 1 && (
              <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                Khách đã thanh toán <strong>{paidAttempts.length} lần</strong> cho đơn này — cần
                hoàn lại {paidAttempts.length - 1} lần qua trang quản trị VNPay (mã giao dịch:{" "}
                {paidAttempts
                  .slice(1)
                  .map((a) => a.transactionNo)
                  .join(", ")}
                ).
              </p>
            )}
            <p className="mt-4 flex items-center justify-center gap-1.5 text-xs font-medium text-emerald-800">
              <BadgeCheck className="size-4" aria-hidden="true" /> VNPay đã xác nhận tự động — không
              cần kiểm tra thêm
            </p>
          </>
        ) : (
          <>
            <p className="text-ink-soft mt-1.5 text-sm text-balance">{unpaidText}</p>
            {!cancelled && (
              <p className="text-ink-muted mt-1 text-xs text-balance">
                Hệ thống tự cập nhật ngay khi khách trả tiền. Chưa thanh toán sau 24 giờ thì đơn tự
                hủy.
              </p>
            )}
          </>
        )}
      </div>

      {/* Các lần khách mở trang thanh toán — chỉ hiện khi có ích (chưa trả / nhiều lần) */}
      {attempts.length > 0 && (!paid || attempts.length > 1) && (
        <details className="group mt-4">
          <summary className="text-ink-soft hover:text-forest flex cursor-pointer list-none items-center justify-center gap-1 text-xs font-semibold [&::-webkit-details-marker]:hidden">
            Khách đã mở trang thanh toán {attempts.length} lần
            <span className="inline-block transition-transform group-open:rotate-90">›</span>
          </summary>
          <ul className="divide-forest/10 mt-2 divide-y rounded-xl bg-white/70 px-3 text-xs">
            {attempts.map((a, i) => {
              const st = VNPAY_ATTEMPT_STATUS[a.status] ?? VNPAY_ATTEMPT_STATUS.pending;
              const why = a.status === "paid" ? payMeans(a) : reasonOf(a);
              return (
                <li key={a.txnRef} className="flex items-center justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="text-forest font-semibold">Lần {i + 1}</span>
                    <span className="text-ink-muted"> · {dateTime(a.createdAt)}</span>
                    {why && <span className="text-ink-soft block truncate">{why}</span>}
                  </span>
                  <Badge tone={st.tone}>{st.label}</Badge>
                </li>
              );
            })}
          </ul>
        </details>
      )}

      {/* Hỏi lại VNPay: CHỈ khi chưa thanh toán (đã thanh toán thì VNPay đã xác nhận, không cần) */}
      {!paid && (
        <div className="mt-4 text-center">
          <Button variant="ghost" onClick={sync} loading={syncing} className="w-full">
            <RefreshCw className="size-4" aria-hidden="true" /> Hỏi lại VNPay
          </Button>
          <p className="text-ink-muted mt-1 text-[11px] text-balance">
            Khách báo đã trả tiền mà đơn chưa cập nhật? Bấm để hỏi trực tiếp VNPay.
          </p>
        </div>
      )}
      <ErrorNote error={error} className="mt-3" />
    </section>
  );
}

/**
 * Dòng lịch sử thanh toán → câu dễ hiểu cho admin (bỏ chữ kỹ thuật: "Return URL", "IPN", mã giao dịch nội bộ…).
 * Đơn chuyển khoản cũ (không có source / note) = admin bấm xác nhận / bỏ xác nhận.
 */
function friendlyPaymentEvent(h) {
  if (!h.source && !h.note)
    return h.status === "paid" ? "Xác nhận đã thanh toán" : "Bỏ xác nhận thanh toán";
  const note = String(h.note ?? "");
  if (/TRÙNG|mở lại|Tự hủy|đặt lại/i.test(note))
    return note.replace(/\s*\((IPN|Return URL|Truy vấn VNPay|Admin kiểm tra lại)\)/g, "");
  if (h.status === "paid") {
    const bank = /(?:·\s*|\()([A-Z]{2,12})\)?\s*$/.exec(note)?.[1];
    return `Khách thanh toán thành công qua VNPay${bank && bank !== "VNPAYQR" ? ` (${bank})` : ""}`;
  }
  if (h.status === "pending") {
    const n = /lần (\d+)/.exec(note)?.[1];
    return n && n !== "1"
      ? `Khách mở lại trang thanh toán VNPay (lần ${n})`
      : "Khách mở trang thanh toán VNPay";
  }
  if (h.status === "expired") return "Hết thời gian thanh toán";
  if (h.status === "failed") {
    const code = /mã (\d{2})/.exec(note)?.[1];
    return `Thanh toán chưa thành công${VNPAY_REASON[code] ? ` — ${VNPAY_REASON[code].toLowerCase()}` : ""}`;
  }
  return note;
}

// Thứ tự xử lý đơn (dùng để nhận ra thao tác "lùi trạng thái")
const STEP_ORDER = ["pending", "confirmed", "shipping", "completed"];

/** Ngăn kéo chi tiết đơn: thông tin giao hàng, sản phẩm, đổi trạng thái + ghi chú nội bộ */
/**
 * Đơn vị kho (lọ / hộp) của từng sản phẩm — đọc 1 lần từ danh sách sản phẩm, dùng chung cho mọi lần mở đơn.
 * Lỗi mạng → {} (tổng kết vẫn hiện số lượng, chỉ thiếu chữ "lọ" / "hộp"), lần mở sau thử lại.
 */
let unitsPromise = null;
function useProductUnits() {
  const [units, setUnits] = useState({});
  useEffect(() => {
    let alive = true;
    unitsPromise ??= api("/products/manage?limit=100")
      .then((res) => unitsFromProducts(res.data))
      .catch(() => {
        unitsPromise = null;
        return {};
      });
    unitsPromise.then((u) => alive && setUnits(u));
    return () => {
      alive = false;
    };
  }, []);
  return units;
}

function OrderDrawer({ order, onClose, onSaved, onDelete }) {
  const units = useProductUnits();
  const [status, setStatus] = useState(order?.status);
  const [note, setNote] = useState(order?.adminNote ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const toast = useToast();
  const confirm = useConfirm();

  if (!order) return <Drawer open={false} onClose={onClose} title="" />;
  const dirty = status !== order.status || note.trim() !== (order.adminNote ?? "");

  // Esc / bấm nền mờ / nút Đóng: còn thay đổi chưa lưu (trạng thái, ghi chú) → hỏi trước khi đóng
  const requestClose = async () => {
    if (
      dirty &&
      !(await confirm({
        title: "Bỏ các thay đổi chưa lưu?",
        message: `Trạng thái / ghi chú của đơn ${order.code} chưa được lưu. Đóng bây giờ thì các thay đổi này sẽ mất.`,
        confirmLabel: "Bỏ thay đổi",
        cancelLabel: "Ở lại",
        danger: true,
      }))
    )
      return;
    onClose();
  };

  const save = async () => {
    // Lùi trạng thái (VD "Hoàn tất" → "Chờ xác nhận") hoặc huỷ đơn đang giao / đã hoàn tất → hỏi lại, tránh bấm nhầm
    const rank = (s) => STEP_ORDER.indexOf(s);
    const backwards = status !== "cancelled" && rank(status) < rank(order.status);
    const cancelLate = status === "cancelled" && ["shipping", "completed"].includes(order.status);
    if (
      status !== order.status &&
      (backwards || cancelLate) &&
      !(await confirm({
        title: cancelLate ? `Huỷ đơn ${order.code}?` : "Chuyển trạng thái lùi lại?",
        message: `Đơn đang ở “${ORDER_STATUS[order.status].label}”. Bạn chắc chắn chuyển sang “${ORDER_STATUS[status].label}”?`,
        confirmLabel: cancelLate ? "Huỷ đơn" : "Chuyển trạng thái",
        cancelLabel: "Giữ nguyên",
        danger: cancelLate,
      }))
    )
      return;
    // Đơn trả trước: giao hàng khi CHƯA nhận tiền / hủy đơn ĐÃ nhận tiền (phải hoàn tiền) → hỏi lại
    const unpaidShip =
      isPrepaid(order) &&
      paymentStatusOf(order) !== "paid" &&
      ["shipping", "completed"].includes(status) &&
      status !== order.status;
    const paidCancel =
      isPrepaid(order) &&
      paymentStatusOf(order) === "paid" &&
      status === "cancelled" &&
      order.status !== "cancelled";
    if (
      (unpaidShip || paidCancel) &&
      !(await confirm(
        unpaidShip
          ? {
              title: "Đơn trả trước chưa thanh toán",
              message: `Đơn ${order.code} CHƯA được VNPay xác nhận thanh toán. Vẫn chuyển sang “${ORDER_STATUS[status].label}”?`,
              confirmLabel: "Vẫn chuyển",
              cancelLabel: "Kiểm tra lại",
            }
          : {
              title: `Hủy đơn đã thanh toán ${order.code}?`,
              message: `Khách đã thanh toán ${formatPrice(order.total)} cho đơn này — nhớ hoàn tiền cho khách (trang quản trị merchant VNPay, theo mã giao dịch) sau khi hủy.`,
              confirmLabel: "Hủy đơn",
              cancelLabel: "Giữ đơn",
              danger: true,
            },
      ))
    )
      return;
    setSaving(true);
    setError(null);
    try {
      const body = {
        // chỉ gửi ghi chú khi có sửa → không ghi đè ghi chú người khác vừa lưu
        ...(note.trim() !== (order.adminNote ?? "") && { adminNote: note.trim() }),
        ...(status !== order.status && { status }),
        // bản đang mở → đơn đã được người khác / tab khác cập nhật sau đó thì server từ chối, không ghi đè
        ...(order.updatedAt && { expectedUpdatedAt: order.updatedAt }),
      };
      const res = await api(`/orders/${order.id}`, { method: "PATCH", body });
      onSaved(res.data);
      toast(`Đã cập nhật đơn ${order.code}`);
    } catch (err) {
      setError(err);
    } finally {
      setSaving(false);
    }
  };

  const c = order.customer;
  return (
    <Drawer
      open
      onClose={requestClose}
      title={`Đơn ${order.code}`}
      subtitle={
        <span className="text-ink-muted flex flex-wrap items-center gap-2 text-xs">
          <StatusBadge status={order.status} /> <PaymentBadge order={order} /> Đặt lúc{" "}
          {dateTimeFull(order.createdAt)}
        </span>
      }
      footer={
        <div className="flex items-center justify-end gap-2">
          {/* xóa theo trạng thái ĐÃ LƯU (chọn "Đã hủy" mà chưa lưu thì chưa xóa được) */}
          {canDelete(order) && (
            <Button variant="danger" onClick={() => onDelete(order)} className="mr-auto">
              <Trash2 className="size-4" aria-hidden="true" /> Xóa đơn
            </Button>
          )}
          <Button variant="ghost" onClick={requestClose}>
            Đóng
          </Button>
          <Button onClick={save} loading={saving} disabled={!dirty}>
            Lưu thay đổi
          </Button>
        </div>
      }
    >
      <div className="space-y-6">
        <ErrorNote error={error} />

        {isPrepaid(order) && <PaymentSection order={order} onSaved={onSaved} />}

        <section className="bg-pearl rounded-2xl p-5">
          <h3 className="eyebrow">Khách hàng</h3>
          <p className="text-forest mt-2 text-lg font-semibold">
            {c.name}
            {order.lang === "en" && (
              <span
                title="Khách xem trang tiếng Anh — tư vấn bằng tiếng Anh"
                className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 align-middle text-[10px] font-bold text-amber-800"
              >
                EN
              </span>
            )}
          </p>
          <ul className="text-ink-soft mt-2 space-y-1.5 text-sm">
            <li className="flex gap-2">
              <Phone className="text-sage-600 mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <a href={`tel:${c.phone}`} className="text-forest font-semibold hover:underline">
                {c.phone}
              </a>
            </li>
            <li className="flex gap-2">
              <MapPin className="text-sage-600 mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                {c.address}
                {c.province && `, ${c.province}`}
              </span>
            </li>
            {c.note && (
              <li className="flex gap-2">
                <MessageSquareText
                  className="text-sage-600 mt-0.5 size-4 shrink-0"
                  aria-hidden="true"
                />
                <span className="italic">“{c.note}”</span>
              </li>
            )}
          </ul>
        </section>

        <section className="bg-pearl rounded-2xl p-5">
          <h3 className="eyebrow">Sản phẩm</h3>
          <ul className="divide-forest/10 mt-2 divide-y">
            {order.lines.map((l) => (
              <li
                key={`${l.slug}:${l.optionId}`}
                className="flex justify-between gap-4 py-3 text-sm"
              >
                <span className="min-w-0">
                  <span className="text-forest block font-semibold">{l.name}</span>
                  <span className="text-ink-muted text-xs">
                    {l.optionLabel} - {formatPrice(l.price)} × {l.qty}
                  </span>
                  {/* "Cần chuẩn bị" theo đơn vị kho (lọ / hộp / số món trong combo) → đóng hàng không phải tính */}
                  <span className="bg-sage-50 text-forest mt-1.5 block w-fit rounded-lg px-2.5 py-1 text-xs leading-relaxed">
                    <span className="text-ink-muted">Cần chuẩn bị: </span>
                    <strong className="font-semibold">{packText(l)}</strong>
                  </span>
                </span>
                <span className="text-forest shrink-0 font-semibold whitespace-nowrap tabular-nums">
                  {formatPrice(l.lineTotal)}
                </span>
              </li>
            ))}
          </ul>
          {/* Tổng kết đóng hàng: gộp combo + hàng lẻ thành tổng từng sản phẩm (đơn có combo hoặc từ 2 món) */}
          {(() => {
            const summary =
              (order.lines.length > 1 || order.lines.some((l) => isComboNote(l.optionNote))) &&
              packSummary(order.lines, units);
            if (!summary?.length) return null;
            return (
              <div className="border-sage-200 bg-sage-50 mb-1 rounded-xl border px-4 py-3">
                <p className="text-forest flex items-center gap-2 text-xs font-semibold tracking-wide uppercase">
                  <PackageCheck className="size-4" aria-hidden="true" />
                  Tổng cần chuẩn bị cho đơn này
                </p>
                <ul className="mt-2 space-y-1">
                  {summary.map((s) => (
                    <li key={s.name} className="flex items-baseline justify-between gap-4 text-sm">
                      <span className="text-ink">{s.name}</span>
                      <span className="text-forest text-base font-semibold whitespace-nowrap tabular-nums">
                        {s.count} {s.unit}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })()}
          <dl className="border-forest/10 mt-2 space-y-1.5 border-t pt-3 text-sm">
            <div className="text-ink-soft flex justify-between">
              <dt>Tạm tính</dt>
              <dd className="tabular-nums">{formatPrice(order.subtotal)}</dd>
            </div>
            <div className="text-ink-soft flex justify-between">
              <dt>Phí vận chuyển</dt>
              <dd className="tabular-nums">
                {order.shippingFee ? formatPrice(order.shippingFee) : "Miễn phí"}
              </dd>
            </div>
            <div className="text-forest flex justify-between pt-1 text-base font-semibold">
              <dt>{isPrepaid(order) ? "Tổng tiền (trả trước)" : "Tổng thu (COD)"}</dt>
              <dd className="tabular-nums">{formatPrice(order.total)}</dd>
            </div>
          </dl>
        </section>

        <section className="bg-pearl rounded-2xl p-5">
          <h3 className="eyebrow">Trạng thái đơn</h3>
          <div className="mt-4">
            <StatusPicker value={status} onChange={setStatus} />
          </div>

          <label className="mt-5 block">
            <span className="text-ink mb-1.5 flex items-center gap-1.5 text-[13px] font-semibold">
              <StickyNote className="text-sage-600 size-4" aria-hidden="true" /> Ghi chú nội bộ
            </span>
            <Textarea
              rows={3}
              value={note}
              maxLength={2000}
              onChange={(e) => setNote(e.target.value)}
              placeholder="VD: Khách hẹn giao sau 17h, đã gọi xác nhận lúc 9h…"
            />
            <span className="text-ink-muted mt-1 block text-xs">Chỉ quản trị viên thấy.</span>
          </label>
        </section>

        {(() => {
          // trạng thái đơn + xác nhận thanh toán, gộp thành 1 dòng thời gian (mới nhất trên cùng)
          const events = [
            ...(order.statusHistory ?? []).map((h) => ({
              at: h.at,
              label: ORDER_STATUS[h.status]?.label,
              pay: false,
            })),
            // bỏ dòng "khách mở trang thanh toán" (đơn cũ còn lưu) — chỉ giữ các mốc tiền thật sự thay đổi
            ...(order.paymentHistory ?? [])
              .filter((h) => !(h.status === "pending" && h.source === "system"))
              .map((h) => ({
                at: h.at,
                // đơn chuyển khoản cũ: dòng không có ghi chú = admin bấm xác nhận / bỏ xác nhận
                label: friendlyPaymentEvent(h),
                pay: true,
              })),
          ].sort((a, b) => new Date(b.at) - new Date(a.at));
          if (!events.length) return null;
          return (
            <section className="px-1">
              <h3 className="eyebrow">Lịch sử</h3>
              <ol className="border-forest/15 mt-3 space-y-3 border-l pl-4">
                {events.map((h, i) => (
                  <li key={i} className="relative text-sm">
                    <span
                      className={cn(
                        "absolute top-1.5 -left-[21px] size-2.5 rounded-full ring-4 ring-[var(--color-linen)]",
                        h.pay ? "bg-emerald-500" : "bg-sage-500",
                      )}
                    />
                    <span
                      className={cn("font-semibold", h.pay ? "text-emerald-800" : "text-forest")}
                    >
                      {h.label}
                    </span>
                    <span className="text-ink-muted ml-2 text-xs">{dateTime(h.at)}</span>
                  </li>
                ))}
              </ol>
            </section>
          );
        })()}
      </div>
    </Drawer>
  );
}

export default function OrdersPage() {
  const list = useAdminList("/orders");
  const [stats, reloadStats] = useStats("/orders");
  const [selected, setSelected] = useState(null);

  const confirm = useConfirm();
  const toast = useToast();

  // Lưu trong ngăn chi tiết: cập nhật TẠI CHỖ (đơn đang xem không biến mất dưới tay), đánh dấu "đã đổi".
  // Đóng ngăn → tải lại danh sách theo bộ lọc đang chọn: đơn không còn khớp (VD vừa chuyển khỏi "Chờ xác nhận",
  // đã xác nhận thanh toán khi đang lọc "Chờ kiểm tra tiền") rời khỏi danh sách ngay.
  const changed = useRef(false);
  const onSaved = (order) => {
    list.setItems((items) => items.map((o) => (o.id === order.id ? order : o)));
    setSelected(order);
    changed.current = true;
    reloadStats();
  };
  const closeDrawer = () => {
    setSelected(null);
    if (changed.current) {
      changed.current = false;
      list.reload();
    }
  };

  const remove = async (order) => {
    const ok = await confirm({
      title: `Xóa đơn ${order.code}?`,
      message: `Đơn của ${order.customer.name} (${formatPrice(order.total)}) bị xóa vĩnh viễn, không khôi phục được.`,
      confirmLabel: "Xóa đơn",
      danger: true,
    });
    if (!ok) return;
    try {
      await api(`/orders/${order.id}`, { method: "DELETE" });
      setSelected(null);
      // xóa dòng cuối của trang (không phải trang 1) → lùi 1 trang, tránh trang trống
      if (list.items.length === 1 && list.meta?.page > 1) list.setPage(list.meta.page - 1);
      else list.setItems((items) => items.filter((o) => o.id !== order.id));
      reloadStats();
      toast(`Đã xóa đơn ${order.code}`);
    } catch (err) {
      toast(err.message, "error");
    }
  };

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader eyebrow="Bán hàng" title="Đơn hàng" />

      <div className="mt-8 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <FilterTabs
          value={list.params.status ?? ""}
          onChange={(status) => list.update({ status })}
          items={statusTabs(ORDER_STATUS, stats)}
        />
        <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
          {/* lọc theo thanh toán (COD / VNPay / chưa thanh toán / đã thanh toán / chuyển khoản cũ) */}
          <Select
            aria-label="Lọc theo thanh toán"
            value={list.params.payment ?? ""}
            onChange={(e) => list.update({ payment: e.target.value })}
            options={PAYMENT_FILTERS.map((f) =>
              f.value === "awaiting" && stats?.awaitingPayment
                ? { ...f, label: `${f.label} (${stats.awaitingPayment})` }
                : f,
            )}
            className="w-full py-2 sm:w-auto lg:w-60"
          />
          <SearchBox
            key={list.searchKey}
            defaultValue={list.params.q ?? ""}
            placeholder="Mã đơn, SĐT, tên khách…"
            onSearch={(q) => list.update({ q })}
            className="min-w-0 flex-1 lg:w-72 lg:flex-none"
          />
          {/* làm mới: bỏ hết bộ lọc + tìm kiếm, tải lại danh sách + số trên tab lọc / menu bên trái */}
          <RefreshButton
            loading={list.loading}
            error={list.error}
            onClick={() => {
              list.refresh();
              reloadStats();
            }}
          />
        </div>
      </div>

      {/* có đơn VNPay chưa thanh toán (không cần làm gì — tự hủy khi quá hạn) → bấm để lọc ra xem */}
      {stats?.awaitingPayment > 0 && list.params.payment !== "awaiting" && (
        <button
          type="button"
          onClick={() => list.update({ payment: "awaiting" })}
          className="mt-4 flex w-full items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-left text-sm text-amber-900 transition-colors hover:bg-amber-100"
        >
          <CreditCard className="size-4 shrink-0" aria-hidden="true" />
          <span>
            <strong>{stats.awaitingPayment} đơn VNPay</strong> chưa thanh toán — hệ thống tự cập
            nhật khi khách trả tiền và tự hủy khi quá hạn. Bấm để xem.
          </span>
        </button>
      )}

      <ErrorNote error={list.error} className="mt-4" />

      <div className="mt-4">
        <TableShell
          loading={list.loading}
          empty={emptyMessage(list, "Chưa có đơn hàng nào.")}
          footer={
            <Pagination
              meta={list.meta}
              onPage={list.setPage}
              onLimit={list.setLimit}
              noun="đơn hàng"
            />
          }
        >
          {/* Điện thoại: thẻ bố cục CỐ ĐỊNH (mã + ngày → khách → sản phẩm → tổng + trạng thái), mọi thẻ giống nhau
              → dò nhanh. Bảng chỉ dùng từ màn ≥ 768px. */}
          <ul className="divide-forest/10 divide-y md:hidden">
            {list.items.map((o) => (
              <li
                key={o.id}
                role="button"
                tabIndex={0}
                onClick={() => setSelected(o)}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setSelected(o)}
                className="active:bg-sage-50/80 focus-visible:bg-sage-50/80 cursor-pointer px-4 py-4 transition-colors outline-none"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-forest flex items-center gap-1.5 text-[15px] font-semibold tracking-wide">
                    {o.code}
                    {o.adminNote && (
                      <StickyNote className="text-sage-500 size-3.5" aria-label="Có ghi chú" />
                    )}
                  </span>
                  <span className="text-ink-muted shrink-0 text-xs tabular-nums">
                    {dateTime(o.createdAt)}
                  </span>
                </div>
                <p className="mt-1.5 flex min-w-0 items-center gap-1.5 text-sm">
                  <span className="text-ink truncate font-medium">{o.customer.name}</span>
                  {o.lang === "en" && (
                    <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                      EN
                    </span>
                  )}
                  <span className="text-ink-muted shrink-0 text-xs">· {o.customer.phone}</span>
                </p>
                <div className="bg-sage-50/70 mt-2.5 rounded-xl px-3 py-2">
                  <LinesSummary lines={o.lines} />
                </div>
                <div className="mt-3 flex items-center justify-between gap-3">
                  <span className="text-forest text-base font-semibold whitespace-nowrap tabular-nums">
                    {formatPrice(o.total)}
                  </span>
                  <span className="flex flex-wrap items-center justify-end gap-1.5">
                    <StatusBadge status={o.status} />
                    <PaymentBadge order={o} />
                    {canDelete(o) && (
                      <span onClick={(e) => e.stopPropagation()}>
                        <IconButton
                          label="Xóa đơn"
                          onClick={() => remove(o)}
                          className="hover:text-red-600"
                        >
                          <Trash2 className="size-4" />
                        </IconButton>
                      </span>
                    )}
                  </span>
                </div>
              </li>
            ))}
          </ul>
          <table className="hidden w-full text-sm md:table">
            <thead className="border-forest/10 border-b">
              <tr>
                <th className={th}>Mã đơn</th>
                <th className={th}>Khách hàng</th>
                <th className={thc}>Sản phẩm</th>
                <th className={thc}>Tổng tiền</th>
                <th className={thc}>Trạng thái</th>
                <th className={thc}>Ngày đặt</th>
                <th className={thc}>Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-forest/10 divide-y">
              {list.items.map((o) => (
                <tr
                  key={o.id}
                  onClick={() => setSelected(o)}
                  className="hover:bg-sage-50/60 cursor-pointer transition-colors"
                >
                  <td className={cn(td, "text-forest font-semibold whitespace-nowrap")}>
                    {o.code}
                    {o.adminNote && (
                      <StickyNote
                        className="text-sage-500 ml-1.5 inline size-3.5"
                        aria-label="Có ghi chú"
                      />
                    )}
                  </td>
                  <td className={td}>
                    <span
                      className="text-ink block max-w-44 truncate font-medium"
                      title={o.customer.name}
                    >
                      {o.customer.name}
                      {o.lang === "en" && (
                        <span
                          title="Khách xem trang tiếng Anh — tư vấn bằng tiếng Anh"
                          className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 align-middle text-[10px] font-bold text-amber-800"
                        >
                          EN
                        </span>
                      )}
                    </span>
                    <span className="text-ink-muted text-xs">{o.customer.phone}</span>
                  </td>
                  {/* căn giữa như các cột số liệu; đọc giống khung chi tiết ("Cần chuẩn bị"):
                      sản phẩm lẻ 1 dòng "2 lọ Mayqueen Slim"; combo "Combo 3 × 2" + tổng món cần lấy */}
                  <td className={cn(tdc, "text-ink-soft")}>
                    <div className="mx-auto max-w-72">
                      <LinesSummary lines={o.lines} />
                    </div>
                  </td>
                  <td
                    className={cn(tdc, "text-forest font-semibold whitespace-nowrap tabular-nums")}
                  >
                    {formatPrice(o.total)}
                    <span className="mt-1 block">
                      <PaymentBadge order={o} />
                    </span>
                  </td>
                  <td className={tdc}>
                    <StatusBadge status={o.status} />
                  </td>
                  <td className={cn(tdc, "text-ink-muted text-xs whitespace-nowrap")}>
                    {dateTime(o.createdAt)}
                  </td>
                  {/* bấm nút không mở ngăn chi tiết đơn */}
                  <td className={tdc} onClick={(e) => e.stopPropagation()}>
                    <IconButton
                      label={canDelete(o) ? "Xóa đơn" : DELETE_HINT}
                      disabled={!canDelete(o)}
                      onClick={() => remove(o)}
                      className="hover:text-red-600"
                    >
                      <Trash2 className="size-4" />
                    </IconButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableShell>
      </div>

      {/* key: mỗi đơn 1 bản form riêng (trạng thái / ghi chú nạp lại đúng đơn đang mở) */}
      <OrderDrawer
        key={selected?.id ?? "none"}
        order={selected}
        onClose={closeDrawer}
        onSaved={onSaved}
        onDelete={remove}
      />
    </div>
  );
}
