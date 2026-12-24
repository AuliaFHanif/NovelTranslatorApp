# Prose & flow guidelines — writing the English of a translated web novel

**Scope.** The English output of this app (Chinese/Japanese web novels → English). It answers three
questions: what makes prose read well, what ruins it, and which of these rules a translator must
enforce because the source language *cannot* carry them across.

**Status.** Part 1–4 are researched craft consensus (sources at the end), Part 5 is a measured
baseline of our own output, Part 6 says which rules are already enforced in the prompt and which
are still only advice. Only the rules in §6.1 are validated on this pipeline — everything in §4
marked *candidate* has NOT been A/B-tested yet, and the earlier style-brief experiment showed that
adding unvalidated taste to the prompt can make output worse.

---

## 1. What makes prose read well

### 1.1 Rhythm: sentence length must vary

Prose rhythm is the pulse under the words; it controls the reader's breathing and sense of time.
The single most reliable technique is **variation in sentence length and structure**:

> He came home. He opened the door. He turned on the light. He dropped his bag. He sat on the
> couch. He sighed.  ← monotonous, the brain checks out by the third sentence

Short sentences create urgency and emphasis. Long sentences let the reader settle into a thought.
A paragraph of uniform clause length reads mechanical no matter how good the content is. Practical
target: a real mix — some sentences under six words, some over thirty, standard deviation of
sentence length clearly above zero. Varying *paragraph* length does the same job one level up.

### 1.2 Cut the filter words

Filtering inserts the narrator's perception between the reader and the event — "watching the story
through a dirty window".

| filtered | direct |
|---|---|
| He heard an owl hooting and saw the leaves rustle | An owl hooted and the leaves rustled |
| She noticed that he was trembling | He was trembling |
| He could feel the cold seeping in | The cold seeped in |

The usual suspects: *saw, watched, looked, noticed, heard, listened, felt, smelled, tasted, sensed,
realized, wondered, thought, knew, understood, seemed, appeared, decided, considered, believed,
observed.* Not every instance must go — sometimes a filter is the clearest phrasing — but they
cluster in first drafts and cutting most of them sharpens prose instantly. Filter words are also
where **POV breaks** hide (§1.9).

### 1.3 Verbs carry the weight

One strong verb beats a weak verb plus a modifier, and beats a nominalisation. Adverbs are usually
a symptom of a weak verb; a phrase of the form *"with a [adjective] [noun]"* is usually a verb
trying to get out. Passive voice is correct only when the receiver of the action is the thing the
reader is following.

### 1.4 Repetition — the kind that actually hurts

Crutch words (*suddenly, began to, could feel, as if, just then, a wave of*) are easy to spot. The
damaging repetition is subtler: **the same sensory information three times in one paragraph** —
each word different, the beat identical. Once is enough; twice is emphasis; three times is an
unedited draft. Technical terms repeated by necessity are fine; repeated *images* are not.

### 1.5 Purple prose

Writing that calls attention to itself: excessive adjectives, stacked or mixed metaphors,
multisyllabic words where short ones work, long sentences, elaborate description of feelings.

> **Before:** The tall, brooding, mysterious stranger walked solemnly and silently across the
> desolate, fog-laced, moonlit street.
> **After:** The stranger drifted down the fog-laced street, quiet and unreadable.

It appears in whole passages (a page describing a sunset) and in "purple patches" — one overwrought
sentence inside an otherwise clean scene. Test: does the description do a job beyond making a
picture (mood, characterisation, foreshadowing)? If not, cut it. Note the failure mode of the
opposite direction too: dense or elaborate language is not automatically purple — purple is
ornament that adds nothing.

### 1.6 Every scene opening owes the reader three things

Within the first few lines: **who** is telling the scene (POV), **where** we are, and **when** it
is relative to the last scene. Don't make the reader guess POV for half a page; don't assume they
remember the geography or the timeline. One well-placed sentence can do all three:

