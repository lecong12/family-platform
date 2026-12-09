# Chuyển dữ liệu Family App sang Family Platform

Quy trình này chỉ dành cho không gian **Họ Lê Công** (`ho-le-cong`) do tài khoản quản lý `lecong12@gmail.com`.

## Nguyên tắc an toàn
- Không sửa hoặc xóa dữ liệu ở MongoDB của Family App.
- Sao lưu từ Family App bằng chức năng quản trị dữ liệu và giữ nguyên tệp gốc.
- Không đoán `clanId`. Phải lấy từ bản ghi Clan có tên chính xác **Họ Lê Công** và slug `ho-le-cong`.
- Không nhập nếu tài khoản `lecong12@gmail.com` chưa có membership `clan_owner` đang hoạt động ở đúng clan.
- Công cụ chuyển đổi chỉ tạo tệp JSON; không kết nối hoặc ghi MongoDB.
- External assets (Cloudinary) không nằm trong JSON. Các URL/public ID được giữ nguyên; cần kiểm tra quyền truy cập tài sản riêng.
- Nhật ký kiểm toán nguồn được bổ sung vào nhật ký đích; không xóa nhật ký đã có.

## 1. Sao lưu nguồn
Trong Family App, tạo bản sao lưu toàn bộ và tải JSON về máy. Giữ nguyên tệp gốc ở vị trí an toàn. Không sử dụng tệp đã chỉnh sửa thủ công.

## 2. Xác minh clan đích
Đăng nhập Family Platform bằng `lecong12@gmail.com`, kiểm tra danh sách dòng họ và lấy chính xác `_id` của clan có:
- `name`: `Họ Lê Công`
- `slug`: `ho-le-cong`
- Membership: `clan_owner`, `active`
Nếu có 0 hoặc nhiều hơn 1 kết quả phù hợp, dừng quy trình.

## 3. Chuyển đổi tệp (không ghi cơ sở dữ liệu)
```powershell
npm run migration:convert-family-app -- `
  --input "D:\\Backups\\family-app-backup.json" `
  --output "D:\\Backups\\family-platform-ho-le-cong.json" `
  --clan-id "<CLAN_OBJECT_ID>" `
  --clan-name "Họ Lê Công" `
  --clan-slug "ho-le-cong" `
  --owner-email "lecong12@gmail.com"
```
Công cụ xác minh định dạng/checksum, collection, email và tên/slug đích. Mã thành viên và các trường quan hệ (fid/mid/pid) không bị thay đổi. Khóa nội bộ của hai collection singleton cũ được tạo mới để tránh xung đột toàn cục; khóa nghiệp vụ được giữ trong trường `key`.

## 4. Kiểm tra tệp đã chuyển đổi
- Dùng chức năng kiểm tra bản sao lưu của đúng không gian Họ Lê Công.
- Đối chiếu số lượng từng collection.
- Đối chiếu thành viên, mã cha/mẹ/vợ-chồng, thế hệ, thứ tự, chi/phái.
- Kiểm tra tư liệu, bản đồ, mốc thời gian, bài viết, hoạt động và nhật ký kiểm toán.
- Không thực hiện phục hồi nếu còn sai lệch, thiếu collection, sai clanId hoặc xung đột mã.

## 5. Nhập dữ liệu
Chỉ thực hiện sau khi bản kiểm tra cho thấy đúng Họ Lê Công và đã có bản sao lưu đích trước nhập. API phục hồi thay thế dữ liệu nghiệp vụ hiện có của clan đích; vì vậy chỉ chạy khi đã xác nhận phạm vi thay thế. Nhật ký kiểm toán được bổ sung, không bị xóa.

## 6. Sau nhập
Tạo bản sao lưu mới của Họ Lê Công, kiểm tra lại số lượng và các quan hệ. Xác nhận dữ liệu của các clan khác không thay đổi.

**Không bật deploy production trong giai đoạn migration.** Việc deploy phải theo đúng quy tắc vận hành: gom đủ ít nhất 3 commit và chỉ deploy sau khi kiểm thử đạt.