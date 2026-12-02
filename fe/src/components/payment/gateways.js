/**
 * Các cổng thanh toán online — chữ hiển thị dùng CHUNG cho trang thanh toán + trang kết quả.
 * Mã cổng khớp ONLINE_METHODS ở be/src/models/order.model.js. Cổng nào đang mở (đã có key) do backend báo qua
 * GET /api/v1/payments/methods — chưa mở → nhãn "Sắp ra mắt", bấm vào báo tính năng đang phát triển.
 */
export const ONLINE_METHODS = ["vnpay", "momo", "vietqr"];
export const isOnline = (method) => ONLINE_METHODS.includes(method);

const DONE_STEP = {
  vi: "Thanh toán xong, website tự đưa bạn quay lại để xem kết quả đơn hàng.",
  en: "Once paid, you'll be brought straight back here to see your order status.",
};

export const GATEWAY_TEXT = {
  vi: {
    vnpay: {
      name: "VNPay",
      title: "Thanh toán qua VNPay",
      note: "Quét mã QR bằng app ngân hàng hoặc ví điện tử",
      pay: "Thanh toán qua VNPay",
      redirecting: "Đang chuyển sang VNPay…",
      steps: [
        "Bấm nút “Thanh toán qua VNPay”.",
        "Mở app ngân hàng hoặc ví điện tử, quét mã QR trên trang VNPay.",
        DONE_STEP.vi,
      ],
      boxTitle: "Thanh toán an toàn qua VNPay",
      boxText:
        "Bạn sẽ được chuyển sang trang VNPay để quét mã QR. VNPay xử lý và bảo mật giao dịch, Mayqueen không lưu thông tin tài khoản của bạn.",
      hint: "Bạn có 15 phút để hoàn tất thanh toán.",
      paidBadge: "Đã thanh toán qua VNPay",
    },
    momo: {
      name: "MoMo",
      title: "Thanh toán qua ví MoMo",
      note: "Quét mã QR hoặc xác nhận ngay trên app MoMo",
      pay: "Thanh toán qua MoMo",
      redirecting: "Đang chuyển sang MoMo…",
      steps: [
        "Bấm nút “Thanh toán qua MoMo”.",
        "Quét mã QR bằng app MoMo (trên điện thoại: app MoMo tự mở), rồi xác nhận thanh toán.",
        DONE_STEP.vi,
      ],
      boxTitle: "Thanh toán an toàn qua ví MoMo",
      boxText:
        "Bạn sẽ được chuyển sang trang MoMo để quét mã QR hoặc mở app MoMo. MoMo xử lý và bảo mật giao dịch, Mayqueen không lưu thông tin ví của bạn.",
      hint: "Hoàn tất trên MoMo xong, bạn sẽ được đưa về trang kết quả.",
      paidBadge: "Đã thanh toán qua MoMo",
    },
    vietqr: {
      name: "VietQR",
      title: "Chuyển khoản qua VietQR",
      note: "Quét mã bằng app ngân hàng bất kỳ, thanh toán được ghi nhận tự động",
      pay: "Thanh toán bằng VietQR",
      redirecting: "Đang mở mã VietQR…",
      steps: [
        "Bấm nút “Thanh toán bằng VietQR”.",
        "Mở app ngân hàng bất kỳ, quét mã VietQR — số tiền và nội dung đã điền sẵn.",
        "Chuyển khoản xong, hệ thống tự ghi nhận thanh toán và đưa bạn quay lại xem kết quả.",
      ],
      boxTitle: "Chuyển khoản VietQR — ghi nhận tự động",
      boxText:
        "Bạn sẽ thấy mã VietQR để quét bằng app ngân hàng. Tiền chuyển thẳng vào tài khoản của Mayqueen và thanh toán được ghi nhận ngay khi tiền về, không cần chờ kiểm tra thủ công.",
      hint: "Bạn có 15 phút để hoàn tất chuyển khoản.",
      paidBadge: "Đã thanh toán bằng VietQR",
    },
  },
  en: {
    vnpay: {
      name: "VNPay",
      title: "Pay with VNPay",
      note: "Scan the QR code with your banking or e-wallet app",
      pay: "Pay with VNPay",
      redirecting: "Redirecting to VNPay…",
      steps: [
        "Press “Pay with VNPay”.",
        "Open your banking or e-wallet app and scan the QR code on VNPay.",
        DONE_STEP.en,
      ],
      boxTitle: "Pay securely with VNPay",
      boxText:
        "You'll be taken to VNPay to scan the QR code. VNPay processes and secures the payment — Mayqueen never stores your account details.",
      hint: "You have 15 minutes to complete your payment.",
      paidBadge: "Paid with VNPay",
    },
    momo: {
      name: "MoMo",
      title: "Pay with MoMo e-wallet",
      note: "Scan the QR code or confirm right in the MoMo app",
      pay: "Pay with MoMo",
      redirecting: "Redirecting to MoMo…",
      steps: [
        "Press “Pay with MoMo”.",
        "Scan the QR code with the MoMo app (on your phone, MoMo opens automatically) and confirm.",
        DONE_STEP.en,
      ],
      boxTitle: "Pay securely with MoMo",
      boxText:
        "You'll be taken to MoMo to scan the QR code or open the MoMo app. MoMo processes and secures the payment — Mayqueen never stores your wallet details.",
      hint: "Once you finish on MoMo, you'll be taken to your payment result.",
      paidBadge: "Paid with MoMo",
    },
    vietqr: {
      name: "VietQR",
      title: "Bank transfer via VietQR",
      note: "Scan with any banking app — your payment is recorded automatically",
      pay: "Pay with VietQR",
      redirecting: "Opening the VietQR code…",
      steps: [
        "Press “Pay with VietQR”.",
        "Open any banking app and scan the VietQR code — amount and note are pre-filled.",
        "Once transferred, your payment is recorded automatically and you're brought back here.",
      ],
      boxTitle: "VietQR transfer — recorded automatically",
      boxText:
        "You'll see a VietQR code to scan in your banking app. The money goes straight to Mayqueen's account and your payment is recorded the moment it arrives — no manual checks.",
      hint: "You have 15 minutes to complete the transfer.",
      paidBadge: "Paid with VietQR",
    },
  },
};

