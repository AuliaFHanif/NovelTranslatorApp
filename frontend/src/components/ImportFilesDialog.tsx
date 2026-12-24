import { useEffect, useMemo, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import {
  cancelImport,
  commitImport,
  getImportEngine,
  getImportPreview,
  getImportStatus,
  uploadImportFiles,
  type ImportChapterProposal,
  type ImportEngine,
  type ImportPageInfo,
  type ImportPreview,
  type ImportStatus,
} from "../lib/api";

/**
 * OCR import: pick files -> OCR with counted progress -> review the proposed chapters
 * -> create them. Nothing is written until the last step.
 */

type Stage = "pick" | "running" | "preview" | "done";

interface ImportFilesDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  seriesId: number;
  seriesTitle: string;
  language: string;
  onImported: () => void;
}

const ACCEPT = ".pdf,.png,.jpg,.jpeg,.webp";
const POLL_MS = 700;

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatEta(seconds: number): string {
  if (seconds <= 0) return "0s";
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest ? `${minutes}m ${rest}s` : `${minutes}m`;
}

const WARNING_LABELS: Record<string, string> = {
  "no-headings": "No chapter headings found — one chapter for the whole file",
  "tiny-chapter": "Very little text (under 200 characters)",
  "front-matter": "Before the first heading — may be a cover or credits page",
};

function warningLabel(warning: string): string {
  if (warning.startsWith("empty-page:")) {
    return `No text on page ${warning.slice("empty-page:".length)} — an image page?`;
  }
  if (warning.startsWith("low-conf-pages:")) {
    return `Low confidence on page ${warning.slice("low-conf-pages:".length)}`;
  }
  return WARNING_LABELS[warning] || warning;
}

/** Lines of a page as the backend counts them: non-empty, in order. */
function pageLines(page: ImportPageInfo): string[] {
  return page.text.split("\n").filter((line) => line.trim());
}

function splitAtPage(
  chapter: ImportChapterProposal,
  pageNumber: number,
  pages: ImportPageInfo[],
): [ImportChapterProposal, ImportChapterProposal] | null {
  if (pageNumber <= chapter.startPage || pageNumber > chapter.endPage) return null;
  const inRange = pages.filter(
    (page) => page.page >= chapter.startPage && page.page <= chapter.endPage,
  );
  const before = inRange
    .filter((page) => page.page < pageNumber)
    .flatMap(pageLines)
    .join("\n");
  const after = inRange
    .filter((page) => page.page >= pageNumber)
    .flatMap(pageLines)
    .join("\n");
  if (!before.trim() || !after.trim()) return null;

  return [
    {
      ...chapter,
      startPage: chapter.startPage,
      endPage: pageNumber - 1,
      chars: before.length,
      text: before,
      warnings: [],
    },
    {
      ...chapter,
      title: "",
      startPage: pageNumber,
      endPage: chapter.endPage,
      chars: after.length,
      text: after,
      warnings: [],
    },
  ];
}

