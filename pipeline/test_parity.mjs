// Kiểm tra bản JS (app/src/lib/scorer/features.ts) và bản Python (scorer_features.py) cho cùng đặc trưng.
// Chạy: python pipeline/test_parity.py  (tự gọi node tệp này)
import fs from "node:fs";
import * as F from "../app/src/lib/scorer/features.ts";
const dir = process.argv[2];
const lex = JSON.parse(fs.readFileSync(dir + "/lex.json", "utf8"));
const tone = F.toneRegex(lex);
const out = {};
for (const f of fs.readdirSync(dir).filter((x) => x.startsWith("doc_"))) {
  const pages = JSON.parse(fs.readFileSync(dir + "/" + f, "utf8"));
  const c = F.cleanDocument(pages);
  const tf = F.textFeatures(c.text, tone);
  delete tf.tone_hits;
  const v = F.hashVector(c.text);
  let s = 0; for (const [k, x] of v) s += k * x;
  const g = F.detectGov(pages, c.kinds);
  out[f] = { kinds: c.kinds.map((x) => x[0]).join(""), n_kept: c.nKept, n_warn: c.nWarn, ...tf, vsig: s, vlen: v.size, dual: g.dual, big4: g.big4 };
}
console.log(JSON.stringify(out));
