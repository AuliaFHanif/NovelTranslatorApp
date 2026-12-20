/**
 * JSON schemas for OpenAI/LM Studio structured output
 * Split into Term Extraction and Narrative Analysis passes
 * Restored from the development branch of the NovelTranslatorApp repo.
 */

// --- TERM EXTRACTION PASS --- (Unified Pass)
const unifiedTermExtractionSchema = {
  type: "json_schema",
  json_schema: {
    name: "unified_term_extraction",
    strict: true,
    schema: {
      type: "object",
      properties: {
        extractedTerms: {
          type: "array",
          items: {
            type: "object",
            properties: {
              term: { type: "string" },
              type: {
                enum: [
                  "character",
                  "location",
                  "organization",
                  "item",
                  "concept",
                  "technique",
                ],
              },
              context: { type: "string" },
              definition: { type: "string" },
              proposedTranslation: { type: "string" },
              confidence: { type: "number", minimum: 0, maximum: 1 },
            },
            required: [
              "term",
              "type",
              "context",
              "definition",
              "proposedTranslation",
              "confidence",
            ],
          },
        },
      },
      required: ["extractedTerms"],
    },
  },
};

module.exports = {
  terms: {
    unified: unifiedTermExtractionSchema,
  },
};