export function ImportFilesDialog({
  isOpen,
  onOpenChange,
  seriesId,
  seriesTitle,
  language,
  onImported,
}: ImportFilesDialogProps) {
  const [stage, setStage] = useState<Stage>("pick");
  const [files, setFiles] = useState<File[]>([]);
  const [engine, setEngine] = useState<ImportEngine | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [status, setStatus] = useState<ImportStatus | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [chapters, setChapters] = useState<ImportChapterProposal[]>([]);
  const [createdCount, setCreatedCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  /* ---------------------------------------------------------------- open/reset */

  useEffect(() => {
    if (!isOpen) return;
    setStage("pick");
    setFiles([]);
    setStatus(null);
    setPreview(null);
    setChapters([]);
    setError(null);
    setBusy(false);
    setJobId(null);
    getImportEngine()
      .then(setEngine)
      .catch((err: unknown) =>
        setEngine({
          ready: false,
          python: "",
          hint: err instanceof Error ? err.message : "Could not reach the OCR engine",
        }),
      );
  }, [isOpen]);

  /* ---------------------------------------------------------------- polling */

  useEffect(() => {
    if (stage !== "running" || !jobId) return;
    let stopped = false;

    const tick = async () => {
      try {
        const next = await getImportStatus(jobId);
        if (stopped) return;
        setStatus(next);

        if (next.state === "done") {
          const data = await getImportPreview(jobId);
          if (stopped) return;
          setPreview(data);
          setChapters(data.chapters);
          setStage("preview");
        } else if (next.state === "failed") {
          setError(next.errors.slice(-1)[0] || "The OCR worker failed.");
          setStage("pick");
        } else if (next.state === "cancelled") {
          setStage("pick");
        }
      } catch (err: unknown) {
        if (!stopped) {
          setError(err instanceof Error ? err.message : "Lost contact with the import job");
          setStage("pick");
        }
      }
    };

    const timer = window.setInterval(() => void tick(), POLL_MS);
    void tick();
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [stage, jobId]);

  /* ---------------------------------------------------------------- actions */

  /**
   * Takes an already-materialised File[]: the caller clears input.value right after,
   * and a live FileList read inside the state updater would then be empty (React may
   * run the updater later than the event handler).
   */
  const addFiles = (picked: File[]) => {
    if (!picked.length) return;
    setError(null);
    setFiles((current) => {
      const known = new Set(current.map((f) => `${f.name}:${f.size}`));
      const next = [...current];
      for (const file of picked) {
        if (!known.has(`${file.name}:${file.size}`)) next.push(file);
      }
      return next;
    });
  };

  const handleStart = async () => {
    if (!files.length || busy) return;
    setBusy(true);
    setError(null);
    try {
      const started = await uploadImportFiles(seriesId, files);
      setStatus(started);
      setJobId(started.jobId);
      setStage("running");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!jobId) return;
    try {
      await cancelImport(jobId);
    } catch {
      /* the job may already be gone; the poll will settle it */
    }
    setStage("pick");
    setStatus(null);
    setJobId(null);
  };

  const handleCommit = async () => {
    if (!jobId || !chapters.length || busy) return;
    setBusy(true);
    setError(null);
    try {
      const created = await commitImport(
        jobId,
        chapters.map((chapter) => ({
          title: chapter.title,
          startPage: chapter.startPage,
          endPage: chapter.endPage,
          text: chapter.text,
        })),
      );
      setCreatedCount(created.length);
      setStage("done");
      onImported();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not create the chapters");
    } finally {
      setBusy(false);
    }
  };

  const updateChapter = (index: number, patch: Partial<ImportChapterProposal>) =>
    setChapters((current) =>
      current.map((chapter, i) => (i === index ? { ...chapter, ...patch } : chapter)),
    );

  const handleSplit = (index: number, pageNumber: number) => {
    const chapter = chapters[index];
    if (!chapter || !preview) return;
    const halves = splitAtPage(chapter, pageNumber, preview.pages);
    if (!halves) {
      setError(`Page ${pageNumber} has no text to split on.`);
      return;
    }
    setError(null);
    setChapters((current) => [
      ...current.slice(0, index),
      ...halves,
      ...current.slice(index + 1),
    ]);
  };

  const handleRemoveChapter = (index: number) =>
    setChapters((current) => current.filter((_, i) => i !== index));

  /* ---------------------------------------------------------------- derived */

  const totalPages = preview?.pages.length ?? 0;
  const flags = useMemo(() => {
    if (!preview) return { lowConf: [] as number[], empty: [] as number[] };
    return {
      lowConf: preview.pages.filter((p) => p.flags.includes("low-conf")).map((p) => p.page),
      empty: preview.pages.filter((p) => p.chars === 0).map((p) => p.page),
    };
  }, [preview]);

  // Which file the worker is on, from counted pages (the worker announces every
  // file's page count up front, so this is exact from the start).
  const currentFile = useMemo(() => {
    if (!status) return { index: 1, count: 0 };
    let before = 0;
    for (let i = 0; i < status.files.length; i += 1) {
      const pages = status.files[i].pages || 0;
      if (status.pages.done <= before + pages) {
        return { index: i + 1, count: status.files.length };
      }
      before += pages;
    }
    return { index: status.files.length, count: status.files.length };
  }, [status]);

  const progressPct = status && status.pages.total
    ? Math.min(100, Math.round((status.pages.done / status.pages.total) * 100))
    : 0;

  const engineBlocked = engine !== null && !engine.ready;

  /* ---------------------------------------------------------------- render */

  return (
    <Dialog open={isOpen} onOpenChange={(open) => !busy && onOpenChange(open)}>
      <DialogContent className="max-w-3xl bg-[#FBF9F6] border-[#d8cdbd] max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-serif text-[#4A3D39]">
            Import Files — OCR
          </DialogTitle>
          <DialogDescription className="text-[#807068] text-sm font-serif">
            {seriesTitle} · {language === "ja" ? "Japanese" : "Chinese"} · pages are read
            with the local OCR engine, then you confirm the chapters.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <div className="mb-4 border border-[#c68080] bg-[#ffeaea] text-[#a04040] text-xs font-serif px-4 py-3 rounded-sm">
            {error}
          </div>
        )}

        {/* ------------------------------------------------ pick */}
        {stage === "pick" && (
          <div className="space-y-6">
            <div>
              <div className="text-[10px] tracking-[0.2em] font-sans text-[#a0908b] uppercase mb-3 pb-2 border-b border-[#e8dfcf]">
                Files (PDF, PNG, JPG, WebP)
              </div>

              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ACCEPT}
                className="hidden"
                onChange={(event) => {
                  addFiles(Array.from(event.target.files ?? []));
                  event.target.value = "";
                }}
              />

              <Button
                type="button"
                variant="outline"
                onClick={() => fileInputRef.current?.click()}
                className="border-[#d8cdbd] font-sans text-[#a0908b] hover:bg-[#f2eadc] hover:text-[#4A3D39] rounded-sm px-5 text-[10px] tracking-[0.2em] uppercase bg-transparent h-9"
              >
                CHOOSE FILES
              </Button>

              {files.length === 0 ? (
                <p className="text-xs font-serif text-[#a0908b] mt-4">
                  Nothing selected yet. A whole volume of pages is fine — they are read in
                  one run.
                </p>
              ) : (
                <div className="mt-4 border border-[#e8dfcf] rounded-sm divide-y divide-[#f2eadc]">
                  {files.map((file, index) => (
                    <div
                      key={`${file.name}:${file.size}`}
                      className="flex items-center justify-between px-3 py-2"
                    >
                      <span className="font-serif text-sm text-[#4A3D39] truncate">
                        {file.name}
                      </span>
                      <span className="flex items-center gap-4 shrink-0">
                        <span className="text-[10px] font-sans text-[#a0908b] tracking-wider">
                          {formatBytes(file.size)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setFiles((current) => current.filter((_, i) => i !== index))
                          }
                          className="text-[9px] font-sans uppercase tracking-widest text-[#c68080] hover:text-[#a04040]"
                        >
                          REMOVE
                        </button>
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {engineBlocked && (
              <div className="border border-[#d8cdbd] bg-[#f2eadc]/40 text-[#807068] text-xs font-serif px-4 py-3 rounded-sm">
                {engine?.hint || "The OCR engine is not installed."}
              </div>
            )}

            <div className="flex justify-end gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                className="border-[#d8cdbd] font-sans text-[#a0908b] hover:bg-[#f2eadc] hover:text-[#4A3D39] rounded-sm px-5 text-[10px] tracking-[0.2em] uppercase bg-transparent h-9"
              >
                CANCEL
              </Button>
              <Button
                type="button"
                disabled={!files.length || busy || engineBlocked}
                onClick={() => void handleStart()}
                className="bg-[#8b2626] hover:bg-[#701c1c] font-sans text-white rounded-sm px-6 text-[10px] tracking-[0.2em] uppercase h-9 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {busy ? "UPLOADING..." : "START OCR"}
              </Button>
            </div>
          </div>
        )}

        {/* ------------------------------------------------ running */}
        {stage === "running" && status && (
          <div className="space-y-6 py-2">
            <div>
              <div className="text-[10px] tracking-[0.2em] font-sans text-[#a0908b] uppercase mb-3 pb-2 border-b border-[#e8dfcf]">
                Reading pages
              </div>

              <div className="font-serif text-sm text-[#4A3D39]">
                Page {status.pages.done} of {status.pages.total}
                {status.files.length > 1 && (
                  <>
                    {" · "}file {currentFile.index} of {currentFile.count}
                  </>
                )}
                {status.pageMs !== null && <> · {status.pageMs} ms/page</>}
                {status.etaSeconds > 0 && <> · ~{formatEta(status.etaSeconds)} left</>}
              </div>

              <div className="mt-3 h-2 w-full bg-[#e8dfcf] rounded-sm overflow-hidden">
                <div
                  className="h-full bg-[#8b2626] transition-[width] duration-500"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <div className="mt-2 text-[10px] font-sans tracking-widest text-[#a0908b]">
                {status.pages.done} / {status.pages.total} pages · {progressPct}%
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleCancel()}
                className="border-[#c68080] font-sans text-[#c68080] hover:bg-[#ffeaea] hover:text-[#a04040] rounded-sm px-5 text-[10px] tracking-[0.2em] uppercase bg-transparent h-9"
              >
                CANCEL IMPORT
              </Button>
            </div>
          </div>
        )}

        {/* ------------------------------------------------ preview */}
        {stage === "preview" && preview && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-2 text-[10px] font-sans tracking-widest text-[#a0908b]">
              <span>
                {totalPages} PAGES · {chapters.length} PROPOSED CHAPTER
                {chapters.length === 1 ? "" : "S"}
              </span>
              {flags.lowConf.length > 0 && (
                <span className="border border-[#d8cdbd] rounded-sm px-2 py-1 text-[#8b2626]">
                  {flags.lowConf.length} LOW-CONFIDENCE PAGE
                  {flags.lowConf.length > 1 ? "S" : ""}
                </span>
              )}
              {flags.empty.length > 0 && (
                <span className="border border-[#d8cdbd] rounded-sm px-2 py-1">
                  {flags.empty.length} EMPTY PAGE{flags.empty.length > 1 ? "S" : ""}
                </span>
              )}
            </div>

            {chapters.map((chapter, index) => (
              <div
                key={index}
                className="border border-[#e8dfcf] rounded-sm p-4 bg-white/40 space-y-3"
              >
                <div className="flex flex-wrap items-center gap-3">
                  <Input
                    value={chapter.title}
                    onChange={(event) => updateChapter(index, { title: event.target.value })}
                    placeholder={`Chapter ${index + 1}`}
                    className="font-serif text-sm text-[#4A3D39] border-[#d8cdbd] bg-white/70 rounded-sm h-9 max-w-xs"
                  />
                  <span className="text-[10px] font-sans tracking-widest text-[#a0908b]">
                    PAGES {chapter.startPage}–{chapter.endPage} · {chapter.chars} CHARS ·{" "}
                    {chapter.text.split("\n").length} LINES
                  </span>
                  {chapters.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveChapter(index)}
                      className="text-[9px] font-sans uppercase tracking-widest text-[#c68080] hover:text-[#a04040]"
                    >
                      DROP
                    </button>
                  )}
                </div>

                {chapter.warnings.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {chapter.warnings.map((warning) => (
                      <span
                        key={warning}
                        className="text-[9px] font-sans uppercase tracking-widest border border-[#d8cdbd] text-[#807068] rounded-sm px-2 py-1"
                      >
                        {warningLabel(warning)}
                      </span>
                    ))}
                  </div>
                )}

                {chapter.endPage > chapter.startPage && (
                  <div className="flex items-center gap-3">
                    <span className="text-[10px] font-sans tracking-widest text-[#a0908b] uppercase">
                      Split at page
                    </span>
                    <select
                      defaultValue=""
                      onChange={(event) => {
                        const page = Number(event.target.value);
                        if (page) handleSplit(index, page);
                        event.target.value = "";
                      }}
                      className="text-xs font-sans border border-[#d8cdbd] bg-white/70 rounded-sm h-8 px-2 text-[#4A3D39]"
                    >
                      <option value="">choose…</option>
                      {Array.from(
                        { length: chapter.endPage - chapter.startPage },
                        (_, i) => chapter.startPage + 1 + i,
                      ).map((page) => (
                        <option key={page} value={page}>
                          page {page}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <textarea
                  value={chapter.text}
                  onChange={(event) => updateChapter(index, { text: event.target.value })}
                  rows={6}
                  className="w-full font-mono text-xs text-[#4A3D39] border border-[#d8cdbd] bg-white/70 rounded-sm p-3 leading-relaxed"
                />
              </div>
            ))}

            <div className="flex justify-end gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => void handleCancel()}
                disabled={busy}
                className="border-[#d8cdbd] font-sans text-[#a0908b] hover:bg-[#f2eadc] hover:text-[#4A3D39] rounded-sm px-5 text-[10px] tracking-[0.2em] uppercase bg-transparent h-9 disabled:opacity-40"
              >
                DISCARD
              </Button>
              <Button
                type="button"
                disabled={!chapters.length || busy || chapters.some((c) => !c.text.trim())}
                onClick={() => void handleCommit()}
                className="bg-[#8b2626] hover:bg-[#701c1c] font-sans text-white rounded-sm px-6 text-[10px] tracking-[0.2em] uppercase h-9 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {busy
                  ? "CREATING..."
                  : `CREATE ${chapters.length} CHAPTER${chapters.length > 1 ? "S" : ""}`}
              </Button>
            </div>
          </div>
        )}

        {/* ------------------------------------------------ done */}
        {stage === "done" && (
          <div className="space-y-6 py-4">
            <p className="font-serif text-sm text-[#4A3D39]">
              Created {createdCount} chapter{createdCount > 1 ? "s" : ""} from{" "}
              {totalPages} page{totalPages > 1 ? "s" : ""}. The recognised text is in the
              chapter now — segmentation and translation work on it as usual.
            </p>
            <div className="flex justify-end">
              <Button
                type="button"
                onClick={() => onOpenChange(false)}
                className="bg-[#8b2626] hover:bg-[#701c1c] font-sans text-white rounded-sm px-6 text-[10px] tracking-[0.2em] uppercase h-9"
              >
                CLOSE
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

export default ImportFilesDialog;
