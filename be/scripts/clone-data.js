/**
 * NHÂN BẢN dữ liệu từ DB production sang DB của bản này (test / staging), kèm COPY ẢNH Cloudinary.
 *
 *   npm run clone-data                      → XEM TRƯỚC (đếm tài liệu + số ảnh, chưa ghi gì)
 *   npm run clone-data -- --yes             → nhân bản thật
 *   npm run clone-data -- --yes --skip=orders,leads   → bỏ qua vài bảng (VD không chép dữ liệu khách thật)
 *   npm run clone-data -- --yes --no-images            → chỉ chép dữ liệu, không copy ảnh
 *
 * Cấu hình (be/.env — KHÔNG commit):
 *   SOURCE_MONGODB_URI=      chuỗi kết nối DB production (NGUỒN, chỉ ĐỌC)
 *   SOURCE_MONGODB_DB_NAME=  tên DB nguồn (mặc định: mayqueen)
 *   MONGODB_URI / MONGODB_DB_NAME            → DB ĐÍCH (của bản này) — bị THAY THẾ các bảng được chép
 *   CLOUDINARY_*                              → tài khoản Cloudinary ĐÍCH (ảnh được copy vào đây)
 *
 * Vì sao phải copy ảnh: dùng chung ảnh với production thì mỗi lần admin bản test sửa / xóa sản phẩm, backend tự
 * dọn ảnh "không còn dùng" (media.service.js) → XÓA ẢNH THẬT của production. Script tải ảnh từ link công khai của
 * production sang Cloudinary đích (không cần key Cloudinary production) rồi đổi mọi link / publicId trong dữ liệu.
 *
 * An toàn:
 * - Nguồn chỉ bị ĐỌC (find / listCollections / indexes). Nguồn trùng đích → dừng ngay.
 * - Không có --yes → chỉ in ra sẽ làm gì.
 * - Ảnh copy xong hết mới ghi DB; ảnh nào lỗi → dừng, DB đích chưa bị đụng.
 * - Không chép phiên đăng nhập (sessions).
 */
import { v2 as cloudinary } from "cloudinary";
import mongoose from "mongoose";
import { env } from "../src/config/env.js";

const args = process.argv.slice(2);
const yes = args.includes("--yes");
const noImages = args.includes("--no-images");
const skip = new Set(
  [
    "sessions",
    ...(args
      .find((a) => a.startsWith("--skip="))
      ?.slice(7)
      .split(",") ?? []),
  ]
    .map((s) => s.trim())
    .filter(Boolean),
);

const SRC_URI = process.env.SOURCE_MONGODB_URI?.trim();
const SRC_DB = process.env.SOURCE_MONGODB_DB_NAME?.trim() || "mayqueen";
const DST_URI = env.mongo.uri;
const DST_DB = env.mongo.dbName;

const hostOf = (uri) => {
  try {
    return new URL(uri.replace(/^mongodb(\+srv)?:/, "http:")).host.toLowerCase();
  } catch {
    return uri;
  }
};
const fail = (msg) => {
  console.error(`\n✗ ${msg}`);
  process.exit(1);
};

if (!SRC_URI) fail("Chưa đặt SOURCE_MONGODB_URI (DB production) trong be/.env");
if (hostOf(SRC_URI) === hostOf(DST_URI) && SRC_DB === DST_DB)
  fail("DB nguồn và DB đích là MỘT — dừng để không ghi đè production.");

const { MongoClient } = mongoose.mongo;
const src = new MongoClient(SRC_URI, {
  serverSelectionTimeoutMS: 15_000,
  readPreference: "secondaryPreferred",
});
const dst = new MongoClient(DST_URI, { serverSelectionTimeoutMS: 15_000 });

