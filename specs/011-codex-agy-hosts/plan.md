# Implementation Plan: Codex and Antigravity as Hosts for the Team

**Branch**: `011-codex-agy-hosts` | **Date**: 2026-11-29 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `specs/011-codex-agy-hosts/spec.md`

## Summary

The team installs for Claude Code only. This feature adds two hosts, Codex CLI and Antigravity CLI, with
the same guardrails, by giving the hook one host edge: a host's payload is translated into the shape the
hook already decides on, and the decision is translated back (FR-006). Nothing in a guardrail's logic
forks by host. Delivery is a chain of three pull requests (spec, Scope): A, the constitution amendment and
the edge with Claude Code unchanged; B, Codex; C, Antigravity.

What the hosts are, measured or read, is in [research.md](research.md). The two facts that shape the
design: Codex 0.166.0 sends payloads that are nearly Claude Code's but has one global `hooks.json` and no
per-agent hooks, so a role's rules are picked by the `agent_type` in the payload (FR-007); Antigravity
1.6.1 has per-agent hooks but no agent identity in the payload, and lets an action through when a hook
fails (R21; FR-013, FR-015, FR-017). 1.4.12, which the plan was first written for, refused it.

## Technical Context

**Language/Version**: JavaScript (ES modules), Node 22 or newer (constitution IV)

**Primary Dependencies**: none beyond the Node standard library. No TOML parser: the installer writes
Codex's agent files (it controls every byte) and never rewrites the user's `config.toml`

**Storage**: hook state stays under `.git/speckit-team/` in the repository, on every host. New records and
the per-host install record: [data-model.md](data-model.md)

**Testing**: `npm test`. New: `test/hosts.test.mjs` (the edge, on recorded payloads),
`test/install-hosts.test.mjs` (the installer per host), `test/e2e-codex.test.mjs` (the real Codex CLI
against a fake Responses API, at no cost, FR-019). Antigravity has no fake API: its decisions are tested
on recorded payloads and by a written live check (FR-020)

**Target Platform**: Windows, macOS, Linux (constitution VII). On Windows both hosts run a role's shell
commands in PowerShell, not Git Bash (research.md R9)

**Project Type**: agent team: agents, skills, hook scripts, an installer

**Performance Goals**: a Claude Code install and run start no added process and load no added file
(US3). On Codex the always-on entries start one hook process per tool call in every session (D1): 46 ms
on Windows for the hook's shortest path (`docs/measurements.md`, "The fast track's hook cost per tool
call")

**Constraints**: every existing test passes unchanged except those that count installed hosts or files
(SC-003); skill and agent authoring limits (`test/skills.test.mjs`) hold for every host's rendering;
versions pinned in one place (`package.json` `config`, `test/versions.test.mjs`)

**Scale/Scope**: 1 new hook module (`hooks/speckit-hosts.mjs`); changed: `hooks/speckit-team.mjs`,
`install.mjs`, the three `skills/*/SKILL.md` and the nine `agents/*.md` (host blocks); 3 new test files,
1 new reference doc (`docs/hosts.md`), CI's `test` job, the constitution

### Design

- **The host edge** (FR-006, FR-013). `hooks/speckit-hosts.mjs` exports `HOSTS` (one entry per host),
  `fromHost(host, raw)` and `toHost(host, event, out)`. The installer writes the host into every hook
  command as its first argument (`node "<hook>" --host codex role`); no flag means Claude Code, and the
  module is then neither installed nor loaded, so US3 holds by construction. The hook reads the flag
  before `mode`, passes stdin through `fromHost`, and `emit` (`hooks/speckit-team.mjs:197`) passes
  every answer through `toHost`. A host that needs an explicit allow (Antigravity) gets it from one
  `process.on('exit')` writer, so each of the hook's plain exits answers allow without being edited.
  contracts/hosts.md section 3 gives both directions per host.
- **A role's rules where hooks are global** (FR-007). `install.mjs: rolesManifest` reads each
  `agents/<role>.md` frontmatter and writes `speckit-roles.json` beside the hook: per role, its `tools:`
  line and its hook commands by event and matcher. The hook's new `role` mode finds the acting role in the
  payload's `agent_type`, and runs that role's commands for the event: one command in the same process,
  several as one child each in frontmatter order, the first refusal winning. A payload from an agent the
  team does not know is left alone. Claude Code does not use `role`. On Antigravity (D6) each agent's own hooks
  file runs `role` with `--role <role>`, since its payload names no agent, and the manifest is installed there too.
