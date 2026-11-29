---
description: "Tasks for feature 013: the board's memory between runs"
---

# Tasks: Board Memory Between Runs

**Input**: `specs/013-board-standalone-memory/` (plan.md, spec.md, data-model.md, contracts/board-memory.md)

**Tests**: required (constitution I). Each slice's test tasks precede its implementation. Paths are
under `mods/speckit-board/` unless they start at the repository root. Line numbers are as of
2026-11-29, for finding the place, not for pinning. Written as plan D1 to D6's recommended options
make them.

Shared references:
- `hooks/register.tsx`: `readText` :41, `readJson` :47, `findRepo` :53, `featureOf` :71,
  `activeFeature` :78, `snapshot` :108, `refresh` :191, `writeStats` :237 (toast once until a write
  succeeds), `poll` :269, `taskView` :328, `pageTasks` :337, `openPane` :343, `isBandDrawn` :349,
  `register` :395 (`session.start` :396, `command.run` :421, band `ui.render` :518, `ui.scroll` :559,
  pane `ui.render` :568).
- `hooks/model.ts`: `parseTasks` :97, `since` :265, `nextStep` :293, `taskWindow` :378, `noticeText` :500.
- `tests/board.test.tsx`: `world` :35 (`process.run` answers git for `ROOT` and `OTHER` :101; `fs.exists`
  :111 says `.specify` exists under both), `poll` :124, `posix` :133, `BAND` :135, `band` :137, `pane`
  :138, `mountBand` :693, `mountPane` :695, `start` :1120, `N1` :1375, `cmd` :1379.
- `tests/model.test.ts` :1 shows the pure-test imports (`claude-code/testing: test, expect`).
- `test/e2e.test.mjs`: `boardCommand` :530 (headless `claude --plugin-dir mods/speckit-board -p`
  against the fake API), `setup`, `fakeEnv`, `scaled`; the #19 test :561.
- Events fire in tests as `$.command.run(...)` does at `tests/board.test.tsx` :166:
  `$.prompt.submit({ text, origin: { kind: 'composer' }, wait: false } as never)`.

## Round 1: the memory's rules, and keeping prompts

### Phase 1: The memory's rules (US1, US4)

