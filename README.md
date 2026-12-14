# Note

Tờ giấy nháp ghim ở góc phải dưới màn hình Windows. Ghi nhanh như giấy thật, lật trang bằng góc giấy, trong suốt hoàn toàn và cho chuột đi xuyên qua để dùng các ứng dụng phía sau.

![Biểu tượng](src-tauri/icons/128x128.png)

## Tải về và cài đặt

1. Vào trang [Releases](../../releases/latest).
2. Tải file `Note_x.y.z_x64-setup.exe` và mở để cài (không cần quyền quản trị).
3. Tờ giấy hiện ở góc phải dưới màn hình. Từ lần sau, Note tự khởi động cùng Windows.

> Windows có thể hiện cảnh báo SmartScreen vì bộ cài chưa được ký số. Bấm **More info → Run anyway** để cài.

## Cách dùng

| Thao tác | Cách làm |
| --- | --- |
| Viết ghi chú | Gõ thẳng lên giấy. Mọi thứ tự lưu ngay, không cần bấm lưu. |
| Lật sang tờ sau | Nắm góc dưới bên phải kéo sang trái, hoặc chạm nhẹ vào góc, hoặc `Ctrl+PageDown`. Lật qua tờ cuối sẽ có tờ mới. |
| Lật về tờ trước | Nắm góc dưới bên trái kéo sang phải, hoặc `Ctrl+PageUp`. |
| Trong suốt | Núm giọt nước hoặc `Ctrl+Alt+T`. Kéo thanh độ đục từ 0% (chỉ còn chữ) đến 90%. |
| Thao tác xuyên qua | Núm con trỏ hoặc `Ctrl+Alt+X`. Chuột đi thẳng xuống ứng dụng phía sau. Bấm `Ctrl+Alt+X` lần nữa để tắt. |
| Cất xuống / mở lại | Núm mũi tên hoặc `Ctrl+Alt+N`. Tờ giấy thu thành một tab nhỏ ở góc. |
| Đổi loại giấy | Bấm các mẩu giấy ở chân trang: vở kem, kraft, bạc hà, hồng, bảng phấn. |
| Di chuyển | Kéo phần tiêu đề "Giấy nháp". Menu ở khay hệ thống có mục "Về góc phải dưới". |
| Thoát / tắt tự khởi động | Chuột phải biểu tượng Note ở khay hệ thống (góc phải taskbar). |

Dữ liệu nằm ở `%APPDATA%\io.github.ndh17012003.note\notes.json`.

## Phát triển

Cần [Rust](https://rustup.rs), Node.js 22 và WebView2 (có sẵn trên Windows 10/11).

```bash
npm install
npm run dev     # chạy thử
npm run build   # tạo bộ cài trong src-tauri/target/release/bundle
```

Giao diện là HTML/CSS/JS thuần trong `src/`, phần hệ thống (cửa sổ trong suốt, xuyên chuột, phím tắt, khay hệ thống, tự khởi động, lưu file) ở `src-tauri/src/lib.rs`. Có thể mở `src/index.html` trực tiếp trong trình duyệt để xem giao diện (khi đó dữ liệu lưu trong localStorage).

## Phát hành bản mới

Tăng `version` trong `src-tauri/tauri.conf.json`, rồi đẩy tag `vX.Y.Z`. GitHub Actions sẽ build bộ cài Windows và tạo Release.

## Giấy phép font

Patrick Hand và Be Vietnam Pro dùng giấy phép SIL Open Font License (xem `src/fonts/`).