> Maya hadn't been back to the café since November, but when she pushed through the door on a wet
> Tuesday in March, it smelled exactly the same.

Also structural: if four consecutive scenes all open with a location description (or all with
dialogue, or all with internal monologue), the pacing feels monotonous even when the content
varies. **Never open on weather** — weather is only worth the words if a character reacts to it.

### 1.7 Dialogue

- *"said"* is the invisible tag; readers stop seeing it. Other tags (*murmured, hissed, growled,
  grunted, thundered, exclaimed, retorted*) are **said-bookisms** and they pull focus onto the
  writer. If the line needs "he snarled" to read as a snarl, the line itself isn't working.
- **Never modify "said" with an adverb** ("he admonished gravely"). The emotion belongs in the
  words.
- Prefer an **action beat** ("She set the glass down. 'No.'") to an elaborate tag.
- Dialogue must do more than one thing at a time — advance plot, reveal character, or change the
  balance of power — or it is inert.
- Keep exclamation marks and dialect spelling under control; both date fast.
- Dialogue is not a transcript: skip greetings and small talk. *Try to leave out the part readers
  skip.*

### 1.8 Show and tell — the rule, correctly stated

"Show, don't tell" does not mean never state anything. Telling is *correct* for minor events,
transitions, and context the reader needs but does not need to live through ("He had always hated
hospitals" replaces a scene you don't need). The rule is not *don't tell*, it is **don't tell
badly**: telling should be compressed, voiced, and confident. Reserve showing for emotional peaks,
turning points and character reveals.

The most common error is not telling — it is **showing and then explaining**:

> She smoothed her hem three times before knocking. *She was nervous.* ← cut the second sentence

If the scene did its job, the explanation is redundant; if the explanation is needed, the scene
didn't do its job. Either way the fix is not to add the sentence.

### 1.9 POV discipline (no head-hopping)

One scene, one perceiving consciousness. Head-hopping usually arrives *through a filter word*:
"The pack discerned from Emma's demeanour that this was a real mission, and she noticed their
excitement" — the pack's perception in one clause, Emma's in the next. Rewrite so the reader is
inside one head and the other characters are observed from outside.

### 1.10 Scene and sequel (the pacing throttle)

Dwight Swain's unit structure. A **scene** is goal → conflict → disaster: the POV character wants
something *now*, an active force opposes it, and the outcome is a setback — a flat no, a yes-but, or
a no-and-furthermore. The one outcome that kills momentum is an **uncomplicated yes**. A **sequel**
processes the damage: reaction (in real time, not summarised) → dilemma (every option costs
something) → decision (which becomes the goal of the next scene). Scenes speed the story up,
sequels slow it down; the ratio is the pacing instrument. Useful for judging whether a translated
scene *works*, not something a translator may restructure.

---

## 2. Web-serial form (what this corpus is)

- Episodes typically run **1,500–3,000 words**; consistency matters more than any single perfect
  chapter.
- **End every episode on a hook** — a cliffhanger, a revelation, or a new question. Readers decide
  whether to continue on the last few lines.
- Open with something engaging: the common serial shape is *hook → development → cliffhanger*.
- **No info-dumps.** World-building is woven into action and dialogue; the protagonist's goal or
  problem is introduced early.
- Paragraphing is a screen-readability feature: short paragraphs, frequent breaks. A 3,000-character
  paragraph is not a style choice on a phone.

---

## 3. Translation-specific pitfalls (zh/ja → en)

### 3.1 Translationese

Translationese is text that is *grammatically correct but idiomatic to nobody*: the translator
reproduced the source's shape instead of saying what the source said. Canonical example: an
American says something cost "one-fifty", never "one-dollar-fifty-cents" — the second is correct
and nobody would ever write it. It is invisible to the translator and instantly visible to a native
reader.

### 3.2 Chinese → English

- **Run-on sentences (流水句).** Chinese chains clauses with commas, dropping subjects and
  conjunctions; the clause order is the argument. English needs sentence boundaries, explicit
  connectives and a subject in most clauses. Do not mirror the chain — rebuild it, keeping the
  logical order.
- **Subject omission.** If three clauses have no subject, English must decide *who* — and must
  decide it from context, not by repeating the nearest noun.
- **Four-character idioms (成语).** Their meaning is usually an English plain phrase, not a literal
  image. A literal rendering reads as purple prose.
- **Particles and sentence-final tone (啊/吧/呢/嘛)** carry register, not content; render the
  attitude in the English sentence rhythm or the tag, not as an interjection.
- **Titles, ranks, forms of address** must be consistent series-wide (glossary), and one rendering
  per term.

### 3.3 Japanese → English

A bad Japanese translation *reads well* — fluent and grammatical — and is only caught by going back
to the source. Ten places where meaning quietly changes:

1. **The subject is missing** and the translator guesses.
2. **Number is optional, counters are not** (one "book" vs several; 人/枚/本 imply counts).
3. **The verb comes last, and so does the negation** — do not front-load the negation.
4. **Politeness is chosen on every verb** (plain/polite/honorific/humble).
5. **There is no neutral word for "you"** — it is a social choice each time.
6. **Honorifics do not survive** (～さん/～様/～君) — the social distance must be rebuilt with English
   address, not dropped.
7. **Speech style encodes gender, age and role** (gendered particles, sentence endings).
8. **Katakana loanwords are false friends** (they have drifted from the English source word).
9. **Over-translating what should have stayed as-is** (names, brand-like terms, coinages).
10. **Set phrases with no English counterpart** (いただきます, お疲れ様) — a plain functional
    equivalent is honest; inventing a literal one is not.

### 3.4 Structure is content

Paragraph boundaries are part of the reading rhythm, and a translator has no licence to redraw them.
One source line = one paragraph, preserved exactly on a blank-line grid. See §5.2 — this is the
one rule the pipeline currently breaks.

### 3.5 Sound

Onomatopoeia, stammers and cries are **sounds**, not words to transliterate: "Mmph! Hmph-mm…",
"S-stop!!" — not a romanised calque. Keep the source's own stylistic devices for hesitation
(ellipsis, dashes) in the punctuation English readers recognise.

### 3.6 Do not explain the author to the reader

No translator's notes inside the narrative, no glosses spliced in with dashes, no meta-commentary.
A coined term gets **one** parenthetical gloss on first use ("Photinia (Stone Nan Flower)") and
then never again. Explanatory padding is telling *the reader* that they wouldn't understand.

---

## 4. Do-not list (ordered by how often it shows up)

1. **Uniform sentence length** — the fastest way to read as machine-written.
2. **Filter words in clusters** (saw/felt/noticed/knew/seemed) — removes the reader from the scene.
3. **Showing, then explaining** the emotion that was just shown.
4. **Said-bookisms and adverbs on "said"**.
5. **Purple patches** — one ornate sentence in an otherwise plain page.
6. **The same image or sensory beat three times** in a paragraph.
7. **Passive constructions** where the actor is the subject of interest.
8. **Translationese**: mirrored clause order, calqued idioms, subjects guessed wrong.
9. **Head-hopping** inside a scene.
10. **Info-dumps** — backstory or world-building delivered as a lecture.
11. **Over-explanation**: glosses, notes, or clarifications the source does not have.
12. **Scene openings that say nothing** (weather, furniture, throat-clearing).
13. **Uncomplicated yes** — a scene whose outcome costs the protagonist nothing.
14. **Exclamation-mark spam** and dialect spelling used for flavour.
15. **Inconsistent terminology** — the same term translated two ways in one chapter.

---

## 5. Measured baseline of our own output

Measured 2026-12-21 on the two polished scenes in `novelTranslatorV5` (Hy-MT3-30B-A3B, house
style + format rules). This is the yardstick for any future prompt change.

### 5.1 Prose metrics (polished `finalText`)

| metric | scene 37 (19,951 chars) | scene 41 (5,233 chars) | guideline |
|---|---|---|---|
| sentence length avg / sd | 10.6 / 11.0 | 9.2 / 8.8 | varied — ✅ both |
| longest sentence (words) | 55 | 36 | ok |
| sentences ≤ 6 words | 50.9% | 48.5% | ✅ plenty of short beats |
| filter words per 1,000 words | 3.8 | 7.8 | low ✅ (7.8 is borderline) |
| "said" vs other tags | 2 / 1 | 1 / 0 | ✅ no said-bookisms |
| -ly adverbs | 70 | 16 | watch (scene 37 ≈ 20 per 1k words) |
| exclamation marks per 1,000 words | **30.1** | **24.6** | ⚠ very high (source is shouting/comedy — but check whether it is the source or the model) |
| crutch (*suddenly*, *as if*, *could see*) | 6 | 3 | ok |
| CJK residue | 0 | 0 | ✅ |
| paragraphs | **5** | 23 | ❌ see §5.2 |

### 5.2 Paragraph structure — the one rule we currently break

Source scenes are (mostly) a single block of many lines; the format rule says each source line
becomes its own paragraph. Measured across all 7 scenes of chapter 2:

| scene | source lines | output paragraphs | verdict | produced |
|---|---|---|---|---|
| 37 | 60 | **5** | ❌ merged (avg 3,989 chars per paragraph) | today 14:35 |
| 38 | 17 | 18 | ✅ | 2026-09-13 |
| 39 | 8 | **1** | ❌ merged into one block | today 16:40 |
| 40 | 8 | **3** | ❌ partially merged | 2026-09-13 |
| 41 | 23 | 23 | ✅ | today 17:55 |
| 42 | 33 | **50** | ❌ over-split | 2026-10-20 |
| 43 | 4 | 2 | ~ (source itself has 2 blocks) | today 17:25 |

**The strict format rule in the system prompt is honoured in only 2 of 7 scenes, including scenes
produced with the current prompt.** That is not a prose-craft problem but a mechanical one, and it
outranks everything else in this document: a 3,989-character paragraph is not readable on a phone
no matter how good the sentences are.

**Fixed (2026-12-21).** `backend/services/paragraphStructure.js` restores the grid deterministically
after the model answers: the translated text is cut into units (a sentence, or a whole quoted
speech — never inside one), and each unit is bucketed into the source line whose character span
covers its position. It only steps in when the structure is clearly broken (drift > max(2, 20% of
the source lines)); an already-aligned text is left exactly as the model wrote it, and no character
is ever dropped. It runs on the translate output (`_restoreParagraphStructure` in the retry loop)
and on the polish output (`finalText`), and was applied to the existing rows.

| scene | source lines | before | after |
|---|---|---|---|
| 37 | 60 | 5 | **45** |
| 38 | 17 | 18 | 18 (untouched, was fine) |
| 39 | 8 | 1 | **6** |
| 40 | 8 | 3 | **4** |
| 41 | 23 | 23 | 23 (untouched) |
| 42 | 33 | 50 | **22** |
| 43 | 4 | 2 | 2 (untouched) |

Alignment is approximate by nature — English does not fall on Chinese line boundaries — so a
paragraph can carry the tail of one source line and the head of the next. Verified live: a fresh
translation of scene 39 that came back as one 2,198-character block was stored as 6 paragraphs.

**Then the prompt itself was fixed (same day).** Three prompt presentations were compared on scenes
39, 40 and 43 (8, 8 and 4 source lines), 2 reps each at the app's temperature, scoring the RAW model
output before the deterministic pass:

| variant | raw structure correct | artifacts | glossary | chars |
|---|---|---|---|---|
| V0 — raw block (as it was) | **3 / 6** | none | 0.714 | 1,760 |
| V1 — numbered lines `[1] …` | 6 / 6 | **numbers copied into the prose 4 / 6** | 0.714 | 1,780 |
| **V2 — one source line per paragraph** | **6 / 6** | none | 0.714 | 1,765 |

V0 failed exactly where the audit caught it (scene 39 rep 2: 1 paragraph for 8 lines; scene 43 both
reps: 2 for 4). **V2 shipped**: `buildPrompt` now separates the source lines with blank lines and
says "Each of its lines is one paragraph: produce exactly one paragraph per line, in the same order,
separated by a blank line." The numbered variant was rejected only because of the leaked numbers —
it was otherwise as accurate. The deterministic pass stays in place as the safety net for the runs
where the model still ignores the instruction.

**End-to-end confirmation** (fresh translations through the API, not the harness): scene 39 → 8
source lines / **8 paragraphs exactly**; scene 42 (33 lines, chunked) → **33 paragraphs exactly**,
9,232 chars, gate PASS. Both came back with the paragraph grid already correct.

One run produced no text at all: scene 42 also triggered the model's prompt echo (a stochastic
failure — it echoes the prompt and *then* translates correctly). The echo repair
(`stripPromptEcho`) had to be re-anchored to the END of the new instruction, because the prompt
wording is what the repair searches for; the captured echo is kept at
`hymt3-ab/echo-scene42-raw.txt`. Worth remembering: **changing prompt text means re-checking the
echo repair**, or a scene starts failing the gate on a generation that was actually fine.

