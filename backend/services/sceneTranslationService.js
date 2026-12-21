const { Scene, Chapter, Series } = require("../models");
const { Op } = require("sequelize");
const llmClient = require("./llmClient");
const { resolveModel } = require("./resolveModel");
const sceneSmartInjection = require("./sceneSmartInjection");
const config = require("../config/inference");
const HOUSE_STYLE = require("../config/houseStyle");
const paragraphStructure = require("./paragraphStructure");

const TRANSLATION_RETRY_ATTEMPTS = 3;
const TRANSLATION_RETRY_BASE_DELAY = 750;
const MIN_TRANSLATION_LENGTH_RATIO = 0.22;
const MIN_GLOSSARY_COVERAGE = 0.45;
const MAX_OUTPUT_TOKENS = 16384;

// A large scene is translated in sequential chunks rather than one request. This is
// the only per-chunk lever for reasoning budget: the server's --reasoning-budget is
// global (CLI-only, no per-request field), so splitting multiplies the thinking
// available to a big scene without inflating the analysis pass.
const MAX_CHUNK_CHARS = 2500;

// How much of the previous chunk's translation is handed to the next chunk as
// continuity context (voice, terminology, pronouns already resolved).
const CHUNK_CONTEXT_TAIL_CHARS = 600;

class SceneTranslationService {
  /**
   * Build context-rich prompt for scene translation
   */
  async buildSceneTranslationContext(sceneId, options = {}) {
    const scene = await Scene.findByPk(sceneId, {
      include: [
        {
          model: Chapter,
          as: "Chapter",
          include: [{ model: Series, as: "Series" }],
        },
      ],
    });

    if (!scene) throw new Error(`Scene ${sceneId} not found`);
    if (!scene.rawText || !scene.rawText.trim()) {
      throw new Error(`Scene ${sceneId} has no source text`);
    }

    const chapter = scene.Chapter;
    const series = chapter.Series;

    // Get previous scene for context (if exists)
    const prevScene = await Scene.findOne({
      where: {
        chapterId: chapter.id,
        sequence: { [Op.lt]: scene.sequence },
      },
      order: [["sequence", "DESC"]],
    });

    // Get all relevant glossary terms — no cap, send everything relevant
    const { terms, glossaryText } = await sceneSmartInjection.getTermsForScene(
      sceneId,
      { limit: 200 },
    );

    // Build context
    const context = {
      seriesTitle: series.title,
      chapterNumber: chapter.number,
      chapterTitle: chapter.title,
      sceneSequence: scene.sequence,
      sceneType: scene.sceneType,
      previousContext: this._previousSceneContext(prevScene),
      glossary: glossaryText,
      terms,
    };

    const prompt = this.buildPrompt(scene.rawText, context, series.language);
    const model = await resolveModel(options.model);

    return { messages: prompt.messages, model, scene, context, prompt };
  }

  /**
   * Run translation on a scene — always single prompt, full context
   */
  async translateScene(sceneId, options = {}) {
    const { model, scene, context } =
      await this.buildSceneTranslationContext(sceneId, options);

    const language = scene.Chapter.Series.language;
    const chunks = this.splitIntoChunks(scene.rawText, options.maxChunkChars);

    console.log(
      `[Translation] Scene ${sceneId}: translating ${chunks.length} chunk(s) with ${model}`,
    );

    const translated = [];
    for (let i = 0; i < chunks.length; i++) {
      const chunkContext = this.buildChunkContext(
        context,
        chunks.length,
        i,
        translated,
      );
      const { messages } = this.buildPrompt(chunks[i], chunkContext, language);

      const cleaned = await this._translateWithRetry({
        sceneId,
        model,
        messages,
        context: chunkContext,
        sourceText: chunks[i],
        language,
        options,
      });

      translated.push(cleaned);
    }

    const stitched = translated.join("\n\n");

    // Generate context summary for NEXT scene
    const summary = await this.generateContextSummary(stitched);

    // A previous polish belongs to the previous translation: re-translating
    // invalidates it. Leaving it behind showed a finalText (and an edit list of
    // "original -> replacement" pairs) that no longer matched the translation.
    const hadPolish = Boolean(scene.finalText || (scene.polishEdits || []).length);

    await scene.update({
      translatedText: stitched,
      status: "translated",
      contextSummary: summary,
      finalText: null,
      polishEdits: [],
    });

    if (hadPolish) {
      console.log(
        `[Translation] Scene ${sceneId}: re-translated — cleared the stale polish output`,
      );
    }

    return { scene, translation: stitched };
  }

