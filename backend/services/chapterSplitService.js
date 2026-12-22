"use strict";

/**
 * Chapter-split proposal for imported pages (Task 3 of
 * docs/plans/2026-12-22-ocr-import.md, decision D5).
 *
 * Pure: takes the OCR'd page records and returns a *proposal* the user confirms or
 * edits in the preview. Nothing here writes to the database.
 *
 * Input  pages: [{ page, text, chars?, flags? }]   (page is 1-based, any order)
 * Output      : [{ title, startPage, endPage, chars, text, warnings: [] }]
 *
 * The user-visible contract: a heading line starts a chapter; everything up to the next
 * heading belongs to it. No headings at all means one chapter for the file, flagged
 * `no-headings` so the UI can say so instead of silently shipping a single blob.
 */

const MAX_HEADING_LEN = 40;
const TINY_CHAPTER = 200;
const REPEAT_RATIO = 0.6;
// Fewer pages than this and "repeated first/last line" is not evidence of a running head.
const MIN_PAGES_FOR_REPEATS = 4;

const PAGE_NUMBER_RE = /^[\s\-—–]*(?:\d{1,4}|[０-９]{1,4})[\s\-—–]*$/u;

const HEADINGS = {
  zh: [
    /^第\s*[0-9０-９零一二三四五六七八九十百千两]{1,6}\s*[章回节話话卷]/u,
    /^(序章|序言|楔子|尾声|尾聲|后记|後記|番外|终章|終章)/u,
  ],
  ja: [
    /^第\s*[0-9０-９一二三四五六七八九十百千]{1,6}\s*[章話话]/u,
    /^(プロローグ|エピローグ|あとがき|幕間|幕後|番外編)/u,
  ],
};

function normalizeLanguage(language) {
  const value = String(language || "zh").toLowerCase();
  return value.startsWith("ja") || value === "jp" ? "ja" : "zh";
}

function normalizeLine(line) {
  // Collapse ASCII whitespace only: CJK chapter titles are separated by an
  // ideographic space (第1章　觉醒) and that gap is part of the title.
  return String(line || "").replace(/[ \t\r\n]+/gu, " ").trim();
}

function bump(map, key) {
  map.set(key, (map.get(key) || 0) + 1);
}

/**
 * Remove page furniture copied off the page by OCR:
 *  - folio lines (a bare page number), anywhere on the page;
 *  - a running head/footer: a short line that shows up as the first or last line of
 *    most pages. Only considered when there are enough pages to tell.
 */
function stripFurniture(pages) {
  const rows = [...pages]
    .sort((a, b) => a.page - b.page)
    .map((p) => ({ ...p, lines: String(p.text || "").split(/\r?\n/u) }));

  for (const row of rows) {
    row.lines = row.lines.filter((line) => !PAGE_NUMBER_RE.test(line));
  }

  if (rows.length >= MIN_PAGES_FOR_REPEATS) {
    const firsts = new Map();
    const lasts = new Map();
    for (const row of rows) {
      const filled = row.lines.filter((line) => line.trim());
      if (!filled.length) continue;
      bump(firsts, normalizeLine(filled[0]));
      bump(lasts, normalizeLine(filled[filled.length - 1]));
    }

    const threshold = Math.ceil(rows.length * REPEAT_RATIO);
    const repeated = new Set();
    for (const [line, count] of [...firsts, ...lasts]) {
      if (count >= threshold && line.length <= MAX_HEADING_LEN) repeated.add(line);
    }

    if (repeated.size) {
      for (const row of rows) {
        const filled = row.lines
          .map((line, i) => ({ line, i }))
          .filter((entry) => entry.line.trim());
        if (!filled.length) continue;

        // Drop by POSITION, not by value: the same short line can appear mid-page as
        // real dialogue, and a value-based filter would take that copy too.
        const drop = new Set();
        const firstIdx = filled[0].i;
        const lastIdx = filled[filled.length - 1].i;
        if (repeated.has(normalizeLine(row.lines[firstIdx]))) drop.add(firstIdx);
        if (lastIdx !== firstIdx && repeated.has(normalizeLine(row.lines[lastIdx]))) {
          drop.add(lastIdx);
        }
        row.lines = row.lines.filter((_, i) => !drop.has(i));
      }
    }
  }

  return rows.map((row) => ({ ...row, text: row.lines.join("\n"), lines: undefined }));
}

function headingPatterns(language) {
  return HEADINGS[normalizeLanguage(language)];
}

function isHeading(line, language) {
  const text = normalizeLine(line);
  if (!text || text.length > MAX_HEADING_LEN) return false;
  return headingPatterns(language).some((re) => re.test(text));
}

/**
 * @param {Array<{page:number,text:string,flags?:string[]}>} pages
 * @param {{language?: string}} [options]
 */
function proposeSplit(pages, options = {}) {
  const language = normalizeLanguage(options.language);
  const cleaned = stripFurniture(pages);
  if (!cleaned.length) return [];

  // One flat line list carrying where each line came from: two headings can sit on the
  // same page, so a chapter boundary has to be found at line level, not page level.
  const flat = [];
  for (const row of cleaned) {
    for (const line of String(row.text || "").split(/\r?\n/u)) {
      if (!line.trim()) continue;
      flat.push({ page: row.page, text: line });
    }
  }
  if (!flat.length) return [];

  const flagsByPage = new Map(cleaned.map((row) => [row.page, row.flags || []]));
  const headingAt = [];
  flat.forEach((item, index) => {
    if (isHeading(item.text, language)) headingAt.push(index);
  });

  const warnings = (startPage, endPage, chars) => {
    const notes = [];
    if (chars < TINY_CHAPTER) notes.push("tiny-chapter");
    const emptyPages = [];
    const lowConf = [];
    for (let page = startPage; page <= endPage; page += 1) {
      const row = cleaned.find((r) => r.page === page);
      if (!row || !row.text.trim()) emptyPages.push(page);
      if ((flagsByPage.get(page) || []).includes("low-conf")) lowConf.push(page);
    }
    if (emptyPages.length) notes.push(`empty-page:${emptyPages.join(",")}`);
    if (lowConf.length) notes.push(`low-conf-pages:${lowConf.join(",")}`);
    return notes;
  };

  const slice = (from, to) => {
    const items = flat.slice(from, to);
    const text = items.map((item) => item.text).join("\n");
    return {
      startPage: items[0].page,
      endPage: items[items.length - 1].page,
      chars: text.length,
      text,
    };
  };

  if (!headingAt.length) {
    const body = slice(0, flat.length);
    return [{
      title: "",
      ...body,
      warnings: ["no-headings", ...warnings(body.startPage, body.endPage, body.chars)],
    }];
  }

  const chapters = [];
  // Anything before the first heading (title page, credits) becomes its own chapter
  // rather than being dropped.
  if (headingAt[0] > 0) {
    const body = slice(0, headingAt[0]);
    chapters.push({ title: "", ...body, warnings: ["front-matter", ...warnings(body.startPage, body.endPage, body.chars)] });
  }
  headingAt.forEach((index, i) => {
    const end = i + 1 < headingAt.length ? headingAt[i + 1] : flat.length;
    const body = slice(index, end);
    chapters.push({
      title: normalizeLine(flat[index].text),
      ...body,
      warnings: warnings(body.startPage, body.endPage, body.chars),
    });
  });

  return chapters;
}

module.exports = { proposeSplit, stripFurniture, isHeading, normalizeLanguage };
