"""Build OCR test fixtures: a book-like page rendered to PDF, then rasterized to a
300-DPI PNG that stands in for a scan (optionally degraded), plus the ground-truth text.

Task 0 of .hermes/plans/2026-12-22_203706-ocr-import.md.

Usage:
  python make_fixtures.py --lang zh --truth C:/path/zh.txt --name zh
  python make_fixtures.py --lang ja --truth C:/path/ja.txt --name ja --degrade --ruby
"""

import argparse
from pathlib import Path

import pymupdf
from PIL import Image, ImageFilter

PAGE_W, PAGE_H = 419.5, 595.3  # A5 in points
MARGIN = 50.0
FONT_SIZE = 10.5
LINE_H = 16.0

# PyMuPDF ships built-in CJK fonts, so the fixture needs no font file on disk.
BUILTIN = {"zh": "china-s", "ja": "japan"}


def layout_lines(text: str, lang: str):
    """Break text into physical page lines the way a printed page does.

    CJK has no spaces: a line is simply a fixed number of characters. Widths are
    measured, so punctuation/kinsoku is ignored on purpose — this is a fixture.
    """
    chars_per_line = int((PAGE_W - 2 * MARGIN) / FONT_SIZE)
    lines, buf = [], ""
    for para in text.split("\n"):
        para = para.strip()
        if not para:
            continue
        i = 0
        while i < len(para):
            chunk = para[i : i + chars_per_line - 2]  # -2: paragraph indent
            lines.append(("\u3000\u3000" if i == 0 else "") + chunk)
            i += chars_per_line - 2
    return lines


def build_pdf(text: str, lang: str, out_pdf: Path, ruby: bool = False) -> int:
    lines = layout_lines(text, lang)
    lines_per_page = int((PAGE_H - 2 * MARGIN) / LINE_H)

    doc = pymupdf.open()
    font = BUILTIN[lang]
    page_no = 0
    for start in range(0, len(lines), lines_per_page):
        page = doc.new_page(width=PAGE_W, height=PAGE_H)
        y = MARGIN + FONT_SIZE
        for line in lines[start : start + lines_per_page]:
            page.insert_text((MARGIN, y), line, fontname=font, fontsize=FONT_SIZE)
            if ruby:
                # a light-novel-ish furigana gloss over the first kanji run
                for kanji in _kanji_runs(line)[:1]:
                    x0 = MARGIN + FONT_SIZE * kanji[0]
                    page.insert_text(
                        (x0, y - FONT_SIZE * 0.95),
                        "かな",
                        fontname=font,
                        fontsize=FONT_SIZE * 0.5,
                    )
            y += LINE_H
        page_no += 1
        # running head + folio: exactly the furniture the importer must drop
        page.insert_text(
            (PAGE_W / 2 - 20, MARGIN - 14), "Chapter", fontname="helv", fontsize=8
        )
        page.insert_text(
            (PAGE_W / 2, PAGE_H - MARGIN + 20), str(page_no), fontname="helv", fontsize=9
        )

    doc.save(out_pdf)
    doc.close()
    return page_no


def _kanji_runs(line: str):
    runs, cur, cur_start = [], "", None
    for i, ch in enumerate(line):
        if "\u4e00" <= ch <= "\u9fff":
            if cur_start is None:
                cur_start = i
            cur += ch
        else:
            if len(cur) >= 2:
                runs.append((cur_start, cur))
            cur, cur_start = "", None
    if len(cur) >= 2:
        runs.append((cur_start, cur))
    return runs


def degrade(img: Image.Image) -> Image.Image:
    """Make it look like a phone photo / flatbed scan rather than a clean render."""
    img = img.convert("L").rotate(0.35, resample=Image.BICUBIC, fillcolor=255)
    img = img.filter(ImageFilter.GaussianBlur(0.8))
    # uneven illumination: darken one corner slightly
    grad = Image.linear_gradient("L").resize(img.size).rotate(180)
    img = Image.composite(img, Image.new("L", img.size, 205), grad.point(lambda v: 128 + v // 8))
    return img.convert("RGB")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--truth", required=True, help="text file holding the ground-truth prose")
    ap.add_argument("--lang", choices=["zh", "ja"], required=True)
    ap.add_argument("--out-dir", default="C:/Users/fhani/hymt3-ab/ocr-spike")
    ap.add_argument("--name", default=None)
    ap.add_argument("--dpi", type=int, default=300)
    ap.add_argument("--degrade", action="store_true")
    ap.add_argument("--ruby", action="store_true")
    ap.add_argument("--pages", type=int, default=1)
    args = ap.parse_args()

    name = args.name or args.lang
    out = Path(args.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    text = Path(args.truth).read_text(encoding="utf-8")

    pdf = out / f"{name}-digital.pdf"
    pages = build_pdf(text, args.lang, pdf, ruby=args.ruby)
    print(f"{pdf}  pages={pages}  text-layer=yes")

    scaled = build_pdf(text, args.lang, out / f"{name}-scanned.pdf", ruby=args.ruby)
    doc = pymupdf.open(str(out / f"{name}-scanned.pdf"))

    # Per-page ground truth: exactly the physical lines rendered on that page.
    # (Comparing a single page against the whole document's text reports a CER of
    # ~0.33 even for a perfect OCR — the earlier spike did that.)
    all_lines = layout_lines(text, args.lang)
    per_page = int((PAGE_H - 2 * MARGIN) / LINE_H)

    for i, page in enumerate(doc):
        if i >= args.pages:
            break
        pix = page.get_pixmap(dpi=args.dpi)
        img = Image.frombytes("RGB", (pix.width, pix.height), pix.samples)
        if args.degrade:
            img = degrade(img)
        png = out / f"{name}-page{i + 1}.png"
        img.save(png)
        page_truth = out / f"{name}-page{i + 1}-truth.txt"
        page_truth.write_text(
            "\n".join(all_lines[i * per_page : (i + 1) * per_page]), encoding="utf-8"
        )
        print(
            f"{png}  {img.size[0]}x{img.size[1]}  degraded={args.degrade}"
            f"  page-truth={page_truth.name} lines={len(all_lines[i * per_page:(i + 1) * per_page])}"
        )
    doc.close()

    truth = out / f"{name}-truth.txt"
    truth.write_text(text, encoding="utf-8")
    print(f"{truth}  chars={len(text)}")


if __name__ == "__main__":
    main()
