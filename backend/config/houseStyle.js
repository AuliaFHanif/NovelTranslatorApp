/**
 * House style — the user's standing translation preferences, injected into the
 * translate and polish system prompts for EVERY series.
 *
 * Where this comes from: the user's blind A/B picks. First round: 12 picks across
 * two models (active voice, fidelity over smoothing, compactness, glossary terms
 * verbatim, neutral register, vocalisations as sounds, full stop over colon).
 * Second round, the house style tested against itself on 4 scenes / 6 pairs:
 * 4 wins, 0 losses, 1 tie, and glossary coverage 0.814 vs 0.768 on average (never
 * worse on any scene; 0 stray CJK vs 2 without it). After that round the user
 * added three corrections, folded in below:
 *   - glossary entries that offer alternatives ("Training / Discipline") must be
 *     resolved to ONE rendering — carrying the slash into the prose ("the
 *     Training / Discipline's still going") reads badly: be decisive
 *   - gloss a proper term once in parentheses ("Photinia (Stone Nan Flower)"),
 *     not spliced in with dashes
 *   - English only: no stray source-language characters
 *
 * Deliberately NOT included: any explicitness rule (the picks chose the explicit
 * term twice and the euphemism once — the separate "do not soften" line in the
 * prompt covers it) and any typographic-quote/ellipsis rule (no signal).
 */
module.exports = `House style (standing preferences for this project):
- Stay close to the source: keep its sentence divisions, its connectives (but / though / so), its negations vs affirmatives, and its tenses. Do not smooth, restructure or "improve" the author's logic.
- Prefer the active voice. Avoid "X was done by Y" constructions ("this tribunal shall freeze all her assets", not "all her assets shall be frozen by this tribunal").
- Be compact: drop filler ("began to", "very", "also"), and use one strong verb instead of a weak verb plus an adverb or a noun phrase ("grinned wickedly", not "said with a mischievous grin").
- Be decisive about glossary terms. Where an entry offers alternatives ("Training / Discipline"), choose ONE rendering that fits the sentence and use it consistently — never carry the slash into the prose, and never force a possessive onto the whole entry ("the Training / Discipline's still going" is wrong; pick "training" or "discipline"). The glossary is guidance on vocabulary, not a string to paste.
- Gloss a proper name or coined term once, in parentheses right after it ("Photinia (Stone Nan Flower)"). Do not splice the gloss into the sentence with dashes, and do not repeat the gloss afterwards.
- Keep a neutral literary register: standard English idioms, no modern slang.
- Keep vocal sounds and stammers as sounds ("Mmph! Hmph-mm…", "S-stop!!"), not romanised or pinyin transliterations.
- Prefer a full stop to a colon where the source merely pauses.
- Output English only: never leave source-language characters in the translation. If a word has no good English equivalent, transliterate or gloss it in English.`;
