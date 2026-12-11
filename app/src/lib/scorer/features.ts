/**
 * Đặc trưng của một BCTN tính ngay trên trình duyệt – bản mô tả CHUẨN.
 *
 * pipeline/scorer_features.py là bản sao từng dòng của tệp này (dùng để huấn luyện); hai bản phải cho cùng kết quả
 * (kiểm tra bằng pipeline/test_parity.mjs). Khi sửa một bên phải sửa cả bên kia.
 *
 * Quy trình rút gọn từ src/text_clean.py, scripts/12_gov_vars.py, scripts/13_text_vars.py của đề tài:
 *   1. bỏ dòng đầu/chân trang lặp lại; 2. nhận dạng trang mục lục, BCTC, báo cáo kiểm toán và bỏ các trang này
 *   (cùng trang chữ kẹp giữa hai trang BCTC); 3. bỏ câu nhắc cổ phiếu bị cảnh báo/kiểm soát (chống rò rỉ);
 *   4. đếm âm tiết, câu, con số, cụm từ giọng điệu; 5. vectơ băm unigram + bigram âm tiết để so với BCTN cùng ngành.
 * Khác bản nghiên cứu: không tách từ (đếm âm tiết thay cho từ), không tách mục.
 */

export const HASH_DIM = 1 << 18;