### 5.3 The polish pass can damage the text — now guarded

Scene 37's re-polish came back with a **285-word dialogue exchange deleted**, 11 quotation marks
gone, and the paragraph grid flattened 60 → 54 (3,442 words → 3,154). Every existing check passed
it: the drift ratio was 0.06 against a 0.45 cap, the numbers were intact and the locked terms were
present. A deletion is invisible to aggregate metrics, so `_validatePolishOutput` now measures the
damage directly:

| reason | threshold |
|---|---|
| `deleted_passage` | longest run of consecutive translated sentences absent from the polished text, in words — reject above `max(30, 3% of words)` |
| `quote_loss` | quotation marks removed — reject above `max(2, 2%)` |
| `paragraph_drift` | paragraph count moving more than `max(2, 15%)` either way |

A rejection goes through the existing corrective retry (the retry message now says explicitly that
no sentence, dialogue line or passage may be deleted) and, if it still fails, the polish throws and
nothing is written. Verified: the damaged polish → `deleted_passage words=190 threshold=103`; the
good one → PASS.

Root cause is the model, not the guard: **polish is the specialist's weak pass**. Hy-MT3-A3B lost it
in the per-pass measurements (Qwen: 526 s, 14 genuine locked-term edits) and took ~20 minutes on a
20k-character scene. Running polish on the general model is the real fix; the guard keeps the damage
out of the DB until then. Scene 37's damaged `finalText` was backed up to
`hymt3-ab/s37-damaged-polish.json` and cleared.

