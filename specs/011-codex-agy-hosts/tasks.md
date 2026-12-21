---
description: "Tasks for 011: Codex and Antigravity as hosts for the team"
---

# Tasks: Codex and Antigravity as Hosts for the Team

**Input**: `specs/011-codex-agy-hosts/` (spec.md, plan.md, research.md, data-model.md, contracts/hosts.md, quickstart.md)

**Tests**: required (constitution I). Each slice's test tasks come first and are seen failing.

Written as plan.md's decisions make them (D1 A, D2 A, D3 A, D4 by measurement).

## Format: `[ID] [P?] [Story] Description`

Line numbers are as of commit `3738215`; grep the symbol if they moved. Three pull requests, each on top
of the one before, base `main`, merged with merge commits: A is Phase 2, B is Phases 3 to 5, C is Phase 6.
Each ends by regenerating `docs/CHANGELOG.md`.

Existing helpers: `test/hook-helpers.mjs`: `repo`, `run(dir, args, payload, hook)`, `write`, `denied`,
`pass`, `handback`, `decided`, `stateDir`, `msg`. `test/install.test.mjs`: `claudeDir`, `install`, `flat`.

## Phase 1: Setup

None: the repository, its suite and CI exist.

## Phase 2: Foundational, pull request A: the host edge, Claude Code unchanged (US3, P1)

**Goal**: the hook can be told a host and answers in that host's format; nothing changes for Claude Code.
**Independent test**: every existing test passes unmodified, and a hook command with no `--host` decides
as before.

- [X] T001 [US3] Amend `.specify/memory/constitution.md` to 1.6.0 (FR-022 (No test: docs)): principle II
  names hosts (a crashed hook lets the action through on Claude Code and Codex and blocks it on
  Antigravity; the path rule allows an unquoted path where a host mangles a quoted one, and then a path
  with a space is refused); Installation Constraints allow, on a host whose hooks are global, one hook
  process per tool call that exits with no output (D1 A); the Sync Impact Report on top. Proposed for the
  owner's merge with pull request A.

**Slice F1**: the edge (FR-006, FR-013, US3-2)

- [X] T002 [US3] Test that no host flag changes nothing, in new `test/hosts.test.mjs`. Covers US3-2,
  SC-003. For one payload per mode the hook has (`MODES`, test/hook.test.mjs:769), the output with
  `--host claude` before the mode equals the output without it, byte for byte, and the hook does not read
  `hooks/speckit-hosts.mjs` in either (rename it away in a copy of `hooks/` and run from there).
- [X] T003 [US3] Test the edge's answers in `test/hosts.test.mjs`. Covers FR-006, FR-013,
  contracts/hosts.md section 3's answer table. `toHost` for each host and each row. Through the hook with
  `--host antigravity`: empty stdin, malformed JSON, an unknown event and a `PreToolUse` nothing objects
  to each print the no-objection answer and exit 0; with `--host codex` they print nothing. An unknown
  host name prints one `systemMessage` and never throws.
- [X] T004 [US3] Implement the edge. New `hooks/speckit-hosts.mjs`: `export const HOSTS: Record<string,
  { explicitAllow: boolean, rewrites: boolean }>`, `export function fromHost(host: string, raw: object):
  object` (identity for now), `export function toHost(host: string, event: string, out: object | null):
  string`. In `hooks/speckit-team.mjs`: read a leading `--host <name>` before `mode` (ahead of
  `let input` :136), load the module only when the host is not `claude`, pass stdin through `fromHost` and
  `emit` (:197) through `toHost`, and for `explicitAllow` register the exit writer. Add the file to
  `OWN_SOURCES` (:102) and to both `buildOf` twins (hook :1542, install.mjs:58), with the case
  `test/hook.test.mjs` asks for a new guardrail file.

**Slice F2**: several paths in one write (FR-008)

- [X] T005 [P] [US3] Test a write call that names several files, in `test/hook.test.mjs` and
  `test/hook-patch.test.mjs`. Covers FR-008, US5-1. A `Write` payload with `tool_input.file_paths` of
  three: `scope tests`, `scope no-tests`, `scope only` and `scope protected` each refuse it when one path
  is outside the lane and name that path; `patch` counts all three against the 2-file budget.
- [X] T006 [US3] Implement `writePaths(input: object): string[]` in `hooks/speckit-team.mjs` beside
  `scopeCheck` (:1671): `file_path` or `notebook_path`, then `file_paths`. Use it in `scopeCheck`, in the
  gate's scope half (:1713) and in `patch` (`wrote`, :4205).

