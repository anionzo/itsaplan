# Vietnamese language (vi)

## Goal

Vietnamese becomes the 15th interface and email language. Not a Pro feature — a fork
enhancement that is also upstreamable. Verified 2026-12-01 against `docs/dev/i18n.md`
and the wiring files.

## Constraints and non-goals

- NEVER drop or rename a key — `bun run lint` fails any translated file with a missing
  OR an extra key. Key sets must mirror `messages/en/` exactly.
- English is the source; a missing translation falls back to English at runtime, but lint
  still requires the key present — a value left in English is permitted.
- Do not use `pick()` on namespaces; do not invent namespaces.
- Non-goal: translating user content, docs, or the landing page — this is interface +
  emails only.
- Non-goal v1: Vietnamese input-method handling, font changes — Vietnamese renders with
  the existing Latin font stack. Verify diacritic rendering in the browser walkthrough.

## Glossary decision (pre-decided with the product owner)

**Keep product terms in English**: workspace, issue, agent, sprint/cycle, webhook, MCP,
SCIM, SSO stay untranslated — this matches how Vietnamese technical users already speak
("assign issue cho tao"). Everything else translates naturally: project → dự án,
team → nhóm, settings → cài đặt, members → thành viên, etc.

Tone: neutral, pronoun-dropping where Vietnamese allows (no "bạn/anh/chị" unless a
pronoun is unavoidable — then use "bạn"). Imperatives in the plain imperative
("Lưu", "Xóa", "Tạo dự án mới"). No exclamation marks in system copy.

## What CE already has (verified, exact)

- Full how-to in `docs/dev/i18n.md` — "How to add a language", five locations, no
  migration needed. `user_preference.locale` is plain text, no CHECK — schema untouched.
- The five wiring points:
  1. `apps/web/messages/<locale>/<namespace>.json` — 35 namespace files, ~5,800 keys,
     336KB of English. One file per namespace, same set per language.
  2. `apps/web/src/i18n/locales.ts` — `LOCALES` sorted by each language's own name,
     `LOCALE_LABELS` typed by locale (missing entry = typecheck error).
  3. `apps/web/src/hooks/useDateFnsLocale.ts` — date-fns HAS a `vi` locale
     (`date-fns/locale` exports `vi`) — month/weekday names come free.
  4. `packages/mailer/src/locale.ts` — own copy of `LOCALES`; without it the api refuses
     the code and the switcher cannot save it.
  5. `packages/mailer/src/templates/texts/vi.ts` + import + `LOCALE_TEXTS` entry in
     `catalog.ts` — typed by locale (missing = typecheck error). `en.ts` is 82 lines:
     linkHint, words (someone/untitled/owner/manager/member), ~15 templates with
     subject/body/button.
- Vietnamese is LTR — `RTL_LOCALES` untouched.
- Accept-Language matcher handles `vi` and `vi-VN` by language-prefix fallback — no
  region variant needed, register plain `vi`.
- Sorting detail: "Tiếng Việt" sorts among the Latin-script names — 'Ti' < 'Tü', so it
  sits between Türkçe… hmm — verify exact placement at build: compare codepoint order of
  the labels, insert where the name sorts, before the Cyrillic block.

## What to build — tasks

### T1 — translation of the 35 namespaces

- Parallelizable: each file is independent. Batch 4-6 agents, one glossary sheet (this
  spec) handed to each.
- Rules for translators:
  - ICU placeholders `{name}`, `{count}` preserved EXACTLY — same names, same count.
  - ICU plural/select structure preserved verbatim; Vietnamese grammatically needs only
    `other`, but keep the full structure — deleting `one`/`few` branches breaks nothing
    hmm — decide: KEEP all branches, translate inside each, simplest and lint-safe.
  - Angle brackets are rich-text tags (`<b>...</b>`) — preserve paired tags exactly.
  - `\n` escapes stay as escapes.
  - Product-term glossary per the decision above; within one file consistent.
  - Length discipline: Vietnamese runs ~20-30% longer than English — prefer concise
    phrasing for buttons/menu items (nouns, no articles needed in Vietnamese anyway).
- Done when: `bun run lint` passes (it validates key parity) and files parse as JSON.

### T2 — wiring

- The five edits above; web LOCALES + LOCALE_LABELS ('Tiếng Việt'); useDateFnsLocale
  import `vi` + map entry; mailer locale LOCALES; mailer vi.ts + catalog entry.
- Done when: `bun run typecheck` passes (type-level proof all five points are done).

### T3 — verification

- Browser walkthrough: switcher shows Tiếng Việt; switching re-renders; diacritics render
  correctly (check ệ, ữ, ơ, ă stacks in a few screens); calendar month/weekday names in
  Vietnamese; sign-out → cookie persists language on the login page.
- Send a test email in god mode with vi preference — translated template arrives.
- Done when: all of the above plus `bun run test` passes for the mailer/user-preferences
  suites if any assert the locale list.

## Behavior rules

- R1: `vi` is plain `vi`, not `vi-VN` — the matcher maps regional requests onto it.
- R2: new upstream keys: every upstream pull that adds keys to `en/` requires the same
  keys added to `vi/` or lint breaks — see maintenance below.
- R3: untranslatable product names (It's a Plan itself) stay untouched everywhere.

## Maintenance contract (the real cost — read before deciding)

Upstream evolves `messages/en/` continuously. Because lint enforces key parity, EVERY
upstream merge that touches en/ requires a vi/ update in the same merge or the fork's
lint breaks. Mitigations, pick at build:
- a small script diffing key sets en-vs-vi and emitting the missing keys (with English
  values as placeholders — permitted by the rules) — recommended;
- or drop lint strictness for vi/ only — NOT recommended, silent drift.
Budget roughly 15-60 minutes per upstream sync depending on churn. The 13 existing
languages all pay this cost upstream; the fork pays it alone.

## Open questions

1. Whether to upstream this → it is a clean additive contribution upstream may accept
   (their docs describe the process neutrally). Decide after the fork ships it; no
   action needed now.
2. Email templates partial coverage → check whether `EmailLocaleTexts` requires every
   template key per locale (typed record) — if yes, vi.ts must cover all ~15 templates
   at once; budget for it in T1 regardless.

## Verification

Lint + typecheck (key parity and typed records), browser language-switch walkthrough,
diacritic spot-checks, calendar locale, one test email.

## Effort

Small wiring (~1 hour) + bulk translation. Translation is the bulk: ~5,800 keys but
mechanical — a few days of careful agent work with review passes, or less parallelized.
Quality risk is consistency across parallel translators — mitigate with the glossary in
this spec and a final consistency pass over the highest-visibility files (common, nav,
issue, teams).
