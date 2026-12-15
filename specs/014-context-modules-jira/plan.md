# Implementation Plan: Context Modules, with a Jira Epic Breakdown Module

**Branch**: `014-context-modules-jira` | **Date**: 2026-12-15 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/014-context-modules-jira/spec.md`

## Summary

A module is a Markdown file with a `roles:` frontmatter line. The user names modules with a leading
`--module <name>[,<name>...]` flag on `/speckit-team`; the skill checks them in its first Bash call
(`check team --module ...`), and every launch prompt carries a `Module:` line, as it carries `Project:`
(feature 007). The hook records the names at the Agent launch and, at `SubagentStart`, adds each named module's
block to the agent's `additionalContext` when the module names that agent's role. Modules come from the
repository (`.specify/modules/<name>.md`) or ship with the team (`modules/<name>.md` in this repo, installed to
`<install dir>/speckit-modules/<name>.md`); the repository's wins. The first module, `modules/jira.md`, applies to
product-owner, architect and spec-auditor. The board mod reads a `**Modules**: jira` line in `spec.md` and, for
such a feature, draws its task list as epic, stories and tasks.

## Technical Context

**Language/Version**: JavaScript ES modules on Node 22 or newer (hook, installer, tests); TypeScript for the board mod, run by Claude Code's plugin engine
**Primary Dependencies**: none (constitution IV); the board uses the plugin API only
**Storage**: module files in the repository or the install dir; one per-session record `<git dir>/speckit-team/module/<session>.json` holding names, never text (D-P2)
**Testing**: `npm test` (`node --test`): `test/modules.test.mjs` (new), `test/install.test.mjs`, `test/e2e.test.mjs`; the board's `mods/speckit-board/tests/*.test.ts(x)` under `claude plugin test`
**Target Platform**: Windows (Git Bash, PowerShell), macOS, Linux; Claude Code, and Codex through the same hook
**Project Type**: CLI hooks, installer and skills; a Claude Code plugin (board)
**Performance Goals**: a run with no module starts every agent with byte-identical context (SC-006); the hook reads module files only at `check`, at a launch that names one and at the start of an agent a module names
**Constraints**: module file at most 16,384 bytes (FR-005); module text never decides a guardrail (FR-009)
**Scale/Scope**: one shipped module; any number of repository modules

## Constitution Check

| Rule | Tasks | How |
|---|---|---|
| I. Test-First: every behaviour change has a test under `npm test`, seen failing | T001, T003, T005, T007, T008, T010, T012 | each implementation task follows its red tests; board tests run in `claude plugin test`, itself run by `test/board-mod.test.mjs` |
| I. Assert what a caller observes | T003, T005, T010, T012 | CLI stdout and exit code, the `SubagentStart` JSON, the pane's rows, never private state |
| II. Every hook path handles malformed input without throwing | T005, T006 | unreadable record, a module gone or grown since launch, a bad `Module:` line: each a test, each a `systemMessage` and a start without it |
| II. Wiring change verified live | n/a | no hook entry, matcher or event is added or changed: the existing `SubagentStart` and `Agent` PreToolUse entries carry it (T015 runs one live session anyway, D2 B) |
| III. Observers never block | T010, T011, T012, T013 | the board's breakdown is pure parsing of files it already reads; unreadable or odd input draws a group or the existing notice (FR-026) |
| IV. Zero runtime dependencies | T004 | No test: no dependency is added (rule of how the work is done) |
| V. Versioned public contracts | T004, T009, T014 | `--module`, the `module` CLI mode, `.specify/modules/` and `speckit-modules/` are additive; contracts/module.md; README lists them |
| VI. Local and private by default | T006 | module text goes only into the local agent's context; the session record holds names only (D-P2) |
| VII. Every supported platform | T003, T005 | CRLF and U+2028 normalised as for projects; paths emitted with forward slashes; CI runs the three OSes |
| VIII. Docs in the same change | T004, T009, T014 | CAPABILITIES with the new mode (T004), rules and INVARIANTS with the skill section (T009), README and the rest (T014) |
| Installation: idempotent, marker, uninstall removes, validate first | T003, T004 | the module is one more entry of `files()` in `install.mjs`, with the stamped marker as a frontmatter comment |
| Authoring: skill under 500 lines and within 46,080 bytes | T009 | held by `test/skills.test.mjs`; `skills/speckit-team/SKILL.md` is 421 lines and 38,596 bytes before the change |
| Workflow gates: `claude plugin validate` and `test` for the board | T012, T013 | run by `test/board-mod.test.mjs` |

Not applicable: VI's event-field opt-in (no event format changes), the Codex per-tool-call allowance (no new entry).

## Project Structure

### Documentation (this feature)

```text
specs/014-context-modules-jira/
├── plan.md
├── data-model.md        # module record, board breakdown
├── contracts/module.md  # file format, CLI, block, Module: line, flag, board line
└── tasks.md
```

### Source Code (repository root)

```text
modules/jira.md                          # new: the shipped Jira module
hooks/speckit-team.mjs                   # module CLI, check --module, Module: record, SubagentStart, scope
install.mjs                              # installs modules/*.md to <dir>/speckit-modules/
skills/speckit-team/SKILL.md             # --module flag, ## Module section, Module: line
skills/speckit-patch/SKILL.md            # refuses --module
mods/speckit-board/hooks/model.ts        # parseBreakdown, storySections
mods/speckit-board/hooks/register.tsx    # pane draws the breakdown
mods/speckit-board/types/index.d.ts      # SpeckitBoard.breakdown
test/modules.test.mjs                    # new
```

**Structure Decision**: modules follow feature 007's project path end to end (`renderProject`, `parseProject`,
`projectFile`, the `SubagentStart` `give`), so a reader of one knows the other.

## Decisions

### D-P1: Where modules live and which wins
Repository modules are `.specify/modules/<name>.md`; shipped ones are `modules/<name>.md` here, installed to
`<install dir>/speckit-modules/<name>.md` (Claude Code: `~/.claude/speckit-modules/`). The repository's file
of a name replaces the shipped one (FR-002). `.specify/` is already outside every writing role's lane, so FR-010
holds for repository modules with no new rule; the install dir gets one (D-P4).

### D-P2: The session record holds names, never text
`module/<session>.json` is `{ session_id, names, at }`, written or removed at every team-role launch, as
`project/<session>.json` is; `SubagentStart` reads the files again, so an edit between launch and start reaches
the agent (spec edge case). It joins the per-session records the 30-day prune removes.

### D-P3: How the board knows the Jira module shaped a feature
The Jira module tells product-owner to write `**Modules**: jira` under the spec's `**Status**` line, and
spec-auditor to report its absence. The board reads that line from `spec.md`, which it already reads (FR-022).
Tasks of Setup, Foundational and Polish phases carry `[SHARED]` in place of a story label; the board groups them
as `Shared work` and a task with neither label as `no story` (FR-019, FR-024).

### D-P4: The shipped modules are team files
`isTeamFile` counts `<install dir>/speckit-modules/`, and `laneProblem` denies a write there for every scope rule,
not only `protected`, before its outside-the-repo exit (FR-010).

### D-P5: Order and duplicates
Module blocks follow the project block in `additionalContext`, in the order the `Module:` line names them; a
name given twice loads once.

### D1: What does a module reach in the modes that run roles in the main session?

Answer (2026-12-15): A, as recommended

- **A (recommended): The session holds every active module and follows each only while acting as a role it names.**
  In `--team skill-agents`, the writer roles of `--team hybrid` and `--team noagents`, the main session has the
  blocks from `check team --module`, as it has a project's block; agents (the gates in hybrid, every role in the
  default mode) get only the modules that name them, from the hook. "A role does not receive it" then holds for
  agents and is an instruction in the session: the README's Known limits says so. Tasks: T008, T009, T014.
  Spec: FR-007: "- **FR-007**: Each role a module applies to MUST receive the module's full text at the start of its work, in every run and fix round, and a role the module does not apply to MUST NOT receive it." becomes "- **FR-007**: Each role a module applies to MUST receive the module's full text at the start of its work, in every run and fix round. A role launched as an agent that the module does not apply to MUST NOT receive it; in the modes that run roles in the main session, the session holds every active module and follows each only while acting as a role it names."
- **B: Refuse `--module` in skill-agents, hybrid and noagents.** Keeps FR-007 as written, at the cost of
  modules in three of the four modes; T008 and T009 test and write a refusal instead.
  Spec: FR-001: "- **FR-001**: The user MUST be able to activate one or more modules by name when starting a run of the team pipeline, in every run mode it has." becomes "- **FR-001**: The user MUST be able to activate one or more modules by name when starting a run of the team pipeline in the mode that launches every role as an agent; the other modes MUST refuse a module before anything starts."
  Spec: under Edge Cases: add "- A module named in a mode that runs roles in the main session is refused before anything starts."

### D2: A live session with the Jira module and the board, beyond the tests?

Answer (2026-12-15): B, live run, chosen by the owner

- **A (recommended): No; the docs say the loading is verified by unit and end-to-end tests against the fake API,
  and the breakdown's effect on real model output not at all.** No hook wiring changes (constitution II), and US2
  and US3's scenarios are model behaviour no deterministic test can hold; the module's text is what T001 checks.
- **B: One live `/speckit-team --module jira` run on a sample epic, recorded in `docs/live-results.md`.** Real
  model usage on the owner's plan; adds a task after T014 and a dated entry.
