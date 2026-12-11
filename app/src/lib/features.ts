/** Human-readable value of a model input (raw design-matrix value). */
export function fmtFeature(k: string, v: number | undefined): string {
  if (v == null) return "—";
  switch (k) {
    case "dual":
    case "big4":
      return v >= 0.5 ? "Có" : "Không";
    case "leverage":
    case "sales_growth":
    case "w_numeric_share":
      return `${(v * 100).toFixed(1)}%`;
    case "size":
      return `${Math.round(Math.exp(v) / 1e9).toLocaleString("vi-VN")} tỷ đồng`;
    case "arlag":
      return `${Math.round(v)} ngày`;
    case "hist_y1_3y":
      return `${Math.round(v)} lần`;
    case "w_log_syl":
      return `${Math.round(Math.exp(v)).toLocaleString("vi-VN")} âm tiết`;
    case "w_sent_len":
    case "w_tone_neg":
    case "w_tone_pos":
    case "w_tone_unc":
    case "w_tone_lit":
    case "w_sim_industry":
      return v.toLocaleString("vi-VN", { maximumFractionDigits: 2 });
    case "industry":
      return "";
    case "prior_status":
    case "ev_any_1y":
    case "no_pub_date":
    case "no_report":
    case "no_text":
    case "hnx":
      return v >= 0.5 ? "Có" : "Không";
    case "roa":
    case "cfo_ta":
      return `${(v * 100).toFixed(1)}%`;
    case "pub_delay":
      return `${Math.round(v)} ngày`;
    case "ocr_share":
      return `${Math.round(v * 100)}%`;
    case "log_pages":
      return `${Math.round(Math.expm1(v))} trang`;
    case "txt_neg":
    case "txt_unc":
    case "txt_pos":
      return v.toFixed(1);
    default:
      return String(Math.round(v));
  }
}

export const FEATURE_SHORT: Record<string, string> = {
  ev_comp_3y: "Sự kiện tuân thủ 3 năm qua",
  ev_perf_3y: "Sự kiện tài chính 3 năm qua",
  ev_any_1y: "Có sự kiện trong 12 tháng qua",
  prior_status: "Đang trong diện xử lý",
  pub_delay: "Độ trễ công bố BCTN",
  no_pub_date: "Không rõ ngày công bố BCTN",
  no_report: "Không có BCTN",
  ocr_share: "Tỷ lệ trang scan",
  log_pages: "Độ dài BCTN",
  hnx: "Niêm yết HNX",
  txt_neg: "Ngôn ngữ tiêu cực trong BCTN",
  txt_unc: "Ngôn ngữ bất định trong BCTN",
  txt_pos: "Ngôn ngữ tích cực trong BCTN",
  no_text: "Không trích được văn bản",
  roa: "ROA (BCTC gần nhất)",
  cfo_ta: "Dòng tiền HĐKD / tài sản",
  // mô hình tuân thủ chung với trang Chấm điểm BCTN
  leverage: "Nợ phải trả / tài sản",
  size: "Quy mô tài sản",
  sales_growth: "Tăng trưởng doanh thu",
  arlag: "Số ngày công bố BCTN sau cuối năm",
  dual: "Chủ tịch HĐQT kiêm TGĐ",
  big4: "Kiểm toán Big4",
  hist_y1_3y: "Số lần bị xử lý tuân thủ 3 năm trước",
  w_log_syl: "Độ dài BCTN",
  w_sent_len: "Độ dài câu trong BCTN",
  w_numeric_share: "Tỷ lệ con số trong BCTN",
  w_tone_neg: "Từ tiêu cực trong BCTN",
  w_tone_pos: "Từ tích cực trong BCTN",
  w_tone_unc: "Từ bất định trong BCTN",
  w_tone_lit: "Từ pháp lý trong BCTN",
  w_sim_industry: "Mức giống BCTN cùng ngành",
  industry: "Ngành",
};
