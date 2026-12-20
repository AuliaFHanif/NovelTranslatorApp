"use strict";

/**
 * Drop the per-scene narrative analysis column.
 *
 * Why: a 4-scene A/B (analysis summary injected vs not, temperature 0) showed the
 * analysis summary has no measurable effect on the translation — glossary coverage
 * identical to three decimals, identical layout, all gates PASS — while the analyze
 * pass costs ~140-170 s per scene. Two follow-up experiments (a hand-written
 * prescriptive style brief, and a "voice anchor" excerpt of the existing English
 * translation) also failed to replicate a gain, so neither replaced it: the pass is
 * removed outright and the translation prompt no longer injects a scene summary.
 */
module.exports = {
  up: async (queryInterface) => {
    const tables = await queryInterface.showAllTables();
    if (tables.includes("Scenes")) {
      // analysis is JSONB and nullable; dropping it discards the stored analyses.
      await queryInterface.removeColumn("Scenes", "analysis");
    }
  },

  down: async (queryInterface, Sequelize) => {
    const tables = await queryInterface.showAllTables();
    if (tables.includes("Scenes")) {
      await queryInterface.addColumn("Scenes", "analysis", {
        type: Sequelize.JSONB,
        allowNull: true,
      });
    }
  },
};
