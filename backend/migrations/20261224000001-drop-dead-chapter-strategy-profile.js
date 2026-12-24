"use strict";

/**
 * Drop Chapters.strategyProfile.
 *
 * It has been in the table since the schema was consolidated and nothing ever read or wrote
 * it: no service, no route, no prompt, no UI. It is not a strategy the app chooses — the
 * prompt's house style lives in backend/config/houseStyle.js and is applied to every scene.
 */

module.exports = {
  async up(queryInterface, Sequelize) {
    const table = await queryInterface.describeTable("Chapters");
    if (!table.strategyProfile) return; // already gone
    await queryInterface.removeColumn("Chapters", "strategyProfile");
  },

  async down(queryInterface, Sequelize) {
    const table = await queryInterface.describeTable("Chapters");
    if (table.strategyProfile) return;
    await queryInterface.addColumn("Chapters", "strategyProfile", {
      type: Sequelize.JSONB,
      allowNull: true,
    });
  },
};
