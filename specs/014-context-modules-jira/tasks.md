---
description: "Tasks for feature 014: context modules, with a Jira epic breakdown module"
---

# Tasks: Context Modules, with a Jira Epic Breakdown Module

**Input**: `specs/014-context-modules-jira/`: plan.md, spec.md, data-model.md, contracts/module.md

**Tests**: required (constitution I). Each test task is written and seen failing before its implementation task.

**Order**: US4 (the module's text) comes before US1 because US1's installer and `check` tests load the shipped
`modules/jira.md`. US2 and US3 are carried out by the module's text: their FRs are tested in T001; their scenarios
are model behaviour, which D2 leaves to the docs as not verified.

## Format: `[ID] [P?] [Story] Description`

---

## Phase 1: User Story 4 - The Jira module itself (Priority: P1)

**Goal**: `modules/jira.md` exists and teaches the hierarchy, clarification and breakdown.

**Independent Test**: `node --test test/modules.test.mjs` with the content cases.

- [X] T001 [US4] Content tests for the shipped module in test/modules.test.mjs (new file): read `modules/jira.md` and
  cover FR-005 (whole file at most 16,384 bytes), FR-014, FR-015, FR-016, FR-017, FR-018, FR-019, FR-020, FR-021, FR-022
  and US4 scenarios 1 to 5. What the plan fixes, for the cases to fail on: the frontmatter `roles:` line names exactly
  `product-owner, architect, spec-auditor` (FR-016, C1); the body has these `## ` headings, in this order:
  `Hierarchy`, `When this module acts`, `Clarifying the epic`, `Epic to stories`, `Story to tasks`, `Checks for
  spec-auditor`, `Worked example`; the numbers `1 to 8` stories and `1 to 10` tasks appear in `Hierarchy`; the
  checklist under `Clarifying the epic` has at least 7 list items, each holding a `?`, and the section says `at most 5`;
  `Epic to stories` and `Story to tasks` are numbered lists (`1.` onwards) of at least 5 steps each; `Story to tasks`
  names the `[SHARED]` label (D-P3); the module tells product-owner to write the line `**Modules**: jira` (C8, FR-022);
  `Checks for spec-auditor` names a task without a story, a story without acceptance criteria, more than 8 stories,
  more than 10 tasks and a missing `**Modules**: jira` line (FR-021, D-P3); `Worked example` holds `Epic`, at least 2
  stories and a task list carrying `[US1]`. No em-dash and no curly quote in the file (constitution VIII prose).
- [X] T002 [US4] Write modules/jira.md (new): frontmatter `---`, a comment line `# speckit-agents: managed by
  install.mjs` (the installer stamps it, `install.mjs: MARKER`, `STAMPED`), `roles: product-owner, architect,
  spec-auditor`, `---`; then the seven sections T001 names, written for an agent: definitions of epic, story and task
  and their relations (an epic is the feature, its stories are the spec's user stories, its tasks are `tasks.md`'s,
  D-P3); which role acts at which phase; the clarification checklist of 7 areas with an example question each, asked
  at the spec stop through `## Open Questions`, at most 5, only on areas the epic leaves open; the epic-to-stories
  steps (vertical slices by user outcome, independently testable, priority, "As a <user>, I want <capability>, so
  that <benefit>", at least 2 Given/When/Then criteria, split the epic past 8 stories and say so at the spec stop);
  the story-to-tasks steps (each task labelled `[US<n>]`, or `[SHARED]` for Setup, Foundational and Polish work, a
  checkable done criterion, tests before the work, startable in order, split a story past 10 tasks); the spec-auditor
  checks, each reported as HIGH; a worked example (a short epic, its stories, the tasks of one story). At most 16,384
  bytes. Prose rules: no em-dashes, no curly quotes.

---

## Phase 2: User Story 1 - Activate a module for a run (Priority: P1), the CLI and the install

**Goal**: modules are found, checked, listed and installed.

**Independent Test**: `node --test test/modules.test.mjs` with the CLI and install cases.

- [X] T003 [US1] CLI and install tests in test/modules.test.mjs, covering FR-002, FR-003, FR-004, FR-005, FR-006,
  FR-011, FR-013, FR-027 and US1 scenarios 2, 3 and 7. Repository modules: a temp repo from `test/hook-helpers.mjs:
  repo`, run with `test/hook-helpers.mjs: HOOK` through `spawnSync` as `test/install.test.mjs: check` does (args
  `module`, `module <name>`). Shipped modules and `check`: install into a temp dir with `install.mjs --claude-dir
  <dir>` (pattern `test/install.test.mjs: install`) and run `<dir>/hooks/speckit-team.mjs`; `check` needs a trusted,
  committed repo (`test/install.test.mjs: trust`, `commitAll`, `checkTeam`). What the plan fixes: every refusal
  text and the list format of contracts/module.md C2 and C3; a repository module hides the shipped one of the same name
  (D-P1); the block header and precedence lines of C4, the text indented two spaces and CRLF text read as LF; `check
  team --module jira,jira --project <p>` and `--project <p> --module jira` both print the project block, then one
  `Module jira (shipped): applies to product-owner, architect, spec-auditor; <n> bytes.` block (C5, D-P5); any refused
  module makes `check` print that refusal only and exit 1; the installer writes
  `<dir>/speckit-modules/jira.md` with the stamped marker, a second run changes no byte, and `--uninstall` removes it
  and the folder.
- [X] T004 [US1] Implement in hooks/speckit-team.mjs and install.mjs, per contracts/module.md C1 to C5. Hook, beside the
  project code (`PROJECTS_DIR`, `PROJECT_NAME`, `renderProject`, `projectNames`, `projectRefuse`, `projectSay`,
  `LINE_BREAKS`, `TEAM_ROLES`, `TEAM_DIR`): add `MODULES_DIR = '.specify/modules'`, `SHIPPED_MODULES =
  path.join(TEAM_DIR, 'speckit-modules')`, `MAX_MODULE = 16384`, `moduleNames(): { name, source }[]`,
  `renderModule(name): { block, roles, source, size } | { refused }`; add `'module'` to `CLI` and a `mode ===
  'module'` branch after the `project` one; widen the `check` argument parse (the `rest` check near `#338`) to C5 and
  print the module blocks after `renderProject`'s. Installer: add each `modules/*.md` to `files()` with dst
  `path.join(claudeDir, 'speckit-modules', <name>)`, and to the Codex list beside `at('skills', n, 'SKILL.md')`, so
  the marker is stamped as for every file (`rendered.set`, `MARKER`, `STAMPED`). The block drops frontmatter
  comment lines, so the marker never reaches an agent. Add the `module [<name>]` row and `--module` on the `check`
  row to docs/CAPABILITIES.md's mode table, which `test/docs.test.mjs` holds to the hook's modes. No test: no
  dependency is added (constitution IV).

---

## Phase 3: User Story 1 - Activate a module for a run (Priority: P1), launches and the skills

**Goal**: an agent a module names starts with its block; the skills write and refuse the flag.

**Independent Test**: `node --test test/modules.test.mjs test/install.test.mjs`; the e2e case with `claude` on PATH.

- [X] T005 [US1] Launch and start tests in test/modules.test.mjs, covering FR-001, FR-007, FR-008, FR-009, FR-010,
  SC-001, SC-006 and US1 scenarios 1, 4, 5 and 6, through `test/hook-helpers.mjs: run` with `['gate', ...]` payloads
  as `test/hook.test.mjs` sends an Agent PreToolUse (`tool_name: 'Agent'`, `tool_input.subagent_type`,
  `tool_input.prompt`, `session_id`) and `['start']` with `hook_event_name: 'SubagentStart'`, `agent_type`,
  `agent_id`, `session_id`. What the plan fixes (contracts/module.md C6, D-P2, D-P4, D-P5): a module naming
  product-owner and architect reaches both and not test-writer; with a `Project:` line too the project block comes
  first, then the modules in the order named, a name given twice once; with no `Module:` line the
  `additionalContext` is byte-identical whether or not `.specify/modules/` holds a module (SC-006); a launch without the line after one with it clears the record; a patcher launch never writes one;
  an unknown name adds C6's note and the others still load; a module deleted or grown past 16,384 bytes between launch
  and start gives C6's systemMessage and the agent starts without it; an unreadable record gives C6's systemMessage;
  a typed `/speckit-team --module jira --team noagents x` still counts as noagents (`typedRoles`); writes to
  `.specify/modules/x.md` by product-owner, architect, test-writer and implementer are denied, and a write to
  `<install dir>/speckit-modules/jira.md` is denied for every scope rule (D-P4, install with `install.mjs` as in T003).
- [X] T006 [US1] Implement in hooks/speckit-team.mjs per C6 and D-P2, D-P4, D-P5: `moduleFile(sessionId)` beside
  `projectFile`; `parseModules(prompt)` beside `parseProject`, with C6's regex; in the Agent PreToolUse branch (after
  the `parseProject` block, `addNote` for notes) remove then write the record for team roles, remove only for
  patcher; in the `SubagentStart` tail (`give`, `readState`) read the module record, render the modules that name
  `type` and pass `[projectBlock, ...moduleBlocks]` joined by a blank line to `give`, keeping the no-record,
  no-project path's `give('', true)` when neither applies; add `'module'` to the per-session record dirs the prune
  walks (the list with `'project'`, `'choice'`); skip `--module <word>` in `typedRoles` as `--project` is; count
  `speckit-modules/` in `isTeamFile` and, in `laneProblem`, deny a write to it for every rule before the
  `repoRel(abs) === null` exit, with `<actor> may not write <shown>: it is a module the team ships. Report what should
  change instead.`. The hook never reads module text when deciding (FR-009).
- [X] T007 [US1] End-to-end case in test/e2e.test.mjs, covering FR-007, beside the `#268` project cases (same
  skip on `noClaude`, same fake-API session helpers): a repository module naming test-writer and a launch prompt with
  `Module: <name>`; test-writer's first request holds the module's text and a spec-auditor launched in the same
  session does not. It fails with `SPECKIT_E2E_NO_HOOK=1` (project instructions).
- [X] T008 [US1] Skill tests in test/install.test.mjs, covering FR-001, FR-007 (D1 A), FR-011 and FR-012, with
  `teamSkill`, `skillSection`, `flat` as the `007 T010` test does for `Project:`: the `argument-hint` and the
  leading-flags sentence of `## Team` name `--module`; a `## Module` section runs `check team --module '<names>'`
  (combined with `--project` in that one call), stops with nothing launched on exit 1, and tells the user the
  `Module ...` header line of each block; `## Handoffs` puts a `Module:` line after `Project:` in every launch prompt
  and never the block, and the skill's sample `Module:` line matches C6's regex (the twin); `## Skill agents` and
  `## No agents` tell the session to follow each module only while acting as a role it names (D1 A);
  `skills/speckit-patch/SKILL.md` refuses `--module` with `modules apply to /speckit-team only` (C7, FR-012);
  `docs/INVARIANTS.md` names the `Module:` twin.
- [X] T009 [US1] Write skills/speckit-team/SKILL.md (`argument-hint`, `## Team`'s flag list, `## Handoffs`'s line
  rules, a `## Module` section after `## Project`, one sentence each in `## Skill agents`, `## Hybrid` and `## No
  agents` per D1 A, the hand-over naming active modules) and skills/speckit-patch/SKILL.md (the refusal), the
  `## Module` entry in docs/rules.md that `test/rules.test.mjs` requires for a new section, and the `Module:` twin in
  docs/INVARIANTS.md beside the `Project:` one. Keep the skill within `test/skills.test.mjs`'s limits (500 lines,
  46,080 bytes).