  async _translateWithRetry({
    sceneId,
    model,
    messages,
    context,
    sourceText,
    language,
    options,
  }) {
    const maxAttempts = options.retries || TRANSLATION_RETRY_ATTEMPTS;
    let lastError;
    let correctiveMessages = messages.slice();

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const content = await llmClient.chatCompletion({
          model,
          messages: correctiveMessages,
          temperature:
            options.temperature ?? config.temperature?.translation ?? 0.3,
          top_p: options.top_p ?? 0.95,
          max_tokens: options.max_tokens || MAX_OUTPUT_TOKENS,
        });

        const cleaned = this._restoreParagraphStructure(
          sourceText,
          this.stripPromptEcho(this.stripThinking(content), sourceText),
        );
        const quality = this._assessTranslationQuality(
          sourceText,
          cleaned,
          context,
          language,
          options,
        );

        if (quality.passed) {
          return cleaned;
        }

        lastError = new Error(
          `Translation quality gate failed (${quality.reason}) for scene ${sceneId}`,
        );

        if (attempt >= maxAttempts) {
          break;
        }

        correctiveMessages = [
          ...messages,
          {
            role: "user",
            content:
              `Your last translation did not pass validation: ${quality.reason}. ` +
              "Retry and preserve all key entities, numbers, and glossary terms.",
          },
        ];
      } catch (error) {
        lastError = error;
        const transient = this._isTransientError(error);

        if (!transient || attempt >= maxAttempts) {
          break;
        }

        const delayMs = TRANSLATION_RETRY_BASE_DELAY * Math.pow(2, attempt - 1);
        console.warn(
          `[Translation] Retry ${attempt}/${maxAttempts} for scene ${sceneId} in ${delayMs}ms: ${error.message}`,
        );
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }

