"""
Tín Hiệu Sàn – mô hình chấm điểm một BCTN tải lên (trang "Chấm điểm BCTN").

Đọc dự án nghiên cứu NCKH_EWS ở chế độ CHỈ ĐỌC; mọi tệp sinh ra nằm trong app/public/data và pipeline/cache.

Thiết kế bám theo đề tài (bản báo cáo NCKH v3):
  * nhãn Y1 (E1, E3, E4, E7) trong 12 tháng sau ngày công bố BCTN; mẫu chính (bỏ mã-năm đang bị xử lý);
  * đặc trưng tài chính (ROA, nợ/TS, CFO/TS, quy mô, tăng trưởng doanh thu), quản trị – công bố (độ trễ công bố BCTN,
    Chủ tịch HĐQT kiêm TGĐ, kiểm toán Big4) và văn bản BCTN. Khác đề tài: văn bản được đo bằng các chỉ số tính được
    ngay trên trình duyệt (pipeline/scorer_features.py = app/src/lib/scorer/features.ts), không dùng PhoBERT/TF-IDF;
  * hồi quy logistic elastic net, trọng số lớp cân bằng; đánh giá cuốn chiếu: kiểm tra năm T (2019–2023) với mô hình học
    trên các năm ≤ T–2 và chọn siêu tham số trên năm T–1; năm 2024 là holdout (học ≤ 2022);
  * bốn nhóm rủi ro theo thứ hạng trong năm: Rất cao (top 5%), Cao (5–10%), Theo dõi (10–20%), Thấp.

    python pipeline/build_scorer.py              # dùng bộ nhớ đệm đặc trưng nếu có
    python pipeline/build_scorer.py --refresh    # tính lại đặc trưng văn bản (~15 phút)
"""
from __future__ import annotations

import argparse
import gzip
import json
import time
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime
from pathlib import Path

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, roc_auc_score

import scorer_features as F

SEED = 42
HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "app" / "public" / "data"
CACHE = HERE / "cache"
TOPK = 3000  # số chiều giữ lại của tâm văn bản mỗi ngành
CENTROID_YEARS = (2023, 2024)  # tâm ngành gửi xuống trình duyệt (BCTN năm 2024, 2025 so với năm trước)

FIN = ["roa", "leverage", "cfo_ta", "size", "sales_growth"]
GOV = ["arlag", "dual", "big4", "hist_y1_3y"]
TXT = ["w_log_syl", "w_sent_len", "w_numeric_share", "w_tone_neg", "w_tone_pos", "w_tone_unc", "w_tone_lit",
       "w_sim_industry"]
CONT = FIN + ["arlag", "hist_y1_3y"] + TXT
MISS = ["roa", "leverage", "cfo_ta", "size", "sales_growth", "arlag", "big4", "w_log_syl", "w_sim_industry"]
GRID = [(C, l1) for C in (0.01, 0.1, 1.0) for l1 in (0.0, 0.5)]
TIERS = [(0.05, "very_high", "Rất cao"), (0.10, "high", "Cao"), (0.20, "watch", "Theo dõi"), (1.01, "low", "Thấp")]
MUC = {"canh_bao": 1, "xu_phat": 1, "kiem_soat": 2, "kiem_soat_dac_biet": 2, "han_che_gd": 2, "tam_ngung_gd": 2,
       "huy_niem_yet": 3}
Y1_E = {"E1", "E3", "E4", "E7"}

