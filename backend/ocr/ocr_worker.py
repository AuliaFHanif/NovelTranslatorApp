"""OCR worker — turns PDFs and page images into text, one NDJSON line per page.

Contract (parsed line-by-line by backend/services/importJobService.js):

  stdout  {"file":0,"page":12,"kind":"ocr","chars":1180,"conf":0.91,"ms":940,"flags":[]}
  disk    <out-dir>/pages/<file>-<page>.json   {file,page,kind,chars,conf,ms,flags,text}
  --probe {"kind":"pdf|image","pages":214,"textLayerPages":[...],"ocrPages":[...]}

Several inputs go in ONE invocation (`--input a.webp --input b.webp ...`) because loading
the models costs ~20 s: a 216-page folder must not pay that 216 times. `file` is the input's
index, `page` is 1-based inside that file, and `--pages` only applies to a single input.

Engines, chosen by measurement (docs/plans/2026-12-22-ocr-import.md):
  zh  RapidOCR PP-OCRv6 det+rec (DirectML when present).
  ja  RapidOCR det (boxes) + manga-ocr recognition. PP-OCRv6 reads Japanese kanji but drops
      every '。' and nearly all small kana (751 chars / 0 '。' / 2 small kana on a real page
      vs 808 / 11 / 11 with manga-ocr). manga-ocr returns no score, so `conf` is null for ja
      and the low-conf flag does not apply.

Ordering: vertical pages (manga, tategaki) go through the recursive XY-cut, horizontal pages
through row bands — see reading_order.py for the measurement behind that choice.
"""

from __future__ import annotations

import argparse
import json
import logging
import re
import sys
import time
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
from reading_order import (  # noqa: E402
    Line,
    is_vertical,
    order_lines_bands,
    order_lines_xycut,
)

# A PDF page with this much real text is a text page, not a scan: do not OCR it.
TEXT_LAYER_MIN_CHARS = 40
TEXT_LAYER_MIN_CJK = 0.30

PAGE_NUMBER_RE = re.compile(r"^[\s\-—–]*(?:\d{1,4}|[０-９]{1,4})[\s\-—–]*$")
LOW_CONF = 0.85
SHORT_PAGE = 100


def _pymupdf():
    """Imported lazily: an image-only run needs no PDF library."""
    import pymupdf

    return pymupdf


def _cjk_ratio(text: str) -> float:
    if not text:
        return 0.0
    cjk = sum(
        1
        for ch in text
        if "\u4e00" <= ch <= "\u9fff"
        or "\u3040" <= ch <= "\u30ff"
        or "\u3400" <= ch <= "\u4dbf"
    )
    return cjk / len(text)


def text_layer(page) -> str:
    """The page's own text, or '' when it is a scan and has to be OCR'd."""
    raw = page.get_text("text").strip()
    if len(raw) >= TEXT_LAYER_MIN_CHARS and _cjk_ratio(raw) >= TEXT_LAYER_MIN_CJK:
        return raw
    return ""


def furniture_filter(lines: list[Line]) -> list[Line]:
    """Drop folios (page numbers) the recogniser reads as a text line."""
    return [l for l in lines if not PAGE_NUMBER_RE.match(l.text)]


def _has_directml() -> bool:
    try:
        import onnxruntime as ort

        return "DmlExecutionProvider" in ort.get_available_providers()
    except Exception:
        return False


