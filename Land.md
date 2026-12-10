# Family App - Đặc tả và kế hoạch phát triển

Tài liệu này quy định yêu cầu, nguyên tắc bảo toàn dữ liệu, tiêu chí nghiệm thu và thứ tự phát triển của Family App.

## 1. Phạm viả, sổ gia phả, tin tức, sự kiện và tư liệu của dòng họ Lê Công.

Hệ thống hiện phục vụ một dòng họ. Không chuyển sang SaaS đa dòng họ, không thay thế MongoDB, JWT/bcrypt hoặc hạ tầng đang dùng khi chưa có yêu cầu và phê duyệt.

Ưu tiên hàng đầu:

1. Bảo toàn dữ liệu và quan hệ gia phả.
2. Giữ đúng mã thành viên và các liên kết cha, mẹ, vợ/chồng, con.
3. Phân quyền an toàn ở backend.
4. Không làm gián đoạn website.
5. Có thể kiểm thử, khôi phục và mở rộng.

## 2. Cơ sở tài liệu

| Tài liệu hoặc nguồn | Vai trò |
|---|---|
| `README.md` | Giới thiệu dự án, cài đặt, chạy và triển khai |
| `Land.md` | Yêu cầu, nguyên tắc kỹ thuật và kế hoạch |
| Mã nguồn | Căn cứ xác định hành vi hiện tại |
| `package.json` | Scripts và dependencies |
| `test/` | Kiểm thử hành vi |

Khi tài liệu và mã nguồn khác nhau, kiểm tra implementation và test liên quan trước khi kết luận. Ghi nhận sai lệch thay vì tự động tuyên bố tài liệu hoặc chức năng là đúng.

## 3. Kiến trúc hiện tại

- Node.js và Express.
- MongoDB và Mongoose.
- JWT và bcryptjs.
- Frontend HTML, CSS, JavaScript trong `public/`.
- Cloudinary cho tệp và ảnh.
- Google Sheets cho đồng bộ.
- OpenAI API cho trợ lý tra cứu.
- `@react-pdf/renderer` và esbuild cho PDF.
- Vercel hoặc Render cho triển khai.

Các tích hợp chỉ hoạt động khi cấu hình biến môi trường tương ứng.

Nguyên tắc thay đổi:

- Sửa đúng phạm vi nhỏ nhất nhưng đầy đủ.
- Tái sử dụng code và luồng dữ liệu hiện có.
- Giữ tương thích API, schema và giao diện.
- Không tạo luồng xử lý trùng nhau với kết quả khác nhau.
- Bổ sung test với thay đổi logic.
- Không che giấu lỗi bằng `catch` rỗng hoặc kết quả giả.
- Không xóa code cũ nếu chưa xác định code không còn được tham chiếu.

## 4. Dữ liệu gia phả

Các trường quan trọng gồm:

| Trường | Ý nghĩa |
|---|---|
| `id` | Mã thành viên nghiệp vụ |
| `full_name` | Họ tên |
| `gender` | Giới tính |
| `birth_date` | Ngày sinh |
| `death_date` | Ngày mất |
| `is_live` | Trạng thái còn sống |
| `fid` | Người cha |
| `mid` | Người mẹ |
| `pid` | Vợ/chồng theo cấu trúc hiện tại |
| `generation` | Thế hệ |
| `order` | Thứ tự trong gia đình hoặc nhánh |
| `branch` | Chi/phái |
| `address` | Địa chỉ |
| `phone` | Số điện thoại |
| `job` | Nghề nghiệp |
| `note` | Ghi chú |
| `image` | Ảnh |
| `biography` | Tiểu sử |

Bảng trên không thay thế schema Mongoose. Trước khi đổi trường phải kiểm tra model, dữ liệu thật, API, frontend, import/export và Google Sheets.

### Quy tắc bảo toàn

- Không thay đổi hoặc đánh lại `id`.
- Không đổi tên `fid`, `mid`, `pid`.
- Không ghép hồ sơ chỉ vì trùng họ tên.
- Không suy diễn quan hệ khi thiếu dữ liệu liên kết.
- Kiểm tra cấu trúc lưu nhiều vợ/chồng và thứ tự phối ngẫu.
- Không tính lại `generation`, `order`, `branch` hàng loạt nếu chưa xác nhận quy tắc.
- Phân biệt dữ liệu trống, chưa rõ và sai.
- Thao tác hàng loạt phải có xem trước, số bản ghi bị ảnh hưởng và phương án khôi phục.