LABEL = {
    "roa": "ROA (LNST / tổng tài sản)", "leverage": "Nợ phải trả / tổng tài sản", "cfo_ta": "Dòng tiền HĐKD / tổng tài sản",
    "size": "Quy mô (ln tổng tài sản)", "sales_growth": "Tăng trưởng doanh thu", "arlag": "Số ngày từ cuối năm tài chính đến khi công bố BCTN",
    "dual": "Chủ tịch HĐQT kiêm Tổng giám đốc", "hist_y1_3y": "Số lần bị xử lý vì vi phạm tuân thủ trong 3 năm trước", "big4": "Kiểm toán bởi Big4", "w_log_syl": "Độ dài BCTN (ln số âm tiết)",
    "w_sent_len": "Độ dài câu (âm tiết / câu)", "w_numeric_share": "Tỷ lệ con số trong văn bản", "w_tone_neg": "Từ ngữ tiêu cực (/1.000 âm tiết)",
    "w_tone_pos": "Từ ngữ tích cực (/1.000 âm tiết)", "w_tone_unc": "Từ ngữ bất định (/1.000 âm tiết)",
    "w_tone_lit": "Từ ngữ pháp lý (/1.000 âm tiết)", "w_sim_industry": "Mức giống BCTN cùng ngành năm trước", "hnx": "Niêm yết trên HNX",
}
BLOCK = {**{k: "fin" for k in FIN}, **{k: "gov" for k in GOV}, **{k: "txt" for k in TXT}, "hnx": "ctrl"}


def log(msg: str) -> None:
    print(f"[{datetime.now():%H:%M:%S}] {msg}", flush=True)


# ------------------------------------------------------------------ đặc trưng văn bản
def _pages(path: str) -> list[str]:
    recs = [json.loads(l) for l in gzip.open(path, "rt", encoding="utf-8")]
    return [r.get("text") or "" for r in sorted((r for r in recs if "page" in r), key=lambda r: int(r["page"]))]


def _pass1(args):
    path, lex = args
    tone = F.tone_regex(lex)
    c = F.clean_document(_pages(path))
    tf = F.text_features(c["text"], tone)
    v = F.hash_vector(c["text"]) if tf["n_syl"] >= 100 else {}
    name = Path(path).name.replace(".jsonl.gz", "")
    tk, fy = name.rsplit("_", 1)
    meta = {"ticker": tk, "fiscal_year": int(fy), "pages": c["n_pages"], "kept": c["n_kept"], "fs": c["n_fs"],
            "audit": c["n_audit"], "warn": c["n_warn"]}
    idx = np.fromiter(v.keys(), dtype=np.int64, count=len(v))
    val = np.fromiter(v.values(), dtype=np.float64, count=len(v))
    return {**meta, **tf}, idx, val


def _pass2(args):
    path, cents = args
    c = F.clean_document(_pages(path))
    v = F.hash_vector(c["text"])
    if not v:
        return None
    idx, val, nrm = cents
    dot = sum(v.get(int(i), 0.0) * x for i, x in zip(idx, val))
    return dot / nrm if nrm > 0 else None


def text_table(src: Path, panel: pd.DataFrame, lex: dict, refresh: bool) -> tuple[pd.DataFrame, dict]:
    fcache, ccache = CACHE / "scorer_text.csv", CACHE / "scorer_centroids.json"
    if fcache.exists() and ccache.exists() and not refresh:
        log("Dùng bộ nhớ đệm đặc trưng văn bản")
        return pd.read_csv(fcache), {tuple(json.loads(k)): tuple(v) for k, v in json.loads(ccache.read_text("utf-8")).items()}
    CACHE.mkdir(parents=True, exist_ok=True)
    ind = panel.set_index(["ticker", "fiscal_year"])["industry_l1"].to_dict()
    files = sorted((src / "data/interim/text_raw").glob("*.jsonl.gz"))
    files = [f for f in files if tuple((lambda a: (a[0], int(a[1])))(f.name.replace(".jsonl.gz", "").rsplit("_", 1))) in ind]
    log(f"Lượt 1: {len(files)} BCTN – làm sạch, đặc trưng, tâm ngành")
    t0 = time.time()
    rows, sums = [], {}
    with ProcessPoolExecutor() as ex:
        for i, (r, idx, val) in enumerate(ex.map(_pass1, [(str(f), lex) for f in files], chunksize=8), 1):
            rows.append(r)
            g = ind.get((r["ticker"], r["fiscal_year"]))
            if isinstance(g, str) and len(idx):
                k = (g, r["fiscal_year"])
                if k not in sums:
                    sums[k] = np.zeros(F.HASH_DIM)
                np.add.at(sums[k], idx, val)
            if i % 500 == 0:
                log(f"  {i}/{len(files)} | {(time.time() - t0) / 60:.1f} phút")
    cents = {}
    for k, s in sums.items():
        top = np.argsort(-s)[:TOPK]
        top = top[s[top] > 0]
        val = s[top] / np.linalg.norm(s)  # chỉ là hệ số tỷ lệ; cosine không đổi
        cents[k] = (top.tolist(), [round(float(x), 7) for x in val], float(np.sqrt(np.sum(np.round(val, 7) ** 2))))
    t = pd.DataFrame(rows)
    log(f"Lượt 2: mức giống với tâm ngành năm trước | {(time.time() - t0) / 60:.1f} phút")
    jobs, keys = [], []
    for f, r in zip(files, rows):
        g = ind.get((r["ticker"], r["fiscal_year"]))
        k = (g, r["fiscal_year"] - 1)
        if isinstance(g, str) and k in cents and r["n_syl"] >= 100:
            jobs.append((str(f), cents[k]))
            keys.append((r["ticker"], r["fiscal_year"]))
    sim = {}
    with ProcessPoolExecutor() as ex:
        for k, s in zip(keys, ex.map(_pass2, jobs, chunksize=8)):
            sim[k] = s
    t["w_sim_industry"] = [sim.get((a, b)) for a, b in zip(t.ticker, t.fiscal_year)]
    t.to_csv(fcache, index=False)
    ccache.write_text(json.dumps({json.dumps(list(k), ensure_ascii=False): v for k, v in cents.items()}, ensure_ascii=False),
                      "utf-8")
    log(f"Xong đặc trưng văn bản: {len(t)} BCTN | {(time.time() - t0) / 60:.1f} phút")
    return t, cents


