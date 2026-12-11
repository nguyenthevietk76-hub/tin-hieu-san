"""So sánh đặc trưng Python và JS trên vài BCTN thật (chỉ đọc NCKH_EWS)."""
import gzip, json, subprocess, sys
from pathlib import Path
import pandas as pd
sys.path.insert(0, str(Path(__file__).parent))
import scorer_features as F

SRC = Path(sys.argv[1] if len(sys.argv) > 1 else "D:/NCKH_EWS")
D = Path(__file__).parent / "cache" / "parity"
D.mkdir(parents=True, exist_ok=True)
lex = pd.read_csv(SRC / "labels/tu_dien_tone_v1.csv", encoding="utf-8").groupby("nhom")["cum_tu"].apply(list).to_dict()
(D / "lex.json").write_text(json.dumps(lex, ensure_ascii=False), encoding="utf-8")
tone = F.tone_regex(lex)
keys = sys.argv[2:] or ["AAA_2020", "NVL_2024", "HPG_2019", "VNM_2022", "CDC_2016"]
py = {}
for k in keys:
    p = SRC / "data/interim/text_raw" / f"{k}.jsonl.gz"
    if not p.exists():
        continue
    recs = [json.loads(l) for l in gzip.open(p, "rt", encoding="utf-8")]
    pages = [r.get("text") or "" for r in sorted((r for r in recs if "page" in r), key=lambda r: int(r["page"]))]
    (D / f"doc_{k}.json").write_text(json.dumps(pages, ensure_ascii=False), encoding="utf-8")
    c = F.clean_document(pages)
    tf = F.text_features(c["text"], tone)
    v = F.hash_vector(c["text"])
    py[f"doc_{k}.json"] = {"kinds": "".join(x[0] for x in c["kinds"]), "n_kept": c["n_kept"], "n_warn": c["n_warn"], **tf,
                           "vsig": sum(k2 * x for k2, x in v.items()), "vlen": len(v)}
js = json.loads(subprocess.run(["node", str(Path(__file__).parent / "test_parity.mjs"), str(D)], capture_output=True,
                               text=True, encoding="utf-8", check=True).stdout)
bad = 0
for f, a in py.items():
    b = js[f]
    for k, x in a.items():
        y = b.get(k)
        same = (x == y) if isinstance(x, (str, int)) or x is None or y is None else abs(x - y) <= 1e-9 * max(1, abs(x))
        if not same:
            bad += 1
            print("KHÁC", f, k, str(x)[:80], "|", str(y)[:80])
    print(f, "OK" if bad == 0 else "", {k: (round(v, 3) if isinstance(v, float) else v) for k, v in a.items() if k not in ("kinds",)},
          "dual/big4 JS:", b["dual"], b["big4"])
print("Số chỗ khác:", bad)
