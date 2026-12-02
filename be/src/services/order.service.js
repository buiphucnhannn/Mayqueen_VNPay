import { randomBytes } from "node:crypto";
import { logger } from "../config/logger.js";
import { PURGE_DAYS } from "../models/checkout-session.model.js";
import { checkoutSessionRepository as sessions } from "../repositories/checkout-session.repository.js";
import { orderRepository } from "../repositories/order.repository.js";
import { productRepository } from "../repositories/product.repository.js";
import { gatewayOf } from "./gateways/index.js";
import { notifyService } from "./notify.service.js";
import {
  PAYMENT,
  canRetrySession,
  ensureOrder,
  isPaid,
  newAttempt,
  paymentLinkFor,
  paymentStatusOf,
  shippingFeeFor,
  gatewayUnavailable,
  isOnline,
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
    // mã đơn giữ sẵn cho phiên thanh toán online cũng là mã đơn sau này → không trùng cả đơn lẫn phiên
    if (!(await orderRepository.codeExists(code)) && !(await sessions.codeExists(code)))
      return code;
  }
  throw new Error("Không tạo được mã đơn hàng duy nhất");
}

const pick = (localized, lang) => localized?.[lang] || localized?.vi || "";

/** Kết quả trả khách khi ĐÃ CÓ ĐƠN (COD vừa đặt / thanh toán online đã trả tiền) */
const placedResult = (order, extra = {}) => ({
  orderId: order.code,
  total: order.total,
  paymentMethod: order.paymentMethod ?? PAYMENT.COD,
  paymentStatus: paymentStatusOf(order),
  ...extra,
});

/**
 * Kết quả trả khách khi mới có PHIÊN THANH TOÁN online (chưa có đơn): mã đơn giữ sẵn + link thanh toán của cổng
 * (paymentUrl null = link cũ hết hạn → trình duyệt xin link mới qua /payments/retry).
 */
const sessionResult = (s, extra = {}) => ({
  orderId: s.code,
  total: s.total,
  paymentMethod: s.paymentMethod,
  paymentStatus: paymentStatusOf(s),
  paymentUrl: paymentLinkFor(s),
  ...extra,
});

