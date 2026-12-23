# Feature Specification: Codex and Antigravity as Hosts for the Team

**Feature Branch**: `011-codex-agy-hosts`

**Created**: 2026-11-03

**Revised**: 2026-11-29, against main at `3738215` (Session 2026-11-29 below)

**Status**: Approved by the owner, 2026-11-29

**Input**: Issue #271, "Add support for more AI assistants: Agy and Codex to start with", and the owner's request to do it.

## Clarifications

### Session 2026-11-03

- Q: The issue says Agy and Codex, the request said Codex and Gemini. Which? → A: Codex and Antigravity (agy). Gemini CLI is out of scope: Google stopped serving individual accounts on it on 2026-06-18 (google-gemini/gemini-cli discussion #28017, read), and the owner's own login is one of those.
- Q: How deep does support go? → A: the full pipeline with guardrails: native agents, skills and the hook guardrails.
- Q: How is the work run? → A: spec first, stopping for explicit approval of the spec and then of the plan, in the main session without launching subagents.

### Session 2026-11-29

- Q1: What does the fast track do on Codex, which ignores a rewritten command, so the git network switch cannot be put in front of patcher's shell commands? → A: it runs, and the switch is listed as weaker on Codex. The command deny and the remote-ref check still hold; FR-014's table gives the reason and the run's first step names it (FR-016). Claude Code already runs this way in default mode without the installer's allow rule.
- Q2: What is Antigravity's support called while CI cannot run it live? → A: experimental, until FR-021's real-model run is recorded (FR-020).
- Q: How is the work run? → A: as answered on 2026-11-03, confirmed: in the main session, without launching subagents.
- Q: What changed on main between 2026-11-03 and 2026-11-29 that this spec has to follow? → A: a ninth agent, load-tester, with `--load-test`; the team presets `--team build` and `--team lite`; `--team hybrid`; `install.mjs --models`; the hook's `phase` command, from which product-owner, architect and spec-auditor take Spec Kit's phase text; what the hook hands a starting role (the project block, the repository's commands, its assigned tasks, the previous role's report); a second hook script for the drift check; 856 tests where there were 554. FR-025 to FR-027, the Scope lists and the counts below follow from these. FR numbers are labels: the three new ones sit under "Holding the rules" out of order so that no existing number moves.
- Q: The plan's decision D2 holds a PowerShell shell write only at the role's stop, and FR-008 said the scope rules see every route. Which stands? → A: D2, as answered; FR-008 and US1-2 now state the exception (constitution VII), and FR-008 names a route measured on 2026-11-29: a patch sent through Codex's shell tool reaches the hook as a shell command.
- Q: On Antigravity FR-012 needs an always-on prompt hook, which FR-017 forbids. Which gives way? → A: decided by measurement: the entry is installed only if a failed prompt hook does not stop the turn; otherwise the typed implement command is listed as not held there. FR-012 and FR-017 said so; superseded on 2026-12-20, when 1.6.1 was measured to let the turn go on (FR-012 and FR-017 now name the entry).
- Q: Are the measured host versions still the installed ones? → A: Codex CLI is still 0.166.0. Antigravity is 1.5.19, so its column below described 1.4.12 and was measured again before the plan relied on a row (FR-018); the cost of those prompts is confirmed with the owner first. Superseded 2026-12-20: the column is 1.6.1's.

### Session 2026-12-20

- Q: Antigravity 1.6.1 lets an action through when a hook fails, where 1.4.12 refused it. What changes? → A: build for 1.6.1 and name it as the oldest release supported (plan D6). The table below now has 1.6.1's column.
- Q: A typed skill is cut after 24,000 bytes on Antigravity. How does speckit-team reach the agent whole? → A: on Antigravity only, a short `SKILL.md` that says to read the full text beside it (plan D5).

## Measured Host Behaviour

These facts decide the requirements below. "Measured" means observed on this machine, Codex's column on 2026-11-03 and Antigravity's on 2026-12-20 (1.4.12's answers are research.md R13); "read" means taken from the vendor's docs and not reproduced. The vendors' docs are silent or wrong on several of them, so each measured row becomes a test or a live check (FR-018) and is not trusted from this table.

| Fact | Codex CLI 0.166.0 (fake API, $0) | Antigravity CLI 1.6.1 (real model, 13 small prompts) |
|---|---|---|
| A hook fires for a tool call inside a subagent | yes, measured | yes, measured |
| The hook can tell which role is acting | yes: the payload has the agent's id and type, measured | no field for it; hooks declared in an agent's own file fired only inside that agent, measured |
| Per-agent hooks in the agent's definition | none documented, read | yes, measured |
| Per-agent list of allowed tools | none documented, read | a role had no file tool its list left out; it also had the message tool and named a tool-server call, measured |
| Refusing a tool call | works, the command did not run, measured | an explicit `deny` stopped the call and the model got the reason, measured |
| What "allow" looks like | exit with no output, measured | `allow`, `{}` and no output all let the call run; `allow` does not lift an `ask` rule of the user's, measured |
| A hook that crashes | the action proceeds with no message (fails open), measured | the action proceeds and only a log file says so (fails open), measured |
| Rewriting a command before it runs | ignored: the original command ran, measured | the changed command ran, measured |
| Refusing a role's stop | the agent gets another turn, measured | the agent gets another turn, but its message had reached the parent already, measured |
| Exit code 2 refuses a call | no: the command ran, although the docs say it refuses, measured | not measured |
| Hooks the user has not trusted | never run, and a non-interactive run printed nothing about it, measured | with `-p` no such step; the terminal asks whether a folder not yet trusted is, measured, not answered |
| A quoted absolute hook path on Windows | works, measured | works, with a space in it too, measured |
| How a subagent reports back | its final message, available to the stop hook, measured | a message tool to its parent, and its last text when it goes idle; the parent made no model call while it waited, measured |
| Shell inside a subagent can run `node` | not checked | yes, measured once; on 1.4.12 no, cause unknown |
| A way to test without a real login | yes: a local fake API | none found |

Also seen, on 1.4.12: on Antigravity the main agent, asked to run a shell command, reached for a third-party tool server when the shell tool was refused. It was the main agent, not a role, and the second call was refused too, but a rule that watches only the shell and edit tools would not cover that route to a write.

One caution on the exit code 2 row: the probe's hook wrote its reason to stderr and exited at once, so a lost reason may be why Codex ignored it. The team's hook answers with JSON, which was measured to work, so nothing here depends on exit codes.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Run a feature through the team on Codex (Priority: P1)

A developer who uses Codex installs the team for Codex, opens a repository set up with Spec Kit, and runs a feature from idea to pull request. Each role runs as a Codex agent, and the same rules hold as on Claude Code: the planner cannot write code, the implementer cannot change tests, and nothing is built until the auditor has passed the spec.

**Why this priority**: This is the feature. Without the rules holding, the team is a set of prompts, and the project's reason to exist is that hooks rather than prompt text hold them. Codex comes first because it can be tested in CI at no cost.

**Independent Test**: Install for Codex into an empty config folder, then drive each role against the local fake API. Every guardrail case either refuses as on Claude Code or is listed as a known difference, and a test fails if the installed hook is replaced by one that does nothing.

**Acceptance Scenarios**:

1. **Given** a clean machine with Codex, **When** the user installs with the Codex host selected, **Then** the nine agents, the skills and the hook scripts are in Codex's own locations and the user's existing Codex hooks and settings are unchanged.
2. **Given** the test-writer role is active, **When** it tries to change a production file by any write route, **Then** the action is refused with the same reason as on Claude Code, or, for a shell write the check cannot read, the role is sent back at its stop (FR-008).
3. **Given** the implementer role, **When** the audit has not passed, **Then** every tool call is refused until it has, and reporting back is not blocked.
4. **Given** spec-auditor ends with `VERDICT: PASS`, **When** its stop is processed, **Then** the verdict is recorded with the same fingerprint rule as on Claude Code, and a later change to the spec invalidates it.
5. **Given** a read-only role, **When** it tries any tool that can write, including a third-party tool server, **Then** the call is refused.
6. **Given** the main session launches a role, **When** the launch would hand the role the parent's conversation, **Then** the launch is refused, since independent review depends on a fresh context.

---

### User Story 2 - A guardrail is never silently off (Priority: P1)

A user believes the rules are on. Codex skips any hook the user has not trusted and said nothing about it in the measured run, so after an install or an upgrade every guardrail could be off while the pipeline appears to work. The team checks this before it starts and refuses to run rather than run unguarded.

**Why this priority**: A team that looks guarded and is not is worse than no team. Constitution principle II exists for this failure, and this host makes it the default state after every install.

**Independent Test**: Install for Codex without trusting the hooks and start `/speckit-team`. It stops with the exact step to fix it. Trust the hooks and it proceeds. Change the installed hook entry and it stops again.

**Acceptance Scenarios**:

1. **Given** the hooks are installed but untrusted, **When** a run starts, **Then** it stops before launching anything and names the command that trusts them.
2. **Given** the hooks were trusted and an upgrade changed them, **When** a run starts, **Then** it stops the same way.
3. **Given** the user switched hooks off in Codex's settings, **When** a run starts, **Then** it stops and says so.
4. **Given** the installer finishes, **When** it prints its next steps, **Then** trusting the hooks is the first step, stated as required.
5. **Given** a rule the host cannot hold, **When** a run starts on that host, **Then** the user is told which rule is weaker before any work is done.

---

### User Story 3 - Existing Claude Code users see no change (Priority: P1)

Someone who installed the team on Claude Code reinstalls after this ships. Nothing they rely on moves: the same files, the same commands, the same decisions.

**Why this priority**: Claude Code is the supported host today, with 856 tests (main at `3738215`) and live results behind it. New hosts must not put that at risk.

**Independent Test**: Every existing test passes unmodified, and an install with no new flag writes the same set of files to the same places.

**Acceptance Scenarios**:

1. **Given** the installer run with no host flag, **When** it finishes, **Then** it has installed for Claude Code exactly as before and touched no other assistant's folder.
2. **Given** Claude Code's payloads, **When** the hook decides, **Then** the decision is the same as before this feature for every existing test case.

---

### User Story 4 - Run a feature through the team on Antigravity (Priority: P2)

A developer who moved from Gemini CLI to Antigravity installs the team for it and runs the same pipeline, with each role as an Antigravity custom agent holding its own hooks.

**Why this priority**: It is the second host the issue names, and the closest match to Claude Code's per-agent design, but it has no fake API, so it costs a real login to check and comes after the shared work Codex proves.

**Independent Test**: Hook behaviour against recorded Antigravity payloads, in CI at no cost, plus the live check on a real login listed in the docs with the date and version it last passed.

**Acceptance Scenarios**:

1. **Given** Antigravity, **When** the user installs with that host selected, **Then** the roles, skills and hooks are in Antigravity's locations and the user's other named hooks are unchanged.
2. **Given** any action the team has no objection to, **When** the hook answers, **Then** it says allow explicitly, so the answer never depends on how the release reads an empty one.
3. **Given** a home folder with a space in its path on Windows, **When** the hook is wired, **Then** it runs.
4. **Given** the hook script is broken or Node is missing, **When** the user works in a repository with no `.specify/` or runs no team agent, **Then** ordinary tool calls are not blocked, and the team's always-on entries are limited to launching team roles and the typed gate.
5. **Given** a role's report comes through the host's message tool, **When** it reaches the hook, **Then** it is judged by the same rule as a report on Claude Code: the last-line check, the `RESULT:` count, the verdict record.
6. **Given** a role runs in the background, **When** the main session waits, **Then** it does not spend a request per poll beyond what the host requires, and the measured cost of the wait is stated in the docs.

---

### User Story 5 - The fast track on the new hosts (Priority: P2)

A user runs `/speckit-patch` for a small change on Codex or Antigravity, and the budget of 30 production lines and 2 files, the protected paths and the end check hold as they do on Claude Code.

**Why this priority**: It is the second way into the team and needs less setup, but the full pipeline is what the issue asks for first.

**Independent Test**: The fast-track hook cases run against each host's payloads, including a patch that touches 3 files in one tool call.

**Acceptance Scenarios**:

1. **Given** one edit tool call that changes 3 files, **When** it reaches the hook, **Then** every path is checked and the call is refused for the budget.
2. **Given** a `git push` by the patcher role, **When** it reaches the hook, **Then** it is refused on every host.
3. **Given** Codex ignores a rewritten command, **When** the patcher runs a shell command, **Then** it runs without the git network switch, the command deny and the remote-ref check hold as on Claude Code, FR-014's table lists the switch as weaker on Codex with that reason, and the run's first step says so (FR-016).

---

### User Story 6 - Remove it again, or keep several hosts (Priority: P3)

A user installs for one host, then a second, then removes one. Each uninstall removes exactly what it added for that host.

**Why this priority**: Required by the constitution for any install, but only reached after the hosts work.

**Independent Test**: Install for two hosts, uninstall one, compare both folders against their state before the install.

**Acceptance Scenarios**:

1. **Given** installs for Claude Code and Codex, **When** the user uninstalls Codex, **Then** the Codex folder is as it was and the Claude Code install still works.
2. **Given** the user's own hooks sit beside the team's in one file, **When** the team is uninstalled, **Then** the user's hooks are unchanged and in their original order.

---

### Edge Cases

- Two roles run side by side on Codex: the hook must decide by the acting agent's identity in the payload and never by a "current role" record, so one role cannot pass under another's rules.
- A tool call arrives from an agent the team does not know: it is left alone, so the user's own agents and the main session keep working.
- A team role's tool call arrives with no identity at all, because a future host version dropped the field: the team stops the run and says so, and does not fall back to treating the call as the main session's. Holding this needs a record that the role is running.
- A host upgrade changes a payload shape: unknown shapes are reported and never read as "nothing to check". The run's first step compares the host's version with the tested version and warns when it is newer.
- A role's shell cannot find `node`, as measured once on Antigravity: spec-gatekeeper must report the gate as not run, never as passed, and a role that takes its phase text from the hook's `phase` command stops with the reason (FR-025).
- The role reaches for a tool the team has never heard of, such as a third-party tool server: on a host with no per-agent tool list, a role may use only the tools its lane names and anything else is refused.
- A repository is set up for Claude Code in Spec Kit and the user runs Antigravity there: Spec Kit marks Antigravity as unsafe to install beside another integration (`specify integration list`, measured), so the first step of a run names the integration the repository has and what to do.
- The installer finds a hooks file it cannot parse: it refuses before writing anything, as it does today for `settings.json`.
- A team skill is invoked on a host whose command prefix differs, such as `$speckit-team` on Codex: the docs and the skills' own text use the prefix of the host they were installed for.
- The board mod is run on another host: it is a Claude Code plugin and is not installed there; the installer refuses `--board` with a host that cannot run it.

## Requirements *(mandatory)*

### Functional Requirements

**Installing**

- **FR-001**: The installer MUST accept a host choice of Claude Code, Codex or Antigravity, default to Claude Code, and refuse an unknown host before writing anything.
- **FR-002**: For each host the installer MUST write the nine agents, the three skills and the hook scripts into that host's own locations, in that host's own formats, generated from the same `agents/` and `skills/` sources, so a role's prompt has one source.
- **FR-003**: The installer MUST keep the constitution's install rules on every host: idempotent, never overwriting a file it did not write without `--force`, validating before writing, and an uninstall that removes every addition and nothing else.
- **FR-004**: The installer MUST merge its hook entries into a host's existing hook configuration and MUST leave the user's own entries unchanged.
- **FR-005**: Installed roles on the new hosts MUST carry no model name, so each role runs on the model the user's host is set to, unless the user names the host's own models with `--models` (#634, 2026-12-23); the installer MUST ship no model name of another host.

**Holding the rules**

- **FR-006**: Every guardrail in README.md's guardrail table MUST have one decision logic shared across hosts, with each host's payloads and answers translated at the edge, so a rule changed once changes everywhere.
- **FR-007**: On a host with no per-agent hooks, the hook MUST apply each role's rules by the acting agent's identity in the payload, and those rules MUST come from the same source as the role's Claude Code frontmatter.
- **FR-008**: The scope rules MUST see every route to a write on each host, including an edit tool call that changes several files and a patch sent through the shell tool, whose paths MUST all be checked. Where a role's shell is PowerShell (both new hosts on Windows), a shell write that the check before the command cannot read MUST be caught by the lane check at the role's stop, and FR-014's table MUST list the earlier check as weaker there.
- **FR-009**: On a host with no per-agent tool list, a role MUST be refused any tool outside its lane's allowed tools, including third-party tool servers.
- **FR-010**: The main session's launch of a role MUST be refused on a host where the launch can hand over the parent's conversation, if it asks for that.
- **FR-011**: The audit gate, the retry limit, the lane checks at a role's stop, the report checks and the drift check at `APPROVED` MUST hold on both new hosts, or be listed under FR-014 with the reason.
- **FR-012**: A user typing the implement command in the main session before the audit passed MUST be refused on both new hosts, unless the user asked for the no-agents mode.
- **FR-013**: The hook's answer MUST be valid for the host on every path, including no objection, empty input, malformed input and an internal error, so no host reads an empty answer as a refusal, and a host that reads a crash as approval is covered by FR-015.
- **FR-025**: A role that takes its Spec Kit phase text from the hook's `phase` command on Claude Code (product-owner, architect, spec-auditor) MUST get the same text on each new host. Where the role's shell cannot run the command, the run MUST stop with the reason, so an audit never runs without Spec Kit's detection passes unnoticed. *(added 2026-11-29)*
- **FR-026**: What the hook hands a starting role on Claude Code (the project block, the repository's commands, its assigned tasks, the previous role's report) MUST reach the role on each new host by a route measured there, or be listed item by item in FR-014's table as not held; the role then reads the files itself. *(added 2026-11-29)*
- **FR-027**: A flag whose effect the hook takes from a role's launch text (`--team`, `--project`, `--security`, `--load-test`) MUST have that effect on each new host or be refused at the run's first step with the reason. It MUST NOT be accepted and ignored. *(added 2026-11-29)*

**Never silently off**

- **FR-014**: The docs MUST include a table of every guardrail against every host, each cell one of held, weaker with the reason, or not held with the reason, and each held cell MUST name the test or live check behind it. A test MUST fail if the table and the installed guardrails disagree.
- **FR-015**: The first step of `/speckit-team` and `/speckit-patch` MUST stop the run if the hooks of the current host are not in force: untrusted, trusted for an older version, switched off, or not installed. On Antigravity it MUST also refuse a release older than the pinned one, and the run MUST stop after its first launch when the launched role's own hooks left no record.
- **FR-016**: That first step MUST tell the user which rules are weaker on this host before any work is done, and MUST warn when the host's version is newer than the version the team was last checked on.
- **FR-017**: On Antigravity, the team's always-on entries MUST be limited to launching team roles and the typed gate, because such an entry runs in every session of the user's, and an entry in a workspace's `hooks.json` was measured to run in the agents it launches too. The typed gate runs before every model call, so it MUST decide once per typed prompt and never stop a turn already under way.

**Proving it**

- **FR-018**: Each row of the Measured Host Behaviour table the team depends on MUST be a test or a repeatable live check, so an upgrade of a host that changes one is found rather than assumed.
- **FR-019**: Codex MUST be tested end to end in CI at no cost against a local fake API on Linux, macOS and Windows, with the tested version pinned in the repo's one place for versions, and each hook entry MUST have a case that fails with the installed hook replaced by one that does nothing.
- **FR-020**: Antigravity's hook decisions MUST be tested in CI against recorded payloads, and the live check on a real login MUST be written down with its steps. Until FR-021's run is recorded, README.md, the installer's help and the run's first step MUST call Antigravity support experimental.
- **FR-021**: At least one complete run with a real model MUST be recorded per new host before that host is called supported, in `docs/live-results.md`, with what was held and what was not. Its cost is confirmed with the owner before it is run.

**Documents and the constitution**

- **FR-022**: The constitution MUST be amended before implementation so its rules name hosts rather than only Claude Code, including principle II's fail-open premise and its quoted-path rule, and the amendment MUST be proposed for the owner's merge.
- **FR-023**: README.md, CLAUDE.md, `docs/rules.md`, `docs/architecture.md` and the installer's help MUST describe the hosts in the same change that adds each host, and README.md's first lines MUST stop describing the project as Claude Code only once a host ships.
- **FR-024**: Cost and quality figures in `docs/measurements.md` MUST stay marked as Claude Code results; none may be presented as holding on another host until measured there.

### Scope

- **In**: Codex and Antigravity; the pipeline with subagents (`/speckit-team`, including `--security`, `--load-test`, `--project`, `--team <roles>` and the `build` and `lite` presets), `--team noagents`, `/speckit-patch` and `/speckit-triage`.
- **Out, each with a follow-up issue**: `--team skill-agents` and `--team hybrid` on the new hosts, since both rely on hooks declared in a skill, which neither host was shown to have; `install.mjs --models`, since roles on the new hosts carry no model name (FR-005) and its `fast` tier needs a rewritten launch, which Codex ignores (built since for the user's own model names, without `fast`: #634); `--side-by-side`, since a launch isolated in a worktree is measured on neither host (measured since, and built for Antigravity: #635); the board mod, a Claude Code plugin the owner has already marked for retirement; Gemini CLI; project-level installs, until a user-level install works (built since: #636).
- **Delivery**: a chain of pull requests: the constitution amendment and the shared translation with Claude Code unchanged; then Codex; then Antigravity. Each merges on its own and leaves the previous hosts working.

### Key Entities

- **Host**: an assistant the team can be installed for. Has its config locations, agent format, hook payload and answer formats, command prefix, trust step, and the version last checked.
- **Role**: one of the nine agents. Has one prompt source and one set of rules, whatever the host.
- **Guardrail**: one rule from the guardrail table. Has one decision logic and, per host, a status of held, weaker or not held, with its evidence.
- **Install record**: what the installer added for one host, kept per host so uninstalling one leaves the others.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: On Codex, 100% of guardrail table rows are held or are listed as weaker or not held with a reason, and the same is true on Antigravity. No row is unstated.
- **SC-002**: With the installed hook replaced by one that does nothing, every Codex end-to-end case fails. A pass in that state is a defect in the test.
- **SC-003**: All 856 existing tests (main at `3738215`) pass with no test changed to accommodate the new hosts, other than tests that count installed hosts or files.
- **SC-004**: A user can go from a clean install to a running pipeline on a new host in under 10 minutes by following the README alone, including the trust step.
- **SC-005**: With the hooks untrusted, 0 role launches happen on Codex: the run stops first, in 100% of attempts.
- **SC-006**: After uninstalling a host, that host's config folder compares equal to its state before the install, with the user's own hooks in their original order, in 100% of installer test cases.
- **SC-007**: One real-model run per new host is recorded, with its cost and each guardrail that fired, before that host is called supported.

## Assumptions

- Users on the new hosts have that host installed and logged in, plus Node 22 or newer, git and Spec Kit. Spec Kit 1.2.5 lists both as integrations (measured with `specify integration list`).
- Claude Code stays the default host and the reference: a rule is designed there first and the other hosts follow.
- A team role running on another vendor's model may behave differently from the Claude results in `docs/measurements.md`. The guardrails hold whatever the model does; prompt quality on those models is not measured by this feature.
- Vendor hook formats may change between versions. Both CLIs ship often, so the team pins what it last checked and warns on anything newer rather than claiming forward compatibility.
- Read-only roles on the new hosts may load the user's own project instructions, since the Claude Code setting that keeps them out has no measured equivalent. Their independence rests on a fresh context, and the docs state this difference.
- The measured facts come from one machine on Windows. macOS and Linux are covered for Codex by CI (FR-019). For Antigravity they are not measured, and the guardrail table says so until they are.