# ------------------------------------------------------------------ mức độ vi phạm (như scripts/23 của đề tài)
def severity(src: Path) -> pd.DataFrame:
    ev = pd.read_csv(src / "labels/events_master_final.csv", encoding="utf-8-sig")
    ev = ev[ev.loai_nhan == "su_kien"].set_index("event_id")
    lab = pd.read_csv(src / "labels/labels_Y1_Y2.csv", encoding="utf-8-sig")
    rows = []
    for r in lab[lab.Y1 == 1].itertuples():
        muc, loai = 0, set()
        for tok in str(r.su_kien).split(";"):
            tok = tok.strip()
            if ":" not in tok:
                continue
            eid, es = tok.split(":", 1)
            es_y1 = {e for e in es.split("+") if e in Y1_E} | ({es} & Y1_E)
            if not es_y1 or eid not in ev.index:
                continue
            loai |= es_y1
            muc = max(muc, MUC.get(ev.at[eid, "bien_phap"], 0))
        rows.append({"ticker": r.ticker, "fiscal_year": r.fiscal_year, "muc": muc or None,
                     **{f"co_{e}": int(e in loai) for e in sorted(Y1_E)}})
    return pd.DataFrame(rows)


def history(src: Path, d: pd.DataFrame) -> pd.Series:
    """Số sự kiện Y1 (E1, E3, E4, E7) của DN trong 3 năm trước ngày công bố BCTN (chỉ thông tin trước origin), tối đa 3."""
    ev = pd.read_csv(src / "labels/events_master_final.csv", encoding="utf-8-sig")
    ev = ev[(ev.loai_nhan == "su_kien") & ev.nhan_cuoi_E.astype(str).str.contains("E1|E3|E4|E7")]
    ev = pd.DataFrame({"ticker": ev.ticker, "d": pd.to_datetime(ev.ngay_su_kien, errors="coerce")})
    o = d[["ticker", "fiscal_year"]].assign(origin=pd.to_datetime(d.origin, errors="coerce"))
    mm = o.merge(ev, on="ticker", how="left")
    mm["hit"] = (mm.d <= mm.origin) & (mm.d > mm.origin - pd.DateOffset(years=3))
    h = mm.groupby(["ticker", "fiscal_year"]).hit.sum()
    return pd.Series([min(3, int(h.get((a, b), 0))) for a, b in zip(d.ticker, d.fiscal_year)], index=d.index, dtype=float)


