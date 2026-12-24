# 📖 Novel Translator V5 (Master Documentation)

A sophisticated, premium, AI-powered literary translation processor for Japanese/Chinese novels with an integrated, context-aware glossary system and a unified, four-pass scene pipeline (segment, extract terms, translate, polish).

---

## 🎯 Table of Contents
1. [🚀 Quick Start](#-1-quick-start)
2. [🏗️ Architecture & Technology Stack](#%EF%B8%8F-2-architecture--technology-stack)
3. [🗺️ File Directory Structure](#%EF%B8%8F-3-file-directory-structure)
4. [⛓️ The Four-Pass Pipeline Workflow](#%E2%9A%9E%EF%B8%8F-4-the-four-pass-pipeline-workflow)
5. [🗄️ Database Schema & Model Relationships](#%F5%97%A4%EF%B8%8F-5-database-schema--model-relationships)
6. [🔌 API Reference](#-6-api-reference)
7. [⚡ Inference & Local LLM Optimization (Hook Compression)](#%E2%9A%A1-7-inference--local-llm-optimization-hook-compression)
8. [🛠️ Verification & Testing](#%EF%B8%8F-8-verification--testing)
9. [⚠️ Troubleshooting & FAQ](#%EF%B8%8F-9-troubleshooting--faq)

---

## 🚀 1. Quick Start

### Prerequisites
* **Node.js**: v22+ (recommending Zero-Dependency hot reloading with `--watch` mode).
* **npm**: v10+.
* **PostgreSQL**: v12+ (configured with database named `novelTranslatorV5` or customizable in configuration).

### One-Command Startup (TL;DR)
To get the entire stack (React Frontend + Express Backend) running locally:

```bash
# 1. Start PostgreSQL and create the database
psql -U postgres -c "CREATE DATABASE novelTranslatorV5;"

# 2. Run from the project root workspace
npm install
npm run dev
```

Open your browser to: **`http://localhost:5173`**

---

## 🏗️ 2. Architecture & Technology Stack

The application is built on a clean, modern decoupled client-server architecture with a heavy focus on rapid local inference and transactional database integrity.

### Frontend SPA (Vite + React)
* **Framework**: React 19, TypeScript
* **Styling**: Tailwind CSS v4, Lucide React, and Radix UI components (Glossary approval modals, conflict resolution interfaces).
* **Build System**: Vite 8 (~300ms prefill pre-bundle speeds).

### Backend REST API (Express + Sequelize)
* **Framework**: Express.js
* **ORM**: Sequelize 6 + `pg` client
* **Inference Integration**: Configurable LLM models with complete fallback-free error propagation.
* **Node Environment**: Running native `node --watch app.js` (hot-reloading active out of the box in Node.js v22).

### System Topology
```mermaid
graph TD
    Client[React 19 Frontend SPA - Vite 8]
    API[Express.js REST API]
    DB[(PostgreSQL Database)]
    LLM[Local model server - llama.cpp / LM Studio, OpenAI-compatible /v1]
    
    Client -- HTTP/JSON requests --> API
    API -- Sequelize Query --> DB
    API -- OpenAI-compatible /v1 --> LLM
```

---

## 🗺️ 3. File Directory Structure

Here is the clean, consolidated directory layout of the application:

```
├── backend/                  # Express + Sequelize API
│   ├── config/               # Database credentials & configurations
│   ├── controllers/          # Route handlers (series, chapters, scenes, glossaries)
│   ├── models/               # Sequelize database models (Series, Chapter, Scene, etc.)
│   ├── routes/               # API endpoints (/api/series, /api/chapters, /api/import, …)
│   ├── services/             # Core business logic (segmentation, translation, polish, import jobs)
│   ├── migrations/           # Sequelize migrations (run with `npx sequelize-cli db:migrate`)
│   ├── scripts/              # Standalone checks, e.g. test_chapter_split.js
│   ├── ocr/                  # The OCR worker + its own venv (gitignored), setup.cmd / setup-ja.cmd
│   ├── uploads/              # OCR import job directories (gitignored, swept after 24 h)
│   └── app.js                # API Entry Point (native Node v22 watch mode active)
│
├── frontend/                 # React + TypeScript UI
│   ├── src/
│   │   ├── components/       # Reusable components (Approval Dialogs, Modals, ImportFilesDialog)
│   │   ├── pages/            # Core views (Translation workspace, Series manager)
│   │   ├── lib/              # API client (fetch-based) and helpers
│   │   ├── types/            # Shared TypeScript types (scene, …)
│   │   └── main.tsx          # Frontend entry point
│   ├── vite.config.ts        # Vite configuration with API proxy on /api
│   └── package.json          # Frontend packages
│
├── docs/                     # ocr-import.md, prose-guidelines.md, plans/
├── package.json              # Root workspace proxy configuration
└── README.md                 # This master consolidated guide
```

---

## ⛓️ 4. The Four-Pass Pipeline Workflow

V5 replaces the obsolete Act/SubAct binary splitting with a clean, narrative-aware, and highly deterministic **Four-Pass Scene Pipeline** that operates at the granular **Scene** level. There is no analyze pass: it was deleted after being A/B tested at temperature 0 across four scenes, where it moved no measurable quality metric.

```mermaid
flowchart LR
    P1[Pass 1: Segment] --> P2[Pass 2: Extract Terms] --> P3[Pass 3: Translate] --> P4[Pass 4: Polish]
```

### Pass 1: Scene Segmentation
* **Goal**: Split a raw chapter text into logical, narrative-bound scenes.
* **How it works**: The raw text paragraphs are sent to the model (thinking disabled for this step) with a simple instruction: *"Analyze the following paragraphs and divide this story into individual scenes."* Each returned scene carries a `sceneType` (`dialogue`, `action`, `transition`, `exposition`, `climax`).
* **Fail-Safe Integrity**: Obsolete thresholds, dynamic budgets, and pre-processing safety margins are completely removed. If the LLM returns an invalid index format or fails to respond, the error is **propagated directly to the user interface** (no silent fallbacks).
* **Destructive, so it is guarded**: re-segmenting hard-deletes the chapter's scenes with their translations and polish edits. `POST /api/scenes/chapters/:chapterId/segment` answers **409** with the existing scene count unless the body carries `{"force": true}`, and the UI sends that only after its confirm dialog.

### Pass 2: Term & Glossary Extraction
* **Goal**: Extract translation terms, detect duplicate or conflict items, and save them in the shared Glossary.
* **Deduplication UI**: The application provides an elegant 3-section layout in the UI:
  1. **New Terms**: Fully editable with custom translations, ready to approve.
  2. **Already In Library**: Read-only reference terms.
  3. **Conflicts**: Pre-conflict terms detected when a term exists with a different English translation.
* **Conflict Resolution Strategies**:
  * **Keep Existing**: Retain the current library translation and discard the candidate.
  * **Merge**: Update the existing entry with the new translation, updating the confidence profile.
  * **Create Variant**: Link the new form as an alternate translation in the term's metadata.

### Pass 3: Translation Pass
* **Goal**: Leverage extracted terms to generate a highly fluent contextual English translation.
* **How it works**: The scene is translated using the target LLM configuration. Glossary entries with matching scopes are dynamically injected to guide the model on names, objects, and concepts.

### Pass 4: Polishing Pass
* **Goal**: Perform context refinement, grammar corrections, and style enhancement.
* **How it works**: The polish prompt receives the source text, the translation, the locked glossary terms and the house style, and returns an edit list which is stored in `polishEdits` alongside the rewritten `finalText`. Guards reject destructive output: a polish that deletes more than a set share of the text, or that returns the source language (a re-translation rather than an edit), does not get persisted.

---

## 🔍 4.5 OCR Import (PDF / images → chapters)

A PDF, PNG, JPG or WebP can be read into text on this machine and turned into chapters.
A series page has the entry point: **IMPORT FILES** beside `+ ADD CHAPTER`.

**One-time engine install** (own venv at `backend/ocr/.venv`, ~1.4 GB; the app does not install it):

```cmd
MSYS_NO_PATHCONV=1 cmd.exe /c "backend\ocr\setup.cmd"      :: Chinese — RapidOCR / PP-OCRv6
MSYS_NO_PATHCONV=1 cmd.exe /c "backend\ocr\setup-ja.cmd"   :: Japanese — adds torch + manga-ocr
```

`GET /api/import/engine` reports `{ ready: true }` once installed; the dialog disables START and
shows the hint while it is false.

**Accepted input and limits:** `.pdf .png .jpg .jpeg .webp` · 500 files per import · 200 MB per
file · 2 GB per import · one job at a time (a second upload gets **409**).

**Measured:** a 216-page WebP volume in one job took **908 s (4.2 s/page)** and produced 151,261
characters with 7 art pages flagged empty; a 300 DPI Chinese fixture scored 0.988 confidence at
~0.8 s/page with DirectML.

**Expectations to keep in mind:** manga pages carry no chapter headings, so the proposal is one
chapter flagged `no-headings` and you split it in the preview (**SPLIT AT PAGE**). Japanese
never reports a confidence — manga-ocr has no score — so `low-conf` only ever fires for Chinese.
Long generations must not run under `node --watch`: an OCR job spawns a worker for 10–15 minutes.

Full detail — flags, on-disk layout, why `pymupdf<2`, why CUDA beats DirectML for manga-ocr, and
the honest limits — is in [docs/ocr-import.md](docs/ocr-import.md).

**API:** `GET /api/import/engine` · `POST /api/import/upload` · `GET /api/import/:jobId/status` ·
`GET /api/import/:jobId/stream` (SSE) · `GET /api/import/:jobId/preview` ·
`POST /api/import/:jobId/commit` · `DELETE /api/import/:jobId`.

---

## 🗄️ 5. Database Schema & Model Relationships

The V5 schema focuses on zero-overhead queries, explicit CASCADE rules, and rich index support.

### Table Structures

#### 1. `Series`
Stores project container metadata (e.g., Japanese vs. Chinese series details).
* `id` (INT, PK, Auto-increment)
* `title` (VARCHAR, Not Null)
* `language` (ENUM: `'ja'`, `'zh'`) — also selects the OCR recognizer
* `genre` (VARCHAR, nullable; stored and displayed, read by no prompt)
* `description` (TEXT, nullable)
* `createdAt` / `updatedAt`

#### 2. `Chapter`
The original chapter text. A chapter's progress lives on its scenes, not here.
* `id` (INT, PK)
* `seriesId` (INT, FK)
* `number` (INT, unique per series, Validate >= 1)
* `title` (VARCHAR)
* `rawText` (TEXT, Not Null) — pasted, or produced by the OCR import
* `strategyProfile` (JSONB, present but read and written by nothing)
* `createdAt` / `updatedAt`

#### 3. `Scene`
The core atomic operational unit replacing legacy Acts and SubActs.
* `id` (INT, PK)
* `chapterId` (INT, FK, Cascades on delete)
* `sequence` (INT, unique with `chapterId`, Validate >= 1)
* `sceneType` (ENUM: `'dialogue'`, `'action'`, `'transition'`, `'exposition'`, `'climax'`)
* `rawText` (TEXT, Not Null)
* `translatedText` (TEXT)
* `finalText` (TEXT)
* `tokenCount` / `charCount` / `wordCount` (INT)
* `status` (ENUM: `'pending'`, `'segmented'`, `'translated'`, `'polished'`, `'complete'`)
* `polishEdits` (JSONB default `[]` storing specific edit proposals)
* `contextSummary` (TEXT)
* `glossaryTermIds` (ARRAY of INTs)

#### 4. `SceneDependency`
Tracks the chronological or narrative splitting lineage of scene boundaries.
* `id` (INT, PK)
* `sceneId` (INT, FK)
* `dependsOnSceneId` (INT, FK)
* `dependencyType` (VARCHAR)

#### 5. `GlossaryTerm`
Shared terminology dictionary, scoped to a series.
* `id` (INT, PK)
* `seriesId` (INT, FK)
* `canonicalForm` (VARCHAR, the normalized source form)
* `termJa` / `termZh` (VARCHAR, the source-language spelling per language)
* `termEn` (VARCHAR, English translation)
* `type` (VARCHAR: `character`, `location`, `item`, `concept`, `term`, …)
* `definition` (TEXT, nullable)
* `status` (ENUM: `'pending'`, `'approved'`, `'rejected'`) — rejecting is a soft reject, the row is never deleted
* `confidence` (FLOAT), `approvedAt` / `approvedBy`
* `metadata` (JSONB: confidence, etymology, variants list)

#### 6. `TermAppearance`
A junction table mapping GlossaryTerms to active usage instances inside specific Scenes.
* `termId` (INT, FK, Cascades)
* `sceneId` (INT, FK, Cascades)
* `contextSnippet` (TEXT)
* `confidence` (FLOAT, default 1.0)
* `frequency` (INT, default 1)

### Model Relationships
```mermaid
classDiagram
    Series "1" --* "many" Chapter
    Series "1" --* "many" GlossaryTerm
    Chapter "1" --* "many" Scene
    Scene "many" <--* "many" Scene : SceneDependency
    Scene "1" --* "many" TermAppearance
    GlossaryTerm "1" --* "many" TermAppearance
```

---

## 🔌 6. API Reference

### 🏥 System Status
* `GET /api/health` - Check health status of API and verify database + local LLM proxy connection status.
* `GET /health` - Minimal health check.

### 📚 Series Endpoints
* `GET /api/series` - List all series.
* `POST /api/series` - Create a new series container (`title`, `language` `ja|zh`).
* `GET /api/series/:id` - Fetch details of a single series with its chapters.
* `PATCH /api/series/:id` - Update series metadata.
* `DELETE /api/series/:id` - Delete series and all cascaded chapters, scenes, and term appearances.
* `GET /api/series/:id/glossary/detailed` - List all glossary terms for a series.
* `POST /api/series/:seriesId/glossary/resolve-conflicts` - Commit conflict resolution choices (`keep_existing` | `merge` | `create_variant`) for flagged glossary terms.

### 📝 Chapter Endpoints
* `GET /api/chapters?seriesId=:id` - List chapters belonging to a series.
* `POST /api/chapters` - Insert raw chapter text (`seriesId`, `number`, `rawText`).
* `GET /api/chapters/:id` - Retrieve full chapter detail with associated scenes.
* `PATCH /api/chapters/:id` - Update chapter metadata.
* `DELETE /api/chapters/:id` - Hard delete a chapter (cascades scenes).
* `GET /api/translation/translate/:seriesId/chapter/:chapterId` - Translation workspace bootstrap: chapter + scenes + progress.

### 📖 Glossary Endpoints
* `PUT /api/glossary-terms/:id` - Update a term (`termEn`, `type`, `status` `pending|approved|rejected`, `definition`). Rejecting is a soft-reject — the term row is never deleted.

### ⛓️ Four-Pass Scenes Pipeline Endpoints
* `POST /api/scenes/chapters/:chapterId/segment` - **Pass 1**: segment raw text into scenes (returns `{success, scenesCreated, data: Scene[]}`). Replaces the chapter's scenes atomically; answers **409** with the existing scene count unless the body carries `{"force": true}`.
* `POST /api/scenes/:id/extract-terms` - **Pass 2**: extract glossary candidates from a scene.
* `POST /api/scenes/bulk-approve-terms` - **Pass 2**: create/update glossary terms from candidates (`seriesId`, `language`, `terms[]`); returns conflicts needing resolution.
* `POST /api/scenes/:id/translate` - **Pass 3**: glossary-guided translation, with the quality gate (`empty_output`, `too_short`, `malformed_output`, `low_glossary_coverage`, `prompt_echo`) and the paragraph-structure restore.
* `POST /api/scenes/:id/translate/stream` - **Pass 3**: SSE streaming translation; aborts the upstream LLM call if the client disconnects.
* `POST /api/scenes/:id/polish` - **Pass 4**: rewrite `finalText` from `translatedText` and return the `polishEdits` list.
* `GET /api/scenes/chapters/:chapterId` - List a chapter's scenes in sequence order.
* `GET /api/scenes/:id` - Fetch a single scene.
* `PATCH /api/scenes/:id` - Update `rawText` (auto-splits oversized scenes) or attributes (`translatedText`, `finalText`, `polishEdits`, `status` — one of `pending`, `segmented`, `translated`, `polished`, `complete`); mixed payloads are rejected.
* `DELETE /api/scenes/:id` - Delete a scene and renumber the chapter's remaining scenes.
* `DELETE /api/scenes/chapters/:chapterId` - Delete all scenes for a chapter.

### ⚙️ Settings Endpoints
* `GET|POST|PATCH|DELETE /api/settings/genres[/:id]` - Manage genres.
* `GET|POST|PATCH|DELETE /api/settings/ai-models[/:id]` - Manage configured AI models (used by model resolution).

### 🔍 OCR Import
* `GET /api/import/engine` · `POST /api/import/upload` · `GET /api/import/:jobId/status` · `GET /api/import/:jobId/stream` (SSE) · `GET /api/import/:jobId/preview` · `POST /api/import/:jobId/commit` · `DELETE /api/import/:jobId` — see section 4.5.

### 🔌 LLM Proxy
* `POST /api/llm` - Forward OpenAI-compatible chat completion requests to the configured local model server. The base URL comes from `OLLAMA_URL` (or `LM_STUDIO_URL`) in `backend/.env`; the variable name is historical — the endpoint is any OpenAI-compatible `/v1`, in practice a local llama.cpp server on `127.0.0.1:8080`.

---

## ⚡ 7. Inference & Local LLM Optimization (Hook Compression)

### The Local LLM Bottleneck
Running large local models (such as **Qwen-35B**) on consumer grade GPUs (e.g. 8GB VRAM RTX 4060) forces weights to spill into system memory (RAM), leading to high prompt prefill times during scene operations.

### The Hook Compression Solution
To combat prompt prefill latencies during segmentation, V5 introduces **Hook Compression**:
* Extracted paragraphs are cleanly trimmed at sentence boundaries (~first 300 characters).
* Only these highly compressed "transitional hooks" are sent in prompt payloads for oversized chapters; smaller chapters (<25k chars) send the full text.
* **Results**: Prompts are shrunk dramatically, slashing local LLM prefill times from minutes to a few seconds, while maintaining narrative continuity.

### Config Example (local model server):
To configure the local OpenAI-compatible endpoint, set your `.env` variables under `backend/.env`:
```env
# LLM endpoint (OpenAI-compatible /v1). This machine serves llama.cpp on 8080;
# LM Studio's own default is http://localhost:1234
OLLAMA_URL=http://127.0.0.1:8080
# Optional bind/network controls
# HOST=127.0.0.1            # bind address (loopback by default)
# CORS_ORIGIN=http://localhost:5173
```
The model itself is selected in **Settings → AI Models** (or auto-resolved from the first model the LLM server reports).

---

## 🛠️ 8. Verification & Testing

### What can actually be run
There is no test framework in this repo, and `backend/package.json` has only `start` and `dev` — do not expect `npm run test` to do anything. What exists:

```bash
# OCR chapter-split proposal — 14 checks, exits non-zero on failure
node backend/scripts/test_chapter_split.js

# frontend: the stricter of the two checks (tsc alone misses unused imports)
cd frontend && npx tsc --noEmit -p tsconfig.json && npm run build
```

Anything else is verified against a running stack with a script: the OCR import harnesses and the
walkthroughs live in `docs/plans/2026-12-22-ocr-import.md` and `docs/ocr-import.md`.

### Manual walkthrough
To verify that everything is configured correctly:
1. Create a series with Japanese source language (`'ja'`).
2. Paste a raw story text — or import scanned pages (section 4.5).
3. Click **Segment** -> the chapter is split into `Scene` rows, each with a `sceneType`.
4. Click **Extract Terms** -> review the glossary candidates and resolve any conflicts.
5. Click **Translate** -> the scene gets `translatedText`; the quality gate must pass, or the response says why it did not.
6. Click **Polish** -> the scene gets `finalText` plus a `polishEdits` list.

---

## ⚠️ 9. Troubleshooting & FAQ

### Q: Port 5000 is already in use?
A: You can launch the backend on a different port by setting the `PORT` env variable:
```bash
PORT=5050 npm run dev
```

### Q: Why is my local LLM taking forever to ingest?
A: The prompt path is the same for every model, so first check that the model server is actually on the GPU (`nvidia-smi`) — a CPU-only llama.cpp server is roughly an order of magnitude slower. A sidecar server answering on the same port is the other common cause: confirm `GET /api/health` reports `services.lmStudio.status: connected`.

### Q: How do I verify my database table states?
A: Connect to your Postgres server and run:
```sql
SELECT "id", "sequence", "status", "wordCount" FROM "Scenes" ORDER BY "sequence" ASC;
```

---
**Status**: ✅ Production Ready  
**Version**: 5.0  
**Happy Translating!** 🚀
