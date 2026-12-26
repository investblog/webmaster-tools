Đã gửi sitemap mà Search Console vẫn liệt kê các trang là “Crawled – currently not indexed” hoặc “Discovered – currently not indexed”? Webmaster Tools gửi yêu cầu lập chỉ mục cho các trang đó và xác thực bản sửa lỗi trong khi bạn làm việc khác. Tiện ích còn thêm và xác minh trang web hàng loạt, gửi sitemap, chuyển tên miền sang Cloudflare và đổi nameserver của chúng tại Namecheap.

Một thanh lề cho công việc hàng loạt trong các công cụ quản trị trang web, vốn tốn hàng giờ nhấp chuột nếu làm thủ công. Hiện tại tiện ích hoạt động trong Google Search Console; Bing Webmaster Tools và Yandex.Webmaster đang được lên kế hoạch.

**GOOGLE SEARCH CONSOLE**

- Yêu cầu lập chỉ mục cho những trang Google bỏ qua. Mở trang lý do trong báo cáo “Page indexing” và nhấn “URLs from the reason page”. Tiện ích nhấp “Request indexing” cho từng URL trong tab Search Console đang mở, giữ nhịp độ như người thật, tạm dừng khi chạm hạn mức hằng ngày của Google và nhấn “Validate fix” ở cuối. Cũng có thể dùng danh sách dán vào, tệp, sitemap hoặc tệp xuất từ Search Console.
- Kiểm tra danh sách trước khi yêu cầu. Bảng lý do chứa những gì Google còn nhớ, không phải những gì trang web đang trả về: thường là chuyển hướng, lỗi 404, trang có noindex hoặc canonical trỏ sang địa chỉ khác, host không còn phân giải được. “Check URLs” truy cập từng trang từ trình duyệt của bạn và đánh dấu những trang Google sẽ từ chối; “Remove from the list” loại chúng khỏi tác vụ, để hạn mức hằng ngày dành cho những trang có thể được lập chỉ mục.
- Sitemap hàng loạt. Gửi sitemap cho mọi trang web theo một mẫu địa chỉ và hiển thị phản hồi của Search Console.
- Thêm và xác minh trang web hàng loạt. Dán danh sách tên miền: tiện ích thêm chúng thành thuộc tính Search Console và xác minh quyền sở hữu bằng bản ghi DNS TXT. Với Cloudflare, tiện ích tự tạo bản ghi và chờ đến khi Google thấy nó; với nhà cung cấp DNS khác, tiện ích hiển thị bản ghi để bạn thêm thủ công.

**CLOUDFLARE VÀ NAMECHEAP**

- Zone và bản ghi Cloudflare. Tùy chọn thêm tên miền vào Cloudflare cùng với các bản ghi của trang web.
- Nameserver tại Namecheap. Với khóa API Namecheap, cùng một tác vụ sẽ chuyển nameserver của tên miền sang Cloudflare. Trước tiên, tiện ích sao chép bản ghi DNS của từng tên miền từ Namecheap sang zone mới để trang web và email vẫn hoạt động. Tên miền có bản ghi không thể sao chép hết (chuyển hướng URL, chuyển tiếp email của Namecheap) sẽ được giữ nguyên, và nhật ký tác vụ ghi rõ lý do.
- Tìm. Một bảng gồm mọi tên miền mà các kết nối Cloudflare và Namecheap của bạn nhìn thấy: tài khoản nào đang giữ, trạng thái và nameserver. Gõ để lọc hoặc dán danh sách tên miền; mở zone trong bảng điều khiển Cloudflare bằng một cú nhấp; xuất ra CSV.

**KHO THÔNG TIN ĐĂNG NHẬP**

- Lưu tên đăng nhập, mật khẩu và khóa bí mật 2FA của từng tài khoản Google, Cloudflare và Namecheap ngay cạnh kết nối của nó, và lấy mã 2FA hiện tại bằng một cú nhấp.
- Được mã hóa ngay trong trình duyệt bằng mật khẩu chính (AES-256-GCM, khóa được tạo bằng Argon2id). Tự khóa sau khoảng thời gian bạn chọn và khi khởi động lại trình duyệt.

**TÁC VỤ**

- Tác vụ chạy nền, vẫn tiếp tục sau khi khởi động lại trình duyệt, có thể tạm dừng, tiếp tục và xuất ra CSV.
- Biểu tượng trên thanh công cụ cho biết khi nào một tác vụ cần bạn.
- Nhiều tài khoản Google, kết nối Cloudflare và Namecheap song song; mỗi tác vụ nhớ nó thuộc về ai.
- Tệp sao lưu được mã hóa chuyển các kết nối Cloudflare và Namecheap, cài đặt và kho đăng nhập sang trình duyệt khác.

Tiện ích không tự lập chỉ mục bất cứ thứ gì và không thể buộc Google lập chỉ mục một trang: Google quyết định. Tiện ích làm thay bạn những thao tác nhấp chuột lặp đi lặp lại.

**TIẾP THEO**

Đã lên kế hoạch, chưa có ngày cụ thể: Bing Webmaster Tools và IndexNow, Yandex.Webmaster, xóa URL hàng loạt, thêm nhà đăng ký tên miền, Bunny DNS. Lộ trình và nơi gửi ý tưởng của bạn: [webmaster.software/#roadmap](https://webmaster.software/#roadmap)

**NGÔN NGỮ GIAO DIỆN**

Tiếng Anh và tiếng Nga. Các ngôn ngữ khác đang được lên kế hoạch.

**QUYỀN RIÊNG TƯ**

Không phân tích, không đo từ xa, không lưu gì trên máy chủ. Yêu cầu đi từ trình duyệt của bạn đến Google, Cloudflare và Namecheap bằng chính tài khoản của bạn. Chỉ việc đăng nhập bằng ứng dụng khách Google tích hợp sẵn mới đi qua máy chủ đăng nhập auth.webmaster.software, nơi không lưu trữ gì. Chính sách quyền riêng tư: [webmaster.software/privacy](https://webmaster.software/privacy/)

Mã nguồn mở (MIT): [github.com/investblog/webmaster-tools](https://github.com/investblog/webmaster-tools)

Hướng dẫn: [webmaster.software/guides](https://webmaster.software/guides/)
