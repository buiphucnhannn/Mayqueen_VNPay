# Hướng dẫn đăng ký cổng thanh toán THẬT cho doanh nghiệp: VNPay · MoMo · VietQR (payOS)

Tài liệu này hướng dẫn **đăng ký tài khoản merchant chạy thật** (nhận tiền thật của khách) cho 3 cổng mà website đã
tích hợp sẵn. Code không cần sửa. Đăng ký xong, bạn chỉ điền key vào Render (mục 6) là cổng chạy thật.

> **Lưu ý về độ chính xác:** hồ sơ và biểu phí của các cổng thay đổi theo thời gian, và có thể khác nhau tùy chuyên
> viên phụ trách. Danh sách dưới đây tổng hợp từ trang chính thức và hướng dẫn công khai (xem mục Nguồn). Trước khi
> nộp, hãy **xác nhận lại với chuyên viên của từng cổng**.

|                       | VNPay                                        | MoMo                                         | VietQR (payOS)                                  |
| --------------------- | -------------------------------------------- | -------------------------------------------- | ----------------------------------------------- |
| Hình thức             | Ký hợp đồng với VNPay                        | Đăng ký online + MoMo thẩm định              | Đăng ký online, tự xác thực                     |
| Có môi trường test    | Có (sandbox)                                 | Có                                           | **Không**, chạy thật luôn                       |
| Tiền về               | Tài khoản doanh nghiệp, theo chu kỳ đối soát | Tài khoản doanh nghiệp, theo chu kỳ đối soát | **Thẳng vào tài khoản ngân hàng**, ngay lập tức |
| Phí                   | Chiết khấu % theo hợp đồng                   | Chiết khấu % theo hợp đồng                   | Có gói miễn phí (tùy ngân hàng liên kết)        |
| Thời gian (ước lượng) | Vài ngày → vài tuần                          | Vài ngày → vài tuần                          | Trong ngày                                      |
| Nên làm               | Thứ 2                                        | Thứ 3                                        | **Làm trước**, nhanh và rẻ nhất                 |

---

## 1. Chuẩn bị chung (cả 3 cổng đều cần)

Chuẩn bị đủ những thứ này **trước khi** đăng ký, vì cổng nào cũng kiểm tra. Thiếu một mục là hồ sơ dễ bị trả về.

### 1.1. Giấy tờ pháp lý

- [ ] **Giấy chứng nhận đăng ký doanh nghiệp** (GPKD): bản scan màu rõ nét. VNPay thường yêu cầu **bản sao công chứng**.
- [ ] **Mã số thuế** của doanh nghiệp (thường trùng số GPKD).
- [ ] **CCCD 2 mặt của người đại diện pháp luật** (bản scan / ảnh chụp rõ, còn hạn).
- [ ] **Giấy ủy quyền** (có ký tên, đóng dấu), nếu người đi đăng ký **không phải** người đại diện pháp luật. Kèm CCCD của người được ủy quyền.
- [ ] **Con dấu doanh nghiệp** và **chữ ký số** (USB token): dùng để ký hợp đồng điện tử với VNPay / MoMo.
- [ ] **Mẫu 08/ĐK-TCT** (mẫu đăng ký tài khoản ngân hàng với cơ quan thuế): VNPay có yêu cầu. Nên nộp mẫu này cho Chi cục Thuế trước, để tài khoản ngân hàng đã được khai báo.

### 1.2. Tài khoản ngân hàng nhận tiền

- [ ] **Tài khoản ngân hàng đứng tên DOANH NGHIỆP** (không dùng tài khoản cá nhân). Tên tài khoản phải **trùng khớp tuyệt đối** với tên trên GPKD / cơ quan thuế. Lệch một chữ (ví dụ "CTY" và "CÔNG TY") là payOS không xác thực được.
- [ ] Nếu dùng VietQR (payOS) miễn phí: nên mở tài khoản ở ngân hàng có gói miễn phí trên payOS (xem mục 4.1). Kiểm tra lại trên my.payos.vn, vì danh sách thay đổi.
- [ ] Đăng ký **Internet Banking doanh nghiệp** cho tài khoản đó (payOS cần chuyển khoản xác thực, và nên có để đối soát).