class Engines:
    """Lazily built, so --probe never loads a model."""

    def __init__(self, lang: str) -> None:
        self.lang = lang
        self._ocr = None
        self._mocr = None

    def _rapidocr(self, use_rec: bool):
        from rapidocr import RapidOCR

        params = {
            "Global.use_det": True,
            "Global.use_rec": use_rec,
            "Global.use_cls": use_rec,
            "Global.log_level": "error",
            "Rec.lang_type": "ch",
        }
        if _has_directml():
            params["EngineConfig.onnxruntime.use_dml"] = True
        engine = RapidOCR(params=params)
        # RapidOCR resets its logger level on construction; stdout must stay clean NDJSON.
        logging.getLogger("RapidOCR").setLevel(logging.ERROR)
        return engine

    def detector(self):
        if self._ocr is None:
            self._ocr = self._rapidocr(use_rec=(self.lang != "ja"))
        return self._ocr

    def manga_ocr(self):
        if self._mocr is None:
            from manga_ocr import MangaOcr

            self._mocr = MangaOcr()
        return self._mocr

    def warm_up(self) -> None:
        """Load models now so the first real page's `ms` is not a model-load measurement."""
        blank = Image.new("RGB", (64, 64), "white")
        self.detector()(blank)
        if self.lang == "ja":
            self.manga_ocr()(blank)


def _boxes(raw):
    out = []
    for b in raw:
        xs = [p[0] for p in b]
        ys = [p[1] for p in b]
        out.append((min(xs), min(ys), max(xs), max(ys)))
    return out


def recognise(image: Image.Image, lang: str, engines: Engines):
    """The page's text lines (unordered) plus a confidence, or None when none exists."""
    result = engines.detector()(image)
    boxes = _boxes(result.boxes) if result.boxes is not None else []
    scores = [float(s) for s in result.scores] if result.scores is not None else []

    if lang != "ja":
        texts = list(result.txts) if result.txts is not None else []
        lines = [
            Line(text=t, score=s, x0=b[0], y0=b[1], x1=b[2], y1=b[3])
            for t, s, b in zip(texts, scores, boxes)
        ]
        return lines, (sum(scores) / len(scores) if scores else 0.0)

    # Japanese: detector boxes -> manga-ocr crops. manga-ocr reports no score, and the
    # detector's own score is not a recognition confidence (it read 0.81 on a page whose
    # text was good), so report none rather than a number that means something else.
    mocr = engines.manga_ocr()
    lines: list[Line] = []
    for (x0, y0, x1, y1) in boxes:
        crop = image.crop((int(x0) - 4, int(y0) - 4, int(x1) + 4, int(y1) + 4))
        text = mocr(crop)
        if text and text.strip():
            lines.append(Line(text=text, score=1.0, x0=x0, y0=y0, x1=x1, y1=y1))
    return lines, None


def page_text(image: Image.Image, lang: str, engines: Engines):
    """OCR one page image into ordered text -> (text, conf|None, flags)."""
    lines, conf = recognise(image, lang, engines)
    lines = furniture_filter(lines)
    if not lines:
        return "", conf, ["empty"]

    ordered = (
        order_lines_xycut(lines, rtl=True)
        if is_vertical(lines)
        else order_lines_bands(lines, rtl=True)
    )
    text = "\n".join(l.text for l in ordered)

    chars = len(text)
    flags: list[str] = []
    if chars < SHORT_PAGE:
        flags.append("short")
    if conf is not None and conf < LOW_CONF and chars >= SHORT_PAGE:
        flags.append("low-conf")
    return text, conf, flags