export function plain(s: string): string {
  return (s || "")
    .normalize("NFD")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/\p{Mn}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function count(re: RegExp, s: string): number {
  const m = s.match(re);
  return m ? m.length : 0;
}

// ------------------------------------------------------------------ loại trang
export function isTocPage(t: string, idx: number, n: number): boolean {
  if (idx >= Math.max(8, Math.floor(n / 5))) return false;
  const p = plain(t);
  return /\bmuc luc\b/.test(p) || count(/\.{5,}|…{2,}/g, t) >= 5;
}

export function isFsPage(t: string): boolean {
  const p = plain(t);
  if (/\bma so\b/.test(p) && /thuyet minh|\btm\b/.test(p)) return true;
  if (/(bang can doi ke toan|ket qua hoat dong kinh doanh|luu chuyen tien te)/.test(p) && count(/\d[\d.,]{6,}/g, t) >= 15)
    return true;
  const toks = t.split(/\s+/).filter((w) => w.length > 0);
  const nums = toks.filter((w) => /^\(?-?[\d.,]{4,}\)?$/.test(w)).length;
  if (toks.length >= 80 && nums / toks.length > 0.35) return true;
  if (/mau (so )?b ?0?9\b/.test(p)) return true;
  const marks = new Set(
    p.match(
      /hinh thuc so huu von|chuan muc va che do ke toan|chinh sach ke toan ap dung|co so lap bao cao tai chinh|ky ke toan nam|don vi tien te su dung trong ke toan|nguyen tac ghi nhan|uoc tinh ke toan/g,
    ) || [],
  );
  return marks.size >= 2;
}

export function isFsFrontPage(t: string): boolean {
  const p = plain(t);
  if (/trinh bay bao cao (nay )?(cung voi|va) (cac )?bao cao tai chinh/.test(p)) return true;
  if (
    /trach nhiem cua ban (tong )?giam doc (doi voi|trong viec lap) (cac )?bao cao tai chinh/.test(p) &&
    /phe duyet|cam ket|trung thuc va hop ly/.test(p)
  )
    return true;
  const lines = t.split("\n").map(plain).join("\n");
  const toc = lines.match(
    /(bang can doi ke toan|ket qua hoat dong kinh doanh|luu chuyen tien te|thuyet minh bao cao tai chinh|bao cao kiem toan|bao cao cua ban (tong )?giam doc)[^\n]{0,40}?\b\d{1,3}\s*(-|–|den)?\s*\d{0,3}\s*$/gm,
  );
  return (toc ? toc.length : 0) >= 3;
}

const RE_NOTES_HEAD =
  /thuyet\s*m\w{0,3}h?\s+b\w{0,3}\s+\w{0,3}o\s+t\w{0,2}i\s+\w{0,4}nh|\b[b8e]\s?0[0-9]\s*[-–]\s*d[nm]/;

export function isFsNotesHeader(raw: string): boolean {
  const head = raw
    .split("\n")
    .filter((x) => x.trim().length > 0)
    .slice(0, 6)
    .map(plain);
  return head.some((x) => RE_NOTES_HEAD.test(x));
}

export function isAuditPage(t: string): boolean {
  const p = plain(t);
  if (/bao cao kiem toan doc lap/.test(p) && /kiem toan vien|y kien/.test(p)) return true;
  if (/chung toi da kiem toan (bao cao tai chinh|cac bao cao tai chinh)/.test(p)) return true;
  const marks = [
    /trach nhiem cua kiem toan vien/,
    /co so (cua )?y kien kiem toan/,
    /y kien (cua )?kiem toan vien/,
    /trach nhiem cua ban (tong )?giam doc/,
    /cong ty tnhh kiem toan|kiem toan vien hanh nghe/,
  ];
  return marks.filter((m) => m.test(p)).length >= 3;
}

export type PageKind = "toc" | "fs" | "audit" | "text" | "empty";

function lineKey(line: string): string {
  return plain(line).replace(/[0-9]+/g, "#");
}

/** Dòng đầu/chân trang lặp lại trên ≥ 30% số trang (so khớp chính xác sau khi bỏ dấu, thay chữ số). */
export function repeatedKeys(pages: string[]): Set<string> {
  const n = pages.length;
  const out = new Set<string>();
  if (n < 5) return out;
  const hits = new Map<string, number>();
  for (const t of pages) {
    const lines = t.split("\n").filter((x) => x.trim().length > 0);
    const keys = new Set<string>();
    for (const x of [...lines.slice(0, 2), ...lines.slice(-2)]) {
      const k = lineKey(x);
      if (k.length >= 4 && k.length <= 120) keys.add(k);
    }
    for (const k of keys) hits.set(k, (hits.get(k) || 0) + 1);
  }
  const need = Math.max(3, 0.3 * n);
  for (const [k, c] of hits) if (c >= need) out.add(k);
  return out;
}

const RE_WARN =
  /(dien|dua vao|bi|chuyen sang|ra khoi|thoat khoi|nam trong)\s+(dien\s+)?(bi\s+)?(canh bao|kiem soat dac biet|kiem soat|han che giao dich|tam ngung giao dich|dinh chi giao dich)/;

export function dropWarningSentences(text: string): { text: string; dropped: number } {
  const parts = text.split(/(?<=[.;!?])\s+|\n/);
  const keep: string[] = [];
  let dropped = 0;
  for (const s of parts) {
    const p = plain(s);
    if (RE_WARN.test(p) && /co phieu|chung khoan|ma ck|giao dich/.test(p)) {
      dropped++;
      continue;
    }
    keep.push(s);
  }
  return { text: keep.join("\n"), dropped };
}

export interface CleanResult {
  kinds: PageKind[];
  text: string; // phần tường thuật đã làm sạch
  nPages: number;
  nKept: number;
  nFs: number;
  nAudit: number;
  nWarn: number;
}

export function cleanDocument(rawPages: string[]): CleanResult {
  const pages = rawPages.map((t) => (t || "").normalize("NFC"));
  const rep = repeatedKeys(pages);
  const bodies = pages.map((t) =>
    t
      .split("\n")
      .filter((x) => !rep.has(lineKey(x)))
      .join("\n"),
  );
  const n = pages.length;
  const kinds: PageKind[] = bodies.map((t, i) => {
    if (t.trim().length === 0) return "empty";
    if (isTocPage(t, i, n)) return "toc";
    if (isAuditPage(t)) return "audit";
    if (isFsPage(t) || isFsFrontPage(t) || isFsNotesHeader(pages[i])) return "fs";
    return "text";
  });
  // trang chữ kẹp giữa hai trang BCTC/kiểm toán (thuyết minh nhiều chữ) cũng bị bỏ
  const cut = (k: PageKind) => k === "fs" || k === "audit";
  const keep: boolean[] = kinds.map((k) => k === "text");
  for (let i = 0; i < n; i++) {
    if (kinds[i] !== "text") continue;
    let a = i - 1;
    while (a >= 0 && kinds[a] === "empty") a--;
    let b = i + 1;
    while (b < n && kinds[b] === "empty") b++;
    if (a >= 0 && b < n && cut(kinds[a]) && cut(kinds[b])) keep[i] = false;
  }
  const joined = bodies.filter((_, i) => keep[i]).join("\n");
  const w = dropWarningSentences(joined);
  return {
    kinds,
    text: w.text,
    nPages: n,
    nKept: keep.filter(Boolean).length,
    nFs: kinds.filter((k) => k === "fs").length,
    nAudit: kinds.filter((k) => k === "audit").length,
    nWarn: w.dropped,
  };
}

// ------------------------------------------------------------------ đặc trưng
const RE_LETTER = /\p{L}/u;
const RE_NUMTOK = /^\(?[0-9.,%]*[0-9][0-9.,%]*\)?[.,;:]?$/;
const RE_EDGE = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu;
const RE_SENT_END = /[.!?]["”’')\]]*$/;

export interface TextFeatures {
  n_syl: number;
  n_sent: number;
  w_log_syl: number | null;
  w_sent_len: number | null;
  w_long_sent: number | null;
  w_numeric_share: number | null;
  w_tone_neg: number | null;
  w_tone_pos: number | null;
  w_tone_unc: number | null;
  w_tone_lit: number | null;
  w_tone_net: number | null;
  tone_hits: Record<string, Record<string, number>>;
}

export type ToneLexicon = Record<string, string[]>; // nhóm → cụm từ (chữ thường, NFC)

export function toneRegex(lex: ToneLexicon): Record<string, RegExp> {
  const out: Record<string, RegExp> = {};
  for (const [g, list] of Object.entries(lex)) {
    const ps = Array.from(new Set(list.map((x) => x.trim().toLowerCase().normalize("NFC")).filter(Boolean)));
    ps.sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
    const esc = ps.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    out[g] = new RegExp("(?<![\\p{L}\\p{N}_])(?:" + esc.join("|") + ")(?![\\p{L}\\p{N}_])", "gu");
  }
  return out;
}

/** Âm tiết đã bỏ dấu câu ở hai đầu, chữ thường (dùng cho giọng điệu và vectơ băm). */
export function syllables(text: string): string[] {
  const out: string[] = [];
  for (const tok of text.split(/\s+/)) {
    if (!tok || !RE_LETTER.test(tok)) continue;
    const s = tok.replace(RE_EDGE, "").toLowerCase();
    if (s) out.push(s);
  }
  return out;
}

export function textFeatures(text: string, tone: Record<string, RegExp>): TextFeatures {
  const t = text.normalize("NFC");
  const toks = t.split(/\s+/).filter((x) => x.length > 0);
  let nSyl = 0;
  let nNum = 0;
  const sents: number[] = [];
  let cur = 0;
  for (const tok of toks) {
    const isWord = RE_LETTER.test(tok);
    if (isWord) {
      nSyl++;
      cur++;
    } else if (RE_NUMTOK.test(tok)) nNum++;
    if (RE_SENT_END.test(tok)) {
      if (cur > 0) sents.push(cur);
      cur = 0;
    }
  }
  if (cur > 0) sents.push(cur);
  const flat = syllables(t).join(" ");
  const hits: Record<string, Record<string, number>> = {};
  const cnt: Record<string, number> = {};
  for (const [g, re] of Object.entries(tone)) {
    hits[g] = {};
    cnt[g] = 0;
    for (const m of flat.matchAll(re)) {
      cnt[g]++;
      hits[g][m[0]] = (hits[g][m[0]] || 0) + 1;
    }
  }
  const per = (g: string) => (nSyl > 0 ? (1000 * (cnt[g] || 0)) / nSyl : null);
  const pn = (cnt.tich_cuc || 0) + (cnt.tieu_cuc || 0);
  return {
    n_syl: nSyl,
    n_sent: sents.length,
    w_log_syl: nSyl > 0 ? Math.log(nSyl) : null,
    w_sent_len: sents.length ? sents.reduce((a, b) => a + b, 0) / sents.length : null,
    w_long_sent: sents.length ? sents.filter((s) => s > 60).length / sents.length : null,
    w_numeric_share: nNum + nSyl > 0 ? nNum / (nNum + nSyl) : null,
    w_tone_neg: per("tieu_cuc"),
    w_tone_pos: per("tich_cuc"),
    w_tone_unc: per("bat_dinh"),
    w_tone_lit: per("phap_ly"),
    w_tone_net: pn > 0 ? ((cnt.tich_cuc || 0) - (cnt.tieu_cuc || 0)) / pn : null,
    tone_hits: hits,
  };
}

// ------------------------------------------------------------------ vectơ băm
const ENC = new TextEncoder();

export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  const b = ENC.encode(s);
  for (let i = 0; i < b.length; i++) {
    h ^= b[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Vectơ tần suất unigram + bigram âm tiết, băm về HASH_DIM chiều, chuẩn hóa L2. */
export function hashVector(text: string): Map<number, number> {
  const sy = syllables(text.normalize("NFC"));
  const v = new Map<number, number>();
  const add = (s: string) => {
    const k = fnv1a(s) % HASH_DIM;
    v.set(k, (v.get(k) || 0) + 1);
  };
  for (let i = 0; i < sy.length; i++) {
    add(sy[i]);
    if (i + 1 < sy.length) add(sy[i] + " " + sy[i + 1]);
  }
  let nrm = 0;
  for (const x of v.values()) nrm += x * x;
  nrm = Math.sqrt(nrm);
  if (nrm > 0) for (const [k, x] of v) v.set(k, x / nrm);
  return v;
}

/** Cosine với tâm ngành đã cắt (idx, val, chuẩn của tâm). */
export function simToCentroid(v: Map<number, number>, idx: number[], val: number[], norm: number): number | null {
  if (!v.size || norm <= 0) return null;
  let dot = 0;
  for (let i = 0; i < idx.length; i++) {
    const x = v.get(idx[i]);
    if (x) dot += x * val[i];
  }
  return dot / norm;
}

// ------------------------------------------------------------------ quản trị (tự nhận diện, người dùng sửa được)
const RE_DUAL =
  /chu tich (hdqt|hoi dong quan tri)\s*(kiem|dong thoi la|kiem nhiem)\s*(tong )?giam doc|(tong )?giam doc\s*(kiem|dong thoi la|kiem nhiem)\s*chu tich (hdqt|hoi dong quan tri)/;

const AUDITORS: Array<[string, RegExp, boolean]> = [
  ["Deloitte", /deloitte/, true],
  ["KPMG", /\bkpmg\b/, true],
  ["EY", /ernst\s*&?\s*(and\s*)?young|\bey viet nam\b/, true],
  ["PwC", /\bpwc\b|pricewaterhouse/, true],
  ["AASC", /\baasc\b/, false],
  ["A&C", /\ba\s*&\s*c\b/, false],
  ["AISC", /\baisc\b/, false],
  ["UHY", /\buhy\b/, false],
  ["RSM", /\brsm\b/, false],
  ["Grant Thornton", /grant\s*thornton/, false],
  ["BDO", /\bbdo\b/, false],
  ["Mazars / Forvis", /\bmazars\b|forvis/, false],
  ["Crowe", /\bcrowe\b/, false],
  ["Nexia", /\bnexia\b/, false],
  ["PKF", /\bpkf\b/, false],
  ["Moore", /\bmoore\b/, false],
  ["Baker Tilly", /baker\s*tilly/, false],
  ["VACO", /\bvaco\b/, false],
  ["CPA Việt Nam", /\bcpa\s*viet\s*nam\b|\bcpa vietnam\b/, false],
  ["AAC", /\baac\b/, false],
  ["AFC", /\bafc\b/, false],
  ["DTL", /\bdtl\b/, false],
  ["FAC", /\bfac\b/, false],
  ["Nhân Tâm Việt", /nhan tam viet/, false],
  ["An Việt", /\ban viet\b/, false],
  ["Chuẩn Việt", /chuan viet|vietvalues/, false],
  ["Sao Việt", /sao viet/, false],
  ["ECOVIS", /\becovis\b/, false],
  ["Kreston", /\bkreston\b/, false],
];

export function detectGov(rawPages: string[], kinds: PageKind[]): { dual: number; auditor: string | null; big4: number | null } {
  const full = rawPages.map(plain).join(" ");
  const dual = RE_DUAL.test(full) ? 1 : 0;
  const auditText = rawPages
    .filter((_, i) => kinds[i] === "audit")
    .map(plain)
    .join(" ");
  for (const src of [auditText, full]) {
    if (!src) continue;
    for (const [name, re, b4] of AUDITORS) if (re.test(src)) return { dual, auditor: name, big4: b4 ? 1 : 0 };
  }
  return { dual, auditor: null, big4: null };
}

/** Năm tài chính đoán từ văn bản. Như đề tài: năm tài chính là năm của BCTC (ngày 31/12/20xx) nên cụm ngày khóa sổ được
 *  tính nặng hơn tiêu đề "Báo cáo thường niên 20xx" (nhiều bìa ghi năm phát hành). */
export function guessFiscalYear(rawPages: string[]): number | null {
  const c = new Map<number, number>();
  const txt = rawPages.slice(0, 30).map(plain).join(" ");
  const add = (re: RegExp, w: number) => {
    for (const m of txt.matchAll(re)) {
      const y = Number(m[1]);
      c.set(y, (c.get(y) || 0) + w);
    }
  };
  add(/(?:31\/12\/|31\.12\.|ngay 31 thang 12 nam )(20[0-3][0-9])/g, 3);
  add(/nam tai chinh\s*(?:nam\s*)?(20[0-3][0-9])/g, 2);
  add(/(?:bao cao thuong nien|thuong nien)\s*(?:nam\s*)?(20[0-3][0-9])/g, 1);
  let best: number | null = null;
  let bc = 0;
  for (const [y, k] of c) if (k > bc || (k === bc && best != null && y < best)) [best, bc] = [y, k];
  return best;
}