### 1.3. Website: cổng nào cũng thẩm định website

Các cổng sẽ mở website ra kiểm tra trước khi duyệt. Website Mayqueen **đã có sẵn** hầu hết các mục; bạn chỉ cần soát lại thông tin cho đúng với doanh nghiệp:

- [ ] **Tên miền riêng có HTTPS**, ví dụ `mayqueenslim.com`. Tên miền miễn phí kiểu `mayqueen-vnpay.vercel.app` **thường không được duyệt** cho môi trường thật. Hãy gắn tên miền riêng vào Vercel trước.
- [ ] **Thông báo website thương mại điện tử bán hàng với Bộ Công Thương** tại **online.gov.vn**. Website bán hàng của doanh nghiệp bắt buộc phải thông báo (theo Nghị định 52/2013/NĐ-CP, sửa đổi bởi Nghị định 85/2021/NĐ-CP), và nhiều cổng yêu cầu điều này. Xong thì gắn logo "Đã thông báo Bộ Công Thương" ở chân trang. Thường mất vài ngày đến 1–2 tuần, nên **làm sớm nhất**.
- [ ] Chân trang có đủ: **tên doanh nghiệp, mã số thuế, địa chỉ, số điện thoại, email**, khớp với GPKD.
- [ ] Có đủ các trang chính sách: **Bảo mật**, **Đổi trả – hoàn tiền**, **Vận chuyển**, **Thanh toán**. Đã có sẵn trong mục Chính sách, chỉ cần soát nội dung.
- [ ] Sản phẩm có **giá, mô tả, ảnh** rõ ràng. Luồng đặt hàng chạy được (cổng sẽ đặt thử).
- [ ] Ngành hàng **thực phẩm bảo vệ sức khỏe**: chuẩn bị sẵn **giấy tiếp nhận đăng ký bản công bố sản phẩm** và giấy xác nhận nội dung quảng cáo (nếu có). Cổng có thể hỏi với ngành hàng nhạy cảm.

### 1.4. Thông tin kỹ thuật (điền khi đăng ký / khai trong trang quản trị)

| Mục                        | Giá trị (thay `<tên-miền>` bằng tên miền thật)                                                                         |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Website                    | `https://<tên-miền>`                                                                                                   |
| IPN URL VNPay              | `https://<tên-miền>/api/v1/payments/vnpay/ipn`                                                                         |
| IPN URL MoMo               | Tự gửi kèm mỗi giao dịch, **không cần khai**. Nếu form bắt điền thì dùng `https://<tên-miền>/api/v1/payments/momo/ipn` |
| Webhook payOS              | `https://<tên-miền>/api/v1/payments/vietqr/ipn`                                                                        |
| Trang kết quả (Return URL) | Website tự gửi kèm. Nếu form hỏi: `https://<tên-miền>/thanh-toan/<vnpay \| momo \| vietqr>`                            |
| Logo                       | File PNG vuông, nền trong, khoảng 512×512 (MoMo có nơi yêu cầu bản 100×100)                                            |
| Email kỹ thuật             | Email bạn đọc thường xuyên: key, thông báo đối soát, cảnh báo sẽ gửi về đây                                            |

---

## 2. VNPay (thẻ ATM, Visa / Master, VNPAY-QR)

### 2.1. Hồ sơ riêng

Ngoài mục 1, VNPay thường yêu cầu:

- Bản sao **công chứng** GPKD.
- **Mẫu 08/ĐK-TCT** (bản scan).
- Phiếu / form **đăng ký dịch vụ** theo mẫu của VNPay (chuyên viên gửi).
- **Hợp đồng dịch vụ cổng thanh toán**, ký giữa doanh nghiệp và VNPay (ký số hoặc ký tay + đóng dấu).

### 2.2. Các bước

