// API client for the Novel Translator backend.
// All endpoints target the scene-based API (/api/scenes, /api/series, ...).

import type { Scene, PolishEdit } from "../types/scene";

export type SourceLanguage = "ja" | "zh";

export interface Series {
  id: number;
  title: string;
  genre: string | null;
  description: string | null;
  language: SourceLanguage;
  createdAt: string;
  updatedAt: string;
}

export interface Chapter {
  id: number;
  seriesId: number;
  number: number;
  title: string;
  rawText: string;
  createdAt: string;
  updatedAt: string;
}

export interface GlossaryTerm {
  id: number;
  seriesId: number;
  canonicalForm: string;
  termJa?: string;
  termZh?: string;
  termEn: string;
  type: string;
  definition?: string;
  metadata: Record<string, unknown>;
  status: "pending" | "approved" | "rejected";
  confidence?: number;
  createdAt: string;
  updatedAt: string;
  Appearances?: Array<{
    contextSentence: string;
    confidence: number;
  }>;
}

export type DetailedGlossaryTerm = GlossaryTerm;

export interface GlossaryCandidate {
  term: string;
  type: string;
  proposedTranslation: string;
  confidence: number;
  existingId: number | null;
  context?: string;
  definition?: string;
  frequency?: number;
  matchType?: "new" | "exact" | "fuzzy";
  status?: string;
  appearances: Array<{
    actId: number;
    actLabel: string;
    context: string;
    confidence: number;
  }>;
}

export interface ConflictedTerm extends GlossaryCandidate {
  existingTranslation: string;
  existingStatus: string;
  termEn?: string;
}

export interface ConflictResolution {
  existingId: number;
  term: string;
  resolution: "keep_existing" | "merge" | "create_variant";
  termEn: string;
  variantForm?: string;
  appearances: Array<{
    actId: number;
    context: string;
    confidence: number;
  }>;
}

export interface ConflictResolutionResult {
  processed: number;
  kept: number;
  merged: number;
  created_variants: number;
  failed: string[];
}

