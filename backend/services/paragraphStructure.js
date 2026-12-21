/**
 * Deterministic paragraph structure for translated scenes.
 *
 * Paragraph breaks are content: a source scene is one paragraph per line, and the
 * translate prompt asks for exactly that back. The model honours it only sometimes
 * — measured across chapter 2, 2 of 7 scenes matched; one scene's 60 source lines
 * came back as 5 paragraphs of ~4,000 characters each, another's 8 lines as a
 * single block. A 4,000-character paragraph is unreadable on a phone, so the
 * structure is restored mechanically instead of being hoped for.
 *
 * How: the translated text is cut into units a paragraph may start between (a
 * sentence, or a whole quoted speech — never inside one), then each unit is
 * bucketed into the source line whose character span covers the unit's position.
 * Character share tracks translation length closely; sentence counts do not.
 *
 * The alignment is approximate by nature (zh/ja → en reorders clauses), so it is
 * only applied when the model's own structure is clearly broken; a text within
 * ~20% of the source line count is left exactly as the model wrote it. It never
 * drops characters.
 */

const TERMINATORS = ".!?…";
const TRAILING = "”’\"')]}";

/**
 * Split translated prose into units a paragraph boundary may fall between.
 * A quotation is atomic: cutting one speaker's line in half reads as two speakers.
 */
function splitStructureUnits(text) {
  const t = (text || "").replace(/\s+/g, " ").trim();
  if (!t) return [];

  const units = [];
  let buffer = "";
  let inQuote = false;

  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    buffer += ch;

    if (ch === "“" || ch === "«" || ch === "„") inQuote = true;
    else if (ch === "”" || ch === "»") inQuote = false;
    else if (ch === '"') inQuote = !inQuote;

    if (TERMINATORS.includes(ch) && !inQuote) {
      while (i + 1 < t.length && TERMINATORS.includes(t[i + 1])) {
        buffer += t[++i];
      }
      while (i + 1 < t.length && TRAILING.includes(t[i + 1])) {
        buffer += t[++i];
      }
      units.push(buffer.trim());
      buffer = "";
      while (i + 1 < t.length && t[i + 1] === " ") i++;
    }
  }

  if (buffer.trim()) units.push(buffer.trim());
  return units.filter(Boolean);
}

/**
 * Re-paragraph `translatedText` so it has one paragraph per source line.
 * Returns the text unchanged whenever there is nothing to fix or nothing to fix it
 * with (single-line source, already aligned, too few units, empty buckets).
 */
function restore(sourceText, translatedText) {
  if (!translatedText) return translatedText;

  const sourceLines = (sourceText || "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const outParagraphs = translatedText
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (sourceLines.length <= 1 || outParagraphs.length === sourceLines.length) {
    return translatedText;
  }

  // Only step in when the structure is actually broken.
  const drift = Math.abs(outParagraphs.length - sourceLines.length);
  if (drift <= Math.max(2, Math.round(sourceLines.length * 0.2))) {
    return translatedText;
  }

  const units = splitStructureUnits(outParagraphs.join(" "));
  if (units.length < 2 || units.length < sourceLines.length / 2) {
    return translatedText;
  }

  const srcLens = sourceLines.map((l) => l.replace(/\s/g, "").length);
  const totalSrc = srcLens.reduce((a, b) => a + b, 0) || 1;
  const srcBounds = [];
  let srcAcc = 0;
  for (const len of srcLens) {
    srcAcc += len;
    srcBounds.push(srcAcc / totalSrc);
  }

  const unitLens = units.map((u) => u.length);
  const totalOut = unitLens.reduce((a, b) => a + b, 0) || 1;

  const buckets = sourceLines.map(() => []);
  let outAcc = 0;
  for (let i = 0; i < units.length; i++) {
    const centre = (outAcc + unitLens[i] / 2) / totalOut;
    outAcc += unitLens[i];
    let line = srcBounds.findIndex((bound) => centre <= bound);
    if (line === -1) line = sourceLines.length - 1;
    buckets[line].push(units[i]);
  }

  // A source line too short to own a unit leaves its bucket empty; it simply
  // contributes no paragraph (its translation sits in a neighbour's bucket).
  const groups = [];
  for (const bucket of buckets) {
    if (bucket.length) groups.push(bucket.join(" ").trim());
  }
  if (!groups.length) return translatedText;

  // Anything bucketed before the first non-empty group would be lost; prepend it.
  const firstFilled = buckets.findIndex((b) => b.length);
  if (firstFilled > 0) {
    const orphan = buckets.slice(0, firstFilled).flat().join(" ").trim();
    if (orphan) groups[0] = `${orphan} ${groups[0]}`.trim();
  }

  return groups.join("\n\n");
}

module.exports = { restore, splitStructureUnits };
