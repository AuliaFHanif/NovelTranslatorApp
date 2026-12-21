"use strict";

/**
 * Drop two more columns that no code path uses any more.
 *
 * Chapters.finalText — an assembled chapter result from an earlier design (the
 * "acts"/"polishes" era). Nothing writes it now: the only reader was the deleted
 * ViewResult page and the SeriesDetail chip, and the only writer was a manual
 * PATCH no UI called. With the page gone it is settable but never read.
 *
 * AIModels.purpose — read by no service and never shown or edited in Settings;
 * the model picked for a pass comes from isActive, not from purpose. Its ENUM
 * also carried 'analysis', a pass that no longer exists.
 */
module.exports = {
  up: async (queryInterface) => {
    const tables = await queryInterface.showAllTables();

    if (tables.includes("Chapters")) {
      await queryInterface.removeColumn("Chapters", "finalText");
    }

    if (tables.includes("AIModels")) {
      await queryInterface.removeColumn("AIModels", "purpose");
      await queryInterface.sequelize.query(
        'DROP TYPE IF EXISTS "enum_AIModels_purpose" CASCADE;',
      );
    }
  },

  down: async (queryInterface, Sequelize) => {
    const tables = await queryInterface.showAllTables();

    if (tables.includes("Chapters")) {
      await queryInterface.addColumn("Chapters", "finalText", {
        type: Sequelize.TEXT,
        allowNull: true,
      });
    }

    if (tables.includes("AIModels")) {
      await queryInterface.addColumn("AIModels", "purpose", {
        type: Sequelize.ENUM("segmentation", "translation", "analysis", "polish"),
        allowNull: true,
      });
    }
  },
};