export interface Genre {
  id: number;
  name: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AIModel {
  id: number;
  name: string;
  modelId: string;
  provider: "lm-studio" | "openai" | "claude" | "other";
  description: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface TranslationBootstrapResponse {
  chapter: Chapter & { status?: string };
  scenes?: unknown[];
  progress?: {
    total: number;
    translated: number;
    polished: number;
    percent: number | string;
  };
}

interface ApiListResponse<T> {
  success: boolean;
  count: number;
  data: T[];
}

interface ApiItemResponse<T> {
  success: boolean;
  message?: string;
  data: T;
}

interface HealthResponse {
  status: "ok" | "error";
  timestamp: string;
  backend?: {
    status: string;
    port: number;
  };
  services?: {
    lmStudio?: {
      status: "connected" | "disconnected";
      url: string;
      message: string;
    };
  };
}

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || "/api";

function buildUrl(path: string): string {
  return `${API_BASE_URL}${path.startsWith("/") ? path : `/${path}`}`;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  // A FormData body must NOT get a hand-set Content-Type: the browser has to add the
  // multipart boundary itself, and setting the header drops it.
  const isFormData = typeof FormData !== "undefined" && init?.body instanceof FormData;
  const response = await fetch(buildUrl(path), {
    ...init,
    headers: {
      ...(isFormData ? {} : { "Content-Type": "application/json" }),
      ...(init?.headers || {}),
    },
  });

  const body = await response
    .json()
    .catch(() => ({}) as Record<string, unknown>);

  if (!response.ok) {
    const message =
      typeof body.error === "string"
        ? body.error
        : `Request failed with status ${response.status}`;
    throw new Error(message);
  }

  return body as T;
}

/* ------------------------------------------------------------------ */
/* Series & chapters                                                    */
/* ------------------------------------------------------------------ */

export async function listSeries(): Promise<Series[]> {
  const result = await requestJson<ApiListResponse<Series>>("/series");
  return result.data;
}

export async function getSeries(id: number): Promise<Series> {
  const result = await requestJson<ApiItemResponse<Series>>(`/series/${id}`);
  return result.data;
}

export async function createSeries(payload: {
  title: string;
  language: SourceLanguage;
  genre?: string;
  description?: string;
}): Promise<Series> {
  const result = await requestJson<ApiItemResponse<Series>>("/series", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return result.data;
}

export async function updateSeries(
  id: number,
  payload: {
    title?: string;
    language?: SourceLanguage;
    genre?: string;
    description?: string;
  },
): Promise<Series> {
  const result = await requestJson<ApiItemResponse<Series>>(`/series/${id}`, {
    method: "PATCH",
    body: JSON.stringify(payload),
  });
  return result.data;
}

export async function deleteSeries(id: number): Promise<void> {
  await requestJson<ApiItemResponse<void>>(`/series/${id}`, {
    method: "DELETE",
  });
}

export async function listChapters(seriesId: number): Promise<Chapter[]> {
  const result = await requestJson<ApiListResponse<Chapter>>(
    `/chapters?seriesId=${seriesId}`,
  );
  return result.data;
}

export async function createChapter(payload: {
  seriesId: number;
  number: number;
  title?: string;
  rawText: string;
}): Promise<Chapter> {
  const result = await requestJson<ApiItemResponse<Chapter>>("/chapters", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return result.data;
}

export async function deleteChapter(id: number): Promise<void> {
  await requestJson<ApiItemResponse<void>>(`/chapters/${id}`, {
    method: "DELETE",
  });
}

export async function getHealthStatus(): Promise<HealthResponse> {
  return requestJson<HealthResponse>("/health");
}

export async function getTranslationChapter(
  seriesId: number,
  chapterId: number,
): Promise<TranslationBootstrapResponse> {
  const result = await requestJson<ApiItemResponse<TranslationBootstrapResponse>>(
    `/translation/translate/${seriesId}/chapter/${chapterId}`,
  );
  return result.data;
}

/* ------------------------------------------------------------------ */
/* Glossary                                                             */
/* ------------------------------------------------------------------ */

export async function getSeriesGlossaryDetailed(
  seriesId: number,
): Promise<GlossaryTerm[]> {
  const result = await requestJson<GlossaryTerm[]>(
    `/series/${seriesId}/glossary/detailed`,
  );
  return Array.isArray(result) ? result : [];
}

export async function updateGlossaryTerm(
  termId: number,
  payload: {
    termEn?: string;
    type?: string;
    status?: "pending" | "approved" | "rejected";
    definition?: string;
  },
): Promise<GlossaryTerm> {
  const result = await requestJson<ApiItemResponse<GlossaryTerm>>(
    `/glossary-terms/${termId}`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
  );
  return result.data;
}

export async function resolveTermConflicts(
  seriesId: number,
  resolutions: ConflictResolution[],
): Promise<ConflictResolutionResult> {
  const result = await requestJson<ApiItemResponse<ConflictResolutionResult>>(
    `/series/${seriesId}/glossary/resolve-conflicts`,
    {
      method: "POST",
      body: JSON.stringify({ resolutions }),
    },
  );
  return result.data;
}

/* ------------------------------------------------------------------ */
/* Genres & AI models                                                   */
/* ------------------------------------------------------------------ */

export async function listGenres(): Promise<Genre[]> {
  const result = await requestJson<ApiListResponse<Genre>>("/settings/genres");
  return result.data;
}

export async function createGenre(payload: {
  name: string;
  description?: string;
}): Promise<Genre> {
  const result = await requestJson<ApiItemResponse<Genre>>("/settings/genres", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return result.data;
}

export async function updateGenre(
  id: number,
  payload: {
    name?: string;
    description?: string;
  },
): Promise<Genre> {
  const result = await requestJson<ApiItemResponse<Genre>>(
    `/settings/genres/${id}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
  return result.data;
}

export async function deleteGenre(id: number): Promise<void> {
  await requestJson<ApiItemResponse<void>>(`/settings/genres/${id}`, {
    method: "DELETE",
  });
}

export async function listAIModels(): Promise<AIModel[]> {
  const result = await requestJson<ApiListResponse<AIModel>>(
    "/settings/ai-models",
  );
  return result.data;
}

export async function createAIModel(payload: {
  name: string;
  modelId: string;
  provider?: "lm-studio" | "openai" | "claude" | "other";
  description?: string;
  isActive?: boolean;
}): Promise<AIModel> {
  const result = await requestJson<ApiItemResponse<AIModel>>(
    "/settings/ai-models",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
  return result.data;
}

export async function updateAIModel(
  id: number,
  payload: {
    name?: string;
    modelId?: string;
    provider?: "lm-studio" | "openai" | "claude" | "other";
    description?: string;
    isActive?: boolean;
  },
): Promise<AIModel> {
  const result = await requestJson<ApiItemResponse<AIModel>>(
    `/settings/ai-models/${id}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
    },
  );
  return result.data;
}

export async function deleteAIModel(id: number): Promise<void> {
  await requestJson<ApiItemResponse<void>>(`/settings/ai-models/${id}`, {
    method: "DELETE",
  });
}

/* ------------------------------------------------------------------ */
/* Scenes (translation pipeline)                                        */
/* ------------------------------------------------------------------ */

export async function getScenes(chapterId: number): Promise<Scene[]> {
  const result = await requestJson<ApiListResponse<Scene>>(
    `/scenes/chapters/${chapterId}`,
  );
  return result.data;
}

export async function runSceneSegmentation(
  chapterId: number,
  options?: { language?: string; model?: string; force?: boolean },
): Promise<{ success: boolean; scenesCreated: number; data: Scene[] }> {
  return await requestJson<{ success: boolean; scenesCreated: number; data: Scene[] }>(
    `/scenes/chapters/${chapterId}/segment`,
    {
      method: "POST",
      body: JSON.stringify(options || {}),
    },
  );
}

export async function translateScene(
  sceneId: number,
  options?: { model?: string },
): Promise<{ success: boolean; data: { scene: Scene; translation: string } }> {
  return await requestJson<{ success: boolean; data: { scene: Scene; translation: string } }>(
    `/scenes/${sceneId}/translate`,
    {
      method: "POST",
      body: JSON.stringify(options || {}),
    },
  );
}

export async function polishScene(
  sceneId: number,
  options?: { model?: string },
): Promise<{ success: boolean; data: { scene: Scene; edits: PolishEdit[]; finalText: string } }> {
  return await requestJson<{ success: boolean; data: { scene: Scene; edits: PolishEdit[]; finalText: string } }>(
    `/scenes/${sceneId}/polish`,
    {
      method: "POST",
      body: JSON.stringify(options || {}),
    },
  );
}

export async function updateSceneRawText(
  sceneId: number,
  rawText: string,
): Promise<{ success: boolean; split: boolean; data: Scene | Scene[] }> {
  return await requestJson<{ success: boolean; split: boolean; data: Scene | Scene[] }>(
    `/scenes/${sceneId}`,
    {
      method: "PATCH",
      body: JSON.stringify({ rawText }),
    },
  );
}

export async function deleteScene(
  sceneId: number,
): Promise<{ success: boolean; deleted: boolean; renumbered: boolean }> {
  return await requestJson<{ success: boolean; deleted: boolean; renumbered: boolean }>(
    `/scenes/${sceneId}`,
    {
      method: "DELETE",
    },
  );
}

export async function deleteAllScenes(
  chapterId: number,
): Promise<{ success: boolean; deletedCount: number }> {
  return await requestJson<{ success: boolean; deletedCount: number }>(
    `/scenes/chapters/${chapterId}`,
    {
      method: "DELETE",
    },
  );
}

export async function extractSceneTerms(
  sceneId: number,
  options?: { model?: string },
): Promise<{ success: boolean; terms: GlossaryCandidate[]; sceneId: number }> {
  return await requestJson<{ success: boolean; terms: GlossaryCandidate[]; sceneId: number }>(
    `/scenes/${sceneId}/extract-terms`,
    {
      method: "POST",
      body: JSON.stringify(options || {}),
    },
  );
}

export async function bulkApproveTermsToScene(
  seriesId: number,
  language: string,
  terms: Array<{
    term: string;
    type?: string;
    proposedTranslation?: string;
    definition?: string;
    confidence?: number;
  }>,
): Promise<{ success: boolean; count: number }> {
  return await requestJson<{ success: boolean; count: number }>(
    `/scenes/bulk-approve-terms`,
    {
      method: "POST",
      body: JSON.stringify({ seriesId, language, terms }),
    },
  );
}

export async function streamSceneTranslation(
  sceneId: number,
  model: string,
  onChunk: (text: string) => void,
  // Reasoning stream: sent while the model thinks. Display-only — never persisted.
  onThinking?: (text: string) => void,
  // Counted progress: a scene larger than the chunk budget is translated in parts,
  // so the client can show which part is in flight.
  onProgress?: (progress: { chunk: number; total: number }) => void,
): Promise<void> {
  const url = `${API_BASE_URL}/scenes/${sceneId}/translate/stream`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model }),
  });

