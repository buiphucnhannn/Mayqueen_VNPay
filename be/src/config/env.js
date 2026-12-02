import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { z } from "zod";

// Hosting cPanel (Setup Node.js App / Passenger) chạy thẳng `node src/server.js`, không qua `npm start`
// → tự nạp .env ở thư mục app nếu có (biến đã đặt sẵn trong môi trường không bị ghi đè).
if (existsSync(".env")) process.loadEnvFile(".env");

/**
 * Đọc + kiểm tra biến môi trường MỘT LẦN khi khởi động.
 * Thiếu / sai biến bắt buộc → dừng app ngay với thông báo rõ ràng (thay vì lỗi mơ hồ lúc chạy).
 * File .env được nạp bởi cờ `node --env-file-if-exists=.env` trong package.json.
 */
const csv = z
  .string()
  .default("")
  .transform((s) =>
    s
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean),
  );

/** URL https; trống → giá trị mặc định */
const urlOr = (fallback) =>
  z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : (v?.trim?.() ?? v)),
    z.url({ protocol: /^https$/ }).default(fallback),
  );

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(4000),
    CORS_ORIGINS: csv,
    // Số proxy tin cậy phía trước (Next.js rewrite = 1) → req.ip đúng IP thật, không giả được X-Forwarded-For
    TRUST_PROXY: z.coerce.number().int().nonnegative().default(1),
    // Mã bí mật chung với frontend (Vercel đặt cùng giá trị). Có → chỉ nhận request mang header
    // X-Proxy-Secret khớp (chặn gọi thẳng *.onrender.com để giả X-Forwarded-For né giới hạn). Trống → tắt.
    PROXY_SECRET: z.string().trim().default(""),

    // ----- Email thông báo cho admin (Resend — gửi qua HTTPS, chạy được cả trên Render gói Free) -----
    RESEND_API_KEY: z.string().trim().default(""), // trống → tắt gửi mail (không lỗi)
    MAIL_FROM: z.string().trim().default("Mayqueen Slim <onboarding@resend.dev>"),
    ADMIN_NOTIFY_EMAILS: csv, // người nhận, cách nhau dấu phẩy
    PUBLIC_SITE_URL: z.string().trim().default(""), // link website trong email (nút "Mở trong trang quản trị")
    RATE_LIMIT_WINDOW_MS: z.coerce
      .number()
      .int()
      .positive()
      .default(15 * 60 * 1000),
    RATE_LIMIT_MAX: z.coerce.number().int().positive().default(1000),

    MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
    MONGODB_DB_NAME: z.string().min(1).default("mayqueen"),

    CLOUDINARY_CLOUD_NAME: z.string().default(""),
    CLOUDINARY_API_KEY: z.string().default(""),
    CLOUDINARY_API_SECRET: z.string().default(""),
    CLOUDINARY_FOLDER: z.string().default("mayqueen"),

    // ----- Đăng nhập quản trị -----
    JWT_ACCESS_SECRET: z.string().default(""),
    JWT_REFRESH_SECRET: z.string().default(""),
    JWT_ACCESS_TTL: z.string().default("15m"),
    JWT_REFRESH_TTL: z.string().default("7d"),
    MAX_SESSIONS: z.coerce.number().int().positive().default(10), // 2 tên miền × vài thiết bị
    COOKIE_SECURE: z.enum(["true", "false"]).optional(),
    ADMIN_ID: z.string().trim().default(""),
    ADMIN_PASSWORD: z.string().default(""),
    ADMIN_NAME: z.string().trim().default("Quản trị viên"),

    FREE_SHIP_THRESHOLD: z.coerce.number().int().nonnegative().default(500000),
    SHIPPING_FEE: z.coerce.number().int().nonnegative().default(30000),

    // ----- Cổng thanh toán VNPay (API 2.1.0) — xem HUONG-DAN-VNPAY.md -----
    // Trống TMN_CODE / HASH_SECRET → tắt VNPay (trang thanh toán chỉ còn COD, không lỗi).
    VNPAY_TMN_CODE: z
      .string()
      .trim()
      .regex(/^[0-9A-Za-z]{0,20}$/, "letters/digits only")
      .default(""),
    VNPAY_HASH_SECRET: z.string().trim().default(""),
    // để trống = sandbox (chuỗi rỗng trong .env coi như không đặt)
    VNPAY_PAYMENT_URL: urlOr("https://sandbox.vnpayment.vn/paymentv2/vpcpay.html"),
    VNPAY_API_URL: urlOr("https://sandbox.vnpayment.vn/merchant_webapi/api/transaction"),
    // Tên miền website mà VNPay trả khách về sau khi thanh toán (nhiều tên miền: cách nhau dấu phẩy).
    // Trống → dùng PUBLIC_SITE_URL. Máy dev tự nhận http://localhost:<cổng> nên không cần khai.
    VNPAY_RETURN_ORIGINS: csv,
    // Khách có bao nhiêu phút để hoàn tất thanh toán trên trang VNPay (vnp_ExpireDate)
    VNPAY_EXPIRE_MINUTES: z.coerce.number().int().min(5).max(60).default(15),
    // Đơn VNPay chưa thanh toán sau bấy nhiêu giờ → tự hủy (khách vẫn "Thanh toán lại" được trước thời hạn này)
    VNPAY_UNPAID_CANCEL_HOURS: z.coerce.number().int().min(1).max(720).default(24),
    // IP máy chủ gửi kèm API truy vấn giao dịch (querydr). Chỉ để VNPay ghi log, để mặc định cũng được.
    VNPAY_SERVER_IP: z.string().trim().default("127.0.0.1"),
    // Mở THẲNG màn quét mã QR (vnp_BankCode=VNPAYQR), bỏ màn chọn phương thức của VNPay:
    //  auto (mặc định): bật ở cổng thật, TẮT ở sandbox — sandbox từ chối VNPAYQR (lỗi 76 "Ngân hàng thanh toán không
    //  được hỗ trợ") nên phải đi qua màn chọn mới thanh toán thử được · true: luôn bật · false: luôn tắt
    VNPAY_QR_ONLY: z
      .enum(["auto", "true", "false", ""])
      .default("auto")
      .transform((v) => v || "auto"),

    // ----- Cấu hình CHUNG cho mọi cổng thanh toán online (trống → dùng giá trị VNPAY_* tương ứng ở trên) -----
    PAYMENT_RETURN_ORIGINS: csv,
    PAYMENT_EXPIRE_MINUTES: z.coerce.number().int().min(5).max(60).optional(),
    PAYMENT_UNPAID_CANCEL_HOURS: z.coerce.number().int().min(1).max(720).optional(),

    // ----- Ví MoMo (API v2) — xem HUONG-DAN-THANH-TOAN-ONLINE.md. Trống 3 khóa → MoMo hiện "đang phát triển" -----
    MOMO_PARTNER_CODE: z.string().trim().default(""),
    MOMO_ACCESS_KEY: z.string().trim().default(""),
    MOMO_SECRET_KEY: z.string().trim().default(""),
    // trống = môi trường TEST; production: https://payment.momo.vn
    MOMO_ENDPOINT: urlOr("https://test-payment.momo.vn"),
    // captureWallet: mở trang QR / app MoMo · payWithMethod: trang MoMo cho chọn thêm ATM / thẻ quốc tế
    MOMO_REQUEST_TYPE: z
      .enum(["captureWallet", "payWithMethod", ""])
      .default("captureWallet")
      .transform((v) => v || "captureWallet"),

    // ----- VietQR qua cổng payOS (my.payos.vn) — KHÔNG có môi trường test: chỉ chạy với key thật -----
    PAYOS_CLIENT_ID: z.string().trim().default(""),
    PAYOS_API_KEY: z.string().trim().default(""),
    PAYOS_CHECKSUM_KEY: z.string().trim().default(""),
    PAYOS_ENDPOINT: urlOr("https://api-merchant.payos.vn"),
  })
  .superRefine((e, ctx) => {
    const need = (cond, path, message) =>
      !cond && ctx.addIssue({ code: "custom", path: [path], message });
    // VNPay (mọi môi trường): phải có đủ cả 2 — điền thiếu 1 thì báo ngay lúc khởi động, không im lặng tắt VNPay
    need(
      Boolean(e.VNPAY_TMN_CODE) === Boolean(e.VNPAY_HASH_SECRET),
      "VNPAY_HASH_SECRET",
      "VNPAY_TMN_CODE and VNPAY_HASH_SECRET must be set together",
    );
    const allOrNone = (keys) =>
      need(
        keys.every((k) => e[k]) || keys.every((k) => !e[k]),
        keys.at(-1),
        `${keys.join(", ")} must be set together`,
      );
    allOrNone(["MOMO_PARTNER_CODE", "MOMO_ACCESS_KEY", "MOMO_SECRET_KEY"]);
    allOrNone(["PAYOS_CLIENT_ID", "PAYOS_API_KEY", "PAYOS_CHECKSUM_KEY"]);
    if (e.NODE_ENV !== "production") return;
    need(
      e.JWT_ACCESS_SECRET.length >= 32,
      "JWT_ACCESS_SECRET",
      "must be >= 32 chars in production",
    );
    need(
      e.JWT_REFRESH_SECRET.length >= 32,
      "JWT_REFRESH_SECRET",
      "must be >= 32 chars in production",
    );
    need(
      e.JWT_ACCESS_SECRET !== e.JWT_REFRESH_SECRET,
      "JWT_REFRESH_SECRET",
      "must differ from JWT_ACCESS_SECRET",
    );
    need(e.ADMIN_ID, "ADMIN_ID", "is required in production");
    need(e.ADMIN_PASSWORD.length >= 12, "ADMIN_PASSWORD", "must be >= 12 chars in production");
    // VNPay chỉ gọi IPN / trả khách về địa chỉ https công khai
    for (const origin of [...e.VNPAY_RETURN_ORIGINS, ...e.PAYMENT_RETURN_ORIGINS])
      need(/^https:\/\//.test(origin), "VNPAY_RETURN_ORIGINS", `must be https: ${origin}`);
  });

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const lines = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`);
  console.error(`[env] Invalid environment variables (see be/.env.example):\n${lines.join("\n")}`);
  process.exit(1);
}

const e = parsed.data;

// Dev chưa đặt secret → tạo ngẫu nhiên mỗi lần chạy (khởi động lại = phải đăng nhập lại)
const devSecret = () => randomBytes(48).toString("base64url");

export const env = Object.freeze({
  nodeEnv: e.NODE_ENV,
  isProd: e.NODE_ENV === "production",
  port: e.PORT,
  corsOrigins: e.CORS_ORIGINS,
  trustProxy: e.TRUST_PROXY,
  proxySecret: e.PROXY_SECRET,
  rateLimit: { windowMs: e.RATE_LIMIT_WINDOW_MS, max: e.RATE_LIMIT_MAX },
  mongo: { uri: e.MONGODB_URI, dbName: e.MONGODB_DB_NAME },
  cloudinary: {
    cloudName: e.CLOUDINARY_CLOUD_NAME,
    apiKey: e.CLOUDINARY_API_KEY,
    apiSecret: e.CLOUDINARY_API_SECRET,
    folder: e.CLOUDINARY_FOLDER,
    enabled: Boolean(e.CLOUDINARY_CLOUD_NAME && e.CLOUDINARY_API_KEY && e.CLOUDINARY_API_SECRET),
  },
  jwt: {
    accessSecret: e.JWT_ACCESS_SECRET || devSecret(),
    refreshSecret: e.JWT_REFRESH_SECRET || devSecret(),
    accessTtl: e.JWT_ACCESS_TTL,
    refreshTtl: e.JWT_REFRESH_TTL,
  },
  maxSessions: e.MAX_SESSIONS,
  cookieSecure: e.COOKIE_SECURE ? e.COOKIE_SECURE === "true" : e.NODE_ENV === "production",
  admin: { id: e.ADMIN_ID, password: e.ADMIN_PASSWORD, name: e.ADMIN_NAME },
  order: { freeShipThreshold: e.FREE_SHIP_THRESHOLD, shippingFee: e.SHIPPING_FEE },
  vnpay: {
    tmnCode: e.VNPAY_TMN_CODE,
    hashSecret: e.VNPAY_HASH_SECRET,
    paymentUrl: e.VNPAY_PAYMENT_URL,
    apiUrl: e.VNPAY_API_URL,
    sandbox: /sandbox|vnpaytest/.test(e.VNPAY_PAYMENT_URL),
    returnOrigins: [
      ...new Set(
        (e.PAYMENT_RETURN_ORIGINS.length
          ? e.PAYMENT_RETURN_ORIGINS
          : e.VNPAY_RETURN_ORIGINS.length
            ? e.VNPAY_RETURN_ORIGINS
            : [e.PUBLIC_SITE_URL]
        )
          .map((u) => (u || "").replace(/\/+$/, ""))
          .filter(Boolean),
      ),
    ],
    expireMinutes: e.PAYMENT_EXPIRE_MINUTES ?? e.VNPAY_EXPIRE_MINUTES,
    unpaidCancelHours: e.PAYMENT_UNPAID_CANCEL_HOURS ?? e.VNPAY_UNPAID_CANCEL_HOURS,
    serverIp: e.VNPAY_SERVER_IP,
    qrOnly:
      e.VNPAY_QR_ONLY === "auto"
        ? !/sandbox|vnpaytest/.test(e.VNPAY_PAYMENT_URL)
        : e.VNPAY_QR_ONLY === "true",
    enabled: Boolean(e.VNPAY_TMN_CODE && e.VNPAY_HASH_SECRET),
  },
  momo: {
    partnerCode: e.MOMO_PARTNER_CODE,
    accessKey: e.MOMO_ACCESS_KEY,
    secretKey: e.MOMO_SECRET_KEY,
    endpoint: e.MOMO_ENDPOINT.replace(/[/]+$/, ""),
    requestType: e.MOMO_REQUEST_TYPE,
    sandbox: /test-payment/.test(e.MOMO_ENDPOINT),
    enabled: Boolean(e.MOMO_PARTNER_CODE && e.MOMO_ACCESS_KEY && e.MOMO_SECRET_KEY),
  },
  payos: {
    clientId: e.PAYOS_CLIENT_ID,
    apiKey: e.PAYOS_API_KEY,
    checksumKey: e.PAYOS_CHECKSUM_KEY,
    endpoint: e.PAYOS_ENDPOINT.replace(/[/]+$/, ""),
    sandbox: false, // payOS không có môi trường test
    enabled: Boolean(e.PAYOS_CLIENT_ID && e.PAYOS_API_KEY && e.PAYOS_CHECKSUM_KEY),
  },
  mail: {
    resendKey: e.RESEND_API_KEY,
    from: e.MAIL_FROM,
    to: e.ADMIN_NOTIFY_EMAILS,
    // link trong email: ưu tiên PUBLIC_SITE_URL, không có thì lấy origin đầu tiên của CORS_ORIGINS
    // CHỈ nhận link https công khai: link http / localhost trong email là dấu hiệu spam (Gmail) và người nhận
    // cũng không mở được → khi chạy local tự dùng địa chỉ website thật.
    siteUrl: [e.PUBLIC_SITE_URL, e.CORS_ORIGINS[0], "https://mayqueen-slim.vercel.app"]
      .map((u) => (u || "").replace(/\/+$/, ""))
      .find((u) => /^https:\/\/(?!localhost|127\.)/.test(u)),
    enabled: Boolean(e.RESEND_API_KEY && e.ADMIN_NOTIFY_EMAILS.length),
  },
});
