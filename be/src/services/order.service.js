import { randomBytes } from "node:crypto";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { AWAITING_VNPAY, orderRepository } from "../repositories/order.repository.js";
import { productRepository } from "../repositories/product.repository.js";
import { notifyService } from "./notify.service.js";
import {
  PAYMENT,
  canPayOnline,
  isPaid,
  newAttempt,
  paymentLinkFor,
  paymentStatusOf,
  reconcile,
  shippingFeeFor,
  vnpayUnavailable,
} from "./payment.service.js";
import { ApiError } from "../utils/ApiError.js";
import { buildPageMeta } from "../utils/pagination.js";
import { searchRegex } from "../utils/search.js";
import { assertNotStale } from "../utils/stale.js";
import { toDTO } from "../utils/serialize.js";

/** Mã đơn ngắn, dễ đọc qua điện thoại: MQ + 6 ký tự (bỏ 0/O/1/I dễ nhầm) */
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
export function makeCode() {
  const bytes = randomBytes(6);
  return `MQ${Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("")}`;
}

async function uniqueCode() {
  for (let i = 0; i < 5; i++) {
    const code = makeCode();
    if (!(await orderRepository.codeExists(code))) return code;
  }
  throw new Error("Không tạo được mã đơn hàng duy nhất");
}

const pick = (localized, lang) => localized?.[lang] || localized?.vi || "";

/**
 * Kết quả trả khách sau khi đặt (cả khi gửi lại trùng): mã đơn, tổng, hình thức thanh toán.
 * Đơn VNPay chưa trả tiền → kèm paymentUrl (link VNPay đã ký) để trình duyệt chuyển sang cổng thanh toán.
 */
const placedResult = (order, extra = {}) => ({
  orderId: order.code,
  total: order.total,
  paymentMethod: order.paymentMethod ?? PAYMENT.COD,
  paymentStatus: paymentStatusOf(order),
  orderStatus: order.status ?? "pending",
  ...(order.paymentMethod === PAYMENT.VNPAY && { paymentUrl: paymentLinkFor(order) }),
  ...extra,
});

/** Giao dịch VNPay trả cho admin: bỏ link thanh toán đã ký (không cần, không để lộ) */
const ATTEMPT_FIELDS = [
  "txnRef",
  "amount",
  "expireAt",
  "status",
  "responseCode",
  "transactionStatus",
  "transactionNo",
  "bankCode",
  "bankTranNo",
  "cardType",
  "payDate",
  "createdAt",
];
function adminDTO(order) {
  const dto = toDTO(order);
  if (dto?.vnpay)
    dto.vnpay = {
      ...dto.vnpay,
      attempts: (dto.vnpay.attempts ?? []).map((a) =>
        Object.fromEntries(ATTEMPT_FIELDS.map((k) => [k, a[k]])),
      ),
    };
  return dto;
}

/**
 * Đơn đặt TRƯỚC khi có trường optionNote (thành phần gói) → lấy từ gói hiện tại của sản phẩm để hiển thị
 * (chỉ khi đọc, KHÔNG ghi vào đơn). Đơn mới đã lưu sẵn optionNote lúc đặt nên không bị đổi theo khi admin sửa gói.
 */
async function withOptionNotes(orders) {
  const list = (Array.isArray(orders) ? orders : [orders]).filter(Boolean);
  const missing = list.flatMap((o) => o.lines ?? []).filter((l) => l.optionNote === undefined);
  if (missing.length) {
    const products = await productRepository.findOptionsByIds([
      ...new Set(missing.map((l) => String(l.product))),
    ]);
    const byId = new Map(products.map((p) => [String(p._id), p]));
    for (const o of list)
      for (const l of o.lines ?? []) {
        if (l.optionNote !== undefined) continue;
        const option = byId.get(String(l.product))?.options.find((x) => x.optionId === l.optionId);
        l.optionNote = option ? pick(option.note, o.lang ?? "vi") : "";
      }
  }
  return orders;
}