### Ngày tháng

Kiểm tra cách lưu ngày sinh, ngày mất và ngày giỗ trước khi chuyển đổi.

- Bảo toàn chuỗi ngày gốc nếu có quy ước âm lịch.
- Không chuẩn hóa hàng loạt khi chưa xác nhận schema.
- Kiểm thử tháng nhuận, ngày lệch, dữ liệu thiếu và định dạng sai.

## 5. Thành viên và quan hệ

Yêu cầu cho quản lý thành viên:

- Thêm, xem, sửa và xóa theo quyền.
- Bảo toàn mã thành viên.
- Kiểm tra cha, mẹ, vợ/chồng và con.
- Hỗ trợ nhiều quan hệ hôn nhân theo mô hình hiện tại.
- Kiểm soát thứ tự anh chị em và phối ngẫu.
- Quản lý ảnh và tiểu sử.
- Báo lỗi rõ ràng, không tự sửa dữ liệu ngầm.

Phải kiểm thử:

- Một và nhiều vợ/chồng.
- Con cùng cha/mẹ, cùng cha khác mẹ, cùng mẹ khác cha.
- Thiếu cha, mẹ hoặc liên kết không tồn tại.
- Thành viên tự liên kết hoặc tạo vòng lặp.
- Tên trùng, tên dài và tên tiếng Việt có dấu.
- Người còn sống và đã mất.

## 6. Cây gia phả và phả đồ

### Yêu cầu

- Phản ánh đúng liên kết đã lưu.
- Không suy đoán quan hệ.
- Hiển thị thế hệ, gia đình và chi/phái.
- Có thông báo khi dữ liệu không đủ để dựng nhánh.
- Không để lỗi phả đồ làm hỏng quản lý thành viên.

### Bố cục

- Ưu tiên cấu trúc gia đình thay vì xếp thành viên theo hàng thế hệ.
- Đặt vợ/chồng trong đúng cụm gia đình.
- Nối con với đúng cặp cha/mẹ.
- Tránh chồng thẻ, nhãn và đường nối.
- Duy trì khoảng cách phù hợp khi có nhiều hậu duệ.
- Với PDF nhiều trang, giữ liên tục nhánh và dấu ghép trang.
- Kiểm tra bằng render PDF thực tế, không chỉ dựa vào build thành công.

### Tra cứu quan hệ

- Chỉ kết luận theo đường liên kết có căn cứ.
- Hiển thị tổ tiên chung và thế hệ trung gian khi dữ liệu đủ.
- Nêu rõ giới hạn khi thiếu liên kết.
- Không kết luận hai người không có quan hệ chỉ vì chưa tìm được đường nối.

## 7. Sổ gia phả và PDF

Các khu vực cần kiểm thử riêng:

- Sổ gia phả điện tử.
- PDF sổ gia phả.
- PDF cây gia phả.
- Poster phả đồ truyền thống.
- Phả đồ truyền thống nhiều tờ ghép.

Yêu cầu:

- Giữ thứ tự phần, font tiếng Việt, ảnh và tỷ lệ trang.
- Kiểm tra khổ giấy, hướng giấy, lề, ngắt trang và số trang.
- Với poster ghép, giữ vùng chồng mép và dấu căn chỉnh.
- Dùng dữ liệu giả có nhiều thế hệ, nhiều vợ/chồng, tên dài và nhánh lớn.
- Không thay thế bộ xuất đang hoạt động khi chưa có kiểm thử tương đương.

## 8. Tin tức, sự kiện và kho tư liệu

### Tin tức và sự kiện

- Kiểm tra quyền tạo, sửa, xóa và xem.
- Kiểm tra desktop và mobile.
- Không mất dữ liệu cũ khi bổ sung trường.
- Kiểm tra ngày, ảnh và liên kết.

### Kho tư liệu