export const gatewayText = (lang, method) =>
  (GATEWAY_TEXT[lang] ?? GATEWAY_TEXT.vi)[method] ?? GATEWAY_TEXT.vi.vnpay;

/**
 * Cổng TẠM GIÁN ĐOẠN (đã mở nhưng vừa không tạo được giao dịch: hết hạn mức gói, cổng bảo trì…). Khách chưa bị trừ
 * tiền, giỏ hàng còn nguyên → mời chọn hình thức khác. Backend tự thử lại cổng sau vài phút.
 */
export const GATEWAY_DOWN = {
  vi: {
    badge: "Tạm gián đoạn",
    text: "Rất tiếc, thanh toán qua {name} đang tạm gián đoạn. Bạn chưa bị trừ tiền và giỏ hàng vẫn được giữ nguyên — vui lòng chọn hình thức thanh toán khác để hoàn tất đơn hàng nhé.",
    choose: "Vui lòng chọn hình thức thanh toán khác",
    retry:
      "Rất tiếc, thanh toán qua {name} đang tạm gián đoạn. Bạn chưa bị trừ tiền — vui lòng quay lại giỏ hàng và chọn hình thức thanh toán khác để hoàn tất đơn hàng nhé.",
    retryOther:
      "Rất tiếc, thanh toán qua {name} đang tạm gián đoạn. Bạn chưa bị trừ tiền — vui lòng đặt lại bằng hình thức thanh toán khác hoặc gọi hotline {phone} để được hỗ trợ.",
    declined:
      "Chưa mở được thanh toán qua {name} cho đơn hàng này. Bạn chưa bị trừ tiền — vui lòng thử lại hoặc chọn hình thức thanh toán khác nhé.",
  },
  en: {
    badge: "Temporarily unavailable",
    text: "Sorry, paying with {name} is temporarily unavailable. You haven't been charged and your bag is saved — please choose another payment method to complete your order.",
    choose: "Please choose another payment method",
    retry:
      "Sorry, paying with {name} is temporarily unavailable. You haven't been charged — please go back to your bag and choose another payment method to complete your order.",
    retryOther:
      "Sorry, paying with {name} is temporarily unavailable. You haven't been charged — please order again with another payment method or call {phone} for help.",
    declined:
      "We couldn't open {name} for this order. You haven't been charged — please try again or choose another payment method.",
  },
};

/** Cổng chưa mở (chưa có key) */
export const COMING_SOON = {
  vi: {
    badge: "Sắp ra mắt",
    text: "Thanh toán qua {name} đang được hoàn thiện và sẽ sớm ra mắt. Bạn vui lòng chọn hình thức thanh toán khác để hoàn tất đơn hàng nhé.",
  },
  en: {
    badge: "Coming soon",
    text: "Paying with {name} is coming soon. Please choose another payment method to complete your order.",
  },
};
