import mongoose from "mongoose";
import { env } from "./env.js";
import { logger } from "./logger.js";

mongoose.set("strictQuery", true);

// Thử kết nối lại khi khởi động: mạng chập chờn / Atlas phản hồi chậm vài chục giây (wifi rớt, Render vừa thức dậy)
// KHÔNG làm server chết ngay. Chờ tăng dần giữa các lần; hết lượt mới báo lỗi (server.js dừng app).
const RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 20_000]; // tối đa 5 lần thử
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Kết nối MongoDB Atlas. Gọi 1 lần khi khởi động server. */
export async function connectDatabase() {
  mongoose.connection.on("disconnected", () => logger.warn("MongoDB disconnected"));
  mongoose.connection.on("reconnected", () => logger.info("MongoDB reconnected"));

  for (let attempt = 0; ; attempt++) {
    try {
      await mongoose.connect(env.mongo.uri, {
        dbName: env.mongo.dbName,
        serverSelectionTimeoutMS: 10_000,
        autoIndex: !env.isProd, // production: tạo index bằng migration / Atlas UI
      });
      break;
    } catch (err) {
      if (attempt >= RETRY_DELAYS_MS.length) throw err;
      const wait = RETRY_DELAYS_MS[attempt];
      logger.warn(
        { err: err.message },
        `MongoDB chưa kết nối được (lần ${attempt + 1}/${RETRY_DELAYS_MS.length + 1}) — thử lại sau ${wait / 1000}s`,
      );
      await mongoose.disconnect().catch(() => {});
      await sleep(wait);
    }
  }
  logger.debug("MongoDB connected");
  await ensureCriticalIndexes();
}

/**
 * Index bắt buộc cho tính đúng đắn (không chỉ để nhanh) → tạo ngay cả ở production (autoIndex tắt).
 * createIndex đã có thì bỏ qua, không khoá bảng (index thưa trên trường mới, dữ liệu cũ không có trường này).
 */
async function ensureCriticalIndexes() {
  const orders = mongoose.connection.collection("orders");
  try {
    // chống tạo trùng đơn khi khách bấm "Đặt hàng" lại sau lỗi mạng (xem order.service.js)
    await orders.createIndex(
      { idempotencyKey: 1 },
      { unique: true, sparse: true, name: "idempotencyKey_1" },
    );
  } catch (err) {
    logger.warn(
      { err },
      "[db] không tạo được index idempotencyKey — vẫn chạy, chống trùng đơn bằng truy vấn",
    );
  }
  // Dữ liệu cũ (chỉ hỗ trợ VNPay): trường "vnpay" → trường chung "gateway" (VNPay / MoMo / VietQR). Chạy 1 lần,
  // lần sau không còn tài liệu nào khớp → không làm gì.
  await migrateGatewayField();
  try {
    // Mã giao dịch của cổng thanh toán DUY NHẤT: IPN tìm đơn / phiên theo mã này → trùng mã là ghi nhận tiền nhầm.
    // partialFilter: chỉ đơn trả online (đơn COD không có trường này).
    await orders.createIndex(
      { "gateway.attempts.txnRef": 1 },
      {
        unique: true,
        partialFilterExpression: { "gateway.attempts.txnRef": { $exists: true } },
        name: "gateway_attempts_txnRef_1",
      },
    );
  } catch (err) {
    logger.warn({ err }, "[db] không tạo được index gateway.attempts.txnRef");
  }
  try {
    // Phiên thanh toán: mã đơn / mã giao dịch / mã chống trùng DUY NHẤT + TTL tự xóa phiên bỏ dở
    const { CheckoutSession } = await import("../models/checkout-session.model.js");
    await CheckoutSession.createIndexes();
  } catch (err) {
    logger.warn({ err }, "[db] không tạo được index checkoutsessions");
  }
}

async function migrateGatewayField() {
  const db = mongoose.connection;
  const dropIndex = (col, name) =>
    db
      .collection(col)
      .dropIndex(name)
      .catch(() => {}); // không có → bỏ qua
  try {
    for (const col of ["orders", "checkoutsessions"]) {
      const r = await db
        .collection(col)
        .updateMany(
          { vnpay: { $exists: true }, gateway: { $exists: false } },
          { $rename: { vnpay: "gateway" } },
        );
      if (r.modifiedCount) {
        await db
          .collection(col)
          .updateMany(
            { gateway: { $exists: true }, "gateway.provider": { $exists: false } },
            { $set: { "gateway.provider": "vnpay" } },
          );
        logger.info(`[db] chuyển ${r.modifiedCount} bản ghi ${col}: vnpay → gateway`);
      }
    }
    await dropIndex("orders", "vnpay_attempts_txnRef_1");
    await dropIndex("checkoutsessions", "vnpay.attempts.txnRef_1");
    await dropIndex("checkoutsessions", "paymentStatus_1_vnpay.expireAt_1");
  } catch (err) {
    logger.warn({ err }, "[db] chuyển dữ liệu vnpay → gateway lỗi");
  }
}

export async function disconnectDatabase() {
  await mongoose.disconnect();
}

/** Dùng cho /health: 1 = connected */
export const isDatabaseReady = () => mongoose.connection.readyState === 1;
