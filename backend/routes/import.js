"use strict";

/**
 * OCR import routes (Tasks 4 + 5 of docs/plans/2026-12-22-ocr-import.md).
 *
 *   GET    /api/import/engine            is the OCR engine installed?
 *   POST   /api/import/upload            multipart: seriesId + files[] -> { jobId }
 *   GET    /api/import/:jobId/status     counted progress
 *   GET    /api/import/:jobId/stream     the same, as SSE
 *   GET    /api/import/:jobId/preview    proposed chapters + per-page flags
 *   POST   /api/import/:jobId/commit     create the chapters (the only write)
 *   DELETE /api/import/:jobId            cancel and clean up
 */

const express = require("express");
const fs = require("fs");
const fsp = require("fs/promises");
const multer = require("multer");
const path = require("path");

const router = express.Router();
const { sequelize, Series, Chapter } = require("../models");
const jobs = require("../services/importJobService");

const MAX_FILE_BYTES = 200 * 1024 * 1024;
// A manga volume is a few hundred pages uploaded in one go (the real sample is 216 WebP
// files); the model load is amortised over the whole job, so batching by 10 would re-pay
// it 22 times. Cap the count and the total size instead.
const MAX_FILES = 500;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024 * 1024;
const ALLOWED_EXT = new Set([".pdf", ".png", ".jpg", ".jpeg", ".webp"]);

/** Magic-byte sniffing: an extension is a claim, these are the file's own bytes. */
const MAGIC = [
  { kind: "pdf", test: (b) => b.subarray(0, 4).toString("latin1") === "%PDF" },
  { kind: "png", test: (b) => b[0] === 0x89 && b.subarray(1, 4).toString("latin1") === "PNG" },
  { kind: "jpeg", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    kind: "webp",
    test: (b) =>
      b.subarray(0, 4).toString("latin1") === "RIFF" &&
      b.subarray(8, 12).toString("latin1") === "WEBP",
  },
];

function sniff(head) {
  return MAGIC.find((entry) => entry.test(head)) || null;
}

const upload = multer({
  storage: multer.diskStorage({
    destination(req, _file, cb) {
      const dir = jobs.sourceDir(req.importJobId);
      try {
        fs.mkdirSync(dir, { recursive: true });
        cb(null, dir);
      } catch (error) {
        cb(error);
      }
    },
    filename(_req, file, cb) {
      // Keep the uploaded name readable but strip anything path-like.
      const base = path.basename(file.originalname).replace(/[^\w.\-ぁ-んァ-ヶ一-龯]/gu, "_");
      cb(null, `${Date.now()}-${base}`.slice(0, 180));
    },
  }),
  limits: { fileSize: MAX_FILE_BYTES, files: MAX_FILES },
  fileFilter(_req, file, cb) {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXT.has(ext)) {
      return cb(new Error(`Unsupported file type: ${ext || file.originalname}`));
    }
    cb(null, true);
  },
});

/* ------------------------------------------------------------------ engine */

router.get("/engine", (_req, res) => {
  res.json({ success: true, data: jobs.engine() });
});

/* ------------------------------------------------------------------ upload */

router.post(
  "/upload",
  (req, _res, next) => {
    req.importJobId = jobs.newJobId();
    next();
  },
  upload.array("files", MAX_FILES),
  async (req, res) => {
    const jobId = req.importJobId;
    const fail = async (status, error, extra = {}) => {
      await fsp.rm(jobs.jobDir(jobId), { recursive: true, force: true }).catch(() => {});
      return res.status(status).json({ error, ...extra });
    };

    try {
      const seriesId = Number(req.body.seriesId);
      if (!seriesId) return await fail(400, "seriesId is required");

      const series = await Series.findByPk(seriesId);
      if (!series) return await fail(404, `Series ${seriesId} not found`);

      const files = req.files || [];
      if (!files.length) return await fail(400, "No files were uploaded");

      const totalBytes = files.reduce((sum, file) => sum + (file.size || 0), 0);
      if (totalBytes > MAX_TOTAL_BYTES) {
        return await fail(
          413,
          `These files total ${Math.round(totalBytes / (1024 * 1024))} MB; the limit is ${
            MAX_TOTAL_BYTES / (1024 * 1024 * 1024)
          } GB per import.`,
        );
      }

      // Verify the bytes really are what the extension claims.
      const checked = [];
      for (const file of files) {
        const handle = await fsp.open(file.path, "r");
        const head = Buffer.alloc(12);
        await handle.read(head, 0, 12, 0);
        await handle.close();

        const kind = sniff(head);
        if (!kind) {
          return await fail(400, `Not a PDF or image: ${file.originalname}`);
        }
        checked.push({
          name: file.originalname,
          size: file.size,
          path: file.path,
          kind: kind.kind,
        });
      }

      const job = jobs.startJob({
        jobId,
        seriesId,
        language: series.language || "zh",
        files: checked,
      });

      res.status(201).json({ success: true, data: jobs.summary(job) });
    } catch (error) {
      if (error.status === 409) return await fail(409, error.message);
      if (error.code === "LIMIT_FILE_SIZE") {
        return await fail(413, `A file is larger than ${MAX_FILE_BYTES / (1024 * 1024)} MB`);
      }
      if (error.code === "LIMIT_FILE_COUNT") {
        return await fail(400, `At most ${MAX_FILES} files per import`);
      }
      console.error("POST /api/import/upload - Error:", error.message);
      return await fail(500, error.message);
    }
  },
);

