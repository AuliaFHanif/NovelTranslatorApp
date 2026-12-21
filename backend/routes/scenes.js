const express = require("express");
const router = express.Router();
const sceneCreation = require("../services/sceneCreation");
const sceneTranslation = require("../services/sceneTranslationService");
const paragraphStructure = require("../services/paragraphStructure");
const scenePolish = require("../services/scenePolishService");
const sceneLexicographer = require("../services/sceneLexicographerService");
const { Scene, Chapter, GlossaryTerm } = require("../models");
const llmClient = require("../services/llmClient");

function normalizeTermText(text) {
  if (!text || typeof text !== "string") return "";
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.,!?;:"'()\[\]{}<>\-_/\\]/g, "")
    .trim();
}

// GET /api/scenes/chapters/:chapterId - List all scenes for a chapter
router.get("/chapters/:chapterId", async (req, res) => {
  try {
    const scenes = await Scene.findAll({
      where: { chapterId: req.params.chapterId },
      order: [["sequence", "ASC"]],
    });
    res.json({ success: true, data: scenes });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// POST /api/scenes/chapters/:chapterId/segment - Run scene detection
router.post("/chapters/:chapterId/segment", async (req, res) => {
  try {
    const chapter = await Chapter.findByPk(req.params.chapterId);
    if (!chapter) return res.status(404).json({ error: "Chapter not found" });

    // Re-segmenting is destructive: createScenesFromChapter hard-deletes the
    // chapter's scenes, taking their translations, polish edits and context with
    // them. The UI asks the user first; the API enforces the same answer, so a
    // script or a stale tab cannot wipe a translated chapter by accident.
    const existingScenes = await Scene.count({ where: { chapterId: chapter.id } });
    if (existingScenes > 0 && req.body?.force !== true) {
      return res.status(409).json({
        error:
          `Chapter ${chapter.id} already has ${existingScenes} scene(s). Re-segmenting deletes ` +
          "them, including their translations and polish edits. Send { \"force\": true } to confirm.",
        existingScenes,
      });
    }

    const scenes = await sceneCreation.createScenesFromChapter(
      chapter.id,
      chapter.rawText,
      { language: req.body.language, model: req.body.model },
    );

    res.json({
      success: true,
      scenesCreated: scenes.length,
      data: scenes,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// GET /api/scenes/:id - Get single scene
router.get("/:id", async (req, res) => {
  try {
    const scene = await Scene.findByPk(req.params.id);
    if (!scene) return res.status(404).json({ error: "Scene not found" });
    res.json({ success: true, data: scene });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// PATCH /api/scenes/:id - Update scene attributes (text, translation, polish, status)
router.patch("/:id", async (req, res) => {
  try {
    const { rawText, translatedText, finalText, polishEdits, status } = req.body;

    const hasRawText = rawText !== undefined;
    const hasAttributes =
      translatedText !== undefined ||
      finalText !== undefined ||
      polishEdits !== undefined ||
      status !== undefined;

    if (hasRawText && typeof rawText !== "string") {
      return res.status(400).json({ error: "rawText must be a string" });
    }
    if (hasRawText && !rawText.trim()) {
      return res.status(400).json({ error: "rawText cannot be empty" });
    }
    if (hasRawText && hasAttributes) {
      return res.status(400).json({
        error:
          "Cannot combine rawText with translatedText/finalText/polishEdits/status in one request",
      });
    }

    if (status !== undefined) {
      const VALID_STATUSES = [
        "pending",
        "segmented",
        "analyzed",
        "translated",
        "polished",
        "complete",
      ];
      if (!VALID_STATUSES.includes(status)) {
        return res.status(400).json({
          error: `Invalid status. Must be one of: ${VALID_STATUSES.join(", ")}`,
        });
      }
    }

    // If updating attributes without modifying rawText
    if (!hasRawText && hasAttributes) {
      const scene = await Scene.findByPk(req.params.id);
      if (!scene) return res.status(404).json({ error: "Scene not found" });

      if (translatedText !== undefined) scene.translatedText = translatedText;
      if (finalText !== undefined) scene.finalText = finalText;
      if (polishEdits !== undefined) scene.polishEdits = polishEdits;
      if (status !== undefined) scene.status = status;

      await scene.save();

      return res.json({
        success: true,
        data: scene,
      });
    }

    // Original behavior: updating raw text
    const result = await sceneCreation.updateScene(req.params.id, rawText);
    res.json({
      success: true,
      split: result.split,
      data: result.scene || result.scenes,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// POST /api/scenes/:id/translate - Translate scene
router.post("/:id/translate", async (req, res) => {
  try {
    const result = await sceneTranslation.translateScene(
      req.params.id,
      req.body,
    );
    res.json({ success: true, data: result });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// POST /api/scenes/:id/translate/stream - Stream translate scene
router.post("/:id/translate/stream", async (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  const sceneId = req.params.id;
  const controller = new AbortController();
  let aborted = false;
  let finished = false;

  // Abort the upstream LLM call the moment the client disconnects, so a
  // cancelled tab does not keep a 15-minute inference running (and the
  // partial result does not get written to the DB).
  // NOTE: use res 'close' — req 'close' fires when the request completes
  // (body consumed), which would abort the stream before it starts.
  // res 'close' fires on response finish OR premature connection termination;
  // writableEnded distinguishes our own res.end() from a client disconnect.
  res.on("close", () => {
    if (!res.writableEnded && !finished) {
      aborted = true;
      controller.abort();
    }
  });

  const isAbortError = (error) =>
    error?.name === "AbortError" ||
    /abort|cancel/i.test(error?.message || "");

  try {
    const { model, scene, context } =
      await sceneTranslation.buildSceneTranslationContext(sceneId, req.body);

    const language = scene.Chapter?.Series?.language || "zh";
    const chunks = sceneTranslation.splitIntoChunks(
      scene.rawText,
      req.body.maxChunkChars,
    );

    if (aborted) return res.end();

    console.log(
      `[Streaming Translation] Scene ${sceneId}: translating ${chunks.length} chunk(s)`,
    );

    // Scenes above the chunk budget are translated as several sequential requests.
    // Each chunk gets its own reasoning budget (the server's --reasoning-budget is
    // global, so this is the only way to give a large scene more deliberation),
    // while analysis and glossary stay attached to the parent scene and are sent
    // with every chunk.
    const translatedChunks = [];

    for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex++) {
      if (aborted) break;

      // Counted progress so the client can show which part is in flight.
      res.write(
        `data: ${JSON.stringify({
          progress: { chunk: chunkIndex + 1, total: chunks.length },
        })}\n\n`,
      );

      const chunkContext = sceneTranslation.buildChunkContext(
        context,
        chunks.length,
        chunkIndex,
        translatedChunks,
      );
      const { messages } = sceneTranslation.buildPrompt(
        chunks[chunkIndex],
        chunkContext,
        language,
      );

      const stream = await llmClient.streamChatCompletion(
        {
          model,
          messages,
          temperature: req.body.temperature ?? 0.3,
          top_p: req.body.top_p ?? 0.95,
          max_tokens: req.body.max_tokens || 16384,
        },
        { signal: controller.signal },
      );

      let chunkText = "";
      // Tag-parsing state is per chunk.
      let tempBuffer = "";
      let inThink = false;
      let inAnalysis = false;

      try {
      for await (const chunk of stream) {
        const delta = chunk.choices[0]?.delta || {};

        // This server streams the model's reasoning in its own field
        // (`delta.reasoning_content`), separate from `delta.content`. Forward it so
        // the editor can show the model thinking live; it is never persisted.
        if (delta.reasoning_content && !aborted) {
          res.write(
            `data: ${JSON.stringify({ thinking: delta.reasoning_content })}\n\n`,
          );
        }

        const content = delta.content || "";
        if (!content) continue;

        chunkText += content;

        let toSend = ""; // translation text for this chunk
        // Reasoning text for this chunk: streamed to the UI so the user can watch
        // the model think, but never part of the saved translation.
        let toThink = "";
        for (let i = 0; i < content.length; i++) {
          const char = content[i];
          tempBuffer += char;

          if (tempBuffer.endsWith("<think>")) {
            inThink = true;
            tempBuffer = "";
          } else if (tempBuffer.endsWith("</think>")) {
            inThink = false;
            tempBuffer = "";
          } else if (tempBuffer.endsWith("<analysis>")) {
            inAnalysis = true;
            tempBuffer = "";
          } else if (tempBuffer.endsWith("</analysis>")) {
            inAnalysis = false;
            tempBuffer = "";
          } else {
            while (tempBuffer.length > 0 && !tempBuffer.startsWith("<")) {
              const outputChar = tempBuffer[0];
              tempBuffer = tempBuffer.slice(1);
              if (!inThink && !inAnalysis) {
                toSend += outputChar;
              } else {
                toThink += outputChar;
              }
            }

            if (tempBuffer.startsWith("<")) {
              const maxTagLen = 11;
              const isValidPartialTag = /^[<\\/>a-z]*$/.test(tempBuffer);
              if (tempBuffer.length > maxTagLen || !isValidPartialTag) {
                const outputChar = tempBuffer[0];
                tempBuffer = tempBuffer.slice(1);
                if (!inThink && !inAnalysis) {
                  toSend += outputChar;
                } else {
                  toThink += outputChar;
                }
              }
            }
          }
        }

        if (toSend && !aborted) {
          res.write(`data: ${JSON.stringify({ content: toSend })}\n\n`);
        }
        // Forward the reasoning so the editor can show the model thinking live.
        // It is never persisted — only `content` becomes the translation.
        if (toThink && !aborted) {
          res.write(`data: ${JSON.stringify({ thinking: toThink })}\n\n`);
        }
        if (aborted) break;
      }
    } catch (error) {
      if (isAbortError(error)) {
        // Client went away — stop consuming the upstream stream.
        console.log(`[Streaming Translation] Client aborted scene ${sceneId}`);
        aborted = true;
      } else {
        throw error;
      }
    }

      if (aborted) return res.end();

      if (tempBuffer && !inThink && !inAnalysis) {
        res.write(`data: ${JSON.stringify({ content: tempBuffer })}\n\n`);
      }

      const cleanedChunk = paragraphStructure.restore(
        chunks[chunkIndex],
        sceneTranslation.stripPromptEcho(
          sceneTranslation.stripThinking(chunkText),
          chunks[chunkIndex],
        ),
      );

      // Never carry on with a chunk that produced nothing: the stitched scene would
      // be missing a section while still being marked translated.
      if (!cleanedChunk) {
        console.warn(
          `[Streaming Translation] Scene ${sceneId}: chunk ${chunkIndex + 1}/${chunks.length} returned no translation text — not saving.`,
        );
        finished = true;
        res.write(
          `data: ${JSON.stringify({
            error:
              "The model produced reasoning but no translation text (it may have used the whole token budget thinking). Nothing was saved — try again.",
          })}\n\n`,
        );
        res.end();
        return;
      }

      translatedChunks.push(cleanedChunk);

      // Keep what the client has seen identical to what will be saved.
      if (chunkIndex < chunks.length - 1) {
        res.write(`data: ${JSON.stringify({ content: "\n\n" })}\n\n`);
      }
    }

    if (aborted) return res.end();

    // Process complete text database updates after stream completes successfully
    const cleaned = sceneTranslation.stripThinking(
      translatedChunks.join("\n\n"),
    );

    // A reasoning model can spend the entire generation thinking and emit no
    // translation at all. Saving that would mark the scene "translated" with empty
    // text — the editor then shows nothing while the UI reports success. Refuse it
    // and tell the client why, leaving the scene's stored translation untouched.
    if (!cleaned) {
      console.warn(
        `[Streaming Translation] Scene ${sceneId}: reasoning-only response with no translation text — not saving.`,
      );
      finished = true;
      res.write(
        `data: ${JSON.stringify({
          error:
            "The model produced reasoning but no translation text (it may have used the whole token budget thinking). Nothing was saved — try again.",
        })}\n\n`,
      );
      res.end();
      return;
    }

    const summary = await sceneTranslation.generateContextSummary(cleaned);

    // Same quality gate as the non-streaming path: a prompt echo or a truncated
    // output must not be saved just because it streamed to the client. The client
    // is told why nothing was stored.
    const quality = sceneTranslation._assessTranslationQuality(
      scene.rawText,
      cleaned,
      context,
      language,
      req.body,
    );
    if (!quality.passed) {
      console.warn(
        `[Streaming Translation] Scene ${sceneId}: failed the quality gate (${quality.reason}) — not saving.`,
      );
      finished = true;
      res.write(
        `data: ${JSON.stringify({
          error: `The translation failed validation (${quality.reason}). Nothing was saved — try again.`,
        })}\n\n`,
      );
      res.end();
      return;
    }

    // Re-translating invalidates any previous polish (see translateScene).
    await scene.update({
      translatedText: cleaned,
      status: "translated",
      contextSummary: summary,
      finalText: null,
      polishEdits: [],
    });

    finished = true;
    res.write("data: [DONE]\n\n");
    res.end();
  } catch (error) {
    console.error("[Streaming Translation Error]:", error);
    if (aborted || isAbortError(error)) {
      // Client already gone — nothing left to write
      if (!res.writableEnded) res.end();
      return;
    }
    if (!res.headersSent) {
      res.status(500).json({ success: false, error: error.message });
    } else {
      res.write(`data: ${JSON.stringify({ error: error.message })}\n\n`);
      res.end();
    }
  }
});

// POST /api/scenes/:id/polish - Polish scene
router.post("/:id/polish", async (req, res) => {
  try {
    const result = await scenePolish.polishScene(req.params.id, req.body);
    res.json({ success: true, data: result });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// POST /api/scenes/:id/extract-terms - Identify new terms
router.post("/:id/extract-terms", async (req, res) => {
  try {
    const result = await sceneLexicographer.extractTermsFromScene(
      req.params.id,
      req.body,
    );
    res.json(result);
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// POST /api/scenes/bulk-approve-terms - Create/update glossary terms
router.post("/bulk-approve-terms", async (req, res) => {
  try {
    const {
      terms,
      seriesId,
      language,
      forceConflictResolution = false,
    } = req.body;
    if (!Array.isArray(terms) || !seriesId || !language) {
      return res.status(400).json({
        success: false,
        error: "terms (array), seriesId, and language are required",
      });
    }
    if (terms.length > 500) {
      return res.status(400).json({
        success: false,
        error: "terms array too large (max 500 per request)",
      });
    }

    const termField = language === "ja" ? "termJa" : "termZh";

    const created = [];
    const updated = [];
    const conflicts = [];

    for (const termData of terms) {
      const sourceTerm = termData?.term?.trim();
      if (!sourceTerm) continue;

      const existing = await GlossaryTerm.findOne({
        where: {
          seriesId,
          [termField]: sourceTerm,
        },
      });

      if (!existing) {
        const term = await GlossaryTerm.create({
          seriesId,
          [termField]: sourceTerm,
          termEn: termData.proposedTranslation || sourceTerm,
          type: termData.type || "concept",
          definition: termData.definition || null,
          status: "approved",
          canonicalForm: sourceTerm,
        });
        created.push(term);
        continue;
      }

      const existingEn = normalizeTermText(existing.termEn);
      const proposedEn = normalizeTermText(termData.proposedTranslation);
      const hasConflict =
        existingEn &&
        proposedEn &&
        existingEn !== proposedEn &&
        !forceConflictResolution;

      if (hasConflict) {
        conflicts.push({
          existingId: existing.id,
          term: sourceTerm,
          existingTranslation: existing.termEn,
          proposedTranslation: termData.proposedTranslation,
        });
        continue;
      }

      await existing.update({
        status: "approved",
        termEn: termData.proposedTranslation || existing.termEn,
        definition: termData.definition || existing.definition,
        type: termData.type || existing.type,
      });
      updated.push(existing);
    }

    if (created.length || updated.length) {
      sceneLexicographer.invalidateGlossaryCache(seriesId);
    }

    res.json({
      success: true,
      count: created.length + updated.length,
      createdCount: created.length,
      updatedCount: updated.length,
      conflictCount: conflicts.length,
      conflicts,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// DELETE /api/scenes/chapters/:chapterId - Bulk delete all scenes for a chapter
router.delete("/chapters/:chapterId", async (req, res) => {
  try {
    const deletedCount = await Scene.destroy({
      where: { chapterId: req.params.chapterId },
    });
    res.json({ success: true, deletedCount });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// DELETE /api/scenes/:id
router.delete("/:id", async (req, res) => {
  try {
    const result = await sceneCreation.deleteScene(req.params.id);
    res.json({ success: true, ...result });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;