# ------------------------------------------------------------------ mô hình
class Prep:
    """Winsorize 1–99%, điền trung vị + chỉ báo thiếu, chuẩn hóa – học trên tập huấn luyện."""

    def __init__(self, inds: list[str]):
        self.inds = inds

    def raw(self, d: pd.DataFrame) -> pd.DataFrame:
        X = pd.DataFrame(index=d.index)
        for v in FIN + GOV + TXT:
            X[v] = pd.to_numeric(d[v], errors="coerce")
        for v in MISS:
            X[f"miss_{v}"] = X[v].isna().astype(float)
        X["hnx"] = (d["exchange"] == "HNX").astype(float)
        for g in self.inds[1:]:
            X[f"ind_{g}"] = (d["industry_l1"] == g).astype(float)
        return X

    def fit(self, d: pd.DataFrame) -> "Prep":
        X = self.raw(d)
        # cột hoàn toàn trống trong tập học (VD: mức giống ngành năm 2015 chưa có năm trước để so) → không cắt, điền 0
        q = lambda v, a: float(X[v].quantile(a)) if X[v].notna().any() else (-np.inf if a < .5 else np.inf)
        self.lo = {v: q(v, 0.01) for v in CONT}
        self.hi = {v: q(v, 0.99) for v in CONT}
        for v in CONT:
            X[v] = X[v].clip(self.lo[v], self.hi[v])
        self.med = {v: (float(X[v].median()) if X[v].notna().any() else 0.0) for v in FIN + GOV + TXT}
        X = X.fillna(self.med)
        self.cols = list(X.columns)
        self.mu = X.mean().to_dict()
        self.sd = {k: (float(s) if s > 0 else 1.0) for k, s in X.std(ddof=0).items()}
        return self

    def transform(self, d: pd.DataFrame) -> np.ndarray:
        X = self.raw(d)
        for v in CONT:
            X[v] = X[v].clip(self.lo[v], self.hi[v])
        X = X.fillna(self.med)
        return ((X[self.cols] - pd.Series(self.mu)[self.cols]) / pd.Series(self.sd)[self.cols]).to_numpy()


def fit(d: pd.DataFrame, inds, C, l1):
    pr = Prep(inds).fit(d)
    m = LogisticRegression(solver="saga", C=C, l1_ratio=l1, class_weight="balanced",
                           max_iter=5000, random_state=SEED)
    m.fit(pr.transform(d), d["Y1"].to_numpy())
    return pr, m


def predict(pr, m, d):
    return m.predict_proba(pr.transform(d))[:, 1]


def logit(pr, m, d) -> np.ndarray:
    return pr.transform(d) @ m.coef_[0] + m.intercept_[0]


def prior_offset(y: pd.Series) -> float:
    """Trọng số lớp cân bằng làm lệch hệ số chặn đúng ln(n0/n1); trừ đi để ra xác suất theo tỷ lệ thực (King & Zeng 2001)."""
    return float(np.log((len(y) - y.sum()) / y.sum()))


def contributions(pr, m, d: pd.DataFrame) -> list[dict]:
    """Đóng góp log-odds của từng yếu tố so với DN trung bình (gộp chỉ báo thiếu vào biến gốc, gộp các biến ngành)."""
    Z = pr.transform(d) * m.coef_[0]
    keys = [c[5:] if c.startswith("miss_") else "industry" if c.startswith("ind_") else c for c in pr.cols]
    uniq = list(dict.fromkeys(keys))
    pos = {k: [j for j, x in enumerate(keys) if x == k] for k in uniq}
    return [{k: round(float(row[pos[k]].sum()), 3) for k in uniq} for row in Z]


def raw_inputs(d: pd.DataFrame) -> list[dict]:
    cols = FIN + GOV + TXT
    return [{k: round(float(v), 4) for k, v in zip(cols, row) if pd.notna(v)} for row in d[cols].to_numpy(dtype=float)]


def tier_of(rank_pct: pd.Series) -> pd.Series:
    out = pd.Series("low", index=rank_pct.index)
    for q, k, _ in reversed(TIERS[:-1]):
        out[rank_pct <= q] = k
    return out


