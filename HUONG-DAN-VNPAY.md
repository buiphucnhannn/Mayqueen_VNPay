# Hướng dẫn tích hợp cổng thanh toán VNPay

Website nhận 2 hình thức: **COD** và **thanh toán online qua VNPay** (VNPAY-QR, thẻ ATM nội địa, Visa / Mastercard / JCB).
Trạng thái tiền được VNPay xác nhận **tự động**. Không còn bước "khách bấm đã chuyển khoản → admin đối chiếu sao kê".

---

## 1. Đăng ký tài khoản SANDBOX (môi trường thử, miễn phí)

1. Mở trang đăng ký: **https://sandbox.vnpayment.vn/devreg/** (trang này chuyển tiếp sang `pay.vnpaytest.vn/dev-registration`).
2. Điền form:
   | Ô                         | Điền                                                                                                                    |
   | ------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
   | Tên Website / Thương hiệu | `Mayqueen Slim Test`                                                                                                    |
   | Địa chỉ Website           | Tên miền bản test, VD `https://mayqueen-test.vercel.app` (chưa có thì điền tạm tên miền bất kỳ)                         |
   | Email đăng ký             | Email bạn đọc được — key sẽ gửi về đây                                                                                  |
   | **IPN URL**               | `https://<tên miền website>/api/v1/payments/vnpay/ipn`, VD `https://mayqueen-test.vercel.app/api/v1/payments/vnpay/ipn` |
3. Bấm **Đăng ký** → VNPay gửi email gồm:
   - **Terminal ID / Mã website** (`vnp_TmnCode`, 8 ký tự)
   - **Secret Key / Chuỗi bí mật** (`vnp_HashSecret`)
   - Tài khoản đăng nhập trang quản trị merchant sandbox (xem lịch sử giao dịch, thử hoàn tiền)

> IPN URL phải là địa chỉ **https công khai**: VNPay không gọi được `localhost`. Muốn đổi IPN URL sau khi đăng ký,
> hãy đăng ký lại bằng email khác hoặc liên hệ bộ phận hỗ trợ tích hợp của VNPay.

## 2. Điền key vào backend

Mở `be/.env` (các dòng trống đã có sẵn ở cuối file):

```env
VNPAY_TMN_CODE=XXXXXXXX          # Terminal ID trong email
VNPAY_HASH_SECRET=XXXXXXXXXXXXXX # Secret Key trong email — KHÔNG commit, KHÔNG đưa lên frontend
VNPAY_PAYMENT_URL=               # trống = sandbox
VNPAY_API_URL=                   # trống = sandbox
VNPAY_RETURN_ORIGINS=            # trống = PUBLIC_SITE_URL; máy dev localhost tự nhận
```

Khởi động lại backend (`npm run dev` trong `be/`). Khung thông tin lúc khởi động phải hiện `VNPay  sandbox  tmn XXXXXXXX`.

Trên server (Render / cPanel…) khai **cùng các biến này** trong phần Environment, và đặt
`VNPAY_RETURN_ORIGINS=https://<tên miền website>` (nhiều tên miền: cách nhau dấu phẩy, VD `https://mayqueenslim.com,https://mayqueen.vn`).
Frontend **không cần** biến VNPay nào.

## 3. Thử thanh toán (sandbox)

1. Thêm sản phẩm vào giỏ → **Đặt hàng** → chọn **Thanh toán online qua VNPay** → tick đồng ý → **Thanh toán qua VNPay**.
2. Trên trang VNPay chọn **Thẻ nội địa và tài khoản ngân hàng** → ngân hàng **NCB**, nhập thẻ test:

   | Trường hợp         | Số thẻ                | Tên chủ thẻ  | Ngày phát hành | OTP      |
   | ------------------ | --------------------- | ------------ | -------------- | -------- |
   | Thành công         | `9704198526191432198` | NGUYEN VAN A | 07/15          | `123456` |
   | Không đủ số dư     | `9704195798459170488` | NGUYEN VAN A | 07/15          | `123456` |
   | Thẻ chưa kích hoạt | `9704192181368742`    | NGUYEN VAN A | 07/15          | `123456` |
   | Thẻ bị khóa        | `9704193370791314`    | NGUYEN VAN A | 07/15          | `123456` |

   Thẻ quốc tế test (CVC `123`, tên NGUYEN VAN A, hạn 12/26): VISA `4456530000001005`, MasterCard `5200000000001005`, JCB `3337000000000008`.
   Danh sách đầy đủ: https://sandbox.vnpayment.vn/apis/vnpay-demo/

