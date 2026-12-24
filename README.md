# 📖 Novel Translator V5 (Master Documentation)

A sophisticated, premium, AI-powered literary translation processor for Japanese/Chinese novels with an integrated, context-aware glossary system and a unified, 5-pass scene pipeline.

---

## 🎯 Table of Contents
1. [🚀 Quick Start](#-1-quick-start)
2. [🏗️ Architecture & Technology Stack](#%EF%B8%8F-2-architecture--technology-stack)
3. [🗺️ File Directory Structure](#%EF%B8%8F-3-file-directory-structure)
4. [⛓️ The 5-Pass Pipeline Workflow](#%E2%9A%9E%EF%B8%8F-4-the-5-pass-pipeline-workflow)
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
    Ollama[Local LLM Studio / Ollama Proxy]
    
    Client -- HTTP/JSON requests --> API
    API -- Sequelize Query --> DB
    API -- Inference Payloads --> Ollama
```

---

## 🗺️ 3. File Directory Structure

Here is the clean, consolidated directory layout of the application:

```
├── backend/                  # Express + Sequelize API
│   ├── config/               # Database credentials & configurations
│   ├── controllers/          # Route handlers (series, chapters, scenes, glossaries)
│   ├── models/               # Sequelize database models (Series, Chapter, Scene, etc.)
│   ├── routes/               # API endpoints (/api/series, /api/chapters, etc.)
│   ├── services/             # Core business logic (scene segmentation, term extraction)
│   └── app.js                # API Entry Point (native Node v22 watch mode active)
│
├── frontend/                 # React + TypeScript UI
│   ├── src/
│   │   ├── components/       # Reusable components (Approval Dialogs, Modals)
│   │   ├── pages/            # Core views (Translation workspace, Series manager)
│   │   ├── lib/              # API hooks & Axios clients
│   │   └── main.tsx          # Frontend entry point
│   ├── vite.config.ts        # Vite configuration with API proxy on /api
│   └── package.json          # Frontend packages
│
├── package.json              # Root workspace proxy configuration
└── README.md                 # This master consolidated guide
```

---

## ⛓️ 4. The 5-Pass Pipeline Workflow

V5 replaces the obsolete Act/SubAct binary splitting with a clean, narrative-aware, and highly deterministic **5-Pass Scene Pipeline** that operates at the granular **Scene** level.

```mermaid
flowchart LR
    P1[Pass 1: Segment] --> P2[Pass 2: Analyze] --> P3[Pass 3: Extract Terms] --> P4[Pass 4: Translate] --> P5[Pass 5: Polish]
```

### Pass 1: Scene Segmentation
* **Goal**: Split a raw chapter text into logical, narrative-bound scenes.
* **How it works**: The raw text paragraphs are sent to the AI model with a simple instruction: *"Analyze the following paragraphs and divide this story into individual scenes."*
* **Fail-Safe Integrity**: Obsolete thresholds, dynamic budgets, and pre-processing safety margins are completely removed. If the LLM returns an invalid index format or fails to respond, the error is **propagated directly to the user interface** (no silent fallbacks).

### Pass 2: Scene Analysis
* **Goal**: Establish story metadata and linguistic profiles for each scene.
* **How it works**: Each scene is analyzed to extract scene tone, setting, key event profiles, and active character registers, which are stored in the database.

### Pass 3: Term & Glossary Extraction
* **Goal**: Extract translation terms, detect duplicate or conflict items, and save them in the shared Glossary.
* **Deduplication UI**: The application provides an elegant 3-section layout in the UI:
  1. **New Terms**: Fully editable with custom translations, ready to approve.
  2. **Already In Library**: Read-only reference terms.
  3. **Conflicts**: Pre-conflict terms detected when a term exists with a different English translation.
* **Conflict Resolution Strategies**:
  * **Keep Existing**: Retain the current library translation and discard the candidate.
  * **Merge**: Update the existing entry with the new translation, updating the confidence profile.
  * **Create Variant**: Link the new form as an alternate translation in the term's metadata.

### Pass 4: Translation Pass
* **Goal**: Leverage extracted terms to generate a highly fluent contextual English translation.
* **How it works**: The scene is translated using the target LLM configuration. Glossary entries with matching scopes are dynamically injected to guide the model on names, objects, and concepts.

### Pass 5: Polishing Pass
* **Goal**: Perform context refinement, grammar corrections, and style enhancement.
* **How it works**: Compiles refinement suggestions into a `polishEdits` JSON array which allows developers/users to toggle and preview individual suggestions side-by-side before committing them to the `finalText`.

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
* `name` (VARCHAR, Not Null)
* `language` (ENUM: `'ja'`, `'zh'`)
* `language_notes` (JSONB for pronunciation guidelines and project notes)

#### 2. `Chapter`
Contains original chapter text and overall status.
* `id` (INT, PK)
* `seriesId` (INT, FK)
* `number` (INT, Validate >= 1)
* `title` (VARCHAR)
* `rawText` (TEXT, Not Null)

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
* `status` (ENUM: `'pending'`, `'segmented'`, `'analyzed'`, `'translated'`, `'polished'`, `'complete'`)
* `analysis` (JSONB storing tone, characters, settings, keyEvents)
* `polishEdits` (JSONB default `[]` storing specific edit proposals)
* `contextSummary` (TEXT)
* `glossaryTermIds` (ARRAY of INTs)

#### 4. `SceneDependency`
Tracks the chronological or narrative splitting lineage of scene boundaries.
* `sceneId` (INT, FK)
* `dependsOnSceneId` (INT, FK)

#### 5. `GlossaryTerm`
Shared terminology dictionary scoped globally or per chapter/scene.
* `id` (INT, PK)
* `seriesId` (INT, FK)
* `term_source` (VARCHAR, original term, e.g. in Japanese)
* `term_en` (VARCHAR, English translation)
* `type` (ENUM: `'character'`, `'location'`, `'item'`, `'concept'`)
* `scope` (ENUM: `'series'`, `'chapter'`, `'scene'`)
* `metadata` (JSONB storing confidence, etymology, variants list)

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
* `DELETE /api/translation/chapters/:chapterId/export` - Clear the chapter's assembled result (`finalText`); scenes are kept.
* `GET /api/translation/translate/:seriesId/chapter/:chapterId` - Translation workspace bootstrap: chapter + scenes + progress.

### 📖 Glossary Endpoints
* `PUT /api/glossary-terms/:id` - Update a term (`termEn`, `type`, `status` `pending|approved|rejected`, `definition`). Rejecting is a soft-reject — the term row is never deleted.

### ⛓️ 5-Pass Scenes Pipeline Endpoints
* `POST /api/scenes/chapters/:chapterId/segment` - **Pass 1**: AI segment raw text into scenes (returns `scene_starts` + `scene_types`). Replaces the chapter's scenes atomically.
* `POST /api/scenes/:id/analyze` - **Pass 2**: Extract scene metadata, tone, and character presence.
* `POST /api/scenes/:id/extract-terms` - **Pass 3**: Extract glossary candidates from a scene.
* `POST /api/scenes/bulk-approve-terms` - **Pass 3**: Create/update glossary terms from candidates (`seriesId`, `language`, `terms[]`); returns conflicts needing resolution.
* `POST /api/scenes/:id/translate` - **Pass 4**: Perform LLM glossary-guided translation (with quality-gate retries).
* `POST /api/scenes/:id/translate/stream` - **Pass 4**: SSE streaming translation; aborts the upstream LLM call if the client disconnects.
* `POST /api/scenes/:id/polish` - **Pass 5**: Generate translation polish recommendations.
* `GET /api/scenes/chapters/:chapterId` - List a chapter's scenes in sequence order.
* `GET /api/scenes/:id` - Fetch a single scene.
* `PATCH /api/scenes/:id` - Update `rawText` (auto-splits oversized scenes) or attributes (`translatedText`, `finalText`, `polishEdits`, `status`); mixed payloads are rejected.
* `DELETE /api/scenes/:id` - Delete a scene and renumber the chapter's remaining scenes.
* `DELETE /api/scenes/chapters/:chapterId` - Delete all scenes for a chapter.

### ⚙️ Settings Endpoints
* `GET|POST|PATCH|DELETE /api/settings/genres[/:id]` - Manage genres.
* `GET|POST|PATCH|DELETE /api/settings/ai-models[/:id]` - Manage configured AI models (used by model resolution).

### 🔌 LLM Proxy
* `POST /api/llm` - Forward OpenAI-compatible chat completion requests to the configured local LLM (`OLLAMA_URL` / `LM_STUDIO_URL`).

---

## ⚡ 7. Inference & Local LLM Optimization (Hook Compression)

### The Local LLM Bottleneck
Running large local models (such as **Qwen-35B**) on consumer grade GPUs (e.g. 8GB VRAM RTX 4060) forces weights to spill into system memory (RAM), leading to high prompt prefill times during scene operations.

### The Hook Compression Solution
To combat prompt prefill latencies during analysis and segmentation, V5 introduces **Hook Compression**:
* Extracted paragraphs are cleanly trimmed at sentence boundaries (~first 300 characters).
* Only these highly compressed "transitional hooks" are sent in prompt payloads for oversized chapters; smaller chapters (<25k chars) send the full text.
* **Results**: Prompts are shrunk dramatically, slashing local LLM prefill times from minutes to a few seconds, while maintaining narrative continuity.

### Config Example (Ollama / Local LLM Config):
To configure local Ollama/LM Studio inference, set your `.env` variables under `backend/.env`:
```env
# LLM endpoint (OpenAI-compatible). LM Studio default: http://localhost:1234, Ollama: http://localhost:11434
LM_STUDIO_URL=http://localhost:1234
# Optional bind/network controls
# HOST=127.0.0.1            # bind address (loopback by default)
# CORS_ORIGIN=http://localhost:5173
```
The model itself is selected in **Settings → AI Models** (or auto-resolved from the first model the LLM server reports).

---

## 🛠️ 8. Verification & Testing

### E2E Integration Testing
To execute all backend schema & logic tests:
```bash
cd backend
npm run test
```

### Manual E2E Validation Scenario
To verify that everything is configured correctly:
1. Create a series with Japanese source language (`'ja'`).
2. Paste a raw story text.
3. Click **Pass 1: Segment** -> Verify database splits into `Scene` entities.
4. Click **Pass 2: Analyze** -> Verify tone and active characters are populated in the JSONB column.
5. Review generated glossary candidates -> Resolve any duplicate conflicts.
6. Trigger **Pass 4: Translate** -> Check output against original text.
7. Trigger **Pass 5: Polish** -> Review and apply formatting improvements.

---

## ⚠️ 9. Troubleshooting & FAQ

### Q: Port 5000 is already in use?
A: You can launch the backend on a different port by setting the `PORT` env variable:
```bash
PORT=5050 npm run dev
```

### Q: Why is my local LLM taking forever to ingest?
A: Ensure your model supports Hook Compression. If ingestion remains slow, check that you are running Ollama with GPU acceleration enabled.

### Q: How do I verify my database table states?
A: Connect to your Postgres server and run:
```sql
SELECT "id", "sequence", "status", "wordCount" FROM "Scenes" ORDER BY "sequence" ASC;
```

---
**Status**: ✅ Production Ready  
**Version**: 5.0  
**Happy Translating!** 🚀
