"use strict";

/**
 * Audit follow-up: drop dead schema left over after the analyze-pass removal.
 *
 * 1. Chapters.status — an ENUM nothing ever wrote and nothing ever read. Only
 *    Scenes.status is maintained by the passes, and the UI derives the chapter
 *    chip ("7/7 translated") from its scenes. The column therefore sat at
 *    'pending' on a fully translated chapter, which is worse than no column.
 * 2. Five orphan ENUM types left behind when the legacy tables (Acts,
 *    ActDependencies, Polishes, Analysis) were pruned: Postgres does not drop a
 *    type with its table. Verified unused: 0 columns reference them.
 *
 * Not touched: enum_Scenes_status still carries 'analyzed' — Postgres cannot
 * remove an enum value without recreating the type, and no row uses it.
 */
const ORPHAN_ENUMS = [
  "enum_ActDependencies_dependencyType",
  "enum_Acts_segmentSource",
  "enum_Acts_status",
  "enum_Analysis_scope",
  "enum_Polishes_scope",
];

module.exports = {
  up: async (queryInterface, Sequelize) => {
    const tables = await queryInterface.showAllTables();

    if (tables.includes("Chapters")) {
      await queryInterface.removeColumn("Chapters", "status");
      // removeColumn leaves the type behind; drop it explicitly.
      await queryInterface.sequelize.query(
        'DROP TYPE IF EXISTS "enum_Chapters_status" CASCADE;',
      );
    }

    for (const type of ORPHAN_ENUMS) {
      // Only drop types that are genuinely unreferenced (idempotent + safe).
      const [rows] = await queryInterface.sequelize.query(
        `SELECT count(*)::int AS used
           FROM pg_attribute a
           JOIN pg_type t ON t.oid = a.atttypid
          WHERE t.typname = :name AND a.attnum > 0 AND NOT a.attisdropped`,
        { replacements: { name: type } },
      );
      if (rows[0].used === 0) {
        await queryInterface.sequelize.query(`DROP TYPE IF EXISTS "${type}";`);
      }
    }
  },

  down: async (queryInterface, Sequelize) => {
    const tables = await queryInterface.showAllTables();
    if (tables.includes("Chapters")) {
      await queryInterface.addColumn("Chapters", "status", {
        type: Sequelize.ENUM("pending", "processing", "ready", "complete"),
        defaultValue: "pending",
      });
    }
    // The orphan enum types cannot be meaningfully restored (nothing used them).
  },
};