**Slice F3**: what holds where (FR-014, FR-016, FR-018, SC-001)

- [X] T007 [US3] Test the guardrail table in `test/hosts.test.mjs`. Covers FR-014, FR-018,
  SC-001, contracts/hosts.md section 5. `GUARDRAILS` has one entry per row of README.md's
  guardrail table (`mdSection` of test/install.test.mjs reads it); every host cell is `held` with
  evidence that names an existing test or a heading of `docs/hosts.md`, or `weaker` or `not held` with a
  reason; `docs/hosts.md`'s table equals what the data renders; each "Measured behaviour" row there names
  its test or live check. (The `weaker:` lines of `check` are T018's: `check` runs only from an installed
  copy, and the installer has no `--host` before T017.)
- [X] T008 [US3] Implement `export const GUARDRAILS` and `export function renderGuardrails(): string` in
  `hooks/speckit-hosts.mjs`, with Claude Code's column `held` from today's tests and the two new columns
  `not held` ("not built yet") until their pull requests fill them; new `docs/hosts.md`; README.md ("Guardrails", "Test suite"
  counts), CLAUDE.md (Layout, Rules: the edge and the table) and `docs/rules.md` where a rule's holder
  changes (FR-023 (No test: docs)).

**Checkpoint**: pull request A. `npm test` green with no existing test changed.

## Phase 3: User Story 1 and 2, pull request B: the pipeline on Codex, never silently off (P1)

**Goal**: the nine agents run on Codex under the same rules, and a run stops when the hooks are not in
force. **Independent test**: the real Codex CLI against the fake API refuses what Claude Code refuses,
and every case fails with the installed hook replaced by one that does nothing.

**Slice C1**: a role's rules from its identity (FR-007)

- [X] T009 [P] [US1] Test the roles manifest in new `test/install-hosts.test.mjs`, through
  `--host codex --codex-dir <dir>` (so it is built with T017, whose flag it needs). Covers FR-007,
  data-model.md "Roles manifest". For each of the nine agents, `roles.<role>.hooks` equals the
  frontmatter's commands (event, matcher, arguments split outside double quotes) and `tools` its `tools:`
  line; `session` equals `SETTINGS_GATES` (install.mjs:78).
- [X] T010 [US1] Test `role` mode in `test/hosts.test.mjs`, on a manifest the test builds from
  `agents/*.md` with its own reader, so it shares no mistake with the installer's. Covers FR-007, US1-2, US1-3, the edge cases
  "two roles side by side", "an agent the team does not know" and the manifest rules of data-model.md.
  With `agent_type: implementer`, a write to a test file is refused with the reason `scope no-tests`
  gives; with two agents' payloads interleaved each gets its own rule; an unknown `agent_type` and a call
  with none get no decision; an event with two commands runs both and the first refusal wins; a missing
  manifest, an unreadable one and one of another build refuse a team role's call and name the reinstall.
- [X] T011 [US1] Implement mode `role` in `hooks/speckit-team.mjs`, resolved ahead of `noDecision` so
  the mode it resolves to gets every later check: one command for the event runs in the same process by
  replacing `mode` and `args`, several run as one child each on the translated payload
  (`spawnSync(process.execPath, [hook, ...args], { input })`), the first refusal winning. The manifest
  itself, `rolesManifest(agentTexts: Record<string, string>): object` in `install.mjs` beside `roleSkill`
  (:179), is written with T017.

**Slice C2**: Codex's payloads (FR-006, FR-008, FR-010, FR-012, FR-027)

