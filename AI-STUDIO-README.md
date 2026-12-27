# PuchCloud — AI Studio deployment profile

Đây là bản riêng biệt được chuẩn bị từ PuchCloud v20 để chạy thử web full-stack
trên nền tảng khác. Không ghi đè bản v20 trên Hostinger.

- Đọc AI-STUDIO-BUILD-PROMPT.md trước khi dùng AI Studio.
- Các chức năng Drive và lưu trữ được giữ lại. Connector lấy phiên, danh sách và
  vé nguồn Xem20/DownFshare đã được loại khỏi bản này; tuyến import URL vẫn
  hỗ trợ tệp trực tiếp được phép, kèm kiểm tra SSRF.
- Đã kiểm tra TypeScript, build production, 25/25 tests cốt lõi trên Node 24
  với thư mục dữ liệu thử nghiệm sạch. Chưa chạy trên Google AI Studio.
- ZIP có sẵn dist/server.mjs và source. Không có node_modules, data, cookie,
  secret hoặc database thật. Cần cấu hình biến môi trường mới riêng tư.
- Xác minh persistent storage và background jobs trước khi dùng production.