---

## Phase 4: User Story 5 - The breakdown on the board (Priority: P2)

**Goal**: the pane draws epic, stories and tasks for a feature the Jira module shaped.

**Independent Test**: `claude plugin test` in mods/speckit-board (run by `test/board-mod.test.mjs`).

- [X] T010 [US5] Model tests in mods/speckit-board/tests/model.test.ts, covering FR-022, FR-023, FR-024, FR-025 and
  FR-026, for `parseBreakdown` and `storySections` as data-model.md defines them (C8, D-P3): null without the
  `**Modules**` line or without `jira` in it, and for a line after the first `## `; `Jira` matches; the epic from
  `# Feature Specification:`, else the feature name; stories with id, title and priority; `[US<n>]`, `[SHARED]`,
  an unknown `[US9]` and an unlabelled task each in its section; section order and titles (`Shared work`,
  `US<n> <title> · <priority>`, `no story`); fold state and counts as `taskSections`; empty, CRLF and garbage input
  return without throwing.
- [X] T011 [US5] Implement in mods/speckit-board/hooks/model.ts `parseBreakdown(spec: string | null | undefined, feature:
  string): SpeckitBreakdown | null` and `storySections(b: SpeckitBreakdown, tasks: readonly SpeckitTask[], isAllShown:
  boolean): TaskSection[]` (reusing `TaskSection`, `nextTask`, the fold rule of `taskSections`), and in
  mods/speckit-board/types/index.d.ts `SpeckitStory`, `SpeckitBreakdown` and `SpeckitBoard.breakdown?`, per
  data-model.md.