- **Tools outside a lane** (FR-009). In `role` mode a tool that is not in the role's `tools:` line, mapped
  to the host's names (contracts/hosts.md section 2), is refused before any other rule. On Antigravity the
  agent file's own `tools:` list holds the file tools (R25), and `role` refuses the rest, `call_mcp_tool` among them, so the
  per-agent `PreToolUse` entry matches every tool.
- **Every route to a write** (FR-008). The scope rules take a list of paths: `writePaths(input)` returns
  `file_path` or `notebook_path` and the new `file_paths`, which the Codex edge fills from a patch's
  `*** Add File:`, `*** Update File:`, `*** Delete File:` and `*** Move to:` lines. A patch reaches the hook
  two ways: as the `apply_patch` tool (read, R2b) and as a shell command that starts with `apply_patch`
  (measured, R2c); the edge reads both. A patch it cannot read is refused for a team role, never passed.
  Other shell writes are judged as today where the shell is POSIX; under PowerShell see D2.
- **Launches** (FR-010, FR-027). The edge turns Codex's `spawn_agent` (`agent_type`, `message`) and
  Antigravity's `invoke_subagent` (`TypeName`, `Prompt`) into the `Agent` call the gate already reads, so
  `Team:`, `Unbuilt:` and `Project:` lines work unchanged. A Codex launch of a team role with
  `fork_context: true`, or with no `agent_type` (a full-history fork, R6), is refused.
- **Typed commands** (FR-012, FR-027). Codex's `UserPromptSubmit` carries the user's text (measured, R1);
  the edge turns a typed `$speckit-implement` or `$speckit-team ...` into the `UserPromptExpansion` the
  gate and `typedRoles` read. Antigravity's `PreInvocation` does the same from `lastUserInput` (D4,
  FR-017). It fires before every model call, so it judges only when the transcript's step before `initialNumSteps` is one
  the user typed (data-model.md, the typed-prompt record).
- **Hooks in force** (FR-015, FR-016). On Codex, the first step of both pipeline skills is a shell call of
  `check`, and that call passes the always-on `PreToolUse` entry when hooks are trusted and on: the entry
  writes an armed record, and `check` exits 1 with the trust step when no fresh record of this build
  exists. So the check proves the hooks fire rather than reading Codex's trust state. On Antigravity
  `check` verifies the installed entries and agents against the install record and refuses a release older than the pin;
  the launch entry refuses a launch whose role hooks file is missing or of another build; and `check launch`, run straight
  after each launch, waits for the role's own `SessionStart` record (D6, data-model.md, contracts/hosts.md section 4). `check` then prints the rules
  weaker on this host from `GUARDRAILS` and warns when the host's version is newer than the pinned one.
- **One table of what holds where** (FR-014, FR-018). `GUARDRAILS` in `hooks/speckit-hosts.mjs` lists
  every guardrail with a status per host (`held`, `weaker`, `not held`), a reason and the test or live
  check behind a held cell. `docs/hosts.md` shows it and the measured host behaviour; `test/hosts.test.mjs`
  fails when the doc and the data disagree, when README's guardrail table has a row the data lacks, or when
  a named test does not exist.
- **One source per prompt** (FR-002, FR-005). The skill and agent sources stay as they are, so Claude Code's
  rendering is today's by construction. For another host `install.mjs: renderFor(host, text, hookFile, note)` names
  the host in every hook command (`node "<hook>" --host codex ...`), gives a team command the host's prefix
  (`$speckit-team`), and adds one section for the host after the text (`## On Codex`): how a role is launched and
  waited for there, what is Claude Code's alone, and what is not available. (As built 2026-11-29; the plan first
  had host blocks inside the sources, which would have changed every source file and Claude Code's install path
  for the same result.) Agent files for the new hosts carry no `model`.
- **Installer** (FR-001 to FR-004, FR-017). `--host claude|codex|antigravity`, default `claude`;
  `--codex-dir` and `--antigravity-dir` for tests, as `--claude-dir`. One writer per host
  (contracts/hosts.md section 1), one install record per host, so uninstalling one leaves the others.
  Hook entries are merged into the host's hooks file by the entries' own text, the user's entries keeping
  their bytes and order. On Antigravity the always-on group holds `PreToolUse` and `PostToolUse` on `invoke_subagent` and
  `PreInvocation`, nothing else (FR-017). A skill over 24,000 bytes is written as `FULL.md` beside a short `SKILL.md` (D5).