- [X] T012 [US1] Test Codex's translation in `test/hosts.test.mjs` on recorded payloads under new
  `test/fixtures/hosts/codex/` (recorded 2026-11-29 with the fake API harness that T022 grows into a test
  file; the shapes are research.md R1 to R8). Covers FR-006, FR-008, FR-010, FR-012, FR-027, US1-6, contracts/hosts.md
  sections 2 and 3. `spawn_agent` becomes the `Agent` launch whose `Team:`, `Unbuilt:` and `Project:`
  lines the gate records (`agentLaunch`, `teamRecord`, test/hook.test.mjs:1786); a team role launched
  with `fork_context: true` or with no `agent_type` is refused; a patch adding, updating, deleting and
  moving files yields each path, as the `apply_patch` tool and as a `Bash` command that starts with
  `apply_patch` (R2c); a patch that cannot be read, and a write tool's payload with no readable path, are
  refused for a team role with a reason naming the shape (the edge case "a host upgrade changes a payload
  shape"); `SubagentStop` reaches `verdict`, `result` and `ends` with the report; a `PostToolUse` of the
  wait tool reaches `relay`; a `UserPromptSubmit` of `$speckit-implement` is stopped before an audit PASS and one of
  `$speckit-team --team test-writer,implementer x` records the typed roles (`typedTeam` :1826).
- [X] T013 [US1] Implement `HOSTS.codex` in `hooks/speckit-hosts.mjs`: its `fromHost` branch and
  `export function patchPaths(patch: string): string[] | null` (`null` for a patch it cannot read), used
  for the tool and for a shell command that starts with `apply_patch`.

**Slice C3**: tools outside the lane, and a role with no identity (FR-009)

- [X] T014 [P] [US1] Test in `test/hosts.test.mjs`. Covers FR-009, US1-5, the edge cases "a tool the team
  has never heard of" and "a role's call with no identity". In `role` mode a read-only role's call to a
  tool-server tool and to `apply_patch` is refused before any other rule, naming the role's tools; a
  writing role's is refused for the tool-server tool only. With a running record for the session
  (data-model.md), a shell or write call that names no agent is refused with the reason, and after the
  role's `SubagentStop` it is not.
- [X] T015 [US1] Implement the tool check and the running record in `role` mode and in `start`
  (hooks/speckit-team.mjs:2818).

**Slice C4**: the installer for Codex (FR-001 to FR-005, US1-1, US3-1, US6)

- [X] T016 [US1] Test `--host codex` in `test/install-hosts.test.mjs`. Covers FR-001, FR-002, FR-003,
  FR-004, FR-005, US1-1, US2-4, US3-1, US6-1, US6-2, SC-006, contracts/hosts.md section 1. Into a
  throwaway `--codex-dir`: the nine `agents/<role>.toml` with the marker, `name`, `description`, the body
  as `developer_instructions` and no `model`; three skills; the hook scripts and the manifest; the
  entries merged into a `hooks.json` that already holds entries of the user's, which keep their bytes and
  order; a second run changes nothing; an unknown host, an unparseable `hooks.json`, and `--board` or
  `--models` with `codex` exit 1 with nothing written; uninstall leaves the folder byte-equal to its
  state before, and leaves a Claude Code install in another folder working; the printed next steps put
  the trust step first. With no `--host`, the paths written into a `--claude-dir` and the entries
  added to its `settings.json` equal the list committed as `test/fixtures/hosts/claude-install.json`,
  taken from `main` at `3738215` (US3-1; the bytes are T020's).
- [X] T017 [US1] Implement in `install.mjs`: `--host`, `--codex-dir` in `FLAGS` (:114); `const
  HOST_WRITERS: Record<string, { dir(): string, files(): Array<{ rel: string, text: string }>,
  entries(): object[], next: string[] }>`; `tomlAgent(role: string, text: string): string`;
  `mergeEntries(hooksText: string, entries: object[]): string` and its inverse for uninstall, written
  beside `withGates` (:299) and reusing `styleOf` and `serialize` (:285, :291); the install record's
  `host` and `hookEntries` (:258).

**Slice C5**: hooks in force (FR-015, FR-016, US2)

- [X] T018 [US2] Test in `test/install-hosts.test.mjs` (`check` runs only from an installed copy). Covers FR-015, FR-016, US2-1, US2-2, US2-3, US2-5,
  SC-005, contracts/hosts.md section 4. `check` with `--host codex`: exit 1 naming the trust step with no
  armed record, with one older than 60 seconds, and with one of another build; exit 0 after a
  `PreToolUse` payload whose command is the hook's own `check` went through `role`; then one `weaker:`
  line per reason a `GUARDRAILS` entry is weaker or not held on Codex, naming its rules, and none with no host; a `newer:` line
  when a stand-in `codex` on `PATH` reports a version above `package.json`'s `config.codex`.
- [X] T019 [US2] Implement the armed record in `role` mode and its test in `check`
  (hooks/speckit-team.mjs:1617), with the `weaker:` and `newer:` lines; `"codex"` in `package.json` `config`, held by a new case in
  `test/versions.test.mjs`.

**Slice C6**: one source per prompt (FR-002, FR-025)

- [X] T020 [US1] Test the Codex rendering in `test/install-hosts.test.mjs`, and that Codex loads it in
  `test/e2e-codex.test.mjs`. Covers FR-002, FR-025, the edge case "a team skill on a host whose command prefix
  differs". Each of the three skills is its source with the `$` prefix, `--host codex` in every hook command and
  one `## On Codex` section, under the authoring limit; the section names `spawn_agent`, `wait_agent`,
  `fork_context`, what is not available, and what to do when `check` exits 1; every agent's note says to stop
  and report when a hook command cannot run; no model is named. The real Codex CLI lists the skills and a typed
  `$speckit-team` puts the body in the request.
- [X] T021 [US1] Implement `renderFor(host: string, text: string, hookFile: string, note: Record<string,
  string>): string`, `hostSkillNote()` and `hostAgentNote()` in `install.mjs`. No source skill or agent changes,
  so `docs/rules.md` needs no entry and Claude Code's install path is untouched (plan, "One source per prompt").

**Slice C7**: the real Codex CLI (FR-011, FR-019, FR-026, SC-002, SC-005)

- [X] T022 [US1] Test end to end in new `test/e2e-codex.test.mjs`, the harness grown from the 2026-11-03
  probe (research.md R10: a fake Responses API, `CODEX_HOME` in a temp folder, `codex exec --json`).
  Covers FR-011, FR-019, FR-026, SC-002, SC-005, US1-2, US1-3, US1-4, US1-5, US1-6, US2-1. One case per
  hook entry the installer writes, each failing with `SPECKIT_E2E_NO_HOOK=1`: test-writer's production
  write through `apply_patch` and through a shell redirection; implementer before an audit PASS; the
  auditor's verdict recorded at its stop and void after `spec.md` changes; a read-only role's
  tool-server call; a launch with `fork_context`; without the trust bypass flag, `check` exits 1 and no
  role is launched; a role's first request carries the project block (FR-026; R5 measured that a start
  hook's context arrives); a role's shell runs the `phase` command (FR-025). Skipped without
  `codex` on `PATH` unless `SPECKIT_REQUIRE_CODEX=1`.
- [X] T023 [US1] Wire CI: `.github/workflows/ci.yml`'s `test` job installs `@openai/codex` at
  `package.json`'s `config.codex` on Linux, macOS and Windows and sets `SPECKIT_REQUIRE_CODEX=1`;
  `latest.yml` the same on the latest release. Fix what T022 shows, in the slice whose rule failed.

**Checkpoint**: the pipeline's rules hold on Codex in CI.

## Phase 4: User Story 5, pull request B: the fast track on Codex (P2)

**Slice P1** (US5, Q1)

- [X] T024 [US5] Test `patcher` through `role` in `test/hosts.test.mjs` and one case in
  `test/e2e-codex.test.mjs`. Covers US5-1, US5-2, US5-3. An `apply_patch` of 3 files is refused for the
  budget; `git push` is refused; a shell command goes through without the export line, `check` prints the
  network switch as `weaker:` on Codex, and `GUARDRAILS` names the reason.
- [X] T025 [US5] No new code for the rewrite: `toHost` already drops `updatedInput` where
  `HOSTS[host].rewrites` is false (T003), which T024 pins for patcher by breaking it once. Added with the
  tests: `.agents/` and `.codex/` are protected paths of the fast track on every host.

## Phase 5: pull request B: Codex's docs and its real run

- [X] T026 [US1] Fill Codex's column of `GUARDRAILS` from T010 to T024's tests (with, as weaker on every
  platform: text a role types into a running command is not seen before it runs, since Codex sends no hook for
  `write_stdin`, research.md R2d; the lane check at the role's stop reads what it wrote), and write the docs
  (FR-023 (No test: docs), FR-024 (No test: docs), SC-004 (No test: timed by hand, quickstart.md)):
  README.md (the first lines, Requirements, Install, Guardrails, Known limits,
  Troubleshooting for the trust step, Test suite, CI), CLAUDE.md, `docs/hosts.md`, `docs/architecture.md`,
  `install.mjs --help`. They call Codex experimental; no figure of `docs/measurements.md` is given as Codex's.
  As built: 21 held, 9 weaker, 2 not available. Found while writing them and built here, tests first:
  `check` prints one `weaker:` line per reason; a typed `--team skill-agents` or `--team hybrid` is stopped
  on a host without hooks of a skill (`HOSTS[host].skillHooks`); `phase` reads the skills Spec Kit lays for
  Codex in `.agents/skills`, then Claude Code's (`HOSTS[host].specKit`, FR-025).
- [X] T038 [US1] From the security review of the pushed branch, tests first in `test/hosts.test.mjs`: a shell
  command that names the patch command in any form but the one read is unreadable (Codex applies a patch after a
  `cd` and inside a shell wrapper too); a call that names its own folder (`workdir`) is judged from it, and is
  unreadable from outside the session's; the agent tools pass by exact name (`isAgentTool`). Then, measured
  in `test/e2e-codex.test.mjs` (R18): Codex sends that folder as the payload's `cwd`, so `role` notes where each
  team agent starts and judges its later calls from there; a shell command from another folder is refused.
  A team role with no such note has every tool call refused.
- [ ] T039 [US1] Run quickstart.md's "Codex: from a clean install to a guarded run" by hand, in an interactive
  Codex session with `/hooks`, and record what was observed and the time (SC-004 (No test: timed by hand)).
  Not run in pull request B: it needs a logged-in Codex at the screen; the same steps run in
  `test/e2e-codex.test.mjs` with `--dangerously-bypass-hook-trust` in place of `/hooks`. Also see whether
  Codex asks for the trust again after the team is updated.
- [ ] T027 [US1] One real-model `$speckit-team` run on Codex, recorded in `docs/live-results.md`
  (FR-021 (No test: a recorded run), SC-007 (No test: a recorded run)), after the owner confirms its
  cost; then README.md calls Codex supported.

**Checkpoint**: pull request B.

## Phase 6: User Story 4 and 6, pull request C: Antigravity (P2, P3)

**Goal**: the team installs for Antigravity with each role holding its own hooks, and an ordinary tool
call is never refused by a missing answer. **Independent test**: the hook's decisions on recorded
Antigravity payloads, in CI; the written live check on a real login.

- [X] T028 [US4] Measure Antigravity on the installed release (D3 A), after the owner confirms the
  prompts: the rows research.md lists as to measure, among them what a failed `PreInvocation` hook does
  to the turn (D4), and whether a typed `/speckit-team` is read on demand or inlined, with markers past byte
  24,000 and byte 46,080 of its body, in the TUI and with `-p` (D5). Record each payload under new
  `test/fixtures/hosts/antigravity/`, update research.md and `docs/hosts.md`'s measured rows, and move
  `package.json`'s `config.antigravity` to the version measured (FR-018 (No test: the measurement the
  tests of T029 to T033 run on)).
  As measured 2026-12-20 on 1.6.1, 10 prompts: research.md R21 to R29. A failed hook now lets the action through and a
  typed skill is cut at 24,000 bytes, so plan D5 and D6 waited for the owner (decided 2026-12-20). Not measured:
  the TUI, now T040. `test/hosts.test.mjs` holds the recorded payloads.
- [X] T040 [US4] Measure what T028 left, before T030 and T032 and after the owner confirms the prompts: in the TUI, a typed
  `/<skill>` with markers past byte 24,000, the typed gate, and an `allow` against an `ask` rule; a `read_file` of a 46,000-byte
  file; and an entry in the global `hooks.json` (FR-018 (No test: a measurement)).
  As measured 2026-12-20, 3 prompts: research.md R30 to R33. D5 is answered C and D6 A, and T029 to T035 follow them.

**Slice A1**: Antigravity's payloads and answers (FR-006, FR-012, FR-013, FR-026, FR-027)

- [ ] T029 [US4] Test in `test/hosts.test.mjs` on T028's fixtures. Covers FR-006, FR-012, FR-013,
  FR-020, FR-026, FR-027, US4-2, US4-5, contracts/hosts.md sections 2 and 3. A per-agent `PreToolUse`
  with `--role test-writer` refuses a production write as `{"decision":"deny","reason":...}` and answers
  `{"decision":"allow"}` to a test write; `invoke_subagent` becomes the launch the gate reads; a role's
  `Stop` with a report lacking its last line answers `{"decision":"continue",...}` once, its `send_message` to the parent with
  the same report is refused before it is sent, and `verdict`, `result` and `ends` judge the report as on Claude Code; a role's `SessionStart` answers with the project
  block as `injectSteps`; a `PreInvocation` whose `lastUserInput` is the typed implement command is stopped before an audit
  PASS and judged once per typed prompt: a later model call of the same turn and a wake-up by a role are let through, and the same
  command typed twice is judged twice (D4, data-model.md); `call_mcp_tool` is
  refused to a role and `send_message` and `manage_task` are not (R25). Then,
  for every `GUARDRAILS` entry `held` on Antigravity, the named case exists in this file.
- [ ] T030 [US4] Implement `HOSTS.antigravity` in `hooks/speckit-hosts.mjs`: `fromHost`, `toHost`, the
  `--role <role>` argument read in `hooks/speckit-team.mjs` beside `--host`.

**Slice A2**: the installer for Antigravity (FR-001 to FR-005, FR-017, US4-1, US4-3, US4-4, US6)

- [ ] T031 [US4] Test `--host antigravity` in `test/install-hosts.test.mjs`. Covers FR-001, FR-002,
  FR-003, FR-004, FR-005, FR-017, US4-1, US4-3, US4-4, US6-2, SC-006, contracts/hosts.md section 1.
  Into a throwaway `--antigravity-dir`: nine `agents/<role>.md` with `tools` in Antigravity's names (each
  one a name T028 recorded), `hooks: [./<role>-hooks.json]`, no `model`, and the hooks file beside each
  with `--role`; the `speckit-agents` group in `hooks.json` holds a `PreToolUse` on `invoke_subagent`, a `PreInvocation`,
  and nothing that matches another tool; each `<role>-hooks.json` has a `SessionStart` entry and a `PreToolUse` entry
  whose matcher matches every tool; a skill over 24,000 bytes is a short `SKILL.md` that names its `FULL.md`, and that
  file is within one read (D5); the user's other groups keep their bytes and order; an unparseable `hooks.json` stops the install
  with nothing written; the hook path is quoted, also in a folder with a space; uninstall leaves the folder byte-equal.
