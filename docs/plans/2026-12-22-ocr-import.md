# OCR Import (scanned pages → chapter text) — Implementation Plan

> **For Hermes:** execute **in-session**, one task at a time, commit per task. No task handoffs
> (standing user rule). Task 0 is a spike that can falsify the whole design — run it before writing
> any app code, and edit this plan's design section in the same session if it disagrees.

**Goal:** A series can take scanned novel / light-novel pages (PDF, PNG, JPG, WebP), OCR them on
the CPU, and turn them into one or more **chapters of source text** — after the user has seen and
edited the text — ready for the existing four-pass pipeline (segment → extract terms → translate →
polish).

**Architecture:** a Python sidecar (`backend/ocr/`) does text-layer extraction (pymupdf) and OCR
(RapidOCR PP-OCR, ONNX Runtime, CPU). Node owns the job: upload → spawn worker → stream per-page
progress → heading-based chapter split proposal → editable preview → chapter rows. The frontend
gets one new modal opened from a new `IMPORT FILES` button in SeriesDetail. Nothing in the
translation pipeline changes: import produces `Chapter.rawText`, exactly as pasting text does today.

**Tech Stack:** Node 22 + Express + Sequelize (existing), `multer` ^2 (new, uploads), Python 3.12
via `uv` (installed: uv 0.12.18, python 3.12.10), `pymupdf`, `rapidocr-onnxruntime`, `pillow`,
`numpy` (all in a repo-local venv, no system installs), React + TypeScript (existing).

---

## 1. Baseline — verified on this machine, 2026-12-22

| fact | evidence |
|---|---|
| The app has **no file intake at all** | `grep -rn "multer\|multipart\|formdata\|upload" backend/routes backend/services backend/package.json` → 0 hits. Backend deps are only axios, cors, dotenv, express, openai, pg, sequelize, sequelize-cli |
| Chapters enter only as pasted text | `POST /api/chapters` (`backend/routes/chapters.js:42`) takes `{seriesId, number, title?, rawText}`, `201` → `{success, data: chapter}`; `Chapters` has a unique index on `(seriesId, number)` |
| Source language lives on the series | `backend/models/Series.js:31` — `language: ENUM('ja','zh')`, NOT NULL |
| Progress streaming already has a pattern to copy | `backend/routes/scenes.js:167-328` — `text/event-stream`, `res.flushHeaders()`, `res.write("data: …\n\n")` |
| The frontend helper forces JSON | `frontend/src/lib/api.ts:160` — `requestJson` sets `Content-Type: application/json` on every call, so a `FormData` upload must not go through it unchanged |
| The button's home exists | `frontend/src/pages/SeriesDetail.tsx:357-365` — the `+ ADD CHAPTER` button in the chapter toolbar |
| **No test framework anywhere** | `backend/package.json` scripts = `start`, `dev`; `frontend/package.json` = `dev`, `build`, `lint`, `preview`. Verification = node scripts + curl + `tsc --noEmit` + `npm run build` (how every change in this repo has been verified) |
| OCR must run on the **CPU** | `nvidia-smi`: RTX 4060, **8188 MiB total**, 1318 MiB used. The translation model (Hy-MT3, `-ncmoe 32`) already needs most of it; a GPU OCR pass would fight it for VRAM |
| Python is available without a system install | `python3 --version` → 3.12.10; `uv --version` → 0.12.18. `uv venv` + `uv pip install` keeps everything inside the repo |
| The pipeline downstream is untouched by this feature | import ends at `Chapter.rawText`; `POST /api/scenes/chapters/:id/segment` then works exactly as it does for pasted text (and is 409-guarded unless `force:true`) |

---

## 2. Decisions — DECIDED 2026-12-22 (binding; change requires a NEW record, not an edit)

**D1 — Input scope: scanned prose only.**
*Options:* scanned novel/light-novel pages · manga page images · both · digital PDFs.
*Decided:* scanned novel / light-novel pages (PDF or page images). Manga (speech bubbles, vertical
JP, bubble ordering) is **out of scope** and stays deferred.
*User-visible consequence:* importer accepts `.pdf .png .jpg .jpeg .webp` and assumes
page-of-prose layout — one text block per page, reading order top-to-bottom.
*Lands in:* section 3.3 (worker) — horizontal line ordering; no bubble detection.
*Reversible:* yes — adding manga is a new engine path, nothing in this design blocks it.

**D2 — Placement: inside a series.**
*Options:* button in the series · a standalone Import page · both.
*Decided:* an **IMPORT FILES** button beside `+ ADD CHAPTER` in `SeriesDetail`. No top-level page.
*Consequence:* you must have a series first (which you already need for `seriesId` and `language`);
one surface, no duplicate estimate/validation/error UI.
*Lands in:* Task 8 (`SeriesDetail.tsx:357`).
*Reversible:* yes.

**D3 — Engine: fast CPU OCR (RapidOCR / PP-OCR), ~1 s/page.**
*Options:* fast CPU OCR · + manga-grade OCR · vision model on GPU.
*Decided:* RapidOCR PP-OCR on CPU via ONNX Runtime, inside a repo-local `uv` venv.
*Consequence:* ~1 s/page ⇒ a 300-page volume is ~5-6 minutes of CPU, and the GPU stays free for
translation. Clean printed zh/ja is the target; a blurry or vertical page is where it degrades —
gated by Task 0.
*Lands in:* `backend/ocr/ocr_worker.py`.
*Reversible:* yes — the worker is a child process behind one NDJSON contract; swapping engines
touches only `backend/ocr/`.

**D4 — Extracted text is reviewed before it becomes a chapter.**
*Options:* editable preview then create · create immediately and fix later.
*Decided:* **editable preview**; a chapter row is created only when the user confirms.
*Consequence:* an OCR error is caught before it poisons a translation, and nothing half-baked
lands in the DB. Cost: one extra screen.
*Lands in:* `POST /api/import/:jobId/preview` → `POST /api/import/:jobId/commit`.
*Reversible:* no UI-level data risk either way, since nothing is written until commit.

**D5 — Whole-novel files split by chapter heading, proposed and editable.**
*Options:* heading proposal to confirm · manual page ranges · one file = one chapter.
*Decided:* the backend **proposes** a split from heading lines (`第X章`, `第N話`, `序章`,
`プロローグ`, `Chapter N`, …) with page ranges; the user edits titles/ranges or merges/splits, then
confirms. No headings found ⇒ one chapter for the file **with a visible warning**.
*Consequence:* a 40-chapter volume arrives as 40 reviewable rows instead of one 900 kB blob.
*Lands in:* `backend/services/chapterSplitService.js` (Task 3).
*Reversible:* yes — the preview screen can always be collapsed to "one chapter per file".

