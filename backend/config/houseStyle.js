/**
 * House style — the user's standing translation preferences, injected into the
 * translate and polish system prompts for EVERY series.
 *
 * Where this comes from: 12 blind A/B picks across two models (see the
 * novel-translation-app skill: "What the measurements say about context
 * injection"). Each rule below is a pattern that recurred in the picks:
 *
 *   active voice over passive   — "this tribunal shall freeze all her assets"
 *                                 beat "all her assets shall be frozen by this tribunal"
 *   fidelity over smoothing     — "couldn't disobey" beat "had to obey ... no defiance
 *                                 allowed"; "but as a seasoned veteran" kept the source's
 *                                 转折; "wouldn't calm down that quickly" beat "couldn't
 *                                 be tamed in a hurry"
 *   compactness                 — "struggled" beat "began to struggle"; "grinned wickedly"
 *                                 beat "said with a mischievous grin"; filler dropped
 *   glossary terms verbatim     — "'Tra—Training / Discipline?'" beat "'Trai—training?'"
 *   neutral register            — "That's the spirit!" beat "Now that's the vibe!"
 *   vocalisations as sounds     — "Mmph! Hmph-mm…" beat "Heng en…" (a pinyin calque);
 *                                 "S-stop!!" kept the stammer
 *   simpler punctuation         — "rules. When" beat "rules: when"
 *
 * Two things it deliberately does NOT say, because the picks contradicted each
 * other: how explicit to be (the user chose the explicit term twice and the
 * euphemism once — the separate "do not soften" line in the prompt covers it),
 * and anything about typographic quotes/ellipsis (no signal: net ~0).
 *
 * This is taste, not a measured quality gain — the style-brief experiment showed
 * added prompt text does not reliably improve output. Re-run the blind A/B if it
 * is ever suspected of hurting.
 */
module.exports = `House style (standing preferences for this project):
- Stay close to the source: keep its sentence divisions, its connectives (but / though / so), its negations vs affirmatives, and its tenses. Do not smooth, restructure or "improve" the author's logic.
- Prefer the active voice. Avoid "X was done by Y" constructions ("this tribunal shall freeze all her assets", not "all her assets shall be frozen by this tribunal").
- Be compact: drop filler ("began to", "very", "also"), and use one strong verb instead of a weak verb plus an adverb or a noun phrase ("grinned wickedly", not "said with a mischievous grin").
- Use the glossary term exactly as given, including inside interrupted dialogue ("'Tra—Training / Discipline?'").
- Keep a neutral literary register: standard English idioms, no modern slang.
- Keep vocal sounds and stammers as sounds ("Mmph! Hmph-mm…", "S-stop!!"), not romanised or pinyin transliterations.
- Prefer a full stop to a colon where the source merely pauses.`;