---

## 6. What the pipeline already enforces, and what is still only advice

### 6.1 Enforced and validated (do not re-litigate without an A/B)

`backend/config/houseStyle.js`, injected into the translate **and** polish system prompts:

- stay close to the source: keep its connectives, negations and tenses
- active voice over passive
- compactness: drop filler, one strong verb instead of verb + adverb phrase
- be decisive about glossary alternatives (resolve `Training / Discipline` to one rendering; never
  carry the slash into prose)
- gloss a proper name **once**, in parentheses
- neutral literary register — no modern slang
- vocal sounds and stammers as sounds
- full stop rather than colon where the source merely pauses
- English only — no source-language characters survive

Plus the strict **format rules** (§3.4/§5.2: one source line = one paragraph) and a one-line
explicit-content rule. The house style was validated: mean glossary coverage 0.814 vs 0.768 without
it, blind read 4 wins / 0 losses / 1 tie.

### 6.2 Candidate additions from this research — NOT validated

These follow from §1 but have not been through the harness. Do not paste them into the prompt
without an A/B (objective metric + blind read, held-out scenes):

- "prefer one strong verb to a weak verb plus an adverb or a noun phrase" (partly in §6.1 already)
- "avoid filter verbs (saw, felt, noticed, knew, seemed) in clusters — show the perception instead"
- "never explain an emotion the scene has already shown"
- "keep one POV per scene"
- "no exclamation-mark runs; let the words shout"
- "vary sentence length deliberately; a short sentence lands a blow, a long one builds"

