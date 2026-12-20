// types/scene.ts
export interface Scene {
  id: number;
  chapterId: number;
  sequence: number;
  sceneType: 'dialogue' | 'action' | 'transition' | 'exposition' | 'climax';
  rawText: string;
  translatedText?: string;
  finalText?: string;
  status: 'pending' | 'segmented' | 'analyzed' | 'translated' | 'polished' | 'complete';
  polishEdits?: PolishEdit[];
  contextSummary?: string;
  tokenCount: number;
  wordCount: number;
}

export interface PolishEdit {
  original: string;
  replacement: string;
  reason: string;
  applied: boolean;
}

export interface Chapter {
  id: number;
  seriesId: number;
  number: number;
  title?: string;
  rawText: string;
  finalText?: string;
  status: string;
  Scenes?: Scene[];
  Series?: {
    id: number;
    title: string;
    language: string;
  };
}