/** Giao dịch qua cổng trả cho admin: bỏ link thanh toán đã ký (không cần, không để lộ) */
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
  if (dto?.gateway)
    dto.gateway = {
      ...dto.gateway,
      attempts: (dto.gateway.attempts ?? []).map((a) =>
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
   * Khách bấm đặt hàng / thanh toán. GIÁ LUÔN TÍNH LẠI từ DB (không tin giá gửi từ trình duyệt), gộp các dòng trùng
   * sản phẩm + gói, áp phí ship theo hình thức thanh toán (trả trước online → miễn phí; COD → miễn phí khi đủ ngưỡng).
   * - COD: tạo ĐƠN HÀNG ngay.
   * - VNPay / MoMo / VietQR: CHỈ tạo PHIÊN THANH TOÁN (giữ sẵn mã đơn + link của cổng) — đơn hàng được tạo khi cổng xác nhận đã trả
   *   tiền (payment.service.js). Khách không trả → không có đơn nào.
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
    // Gửi lại cùng 1 lần đặt → trả kết quả cũ, KHÔNG tạo thêm. Gồm cả: mạng chập chờn (đã lưu nhưng khách không
    // nhận được phản hồi) và khách vào cổng thanh toán rồi quay lại bấm thanh toán tiếp với giỏ hàng y hệt (trình duyệt gửi
    // lại đúng mã này) → tiếp tục ĐÚNG phiên thanh toán đó.
    if (idempotencyKey) {
      const order = await orderRepository.findByIdempotencyKey(idempotencyKey);
      if (order) return placedResult(order, { duplicate: true });
      const prev = await sessions.findByIdempotencyKey(idempotencyKey);
      if (prev && isPaid(prev)) {
        const paidOrder =
          (await orderRepository.findByCode(prev.code)) ?? (await ensureOrder(prev));
        return placedResult(paidOrder, { duplicate: true });
      } else if (prev && canRetrySession(prev)) return sessionResult(prev, { duplicate: true });
      // phiên cũ quá hạn / đã bị thay thế → nhả mã, tạo phiên mới bình thường
      else if (prev) await sessions.releaseIdempotencyKey(prev._id);
    }

    // Cổng chưa điền key (chưa mở) → không nhận (trang thanh toán hiện "đang phát triển")
    const online = isOnline(paymentMethod);
    if (online && !gatewayOf(paymentMethod).enabled) throw gatewayUnavailable(paymentMethod);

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
    const base = {
      code,
      customer,
      lines,
      subtotal,
      shippingFee,
      total,
      lang,
      ...(consent && { consent }),
      ...(idempotencyKey && { idempotencyKey }),
      ...(suspected && {
        adminNote: "⚠ Nghi là bot (ô ẩn chống spam bị điền) — gọi xác nhận trước khi giao.",
      }),
    };
    // Khách đổi giỏ / thông tin / hình thức thanh toán rồi đặt lại → bỏ phiên thanh toán online chưa trả tiền trước đó của chính
    // khách (cùng SĐT). Phiên đó lỡ được trả tiền ở tab cũ vẫn tạo đơn bình thường.
    const dropReplaced = () =>
      replaceOrderId &&
      replaceOrderId !== code &&
      sessions
        .replace(replaceOrderId, customer.phone)
        .catch((err) => logger.warn({ err: err.message }, "[order] không bỏ được phiên cũ"));

    if (online) {
      // gọi cổng tạo link TRƯỚC khi lưu phiên: cổng lỗi → báo khách, không để lại phiên rác
      const attempt = await newAttempt(
        { code, total, paymentMethod, customer },
        { attemptNo: 1, ip: client.ip, lang, origin: client.origin },
      );
      let session;
      try {
        session = await sessions.create({
          ...base,
          paymentMethod,
          gateway: {
            provider: paymentMethod,
            txnRef: attempt.txnRef,
            expireAt: attempt.expireAt,
            attempts: [attempt],
          },
          purgeAt: new Date(Date.now() + PURGE_DAYS * 24 * 3600_000),
        });
      } catch (err) {
        // 2 lần gửi cùng mã chạy song song → lần sau trùng index → trả phiên của lần trước
        if (err?.code === 11000 && idempotencyKey && err.keyPattern?.idempotencyKey) {
          const prev = await sessions.findByIdempotencyKey(idempotencyKey);
          if (prev) return sessionResult(prev, { duplicate: true });
        }
        throw err;
      }
      dropReplaced();
      // KHÔNG email admin: chưa có đơn. Email gửi khi cổng xác nhận đã trả tiền (đơn được tạo).
      return sessionResult(session.toObject()); // vừa tạo → còn giữ link đã ký trong bộ nhớ
    }

    let order;
    try {
      order = await orderRepository.create({ ...base, paymentMethod });
    } catch (err) {
      if (err?.code === 11000 && idempotencyKey && err.keyPattern?.idempotencyKey) {
        const existing = await orderRepository.findByIdempotencyKey(idempotencyKey);
        if (existing) return placedResult(existing, { duplicate: true });
      }
      throw err;
    }
    const saved = order.toObject ? order.toObject() : order;
    dropReplaced();
    notifyService.newOrder(saved); // COD: báo admin ngay
    return placedResult(saved);
  },

  /** Khách tra cứu đơn bằng mã + SĐT (không lộ đơn của người khác) */
  async track(code, phone) {
    const order = await orderRepository.findByCode(code.toUpperCase());
    if (!order || order.customer.phone !== phone) throw ApiError.notFound("Order not found");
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
    };
  },

  async list({ status, q, payment }, pagination) {
    const rx = q && searchRegex(q);
    const paymentFilter = {
      cod: { paymentMethod: PAYMENT.COD },
      vnpay: { paymentMethod: PAYMENT.VNPAY },
      momo: { paymentMethod: PAYMENT.MOMO },
      vietqr: { paymentMethod: PAYMENT.VIETQR },
      bank_transfer: { paymentMethod: PAYMENT.BANK_LEGACY },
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
    const byStatus = await orderRepository.countBy("status");
    const total = Object.values(byStatus).reduce((s, n) => s + n, 0);
    return { total, byStatus };
  },

  async getById(id) {
    const order = await orderRepository.findById(id);
    if (!order) throw ApiError.notFound("Order not found");
    return adminDTO(await withOptionNotes(order));
  },

  /** Admin đổi trạng thái giao hàng / ghi chú. Trạng thái TIỀN chỉ cổng thanh toán xác nhận — không sửa tay. */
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