The last of these is the most likely to help and the easiest to measure (sentence-length sd), the
filter-word rule is the most likely to be *already* satisfied (§5.1: 3.8 and 7.8 per 1k words),
so it is the weakest candidate.

---

## 7. Measured prompt decisions

### 7.1 `Series.genre` does not go into the translate prompt

Measured 2026-12-24 on series 1 ("Renque", `genre = "Dark Erotica"`), two scenes, temperature 0,
using the app's own `buildPrompt` output. The only difference between the two conditions was one
line inserted after `Series: …`:

```
Genre: Dark Erotica
```

| scene | source chars | word-diff, genre vs base | word-diff, base vs its own repeat |
|---|---|---|---|
| 40 | 505 | **8.6 %** | 5.1 % |
| 39 | 554 | **9.0 %** | 4.9 % |

So the line moves the text slightly more than re-running the same prompt does — and at temperature
0 the model already wobbles ~5 %, so `identical` was false even for base-vs-base.

Reading the diffs settles the question: the changes are ordinary paraphrase, not a register shift.
Scene 40: "undone the buttons of" → "unbuttoned", "spread wide and propped" → "splayed wide,
resting", "even" dropped. Scene 39: "stick around" → "stay put", "a good girl" → dropped. Nothing
became more explicit or more genre-appropriate — the prompt already carries *"Translate sexual and
violent content literally and at full intensity: do not soften, euphemise, censor or fade out"*,
which is the instruction that would do that work.