- [ ] T032 [US4] Implement `HOST_WRITERS.antigravity` and `agyAgent(role: string, text: string): string`
  in `install.mjs`, `--antigravity-dir` in `FLAGS`.

**Slice A3**: in force, experimental, and the edges (FR-015, FR-016, FR-020, FR-025)

- [ ] T033 [US4] Test in `test/hosts.test.mjs` and `test/install-hosts.test.mjs`. Covers FR-015, FR-016,
  FR-020, FR-025, the edge cases "a role's shell cannot find node" and "a repository set up for Claude
  Code in Spec Kit". `check` with `--host antigravity` exits 1 when an installed agent file or the group
  is missing or changed or the installed release is older than the pinned one, and `check launch` when the launched role's own
  hooks left no record, of this build and not older than the asking, and exits 0 when it did; two sessions' records refuse; it prints `weaker:` lines and
  the word experimental; in a repository whose `.specify/integration.json` names another integration it
  names that integration and what to do. The Antigravity rendering of spec-gatekeeper says a gate whose
  command cannot run is reported as not run, and of the three `phase` roles that they stop.
- [ ] T034 [US4] Implement the Antigravity half of `check` (the release floor), the typed-prompt record, the launch
  entry's refusal of a role hooks file missing or of another build, the role's own `SessionStart` record, the asked record at the `invoke_subagent`
  entry, and the host blocks for Antigravity in the skills and agents.

