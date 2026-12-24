# OCR Import — PDFs and images into chapters

The app can read a PDF, PNG, JPG or WebP into text and turn it into chapters, without leaving
the machine. Everything below is measured on this machine, not estimated.

## One-time setup

The engine lives in its own virtualenv at `backend/ocr/.venv` (about 1.4 GB).
The app does **not** install it; you run one script per language:

```cmd
:: Chinese (RapidOCR / PP-OCRv6, DirectML when available)
MSYS_NO_PATHCONV=1 cmd.exe /c "backend\ocr\setup.cmd"

:: Japanese (adds torch + manga-ocr, ~2.5 GB)
MSYS_NO_PATHCONV=1 cmd.exe /c "backend\ocr\setup-ja.cmd"
```

`setup.cmd` prints `GPU (DirectML): YES` when the GPU backend is active.
`GET /api/import/engine` returns `{ ready: true }` once both scripts have run; the import dialog
shows the hint from that endpoint and disables START while it is false.

Notes that cost time to learn:

- **Japanese needs manga-ocr**, not PP-OCRv6. PP-OCRv6 reads Japanese kanji but emits **no `。`**
  and almost no small kana (measured on one page: 751 chars with `。`=0 vs manga-ocr's 808 with
  `。`=11). Both engines share one venv.
- **`pymupdf` is pinned `<2`** — 2.x declares `Requires-Dist: onnxruntime`, which shadows
  `onnxruntime-directml` and silently drops the GPU backend.
- **Install manga-ocr before torch-with-CUDA**, or `uv` resolves torch from PyPI and installs the
  CPU build over it. Check with
  `.venv\Scripts\python.exe -c "import torch; print(torch.__version__, torch.cuda.is_available())"`.
- The worker log prints `Using CUDA` when torch found the GPU.

## Using it

Series page → **IMPORT FILES** → pick files → **START OCR** → review → **CREATE n CHAPTERS**.

| step | what you see |
|---|---|
| pick | file list with sizes, per-file remove, engine hint if it is not installed |
| running | `Page 12 of 216 · file 12 of 216 · 4138 ms/page · ~9m left` and a done/total bar — the counters come from the worker, never from a timer |
| preview | one card per proposed chapter: title, page range, char/line count, warning chips, editable monospace text, **SPLIT AT PAGE** |
| done | the chapters are in the series; the chapter list reloads |

Nothing is written until the last step. **Commit** is the only write, it runs in a transaction,
and it numbers the new chapters from `max(number) + 1`.

## Limits

| limit | value | why |
|---|---|---|
| files per import | 500 | a volume is a few hundred pages and the model load is amortised over one job |
| size per file | 200 MB | |
| total size | 2 GB | refused with a 413 that states the total in MB |
| concurrent jobs | 1 | a second upload gets a 409 naming the job that is running |

## Where the files live

`backend/uploads/import/<jobId>/` (gitignored) — deleted after a successful commit or a cancel,
and swept on boot when older than 24 hours.

| path | contents |
|---|---|
| `source/` | your uploads |
| `inputs.txt` | the manifest handed to the worker (`--input-list`): hundreds of paths overflow the Windows command line |
| `pages/<fileIndex>-<page>.json` | one record per page — text, chars, conf, flags, ms |
| `worker.log` | the worker's stderr |
| `job.json` | job state, so an interrupted job can be resumed |

A job left `running` when the app stopped is resumed on boot with `--skip-existing`, so a restart
does not throw away 15 minutes of OCR.

## What the numbers look like

- **Chinese page, 300 DPI fixture:** 891 chars, confidence 0.988, ~0.8 s/page with DirectML.
- **Japanese manga page:** ~800 chars, 3–4 s/page with CUDA, `。` and small kana intact.
- **A whole 216-page volume, one job:** 908 s (4.2 s/page) → 151,261 chars, median 786/page,
  7 art pages flagged empty.

Page flags you will see in the preview:

| flag | meaning |
|---|---|
| `empty` | no text found — an art page, not an error |
| `short` | far less text than a typical page |
| `low-conf` | mean confidence below the threshold — **Japanese never sets this**: manga-ocr reports no recognition score, and the detector's score is not a confidence |

## Honest limits

- **Manga pages have no chapter headings.** The split proposal looks for `第N章` / `第N話` /
  `序章` / `プロローグ`-style lines; a volume therefore proposes **one chapter** flagged
  `no-headings`, and you cut it with **SPLIT AT PAGE**.
- **PDFs with a real text layer are not OCR'd** — the extracted text is used directly (40+ chars
  and 30 %+ CJK required to trust the layer).
- **Images are OCR'd in reading order** by recursive XY-cut, which is tuned for vertical Japanese
  manga pages; it also works on horizontal prose, but multi-column layouts are not detected.
- **No GPU required.** Without DirectML/CUDA the same pages take about 3× longer on CPU.