3. Kiểm tra lần lượt:
   - **Thành công** → về trang "Thanh toán thành công", admin nhận email "Đơn hàng mới … (đã thanh toán VNPay)", trang quản trị hiện **Đã thanh toán** + mã giao dịch VNPay.
   - **Bấm "Hủy thanh toán"** trên VNPay → trang "Thanh toán chưa thành công" + nút **Thanh toán lại qua VNPay**.
   - **Đóng tab giữa chừng** → vào _Tra cứu đơn hàng_ (mã đơn + SĐT) → nút **Thanh toán lại**. Sau 15 phút đơn chuyển "Hết hạn thanh toán", sau 24 giờ tự hủy.

### Chạy trên máy dev (localhost)

VNPay không gọi được IPN về `localhost`, nhưng **vẫn chạy đúng**: khi khách quay lại trang kết quả, backend gọi API
**truy vấn giao dịch (querydr)** của VNPay để lấy kết quả chính thức. Job đối soát 5 phút/lần cũng chốt các giao dịch còn treo.
Muốn thử chính IPN ở máy dev: mở tunnel https (VD `cloudflared tunnel --url http://localhost:3000`) và khai IPN URL theo tunnel đó.

## 4. Cách hệ thống xử lý (để hiểu / kiểm tra)

| Bước                | Chi tiết                                                                                                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Đặt hàng            | Tạo **phiên thanh toán** (giỏ hàng đã chốt + mã đơn giữ sẵn + link VNPay ký HMAC-SHA512, hạn 15 phút) — **chưa có đơn hàng**. Đơn VNPay **miễn phí vận chuyển**.          |
| IPN (nguồn chính)   | `GET /api/v1/payments/vnpay/ipn`: kiểm chữ ký → tìm phiên → so số tiền → trả tiền thành công thì **tạo đơn hàng** (đúng 1 lần) + email admin.                             |
| Return URL          | `/thanh-toan/vnpay` (EN: `/en/checkout/vnpay`): backend kiểm chữ ký, hỏi lại VNPay nếu đơn còn chờ, rồi hiện kết quả.                                                     |
| Đối soát tự động    | Mỗi 5 phút: phiên có link hết hạn mà còn chờ → querydr; VNPay không trả lời được thì chốt "hết hạn" sau 30 phút. Phiên bỏ dở tự xóa sau 7 ngày.                           |
| Thanh toán lại      | Giỏ hàng được giữ (localStorage); bấm thanh toán lại trong `VNPAY_UNPAID_CANCEL_HOURS` giờ → cùng phiên, mã giao dịch mới `<mã đơn><2 số>`. Link cũ còn hạn thì dùng lại. |
| Trường hợp đặc biệt | Khách trả 2 lần → ghi nhật ký đơn + **email cảnh báo admin để hoàn tiền**. Tiền về muộn (sau khi phiên hết hạn) → vẫn tạo đơn bình thường.                                |
| Trang quản trị      | Chỉ thấy đơn **đã thanh toán** (+ COD). Xem số tiền, lúc thanh toán, mã giao dịch VNPay. Không ai bấm tay "đã thanh toán" được.                                           |