/* ------------------------------------------------------------------ status */

router.get("/:jobId/status", (req, res) => {
  const status = jobs.status(req.params.jobId);
  if (!status) return res.status(404).json({ error: `Import ${req.params.jobId} not found` });
  res.json({ success: true, data: status });
});

router.get("/:jobId/stream", (req, res) => {
  const jobId = req.params.jobId;
  if (!jobs.status(jobId)) {
    return res.status(404).json({ error: `Import ${jobId} not found` });
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  const tick = () => {
    const status = jobs.status(jobId);
    if (!status) {
      res.write(`data: ${JSON.stringify({ state: "gone" })}\n\n`);
      res.end();
      return;
    }
    res.write(`data: ${JSON.stringify(status)}\n\n`);
    if (["done", "failed", "cancelled"].includes(status.state)) {
      res.end();
    }
  };

  const timer = setInterval(tick, 500);
  tick();
  req.on("close", () => clearInterval(timer));
});

/* ------------------------------------------------------------------ preview */

router.get("/:jobId/preview", async (req, res) => {
  try {
    const job = jobs.getJob(req.params.jobId);
    if (!job) return res.status(404).json({ error: `Import ${req.params.jobId} not found` });
    if (job.state === "running") {
      return res.status(409).json({ error: "This import is still running.", data: jobs.summary(job) });
    }
    if (job.state === "failed") {
      return res.status(422).json({ error: "This import failed; nothing to preview.", data: jobs.summary(job) });
    }

    const data = await jobs.preview(req.params.jobId);
    res.json({ success: true, data });
  } catch (error) {
    console.error("GET /api/import/:jobId/preview - Error:", error.message);
    res.status(500).json({ error: error.message });
  }
});

/* ------------------------------------------------------------------ commit */

router.post("/:jobId/commit", async (req, res) => {
  try {
    const job = jobs.getJob(req.params.jobId);
    if (!job) return res.status(404).json({ error: `Import ${req.params.jobId} not found` });
    if (job.state === "running") {
      return res.status(409).json({ error: "This import is still running." });
    }

    const chapters = Array.isArray(req.body.chapters) ? req.body.chapters : [];
    if (!chapters.length) {
      return res.status(400).json({ error: "chapters[] is required" });
    }

    const totalPages = job.pages.total || 0;
    for (const [index, chapter] of chapters.entries()) {
      const text = typeof chapter.text === "string" ? chapter.text : "";
      if (!text.trim()) {
        return res.status(400).json({ error: `Chapter ${index + 1} has no text` });
      }
      const start = Number(chapter.startPage);
      const end = Number(chapter.endPage);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) {
        return res.status(400).json({ error: `Chapter ${index + 1} has an invalid page range` });
      }
      if (totalPages && end > totalPages) {
        return res.status(400).json({
          error: `Chapter ${index + 1} ends at page ${end}, but the import has ${totalPages} pages`,
        });
      }
    }

    const created = await sequelize.transaction(async (transaction) => {
      const max = await Chapter.max("number", {
        where: { seriesId: job.seriesId },
        transaction,
      });
      let next = (Number.isFinite(max) ? max : 0) + 1;

      const rows = [];
      for (const [index, chapter] of chapters.entries()) {
        const title = (chapter.title || "").trim() || `Chapter ${next}`;
        const row = await Chapter.create(
          { seriesId: job.seriesId, number: next, title, rawText: chapter.text },
          { transaction },
        );
        rows.push({ id: row.id, number: row.number, title: row.title, chars: row.rawText.length });
        next += 1;
      }
      return rows;
    });

    await jobs.finish(job.id);
    res.status(201).json({ success: true, data: { created } });
  } catch (error) {
    if (error.name === "SequelizeUniqueConstraintError") {
      return res.status(409).json({
        error: "A chapter with that number already exists in this series",
      });
    }
    console.error("POST /api/import/:jobId/commit - Error:", error.message);
    res.status(500).json({ error: error.message });
  }
});

/* ------------------------------------------------------------------ cancel */

router.delete("/:jobId", async (req, res) => {
  const cancelled = await jobs.cancel(req.params.jobId);
  if (!cancelled) return res.status(404).json({ error: `Import ${req.params.jobId} not found` });
  res.json({ success: true });
});

module.exports = router;