**D6 — OCR runs on the GPU when one is available (DirectML), CPU otherwise.** *(extends D3, 2026-12-22)*
*Why this changed:* D3 kept OCR off the GPU on the theory that the translation model needs it. The
user pointed out the phases do not overlap — importing and translating are separate sittings — and
measurement agreed: with the model server idle the card had 6.3 GB free, PP-OCR's models are ~21 MB,
and DirectML needs no CUDA/cuDNN install.
*Decided:* `onnxruntime-directml` (`EngineConfig.onnxruntime.use_dml`), falling back to CPU by itself
when DirectML is not available. **Measured 1.6x** (§9).
*Consequence:* a 300-page volume is ~4-5 minutes instead of ~7. If the card is busy the import still
runs, at CPU speed — no failure, no queueing.
*Reversible:* yes — one requirements line and one param.

**D7 — The engine is `rapidocr` 3.10.1 (PP-OCRv6), NOT `rapidocr-onnxruntime`.** *(corrects D3, 2026-12-22)*
*Why:* `rapidocr-onnxruntime` 1.4.4 bundles Chinese models only (`ch_PP-OCRv4_det/rec`), has no
language switch at all, and reads Japanese as garbage — measured 289 characters out of ~840 on a page,
mean conf 0.877, CER 0.73. Task 0 existed to catch exactly this, and did.
*Decided:* `rapidocr>=3.10`, whose PP-OCRv6 recognizer is multilingual (Chinese + Japanese + ~80 more),
det/rec "small", models bundled — no download on first use.
*Consequence:* one recognizer serves both source languages. `Rec.lang_type` is accepted but is a
**no-op** (identical output measured with `ch` on a Japanese page) — kept as documentation of intent.
*Reversible:* yes — engine choice is confined to `backend/ocr/`.

**D8 — Vertical Japanese manga pages are in scope after all; ja is recognised with manga-ocr.** *(supersedes D1, 2026-12-22)*
*Why:* the real sample the user supplied is a 216-page Japanese manga volume (WebP, vertical
tategaki, panels and bubbles) — not scanned prose. Measured on real pages, PP-OCRv6's Japanese path
drops **every `。`** and almost all small kana, while reading the kanji/kana bodies fine:

| per page | PP-OCRv6 rec | manga-ocr rec |
|---|---|---|
| 010 | 751 chars, `。`=0, small kana 2 | 808 chars, `。`=11, small kana 11 |
| 060 | 682 chars, `。`=0, small kana 0 | 811 chars, `。`=26, small kana 10 |
| 100 | 503 chars | 652 chars, `。`=12 |

*Decided:* keep RapidOCR's **detector** (38/39, 40/41 of its boxes are correctly vertical), recognise
Japanese lines with **manga-ocr**, and order them with a **recursive XY-cut over the line boxes**
(adapted from `detection_service.order_bubbles` in MangaTranslator).
*Consequence:* ~4.3 s/page on the RTX 4060 (det 0.34 s + rec ~90 ms/line) ≈ 15 min for that volume.
**Bubble/panel grouping is still approximate** — measured 「」 integrity 108/123 (87.8 %) with XY-cut
vs 97/123 (78.9 %) with column-band ordering, so ~1 bubble in 8 still has its lines interleaved with
a neighbour's. Bubble detection (the rest of option B) is the next lever, not a re-tune.
*Reversible:* yes — per language, in `ocr_worker.py`.

---

## 3. Design

### 3.1 The flow, in the user's terms

1. In a series → **IMPORT FILES** → pick one or more PDFs / page images.
2. A progress panel counts real work: *"Page 37 of 214 · file 1 of 2 · 0.9 s/page · ~3 min left"*.
3. When it finishes: a list of **proposed chapters** — editable title, page range, character count,
   and the extracted text itself, editable. Pages that produced no text or low-confidence text are
   called out on the row, not silently dropped.
4. **CREATE N CHAPTERS** → the chapters appear in the series with the next free chapter numbers.
   You then run the normal 4 passes.

### 3.2 Files on disk (nothing in the DB changes)

```
backend/uploads/import/<jobId>/
  job.json              {seriesId, language, files, state, createdAt, totals}
  worker.log            stderr of the python child
  source/               the uploaded originals (deleted on commit/cancel, swept after 24h)
  pages/0001.json       {page, kind, conf, ms, flags, text}   ← written as each page completes
```

Rendered page images are **never written to disk** — `page.get_pixmap(dpi=300)` goes straight into
a numpy array and out of scope. Only text is stored, so a 300-page scan costs a few MB, not GB.

### 3.3 The OCR worker — one NDJSON contract

`backend/ocr/ocr_worker.py`, invoked as
`<ocr>/.venv/Scripts/python.exe ocr_worker.py --input <native path> --lang zh|ja --dpi 300 --out-dir <dir> [--pages a-b] [--skip-existing] [--vertical] [--probe]`

- stdout is **NDJSON, one object per page**, parsed line by line by Node:
  `{"page":12,"kind":"ocr","chars":1180,"conf":0.91,"ms":940,"flags":["low-conf"]}`
  (`kind` is `ocr` or `text-layer`; `--probe` emits one line with `{pages, textLayerPages, ocrPages}`)
- Each page also lands in `pages/00NN.json` with its text — this is what makes a crashed or
  restarted job resumable (`--skip-existing`).
- **Per page:** if it is a PDF page whose `page.get_text("text")` has ≥ 40 non-space chars and a
  ≥ 30 % CJK ratio, that page is `text-layer` — no OCR, exact text. Otherwise render at 300 DPI and
  OCR. (Most "PDFs" are digital; refusing to OCR text you already have is both faster and exact.)
- **Line ordering** (this is where a bad implementation produces gibberish): take RapidOCR's boxes,
  drop the ruby/furigana ones (a box whose height is < 0.55 × the page median height of boxes with
  ≥ 5 chars), group box centres into lines by y within a tolerance, then sort — horizontal
  (`y`, then `x`) by default, `--vertical` for tategaki (`x` descending, then `y`).