- **Phase text and start context** (FR-025, FR-026). A role on a new host runs the `phase` command from its
  shell, and its note for that host says to stop and report when the command cannot run. The command reads
  Spec Kit's skills where the host's integration lays them (`HOSTS[host].specKit`; Codex: `.agents/skills`,
  R16), then where Claude Code's does, so a repository set up for either works. (The plan first called the
  command host-neutral; it read `.claude/skills` only, found 2026-11-29.) Start context is the `start` mode's `additionalContext`: on Codex it
  reaches the role's first request as a developer message (measured 2026-11-29, R5); Antigravity's
  per-agent `SessionStart` answers with `injectSteps` (measured, R27).

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Rule | Tasks | How |
|---|---|---|
| I. Test-First | every slice | test tasks precede each implementation task and are seen failing |
| II. Guardrails Never Fail Silently: no throw on any input | T003, T010, T029 | the edge and `role` on empty, malformed and unknown payloads |
| II. A wiring change is verified live | T022, T023, T026, T036 | Codex in CI against the fake API and by quickstart.md's hand check before merge; Antigravity by the written live check |
| II. Quoted, absolute, forward-slash hook path | T001, T031 | quoted on every host since 1.8.0 (R28) |
| IV. Zero Runtime Dependencies | T017, T032 | no parser added; the installer writes TOML and JSON itself |
| V. Versioned Public Contracts | T016, T017 | install record gains `host`; a record without it reads as `claude` |
| VII. Every Supported Platform | T022, T023 | Codex e2e on Linux, macOS and Windows |
| VIII. Docs in the Same Change | T008, T026, T035 | each pull request carries its host's docs |
| Installation Constraints: idempotent, no overwrite without `--force`, validate first, exact uninstall | T016, T017, T031, T032 | per host |
| Installation Constraints: cost nothing without `.specify/` | T001, T017 | amended for Codex's always-on entries (D1) and Antigravity's typed gate (D6, 1.8.0) |
| Authoring Skills and Agents | T020, T021 | limits hold for each host's rendering |
| III. Observers Never Block; VI. Local and Private by Default | none | no observer and no network call is added |

## Project Structure

### Documentation (this feature)

```text
specs/011-codex-agy-hosts/
├── plan.md
├── research.md          # what each host does, measured or read, and what is still to measure
├── data-model.md        # new records and the per-host install record
├── quickstart.md        # the checks a person runs by hand
├── contracts/hosts.md   # installer, per-host files, the edge, check, the guardrail table
└── tasks.md
```

### Source Code (repository root)

```text
hooks/speckit-team.mjs      # --host, role mode, writePaths, armed and running records, check
hooks/speckit-hosts.mjs     # new: HOSTS, fromHost, toHost, patchPaths, GUARDRAILS
install.mjs                 # --host, HOST_WRITERS, rolesManifest, renderFor, per-host record
agents/*.md, skills/*/SKILL.md   # host blocks
docs/hosts.md               # new: the guardrail table by host, measured behaviour, live checks
test/hosts.test.mjs         # new
test/install-hosts.test.mjs # new
test/e2e-codex.test.mjs     # new
test/fixtures/hosts/{codex,antigravity}/   # recorded payloads
.github/workflows/ci.yml    # installs the pinned Codex CLI for the test job
package.json                # config.codex, config.antigravity
.specify/memory/constitution.md
```

**Structure Decision**: the repository's existing layout. One new hook module, installed beside the hook
only for a host that needs it, as `hooks/speckit-drift.mjs` is loaded only at `APPROVED`.

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|-----------|------------|-------------------------------------|
| Constitution II's path rule and the "cost nothing" constraint are amended (T001) | Antigravity mangles a quoted path on Windows (R13); Codex has no per-agent hooks, so role rules need an entry on every tool call (D1) | Leaving the constitution as written would make both hosts unbuildable or the rules false; FR-022 requires the amendment before implementation |

## Decisions

### D1: On Codex, which tool calls start the hook?

Answer (2026-11-29): A, as recommended

Codex has one `hooks.json` for every session and no per-agent hooks (R3), so an entry that holds a role's
rules also fires in the user's other Codex sessions.