export const orderService = {
  /**
   * Tạo đơn: GIÁ LUÔN TÍNH LẠI từ DB (không tin giá gửi từ trình duyệt),
   * gộp các dòng trùng sản phẩm + gói, áp phí ship theo hình thức thanh toán
   * (VNPay trả trước → miễn phí vận chuyển; COD → miễn phí khi đủ ngưỡng).
   * VNPay: tạo luôn link thanh toán (lần 1) trong cùng 1 lần ghi DB → trả paymentUrl để chuyển sang VNPay.
   */
  async create({
    customer,
    items,
    lang,
    paymentMethod = PAYMENT.COD,
    consent,
    idempotencyKey,
    expectedTotal,
    replaceOrderId,
    suspected = false,
    client = {},
  }) {
    // Gửi lại cùng 1 lần đặt → trả đơn cũ, KHÔNG tạo đơn thứ 2. Gồm cả: mạng chập chờn (đơn đã lưu nhưng khách
    // không nhận được phản hồi) và khách vào VNPay rồi quay lại bấm thanh toán tiếp với giỏ hàng y hệt (trình duyệt
    // gửi lại đúng mã này) → website xin link VNPay mới cho CHÍNH đơn đó.
    if (idempotencyKey) {
      const existing = await orderRepository.findByIdempotencyKey(idempotencyKey);
      // Đơn cũ đã hủy (quá hạn chưa thanh toán) → nhả mã để tạo đơn mới bình thường
      if (existing?.status === "cancelled" && !isPaid(existing))
        await orderRepository.releaseIdempotencyKey(existing._id);
      else if (existing) return placedResult(existing, { duplicate: true });
    }

    // Chưa cấu hình VNPay (VNPAY_TMN_CODE / VNPAY_HASH_SECRET trống) → không nhận đơn VNPay
    if (paymentMethod === PAYMENT.VNPAY && !env.vnpay.enabled) throw vnpayUnavailable();

    const products = await productRepository.findActiveBySlugs([
      ...new Set(items.map((i) => i.slug)),
    ]);
    const bySlug = new Map(products.map((p) => [p.slug, p]));

    // Món đã ngừng bán / bị ẩn / gói bị xoá → báo đủ danh sách để website bỏ khỏi giỏ và báo khách
    const unavailable = items.filter(
      (it) => !bySlug.get(it.slug)?.options.some((o) => o.optionId === it.optionId),
    );
    if (unavailable.length)
      throw new ApiError(422, "Một số sản phẩm trong giỏ không còn bán", {
        code: "ITEM_UNAVAILABLE",
        details: unavailable.map(({ slug, optionId }) => ({ field: "items", slug, optionId })),
      });

    const merged = new Map();
    for (const it of items) {
      const product = bySlug.get(it.slug);
      const option = product.options.find((o) => o.optionId === it.optionId);
      const key = `${it.slug}:${it.optionId}`;
      const prev = merged.get(key);
      const qty = Math.min(99, (prev?.qty ?? 0) + it.qty);
      merged.set(key, {
        product: product._id,
        slug: product.slug,
        name: pick(product.name, lang),
        optionId: option.optionId,
        optionLabel: pick(option.label, lang),
        optionNote: pick(option.note, lang),
        price: option.price,
        qty,
        lineTotal: option.price * qty,
      });
    }

    const lines = [...merged.values()];
    const subtotal = lines.reduce((s, l) => s + l.lineTotal, 0);
    const shippingFee = shippingFeeFor(subtotal, paymentMethod);
    const total = subtotal + shippingFee;

    // Giá vừa đổi (admin sửa giá khi khách đang ở trang thanh toán) → KHÔNG tự tạo đơn với số tiền khác số khách
    // đã thấy. Báo tổng mới, website tải lại giá để khách xác nhận lại.
    if (expectedTotal !== undefined && expectedTotal !== total)
      throw new ApiError(409, "Giá sản phẩm vừa được cập nhật", {
        code: "PRICE_CHANGED",
        details: { subtotal, shippingFee, total },
      });

    const code = await uniqueCode();
    const vnpay =
      paymentMethod === PAYMENT.VNPAY
        ? newAttempt({ code, total }, { attemptNo: 1, ip: client.ip, lang, origin: client.origin })
        : null;

    let order;
    try {
      order = await orderRepository.create({
        code,
        customer,
        lines,
        subtotal,
        shippingFee,
        total,
        paymentMethod,
        ...(vnpay && {
          paymentStatus: "pending",
          vnpay: { txnRef: vnpay.txnRef, expireAt: vnpay.expireAt, attempts: [vnpay] },
        }),
        lang,
        ...(consent && { consent }),
        ...(idempotencyKey && { idempotencyKey }),
        ...(suspected && {
          adminNote: "⚠ Nghi là bot (ô ẩn chống spam bị điền) — gọi xác nhận trước khi giao.",
        }),
      });
    } catch (err) {
      // 2 lần gửi cùng mã chạy song song → lần sau trùng index → trả đơn của lần trước
      if (err?.code === 11000 && idempotencyKey && err.keyPattern?.idempotencyKey) {
        const existing = await orderRepository.findByIdempotencyKey(idempotencyKey);
        if (existing) return placedResult(existing, { duplicate: true });
      }
      throw err;
    }

    const saved = order.toObject ? order.toObject() : order;
    // Khách đổi giỏ hàng / thông tin / hình thức thanh toán rồi đặt lại → đơn VNPay CHƯA trả tiền trước đó của chính
    // khách (cùng SĐT) bị thay thế → hủy luôn, admin không thấy đơn rác. Đã trả tiền / admin đã xử lý → giữ nguyên.
    if (replaceOrderId && replaceOrderId !== saved.code)
      orderRepository
        .cancelReplaced(replaceOrderId, customer.phone, saved.code)
        .catch((err) =>
          logger.warn({ err: err.message }, "[order] không hủy được đơn bị thay thế"),
        );
    // COD: báo admin ngay. VNPay: CHỈ báo khi VNPay xác nhận đã trả tiền (payment.service.js) — đơn chưa trả tiền
    // không cần ai xử lý, quá hạn sẽ tự hủy.
    if (paymentMethod !== PAYMENT.VNPAY) notifyService.newOrder(saved);
    return placedResult(saved);
  },

  /** Khách tra cứu đơn bằng mã + SĐT (không lộ đơn của người khác) */
  async track(code, phone) {
    let order = await orderRepository.findByCode(code.toUpperCase());
    if (!order || order.customer.phone !== phone) throw ApiError.notFound("Order not found");
    // Link VNPay đã hết hạn mà vẫn "chờ" (IPN chưa tới) → hỏi VNPay để khách thấy đúng trạng thái
    const latest = order.vnpay?.attempts?.at(-1);
    if (
      order.paymentStatus === "pending" &&
      latest?.status === "pending" &&
      Date.now() > new Date(latest.expireAt).getTime()
    )
      order = await reconcile(order).catch(() => order);
    await withOptionNotes(order);
    const { code: orderId, status, lines, subtotal, shippingFee, total, createdAt } = order;
    return {
      orderId,
      status,
      lines,
      subtotal,
      shippingFee,
      total,
      createdAt,
      paymentMethod: order.paymentMethod ?? PAYMENT.COD,
      paymentStatus: paymentStatusOf(order),
      paidAt: order.paidAt ?? null,
      canRetry: canPayOnline(order), // hiện nút "Thanh toán lại qua VNPay"
    };
  },

  async list({ status, q, payment }, pagination) {
    const rx = q && searchRegex(q);
    const paymentFilter = {
      cod: { paymentMethod: PAYMENT.COD },
      vnpay: { paymentMethod: PAYMENT.VNPAY },
      bank_transfer: { paymentMethod: PAYMENT.BANK_LEGACY },
      // khớp con số "chưa thanh toán" ở stats(): không tính đơn đã hủy
      awaiting: AWAITING_VNPAY,
      paid: { paymentStatus: "paid" },
    }[payment];
    // $and: điều kiện trạng thái của bộ lọc thanh toán không ghi đè tab trạng thái đang chọn
    const conds = [
      status && { status },
      paymentFilter,
      rx && { $or: [{ code: rx }, { "customer.phone": rx }, { "customer.name": rx }] },
    ].filter(Boolean);
    const filter = conds.length ? { $and: conds } : {};
    const { items, total } = await orderRepository.paginate(filter, pagination);
    return {
      items: adminDTO(await withOptionNotes(items)),
      meta: buildPageMeta(pagination, total),
    };
  },

  /** Số đơn theo trạng thái (tab lọc + tổng quan) */
  async stats() {
    const [byStatus, awaitingPayment] = await Promise.all([
      orderRepository.countBy("status"),
      orderRepository.countAwaitingPayment(),
    ]);
    const total = Object.values(byStatus).reduce((s, n) => s + n, 0);
    return { total, byStatus, awaitingPayment };
  },

  async getById(id) {
    const order = await orderRepository.findById(id);
    if (!order) throw ApiError.notFound("Order not found");
    return adminDTO(await withOptionNotes(order));
  },

  /** Admin đổi trạng thái giao hàng / ghi chú. Trạng thái TIỀN chỉ VNPay xác nhận — không sửa tay. */
  async update(id, { expectedUpdatedAt, ...changes }) {
    if (expectedUpdatedAt) {
      const current = await orderRepository.findById(id);
      if (!current) throw ApiError.notFound("Order not found");
      assertNotStale(current, expectedUpdatedAt);
    }
    const order = await orderRepository.updateAdmin(id, changes);
    if (!order) throw ApiError.notFound("Order not found");
    return adminDTO(await withOptionNotes(order));
  },

  /**
   * Admin bấm "Kiểm tra lại với VNPay": hỏi VNPay kết quả lần thanh toán mới nhất và cập nhật đơn theo đúng dữ
   * liệu VNPay trả về (KHÔNG phải duyệt tay — admin không tự đặt được "đã thanh toán").
   */
  async syncVnpay(id) {
    if (!env.vnpay.enabled) throw vnpayUnavailable();
    const order = await orderRepository.findById(id);
    if (!order) throw ApiError.notFound("Order not found");
    if (order.paymentMethod !== PAYMENT.VNPAY || !order.vnpay?.attempts?.length)
      throw new ApiError(422, "Đơn này không thanh toán qua VNPay", { code: "NOT_VNPAY_ORDER" });
    let updated;
    try {
      updated = await reconcile(order, { source: "admin_sync" });
    } catch (err) {
      throw ApiError.unavailable(
        `Không hỏi được VNPay lúc này (${err.message}) — thử lại sau ít phút`,
        "VNPAY_UNREACHABLE",
      );
    }
    return adminDTO(await withOptionNotes(updated));
  },

  /**
   * Đơn hàng là chứng từ bán hàng → chỉ cho xóa đơn "Đã hủy" (đơn ảo, spam, đặt nhầm).
   * Đơn đang xử lý / đã hoàn tất phải chuyển "Đã hủy" trước.
   */
  async remove(id) {
    const order = await orderRepository.deleteCancelled(id);
    if (order) return order;
    if (await orderRepository.exists({ _id: id }))
      throw ApiError.conflict("Chỉ xóa được đơn đã hủy — hãy chuyển đơn sang “Đã hủy” trước.");
    throw ApiError.notFound("Order not found");
  },
};
