# PuchCloud – bản thử nghiệm triển khai Hostinger

## Điều kiện
- Node.js 22.13+ (ưu tiên Node 24), hỗ trợ node:sqlite, ứng dụng Express chạy liên tục.
- Thư mục dữ liệu riêng có quyền ghi và tồn tại qua các lần restart/redeploy.
- Dùng domain con riêng (không ghi đè Puchflix).
- Không sử dụng data.sqlite hoặc credential trong bản ZIP cũ.

## Cài đặt
- Build: npm ci && npm run build
- Start: npm start (server.mjs, nhận PORT từ môi trường hosting)
- Cấu hình riêng trong Environment variables của hosting:
  - NODE_ENV=production
  - APP_SECRET: khóa ngẫu nhiên tối thiểu 32 ký tự, lưu an toàn và giữ nguyên sau mỗi lần deploy.
  - DISCLOUD_ADMIN_EMAIL: email quản trị mới
  - DISCLOUD_ADMIN_PASSWORD: mật khẩu mạnh, tối thiểu 12 ký tự; chỉ dùng khởi tạo admin ban đầu.
  - DISCLOUD_DATA_DIR: thư mục riêng, ghi được, có lưu trữ bền vững và không nằm trong thư mục public.
  - PUBLIC_BASE_URL: URL HTTPS chính xác của subdomain.
  - CACHE_MAX_BYTES=67108864
  - MAX_UPLOAD_SIZE=1073741824
  - ENABLE_PUBLIC_CACHE=false
  - CDN_BASE_URL: để trống khi chưa xác minh CDN và cache revocation.

Sau khi khởi tạo admin thành công, có thể bỏ biến DISCLOUD_ADMIN_PASSWORD khỏi cấu hình; không đổi APP_SECRET tùy tiện. Lưu bản sao mã hóa database và khóa ở vị trí an toàn. Không bật đăng ký công khai hoặc CDN trước khi kiểm thử. Cấu hình kết nối storage mới đã được cấp quyền từ Admin Settings, không dùng lại webhook từng có nguy cơ công khai.

## Đã kiểm chứng tại máy thử nghiệm
npm ci/npm install, build, 14 bài kiểm thử hiện hữu chạy thành công bằng node --test, smoke test production với database tạm thời: login admin, khóa đăng ký và bootstrap công khai, provider Discord duy nhất, API Key scope read không thể upload và truy cập admin.

## Chưa nghiệm thu trên hạ tầng thật
Chưa thử upload Discord thật, stream file legacy cũ, cleanup attachment từ xa, CDN purge hoặc tải lớn. Các chức năng này cần kiểm thử bằng tài nguyên được cấp quyền trước khi sử dụng production; không coi kho bên ngoài là dịch vụ lưu trữ không giới hạn. Bản này phù hợp triển khai thử nghiệm có kiểm soát, chưa phải bản production hoàn thiện.


## Bản tối ưu upload
- Timeout gửi Discord mặc định 180 giây (DISCORD_UPLOAD_TIMEOUT_MS, 30–180 giây); giới hạn proxy hosting vẫn có thể thấp hơn.
- Tiến độ XHR gửi trực tiếp Blob; xác nhận lưu trữ riêng; tối đa ba chunk đang gửi trên mỗi tab, thích nghi mỗi phiên. Không tự gửi lại khi timeout/5xx chưa rõ kết quả; nhấn Tiếp tục để đối chiếu trạng thái.
- Tôn trọng Retry-After; thêm khóa part trong SQLite, kiểm tra SHA-256 chính xác và giữ nguyên định dạng mã hóa.
- Admin → Logs → Chẩn đoán upload: thời gian nhận tại Node, hash, mã hóa, chờ, gửi Discord, ghi tạm và tổng. Không đo được thời gian proxy nhận trước Node. Không ghi credential hay dữ liệu tệp.
- 15/15 bài test (có mock Discord, không phải benchmark trên Discord thật), TypeScript và build thành công.
- Khi redeploy giữ nguyên DISCLOUD_DATA_DIR, APP_SECRET và toàn bộ biến môi trường đang dùng. Schema chỉ thêm bảng upload_part_claims; không cần chuyển đổi metadata hoặc xóa dữ liệu.