- **A (recommended): every tool call (`matcher: ".*"`)**
  - One hook process per tool call in every Codex session on the machine, 46 ms on Windows for the
    shortest path; outside a repository with `.specify/`, and for an agent the team does not know, it
    exits with no output.
  - FR-009 holds: a role's call to a third-party tool server is seen and refused.
  - The constitution's "cost nothing without `.specify/`" allowance is widened for Codex in T001.
- **B: shell, patch and agent tools only**
  - No process for other tools. A role's call to a third-party tool server is not seen.
  - Spec: FR-009: "- **FR-009**: On a host with no per-agent tool list, a role MUST be refused any tool outside its lane's allowed tools, including third-party tool servers." becomes "- **FR-009**: On a host with no per-agent tool list, a role MUST be refused any shell, edit or launch tool outside its lane's allowed tools; a third-party tool server's tools are listed as not held in FR-014's table."
  - T014, T015 and T022 lose the tool-server case; `GUARDRAILS` lists it as not held on Codex.

### D2: A role's shell writes under PowerShell (both hosts on Windows)

Answer (2026-11-29): A, as recommended

The hook's shell judge reads POSIX syntax (redirections, `cp`, `sed -i`, `node -e` and the rest). On
Windows both hosts run a role's commands in PowerShell (R9), where `New-Item`, `Set-Content` and
`Out-File` write files the judge does not recognise.

- **A (recommended): list it as weaker, and hold it at the role's stop**
  - The lane check at a role's stop reads the role's whole diff, whatever wrote it, and sends the role
    back; that holds on every host and shell. Before the command runs, only what the judge can read is
    refused: a redirection, and the word-matched git and forge commands.
  - `GUARDRAILS` marks "a shell write outside the lane is refused before it runs" as weaker on Windows for
    both hosts, and the run's first step says so (FR-016). A follow-up issue asks for a PowerShell judge
    (T037).
  - Applied to the spec on 2026-11-29 after the audit found FR-008 said otherwise: FR-008 and US1-2 state
    the exception.
- **B: build a PowerShell judge in this feature**
  - About 6 more tasks in the Codex pull request: the write cmdlets and their aliases, path arguments,
    pipelines into `Out-File`, and a refusal for what cannot be resolved, each with cases in
    `test/hook.test.mjs`.
- **C: refuse shell commands the judge cannot read as read-only, for lane-restricted roles on PowerShell**
  - test-writer and implementer could then run only an allowlist (`npm test`, `node --test`, `git diff`),
    and a project whose tests need another command would stop. No added parser.

### D3: Measuring Antigravity 1.5.19 before its pull request relies on the table

Answer (2026-11-29): A, as recommended

The Antigravity column was measured on 1.4.12 with 3 prompts; 1.5.19 is installed now, and it has no
fake API, so each probe is a real prompt on the owner's Antigravity login (spec, Session 2026-11-29).

- **A (recommended): one probe session of about 10 small prompts at the start of pull request C (T028)**
  - Covers the rows the design depends on: per-agent `hooks:` in a global agent file, the `tools:` list's
    enforcement, an explicit `deny`, `overwrite`, a refused stop, `injectSteps` at a role's start, the
    quoted path on Windows, and `node` in a role's shell. Each recorded payload becomes a fixture.
  - Cost: about 10 short turns on a small model; not estimated in dollars, since the plan's price per
    turn is not known here.
- **B: build from the 1.4.12 measurements and the 1.5.19 docs, and measure only in the live check (T036)**
  - No prompts before the build. A row that changed between the releases is found at the end, and its
    slice is redone.

### D4: On Antigravity, may the typed implement gate have an always-on prompt entry?

Answer (2026-11-29): decided by measurement, the owner's ruling on audit finding H2
Measured (2026-12-20, 1.6.1, R21 and R29): a failed `PreInvocation` hook lets the turn go on, so the entry is installed. With
`-p` and in the TUI (T040) a typed command was stopped by `terminate` with the reason as an `errorMessage`, so FR-012 holds in
both. The entry runs before every model call, and `invocationNum` is 0 with the same typed text each time a
role wakes the main session: the gate must decide once per typed prompt, or an audit gone stale mid-run would end the run.

As first asked (2026-11-29, for 1.4.12, where a failed hook blocked, R13): FR-012 needs an always-on `PreInvocation` entry
on Antigravity, and FR-017 then limited always-on entries to launching team roles. The rule was to install it only if a
failed prompt hook lets the turn go on, which T028 measured on 1.6.1, so FR-012 and FR-017 now name the entry outright.

