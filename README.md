# Family App - Quản lý gia phả họ Lê Công. Linh An

Ứng dụng web quản lý thành viên, quan hệ gia đình, cây gia phả, sổ gia phả, tin tức, sự kiện và kho tư liệu của dòng họ Lê Công.

## Chức năng

### Gia phả

- Quản lý hồ sơ thành viên, ảnh và thông tin cuộc đời.
- Quản lý quan hệ cha, mẹ, vợ/chồng và con.
- Hiển thị cây gia phả theo thế hệ.
- Tra cứu thành viên và quan hệ gia đình.
- Quản lý nội dung sổ gia phả điện tử.
### Tin tức và tư liệu 
=======
### Tin tức và tư liệu 
- Đăng tin tức và quản lý sự kiện dòng họ.
- Lưu trữ hình ảnh, văn bản, PDF và video.
- Gắn thông tin mô tả cho từng tư liệu.

### Nhập, xuất và đồng bộ...

- Nhập và xuất dữ liệu CSV, Excel và GEDCOM.
- Đồng bộ dữ liệu với Google Sheets.
- Xuất PDF sổ gia phả, cây gia phả và phả đồ truyền thống.

### Tài khoản và trợ lý

- Đăng nhập bằng tài khoản và phân quyền người dùng.
- Quản lý hoạt động thay đổi dữ liệu thành viên.
- Tra cứu và thống kê thông tin gia phả.

### Công nghệ.

| Nhóm | Công nghệ |
|---|---|
| Runtime | Node.js 18 trở lên |
| Backend | Express |
| Cơ sở dữ liệu | MongoDB, Mongoose |
| Xác thực | JSON Web Token, bcryptjs |
| Frontend | HTML, CSS, JavaScript trong `public/` |
| Giao diện | Tabler |
| Đồ họa | D3 và các bộ hiển thị phả đồ |
| PDF | `@react-pdf/renderer`, esbuild |
| Tệp tin | Multer, Cloudinary |
| Tích hợp | Google APIs, OpenAI API |
| Kiểm thử | Node.js test runner |

## Cài đặt
ew
### Yêu cầu

- Node.js 18 trở lên
- npm
- MongoDB local hoặc MongoDB Atlas
- Git

### Chạy local

```bash
git clone https://github.com/lecong12/family-app.git
cd family-app
npm ci
npm start
```

Mở `http://localhost:3000`. Khi cần cài lại dependencies mà không dùng lockfile:

```bash
npm install
```

### Biến môi trường

Tạo tệp `.env` ở thư mục gốc:

```dotenv
NODE_ENV=development
PORT=3000
MONGO_URI=
MONGO_SERVER_SELECTION_TIMEOUT_MS=10000
MONGO_MAX_POOL_SIZE=10
JWT_SECRET=

CLOUDINARY_CLOUD_NAME=
CLOUDINARY_API_KEY=
CLOUDINARY_API_SECRET=

GOOGLE_SHEET_ID=
GOOGLE_CLIENT_EMAIL=
GOOGLE_PRIVATE_KEY=

OPENAI_API_KEY=
OPENAI_MODEL=
```

**Cấu hình MongoDB riêng cho family-platform:**

- `MONGO_URI` phải trỏ đến database có tên chính xác `family_platform_db`.
- Dùng database user riêng `family_platform_user`; không dùng tài khoản hoặc URI của `family-app`.
- Nếu mật khẩu có ký tự đặc biệt trong URI (ví dụ `@`, `#`, `/`, `:`), cần URL-encode các ký tự đó.
- Ứng dụng từ chối URI không trỏ đến `family_platform_db`.
- `MONGO_SERVER_SELECTION_TIMEOUT_MS` là thời gian chờ máy chủ MongoDB, mặc định 10000 ms.
- `MONGO_MAX_POOL_SIZE` là số kết nối tối đa trong pool, mặc định 10.

Chỉ cấu hình tích hợp đang sử dụng. Không commit `.env` hoặc secret.

## Lệnh

| Lệnh | Chức năng |
|---|---|
| `npm ci` | Cài dependencies từ lockfile |
| `npm install` | Cài hoặc cập nhật dependencies |
| `npm start` | Chạy ứng dụng |
| `npm run build` | Build các bộ xuất PDF |
| `npm test` | Chạy bộ kiểm thử |

## Kiến trúc

```text
Trình duyệt
    |
    v
public/ - giao diện và tài nguyên tĩnh
    |
    v
server.js - Express và kết nối MongoDB
    |
    +-- routes/ - API theo miền chức năng
    +-- models/ - schema Mongoose
    +-- middleware/ - xác thực và tải tệp
    +-- utils/ - xử lý nghiệp vụ và tích hợp
    |
    v
MongoDB
```

Các API có thể kết nối Cloudinary, Google Sheets và OpenAI.

## Cấu trúc thư mục

```text
family-app/
  server.js
  package.json
  package-lock.json
  routes/
  models/
  middleware/
  utils/
  scripts/
  public/
  test/
  APPSCRIPGIAPHA/
  vercel.json
  render.yaml
```

## Triển khai...

Repository có cấu hình cho Vercel và Render.

Trước khi triển khai:

1. Kiểm tra branch, commit và biến môi trường.
2. Cấu hình `MONGO_URI` và các secret bắt buộc.
3. Chạy `npm run build` và `npm test`.
4. Sao lưu MongoDB nếu thay đổi dữ liệu hoặc schema.
5. Kiểm tra endpoint `/health` và `/status`.

## Kiểm thử

```bash
npm test
npm run build
```

Bộ kiểm thử nằm trong thư mục `test/`. Thêm test cho logic hoặc luồng bị ảnh hưởng khi sửa chức năng.

## Tài liệu kỹ thuật

Xem [Land.md](./Land.md) để biết yêu cầu, nguyên tắc bảo toàn dữ liệu, tiêu chí nghiệm thu và lộ trình phát triển.