1. **Liên hệ VNPay:** vào **vnpay.vn** hoặc **vnpayment.vnpay.vn**, chọn _Đăng ký / Liên hệ hợp tác_, hoặc gọi tổng đài **1900 55 55 77**. Nói rõ: _"Đăng ký cổng thanh toán VNPAY cho website thương mại điện tử (tích hợp API, đã tích hợp xong với môi trường sandbox)"_.
2. **Gửi hồ sơ** (mục 1 + 2.1) cho chuyên viên. Hỏi rõ **mức phí %** cho từng loại (QR, ATM nội địa, thẻ quốc tế) và **chu kỳ đối soát / chuyển tiền** (T+1, T+2…).
3. **VNPay thẩm định** hồ sơ và website.
4. **Ký hợp đồng.**
5. **Kiểm thử nghiệm thu (UAT):** VNPay thường yêu cầu chạy thử một số kịch bản trên sandbox (thanh toán thành công, khách hủy, sai chữ ký, IPN gửi lại…). Website đã xử lý đủ các kịch bản này; xem `HUONG-DAN-VNPAY.md` để chạy thử trên sandbox và chụp màn hình gửi VNPay.
6. **Nhận thông tin chạy thật** qua email: **Terminal ID** (`vnp_TmnCode`), **Secret Key** (`vnp_HashSecret`), và tài khoản đăng nhập **trang quản trị merchant** (xem giao dịch, đối soát, **hoàn tiền**).
7. **Khai IPN URL** chạy thật với VNPay: `https://<tên-miền>/api/v1/payments/vnpay/ipn`.

### 2.3. Câu nên hỏi chuyên viên

- Phí % từng phương thức, có phí khởi tạo / duy trì không? (các nguồn công khai ghi khác nhau, nên hỏi để có **báo giá bằng văn bản**)
- Tiền về tài khoản sau bao lâu? Đối soát xem ở đâu?
- Hoàn tiền làm thế nào, mất phí không?
- Cổng có hỗ trợ mở thẳng màn hình QR (VNPAYQR) không? Website đang bật sẵn chế độ này cho môi trường thật (`VNPAY_QR_ONLY=auto`).

---

## 3. MoMo (ví MoMo, kèm ATM / thẻ quốc tế nếu dùng `payWithMethod`)

### 3.1. Hồ sơ riêng

Ngoài mục 1, MoMo thường yêu cầu:

- GPKD (ảnh rõ, một số nơi yêu cầu bản công chứng), **CCCD người đại diện**, **giấy ủy quyền** (nếu có).
- **Tài khoản ngân hàng doanh nghiệp** để nhận tiền.
- **Logo** (có nguồn ghi kích thước 100×100 px).
- Website đã **thông báo Bộ Công Thương**, thông tin khớp mã số thuế (một số hướng dẫn ghi đây là điều kiện).

### 3.2. Các bước

1. Vào **business.momo.vn**, chọn **Đăng ký**, tạo tài khoản **M4B (MoMo for Business)** bằng email và số điện thoại.
2. Điền **thông tin tài khoản**, **thông tin pháp lý – kinh doanh**, tải giấy tờ lên.
3. **MoMo thẩm định** hồ sơ và website, rồi gửi **hợp đồng** để ký (thường là ký điện tử).
4. **Lấy key môi trường TEST** trong M4B: **Trung tâm thanh toán → Tích hợp thanh toán → Thông tin tích hợp**, tab Test. Dùng key **của riêng bạn** để test, thay cho bộ key công khai `MOMO / F8BBA842ECF85` (bộ này đang bị máy chủ test trả 403).
5. **Kiểm thử nghiệm thu (UAT)** trên môi trường test theo yêu cầu của MoMo.
6. MoMo **kích hoạt môi trường thật**. Lấy **Partner Code / Access Key / Secret Key** ở tab **Production** cùng chỗ đó.

### 3.3. Câu nên hỏi chuyên viên

- Phí % và chu kỳ chuyển tiền.
- **Môi trường test trả `403 Forbidden`** khi gọi `/v2/gateway/api/create`: có cần đăng ký IP máy chủ không? Gửi kèm IP ra ngoài của Render (Render → service backend → **Connect → Outbound**).
- Có cần bật thêm thẻ ATM / thẻ quốc tế (dùng `MOMO_REQUEST_TYPE=payWithMethod`) không, phí bao nhiêu?
- Hoàn tiền làm trên M4B thế nào?

