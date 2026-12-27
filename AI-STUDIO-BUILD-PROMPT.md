# Prompt gửi Google AI Studio

Tôi đính kèm ZIP mã nguồn PuchCloud. Hãy import và triển khai nguyên ứng dụng thành một web app full-stack có thể chạy, không chỉ tạo giao diện mô phỏng. Đọc toàn bộ package.json, README-DEPLOY.md, server.ts, thư mục server/, src/ và cấu hình build trước khi sửa.

## Kiến trúc cần giữ

- React + TypeScript + Vite, giao diện PuchCloud hiện tại, responsive desktop/mobile, dark/light theme, tiếng Việt và tiếng Anh.
- Express chạy Node.js, API REST cùng origin với frontend, xác thực và phân quyền admin/member.
- SQLite metadata sử dụng node:sqlite. Kiểm tra môi trường hỗ trợ Node.js 22.13+ (ưu tiên 24). Server sử dụng PORT của runtime và bind 0.0.0.0.
- Các chức năng quản lý file/folder, upload/download, chia sẻ, tiến trình, xem media do người dùng có quyền truy cập, admin analytics, nhật ký và cấu hình kho lưu trữ.
- Giữ nguyên hợp đồng API, định dạng dữ liệu, mã hóa, kiểm soát truy cập, kiểm tra SSRF, hạn mức request, chunk upload và kiểm tra tính toàn vẹn.

## Cấu hình và bảo mật

- Không đưa credential, API key, webhook, mật khẩu, APP_SECRET vào source, client bundle, log hoặc Git.
- Khai báo secrets/environment riêng cho APP_SECRET (32+ ký tự), DISCLOUD_ADMIN_EMAIL, DISCLOUD_ADMIN_PASSWORD (12+ ký tự), DISCLOUD_DATA_DIR, PUBLIC_BASE_URL và NODE_ENV.
- Chỉ khởi tạo dữ liệu mới nếu chưa có dữ liệu. Không ghi đè database; kiểm tra ổ đĩa có lưu trữ bền vững. Nếu preview là ephemeral hoặc thiếu persistent volume, báo rõ và dùng dữ liệu demo tạm, không tuyên bố production-ready.
- Triển khai riêng, không tự sửa hoặc ghi đè hosting hiện tại.
- Import từ URL chỉ dùng URL trực tiếp của tệp được phép tải và lưu trữ. Bản ZIP này không bao gồm connector thu thập vé/tải từ Xem20/DownFshare. Không khôi phục connector đó hoặc dùng AI Studio làm relay để vượt hạn chế từ nguồn. Chỉ tích hợp nguồn bên ngoài khi có API chính thức hoặc phương thức được nhà cung cấp cấp quyền.
- Các tài nguyên thử nghiệm phải thuộc quyền kiểm soát của tôi hoặc là dữ liệu mô phỏng.

## Công việc thực hiện

1. Giải nén ZIP, rà soát và sử dụng code gốc. Không dựng lại app từ đầu hay thay bằng mock.
2. Cài dependencies bằng npm ci --include=dev, chạy npm run lint, npm test với database thử nghiệm sạch, npm run build.
3. Chạy backend bằng npm start. Đảm bảo frontend production lấy từ dist và API cùng origin hoạt động. Nếu môi trường chỉ hỗ trợ chế độ phát triển, dùng npm run dev và ghi rõ giới hạn.
4. Nếu runtime có giới hạn về phiên bản Node, module native, filesystem hoặc background job, báo chính xác giới hạn và đề xuất cấu hình tương thích; không bỏ bảo mật hoặc thay backend thật bằng dữ liệu giả.
5. Kiểm tra login admin, tạo thư mục, upload file thử nghiệm nhỏ, download lại và xác minh SHA-256, chia sẻ private/public có quyền, thao tác member/admin, reload duy trì session.
6. Chỉ phát hành preview khi các chức năng bắt buộc đã được kiểm tra. Trả lại mã nguồn đầy đủ, danh sách biến môi trường, lệnh chạy, log kiểm thử, các giới hạn còn chưa xác minh và hướng dẫn triển khai production.

Mục tiêu: có một bản PuchCloud chạy được và có thể bảo trì trong Google AI Studio, với đầy đủ backend thật, giao diện hiện có và các biện pháp bảo mật được giữ nguyên.
