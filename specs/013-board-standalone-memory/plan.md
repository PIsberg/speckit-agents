# Implementation Plan: Board Memory Between Runs

**Branch**: `544-board-standalone-memory` (feature `013-board-standalone-memory`) | **Date**: 2026-11-29 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/013-board-standalone-memory/spec.md`

## Summary

The board mod (`mods/speckit-board/`) keeps, per repository, the first lines of the user's prompts
(off until turned on), with a status the user sets, and pinned notes. A second pane, opened by
`/speckit-board memory`, lists them with each prompt's feature progress; a band row at session start
says what is still open. Claude Code's plugin API gives a plugin no tip text, so the board keeps no
tips and says so in one line (D1). The memory is one versioned JSON file in the repository's git
folder, re-read before every change (D3, D4). The board pane and the team view are not changed.

## Technical Context

**Language/Version**: TypeScript/TSX run by Claude Code's plugin engine (no build step); types laid
by Claude Code 2.1.330 in `mods/speckit-board/.claude-plugin/types/`.

**Primary Dependencies**: the plugin API only (`$.fs`, `$.process`, `$.ui`, `$.clock`, `$.command`,
plugin state atoms); constitution IV. No new dependency.

**Storage**: one file per repository, `<git common dir>/speckit-team/board-memory.json`, beside the
team hook's records; outside git, one per folder under the Claude Code config folder (#548, D3 reopened); shape and rules in [data-model.md](data-model.md). Not `$.store`: one 4 MiB
JSON file shared by every repository and plugin key, with no stated behaviour across two processes
(`claude-code/index.d.ts` `store`, D3).

**Testing**: `claude plugin test mods/speckit-board` (run by `npm test` through
`test/board-mod.test.mjs`), `claude-code/testing` with `mock.clock`; one headless end-to-end case in
`test/e2e.test.mjs` against the fake API.

**Target Platform**: Claude Code on Windows, macOS and Linux (FR-016); paths come from
`git rev-parse --path-format=absolute`, which prints forward slashes on all three; outside git (#548) from the
session's folder, with a Windows path's backslashes turned to forward slashes.

**Project Type**: Claude Code plugin (the experimental board mod).

**Performance Goals**: SC-006, 50 ms per prompt at the 200-entry limit. The `prompt.submit` hook
awaits nothing of the memory before `next(e)`; the record runs unawaited (constitution III budget,
measured by T004).

**Constraints**: FR-014 and constitution III (never deny, delay or change a prompt); FR-015 (board
pane and team view unchanged); Installation Constraints (no output unasked outside `.specify/`, D2).

**Scale/Scope**: at most 200 prompts and 50 notes per repository (FR-012), about 60 KB of JSON.

### Design

- **What the plugin API can see.** `prompt.submit` carries the prompt (`text`, `command` for a slash
  command, `isMeta`, `origin`). No event or render prop carries a tip: the `Spinner` props are `word`,
  `message`, `suffix` and `mode`, and the docs say the rest of the row is "what the surface keeps and no
  prop carries". Claude Code keeps tip ids, not texts, in `~/.claude.json` `tipsHistory` (58 ids on this
  machine, 2026-11-29). D1.
- **Where the memory lives.** `repo.stateDir` from `findRepo` (`hooks/register.tsx: findRepo`) where
  there is one; in a folder without `.specify/`, one `git rev-parse --path-format=absolute
  --git-common-dir` at session start (D2). A folder that is not a git repository kept no memory (D3); since #548 it keeps one under the Claude Code config folder.
  Git never tracks its own folder, and worktrees share it, so the memory is per repository (FR-010).
- **Change.** Every change (a prompt, a mark, a note, history on or off, forget) reads the file,
  applies one pure function of `hooks/memory.ts`, and writes the whole file at once, one change at a
  time per session (D4). A file that exists but cannot be read, or carries another version, is never
  written over (FR-017); only `forget` writes over an unreadable one (contracts C-8).
- **Reads.** At session start, on the existing 4-second poll (`hooks/register.tsx: poll`, Spec Kit
  repositories only), and before each command and pane open; never inside `refresh()`, so its read
  counts (tests `#95`) are unchanged. The poll also reads each feature's `tasks.md` that a kept prompt
  names, through `readText` and `hooks/model.ts: parseTasks`, for FR-003.
- **Drawing.** A second pane, `speckit-memory`, so the `speckit-board` pane is not changed (FR-015);
  rows page with `hooks/model.ts: taskWindow` as the task list does. The resume line is one band row,
  drawn from session start until the session's first prompt (contracts R-1, SC-007). Texts are in
  [contracts/board-memory.md](contracts/board-memory.md).