- [X] T012 [US5] Pane tests in mods/speckit-board/tests/board.test.tsx, covering FR-023, FR-024, FR-025, FR-026 and
  US5 scenarios 1 to 5, with the file's existing board fixtures (the `the pane lists the phases ... tasks by section`
  and `#346` tests): a feature whose `spec.md` has `**Modules**: jira` shows `epic <title>` and the story sections
  in place of the phase sections; ticking a task and refreshing raises its story's count; a feature without the line
  renders as the existing tests expect; a long breakdown pages with `↑ n more` / `↓ n more`.
- [X] T013 [US5] Implement in mods/speckit-board/hooks/register.tsx: in `snapshot`, set `breakdown:
  parseBreakdown(spec, name)` on the board; where the pane builds its task rows (`taskSections(b.tasks, isAll)`, both
  the row count and the rows), use `storySections` when `b.breakdown` is set and draw one `epic <title>` row first,
  counted in the rows the pane asks for. A spec it cannot read leaves `breakdown` null (FR-026, constitution III).

---

## Phase 5: Polish

- [X] T014 Docs, FR-028 (No test: docs; links held by `test/docs.test.mjs`): README.md (a `### Modules` section after
  `### Project knowledge`: what a module is, the flag, the two sources and which wins, the file format, limits and
  precedence, the `module` mode, writing one, the Jira module; the guardrail rows that name `.specify/projects/`
  also name `.specify/modules/` and the installed `speckit-modules/`; `### What it draws` for the breakdown;
  troubleshooting entries for each C2 refusal; Known limits for D1 A; `### What was verified` per D2 B, naming T015's live entry; Repository
  layout for `modules/`), docs/GLOSSARY.md (module, epic, story, task, shared work), docs/architecture/team-modes.md
  (what a module reaches in each mode), and the usage comment at the top of install.mjs (`/speckit-team --module`).
- [X] T015 Live check, D2 B (No test: a live session with real models, recorded, not asserted): install the team from this branch into a scratch repository with Spec Kit, run `/speckit-team --module jira` with a short sample epic through the spec stop and the plan stop, stopping before the build, and check the spec and tasks against the module's rules (at most 5 questions, none on an area the epic states; every story with a goal statement and at least 2 Given/When/Then criteria; at most 8 stories; every task labelled `[US<n>]` or `[SHARED]`; at most 10 tasks a story; the `**Modules**: jira` line). Add a dated entry to docs/live-results.md with the Claude Code version, what was observed and what did not hold, and open the board on the scratch repo to note whether the breakdown view drew.

---

## Dependencies & Execution Order

- Phase 1 before Phase 2 (the shipped module is installed and checked); Phase 2 before Phase 3 (`renderModule`);
  Phase 4 needs only C8 and can follow Phase 1; Phase 5 last.
- Within a phase, each test task before its implementation task.
- T015 after T014, on the finished build.
- No `[P]`: T001, T003 and T005 share test/modules.test.mjs, and T004 and T006 share the hook.