- Kiểm tra quyền server cho xem, thêm, sửa và xóa.
- Kiểm tra loại tệp, MIME, dung lượng và lỗi upload.
- Kiểm tra metadata, mô tả, nguồn, thời kỳ, chi/phái và thành viên liên quan theo schema thực tế.
- Không xóa tệp Cloudinary trước khi xác định bản ghi còn tham chiếu.
- Không xóa metadata khi thao tác tệp chưa hoàn tất an toàn.
- Tránh xóa tài nguyên đang được hồ sơ khác sử dụng.

## 9. Tài khoản và phân quyền

Vai trò hiện có có thể gồm Owner, Admin, Trưởng phái và Viewer. Phải xác minh vai trò và middleware thực tế trước khi sửa.

- Mọi API ghi dữ liệu phải xác thực và phân quyền ở backend.
- Ẩn nút không thay thế kiểm tra quyền server.
- Không tin role, branch hoặc memberId do client gửi.
- Xác minh phạm vi Trưởng phái trên server.
- Thu hồi quyền phải có hiệu lực trong cơ chế xác thực hiện tại.
- Không bật đăng ký công khai hoặc đổi chính sách tài khoản khi chưa có yêu cầu.
- Kiểm thử quyền cho phép và từ chối của từng vai trò.

## 10. Nhập, xuất và đồng bộ

### CSV, Excel và GEDCOM

- Kiểm tra encoding, BOM, dấu phân cách và tiếng Việt.
- Báo dòng lỗi và nguyên nhân.
- Xác định chế độ thêm mới, cập nhật hoặc thay thế.
- Không xóa thành viên không xuất hiện trong tệp nhập trừ khi có yêu cầu thay thế rõ ràng.
- Kiểm tra ID thiếu, trùng, không tồn tại và quan hệ sai.
- Kiểm thử tệp rỗng, tệp lớn và dữ liệu ngày tháng.

### Google Sheets

- Kiểm tra đúng spreadsheet, sheet, header và thứ tự cột.
- Không đổi tên cột hoặc tạo lại sheet đang được dùng.
- Kiểm thử cả chiều MongoDB → Sheets và Sheets → MongoDB nếu triển khai cả hai chiều.
- Ghi log thời điểm, số bản ghi thành công/thất bại và lỗi.
- Chống chạy trùng các tác vụ ghi cùng dữ liệu.
- Cấp quyền service account theo đúng thao tác đọc/ghi.

### Cron và tác vụ nền

- Đọc cấu hình cron hiện tại trong repository.
- Bảo vệ endpoint bằng secret phù hợp.
- Đảm bảo tác vụ idempotent hoặc có cơ chế chống chạy trùng.
- Ghi log kết quả và lỗi.
- Không đổi lịch Production ngoài yêu cầu.

## 11. Trợ lý tra cứu

- Ưu tiên tính toán từ dữ liệu và quy tắc nội bộ.
- Trợ lý mặc định chỉ đọc.
- Không thêm, sửa hoặc xóa dữ liệu.
- Không suy đoán quan hệ khi thiếu liên kết.
- Phân biệt kết quả tính trực tiếp với nội dung AI diễn giải.
- Chỉ gửi dữ liệu tối thiểu cần thiết.
- Không gửi thông tin cá nhân không liên quan đến câu hỏi.
- Nêu giới hạn và khả năng sai của phần diễn giải.
- Không thêm dịch vụ hay chi phí ngoài khi chưa được chấp thuận.

## 12. Bảo mật

- Xác thực và phân quyền ở backend.
- Validate dữ liệu đầu vào ở server.
- Không commit secret vào Git.
- Không log mật khẩu, JWT, API key hoặc dữ liệu cá nhân không cần thiết.
- Kiểm soát CORS theo domain triển khai.
- Giới hạn kích thước request và upload.
- Escape dữ liệu người dùng khi hiển thị.
- Kiểm tra MIME và quyền tải tệp.
- Không công khai địa chỉ, số điện thoại, ảnh hoặc tư liệu riêng tư.
- Không tạo public link nếu chưa có yêu cầu.
- Giới hạn dữ liệu gửi tới dịch vụ AI.

## 13. Kiểm tra toàn vẹn dữ liệu

Các trường hợp cần phát hiện:

- ID thiếu hoặc trùng.
- Liên kết cha, mẹ, vợ/chồng không tồn tại.
- Tự liên kết hoặc quan hệ vòng lặp.
- Thế hệ hoặc thứ tự không hợp lệ.
- Ngày mất trước ngày sinh.
- Trạng thái còn sống mâu thuẫn với ngày mất.
- Trường quan trọng bị thiếu.
- Quan hệ không nhất quán giữa import/export.

Quy tắc xử lý:

- Chẩn đoán mặc định chỉ đọc.
- Phân biệt lỗi chắc chắn, cảnh báo và dữ liệu thiếu.
- Không tự sửa hàng loạt.
- Trước khi sửa phải có preview, số bản ghi ảnh hưởng, backup và xác nhận.
- Chỉ Admin/Owner được phép chạy thao tác chẩn đoán hoặc sửa dữ liệu nhạy cảm khi quyền thực tế cho phép.

## 14. Sao lưu và khôi phục

Trước thay đổi dữ liệu:

1. Xác định database và môi trường.
2. Tạo backup có thể khôi phục.
3. Kiểm tra backup ở môi trường thử khi phù hợp.
4. Xác định trường và số bản ghi bị ảnh hưởng.
5. Chuẩn bị migration có thể kiểm soát.
6. Chuẩn bị rollback.
7. Chỉ thao tác Production khi có yêu cầu hoặc phê duyệt.

Không chạy script xóa, cập nhật hàng loạt hoặc migration trên Production chỉ vì test local thành công.

## 15. Kiểm thử

Scripts thực tế được khai báo trong `package.json`:

```bash
npm test
npm run build
npm start
```

Ma trận kiểm thử:

| Nhóm | Nội dung |
|---|---|
| Tài khoản | Đăng nhập, token sai/hết hạn, thu hồi quyền |
| Phân quyền | Owner, Admin, Trưởng phái, Viewer |
| Thành viên | CRUD, ID, validation |
| Quan hệ | Cha, mẹ, vợ/chồng, nhiều vợ/chồng, vòng lặp |
| Thế hệ | Đời, thứ tự, nhánh |
| Nhập xuất | CSV, Excel, GEDCOM, tiếng Việt |
| Google Sheets | Đồng bộ, quyền, chạy trùng, ghi đè |
| Cloudinary | Upload, thay/xóa tệp, URL cũ |
| Tư liệu | Metadata, quyền, tệp, liên kết |
| Sổ gia phả | Nội dung, quyền, PDF |
| Cây/PDF | Quan hệ, bố cục, nhiều trang, dữ liệu lớn |
| Trợ lý | Chỉ đọc, dữ liệu tối thiểu |
| Cron | Secret, chống chạy trùng, log |

Bộ dữ liệu test nên tách khỏi Production và bao gồm nhiều thế hệ, nhiều chi/phái, nhiều vợ/chồng, tên trùng/dài, thiếu cha/mẹ, ID trùng và quan hệ vòng lặp.

Một thay đổi được coi là hoàn thành khi:

- Đúng yêu cầu và phạm vi.
- Không đổi ID hoặc sai quan hệ.
- API, dữ liệu và quyền liên quan được kiểm tra.
- Test liên quan và build đạt.
- Giao diện desktop/mobile được kiểm tra nếu có thay đổi.
- PDF được mở và render thực tế nếu có thay đổi bộ xuất.
- Có báo cáo tệp sửa, test và giới hạn còn lại.

## 16. Quy trình thay đổi

1. Kiểm tra branch, commit và `git status`.
2. Đọc README, Land và code/test liên quan.
3. Xác định schema, API, middleware và luồng dữ liệu.
4. Nêu phạm vi và test trước khi sửa.
5. Thực hiện thay đổi nhỏ, giữ tương thích.
6. Chạy diff, test và build liên quan.
7. Kiểm tra luồng bị ảnh hưởng bằng dữ liệu thử.
8. Không tự deploy, migration hoặc push khi chưa được yêu cầu.
9. Báo cáo tệp đã sửa, kết quả test và rủi ro còn lại.

## 17. Lộ trình

