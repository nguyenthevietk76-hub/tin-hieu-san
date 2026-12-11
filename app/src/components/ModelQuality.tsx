import { useMemo, useState } from "react";
import { Chart } from "./Chart";
import { Seg } from "./ui";
import { fmtInt, fmtPct } from "../lib/format";
import { TIER_INFO, type EvalBlock, type Scorer, type TierKey } from "../lib/scorer/model";

const pct0 = (v: number | null | undefined) => (v == null ? "—" : fmtPct(v, 0));

/** "Mô hình dự báo tốt đến đâu": kết quả kiểm định ngoài mẫu của mô hình chấm điểm trên web. */
export function ModelQuality({ m, highlight }: { m: Scorer; highlight?: TierKey | null }) {
  const [period, setPeriod] = useState<"test" | "holdout">("test");
  const e: EvalBlock = m.eval[period];

  const rateChart = useMemo(() => {
    const t = e.tiers;
    return {
      grid: { left: 8, right: 16, top: 34, bottom: 4, containLabel: true },
      tooltip: {
        trigger: "axis",
        axisPointer: { type: "shadow" },
        formatter: (ps: Array<{ dataIndex: number }>) => {
          const r = t[ps[0].dataIndex];
          return `<b>${r.name}</b> (${TIER_INFO[r.tier].range})<br/>${fmtInt(r.cases)}/${fmtInt(r.n)} doanh nghiệp bị xử lý = <b>${fmtPct(r.rate)}</b><br/>gấp ${r.lift?.toLocaleString("vi-VN")} lần mức chung`;
        },
      },
      xAxis: { type: "category", data: t.map((r) => r.name), axisLabel: { color: "var(--text-2)", fontSize: 12 } },
      yAxis: { type: "value", axisLabel: { formatter: (v: number) => `${Math.round(v * 100)}%` } },
      series: [
        {
          type: "bar",
          barWidth: "46%",
          data: t.map((r) => ({
            value: r.rate,
            itemStyle: {
              color: TIER_INFO[r.tier].color,
              opacity: highlight && highlight !== r.tier ? 0.35 : 1,
              borderRadius: [4, 4, 0, 0],
            },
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
    };
  }, [e, highlight]);

  const mixChart = useMemo(() => {
    const t = e.tiers;
    const S = [
      ["muc1", "Mức 1 · cảnh báo, xử phạt", "var(--yellow)"],
      ["muc2", "Mức 2 · kiểm soát, hạn chế, tạm ngừng", "var(--red-2)"],
      ["muc3", "Mức 3 · hủy niêm yết", "var(--red)"],
    ] as const;
    return {
      grid: { left: 8, right: 16, top: 40, bottom: 4, containLabel: true },
      legend: { top: 0 },
      tooltip: { trigger: "axis", axisPointer: { type: "shadow" } },
      xAxis: { type: "category", data: t.map((r) => r.name) },
      yAxis: { type: "value", minInterval: 1 },
      series: S.map(([k, name, color]) => ({
        type: "bar",
        stack: "m",
        name,
        barWidth: "46%",
        itemStyle: { color },
        data: t.map((r) => r[k]),
      })),
    };
  }, [e]);

  const research = m.research_m3b.filter((r) => (period === "test" ? r.period.startsWith("Kiểm") : r.period.startsWith("Holdout")));
  const top = e.tiers[0];

  return (
    <div className="stack">
      <div className="row wrap" style={{ justifyContent: "space-between" }}>
        <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
          Mô hình được thử như khi dùng thật: mỗi năm chỉ học từ dữ liệu các năm trước rồi chấm điểm năm sau, sau đó đối chiếu với các
          quyết định xử lý thực tế trong 12 tháng kể từ ngày công bố báo cáo thường niên.
        </p>
        <Seg
          value={period}
          onChange={setPeriod}
          options={[
            ["test", "Kiểm tra 2019–2023"],
            ["holdout", "Năm 2024 (giữ riêng)"],
          ]}
        />
      </div>

      <div className="kpi-strip">
        <div className="kpi">
          <div className="kpi-label">Nhóm Rất cao bị xử lý</div>
          <div className="kpi-value" style={{ color: TIER_INFO.very_high.color }}>{fmtPct(top.rate)}</div>
          <div className="kpi-foot">gấp {top.lift?.toLocaleString("vi-VN")} lần mức chung {fmtPct(e.base)}</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Bắt được trong top 10%</div>
          <div className="kpi-value">{pct0(e.recall10)}</div>
          <div className="kpi-foot">số vụ vi phạm rơi vào 10% điểm cao nhất</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Bắt được trong top 20%</div>
          <div className="kpi-value">{pct0(e.recall20)}</div>
          <div className="kpi-foot">chọn ngẫu nhiên 20% thì chỉ bắt được 20%</div>
        </div>
        <div className="kpi">
          <div className="kpi-label">Độ phân biệt (ROC-AUC)</div>
          <div className="kpi-value">{e.roc_auc.toLocaleString("vi-VN")}</div>
          <div className="kpi-foot">0,5 = đoán mò · 1 = hoàn hảo · {fmtInt(e.n)} DN-năm, {fmtInt(e.cases)} vụ</div>
        </div>
      </div>

      <div className="grid g-2">
        <div>
          <h3 className="h3">Tỷ lệ bị xử lý trong 12 tháng, theo nhóm rủi ro</h3>
          <Chart option={rateChart} height={260} />
        </div>
        <div>
          <h3 className="h3">Các vụ bắt được nặng đến đâu</h3>
          <Chart option={mixChart} height={260} />
        </div>
      </div>

      {period === "holdout" && (
        <p className="faint xs" style={{ margin: 0 }}>
          Năm 2024 mỗi nhóm cao chỉ có vài chục doanh nghiệp nên tỷ lệ từng nhóm dao động mạnh; nên đọc cùng giai đoạn 2019–2023.
        </p>
      )}

      <div className="callout">
        <b>Đọc thế nào?</b> Cứ 100 doanh nghiệp bị xếp <b>Rất cao</b> thì khoảng {Math.round((top.rate ?? 0) * 100)} doanh nghiệp bị cảnh
        báo, kiểm soát, xử phạt hoặc hủy niêm yết vì vi phạm tuân thủ trong 12 tháng sau đó; với doanh nghiệp bình thường con số này
        là khoảng {Math.round(e.base * 100)}. Điểm cao là <b>tín hiệu cần xem kỹ</b>, không phải kết luận doanh nghiệp vi phạm: phần lớn
        doanh nghiệp trong nhóm Rất cao vẫn không bị xử lý.
      </div>

      <div className="table-wrap">
        <table className="tbl">
          <thead>
            <tr>
              <th>Nhóm</th>
              <th className="r">Số DN-năm</th>
              <th className="r">Bị xử lý</th>
              <th className="r">Tỷ lệ</th>
              <th className="r">Gấp mức chung</th>
              <th className="r">Lũy kế bắt được</th>
              <th className="r">Mô hình đầy đủ của đề tài*</th>
            </tr>
          </thead>
          <tbody>
            {e.tiers.map((r, i) => (
              <tr key={r.tier} style={highlight === r.tier ? { background: "var(--bg-hover)" } : undefined}>
                <td>
                  <span className={`badge ${TIER_INFO[r.tier].cls}`}>{r.name}</span>{" "}
                  <span className="faint xs">{TIER_INFO[r.tier].range}</span>
                </td>
                <td className="r num">{fmtInt(r.n)}</td>
                <td className="r num">{fmtInt(r.cases)}</td>
                <td className="r num">{fmtPct(r.rate)}</td>
                <td className="r num">{r.lift?.toLocaleString("vi-VN")}×</td>
                <td className="r num">{fmtPct(r.cum_recall, 0)}</td>
                <td className="r num faint">
                  {research[i] ? `${fmtPct(research[i].rate)} · ${research[i].lift.toLocaleString("vi-VN")}×` : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="faint xs" style={{ margin: 0 }}>
        * Mô hình đầy đủ của đề tài (M3b) dùng thêm biểu diễn văn bản PhoBERT và TF-IDF nên không chạy được trên trình duyệt; mô hình
        trên trang này là bản rút gọn, học trên cùng dữ liệu {m.train.years[0]}–{m.train.years[1]} ({fmtInt(m.train.n)} DN-năm,{" "}
        {fmtInt(m.train.cases)} vụ vi phạm) và kiểm định theo cùng cách. Hai mô hình là hai kết quả riêng, không trộn lẫn.
      </p>
    </div>
  );
}