- **Paragraph joining:** join consecutive lines with nothing between them (CJK needs no space) when
  the previous line does not end in `。！？!?…` and the next line does not start with an opening
  bracket/quote; emit a blank line between paragraphs.
- **Flags per page:** `empty` (0 chars — a plate or a blank), `low-conf` (mean conf < 0.85 and
  chars ≥ 100), `short` (< 100 chars), `ruby-dropped:N`. The preview shows them; nothing is hidden.
- **Page furniture** (running heads, page numbers) is removed in Node, not here: it needs the whole
  document. Drop lines matching `^[\s\-—–]*\d{1,4}[\s\-—–]*$`, and any line identical in ≥ 60 % of
  pages (as the first or last line of the page).

**Engine readiness guard:** if the venv or python is missing, `GET /api/import/engine` answers
`{ready:false, hint:"run backend/ocr/setup.cmd"}` and the dialog shows that sentence instead of a
stack trace. Setup is one script (`backend/ocr/setup.cmd`, ~6 lines) so the app never installs
things behind the user's back.

### 3.3.1 Engine facts measured in Task 0 — these override the guesses in §3.3

- **Engine:** `rapidocr` 3.10.1 with `PP-OCRv6_det_small` + `PP-OCRv6_rec_small` +
  `ch_ppocr_mobile_v2.0_cls_mobile`, all bundled (~31 MB). No model download at first use.
- **Provider:** `onnxruntime-directml` via `EngineConfig.onnxruntime.use_dml = True`; CPU fallback
  works with no code change.
- **`pymupdf` must stay < 2.** pymupdf 2.3 declares `Requires-Dist: onnxruntime`, which re-installs the
  CPU build and silently shadows DirectML — `get_available_providers()` drops back to CPU only. Pinned
  `pymupdf>=1.24,<2` (resolved 1.28.2). If a venv ever loses the GPU, check this first.
- **`Rec.lang_type` is a no-op** with the multilingual recognizer — it is not a language switch.
- **300 DPI is the default.** 200 DPI measured ~18 % faster with no accuracy loss *on a clean render*,
  so it stays a `--dpi` flag rather than the default until real phone photos are measured.
- **Furigana:** dropping short kana-only lines took ja CER from **8.15 % → 1.48 %**. Keep the
  box-height rule primary and the kana-only rule secondary — a real line of dialogue can be kana-only.
- **The zh residual "errors" are width/ellipsis normalization** (`…`→`...`, `I`→`Ⅰ`, `G`→`Ｇ`,
  `l`→`ｌ`): there were **no character misreads** on the page.

### 3.4 The job service — `backend/services/importJobService.js`

- `startJob({seriesId, language, files})` → `jobId`; writes `job.json`, spawns the worker **per
  file** sequentially (`child_process.spawn`, `windowsHide:true`, native `C:/…` paths — MSYS
  conversion is disabled on this host and `/c/...` paths break native programs).
- Parses stdout NDJSON → updates in-memory counters **and** the page files. The page files are the
  truth: state can be rebuilt from a directory, which is what the resume path uses.
- `status(jobId)` → `{state:"running|paused|done|failed|cancelled", files:[…], pages:{done,total,
  current}, pageMs, etaSeconds, errors:[…]}` — every number counted, none estimated from a timer.
- **One active job at a time** (RapidOCR saturates the CPU): a second upload gets
  `409 {error:"An import is already running (job <id>). Wait for it or cancel it."}`.
- On commit or cancel → delete the job directory. On boot → sweep `uploads/import/*` older than
  24 h, and re-spawn any `job.json` still marked `running` with `--skip-existing`.
- Long job + `node --watch`: a backend file edit restarts the dev process and kills the child. The
  page files make this survivable (resume) but the plan says it out loud in the docs: **don't edit
  backend code while an import runs.**

### 3.5 The split proposal — `backend/services/chapterSplitService.js` (pure, no I/O)

`proposeSplit(pages, {language})` where `pages = [{page, text, flags}]` → 
`[{title, startPage, endPage, chars, warnings:[]}]`.

A line is a heading when it is ≤ 40 chars and matches, for the series language:

```js
const HEADINGS = {
  zh: [/^第\s*[0-9０-９零一二三四五六七八九十百千两]{1,6}\s*[章回节話话卷]/u,
       /^(序章|序言|楔子|尾声|尾聲|后记|後記|番外|终章|終章)/u],
  ja: [/^第\s*[0-9０-９一二三四五六七八九十百千]{1,6}\s*[章話话]/u,
       /^(プロローグ|エピローグ|あとがき|幕間|番外編)/u],
};
```

Warnings attached per proposed chapter: `no-headings` (whole file as one chapter), `tiny-chapter`
(< 200 chars ⇒ probably a false split), `empty-page:N`, `low-conf-pages:[…]`. The preview renders
them; the user can merge adjacent ranges to fix a false split.

### 3.6 API surface — `backend/routes/import.js`, mounted at `/api/import` in `backend/app.js`

| method | path | body / params | returns |
|---|---|---|---|
| GET | `/engine` | — | `{ready, hint?, python, version?}` |
| POST | `/upload` | multipart: `seriesId`, `files` (≤ 10, ≤ 200 MB each) | `{jobId, files:[{name,size}]}` |
| GET | `/:jobId/status` | — | status object (§3.4) |
| GET | `/:jobId/stream` | — | SSE of the same object (copy `scenes.js:167` pattern) |
| GET | `/:jobId/preview` | — | `{chapters:[…], pages:[{page,chars,conf,flags}], engine}` |
| POST | `/:jobId/commit` | `{chapters:[{title,startPage,endPage,text}]}` | `{created:[{id,number,title}]}` |
| DELETE | `/:jobId` | — | `{success:true}` |

Upload hygiene: extension **and** magic-byte sniff (`%PDF`, `RIFF….WEBP`, `\x89PNG`, `\xFF\xD8`) —
a `.pdf` that isn't one is rejected with a clear message rather than fed to the worker. `multer`
disk storage straight into `source/`, no memory buffering of a 200 MB scan.

`commit` is the only write: validate each range (`1 ≤ start ≤ end ≤ pages`), allocate chapter
numbers as `max(number)+1 …` **inside one transaction**, and let the existing `(seriesId, number)`
unique index be the backstop — a conflict returns `409` with the same sentence the paste flow does.

### 3.7 Frontend

