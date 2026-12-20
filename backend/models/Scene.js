'use strict';
const { Model } = require('sequelize');

module.exports = (sequelize, DataTypes) => {
  class Scene extends Model {
    static associate(models) {
      Scene.belongsTo(models.Chapter, {
        foreignKey: 'chapterId',
        as: 'Chapter'
      });
      
      // Scene-level glossary appearances
      Scene.hasMany(models.TermAppearance, {
        foreignKey: 'sceneId',
        as: 'Appearances',
        onDelete: 'CASCADE'
      });

      // Dependencies
      Scene.belongsToMany(models.Scene, {
        through: models.SceneDependency,
        as: 'Dependencies',
        foreignKey: 'dependsOnSceneId',
        otherKey: 'sceneId'
      });
      
      Scene.belongsToMany(models.Scene, {
        through: models.SceneDependency,
        as: 'Dependents',
        foreignKey: 'sceneId',
        otherKey: 'dependsOnSceneId'
      });
    }
  }

  Scene.init({
    chapterId: {
      type: DataTypes.INTEGER,
      allowNull: false
    },
    sequence: {
      type: DataTypes.INTEGER,
      allowNull: false,
      validate: { min: 1 }
    },
    sceneType: DataTypes.ENUM('dialogue', 'action', 'transition', 'exposition', 'climax'),
    rawText: {
      type: DataTypes.TEXT,
      allowNull: false
    },
    translatedText: DataTypes.TEXT,
    finalText: DataTypes.TEXT,
    tokenCount: DataTypes.INTEGER,
    charCount: DataTypes.INTEGER,
    wordCount: DataTypes.INTEGER,
    status: {
      type: DataTypes.ENUM('pending', 'segmented', 'analyzed', 'translated', 'polished', 'complete'),
      defaultValue: 'pending'
    },
    polishEdits: {
      type: DataTypes.JSONB,
      defaultValue: []
    },
    contextSummary: DataTypes.TEXT,
    glossaryTermIds: {
      type: DataTypes.ARRAY(DataTypes.INTEGER),
      defaultValue: []
    }
  }, {
    sequelize,
    modelName: 'Scene',
    tableName: 'Scenes',
    timestamps: true,
    indexes: [
      { unique: true, fields: ['chapterId', 'sequence'] },
      { fields: ['chapterId', 'status'] }
    ]
  });

  return Scene;
};