def probe(path: Path) -> dict:
    if path.suffix.lower() == ".pdf":
        doc = _pymupdf().open(str(path))
        text_pages, ocr_pages = [], []
        for i, page in enumerate(doc, 1):
            (text_pages if text_layer(page) else ocr_pages).append(i)
        n = len(doc)
        doc.close()
        return {"kind": "pdf", "pages": n, "textLayerPages": text_pages, "ocrPages": ocr_pages}
    return {"kind": "image", "pages": 1, "textLayerPages": [], "ocrPages": [1]}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--input-list",
                    help="file listing one input path per line (use for large batches: "
                         "hundreds of paths overflow the Windows command line)")
    ap.add_argument("--input", action="append", default=[],
                    help="repeatable; all inputs share one model load")
    ap.add_argument("--lang", choices=["zh", "ja"], default="zh")
    ap.add_argument("--dpi", type=int, default=300)
    ap.add_argument("--out-dir")
    ap.add_argument("--pages", help="a-b, inclusive, 1-based (single input only)")
    ap.add_argument("--skip-existing", action="store_true")
    ap.add_argument("--probe", action="store_true")
    args = ap.parse_args()

    raw_inputs = list(args.input or [])
    if args.input_list:
        listing = Path(args.input_list)
        raw_inputs += [line.strip() for line in
                       listing.read_text(encoding="utf-8").splitlines() if line.strip()]
    if not raw_inputs:
        ap.error("no inputs: pass --input and/or --input-list")
    paths = [Path(p) for p in raw_inputs]
    missing = [str(p) for p in paths if not p.exists()]
    if missing:
        print(f"input not found: {', '.join(missing)}", file=sys.stderr)
        return 2

    if args.probe:
        if len(paths) != 1:
            print("--probe takes a single --input", file=sys.stderr)
            return 2
        print(json.dumps(probe(paths[0]), ensure_ascii=False))
        return 0

    pages_dir = None
    if args.out_dir:
        pages_dir = Path(args.out_dir) / "pages"
        pages_dir.mkdir(parents=True, exist_ok=True)

    first, last = 1, None
    if args.pages and len(paths) == 1:
        a, _, b = args.pages.partition("-")
        first = int(a)
        last = int(b) if b else int(a)

    engines = Engines(args.lang)
    warmed = False
    pdf = _pymupdf() if any(p.suffix.lower() == ".pdf" for p in paths) else None

    # Announce every file's page count BEFORE any page is read: the UI's "page N of M"
    # has to be true from the first second, not once the worker reaches the last file.
    # Counting pages is cheap (open the PDF, read len; an image is one page).
    totals = []
    for path in paths:
        if path.suffix.lower() == ".pdf":
            counter = pdf.open(str(path))
            try:
                totals.append(len(counter))
            finally:
                counter.close()
        else:
            totals.append(1)

    for file_index, total in enumerate(totals):
        print(json.dumps({"event": "start", "file": file_index, "pages": total}), flush=True)

    for file_index, path in enumerate(paths):
        is_pdf = path.suffix.lower() == ".pdf"
        doc = pdf.open(str(path)) if is_pdf else None
        total = totals[file_index]

        for number in range(first, (last or total) + 1):
            if number > total:
                break

            cached = pages_dir / f"{file_index}-{number}.json" if pages_dir else None
            if args.skip_existing and cached and cached.exists():
                rec = json.loads(cached.read_text(encoding="utf-8"))
                print(json.dumps({k: rec[k] for k in
                                  ("file", "page", "kind", "chars", "conf", "ms", "flags")},
                                 ensure_ascii=False), flush=True)
                continue

            if not warmed:
                # Model load is up to ~20 s; keep it out of the first page's `ms`.
                engines.warm_up()
                warmed = True

            started = time.perf_counter()
            if is_pdf:
                page = doc[number - 1]
                layer = text_layer(page)
                if layer:
                    text, conf, flags, kind = layer, 1.0, [], "text-layer"
                else:
                    pix = page.get_pixmap(dpi=args.dpi)
                    image = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
                    text, conf, flags = page_text(image, args.lang, engines)
                    kind = "ocr"
            else:
                with Image.open(path) as im:
                    image = im.convert("RGB")
                text, conf, flags = page_text(image, args.lang, engines)
                kind = "ocr"

            ms = int((time.perf_counter() - started) * 1000)
            record = {
                "file": file_index,
                "page": number,
                "kind": kind,
                "chars": len(text),
                "conf": None if conf is None else round(conf, 4),
                "ms": ms,
                "flags": flags,
                "text": text,
            }
            if cached:
                cached.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
            print(json.dumps({k: record[k] for k in
                              ("file", "page", "kind", "chars", "conf", "ms", "flags")},
                             ensure_ascii=False), flush=True)

        if doc:
            doc.close()

    return 0


if __name__ == "__main__":
    sys.exit(main())
