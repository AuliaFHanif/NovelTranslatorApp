"use strict";

/**
 * Import job lifecycle (Task 4 of docs/plans/2026-12-22-ocr-import.md).
 *
 * One job = one OCR run over the uploaded files. It owns:
 *   - spawning the python worker (backend/ocr/ocr_worker.py) once per job,
 *   - counting real work from the worker's NDJSON stream (no timers, no estimates),
 *   - the on-disk state that makes a killed job resumable (job.json + pages/*.json),
 *   - cleanup: a finished or cancelled job's directory goes away.
 *
 * One job at a time: OCR saturates the CPU during detection, and two jobs would just
 * fight each other.
 */

const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");

const { proposeSplit } = require("./chapterSplitService");

const OCR_DIR = path.join(__dirname, "..", "ocr");
const WORKER = path.join(OCR_DIR, "ocr_worker.py");
const PYTHON = path.join(OCR_DIR, ".venv", "Scripts", "python.exe");
const UPLOAD_ROOT = path.join(__dirname, "..", "uploads", "import");

const MAX_JOB_AGE_MS = 24 * 60 * 60 * 1000;
const DPI = 300;

/** jobId -> live job (also mirrored to job.json on disk). */
const jobs = new Map();

/* ------------------------------------------------------------------ engine */

function engine() {
  const ready = fs.existsSync(PYTHON) && fs.existsSync(WORKER);
  return {
    ready,
    python: PYTHON,
    hint: ready ? null : "OCR engine not installed. Run backend\\ocr\\setup.cmd (Japanese also needs setup-ja.cmd).",
  };
}

/* ------------------------------------------------------------------ paths */

function newJobId() {
  return crypto.randomUUID();
}

function jobDir(jobId) {
  return path.join(UPLOAD_ROOT, jobId);
}

function sourceDir(jobId) {
  return path.join(jobDir(jobId), "source");
}

function pagesDir(jobId) {
  return path.join(jobDir(jobId), "pages");
}

/* ------------------------------------------------------------------ state */

function persist(job) {
  const record = {
    id: job.id,
    seriesId: job.seriesId,
    language: job.language,
    dpi: job.dpi,
    state: job.state,
    createdAt: job.createdAt,
    files: job.files.map((f) => ({ name: f.name, size: f.size, path: f.path, pages: f.pages })),
  };
  try {
    fs.writeFileSync(path.join(job.dir, "job.json"), JSON.stringify(record, null, 2));
  } catch (error) {
    // A job that cannot persist its own state is still usable; say so and carry on.
    job.errors.push(`could not persist job.json: ${error.message}`);
  }
}

function summary(job) {
  const samples = job.pageMsSamples;
  const pageMs = samples.length
    ? Math.round(samples.reduce((a, b) => a + b, 0) / samples.length)
    : null;
  const remaining = Math.max(job.pages.total - job.pages.done, 0);
  return {
    jobId: job.id,
    state: job.state,
    files: job.files.map((f) => ({ name: f.name, size: f.size, pages: f.pages })),
    pages: { ...job.pages },
    pageMs,
    etaSeconds: pageMs !== null && remaining > 0 ? Math.round((remaining * pageMs) / 1000) : 0,
    errors: job.errors.slice(-5),
  };
}

/* ------------------------------------------------------------------ worker */

function spawnWorker(job, { skipExisting = false } = {}) {
  // Hundreds of paths overflow the Windows command line (spawn ENAMETOOLONG), so the
  // file list travels in a manifest next to the job, not in argv.
  const manifest = path.join(job.dir, "inputs.txt");
  fs.writeFileSync(manifest, job.files.map((f) => f.path).join("\n"), "utf8");

  const args = [WORKER, "--lang", job.language, "--dpi", String(job.dpi), "--out-dir", job.dir];
  if (skipExisting) args.push("--skip-existing");
  args.push("--input-list", manifest);

  const child = spawn(PYTHON, args, { cwd: OCR_DIR, windowsHide: true });
  job.child = child;
  job.state = "running";

  let buffer = "";
  const stderrPath = path.join(job.dir, "worker.log");

  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    let index;
    while ((index = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      let record;
      try {
        record = JSON.parse(line);
      } catch {
        continue; // not our NDJSON (a stray print from a library)
      }
      handleEvent(job, record);
    }
  });

  child.stderr.on("data", (chunk) => {
    try {
      fs.appendFileSync(stderrPath, chunk);
    } catch {
      /* logging must never break a job */
    }
    const text = chunk.toString("utf8").trim();
    if (text) job.stderrTail = [...job.stderrTail.slice(-15), text];
  });

  child.on("error", (error) => {
    job.state = "failed";
    job.errors.push(`worker failed to start: ${error.message}`);
  });

  child.on("close", (code) => {
    job.child = null;
    if (job.state === "cancelled") return;
    if (code === 0) {
      job.state = "done";
    } else {
      job.state = "failed";
      job.errors.push(
        `worker exited with code ${code}${job.stderrTail.length ? `: ${job.stderrTail.slice(-1)[0].slice(0, 300)}` : ""}`,
      );
    }
    persist(job);
  });

  persist(job);
}

function handleEvent(job, record) {
  if (record.event === "start") {
    const file = job.files[record.file];
    if (file) file.pages = record.pages;
    job.pages.total = job.files.reduce((sum, f) => sum + (f.pages || 0), 0);
    return;
  }
  if (typeof record.page === "number") {
    job.pages.done += 1;
    job.pages.current = record.page;
    if (typeof record.ms === "number") job.pageMsSamples.push(record.ms);
    if ((record.flags || []).includes("empty")) {
      // Not an error: an art page legitimately has no text. Counted, not complained about.
      job.emptyPages = (job.emptyPages || 0) + 1;
    }
  }
}

