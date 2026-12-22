"use strict";

/**
 * Tests for backend/services/chapterSplitService.js (Task 3 of the OCR import plan).
 *
 * Run: node backend/scripts/test_chapter_split.js
 * Exits non-zero on the first failed assertion.
 */

const assert = require("assert");
const path = require("path");

const {
  proposeSplit,
  stripFurniture,
  isHeading,
} = require(path.join(__dirname, "..", "services", "chapterSplitService.js"));

const FILL = "他慢慢地睁开眼睛，看见天花板上有一道细细的裂缝。".repeat(10);

function pagesFrom(spec) {
  return spec.map(([page, text], i) => ({
    page,
    text,
    chars: text.length,
    flags: i === 0 ? [] : [],
  }));
}

let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ok  ${name}`);
  } catch (error) {
    console.error(`FAIL  ${name}\n      ${error.message}`);
    process.exitCode = 1;
  }
}

// ---------------------------------------------------------------- zh: three chapters
const zhPages = pagesFrom([
  [1, `第1章　觉醒\n${FILL}`],
  [2, FILL],
  [3, `第2章　离去\n${FILL}`],
  [4, FILL],
  [5, `第3章　归来\n${FILL}`],
  [6, FILL],
]);

check("zh: 3 chapters with the expected titles", () => {
  const chapters = proposeSplit(zhPages, { language: "zh" });
  assert.strictEqual(chapters.length, 3, `got ${chapters.length}`);
  assert.deepStrictEqual(
    chapters.map((c) => c.title),
    ["第1章　觉醒", "第2章　离去", "第3章　归来"],
  );
});

check("zh: page ranges are 1-2, 3-4, 5-6", () => {
  const chapters = proposeSplit(zhPages, { language: "zh" });
  assert.deepStrictEqual(
    chapters.map((c) => [c.startPage, c.endPage]),
    [[1, 2], [3, 4], [5, 6]],
  );
});

check("zh: chapter text starts at its heading and no line is lost", () => {
  const chapters = proposeSplit(zhPages, { language: "zh" });
  const total = chapters.reduce((sum, c) => sum + c.text.replace(/\n/g, "").length, 0);
  const source = zhPages.reduce((sum, p) => sum + p.text.replace(/\n/g, "").length, 0);
  assert.strictEqual(total, source, `${total} chars kept of ${source}`);
  assert.ok(chapters[1].text.startsWith("第2章"), "chapter 2 should open on its heading");
});

// ---------------------------------------------------------------- ja: prologue + 2 episodes
const jaPages = pagesFrom([
  [1, `プロローグ\n${FILL}\n彼女は窓辺に立っていた。`],
  [2, `第一話　出会い\n${FILL}`],
  [3, `第二話　別れ\n${FILL}`],
]);

check("ja: プロローグ + 第一話 + 第二話 = 3 chapters", () => {
  const chapters = proposeSplit(jaPages, { language: "ja" });
  assert.strictEqual(chapters.length, 3, `got ${chapters.length}`);
  assert.deepStrictEqual(chapters.map((c) => c.title), ["プロローグ", "第一話　出会い", "第二話　別れ"]);
});

check("ja: a horizontal prose page is not mistaken for a heading", () => {
  assert.strictEqual(isHeading("彼女は窓辺に立っていた。", "ja"), false);
  assert.strictEqual(isHeading("第一話　出会い", "ja"), true);
});

// ---------------------------------------------------------------- no headings
const flatPages = pagesFrom([
  [1, `${FILL}\n${FILL}`],
  [2, `${FILL}\n${FILL}`],
  [3, `${FILL}\n${FILL}`],
]);

check("no headings: one chapter, flagged no-headings", () => {
  const chapters = proposeSplit(flatPages, { language: "zh" });
  assert.strictEqual(chapters.length, 1, `got ${chapters.length}`);
  assert.deepStrictEqual([chapters[0].startPage, chapters[0].endPage], [1, 3]);
  assert.ok(chapters[0].warnings.includes("no-headings"), JSON.stringify(chapters[0].warnings));
  assert.strictEqual(chapters[0].title, "");
});

// ---------------------------------------------------------------- furniture
const twelve = [];
for (let page = 1; page <= 12; page += 1) {
  twelve.push({
    page,
    text: `COMFORT EQUIPMENT\n${FILL}\n${page}`,
    chars: 0,
    flags: [],
  });
}

check("furniture: folio lines stripped from all 12 pages", () => {
  const cleaned = stripFurniture(twelve);
  const stillNumbered = cleaned.filter((p) => /^\s*\d{1,4}\s*$/.test(p.text.split("\n").at(-1)));
  assert.strictEqual(stillNumbered.length, 0, `${stillNumbered.length} pages kept a page number`);
});

check("furniture: a running head repeated on 12/12 pages is dropped", () => {
  const cleaned = stripFurniture(twelve);
  assert.strictEqual(cleaned.filter((p) => p.text.includes("COMFORT EQUIPMENT")).length, 0);
});

check("furniture: the same line mid-page is kept (it can be real dialogue)", () => {
  const pages = twelve.slice(0, 6).map((p, i) => ({
    ...p,
    text: i === 2 ? `COMFORT EQUIPMENT\n${FILL}\nCOMFORT EQUIPMENT\n${FILL}\n${p.page}` : p.text,
  }));
  const cleaned = stripFurniture(pages);
  const middle = cleaned[2].text.split("\n").filter((l) => l.includes("COMFORT EQUIPMENT"));
  assert.strictEqual(middle.length, 1, "the mid-page copy should survive");
});

// ---------------------------------------------------------------- warnings
check("warnings: a tiny chapter is flagged", () => {
  const pages = pagesFrom([
    [1, `第1章　短い\n短い。`],
    [2, `第2章　本編\n${FILL}`],
  ]);
  const chapters = proposeSplit(pages, { language: "ja" });
  assert.ok(chapters[0].warnings.includes("tiny-chapter"), JSON.stringify(chapters[0].warnings));
  assert.ok(!chapters[1].warnings.includes("tiny-chapter"), JSON.stringify(chapters[1].warnings));
});

check("warnings: an empty page inside a chapter is named, low-conf pages listed", () => {
  const pages = [
    { page: 1, text: `第1章　本編\n${FILL}`, chars: 0, flags: [] },
    { page: 2, text: "", chars: 0, flags: ["empty"] },
    { page: 3, text: FILL, chars: 0, flags: ["low-conf"] },
  ];
  const chapters = proposeSplit(pages, { language: "zh" });
  assert.strictEqual(chapters.length, 1);
  assert.ok(chapters[0].warnings.includes("empty-page:2"), JSON.stringify(chapters[0].warnings));
  assert.ok(chapters[0].warnings.includes("low-conf-pages:3"), JSON.stringify(chapters[0].warnings));
});

// ---------------------------------------------------------------- edge cases
check("empty input returns no chapters", () => {
  assert.deepStrictEqual(proposeSplit([], { language: "zh" }), []);
});

check("front matter before the first heading keeps its own chapter", () => {
  const pages = pagesFrom([
    [1, `蔵王　ZAGOU\n${FILL}`],
    [2, `第1章　本編\n${FILL}`],
  ]);
  const chapters = proposeSplit(pages, { language: "ja" });
  assert.strictEqual(chapters.length, 2, `got ${chapters.length}`);
  assert.ok(chapters[0].warnings.includes("front-matter"), JSON.stringify(chapters[0].warnings));
  assert.strictEqual(chapters[0].title, "");
  assert.strictEqual(chapters[1].title, "第1章　本編");
});

check("two headings on one page split at line level", () => {
  const pages = pagesFrom([[1, `第1章　一\n${FILL}\n第2章　二\n${FILL}`]]);
  const chapters = proposeSplit(pages, { language: "ja" });
  assert.strictEqual(chapters.length, 2, `got ${chapters.length}`);
  assert.deepStrictEqual(chapters.map((c) => [c.startPage, c.endPage]), [[1, 1], [1, 1]]);
});

console.log(`\n${passed} checks passed${process.exitCode ? ", some FAILED" : ""}`);
