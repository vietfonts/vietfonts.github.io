# Font Lab static browser

Frontend nằm trong subfolder `fontlab/static-web/`, tham chiếu layout tối từ ảnh và HTML/CSS mẫu: thanh search cố định, sidebar cuộn độc lập, thẻ font dạng list/grid và ảnh mẫu. Nhãn và bộ lọc lấy từ taxonomy Font Lab, không hardcode các tag của website mẫu. Không cần Flask khi deploy. Orama 3.1.18 được bundle sẵn; không tải thư viện hoặc tracker từ CDN.

## Export và chạy

1. Khởi động Font Lab bằng `core_app.py` hoặc `app.py` như bình thường.
2. Ở tab **Import**, mở **Static export fields & sliders**. Chọn trường và số bậc cho từng chỉ số float.
3. Bấm **Export database**. Thư mục `general.export_dir` (mặc định `dist/`) sẽ có `index.html`, `styles.css`, `assets/`, `manifest.json`, taxonomy, JSON shards và ảnh mẫu.
4. Upload toàn bộ thư mục output lên hosting tĩnh (kể cả khi đặt dưới subpath). Để thử trên máy, dùng `python3 -m http.server --directory dist 8080` từ thư mục Font Lab. Phải phục vụ qua HTTP(S); mở bằng `file://` không hỗ trợ fetch dữ liệu.

`static-web/` chứa mã nguồn giao diện; thư mục output chứa website hoàn chỉnh sau khi export. Không cần npm trên hosting. Export không copy file font, chỉ copy ảnh preview. Không thể nhập chuỗi preview mới bằng font gốc; thanh phụ lọc tên các kết quả đang tìm.

Lựa chọn hiện tại lưu trong `fontlab.exportOptions` ở localStorage. 20 lần export thành công gần nhất lưu trong `fontlab.exportHistory`; dropdown cho phép khôi phục bộ trường và số bậc cũ. Đây là tùy chọn riêng của trình duyệt, không ghi vào database hoặc file settings.

Dữ liệu phía client lưu trong IndexedDB `fontlab-static`, phân biệt theo URL manifest và version. Khi version đổi, client tải lại shards và thay cache. Khi storage bị chặn/hết dung lượng, web vẫn hoạt động với dữ liệu trong RAM. Client dựng index Orama từ schema và documents sau khi tải/khôi phục dữ liệu. Không yêu cầu dịch vụ tìm kiếm bên ngoài.

## Cú pháp search

Các field khác nhau và từ tìm kiếm kết hợp bằng **AND**; các option cùng field kết hợp bằng **OR**. Dấu trừ loại kết quả. Các cụm giữa dấu `"` là một item, phần ngoài dấu ngoặc kép tách theo khoảng trắng. Hỗ trợ quote trong giá trị field, quote nguyên tag và escape `\"`. Tiếng Việt được bỏ dấu (kể cả đ → d) ở cả exact và fuzzy search.

| Query | Ý nghĩa |
| --- | --- |
| `nao ca` hoặc `search: nao ca` | Fuzzy search các từ trong trường `search` gộp sẵn từ metadata/text đã chọn export |
| `"não cá"` | Cụm chính xác, đúng thứ tự và ranh giới từ; không fuzzy |
| `name:"nao ca"` | Cụm chính xác chỉ trong name, có thể khớp `Não Cá` |
| `family:humanist` | Fuzzy trong family; cũng hỗ trợ name, style, author, collection, desc |
| `-display` hoặc `- display` | Loại item fuzzy |
| `-"display font"` hoặc `- "display font"` | Loại cụm chính xác |
| `italic` / `-italic` | Bool true / false; không có item thì không lọc. Font chưa biết bool không được tính là false |
| `italic:false` | Cách viết tường minh tương đương `-italic` |
| `layout:sans` hoặc `"layout:sans"` | Lọc choice theo key; label/alias trong taxonomy cũng được nhận diện |
| `language:vietnamese language:english` | Multi khớp **một trong hai** option |
| `note:friendly` / `note:"than thien"` | Text attribute: fuzzy / exact trong chính field text đó |
| `contrast:10..50` | Khoảng slider bao gồm hai đầu; float dùng bậc chuẩn hóa, int dùng số gốc |

Các key ví dụ chỉ hoạt động khi có trong taxonomy được export. Mỗi fuzzy item dùng Orama với tolerance 1 (2 cho item dài hơn 7 ký tự). Search không có dấu ngoặc kép có thể khớp tiền tố và lỗi gõ; cụm có ngoặc kép dùng so khớp cụm riêng, không chuyển qua fuzzy.

