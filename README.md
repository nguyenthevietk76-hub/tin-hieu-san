# Tín Hiệu Sàn

*Cảnh báo sớm rủi ro niêm yết* (tên cũ: Radar Niêm Yết, Hải Đăng)

Web app cảnh báo sớm rủi ro vi phạm quy định niêm yết của doanh nghiệp phi tài chính trên HOSE và HNX.

Dự án này **độc lập hoàn toàn** với `D:\NCKH_EWS`: nó chỉ **đọc** dữ liệu từ đó, mọi file sinh ra đều nằm trong
`D:\tin-hieu-san` (tên cũ `D:\EWS_Radar`). Không có file nào trong `D:\NCKH_EWS` bị tạo, sửa, xóa hay đổi tên.

## Chạy app

Cần Node.js 18+ và Python 3.11+ (pandas, scikit-learn).

```bash
cd D:\tin-hieu-san\app
npm install          # lần đầu
npm run build        # đóng gói vào app/dist
npm run preview      # mở http://localhost:4173
```

Hoặc nhấp đúp `start.bat`. Khi phát triển giao diện: `npm run dev` (http://localhost:5173, tự tải lại khi sửa code).

`app/dist` là một website tĩnh hoàn chỉnh: có thể đưa lên bất kỳ dịch vụ host tĩnh nào (Netlify, Vercel, GitHub Pages,
máy chủ nội bộ) mà không cần cấu hình thêm.

## Cập nhật dữ liệu

```bash
cd D:\tin-hieu-san
python pipeline/fetch_fin.py                    # tải BCTC năm từ Vietcap (VCI) vào pipeline/ext (~35 phút lần đầu)
python pipeline/fetch_fin.py --refresh          # tải lại toàn bộ (khi có BCTC năm mới)
python pipeline/build_data.py                   # đọc D:/NCKH_EWS + pipeline/ext, ghi app/public/data
python pipeline/build_data.py --refresh-text    # quét lại toàn bộ văn bản BCTN (~3 phút)
python pipeline/build_data.py --src E:/ban_sao  # dùng một bản sao dữ liệu khác
python pipeline/build_scorer.py                 # mô hình tuân thủ chung (chạy TRƯỚC build_data) → scorer.json
python pipeline/build_scorer.py --refresh       # tính lại đặc trưng văn bản của ~6.200 BCTN (~12 phút)
python pipeline/test_parity.py                  # kiểm tra bản JS và bản Python cho cùng đặc trưng
```

Sau đó chạy lại `npm run build`. Hoặc nhấp đúp `update_data.bat`.

## Tính năng

| Trang | Nội dung |
|---|---|
| Tổng quan | KPI, sự kiện theo năm và nhóm E1–E7, biện pháp, top doanh nghiệp rủi ro, sự kiện mới nhất |
| Chấm điểm BCTN | Tải lên một BCTN (PDF), đọc và OCR ngay trên trình duyệt, nhận diện mã/năm, ghép BCTC, xếp vào 4 nhóm rủi ro, giải thích yếu tố, đối chiếu thực tế; mục "Mô hình dự báo tốt đến đâu" |
| Sàng lọc rủi ro | Lọc theo sàn, ngành, mức rủi ro, trạng thái; sắp xếp; xuất CSV |
| Hồ sơ doanh nghiệp | Điểm tuân thủ / tài chính, yếu tố tác động, lịch sử điểm, dòng thời gian sự kiện kèm văn bản gốc, hồ sơ BCTN, tín hiệu ngôn ngữ, BCTC năm 2018–2025 (nguồn VCI) |
| Sức khỏe tài chính | BCTC năm gần nhất của mọi DN: doanh thu, LNST các năm, ROA, ROE, nợ/TS, thanh toán hiện hành, CFO/TS; cảnh báo chạm/tiệm cận ngưỡng hủy niêm yết bắt buộc (NĐ 155/2020: vốn chủ âm, lỗ lũy kế vượt vốn góp, lỗ 3 năm liên tiếp); xuất CSV |
| Sự kiện xử lý | 1.694 sự kiện, lọc theo nhóm/mức độ (Mức 1–3)/biện pháp/cơ quan/năm, liên kết văn bản gốc, xuất CSV |
| Phân tích ngành | Dự báo 12 tháng tới theo ngành kèm kiểm định ngược, tỷ lệ vi phạm theo ngành, bản đồ nhiệt ngành × năm |
| Hỏi nhanh | Trợ lý tra cứu tự động trả lời từ dữ liệu của web, có nguồn; nút "Hỏi nhanh về doanh nghiệp này" trên hồ sơ |
| So sánh | Đặt tối đa 4 doanh nghiệp cạnh nhau |
| Theo dõi | Danh sách cá nhân (lưu trên trình duyệt) |

Phím tắt: `Ctrl K` hoặc `/` để tìm nhanh mã/doanh nghiệp. Giao diện sáng/tối, dùng tốt trên điện thoại.

## Dự báo và trợ lý hỏi nhanh

- **Dự báo 12 tháng tới** (`forecast.json`, trang Phân tích ngành): số DN đang niêm yết dự kiến bị xử lý = tổng xác
  suất của mô hình, hiệu chỉnh theo kiểm định ngược 2019–2024; khoảng 90% có tính dao động chung giữa các năm.
- **Hỏi nhanh** (`app/src/lib/assistant.ts`): trợ lý tra cứu chạy trên trình duyệt, không dùng AI và không cần máy chủ.
  Nhận các dạng câu hỏi phổ biến (một mã viết hoa, xếp hạng, sự kiện, đang lỗ, ngưỡng hủy niêm yết, ngành, dự báo, độ
  chính xác mô hình) và trả lời bằng câu mẫu điền số liệu thật, kèm nguồn.

## Chấm điểm báo cáo thường niên

Trang `#/cham-diem`. Tệp PDF **không rời khỏi máy người dùng**: pdf.js tách chữ, tesseract.js (tùy chọn) OCR các trang
scan; chỉ bộ nhận dạng tiếng Việt được tải về lần đầu.

- **Đặc trưng** (`app/src/lib/scorer/features.ts` = `pipeline/scorer_features.py`, khớp từng chữ số): làm sạch như đề
  tài (bỏ mục lục, báo cáo kiểm toán, toàn bộ BCTC, câu nhắc cổ phiếu bị cảnh báo/kiểm soát); độ dài, độ dài câu, tỷ
  lệ con số, từ điển giọng điệu v1 của đề tài, mức giống BCTN cùng ngành năm trước (băm âm tiết + cặp âm tiết, 2^18
  chiều); kiêm nhiệm Chủ tịch–TGĐ, kiểm toán Big4, số ngày công bố; ROA, nợ/TS, CFO/TS, quy mô, tăng trưởng doanh thu.
- **Mô hình** (`pipeline/build_scorer.py`): logistic elastic net, nhãn Y1 của đề tài trên mẫu chính 2015–2024; kiểm
  định cuốn chiếu như đề tài (kiểm tra 2019–2023, giữ riêng 2024). Nhóm rủi ro theo thứ hạng so với DN năm 2024:
  Rất cao top 5%, Cao 5–10%, Theo dõi 10–20%, Thấp.
- Đây là bản rút gọn chạy được trên trình duyệt, **khác mô hình M3b của đề tài** (không có PhoBERT/TF-IDF); trang ghi
  rõ số liệu của từng mô hình, không trộn lẫn.

## Điểm rủi ro

**Tuân thủ** (E1, E3, E4, E7): dùng chung một mô hình với trang Chấm điểm BCTN (`build_scorer.py`; `build_data.py` kiểm tra hệ số khớp `scorer.json`). **Tài chính** (E2, E5, E6): mô hình riêng của web. Cả hai là hồi quy logistic, dự báo xác suất phát sinh
sự kiện trong 12 tháng sau thời điểm đánh giá. Đầu vào: lịch sử xử lý, trạng thái cảnh báo hiện hành, độ trễ và định
dạng công bố BCTN, tín hiệu ngôn ngữ trong phần thuyết minh BCTN, ROA và dòng tiền HĐKD / tổng tài sản từ BCTC năm
gần nhất đã công bố trước thời điểm đánh giá. Kiểm định walk-forward 2019–2024: AUC ≈ 0,71 (tuân thủ) và 0,77 (tài
chính; 0,75 khi chưa có BCTC); nhóm 10% điểm cao nhất có tỷ lệ vi phạm gấp ~3,4–3,7 lần trung bình.

Mức rủi ro trên toàn web dùng bốn nhóm như đề tài: **Rất cao** (bách phân vị ≥ 95), **Cao** (90–95), **Theo dõi**
(80–90), **Thấp**.

Điểm hiện tại được tính tại **mốc dữ liệu** (ngày mới nhất giữa ảnh chụp danh sách niêm yết và sự kiện mới nhất), không
phải ngày chạy pipeline; `meta.json` ghi độ mới của từng nguồn trong `sources`.

Đây là mô hình phục vụ sản phẩm, **tách biệt với mô hình nghiên cứu** trong NCKH_EWS (khác mẫu huấn luyện, khác đặc
trưng). Không dùng kết quả của app này làm kết quả nghiên cứu.

## Cấu trúc

```
tin-hieu-san/
├── pipeline/build_data.py   # đọc dữ liệu (chỉ đọc) → tính đặc trưng, mô hình → JSON
├── pipeline/build_scorer.py # mô hình chấm điểm BCTN tải lên (+ scorer_features.py, test_parity.*)
├── pipeline/fetch_fin.py    # tải BCTC năm từ nguồn ngoài → pipeline/ext/fin_vci.csv
├── pipeline/ext/            # dữ liệu nguồn ngoài (vci_raw/ là bản thô, tải lại được)
├── pipeline/cache/          # bộ nhớ đệm đặc trưng văn bản (xóa được, tự tạo lại)
└── app/                     # React + TypeScript + Vite + ECharts
    ├── public/data/         # JSON do pipeline sinh ra
    └── src/{pages,components,lib}
```

## Nguồn dữ liệu đọc từ NCKH_EWS

`data/processed/sample_frame_v2.csv`, `origin.csv`, `pdf_frame_v2.csv` · `labels/labels_Y1_Y2.csv`,
`events_master_final.csv` · `data/interim/sections/*.json.gz` (văn bản đã xóa dữ liệu cá nhân) ·
`data/raw/listing/vietstock_*_YYYYMMDD.csv` (tự lấy bản chụp mới nhất). Chấm điểm BCTN đọc thêm
`data/processed/panel_*.csv`, `data/interim/text_raw/*.jsonl.gz`, `labels/tu_dien_tone_v1.csv`,
`results/tables/tang_rui_ro_M3b.csv`.

## Nguồn ngoài

BCTC năm (cân đối, kết quả kinh doanh, lưu chuyển tiền tệ) của Vietcap (VCI), tải qua thư viện `vnstock`. Có năm tài
chính 2018–2025 và 784/810 mã (thiếu một số mã đã hủy niêm yết). Đây là dữ liệu bên thứ ba, chưa đối chiếu với BCTC
gốc; `public_date` là ngày công bố theo VCI (với một số năm là ngày công bố BCTC quý 4).

App không hiển thị toàn văn BCTN, chỉ các chỉ số tổng hợp và từ khóa.