## Direct Personal Transfer – V2 beta
- Mở Cài đặt → Kênh lưu trữ cá nhân, đăng ký webhook **riêng** của mình, sau đó nhập lại URL vào mục Tải lên trực tiếp và bấm Kích hoạt. Chỉ sử dụng webhook do chính bạn quản lý, không thuộc Pool chung. URL lưu trong RAM tab; phải kích hoạt lại sau reload. Không có API nào trả URL webhook đã lưu hoặc APP_SECRET/mật khẩu legacy.
- Mặc định 4 chunk đang hoạt động, kích thước tối đa theo cấu hình hiện có và dưới 10 MiB để tính cả nonce/tag. Web Worker mã hóa AES-256-GCM, định dạng 12-byte nonce + ciphertext + 16-byte tag; AAD object/index. SHA-256 toàn tệp được tính tăng dần trong Worker. Key mới tách riêng từng object bằng HMAC-SHA256 từ master; không gửi master ra ngoài.
- Upload nội dung mã hóa từ trình duyệt tới Discord; Hostinger chỉ xác nhận message qua API Discord (không tin URL do client gửi) và ghi metadata. Checksum toàn file được client khai báo; chưa tải lại toàn bộ file trên server lúc finalize. Khi đọc, mỗi chunk được xác thực AES-GCM và SHA-256; signed URL của file mới có thể được làm mới bằng personal webhook. Giữ nguyên các chế độ giải mã và metadata Legacy hiện tại. **Định dạng key mới chỉ được đọc bằng PuchCloud V2, không phải định dạng import nguyên bản của discloud.py.**
- CORS cần kiểm chứng tại origin production bằng webhook thử nghiệm riêng. Nếu không được, tắt chế độ trực tiếp và tạo upload mới qua server; không tự động gửi lại phần có kết quả không rõ. Chỉ hỗ trợ tiếp tục trong tab hiện tại (file, URL và receipt trong RAM). Discord có thể tạo attachment chưa đăng ký nếu mất kết nối đúng lúc hoặc hủy; không hứa tự thu gom từ xa. Không đổi các thiết lập Pool chung/metadata Legacy.
- Shared Pool vẫn qua backend như phiên bản cũ, không phơi webhook dùng chung. Muốn giảm tải Pool chung cần triển khai một proxy xử lý dữ liệu riêng, ngoài phạm vi bản beta. Download hiện vẫn qua backend (giải mã).
- Test tự động: 17 bài; dùng mock Discord và synthetic data, kiểm chứng owner isolation, không trả secret, chống dùng webhook chung, metadata-only, SHA-256, WebCrypto↔Node, download, sửa ciphertext. Không phải benchmark production.
- Schema chỉ thêm bảng direct_upload_sessions; giữ nguyên DISCLOUD_DATA_DIR và APP_SECRET. Sao lưu SQLite và key trước khi nâng cấp; không đưa data/.env/node_modules vào ZIP. Nếu quay lại bản trước, file mới theo encryption mode puchcloud-direct-aes-256-gcm phải được đọc lại bằng V2; không xóa metadata.

### Transfer V3
- Bảng truyền tệp hai tab, thu gọn, xóa tác vụ đã xong, tạm dừng/tiếp tục/hủy upload, hủy tải xuống.
- Tách số byte đã gửi khỏi số byte đã xác nhận; mỗi ô màu biểu diễn phân đoạn hoặc nhóm phân đoạn thực. Tốc độ vẫn hiển thị khi một số phân đoạn đang xác nhận.
- Sau đăng nhập lại, khôi phục tối đa 50 phiên upload còn hiệu lực của tài khoản. Người dùng chọn tệp gốc, kiểm tra tên/kích thước và SHA-256 các phân đoạn đã lưu rồi tiếp tục. Webhook cá nhân cần được kích hoạt lại nếu mất phiên RAM; không lưu webhook hoặc tệp vào localStorage.
- Tải xuống qua API hiện hành với tiến trình XHR; không tự tiếp tục tải xuống khi reload. Kích thước ZIP có thể chưa biết trước.
- Không thay đổi định dạng lưu trữ, mã hóa hoặc cấu hình production so với Direct V2.