- [X] T001 [US1] Stub in `types/index.d.ts`: `SpeckitPrompt`, `SpeckitNote`, `SpeckitMemory`,
  `SpeckitMemoryView` with data-model.md's fields, and `PluginState['speckit-board']` keys `memory:
  SpeckitMemoryView`, `isResumeShown: boolean`, `memoryOffset: number | null`.
- [X] T002 [US1] Tests in new `tests/memory-model.test.ts` for `hooks/memory.ts`: FR-001 (the first line:
  CRLF, leading blank lines, 120 characters exactly and 121), FR-004, FR-009 (200 and 201 characters,
  blank), FR-011, FR-012 and US1-5 at 200 prompts and 50 notes (a `done` among `open` ones goes first;
  all open: the oldest open goes and the answer names it, D5), FR-017 and data-model.md "Read as" (each
  row; a prompt field outside the rules makes the whole file M-1), `isRecorded` against contracts
  "Which prompts are kept". A refused change returns the memory it was given.
- [X] T003 [US1] Implement new `hooks/memory.ts` (no `$`, as `hooks/model.ts`): `MEMORY_VERSION = 1`,
  `EMPTY_MEMORY: SpeckitMemory`, `type MemoryNotice = { kind: 'unreadable' } | { kind: 'version';
  version: unknown }`, `parseMemory(text: string | null | undefined): { memory: SpeckitMemory } | {
  notice: MemoryNotice }`, `memoryNoticeText(n: MemoryNotice | 'no-git', file: string): string`
  (M-1, M-2, M-6), `firstLine(text: string): string`, `isRecorded(e: unknown): boolean`, and changes
  returning `type Change = { memory: SpeckitMemory; answer: string }`: `addPrompt(m, text: string, at:
  number, feature?: string)`, `setStatus(m, id: string, status: string)`, `pinNote(m, text: string, at:
  number)`, `removeNote(m, id: string)`, `forgetAll(m: SpeckitMemory | null)`, `setHistory(m, isOn:
  boolean)`; answers as contracts C-2 to C-8 and M-7. Depends on T001.

### Phase 2: Keeping prompts (US1)

- [X] T004 [US1] Tests in `tests/board.test.tsx`. Extend `world` :35 with an `fs.write` answer that
  stores into `files` and logs each write (with a way to refuse it or hold it unanswered), and a third
  git root `GIT_ONLY = '/gitonly'` whose `.specify` does not exist. Not `/plain`: the #94 walk-up test
  :1257 and the 005 US4-2 test :1382 use it as a Spec Kit folder with no git, and `process.run` must go
  on refusing git there. Cover FR-001, FR-002 (off: no write;
  turning it off keeps the entries), FR-010 (the file is `/repo/.git/speckit-team/board-memory.json`,
  and `/gitonly/.git/...` in `GIT_ONLY`), FR-012 (the M-7 toast), FR-013 (a file changed by another session
  between two prompts keeps both sessions' entries: each change re-reads, D4), FR-014, FR-017 (a
  version 2 file is never written), US1-1, US1-4, US1-6, SC-003, SC-005, SC-006, M-3 (toasted once),
  D2 (in `GIT_ONLY` with no memory file: no toast, no band row, no write; `history on` works there), and
  constitution II (a `prompt.submit` with no text, a non-string text or no origin reaches `next`). The
  budget, constitution III: with 200 prompts kept and `fs.read` and `fs.write` held unanswered, the
  hook returns `next(e)`'s answer, `e` unchanged, in under 50 ms. Existing read counts (`#95` :1273)
  stay as they are.
- [X] T005 [US1] Test in `test/e2e.test.mjs`, beside the #19 test :561, through `boardCommand` :530
  given a third argument `{ prompt?: string, holdUntil?: () => boolean }`: `prompt` is passed to `-p`
  instead of `/speckit-board <arg>`; with `holdUntil`, the fake API's first `/v1/messages` POST is
  answered and the child killed only once `holdUntil()` holds or `scaled(5_000)` has passed, checked
  every 50 ms, so the unawaited record (plan Performance Goals) lands before the kill while
  `prompt.submit` still awaits nothing. The #19 test's calls pass no third argument and keep today's
  kill. FR-001, FR-016, US1-6: a headless `claude -p hello` with a memory file of `history: true`
  written into the setup repository's `.git/speckit-team/`, held until that file holds `hello`, leaves
  `hello` as an `open` prompt there; `/speckit-board status` leaves none. Constitution II: it fails
  with the mod's `prompt.submit` hook removed (the hold runs out and the file holds no prompt).
