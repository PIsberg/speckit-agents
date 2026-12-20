<!--
Sync Impact Report
- Version change: 1.7.0 -> 1.8.0 (MINOR, 2026-12-20)
- Principles modified: II. Guardrails Never Fail Silently: rewritten for Antigravity CLI 1.6.1, measured 2026-12-20
  (feature 011, research.md R21, R28). A crashed hook there lets the action through, where 1.4.12 blocked it, and a
  quoted hook path works on Windows, so the unquoted exception is gone.
- Modified sections: Installation Constraints: on Antigravity the always-on entries answer no objection outside
  `.specify/`, and the typed gate may start one hook process per model call, the only event that host has before
  a typed command's turn (R29). Governance: MINOR also covers changing what a principle requires, as 1.6.0 and
  1.7.0 already did.
- Decided by the owner 2026-12-20 (plan D6); the amendment stands only once the owner merges it.
- Added sections: none
- Removed sections: none
- Templates: .specify/templates/plan-template.md (OK), spec-template.md (OK), tasks-template.md (OK)
- Deferred TODOs: none

Previous report (1.7.0):
- Version change: 1.6.1 -> 1.7.0 (MINOR, 2026-12-19)
- Principles modified: IV. Zero Runtime Dependencies: the Node floor for hooks, installer and tests
  rises from 22 to 26, the newest LTS line (supported until 2029-04-30). Node 22 and 24 are still supported
  upstream and are refused from here on. Asked for by the owner 2026-12-19; the amendment stands only once the
  owner merges it. Held by test/versions.test.mjs, as in 1.4.0.
- Added sections: none
- Removed sections: none
- Templates: .specify/templates/plan-template.md (OK), spec-template.md (OK), tasks-template.md (OK)
- Deferred TODOs: none

Previous report (1.6.1):
- Version change: 1.6.0 -> 1.6.1 (PATCH, 2026-12-08)
- Principles modified: VIII. Docs in the Same Change: wording only. `CLAUDE.md` became an index of files under
  `docs/` (HARNESS, TESTING, CAPABILITIES, GLOSSARY, INVARIANTS, architecture/), so the docs a change updates are
  named as those files, not `CLAUDE.md` itself. Proposed in the documentation-sweep pull request; the amendment
  stands only once the owner merges it.
- Added sections: none
- Removed sections: none
- Templates: .specify/templates/plan-template.md (OK), spec-template.md (OK), tasks-template.md (OK)
- Deferred TODOs: none

Previous report (1.6.0):
- Version change: 1.5.0 -> 1.6.0 (MINOR, 2026-11-29)
- Principles modified: II. Guardrails Never Fail Silently: its three rules name hosts, not only Claude Code
  (feature 011, FR-022). A crashed hook lets the action through on Claude Code and Codex and blocks it on
  Antigravity, so a hook must also answer in the form its host reads as no objection; a wiring change is
  verified live on the host it is wired for; a hook path is unquoted where a host mangles a quoted one
  (Antigravity on Windows, measured on 1.4.12), and the installer then refuses a path that needs quoting.
- Modified sections: Installation Constraints, the "cost nothing without .specify/" bullet: on a host whose
  hooks are global to every session (Codex), the installed entries MAY start one hook process per tool
  call and per prompt, which exits with no output (46 ms measured on Windows for the hook's shortest
  path). Owner decision 2026-11-29, plan D1 of feature 011.
  Proposed in the first pull request of feature 011; the amendment stands only once the owner merges it.
- Added sections: none
- Removed sections: none
- Templates: .specify/templates/plan-template.md (OK), spec-template.md (OK), tasks-template.md (OK)
- Deferred TODOs: none

Previous report (1.5.0):
- Version change: 1.4.0 -> 1.5.0 (MINOR, 2026-10-31)
- Modified sections: Installation Constraints, the "cost nothing without .specify/" bullet: a settings
  gate MAY also start one hook process after each Agent call (PostToolUse), which exits with no output
  (98 ms median of 30 on Windows, Node 26, measured 2026-10-31). #231: a hook's systemMessage in a
  subagent reaches only that subagent's transcript, so the relay entry hands it to the main session.
  Proposed in PR for #231; the amendment stands only once the owner merges it.
- Principles modified: none
- Added sections: none
- Removed sections: none
- Templates: .specify/templates/plan-template.md (OK), spec-template.md (OK), tasks-template.md (OK)
- Deferred TODOs: none

