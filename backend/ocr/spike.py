"""Task 0 spike: measure PP-OCR quality and speed on this machine, CPU vs DirectML.

Usage:
  python spike.py --input C:/.../zh-page1.png --lang zh --truth C:/.../zh-truth.txt
  python spike.py --input C:/.../zh-page1.png --lang zh --truth C:/.../zh-truth.txt --dml
  python spike.py --input C:/.../zh-digital.pdf --lang zh --probe

Reports: init ms, per-page ms, lines, chars, mean confidence, character error rate
against the ground truth, line recovery, and whether the reading order held.
"""

import argparse
import json
import sys
import time
from pathlib import Path

import pymupdf

MODEL_LANG = {"zh": "ch", "ja": "japan"}


def levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def normalise(s: str) -> str:
    """Drop layout whitespace only. Punctuation is NOT normalised: it is part of
    what we are measuring."""
    return "".join(ch for ch in s if not ch.isspace() and ch != "\u3000")


def load_image(path: str, dpi: int):
    """A PDF page becomes an image the way the importer will do it."""
    if path.lower().endswith(".pdf"):
        doc = pymupdf.open(path)
        pix = doc[0].get_pixmap(dpi=dpi)
        import numpy as np

        arr = np.frombuffer(pix.samples, dtype=np.uint8).reshape(
            pix.height, pix.width, pix.n
        )
        doc.close()
        return arr
    return path


def probe_pdf(path: str) -> dict:
    doc = pymupdf.open(path)
    text_pages, ocr_pages = [], []
    for i, page in enumerate(doc, 1):
        t = page.get_text("text").strip()
        cjk = sum(1 for ch in t if "\u4e00" <= ch <= "\u9fff" or "\u3040" <= ch <= "\u30ff")
        (text_pages if len(t) >= 40 and cjk / max(len(t), 1) >= 0.30 else ocr_pages).append(i)
    n = len(doc)
    doc.close()
    return {"kind": "pdf", "pages": n, "textLayerPages": text_pages, "ocrPages": ocr_pages}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--lang", choices=["zh", "ja"], default="zh")
    ap.add_argument("--truth")
    ap.add_argument("--dpi", type=int, default=300)
    ap.add_argument("--dml", action="store_true", help="use the DirectML (GPU) provider")
    ap.add_argument("--runs", type=int, default=2)
    ap.add_argument("--probe", action="store_true")
    ap.add_argument("--json", action="store_true", help="print only the JSON summary")
    args = ap.parse_args()

    if args.probe:
        print(json.dumps(probe_pdf(args.input) if args.input.lower().endswith(".pdf")
                         else {"kind": "image", "pages": 1, "textLayerPages": [], "ocrPages": [1]},
                         ensure_ascii=False))
        return 0

    from rapidocr import RapidOCR

    # rapidocr 3.x: dotted keys into its config. The recogniser is the language-
    # specific part — PP-OCRv6's multilingual rec model covers Japanese, while
    # rapidocr-onnxruntime 1.4.4 bundles Chinese models ONLY (it has no
    # lang_type param at all, so asking it for Japanese silently gives garbage:
    # 289 chars out of ~840, mean conf 0.877, CER 0.73).
    params = {
        "Rec.lang_type": "japan" if args.lang == "ja" else "ch",
        "Global.log_level": "warning",
    }
    if args.dml:
        params["EngineConfig.onnxruntime.use_dml"] = True

    t0 = time.perf_counter()
    engine = RapidOCR(params=params)
    init_ms = (time.perf_counter() - t0) * 1000

    img = load_image(args.input, args.dpi)
    runs, out = [], None
    for _ in range(args.runs):
        t0 = time.perf_counter()
        out = engine(img)
        runs.append((time.perf_counter() - t0) * 1000)

    ocr_lines = list(getattr(out, "txts", None) or [])
    scores = [float(s) for s in (getattr(out, "scores", None) or [])]
    text = "".join(ocr_lines)

    summary = {
        "input": Path(args.input).name,
        "lang": args.lang,
        "provider": "directml" if args.dml else "cpu",
        "init_ms": round(init_ms),
        "page_ms": [round(r) for r in runs],
        "lines": len(ocr_lines),
        "chars": len(normalise(text)),
        "mean_conf": round(sum(scores) / len(scores), 4) if scores else None,
    }

    if args.truth:
        truth = Path(args.truth).read_text(encoding="utf-8")
        a, b = normalise(truth), normalise(text)
        summary["truth_chars"] = len(a)
        summary["cer"] = round(levenshtein(a, b) / max(len(a), 1), 4)

        truth_lines = [ln.strip() for ln in truth.splitlines() if ln.strip()]
        matched, order, last = 0, True, -1
        for tl in truth_lines:
            best, best_i = 0.0, -1
            nt = normalise(tl)
            for i, ol in enumerate(ocr_lines):
                no = normalise(ol)
                if not no:
                    continue
                import difflib

                r = difflib.SequenceMatcher(None, nt, no).ratio()
                if r > best:
                    best, best_i = r, i
            if best >= 0.85:
                matched += 1
                if best_i < last:
                    order = False
                last = best_i
        summary["truth_lines"] = len(truth_lines)
        summary["line_recovery"] = round(matched / max(len(truth_lines), 1), 4)
        summary["reading_order_ok"] = order

    if args.json:
        print(json.dumps(summary, ensure_ascii=False))
    else:
        print(json.dumps(summary, ensure_ascii=False, indent=2))
        print("\n--- first 3 OCR lines ---")
        for ln in ocr_lines[:3]:
            print(repr(ln))
        print("--- last 2 OCR lines ---")
        for ln in ocr_lines[-2:]:
            print(repr(ln))
    return 0


if __name__ == "__main__":
    sys.exit(main())