def tier_table(pred: pd.DataFrame) -> list[dict]:
    base = pred.y.mean()
    tot = pred.y.sum()
    out, cum = [], 0
    for _, k, name in TIERS:
        g = pred[pred.tier == k]
        cum += g.y.sum()
        cases = g[g.y == 1]
        mix = cases.muc.value_counts().to_dict()
        out.append({"tier": k, "name": name, "n": int(len(g)), "cases": int(g.y.sum()),
                    "rate": round(float(g.y.mean()), 4) if len(g) else None,
                    "lift": round(float(g.y.mean() / base), 2) if len(g) and base > 0 else None,
                    "cum_recall": round(float(cum / tot), 4) if tot else None,
                    "muc1": int(mix.get(1, 0)), "muc2": int(mix.get(2, 0)), "muc3": int(mix.get(3, 0)),
                    **{e: int(cases[f"co_{e}"].sum()) for e in sorted(Y1_E)}})
    return out


def summary(pred: pd.DataFrame) -> dict:
    y, p = pred.y.to_numpy(), pred.p.to_numpy()
    r = {"n": int(len(pred)), "cases": int(y.sum()), "base": round(float(y.mean()), 4),
         "roc_auc": round(float(roc_auc_score(y, p)), 3), "pr_auc": round(float(average_precision_score(y, p)), 3)}
    for q in (0.10, 0.20):
        r[f"recall{int(q * 100)}"] = round(float(pred[pred.r <= q].y.sum() / y.sum()), 4)
    for lv in (1, 2):
        s = pred[(pred.y == 1) & (pred.muc == lv)]
        r[f"muc{lv}_n"] = int(len(s))
        r[f"muc{lv}_recall10"] = round(float((s.r <= 0.10).mean()), 4) if len(s) else None
        r[f"muc{lv}_recall20"] = round(float((s.r <= 0.20).mean()), 4) if len(s) else None
    for e in ("E1", "E3", "E7"):
        s = pred[(pred.y == 1) & (pred[f"co_{e}"] == 1)]
        r[f"{e}_n"] = int(len(s))
        r[f"{e}_recall10"] = round(float((s.r <= 0.10).mean()), 4) if len(s) else None
    return r


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--src", default="D:/NCKH_EWS")
    ap.add_argument("--refresh", action="store_true")
    a = ap.parse_args()
    src = Path(a.src)
    t0 = time.time()
    panel = pd.read_csv(sorted((src / "data/processed").glob("panel_*.csv"))[-1], encoding="utf-8-sig")
    lexdf = pd.read_csv(src / "labels/tu_dien_tone_v1.csv", encoding="utf-8")
    lex = {g: sorted(set(x.strip().lower() for x in s if isinstance(x, str) and x.strip()))
           for g, s in lexdf.groupby("nhom")["cum_tu"]}
    txt, cents = text_table(src, panel, lex, a.refresh)

    d = panel[panel.main_sample == 1].merge(txt, on=["ticker", "fiscal_year"], how="left")
    sev = severity(src)
    d = d.merge(sev, on=["ticker", "fiscal_year"], how="left")
    for e in Y1_E:
        d[f"co_{e}"] = d[f"co_{e}"].fillna(0).astype(int)
    d["hist_y1_3y"] = history(src, d)
    inds = sorted(d.industry_l1.dropna().unique())
    log(f"Mẫu chính: {len(d)} DN-năm, {int(d.Y1.sum())} ca Y1; có văn bản: {int(d.n_syl.notna().sum())}")

    # --- chọn siêu tham số trên các năm validation (T–1) của 5 vòng kiểm tra
    score = {}
    for C, l1 in GRID:
        aps = []
        for T in range(2019, 2024):
            tr, va = d[d.fiscal_year <= T - 2], d[d.fiscal_year == T - 1]
            pr, m = fit(tr, inds, C, l1)
            aps.append(average_precision_score(va.Y1, predict(pr, m, va)))
        score[(C, l1)] = float(np.mean(aps))
        log(f"  C={C}, l1={l1}: PR-AUC validation TB = {score[(C, l1)]:.4f}")
    C, l1 = max(score, key=score.get)
    log(f"Chọn C={C}, l1_ratio={l1}")

    # --- dự báo ngoài mẫu
    preds = []
    for T in list(range(2019, 2024)) + [2024]:
        tr, te = d[d.fiscal_year <= T - 2], d[d.fiscal_year == T].copy()
        pr, m = fit(tr, inds, C, l1)
        te["p"] = predict(pr, m, te)
        preds.append(te)
    P = pd.concat(preds)
    P["y"] = P.Y1
    P["r"] = P.groupby("fiscal_year").p.rank(ascending=False, pct=True)
    P["tier"] = tier_of(P.r)
    kt, ho = P[P.fiscal_year <= 2023], P[P.fiscal_year == 2024]
    per_year = {int(T): summary(P[P.fiscal_year == T]) for T in sorted(P.fiscal_year.unique())}

    # --- mô hình triển khai: học trên toàn bộ 2015–2024
    pr, m = fit(d, inds, C, l1)
    coef = dict(zip(pr.cols, m.coef_[0].tolist()))
    d24 = d[d.fiscal_year == 2024].copy()
    d24["p"] = predict(pr, m, d24)
    logit24 = np.log(d24.p / (1 - d24.p))
    cut = {k: float(np.quantile(logit24, 1 - q)) for q, k, _ in TIERS[:-1]}
    ref = {v: {"p10": float(d24[v].quantile(.1)), "p50": float(d24[v].median()), "p90": float(d24[v].quantile(.9))}
           for v in FIN + GOV + TXT if d24[v].notna().sum() > 20}

    rmc = pd.read_csv(src / "results/tables/tang_rui_ro_M3b.csv", encoding="utf-8-sig")
    research = [{"period": r.giai_doan, "tier": r.tang[2:], "n": int(r.so_dn), "cases": int(r.so_vi_pham),
                 "rate": round(float(r.ty_le_vi_pham), 4), "lift": round(float(r.gap_lan_co_so), 2),
                 "cum_recall": round(float(r.luy_ke_phat_hien), 4)} for r in rmc.itertuples()]

    out = {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "train": {"years": [int(d.fiscal_year.min()), int(d.fiscal_year.max())], "n": int(len(d)), "cases": int(d.Y1.sum()),
                  "C": C, "l1_ratio": l1, "val_pr_auc": round(score[(C, l1)], 4)},
        "features": {"fin": FIN, "gov": GOV, "txt": TXT, "miss": MISS, "cont": CONT, "label": LABEL, "block": BLOCK},
        "industries": inds,
        "prep": {"lo": pr.lo, "hi": pr.hi, "med": pr.med, "mu": pr.mu, "sd": pr.sd, "cols": pr.cols},
        "coef": coef, "intercept": float(m.intercept_[0]),
        "cut_logit": cut, "ref_logits_2024": sorted(round(float(x), 4) for x in logit24), "ref_values_2024": ref,
        "eval": {"test": {"label": "Kiểm tra 2019–2023", **summary(kt), "tiers": tier_table(kt)},
                 "holdout": {"label": "Holdout 2024", **summary(ho), "tiers": tier_table(ho)},
                 "per_year": per_year},
        "research_m3b": research,
        "lexicon": lex,
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "scorer.json").write_text(json.dumps(out, ensure_ascii=False), "utf-8")
    cent_out = {str(y): {g: {"idx": cents[(g, y)][0], "val": cents[(g, y)][1], "norm": cents[(g, y)][2]}
                         for g in inds if (g, y) in cents} for y in CENTROID_YEARS}
    (OUT / "scorer_centroids.json").write_text(json.dumps(cent_out, separators=(",", ":")), "utf-8")
    for k in ("test", "holdout"):
        e = out["eval"][k]
        log(f"{e['label']}: ROC {e['roc_auc']} PR {e['pr_auc']} | top10 {e['recall10']:.1%} top20 {e['recall20']:.1%}")
        for t in e["tiers"]:
            log(f"   {t['name']:9s} n={t['n']:5d} ca={t['cases']:3d} tỷ lệ={t['rate']:.1%} gấp={t['lift']} lũy kế={t['cum_recall']:.1%}")
    log(f"Xong | {(time.time() - t0) / 60:.1f} phút")


if __name__ == "__main__":
    main()