Previous report (1.4.0):
- Version change: 1.3.0 -> 1.4.0 (MINOR, 2026-10-31)
- Principles modified: IV. Zero Runtime Dependencies: the Node floor for hooks, installer and tests
  rises from 18 to 22 (#223). Owner decision 2026-10-31: CI tests Node 22 only, and Node 18 and 20 are
  past end of life. Held equal to package.json's engines, the setup scripts, install.mjs, the README
  and CI's node-version by test/versions.test.mjs.
- Added sections: none
- Removed sections: none
- Templates: .specify/templates/plan-template.md (OK), spec-template.md (OK), tasks-template.md (OK)
- Deferred TODOs: none
- Also fixed: the footer still read 1.2.0, last amended 2026-10-15, after the 1.3.0 amendment.

Previous report (1.3.0):
- Version change: 1.2.0 -> 1.3.0 (MINOR, 2026-10-27)
- Added sections: Authoring Skills and Agents. Rules from agent-skills' docs/skill-anatomy.md (#189), split into
  the ones a test holds (test/skills.test.mjs) and the review criteria no test can.
- Principles modified: none
- Removed sections: none
- Templates: .specify/templates/plan-template.md (OK), spec-template.md (OK), tasks-template.md (OK)
- Deferred TODOs: none

Previous report (1.2.0):
- Version change: 1.1.0 -> 1.2.0 (MINOR, 2026-10-15)
- Modified sections: Installation Constraints, the "cost nothing without .specify/" bullet: the
  allowance of one hook process per gated tool call now also covers one per start of a subagent the
  gate's matcher names. Feature 007 widens the SubagentStart entry from product-owner and architect
  (#88, which already started such a process) to the seven team agents, so a team-agent launch
  outside a Spec Kit repo starts two processes, each exiting with no output. Owner decision
  2026-10-15, spec-auditor finding M1.
- Principles modified: none
- Added sections: none
- Removed sections: none
- Templates: .specify/templates/plan-template.md (OK, Constitution Check derives gates from this file),
  .specify/templates/spec-template.md (OK), .specify/templates/tasks-template.md (OK); README.md
  (OK, states no process allowance)
- Deferred TODOs: none

Previous report (1.1.0):
- Version change: 1.0.0 -> 1.1.0 (MINOR, 2026-10-11)
- Modified sections: Installation Constraints, the "cost nothing without .specify/" bullet: "no
  measurable delay" replaced by an allowance for one hook process per gated tool call, exiting with
  no output (148 ms measured on Windows). The existing Skill gate already paid that cost; feature
  006 adds the same gate on Agent.
- Principles modified: none
- Added sections: none
- Removed sections: none
- Templates: .specify/templates/plan-template.md (OK, Constitution Check derives gates from this file),
  .specify/templates/spec-template.md (OK), .specify/templates/tasks-template.md (OK)
- Deferred TODOs: none

Previous report (1.0.0):
- Version change: template -> 1.0.0 (first ratification)
- Principles defined: I. Test-First; II. Guardrails Never Fail Silently; III. Observers Never Block;
  IV. Zero Runtime Dependencies; V. Versioned Public Contracts; VI. Local and Private by Default;
  VII. Every Supported Platform; VIII. Docs in the Same Change
- Added sections: Installation Constraints; Workflow and Quality Gates; Governance
- Removed sections: none
- Templates: .specify/templates/plan-template.md (OK, Constitution Check derives gates from this file),
  .specify/templates/spec-template.md (OK, no new mandatory section),
  .specify/templates/tasks-template.md (OK, test tasks already precede implementation)
- Deferred TODOs: none
-->

# speckit-agents Constitution

## Core Principles

### I. Test-First (NON-NEGOTIABLE)

- Every behaviour change MUST ship with a test in `test/` that runs under `npm test`.
- The test MUST be shown failing before the change, or, where that is impractical, the change MUST
  be broken deliberately once and the test shown red. The evidence goes in the PR body.
- Tests MUST assert what a caller observes: a hook's decision JSON, the files the installer writes,
  the events a consumer receives, what a pane renders. Not private functions or internal state.
- A test that passes because the code under test never ran is a defect.

Rationale: in this repo the same commit that built the guardrails produced two bugs that only a
failing test or a live run exposed.

### II. Guardrails Never Fail Silently

- A hook that crashes fails differently by host. On Codex, on Antigravity, and on Claude Code for an entry
  without `onFailure: block`, it is a non-blocking error: the action proceeds and nobody is told. On Claude
  Code an entry with `onFailure: block` refuses the action and says why (#586).
  Every hook entry point MUST therefore handle all input, including empty, malformed and unknown
  events, without throwing, and MUST answer in the form its host reads as no objection when it has
  none. Any code path that can throw MUST have a test.
- A change to how a hook is wired (command string, event name, matcher, frontmatter, a host's hooks
  file) MUST be verified in a live session of the host it is wired for before merge, and the PR MUST
  say what was observed. Unit tests cannot prove that a host fires a hook.
- Installed hook commands MUST use a quoted, absolute, forward-slash path. Never `$HOME` or `~`.

### III. Observers Never Block

- Code that watches agents (event emitters, sinks, panes, status lines) MUST NOT deny, delay or
  alter an agent's action, and MUST NOT change any guardrail's decision.
- If an observer fails (a sink unreachable, a disk full, a render refused), the agent's work MUST
  continue unchanged and the failure MUST be visible somewhere the user looks.
- Observer overhead on a tool call MUST stay within a measured budget stated in the plan.

### IV. Zero Runtime Dependencies

- Hooks, installer and tests MUST use only the Node standard library (Node 26 or newer).
- Code that runs inside Claude Code as a plugin MUST use only the plugin API (`$`), and MUST be
  shippable as source with no build or `npm install` step for the user.
- Adding a runtime dependency requires amending this constitution first.

### V. Versioned Public Contracts

- Anything a consumer outside this repo can read or call is a public contract: the event format,
  installed file names and locations, `settings.json` entries, installer flags, slash commands.
- Every emitted event MUST carry a schema version. Within a major version, changes MUST be
  additive. Removing, renaming or retyping a field is a major version change and MUST be listed
  in the README.
- Consumers MUST be able to ignore fields they do not know; the docs MUST say so.

### VI. Local and Private by Default

- Event data MUST stay on the machine unless the user explicitly configures a destination.
- By default, events MUST NOT contain prompt text, model output, file contents, command output,
  environment variables or credentials. Metadata only: which agent, which tool, which phase,
  which repo-relative path, which decision, when.
- Anything beyond metadata MUST be opt-in per field, documented, and off by default.

### VII. Every Supported Platform

- Supported: Windows (Git Bash and PowerShell hook shells), macOS, Linux.
- Every feature MUST work on all three, or the spec MUST state the exception and why.
- Paths are compared and emitted with forward slashes. Line endings follow `.gitattributes`.

### VIII. Docs in the Same Change

- A change is not done until `README.md`, the files under `docs/` that `CLAUDE.md` indexes, and the
  installer's help text describe it. Every count, path and command in those docs MUST match the code it describes.
- Docs MUST state what was verified live, what only by unit test, and what not at all.
- Prose uses no em-dashes and no curly quotes; numbers over adjectives.

## Installation Constraints

- `install.mjs` MUST stay idempotent: a second run changes nothing.
- The installer MUST NOT overwrite a file it did not write unless `--force` is given, and then only
  after backing it up. Ownership is decided by the `speckit-agents: managed by install.mjs` marker.
- It MUST validate everything it will read before writing anything, so a failure never leaves a
  half install.
- Installed components MUST cost nothing in repositories without `.specify/`: no blocking and no
  output. A settings gate MAY start one hook process per gated tool call or per start of a subagent
  its matcher names, which exits with no output (148 ms measured on Windows), and one more after each
  Agent call, to relay what a subagent's hooks said to the main session (98 ms, #231). On a host
  whose hooks are global to every session and cannot be tied to an agent (Codex), the installed
  entries MAY start one hook process per tool call and per prompt, which exits with no output outside
  a repository with `.specify/` and for an agent the team does not know (46 ms on Windows). On Antigravity,
  whose hooks read an explicit answer, the always-on entries MAY answer no objection instead of nothing, and
  the typed gate, whose only event before a typed command's turn comes before every model call, MAY start one
  hook process per model call.
- `--uninstall` MUST remove every file and settings entry the installer added, and nothing else.

## Authoring Skills and Agents

Held by `test/skills.test.mjs`, on the skills as `install.mjs` writes them:

- A skill's `SKILL.md` MUST stay under 500 lines, a generated role skill under 150, and a
  `description:` at most 1024 characters.
- No two user skills' descriptions may share more than a quarter of their words, and the role skills'
  descriptions MUST differ by their role name alone.
- An agent body, and so its role skill, MUST name no model. The model is a `model:` frontmatter line.

Review criteria, checked by the reviewer and not counted as enforced:

- Write the procedure, not the workaround: no step exists only because one model got a call wrong.
- Load detail on demand: a long reference goes in a file the skill names, not in the skill.
- Prefer a script to inline code a model must retype.
- Each line of an agent body is paid on every launch: a line added to one needs a reason a reader
  could not recover from the code, and `tools/usage.mjs` before and after when it is more than a
  sentence.

## Workflow and Quality Gates

- Work happens on a feature branch. Nothing is committed to `main` except the recorded baseline
  (2026-10-06). Agents open pull requests; they never merge them.
- Gates before a PR, each reported as passed, failed, skipped or not run:
  1. `npm test`, all suites green.
  2. `claude plugin validate` and `claude plugin test` for every plugin in the repo.
  3. The live check from README "Verifying" for any change to hook wiring or plugin events.
- A skipped gate is not a passed gate. A failure is reported with its output, never summarised.
- Never pipe a gate through `tail`, `tee` or `grep` without preserving its exit status.

## Governance

- This constitution overrides every other document in the repo. Where `CLAUDE.md` or the README
  disagrees with it, they are wrong and get fixed.
- spec-auditor treats a violated MUST as CRITICAL, which blocks implementation; spec-gatekeeper
  checks every MUST against the final diff. A justified deviation is recorded in the plan's
  Complexity Tracking table, and is still a FAIL unless this constitution is amended.
- Amendments go through `/speckit-constitution` with a version bump: MAJOR for removing or
  redefining a principle, MINOR for adding one or changing what one requires, PATCH for wording. Each amendment updates the
  Sync Impact Report above.

**Version**: 1.8.0 | **Ratified**: 2026-10-06 | **Last Amended**: 2026-12-20
