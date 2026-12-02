# Hướng dẫn bật thanh toán ví MoMo và VietQR

Website có 3 cổng thanh toán online chạy **cùng một luồng**: chọn cổng → sang trang của cổng → trả tiền → quay về
`/thanh-toan/<vnpay|momo|vietqr>` xem kết quả. **Đơn hàng chỉ được tạo khi tiền đã về** (cổng báo qua IPN / webhook,
hoặc hệ thống tự hỏi lại cổng mỗi 5 phút). Nếu chưa trả xong, giỏ hàng vẫn còn nguyên.

| Cổng           | Môi trường test                        | Chưa điền key                                                                 |
| -------------- | -------------------------------------- | ----------------------------------------------------------------------------- |
| VNPay          | Có (sandbox), xem `HUONG-DAN-VNPAY.md` | Hiện "Sắp ra mắt"                                                             |
| Ví MoMo        | **Có**, dùng key test công khai        | Hiện "Sắp ra mắt"                                                             |
| VietQR (payOS) | **Không có**, chỉ chạy với key thật    | Hiện "Sắp ra mắt" (khách bấm vào sẽ thấy thông báo tính năng đang hoàn thiện) |

Key chỉ khai ở **backend** (`be/.env` trên máy, hoặc mục Environment trên Render). Không đưa key lên Vercel / frontend.
Mỗi cổng cần **đủ cả 3 key**. Thiếu 1 key thì backend báo lỗi lúc khởi động, để trống cả 3 thì cổng đó tắt.

---

## 1. Ví MoMo

### 1.1. Thử ngay bằng key test công khai

MoMo công bố sẵn một bộ key test cho mọi nhà phát triển, không cần đăng ký:

```env
MOMO_PARTNER_CODE=MOMO
MOMO_ACCESS_KEY=F8BBA842ECF85
MOMO_SECRET_KEY=K951B6PE1waDMi640xX08PD3vg6EkVlz
MOMO_ENDPOINT=                 # trống = https://test-payment.momo.vn (môi trường test)
MOMO_REQUEST_TYPE=captureWallet
```

Khởi động lại backend. Khung thông tin lúc khởi động phải có dòng `MoMo  test  partner MOMO`.

> Bộ key công khai này nhiều người dùng chung, nên MoMo vẫn gọi IPN về đúng website của bạn (IPN URL được gửi
> kèm từng giao dịch). Tuy vậy, chỉ nên dùng để thử. Khi cần key test riêng, làm theo mục 1.2.

### 1.2. Key test riêng (khuyến nghị trước khi chạy thật)

1. Đăng ký tài khoản doanh nghiệp: **https://business.momo.vn** → _Đăng ký_. Hộ kinh doanh cá nhân cũng đăng ký được.
2. Đăng nhập → **Cài đặt → Thông tin tích hợp** → tab **Môi trường test** → lấy `Partner Code`, `Access Key`,
   `Secret Key` rồi điền vào 3 biến ở trên.
3. Cài **app MoMo bản test** để quét mã: tải theo đường dẫn trong trang tài liệu
   **https://developers.momo.vn** → _Thử nghiệm_ (app test có ví riêng, không trừ tiền thật).

### 1.3. Thử thanh toán MoMo (môi trường test)

1. Vào website → thêm sản phẩm → **Đặt hàng** → chọn **Thanh toán qua ví MoMo** → **Thanh toán qua MoMo**.
2. Trang MoMo test hiện mã QR. Có 2 cách trả:
   - Quét bằng **app MoMo bản test** (mục 1.2), hoặc
   - Chọn thanh toán bằng thẻ ATM test trên trang (nếu dùng `MOMO_REQUEST_TYPE=payWithMethod`). Thông tin thẻ test
     nằm ở trang _Thử nghiệm_ trên developers.momo.vn.
3. Trả xong, MoMo đưa bạn về `/thanh-toan/momo` → hiện **Đã thanh toán** → đơn xuất hiện trong Admin → Đơn hàng.
4. Thử thêm: bấm **Hủy** trên trang MoMo → về trang kết quả "Chưa thanh toán", giỏ hàng còn nguyên, có nút thử lại.

> **Lưu ý về mạng:** máy chủ test của MoMo có thể chặn một số dải IP (khi mình kiểm tra từ máy build, MoMo trả
> `403 Forbidden`). Nếu bấm thanh toán mà báo "Chưa kết nối được cổng MoMo…", hãy thử từ backend đã deploy trên Render
> hoặc từ mạng khác. Nếu vẫn lỗi, liên hệ bộ phận hỗ trợ tích hợp của MoMo (qua business.momo.vn) và gửi kèm IP của server.

> **IPN** phải là địa chỉ **https công khai** nên trên máy dev (`localhost`) MoMo không gọi về được. Không sao:
> khi bạn quay về trang kết quả, hệ thống tự hỏi lại MoMo, và tác vụ chạy nền mỗi 5 phút cũng tự cập nhật.

### 1.4. Chạy thật

Sau khi MoMo duyệt hồ sơ và ký hợp đồng, trên business.momo.vn chọn tab **Môi trường production** để lấy bộ key
thật, rồi đổi:

```env
MOMO_PARTNER_CODE=<partner code thật>
MOMO_ACCESS_KEY=<access key thật>
MOMO_SECRET_KEY=<secret key thật>
MOMO_ENDPOINT=https://payment.momo.vn
```