// ---------- Ảnh Cloudinary ----------
const CLD_RX = /https:\/\/res\.cloudinary\.com\/([^/\s"'<>)]+)\/image\/upload\/([^\s"'<>)?#]+)/g;

/** Tách URL Cloudinary: { cloud, transforms ("f_auto,q_auto/" hoặc ""), publicId, ext } */
function parseUrl(url) {
  const m = /^https:\/\/res\.cloudinary\.com\/([^/]+)\/image\/upload\/(.+)$/.exec(url);
  if (!m) return null;
  const parts = m[2].split("/");
  const v = parts.findIndex((p) => /^v\d+$/.test(p));
  let transforms = [];
  let rest;
  if (v >= 0) {
    transforms = parts.slice(0, v);
    rest = parts.slice(v + 1);
  } else {
    rest = [...parts];
    while (rest.length > 1 && /^[a-z]{1,3}_/.test(rest[0]) && rest[0].includes("_"))
      transforms.push(rest.shift());
  }
  const last = rest.at(-1);
  const dot = last.lastIndexOf(".");
  const ext = dot > 0 ? last.slice(dot) : "";
  rest[rest.length - 1] = dot > 0 ? last.slice(0, dot) : last;
  return {
    cloud: m[1],
    transforms: transforms.length ? `${transforms.join("/")}/` : "",
    publicId: decodeURIComponent(rest.join("/")),
    ext,
    original: `https://res.cloudinary.com/${m[1]}/image/upload/${rest.join("/")}${ext}`,
  };
}

/** public_id ở đích: thay thư mục gốc (đoạn đầu) bằng CLOUDINARY_FOLDER của bản này */
const targetId = (id) => {
  const parts = id.split("/");
  return parts.length > 1
    ? [env.cloudinary.folder, ...parts.slice(1)].join("/")
    : `${env.cloudinary.folder}/${id}`;
};

/** Duyệt mọi chuỗi trong tài liệu (giữ nguyên ObjectId, Date… của BSON) */
function walk(value, fn) {
  if (typeof value === "string") return fn(value);
  if (Array.isArray(value)) return value.map((v) => walk(v, fn));
  if (value && typeof value === "object" && (value.constructor === Object || !value.constructor)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = walk(v, fn);
    return out;
  }
  return value;
}

async function mapLimit(items, limit, fn) {
  const results = [];
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const idx = i++;
        results[idx] = await fn(items[idx], idx);
      }
    }),
  );
  return results;
}

