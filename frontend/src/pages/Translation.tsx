import { useEffect, useMemo, useState, useCallback, useRef } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Button } from "../components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog";
import {
  getHealthStatus,
  getTranslationChapter,
  listAIModels,
  API_BASE_URL,
  // New Scene API
  getScenes,
  runSceneSegmentation,
  translateScene,
  polishScene,
  updateSceneRawText,
  deleteScene,
  deleteAllScenes,
  extractSceneTerms,
  // Real-time translation stream helper
  streamSceneTranslation,
  type AIModel,
  type GlossaryCandidate,
} from "../lib/api";
import type { Scene, Chapter } from "../types/scene";
import {
  showError,
  showInfo,
  showSuccess,
  showConfirm,
} from "../lib/notifications";
import { Badge } from "../components/ui/badge";
import { GlossaryApprovalDialog } from "../components/GlossaryApprovalDialog";
import { PolishSelectionPanel } from "../components/PolishSelectionPanel";
import { Document, Packer, Paragraph, TextRun, HeadingLevel } from "docx";
import { saveAs } from "file-saver";

export function Translation() {
  const [searchParams] = useSearchParams();
  const [chapter, setChapter] = useState<Chapter | null>(null);
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [selectedSceneId, setSelectedSceneId] = useState<number | null>(null);
  const [editableTranslation, setEditableTranslation] = useState("");
  const [isLoadingChapter, setIsLoadingChapter] = useState(true);
  const [isRunningPass, setIsRunningPass] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [modelName, setModelName] = useState("local-model");
  const [aiModels, setAiModels] = useState<AIModel[]>([]);
  const [isLoadingModels, setIsLoadingModels] = useState(true);
  const [apiStatus, setApiStatus] = useState<
    "idle" | "testing" | "ok" | "error"
  >("idle");

  const [isEditingScene, setIsEditingScene] = useState(false);
  const [editSceneText, setEditSceneText] = useState("");
  const [isSceneSaving, setIsSceneSaving] = useState(false);

  const [isExtractingTerms, setIsExtractingTerms] = useState(false);
  const [extractedTerms, setExtractedTerms] = useState<GlossaryCandidate[]>([]);
  const [isGlossaryDialogOpen, setIsGlossaryDialogOpen] = useState(false);
  const [failedExtractionScenes, setFailedExtractionScenes] = useState<
    Set<number>
  >(new Set());
  const [polishPanelVisible, setPolishPanelVisible] = useState(true);

  // Streaming translation: the model's reasoning is forwarded on its own channel so
  // it can be watched live without polluting the translation editor.
  const [isTranslating, setIsTranslating] = useState(false);
  const [thinkingText, setThinkingText] = useState("");
  const [showThinking, setShowThinking] = useState(true);
  // Large scenes are translated in sequential parts; this is the part in flight.
  const [translationProgress, setTranslationProgress] = useState<{
    chunk: number;
    total: number;
  } | null>(null);
  // Per-scene progress for the whole-chapter passes. They run scene by scene with no
  // other feedback, and a chunked scene can take ~10 minutes on its own.
  const [passProgress, setPassProgress] = useState<{
    pass: number;
    current: number;
    total: number;
  } | null>(null);
  const thinkingRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (thinkingRef.current) {
      thinkingRef.current.scrollTop = thinkingRef.current.scrollHeight;
    }
  }, [thinkingText]);

  const seriesId = Number(searchParams.get("seriesId") || "0");
  const chapterId = Number(searchParams.get("chapterId") || "0");

  const selectedScene = useMemo(() => {
    return scenes.find((s) => s.id === selectedSceneId) || null;
  }, [scenes, selectedSceneId]);

  const progress = useMemo(
    () => ({
      total: scenes.length,
      segmented: scenes.length > 0,
      translated: scenes.filter(
        (s) =>
          s.status === "translated" ||
          s.status === "polished" ||
          s.status === "complete",
      ).length,
      polished: scenes.filter(
        (s) => s.status === "polished" || s.status === "complete",
      ).length,
    }),
    [scenes],
  );

  const isLmStudioOnline = apiStatus === "ok";

  useEffect(() => {
    async function loadModels() {
      try {
        setIsLoadingModels(true);
        const data = await listAIModels();
        setAiModels(data);
        if (data.length > 0) {
          setModelName(data[0].modelId);
        }
      } catch (error) {
        console.error("Failed to load AI models:", error);
        setAiModels([]);
      } finally {
        setIsLoadingModels(false);
      }
    }
    void loadModels();
  }, []);

  useEffect(() => {
    void loadTranslationChapter();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seriesId, chapterId]);

  useEffect(() => {
    void runConnectionTest(true);
  }, [seriesId, chapterId]);

  useEffect(() => {
    setEditableTranslation(
      selectedScene?.finalText || selectedScene?.translatedText || "",
    );
  }, [selectedScene]);

  async function loadTranslationChapter() {
    if (
      !Number.isInteger(seriesId) ||
      seriesId < 1 ||
      !Number.isInteger(chapterId) ||
      chapterId < 1
    ) {
      await showError(
        "No Chapter Selected",
        "Please select a chapter from your library to begin translation.",
      );
      return;
    }

    try {
      setIsLoadingChapter(true);
      const response = await getTranslationChapter(seriesId, chapterId);

      if (!response) {
        throw new Error("No response from server");
      }

      setChapter(response.chapter as unknown as Chapter);

      const scenesData = await getScenes(chapterId);
      setScenes(scenesData);

      setSelectedSceneId((current) => {
        if (!current) {
          return scenesData[0]?.id ?? null;
        }

        const stillExists = scenesData.some((s) => s.id === current);
        return stillExists ? current : (scenesData[0]?.id ?? null);
      });
    } catch (error) {
      await showError(
        "Failed to Load Chapter",
        error instanceof Error
          ? error.message
          : "An unexpected error occurred. Please try again.",
      );
    } finally {
      setIsLoadingChapter(false);
    }
  }

  const handleApplyPolishEdits = useCallback(
    async (appliedEdits: import("../types/scene").PolishEdit[]) => {
      if (!selectedScene) return;

      let computedText = selectedScene.translatedText || "";
      for (const edit of appliedEdits) {
        if (edit.applied) {
          computedText = computedText.replaceAll(edit.original, edit.replacement);
        }
      }

      try {
        const response = await fetch(
          `${API_BASE_URL}/scenes/${selectedScene.id}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              translatedText: selectedScene.translatedText,
              finalText: computedText,
              polishEdits: appliedEdits,
              status: "complete",
            }),
          },
        );

        if (!response.ok) {
          const errorData = await response.json().catch(() => ({}));
          throw new Error(errorData.error || `HTTP ${response.status}`);
        }

        await loadTranslationChapter();
        await showSuccess("Polish Applied", `Applied ${appliedEdits.filter((e) => e.applied).length} edits successfully. Scene marked complete.`);
      } catch (error) {
        await showError(
          "Apply Failed",
          error instanceof Error ? error.message : "Unable to apply polish edits.",
        );
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedScene],
  );

  async function handleTranslateScene() {
    if (!selectedScene) {
      await showInfo("No Scene Selected", "Select a scene before translating.");
      return;
    }

    if (!isLmStudioOnline) {
      await showError(
        "Ollama Offline",
        "Cannot translate while Ollama is offline.",
      );
      return;
    }

    try {
      setIsRunningPass(true);
      setIsTranslating(true);
      setThinkingText("");
      setTranslationProgress(null);
      setEditableTranslation(""); // Clear and lock editor for streaming

      let streamedText = "";
      await streamSceneTranslation(
        selectedScene.id,
        modelName,
        (chunk) => {
          streamedText += chunk;
          // Perform clean, inline stripping of thinking and analysis blocks on the fly
          const cleanText = streamedText
            .replace(/<think>[\s\S]*?<\/think>/g, "")
            .replace(/<think>[\s\S]*/g, "")
            .replace(/<analysis>[\s\S]*?<\/analysis>/g, "")
            .replace(/<analysis>[\s\S]*/g, "");
          setEditableTranslation(cleanText);
        },
        // Reasoning arrives on its own channel — show it while the model works.
        (reasoning) => setThinkingText((prev) => prev + reasoning),
        // Large scenes are translated in parts; surface which one is running.
        (progress) => setTranslationProgress(progress),
      );

      await loadTranslationChapter();

      // The backend refuses to store an empty translation, but guard here as well so
      // an empty result can never be reported to the user as success.
      if (!streamedText.trim()) {
        await showError(
          "Nothing Translated",
          "The model returned no translation text, so nothing was saved.",
        );
        return;
      }

      await showSuccess(
        "Translation Completed",
        `Scene ${selectedScene.sequence} has been translated.`,
      );
    } catch (error) {
      await showError(
        "Translation Failed",
        error instanceof Error ? error.message : "Unable to translate scene.",
      );
    } finally {
      setIsRunningPass(false);
      setIsTranslating(false);
    }
  }

  async function handlePolishScene() {
    if (!selectedScene) {
      await showInfo("No Scene Selected", "Select a scene before polishing.");
      return;
    }

    try {
      setIsRunningPass(true);
      await polishScene(selectedScene.id, { model: modelName });
      await loadTranslationChapter();
      await showSuccess(
        "Polish Completed",
        `Scene ${selectedScene.sequence} has been polished.`,
      );
    } catch (error) {
      await showError(
        "Polish Failed",
        error instanceof Error ? error.message : "Unable to polish scene.",
      );
    } finally {
      setIsRunningPass(false);
    }
  }

  function handleEditSceneStart() {
    if (!selectedScene) return;
    setEditSceneText(selectedScene.rawText);
    setIsEditingScene(true);
  }

  async function handleEditSceneSave() {
    if (!selectedScene) return;

    try {
      setIsSceneSaving(true);
      const result = await updateSceneRawText(selectedScene.id, editSceneText);

      if (result.split) {
        await showSuccess(
          "Scene Split",
          `Scene was split into multiple scenes due to size.`,
        );
      } else {
        await showSuccess("Scene Updated", `Scene updated successfully.`);
      }

      await loadTranslationChapter();
      setIsEditingScene(false);
      setEditSceneText("");
    } catch (error) {
      await showError(
        "Update Failed",
        error instanceof Error ? error.message : "Unable to update scene.",
      );
    } finally {
      setIsSceneSaving(false);
    }
  }

  function handleEditSceneCancel() {
    setIsEditingScene(false);
    setEditSceneText("");
  }

  async function handleDeleteScene() {
    if (!selectedScene) return;

    const confirmed = await showConfirm(
      "Delete Scene?",
      `Are you sure you want to delete this scene? Sequential scenes will be renumbered.`,
    );

    if (!confirmed) return;

    try {
      setIsSceneSaving(true);
      await deleteScene(selectedScene.id);

      await showSuccess("Scene Deleted", `Scene has been deleted.`);

      await loadTranslationChapter();
      setSelectedSceneId(null);
    } catch (error) {
      await showError(
        "Deletion Failed",
        error instanceof Error ? error.message : "Unable to delete scene.",
      );
    } finally {
      setIsSceneSaving(false);
    }
  }

  async function handleDeleteAllScenes() {
    if (!chapter) return;

    const confirmed = await showConfirm(
      "Delete ALL Scenes?",
      `This will permanently remove all ${scenes.length} scenes and their translations for this chapter. This cannot be undone.`,
    );

    if (!confirmed) return;

    try {
      setIsSceneSaving(true);
      await deleteAllScenes(chapter.id);
      await showSuccess(
        "All Scenes Deleted",
        `Chapter reset to pending status.`,
      );
      await loadTranslationChapter();
      setSelectedSceneId(null);
    } catch (error) {
      await showError(
        "Deletion Failed",
        error instanceof Error ? error.message : "Unable to delete scenes.",
      );
    } finally {
      setIsSceneSaving(false);
    }
  }

  async function handleRunChapterPass(pass: 1 | 2 | 3 | 4) {
    if (!chapter) return;

    if (!isLmStudioOnline) {
      await showError(
        "Ollama Offline",
        `Cannot run pass ${pass} while Ollama is offline.`,
      );
      return;
    }

    try {
      setIsRunningPass(true);

      // Pass 1: Segmentation
      if (pass === 1) {
        if (scenes.length > 0) {
          const confirmed = await showConfirm(
            "Re-segment Chapter?",
            "Scenes already exist. Re-segmenting will delete current scenes and translations. Continue?",
          );
          if (!confirmed) return;
        }

        const result = await runSceneSegmentation(chapter.id, {
          model: modelName,
          // The user has just confirmed the destructive re-segment above; the API
          // requires the same confirmation (409 without it).
          force: true,
        });
        await loadTranslationChapter();
        await showSuccess(
          "Segmentation Complete",
          `Created ${result.scenesCreated} scenes.`,
        );
        return;
      }

      // Check if scenes exist for remaining passes
      if (scenes.length === 0) {
        await showError("No Scenes", "Run segmentation (Pass 1) first.");
        return;
      }

      // Pass 2: Term & Name Extraction
      if (pass === 2) {
        setIsExtractingTerms(true);
        setFailedExtractionScenes(new Set());
        let completed = 0;
        let failed = 0;
        const allTerms: GlossaryCandidate[] = [];
        const failedIds = new Set<number>();

        for (const [index, scene] of scenes.entries()) {
          setPassProgress({ pass, current: index + 1, total: scenes.length });
          try {
            const result = await extractSceneTerms(scene.id, {
              model: modelName,
            });
            if (result.terms && result.terms.length > 0) {
              const normalizedTerms = result.terms.map((t) => ({
                ...t,
                context: t.context || "",
              }));
              allTerms.push(...normalizedTerms);
            }
            completed++;
          } catch (err) {
            console.error(`Failed extracting from scene ${scene.id}:`, err);
            failedIds.add(scene.id);
            failed++;
          }
        }

        setFailedExtractionScenes(failedIds);
        await loadTranslationChapter();

        // Filter out terms already in database and deduplicate terms picked up in this pass
        const seenTerms = new Set<string>();
        const filteredTerms: GlossaryCandidate[] = [];
        for (const t of allTerms) {
          if (t.existingId !== null || t.matchType !== "new") {
            continue;
          }
          const norm = t.term.trim().toLowerCase().normalize("NFKC");
          if (seenTerms.has(norm)) {
            continue;
          }
          seenTerms.add(norm);
          filteredTerms.push(t);
        }

        if (filteredTerms.length > 0) {
          setExtractedTerms(filteredTerms);
          setIsGlossaryDialogOpen(true);
          if (failed > 0) {
            await showInfo(
              "Extraction Complete (with Errors)",
              `Extracted ${filteredTerms.length} new terms from ${completed} scenes. ${failed} scene(s) failed - marked with ⚠️ in the scenes list.`,
            );
          } else {
            await showSuccess(
              "Extraction Complete",
              `Extracted ${filteredTerms.length} new terms from all ${completed} scenes.`,
            );
          }
        } else {
          if (failed > 0) {
            await showError(
              "Extraction Failed",
              `Could not extract any new terms from scenes. ${failed} scene(s) failed.`,
            );
          } else {
            await showInfo(
              "No New Terms Found",
              "AI did not identify any new terminology that is not already in your library.",
            );
          }
        }
        return;
      }

      // Pass 3: Translation
      if (pass === 3) {
        let completed = 0;
        let failed = 0;

        for (const [index, scene] of scenes.entries()) {
          setPassProgress({ pass, current: index + 1, total: scenes.length });
          try {
            await translateScene(scene.id, { model: modelName });
            completed++;
          } catch (err) {
            console.error(`Failed translating scene ${scene.id}:`, err);
            failed++;
          }
        }

        await loadTranslationChapter();
        if (failed > 0) {
          await showError(
            "Translation Complete with Errors",
            `${completed} succeeded, ${failed} failed.`,
          );
        } else {
          await showSuccess(
            "Translation Complete",
            `All ${completed} scenes translated.`,
          );
        }
        return;
      }

      // Pass 4: Polishing
      if (pass === 4) {
        let completed = 0;
        let failed = 0;

        for (const [index, scene] of scenes.entries()) {
          setPassProgress({ pass, current: index + 1, total: scenes.length });
          try {
            await polishScene(scene.id, { model: modelName });
            completed++;
          } catch (err) {
            console.error(`Failed polishing scene ${scene.id}:`, err);
            failed++;
          }
        }

        await loadTranslationChapter();
        if (failed > 0) {
          await showError(
            "Polish Complete with Errors",
            `${completed} succeeded, ${failed} failed.`,
          );
        } else {
          await showSuccess(
            "Polish Complete",
            `All ${completed} scenes polished.`,
          );
        }
        return;
      }

    } catch (error) {
      await showError(
        `Pass ${pass} Failed`,
        error instanceof Error ? error.message : "Unable to run pass.",
      );
    } finally {
      setIsRunningPass(false);
      setIsExtractingTerms(false);
      setPassProgress(null);
    }
  }

  async function handleSaveTranslation() {
    if (!selectedScene) return;

    if (!editableTranslation.trim()) {
      await showInfo("Nothing to Save", "Translation is empty.");
      return;
    }

    try {
      setIsSaving(true);
      const response = await fetch(
        `${API_BASE_URL}/scenes/${selectedScene.id}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ translatedText: editableTranslation }),
        },
      );

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.error || `HTTP ${response.status}`);
      }

      await loadTranslationChapter();
      await showSuccess("Saved", "Translation updated successfully.");
    } catch (error) {
      await showError(
        "Save Failed",
        error instanceof Error ? error.message : "Unable to save translation.",
      );
    } finally {
      setIsSaving(false);
    }
  }

  async function handleCopyTranslation() {
    if (!editableTranslation.trim()) {
      await showInfo("Nothing to Copy", "No translation text available yet.");
      return;
    }

    try {
      await navigator.clipboard.writeText(editableTranslation);
      await showSuccess("Copied", "Translation copied to clipboard.");
    } catch {
      await showError("Copy Failed", "Clipboard access is not available.");
    }
  }

  async function runConnectionTest(silent = false) {
    try {
      setApiStatus("testing");
      const health = await getHealthStatus();
      const lmStudioStatus = health.services?.lmStudio?.status;
      const lmStudioMessage =
        health.services?.lmStudio?.message ||
        "Ollama service is not available.";

      if (health.status === "ok" && lmStudioStatus === "connected") {
        setApiStatus("ok");
        if (!silent) {
          await showSuccess(
            "Connection Successful",
            "API and Ollama are responding correctly.",
          );
        }
      } else {
        setApiStatus("error");
        if (!silent) {
          await showError(
            "Connection Failed",
            lmStudioStatus === "disconnected"
              ? lmStudioMessage
              : "API responded but Ollama is not connected.",
          );
        }
      }
    } catch (err) {
      setApiStatus("error");
      if (!silent) {
        await showError(
          "Connection Failed",
          err instanceof Error
            ? err.message
            : "Unable to reach the API endpoint.",
        );
      }
    }
  }

  async function handleTestConnection() {
    await runConnectionTest(false);
  }

  async function handleExtractTerms() {
    if (!selectedScene) return;

    try {
      setIsExtractingTerms(true);
      const result = await extractSceneTerms(selectedScene.id, {
        model: modelName,
      });

      if (result.terms && result.terms.length > 0) {
        // Filter out terms already in database and deduplicate
        const seenTerms = new Set<string>();
        const filteredTerms: GlossaryCandidate[] = [];
        for (const t of result.terms) {
          if (t.existingId !== null || t.matchType !== "new") {
            continue;
          }
          const norm = t.term.trim().toLowerCase().normalize("NFKC");
          if (seenTerms.has(norm)) {
            continue;
          }
          seenTerms.add(norm);
          filteredTerms.push(t);
        }

        if (filteredTerms.length > 0) {
          setExtractedTerms(filteredTerms);
          setIsGlossaryDialogOpen(true);
        } else {
          await showInfo(
            "No New Terms",
            "All identified terms already exist in the library.",
          );
        }
      } else {
        await showInfo(
          "No Terms Found",
          "AI did not identify any new key terminology in this scene.",
        );
      }
    } catch (error) {
      await showError(
        "Extraction Failed",
        error instanceof Error ? error.message : "Unable to extract terms.",
      );
    } finally {
      setIsExtractingTerms(false);
    }
  }

  async function handleExportDocx() {
    if (!chapter) return;
    if (scenes.length === 0) {
      await showInfo("No content", "There are no scenes to export.");
      return;
    }
    
    try {
      const doc = new Document({
        sections: [
          {
            properties: {},
            children: [
              new Paragraph({
                text: chapter.title || `Chapter ${chapter.number}`,
                heading: HeadingLevel.HEADING_1,
              }),
              ...scenes.flatMap((s) => {
                const text = s.finalText || s.translatedText || "";
                return text.split('\n').filter(p => p.trim()).map(p => 
                  new Paragraph({
                    children: [new TextRun(p)],
                    spacing: { after: 200 }
                  })
                );
              }),
            ],
          },
        ],
      });

      const blob = await Packer.toBlob(doc);
      saveAs(blob, `Chapter_${chapter.number}_Translation.docx`);
      await showSuccess("Export Successful", "DOCX file has been saved.");
    } catch (error) {
      await showError("Export Failed", error instanceof Error ? error.message : "Unable to export DOCX");
    }
  }


  if (isLoadingChapter) {
    return (
      <div className="flex flex-col items-center justify-center w-full h-dvh text-[#807068] font-serif">
        Loading translation workspace...
      </div>
    );
  }

  if (!chapter) {
    return (
      <div className="flex flex-col items-center justify-center w-full h-dvh text-[#807068] font-serif px-8 text-center">
        <p className="mb-4">No translation chapter is available.</p>
        <Link
          to="/library"
          className="text-[10px] tracking-[0.2em] font-sans uppercase text-[#8b2626]"
        >
          Back to Library
        </Link>
      </div>
    );
  }

  return (
    <div className="flex flex-col w-full h-dvh pt-20 px-8 pb-0 overflow-hidden bg-[#F8F5F2]">
      {/* Header Bar */}
      <div className="flex flex-col border-b border-[#d8cdbd] pb-3 mb-4 shrink-0">
        <div className="flex items-center text-[10px] tracking-[0.2em] font-sans uppercase mb-4 text-[#807068]">
          <Link
            to={`/series/${seriesId}`}
            className="hover:text-[#4A3D39] transition-colors"
          >
            &larr; {chapter.Series?.title || "Series"}
          </Link>
          <span className="mx-3 text-[#d8cdbd]">&rsaquo;</span>
          <span className="text-[#4A3D39]">CHAPTER {chapter.number}</span>
        </div>

        <div className="flex justify-between items-end">
          <div className="flex flex-col gap-1">
            <div className="text-[12px] font-bold font-sans uppercase text-[#4A3D39] tracking-widest">
              {chapter.title || `Chapter ${chapter.number}`}
            </div>
            <div className="text-[9px] tracking-[0.1em] font-sans text-[#a0908b] uppercase">
              STATUS: {progress.segmented ? "SEGMENTED" : "PENDING"} &bull;{" "}
              {progress.translated}/{progress.total} TRANSLATED &bull;{" "}
              {progress.polished}/{progress.total} POLISHED
            </div>
          </div>
          <div className="flex gap-2">
            <div className="flex bg-[#f2eadc]/40 p-1 rounded-sm border border-[#d8cdbd]/50 mr-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void handleRunChapterPass(1)}
                disabled={isRunningPass || !isLmStudioOnline}
                className="h-7 text-[9px] tracking-widest px-3 hover:bg-white/60 font-sans uppercase text-[#807068]"
              >
                1. SEGMENT
              </Button>
              <div className="w-[1px] h-4 bg-[#d8cdbd] self-center mx-1" />
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void handleRunChapterPass(2)}
                disabled={
                  isRunningPass ||
                  !isLmStudioOnline ||
                  progress.total === 0
                }
                className="h-7 text-[9px] tracking-widest px-3 hover:bg-white/60 font-sans uppercase text-[#807068]"
              >
                {passProgress?.pass === 2
                  ? `EXTRACTING ${passProgress.current}/${passProgress.total}...`
                  : "2. EXTRACT ALL"}
              </Button>
              <div className="w-[1px] h-4 bg-[#d8cdbd] self-center mx-1" />
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void handleRunChapterPass(3)}
                disabled={
                  isRunningPass || !isLmStudioOnline || progress.total === 0
                }
                className="h-7 text-[9px] tracking-widest px-3 hover:bg-white/60 font-sans uppercase text-[#807068]"
              >
                {passProgress?.pass === 3
                  ? `TRANSLATING ${passProgress.current}/${passProgress.total}...`
                  : "3. TRANSLATE ALL"}
              </Button>
              <div className="w-[1px] h-4 bg-[#d8cdbd] self-center mx-1" />
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void handleRunChapterPass(4)}
                disabled={
                  isRunningPass ||
                  !isLmStudioOnline ||
                  progress.translated < progress.total ||
                  progress.total === 0
                }
                className="h-7 text-[9px] tracking-widest px-3 hover:bg-white/60 font-sans uppercase text-[#8B2626]"
              >
                {passProgress?.pass === 4
                  ? `POLISHING ${passProgress.current}/${passProgress.total}...`
                  : "4. POLISH ALL"}
              </Button>
            </div>

            <Button
              variant="outline"
              onClick={() => void loadTranslationChapter()}
              className="border-[#d8cdbd] text-[#807068] h-8 text-[9px] tracking-widest rounded-sm px-4 hover:bg-[#f2eadc] bg-transparent font-sans uppercase"
            >
              REFRESH
            </Button>
            <Button
              variant="outline"
              onClick={() => void handleExportDocx()}
              className="flex items-center justify-center border border-[#d8cdbd] text-[#a0908b] h-8 text-[9px] tracking-widest rounded-sm px-4 hover:bg-[#f2eadc] hover:text-[#4A3D39] bg-transparent font-sans uppercase transition-colors"
            >
              EXPORT DOCX
            </Button>
            <Link
              to={`/contextLibrary?seriesId=${seriesId}`}
              className="flex items-center justify-center border border-[#d8cdbd] text-[#a0908b] h-8 text-[9px] tracking-widest rounded-sm px-4 hover:bg-[#f2eadc] hover:text-[#4A3D39] bg-transparent font-sans uppercase no-underline transition-colors"
            >
              GLOSSARY
            </Link>
          </div>
        </div>
      </div>

      <div className="flex-1 flex gap-6 min-h-0 mb-6 overflow-hidden">
        {/* MAIN WORKSPACE */}
        <div className="flex-1 flex gap-4 min-h-0 overflow-hidden">
          {/* Column 1: Source & Analysis */}
          <div className="flex-[0.4] flex flex-col gap-4 min-h-0 h-full">
            {/* Source Card */}
            <div className="flex-1 basis-0 flex flex-col border border-[#d8cdbd] bg-[#FBF9F6] rounded-sm shadow-sm min-h-0">
              <div className="px-4 py-2.5 border-b border-[#d8cdbd] shrink-0 bg-[#f2eadc]/30 flex justify-between items-center">
                <span className="text-[10px] tracking-[0.2em] font-sans text-[#a0908b] uppercase font-bold">
                  Scene Source
                </span>
                {selectedScene && (
                  <div className="flex gap-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={handleEditSceneStart}
                      className="h-5 text-[8px] text-blue-600 p-0 font-sans uppercase font-bold"
                    >
                      EDIT
                    </Button>
                    <div className="w-[1px] h-3 bg-[#d8cdbd] self-center mx-1" />
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void handleDeleteScene()}
                      className="h-5 text-[8px] text-red-600 p-0 font-sans uppercase font-bold"
                    >
                      DELETE
                    </Button>
                  </div>
                )}
              </div>
              <div className="flex-1 p-5 overflow-y-auto whitespace-pre-wrap text-[13px] leading-relaxed font-serif text-[#4A3D39] bg-white/40">
                {selectedScene?.rawText || "Select a scene to begin."}
              </div>
            </div>

            {/* Analysis Card */}
            <div className="flex-1 basis-0 flex flex-col border border-[#d8cdbd] bg-[#FBF9F6] rounded-sm shadow-sm min-h-0 relative">
              <div className="px-4 py-2.5 border-b border-[#d8cdbd] shrink-0 bg-[#f2eadc]/30">
                <span className="text-[10px] tracking-[0.2em] font-sans text-[#a0908b] uppercase font-bold">
                  Scene Context
                </span>
              </div>
              <div className="flex-1 p-5 overflow-y-auto bg-white/20 custom-scrollbar">
                {selectedScene ? (
                  selectedScene.contextSummary ? (
                    <p className="text-[11px] leading-relaxed text-[#4A3D39] font-serif italic bg-[#f2eadc]/20 p-3 rounded-sm border-l-2 border-[#8B2626]/30">
                      {selectedScene.contextSummary}
                    </p>
                  ) : (
                    <div className="h-full flex items-center justify-center text-[#a0908b] italic text-[11px]">
                      No scene context available
                    </div>
                  )
                ) : (
                  <div className="h-full flex items-center justify-center text-[#a0908b] italic text-[11px]">
                    Select a scene for context
                  </div>
                )}
              </div>

              {/* Fixed / Anchored Action Buttons Footer */}
              {selectedScene && (
                <div className="shrink-0 p-4 border-t border-[#d8cdbd]/50 bg-[#f2eadc]/10 flex flex-col gap-2">
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      onClick={() => void handleExtractTerms()}
                      disabled={
                        isExtractingTerms ||
                        !selectedScene ||
                        !isLmStudioOnline
                      }
                      className="flex-1 h-8 text-[9px] tracking-widest border-[#d8cdbd] text-[#807068] hover:bg-[#f2eadc] font-sans uppercase rounded-sm cursor-pointer"
                    >
                      {isExtractingTerms
                        ? "EXTRACTING..."
                        : "EXTRACT TERMS"}
                    </Button>
                  </div>
                  <p className="text-[8px] text-[#a0908b] italic text-center px-1 leading-relaxed">
                    Identify key terminology to guide the AI translator.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Column 2: Translation & Editor */}
          <div className="flex-[0.6] flex flex-col border border-[#d8cdbd] bg-[#FBF9F6] rounded-sm shadow-sm min-h-0">
            <div className="px-4 py-2.5 border-b border-[#d8cdbd] shrink-0 bg-[#f2eadc]/30 flex justify-between items-center">
              <div className="flex items-center gap-3">
                <span className="text-[10px] tracking-[0.2em] font-sans text-[#a0908b] uppercase font-bold">
                  Translation Editor
                </span>
                {selectedScene?.status === "translated" && (
                  <Badge
                    variant="outline"
                    className="h-4 text-[8px] bg-white/50 border-[#D8CDBD] text-[#8B2626]"
                  >
                    TRANSLATED
                  </Badge>
                )}
                {selectedScene?.status === "polished" && (
                  <Badge
                    variant="outline"
                    className="h-4 text-[8px] bg-[#ebf5ed] border-[#2f7a46] text-[#2f7a46]"
                  >
                    POLISHED
                  </Badge>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  onClick={() => void handleTranslateScene()}
                  disabled={
                    isRunningPass || !selectedScene || !isLmStudioOnline
                  }
                  className="h-6 text-[8px] tracking-[0.1em] bg-[#8B2626] hover:bg-[#701c1c] border-none text-white font-sans uppercase rounded-sm px-3"
                >
                  Translate
                </Button>
                <Button
                  variant="outline"
                  onClick={() => void handlePolishScene()}
                  disabled={
                    isRunningPass ||
                    !selectedScene ||
                    !selectedScene.translatedText ||
                    !isLmStudioOnline
                  }
                  className="h-6 text-[8px] tracking-[0.1em] bg-[#2f7a46] hover:bg-[#1a4d2e] border-none text-white font-sans uppercase rounded-sm px-3"
                >
                  Polish
                </Button>
              </div>
            </div>

            {(isTranslating || thinkingText) && (
              <div className="border-b border-[#d8cdbd]/70 bg-[#f2eadc]/40 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowThinking((v) => !v)}
                  className="w-full flex items-center justify-between px-4 py-1.5 text-left hover:bg-[#f2eadc]/70 transition-colors"
                >
                  <span className="text-[9px] tracking-[0.2em] font-sans uppercase font-bold text-[#8B2626]">
                    {isTranslating ? "AI Reasoning — live" : "AI Reasoning"}
                    {translationProgress && translationProgress.total > 1
                      ? ` · part ${translationProgress.chunk}/${translationProgress.total}`
                      : ""}
                  </span>
                  <span className="text-[9px] font-sans text-[#a0908b] uppercase tracking-widest">
                    {showThinking ? "hide" : "show"}
                  </span>
                </button>
                {showThinking && (
                  <div
                    ref={thinkingRef}
                    className="max-h-40 overflow-y-auto px-4 pb-3 font-sans text-[11px] leading-relaxed text-[#6b5b57] whitespace-pre-wrap"
                  >
                    {thinkingText || "Waiting for the model to start reasoning…"}
                  </div>
                )}
              </div>
            )}

            <textarea
              value={editableTranslation}
              onChange={(e) => setEditableTranslation(e.target.value)}
              disabled={isRunningPass}
              className={`flex-1 p-6 resize-none outline-none font-serif text-base leading-relaxed selection:bg-rose-100 placeholder:italic placeholder:text-[#A0908B]/50 transition-all duration-300 ${isRunningPass ? 'bg-[#FAF6F3] text-[#A0908B] cursor-not-allowed shadow-inner' : 'bg-white text-[#4A3D39]'}`}
              placeholder="Translation output..."
            />

             <div className="flex justify-between items-center p-3 border-t border-[#d8cdbd]/50 bg-white/50 shrink-0 px-6">
              <div className="text-[9px] font-sans text-[#a0908b] tracking-widest uppercase">
                Scene {selectedScene?.sequence || "-"} &bull; Status:{" "}
                {selectedScene?.status || "Pending"}
              </div>
              <div className="flex gap-2">
                {(selectedScene?.status === "polished" || selectedScene?.status === "complete") && !polishPanelVisible && (
                  <Button
                    variant="ghost"
                    onClick={() => setPolishPanelVisible(true)}
                    disabled={isRunningPass}
                    className="h-7 text-[9px] tracking-[0.1em] text-amber-600 hover:text-amber-800 font-sans uppercase px-3"
                  >
                    Review Polish
                  </Button>
                )}
                <Button
                  variant="ghost"
                  onClick={() => void handleCopyTranslation()}
                  disabled={isRunningPass}
                  className="h-7 text-[9px] tracking-[0.1em] text-[#a0908b] hover:text-[#4A3D39] font-sans uppercase"
                >
                  Copy
                </Button>
                <Button
                  variant="outline"
                  onClick={() => void handleSaveTranslation()}
                  disabled={isSaving || !selectedScene || isRunningPass}
                  className="h-7 text-[9px] tracking-[0.1em] border-[#d8cdbd] text-[#807068] hover:bg-[#f2eadc] font-sans uppercase px-6"
                >
                  {isSaving ? "Saving..." : "Save Edit"}
                </Button>
              </div>
            </div>

            {(selectedScene?.status === "polished" || selectedScene?.status === "complete") &&
              selectedScene.finalText &&
              polishPanelVisible && (
                <PolishSelectionPanel
                  edits={selectedScene.polishEdits || []}
                  translatedText={selectedScene.translatedText || ""}
                  finalText={selectedScene.finalText}
                  onApplyEdits={(appliedEdits) => void handleApplyPolishEdits(appliedEdits)}
                  onClose={() => setPolishPanelVisible(false)}
                />
              )}
          </div>
        </div>

        {/* Column 3: Scenes Sidebar */}
        <div className="w-[180px] flex flex-col border border-[#d8cdbd] bg-[#FBF9F6] rounded-sm shadow-sm min-h-0 overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[#d8cdbd] shrink-0 bg-[#f2eadc]/30 flex justify-between items-center">
            <span className="text-[10px] tracking-[0.2em] font-sans text-[#a0908b] uppercase font-bold">
              Scenes
            </span>
            {scenes.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void handleDeleteAllScenes()}
                className="h-5 text-[8px] text-red-600 p-0 font-sans uppercase font-bold hover:bg-transparent"
              >
                DELETE ALL
              </Button>
            )}
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1 bg-white/20">
            {scenes.length === 0 ? (
              <div className="text-[10px] text-[#a0908b] italic p-4 text-center">
                No scenes yet. Run segmentation.
              </div>
            ) : (
              scenes.map((s) => (
                <button
                  key={s.id}
                  onClick={() => setSelectedSceneId(s.id)}
                  className={`w-full text-left p-3 rounded-sm transition-all border ${
                    selectedSceneId === s.id
                      ? "bg-[#f2eadc] border-[#d8cdbd] shadow-sm"
                      : "bg-transparent border-transparent hover:bg-[#f2eadc]/40 text-[#807068]"
                  }`}
                >
                  <div className="flex justify-between items-start mb-1">
                    <span
                      className={`text-[10px] font-bold font-sans ${selectedSceneId === s.id ? "text-[#8B2626]" : "text-[#a0908b]"}`}
                    >
                      SCENE {s.sequence}
                    </span>
                    <div className="flex items-center gap-1">
                      {failedExtractionScenes.has(s.id) && (
                        <div
                          title="Failed term extraction"
                          className="text-[12px]"
                        >
                          ⚠️
                        </div>
                      )}
                      {s.status === "complete" ? (
                        <div className="w-1.5 h-1.5 bg-[#2f7a46] rounded-full" title="Approved & Completed" />
                      ) : s.status === "polished" ? (
                        <div className="w-1.5 h-1.5 bg-[#d8c080] rounded-full" title="Polished, Pending Review" />
                      ) : s.status === "translated" ? (
                        <div className="w-1.5 h-1.5 bg-[#8B2626] rounded-full" title="Translated" />
                      ) : s.status === "analyzed" ? (
                        <div className="w-1.5 h-1.5 bg-[#3b82f6] rounded-full" title="Analyzed" />
                      ) : null}
                    </div>
                  </div>
                  <div className="text-[9px] line-clamp-2 leading-relaxed text-[#4A3D39]/70 font-serif">
                    {s.rawText.substring(0, 60)}...
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Footer / Model Selector Bar */}
      <div className="shrink-0 flex items-center justify-between border-t border-[#d8cdbd] py-2.5 -mx-8 px-8 bg-[#FBF9F6]">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-3">
            <div
              className={`w-2 h-2 rounded-full shadow-[0_0_8px_rgba(0,0,0,0.1)] ${
                apiStatus === "ok"
                  ? "bg-[#2f7a46] animate-pulse"
                  : apiStatus === "testing"
                    ? "bg-[#d8c080] animate-bounce"
                    : "bg-[#8b2626]"
              }`}
            />
            <span className="text-[10px] font-sans tracking-widest text-[#807068] uppercase">
              {apiStatus === "ok"
                ? "CONNECTED"
                : apiStatus === "testing"
                  ? "TESTING..."
                  : "DISCONNECTED"}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[9px] font-sans text-[#a0908b] uppercase tracking-widest">
              MODEL
            </span>
            <Select value={modelName} onValueChange={setModelName}>
              <SelectTrigger className="h-7 w-[200px] border-[#d8cdbd] bg-transparent text-[10px] font-sans rounded-none focus:ring-0">
                <SelectValue placeholder="Select Model" />
              </SelectTrigger>
              <SelectContent>
                {isLoadingModels ? (
                  <SelectItem value="loading" disabled>
                    Loading models...
                  </SelectItem>
                ) : (
                  aiModels.map((m) => (
                    <SelectItem key={m.id} value={m.modelId}>
                      {m.name}
                    </SelectItem>
                  ))
                )}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex items-center gap-4">
          {isRunningPass && (
            <div className="flex items-center gap-2 text-[10px] font-sans text-[#8B2626] font-bold animate-pulse">
              <div className="w-2 h-2 bg-[#8B2626] rounded-full" />
              AI PROCESSING...
            </div>
          )}
          <Button
            variant="ghost"
            onClick={() => void handleTestConnection()}
            className="h-7 text-[9px] tracking-widest text-[#a0908b] hover:text-[#4A3D39] font-sans uppercase"
          >
            RETEST CONNECTION
          </Button>
        </div>
      </div>

      <GlossaryApprovalDialog
        isOpen={isGlossaryDialogOpen}
        onOpenChange={setIsGlossaryDialogOpen}
        terms={extractedTerms}
        language={chapter?.Series?.language}
        onApproved={() => {
          showSuccess(
            "Glossary Updated",
            "Terms have been added to the library.",
          );
        }}
      />

      <Dialog open={isEditingScene} onOpenChange={setIsEditingScene}>
        <DialogContent className="max-w-4xl max-h-[90vh] flex flex-col bg-[#FBF9F6] border-[#d8cdbd] rounded-sm p-0 overflow-hidden shadow-2xl">
          <DialogHeader className="p-6 border-b border-[#d8cdbd] bg-[#f2eadc]/30">
            <DialogTitle className="text-[14px] font-bold font-sans uppercase tracking-widest text-[#4A3D39]">
              Edit Scene {selectedScene?.sequence}
            </DialogTitle>
            <DialogDescription className="text-[11px] text-[#a0908b] font-sans uppercase tracking-wider">
              Modify the raw source text for this scene. Changes will affect
              future translation runs.
            </DialogDescription>
          </DialogHeader>
          <div className="flex-1 p-6 overflow-hidden flex flex-col gap-4">
            <textarea
              value={editSceneText}
              onChange={(e) => setEditSceneText(e.target.value)}
              className="flex-1 w-full p-6 resize-none outline-none border border-[#d8cdbd]/50 bg-white font-serif text-[15px] leading-relaxed text-[#4A3D39] shadow-inner"
              placeholder="Enter scene source text..."
            />
          </div>
          <DialogFooter className="p-4 bg-[#f2eadc]/20 border-t border-[#d8cdbd] gap-2">
            <Button
              variant="outline"
              onClick={handleEditSceneCancel}
              disabled={isSceneSaving}
              className="h-9 text-[10px] tracking-widest border-[#d8cdbd] text-[#807068] hover:bg-[#f2eadc] font-sans uppercase px-6"
            >
              Cancel
            </Button>
            <Button
              onClick={() => void handleEditSceneSave()}
              disabled={isSceneSaving || !editSceneText.trim()}
              className="h-9 text-[10px] tracking-widest bg-[#8B2626] hover:bg-[#701c1c] border-none text-white font-sans uppercase px-8 rounded-sm shadow-sm"
            >
              {isSceneSaving ? "SAVING..." : "SAVE CHANGES"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}