import { useMemo, useState } from "react";
import { Chart } from "./Chart";
import { Seg } from "./ui";
import { fmtInt, fmtPct } from "../lib/format";
import { TIER_INFO, type EvalBlock, type Scorer, type TierKey } from "../lib/scorer/model";

/** Khoảng tin cậy 95% (Wilson) cho một tỷ lệ k/n. */
function wilson(k: number, n: number): [number, number] {
  if (!n) return [0, 0];
  const z = 1.96, p = k / n, d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

/** Độ tin cậy của dự báo: kết quả kiểm định ngoài mẫu, nói thẳng tỷ lệ đúng, báo nhầm, bỏ sót. */
export function ModelQuality({ m, highlight }: { m: Scorer; highlight?: TierKey | null }) {
  const [period, setPeriod] = useState<"test" | "holdout">("test");
  const e: EvalBlock = m.eval[period];
  const top = e.tiers[0];
  const [lo, hi] = wilson(top.cases, top.n);
  const falseAlarm = 1 - (top.rate ?? 0);
  const miss = 1 - e.recall20;

  const chart = useMemo(
    () => ({
      grid: { left: 8, right: 16, top: 30, bottom: 4, containLabel: true },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (ps: Array<{ dataIndex: number }>) => {
          const r = e.tiers[ps[0].dataIndex];
          return `<b>${r.name}</b><br/>${fmtInt(r.cases)}/${fmtInt(r.n)} doanh nghiệp bị xử lý = <b>${fmtPct(r.rate)}</b>`;
        },
      },
      xAxis: { type: "category", data: e.tiers.map((r) => r.name), axisLabel: { color: "var(--text-2)", fontSize: 12 } },
      yAxis: { type: "value", axisLabel: { formatter: (v: number) => `${Math.round(v * 100)}%` } },
      series: [
        {
          type: "bar",
          barWidth: "46%",
          data: e.tiers.map((r) => ({
            value: r.rate,
            itemStyle: { color: TIER_INFO[r.tier].color, opacity: highlight && highlight !== r.tier ? 0.35 : 1, borderRadius: [4, 4, 0, 0] },
          })),
          label: { show: true, position: "top", color: "var(--text)", fontWeight: 600, formatter: (p: { value: number }) => fmtPct(p.value) },
          markLine: {
            symbol: "none",
            lineStyle: { color: "var(--text-3)", type: "dashed" },
            label: { formatter: `Mức chung ${fmtPct(e.base)}`, color: "var(--text-2)", position: "insideEndTop" },
            data: [{ yAxis: e.base }],
          },
        },
      ],
    }),
    [e, highlight],
  );

  return (
    <div className="stack">
      <div className="row wrap" style={{ justifyContent: "space-between" }}>
        <span className="muted small">
          Kiểm tra như dùng thật: mỗi năm chỉ học các năm trước rồi dự báo năm sau, đối chiếu với quyết định xử lý thực tế trong 12 tháng.
        </span>
        <Seg value={period} onChange={setPeriod} options={[["test", "2019–2023"], ["holdout", "2024 (giữ riêng)"]]} />
      </div>

      <div className="kpi-strip">
        <div className="kpi">
          <div className="kpi-label">Đúng: nhóm Rất cao bị xử lý</div>
          <div className="kpi-value" style={{ color: TIER_INFO.very_high.color }}>{fmtPct(top.rate)}</div>
          <div className="kpi-foot">gấp {top.lift?.toLocaleString("vi-VN")} lần mức chung {fmtPct(e.base)} · khoảng 95%: {fmtPct(lo, 0)}–{fmtPct(hi, 0)}</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Báo nhầm</div>
          <div className="kpi-value">{Math.round(falseAlarm * 100)}/100</div>
          <div className="kpi-foot">doanh nghiệp bị xếp Rất cao không bị xử lý</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Bỏ sót</div>
          <div className="kpi-value">{fmtPct(miss, 0)}</div>
          <div className="kpi-foot">vụ vi phạm nằm ngoài nhóm 20% điểm cao nhất</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Độ phân biệt (AUC)</div>
          <div className="kpi-value">{e.roc_auc.toLocaleString("vi-VN")}</div>
          <div className="kpi-foot">0,5 = đoán mò · 1 = hoàn hảo</div>
        </div>
      </div>

      <Chart option={chart} height={240} />

      <p className="faint xs" style={{ margin: 0 }}>
        {fmtInt(e.n)} doanh nghiệp-năm, {fmtInt(e.cases)} vụ vi phạm.
        {period === "holdout" && " Mỗi nhóm cao chỉ vài chục doanh nghiệp nên tỷ lệ dao động mạnh."} Điểm cao là tín hiệu cần xem
        kỹ, không phải kết luận vi phạm.
      </p>
    </div>
  );
}