Sidebar đọc lại query sau mỗi thay đổi. Bool và choice hai option dùng **một nút** tuần hoàn Any → True → False → Any hoặc Any → A → B → Any. Các field kiểu buttons liên tiếp xếp lưới 3 cột trong cùng block. Chế độ choices hiển thị riêng từng lựa chọn. Single và multi đều cho chọn nhiều option cùng key để kết hợp OR; xem chu kỳ cộng/trừ trong tài liệu bộ lọc mới. Chỉnh slider sẽ ghi `key:min..max` vào search; Reset range xóa điều kiện đó. Ô search có gợi ý tag, phím ↑/↓ và Enter; Escape đóng gợi ý. Nút Reset all xóa cả query và bộ lọc tên phụ. Query cũng lưu trên URL `?q=…` để reload/chia sẻ.

Ảnh chỉ được tải khi gần viewport bằng IntersectionObserver + `loading="lazy"`, có `decoding="async"`. Kết quả dựng 60 thẻ mỗi lần, nút Load more tải thêm, dùng `content-visibility` cho phần ngoài màn hình. Search vẫn xét toàn bộ dataset, không chỉ trang đang hiển thị.

## Định dạng export

`GET /api/export/fields` trả về trường được phép chọn. `POST /api/export` nhận JSON:

```json
{
  "fields": ["name", "family", "img", "tags.italic", "tags.language", "n.contrast", "t.note"],
  "normalize": {"n.contrast": 100}
}
```

Bỏ `fields` để export tất cả, `fields: []` để export chỉ ID và các trường search/tag rỗng. Field luôn có ID. `tags.KEY` chọn bool/choice; `n.KEY` chọn float/int; `t.KEY` chọn text. Chỉ các tag accepted được xuất. Giá trị thiếu giữ thiếu, không biến thành 0 hoặc false. Search gộp chỉ chứa các trường đã chọn. Manifest giữ format 1 và thêm `fields`, `numeric`, schema Orama có `search` và `v`.

Với float, mỗi field mặc định có 100 bậc, có thể chọn riêng số nguyên 2–10000. Với `x` trong [min,max], giá trị slider là `1 + floor((x-min)/(max-min)*(levels-1) + 0.5)`. Nếu tất cả giá trị bằng nhau, dùng bậc 1. Giá trị gốc giữ trong `n.KEY`, số nguyên chuẩn hóa trong `v.KEY`. `manifest.numeric.KEY` có path, số bậc, min/max gốc và histogram cho sidebar. Các int khác Proportion không chuẩn hóa. Đổi số bậc cũng đổi version để cache được cập nhật.

Export ghi manifest cuối cùng theo cách atomic và giữ shards cũ theo cơ chế sẵn có của Font Lab. Nếu cần loại bỏ vật lý dữ liệu của các bản export trước, hãy export sang thư mục output mới/trống rồi thay toàn bộ website bằng bản đó.

## Phát triển frontend

Yêu cầu Node/npm để sửa và build bundle; ứng dụng Python và website đã build không cần Node.

```bash
cd fontlab/static-web
npm ci
npm test
npm run build
```

Commit `assets/app.js` cùng source và lockfile sau khi sửa JavaScript. CSS/HTML dùng trực tiếp nên không cần build. `assets/LICENSE-orama.txt` giữ thông báo bản quyền; `assets/Apache-2.0.txt` chứa license Orama. Các file upload chỉ dùng tham khảo bố cục; không nhúng JavaScript bên thứ ba của website mẫu.

Kiểm thử Python và Chromium từ `fontlab/`:

```bash
.venv/bin/python -m pytest -q
```

## Shape, ảnh lớn và đa ngôn ngữ

Nhóm **Shape** theo thứ tự Weight, Contrast, x-height, Proportion. Key trong DB không bị đổi để làm nhãn giao diện; xem [cấu hình đo và migration](../docs/CORE_FIELDS.md). Proportion là số nguyên px nhưng cũng được chuẩn hóa khi export. Bậc x-height và Contrast đảo chiều tương ứng với nhãn Small → Large và High → Even.

Ở list, ảnh preview trải trong vùng xem rộng và giữ toàn dòng. Ở grid, ảnh phóng theo chiều cao, neo bên trái và crop phần đuôi bị overflow. Bấm card (hoặc Enter/Space khi focus) mở dialog với ảnh lớn và toàn bộ metadata/tag/giá trị số/text đã export. Các nút tag trên card vẫn lọc trực tiếp. Ảnh nhỏ gốc sẽ được phóng lên, không được tạo thêm chi tiết giả.