/* ------------------------------------------------------------------ lifecycle */

function activeJob() {
  for (const job of jobs.values()) {
    if (job.state === "running") return job;
  }
  return null;
}

function startJob({ jobId, seriesId, language, files }) {
  const running = activeJob();
  if (running) {
    const error = new Error(
      `An import is already running (job ${running.id}). Wait for it or cancel it.`,
    );
    error.status = 409;
    throw error;
  }

  const dir = jobDir(jobId);
  const job = {
    id: jobId,
    seriesId,
    language,
    dpi: DPI,
    dir,
    files: files.map((f) => ({ ...f, pages: 0 })),
    state: "running",
    pages: { done: 0, total: 0, current: 0 },
    pageMsSamples: [],
    errors: [],
    stderrTail: [],
    createdAt: new Date().toISOString(),
    child: null,
  };
  jobs.set(jobId, job);
  spawnWorker(job);
  return job;
}

function getJob(jobId) {
  return jobs.get(jobId) || null;
}

function status(jobId) {
  const job = jobs.get(jobId);
  return job ? summary(job) : null;
}

async function preview(jobId) {
  const job = jobs.get(jobId);
  if (!job) return null;

  // Global page numbering across the job's files, so a chapter range is unambiguous.
  const rows = [];
  let counter = 0;
  for (let fileIndex = 0; fileIndex < job.files.length; fileIndex += 1) {
    const pages = await readPages(jobId, fileIndex);
    for (const page of pages) {
      counter += 1;
      rows.push({
        page: counter,
        file: fileIndex,
        sourcePage: page.page,
        text: page.text || "",
        chars: page.chars || 0,
        conf: page.conf === undefined ? null : page.conf,
        flags: page.flags || [],
      });
    }
  }

  const chapters = proposeSplit(rows, { language: job.language }).map((chapter) => ({
    ...chapter,
    file: rows[chapter.startPage - 1] ? rows[chapter.startPage - 1].file : 0,
  }));

  return {
    jobId,
    state: job.state,
    language: job.language,
    pages: rows.map((r) => ({
      page: r.page,
      file: r.file,
      sourcePage: r.sourcePage,
      chars: r.chars,
      conf: r.conf,
      flags: r.flags,
      // Text per page is what lets the dialog split a chapter at a page boundary.
      text: r.text,
    })),
    chapters,
    engine: engine(),
  };
}

async function readPages(jobId, fileIndex) {
  const dir = pagesDir(jobId);
  let names = [];
  try {
    names = await fsp.readdir(dir);
  } catch {
    return [];
  }
  const mine = names
    .filter((name) => name.startsWith(`${fileIndex}-`) && name.endsWith(".json"))
    .sort();
  const out = [];
  for (const name of mine) {
    try {
      out.push(JSON.parse(await fsp.readFile(path.join(dir, name), "utf8")));
    } catch {
      /* a page written mid-crash is skipped, not fatal */
    }
  }
  return out;
}

async function cancel(jobId) {
  const job = jobs.get(jobId);
  if (!job) return false;
  job.state = "cancelled";
  if (job.child) {
    try {
      job.child.kill();
    } catch {
      /* already gone */
    }
  }
  jobs.delete(jobId);
  await removeDir(jobId);
  return true;
}

async function removeDir(jobId) {
  try {
    await fsp.rm(jobDir(jobId), { recursive: true, force: true });
  } catch {
    /* best effort: the sweep will get it next boot */
  }
}

/** Called after a successful commit: the text is in the database now. */
async function finish(jobId) {
  jobs.delete(jobId);
  await removeDir(jobId);
}

/* ------------------------------------------------------------------ boot */

/**
 * Delete job directories older than a day, and resume a job that was still running
 * when the process stopped (the page files let it continue instead of restarting).
 */
async function sweepAndResume() {
  let entries = [];
  try {
    entries = await fsp.readdir(UPLOAD_ROOT, { withFileTypes: true });
  } catch {
    return { swept: 0, resumed: 0 };
  }

  let swept = 0;
  let resumed = 0;
  const now = Date.now();

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(UPLOAD_ROOT, entry.name);
    let record = null;
    try {
      record = JSON.parse(await fsp.readFile(path.join(dir, "job.json"), "utf8"));
    } catch {
      record = null;
    }

    const created = record && record.createdAt ? Date.parse(record.createdAt) : 0;
    const stale = !created || now - created > MAX_JOB_AGE_MS;

    if (record && record.state === "running" && !stale && activeJob() === null) {
      const job = {
        id: record.id,
        seriesId: record.seriesId,
        language: record.language || "zh",
        dpi: record.dpi || DPI,
        dir,
        files: (record.files || []).map((f) => ({ ...f, pages: f.pages || 0 })),
        state: "running",
        pages: { done: 0, total: 0, current: 0 },
        pageMsSamples: [],
        errors: [],
        stderrTail: [],
        createdAt: record.createdAt,
        child: null,
      };
      jobs.set(job.id, job);
      spawnWorker(job, { skipExisting: true });
      resumed += 1;
      continue;
    }

    if (stale) {
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
      swept += 1;
    }
  }

  return { swept, resumed };
}

module.exports = {
  UPLOAD_ROOT,
  engine,
  newJobId,
  jobDir,
  sourceDir,
  pagesDir,
  startJob,
  getJob,
  status,
  summary,
  preview,
  cancel,
  finish,
  sweepAndResume,
  activeJob,
  DPI,
};
