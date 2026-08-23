const express = require("express");
const router = express.Router();
const { GlossaryTerm } = require("../models");
const sceneLexicographer = require("../services/sceneLexicographerService");

const VALID_STATUSES = ["pending", "approved", "rejected"];
const VALID_TYPES = [
  "character",
  "organization",
  "location",
  "item",
  "concept",
  "technique",
];

/**
 * PUT /api/glossary-terms/:id
 * Update a glossary term
 */
router.put("/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const { termEn, type, status, definition } = req.body;

    // Validate ENUM values up front — Postgres enum violations would 500 otherwise
    if (status !== undefined && !VALID_STATUSES.includes(status)) {
      return res.status(400).json({
        error: `Invalid status. Must be one of: ${VALID_STATUSES.join(", ")}`,
      });
    }
    if (type !== undefined && !VALID_TYPES.includes(type)) {
      return res.status(400).json({
        error: `Invalid type. Must be one of: ${VALID_TYPES.join(", ")}`,
      });
    }

    const term = await GlossaryTerm.findByPk(id);
    if (!term) {
      return res.status(404).json({ error: `Glossary term ${id} not found` });
    }

    // 'rejected' is a real term status — soft-reject only. Deleting the row
    // here would cascade TermAppearances and permanently lose the term's
    // translation/definition history.

    // Update fields if provided
    if (termEn !== undefined) term.termEn = termEn;
    if (type !== undefined) term.type = type;
    if (status !== undefined) term.status = status;
    if (definition !== undefined) term.definition = definition;

    if (status === "approved") {
      term.approvedAt = new Date();
      // You can optionally track who approved it if you have user info
      // term.approvedBy = req.user?.id;
    }

    await term.save();
    sceneLexicographer.invalidateGlossaryCache(term.seriesId);

    res.status(200).json({
      success: true,
      message: "Glossary term updated",
      data: term,
    });
  } catch (error) {
    console.error("PUT /api/glossary-terms/:id - Error:", error.message);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;
