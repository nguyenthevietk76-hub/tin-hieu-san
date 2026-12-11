import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Chart } from "../components/Chart";
import { Icon } from "../components/Icon";
import { ModelQuality } from "../components/ModelQuality";
import { Card, ErrorBox, Loading } from "../components/ui";
import { load, useCompanies, useData, useEvents } from "../lib/data";
import { fmtDate, fmtInt, fmtNum, fmtPct, fold } from "../lib/format";
import {
  cleanDocument,
  detectGov,
  guessFiscalYear,
  hashVector,
  plain,
  simToCentroid,
  textFeatures,
  toneRegex,
  type CleanResult,
  type TextFeatures,
} from "../lib/scorer/features";
import { TIER_INFO, daysBetween, finFromRows, score, type Centroids, type Scorer } from "../lib/scorer/model";
import type { Company, CompanyDetail } from "../lib/types";
import { BAND, bandOf } from "../lib/labels";

type Stage = "idle" | "reading" | "ocr" | "ready" | "error";

interface Parsed {
  fileName: string;
  pages: string[];
  quality: Array<"ok" | "empty" | "garbled">;
  creationDate: string | null;
  ocrDone: number;
  clean: CleanResult;
  tf: TextFeatures;
  vec: Map<number, number>;
  gov: { dual: number; auditor: string | null; big4: number | null };
  fyGuess: number | null;
  tickerGuess: string | null;
}

// Các khoản mục BCTC người dùng có thể sửa (tỷ đồng)
const FIN_FIELDS: Array<[string, string]> = [
  ["ta", "Tổng tài sản cuối năm"],
  ["taPrev", "Tổng tài sản cuối năm trước"],
  ["liab", "Nợ phải trả"],
  ["ni", "Lợi nhuận sau thuế"],
  ["cfo", "Lưu chuyển tiền thuần từ HĐKD"],
  ["rev", "Doanh thu thuần"],
  ["revPrev", "Doanh thu thuần năm trước"],
];

const BLOCK_NAME = { fin: "Tài chính", gov: "Quản trị – công bố", txt: "Văn bản BCTN", ctrl: "Ngành, sàn" } as const;
const BLOCK_COLOR = { fin: "var(--brand)", gov: "var(--yellow)", txt: "#a970ff", ctrl: "var(--text-3)" } as const;

function detectTicker(pages: string[], cos: Company[]): string | null {
  const head = pages.slice(0, 10).join("\n");
  const set = new Set(cos.map((c) => c.t));
  const m = /M[ãa]\s*(?:chứng khoán|CK|cổ phiếu)\s*[:\-–]?\s*([A-Z0-9]{3})\b/u.exec(head);
  if (m && set.has(m[1])) return m[1];
  // chấm điểm mỗi mã: tên doanh nghiệp xuất hiện (x3) + mã viết hoa đứng riêng; báo cáo thường nhắc công ty mẹ/con nên lấy mã nhắc nhiều nhất
  const p = plain(head);
  const tickCount = new Map<string, number>();
  for (const w of head.match(/\b[A-Z0-9]{3}\b/g) || []) if (set.has(w)) tickCount.set(w, (tickCount.get(w) || 0) + 1);
  let best: string | null = null;
  let bs = 0;
  for (const c of cos) {
    const n = plain(c.name).replace(/^(ctcp|cong ty co phan|tong cong ty)\s+/, "");
    let k = 0;
    if (n.length > 6) for (let at = p.indexOf(n); at >= 0; at = p.indexOf(n, at + n.length)) k++;
    const sc = 3 * k + (tickCount.get(c.t) || 0);
    if (sc > bs) [best, bs] = [c.t, sc];
  }
  return bs >= 3 ? best : null;
}

/** Lỗi do tab còn chạy bản web cũ (tệp mã đã bị thay sau khi cập nhật), không phải do tệp PDF. */
const isStaleBuild = (e: unknown) =>
  /dynamically imported module|Importing a module script failed|error loading dynamically imported|Failed to fetch/i.test(String((e as Error)?.message ?? e));

const toNum = (s: string) => {
  const v = Number(String(s).replace(/\s/g, "").replace(/\./g, "").replace(",", "."));
  return s.trim() === "" || !isFinite(v) ? null : v;
};
const bnStr = (v: number | null | undefined) => (v == null ? "" : (v / 1e9).toLocaleString("vi-VN", { maximumFractionDigits: 1 }));

