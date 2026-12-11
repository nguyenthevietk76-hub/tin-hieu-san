/** Mô hình chấm điểm BCTN (scorer.json do pipeline/build_scorer.py sinh ra) – chạy trên trình duyệt. */

export type TierKey = "very_high" | "high" | "watch" | "low";

export interface TierRow {
  tier: TierKey;
  name: string;
  n: number;
  cases: number;
  rate: number | null;
  lift: number | null;
  cum_recall: number | null;
  muc1: number;
  muc2: number;
  muc3: number;
  E1: number;
  E3: number;
  E4: number;
  E7: number;
}

export interface EvalBlock {
  label: string;
  n: number;
  cases: number;
  base: number;
  roc_auc: number;
  pr_auc: number;
  recall10: number;
  recall20: number;
  muc1_n: number;
  muc1_recall10: number | null;
  muc1_recall20: number | null;
  muc2_n: number;
  muc2_recall10: number | null;
  muc2_recall20: number | null;
  E1_n: number;
  E1_recall10: number | null;
  E3_n: number;
  E3_recall10: number | null;
  E7_n: number;
  E7_recall10: number | null;
  tiers: TierRow[];
}

export interface Scorer {
  generated_at: string;
  train: { years: [number, number]; n: number; cases: number; C: number; l1_ratio: number; val_pr_auc: number };
  features: {
    fin: string[];
    gov: string[];
    txt: string[];
    miss: string[];
    cont: string[];
    label: Record<string, string>;
    block: Record<string, "fin" | "gov" | "txt" | "ctrl">;
  };
  industries: string[];
  prep: {
    lo: Record<string, number>;
    hi: Record<string, number>;
    med: Record<string, number>;
    mu: Record<string, number>;
    sd: Record<string, number>;
    cols: string[];
  };
  coef: Record<string, number>;
  intercept: number;
  cut_logit: Record<"very_high" | "high" | "watch", number>;
  ref_logits_2024: number[];
  ref_values_2024: Record<string, { p10: number; p50: number; p90: number }>;
  eval: { test: EvalBlock; holdout: EvalBlock; per_year: Record<string, Omit<EvalBlock, "tiers" | "label">> };
  research_m3b: Array<{ period: string; tier: string; n: number; cases: number; rate: number; lift: number; cum_recall: number }>;
  lexicon: Record<string, string[]>;
  examples?: Array<{ key: string; title: string; note: string; inputs: Inputs }>;
}

export type Centroids = Record<string, Record<string, { idx: number[]; val: number[]; norm: number }>>;

/** Giá trị đầu vào thô (null = không có → điền trung vị của tập huấn luyện, bật chỉ báo thiếu). */
export type Inputs = Record<string, number | null> & { exchange_hnx?: number | null };

export interface Contribution {
  key: string; // biến gốc (gộp cả chỉ báo thiếu)
  label: string;
  block: "fin" | "gov" | "txt" | "ctrl";
  value: number | null;
  contrib: number; // log-odds so với doanh nghiệp trung bình của tập huấn luyện
}

export interface ScoreResult {
  logit: number;
  tier: TierKey;
  pctAbove: number; // % doanh nghiệp năm 2024 có điểm thấp hơn
  contribs: Contribution[];
  blocks: Record<"fin" | "gov" | "txt" | "ctrl", number>;
  missing: string[];
}

export const TIER_INFO: Record<TierKey, { label: string; range: string; color: string; cls: string }> = {
  very_high: { label: "Rất cao", range: "5% điểm cao nhất", color: "var(--red)", cls: "b-vh" },
  high: { label: "Cao", range: "từ 5% đến 10%", color: "var(--red-2)", cls: "b-h" },
  watch: { label: "Theo dõi", range: "từ 10% đến 20%", color: "var(--yellow)", cls: "b-m" },
  low: { label: "Thấp", range: "80% còn lại", color: "var(--green)", cls: "b-l" },
};

export function score(m: Scorer, x: Inputs, industry: string | null, hnx: boolean): ScoreResult {
  const raw: Record<string, number> = {};
  const all = [...m.features.fin, ...m.features.gov, ...m.features.txt];
  const missing: string[] = [];
  for (const v of all) {
    let val = x[v];
    if (val == null || !isFinite(val)) {
      missing.push(v);
      val = null;
    }
    raw[`miss_${v}`] = val == null ? 1 : 0;
    if (val != null && m.features.cont.includes(v)) val = Math.min(m.prep.hi[v], Math.max(m.prep.lo[v], val));
    raw[v] = val == null ? m.prep.med[v] : val;
  }
  raw.hnx = hnx ? 1 : 0;
  for (const g of m.industries.slice(1)) raw[`ind_${g}`] = industry === g ? 1 : 0;

  let logit = m.intercept;
  const byKey = new Map<string, number>();
  for (const c of m.prep.cols) {
    const z = ((raw[c] ?? 0) - m.prep.mu[c]) / m.prep.sd[c];
    const k = m.coef[c] * z;
    logit += k;
    const base = c.startsWith("miss_") ? c.slice(5) : c.startsWith("ind_") ? "industry" : c;
    byKey.set(base, (byKey.get(base) || 0) + k);
  }
  const contribs: Contribution[] = [...byKey.entries()].map(([key, contrib]) => ({
    key,
    contrib,
    label: key === "industry" ? `Ngành: ${industry ?? "chưa rõ"}` : m.features.label[key] ?? key,
    block: key === "industry" ? "ctrl" : m.features.block[key] ?? "ctrl",
    value: key in raw && !missing.includes(key) && key !== "industry" ? (x[key] as number) : null,
  }));
  const blocks = { fin: 0, gov: 0, txt: 0, ctrl: 0 };
  for (const c of contribs) blocks[c.block] += Math.abs(c.contrib);
  const ref = m.ref_logits_2024;
  let lo = 0;
  while (lo < ref.length && ref[lo] < logit) lo++;
  const tier: TierKey =
    logit >= m.cut_logit.very_high ? "very_high" : logit >= m.cut_logit.high ? "high" : logit >= m.cut_logit.watch ? "watch" : "low";
  return { logit, tier, pctAbove: (100 * lo) / ref.length, contribs, blocks, missing };
}

/** Các biến tài chính của năm t từ dòng BCTC năm của web (nguồn Vietcap); null nếu thiếu. */
export function finFromRows(rows: Array<Record<string, number | string | null>>, fy: number) {
  const cur = rows.find((r) => r.fiscal_year === fy);
  const prev = rows.find((r) => r.fiscal_year === fy - 1);
  const n = (r: Record<string, number | string | null> | undefined, k: string) => {
    const v = r?.[k];
    return typeof v === "number" && isFinite(v) ? v : null;
  };
  if (!cur) return null;
  const ta = n(cur, "total_assets");
  const taPrev = n(prev, "total_assets");
  const ni = n(cur, "net_income");
  const rev = n(cur, "net_revenue");
  const revPrev = n(prev, "net_revenue");
  const taAvg = ta != null && taPrev != null ? (ta + taPrev) / 2 : ta;
  const div = (a: number | null, b: number | null) => (a != null && b != null && b !== 0 ? a / b : null);
  return {
    roa: div(ni, taAvg),
    leverage: div(n(cur, "liabilities"), ta),
    cfo_ta: div(n(cur, "cfo"), ta),
    size: ta != null && ta > 0 ? Math.log(ta) : null,
    sales_growth: rev != null && revPrev != null && revPrev > 0 ? (rev - revPrev) / revPrev : null,
    public_date: typeof cur.public_date === "string" ? cur.public_date : null,
  };
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}
