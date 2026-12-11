"""Bản Python của app/src/lib/scorer/features.ts – phải cho kết quả giống hệt (kiểm tra: pipeline/test_parity.mjs).

Dùng để tính đặc trưng huấn luyện mô hình chấm điểm BCTN của web từ văn bản thô theo trang của đề tài (chỉ đọc)."""
from __future__ import annotations

import math
import re
import unicodedata

HASH_DIM = 1 << 18


def plain(s: str) -> str:
    s = unicodedata.normalize("NFD", s or "").replace("đ", "d").replace("Đ", "D")
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return re.sub(r"\s+", " ", s.lower()).strip()


# ------------------------------------------------------------------ loại trang
def is_toc_page(t: str, idx: int, n: int) -> bool:
    if idx >= max(8, n // 5):
        return False
    p = plain(t)
    return bool(re.search(r"\bmuc luc\b", p)) or len(re.findall(r"\.{5,}|…{2,}", t)) >= 5


RE_FS_MARKS = re.compile(r"hinh thuc so huu von|chuan muc va che do ke toan|chinh sach ke toan ap dung|"
                         r"co so lap bao cao tai chinh|ky ke toan nam|don vi tien te su dung trong ke toan|"
                         r"nguyen tac ghi nhan|uoc tinh ke toan")


def is_fs_page(t: str) -> bool:
    p = plain(t)
    if re.search(r"\bma so\b", p) and re.search(r"thuyet minh|\btm\b", p):
        return True
    if re.search(r"(bang can doi ke toan|ket qua hoat dong kinh doanh|luu chuyen tien te)", p) and \
            len(re.findall(r"\d[\d.,]{6,}", t)) >= 15:
        return True
    toks = [w for w in re.split(r"\s+", t) if w]
    nums = sum(1 for w in toks if re.fullmatch(r"\(?-?[\d.,]{4,}\)?", w))
    if len(toks) >= 80 and nums / len(toks) > 0.35:
        return True
    if re.search(r"mau (so )?b ?0?9\b", p):
        return True
    return len(set(RE_FS_MARKS.findall(p))) >= 2


RE_FRONT_TOC = re.compile(r"(bang can doi ke toan|ket qua hoat dong kinh doanh|luu chuyen tien te|thuyet minh bao cao tai chinh|"
                          r"bao cao kiem toan|bao cao cua ban (tong )?giam doc)[^\n]{0,40}?\b\d{1,3}\s*(-|–|den)?\s*\d{0,3}\s*$",
                          re.M)


def is_fs_front_page(t: str) -> bool:
    p = plain(t)
    if re.search(r"trinh bay bao cao (nay )?(cung voi|va) (cac )?bao cao tai chinh", p):
        return True
    if re.search(r"trach nhiem cua ban (tong )?giam doc (doi voi|trong viec lap) (cac )?bao cao tai chinh", p) and \
            re.search(r"phe duyet|cam ket|trung thuc va hop ly", p):
        return True
    lines = "\n".join(plain(x) for x in t.split("\n"))
    return len(RE_FRONT_TOC.findall(lines)) >= 3


RE_NOTES_HEAD = re.compile(r"thuyet\s*m\w{0,3}h?\s+b\w{0,3}\s+\w{0,3}o\s+t\w{0,2}i\s+\w{0,4}nh|"
                           r"\b[b8e]\s?0[0-9]\s*[-–]\s*d[nm]")


def is_fs_notes_header(raw: str) -> bool:
    head = [plain(x) for x in raw.split("\n") if x.strip()][:6]
    return any(RE_NOTES_HEAD.search(x) for x in head)


AUDIT_MARKS = [r"trach nhiem cua kiem toan vien", r"co so (cua )?y kien kiem toan", r"y kien (cua )?kiem toan vien",
               r"trach nhiem cua ban (tong )?giam doc", r"cong ty tnhh kiem toan|kiem toan vien hanh nghe"]


def is_audit_page(t: str) -> bool:
    p = plain(t)
    if re.search(r"bao cao kiem toan doc lap", p) and re.search(r"kiem toan vien|y kien", p):
        return True
    if re.search(r"chung toi da kiem toan (bao cao tai chinh|cac bao cao tai chinh)", p):
        return True
    return sum(bool(re.search(m, p)) for m in AUDIT_MARKS) >= 3


def line_key(line: str) -> str:
    return re.sub(r"[0-9]+", "#", plain(line))


def repeated_keys(pages: list[str]) -> set[str]:
    n = len(pages)
    if n < 5:
        return set()
    hits: dict[str, int] = {}
    for t in pages:
        lines = [x for x in t.split("\n") if x.strip()]
        keys = set()
        for x in lines[:2] + lines[-2:]:
            k = line_key(x)
            if 4 <= len(k) <= 120:
                keys.add(k)
        for k in keys:
            hits[k] = hits.get(k, 0) + 1
    need = max(3, 0.3 * n)
    return {k for k, c in hits.items() if c >= need}


RE_WARN = re.compile(r"(dien|dua vao|bi|chuyen sang|ra khoi|thoat khoi|nam trong)\s+(dien\s+)?(bi\s+)?"
                     r"(canh bao|kiem soat dac biet|kiem soat|han che giao dich|tam ngung giao dich|dinh chi giao dich)")


def drop_warning_sentences(text: str) -> tuple[str, int]:
    parts = re.split(r"(?<=[.;!?])\s+|\n", text)
    keep, n = [], 0
    for s in parts:
        p = plain(s)
        if RE_WARN.search(p) and re.search(r"co phieu|chung khoan|ma ck|giao dich", p):
            n += 1
            continue
        keep.append(s)
    return "\n".join(keep), n


def clean_document(raw_pages: list[str]) -> dict:
    pages = [unicodedata.normalize("NFC", t or "") for t in raw_pages]
    rep = repeated_keys(pages)
    bodies = ["\n".join(x for x in t.split("\n") if line_key(x) not in rep) for t in pages]
    n = len(pages)
    kinds = []
    for i, t in enumerate(bodies):
        if not t.strip():
            kinds.append("empty")
        elif is_toc_page(t, i, n):
            kinds.append("toc")
        elif is_audit_page(t):
            kinds.append("audit")
        elif is_fs_page(t) or is_fs_front_page(t) or is_fs_notes_header(pages[i]):
            kinds.append("fs")
        else:
            kinds.append("text")
    keep = [k == "text" for k in kinds]
    for i in range(n):
        if kinds[i] != "text":
            continue
        a = i - 1
        while a >= 0 and kinds[a] == "empty":
            a -= 1
        b = i + 1
        while b < n and kinds[b] == "empty":
            b += 1
        if a >= 0 and b < n and kinds[a] in ("fs", "audit") and kinds[b] in ("fs", "audit"):
            keep[i] = False
    joined = "\n".join(t for t, k in zip(bodies, keep) if k)
    text, nw = drop_warning_sentences(joined)
    return {"kinds": kinds, "text": text, "n_pages": n, "n_kept": sum(keep), "n_fs": kinds.count("fs"),
            "n_audit": kinds.count("audit"), "n_warn": nw}


# ------------------------------------------------------------------ đặc trưng
RE_NUMTOK = re.compile(r"^\(?[0-9.,%]*[0-9][0-9.,%]*\)?[.,;:]?$")
RE_EDGE = re.compile(r"^[\W_]+|[\W_]+$")
RE_SENT_END = re.compile(r"[.!?][\"”’')\]]*$")


def has_letter(s: str) -> bool:
    return any(c.isalpha() for c in s)


def tone_regex(lex: dict[str, list[str]]) -> dict[str, re.Pattern]:
    out = {}
    for g, lst in lex.items():
        ps = sorted({unicodedata.normalize("NFC", x.strip().lower()) for x in lst if x and x.strip()},
                    key=lambda x: (-len(x), x))
        out[g] = re.compile(r"(?<!\w)(?:" + "|".join(re.escape(x) for x in ps) + r")(?!\w)")
    return out


def syllables(text: str) -> list[str]:
    out = []
    for tok in re.split(r"\s+", text):
        if not tok or not has_letter(tok):
            continue
        s = RE_EDGE.sub("", tok).lower()
        if s:
            out.append(s)
    return out


def text_features(text: str, tone: dict[str, re.Pattern]) -> dict:
    t = unicodedata.normalize("NFC", text)
    toks = [x for x in re.split(r"\s+", t) if x]
    n_syl = n_num = cur = 0
    sents = []
    for tok in toks:
        if has_letter(tok):
            n_syl += 1
            cur += 1
        elif RE_NUMTOK.match(tok):
            n_num += 1
        if RE_SENT_END.search(tok):
            if cur > 0:
                sents.append(cur)
            cur = 0
    if cur > 0:
        sents.append(cur)
    flat = " ".join(syllables(t))
    cnt = {g: len(rx.findall(flat)) for g, rx in tone.items()}
    per = (lambda g: 1000 * cnt.get(g, 0) / n_syl if n_syl > 0 else None)
    pn = cnt.get("tich_cuc", 0) + cnt.get("tieu_cuc", 0)
    return {
        "n_syl": n_syl, "n_sent": len(sents),
        "w_log_syl": math.log(n_syl) if n_syl > 0 else None,
        "w_sent_len": sum(sents) / len(sents) if sents else None,
        "w_long_sent": sum(1 for s in sents if s > 60) / len(sents) if sents else None,
        "w_numeric_share": n_num / (n_num + n_syl) if n_num + n_syl > 0 else None,
        "w_tone_neg": per("tieu_cuc"), "w_tone_pos": per("tich_cuc"), "w_tone_unc": per("bat_dinh"),
        "w_tone_lit": per("phap_ly"),
        "w_tone_net": (cnt.get("tich_cuc", 0) - cnt.get("tieu_cuc", 0)) / pn if pn > 0 else None,
    }


def fnv1a(s: str) -> int:
    h = 0x811C9DC5
    for b in s.encode("utf-8"):
        h ^= b
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def hash_vector(text: str) -> dict[int, float]:
    sy = syllables(unicodedata.normalize("NFC", text))
    v: dict[int, float] = {}
    for i, s in enumerate(sy):
        k = fnv1a(s) % HASH_DIM
        v[k] = v.get(k, 0) + 1
        if i + 1 < len(sy):
            k = fnv1a(s + " " + sy[i + 1]) % HASH_DIM
            v[k] = v.get(k, 0) + 1
    nrm = math.sqrt(sum(x * x for x in v.values()))
    if nrm > 0:
        v = {k: x / nrm for k, x in v.items()}
    return v