  if (!response.ok) {
    throw new Error(`Failed to start stream: ${response.statusText}`);
  }

  const reader = response.body?.getReader();
  const decoder = new TextDecoder();

  if (!reader) return;

  let lineBuffer = ""; // Buffer incomplete lines across reads

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      lineBuffer += decoder.decode(value, { stream: true });
      const lines = lineBuffer.split("\n");

      // Keep the last element — it may be an incomplete line
      lineBuffer = lines.pop() || "";

      for (const line of lines) {
        if (line.startsWith("data: ")) {
          const dataStr = line.slice(6).trim();
          if (dataStr === "[DONE]") continue;

          try {
            const data = JSON.parse(dataStr);
            if (data.error) {
              throw new Error(data.error);
            }
            if (data.content) {
              onChunk(data.content);
            }
            if (data.thinking) {
              onThinking?.(data.thinking);
            }
            if (data.progress) {
              onProgress?.(data.progress);
            }
          } catch (e) {
            // Only swallow JSON parse errors (partial chunks)
            // Re-throw actual application errors
            if (!(e instanceof SyntaxError)) {
              throw e;
            }
          }
        }
      }
    }

    // Process any remaining buffered data
    if (lineBuffer.startsWith("data: ")) {
      const dataStr = lineBuffer.slice(6).trim();
      if (dataStr && dataStr !== "[DONE]") {
        try {
          const data = JSON.parse(dataStr);
          if (data.error) throw new Error(data.error);
          if (data.content) onChunk(data.content);
          if (data.thinking) onThinking?.(data.thinking);
          if (data.progress) onProgress?.(data.progress);
        } catch (e) {
          if (!(e instanceof SyntaxError)) throw e;
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/* ------------------------------------------------------------------ */
/* OCR import (PDF / images -> text)                                    */
/* ------------------------------------------------------------------ */

export interface ImportEngine {
  ready: boolean;
  python: string;
  hint: string | null;
}

export interface ImportFileStatus {
  name: string;
  size: number;
  pages: number;
}

export interface ImportStatus {
  jobId: string;
  state: "running" | "done" | "failed" | "cancelled";
  files: ImportFileStatus[];
  pages: { done: number; total: number; current: number };
  pageMs: number | null;
  etaSeconds: number;
  errors: string[];
}

export interface ImportPageInfo {
  page: number;
  file: number;
  sourcePage: number;
  chars: number;
  conf: number | null;
  flags: string[];
  /** Recognised text of this page — used to split a chapter at a page boundary. */
  text: string;
}

export interface ImportChapterProposal {
  title: string;
  startPage: number;
  endPage: number;
  chars: number;
  text: string;
  warnings: string[];
  file?: number;
}

export interface ImportPreview {
  jobId: string;
  state: string;
  language: SourceLanguage;
  pages: ImportPageInfo[];
  chapters: ImportChapterProposal[];
  engine: ImportEngine;
}

export async function getImportEngine(): Promise<ImportEngine> {
  const result = await requestJson<ApiItemResponse<ImportEngine>>("/import/engine");
  return result.data;
}

/** Multipart upload. `requestJson` leaves Content-Type alone for a FormData body. */
export async function uploadImportFiles(
  seriesId: number,
  files: File[],
): Promise<ImportStatus> {
  const form = new FormData();
  form.append("seriesId", String(seriesId));
  for (const file of files) form.append("files", file, file.name);
  const result = await requestJson<ApiItemResponse<ImportStatus>>("/import/upload", {
    method: "POST",
    body: form,
  });
  return result.data;
}

export async function getImportStatus(jobId: string): Promise<ImportStatus> {
  const result = await requestJson<ApiItemResponse<ImportStatus>>(
    `/import/${jobId}/status`,
  );
  return result.data;
}

export async function getImportPreview(jobId: string): Promise<ImportPreview> {
  const result = await requestJson<ApiItemResponse<ImportPreview>>(
    `/import/${jobId}/preview`,
  );
  return result.data;
}

export async function commitImport(
  jobId: string,
  chapters: Array<Pick<ImportChapterProposal, "title" | "startPage" | "endPage" | "text">>,
): Promise<Array<{ id: number; number: number; title: string; chars: number }>> {
  const result = await requestJson<
    ApiItemResponse<{ created: Array<{ id: number; number: number; title: string; chars: number }> }>
  >(`/import/${jobId}/commit`, {
    method: "POST",
    body: JSON.stringify({ chapters }),
  });
  return result.data.created;
}

export async function cancelImport(jobId: string): Promise<void> {
  await requestJson<ApiItemResponse<void>>(`/import/${jobId}`, { method: "DELETE" });
}