    throw lastError || new Error(`Translation failed for scene ${sceneId}`);
  }

  _assessTranslationQuality(
    sourceText,
    translatedText,
    context,
    language,
    options = {},
  ) {
    if (!translatedText || translatedText.trim().length < 10) {
      return { passed: false, reason: "empty_output" };
    }

    // CJK characters ≈ 1 word each; English ≈ split by whitespace
    // This gives a more accurate cross-language length comparison
    const cjkCharCount = (sourceText.match(/[\u3000-\u9fff\uf900-\ufaff]/g) || []).length;
    const sourceWordEstimate = cjkCharCount > 0
      ? cjkCharCount + (sourceText.replace(/[\u3000-\u9fff\uf900-\ufaff]/g, "").match(/\S+/g) || []).length
      : (sourceText.match(/\S+/g) || []).length;
    const translatedWordCount = (translatedText.match(/\S+/g) || []).length;
    const lengthRatio = translatedWordCount / Math.max(1, sourceWordEstimate);
    const minLengthRatio =
      options.minLengthRatio || MIN_TRANSLATION_LENGTH_RATIO;

    if (lengthRatio < minLengthRatio) {
      return {
        passed: false,
        reason: `too_short ratio=${lengthRatio.toFixed(2)} threshold=${minLengthRatio}`,
      };
    }

    const malformedPatterns = [
      /^\s*\{\s*"scene_starts"/i,
      /^\s*\{\s*"extractedTerms"/i,
      /```json/i,
      /\[Thinking/i,
    ];

    if (malformedPatterns.some((pattern) => pattern.test(translatedText))) {
      return { passed: false, reason: "malformed_output" };
    }

    // Prompt echo: a confused model sometimes returns the PROMPT instead of a
    // translation (its own Series/Chapter/Scene header, the glossary block, the
    // "Translate this scene:" instruction). Observed for real: one scene's stored
    // translation began "Series: Renque ... Glossary: - [CHARACTER] ..." and the
    // length/glossary gates all passed it, because an echo is long and contains
    // every glossary term. These markers never occur in a genuine translation.
    const echoPatterns = [
      /^\s*Series:\s/m,
      /^\s*Glossary:\s*$/m,
      /^\s*-\s\[[A-Z][A-Z _-]*\]\s/m,
      /Translate this scene:/i,
      /Translate the scene below/i,
      /produce exactly one paragraph per line/i,
      /Previous Scene Summary:/i,
      /Previous Scene \(its closing lines/i,
    ];
    const echoInOutput = echoPatterns.some((pattern) => pattern.test(translatedText));
    const echoInSource = echoPatterns.some((pattern) => pattern.test(sourceText));
    if (echoInOutput && !echoInSource) {
      return { passed: false, reason: "prompt_echo" };
    }

    const coverage = this._calculateGlossaryCoverage(
      sourceText,
      translatedText,
      context.terms || [],
      language,
    );

    const minGlossaryCoverage =
      options.minGlossaryCoverage ?? MIN_GLOSSARY_COVERAGE;
    if (coverage.applicable > 0 && coverage.ratio < minGlossaryCoverage) {
      return {
        passed: false,
        reason: `low_glossary_coverage ratio=${coverage.ratio.toFixed(2)} threshold=${minGlossaryCoverage}`,
      };
    }

    return { passed: true, reason: "ok", coverage };
  }

  _calculateGlossaryCoverage(sourceText, translatedText, terms, language) {
    if (!Array.isArray(terms) || !terms.length) {
      return { applicable: 0, matched: 0, ratio: 1 };
    }

    const sourceField = language === "ja" ? "termJa" : "termZh";
    const normalizedTarget = this._normalizeForComparison(translatedText);

    let applicable = 0;
    let matched = 0;

    for (const term of terms.slice(0, 40)) {
      const sourceTerm = term[sourceField] || term.canonicalForm;
      const englishTerm = term.termEn;
      if (!sourceTerm || !englishTerm) continue;
      if (!sourceText.includes(sourceTerm)) continue;

      applicable += 1;
      if (
        normalizedTarget.includes(this._normalizeForComparison(englishTerm))
      ) {
        matched += 1;
      }
    }

    return {
      applicable,
      matched,
      ratio: applicable ? matched / applicable : 1,
    };
  }

  _normalizeForComparison(text) {
    if (!text || typeof text !== "string") return "";
    return text
      .normalize("NFKC")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .replace(/[.,!?;:"'()\[\]{}<>\-_/\\]/g, "")
      .trim();
  }

  _isTransientError(error) {
    const message = (error?.message || "").toLowerCase();
    return (
      message.includes("timeout") ||
      message.includes("temporarily") ||
      message.includes("unavailable") ||
      message.includes("econn") ||
      message.includes("429") ||
      message.includes("503")
    );
  }

  buildPrompt(rawText, context, language) {
    const languageName = language === "ja" ? "Japanese" : "Chinese";

    const systemPrompt = `You are an expert literary translator. Translate the provided scene from ${languageName} to English.

Key principles:
- Preserve narrative voice and character personality
- Maintain scene pacing and tension
- Use provided glossary for consistent terminology
- Adapt cultural references naturally for English readers
- Keep dialogue natural and character-appropriate
- Translate sexual and violent content literally and at full intensity: do not soften, euphemise, censor or fade out

Format rules (strict):
- Keep the paragraph layout identical to the source: every source line becomes its own paragraph, separated by a blank line
- Do not merge lines, do not split a line into extra paragraphs, do not add or drop paragraphs, do not reorder content
- Output only the translation: no headings, labels, commentary or notes

${HOUSE_STYLE}`;

    const userParts = [
      `Series: ${context.seriesTitle}`,
      `Chapter ${context.chapterNumber}: ${context.chapterTitle}`,
      `Scene ${context.sceneSequence} (${context.sceneType})`,
    ];

    if (context.previousContext) {
      userParts.push(
        `Previous Scene (its closing lines, for continuity only — do not retranslate, repeat or continue them):\n${context.previousContext}`,
      );
    }

    if (context.glossary) {
      userParts.push(`Glossary:\n${context.glossary}`);
    }

    // Chunked translation: the scene was too large for one request, so this prompt
    // carries one part of it. Tell the model explicitly what is expected, otherwise
    // it tends to summarise, add headings, or retranslate the preceding text.
    if (context.chunkInfo && context.chunkInfo.total > 1) {
      userParts.push(
        `This is part ${context.chunkInfo.index} of ${context.chunkInfo.total} of one continuous scene, ` +
          `split only because of its length. Translate ONLY the passage given at the end. ` +
          `Do not summarise it, do not add headings, labels or commentary, and do not repeat ` +
          `anything from the preceding text.`,
      );
    }

    if (context.previousChunkTail) {
      userParts.push(
        `Preceding part of this scene, already translated (for continuity and voice only — do NOT retranslate it):\n${context.previousChunkTail}`,
      );
    }

    // Present the source one line per paragraph. Measured (3 scenes x 2 reps, the
    // app's temperature): the raw block got the paragraph grid right 3 of 6 times,
    // this presentation 6 of 6, with identical glossary/length and no artifacts.
    // The numbered variant ("[1] line") also scored 6/6 but the model copied the
    // numbers into the prose 4 times out of 6, so it is not used.
    const sourceLines = (rawText || "")
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
    const presentedSource = sourceLines.length ? sourceLines.join("\n\n") : rawText;
    userParts.push(
      "Translate the scene below. Each of its lines is one paragraph: produce exactly one paragraph " +
        `per line, in the same order, separated by a blank line.\n\n${presentedSource}`,
    );

    const messages = [
      { role: "system", content: systemPrompt },
      { role: "user", content: userParts.join("\n\n") },
    ];

    return {
      messages,
      sourceText: rawText,
    };
  }

  /**
   * Split a scene's source text into translation chunks at paragraph boundaries.
   * Paragraphs are never split unless a single one exceeds the budget on its own.
   */
  splitIntoChunks(rawText, maxChars = MAX_CHUNK_CHARS) {
    const text = (rawText || "").trim();
    if (!text) return [];

    // Client-supplied sizes are clamped: a tiny value would fan a scene out into
    // hundreds of requests.
    const requested = Number(maxChars);
    const budget = Number.isFinite(requested)
      ? Math.min(Math.max(requested, 500), 20000)
      : MAX_CHUNK_CHARS;

    if (text.length <= budget) return [text];

    const paragraphs = text
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean);

    const chunks = [];
    let current = "";

    for (const paragraph of paragraphs) {
      if (paragraph.length > budget) {
        if (current) {
          chunks.push(current);
          current = "";
        }
        chunks.push(...this._splitOversizedParagraph(paragraph, budget));
        continue;
      }

      if (current && current.length + paragraph.length + 2 > budget) {
        chunks.push(current);
        current = paragraph;
      } else {
        current = current ? `${current}\n\n${paragraph}` : paragraph;
      }
    }

    if (current) chunks.push(current);
    return chunks;
  }

  _splitOversizedParagraph(paragraph, maxChars) {
    // Preserve the source's line structure: pack WHOLE LINES into pieces first and
    // keep the newlines between them, so the paragraph layout survives chunking.
    // Only a single line that is itself larger than the budget falls back to
    // sentence packing (see _packSentences).
    const lines = paragraph
      .split(/\n/)
      .map((l) => l.trimEnd())
      .filter((l) => l.trim());

    const out = [];
    let current = "";

    for (const line of lines) {
      if (line.length > maxChars) {
        if (current) {
          out.push(current);
          current = "";
        }
        out.push(...this._packSentences(line, maxChars));
        continue;
      }

      if (current && current.length + line.length + 1 > maxChars) {
        out.push(current);
        current = line;
      } else {
        current = current ? `${current}\n${line}` : line;
      }
    }

    if (current) out.push(current);
    return out;
  }

  _packSentences(text, maxChars) {
    // Sentence-aware greedy packing; falls back to fixed windows if a single
    // sentence is still larger than the budget (huge run-on lines).
    const sentences = text
      .split(/(?<=[。！？…”」』!?.])\s*/)
      .filter((s) => s && s.length);

    const out = [];
    let current = "";

    for (const sentence of sentences) {
      if (sentence.length > maxChars) {
        if (current) {
          out.push(current);
          current = "";
        }
        for (let i = 0; i < sentence.length; i += maxChars) {
          out.push(sentence.slice(i, i + maxChars));
        }
        continue;
      }

      if (current && current.length + sentence.length > maxChars) {
        out.push(current);
        current = sentence;
      } else {
        current = current ? current + sentence : sentence;
      }
    }

    if (current) out.push(current);
    return out;
  }

  /**
   * Context for one chunk of a scene: the parent's full context (analysis, glossary,
   * series info) plus which part this is and the tail of the previous translation.
   */
  buildChunkContext(baseContext, total, index, translatedSoFar) {
    const previous = translatedSoFar.length
      ? translatedSoFar[translatedSoFar.length - 1]
      : "";
    return {
      ...baseContext,
      chunkInfo: total > 1 ? { index: index + 1, total } : null,
      previousChunkTail: previous
        ? previous.slice(-CHUNK_CONTEXT_TAIL_CHARS)
        : null,
    };
  }

  /**
   * Context handed to the NEXT scene. Always derived from the previous scene's
   * current translation rather than from the stored `contextSummary` column:
   * that column was written by an older algorithm (a 250-char cut of the scene's
   * OPENING) and, after one prompt-echo failure, by a polluted translation. A
   * stale row handed the next prompt a fragment like `"Ahh.` — a dangling quote,
   * which is what made the model echo the prompt instead of translating.
   */
  _previousSceneContext(prevScene) {
    if (!prevScene) return null;

    const text = (prevScene.translatedText || "").trim();
    if (text) {
      return this.generateContextSummary(text) || null;
    }

    // Nothing translated yet: fall back to whatever was stored.
    const stored = (prevScene.contextSummary || "").trim();
    return stored || null;
  }

  /**
   * Digest of a finished scene, carried into the NEXT scene's prompt as context
   * and shown in the Scene Context panel.
   *
   * It is taken from the ENDING of the text: the seam is what the next scene has
   * to continue from. The previous version kept the first two sentences (the
   * OPENING of the scene) cut at 250 chars, so it described how the scene began
   * and dropped everything that had just happened.
   *
   * Deterministic on purpose — no extra LLM call per scene (the analyze pass was
   * removed precisely because a per-scene summary was not worth its cost).
   */
  generateContextSummary(text) {
    const paragraphs = (text || "")
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (paragraphs.length === 0) return "";

    const MAX = 600;
    // Whole trailing paragraphs only. The old code cut the OPENING at 250 chars,
    // which is how the next prompt ended up carrying fragments like `"Ahh.` with a
    // dangling quote — the suspected trigger for a model to echo the prompt.
    const taken = [];
    let total = 0;
    for (let i = paragraphs.length - 1; i >= 0; i--) {
      const p = paragraphs[i];
      if (taken.length && total + p.length + 2 > MAX) break;
      taken.unshift(p);
      total += p.length + 2;
    }

    let summary = taken.join("\n\n");

    // A short trailing paragraph ("To be continued") can stop the loop before the
    // budget is anywhere near used, leaving a stub that carries no context. Pull the
    // preceding paragraph in and let the sentence trimmer below cut it down.
    if (summary.length < MAX / 2 && taken.length < paragraphs.length) {
      const previous = paragraphs[paragraphs.length - taken.length - 1];
      taken.unshift(previous);
      summary = taken.join("\n\n");
    }

    if (summary.length > MAX) {
      // A single paragraph longer than the budget: keep whole sentences.
      const sentences = summary.match(/[^.!?…]+[.!?…]+["'”’]?|[^.!?…]+$/g) || [summary];
      let acc = "";
      for (const sentence of sentences) {
        if (acc && acc.length + sentence.length > MAX) break;
        acc += sentence;
      }
      summary = acc.trim() || summary.slice(0, MAX);

      // Never hand the next prompt an unbalanced quotation.
      const quotes = (summary.match(/["“”]/g) || []).length;
      if (quotes % 2 === 1) {
        const lastQuote = Math.max(
          summary.lastIndexOf('"'),
          summary.lastIndexOf("“"),
          summary.lastIndexOf("”"),
        );
        if (lastQuote > 0) summary = summary.slice(0, lastQuote).trim();
      }
    }

    return summary;
  }

  /**
   * Re-paragraphs a translated chunk so it has one paragraph per source line.
   * Implementation lives in ./paragraphStructure (shared with the polish pass,
   * which writes its own text). See that module for why this is mechanical.
   */
  _restoreParagraphStructure(sourceText, translatedText) {
    return paragraphStructure.restore(sourceText, translatedText);
  }

  /**
   * Some generations come back with the PROMPT echoed first and the real
   * translation after it. Observed on Hy-MT3-30B-A3B (~2 runs in 3 on a short
   * scene): the output began "Series: Renque … Glossary: - [CHARACTER] …" and then
   * carried the complete, correct translation of the scene. The echo announces
   * itself with the prompt's own scaffolding, and in every observed case the
   * translation followed the final "Translate this scene:" marker — so cut that
   * prefix and keep the work instead of discarding a ~200 s generation.
   *
   * Returns the text unchanged when there is nothing to strip (or when the marker
   * legitimately occurs in the source); the quality gate still rejects an echo
   * that cannot be repaired this way.
   */
  stripPromptEcho(text, sourceText = "") {
    if (!text) return text;

    const markers = [
      /^\s*Series:\s/m,
      /^\s*Glossary:\s*$/m,
      /^\s*-\s\[[A-Z][A-Z _-]*\]\s/m,
      /Translate this scene:/i,
      /Translate the scene below/i,
      /produce exactly one paragraph per line/i,
      /Previous Scene/i,
    ];
    const echoed = markers.some(
      (pattern) => pattern.test(text) && !pattern.test(sourceText),
    );
    if (!echoed) return text;

    // Where the prompt ends and the translation begins. Several candidate
    // boundaries, tried latest-first, each accepted only if what follows is clean:
    // the end of the source-presentation instruction ("…separated by a blank
    // line."), the instruction's lead-in (older prompt wording), or — when the
    // echo reproduced the source too — the last source line. Cutting at the
    // lead-in was not enough: the rest of the instruction stayed in the tail and
    // made the tail look like an echo, so nothing was repaired and the gate
    // discarded the whole generation.
    const candidates = [];
    for (const marker of [
      "separated by a blank line.",
      "translate the scene below",
      "translate this scene:",
    ]) {
      const at = text.toLowerCase().lastIndexOf(marker);
      if (at !== -1) candidates.push(at + marker.length);
    }
    const sourceLines = (sourceText || "")
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean);
    const lastSourceLine = sourceLines[sourceLines.length - 1];
    if (lastSourceLine) {
      const at = text.lastIndexOf(lastSourceLine);
      if (at !== -1) candidates.push(at + lastSourceLine.length);
    }

    candidates.sort((a, b) => b - a);
    for (const cut of candidates) {
      const tail = text.slice(cut).trim();
      const tailIsClean = !markers.some(
        (pattern) => pattern.test(tail) && !pattern.test(sourceText),
      );
      if (tail.length > 200 && tailIsClean) return tail;
    }

    return text; // unrepairable — the gate rejects it as prompt_echo
  }

  stripThinking(text) {
    return (text || "")
      .replace(/<think>[\s\S]*?<\/think>/g, "")
      .replace(/<think>[\s\S]*/g, "")
      .replace(/<analysis>[\s\S]*?<\/analysis>/g, "")
      .replace(/<analysis>[\s\S]*/g, "")
      .replace(/\[Thinking.*?\]/gi, "")
      .replace(/\[Thinking[\s\S]*/gi, "")
      .replace(/```(?:json|text)?/gi, "")
      .replace(/```/g, "")
      .trim();
  }
}

module.exports = new SceneTranslationService();