- **Failures.** A refused write is toasted once until a write succeeds, as
  `hooks/register.tsx: writeStats` does; an unreadable or unknown-version file shows its notice line in
  the memory pane and in the resume row (FR-014, SC-005).

## Constitution Check

*GATE: checked before design and again after it.* Result: PASS, every applicable MUST has a task.

| Rule | Tasks | How |
|---|---|---|
| I. Test-first, observable behaviour | T002, T004, T005, T007, T009, T011 | each slice's tests precede its implementation and assert pane, band, command answers and the file written |
| II. Hook entry points handle all input | T004 | `prompt.submit` with malformed or empty input reaches `next(e)` without throwing |
| II. Wiring verified live | T005, T013, T014 | the new `prompt.submit` registration runs in a real headless Claude Code session; the memory pane's `ui.render` and `ui.scroll` matcher in a real interactive one, `tools/live-board.mjs memory` (D6) |
| III. Observers never block, budget stated | T004 | prompt unchanged and undelayed with the memory unreadable, locked or refused; 50 ms budget measured |
| IV. Zero runtime dependencies, plugin API only | T006 | `No test:` a rule of how the work is done; `$.fs` and `$.process` only |
| V. Versioned public contracts | T002, T009, T015 | file carries `version` (FR-017); command arguments only added; README lists them |
| VI. Local and private by default | T004 | prompt text opt-in, off by default (SC-003); kept in `.git/` (outside git, in the Claude Code config folder, #548), sent nowhere (FR-010) |
| VII. Every supported platform | T005 | the end-to-end case runs in CI on Linux, macOS and Windows |
| VIII. Docs in the same change | T015 | README board sections and counts, CLAUDE.md count, plugin description |
| Installation Constraints: cost nothing without `.specify/` | T004 | no toast, band, write or poll there until the user runs a memory command (D2) |
| Workflow gate 3: live check for plugin events | T005, T014 | as II; CI's `live-board` job runs the memory variant |

Not applicable: installer idempotence, `--force`, validate-before-write and `--uninstall` (no
installer change); Authoring Skills and Agents (no skill or agent changes); II quoted hook paths (no
hook command); V event schema version (the board emits no event).

## Project Structure

### Documentation (this feature)

```text
specs/013-board-standalone-memory/
├── plan.md              # this file
├── data-model.md        # the memory file and the plugin state it adds
├── contracts/
│   └── board-memory.md  # commands, pane rows, resume line, notice lines
└── tasks.md
```

No `research.md`: the unknowns are settled by the Design facts and decisions D1 to D4. No
`quickstart.md`: no check a person runs by hand (D6).

### Source Code (repository root)

```text
mods/speckit-board/
├── hooks/memory.ts         # new: pure memory rules, no `$`
├── hooks/register.tsx      # file I/O, prompt.submit, commands, memory pane, resume row
├── types/index.d.ts        # memory types and three plugin state keys
└── tests/
    ├── memory-model.test.ts  # new: the pure rules
    └── board.test.tsx        # plugin-level cases, its `world` extended
test/e2e.test.mjs             # one headless case
tools/live-board.mjs, test/live-board.test.mjs, .github/workflows/test.yml   # the memory variant (D6)
README.md, CLAUDE.md, mods/speckit-board/.claude-plugin/plugin.json   # docs
```

**Structure Decision**: the pure rules go in a new `hooks/memory.ts` beside `hooks/model.ts`, which
holds the board's; everything that calls `$` stays in `hooks/register.tsx`, the mod's one module
(`hooks/hooks.json`). The plugin-level cases go in `tests/board.test.tsx` to reuse its `world`.
`docs/CHANGELOG.md` is regenerated as the pull request's last commit (CLAUDE.md), outside the tasks.

## Complexity Tracking

None.

## Decisions

### D1: Claude Code shows tips but passes none to a plugin. What does the board keep?

Answer (2026-11-29): A, as recommended

- **A (recommended): no tips.** The memory pane's tips line says the board keeps none and why
  (contracts M-5, FR-006); the resume line counts no tips. Nothing reads Claude Code's own files.
  T007 covers FR-005 and FR-006; no task stores, lists or marks tips; FR-012's tip limit holds with no
  tips. A later host that passes tips is its own feature.
  Spec: US2: "### User Story 2 - Keep the "did you know" tips and tick them off (Priority: P2)" becomes "### User Story 2 - Know where the "did you know" tips are (Priority: P2)"
  Spec: US2: "Claude Code shows tips while the user works. The board keeps each distinct tip it sees, once, with the date first seen and a status: `new`, `tried`, `skipped`. The user opens the tips list in the pane, reads a tip they missed, and marks it. A tip already marked is never shown as new again." becomes "Claude Code shows tips while the user works, but its plugin API passes none to a plugin (plan D1). The board keeps no tips, and its memory pane says so in one line."
  Spec: US2: "**Independent Test**: Let two different tips appear and one repeat; the list holds 2 entries. Mark one `tried`, restart: it stays `tried`, the other stays `new`." becomes "**Independent Test**: Open the memory pane: its tips line says the board keeps no tips and why, and every other part draws."
  Spec: US2-1: "1. **Given** a tip appears, **When** the board next refreshes, **Then** it is in the tips list as `new` with the date first seen." becomes "1. **Given** Claude Code shows a tip, **When** the board next refreshes, **Then** the board keeps nothing of it."
  Spec: US2-2: "2. **Given** the same tip appears again, **When** the list is read, **Then** it still holds one entry and keeps its status." becomes "2. **Given** the memory pane is open, **When** it draws, **Then** it has one tips line and no tip rows."
  Spec: US2-3: "3. **Given** a tip marked `tried`, **When** the session restarts, **Then** it is `tried`." becomes "3. **Given** a session restarts, **When** the resume line is drawn, **Then** it counts no tips."
  Spec: US3: "When a session starts in a repository, the board shows one line: the latest `open` prompt, the active feature and its next step (or no feature), and the count of `new` tips. With nothing to say it shows nothing extra." becomes "When a session starts in a repository, the board shows one line: the latest `open` prompt and the active feature and its next step (or no feature). With nothing to say it shows nothing extra."
  Spec: US3: "**Independent Test**: With one `open` prompt and one `new` tip, start a session; the start line names both counts and the prompt's first line. With none, no line." becomes "**Independent Test**: With one `open` prompt, start a session; the start line names its count and the prompt's first line. With none, no line."
  Spec: US3-1: "1. **Given** 2 `open` prompts and 3 `new` tips, **When** a session starts, **Then** the board shows one line with `2 open`, `3 new tips` and the newest open prompt's first line." becomes "1. **Given** 2 `open` prompts, **When** a session starts, **Then** the board shows one line with `2 open` and the newest open prompt's first line."
  Spec: US3-2: "2. **Given** no open prompt, no new tip and no active feature, **When** a session starts, **Then** no resume line is shown." becomes "2. **Given** no open prompt and no active feature, **When** a session starts, **Then** no resume line is shown."
  Spec: US3-3: "3. **Given** the history is off, **When** a session starts, **Then** the resume line counts only tips and the feature's next step." becomes "3. **Given** the history is off, **When** a session starts, **Then** the resume line shows only the feature's next step."
  Spec: FR-005: "- **FR-005**: The board MUST keep each distinct tip it sees once, with the date first seen and a status of `new`, `tried` or `skipped`, settable like FR-004, and MUST not show a marked tip as new again." becomes "- **FR-005**: The board MUST NOT keep tips, nor read Claude Code's own files for them: its plugin API passes no tip to a plugin (plan D1), so FR-006 applies."
  Spec: FR-008: "- **FR-008**: The resume line MUST state the number of `open` prompts, the number of `new` tips, the newest open prompt's first line, and the active feature's next step." becomes "- **FR-008**: The resume line MUST state the number of `open` prompts, the newest open prompt's first line, and the active feature's next step."
  Spec: Key Entities: "- **Tip**: its text, date first seen, status (`new`, `tried`, `skipped`)." becomes "- **Tip**: not kept (FR-005)."
  Spec: Key Entities: "- **Memory**: one repository's prompt entries, tips and notes, plus the history on or off setting." becomes "- **Memory**: one repository's prompt entries and notes, plus the history on or off setting."
  Spec: SC-001: "- **SC-001**: After a restart, 100% of entries and statuses set before it are present (checked on 3 prompts, 2 tips, 1 note)." becomes "- **SC-001**: After a restart, 100% of entries and statuses set before it are present (checked on 3 prompts and 1 note)."
- **B: the tip ids in `~/.claude.json` `tipsHistory`.** The board reads the user's global Claude Code
  config (370 KB here, holding account and project data besides) on each poll and keeps each id it
  finds as a tip, `new` until marked. Ids, not texts (`agent-flag`), from an undocumented format that
  can change in any release; on the first read every tip ever shown (58 here) arrives `new`. Adds a
  tips list, marks and a `tips` limit to T003, T007 and T011, and a `$.env` read of `HOME`,
  `USERPROFILE` and `CLAUDE_CONFIG_DIR`.
  Spec: Key Entities: "- **Tip**: its text, date first seen, status (`new`, `tried`, `skipped`)." becomes "- **Tip**: its id as Claude Code records it, date first seen, status (`new`, `tried`, `skipped`)."

### D2: The Installation Constraints say installed components cost nothing outside `.specify/`. Do the memory's commands work there?

Answer (2026-11-29): A, as recommended

- **A (recommended): yes, on the user's ask only.** In a git repository without `.specify/` the board
  runs one more `git rev-parse` at session start (two in all, one today) and reads the memory file
  once; it shows nothing and writes nothing until the user runs a memory command there, since the file
  does not exist before one. Then the resume row and the history work as in a Spec Kit repository, with
  no poll and no feature progress (`no feature`). Every other command still answers N-1. Reads "cost
  nothing" as its stated "no blocking and no output". T004 and T006 to T010 carry it.
- **B: memory only with `.specify/`.** No new process; the memory commands answer N-1 outside
  Spec Kit, as every command does today.
  Spec: Edge Cases: "- A repository with no Spec Kit: the history, tips and notes still work; the feature progress part shows `no feature`." becomes "- A repository with no Spec Kit: the board keeps no memory there, and its commands answer as they do today."

### D3: Where is the memory kept?

Answer (2026-11-29): A, as recommended

Reopened for folders outside git (owner decision 2026-11-30, #548): C there, A unchanged in a git repository.
`$.env.get` works inside a module on 2.1.293 and later (the probe that said otherwise called it from a test's
own `$`). The cleanup of gone folders needs `$.fs.remove`, which exists from 2.1.333; before it nothing is
removed. `mods/speckit-board/hooks/memory.ts`: `configDirOf`, `memoryFileFor`, `forgetGoneFolders`.

- **A (recommended): `<git common dir>/speckit-team/board-memory.json`.** Beside the team hook's
  records; never tracked, shared by worktrees, its path from git with forward slashes on every OS. A
  folder that is not a git repository keeps no memory (contracts M-6; until #548, see above). A file that does not exist is an
  empty memory with no notice: none exists until the user acts (D2). T004, T006.
  Spec: Edge Cases: "- The kept memory is missing, empty, or not readable as intended: the board draws as it does today, shows one notice line saying the memory was not read, and never throws or blocks a prompt." becomes "- The kept memory is empty or not readable as intended: the board draws as it does today, shows one notice line saying the memory was not read, does not write over it (only `forget` does), and never throws or blocks a prompt. A memory never written is empty, with no notice."
  Spec: under Edge Cases: add "- A folder that is not a git repository: the board keeps no memory there, and the memory pane and its commands say so in one line."
- **B: `$.store`, one key per repository.** Works in any folder. One 4 MiB JSON file for every
  repository and the board's other keys: at the limits (about 60 KB a repository) about 65
  repositories fill it, after which every write is refused (a toast). Its behaviour across two
  sessions is not documented, so D4's re-read may not see the other session's write. `forget` deletes
  the key; whether the store's file still holds the text afterwards is the engine's (SC-004 untested).
- **C: a file per repository under the user's Claude Code config folder.** Works in any folder;
  needs `$.env` reads of `CLAUDE_CONFIG_DIR`, `HOME` and `USERPROFILE` and a hashed file name per
  repository; files of deleted repositories stay.

### D4: The plugin API can write a whole file but cannot rename, delete or lock one. How strictly does FR-013 hold?

Answer (2026-11-29): A, as recommended

- **A (recommended): re-read before every change.** Each change reads the file and writes it at
  once, and a session makes one change at a time. Another session's entries and marks are kept unless
  both sessions change the memory between one's read and its write (about a millisecond), when the
  later write wins and the earlier change is lost. T004 holds the re-read.
  Later (#546, 2026-12-13): on a Claude Code whose `$.fs.write` takes `ifVersion`, each write lands only at the
  version the file had before its read, and a miss reads and applies the change again, 5 tries in all; the window
  stays on engines that drop it (2.1.293).
  Spec: Edge Cases: "- Two sessions in the same repository at once: neither loses the other's entries or statuses." becomes "- Two sessions in the same repository at once: neither loses the other's entries or statuses, unless both change the memory within the same millisecond or so (plan D4), when the later change wins."
  Spec: FR-013: "- **FR-013**: Concurrent sessions in one repository MUST NOT lose each other's entries or status changes." becomes "- **FR-013**: Concurrent sessions in one repository MUST NOT lose each other's entries or status changes: each change re-reads the kept memory and writes it at once, so only two changes within the same millisecond or so can collide, the later one winning (plan D4)."
- **B: one file per session, merged on read.** Nothing is lost between two writers, since each writes
  only its own file. With no delete, a file stays for every session ever run; keeping FR-012's limits
  and `forget` means emptying other sessions' files, which brings the same window back for a session
  still running. About twice the I/O code in T006, a merge in T003, and each poll reads every non-empty
  file.

### D5: FR-012 lets an open entry go when nothing else can; US1-5 says an open one is never dropped for room alone. With 200 open prompts, what happens to the next one?

Answer (2026-11-29): A, as recommended

- **A (recommended): the oldest open prompt goes, and a toast says which.** As FR-012 reads; the
  same for the 51st open note. T002, T004.
  Spec: US1-5: "5. **Given** 200 entries are kept, **When** another prompt is sent, **Then** the oldest `done` or `dropped` entry goes first; an `open` one is never dropped for room alone." becomes "5. **Given** 200 entries are kept, **When** another prompt is sent, **Then** the oldest `done` or `dropped` entry goes first; an `open` one goes only when all 200 are `open`, and a toast names it."
- **B: the new one is not kept.** A toast says the history is full of open prompts; a pin past 50 open
  notes is refused with the same reason.
  Spec: FR-012: "- **FR-012**: The memory MUST hold at most 200 prompts, 200 tips and 50 notes per repository; at the limit the oldest `done`, `dropped`, `tried` or `skipped` entry goes first, and an open one goes only when nothing else can." becomes "- **FR-012**: The memory MUST hold at most 200 prompts, 200 tips and 50 notes per repository; at the limit the oldest `done`, `dropped`, `tried` or `skipped` entry goes first, and when every entry is open the new one is not kept and a toast says so."

### D6: How is the memory pane's new matcher verified live?

Answer (2026-11-29): A, as recommended

Reopened after audit finding C1. The earlier answer (2026-11-29, "no live-board check") left
constitution II's second rule unheld: T008 registers `ui.render` and `ui.scroll` on a new matcher,
`{ component: 'Pane', requestId: 'speckit-memory' }`, and II (`.specify/memory/constitution.md` :118)
and Workflow gate 3 (:212) require a change to plugin events to be seen in a live session before
merge. T005's headless `claude -p` draws no pane, so it holds `prompt.submit` only. Each option
below holds the constitution; the earlier answer does not, so it is not offered again.

- **A (recommended): a `memory` variant of `tools/live-board.mjs`, run in CI.** T013 and T014: the
  variant seeds a memory file, types a prompt, opens the memory pane and scrolls it; M1 reads the
  pane's row of that prompt off the screen (`prompt.submit` and `ui.render` fired), M2 a row the
  scroll brought in (`ui.scroll` fired). Its verdicts are unit-tested on hand-written screens; CI's
  `live-board` job runs it on Linux and macOS after the pane step, one more vhs session per leg (its time not
  measured; the tape is about as long as the pane variant's), and keeps
  its screens on failure like the others. Windows is not run, as for the band and pane variants. No
  dependency: vhs is already the job's. Pressing a row's `[ done ]` is left out: a button press is
  the same `ui.render` registration (P-4, C-4's change is unit-tested in T007). T015's "Verified"
  line says the memory pane was seen live and the resume row was not (the resume row draws through
  the band's existing matcher, so II does not ask for it). Changes T013, T014, T015 and Round 3;
  no FR, SC or scenario changes.
- **B: one hand check before merge.** A `quickstart.md` with the steps (`--plugin-dir`, history on,
  a prompt, `/speckit-board memory`, a scroll key) and what each screen shows; whoever opens the
  pull request runs it and the PR body says what was seen (II's "the PR MUST say what was
  observed"). No code and no CI time, but nothing catches a later Claude Code that stops firing the
  matcher: the next check is whoever next runs it by hand. Replaces T013 and T014 with one task
  writing `quickstart.md` (No test: a check a person runs), Round 3 drops the `[P]` slice, and
  plan.md's `quickstart.md` line names it.
- **C: amend the constitution.** Through `/speckit-constitution`, a MINOR or PATCH bump exempting a
  plugin pane registration whose component the board already registers on from II's live check.
  Outside this feature's lane (the constitution is not under `specs/`), it needs its own pull request
  first, and it weakens a rule for every later feature. T013 and T014 go; T015 keeps "not seen live".
