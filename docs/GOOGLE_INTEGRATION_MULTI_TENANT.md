# Tách Google Sheets và Google Apps Script cho Family Platform

## Kết quả rà soát mã nguồn được kế thừa

### 1. Google Sheets trong backend Node.js

Backend hiện đang đọc ba biến môi trường:

- `GOOGLE_SHEET_ID`
- `GOOGLE_CLIENT_EMAIL`
- `GOOGLE_PRIVATE_KEY`

Các API đồng bộ trong `routes/api.js` sử dụng một `GOOGLE_SHEET_ID` toàn cục để đọc/ghi hai sheet `Data`, `dData` và đồng bộ kho tư liệu. Cách này phù hợp với ứng dụng một dòng họ, nhưng **chưa an toàn cho nền tảng đa dòng họ**: nếu dùng nguyên trạng, các dòng họ có thể cùng trỏ vào một bảng tính.

### 2. Google Apps Script được kế thừa

Thư mục `APPSCRIPGIAPHA/` chứa một Apps Script dạng gắn với Google Sheets (container-bound):

- Mã dùng `SpreadsheetApp.getActiveSpreadsheet()`, tức thao tác trên bảng tính đang gắn với Apps Script.
- Tên sheet đang được quy ước là `Data`, `dData`, `Users`.
- Giao diện và một số nội dung đang định danh “Gia phả Họ Lê Công”.
- Cấu hình `.clasp.json` cũ chứa Script ID của dự án nguồn. Tệp đó đã được loại khỏi repository đích để tránh lệnh `clasp push` vô tình ghi đè Apps Script của Họ Lê Công.

**Không triển khai nguyên trạng Apps Script này cho Family Platform.** Cần tạo Apps Script project mới gắn với bảng tính mới và thiết kế lại phần xác định dòng họ, phân quyền và dữ liệu trước khi bật ghi dữ liệu.

## Kiến trúc đích đề xuất

1. MongoDB là nguồn dữ liệu chính của Family Platform.
2. Mỗi dòng họ có cấu hình tích hợp riêng, ví dụ:
   - `clanId`
   - `googleSheets.enabled`
   - `googleSheets.spreadsheetId`
   - `googleSheets.lastSyncAt`
3. Backend lấy `clanId` từ phiên đăng nhập/thành viên dòng họ đã được xác thực; không nhận tùy tiện `spreadsheetId` từ trình duyệt.
4. Trước khi đọc/ghi Google Sheets, backend kiểm tra người dùng có quyền với dòng họ đó và chỉ dùng spreadsheetId đã lưu trong cấu hình của dòng họ.
5. Giai đoạn đầu có thể dùng một Google Service Account riêng của Family Platform (`GOOGLE_CLIENT_EMAIL`, `GOOGLE_PRIVATE_KEY`) và chỉ chia sẻ từng bảng tính cho email Service Account này. Không dùng Service Account hoặc bảng tính của family-app nếu chưa chủ động quyết định.
6. Không lưu private key trong MongoDB, Google Sheets, Apps Script source hoặc GitHub. Bí mật dùng biến môi trường/secret manager.
7. Khi cần Apps Script, tạo project mới theo từng bảng tính dòng họ (bound script) và chỉ dùng như công cụ phụ trợ. Các nghiệp vụ đa dòng họ, xác thực và phân quyền phải do backend Family Platform kiểm soát; không dựa vào một Web App Apps Script công khai dùng chung.

## Các bước triển khai tiếp theo

- [x] Xóa cấu hình clasp trỏ về Apps Script của dự án nguồn khỏi repository đích.
- [x] Thêm quy tắc ignore `.clasp.json` để không commit Script ID riêng.
- [x] Loại bỏ fallback MongoDB URI hard-code trong script dọn dữ liệu.
- [x] Ghi nhận `GOOGLE_SHEET_ID` hiện chỉ là cấu hình chuyển tiếp cho code một bảng tính.
- [x] Tạo model Clan với cấu hình Google Sheets riêng theo từng Clan (chưa bật đồng bộ trong API).
- [ ] Refactor API import/export để nhận clan context đã xác thực và resolve spreadsheetId theo Clan.
- [ ] Tạo Google Service Account riêng cho Family Platform và cấp quyền tối thiểu.
- [ ] Tạo bảng tính thử nghiệm và Apps Script project mới; không kết nối dữ liệu Họ Lê Công.
- [ ] Kiểm thử quyền truy cập chéo giữa hai dòng họ trước khi triển khai.

## Lưu ý bảo mật

Một bản mã nguồn cũ từng chứa MongoDB connection string trực tiếp trong lịch sử Git. Dù đã loại bỏ fallback khỏi tệp hiện tại của repository đích, lịch sử commit vẫn có thể chứa chuỗi cũ. Cần thay/rotate mật khẩu MongoDB liên quan và rà soát cả repository nguồn; không coi việc xóa dòng trong commit mới là đã thu hồi bí mật.