---

## 4. VietQR qua payOS (chuyển khoản ngân hàng, xác nhận tự động)

payOS **không phải ký hợp đồng**; doanh nghiệp tự đăng ký và xác thực online. Tiền **về thẳng tài khoản ngân hàng** của doanh nghiệp, payOS chỉ báo cho website biết là tiền đã về.

### 4.1. Chuẩn bị riêng

- **Mã số thuế** doanh nghiệp.
- **Tài khoản ngân hàng đứng tên doanh nghiệp**, tên **trùng khớp** tên trên cơ quan thuế.
- Nên chọn ngân hàng có **gói giao dịch miễn phí** trên payOS. Theo trang payOS, có gói miễn phí với **KienlongBank** (gói KLB-1000, hết lượt thì đăng ký tiếp gói mới) và **BIDV** (gói BIDV-1K: 1.000 giao dịch / năm). Một số ngân hàng (BIDV, OCB, Shinhan, ACB…) cần doanh nghiệp **ký thêm thủ tục với ngân hàng** để dùng tài khoản định danh trên payOS. Xem lại mục _Gói dịch vụ_ trên my.payos.vn trước khi chọn.

### 4.2. Các bước

1. Vào **my.payos.vn**, chọn **Đăng ký**, xác thực email.
2. **Xác thực tổ chức:** chọn loại **Doanh nghiệp** (đừng chọn Cá nhân / Hộ kinh doanh), nhập **mã số thuế**, rồi **chuyển khoản xác thực** đúng số tiền và nội dung payOS yêu cầu, **từ chính tài khoản doanh nghiệp**.
   - Nếu hệ thống không tìm thấy thông tin, gửi **ảnh CCCD người đại diện + GPKD có dấu đỏ** về **verify@payos.vn**.
   - Nếu chuyển khoản rồi vẫn không xác thực được, thường do **tên ở ngân hàng khác tên ở cơ quan thuế**. Liên hệ payOS để được hỗ trợ.
3. **Liên kết tài khoản ngân hàng** nhận tiền (chỉ thêm được tài khoản trùng tên doanh nghiệp đã xác thực).
4. **Kênh thanh toán → Tạo kênh thanh toán:** đặt tên (ví dụ `Website Mayqueen`), chọn tài khoản ngân hàng vừa liên kết, tải logo.
5. Mở kênh vừa tạo, chép **Client ID**, **Api Key**, **Checksum Key**.
6. Trong kênh, điền **Webhook URL**: `https://<tên-miền>/api/v1/payments/vietqr/ipn`, rồi bấm **Lưu / Kiểm tra**. Website trả "thành công" là được. (Phải deploy backend có key payOS **trước** bước này.)
7. **Chọn gói giao dịch** ở mục Gói dịch vụ. Hết lượt thì website tự hiện "Tạm gián đoạn" cho VietQR và email báo bạn gia hạn.

---

## 5. Thứ tự nên làm

1. **Tuần 1:** gắn **tên miền riêng** cho website, **thông báo Bộ Công Thương** (online.gov.vn), mở **tài khoản ngân hàng doanh nghiệp** (ưu tiên ngân hàng có gói miễn phí payOS), nộp **Mẫu 08** cho cơ quan thuế.
2. **Song song:** đăng ký **payOS** (xong trong ngày). Bật VietQR chạy thật, thử một đơn nhỏ.
3. Gửi hồ sơ **VNPay** và **MoMo** cùng lúc (chờ thẩm định và hợp đồng).
4. Có key của cổng nào thì bật cổng đó (mục 6). Cổng chưa có key vẫn hiện "Sắp ra mắt", không ảnh hưởng gì.

---

## 6. Có key thật: điền vào Render

**Render → service backend → Environment**, sửa hoặc thêm rồi **Save** (Render tự deploy lại):