### Giữ đăng nhập khi tải lại trang
- Đăng nhập/đăng ký cấp thêm cookie `pc_session` (HttpOnly, Secure, SameSite=Strict, Path=/api/v1/auth). JavaScript không đọc được cookie; access token vẫn chỉ nằm trong RAM của tab.
- Khi mở/tải lại trang, trình duyệt gọi `POST /api/v1/auth/refresh` (bắt buộc header `X-PuchCloud-Session: 1`) để lấy access token mới. Token hết hạn giữa chừng cũng được làm mới tự động một lần.
- Phiên hết hạn sau 30 ngày không dùng, tối đa 90 ngày. Đăng xuất thu hồi phiên; đổi mật khẩu thu hồi mọi phiên khác; tài khoản bị vô hiệu hóa không làm mới được.
- Schema chỉ thêm bảng `auth_sessions`; giữ nguyên DISCLOUD_DATA_DIR và APP_SECRET. Production cần HTTPS (cookie Secure).
- Test tự động: 19 bài (chạy với DISCLOUD_DATA_DIR trống để tránh dữ liệu test cũ).

### Upload thẳng lên Discord (webhook cá nhân) & giao diện di động
- Cài đặt → Kênh lưu trữ cá nhân: thêm webhook Discord **của riêng bạn**, rồi bấm “Dùng để tải trực tiếp”. Không cần dán URL lần hai; lựa chọn được ghi nhớ (bảng `user_direct_upload`) và tự bật lại sau khi tải lại trang/đăng nhập.
- `POST /api/v1/user/direct-upload/credential` chỉ trả URL webhook cá nhân cho chính chủ qua phiên đăng nhập (không cho API Key, không cho webhook thuộc Pool chung hay của tài khoản khác), `Cache-Control: no-store`, không lưu trên thiết bị. Tắt: `POST /api/v1/user/direct-upload/deactivate`. Xóa webhook sẽ tự tắt.
- Di động: menu trượt cuộn toàn bộ, Drive cuộn liền một khối, lưới tệp 2 cột, chạm để mở / giữ để chọn, menu thao tác dạng bảng trượt, hộp thoại dạng bottom sheet, nút tải lên nổi, hỗ trợ vùng an toàn (tai thỏ), ô nhập 16px chống tự phóng to trên iOS, bảng rộng cuộn ngang trong khung riêng.
- Thanh bên thu gọn: rail 68px với logo, nút mở rộng, tải lên, điều hướng và thẻ dung lượng thu nhỏ.
- Test tự động: 19 bài (DISCLOUD_DATA_DIR trống).

### Giao diện điện thoại theo bản thiết kế
- Drive trên điện thoại (<640px) dùng màn hình riêng `MobileDrive.tsx`: thanh tìm kiếm bo tròn + ảnh đại diện, tiêu đề “Drive của tôi ▾” (đổi mục), “Sắp xếp: Tên ↑” (bảng sắp xếp + lọc thời gian), chip loại tệp, lưới 2 cột cho cả thư mục (kèm số mục) và tệp (dung lượng • Hôm nay/Hôm qua).
- Chạm để mở, giữ để chọn nhiều; thanh chọn thay cho thanh điều hướng dưới. Bảng hành động: 3 nút lớn (Tải xuống, Chia sẻ, Sao chép liên kết) + danh sách thao tác, mục xóa màu đỏ.
- Thanh điều hướng dưới (Drive · Gần đây · Chia sẻ · Thêm) và nút “+” mở bảng Tạo mới & tải lên cho mọi màn hình không có thanh bên (<1024px). Menu “Thêm” có thẻ hồ sơ và thẻ dung lượng ghim đáy.
- API `/api/v1/files` trả thêm `item_count` cho mỗi thư mục (dùng chỉ mục sẵn có).
- Điện thoại: khi đang truyền tệp, khung tiến trình thu thành thanh nhỏ (tên tệp, %, tốc độ) bên trái nút “+”; chạm để mở chi tiết. Máy tính bảng: khung chừa chỗ cho nút “+”.

### Hạn mức dung lượng
- `quota_bytes = 0` nghĩa là **không giới hạn**. Quản trị viên luôn không giới hạn (cả khi khởi động, nâng quyền); hạ quyền về thành viên thì nhận lại hạn mức mặc định.
- Quản lý người dùng: chọn hạn mức 1/5/10/50/100/500 GiB, 1 TiB, Không giới hạn hoặc Tùy chỉnh (GiB). Trên điện thoại hiển thị dạng thẻ.
- Cài đặt hệ thống: hạn mức mặc định cho thành viên mới có tùy chọn “Không giới hạn”. Đăng ký mới dùng đúng giá trị này (trước đây ghi cứng 10 GiB).
- Test tự động: 20 bài.