Nguồn dịch tiện chỉnh sửa nằm tại `locales/en.json`, `locales/vi.json`:

```json
{
  "name": "Tiếng Việt",
  "ui": {"shape": "Hình dáng"},
  "attributes": {
    "all_cap": {
      "label": "Toàn chữ hoa",
      "description": ["Giải thích dòng thứ nhất.", "Giải thích dòng thứ hai."]
    }
  },
  "options": {"spacing": {"separatex2": "Tách nhiều thành phần"}}
}
```

`description` là mảng chuỗi, hiển thị thành các gạch đầu dòng khi hover/focus tag hoặc tiêu đề slider. Label thuộc tính, label option, tag trên card, dialog và gợi ý tag cùng dùng bộ dịch này. Language selector hoạt động cả desktop và mobile; lựa chọn lưu tại `fontlab.static.language`.

Export đóng gói các JSON thành `locales/{code}.{hash}.json` và ghi đường dẫn trong `manifest.languages`; đổi bản dịch đổi version export. Bổ sung trường custom trong JSON nếu cần dịch riêng; trường chưa dịch fallback sang tiếng Anh rồi tên/key. Các guide của tag custom có thể được đưa vào tooltip tiếng Anh trong bản export, vì vậy chỉ đặt nội dung công khai trong guide. Không export toàn bộ settings hoặc credential.

Giao diện có thể hiển thị tiếng Việt, nhưng taxonomy/index/query luôn dùng key và option tiếng Anh. Có thể nhập `"Toàn chữ hoa"`, `"Liên kết ký tự":"Tách nhiều thành phần"` hoặc `"Độ đậm":10..50`; parser nhận alias trong cả hai bộ dịch và đổi về `all_cap`, `spacing:separatex2`, `stroke_radius:10..50`. Với nhãn chứa khoảng trắng, cần đặt trong ngoặc kép. Tên/mô tả tự do của font vẫn giữ nguyên nội dung; không dịch tự động nội dung dữ liệu.

Preview mới và ảnh cũ được chuyển sang WebP khi export; xem [PREVIEW_WEBP.md](../docs/PREVIEW_WEBP.md) về nén, giới hạn 2000×1080 và tương thích JPEG.

Cập nhật bố cục block lồng, renderer, chu kỳ chọn/trừ và zoom ảnh: [STATIC_FILTERS.md](../docs/STATIC_FILTERS.md). Bố cục được snapshot trong `manifest.filters`.

Xem [AI search cục bộ, Google Form và nhập Excel](../docs/AI_SEARCH_AND_FEEDBACK.md) để cài model, tạo vector, cấu hình form và xử lý phản hồi.

Nút tải font trên card/dialog dùng URL công khai cấu hình riêng theo root folder trong Report. Xem [hướng dẫn Download](../docs/FONT_DOWNLOADS.md).

## Điện thoại và dialog

Trên màn hình rộng tối đa 700px, search nằm riêng một hàng. Bộ lọc mở như drawer có backdrop: chạm ngoài, nút × hoặc Back sẽ đóng bộ lọc, không mở card bên dưới. Trang nền được khóa cuộn và focus; các giải thích mở riêng bằng nút ⓘ trên thiết bị cảm ứng. Desktop giữ sidebar và tooltip khi hover hoặc dùng bàn phím.

Dialog font và hướng dẫn cũng đóng bằng Back/Escape hoặc chạm backdrop. Nút đóng và tiêu đề luôn ở đầu vùng cuộn. List trên điện thoại dùng ảnh mẫu gọn, grid dùng ảnh lớn và crop phần đuôi; slider zoom chỉ thay đổi ảnh trong kết quả, không thay chữ hoặc ảnh dialog.

Pencil mặc định ẩn mỗi lần mở font. Bấm **Edit / Chỉnh sửa** bên phải, cùng hàng với **Download / Tải font**, để bật/tắt pencil. Nút Edit chỉ xuất hiện khi có liên kết Google Form hợp lệ cho các trường đó. Download được tăng gấp đôi cỡ chữ, padding và border; màu vẫn theo giao diện tối.

Sau khi cập nhật frontend, export lại và upload output để cập nhật đồng bộ `index.html`, `styles.css`, bundle và bản dịch được tham chiếu trong manifest. Không cần đo lại font hoặc tạo lại embedding cho thay đổi giao diện này.
