# Chuyển dữ liệu sang phân vùng đa dòng họ

## Nguyên tắc
- Mọi collection nghiệp vụ phải có `clanId` dạng BSON ObjectId.
- Không suy đoán chủ sở hữu của dữ liệu cũ. Chỉ dùng manifest hoặc chỉ định rõ một Clan ObjectId khi toàn bộ dữ liệu cũ thực sự thuộc cùng một dòng họ.
- Chưa đặt `TENANT_DATA_ACCESS_READY=true`; toàn bộ API dữ liệu dòng họ và sao lưu/phục hồi đều trả 503 cho đến khi migration và kiểm thử thực tế hoàn tất. Trang đăng nhập, chọn không gian và quản trị nền tảng vẫn hoạt động.

## Trước khi chạy
1. Sao lưu toàn bộ database MongoDB hiện tại bằng công cụ quản trị database.
2. Xác định chính xác Clan ObjectId của từng nhóm dữ liệu cũ.
3. Kiểm tra số lượng bản ghi và chỉ mục hiện có; dừng nếu có dữ liệu thuộc nhiều dòng họ mà chưa có manifest phân loại.
4. Không chạy migration trực tiếp trên production lần đầu.

## Kiểm tra trước (dry-run)
Nếu toàn bộ dữ liệu cũ thuộc một dòng họ đã được xác định rõ:

```bash
node scripts/migrate-tenant-data.js --assign-all-to <CLAN_OBJECT_ID>
```

Nếu dữ liệu cũ thuộc nhiều dòng họ, tạo file JSON theo collection và document `_id`:

```json
{
  "members": { "<document-id>": "<clan-object-id>" },
  "archive_items": { "<document-id>": "<clan-object-id>" }
}
```

Sau đó chạy:

```bash
node scripts/migrate-tenant-data.js --mapping ./tenant-ownership.json
```

Chỉ tiếp tục khi mọi collection báo không còn `missing`, `invalid`, `unknownClans` hoặc `collisions`.

## Áp dụng
Chạy lại đúng lệnh dry-run đã được kiểm tra và thêm `--apply`. Script chuyển dữ liệu trong MongoDB transaction, chuẩn hóa khóa cũ của `clan_book_contents` và `member_sequences`, rồi tạo chỉ mục ghép theo `clanId`.

Ví dụ:

```bash
node scripts/migrate-tenant-data.js --assign-all-to <CLAN_OBJECT_ID> --apply
```

## Xác minh sau migration
- Đối chiếu số lượng bản ghi từng collection trước/sau.
- Xác minh mọi bản ghi đều có `clanId` BSON ObjectId trỏ đến Clan tồn tại.
- Kiểm tra chỉ mục `{clanId, id}` của members và `{clanId, short_id}` của archive_items.
- Kiểm thử hai dòng họ với cùng mã thành viên nhưng không đọc/sửa/xóa được dữ liệu của nhau.
- Kiểm tra import/export Sheets, tư liệu, bản đồ, bài viết, timeline, nhật ký và phục hồi backup.
- Chỉ sau khi các bước trên đạt mới đặt biến môi trường `TENANT_DATA_ACCESS_READY=true` trong môi trường triển khai và khởi động lại ứng dụng. Không bật biến này chỉ để thử giao diện.

## Tích hợp ngoài
- Google Sheets: cấu hình Spreadsheet ID riêng cho từng dòng họ trong Trung tâm quản trị. Service Account credentials hiện vẫn dùng từ biến môi trường máy chủ; cần chia sẻ từng spreadsheet riêng cho service account tương ứng.
- Cloudinary: ảnh thành viên, bài viết và tư liệu mới được lưu dưới thư mục `family-platform/<clanId>/...`.
- Ảnh đã tải lên trước đây không tự di chuyển; việc chuyển ảnh cũ cần kế hoạch riêng để cập nhật URL và public ID.