- [ ] T035 [US4] Fill Antigravity's column of `GUARDRAILS` and write the docs (FR-023 (No test: docs),
  FR-024 (No test: docs)): README.md as in T026, with Antigravity called experimental; `docs/hosts.md`
  "Antigravity live check" with its steps (quickstart.md) and the measured cost of a role's wait (US4-6);
  CLAUDE.md; `install.mjs --help`.
- [ ] T036 [US4] Run the live check and one real-model `$speckit-team` run on Antigravity, after the
  owner confirms the cost; record the version, the date and the result in `docs/hosts.md` and
  `docs/live-results.md` (FR-021 (No test: a recorded run), SC-007 (No test: a recorded run)).

**Checkpoint**: pull request C.

## Phase 7: Polish

- [ ] T037 Open one issue per item of the spec's Scope "Out" list (`--team skill-agents` and `--team
  hybrid`, `install.mjs --models`, `--side-by-side`, project-level installs on the new hosts) and one for
  a PowerShell shell judge (D2 A), each ranked against the open issues (No test: backlog). Gemini CLI and
  the board mod get none: the first is closed by the spec's clarification, the second is being retired.

## Dependencies

T001 first. F1 before everything else; F2 and F3 after F1, in either order. C1 needs F1; C2 needs C1; C3
needs C2; C4 needs C1; C5 needs C2 and C4; C6 needs C4; C7 needs C2 to C6; P1 needs C2 and C4. Phase 6
needs pull request B merged or under it in the chain; A1 and A2 need T028 and T040; A3 needs A1 and A2.
