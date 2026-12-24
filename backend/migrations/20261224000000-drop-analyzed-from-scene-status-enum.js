"use strict";

/**
 * Drop the dead 'analyzed' value from enum_Scenes_status.
 *
 * The analyze pass was deleted earlier (its route, service, column and UI are gone), but
 * Postgres cannot remove a value from an ENUM: the label survived in the type, in the
 * Sequelize model and in the PATCH allowlist, so `status: "analyzed"` was still accepted
 * by the API even though nothing has written it since. The only way to drop an enum value
 * is to build a new type, move the column onto it and drop the old one.
 *
 * Rows are unaffected: the two statuses in use are 'translated' and 'polished'.
 */

const OLD_VALUES = "'pending', 'segmented', 'analyzed', 'translated', 'polished', 'complete'";
const NEW_VALUES = "'pending', 'segmented', 'translated', 'polished', 'complete'";

module.exports = {
  async up(queryInterface) {
    const query = (sql) => queryInterface.sequelize.query(sql);

    // Any other column on this type would be left dangling by the DROP TYPE below.
    const [users] = await query(`
      SELECT table_name, column_name
      FROM information_schema.columns
      WHERE udt_name = 'enum_Scenes_status'
    `);
    const strays = users.filter(
      (row) => !(row.table_name === "Scenes" && row.column_name === "status"),
    );
    if (strays.length) {
      throw new Error(
        `enum_Scenes_status is also used by ${strays
          .map((r) => `${r.table_name}.${r.column_name}`)
          .join(", ")} — migrate it deliberately, not with this one`,
      );
    }

    await query(`CREATE TYPE "enum_Scenes_status_new" AS ENUM (${NEW_VALUES})`);
    await query(`
      ALTER TABLE "Scenes"
        ALTER COLUMN "status" DROP DEFAULT,
        ALTER COLUMN "status" TYPE "enum_Scenes_status_new"
          USING ("status"::text::"enum_Scenes_status_new"),
        ALTER COLUMN "status" SET DEFAULT 'pending'
    `);
    await query(`DROP TYPE "enum_Scenes_status"`);
    await query(`ALTER TYPE "enum_Scenes_status_new" RENAME TO "enum_Scenes_status"`);
  },

  async down(queryInterface) {
    const query = (sql) => queryInterface.sequelize.query(sql);
    await query(`CREATE TYPE "enum_Scenes_status_old" AS ENUM (${OLD_VALUES})`);
    await query(`
      ALTER TABLE "Scenes"
        ALTER COLUMN "status" DROP DEFAULT,
        ALTER COLUMN "status" TYPE "enum_Scenes_status_old"
          USING ("status"::text::"enum_Scenes_status_old"),
        ALTER COLUMN "status" SET DEFAULT 'pending'
    `);
    await query(`DROP TYPE "enum_Scenes_status"`);
    await query(`ALTER TYPE "enum_Scenes_status_old" RENAME TO "enum_Scenes_status"`);
  },
};