Lộ trình chỉ là thứ tự ưu tiên đề xuất. Đối chiếu code và trạng thái Git trước mỗi giai đoạn để tránh làm lại chức năng đã hoàn thành.

### Giai đoạn 1 - Nền an toàn

- Rà soát models, API và middleware.
- Thiết lập bộ dữ liệu test.
- Hoàn thiện quy trình backup/restore.
- Chốt quy tắc ID, quan hệ, đời và thứ tự.

### Giai đoạn 2 - Toàn vẹn dữ liệu và phân quyền

- Hoàn thiện chẩn đoán dữ liệu.
- Kiểm thử các API thêm/sửa/xóa.
- Kiểm thử quyền Trưởng phái.
- Kiểm thử import và ID trùng.
- Ghi nhận lịch sử thay đổi nếu schema và nghiệp vụ cho phép.

### Giai đoạn 3 - Thành viên và phả hệ

- Hoàn thiện form thành viên.
- Kiểm tra hiển thị cha/mẹ/vợ/chồng.
- Chuẩn hóa quy tắc đời và thứ tự theo dữ liệu đã xác nhận.
- Cải thiện tra cứu quan hệ.

### Giai đoạn 4 - Cây, sổ gia phả và PDF

- Tối ưu bố cục cây và phân nhánh.
- Hoàn thiện sổ gia phả điện tử.
- Hoàn thiện PDF cây nhiều trang và poster.
- Kiểm tra font, ngắt trang, nền và vùng ghép.

### Giai đoạn 5 - Tin tức và kho tư liệu

- Hoàn thiện phân loại và metadata.
- Kiểm tra upload/xóa Cloudinary.
- Kiểm tra quyền và liên kết thành viên/chi/phái.
- Bảo đảm nội dung xuất nhất quán.

### Giai đoạn 6 - Đồng bộ và vận hành

- Kiểm thử Google Sheets.
- Hoàn thiện log đồng bộ.
- Chống cron chạy trùng.
- Rà soát biến môi trường và cấu hình triển khai.
- Kiểm tra `/health` và `/status`.

### Giai đoạn 7 - Tối ưu có kiểm soát

- Tối ưu truy vấn MongoDB chỉ khi có số liệu.
- Giảm tải frontend và tối ưu mobile.
- Tối ưu PDF với dữ liệu lớn.
- Giới hạn dữ liệu gửi tới trợ lý AI.
- Chỉ bổ sung tính năng mới sau khi đánh giá tác động.

## 18. Không được tự ý thực hiện

- Chuyển MongoDB sang database khác.
- Thay JWT/bcrypt hoặc cơ chế tài khoản.
- Biến ứng dụng thành SaaS đa dòng họ.
- Đổi schema hoặc tên trường quan hệ.
- Đánh lại ID thành viên.
- Xóa dữ liệu, ảnh hoặc quan hệ hàng loạt khi chưa backup và xác nhận.
- Ghi dữ liệu giả vào Production.
- Đổi quyền Owner, Admin, Trưởng phái hoặc Viewer.
- Công khai dữ liệu thành viên, địa chỉ, số điện thoại hoặc tư liệu riêng tư.
- Thay thế bộ xuất PDF đang hoạt động trước khi kiểm thử tương đương.
- Chạy migration hoặc deploy Production ngoài phạm vi được giao.
- Thêm dịch vụ ngoài hoặc chi phí định kỳ khi chưa chấp thuận.
- Tuyên bố đã sửa, test, push hoặc deploy nếu chưa xác minh.

## 19. Cập nhật tài liệu

### Cập nhật README

Cập nhật khi thay đổi mục đích, phạm vi, công nghệ, cài đặt, cấu hình, lệnh, triển khai hoặc cấu trúc tổng quan.

Không đưa backlog, kế hoạch nội bộ và chi tiết nghiệm thu từ `Land.md` vào README.

### Cập nhật Land

Cập nhật khi có yêu cầu nghiệp vụ mới, quyết định kiến trúc được chấp thuận, thay đổi bảo toàn dữ liệu/bảo mật hoặc thay đổi tiêu chí/lộ trình.

Không đánh dấu hoàn thành chỉ dựa trên code đã viết. Ghi trạng thái và bằng chứng kiểm tra.