Khung khởi động phải hiện `MoMo  LIVE`. Nên trả thử 1 đơn nhỏ (≥ 1.000₫) rồi hoàn tiền trên trang quản trị MoMo.

---

## 2. VietQR qua payOS

Khách quét mã VietQR bằng **app ngân hàng bất kỳ**. Tiền chuyển **thẳng vào tài khoản ngân hàng của bạn**, và payOS
báo về website ngay khi tiền vào nên đơn được xác nhận tự động, admin không phải đối chiếu sao kê.

**payOS không có môi trường test.** Khi chưa điền key, ô VietQR hiện "Sắp ra mắt". Có key thật là chạy thật ngay.
Cách thử an toàn là đặt một đơn giá trị nhỏ rồi tự chuyển khoản (tiền vào chính tài khoản của bạn).

### 2.1. Đăng ký và lấy key

1. Đăng ký tại **https://my.payos.vn** (miễn phí). Xác thực **tổ chức / hộ kinh doanh** hoặc **cá nhân** theo hướng dẫn eKYC.
2. **Liên kết tài khoản ngân hàng** nhận tiền. payOS hỗ trợ nhiều ngân hàng, xem danh sách trong trang.
3. Vào **Kênh thanh toán → Tạo kênh thanh toán** → chọn tài khoản ngân hàng vừa liên kết.
4. Mở kênh vừa tạo → lấy 3 giá trị **Client ID**, **Api Key**, **Checksum Key**.
5. Trong kênh, mục **Webhook URL**, điền:

   ```
   https://mayqueen-vnpay.vercel.app/api/v1/payments/vietqr/ipn
   ```

   rồi bấm **Lưu / Kiểm tra**. payOS gửi một webhook mẫu, website trả về thành công là được.
   (Đổi tên miền nếu website chạy ở tên miền khác. Webhook phải là https công khai, không dùng localhost.)

### 2.2. Điền key

```env
PAYOS_CLIENT_ID=<Client ID>
PAYOS_API_KEY=<Api Key>
PAYOS_CHECKSUM_KEY=<Checksum Key>
```

Khởi động lại backend. Khung khởi động phải hiện `VietQR  LIVE (payOS)`.

### 2.3. Thử thanh toán

1. Đặt 1 đơn nhỏ → chọn **Chuyển khoản qua VietQR** → **Thanh toán bằng VietQR**.
2. Trang payOS hiện mã VietQR đã điền sẵn số tiền và nội dung. Quét bằng app ngân hàng rồi chuyển.
3. Vài giây sau trang payOS tự chuyển về `/thanh-toan/vietqr` → **Đã thanh toán**. Đơn xuất hiện trong Admin.
4. Thử hủy: bấm **Hủy** trên trang payOS → về trang kết quả "Chưa thanh toán", giỏ hàng còn nguyên.

> **Hoàn tiền VietQR:** payOS chỉ nhận tiền, không có nút hoàn tiền tự động. Khi cần hoàn, shop chuyển khoản trả
> lại khách từ tài khoản ngân hàng (chính sách trên website đã ghi rõ điều này).

---

## 3. Khai trên server (Render)

Thêm vào **Render → Service backend → Environment**, cùng nhóm với các biến `VNPAY_*`:

| Biến                 | Test MoMo                          | Chạy thật                 |
| -------------------- | ---------------------------------- | ------------------------- |
| `MOMO_PARTNER_CODE`  | `MOMO`                             | partner code thật         |
| `MOMO_ACCESS_KEY`    | `F8BBA842ECF85`                    | access key thật           |
| `MOMO_SECRET_KEY`    | `K951B6PE1waDMi640xX08PD3vg6EkVlz` | secret key thật           |
| `MOMO_ENDPOINT`      | (bỏ trống)                         | `https://payment.momo.vn` |
| `PAYOS_CLIENT_ID`    | (bỏ trống = "Sắp ra mắt")          | Client ID                 |
| `PAYOS_API_KEY`      | (bỏ trống)                         | Api Key                   |
| `PAYOS_CHECKSUM_KEY` | (bỏ trống)                         | Checksum Key              |

Vercel (frontend) **không cần thêm biến nào**. Lưu xong, Render tự deploy lại.

---

## 4. Thời hạn, đối soát và lỗi thường gặp

- **Thời hạn link:** VNPay và VietQR 15 phút (`PAYMENT_EXPIRE_MINUTES`). MoMo giữ link khoảng 100 phút theo quy định
  của MoMo. Hết hạn chưa trả thì khách bấm thử lại để lấy link mới, mã đơn giữ nguyên.
- **Tự đối soát:** mỗi 5 phút backend hỏi lại cổng các giao dịch còn đang chờ. Mất IPN thì đơn vẫn được tạo.
- **Trả trùng tiền** (khách trả 2 lần cho cùng 1 đơn): hệ thống ghi chú vào đơn và gửi email cảnh báo để shop hoàn lại.
- **"Chưa kết nối được cổng …"**: backend không gọi được cổng (mạng, key sai, IP bị chặn). Xem log trên Render
  (`momo.create_failed` / `vietqr.create_failed`). Khách vẫn đổi sang cổng khác hoặc COD được.
- **Cổng báo sai chữ ký / IPN bị từ chối**: kiểm tra lại Secret Key / Checksum Key, đặc biệt là khoảng trắng thừa khi dán.