### D5: On Antigravity, how does speckit-team's body reach the agent?

Answer (2026-12-20, the owner): C. Measured the same day (research.md R29, R30): a typed `/<skill>` is inlined and cut after
24,000 bytes with `-p` and in the TUI, so A does not hold. The source of `skills/speckit-team/SKILL.md` is 41,126 bytes.

- **C (recommended since T028): on Antigravity only, install a short `SKILL.md` that says to read the full text beside it**
  - The installer writes the skill as today under another file name and a `SKILL.md` of a few lines that names it. One
    read takes it whole (46,080 bytes, 800 lines; the test that holds the limit runs on the rendered file). Claude Code
    and Codex keep their file. Cost: one read a run, and a model that skips it has no steps, so the first step `check`
    stays in the short file. Measured (R30): one `read_file` gave a file of 46,000 bytes whole and cut one of 60,000 at 46,080.

What follows was written before the measurement, from the docs alone (#576).

Antigravity's docs (read 2026-12-13, unversioned; CLI 1.5.30 installed) say it reads a skill it activates on demand
(on its own or through `/<skill-name>`) at most 800 lines or 46,080 bytes a file read, and cuts a body it inlines,
"for example, for preloaded skills", after 24,000 bytes, keeping the top. No doc defines preloaded; a custom agent's
`skills:` field is the nearest. `skills/speckit-team/SKILL.md` installs at about 39,200 bytes and 421 lines whole,
about 38,600 its body (the hook path's length varies it): one on-demand read takes it whole, a cut at 24,000 bytes
loses 38% of the body, from inside step 1 (the spec stop) on: plan and tasks, audit, red and green, the load test,
verify and hand-over.

- **A (recommended): install it as an on-demand skill only, never inlined**
  - No change to the skill. Never list it in an agent's `skills:`. `test/skills.test.mjs` holds every skill file
    under one read (46,080 bytes, 800 lines); pull request C runs that check on Antigravity's rendering.
  - T028's probe session adds a typed `/speckit-team`, in the TUI and with `-p`, with markers past byte 24,000 and
    byte 46,080 of the body, and records which the agent sees. If the typed skill is inlined, B.
- **B: split it into a core under 24,000 bytes and `references/` it reads on demand**
  - Fits an inline too, and cuts what every Claude Code session loads at `/speckit-team`; a larger change to the
    skill and its tests, and each step read from a reference costs a read.

### D6: Antigravity 1.6.1 lets an action through when a hook fails. What changes?

Answer (2026-12-20, the owner): A. The spec, the contract, the data model and constitution 1.8.0 say so since that day; they
were written for 1.4.12, which refused it (R21).

- **A (recommended): build for 1.6.1 and name it as the oldest release supported**
  - Constitution II: Antigravity joins Codex, where a crashed hook is silent, and its unquoted-path sentence goes (R28).
  - FR-017 and US4-4 keep the always-on entries few, for a new reason: a hook in `hooks.json` runs in every session and
    every agent (R23). FR-013's explicit `allow` stays: it lifts no rule of the user's (R22).
  - US4-3 and contract section 1: the hook path is quoted as on the other hosts, and a home with a space installs.
  - A guardrail can now fail without a sign, so `check` must refuse a release older than the one measured. The launch record
    (data-model.md) is written by the always-on entry and proves only that one; a role's own hooks file can be missing or
    broken while it passes. So each role's `SessionStart` hook writes a record too, and `check launch` reads that.
  - The report check (FR-011, US4-5) runs at `PreToolUse` on `send_message`, before the parent has the report, and again at
    `Stop` on the last text, which the host sends the parent by itself (R26).
  - The constitution's cost allowance gets Antigravity's case: the typed gate starts one hook process per model call in every
    session, where today's text allows one per tool call and per prompt. Without that amendment there is no typed gate.
- **B: keep the text as it is**
  - Works on both releases, but refuses homes with a space for nothing, and the constitution says something untrue of the
    installed release.

Two facts correct the contract whichever is chosen: the file tools are `write_file` and `read_file` (`Path`); and the
per-agent `PreToolUse` entry must match every tool, so that `call_mcp_tool` is refused to a role (R25), while the host's own
`send_message` and `manage_task`, which no `tools:` list names, stay allowed.