- [X] T006 [US1] Implement in `hooks/register.tsx`: at `session.start`, before the `!repo` return, the
  memory file (`${repo.stateDir}/board-memory.json`, or in a folder without `.specify/` one `git
  rev-parse --path-format=absolute --git-common-dir` as `findRepo` runs git; none outside git) and its
  first read into the `memory` atom; `readMemory($)` (through `readText`, `parseMemory`) also on `poll`,
  never in `refresh`; `changeMemory($, change: (m: SpeckitMemory, now: number) => Change):
  Promise<string>`, one at a time per session, re-reading the file each time, writing only a changed
  memory and never over M-1 or M-2, toasting M-3 as `writeStats` does; `prompt.submit` that records
  through `isRecorded` and `addPrompt` with `activeFeature`, unawaited, and returns `next(e)`; `history
  on|off` in `command.run` ahead of the N-1 return (D2). Reuse `readText`, `activeFeature`, `findRepo`'s
  git call; no other new function. Constitution IV (No test: a rule of how the work is done; the
  plugin API's `$.fs` and `$.process` only, no dependency). Depends on T003.

## Round 2: the memory pane, marks and notes

### Phase 3: The memory pane and marks (US1, US2)

- [X] T007 [US1] Tests in `tests/board.test.tsx` with a pane mounted as `mountPane` :695 does, for
  `{ component: 'Pane', requestId: 'speckit-memory' }`: contracts C-1, C-4, P-1 to P-6, M-1, M-2, M-4 to
  M-6; FR-002 (the M-4 line), FR-003 (ticking 2 tasks shows `6/10` after one poll, through `poll` :124;
  a prompt with no feature and one whose folder lost its tasks.md show none), FR-004 (pane buttons and
  `mark`, kept across a new `world` reading the same `files`), FR-005 (no file written holds a tip),
  FR-006, FR-014, FR-015 (the `speckit-board` pane draws the same rows with and without a memory),
  FR-017 (M-2 in the pane), US1-2, US1-3, US2-1 to US2-4 as plan D1 rewords them, SC-001 (3 prompts),
  SC-002, SC-005, and the edge case of a narrow terminal (more rows than the body pages, no row wider
  than `bodyColumns`). Plan D2 in T004's `GIT_ONLY`: after `history on` and a prompt, `memory` opens
  the pane with that prompt and no progress, and `mark` changes it; in `/plain` (`.specify/`, no git)
  `memory` and `mark` answer M-6 and write nothing.
- [X] T008 [US1] Implement in `hooks/register.tsx`: `memory` in `command.run` (C-1: re-read, open, answer
  text); `mark` (C-4) through `changeMemory` and `setStatus`; both beside T006's `history on|off`,
  ahead of the N-1 return (D2), and answering M-6 where T006 found no memory file; the `speckit-memory` pane's `ui.render`
  and `ui.scroll` as the board pane's :559 and :568 do, paging through `taskWindow` and the
  `memoryOffset` atom as `pageTasks` does, and `openMemoryPane($)` asking `$.ui.open` for its rows as
  `openPane` does; per-feature progress on `poll` (each feature folder the kept prompts name, its
  `tasks.md` through `readText` and `parseTasks`) into `memory.progress`. In `hooks/memory.ts`:
  `memoryText(view: SpeckitMemoryView, now: number): string` for C-1, and the M-4 and M-5 texts.
  Depends on T006.

### Phase 4: Notes and forget (US4)

- [X] T009 [US4] Tests in `tests/board.test.tsx`: contracts C-5 to C-9, P-3, FR-009, FR-011, US4-1,
  US4-2, SC-001 (1 note), SC-004 (after `forget`, the file's text holds none of 3 prompts' and 1
  note's text), the edge case "`/speckit-board clear` does not erase the memory", and `mark` on a note.
  Update the unknown-argument test :659 and `test/e2e.test.mjs`'s `foo` answer :568 to C-9. Plan D2
  in T004's `GIT_ONLY`: `note`, `unpin` and `forget` work, and after `forget` the file there holds no
  prompt's or note's text (FR-011); in `/plain` all three answer M-6 and write nothing.
- [X] T010 [US4] Implement in `hooks/register.tsx`: `note`, `unpin` and `forget` in `command.run`,
  beside T008's `memory` and `mark` ahead of the N-1 return (D2) and answering M-6 as they do, through `changeMemory` with `pinNote`, `removeNote` and `forgetAll` (C-8 writes over M-1 only); the
  pane's note rows and their buttons (P-3); C-9's text and the `argumentHint`. Depends on T008.

## Round 3: the resume line, and docs

### Phase 5: The resume line (US3)

- [X] T011 [US3] Tests in `tests/board.test.tsx` through `mountBand` :693 at several `bodyColumns`:
  contracts R-1 to R-4; FR-007, FR-008, FR-015 (after the first prompt the band draws what it draws
  without the feature), US3-1 to US3-3 as plan D1 rewords them, SC-007 (one row, never wider than the
  band), the row with no board (no feature, and `GIT_ONLY`), and the row gone after the first
  `prompt.submit`.
- [X] T012 [US3] Implement: `resumeLine(view: SpeckitMemoryView, feature: string | undefined, step:
  string | undefined): string | undefined` in `hooks/memory.ts` (R-1 to R-4), and in
  `hooks/register.tsx` the `isResumeShown` atom (true at `session.start`, false at the first
  `prompt.submit`) and the band `ui.render` :518 drawing it above the band's own row, or alone with no
  board, with `nextStep` for the step. Depends on T010.

### Phase 6: The memory pane seen live (constitution II, plan D6)

Repository-root paths. `tools/live-board.mjs`: `screens` :40, `verdicts` :51 (its `variant` option),
`setup` :91, `tape` :207 (the pane variant's keys give a pane the keyboard), `main` :230 (the variant
list and usage line :232). `test/live-board.test.mjs`: `SCREENS` :16, `HASHES` :26, `join` :27,
`failed` :28, the pane variant's test :55. `.github/workflows/test.yml`: the `live-board` job's pane step :155.

- [X] T013 [P] Tests in `test/live-board.test.mjs`: `verdicts(text, { variant: 'memory' })` on screens
  written by hand returns only M1 and M2 and passes them on screens that show each; each fails on screens
  that break it. M1: after `/speckit-board memory` the memory pane shows `MEMORY` and the prompt typed
  in the session as an open row (the new `prompt.submit` and the pane's `ui.render` fired). M2: after a
  scroll key over that pane, it shows a prompt row the screen before did not (the pane's `ui.scroll`
  fired). Constitution II (the new matcher verified live), D6.
- [X] T014 [P] Implement in `tools/live-board.mjs`: a `memory` variant. `setup` also writes
  `.git/speckit-team/board-memory.json` (`data-model.md`) with `history: true` and enough `done`
  prompts that the pane's list does not fit at the tape's height; `tape` types a prompt, then
  `/speckit-board memory`, gives the pane the keyboard as the pane variant does, and presses a scroll
  key; `verdicts` gives M1 and M2 for it; `main` takes `memory`; the header comment names it. In
  `.github/workflows/test.yml`'s `live-board` job, a step after the pane step running
  `node tools/live-board.mjs memory "$RUNNER_TEMP/live-memory"` (the screens step's `live-*` already
  keeps its screens). Run it once and say what it showed. Depends on T008.

### Phase 7: Docs (constitution VIII)

- [X] T015 Docs, constitution VIII (No test: docs): `README.md` "Board mod (experimental)": "What it draws" (the
  memory pane and the resume row), "Commands" (C-1 to C-8), "Where it reads its state" (the memory
  file, D3; not in `$.store`), "Verified" (the mod's test count, now from `claude plugin test`; the
  memory pane seen live by `tools/live-board.mjs memory`, the resume row not seen live, D6), and
  "Known limits" (no tips, D1; the same-millisecond collision, D4; no memory outside git, D3); the
  live-board usage at README :1963 and :2850 (the `memory` variant); the "Test suite" table's counts
  (`test/live-board.test.mjs` among them);
  `CLAUDE.md` "Verify" test count (`npm test`'s, one more e2e test and T013's);
  `.claude-plugin/plugin.json` `description`. The installer's help names the mod only, so it is
  unchanged. Depends on T012 and T014.

## Dependencies and order

- Round 1: T001, then T002 and T004 and T005 (red), then T003, then T006.
- Round 2: T007 and T009 (red), then T008, then T010.
- Round 3: T011 and T013 (red), then T012 and T014, then T015.
- T013 and T014 touch only `tools/live-board.mjs`, `test/live-board.test.mjs` and
  `.github/workflows/test.yml`, so they are `[P]` beside T011 and T012. Every other slice writes
  `hooks/register.tsx` or `tests/board.test.tsx`, so none is `[P]`.