export function ScoreReport() {
  const model = useData<Scorer>("scorer.json");
  const cents = useData<Centroids>("scorer_centroids.json");
  const { data: cos } = useCompanies();
  const { data: events } = useEvents();
  const [histOverride, setHistOverride] = useState<string>("");
  const [stage, setStage] = useState<Stage>("idle");
  const [prog, setProg] = useState<[number, number]>([0, 0]);
  const [err, setErr] = useState<string | null>(null);
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const docRef = useRef<import("pdfjs-dist").PDFDocumentProxy | null>(null);
  const cancelRef = useRef(false);
  const [drag, setDrag] = useState(false);

  // thông tin người dùng xác nhận / sửa
  const [ticker, setTicker] = useState("");
  const [fy, setFy] = useState<number>(2024);
  const [pub, setPub] = useState("");
  const [hnx, setHnx] = useState(false);
  const [industry, setIndustry] = useState("");
  const [dual, setDual] = useState(0);
  const [big4, setBig4] = useState<string>("");
  const [fin, setFin] = useState<Record<string, string>>({});
  const [detail, setDetail] = useState<CompanyDetail | null>(null);

  const tone = useMemo(() => (model.data ? toneRegex(model.data.lexicon) : null), [model.data]);

  const analyse = (fileName: string, pages: string[], quality: Parsed["quality"], creationDate: string | null, ocrDone: number) => {
    const clean = cleanDocument(pages);
    const tf = textFeatures(clean.text, tone!);
    const vec = hashVector(clean.text);
    const gov = detectGov(pages, clean.kinds);
    const p: Parsed = {
      fileName, pages, quality, creationDate, ocrDone, clean, tf, vec, gov,
      fyGuess: guessFiscalYear(pages),
      tickerGuess: cos ? detectTicker(pages, cos) : null,
    };
    setParsed(p);
    return p;
  };

  const onFile = async (file: File) => {
    if (!tone) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") {
      setErr("Vui lòng chọn tệp PDF báo cáo thường niên.");
      setStage("error");
      return;
    }
    setErr(null);
    setParsed(null);
    setHistOverride("");
    setStage("reading");
    setProg([0, 0]);
    try {
      const { readPdf } = await import("../lib/scorer/pdf");
      const r = await readPdf(file, (a, b) => setProg([a, b]));
      docRef.current = r.doc;
      const p = analyse(file.name, r.pages, r.quality, r.creationDate, 0);
      const t = p.tickerGuess ?? "";
      setTicker(t);
      const y = p.fyGuess ?? new Date().getFullYear() - 1;
      setFy(y);
      setDual(p.gov.dual);
      setBig4(p.gov.big4 == null ? "" : String(p.gov.big4));
      const cd = r.creationDate;
      setPub(cd && cd > `${y}-12-31` && cd <= `${y + 2}-06-30` ? cd : "");
      setStage("ready");
    } catch (e) {
      setErr(
        isStaleBuild(e)
          ? "Web vừa được cập nhật phiên bản mới. Hãy tải lại trang (F5) rồi chọn lại tệp."
          : `Không đọc được tệp PDF (${(e as Error).message}). Tệp có thể bị khóa mật khẩu hoặc hỏng.`,
      );
      setStage("error");
    }
  };

  const runOcr = async () => {
    if (!parsed || !docRef.current) return;
    const which = parsed.quality.map((q, i) => (q === "ok" ? -1 : i)).filter((i) => i >= 0);
    cancelRef.current = false;
    setStage("ocr");
    setProg([0, which.length]);
    try {
      const { ocrPages } = await import("../lib/scorer/pdf");
      const got = await ocrPages(docRef.current, which, (a, b) => setProg([a, b]), () => cancelRef.current);
      const pages = parsed.pages.map((t, i) => got.get(i) ?? t);
      const quality = parsed.quality.map((q, i) => (got.has(i) ? "ok" : q));
      const p = analyse(parsed.fileName, pages, quality, parsed.creationDate, parsed.ocrDone + got.size);
      setDual(p.gov.dual);
      if (p.gov.big4 != null) setBig4(String(p.gov.big4));
      if (!ticker && p.tickerGuess) setTicker(p.tickerGuess);
    } catch (e) {
      setErr(
        isStaleBuild(e)
          ? "Web vừa được cập nhật phiên bản mới. Hãy tải lại trang (F5) rồi chọn lại tệp."
          : `OCR không chạy được (${(e as Error).message}). Cần kết nối mạng để tải bộ nhận dạng tiếng Việt lần đầu.`,
      );
    }
    setStage("ready");
  };

  // khi đổi mã: điền ngành, sàn, số liệu tài chính từ dữ liệu của web
  useEffect(() => {
    const c = cos?.find((x) => x.t === ticker);
    if (!c) {
      setDetail(null);
      return;
    }
    setIndustry(c.ind1 ?? "");
    setHnx(c.ex === "HNX");
    let alive = true;
    load<CompanyDetail>(`company/${c.t}.json`)
      .then((d) => alive && setDetail(d))
      .catch(() => alive && setDetail(null));
    return () => {
      alive = false;
    };
  }, [ticker, cos]);

  useEffect(() => {
    const rows = (detail?.fin ?? []) as unknown as Array<Record<string, number | string | null>>;
    const cur = rows.find((r) => r.fiscal_year === fy);
    const prev = rows.find((r) => r.fiscal_year === fy - 1);
    const g = (r: typeof cur, k: string) => (typeof r?.[k] === "number" ? (r![k] as number) : null);
    setFin({
      ta: bnStr(g(cur, "total_assets")), taPrev: bnStr(g(prev, "total_assets")), liab: bnStr(g(cur, "liabilities")),
      ni: bnStr(g(cur, "net_income")), cfo: bnStr(g(cur, "cfo")), rev: bnStr(g(cur, "net_revenue")), revPrev: bnStr(g(prev, "net_revenue")),
    });
    // ngày công bố BCTN: lấy từ dữ liệu đề tài nếu năm này có trong hồ sơ
    const yr = detail?.years?.find((y) => y.fiscal_year === fy);
    if (yr?.pub_date) setPub(String(yr.pub_date).slice(0, 10));
  }, [detail, fy]);

  // ---- chấm điểm (tính lại mỗi khi người dùng sửa thông tin)
  const result = useMemo(() => {
    if (!model.data || !parsed) return null;
    const m = model.data;
    const textOk = parsed.tf.n_syl >= 1500;
    const n = (k: string) => toNum(fin[k] ?? "");
    const rows: Array<Record<string, number | null>> = [
      { fiscal_year: fy, total_assets: n("ta") != null ? n("ta")! * 1e9 : null, liabilities: n("liab") != null ? n("liab")! * 1e9 : null,
        net_income: n("ni") != null ? n("ni")! * 1e9 : null, cfo: n("cfo") != null ? n("cfo")! * 1e9 : null,
        net_revenue: n("rev") != null ? n("rev")! * 1e9 : null },
      { fiscal_year: fy - 1, total_assets: n("taPrev") != null ? n("taPrev")! * 1e9 : null, net_revenue: n("revPrev") != null ? n("revPrev")! * 1e9 : null },
    ];
    const f: Partial<NonNullable<ReturnType<typeof finFromRows>>> = finFromRows(rows, fy) ?? {};
    let sim: number | null = null;
    let simYear: number | null = null;
    if (cents.data && industry) {
      const yrs = Object.keys(cents.data).map(Number).sort();
      simYear = yrs.includes(fy - 1) ? fy - 1 : fy - 1 < yrs[0] ? yrs[0] : yrs[yrs.length - 1];
      const c = cents.data[String(simYear)]?.[industry];
      if (c && textOk) sim = simToCentroid(parsed.vec, c.idx, c.val, c.norm);
    }
    const arlag = pub ? daysBetween(`${fy}-12-31`, pub) : null;
    // số lần bị xử lý vì vi phạm tuân thủ (E1, E3, E4, E7) trong 3 năm trước ngày công bố (chỉ thông tin trước thời điểm dự báo)
    const origin = pub || `${fy + 1}-06-30`;
    const from = `${Number(origin.slice(0, 4)) - 3}${origin.slice(4)}`;
    const histAuto = Math.min(
      3,
      (events ?? []).filter((e) => e.t === ticker && e.d > from && e.d <= origin && /E1|E3|E4|E7/.test(e.e)).length,
    );
    const hist = histOverride !== "" && isFinite(Number(histOverride)) ? Math.min(3, Math.max(0, Number(histOverride))) : histAuto;
    const tf = parsed.tf;
    const x = {
      roa: f.roa ?? null, leverage: f.leverage ?? null, cfo_ta: f.cfo_ta ?? null, size: f.size ?? null, sales_growth: f.sales_growth ?? null,
      arlag: arlag != null && arlag > 0 && arlag < 900 ? arlag : null, dual, hist_y1_3y: hist, big4: big4 === "" ? null : Number(big4),
      w_log_syl: textOk ? tf.w_log_syl : null, w_sent_len: textOk ? tf.w_sent_len : null,
      w_numeric_share: textOk ? tf.w_numeric_share : null, w_tone_neg: textOk ? tf.w_tone_neg : null,
      w_tone_pos: textOk ? tf.w_tone_pos : null, w_tone_unc: textOk ? tf.w_tone_unc : null, w_tone_lit: textOk ? tf.w_tone_lit : null,
      w_sim_industry: sim,
    };
    return { x, simYear, textOk, arlag, histAuto, origin, r: score(m, x, industry || null, hnx) };
  }, [model.data, cents.data, parsed, fin, fy, pub, industry, hnx, dual, big4, events, ticker, histOverride]);

  if (model.error) return <ErrorBox msg={model.error} />;
  const m = model.data;

  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Chấm điểm</div>
          <h1>Chấm điểm báo cáo thường niên</h1>
          <p>
            Tải lên BCTN (PDF) để biết mức rủi ro doanh nghiệp bị cảnh báo, kiểm soát, xử phạt hoặc hủy niêm yết vì vi phạm tuân thủ
            trong <b>12 tháng</b> sau ngày công bố.
          </p>
        </div>
      </div>

      <div
        className={`dropzone ${drag ? "on" : ""} ${stage === "reading" || stage === "ocr" ? "busy" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          const f = e.dataTransfer.files?.[0];
          if (f) onFile(f);
        }}
      >
        {stage === "reading" || stage === "ocr" ? (
          <div className="stack" style={{ alignItems: "center", gap: 10 }}>
            <div className="dz-title">{stage === "reading" ? "Đang đọc báo cáo…" : "Đang nhận dạng chữ (OCR) các trang scan…"}</div>
            <div className="progress"><span style={{ width: `${prog[1] ? (100 * prog[0]) / prog[1] : 5}%` }} /></div>
            <div className="faint small">
              {prog[1] ? `${prog[0]}/${prog[1]} trang` : "Đang mở tệp"}
              {stage === "ocr" && " · khoảng 3–8 giây mỗi trang"}
            </div>
            {stage === "ocr" && (
              <button className="btn" onClick={() => (cancelRef.current = true)}>Dừng OCR, dùng phần đã nhận dạng</button>
            )}
          </div>
        ) : (
          <>
            <Icon name="file" size={34} />
            <div className="dz-title">{parsed ? "Chấm một báo cáo khác" : "Kéo thả tệp PDF báo cáo thường niên vào đây"}</div>
            <label className="btn btn-primary">
              Chọn tệp PDF
              <input
                type="file"
                accept="application/pdf,.pdf"
                hidden
                disabled={!tone}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onFile(f);
                  e.target.value = "";
                }}
              />
            </label>
            <div className="faint xs">🔒 Tệp được xử lý trên máy bạn, không tải lên máy chủ.</div>
          </>
        )}
      </div>
      {err && <div className="callout warn mt">{err}</div>}

      {parsed && result && m && stage !== "reading" && (
        <>
          <ResultCard
            m={m}
            res={result.r}
            ticker={ticker}
            fy={fy}
            company={cos?.find((c) => c.t === ticker) ?? null}
            detail={detail}
            pub={pub}
          />

          <div className="grid g-2 mt">
            <Card title="Thông tin dùng để chấm" sub="Tự nhận diện – sửa nếu chưa đúng.">
              <div className="form-grid">
                <Field label="Mã chứng khoán">
                  <input
                    className="input"
                    list="dl-tickers"
                    value={ticker}
                    placeholder="VD: AAA"
                    onChange={(e) => setTicker(e.target.value.toUpperCase().trim())}
                  />
                  <datalist id="dl-tickers">
                    {(cos ?? []).map((c) => <option key={c.t} value={c.t}>{c.name}</option>)}
                  </datalist>
                </Field>
                <Field label="Năm tài chính của báo cáo">
                  <input className="input" type="number" min={2010} max={2030} value={fy} onChange={(e) => setFy(Number(e.target.value))} />
                </Field>
                <Field label="Ngày công bố báo cáo" hint={result.arlag != null ? `${fmtInt(result.arlag)} ngày sau khi kết thúc năm tài chính` : "Không rõ → dùng mức trung vị"}>
                  <input className="input" type="date" value={pub} onChange={(e) => setPub(e.target.value)} />
                </Field>
                <Field label="Ngành">
                  <select className="select" value={industry} onChange={(e) => setIndustry(e.target.value)}>
                    <option value="">— chưa rõ —</option>
                    {m.industries.map((g) => <option key={g} value={g}>{g}</option>)}
                  </select>
                </Field>
                <Field label="Sàn niêm yết">
                  <select className="select" value={hnx ? "HNX" : "HOSE"} onChange={(e) => setHnx(e.target.value === "HNX")}>
                    <option>HOSE</option>
                    <option>HNX</option>
                  </select>
                </Field>
                <Field label="Chủ tịch HĐQT kiêm Tổng giám đốc" hint={parsed.gov.dual ? "Tìm thấy trong báo cáo" : "Không thấy trong báo cáo"}>
                  <select className="select" value={dual} onChange={(e) => setDual(Number(e.target.value))}>
                    <option value={0}>Không</option>
                    <option value={1}>Có</option>
                  </select>
                </Field>
                <Field
                  label="Số lần bị xử lý vì vi phạm tuân thủ trong 3 năm trước"
                  hint={`Theo dữ liệu sự kiện của web: ${result.histAuto} lần (đến ${fmtDate(result.origin)}; tính tối đa 3)`}
                >
                  <input className="input num" type="number" min={0} max={3} value={histOverride === "" ? result.histAuto : histOverride} onChange={(e) => setHistOverride(e.target.value)} />
                </Field>
                <Field label="Kiểm toán Big4" hint={parsed.gov.auditor ? `Nhận diện: ${parsed.gov.auditor}` : "Chưa nhận diện được công ty kiểm toán"}>
                  <select className="select" value={big4} onChange={(e) => setBig4(e.target.value)}>
                    <option value="">Không rõ</option>
                    <option value="1">Có (Deloitte, EY, KPMG, PwC)</option>
                    <option value="0">Không</option>
                  </select>
                </Field>
              </div>
              <h3 className="h3 mt">Số liệu tài chính năm {fy} (tỷ đồng)</h3>
              <p className="faint xs" style={{ margin: "0 0 8px" }}>
                {detail?.fin?.length ? "Điền sẵn từ báo cáo tài chính trên web (nguồn Vietcap). " : "Chưa có số liệu của mã này – nhập từ BCTC trong báo cáo. "}
                Để trống ô nào thì mô hình dùng mức trung vị của thị trường.
              </p>
              <div className="form-grid">
                {FIN_FIELDS.map(([k, l]) => (
                  <Field key={k} label={l}>
                    <input className="input num" inputMode="decimal" value={fin[k] ?? ""} onChange={(e) => setFin({ ...fin, [k]: e.target.value })} />
                  </Field>
                ))}
              </div>
            </Card>

            <Card title="Báo cáo đã đọc được gì" sub={parsed.fileName}>
              <DocSummary parsed={parsed} textOk={result.textOk} x={result.x} simYear={result.simYear} m={m} onOcr={runOcr} />
            </Card>
          </div>
        </>
      )}

      <Card className="mt" title="Độ tin cậy của dự báo">
        {m ? <ModelQuality m={m} highlight={result?.r.tier ?? null} /> : <Loading />}
      </Card>

      <p className="faint xs mt" style={{ maxWidth: 900 }}>
        <b>Phạm vi:</b> doanh nghiệp phi tài chính niêm yết trên HOSE, HNX. <b>Vi phạm tuân thủ:</b> chậm công bố BCTC, vi phạm
        công bố thông tin, bị UBCKNN xử phạt về công bố thông tin hoặc quản trị, hủy niêm yết bắt buộc vì tuân thủ. <b>Mô hình:</b>{" "}
        hồi quy logistic học từ {m ? fmtInt(m.train.n) : "…"} doanh nghiệp-năm ({m?.train.years.join("–")}), dùng tín hiệu tài chính,
        quản trị – công bố và văn bản BCTN; cùng mô hình với điểm rủi ro tuân thủ trên toàn web. Kết quả để tham khảo, không phải
        khuyến nghị đầu tư.
      </p>
    </>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-l">{label}</span>
      {children}
      {hint && <span className="field-h">{hint}</span>}
    </label>
  );
}

function ResultCard({ m, res, ticker, fy, company, detail, pub }: {
  m: Scorer; res: ReturnType<typeof score>; ticker: string; fy: number; company: Company | null; detail: CompanyDetail | null; pub: string;
}) {
  const info = TIER_INFO[res.tier];
  const hist = m.eval.test.tiers.find((t) => t.tier === res.tier)!;
  const contribs = [...res.contribs].filter((c) => Math.abs(c.contrib) > 0.005).sort((a, b) => Math.abs(b.contrib) - Math.abs(a.contrib));
  const up = contribs.filter((c) => c.contrib > 0).slice(0, 4);
  const down = contribs.filter((c) => c.contrib < 0).slice(0, 3);
  const max = Math.max(0.2, ...contribs.map((c) => Math.abs(c.contrib)));
  const until = pub ? new Date(Date.parse(pub) + 365 * 86400000).toISOString().slice(0, 10) : null;
  const yr = detail?.years?.find((y) => y.fiscal_year === fy);
  const inSample = fy >= m.train.years[0] && fy <= m.train.years[1];

  const gauge = {
    grid: { left: 0, right: 0, top: 0, bottom: 0 },
    series: [
      {
        type: "gauge",
        startAngle: 200,
        endAngle: -20,
        min: 0,
        max: 100,
        radius: "100%",
        center: ["50%", "62%"],
        axisLine: {
          lineStyle: {
            width: 14,
            color: [[0.8, "var(--green)"], [0.9, "var(--yellow)"], [0.95, "var(--red-2)"], [1, "var(--red)"]],
          },
        },
        pointer: { length: "62%", width: 5, itemStyle: { color: "var(--text)" } },
        anchor: { show: true, size: 10, itemStyle: { color: "var(--text)" } },
        axisTick: { show: false },
        splitLine: { show: false },
        axisLabel: { show: false },
        detail: { show: false },
        data: [{ value: Math.max(0, Math.min(100, res.pctAbove)) }],
      },
    ],
  };

  return (
    <section className="card result mt" style={{ ["--tier" as string]: info.color }}>
      <div className="result-grid">
        <div className="result-main">
          <div className="faint small">
            {company ? (
              <>
                <Link to={`/c/${company.t}`} className="ticker">{company.t}</Link> · {company.name}
              </>
            ) : (
              ticker || "Doanh nghiệp chưa xác định"
            )}{" "}
            · BCTN năm {fy}
          </div>
          <div className="result-tier">
            Mức rủi ro: <span style={{ color: info.color }}>{info.label}</span>
          </div>
          <ul className="result-facts">
            <li>Điểm cao hơn <b>{fmtInt(res.pctAbove)}%</b> doanh nghiệp niêm yết năm 2024.</li>
            <li>
              Trong quá khứ, cứ 100 doanh nghiệp nhóm {info.label} thì <b style={{ color: info.color }}>{Math.round((hist.rate ?? 0) * 100)}</b>{" "}
              bị xử lý trong 12 tháng (mức chung: {Math.round(m.eval.test.base * 100)}).
            </li>
            {until && <li>Thời gian dự báo: {fmtDate(pub)} – {fmtDate(until)}.</li>}
          </ul>
          {hist.cases > 0 && (
            <div className="sev-row">
              <span className="faint xs">Mức độ các vụ đã xảy ra ở nhóm này:</span>
              <span className="badge b-m">Cảnh báo, xử phạt: {hist.muc1}</span>
              <span className="badge b-h">Kiểm soát, tạm ngừng: {hist.muc2}</span>
              {hist.muc3 > 0 && <span className="badge b-vh">Hủy niêm yết: {hist.muc3}</span>}
            </div>
          )}
          {res.missing.length > 0 && (
            <p className="faint xs" style={{ marginTop: 10 }}>
              Thiếu: {res.missing.map((k) => m.features.label[k] ?? k).slice(0, 4).join("; ")}
              {res.missing.length > 4 ? "…" : ""} – dùng mức trung vị thị trường, độ chính xác giảm.
            </p>
          )}
        </div>
        <div className="result-gauge">
          <Chart option={gauge as never} height={170} />
          <div className="gauge-lbl">
            <span className="num" style={{ color: info.color }}>{fmtInt(res.pctAbove)}</span>
            <span className="faint xs">bách phân vị</span>
          </div>
          <div className="gauge-scale xs faint">
            <span>Thấp</span>
            <span>Theo dõi 80</span>
            <span>Cao 90</span>
            <span>Rất cao 95</span>
          </div>
        </div>
      </div>

      <div className="grid g-2" style={{ marginTop: 18 }}>
        <div>
          <h3 className="h3">Điều gì đẩy rủi ro lên / kéo xuống</h3>
          {[...up, ...down].map((c) => (
            <div className="driver" key={c.key}>
              <div>
                <div className="lbl">{c.label}</div>
                <div className="val">
                  <span className="dot" style={{ background: BLOCK_COLOR[c.block], marginRight: 5 }} />
                  {BLOCK_NAME[c.block]}
                  {c.value != null && <> · {fmtValue(c.key, c.value)}</>}
                </div>
              </div>
              <div className="dbar" aria-hidden="true">
                <span
                  style={{
                    left: c.contrib > 0 ? "50%" : `${50 - (Math.abs(c.contrib) / max) * 50}%`,
                    width: `${(Math.abs(c.contrib) / max) * 50}%`,
                    background: c.contrib > 0 ? "var(--red)" : "var(--green)",
                  }}
                />
              </div>
              <div className="num small" style={{ textAlign: "right", color: c.contrib > 0 ? "var(--red)" : "var(--green)" }}>
                {c.contrib > 0 ? "+" : "−"}
                {Math.abs(c.contrib).toFixed(2)}
              </div>
            </div>
          ))}
          <div className="legend mt xs">
            <span><span className="dot" style={{ background: "var(--red)" }} /> Làm tăng rủi ro</span>
            <span><span className="dot" style={{ background: "var(--green)" }} /> Làm giảm rủi ro</span>
          </div>
        </div>
        <div>
          {company?.listed && company.pct1 != null && (
            <div className="callout small">
              <b>Điểm hiện tại của {company.t} trên web:</b> {fmtInt(company.pct1)}/100 · {BAND[bandOf(company.pct1)!].label}. Điểm này dùng
              dữ liệu mới nhất (BCTC năm gần nhất, sự kiện đến nay) nên có thể khác điểm của riêng báo cáo bạn tải lên.{" "}
              <Link to={`/c/${company.t}`}>Xem hồ sơ ›</Link>
            </div>
          )}
          {yr && (
            <div className="callout mt small">
              <b>Đối chiếu thực tế:</b> trong 12 tháng sau ngày công bố BCTN năm {fy},{" "}
              {company?.t ?? ticker}{" "}
              {yr.Y1 === 1 ? <b className="neg">có bị xử lý vì vi phạm tuân thủ</b> : yr.Y1 === 0 ? <b className="pos">không bị xử lý vì vi phạm tuân thủ</b> : "chưa có nhãn"}
              .{" "}
              {inSample ? "(Năm này mô hình đã học, chỉ để minh họa.)" : ""}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

const TONE_NAME = { tieu_cuc: "Từ tiêu cực gặp nhiều", phap_ly: "Từ pháp lý" } as const;

function fmtValue(k: string, v: number) {
  if (["roa", "leverage", "cfo_ta", "sales_growth", "w_numeric_share"].includes(k)) return fmtPct(v);
  if (k === "size") return `${fmtInt(Math.exp(v) / 1e9)} tỷ đồng`;
  if (k === "arlag") return `${fmtInt(v)} ngày`;
  if (k === "dual" || k === "big4") return v ? "có" : "không";
  if (k === "hist_y1_3y") return `${fmtInt(v)} lần`;
  if (k === "w_log_syl") return `${fmtInt(Math.exp(v))} âm tiết`;
  if (k === "w_sim_industry") return fmtNum(v, 2);
  return fmtNum(v, 2);
}

function DocSummary({ parsed, textOk, x, simYear, m, onOcr }: {
  parsed: Parsed; textOk: boolean; x: Record<string, number | null>; simYear: number | null; m: Scorer; onOcr: () => void;
}) {
  const c = parsed.clean;
  const bad = parsed.quality.filter((q) => q !== "ok").length;
  const rows: Array<[string, string]> = [
    ["w_log_syl", "Độ dài"],
    ["w_sent_len", "Âm tiết / câu"],
    ["w_numeric_share", "Tỷ lệ con số"],
    ["w_tone_neg", "Từ tiêu cực /1.000"],
    ["w_tone_pos", "Từ tích cực /1.000"],
    ["w_tone_unc", "Từ bất định /1.000"],
    ["w_tone_lit", "Từ pháp lý /1.000"],
    ["w_sim_industry", "Giống BCTN cùng ngành"],
  ];
  return (
    <div className="stack" style={{ gap: 14 }}>
      <div className="row wrap small muted" style={{ gap: 16 }}>
        <span><b className="num">{fmtInt(c.nPages)}</b> trang</span>
        <span><b className="num">{fmtInt(parsed.tf.n_syl)}</b> âm tiết dùng để chấm</span>
        <span><b className="num">{fmtInt(c.nWarn)}</b> câu nhắc cảnh báo/kiểm soát đã bỏ</span>
        {parsed.ocrDone > 0 && <span><b className="num">{fmtInt(parsed.ocrDone)}</b> trang đã OCR</span>}
      </div>
      {bad > 0 && (
        <div className={`callout ${textOk ? "" : "warn"} small`}>
          {bad} trang không có lớp chữ dùng được (ảnh scan hoặc font cũ){!textOk && " – văn bản quá ít để chấm phần ngôn ngữ"}.{" "}
          {parsed.ocrDone > 0 && `Đã OCR ${parsed.ocrDone} trang. `}
          <button className="btn" style={{ marginLeft: 6 }} onClick={onOcr}>
            Nhận dạng chữ (OCR) {bad} trang
          </button>
          <div className="faint xs" style={{ marginTop: 6 }}>
            OCR chạy trên máy bạn; lần đầu cần tải bộ nhận dạng tiếng Việt (~15 MB).
          </div>
        </div>
      )}
      <table className="tbl compact">
        <thead>
          <tr>
            <th>Chỉ số văn bản</th>
            <th className="r">Báo cáo này</th>
            <th className="r">Phổ biến năm 2024 (10%–90%)</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([k, l]) => {
            const ref = m.ref_values_2024[k];
            const v = x[k];
            const out = v != null && ref && (v < ref.p10 || v > ref.p90);
            return (
              <tr key={k}>
                <td>{l}{k === "w_sim_industry" && simYear ? <span className="faint xs"> (so với năm {simYear})</span> : null}</td>
                <td className="r num" style={out ? { color: "var(--yellow)", fontWeight: 600 } : undefined}>{v == null ? "—" : fmtValue(k, v)}</td>
                <td className="r num faint">{ref ? `${fmtValue(k, ref.p10)} – ${fmtValue(k, ref.p90)}` : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {(["tieu_cuc", "phap_ly"] as const).map((g) => {
        const h = Object.entries(parsed.tf.tone_hits[g] ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 6);
        if (!h.length) return null;
        return (
          <div className="xs" key={g}>
            <span className="faint">{TONE_NAME[g]}: </span>
            {h.map(([w, n]) => `${w} (${n})`).join(" · ")}
          </div>
        );
      })}
      {fold(parsed.fileName).includes("bctc") && (
        <div className="callout warn small">Tên tệp gợi ý đây là báo cáo tài chính, không phải báo cáo thường niên – kết quả có thể sai.</div>
      )}
    </div>
  );
}