**Múi giờ**: VNPay bắt buộc `vnp_CreateDate` / `vnp_ExpireDate` / `vnp_PayDate` theo **giờ Việt Nam (GMT+7)**, trong khi server
Render / Vercel chạy UTC. Toàn bộ chuyển đổi đi qua `be/src/utils/time.js` (cộng cố định 7 giờ, Việt Nam không có giờ mùa hè),
**không phụ thuộc múi giờ máy chủ**. Không cần, và không nên, đặt biến `TZ` cho server. DB luôn lưu thời điểm UTC; mọi màn hình hiển thị
theo `Asia/Ho_Chi_Minh`.

## 5. Lỗi thường gặp

| Hiện tượng                                            | Nguyên nhân / cách xử lý                                                                                                                     |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Trang VNPay báo **sai chữ ký** (code 70)              | `VNPAY_HASH_SECRET` sai / thừa khoảng trắng, hoặc TMN và Secret không cùng 1 bộ. Copy lại từ email.                                          |
| Trang VNPay báo **hết thời gian chờ** ngay khi mở     | Đồng hồ server lệch giờ thật (không phải múi giờ). Kiểm tra NTP của server.                                                                  |
| Khách báo đã trả tiền nhưng admin không thấy đơn      | IPN không tới (sai IPN URL) **và** khách đóng tab trước khi về trang kết quả. Xem log `vnpay.*`, tra mã giao dịch trên trang quản trị VNPay. |
| Checkout báo "Thanh toán online tạm thời chưa hỗ trợ" | Chưa điền `VNPAY_TMN_CODE` / `VNPAY_HASH_SECRET` trên backend.                                                                               |
| Backend không khởi động: `must be set together`       | Mới điền 1 trong 2 biến TMN / Secret.                                                                                                        |

Log để lọc: `vnpay.paid`, `vnpay.amount_mismatch`, `vnpay.duplicate_payment`, `vnpay.querydr_error`, `payment.vnpay_ipn`, `order.auto_cancel`.

## 6. Lên PRODUCTION (khi ký hợp đồng với VNPay)

1. Ký hợp đồng merchant với VNPay → nhận bộ **TMN Code + Hash Secret production** và địa chỉ cổng production.
2. Gửi VNPay IPN URL production: `https://<tên miền chính>/api/v1/payments/vnpay/ipn`.
3. Trên server production đặt:
   ```env
   VNPAY_TMN_CODE=<production>
   VNPAY_HASH_SECRET=<production>
   VNPAY_PAYMENT_URL=https://pay.vnpay.vn/vpcpay.html
   VNPAY_API_URL=https://merchant.vnpay.vn/merchant_webapi/api/transaction
   VNPAY_RETURN_ORIGINS=https://mayqueenslim.com,https://mayqueen.vn
   ```
   (Dùng đúng địa chỉ VNPay ghi trong tài liệu bàn giao nếu khác.)
4. Khởi động lại → banner phải hiện `vnpay live`. Thử 1 giao dịch thật giá trị nhỏ rồi hoàn tiền trên trang quản trị merchant.

## 7. Nhân bản dữ liệu production sang bản test

Bản test dùng **DB và Cloudinary riêng**. Lý do: dùng chung Cloudinary thì mỗi lần admin bản test sửa / xóa sản phẩm, backend
tự dọn ảnh "không còn dùng" và sẽ **xóa ảnh thật của production**.

1. Trong `be/.env`: `MONGODB_URI` / `MONGODB_DB_NAME` / `CLOUDINARY_*` trỏ tới **DB + Cloudinary mới của bản test**;
   dán chuỗi kết nối DB production vào `SOURCE_MONGODB_URI` (DB nguồn chỉ bị **đọc**).
2. Xem trước: `cd be && npm run clone-data` (đếm tài liệu + số ảnh, chưa ghi gì).
3. Chạy thật: `npm run clone-data -- --yes`. Script copy ảnh sang Cloudinary mới, đổi mọi link / publicId trong dữ liệu, rồi thay các bảng của DB test.
   - Không muốn chép dữ liệu khách thật (đơn hàng, yêu cầu tư vấn): thêm `--skip=orders,leads`.
4. Xong có thể xóa `SOURCE_MONGODB_URI` khỏi `.env`.