try {
  await Promise.all([src.connect(), dst.connect()]);
  const sdb = src.db(SRC_DB);
  const ddb = dst.db(DST_DB);

  const names = (await sdb.listCollections({}, { nameOnly: true }).toArray())
    .map((c) => c.name)
    .filter((n) => !n.startsWith("system.") && !skip.has(n))
    .sort();
  if (!names.length)
    fail(`DB nguồn "${SRC_DB}" không có dữ liệu — kiểm tra lại SOURCE_MONGODB_DB_NAME`);

  // Đọc toàn bộ nguồn vào bộ nhớ (website nhỏ: vài nghìn tài liệu)
  const data = {};
  const images = new Map(); // URL gốc (không biến đổi) → thông tin ảnh
  for (const name of names) {
    data[name] = await sdb.collection(name).find({}).toArray();
    for (const doc of data[name])
      walk(doc, (s) => {
        for (const m of s.matchAll(CLD_RX)) {
          const p = parseUrl(m[0]);
          if (p && p.cloud !== env.cloudinary.cloudName) images.set(p.original, p);
        }
        return s;
      });
  }
  const sourceClouds = [...new Set([...images.values()].map((p) => p.cloud))];

  console.log(`NGUỒN: ${hostOf(SRC_URI)} / "${SRC_DB}"  (chỉ đọc)`);
  console.log(`ĐÍCH:  ${hostOf(DST_URI)} / "${DST_DB}"  (các bảng dưới đây sẽ bị THAY THẾ)`);
  for (const n of names) console.log(`  - ${n}: ${data[n].length} tài liệu`);
  if (skip.size) console.log(`Bỏ qua: ${[...skip].join(", ")}`);
  console.log(
    noImages
      ? "Ảnh: KHÔNG copy (--no-images) — dữ liệu vẫn trỏ tới ảnh production, KHÔNG nên sửa / xóa sản phẩm ở bản này"
      : `Ảnh: ${images.size} ảnh từ Cloudinary "${sourceClouds.join(", ") || "-"}" → "${env.cloudinary.cloudName}" thư mục "${env.cloudinary.folder}/"`,
  );

  if (!noImages && images.size) {
    if (!env.cloudinary.enabled) fail("Chưa cấu hình CLOUDINARY_* (tài khoản đích) trong be/.env");
    if (sourceClouds.includes(env.cloudinary.cloudName))
      fail("Cloudinary đích trùng production — hãy dùng tài khoản Cloudinary riêng cho bản test");
  }

  if (!yes) {
    console.log("\nĐây là bản XEM TRƯỚC, chưa thay đổi gì. Thêm --yes để nhân bản thật.");
    process.exit(0);
  }

  // 1) Copy ảnh (xong hết mới đụng DB đích)
  const mapped = new Map(); // `${cloud}|${publicId}` → { id, version }
  if (!noImages && images.size) {
    cloudinary.config({
      cloud_name: env.cloudinary.cloudName,
      api_key: env.cloudinary.apiKey,
      api_secret: env.cloudinary.apiSecret,
      secure: true,
    });
    let done = 0;
    await mapLimit([...images.values()], 4, async (p) => {
      const id = targetId(p.publicId);
      const r = await cloudinary.uploader
        .upload(p.original, { public_id: id, overwrite: true, resource_type: "image" })
        .catch((err) =>
          fail(`Không copy được ảnh ${p.original}: ${err.message ?? err.error?.message}`),
        );
      mapped.set(`${p.cloud}|${p.publicId}`, { id: r.public_id, version: r.version });
      if (++done % 20 === 0 || done === images.size) console.log(`  ảnh ${done}/${images.size}`);
    });
  }

  // 2) Đổi link + publicId trong dữ liệu
  const rewrite = (s) => {
    let out = s.replace(CLD_RX, (url) => {
      const p = parseUrl(url);
      const to = p && mapped.get(`${p.cloud}|${p.publicId}`);
      return to
        ? `https://res.cloudinary.com/${env.cloudinary.cloudName}/image/upload/${p.transforms}v${to.version}/${to.id}${p.ext}`
        : url;
    });
    // trường publicId (chuỗi đúng bằng public_id nguồn)
    for (const p of images.values()) {
      if (out === p.publicId) {
        const to = mapped.get(`${p.cloud}|${p.publicId}`);
        if (to) out = to.id;
        break;
      }
    }
    return out;
  };

  // 3) Ghi DB đích: thay từng bảng, tạo lại index, kiểm tra số lượng
  for (const name of names) {
    const col = ddb.collection(name);
    await col.drop().catch(() => {}); // bảng chưa có → bỏ qua
    const docs = mapped.size ? data[name].map((d) => walk(d, rewrite)) : data[name];
    for (let i = 0; i < docs.length; i += 500)
      await col.insertMany(docs.slice(i, i + 500), { ordered: false });
    const indexes = (await sdb.collection(name).indexes())
      .filter((ix) => ix.name !== "_id_")
      .map(({ v: _v, ns: _ns, ...spec }) => spec);
    if (indexes.length) await col.createIndexes(indexes);
    const n = await col.countDocuments();
    if (n !== docs.length) fail(`${name}: ghi ${n}/${docs.length} tài liệu`);
    console.log(`  ✓ ${name}: ${n}`);
  }
  console.log("\n✓ Nhân bản xong. Khởi động lại backend (npm run dev) để dùng dữ liệu mới.");
} catch (err) {
  fail(err.message);
} finally {
  await Promise.allSettled([src.close(), dst.close()]);
}
