const express = require("express");
const router = express.Router();
const { Series, GlossaryTerm, TermAppearance } = require("../models");
const sceneLexicographer = require("../services/sceneLexicographerService");

/**
 * Record term appearances for a resolved conflict.
 * Only scene-era entries (with a numeric sceneId) can be persisted — legacy
 * actId-only entries have no Scenes row to reference and are skipped.
 */
async function recordResolvedAppearances(termId, appearances) {
  if (!Array.isArray(appearances) || appearances.length === 0) return;
  for (const app of appearances) {
    const sceneId = app?.sceneId;
    if (!Number.isInteger(sceneId)) continue;
    await TermAppearance.upsert({
      termId,
      sceneId,
      contextSnippet:
        typeof app.context === "string" ? app.context.slice(0, 500) : null,
      confidence: Number.isFinite(app.confidence) ? app.confidence : 0.5,
      frequency: 1,
    });
  }
}

/**
 * GET /api/series
 * List all series
 */
router.get("/", async (req, res) => {
  try {
    const series = await Series.findAll({
      attributes: [
        "id",
        "title",
        "genre",
        "description",
        "language",
        "createdAt",
        "updatedAt",
      ],
      order: [["createdAt", "DESC"]],
    });

    res.status(200).json({
      success: true,
      count: series.length,
      data: series,
    });
  } catch (error) {
    console.error("GET /api/series - Error:", error.message);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/series
 * Create new series
 * Body: { title, language, genre?, description? }
 */
router.post("/", async (req, res) => {
  try {
    const { title, language, genre, description } = req.body;

    // Validation
    if (!title || !language) {
      return res.status(400).json({
        error: "Missing required fields: title, language",
      });
    }

    if (!["ja", "zh"].includes(language)) {
      return res.status(400).json({
        error: 'Invalid language. Must be "ja" (Japanese) or "zh" (Chinese)',
      });
    }

    const series = await Series.create({
      title,
      language,
      genre,
      description,
    });

    res.status(201).json({
      success: true,
      message: "Series created",
      data: series,
    });
  } catch (error) {
    console.error("POST /api/series - Error:", error.message);

    if (error.name === "SequelizeValidationError") {
      return res.status(400).json({
        error: "Validation error",
        details: error.errors.map((e) => ({
          field: e.path,
          message: e.message,
        })),
      });
    }

    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/series/:id
 * Get series details with chapters
 */
router.get("/:id", async (req, res) => {
  try {
    const { id } = req.params;

    const series = await Series.findByPk(id, {
      include: ["Chapters"],
    });

    if (!series) {
      return res.status(404).json({ error: `Series ${id} not found` });
    }

    res.status(200).json({
      success: true,
      data: series,
    });
  } catch (error) {
    console.error("GET /api/series/:id - Error:", error.message);
    res.status(500).json({ error: error.message });
  }
});

/**
 * PATCH /api/series/:id
 * Update series metadata
 */
router.patch("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { title, genre, description, language } = req.body;

    const series = await Series.findByPk(id);
    if (!series) {
      return res.status(404).json({ error: `Series ${id} not found` });
    }

    if (title !== undefined) series.title = title;
    if (genre !== undefined) series.genre = genre;
    if (description !== undefined) series.description = description;
    if (language !== undefined) {
      if (!["ja", "zh"].includes(language)) {
        return res.status(400).json({ error: "Invalid language value" });
      }
      series.language = language;
    }

    await series.save();

    res.status(200).json({
      success: true,
      message: "Series updated",
      data: series,
    });
  } catch (error) {
    console.error("PATCH /api/series/:id - Error:", error.message);
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /api/series/:id/glossary/detailed
 * Get all glossary terms for a series
 */
router.get("/:id/glossary/detailed", async (req, res) => {
  try {
    const { id } = req.params;

    const series = await Series.findByPk(id);
    if (!series) {
      return res.status(404).json({ error: `Series ${id} not found` });
    }

    const terms = await GlossaryTerm.findAll({
      where: { seriesId: id },
      order: [["createdAt", "DESC"]],
    });

    res.status(200).json(terms);
  } catch (error) {
    console.error(
      "GET /api/series/:id/glossary/detailed - Error:",
      error.message,
    );
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /api/series/:seriesId/glossary/resolve-conflicts
 * Resolve glossary translation conflicts flagged during term extraction.
 * Body: { resolutions: [{ existingId, term, resolution: "keep_existing"|"merge"|"create_variant", termEn?, variantForm?, appearances? }] }
 */
router.post("/:seriesId/glossary/resolve-conflicts", async (req, res) => {
  try {
    const seriesId = Number(req.params.seriesId);
    const { resolutions } = req.body;

    if (!Number.isInteger(seriesId) || seriesId < 1) {
      return res.status(400).json({ error: "Invalid seriesId" });
    }

    const series = await Series.findByPk(seriesId);
    if (!series) {
      return res.status(404).json({ error: "Series not found" });
    }

    if (!Array.isArray(resolutions) || resolutions.length === 0) {
      return res.status(400).json({ error: "Resolutions array is required" });
    }
    if (resolutions.length > 100) {
      return res.status(400).json({
        error: "Resolutions array too large (max 100 per request)",
      });
    }

    const termField = series.language === "ja" ? "termJa" : "termZh";
    const result = {
      processed: 0,
      kept: 0,
      merged: 0,
      created_variants: 0,
      failed: [],
    };

    for (const resolution of resolutions) {
      result.processed++;
      try {
        const {
          existingId,
          term,
          resolution: choice,
          termEn,
          variantForm,
          appearances,
        } = resolution;

        const existingTerm = await GlossaryTerm.findByPk(existingId);
        if (!existingTerm) {
          result.failed.push(`Existing term with ID ${existingId} not found`);
          continue;
        }
        if (existingTerm.seriesId !== seriesId) {
          result.failed.push(
            `Existing term ${existingId} does not belong to series ${seriesId}`,
          );
          continue;
        }

        if (choice === "keep_existing") {
          // Keep existing translation, discard the new candidate
          await recordResolvedAppearances(existingTerm.id, appearances);
          result.kept++;
        } else if (choice === "merge") {
          // Update existing term with the new translation
          await existingTerm.update({
            termEn: termEn || existingTerm.termEn,
            status: existingTerm.status, // Keep existing status
          });
          await recordResolvedAppearances(existingTerm.id, appearances);
          result.merged++;
        } else if (choice === "create_variant") {
          if (variantForm) {
            // Add as an alternate form of the existing term
            await existingTerm.addVariant(variantForm);
          } else {
            // Create as a new term linked to the existing one
            const newVariantTerm = await GlossaryTerm.create({
              seriesId,
              canonicalForm: term,
              [termField]: term,
              termEn: termEn || existingTerm.termEn,
              type: existingTerm.type,
              definition: existingTerm.definition,
              metadata: {
                variants: [],
                linkedTermId: existingTerm.id,
                relationshipType: "variant",
              },
              status: "pending",
            });

            const existingMetadata = existingTerm.metadata || {};
            await existingTerm.update({
              metadata: {
                ...existingMetadata,
                variantIds: [
                  ...(existingMetadata.variantIds || []),
                  newVariantTerm.id,
                ],
              },
            });
          }
          result.created_variants++;
        } else {
          result.failed.push(
            `Unknown resolution "${choice}" for term "${term}"`,
          );
        }
      } catch (err) {
        result.failed.push(
          `Failed to resolve "${resolution?.term}": ${err.message}`,
        );
      }
    }

    sceneLexicographer.invalidateGlossaryCache(seriesId);
    res.json({ success: true, data: result });
  } catch (error) {
    console.error(
      "POST /api/series/:seriesId/glossary/resolve-conflicts - Error:",
      error.message,
    );
    res.status(500).json({ error: error.message });
  }
});

/**
 * DELETE /api/series/:id
 * Delete series (cascades to chapters, acts, glossary entries)
 */
router.delete("/:id", async (req, res) => {
  try {
    const { id } = req.params;

    const series = await Series.findByPk(id);
    if (!series) {
      return res.status(404).json({ error: `Series ${id} not found` });
    }

    await series.destroy();

    res.status(200).json({
      success: true,
      message: `Series ${id} deleted with all associated data`,
    });
  } catch (error) {
    console.error("DELETE /api/series/:id - Error:", error.message);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