- `frontend/src/components/ImportFilesDialog.tsx` — a 4-state machine, reusing the existing dialog
  primitives (`@radix-ui/react-dialog`, already a dependency) and the current visual language
  (uppercase 10px tracking labels, `#8b2626` primary, `#d8cdbd` hairlines):
  `pick → running → preview → done`. `running` polls `getImportStatus` every 700 ms and renders
  *counted* progress (page N of M, s/page, ETA from measured `pageMs`) — never an indeterminate
  bar. `preview` is the D4/D5 screen: per-chapter card with title input, start/end page selects,
  char count, warning chips, and a monospace textarea holding the editable text.
- `frontend/src/pages/SeriesDetail.tsx:357` — `IMPORT FILES` button (outline style, next to
  `+ ADD CHAPTER`); on success re-run the same chapter list reload the paste flow uses.
- `frontend/src/lib/api.ts` — one change to `requestJson` (skip the JSON content-type when the body
  is `FormData`) plus a thin `uploadImportFiles()`, then `getImportEngine`, `getImportStatus`,
  `getImportPreview`, `commitImport`, `cancelImport`. Types: `ImportChapterProposal`.

---

## 4. Tasks

### Task 0 — Spike: can PP-OCR actually read a Japanese light-novel page? *(falsifiable first)*

**Objective:** prove or kill D3 before any app code exists.

**Files:** create `backend/ocr/requirements.txt`, `backend/ocr/setup.cmd`, `backend/ocr/spike.py`.

**Steps**

1. `backend/ocr/requirements.txt`:
   ```
   pymupdf>=1.24
   rapidocr-onnxruntime>=1.3
   pillow
   numpy
   ```
2. `backend/ocr/setup.cmd`:
   ```bat
   @echo off
   cd /d "%~dp0"
   uv venv .venv --python 3.12
   uv pip install --python .venv/Scripts/python.exe -r requirements.txt
   echo OCR engine ready: %~dp0.venv\Scripts\python.exe
   ```
3. Run it: `cmd /c backend\\ocr\\setup.cmd`. **Expected:** `.venv/Scripts/python.exe` exists;
   `uv pip list` shows pymupdf + rapidocr-onnxruntime. Record the venv size and install time.
4. `spike.py` — render one page at 300 DPI, run RapidOCR with the Chinese and the Japanese
   recognition model (confirm the exact `lang_type` parameter name in the installed version — do not
   trust this plan for it), print recognised lines in order, mean confidence, and ms.
5. Run it on **2 real ja pages + 2 real zh pages** (ask the user for a couple of real scans — a
   light-novel page PDF or a phone photo of a page — plus one digital PDF with a text layer).

**Gate (record the numbers in this file):** ≥ 95 % of printed lines recovered, mean conf ≥ 0.85,
≤ 2 s/page; a Japanese page that OCRs into plausible prose with furigana not leaking into the text.

**If ja fails the gate:** stop and escalate in one message with the measured numbers and the
fallbacks — PaddleOCR's dedicated `japan` rec model, a line-level manga-ocr path, or a vision model
on the GPU with the tradeoff spelled out (VRAM contention, tens of seconds per page). Update §3.3
and record why the assumption was wrong.

**RESULT — 2026-12-22. Gate PASSED on synthetic fixtures; the real-scan half is still outstanding.**

Fixtures: a 300-DPI A5 book page (30 lines, ~830 zh / ~675 ja chars) rendered by pymupdf from real zh
prose (scene 37) and a ja passage, then degraded (0.35° rotation, blur, uneven light) and, for ja,
glossed with furigana. Tooling: `backend/ocr/make_fixtures.py`, `backend/ocr/spike.py`.

| measured on page 1 | zh | ja |
|---|---|---|
| truth lines with a ≥0.85 OCR match | **30/30 (100 %)** | **30/30 (100 %)** |
| reading order preserved | yes | yes |
| mean model confidence | 0.988 | 0.997 |
| CER as-is | 3.51 % | 8.15 % |
| CER after dropping ruby + furniture | 3.51 % | **1.48 %** |
| ms/page, CPU (`onnxruntime`) | 1415 | 1299 |
| ms/page, GPU (DirectML) | **799-815** | **802-843** |
| ms/page, GPU at 200 DPI | 706-722 | 724-751 |

Gate: ≥95 % of lines ✓ (100 %), conf ≥0.85 ✓ (0.988 / 0.997), ≤2 s/page ✓ (0.8 s GPU, 1.3-1.4 s CPU),
furigana not leaking ✓ (kana-only rule; CER 1.48 %). Venv after install: 446 MB, gitignored.
The one assumption that broke: `rapidocr-onnxruntime` has **no Japanese** (D7), and pymupdf 2.x shadows
DirectML (`onnxruntime` dep) — both are now recorded above, not just fixed.

**Open:** the real-scan half of the gate — an actual light-novel PDF or a phone photo of a page — has
not been run. Everything above is a synthetic render, which is cleaner than any real scan. That is
Task 10's, and the user still owes two real pages when we get there.

---

### Task 1 — Worker: `--probe` (how big is this file, and does it even need OCR?)

**Files:** create `backend/ocr/ocr_worker.py`.

- `argparse` with `--input --lang --dpi --out-dir --pages --skip-existing --vertical --probe`.
- `--probe` prints exactly one JSON line:
  `{"kind":"pdf|image","pages":214,"textLayerPages":[3,4,...,212],"ocrPages":[1,2,213,214]}`
  using the §3.3 rule (≥ 40 chars and ≥ 30 % CJK ⇒ text-layer). For an image: `pages:1`,
  `textLayerPages:[]`.
- pymupdf opens both PDFs and images (`pymupdf.open(path)` handles png/jpg/webp for page 1).

**Verify**
```bash
OCR=backend/ocr/.venv/Scripts/python.exe
$OCR backend/ocr/ocr_worker.py --input C:/path/digital.pdf --probe      # → textLayerPages ≈ all
$OCR backend/ocr/ocr_worker.py --input C:/path/scan.pdf    --probe      # → ocrPages ≈ all
$OCR backend/ocr/ocr_worker.py --input C:/path/page.webp   --probe      # → pages:1, ocrPages:[1]
```

---

### Task 2 — Worker: OCR a page and print text that reads like a page

**Files:** modify `backend/ocr/ocr_worker.py`.

- Per page: text-layer path, or render + RapidOCR; ruby filter, line grouping, ordering
  (`--vertical`), paragraph joining (§3.3).