**Decision:** `genre` stays a label on the series (it is shown in the library and can be edited),
and it is not wired into any prompt. Do not re-litigate this without a directed A/B — one that
measures register, not just that the words changed.

Harness: `hymt3-ab/harness/_genre_ab.cjs`, outputs in `hymt3-ab/genre-ab/`.

**Method note (a trap worth remembering):** `buildSceneTranslationContext()` returns the *built
prompt* (`{messages, model, scene, context, prompt}`), not the context. Passing that wrapper into
`buildPrompt()` produced a prompt whose header read `Series: undefined / Chapter undefined: undefined
/ Scene undefined (undefined)`, and the model echoed it into the translation — the first run's
"16 % difference" was that artifact, not genre.

---

## Sources

Prose craft: Alliance of Independent Authors, *The Ultimate Guide to Writing Good Prose*
(selfpublishingadvice.org/writing-good-prose) — filtering, repetition, scene anchoring, name
confusion, structural repetition · Novela Studio, *How to Use Prose Rhythm to Keep Readers Hooked*
— sentence-length variation · iWrity, *Show Don't Tell: When to Show, When to Tell* · Writers
Helping Writers, *Writing 101: Avoiding Purple Prose* · Reedsy, *What Is Purple Prose?* ·
SpecFicWriters, *Filter Out Filter Words* (filter-word list) · Gotham Writers, *Elmore Leonard:
10 Rules for Good Writing* · Duke Graduate School, *Orwell's 6 Rules* (from "Politics and the
English Language") · iWrity, *Scene and Sequel Structure: Dwight Swain's Technique*.

Dialogue: Wikipedia, *Dialogue in writing* (said-bookisms; Lubbock; "must do more than one thing at
a time").

Serial form: Noveling Guide, *How to Write a Web Novel* (episode length 1,500–3,000 words, hooks).

Translation: QuickSilver Translate, *Translationese and how to avoid it* · Fink Translate,
*Japanese Translation Pitfalls: 10 Things to Watch For* · David Publishing, *English Translation
Strategies for Chinese Run-on Sentences*.