```env
# Tên miền thật của website (dùng cho trang kết quả + IPN)
PUBLIC_SITE_URL=https://<tên-miền>
PAYMENT_RETURN_ORIGINS=https://<tên-miền>

# VNPay — chạy thật
VNPAY_TMN_CODE=<Terminal ID thật>
VNPAY_HASH_SECRET=<Secret Key thật>
VNPAY_PAYMENT_URL=https://pay.vnpay.vn/vpcpay.html
VNPAY_API_URL=https://merchant.vnpay.vn/merchant_webapi/api/transaction

# MoMo — chạy thật
MOMO_PARTNER_CODE=<Partner Code production>
MOMO_ACCESS_KEY=<Access Key production>
MOMO_SECRET_KEY=<Secret Key production>
MOMO_ENDPOINT=https://payment.momo.vn

# VietQR (payOS) — chỉ có chạy thật
PAYOS_CLIENT_ID=<Client ID>
PAYOS_API_KEY=<Api Key>
PAYOS_CHECKSUM_KEY=<Checksum Key>
```

Kiểm tra sau khi deploy:

- Log khởi động trên Render phải hiện `VNPay LIVE`, `MoMo LIVE`, `VietQR LIVE (payOS)`.
- Đặt **1 đơn nhỏ** qua từng cổng, rồi xem: trang kết quả hiện "Thanh toán thành công", đơn xuất hiện trong Admin với trạng thái "Đã thanh toán", email báo đơn mới về hộp thư.
- **Hoàn tiền** các đơn thử: VNPay / MoMo hoàn trong trang quản trị merchant; VietQR chuyển khoản trả lại.

> **Bảo mật key:** Secret Key / Checksum Key chỉ khai ở **Render** (backend). **Không** đưa lên Vercel, không gửi
> qua chat / email, không commit vào Git. Lộ key thì vào trang quản trị của cổng để **đổi key ngay**.

---

## Nguồn tham khảo

- VNPay: [Cổng thanh toán VNPAY-QR](https://vnpayment.vnpay.vn/) · [Tài liệu giải pháp thanh toán trực tuyến (PDF)](https://congty.vnpay.vn/documents/Giai-Phap-Thanh-Toan-Truc-Tuyen.pdf) · [Phí dịch vụ VNPAY](https://vnpay.vn/vnpay-co-mat-phi-khong-0n1c8gu53a8) · [Haravan: kết nối VNPAY](https://help.haravan.com/docs/payments/payment-gateways/huong-dan-ket-noi-thanh-toan-online-qua-cong-vnpay/) · [Nhân Hòa: đăng ký VNPAY](https://nhanhoa.com/tin-tuc/dang-ky-vnpay.html)
- MoMo: [Hồ sơ doanh nghiệp (developers.momo.vn)](https://developers.momo.vn/v3/vi/docs/payment/onboarding/merchant-profile/) · [Hướng dẫn tích hợp](https://developers.momo.vn/v3/vi/docs/payment/onboarding/overall/) · [Quy trình tích hợp](https://developers.momo.vn/v3/docs/payment/onboarding/integration-process/) · [Sapo: kết nối MoMo](https://help.sapo.vn/ket-noi-phuong-thuc-thanh-toan-momo-1) · [alodev: MoMo cho doanh nghiệp 2026](https://alodev.vn/tin-tuc/tich-hop-momo-cho-website-doanh-nghiep-2026) · [bepos: đăng ký MoMo doanh nghiệp](https://bepos.io/blogs/momo-cho-doanh-nghiep/) · [askany: tích hợp MoMo](https://askany.com/blog/tich-hop-thanh-toan-momo-vao-website)
- payOS: [Xác thực tổ chức](https://payos.vn/docs/huong-dan-su-dung/xac-thuc-to-chuc/) · [Tạo tài khoản](https://payos.vn/docs/huong-dan-su-dung/tao-tai-khoan-payos/) · [Câu hỏi thường gặp](https://payos.vn/docs/cau-hoi-thuong-gap/) · [3 phút hiểu payOS](https://payos.vn/3-phut-hieu-ro-ve-payos/) · [Gói miễn phí 2026](https://payos.vn/cong-thanh-toan-mien-phi-2026/)