- Emit the NDJSON line and write `pages/00NN.json`; honour `--pages a-b` and `--skip-existing`.
- Exit non-zero with a one-line stderr message on an unreadable file (Node surfaces it in
  `worker.log` and the job's `errors[]`).

**Verify:** on a 3-page scan —
```bash
$OCR backend/ocr/ocr_worker.py --input C:/path/scan3.pdf --lang ja --dpi 300 --out-dir C:/Users/fhani/hymt3-ab/ocr-spike/job1
# stdout: 3 NDJSON lines with chars>0, conf≈0.9, ms<2000
ls C:/Users/fhani/hymt3-ab/ocr-spike/job1/pages   # → 0001.json 0002.json 0003.json
```
Then open `0003.json` and **read the text**: paragraphs, not one word per line; no page number; no
furigana. Paste a 3-line excerpt into this plan as evidence.

---

**DONE — 2026-12-22.** `backend/ocr/ocr_worker.py` + `backend/ocr/reading_order.py`.

Delivered: `--probe` (text-layer vs OCR pages per PDF), the per-page NDJSON contract, page JSON
files, `--skip-existing`, `--pages`, furniture filter (digit-only folio lines), flags
(`empty`/`short`/`low-conf`), and both engine paths — zh RapidOCR PP-OCRv6 det+rec, ja RapidOCR det
+ manga-ocr crops, ordered by XY-cut for vertical pages and row bands for horizontal.

Verified: probe on a digital PDF (`textLayerPages [1,2]`), an image-only PDF (`ocrPages [1]`) and a
WebP (`image, ocrPages [1]`); zh page 891 chars conf 0.988; ja pages 843 / 848 / 688 chars with
`。`=11 / 26 / 12 and no digit-only lines left in the text; ~4 s/page.

**Divergence from §3.3 (recorded, with reason):** the contract is `--input` **repeatable** and every
NDJSON line carries `file`. §3.3 implied one worker per file, but model load costs ~20 s — a
216-page image folder would have paid that 216 times. One invocation now loads once (~10 s), and
`--pages` is restricted to a single input.

**Divergence 2:** `conf` is **null for ja** and the `low-conf` flag does not apply there. manga-ocr
returns no score, and the detector's own score is not a recognition confidence — it read 0.806 on a
real page whose text was good, which flagged a perfectly fine page.

---

### Task 3 — Split proposal (pure function, no I/O)

**Files:** create `backend/services/chapterSplitService.js`, `backend/scripts/test_chapter_split.js`.

- `proposeSplit(pages, {language})` per §3.5, plus `stripFurniture(pages)` (page-number lines and
  lines repeated across ≥ 60 % of pages).
- Export both; the routes call them, the test script asserts them.

**Verify**
```bash
node backend/scripts/test_chapter_split.js
# expected:
#   zh fixture: 3 chapters (第1章/第2章/第3章), ranges 1-2, 3-4, 5-6  ✓
#   ja fixture: 2 chapters (第一話/第二話) + プロローグ            ✓
#   no-headings fixture: 1 chapter, warning no-headings             ✓
#   furniture: page numbers stripped from 12/12 pages               ✓
```

---

**DONE — 2026-12-22.** `backend/services/chapterSplitService.js` + `backend/scripts/test_chapter_split.js`
(14 checks, all passing: `node backend/scripts/test_chapter_split.js`).

Delivered: `proposeSplit(pages, {language})` → `[{title, startPage, endPage, chars, text, warnings}]`,
plus `stripFurniture()` — folio lines anywhere, and a running head/footer only when the same short
line sits first/last on ≥60 % of pages (never fewer than 4 pages, and dropped **by position** so the
same line mid-page as dialogue survives). Chapters split at line level, so two headings on one page
still split correctly. Anything before the first heading becomes its own `front-matter` chapter
rather than being dropped. Warnings: `no-headings`, `tiny-chapter` (<200 chars), `empty-page:N`,
`low-conf-pages:[…]`.

**Real-page finding:** on 3 real pages from the manga volume there are **0 heading-like lines**, so
the proposal is one chapter for the whole file with `no-headings` — which is honest, but it means a
216-page volume arrives as a single blob unless the user splits it. The preview (Task 7) therefore
needs a cheap "split at this page" control, not just editable numbers.

---

### Task 4 — Upload + job lifecycle endpoints

**Files:** create `backend/routes/import.js`, `backend/services/importJobService.js`; modify
`backend/app.js` (mount), `backend/package.json` (`multer`).

**Steps**
1. `npm --workspace=backend install multer` → verify it appears in `backend/package.json`.
2. Upload route with magic-byte sniff (§3.6); `GET /engine`; `POST /upload`; `GET /:jobId/status`.
3. `startJob` spawns the worker per file, parses NDJSON, counts pages.
4. `DELETE /:jobId` kills the child and removes the directory.

**Verify**
```bash
curl -s -F "seriesId=1" -F "files=@C:/path/scan3.pdf" http://127.0.0.1:5000/api/import/upload
# → {"data":{"jobId":"…","files":[{"name":"scan3.pdf","size":…}]}}
curl -s http://127.0.0.1:5000/api/import/<jobId>/status
# → {"data":{"state":"done","pages":{"done":3,"total":3,"current":3},"pageMs":1180,…}}
curl -s -X DELETE http://127.0.0.1:5000/api/import/<jobId>     # → 200, directory gone
# negative: a .pdf that is really a text file → 400 "not a PDF or image"
# negative: second upload while running → 409 with the sentence from §3.4
```

---

### Task 5 — Preview + commit (the only write)

**Files:** modify `backend/routes/import.js`.

- `GET /:jobId/preview` → `proposeSplit` over the stored pages + per-page flags.
- `POST /:jobId/commit` → validate ranges, one transaction, numbers `max+1…`, delete the job dir.

**Verify**
```bash
curl -s http://127.0.0.1:5000/api/import/<jobId>/preview | python -c "import json,sys; d=json.load(sys.stdin)['data']; print([(c['title'],c['startPage'],c['endPage'],c['chars']) for c in d['chapters']])"
curl -s -X POST -H "Content-Type: application/json" -d '{"chapters":[{"title":"第1章","startPage":1,"endPage":3,"text":"…"}]}' http://127.0.0.1:5000/api/import/<jobId>/commit
curl -s "http://127.0.0.1:5000/api/chapters?seriesId=1" | python -c "import json,sys; print([(c['number'],c['title'],len(c['rawText'])) for c in json.load(sys.stdin)['data'][-2:]])"
# → new chapter has the next free number and exactly the text that was in the preview
# out-of-range commit → 400; duplicate number → 409
```

---

**DONE — 2026-12-22.** `backend/services/importJobService.js`, `backend/routes/import.js`,
`/api/import` mounted in `app.js`, `multer` 2.5.0 added, `backend/uploads/import/` gitignored.

End-to-end run (scratch series, 2 real pages from the volume, `_import_e2e.cjs`):
`/engine` ready → upload 2 files → counted progress `0/1 → 1/2 → 2/2` → `state: done` → preview
(1 chapter, 1692 chars, `no-headings`) → commit (chapter #1 created, rawText identical) → chapter read
back through `/api/chapters`. Negatives: re-commit on a finished job → 404 (its directory is gone),
a text file named `.pdf` → 400 `Not a PDF or image: fake.pdf`. A scratch series is deleted afterwards.

Design points worth keeping:
- `sweepAndResume()` runs on boot: directories older than 24 h are deleted, and a job left `running`
  is re-spawned with `--skip-existing` so it continues from its page files.
- The worker announces each file's page count (`{"event":"start","file":n,"pages":N}`) before working
  on it, which is what makes the counters real rather than estimated.
- One job at a time: a second upload gets **409** naming the job that is running.
- Commit is the only write and it runs in a transaction, numbering from `max(number)+1`.

**Measured caveat:** `pageMs` was **12.3 s/page** in this run because the venv currently holds the
CPU torch build (the CUDA wheel is still downloading). With CUDA it measured ~4.2 s/page. Same text,
same flags — only the clock differs. Re-measured once the CUDA build lands.

---

### Task 6 — Frontend API functions

**Files:** modify `frontend/src/lib/api.ts`.

- `requestJson`: when `init?.body instanceof FormData`, do **not** set `Content-Type` (the browser
  must set the multipart boundary).
- Add the six §3.7 functions + `ImportChapterProposal` / `ImportStatus` / `ImportPreview` types.

**Verify:** `cd frontend && npx tsc --noEmit -p tsconfig.json` → exit 0.

---

### Task 7 — `ImportFilesDialog.tsx`

**Files:** create `frontend/src/components/ImportFilesDialog.tsx`.

- `pick`: multi-file input (`accept=".pdf,.png,.jpg,.jpeg,.webp"`), file list with sizes, per-file
  remove, START disabled when empty; if `getImportEngine()` is not ready, show its hint and disable
  START.
- `running`: poll status every 700 ms; render `Page {current} of {total} · file {i} of {n} ·
  {pageMs} ms/page · ~{eta} min left` and a width-`done/total` bar. Cancel button → `cancelImport`.
- `preview`: the D4/D5 screen — chapter cards (title input, start/end selects, char count, warning
  chips, monospace textarea), plus a page-flags strip ("2 low-confidence pages, 1 empty");
  `CREATE {n} CHAPTERS`.
- `done`: close + `onImported()`.
- Errors surface inline (occupancy 409, unreadable file, engine missing) — no bare alert().

**Verify:** `npx tsc --noEmit` exit 0 and `npm run build` ✓ (the repo's rule: the build catches
leftovers `tsc` does not).

---

### Task 8 — Wire the button into a series

**Files:** modify `frontend/src/pages/SeriesDetail.tsx` (toolbar at line 357).

- `IMPORT FILES` button → `setImportOpen(true)`; render the dialog with `seriesId` + `language`;
  `onImported` reloads chapters (same call the add-chapter handler makes).

**Verify:** open the series in the dev UI → button sits beside `+ ADD CHAPTER`, opens the dialog,
Escape closes it, and after a commit the new chapters are listed without a page refresh.

---

**DONE — 2026-12-24.** `frontend/src/lib/api.ts` (`FormData` content-type skip + the six functions
and their types), `frontend/src/components/ImportFilesDialog.tsx` (new), `SeriesDetail.tsx`
(`IMPORT FILES` button + dialog + chapter reload). `tsc --noEmit` exit 0, `npm run build` ✓.

Verified in a real browser (Playwright MCP against the Vite dev server, series 2, two real WebP pages):
`IMPORT FILES` sits beside `+ ADD CHAPTER` → dialog opens → two files listed with sizes → START OCR
(disabled while empty) → **READING PAGES, Page 0 of 2 · file 1 of 2, 0 / 2 pages · 0 %** → preview
(`2 PAGES · 1 PROPOSED CHAPTER`, title input, `PAGES 1–2 · 1692 CHARS · 78 LINES`, the
"no chapter headings found" chip, `SPLIT AT PAGE` select, monospace textarea holding the recognised
Japanese) → `CREATE 1 CHAPTER` → "Created 1 chapter from 2 pages" → close → **CHAPTERS (2)** with the
new chapter listed without a page refresh. The test chapter was deleted again afterwards.

Three defects the browser found that neither `tsc` nor the API test would have:
1. **Progress said "Page 0 of 1" for a 2-file job** — the worker announced page counts as it reached
   each file. It now counts every file up front and emits all `start` events before reading a page.
2. **`START OCR` stayed disabled after picking files** — `addFiles` read the live `FileList` inside a
   state updater, after the change handler had cleared `input.value`. It now takes an
   already-materialised `File[]`.
3. "1 PROPOSED CHAPTERS" pluralisation.

`pageMs` note: the CUDA torch build has landed (`2.11.0+cu128`, `torch.cuda.is_available() == True`,
worker log "Using CUDA"), so the 12.3 s/page CPU figure above no longer applies.

**Resume verified for real, by accident:** a backend restart while a job was mid-flight left it
`running` on disk; the next boot logged `[import] swept 0, resumed 1`, re-spawned it with
`--skip-existing`, and it completed both pages **on CUDA** and wrote `state: done`.

---

**DONE — 2026-12-24. Whole volume, one job, on CUDA.**

`_import_volume.cjs` uploads **all 216 WebP pages** of the sample volume to a scratch series,
polls, reads the preview, then cancels the job and deletes the series.

| | |
|---|---|
| pages / files | 216 / 216 in a single job |
| wall clock | **908 s = 4.2 s/page** (stable from 3.2 to 4.2 s/page as the run went on) |
| recognised | **151,261 chars**, median 786/page, max 925/page |
| empty pages | **7** — 16, 36, 70, 88, 102, 162, 198 (art pages; flagged `empty-page:…`) |
| punctuation | `、` 5677 · `。` 2769 · `「` 2588 · `」` 2683 (manga-ocr keeps them) |
| chapters proposed | 1 (`no-headings` + the empty-page list), 151,254 chars |
| low-conf pages | 0 — expected: `conf` is `null` for ja (manga-ocr scores nothing) |

Two real defects this run found, both fixed:

1. **`spawn ENAMETOOLONG`** — 216 `--input` arguments overflow the Windows command line. The job
   service now writes `inputs.txt` next to the job and passes `--input-list`; the worker accepts
   both (`--input` still works for one-off probes, and `--probe` was re-verified).
2. **The 10-file upload cap blocked the actual use case** — a volume would have needed 22 uploads
   and 22 model loads. `MAX_FILES` is now 500, with a **2 GB total-size cap** and a 413 that states
   the total in MB.

---

### Task 9 — Resume, sweep, docs

**Files:** modify `backend/services/importJobService.js`; create `docs/ocr-import.md`; modify
`README.md` (a short "OCR import" section: install command, accepted inputs, 200 MB/10-file limits,
the `node --watch` warning, and the accuracy expectation it was gated on).

- Boot: sweep job dirs older than 24 h; re-spawn any `job.json` still `running` with
  `--skip-existing` so a dev restart does not throw away 4 minutes of OCR.
- `docs/ocr-import.md`: how to rebuild the venv, where files live, why CPU, what the flags mean.

**Verify:** start an import, `touch backend/app.js` to force a watch restart, confirm
`GET /api/import/<jobId>/status` resumes from the last page instead of 1; confirm a day-old job
directory is swept on boot.

---

**DONE — 2026-12-24.** `docs/ocr-import.md` (setup, limits, on-disk layout, page flags, measured
numbers, honest limits) and a README section **4.5 OCR Import** with the install commands, the
limits table, the measured volume numbers and the API list.

Sweep and resume verified on real restarts, both directions:
- a backend restart while a job was mid-flight logged `[import] swept 0, resumed 1`, re-spawned it
  with `--skip-existing`, and it finished the remaining pages **on CUDA** and wrote `state: done`;
- the next boot logged `[import] swept 1, resumed 0` and removed that finished job directory.

The 10-file limit in the original verification table no longer applies: it is 500 files / 2 GB per
import, because a volume is a few hundred pages (see Task 10).

---

### Task 10 — End-to-end proof on a real scan

**Objective:** the deliverable is a chapter that came out of a scan and translated.

1. Import a real scanned light-novel PDF (or 3-5 page images) into a scratch series.
2. Confirm the preview warnings are honest (empty/low-conf pages called out).
3. Commit → confirm `Chapters.rawText` matches the preview text byte for byte.
4. Run the normal flow on it: **segment** → **extract terms** → **translate** one scene → the
   quality gate PASSes and the output reads.
5. Record in this plan: pages, seconds, s/page, chars, confidence, the chapter's scene count, and
   `record` the gate verdict. Update the skill (`novel-translation-app`) with the import path.

**Verify:** the numbers above exist in this file; `git log` shows one commit per task.

**DONE — 2026-12-24 (second half). A chapter that came out of a scan, segmented, term-extracted
and translated.** `_import_translate_proof.cjs`, scratch series 16, two real WebP pages, the local
Hy-MT3-30B-A3B-abliterated server on :8080 (Docker Desktop's engine was down and had to be started
first — `docker start llama-hymt3-ik`, ready in 20 s, `slots_idle: 1`).

| step | result |
|---|---|
| OCR import | 2 pages, **31.8 s** wall (6.6 s/page — the first page carries the ~10 s model load) |
| commit | chapter 16, **1692 chars**, `rawText` **byte-identical to the preview text: `true`** |
| segment | **1 scene**, 1692 chars |
| extract terms | **13 candidates**, 160 s |
| translate | **100 s** → 4,431 chars, `status: translated`, quality gate **passed** (a refusal would have come back as `{passed:false, reason}` — `empty_output` / `too_short` / `malformed_output` / `low_glossary_coverage` / `prompt_echo`) |

**The honest caveat: this proves the plumbing, not the prose.** The recognised text of these two
manga pages is largely nonsense Japanese (`セリナが「以下最変獲得」以前は「ＡＤＡＯＯＯラ」と` …), so the
translation inherits it — it opens "Before Selina said "Obtain the Following Maximum Change,"…".
Nothing in the pipeline misbehaves; the *source* is bad because these are stylised, text-dense
manga pages, not clean prose. The fair quality measurement remains the Task 0 fixtures
(CER 3.51 % zh, 1.48 % ja after dropping furigana), and a prose page — not a manga page — is what
should be used before judging output quality.

Two things confirmed here that the earlier runs could not: `Chapters.rawText` really is the preview
text verbatim (the promise the commit step makes), and the whole chain runs off a scan with no
manual step between import and translation.

---

## 5. Files likely to change

**New:** `backend/ocr/{requirements.txt,setup.cmd,ocr_worker.py,spike.py}`,
`backend/services/importJobService.js`, `backend/services/chapterSplitService.js`,
`backend/routes/import.js`, `backend/scripts/test_chapter_split.js`,
`frontend/src/components/ImportFilesDialog.tsx`, `docs/ocr-import.md`.

**Modified:** `backend/app.js` (mount `/api/import`), `backend/package.json` (+multer),
`frontend/src/lib/api.ts` (FormData path + 6 functions + types),
`frontend/src/pages/SeriesDetail.tsx` (button + dialog), `README.md`.

**Untouched by design:** every model, migration, and translation service. No schema change: import
ends at `Chapter.rawText`.

---

## 6. Verification (end-to-end, this repo's style)

| check | command | expected |
|---|---|---|
| engine installed | `cmd /c backend\\ocr\\setup.cmd` then `GET /api/import/engine` | `{ready:true}` |
| OCR quality gate | Task 0 spike numbers | ≥95 % lines, conf ≥0.85, ≤2 s/page |
| worker contract | Task 2 NDJSON + `pages/*.json` | 3 lines, text reads as prose |
| split honesty | `node backend/scripts/test_chapter_split.js` | all 4 assertions |
| job lifecycle | Task 4 curls (upload/status/delete + 2 negatives) | 200/409/400 as listed |
| commit integrity | Task 5 curls | next free number, exact text, 400/409 on bad input |
| no JSON regression | `requestJson` still sends JSON for non-FormData calls | existing pages still load |
| frontend | `npx tsc --noEmit` **and** `npm run build` | exit 0 / `✓ built` |
| real book | Task 10 | chapter → segment → translate, gate PASS |
| restart safety | Task 9 | resumes from page N, sweep removes 24 h dirs |

---

## 7. Risks and tradeoffs

1. **Japanese accuracy — the risk became real and was resolved by Task 0.** The engine the plan named
   (`rapidocr-onnxruntime`) has Chinese models only and reads Japanese as garbage (CER 0.73). Switched
   to `rapidocr` 3.x / PP-OCRv6 (D7), which measures absent furigana CER 1.48 % on a synthetic page.
   What remains unproven is **real** material: phone photos, show-through, skewed spreads.
2. **Vertical (tategaki) pages** invert the reading order. A `--vertical` flag exists, but it is
   only worth trusting after a spike on a real vertical page; horizontal is the default and the
   assumed case for light novels.
3. **Furigana leaks into the text** as stray kana if not filtered. The ruby filter (boxes under 0.55
   × median height) is a heuristic — Task 0 must show it works or the rule gets revisited.
4. **`node --watch` kills the child.** Long OCR under the dev watcher survives only because pages
   are persisted one at a time; the docs say so plainly.
5. **Windows path traps.** Python (a native program) needs `C:/…` forward-slash paths — MSYS does
   not convert them here, and `/c/...` fails. Same for `node --check` targets.
6. **Resource contention.** OCR now uses the GPU (D6) at ~0.8 s/page and a few hundred MB; the 32 GB
   box also hosts the translation model. One job at a time still holds (it would otherwise fight
   itself for the CPU in the det stage, where DirectML is not the bottleneck).
7. **Upload surface.** 200 MB/10 files, extension **and** magic-byte checks, storage outside the
   repo's source tree, automatic sweep. A local single-user app is not a reason to skip sniffing.
8. **Chapter numbering race.** `(seriesId, number)` is unique; commit allocates inside a transaction
   and reports 409 instead of half-creating.
9. **OCR cannot be "undone" if the text is wrong** — but it is reviewable before commit (D4), and
   after commit the chapter is ordinary editable text.

---

## 8. Deferred, and open verification debt

**Deferred (with reasons):**
- **Manga / speech-bubble OCR** — out of scope by D1; needs bubble detection, vertical JP reading
  order per page, and a different engine. Different feature.
- **A standalone import page / import-before-series** — D2 chose one surface; the same dialog could
  be hosted elsewhere later without changing the API.
- **Vision-LLM fallback for damaged scans** — the GPU has no VRAM headroom while Hy-MT3 is loaded.
- **OCR provenance on `Chapter`** (source file + page range stored on the row) — useful for
  debugging, costs a migration; deliberately not in this stage.
- **Auto-detect language** — the series already declares `zh`/`ja`; guessing it is a way to be wrong
  silently.
- **EPUB / MOBI input** — a different parser, not OCR.

**Open until measured:**
- ~~PP-OCR's real Japanese accuracy and speed on this machine~~ — measured, Task 0 (synthetic page:
  100 % line recovery, ja CER 1.48 %, 0.8 s/page on DirectML). **Still open on real scans**: a phone
  photo, show-through, a skewed spread.
- Whether the ruby filter drops legitimate short lines — on real pages. The synthetic page's furigana
  is `かな`-shaped; a real gloss (`しょうじょ`) is the same kana-only shape, but a short kana-only
  line of dialogue is a legitimate line. The box-height rule is the primary filter for this reason.
- Whether CUDA (onnxruntime-gpu + ~2 GB of cu12 wheels) beats DirectML's 0.8 s/page enough to justify
  the install weight — not measured; DirectML was chosen for being one small package.
- Whether chapter-heading detection needs per-series tuning on real light-novel typography (Task 3
  fixtures are synthetic until a real volume is imported in Task 10).
- s/page on a 200+ page scan and the resulting total time (Task 10).

---

## 9. Real-sample measurement (option C) — 2026-12-22

Sample: `D:\Temp\Fanbox, Fantia, Etc\Tamakko\COMFORT EQUIPMENT -総集編-` — 216 WebP pages, 30 MB,
921x1307 to 2031x2880, vertical Japanese manga. 12 pages sampled (010, 020, 030, 040, 050, 060, 070,
080, 090, 100, 110, 120); every page is either a text page (~40 lines) or an art page (0-2 lines) —
the art pages come back empty, as they should (the user's note).

**manga-ocr over RapidOCR's det boxes, 12-page aggregate**

| | bands (`text_layout.order_lines`) | xycut (`order_bubbles` adapted) |
|---|---|---|
| chars / `。` | 6969 / 146 | 6969 / 146 |
| 「」 intact (opening finds its closing before the next opening) | 97/123 (78.9 %) | **108/123 (87.8 %)** |

**Against the PP-OCRv6 recogniser** (3 pages compared head to head): `。` 0 → 11 / 26 / 12; small kana
2 → 11, 0 → 10, and 42 on page 100. Characters rose 751→808, 682→811, 503→652 — the difference is
largely the punctuation and small kana the other recogniser silently dropped.

**Speed on the RTX 4060:** detection 0.33-0.35 s/page (DirectML) + recognition ~90 ms/line ⇒ ~4.3 s per
40-line page, ≈15 min for the 216-page volume. (PP-OCRv6 alone: 0.8 s/page — 5x faster, and not usable
for ja because of the dropping.)

**What is still wrong on these pages**
- ~1 bubble in 8 has its lines interleaved with a neighbouring bubble's (panel boundaries unknown to a
  pure box sort) — needs bubble detection.
- Page numbers are recognised as text (`１１`, `１０１`) — the furniture filter must drop digit-only lines.
- Kanji in stylised/large type still misreads (`摂取を着用` for 貞操帯, katakana noise from SFX boxes).

**Open decision — packaging.** manga-ocr needs torch: a CUDA build + manga-ocr models is ~2.5 GB in
`backend/ocr/.venv`. Alternatives: share MangaTranslator's venv (`Documents/Code/MangaTranslator/backend/.venv`,
which already has torch 2.4.1+cu121 + manga-ocr 0.1.12) — zero download but couples the two apps.
Recommended: own venv via a separate `requirements-ja.txt` so the base (zh) install stays 446 MB and
`setup.cmd` installs the ja path only when asked.
