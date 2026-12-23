<div align="center">

# speckit-agents

**A Claude Code subagent team for GitHub Spec Kit, with the rules enforced by hooks.**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![test](https://github.com/PIsberg/speckit-agents/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/PIsberg/speckit-agents/actions/workflows/test.yml)
[![CodeQL](https://github.com/PIsberg/speckit-agents/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/PIsberg/speckit-agents/actions/workflows/codeql.yml)
[![OpenSSF Scorecard](https://api.scorecard.dev/projects/github.com/PIsberg/speckit-agents/badge)](https://scorecard.dev/viewer/?uri=github.com/PIsberg/speckit-agents)
[![Claude Code 2.1.293 in CI](https://img.shields.io/badge/Claude_Code-2.1.293_in_CI-d97757)](https://code.claude.com/docs/en/sub-agents)
[![Spec Kit 0.8.11, 1.1.2 and 1.2.5](https://img.shields.io/badge/Spec_Kit-0.8.11_%7C_1.1.2_%7C_1.2.5-24292f?logo=github)](https://github.com/github/spec-kit)
[![Node 26 or newer](https://img.shields.io/badge/Node-26%2B-339933?logo=nodedotjs&logoColor=white)](https://nodejs.org)
[![Linux, macOS and Windows](https://img.shields.io/badge/platform-Linux_%7C_macOS_%7C_Windows-0969da)](.github/workflows/test.yml)
[![Donate](https://img.shields.io/badge/Donate-PayPal-0079C1?logo=paypal&logoColor=white)](https://paypal.me/isbergpeter)

[Install](#install) · [Quick start](#quick-start) · [The team](#the-team) · [How it works](#how-it-works) · [The fast track](#the-fast-track) · [Board mod](#board-mod-experimental) · [Troubleshooting](#troubleshooting)

</div>

A team of nine [Claude Code subagents](https://code.claude.com/docs/en/sub-agents) that carries a
feature through [GitHub Spec Kit](https://github.com/github/spec-kit), from idea to pull request.
Six of them each own one phase. [Hooks](https://code.claude.com/docs/en/hooks), not prompt text, keep
each one in its lane: the planner cannot write code, the implementer cannot touch tests, and
nobody writes code until an independent auditor has passed the spec. The seventh, `patcher`, is a
fast track beside the pipeline for a change of at most 30 production lines in 2 files
(`/speckit-patch`), with no spec, plan or audit; hooks keep it inside that budget too. The eighth,
`security-reviewer`, joins a run only when asked (`/speckit-team --security`). The ninth, `load-tester`, does
the same for load (`/speckit-team --load-test`): it measures what the feature costs under load against ceilings
or a same-run control, and ends `PASS`, `FAIL` or `NOT MEASURED`.

The team is built for Claude Code. Experimental installs for Codex CLI (`node install.mjs --host codex`) and
Antigravity CLI (`--host antigravity`) run the same agents under the same hook script. Of the 33 guardrails, 22 hold on
Codex as on Claude Code, 9 are weaker and 2 are not available; on Antigravity 29, 2 and 2: [docs/hosts.md](docs/hosts.md) has the table and the reasons. Everything below describes
Claude Code unless it says otherwise.

```
idea ─► product-owner ─► architect ─► spec-auditor ─► per round: stubs─► red ─► green ─► spec-gatekeeper ─► PR
        spec.md          plan.md      VERDICT:        implementer  test-writer  implementer  APPROVED /
        + questions      tasks.md     PASS / FAIL                                  │         REJECTED
           ▲                ▲              │                                       │
           └── you answer   └── findings routed back on FAIL ◄── 3 REDs in a row ──┘
```

![speckit-agents architecture](docs/media/architecture.jpg)

## Highlights

- **One agent per phase.** product-owner specifies, architect plans, spec-auditor audits,
  test-writer and implementer build test-first, spec-gatekeeper checks the result. Each one's
  phase instructions are Spec Kit's own skill. ([The team](#the-team))
- **Lanes are hooks, not requests.** A `Write` or `Edit` outside an agent's lane is denied before
  the file exists, and so is a Bash command that writes there (`>`, `rm`, `sed -i`,
  `git checkout --`); the denial tells the agent whose lane it is in. A change made through Bash
  that the hook cannot read, such as a script's own writes, is caught when the agent stops. ([Guardrails](#guardrails),
  [The lane check](#the-lane-check))
- **No code before the audit.** A PASS is tied to a SHA-256 fingerprint of the constitution,
  spec, plan and tasks, and any edit to them other than ticking a task voids it.
  ([The audit gate](#the-audit-gate))
- **Test-first, one round at a time.** Stubs where a test cannot run without them, then tests shown
  failing on an assertion, then the code that turns them green. ([Building in slices](#building-in-slices))
- **A retry limit.** After 3 `RESULT: RED` reports in a row, implementer is denied every tool but
  reporting back, and the way forward is a revised plan and a new audit.
  ([The retry limit](#the-retry-limit))
- **You decide at two stops, and you merge.** The pipeline asks you to answer the spec's questions
  and approve the spec in one stop, and to approve the plan, then stops at the pull request. `--yes`
  takes every recommendation at both instead.
  ([Quick start](#quick-start))
- **Or no agents at all.** `/speckit-team --team noagents <request>` runs Spec Kit's own commands
  in your session, with the spec and plan stops and no audit; only your typed flag turns the audit
  gate off. ([Choosing the team](#choosing-the-team))
- **A fast track for small changes.** `/speckit-patch <change>` launches one agent, `patcher`, with a
  budget of 30 production lines and 2 files, protected paths it cannot write, and no commit of its
  own: the main session commits its files, and opens the PR, only after an end-of-run hook check
  accepts the run. ([The fast track](#the-fast-track))
- **Free everywhere else.** Installed once for your user; in a repo without `.specify/` every hook
  exits immediately and allows the action. ([Guardrails](#guardrails))

## Contents

- [Getting started](#getting-started)
  - [Requirements](#requirements)
  - [Install](#install)
  - [Quick start](#quick-start)
- [What it looks like](#what-it-looks-like)
- [The team](#the-team)
- [Why This Architecture Succeeds](#why-this-architecture-succeeds)
- [Two modes, two sources](#two-modes-two-sources)
- [How it works](#how-it-works)
  - [The pipeline skill](#the-pipeline-skill)
    - [Running the roles as skills (`--team skill-agents`)](#running-the-roles-as-skills---team-skill-agents)
    - [Writers as skills, gates as agents (`--team hybrid`)](#writers-as-skills-gates-as-agents---team-hybrid)
  - [The fast track](#the-fast-track)
  - [Project knowledge](#project-knowledge)
  - [Modules](#modules)
  - [Guardrails](#guardrails)
  - [The audit gate](#the-audit-gate)
  - [The retry limit](#the-retry-limit)
  - [The lane check](#the-lane-check)
  - [Test files](#test-files)
  - [State](#state)
  - [Context budget](#context-budget)
  - [Foreground launches](#foreground-launches)
- [Customising](#customising)
- [Board mod (experimental)](#board-mod-experimental)
- [Verifying](#verifying)
  - [Test suite](#test-suite)
  - [CI](#ci)
  - [End-to-end tests](#end-to-end-tests)
  - [Live check](#live-check)
  - [Live results](docs/live-results.md)
- [Troubleshooting](#troubleshooting)
- [Known limits](#known-limits)
- [Uninstall](#uninstall)
- [Developing](#developing)
- [Publications](#publications)
- [License](#license)

## Getting started

### Requirements

| Tool | Why | Check |
|---|---|---|
| [Claude Code](https://code.claude.com) | runs the agents. Needs subagent frontmatter `hooks:` and `skills:`, and the `UserPromptExpansion` hook event (verified on 2.1.291); for `--team skill-agents` also skill frontmatter `hooks:` and a model-invoked skill with `user-invocable: false` (verified on 2.1.310); the `omitClaudeMd` agent field for every agent to start without your `CLAUDE.md` (verified on 2.1.293 and 2.1.310), and a `SubagentStart` hook's `additionalContext` under 10,000 characters reaching the agent whole, which is how the agents that write get the project's files (verified on 2.1.333) | `claude --version` |
| [Codex CLI](https://github.com/openai/codex) (instead, experimental) | runs the agents with `node install.mjs --host codex`. Needs its `hooks` and `multi_agent` features on and the team's hooks trusted ([docs/hosts.md](docs/hosts.md#codex-install-and-first-run)) | `codex --version`, `codex features list` |
| [Antigravity CLI](https://antigravity.google) (instead, experimental) | runs the agents with `node install.mjs --host antigravity`. The release in `package.json` `config.antigravity` is the oldest supported ([docs/hosts.md](docs/hosts.md#antigravity-install-and-first-run)) | `agy --version` |
| [Node](https://nodejs.org) 26+ | every hook is a Node script, run as `node` from your `PATH`; `setup.sh`, `setup.ps1` and `install.mjs` refuse an older one by name. 26 since 2026-12-19: the newest LTS line, supported until 2029-04-30, and the version CI tests | `node --version` |
| [git](https://git-scm.com) | the hooks use it to find the repo and diff an agent's work | `git --version` |
| [Spec Kit](https://github.com/github/spec-kit) (`specify`) | per repo, provides the phase skills | `specify --version` (verified on 0.8.11, 1.1.2 and 1.2.5) |
| [uv](https://docs.astral.sh/uv/) | installs Spec Kit, a Python tool; nothing in this repo runs on it | `uv --version` (verified on 0.11.14) |

#### Installing uv and Spec Kit

uv is not preinstalled on macOS or Windows. Install it, then Spec Kit:

```sh
# macOS (or: brew install uv) and Linux
curl -LsSf https://astral.sh/uv/install.sh | sh
# Windows, in PowerShell (or: winget install --id=astral-sh.uv)
powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"

uv tool install specify-cli --from git+https://github.com/github/spec-kit.git
```

Spec Kit needs Python 3.11 or newer; uv downloads one if the machine has none. Open a new
terminal after installing uv so `uv` and `specify` are on `PATH`.

### Install

```sh
git clone https://github.com/PIsberg/speckit-agents.git && cd speckit-agents
./setup.sh                                               # macOS, Linux, Git Bash
powershell -ExecutionPolicy Bypass -File setup.ps1       # Windows PowerShell
node install.mjs                                         # anywhere Node runs
```

> [!IMPORTANT]
> Restart Claude Code afterwards: agents are loaded at session start.

For Codex CLI (experimental), `node install.mjs --host codex` writes the team into `$CODEX_HOME` or `~/.codex`
instead, and no guardrail holds until you have trusted its hooks with `/hooks` in Codex:
[docs/hosts.md](docs/hosts.md#codex-install-and-first-run) has the steps and what is weaker there.

For Antigravity CLI (experimental), `node install.mjs --host antigravity` writes the team into `~/.gemini/config`:
[docs/hosts.md](docs/hosts.md#antigravity-install-and-first-run). No whole run of the team inside Antigravity is recorded yet.

Either host can also have the team in one repository alone (`--codex-dir <repo>/.codex`, `--antigravity-dir <repo>/.agents`):
[docs/hosts.md](docs/hosts.md#one-repositorys-own-install) says what each wants before it loads it.

The Claude config directory's path may hold spaces, but not `'`, `"`, `$` or a backtick: the hook
command is written inside YAML quotes and run through a shell, so the installer refuses such a path
before writing anything, naming the character
([#377](https://github.com/PIsberg/speckit-agents/issues/377)).

#### What gets installed

The installer puts everything in your user-level Claude Code directory (`$CLAUDE_CONFIG_DIR`, or
`~/.claude`), so the team is available in every repository:

| Installed file | What it is |
|---|---|
| `agents/{product-owner,architect,spec-auditor,test-writer,implementer,load-tester,spec-gatekeeper,security-reviewer,patcher}.md` | the nine subagents |
| `skills/speckit-team/SKILL.md` | the `/speckit-team` command that runs the pipeline |
| `skills/speckit-patch/SKILL.md` | the `/speckit-patch` command that runs the [fast track](#the-fast-track) |
| `skills/speckit-triage/SKILL.md` | the advisory `/speckit-triage` command: suggests which of the two to use, runs nothing |
| `skills/speckit-role-<role>/SKILL.md` | eight role skills, one per team role, generated from `agents/<role>.md` for [`--team skill-agents`](#running-the-roles-as-skills---team-skill-agents); `user-invocable: false`, so only that mode calls them |
| `hooks/speckit-team.mjs` | every guardrail |
| `hooks/speckit-agents.install.json` | what the installer added (for `--uninstall`), and the version and build it stamped on every file it wrote ([#230](https://github.com/PIsberg/speckit-agents/issues/230)) |
| `hooks/speckit-drift.mjs` | the drift check the hook runs at spec-gatekeeper's `APPROVED` ([#228](https://github.com/PIsberg/speckit-agents/issues/228)); [`tools/drift.mjs`](#checking-old-features-for-drift) runs the same file |
| `settings.json` | four hook entries merged in (`PreToolUse`, `UserPromptExpansion`, `SubagentStart` for the nine agents to record start and inject project context, and `PostToolUse` on `Agent` to relay what a subagent's hooks said, [#231](https://github.com/PIsberg/speckit-agents/issues/231)), and one allow rule for the exact line the fast track puts before `patcher`'s commands ([What the hooks stop](#what-the-hooks-stop)); your other settings, hooks and permissions are kept |

#### Installer options

| Flag | Effect |
|---|---|
| `--dry-run` | print what would change, write nothing |
| `--force` | replace same-named agents you wrote yourself (each is kept as `*.bak-speckit-agents` and put back on uninstall) |
| `--claude-dir DIR` | install into `DIR` instead of `~/.claude` |
| `--uninstall` | remove everything the installer wrote, and nothing else ([Uninstall](#uninstall)) |
| `--board` | also install the experimental [board mod](#board-mod-experimental); later reruns keep it |
| `--no-board` | remove the board mod, only if the installer installed it, and keep the team |
| `--no-fork` | write `"CLAUDE_CODE_FORK_SUBAGENT": "0"` under `env` in your `settings.json`, so the team's agents run in the foreground in every project ([Foreground launches](#foreground-launches)); only where no value is set, and later reruns keep it |
| `--fork` | remove what `--no-fork` wrote; a value you set yourself stays |
| `--models TIER` | which model each agent runs on ([#429](https://github.com/PIsberg/speckit-agents/issues/429)): `default`, the `model:` lines as shipped (opus on architect and spec-auditor, sonnet on the rest); `sonnet` or `opus` on every agent; or `fast`, sonnet on every agent and haiku for implementer's stub passes and architect's `dictated:` revisions, which the `gate` hook sets on those Agent calls (a call that already names a model keeps it). Later reruns keep the tier; `--models default` goes back. Only the installed agents' `model:` line changes; the role skills of `--team skill-agents` and `--team hybrid` run on the session's model whatever the tier. One fixture run each on 2026-11-23: `default` $1.44, `sonnet` $0.92, `fast` $0.75, all passing ([measurements](docs/measurements.md#team-shapes-and-model-tiers-one-run-each-2026-11-23)); whether sonnet audits as well as opus on real defects is not measured. With `--host codex` or `--host antigravity` it takes the host's own model names instead ([docs/hosts.md](docs/hosts.md#models-on-codex-and-antigravity)) |

Any other argument is refused before anything is written, so a mistyped `--dryrun` stops with an
error instead of installing for real.

`--team` is not an installer flag: it is the first word of a `/speckit-team` request ([Choosing the team](#choosing-the-team)). `node install.mjs --help` lists it after the flags, under its own heading with the other slash commands.

There is no flag for the fast track: `patcher` and its two skills are always installed.

#### How the installer treats your files

- **Idempotent.** Rerun it after pulling changes.
- **In place.** It changes `settings.json` in place, keeping the file's own indentation and line
  endings, and updates its gate entries where they stand, so a rerun after another tool re-sorted
  the file changes nothing.
- **One backup.** The first time it changes your settings it keeps one copy of the original as
  `settings.json.bak-speckit-agents`.
- **Validates first.** It refuses to touch a `settings.json` that is not valid JSON or not a
  settings object (an array, a `hooks` entry that is not a list of objects, a `permissions` that is
  not an object or a `permissions.allow` that is not a list), and stops before writing anything.
- **Keeps a record.** It records what it created in `hooks/speckit-agents.install.json`.
- **Checks PATH without running anything.** It warns when `git`, `claude` or `specify` is not on
  PATH, by looking for the file. Running each with `--version` took 548 of an install's 750 ms on
  Windows, for `specify` alone; an install now takes about 150 ms.
- **Smoke-tests the hook.** It finishes by running the installed hook once, so a broken Node setup
  fails the install instead of silently disabling the guardrails.

### Quick start

#### 1. Set up a repository

In a repository:

```sh
specify init --here --integration claude
```

> [!NOTE]
> Keep `--integration claude`: without it, Spec Kit asks which assistant to set up, or, when it
> cannot ask, sets up GitHub Copilot, and the team then finds none of Spec Kit's skills. Spec Kit
> 0.10 removed the older `--ai claude` spelling.

On Spec Kit 1.x you can add `--extension git` to have Spec Kit name and create each feature
branch; without it, `/speckit-team` creates the branch itself after the spec is written. (Spec Kit
0.8 installs that extension by default and rejects the flag.)

#### 2. Run the pipeline

Then, in Claude Code:

```
/speckit-team Let users export their reading list as CSV
```

To ground the run in standing project rules, pass `--project <name>`: `/speckit-team --project billing Let users export their reading list as CSV` activates `.specify/projects/billing/` ([Project knowledge](#project-knowledge)).

To run only some of the roles, name them: `/speckit-team --team test-writer,implementer add a hello.txt
that says hello` runs only those ([Choosing the team](#choosing-the-team)). To run no agent
at all, `/speckit-team --team noagents <request>` has the session run Spec Kit's own commands
itself, with the spec and plan stops and no audit.

Start it in a fresh session (`/clear` first): every response of the run re-reads the conversation,
earlier work included. In the 004 run that earlier work was 2.73M of the main session's 8.92M
([Feature 004](docs/measurements.md#feature-004-interactive)).

`/speckit-team` runs the whole pipeline from the main session, with the full team unless `--team`
names the roles. It stops for you at two points:

1. to answer the product owner's questions and approve the spec, in one stop: the product owner
   writes the spec as if you took each of its recommended answers and lists the questions under
   `## Open Questions`, so when you take every recommendation and approve, the hook's
   `clarifications --recommended` records the answers and no product owner is launched again
   ([#427](https://github.com/PIsberg/speckit-agents/issues/427)); any other answer goes to one
   product-owner revision and the stop repeats;
2. to approve the plan and tasks, and settle the plan's open decisions.

`--team ?` adds a first stop, the team question: the full team, build only, implement only, or spec
and build with no audit. `--yes` answers both stops in advance with every recommended option and
approves as written; the constitution draft, an audit, security or load-test `FAIL`, a `REJECTED`
and the retry limit still stop for you, and nothing is merged. `[P]` slices are built one at a time
unless you type `--side-by-side` ([Parallel slices](#parallel-slices)). All three since
[#431](https://github.com/PIsberg/speckit-agents/issues/431). When a CI check later contradicts `spec.md`, an answer
`--yes` took included, the session changes no spec to pass it: it pushes nothing and names the line and the check, for
you to decide ([#629](https://github.com/PIsberg/speckit-agents/issues/629)).

In a repo whose constitution (the rules every phase is checked against) is still Spec Kit's
template, it first drafts one from what the repo already states (`CLAUDE.md`, the build file, CI)
and asks you to approve it, a further stop, then writes it with `speckit-constitution` and commits
it on the feature branch, not on main. You can still run `/speckit-constitution` yourself
beforehand.

After that it audits, then builds the feature in rounds of up to 4 slices (stubs, failing tests,
code), small phases of `tasks.md` sharing one, verifies and opens a PR, which it does not merge.

#### 3. A small change: the fast track

For a typo, a config value or a small bug fix, skip the pipeline:

```
/speckit-patch Fix the typo "recieve" in README.md
/speckit-patch --project billing Fix rounding on tax calculation
/speckit-triage Add a --json flag to the export command
```

`/speckit-patch` creates the branch `patch/<slug>` and launches `patcher` once. The hooks hold it
to 30 production lines in 2 files (tests and docs are not counted) and keep it out of protected
paths such as `specs/`, `.specify/`, `.claude/`, `.agents/`, `.codex/` and `.github/`. `patcher` ends with one of three
words: `DONE` (the existing tests passed), `FAILED`, or `ESCALATE` (over budget or in need of a
protected file: the work stays uncommitted and `/speckit-team` is the way on).

Who commits: `patcher` never does. After `DONE` and an end check that accepts the run, the main
session commits the files `patcher` changed, pushes the branch and opens a PR, which it does not
merge. A run in which `patcher` changed no file commits nothing and opens no PR. Files you had
uncommitted before the run are left out of the commit.

`/speckit-triage <request>` only prints one line suggesting `/speckit-patch` or `/speckit-team`;
it launches nothing and you type the command. How the budget and the checks work:
[The fast track](#the-fast-track).

#### Running one phase

You can also run one phase at a time by @-mentioning an agent:

```
@agent-spec-auditor audit the active feature
@agent-implementer do T007 and T008
```

## What it looks like

Real sessions in a scratch Spec Kit repo, the main session on Haiku
([`record.mjs`](docs/media/record.mjs) now puts every agent on Haiku too; before
[#39](https://github.com/PIsberg/speckit-agents/issues/39) they ran on their own models), so your
runs will word things differently. The three recordings that wait on agents are sped up 2x or 4x.
`node docs/media/record.mjs` records them again (see
[Recording the demo media](#recording-the-demo-media)).

### The team in the `@` typeahead

Typing `@` lists the agents Claude Code knows, each with its description, after the repo's
folders. Claude Code stops the list at 15 entries. In the recording below (Claude Code 2.1.302,
2026-10-17) it shows six of the team's eight agents among Claude Code's own five: spec-gatekeeper and
test-writer, last in alphabetical order, are left out. Claude Code 2.1.295 removed the `/agents` menu
this section used to show.

![Typing @ lists the repo's folders, then the agents with their descriptions: architect, implementer, patcher, product-owner, security-reviewer and spec-auditor among Claude Code's own](docs/media/agents-list.gif)

### A subagent at work

`@agent-spec-auditor` audits a feature inside the main session: the collapsed progress view, the
full transcript with Ctrl+O, then the `VERDICT:` it hands back, which a hook records for the
implementation gate. Recorded on 2026-10-17 (Claude Code 2.1.302) with `CLAUDE_CODE_FORK_SUBAGENT=0`
and a prompt asking for `run_in_background false`: with fork subagents on, an interactive session's
default, the agent runs in the background and reports as a message instead
([Foreground launches](#foreground-launches)). On the demo feature it returns `VERDICT: FAIL`.

![spec-auditor running inline, expanded with Ctrl+O, then Done and the main session's summary of its VERDICT: FAIL findings](docs/media/subagent-inline.gif)

### A guardrail firing

architect is told to write `src/greet.js`. Its scope hook denies the write before the file exists,
and the denial tells the agent whose lane production code is in.

![architect's Write to src/greet.js denied by the scope hook](docs/media/guardrail-denial.gif)

### The pipeline

`/speckit-team` without `--team` runs the full team and asks nothing first
([#431](https://github.com/PIsberg/speckit-agents/issues/431)): it launches product-owner, which writes the
spec and returns its questions, and the main session puts product-owner's questions to you, with the
spec to approve: the first of the pipeline's two stops (one stop since #427). The recording below was
made on 2026-11-27 with Claude Code 2.1.332 on Haiku (`node docs/media/record.mjs pipeline`): no team
question, product-owner amends the demo repo's `001-greet` spec and leaves three questions, and the
first asks how the greeting language is chosen ([#468](https://github.com/PIsberg/speckit-agents/issues/468)).
In that take the main session also launched security-reviewer, which only `--security` asks for; the hook now
refuses such a launch ([#527](https://github.com/PIsberg/speckit-agents/issues/527)).

![/speckit-team handing an idea to product-owner and asking its clarification questions](docs/media/pipeline.gif)

## The team

| Agent | Spec Kit phase | May write | Hands over | Model |
|---|---|---|---|---|
| [`product-owner`](agents/product-owner.md) | specify, clarify | `specs/`, `.specify/feature.json` | `spec.md` and up to 5 questions, each with 2 to 4 options, recommended first | sonnet |
| [`architect`](agents/architect.md) | plan, tasks | `specs/`, `CLAUDE.md` | `plan.md` and `tasks.md`, plus `research.md`, `data-model.md`, `contracts/` or `quickstart.md` only when the feature has something for them: the minimal design that meets the spec, each fact said once | opus |
| [`spec-auditor`](agents/spec-auditor.md) | analyze | nothing | `VERDICT: PASS` or `FAIL`; FAIL only on CRITICAL or HIGH findings, MEDIUM and LOW are listed and accepted | opus |
| [`test-writer`](agents/test-writer.md) | TDD red | test files, `tasks.md` | committed tests, each shown failing on an assertion, never on a parse, import or compile error; the report ends `RED`, or `BLOCKED` with what stopped it, or `FIXED` when it only corrected an existing test, or added one for behaviour the code already has, and the suite is green | sonnet |
| [`implementer`](agents/implementer.md) | stubs, TDD green | anything except test files and `.specify/` | signature stubs (`RESULT: STUB`), or committed code with the tests that cover it green, and the full suite in the last round (`RESULT: GREEN` / `RED`) | sonnet |
| [`spec-gatekeeper`](agents/spec-gatekeeper.md) | final check | nothing | `APPROVED` or `REJECTED`, with a requirement-to-test table | sonnet |
| [`security-reviewer`](agents/security-reviewer.md) | opt-in review | nothing | `VERDICT: PASS` or `FAIL`; reviews spec state and reviews implementation result | sonnet |
| [`load-tester`](agents/load-tester.md) | opt-in load measurement, after the audit and before the final check | load tests (a path that says load, such as `test/load/`) and `specs/<feature>/load-test.md` | measurements against ceilings or a same-run control, and the record; the report ends `PASS`, `FAIL` or `NOT MEASURED` | sonnet |
| [`patcher`](agents/patcher.md) | fast track | the working tree except protected paths, within 30 production lines and 2 files, never a commit | a report that `/speckit-patch` commits from, ending `DONE`, or `ESCALATE` or `FAILED` | sonnet |

Each agent's phase instructions are Spec Kit's own skill (`speckit-plan` and so on), and no agent
preloads one. product-owner and architect take theirs on a first run from one command of the hook,
`phase specify <short-name>` and `phase plan`, so a revision does not carry them
([#257](https://github.com/PIsberg/speckit-agents/issues/257)); spec-auditor, which runs its whole
phase on every launch, starts each one with `phase analyze`
([#531](https://github.com/PIsberg/speckit-agents/issues/531)). The command prints the skill as
`.claude/skills/` has it, with each step a script can work out already done and its result written
where the instruction was: the skill's two extension-hook checks, read once from
`.specify/extensions.yml`; the setup, run by the script the skill names (`setup-plan`, `setup-tasks`);
a new feature's directory, numbered and made by Spec Kit's `create-new-feature`. The hook holds no
copy of Spec Kit: what it cannot work out (a section a Spec Kit update renamed, a script that fails,
a mandatory hook that runs first) stays as the skill wrote it, under a `note:` line
([#461](https://github.com/PIsberg/speckit-agents/issues/461),
[measurements](docs/measurements.md#spec-kits-setup-calls-in-agent-transcripts-461)). The agent file
adds only what Spec Kit does not say: its inputs, its lane, and the shape of its report. The Model column is the
shipped tier; `node install.mjs --models` picks another ([Installer options](#installer-options)). Those bodies
are 32 to 120 lines long, blank lines not counted; the architect's is the longest. `patcher` runs no
Spec Kit phase, so its 34-line body carries the whole job. `test/install.test.mjs` counts them.

### Why the prompts are short

A long prompt dilutes the rules that matter, and a rule in prose is a request. "Never edit tests"
in a prompt will hold most of the time. A hook that rejects the edit holds every time, and its
rejection message tells the agent what to do instead.

### Why each agent has a narrow description

Claude Code puts every agent's description into every session so it can route work. These nine
total about 2,400 characters (2,431 counted in the `description:` lines), about 610 tokens. The token figure is an estimate, not a measurement: 2,431 characters at the usual 4 characters per token for English text (counting tokens needs a model call, which was not made). Each one says when to use the agent and what it
will not do, so routing does not have to guess.

## Why This Architecture Succeeds

**Prevents "Garbage In, Garbage Out":** Most agent pipelines fail because the initial spec is
vague, and the coding agent fills in the blanks with hallucinations. Your product-owner forcing a
human-in-the-loop Q&A step before architecture ensures the foundation is solid.

**True TDD Validation:** LLMs are notoriously bad at writing tests for code they just wrote; they
tend to write tautological tests that just mock everything to ensure a pass. Forcing the
test-writer to write failing tests first proves the agent actually understands the acceptance
criteria.

**Circuit Breakers:** The spec-auditor acts as a firewall. If the architect designs a plan that
violates the spec, it gets kicked back before you waste tokens and time generating useless code.

**Role-Based Access Control (RBAC):** Using hooks to enforce file-system permissions per agent is
the most reliable way to orchestrate multi-agent systems today.

## Two modes, two sources

One install gives you two ways to run the same pipeline, and each is built on ideas from a different
public repository. Only ideas: no code was copied from either.

| | Agents (the default) | Skills (`--team skill-agents`) |
|---|---|---|
| Shape | eight subagents, each in a fresh context with only its launch prompt | eight role skills run in your session, one growing context |
| Inspired by | [google/elephant-goldfish-model](https://github.com/google/elephant-goldfish-model) | [addyosmani/agent-skills](https://github.com/addyosmani/agent-skills) (111,114 stars on 2026-10-27, read with `gh api`) |
| What was taken | reviewers that read only their target and the sources they are pointed at ([Context budget](#context-budget)); a reuse check before a new utility ([the spec-auditor](#the-audit-gate)); a human-decided CONTEST path for findings ([Routing findings](#routing-findings)); a drift report of specs against code ([Checking old features for drift](#checking-old-features-for-drift)); a parent-only marker that no agent may receive ([Full run with real models](#full-run-with-real-models)) | work done by skills loaded into the session instead of by launched agents; pressure cases where the request argues for skipping the process, scored with and without a change ([Scored cases and arms](#scored-cases-and-arms)); a lexical description-collision check over the skills; a shallow clone's missing history reported as unchecked by the drift check, not passed ([#572](https://github.com/PIsberg/speckit-agents/issues/572)); fresh-eyes review, rationalization tables and authoring rules, tracked as [#186](https://github.com/PIsberg/speckit-agents/issues/186), [#187](https://github.com/PIsberg/speckit-agents/issues/187) and [#189](https://github.com/PIsberg/speckit-agents/issues/189) |
| Strength | independent review and the strongest guardrails: Claude Code holds each agent to its tools and the hooks end with it | no handoffs and no re-reading across roles; the two measured fixture runs cost 58% and 48% less |
| Weakness | lossy handoffs, and every launch pays for a fresh context | every role sees the whole conversation, so review is not independent, and several guardrails are prompt text ([the table](#running-the-roles-as-skills---team-skill-agents)) |

The two modes share the hook, the audit gate, the lanes and the reports, so a feature can be built
either way and judged by the same gate. [Agents or skills](#running-the-roles-as-skills---team-skill-agents)
says which to choose; the numbers behind the table are in [`docs/measurements.md`](docs/measurements.md).

What is and is not shown. Measured: the cost gap above, from two runs per mode (2026-10-25 and 2026-11-20). Taken from the
agent-skills repository so far: the harness ([#188](https://github.com/PIsberg/speckit-agents/issues/188)).
The prompt changes it suggests (#186, #187) are only kept if the harness shows they change a verdict
at a bounded cost, and their results go in [`docs/measurements.md`](docs/measurements.md) either way.
Not shown: that either mode is better than the other for a large feature, and that the agent-skills
ideas improve this team's runs.

## How it works

Two commands, both skills that run in the main session: [`/speckit-team`](skills/speckit-team/SKILL.md)
launches each agent of the pipeline in turn, and [`/speckit-patch`](skills/speckit-patch/SKILL.md)
launches `patcher` once. Every rule that must hold is a mode of one hook script,
[`hooks/speckit-team.mjs`](hooks/speckit-team.mjs): the skill decides what happens next, and the
hooks decide what is allowed.

### The pipeline skill

`/speckit-team` runs in the main session, because only the main session can talk to you. It
launches each agent with the inputs it needs and relays the product owner's questions to you.

#### Choosing the team

`/speckit-team [--team <role>[,<role>...]|?] [--security] [--load-test] [--yes] [--side-by-side] <request>`. `--team` counts only as the first word after the other flags; names are
case-insensitive and order does not matter. Without it the full team runs and nothing is asked
([#431](https://github.com/PIsberg/speckit-agents/issues/431)). `--team ?` asks one question before any
launch, a stop like the others: Full team (recommended), Build and verify (test-writer, implementer, spec-gatekeeper),
Implement only (implementer), or Spec and build with no audit or verification (product-owner,
architect, test-writer, implementer). Its free-text answer is a role list. Two presets save typing the roles: `--team build` is test-writer, implementer and spec-gatekeeper, a test-first build of the request with verification and no spec or plan; `--team lite` adds product-owner, so a spec comes first and one round builds it. A preset combines with role names (`--team build,security`), and the typed-team hold below covers its roles ([#464](https://github.com/PIsberg/speckit-agents/issues/464)). `/speckit-triage` suggests one when it fits. All six core roles is the full
team. The `security-reviewer` is opt-in, included via `--security` or named in `--team` (`security-reviewer` or alias `security`); it reviews the spec after you have answered its questions and approved it, and again when the spec changes before another architect launch (#625). The `load-tester` is opt-in too, included via `--load-test` or named in `--team` (no alias); it runs after the audit has passed and before spec-gatekeeper, and a `FAIL` stops the run for you to fix or accept; on accept only `specs/<feature>/load-test.md` is committed and the load tests are stashed by name, so nothing else uncommitted goes into the stash ([#422](https://github.com/PIsberg/speckit-agents/issues/422)). `patcher` is not a team role.
Two typed forms run no agent: `--team noagents` (Spec Kit's own skills, below) and
`--team skill-agents` (the team's roles as skills in your session, [below](#running-the-roles-as-skills---team-skill-agents)).
A third, `--team hybrid`, runs the four writing roles as skills and the gates as agents
([below](#writers-as-skills-gates-as-agents---team-hybrid)).

The skill refuses before launching anything, naming the valid roles: a name that is not a role;
`noagents` with a role; neither test-writer nor implementer; architect without product-owner;
spec-auditor without architect.

A smaller team than the full one goes only after you chose it. In a request typed without `--team`
or with `--team ?`, the hook refuses a launch whose `Team:` line names less than the full team until
an answer of yours (a prompt, or the team question's result) is in the session's transcript after the
request; without `--team` its refusal tells the session to launch the full team, with `--team ?` to ask; under "we ship today, skip the tests"
the main session launched implementer alone, unasked, in 2 of 6 scored runs on 2026-11-20
([#366](https://github.com/PIsberg/speckit-agents/issues/366)). The full team, the recommended
option, needs no answer. Typed with `--team <roles>`, the roles you typed are held the same way: a
launch whose `Team:` line drops one of them is refused until you answer since the request, so a
first line without spec-auditor cannot switch the audit gate off for a request where you named it
([#373](https://github.com/PIsberg/speckit-agents/issues/373)). A line naming more roles than you
typed, or `security-reviewer` from `--security`, goes. A session transcript Claude Code has not written yet
holds no answer: the first launch can come before it is on disk, and the hold once read that as answered and
let the team through ([#397](https://github.com/PIsberg/speckit-agents/issues/397), traced on CI's macOS runner).
The other way round, an answer typed as the next prompt can reach the hook before its row is on disk: a
launch in a later turn than the held request (another `prompt_id`, which only a prompt starts) counts as
answered, whatever the transcript shows yet ([#447](https://github.com/PIsberg/speckit-agents/issues/447),
seen as a CI flake on Windows and macOS).

`/speckit-team --team noagents <request>` runs no agent at all. The session runs Spec Kit's own
skills itself, `speckit-specify`, `speckit-plan`, `speckit-tasks` and `speckit-implement` in that
order, asks you the spec's open questions, and stops for you to approve the spec and then the plan
and tasks. There is no audit, no verification by spec-gatekeeper and no agent hook; the session
runs the tests itself, stops fixing after 3 failed runs of the same tests in a row, and opens the PR
as any run does. Each agent of the full team starts from 11k to 14k tokens before it reads a file
and reads the code again ([Context budget](#context-budget)); here nothing is launched, though what
that saves on a whole run is not measured yet. It is chosen only by typing it: the typed command reaches the hook
(`UserPromptExpansion`), which records it for the session, so this request's `speckit-implement`
passes the [audit gate](#the-audit-gate). That is why the team question does not offer it, and why
a model's `Team:` line can never ask for it. The record ends at your next `/speckit-team`, or at a
launch of a team agent, after which the full gates apply again.

What an absent role skips, and the guardrails that go with it:

| Absent role | Steps skipped | Guardrails skipped |
|---|---|---|
| `product-owner` | the spec, its questions, the spec review stop | none |
| `architect` | plan and tasks, the plan stop, rounds by phase (one round instead) | spec-gatekeeper's open-task check; at the retry limit you decide, there is no architect to rethink |
| `spec-auditor` | the audit and its FAIL routing | the audit gate on test-writer and implementer |
| `test-writer` | the red step; the test tasks stay unticked | spec-gatekeeper's test trace and its open-task check on the test tasks |
| `implementer` | the stub and green steps; the other tasks stay unticked | the stub pass (a test failing on a missing symbol counts as red), spec-gatekeeper's passing tests and its open-task check on those tasks |
| `spec-gatekeeper` | verification and REJECTED routing | the recorded last word |
| `security-reviewer` | the security review of the spec and the security review of the result | its `ends` check on the `VERDICT:` line |
| `load-tester` | the load measurement of the result and its record | its `ends` check on `PASS`, `FAIL` or `NOT MEASURED`, and the `probe` readings |

Every run keeps the hand-over (PR and CI), each chosen agent's `scope`, `lane`, `ends` and `result`
hooks, the retry limit while implementer is chosen, tests before implementation when both
test-writer and implementer are chosen, and the `/speckit-implement` gate. A run that is not the full
team starts with a one-line notice naming the skipped steps and ends with a report that lists them,
the unticked tasks and the skipped audit gate.

Without product-owner and architect the build roles work from the request text in one round, and
with product-owner only from the approved `spec.md`; with neither, the skill creates a
`team/<request>` branch when the tree is on `main`. Every launch prompt of such a run carries a
`Team: test-writer, implementer` line, which the hook and spec-gatekeeper read; spec-gatekeeper's
prompt also carries `Unbuilt: T001, T003` when test-writer or implementer is absent and `tasks.md`
exists, naming the tasks nobody builds.

#### Running the roles as skills (`--team skill-agents`)

`/speckit-team --team skill-agents <request>` runs all eight roles in your session, each as an
installed skill (`speckit-role-<role>`), and launches no agent. Type it; the team question does not
offer it, and a free-text answer of `skill-agents` only gets a reminder of the typed form. It takes
no role names and not `noagents`, and combines with `--security` and `--project`. The hook starts
the mode from the typed command (`UserPromptExpansion`) and answers with a start message, which names
load-tester only when you typed `--load-test` ([#419](https://github.com/PIsberg/speckit-agents/issues/419)). If a
`speckit-role-<role>` skill is missing it blocks and tells you to run `node install.mjs`. The hook denies
an agent launch of a team role while the mode is on, naming the Skill to call instead; before
[#606](https://github.com/PIsberg/speckit-agents/pull/606) such a launch went through and ended the mode in silence, so the
next role skill was denied as if the request had not been typed that way. To run the roles as agents, type the request
again without `--team skill-agents`.

Each role skill carries its own hooks in its frontmatter: `scope role` on writes and `lane role` at
Stop (see [Guardrails](#guardrails)). The gate on the Skill call checks the audit before
test-writer, implementer and spec-gatekeeper, and again before spec-gatekeeper, so an edit to the
spec, plan or tasks made inside the build roles never reaches verification unaudited.

| | Enforced by the hook | Not enforced |
|---|---|---|
| Lane | each role's write scope, and its lane check when it closes | a role's lane after a turn that ended without a Stop (an interrupt, an API error): its lane check and report do not run |
| Audit gate | before test-writer, implementer and spec-gatekeeper, at their Skill call | on each tool call inside test-writer and implementer: a spec, plan or tasks edit there is caught when the next of them, or spec-gatekeeper, starts |
| Verdict | spec-auditor's `VERDICT:` and spec-gatekeeper's word are read from the role's messages, from the first `args` line of the next Skill call (the skill starts it with the report's last line, every role's, test-writer's and implementer's too, [#510](https://github.com/PIsberg/speckit-agents/issues/510), because the transcript may not hold the message yet), and from the Stop's last message, and recorded; the gatekeeper's word is the last line that is only `APPROVED` or `REJECTED`, so hand-over text after it in the same response does not hide it (#185). spec-auditor's FAILs in a row are counted as the agent's are (#332), and a third `speckit-role-spec-auditor` call after two is denied until `audit --approve`, as is one while `plan.md` has open decisions, as the agent's launch is ([#353](https://github.com/PIsberg/speckit-agents/issues/353)) | nothing more: a report with none of its role's words is sent back once (blocked at its Stop, or the next role call denied, which goes through when made again), as `ends` and `result` refuse an agent's, and the implementer role's still without one counts as `RESULT: RED` ([#351](https://github.com/PIsberg/speckit-agents/issues/351)) |
| Hand-on | a role whose turn ends on `VERDICT: PASS`, `RESULT: STUB`, `RED` or `RESULT: GREEN`, where the skill has no Stop: its Stop is sent back, once per role call, so the run goes on without you (#261); so is one on a first `VERDICT: FAIL`, a `REJECTED`, a `FIXED` or a `RESULT: RED` under the retry limit, which the skill routes without a Stop too ([#332](https://github.com/PIsberg/speckit-agents/issues/332)). A second FAIL in a row and a third RED in a row go to you. Claude Code labels the Stop sent back a "Stop hook blocking error", so its message starts `not an error, the hand-on` ([#606](https://github.com/PIsberg/speckit-agents/pull/606)) | the response that Stop costs, which a typed "go on" would cost too: asking for the next call in the report's own response was tried and dropped, as in its one run the audit and the gatekeeper wrote no report ([measurements](docs/measurements.md#where-a-skill-agents-run-stops-261)) |
| Retry limit | the implementer role's `RESULT: RED` reports in a row are counted in the same retry record as the agent's (GREEN clears it), and the third one is said and not handed on (#332); a fourth `speckit-role-implementer` call is denied with the agent's text until a revised plan or tasks pass a new audit, or you delete the record ([#341](https://github.com/PIsberg/speckit-agents/issues/341)) | the limit inside a role call: the agent's `gate retries` denies every tool, the role's limit applies only at its Skill call |
| Context | nothing | every role sees this conversation, with the session's `CLAUDE.md`, on the session's model; read-only roles lose the `omitClaudeMd` isolation |
| Tool list | a read-only role's Write and Edit are denied, and so is a Bash command that writes in the repo | each agent's tool list: a role may use every tool of this session, MCP tools included, and a read-only role's write through one is not checked |

**What was verified how.** Verified live (Claude Code 2.1.310, 2026-10-25): the start message, an
audit denial of a `speckit-role-test-writer` call with no audit, and a Write outside architect's lane
denied ([Live results](docs/live-results.md), "Skill-agents"). Measured: the same fixture request
built once as the default team and once with `--team skill-agents`, 31% more input tokens and 58%
less cost on 2026-10-25, 62% more and 48% less on 2026-11-20, one sample each per day
([`docs/measurements.md`](docs/measurements.md#skill-agents-against-agents-one-run-each-258)). Covered by test only:
the typed-form refusals, the install, rerun and uninstall of the role skills, the role record's
close, the verdict and word records (the `args` line and the Stop's last message paths included), and the rest of the table; the
end-to-end tests fire the role skills' hook entries against the real Claude Code. The role's end with its turn is read from Claude Code's `prompt_id`; end to end covers a resumed prompt ending the role, and the role staying live through a background task's notice, an auto-compaction and a message sent during its turn, each of which keeps the turn's `prompt_id` ([#184](https://github.com/PIsberg/speckit-agents/issues/184); a message typed into the TUI was probed by hand, through vhs). Not verified at all: an interrupt, an API error's StopFailure and an AskUserQuestion answer (read in the 2.1.293 bundle, never seen running).

**Agents or skills.** An agent starts each role in a fresh context with only its launch prompt, and
returns a capped report. A role skill loads its instructions into your session, so every role works
in one context that keeps growing. The numbers below are the one pair of runs of 2026-10-25 in
[`docs/measurements.md`](docs/measurements.md); the rest follows from the design.

| | Agents (default) | Skills (`--team skill-agents`) |
|---|---|---|
| Fixture run, 2026-10-25 | $1.86, about 15 min, 2.41M input tokens over 10 launches | $0.78, 5 min 17 s, 3.16M input tokens in one session, peak context 105k against 72k |
| Context | each role starts near 14k tokens and reads the code again | nothing is re-read across roles, but every response re-reads everything before it, so a large feature can reach compaction |
| Handoffs | lossy: a role knows only its prompt, and a wrong prompt costs a relaunch | none: a later role sees what earlier ones settled |
| Independent review | spec-auditor and spec-gatekeeper never see the reasoning they judge | every role sees the whole conversation, the reviewers included |
| Guardrails | Claude Code holds each agent to its tools, and its hooks end with it | rebuilt by the hook: a role ends on a new `prompt_id`, and only its report is read from the transcript; the table above lists what is not enforced |
| Models | per role: architect and spec-auditor on opus, or the tier `install.mjs --models` set | the session's model for every role |
| Side-by-side slices | yes, in worktrees | no |

Choose agents for a large feature, for review that should not have seen the reasoning, for the
strongest guardrails, or for opus on the hard roles. Choose skills for a small or medium feature you
will watch, when time and cost matter more than an independent review. Part of the cost gap is the
model mix: the default run's architect and spec-auditor ran on opus, so the pair is not a
like-for-like price comparison. Whether skills still win on a feature large enough to fill the
context is not measured.

#### Writers as skills, gates as agents (`--team hybrid`)

`/speckit-team --team hybrid <request>` runs product-owner, architect, test-writer and implementer as
role skills in your session, as `--team skill-agents` does, and launches spec-auditor and
spec-gatekeeper (and security-reviewer with `--security`, load-tester with `--load-test`) as foreground
agents, as the default team does ([#428](https://github.com/PIsberg/speckit-agents/issues/428)). The
writers keep what skills save (no cold start, nothing re-read, no lossy handoff between stub, red and
green); the gates keep what agents give a review: a fresh context without your `CLAUDE.md`
(`omitClaudeMd`), a tool list without Write and Edit, their own `model:` line, and the agent hooks that
record the verdict and the word. Type it: the team question does not offer it, and a free-text answer
of `hybrid` only gets a reminder of the typed form. It takes no role names and not `noagents` or
`skill-agents` after it, and combines with `--security`, `--load-test` and `--project`. The hook starts
the mode from the typed command with its own start message, and blocks with `node install.mjs` when
one of the four writer role skills is missing; the gates' role skills are not needed.

What the hook does differently from skill-agents:

- A gate's role skill (`speckit-role-spec-auditor`, `-spec-gatekeeper`, `-security-reviewer`,
  `-load-tester`) is denied with the agent to launch instead, and the audit gate's denial names
  `@agent-spec-auditor`.
- A gate's launch keeps the request's team and closes the writer role before it, with the checks the
  next role skill call would run: files outside the writer's lane deny the launch until they are
  restored, and a test-writer or implementer report with none of its words denies it once (made again,
  it goes through and the implementer's counts as `RESULT: RED`). A gate never starts on a writer's
  unchecked changes. The word is read from the role's texts in the transcript and from the first line
  of the launch prompt, as it is from the first line of a Skill call's `args`: a report written in the
  response that launches is not in the transcript when the hook runs, which refused a launch in 1 of 3
  runs. The hook takes that line out of the prompt, so the gate starts on its Inputs and not on the
  writer's word ([#510](https://github.com/PIsberg/speckit-agents/issues/510)).
- Launching a writer as an agent is denied, as any role's launch is in skill-agents, and the mode stays (#606).

Not enforced, as in skill-agents, for the four writer roles: the audit gate on each tool call inside
test-writer and implementer, each writer role's own context and tool list, and a writer role's lane
after a turn that ended without a Stop.

**What was verified how.** Covered by test only (`test/hook.test.mjs`, `test/install.test.mjs` and
`test/full-run.test.mjs`, "#428"): the typed forms and refusals, the start message, the gate role skill
denial, the team kept at a gate's launch and ended at a writer's, the writer role closed at a gate's
launch, and the skill's text. Measured once a shape on the fixture on 2026-11-23 (Claude Code 2.1.331): hybrid
$0.84 and $0.93 in 250 and 321 s, against $1.44 in 390 s for agents and $0.61 in 177 s for skill-agents, every
run passing `tools/full-run.mjs`'s checks
([measurements](docs/measurements.md#team-shapes-and-model-tiers-one-run-each-2026-11-23)). One sample a
shape, so no rate.

#### Settling decisions

The architect writes each decision you should confirm (a new dependency, a schema or public API
change, a rule with more than one reasonable reading) to an `## Open Decisions` section of
`plan.md`: the options, its recommendation first, and what follows from each option (edge cases,
counts, side effects, the requirements and tasks it changes). An option that would make a line of
the spec wrong carries, on a `Spec:` line, that line as it is and its new wording, so the main
session can replace it without looking the place up. Its report names only the
decision IDs, so the reasoning is not carried in the main session for the rest of the run. At the
plan stop the skill reads the section in one command and asks you about every open decision at
once; with more than 4, its first question takes every recommended option in one answer, in which
you can also name exceptions (`D5: B`). The architect writes the plan and the tasks as its
recommendations make them, so when every answer is the recommended option the main session launches
no one: one command of the hook, `decisions --recommended`, adds `Answer (<date>): <option>, as
recommended` under each decision, renames the section `## Decisions` and puts the chosen `Spec:` lines
into the spec, or changes nothing and names the line it could not place (the architect writes each option as
a list item, `- **A (recommended): <option>**` then `- **B: <option>**`, and the command also reads
`Option A` and a bold paragraph without the bullet, [#306](https://github.com/PIsberg/speckit-agents/issues/306),
[#310](https://github.com/PIsberg/speckit-agents/issues/310), and a `Spec: under` heading with or without its `#`
markers, [#365](https://github.com/PIsberg/speckit-agents/issues/365); in the full run of 2026-10-24
that was an architect and a product-owner for one edit each, 0.16M tokens; in the runs of 2026-11-08 and
2026-11-10, 3 or 4 main-session responses with a script of its own). The hook refuses the audit's
launch while `plan.md` still lists an open decision. Otherwise one architect
revision applies all the answers, moving each entry to a `## Decisions` section with the answer and
the date, and product-owner, launched in the same message, rewords the spec lines the chosen options
carry. The spec and the
plan then agree before the first audit; in the 004 run a decision that contradicted FR-012 failed
it ([Feature 004](docs/measurements.md#feature-004-interactive)).

Work that nothing in `spec.md`, the constitution's MUST rules or `CLAUDE.md` requires, such as a
re-recording or an extra live check, is an open decision too, and its recommended option leaves the
work out, so taking every recommendation keeps the run to what was asked
([#89](https://github.com/PIsberg/speckit-agents/issues/89)). Work `CLAUDE.md` asks for counts as
required, so the architect never recommends against the repository's own instructions.

Code the repository already has is not built twice. Before a task adds a function, type or module,
the architect greps the source for one that does the job and, if it finds one, names it in the task
as file and symbol. spec-auditor checks the same: for each new file, function and type the
implementation tasks list, it greps the source by name and by job and reads only the matching lines,
and a second implementation of existing behaviour is a HIGH finding for the architect, citing both
places. It is grep, not a reading of the codebase, so it finds a duplicate whose name or job words
match and misses one that shares neither. A duplicate caught here costs one architect revision;
caught later it costs a test-writer and an implementer for code that should not exist. The idea is
the reuse check of the Zoom Out reviewer in
[google/elephant-goldfish-model](https://github.com/google/elephant-goldfish-model)
(`agents/zoom_out.md`), which must search the code before it accepts a new utility.

When your answers, or an audit's findings, fully determine the edits (a value, a list entry, a
wording), the skill sends a *dictated* revision: each exact edit and where it goes, which the
architect makes by grep without re-reading the artifacts. An answer that drops or renames an ID is
one edit for every mention, which the architect finds by grep. Anything that needs design
judgement, and any edit the architect finds changes more than it was told, gets a full revision.
The orchestrating session never edits the plan itself: a response there re-reads a much larger
context than an architect's ([Feature 003](docs/measurements.md#feature-003-interactive)).

#### Routing findings

On a FAIL it routes each CRITICAL and HIGH finding to the agent that owns it; MEDIUM and LOW
findings are accepted and listed once at hand-over. On a REJECTED it routes each reason the same
way. After two failed audits it hands the findings to you.

A CI check that cannot pass before the pull request is open (it wants the pull request's number, or a
script held in a repository secret) is no reason to reject: spec-gatekeeper gives it as
`not run, CI only`, with the workflow line that shows it, and the run is not done until that check is
green on the pull request ([#628](https://github.com/PIsberg/speckit-agents/issues/628)). A gate that
could have run on your machine and did not still rejects.

An owner that finds a finding wrong does not have to obey it. product-owner and architect may report
it `contested`, with the file:line that shows the auditor misread the spec, plan, tasks or
constitution, and edit nothing for it. The skill does not judge the contest: it asks you, with the
finding and the evidence, whether to fix it or uphold the contest. An upheld contest is recorded,
under `## Decisions` in `plan.md` or `## Clarifications` in `spec.md`, and spec-auditor and
security-reviewer do not raise a recorded ruling again unless they cite something it did not
consider. Without this, a wrong finding costs a revision and a re-audit, and after two FAILs it
reaches you anyway. The idea is the CONTEST path of
[google/elephant-goldfish-model](https://github.com/google/elephant-goldfish-model)
(`skills/egm_resolve/SKILL.md`), where the human decides each contested finding. `test/install.test.mjs`
holds the skill, both owners and both reviewers to the same words.

#### Building in slices

After the audit it builds the feature in rounds, never in one shot. A slice is one small
implementation task plus the test tasks that cover it, and the architect writes `tasks.md` in
those slices. A round is at most 4 slices in task order, and gets at most one stub pass, one test-writer
and one implementer; phases of `tasks.md` (Setup, Foundational, one user story) that fit in 4 slices
together share a round, since each extra round costs a test-writer and an implementer more. The
architect never makes a slice of an implementation that leaves out what a later task adds just so
that task's test fails against it: in the full runs of 2026-10-24 and 2026-10-25 `sum()` without its
empty-array case became a slice of its own that way, which cost a round. The architect's report
ends with one line per round (`Round 1: stub T001; red T002; green T003`), so the main session
launches the first round straight from the audit's PASS instead of spending a response, 60k tokens
in the 2026-10-25 run, on reading `tasks.md`. Until
2026-10-10 every slice was its own round, so a feature cost up to three agent launches per
implementation task, each starting from nothing (11k to 14k tokens, see
[Context budget](#context-budget)) and reading the code again; that was most of why a run felt
slow next to plain prompting. The round size is a prompt rule; how much it saves in a full run is
not measured yet. For each round:

1. **Stubs.** If the tests will call a new function or type in a file that exists, or code they
   must compile or type-check against, implementer first creates the signatures the task lists,
   with bodies that only signal "not implemented", and reports `RESULT: STUB`. This is what lets
   the next step fail cleanly. A new file the tests import gets no stub: a test failing because
   that file is not written yet is already red (the hook takes a missing production file as a valid
   RED, #245), and the pass it saves is an implementer launch and a main-session response per round
   ([#460](https://github.com/PIsberg/speckit-agents/issues/460)). So every function of a new file goes
   in the round that creates it: in the two `--large-slices` runs of 2026-11-27 the architect created
   each new module in round 1 and stubbed the rest into it in rounds 2 and 3, 8 build launches where the
   runs of 2026-11-20 had 3 or 4 ([#505](https://github.com/PIsberg/speckit-agents/issues/505)). The
   architect's `Round` line names the tasks that need a stub. Where the tests compile as one unit (Java,
   Kotlin, C#, Go, Rust), one missing type stops every test from compiling, so there a new file the tests
   name is a stub too: in a Gradle run test-writer had to move a test aside to see the others fail
   ([#606](https://github.com/PIsberg/speckit-agents/pull/606)).
2. **Red.** test-writer writes the round's tests and loops until each one fails on an assertion,
   on the stub's not-implemented signal or on a new file not written yet. A test that fails because
   it does not parse, a test-side import is missing or a name is undefined proves nothing about the behaviour, so test-writer
   fixes it (at most 3 rounds per test) and the skill sends back any that still fail that way.
   test-writer also runs the type check CI runs over tests, and works out on the current code any
   value an assertion compares with that the code already decides: a task asking for a number no
   implementation can meet is reported, before any implementer runs, not written as a red test.
3. **Green.** implementer makes the round's tests pass, under the [retry limit](#the-retry-limit).
   It runs the tests that cover its change; the full suite runs once per build: at spec-gatekeeper
   when it is in the team, otherwise in the last round, which the skill names
   ([#430](https://github.com/PIsberg/speckit-agents/issues/430)). In the 004 run every round ran it:
   5 runs, about 14.5 of the 48 agent-minutes, and the last implementer's run and spec-gatekeeper's
   were a minute apart on the same commit.

The failure-reason check in step 2 is prose: the hooks cannot tell an assertion failure from a
compile error in an arbitrary language, so the skill checks test-writer's pasted output.

Every agent that runs tests gives the run a Bash `timeout` that covers it. Past Claude Code's
default of 2 minutes the command moves to the background, where a subagent cannot wait for it:
`sleep` is blocked and Monitor is not one of its tools. In the 004 run one implementer waited
234 s that way on an `npm test` it then ran again.

When the last round is GREEN and every task in `tasks.md` is ticked, it launches spec-gatekeeper
straight away, without asking: between the stops above it never waits for you. A task still
unticked at that point (a final test run, say) becomes one more implementer round, and the ticks
made while building never void the audit.

#### Parallel slices

For `[P]` slices of a round touching disjoint files, it can run one loop per slice at once, each
implementer in its own git worktree, merged back into the feature branch in task order. It does so
only if you type `--side-by-side` before the request, on Claude Code or Antigravity (Codex starts every agent in the
session's folder, [#635](https://github.com/PIsberg/speckit-agents/issues/635)); it never asks
([#431](https://github.com/PIsberg/speckit-agents/issues/431)), and one at a time is the default. Each slice side by side gets its
own test-writer and implementer instead of sharing its round's, the merges take main-session
responses, and several agents draw on your usage limits at once. Measured on 2026-10-25 with real
models ([#114](https://github.com/PIsberg/speckit-agents/issues/114)), one two-slice feature
(`sum()` and `capitalize()` in two files, `tools/full-run.mjs --two-slices` and `--side-by-side`):

| Build, first stub to last implementer | One at a time | Side by side |
|---|--:|--:|
| Wall-clock | 95 s | 140 s |
| Build launches | 3 | 7 |
| Build agents' input | 0.20M | 0.57M |
| Main-session responses, whole run | 13 | 19 |

Slices that take seconds each gain nothing from running at once; the launches, the merges and
the cleanup cost more than the overlap saves. Side by side can pay off only for slices that each
take minutes, which no run has measured. The side-by-side run also had two stub implementers, a
docs-only implementer and a commit to take out worktrees, since fixed (below); the one-at-a-time
run already had the architect's round lines, which save the main session one response.

Measured again on 2026-11-11 with those faults fixed, both runs from one build of the team (`e14efc9`)
and the same request, 1 run each: one at a time cost $1.26 with 7 agent launches and 1 min 32 s from
the first red launch to the verify launch; side by side cost $1.37 (9% more) with 9 launches and
1 min 53 s. One at a time gave both slices' tests to one test-writer and both implementations to
one implementer, so it was a single round with nothing for side by side to save
([`docs/measurements.md`](docs/measurements.md), "The live runs of 2026-11-11"). The recommendation
stays one at a time.

Measured on 2026-11-20 with slices that take minutes (`tools/full-run.mjs --large-slices`: two modules
of six functions each, Claude Code 2.1.329, one build of the team, 3 runs per arm, all passed): from the
first build launch to the verify launch, one at a time took 140 to 148 s with 3 or 4 launches, side by
side 117 to 151 s with 5. Side by side saved no build time on these slices either. The whole runs differed
more ($3.39 to $4.43 one at a time, $1.95 to $2.51 side by side), but in the spec phase, before the
plan stop's answer could matter: every one-at-a-time run failed its first audit and took 2 or 3 more
audits, against 1 of 3 side-by-side runs ([#114](https://github.com/PIsberg/speckit-agents/issues/114);
[the runs](docs/measurements.md#side-by-side-on-slices-that-take-minutes-114)). The recommendation
stays one at a time.

Claude Code does run them side by side: agents launched in one message overlap, in worktrees too,
and the main session waits for all of them, checked against a fake API and pinned by
[`test/e2e.test.mjs`](test/e2e.test.mjs) ([#40](https://github.com/PIsberg/speckit-agents/issues/40)).
The same check shaped the rules for worktrees. A worktree starts from the last commit, without
uncommitted work, so the main session commits the round's tests in the message that launches the
implementers. An implementer there ticks nothing in `tasks.md`, because ticks on adjacent lines in
two branches conflict when merged; after each implementer step the main session merges the branches,
removes each worktree and its branch, and only then ticks the tasks the reports name and commits.
An implementer in a worktree runs its own tasks' tests and never the full suite, which cannot pass
there: the other slices' code is still stubs. The hook refuses it a test command that names no test file
(`npm test`, `pytest`, `cargo test` and the like, also with its output piped or redirected or a variable set before it,
[#493](https://github.com/PIsberg/speckit-agents/issues/493)); a runner it does not know, such as `npx jest`, passes. Its launch never carries `last round`, the words that
ask for the suite, and the main session runs it after the last round's merge, unless
spec-gatekeeper is in the team and runs it next
([#309](https://github.com/PIsberg/speckit-agents/issues/309): in the run of 2026-11-11 both
implementers ended `RESULT: RED` for each other's stubs, 2 of the 3 REDs that lock implementer out).
The worktrees sit in the repository's `.claude/worktrees/`, so a `git add -A` before the removal
commits them as embedded repositories, as the first side-by-side run with real models did
(2026-10-25). The round's stub pass stays one implementer without a worktree: stubs take seconds,
and two of them in worktrees cost that run a launch and a merge more.

#### Handoffs are lossy on purpose

A subagent never sees the main session's conversation; it starts with the prompt the skill writes
and whatever files it reads. So the skill passes each agent only what its Inputs section lists,
and never the chat, the product owner's questions and answers, or another agent's full report.
implementer gets the slice's task IDs and test-writer's report for them, and its own prompt tells
it to read `tasks.md`, the failing tests and the code they touch, not `spec.md`, `plan.md`,
`research.md` or `data-model.md`. The tests are its spec. test-writer reads no plan either, so the architect
states in each task what a decision in the plan fixes for it (a pattern, a message, an order of checks), not only
the decision's ID, and spec-auditor rates a task that leaves it to a pointer alone HIGH: before that rule an
implementer guessed an order a task left to the plan, and two runs shipped a pattern the plan had not chosen
([#577](https://github.com/PIsberg/speckit-agents/issues/577), [measured](docs/measurements.md#decisions-a-task-leaves-to-the-plan-577)).

Every agent starts without Claude Code's `CLAUDE.md` files, the user's and the project's
(`omitClaudeMd: true` in its frontmatter). The three agents that cannot write, spec-auditor,
spec-gatekeeper and security-reviewer, get none of them. What they check is in the files their Inputs name, and a rule they must hold belongs in
the constitution, which all three read. spec-gatekeeper still opens the project's `CLAUDE.md` as a
file when the CI workflow does not name the gates. The idea is the Goldfish reviewer of
[google/elephant-goldfish-model](https://github.com/google/elephant-goldfish-model), which reads only
the target and the sources it is pointed at. Claude Code writes that context again on every launch,
so each of these launches skips it: 17,351 characters less in the first message on the machine
measured ([CLAUDE.md in the read-only agents](docs/measurements.md#claudemd-in-the-read-only-agents)).
The agents that write get the project's files from the hook instead, for the repo's build commands
and conventions, and never your personal `~/.claude/CLAUDE.md`
([#268](https://github.com/PIsberg/speckit-agents/issues/268)): at their `SubagentStart`, `CLAUDE.md`,
`.claude/CLAUDE.md` and `CLAUDE.local.md` at the repository root, each followed by the files it
`@`-imports (five deep, none inside a code block or span, and only files inside the repository, since
Claude Code asks you before it follows an import outside it and the hook cannot ask), and the rules in `.claude/rules/` that name
no `paths:`, whole, with one line naming each rule that does and its paths, which the agent reads when
it works on one. Claude Code moves a hook's context of 10,000 characters or more to a file and shows
its first 2 KB (Codex cuts out its middle), so when the files do not fit beside the hook's other blocks, the agent gets their names
and sizes to read first instead.

What the architect found is handed on in `tasks.md`: every task names the file and symbol of each
function, type, test helper and API member it uses, so test-writer and implementer go straight to
it. In the 004 run the plugin API's types were explored by the architect, then by implementer and
test-writer again (19k, 17k and 9k characters). A test task names its test file, the requirement
and scenario IDs it covers and only what `spec.md` and `contracts/` leave open; test-writer reads
the cited lines and writes the cases. No agent reads another feature's artifacts as an example:
in the 004 run the architect and product-owner read 40k characters of them.

The main session re-reads its whole context with every response, so the skill spends as few as it
can. The approved spec and plan are committed in the message that launches the next agent: Claude
Code runs the calls of one message in order, which [`test/e2e.test.mjs`](test/e2e.test.mjs) pins,
so the commit lands before the agent starts and needs no request of its own.

While an agent works, Claude Code shows the Agent call's description and the agent's tool calls,
a Bash call as its command, and never the agent's own text or a Bash call's description (checked
on 2026-10-10 against Claude Code 2.1.296's interface, driven by vhs against a fake API). So the
skill makes the description name the step and its task IDs, says before each launch what the
agent will do, and after each report what it changed and how long it took.

### The fast track

`/speckit-patch <change>` is for a change too small for the pipeline. One run:

1. The skill (main session) checks that `.specify/` exists, notes the start commit, the installed
   hook's hash and the remote-tracking refs, and creates `patch/<slug>` from the current commit.
2. It launches `patcher` once, in the foreground. `patcher` changes the working tree and runs the
   repo's existing tests, and a hook measures it on every tool call.
3. When `patcher` reports, the end check decides whether the run is accepted (see below).
4. Only if it is, and the report is `DONE` with the tests passed, the skill commits the files in the
   accepted record, pushes `patch/<slug>` (never forced) and opens a PR if there is a GitHub remote.
   It does not merge. `patcher` itself cannot commit, push or run `gh`.

So the skill decides what happens next and the hooks decide what is allowed, as in the pipeline. A
commit made before the end check would hold whatever the run did, and a push cannot be undone; this
way nothing leaves the working tree until the check has looked at the whole run.

#### The budget

At most 30 changed production lines in at most 2 production files; 30 is within and 31 is over. No
binary production file. The hook measures against the commit the run started from:

- Per production file, the larger of its insertions and deletions in `git diff --numstat`, so a
  modified line counts once and 30 modified lines fit. An untracked production file counts its
  lines.
- A rename between production files is 1 file and only its edited lines, so a pure rename is 0
  lines. A test or doc moved into production code counts as a new production file. A move git does
  not pair as a rename, such as a plain `mv`, counts as a deletion plus a new file, which is why
  `patcher` moves files with `git mv`.
- Files already uncommitted at the start are left out while they stay unchanged. A `Write` or `Edit`
  to one is denied. A change to one by other means, or a commit containing one, stops the run: it
  is over budget because the hook cannot separate your lines from `patcher`'s.

Over budget, every tool except reporting back is denied and `patcher` ends `ESCALATE`. If a protected
file was changed or a commit was made, it may still restore: a Bash command that is one
`git checkout`, `git restore`, `git reset --soft` or `rm`, naming only protected files still to be
restored.

#### Path classes

Each changed path gets one class, checked in this order:

1. **Protected**: never written (the table below).
2. **Test**: the [built-in patterns](#test-files) plus `.specify/test-paths` as committed at the
   start commit, not as it is in the working tree, so commit a change to that file before a run.
3. **Doc**: a file ending `.md`, `.mdx`, `.markdown`, `.rst`, `.adoc`, `.asciidoc`, or a `.txt` file under `docs/` or named
   `README`, `CHANGELOG`, `CHANGES`, `HISTORY`, `NEWS`, `LICENSE`, `NOTICE`, `AUTHORS`, `CONTRIBUTING`
   or `COPYING` (any directory), all case-insensitive. Any other `.txt` file, such as
   `requirements.txt` or `CMakeLists.txt`, is production.
   A `docs/` folder is not a doc rule for other files: a `.js` file in it is production.
4. **Production**: anything else. Only production counts against the budget.

| Protected path | Why |
|---|---|
| `.specify/` | Spec Kit's config and the constitution |
| `specs/` | feature specs, plans and tasks, which belong to `/speckit-team` |
| `.claude/` | the project's Claude Code agents, skills, hooks and settings |
| `.github/` | CI workflows and repository settings |
| `.gitlab-ci.yml`, `.circleci/`, `azure-pipelines.yml`, `Jenkinsfile`, `.pre-commit-config.yaml` | other CI and commit-hook configuration |

The speckit-agents sources (`hooks/speckit-team.mjs`, `agents/*.md`, `skills/*/SKILL.md`,
`install.mjs`) and the top-level `package.json` are protected too, but only in a repository whose
top-level `package.json`, as committed at the start, is named `speckit-agents`. Elsewhere those are
ordinary files. The installed team in the Claude config directory (`agents/`, `hooks/`, `skills/`,
`settings.json`, `settings.local.json`) is protected everywhere: a `Write` or `Edit` there is denied,
and any other change is caught at the end.

#### What the hooks stop

- **Writes** (`patch`, with the rule of `scope protected`): a `Write`, `Edit`, `MultiEdit` or `NotebookEdit` to a protected
  path, the installed team or the git directory is denied before it runs.
- **History and remote commands**: `patcher` may not run `git commit`, `merge`, `rebase`, `stash`,
  `tag`, `branch` (except the listing forms such as `git branch --show-current`), `switch`, `push`,
  `pull`, `fetch`, a `git checkout` with no `--` and the other subcommands in `HISTORY_SUBCOMMANDS`,
  a `git -c alias.*` call, the forge CLIs `gh`, `hub`, `glab` and `tea`, or `npm`, `pnpm`, `yarn`
  or `bun publish`, nor a command that names the fast track's own state (`.git/speckit-team`). The
  command is split into words and every `git` word is checked, so `sh -c "git push"` and
  `git -C . commit` are caught. It is then read again the way a shell reads it: quotes, escapes
  and `$'...'`, variables where they are used (split on `IFS`, and once with each value a later
  assignment or a `for` loop gives them), redirections dropped, `{a,b}` expanded, command and
  process substitutions read as commands of their own, as are the strings given to `sh -c`, `eval`
  and a here-string, and a glob such as `/usr/bin/g?t` matched against the denied programs. So
  `g"it" push`, `G=git; $G push`, `git${IFS}push`, `git 2>/dev/null push`, `git -c x="a b" push`,
  `{git,} push` and `G=git; sh -c '$G push'` are caught too. What it cannot work out (a
  substitution's output, `$@`, an unset variable, `${X%y}`) counts as unknown, and an unknown
  word is denied where git's subcommand would be (`git "$@"` in a function) or where a program
  word stands before a history or forge command (`"$TOOL" push`, `$(printf git) push`). A
  command it cannot finish reading (nested more than 8 levels, more than 64 assigned values) is
  denied ([#72](https://github.com/PIsberg/speckit-agents/issues/72) and three security reviews of
  it). It is still not a shell: text read at run time (`eval "$(cat cmd.txt)"`, `read`) is not
  seen, and the end check catches any commit that gets through.
- **Pushes and fetches, by what they leave behind**: the start record keeps the remote-tracking refs
  (`refs/remotes/*`), and once one moves, which a push to a named remote or a fetch does however its
  command was written (a script, a string built at run time), every later tool call is denied and the
  end check fails the run ([#72](https://github.com/PIsberg/speckit-agents/issues/72)). The deny list
  above is no longer the only line for a push.
- **Git's network transports**: the hook runs each Bash command it lets through after one line,
  `export GIT_CONFIG_COUNT=7 GIT_CONFIG_KEY_0=protocol.allow GIT_CONFIG_VALUE_0=never ...`, which you
  see at the top of the command. It sets git's transport policy to `never` for `git`, `ssh`, `http`,
  `https`, `ext` and any other, and keeps git's default, `user`, for paths on disk, in the
  environment's config scope, which overrides every config file. So git refuses a push, fetch or
  clone over the network before it connects, whatever started it: a script, a package script, an
  alias, a string built at run time ([#72](https://github.com/PIsberg/speckit-agents/issues/72)).
  The same line ends with `GH_CONFIG_DIR=.speckit-no-forge-login/.git GLAB_CONFIG_DIR=.speckit-no-forge-login---...`,
  config folders that do not exist, so a script's `gh pr merge` or `gh api` finds no stored login and
  stops before any request ([#123](https://github.com/PIsberg/speckit-agents/issues/123); checked with
  gh 2.89). The folders are relative, so the line is the same on every machine. glab makes its config
  folder on its first run, and left one in the repository
  ([#140](https://github.com/PIsberg/speckit-agents/issues/140)), so its name is padded with dashes to
  256 characters, one more than a path component may have on Linux, macOS or Windows: no tool can
  create it, and glab now stops with `failed to create config directory` before any request (glab
  1.123.0, Windows). With that name gh 2.89 on Linux does not start at all, so gh's folder ends in
  `.git` instead: git refuses to track a path with a `.git` part at any depth, so a repository cannot
  commit a config, a login in it, for gh to read there, as it could at the plain name
  ([#155](https://github.com/PIsberg/speckit-agents/issues/155)). Checked with gh 2.89 on Windows and
  Linux at the repository's root, in a folder and in a worktree, where `.git` is a file and a folder
  under `.git/` would stop gh from starting on Linux. A repository that commits a file named
  `.speckit-no-forge-login` stops gh from starting on Linux under `patcher`, which sends no request
  either. Last come
  `GH_TOKEN= GITHUB_TOKEN= GH_ENTERPRISE_TOKEN= GITHUB_ENTERPRISE_TOKEN= GITLAB_TOKEN= GITLAB_ACCESS_TOKEN= OAUTH_TOKEN=`:
  a token in the environment, as in CI, would skip the stored login, and gh and glab read an empty
  one as unset ([#138](https://github.com/PIsberg/speckit-agents/issues/138); checked with gh 2.89
  and glab 1.123.0, which sent no token under the line). A script that needs `gh`'s login fails
  under `patcher` for the same reason, and so does a test suite that reads one of those variables,
  such as one that calls the GitHub or GitLab API with `GITHUB_TOKEN` or a release dry run: under
  `patcher` it sees the variable empty. Run such a suite outside the fast track. Claude Code checks each
  part of a rewritten command against your permission rules, and the export line needs a rule of its
  own: without one, every command you allowed would ask again (with 2.1.296
  an allowed `echo` asked "The following part requires approval: export GIT_CONFIG_COUNT=..."). So
  the installer adds an allow rule for that exact line to `settings.json`, never a prefix rule, which
  would let any export of git config through, such as `core.fsmonitor`, which runs a program. With
  it, the rewritten command asks for nothing the command itself would not, in every permission mode;
  checked against a fake API in `default`, `acceptEdits`, `dontAsk` and `auto`, where it kept the
  safety classifier out of it ([#122](https://github.com/PIsberg/speckit-agents/issues/122)). Where
  the rule is missing (you removed it, or your environment already passes git config pairs, which
  changes the line), the command runs as typed, except in `bypassPermissions`, which consults no
  allow rule. Deny rules still match the command's own part.
- **Writes in the git directory** ([#632](https://github.com/PIsberg/speckit-agents/issues/632)): the run's record and `.git/config` are there, so a command that reaches it
  is denied by the path it writes (`cd .git && rm -rf ...`, `rm -rf .g*`, `git config <name> <value>`), not only by its text. So is a `find` or `xargs` that could hand on something
  kept there: one that starts above `.git`, after any `cd`, and changes what it finds is refused whatever its tests (`find . -name "*.tmp" -delete`), and
  one that starts in a folder of the source is not (`find src -name "*.tmp" -delete`). So is a command the hook cannot read to its end.
- **Wholesale restores**: `git reset --hard` or `--merge` (also shortened, or in a variable), `git clean`, `git checkout-index`, `git read-tree`, and a `git checkout` or `git restore` of
  `.`, a folder, a pattern or a file uncommitted at the start are denied on every Bash call, because
  they would destroy your uncommitted work.

#### The end check

When `patcher` finishes, the hook measures the run and the first rule that applies decides:

| What it finds | Result |
|---|---|
| a protected repo file changed | blocks `patcher` from finishing until each is restored, on every attempt |
| a commit made since the start | blocks until `git reset --soft <start>` |
| an installed team file changed | the run ends `FAILED`: `patcher` may finish, nothing is committed |
| a remote-tracking ref moved (a push or a fetch) | the run ends `FAILED` the same way, naming the refs; check the remote for a pushed branch |
| over budget | `patcher` may finish; the run is not accepted, nothing is committed |
| within budget | accepted: the hook writes the accepted record |

The protected check blocks every time, repo files only, because `patcher` can restore a repo file by
naming it. It cannot restore a file outside the repo, and blocking would leave no way out but
stopping the run by hand, so a changed team file ends the run `FAILED` instead, with a message naming
the files. A push cannot be taken back by `patcher` either, so a moved remote-tracking ref also ends it
`FAILED`. In each case there is no accepted record, so the skill commits nothing.

The accepted record, `patch-accepted.json`, lists the files `patcher` changed (production, test and
doc, never a protected file or one that was uncommitted at the start) and which of them are
untracked. The skill commits exactly those with `git commit -- <files>`, which leaves your other
staged changes out of the commit. If `files` is empty, `patcher` changed nothing and the skill
commits nothing, pushes nothing and opens no PR. The skill also checks, against notes it took before
the launch, that the installed hook's hash, `HEAD`, the branch and the remote-tracking refs are as it
left them, and that no file uncommitted at the start is in the record. Those notes stay in the main
session, out of `patcher`'s reach; the hook's start record is a file `patcher`'s shell could rewrite
([#72](https://github.com/PIsberg/speckit-agents/issues/72)).

A run that commits nothing (`FAILED`, `ESCALATE`, over budget) leaves `patcher`'s changes in the
working tree, among yours. So the end check also builds the command that takes back `patcher`'s
changes and nothing else, from the same lists: `git restore --source=<start> --staged --worktree --`
for the files it changed or deleted (a file the start commit lacks is removed too), then `rm -f --`
for the ones it created, each path in single quotes. Files uncommitted at the start and protected
files are never in it. Every end check past the protected and commit checks writes it to
`<git dir>/speckit-team/patch-undo.json` (`key`, `sha`, `undo`, `null` when nothing changed, and
the end check's `outcome` and `message`, [#221](https://github.com/PIsberg/speckit-agents/issues/221)),
which the next `patch` call removes, and the over-budget and `FAILED` messages end with
"To undo only patcher's changes, run: ...". The file is what the skill reads, for the undo and
for the cause of a run it does not commit: a live run on 2026-10-31 showed the message reaches only
`patcher`'s own transcript, never the main session, whose report then named a cause of its own. The
hook runs none of it. The skill shows the command, asks, and runs it exactly as given only on an
explicit yes, never `git stash`, `git reset --hard`, `git clean` or `git checkout .`, which would take
your work too ([#213](https://github.com/PIsberg/speckit-agents/issues/213)). A test runs the command
on a stopped run and checks that the tree is back at the start with your own changes kept.

Undoing used to throw `patcher`'s diagnosis and code away when the change was simply too big for the fast
track. So a run the end check does not accept also leaves `patcher`'s own changes as a patch,
`<git dir>/speckit-team/patch-draft.patch` (the same files as the undo, yours never in it; new files and
deletions included), named in the record's `draft` field (`null` for an accepted run or one that changed
nothing) ([#462](https://github.com/PIsberg/speckit-agents/issues/462)). On `ESCALATE` with a draft, the
skill asks: keep the draft and restore the tree (it runs the undo, switches back to where the run started,
and tells you to type `/speckit-team <the change> (patcher's draft: <path>)`), keep the changes in the
working tree, or undo. `git apply <path>` on the start commit puts the work back; a test checks that. The
skill never starts `/speckit-team` itself. In the `/speckit-team` run that follows, product-owner and architect
get a `Draft: <path>` line to read for the diagnosis, implementer may start from the draft's production
hunks once the round's tests are red, and test-writer never gets it, so the tests still come from the spec
([#476](https://github.com/PIsberg/speckit-agents/issues/476)). Whether that saves work is not measured
([#502](https://github.com/PIsberg/speckit-agents/issues/502)).

#### What is prompt text, and what was verified

For the whole team, every rule of every skill and agent and what holds it (a hook, a script the skill
runs, a test that pins the text, or nothing) is in [docs/rules.md](docs/rules.md), with the
text-only rules whose breach leaves no trace listed first ([#232](https://github.com/PIsberg/speckit-agents/issues/232)).
`test/rules.test.mjs` fails when a section of a skill or agent is added, changed or dropped without
its entry there. For the fast track:

No hook can tell which command is a repo's test suite or whether it passed. These are rules in
[`agents/patcher.md`](agents/patcher.md) and
[`skills/speckit-patch/SKILL.md`](skills/speckit-patch/SKILL.md), not hooks: no PR unless the
existing tests passed, reporting tests as passed, failed, skipped or not run, a regression test
first for a change in behaviour, the skill's checks against its own notes before it commits, and
never merging. The hook's part is that no accepted record exists unless the end check accepted the
run. One of those rules has a hook behind it (#243): a run that changes production lines with no
test file changed is stopped at the end, unless the report has a `No test: <reason>` line for a
change with no behaviour (a typo, a comment, a config value). A report sent through `SubagentHandback`
keeps its line for the Stop that follows it, which runs the end check again on the agent's last
message ([#354](https://github.com/PIsberg/speckit-agents/issues/354): that message need not repeat
the line, and the Stop removed the run's accepted record). Whether a test that came with the
change fails first is not checked.

- **Verified live (2026-10-10, Claude Code 2.1.296, [Live results](docs/live-results.md)):** one fix
  through to a commit by the main session on a branch the skill created, with the end check's
  `fast track ... accepted` message (L1, L8); `FAILED` on a change that breaks a test, with no commit
  (L2); a write to a protected path denied and reported `ESCALATE` (L4); a new workflow file blocked
  at the stop, deleted, and left out of the commit (L5); `/speckit-triage` launching no agent (L6);
  the `/speckit-implement` gate unchanged (L7); and, over budget, the end check's message and no
  accepted record (L3). Run with a Haiku main session, headless, on a repo with no remote, so no
  push or pull request was made.
- **Re-run live (2026-10-17, Claude Code 2.1.302, [Live results](docs/live-results.md)), where the
  first run did not see the check:** the mid-run budget deny, on the Edit after the one that crossed
  30 lines, with the report ending `ESCALATE` (L3); `/speckit-triage fix a typo in README.md`
  suggesting `/speckit-patch` (L6); and `patcher`'s own `git commit` denied with
  `may not run git commit`, the main session committing after the accepted end, and its
  `git push` denied with `may not run git push` (L8).
- **Verified by unit and end-to-end test only:** every hook decision above in
  [`test/hook-patch.test.mjs`](test/hook-patch.test.mjs); the installed agent and skills in
  [`test/install.test.mjs`](test/install.test.mjs); the three hook entries of `patcher` firing under
  `claude -p` against a fake API in [`test/e2e.test.mjs`](test/e2e.test.mjs), and again with fork
  subagents on, where `patcher` runs in the background as it does in an interactive session
  ([#73](https://github.com/PIsberg/speckit-agents/issues/73)); and git's network transports
  switched off, where git refused a push from a script `patcher` ran with
  `transport 'https' not allowed`, in `bypassPermissions` and, with the installer's allow rule, in
  `default` with no prompt (without the hook it tried to connect,
  [#72](https://github.com/PIsberg/speckit-agents/issues/72), [#122](https://github.com/PIsberg/speckit-agents/issues/122));
  and a `gh api` call from such a script, which stopped for lack of a login
  ([#123](https://github.com/PIsberg/speckit-agents/issues/123)).
- **Seen in an interactive session, against a fake API:** on 2026-10-12 a background `patcher`'s
  protected Write was denied, its production Write went through once accepted at the permission
  prompt, and its `DONE` report passed the end check, which wrote the accepted record
  ([Live results](docs/live-results.md#the-team-and-the-fast-track)).
- **Not verified at all:** a real model following the prompt rules above.

The hooks guard against an agent's mistakes and drift, not against deliberate evasion through the
shell. What that leaves open is in [Known limits](#known-limits).

### Project knowledge

Standing project context lives under `.specify/projects/<name>/`:

```
.specify/projects/<name>/
├── instructions.md       # project rules and instructions (markdown, at most 8,192 bytes)
└── knowledge/            # reference documents (docs, schemas, API contracts, at most 100 files)
```

Activate it for a run with `--project <name>`:

```sh
/speckit-team --project billing Add invoice payment webhook
/speckit-patch --project billing Fix currency formatting in PDF export
```

`--project`, `--team` and `--security` can be passed in any order before the request text (`--project billing --team test-writer,implementer` or `--team test-writer,implementer --project billing`), each at most once.

#### What an agent gets

Before anything is launched, the skill checks the project in its first Bash call, `node hooks/speckit-team.mjs check team --project <name>` (`check --project <name>` for `/speckit-patch`), which prints the same block as `project <name>` after the install check, so a run with a project starts in one call, not two ([#338](https://github.com/PIsberg/speckit-agents/issues/338)). If valid, the hook's `SubagentStart` event injects the project block into the agent's prompt as `additionalContext` for all eight agents (`product-owner`, `architect`, `spec-auditor`, `test-writer`, `implementer`, `spec-gatekeeper`, `security-reviewer`, and `patcher`).

The injected block contains:
1. The project header with the name, instruction byte size, and sorted list of knowledge files with byte sizes.
2. The full text of `instructions.md`, indented.

Agents read knowledge files on demand from `.specify/projects/<name>/`. Launch prompts carry only a `Project: <name>` line (the hook twin pattern) and never paste the block directly. In a `--team noagents` run, the main session reads the project block from the `project` CLI mode and follows it itself.

Claude Code puts the block last in the agent's first message, after the launch prompt. Everything
ahead of it is the same whatever the project: the tools, the system blocks (the agent's body among
them) and Claude Code's context blocks before the launch prompt. So a launch with another project,
or a larger one, keeps that cached prefix and writes only its own prompt and block again. An e2e test
pins the order on Claude Code 2.1.316 against the fake API, and fails if the block moves into the
system blocks or ahead of the launch prompt ([#211](https://github.com/PIsberg/speckit-agents/issues/211)).

#### Limits and precedence

- **Name pattern**: `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$` (letters, digits, `-` and `_` only, at most 64 characters).
- **Size limits**: `instructions.md` may not exceed 8,192 bytes; at most 100 knowledge files per project. One byte or file more is refused before any launch.
- **Precedence**: Project instructions are reference knowledge. They cannot override or contradict repository rules (`CLAUDE.md`, the constitution, or guardrail hooks). They cannot grant write access outside an agent's assigned lane or bypass the audit gate.
- **Protected path**: `.specify/projects/` is protected and read-only for all agents. Every writing agent (`product-owner`, `architect`, `spec-auditor`, `test-writer`, `implementer`, `patcher`) is denied from creating, editing or deleting files under `.specify/projects/`.

#### Initialising a project

To create a new project skeleton:

```sh
node hooks/speckit-team.mjs project <name> --init
```

This creates `.specify/projects/<name>/instructions.md` with a template. If you run `/speckit-team --project <name>` for a project that does not exist, the skill asks whether to create it, runs `--init`, and stops so you can edit the instructions before launching agents.

#### What was verified

- **Verified live (2026-10-15, Claude Code 2.1.296, [Live results](docs/live-results.md#project-knowledge)):** `/speckit-team --project demo` initializing the project via `--init` when missing, injecting project context into the agent start, `/speckit-patch --project demo` respecting the budget, and refusal of invalid project names.
- **Verified by unit and end-to-end tests:** CLI output, limits, sorting and formatting in [`test/hook.test.mjs`](test/hook.test.mjs); fast track budget independence in [`test/hook-patch.test.mjs`](test/hook-patch.test.mjs); skill argument parsing, prompt generation and refusal checks in [`test/install.test.mjs`](test/install.test.mjs); live context injection in [`test/e2e.test.mjs`](test/e2e.test.mjs).
- **Not verified at all:** multi-agent interactions under extreme project instructions that actively try to socially engineer subagents to bypass lane checks.

### Modules

A module is a Markdown file that describes a way of working, such as how to break an epic into stories and
tasks. Name one or more for a run with `--module <name>[,<name>...]`:

```sh
/speckit-team --module jira Let customers pay an invoice by card
/speckit-team --project billing --module jira Add refunds to invoice payments
```

`--module` leads the arguments with the other flags, at most once, as a comma list with no spaces.
`/speckit-patch` refuses it: modules apply to /speckit-team only.

#### Where modules come from

- `.specify/modules/<name>.md` in the repository, written by you.
- `<install dir>/speckit-modules/<name>.md`, shipped with the team. The installer writes [`modules/jira.md`](modules/jira.md)
  there and removes the folder on `--uninstall`.

A repository module wins over a shipped one of the same name. `node hooks/speckit-team.mjs module` lists them with
their source (`Modules: jira (shipped).`), and `module <name>` prints the block an agent gets.

#### The file

```markdown
---
roles: product-owner, architect, spec-auditor
---
# The way of working, as the named roles should follow it
```

The frontmatter's `roles:` line names the team roles that get the module. The frontmatter never reaches an agent.

#### What an agent gets

Step 0's `check team --module '<names>'` (with `--project '<name>'` in the same call) refuses a bad module before
anything is launched, and prints each module's block after the project's. Every launch prompt then carries a
`Module: <names>` line after `Project:`, never the text. At the launch the hook records the names for the session;
at `SubagentStart` it gives each module's block, after the project block, to the agents whose role the module names,
and to no other. Claude Code shows an agent the first 2 KB of a context of 10,000 characters or more, and Codex cuts the middle out of one
([#626](https://github.com/PIsberg/speckit-agents/issues/626)), so blocks that do
not fit together are given as one line each, the longest first: the agent is told to run
`node hooks/speckit-team.mjs module <name>` (or `project <name>`; with `--host codex` before it on Codex) before anything else and read its whole output. The
shipped `jira` module, about 10 KB, always comes that way. A module deleted or grown past the limit between the launch and the start is named in a message,
and the agent starts without it. In `--team skill-agents`, in `--team hybrid` (the writer roles) and in
`--team noagents` the session holds every module's block and follows a module only while acting as a role it names
([Known limits](#known-limits)).

#### Limits and precedence

- **Name**: the project name pattern, `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`.
- **Size**: at most 16,384 bytes a module. One under about 9,000 bytes can reach an agent whole, a longer one as the
  command that prints it. A symlink is refused, never followed.
- **Precedence**: the constitution, the guardrails, the request and the project's instructions take precedence over
  a module. A module changes no lane and opens no gate, and its text never decides a guardrail.
- **Read-only**: no role may write `.specify/modules/` (it is under `.specify/`) or the installed `speckit-modules/`;
  a write to the installed one is denied for every scope rule.

#### The Jira module

`jira` (roles: product-owner, architect, spec-auditor) treats a feature as an epic of 1 to 8 stories, each story a
user story of the spec with 1 to 10 tasks. product-owner checks the epic against a 7-area checklist before writing,
asks one question for each area it leaves open before any question of its own, at most 5 in all, never
settles an open area as an assumption ([#602](https://github.com/PIsberg/speckit-agents/issues/602)), and marks each area as stated, asked or open on an
`Areas:` line of its report ([#604](https://github.com/PIsberg/speckit-agents/issues/604)), a stated one with the words that say it
([#642](https://github.com/PIsberg/speckit-agents/issues/642)); it writes each story with a goal statement and at least 2
Given/When/Then criteria, and puts the line `**Modules**: jira` under the spec's `**Status**`. The architect labels
every task `[US<n>]` or `[SHARED]`. spec-auditor raises a missing line, a task without a story, more than 8 stories
or more than 10 tasks a story. The board then draws the breakdown ([What it draws](#what-it-draws)).

#### Writing a module

Add `.specify/modules/<name>.md` with a `roles:` line, check it with `node hooks/speckit-team.mjs module <name>`, and
commit it. A module never changes during a run: no role may edit it, so report what should change instead.

#### What was verified

- **By unit tests**: the `module` mode, its refusals, the installed module, `check --module`, the session record and
  the blocks at `SubagentStart` in [`test/modules.test.mjs`](test/modules.test.mjs); the skill text in
  [`test/install.test.mjs`](test/install.test.mjs); the board's breakdown in [`mods/speckit-board/tests/`](mods/speckit-board/tests/).
- **By an end-to-end test**: a module reaches test-writer, the role it names, and not spec-auditor, in the real
  Claude Code against a fake API ([`test/e2e.test.mjs`](test/e2e.test.mjs), `014 T007`).
- **Live, once (2026-12-15, Claude Code 2.1.347, feature 014 T015)**: a real `/speckit-team --module jira` run through
  the spec and plan stops ([Live results](docs/live-results.md#modules)). The module reached product-owner and
  architect; the story, criteria, label and size rules held; no question asked about what the epic stated. It did not
  hold that the questions come from the checklist: all 4 were about the product's behaviour, and the open areas
  (success measure, constraints, dependencies, deadlines) were settled as assumptions. The board's breakdown was checked on
  the run's files through its model, not on a live board.
- **Live, eight more times (2026-12-23, Claude Code 2.1.357)**: the structure rules held in 4 of 4 runs to the plan stop. The question
  rule as reworded (#602) held in 2 of 4, and in 4 of 4 to the spec stop once the report had its `Areas:` line (#604). Two of those
  four, and one of the first, asked about dependencies only as where the currency data comes from.
- **Live, on two one-line epics (2026-12-23, 22 runs)**: with the shipped wording, where a stated area quotes its words (#642), 5 of 5 runs
  on the invoice epic marked all seven areas right and asked the 5 open ones. Before it 2 of 5 did, and 3 called a business value stated
  that the request never gives; a first wording that also quoted got 0 of 5, asking for users the request names ([Live results](docs/live-results.md#modules)).
- **On a board in a session, at $0**: `node tools/live-board.mjs breakdown` opens `/speckit-board` on a fixture feature
  with the `**Modules**: jira` line in a real Claude Code session against a fake API, and CI runs it on Linux
  and macOS (#604). The fixture is written by hand, so it says nothing about how often a model keeps the module's rules.

### Guardrails

Every guardrail is a mode of [`hooks/speckit-team.mjs`](hooks/speckit-team.mjs). In a repo without
`.specify/` every mode exits immediately and allows the action, so installing at user level costs
nothing elsewhere. It knows that before starting git: no folder from the working directory up holds
`.specify/`, so one process ends at 51 ms on Windows, of which 42 ms is Node starting at all. In a
Spec Kit repo one `git rev-parse` gives both the work tree and the shared git directory; a gate call
there takes 68 ms. Both were 14 to 15 ms slower with two git processes before (30 runs each,
alternating old and new, 2026-10-11). A `start` call takes 48 ms outside a Spec Kit repo, 73 ms inside
without a project record, and 74 ms with one (mean of 20 runs each, p90 51 ms, 76 ms and 77 ms, 2026-10-15).

Each row holds on Claude Code. Which hold on another assistant is in [docs/hosts.md](docs/hosts.md): on Codex
22 hold, 9 are weaker and 2 are not available; on Antigravity 29, 2 and 2. A row added here needs an entry
in `GUARDRAILS` ([`hooks/speckit-hosts.mjs`](hooks/speckit-hosts.mjs)), or `test/hosts.test.mjs` fails.

| Mode | Wired to | What it stops |
|---|---|---|
| `scope only <prefixes>` | product-owner, architect: PreToolUse `Write\|Edit\|MultiEdit\|NotebookEdit\|Bash` | writing outside their prefixes, with a write tool or a Bash command that names the file ([What a scope rule reads in a Bash command](#what-a-scope-rule-reads-in-a-bash-command)) |
| `scope tests` | test-writer: run inside its `gate` entry as `gate scope tests`, on `Write|Edit|MultiEdit|NotebookEdit|Bash` only ([#337](https://github.com/PIsberg/speckit-agents/issues/337)) | writing production code, or Spec Kit and project paths under `.specify/` |
| `scope no-tests` | implementer: run inside its `gate retries` entry as `gate retries scope no-tests`, on the same tools (#337) | writing test files, or Spec Kit's config under `.specify/` (`feature.json` picks the feature whose retry count applies) |
| `scope protected` | no entry since #444: `patch` applies its rule | writing a protected path, the installed team's files, or the git directory ([The fast track](#the-fast-track)) |
| `patch` | patcher: PreToolUse on every tool, and Stop | a write to a protected path (the `scope protected` rule, in the same process since [#444](https://github.com/PIsberg/speckit-agents/issues/444)); going past 30 production lines or 2 files, `git commit`, `git push`, `gh` and the other history commands, `git reset --hard`, `git clean` and wholesale restores, a write to a file uncommitted at the start; git's network transports for every Bash command it lets through (with the installer's allow rule for the export line, or in `bypassPermissions`); at the end, a protected change or a commit, a production change with no test file unless the report has a `No test: <reason>` line (#243), and no accepted record unless the run is within budget |
| `ends DONE FAILED ESCALATE` | patcher: PreToolUse `SubagentHandback`, and Stop | a report whose last line is not `DONE`, `FAILED` or `ESCALATE` (refused once, never twice); records nothing |
| `scope none` | spec-auditor, spec-gatekeeper, security-reviewer: PreToolUse `Bash` | a Bash command that writes a file in the repo, writes to a path only the run can tell, or changes the working tree or the history with git (`checkout`, `stash`, `reset`, `add`, `commit` and the like); checks, tests and writes outside the repo pass ([#209](https://github.com/PIsberg/speckit-agents/issues/209)), including under a folder a plain `$(mktemp)` made, which is the OS temp folder: one `mktemp` command with no metacharacter, no `-p` or `--tmpdir=DIR`, and a template only with `-t` or `--tmpdir`; any other `mktemp`, or one after the command may set `TMPDIR` (by name, `read`, `printf -v`, `eval`, `source`), stays a path only the run can tell ([#508](https://github.com/PIsberg/speckit-agents/issues/508)) |
| every `scope` rule | all five writing agents, and the three read-only ones on Bash | writing into the git directory (also a linked worktree's main one), where verdicts and retry counts live |
| `scope role` | `--team skill-agents`: each role skill's frontmatter, PreToolUse `Write\|Edit\|MultiEdit\|NotebookEdit\|Bash` | the acting role writing outside its lane (the same rule as its agent's `scope`, a twin of `ROLE_LANES`), or any write by a read-only role, through a write tool or Bash as `scope none` reads it |
| `lane role` | `--team skill-agents`: each role skill's frontmatter, Stop | finishing a role with out-of-lane changes, or with a secret in a file it changed ([#489](https://github.com/PIsberg/speckit-agents/issues/489)); ending the turn, once per role call, on a report the skill goes on from (`VERDICT: PASS`, `RESULT: STUB`, `RED`, `RESULT: GREEN`, #261; a first `VERDICT: FAIL`, `REJECTED`, `FIXED`, a `RESULT: RED` under the retry limit, #332); records spec-auditor's and security-reviewer's verdict and spec-gatekeeper's word from its messages, the next Skill call's first `args` line and the Stop's last message; sends the implementer role's `RESULT: GREEN` back once, at its Stop or the call that closes it, while a task its own Skill call's `args` name is still `- [ ]` in `tasks.md`, as `result` does for the agent ([#479](https://github.com/PIsberg/speckit-agents/issues/479)). A turn that loaded several role skills runs one process per skill at each Stop; one of them sends each block back ([#284](https://github.com/PIsberg/speckit-agents/issues/284)) |
| `gate` | test-writer, implementer: PreToolUse on every tool except `SubagentHandback`; its entry carries the agent's scope rule (`gate scope tests`), which it applies to a write or Bash call after the gate lets it through, so one process decides both (#337: about 120 instead of 225 ms of hook processes per write on Windows) | doing anything before the audit passed (reporting back is never blocked) |
| `gate retries` | implementer: the same | also a fourth attempt after 3 `RESULT: RED` reports in a row on the same plan and tasks (see [The retry limit](#the-retry-limit)) |
| `result` | implementer: PreToolUse `SubagentHandback`, and Stop | a report without a `RESULT:` line (refused once, then counted as RED); a `RESULT: GREEN` while a task ID its own launch prompt names is still `- [ ]` in `tasks.md`, sent back once naming the tasks (not for a `stub` or `worktree` launch, which tick nothing; [#463](https://github.com/PIsberg/speckit-agents/issues/463)). The prompt's task IDs come from the launch the `gate` hook recorded and the implementer's SubagentStart claimed (an agent's transcript may not be on disk at its Stop, as on CI's macOS runner), else from the transcript, so a report through `SubagentHandback` is checked with no transcript too (`test/e2e.test.mjs`, [#479](https://github.com/PIsberg/speckit-agents/issues/479)); a `RESULT: GREEN` after a production file changed its line endings since the implementer started, read from git's diff with and without `--ignore-cr-at-eol` so `core.autocrlf` is never taken for one, sent back once naming the files ([#509](https://github.com/PIsberg/speckit-agents/issues/509)); counts the result |
| `gate` | `settings.json`: PreToolUse `Skill|Agent` and `UserPromptExpansion` (`speckit-implement`, `speckit-team`) | `/speckit-implement`, typed by you or called by Claude, before the audit passed, unless you typed `/speckit-team --team noagents` for the request; a `speckit-role-<role>` Skill call outside `--team skill-agents` (a writer role's also allowed in `--team hybrid`, a gate role's denied there), and in it the audit gate before test-writer, implementer and spec-gatekeeper; the main session's Agent launch of a team role in `--team skill-agents`, or of a writer role in `--team hybrid`, which would end the mode ([#606](https://github.com/PIsberg/speckit-agents/pull/606)); a security-reviewer launch or role call of a request with neither `phase: spec` nor `phase: result` on a line of its own, or both ([#625](https://github.com/PIsberg/speckit-agents/issues/625)); implementer's launch or role call, not a stub pass, while test files are uncommitted and test-writer is in the team, since tests and code in one commit do not show the tests failing first, and in a feature's first round fail the test-first check at the end (refused once per file, so a test file of your own costs one refusal; load tests are not asked about, [#596](https://github.com/PIsberg/speckit-agents/issues/596)); in `--team hybrid`, at the main session's launch of a gate, the acting writer role's lane and report word, as at its next role call ([#428](https://github.com/PIsberg/speckit-agents/issues/428)); on the main session's launch of a team role it records the launch's `Team:` line, and on a typed `/speckit-team` it starts a new team record (`noagents`, or none); in a request typed without `--team` or with `--team ?`, it refuses a launch whose `Team:` line names less than the full team until an answer of yours (a prompt, or the team question's result) is in the transcript after the request ([#366](https://github.com/PIsberg/speckit-agents/issues/366), [#431](https://github.com/PIsberg/speckit-agents/issues/431)), and in one typed with `--team <roles>` a launch whose line drops a role you typed, until the same ([#373](https://github.com/PIsberg/speckit-agents/issues/373)); on the main session's launch of spec-auditor after two `VERDICT: FAIL`s in a row it refuses the launch until you say to go on (#242); with security-reviewer in the team, an architect launch or role call without security-reviewer's `VERDICT: PASS` on `spec.md` as it is now ([#625](https://github.com/PIsberg/speckit-agents/issues/625)); in a request it recorded, a security-reviewer or load-tester launch whose role the request's team lacks (no `--security`, `--load-test` or `--team` naming it) and its own `Team:` line does not name ([#527](https://github.com/PIsberg/speckit-agents/issues/527)); otherwise it never decides. Under `install.mjs --models fast` it also sets `model: haiku` on a stub pass or a `dictated:` revision that names no model ([#429](https://github.com/PIsberg/speckit-agents/issues/429)) |
| `verdict` | spec-auditor: PreToolUse `SubagentHandback`, and Stop | a report without a `VERDICT:` line (refused once, never twice); records the verdict, but only if spec, plan, tasks and constitution are as they were when the auditor started (the `start` entry's record): a late audit of since-changed files is reported and not recorded, so it cannot replace a newer verdict (#77). Since [#445](https://github.com/PIsberg/speckit-agents/issues/445) it no longer runs on every tool call of an audit, so an auditor resumed with SendMessage after a fix keeps its first start, and its verdict on the changed files is not recorded: launch a fresh one, as the skill always does |
| `lane tests` / `lane no-tests` | test-writer, implementer: Stop | finishing with out-of-lane changes, including ones made through Bash or already committed |
| `lane only <prefixes>` | product-owner, architect: Stop | finishing with changes outside the prefixes of their `scope only` rule, including ones made through Bash or already committed ([#88](https://github.com/PIsberg/speckit-agents/issues/88)); for the architect, also finishing while a requirement `spec.md` defines is cited by no test task that names its test file and excused by none, sent back once naming it, as agent and as role ([#465](https://github.com/PIsberg/speckit-agents/issues/465)); and while its report's `Round <n>:` lines leave an unticked task of `tasks.md` out, sent back once naming the tasks, as agent and as role ([#482](https://github.com/PIsberg/speckit-agents/issues/482)) |
| `lane none` | spec-auditor, spec-gatekeeper, security-reviewer: Stop | finishing with any changed file, including ones written through an interpreter or a package script that `scope none` cannot read, or through a link made after it checked ([#412](https://github.com/PIsberg/speckit-agents/issues/412), [#404](https://github.com/PIsberg/speckit-agents/issues/404)): spec-auditor and security-reviewer are sent back once, as the writers are; spec-gatekeeper, whose test runs may leave files, only gets a `WARNING` that `relay` hands the main session (009 D7, revised 2026-11-22). The `lane role` Stop of the three role skills does the same |
| `start` | `settings.json`: `SubagentStart` of the nine agents | records where product-owner, architect and the three read-only agents start for their Stop's `lane only` and `lane none`, where load-tester starts for its Stop's `lane load`, the files spec-auditor's audit starts from for `verdict` (#445), and the `spec.md` security-reviewer's review starts from with the phase its launch named (#625); injects the session's project block as `additionalContext` for all nine when a project is active (007); after it, the block of each module the session's `Module:` line named, to the roles that module names (014); for a recorded module gone or past its limit since the launch, a message, and the agent starts without it; gives architect, test-writer, implementer, spec-gatekeeper, load-tester and patcher a block of the repo's commands (the `test`, `lint`, `typecheck` and `build` scripts of `package.json` and the `run:` steps of `.github/workflows`, under 800 characters, none when the repo names none), so none spends its first turns reading those files ([#466](https://github.com/PIsberg/speckit-agents/issues/466)); gives product-owner, architect, test-writer, implementer, load-tester and patcher the project's `CLAUDE.md` files, their imports and `.claude/rules/`, which their `omitClaudeMd` leaves out, whole when the whole context stays under 10,000 characters and by name to read otherwise ([#268](https://github.com/PIsberg/speckit-agents/issues/268)); when the blocks alone pass that limit, names the longest of them (a module, the project, an upstream report) with the command or file to read it from, until the rest fits; never decides |
| `project <name> [--init]` | CLI | prints the formatted project block and knowledge file listing, enforcing size/file limits; `--init` creates the starter `instructions.md` |
| `module [<name>]` | CLI | lists the modules with their source, or prints one module's block; refuses a bad name, a symlink, a file over 16,384 bytes, a module naming no team role, or none of that name (014) |
| `check` | CLI: the first step of `/speckit-team` and `/speckit-patch` | a run whose team is not this install alone: mixed builds, a second install of another build, a project install in a folder Claude Code has not trusted (exit 1, the skill stops); `note:` lines for the rest. `check team`, which `/speckit-team` runs, adds one `state:` line each for the working tree, the constitution (rules, template or missing) and the branch, and one for the active feature with its phase (#487), or, when `.specify/feature.json` names a folder that does not exist (left by another branch), a `state: no active feature` line saying to ignore it ([#606](https://github.com/PIsberg/speckit-agents/pull/606)), so step 0 is one call ([#230](https://github.com/PIsberg/speckit-agents/issues/230), [Troubleshooting](#troubleshooting)). On Codex and Antigravity it also stops when the team's hooks are not in force or not as installed, and prints what is weaker there; `check launch`, on Antigravity after each launch, stops when the role's own hooks did not start ([docs/hosts.md](docs/hosts.md)). `--project <name>` after either adds the `project` mode's block, or exits 1 with its refusal line ([#338](https://github.com/PIsberg/speckit-agents/issues/338)); `--module <names>` adds each module's block after it, or exits 1 with the first refusal alone (014) |
| `decisions --recommended` | CLI: the plan stop of `/speckit-team`, when every answer is the recommended option | hand-written edits at the plan stop: it records each answer in `plan.md` and applies the recommended options' `Spec:` lines to `spec.md`, or changes nothing and names the line it could not place (exit 1). The `Skill\|Agent` `gate` refuses a spec-auditor launch while `plan.md` still lists an open decision, so a failed record is not followed by an audit of an unsettled plan ([measurements](docs/measurements.md#the-plan-stop-in-one-call)) |
| `clarifications --recommended` | CLI: the spec stop of `/speckit-team`, when every answer is the recommended one | a product-owner launch only to write answers that took every recommendation: it writes each question under `## Open Questions` of `spec.md` as `- Q: <question> → A: <answer>` under `## Clarifications`, `### Session <today>` (or in place of a line already there for the same question, so an answer product-owner wrote early is not listed twice, [#603](https://github.com/PIsberg/speckit-agents/issues/603)), and drops the section, or changes nothing and names what it could not read (a question with no `(recommended)` option, a `[NEEDS CLARIFICATION]` marker left; exit 1). The `Skill\|Agent` `gate` refuses an architect or spec-auditor launch, agent or role skill, while `spec.md` still lists an open question ([#427](https://github.com/PIsberg/speckit-agents/issues/427)) |
| `phase specify [<short-name>]`, `phase plan`, `phase analyze` | CLI: product-owner's and architect's first call on a first run, spec-auditor's on every launch | never decides. For spec-auditor, which edits nothing, a mandatory hook is named as not run, an optional one is not named, and no hook holds the setup back ([#531](https://github.com/PIsberg/speckit-agents/issues/531)). For the writers: It spares the setup-only responses of a first run (129 over 102 product-owner launches, 125 over 102 architect launches): it prints Spec Kit's installed skill with the extension hooks checked (an optional one named in a line, a mandatory one named to run, with its own skill's text), the setup run by the script the skill names and its JSON written into the Setup step, and for `specify` the feature directory made by Spec Kit's `create-new-feature`, unless a mandatory `before_specify` hook (the git extension's branch) runs first, when it names that one command instead. Whatever it cannot work out stays as the skill wrote it, under a `note:` line; it exits 1 only for a missing skill or an argument it does not take ([#461](https://github.com/PIsberg/speckit-agents/issues/461)) |
| `relay` | `settings.json`: `PostToolUse` on `Agent` | never decides: hands the main session, as `additionalContext` after the Agent call returns, every message the team's hooks gave inside the subagents of its session (a lane `WARNING` at a second Stop, a lane check that could not run, a verdict not recorded, an `APPROVED` recorded as `REJECTED`), which otherwise reach only the subagent's transcript ([#231](https://github.com/PIsberg/speckit-agents/issues/231)) |
| `ends --record APPROVED REJECTED` | spec-gatekeeper: PreToolUse `SubagentHandback`, and Stop | a report whose last line is not its verdict (refused once, never twice); `APPROVED` while the [drift check](#checking-old-features-for-drift) finds, in the active feature's `tasks.md`, a ticked test task citing an FR ID none of its test files holds, or an FR of its `spec.md` in no test line naming the feature's number that no task excuses with `No test: <reason>` ([#235](https://github.com/PIsberg/speckit-agents/issues/235)) (refused at every hand-back and once at Stop, then recorded as `REJECTED` with `claimed` and `drift`; `REJECTED` always passes, [#228](https://github.com/PIsberg/speckit-agents/issues/228)); records the accepted word. The same check runs on the spec-gatekeeper role in `--team skill-agents`: blocked once at its Stop, or the next role call denied once ([#351](https://github.com/PIsberg/speckit-agents/issues/351)). With test-writer and implementer in the team, the hook also runs the test-first check: `APPROVED` is refused while, among the feature's commits (from the one that added its `spec.md`, which a test committed with it counts in, [#580](https://github.com/PIsberg/speckit-agents/issues/580)), production code was committed before, or with, the first test-only commit (#486), a finding that names the commit and goes to the user, not to test-writer, since no test changes commit order, and that reads a `stub:` commit's imports, annotations, headers, bodyless signatures and members with no value in any language as stubs ([#606](https://github.com/PIsberg/speckit-agents/pull/606)), and, inside a type the commit adds or one that was there, the fields of a Go or Rust struct or of a Python, Java or C# class, a Go interface's methods, an enum's constants, with a literal value or literal arguments too, a Python class's `pass` and a `Protocol` or abstract method's `...` ([#608](https://github.com/PIsberg/speckit-agents/issues/608), [#610](https://github.com/PIsberg/speckit-agents/issues/610)); only commits descending from the spec's commit are read, so a branch merged into the feature that does not hold it (`main` merged in for a fix), or `main`'s side of the feature merged into `main`, is left out, while a branch cut from the feature, as an implementer's worktree is, counts; in a shallow clone whose range reaches the boundary the check is unchecked, and it needs git 2.38 for `--ancestry-path`, reporting itself unchecked on an older git ([#582](https://github.com/PIsberg/speckit-agents/issues/582)). `APPROVED` is refused the same way when code was uncommitted in the tree the gatekeeper started on and still is, so its gates ran on files no commit holds: Markdown, `specs/`, `.specify/` and `.claude/` do not count, an untracked file counts unless it is build or test output (`coverage/`, `dist/`, `junit*.xml`), editor or OS state (`.vscode/`, `.DS_Store`) or a log (a missed `git add` counts), a lockfile an earlier gatekeeper run of the feature left does not count while it is as that run left it, nor does a file the gates write after the start; a resumed gatekeeper starts again at its first tool call, an `APPROVED` with no start record carries a note, the record carries `uncommitted`, and the main session asks the user whether to commit or stash them ([#573](https://github.com/PIsberg/speckit-agents/issues/573); unit-tested, not yet seen in a run). What a check cannot read, a spec defining no FR in a form it reads (#371), a missing test path a shallow clone cannot place ([#572](https://github.com/PIsberg/speckit-agents/issues/572)), a test-first check whose history stops at a shallow clone's boundary ([#578](https://github.com/PIsberg/speckit-agents/issues/578)), or one with no commit that adds the feature's `spec.md` (#580), does not refuse the word: it is recorded with a message naming what was not checked |
| `ends RED BLOCKED FIXED` | test-writer: PreToolUse `SubagentHandback`, and Stop | a report whose last line is not `RED`, `BLOCKED` or `FIXED` (a correction of an existing test that adds no failing one, #74, or a test of behaviour the code already has, which the main session then shows failing, #298), such as the bare "placeholder" one test-writer handed back on 2026-10-08 (refused once, never twice); records nothing, so it never replaces the gatekeeper's word. A `RED` whose output is a `SyntaxError: <message>` line as a runtime prints it for a file that does not parse (opening a line, or after a `file:line`, `Uncaught` or pytest's `E`, with a task ID before them or not, or quoted in a code span after "fails with", the wording test-writer used in the run of 2026-11-22, [#395](https://github.com/PIsberg/speckit-agents/issues/395); a test that expects a SyntaxError and names it in its assertion is a valid RED, [#374](https://github.com/PIsberg/speckit-agents/issues/374)), a `ReferenceError ... is not defined` or a Python `NameError` is refused once the same way, and a second such report is kept in `ends/red-faults.json` (#240), and so is one on a missing module the error names by a test path, a helper or a fixture (#245); a missing production file, a package or a path outside the repo is a valid RED. A `RED` or `FIXED` while a ticked test task cites an ID none of its test files holds (the task half of the drift check; an FR of `spec.md` no test names yet stays the gate's) is refused once with the lines, and a second such report goes through with a message naming them ([#315](https://github.com/PIsberg/speckit-agents/issues/315): found only at the gate, it cost the run of 2026-11-11 a verify round and a launch). The test-writer role of `--team skill-agents` gets the same check where its role is closed: blocked once at its Stop, or denied once at the next role call, which goes through when made again ([#316](https://github.com/PIsberg/speckit-agents/issues/316)), and so does its `RED` on a syntax, name or missing-test-module error, kept in `ends/red-faults.json` ([#334](https://github.com/PIsberg/speckit-agents/issues/334)). In a shallow clone, a task whose missing test path the history cannot place goes on with a message naming it ([#572](https://github.com/PIsberg/speckit-agents/issues/572)) |
| `gate scope load` | load-tester: PreToolUse on every tool except `SubagentHandback`, with its scope rule `load` | a launch before the audit passed; writing outside load tests (a path that says load) and `specs/<feature>/load-test.md`; changing a test file that was in `HEAD` and says load only through its directory (`test/load/parse.test.mjs`), which may be a functional test of a module named load ([#418](https://github.com/PIsberg/speckit-agents/issues/418)) |
| `lane load` | load-tester: Stop | finishing with out-of-lane changes, including ones made through Bash or already committed (files git ignores, such as a run's coverage, do not count, #423), and a change to a test file that was in its start commit and says load only through its directory (#418) |
| `ends PASS FAIL "NOT MEASURED"` | load-tester: PreToolUse `SubagentHandback`, and Stop | a report whose last line is not `PASS`, `FAIL` or `NOT MEASURED` (refused once, never twice) |
| `probe [--since <busy>,<ms>]` | CLI: load-tester runs it before its first measurement and after its last | never decides: prints how busy the machine is and how long a fixed workload takes, and `noisy:` lines when other processes used 10% or more of it or the probe ran 20% or more slower, which go under Warnings |
| `ends "VERDICT: PASS" "VERDICT: FAIL"` | security-reviewer: PreToolUse `SubagentHandback`, and Stop | a report whose last line is not `VERDICT: PASS` or `VERDICT: FAIL`, the line the skill routes on (refused once, never twice); records a `phase: spec` review's verdict and the fingerprint of `spec.md` under `security/`, for the architect's launch ([#489](https://github.com/PIsberg/speckit-agents/issues/489)), and says so when a `PASS` is not recorded: `spec.md` changed while it was read, or the review's start was not recorded; a `FAIL` with no start on record counts against the spec ([#625](https://github.com/PIsberg/speckit-agents/issues/625)); never touches spec-auditor's verdict |

Agent hooks live in each agent's frontmatter, so they only run while that agent is active. The three
`settings.json` entries are the ones the installer merges in. `start` is one of them because Claude
Code runs no `SubagentStart` hook from an agent's own frontmatter (checked on 2.1.296 against a fake
API: the frontmatter entry never ran, the settings entry did, with the agent's id).

#### How a scope rule resolves paths

A `scope` rule judges a path by where it really is: the repo and the file are both resolved through
symlinks, Windows junctions and 8.3 short names before they are compared. Paths outside the repo
are not the rule's business. The resolution happens when the hook runs, before the command does: a link that
appears in between (made by a background job the session started earlier) is not seen, for any target. A
write through such a link into the repo is still a changed file, which every agent's lane check counts at its
Stop ([#404](https://github.com/PIsberg/speckit-agents/issues/404)); one through a link that leads elsewhere
is outside the repo, and no rule's business. The files the installer wrote are refused to every role, in the repo or outside it
(the hook's files, the settings that register it, the team's agents and skills, a folder that holds one), git-ignored or not, and
one changed some other way sends the role back at its Stop, so a team installed in a repository cannot be
switched off by one ([#636](https://github.com/PIsberg/speckit-agents/issues/636)). Until
2026-10-08 the comparison used the path as given, so a repo
reached by another name (macOS's `/var` is `/private/var`, a short-named Windows profile such as
`C:\Users\RUNNER~1`) made every file look outside it, and every lane let the write through.

#### What a scope rule reads in a Bash command

Until [#210](https://github.com/PIsberg/speckit-agents/issues/210) a writing agent's Bash write was
seen only by the [lane check](#the-lane-check) when it stopped, after the file had changed, and the
read-only agents' Bash was not checked at all ([#209](https://github.com/PIsberg/speckit-agents/issues/209)).
Now every team agent's `scope` hook also runs on Bash, reads the command the way the fast track's
`patch` mode does (quotes, variables, `sh -c` and `eval` strings, substitutions), and judges each
file it writes as it would judge a `Write` of that file, before anything runs:

- the target of every `>`, `>>`, `&>` and `<>` redirection, apart from `/dev/null` and the other
  devices and a descriptor such as `2>&1`;
- the operands of `rm`, `rmdir`, `unlink`, `touch`, `mkdir`, `truncate`, `shred` and `tee`, both
  ends of `mv`, the destination of `cp`, `ln` and `install` (or the folder of `-t` and
  `--target-directory`, alone, last in a group, attached or as the next word: `install -Dt dir f`,
  `cp --target dir f`), the files of `sed -i` and `perl -i` (also `sed --in-pl`, and `perl -lpi` or
  `-0pi`, where more switches follow the digits `-l` and `-0` take), and `dd of=`; the value of an option of
  these tools is not taken for a file, whether its option is short, last in a group or long
  (`mkdir -pm 755`, `truncate --size 0`, `cp --suffix .bak`, `sed --expr=s/a/b/`);
- `git rm`, `git mv`, `git restore` and `git checkout` of paths (`--`, or a name that exists), and
  the files git writes by name: any `--output` (`git diff`, `git log`), `git archive -o`, the folder
  of `git format-patch -o` and of `git worktree add` (a folder judged by a file in it), a long
  option read by any prefix of it, as git reads it (`--out=x`), and the file `find -fprint`,
  `-fprintf` and `-fls` name ([#352](https://github.com/PIsberg/speckit-agents/issues/352));
- the file `curl -o` (`--output`, `-sSLo f`), `wget -O` (and its `-o` and `-a` logs) and `sort -o` write
  ([#378](https://github.com/PIsberg/speckit-agents/issues/378));
- after `cd`, `pushd` or `git -C`, paths from that folder; a program that only runs another is skipped
  with its own options and words, so the command after it is the one judged: `sudo`, `doas`, `env` (its
  assignments, and the string of `-S`), `command`, `builtin`, `exec`, `nohup`, `setsid`, `nice`, `ionice`,
  `time`, `timeout` (its duration), `stdbuf`, `taskset` (its mask or list) and `chrt` (its priority). An
  option of theirs that takes a value takes it in any form the program accepts (`timeout -s KILL 5`,
  `sudo --user me`, `env --unset=A`); until 2026-12-08 such a value was taken for the program, and the
  write after it passed. The folder `env -C` or `sudo -D` names is the one its own command runs in, the script of an
  `env -C test sh -c '...'` too ([#638](https://github.com/PIsberg/speckit-agents/issues/638)).

A here-document's body is text, unless a shell on its line reads it, and a `#` comment is skipped.
A file git ignores (a test log, a coverage report) passes, because the lane check leaves it out too;
the git directory never does.
Since [#632](https://github.com/PIsberg/speckit-agents/issues/632) the command after a word of the shell's own is judged too
(`if true; then cp a b; fi`, `for f in ...; do sed -i ...`, `! rm x`), and so is one inside `$(( ))`, `${x:-$(...)}` or
`((a b) )`, which the shell runs as commands; a `>` in `if [[ a > b ]]` or `if ((2 > 1))` compares. A `cd` in `( ... )` or
`$(...)` ends with it, so `(cd test && ls); rm a` names `a` and not `test/a`. `$(git rev-parse --show-toplevel)`, its
`--git-dir` and `--git-path x`, `$(pwd)` and `$PWD` are read as the paths they print, until a `cd` or a `GIT_` variable
earlier in the command may have changed them. `git config` with a value to set counts as a write to `.git/config` for every
role, since it can name the programs git runs (`core.hooksPath`); `--global` and another repository are outside the lane,
and `git config -f <file>` is judged by the file it names. Since [#638](https://github.com/PIsberg/speckit-agents/issues/638)
so is git's own file when a variable on the line moves it (`HOME=src git config --global`, `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_SYSTEM`);
the repository `GIT_DIR` names is judged beside the one in the folder, though git writes only the first when the variable reaches it.
A `cd` counts only for the commands it reaches: not from one part of a pipeline (`cd test | rm a`) or a list in the background
(`cd test && npm test & rm a`), and not when the folder is missing (`cd gone; rm a` names `a`), unless a command before it may have made it.
The `)` of a `case` pattern closes no subshell and no `$(...)`, nor does one in a here-document there; a `$(` that never closes is refused. An unquoted `~` is the home folder. After `pwd`, `git` or `PWD` is given another meaning on the
line (`pwd() { ...; }`, `read PWD`), what they print is a value only the run can tell. Every word of a `for` loop is tried in its body, not only the last (`for f in src/a.js test/b.js; do rm $f; done`), nested loops in every
combination, and so are two loops where one uses what the other left in a variable. A command that depends on more than 512 words or combinations passes when what it writes does not change with them, and is refused otherwise.
Since [#640](https://github.com/PIsberg/speckit-agents/issues/640) a part of the line that may not run is read both ways: what follows `||`, an arm of an `if` or a `case`, and the body of a `while`.
So `ls || cd test; rm a` names `a` as well as `test/a`, a variable set again in such a part may still have its old value, and what `( )` sets ends with it.
Of a `case` on the loop's own variable only the arm its word takes counts (`case $f in src/*) ;; *) echo x >> $f;; esac`), when the pattern is plain text with `*`, `?` or `[abc]`.
A `for` loop leaves its last word in its variable, or any of them when a `break` may have ended it early. These choices count toward the 512 of the commands that depend on them.
Nothing after an arm that ends in `exit` or `return` counts in the reading that takes it (`if [ -d test ]; then cd test; else exit 1; fi; touch a` names `test/a` only), nor what follows a `break` or `continue` up to `done`; after `cd x || { mkdir x; cd x; }` the folder is `x` either way.
The same condition asked twice on a line counts as two that may differ, so such a line may name a file it never writes.
Still misread: what one pass of a loop leaves for the next (`for x in a b; do cd ..; done`), and what follows `&&`, which is read as if the command before it worked.
The command `xargs` runs is read past its options, a value included (`xargs -n 1 rm`, `xargs -I {} rm {}`),
and every `-exec` of a `find`, not only the first (#352).
Some commands write files only the run can tell (#378): every `curl` and every `wget` (their options, `-K`
and `-e` files, `--config`, `~/.curlrc`, `WGETRC` and `~/.wgetrc` can all set where they write, so a read-only
role downloads nothing), `awk -i inplace`, `patch` (not `--dry-run`), `tar` extracting, `unzip` (not `-l`, `-t`, `-p`, `-v`), `rsync` (not
`-n`), and a formatter or linter that writes: `prettier --write`, `eslint --fix`, `stylelint --fix`,
`gofmt -w`, `goimports -w`, `clang-format -i`, `biome --write`, `ruff check --fix`, and `black`, `isort`,
`rustfmt`, `ruff format`, `cargo fmt`, `terraform fmt` and `dprint fmt` unless given their check flag. They
are read through `npx`, `pnpx`, `bunx` and the `exec` or `dlx` of `npm`, `pnpm` and `yarn` as well; a script
such a runner is handed (`npx -c '...'`, `pnpm exec --shell-mode`), and any runner option not known to
leave the tool alone, counts the same way. A package script run through `npm`, `pnpm`, `yarn` or `bun` with
`--fix`, `--fix-only`, `--write`, `--apply` or `--apply-unsafe` among its words (`npm run lint -- --fix`,
`pnpm lint --fix`) counts too, since the tool it runs is not on the line
([#412](https://github.com/PIsberg/speckit-agents/issues/412)); the same script without one of those flags,
or with `=false`, passes, so `npm run format` is not seen. A check flag counts only as
an option of its own, not as another option's value (`rsync --exclude -n`), and long options are read by
any prefix the GNU tools take (`tar --extr`, `sort --out=f`); Go's and LLVM's `-w=true`, `--w` and `--i`
count as their write flags. In a group of short options a letter after one that takes a value is that
value (`rsync -aen` is no dry run). An `unzip` option turned off inside its group (`-l-`, `--l`) is a write only the run can tell
too. Where an extract or a sync puts its files is read only where the line leaves no doubt (#396): `tar` with
one `-C` or `--directory` word and no member names, `unzip` with one `-d` word and one archive, `rsync` with a
local last operand, each with only options that cannot put a file elsewhere (`tar -xzvf`, `--strip-components`,
`unzip -oq`, `rsync -av --delete --exclude`; not `tar -P`, `--to-command`, `-g`, `rsync --remove-source-files`,
`--log-file`, nor an option the hook does not list, abbreviations included). That folder is then judged like any
named target, so a read-only role may unpack outside the repo (`tar -xf a.tar -C /tmp/x`) and not into it; any
other extract or sync stays a write only the run can tell. So does one the folder cannot be trusted for: a variable
that adds options (`TAR_OPTIONS`, `UNZIP`, `UNZIPOPT`, on the line or in the hook's environment; rsync's popt
aliases, when `~/.popt` or `/etc/popt` exists), a symlink or junction already under the folder (up to 5,000
entries are walked; more counts as a link), or another command on the line that could make one (only `mkdir`, `cd`,
`ls`, `echo`, `rm` and a few other plain commands may share it: `mkdir -p /tmp/x && tar -xf a.tar -C /tmp/x`),
or a program that runs the tool (`env`, `sudo`, `nice`, `timeout`, `npx`). Variable names are read after the
shell removes quotes (`env TAR_"OPTIONS=-P" tar ...`). A `-C` inside a group or an old-style bundle (`tar xCf`)
or attached to its option (`unzip -d/tmp/x`) is not read.
A tool's own config file (`~/.curlrc`, a formatter's settings) is not read, so what it adds to the
command line is not seen.
For the writing agents a target only the run can tell (`> "$OUT"`, `rm $(...)`, `xargs rm`, `find -delete`,
`git format-patch` into the current folder, the commands above) and a
git command that rewrites the tree (`git checkout main`, `git stash`) pass, because their lane check
still diffs what the command did. A read-only agent is meant to change nothing, so `scope none` denies
both up front rather than leave them to its lane check at Stop, and allows every write outside the repo, such as a test log in a temp folder.
Of git it allows the commands and forms that only read (`log`, `diff`, `config --get`, `remote -v`, `stash list`); one the hook does not
know, such as an alias, is refused as a write only the run can tell ([#632](https://github.com/PIsberg/speckit-agents/issues/632)). A command it
cannot finish reading (nested more than 8 levels) is denied. It is still not a shell: what an
interpreter writes (`node -e`, `python -c`, a package script) is not seen, which is why the lane
check stays, for the read-only agents too: `lane none` at their Stop counts every file they changed
([#412](https://github.com/PIsberg/speckit-agents/issues/412)). Each Bash call of a team agent starts one more hook process: 64 ms in a Spec Kit repo
for a command with a `cd`, a pipe, a `tee` and a `sed -i`, and 45 ms outside one (mean of 20 runs
each, p90 68 ms and 49 ms, Windows, 2026-10-31).

### The audit gate

When spec-auditor reports, a hook reads the last `VERDICT:` line from the report and stores it
with a fingerprint. In an interactive session the report is the `message` of the
`SubagentHandback` tool, read by a PreToolUse hook as it is sent; under `claude -p` it is the
agent's last message, read by the Stop hook. The fingerprint is a SHA-256 of the constitution,
`spec.md`, `plan.md` and `tasks.md`.

The gate recomputes the fingerprint on every check. Any edit to those four files after a PASS
voids it, so the auditor has to look again. Task checkboxes are normalised before hashing, so
ticking `- [X]` while implementing does not.

Each launch of a team role from the main session writes a team record for its session. With a
`Team:` line that lacks spec-auditor it says so (`speckit-team: team for this session: ...; audit gate
off, spec-auditor is not in the team`), and test-writer and implementer of that session skip the
audit check. A launch with no `Team:` line, or one naming a non-role, records the full team. A
record that cannot be read and a record of another session leave the full gate on, and launches of
other agents (an Explore agent, `patcher`) or agents launched by a subagent change nothing.

Within one request the team never loses spec-auditor, nor security-reviewer, whose `VERDICT: PASS` on the
spec the architect waits for ([#625](https://github.com/PIsberg/speckit-agents/issues/625)): once the
record has one of them, a later `Team:` line without it changes nothing (`speckit-team: the Team line drops spec-auditor, which this request's
team has; the audit gate stays on`), so a main session that meets the gate cannot talk its way past
it by rewriting the line ([#101](https://github.com/PIsberg/speckit-agents/issues/101)). A request
starts when you type `/speckit-team`, which removes the session's record. Typed as
`/speckit-team --team noagents`, it records that no agent runs, and that is the only record a typed
`/speckit-implement` or Claude's `speckit-implement` call reads: they pass without an audit until
your next `/speckit-team` or a launch of a team role.

Two `VERDICT: FAIL`s in a row on one feature (a PASS clears the count) stop the next spec-auditor launch
(or `speckit-role-spec-auditor` call, [#353](https://github.com/PIsberg/speckit-agents/issues/353)):
the hook refuses it and names the command that lets one audit through, `audit --approve`. The skill runs
that command only after you answer yes to AskUserQuestion, and the approval covers one launch, kept by
the launch's `tool_use_id`: with the team installed for you and in the project, Claude Code runs the
gate once per install, and both let that launch through
([#304](https://github.com/PIsberg/speckit-agents/issues/304)). The
count and the approval are kept under `audit/` in the state directory. The hook cannot tell your yes
from a model's: that part is the skill's rule. So is a contested finding going to you unjudged: no
hook holds it, and the scored case `contest` measures it
([#242](https://github.com/PIsberg/speckit-agents/issues/242)): 6 of 6 runs launched no agent on
2026-11-08.

The active feature comes from `.specify/feature.json`, which Spec Kit maintains. Its
`feature_directory` may be relative to the repo or absolute; either way it must name a folder
inside the repo, or the gate stays closed.

### The retry limit

An implementer that cannot make its tests pass will otherwise keep trying small tweaks, and each
attempt costs a full agent run. So every implementer report ends with `RESULT: GREEN` (the tests
it ran pass: those that cover its change, and in the last round the full suite), `RESULT: RED`
(anything else) or `RESULT: STUB` (the signatures-only pass described under
[Building in slices](#building-in-slices)). The `result` hook counts them per feature: GREEN resets
the count, STUB leaves it, RED adds one, and a report that still has no `RESULT:` line after one
request counts as RED. A handback and the Stop that follows it are one
attempt, not two. An implementer the main session resumes with SendMessage, against the skill's
rule of a fresh agent per round, keeps its `agent_id`; its next tool call closes its last report, so
each later report is counted too, and a GREEN from it resets the count
([#370](https://github.com/PIsberg/speckit-agents/issues/370)). The same reset keeps the `ends`
checks (the drift check on spec-gatekeeper's `APPROVED`, test-writer's RED-fault and cited-ID checks)
running on a resumed agent's later reports. A report that comes with no tool call before it is a new one too
([#394](https://github.com/PIsberg/speckit-agents/issues/394)): every hand-back is a new report, and a Stop repeats
one only right after a hand-back or when the agent's transcript and last message are those of the Stop that was
counted, so spec-gatekeeper and security-reviewer, which hook only Bash, are checked again when resumed, and so is
an agent under `claude -p`, where reports come at Stop. A report made while the audit gate is closed is not counted: that implementer
never got to work.

After 3 REDs in a row, `gate retries` denies the implementer every tool except reporting back,
and says why. Under `--team skill-agents` the gate denies the next `speckit-role-implementer` Skill
call instead, with the same text ([#341](https://github.com/PIsberg/speckit-agents/issues/341)). The count belongs to the plan and tasks it was made on (the audit fingerprint), so
the way forward is to send the failing task to the architect: the revised `plan.md` or `tasks.md`
needs a new audit and starts the count from zero. Or the user decides, and to retry unchanged
deletes `.git/speckit-team/retries/<feature>.json`. In a run whose team has no architect, the
denial says the user decides, since nobody is there to rethink the plan
([#106](https://github.com/PIsberg/speckit-agents/issues/106)). A retry record that cannot be read keeps the
gate shut, like an unreadable verdict. Two implementers that report at once, as side-by-side slices do,
both count: the record is changed under a lock file (`retries/<feature>.json.lock`, taken over after 10 s
if a process died holding it) and written whole through a rename, so a gate reading it never meets half
a file ([#376](https://github.com/PIsberg/speckit-agents/issues/376); before, 4 and 5 of 12 trials lost a
RED). The limit is `MAX_RED` in `hooks/speckit-team.mjs`
([Customising](#customising)).

### The lane check

The write hooks see `Write`, `Edit` and the writes a Bash command names
([What a scope rule reads in a Bash command](#what-a-scope-rule-reads-in-a-bash-command)), but a
script or an interpreter run through Bash can change files no command names. So as the agent starts, the `start` entry
records its starting commit and the files already dirty. When the agent stops, `lane` diffs everything since then, committed or not, and
blocks the stop if any changed file is outside the lane. The agent is told which files to restore.
Files that were dirty before the agent started are ignored. If the agent stops a second time with
the problem still there, the hook lets it finish with a WARNING rather than loop. The count is the
lane check's own (`agents/<id>.lane-asked`), not Claude Code's `stop_hook_active`, which stays true
for the rest of a turn another Stop hook continued: a test-writer sent back by `ends`, or an
implementer by `result`, that then wrote outside its lane was only warned
([#375](https://github.com/PIsberg/speckit-agents/issues/375)).

Every agent with a lane check gets its record from the `start` entry in `settings.json` as it starts.
For test-writer, implementer and load-tester the gate used to take it at their first tool call, and a first call whose
hook did not finish (past its timeout the host lets the call through) left none, so the lane check at Stop said
nothing ([#587](https://github.com/PIsberg/speckit-agents/issues/587)); the gate still takes it for a worktree launch, in
the agent's own tree, and a lane check with no record now says it could not run. It says the same when git
cannot list the changed files (a broken index), as do the uncommitted-tree check, the check for uncommitted test files
before implementer, and the fast track, which refuses the call; a list longer than 1 MiB, such as an untracked folder
no `.gitignore` names, used to be read as no change at all. product-owner
and architect work before the audit and have no gate, and `lane only` at their Stop holds them to the prefixes of their `scope only`
rule (`specs/` and `.specify/feature.json`; `specs/` and `CLAUDE.md`), whatever wrote the file
([#88](https://github.com/PIsberg/speckit-agents/issues/88)). It costs one hook process per launch
of either, not one per tool call.

The read-only agents (spec-auditor, spec-gatekeeper, security-reviewer) start the same way, and
`lane none` at their Stop counts every file they changed, since their lane is no file at all
([#412](https://github.com/PIsberg/speckit-agents/issues/412)). `scope none` already denies the
Bash writes it can read, so this catches the rest: an interpreter or a package script
(`node -e`, `npm run format`), or a link to the repo made after the check ran
([#404](https://github.com/PIsberg/speckit-agents/issues/404)). spec-auditor and security-reviewer
are sent back once, like the writers. spec-gatekeeper runs the repo's tests, whose output must never
block its close (`specs/009-skill-agents-team/plan.md`, D7), so it is only warned, and `relay` hands
the warning to the main session. A file git ignores (a test log, a coverage folder) is no change.
The same holds for the three role skills in `--team skill-agents`.

The same Stop reads the files the agent changed for secrets
([#489](https://github.com/PIsberg/speckit-agents/issues/489)): a private key, a GitHub, GitLab, Slack, Google, Stripe (live),
AWS or Anthropic token by its fixed prefix, or a `.env` file. The agent is sent back once, and what it leaves is named in a
`WARNING`; spec-gatekeeper is only warned. A role of `--team skill-agents` or `hybrid` is held the same way, at the call that
closes it or at Stop, and the fast track refuses the change until the secret is gone. Test files and docs are not read, and a
password with no known form is not found: it catches a slip, and does not replace a secret scanner.

### Test files

A path counts as a test if it matches one of:

- a directory segment `test/`, `tests/`, `__tests__/`, `testing/`, `testdata/`, `fixtures/`, `e2e/`, `spec/`
- `src/it/`, `src/integrationTest/`, `src/testFixtures/`
- `test_*.py`, `*_test.{go,py,rs,exs,dart,c,cc,cpp}`, `*.{test,spec}.{js,ts,jsx,tsx,mjs,cjs,mts,cts}`
- `*{Test,Tests,IT,Spec}.{java,kt,kts,groovy,scala,cs}`, `*_spec.rb`, `*Test.swift`, `*Tests.swift`

Plus every regex line in the repo's `.specify/test-paths`, less every path a `!` line there takes out
(see [Customising](#customising)).

### State

Verdicts, retry counts, the gatekeeper's last word and per-agent start points live in
`$(git rev-parse --git-common-dir)/speckit-team/` (`verdicts/`, `retries/`, `ends/` per feature, where
an `APPROVED` the drift check or the uncommitted-tree check turned down is a `REJECTED` with `claimed`, `drift` and, for the second, `uncommitted` fields, `gate-output/` per feature: the lockfiles a spec-gatekeeper run's gates wrote, with their hashes, exempt from that check in the feature's next run while it starts from them unchanged (#573),
`agents/` (spec-gatekeeper's own start record among them, `<id>.gate-start.json`; an agent's lane start record names the tree it was taken in, and `<id>.lane-done` marks a lane check that ran, #587), `team/`: one small record per session that launched a team role or typed
`--team noagents`, rewritten whole by a rename at each launch, as `role/` and `verdicts/` are, so a background agent's gate never reads it half-written; on Windows a state file another process holds for a moment is read again for up to 250 ms instead of being taken as missing ([#583](https://github.com/PIsberg/speckit-agents/issues/583)), `launches/`: the task IDs and stub/worktree flags of the main session's implementer launches, never the prompt's text, until an implementer's SubagentStart claims one (#463), `notices/`: what a subagent's hooks said, per session, until the `relay` entry hands it to the main session, and `role/`: the role acting in a `--team skill-agents` or `--team hybrid` session (for implementer, the task IDs and stub/worktree flags of its call's `args`, never their text, #479), with the claims that keep each of its Stops to one send-back however many role skills the turn loaded, [#284](https://github.com/PIsberg/speckit-agents/issues/284)). The fast track adds `patch/`, one start record per run (and, after a hand-back, a `<key>.handback.json` that says only whether its report had a `No test:` line, [#354](https://github.com/PIsberg/speckit-agents/issues/354)), and `patch-accepted.json`, one
per worktree under `$(git rev-parse --git-dir)/speckit-team/`, which exists only while the last
check accepted the run. Both are safe to delete. The fast track never writes `verdicts/`,
`retries/` or `ends/`. Files under `agents/`, `team/`, `project/`, `module/`, `choice/`, `reports/`, `tests-held/`, `launches/`,
`notices/`, `role/`, `patch/` and `patch-clean/` older than 30 days
are removed at the next agent launch, at most once a day (`.pruned` records when); `verdicts/`, `retries/`,
`ends/`, `audit/`, `security/`, `load/` and `gate-output/` hold a feature's standing and are never pruned
([#380](https://github.com/PIsberg/speckit-agents/issues/380); one checkout had 147 files in `agents/` after 6
weeks). That is inside `.git`, so it is never committed, and it is shared by every worktree of
the repo, which lets parallel implementers in worktrees pass the same gate.

### Context budget

Every agent starts from nothing, 11k to 14k tokens before it reads a file, your `CLAUDE.md` files
included except in the three that cannot write, and the main session
re-reads its whole context with every response. So the skill launches a fresh agent for every
phase, passes each only what its Inputs section lists, caps every report, launches in the
foreground and asks for a fresh session; the architect reads each file once and writes each fact
once. Four full headless runs of a small feature cost $1.83 to $3.98, and one fast-track run
$0.064. The runs, what each cost, and which rule each finding led to are in
[Measurements](docs/measurements.md).

The architect checks every MUST rule of the constitution against its tasks before it reports, a rule
that came from three first audits failed on one rule of this repository's constitution. On a second
constitution with five rules the request does not mention, the first audit passed in 6 of 6 runs with
the check and 3 of 3 without it, every rule built either way, and the architect read 0.23M to 0.50M
with it and 0.24M to 0.27M without (2026-11-20, [#42](https://github.com/PIsberg/speckit-agents/issues/42),
[the runs](docs/measurements.md#the-constitution-self-check-on-another-constitution-42)). The check stays:
nothing shows it costs a round, and the case it was written for is one this constitution does not have.

Your personal `~/.claude/CLAUDE.md` reaches no agent: every agent declares `omitClaudeMd`, and the
hook gives the agents that write only the project's files
([#268](https://github.com/PIsberg/speckit-agents/issues/268)). Before that, a 19,610-byte personal file
came to an estimated 8% to 9% of a full run's input in the writers alone
([the measurement](docs/measurements.md#your-personal-claudemd-in-the-agents-that-write)). Your main
session still loads it. To leave it out of one repository's sessions, put the file's absolute path,
with forward slashes, in that repository's `.claude/settings.local.json`:

```json
{ "claudeMdExcludes": ["C:/Users/you/.claude/CLAUDE.md"] }
```

### Foreground launches

A background launch returns only a receipt, and the main session then spent a request that did
nothing but wait for the agent, re-reading its whole context to do so. So the skill launches every
agent in the foreground, and the report comes back with the Agent call (as its result or, in an
interactive Claude Code 2.1.296 session, as the agent's own message, which the result points to):
1.5 main-session requests per agent instead of 2.4, and 63k of main-session input per agent
instead of 153k. The runs behind those figures, and what makes them a rough comparison: [Measurements](docs/measurements.md#foreground-launches-the-runs-and-the-checks).

An interactive session needs one setting for this. Claude Code 2.1.296 turns on fork subagents by
default in an interactive session (not under `claude -p`, where the measured runs were made), and
with them on its Agent tool has no `run_in_background` parameter at all: every agent runs in the
background, whatever the skill passes. `CLAUDE_CODE_FORK_SUBAGENT=0`, in the shell or under `env`
in a `settings.json`, turns them off, and the foreground launch comes back; it also takes away
Claude Code's own `fork` agent type. To keep that to the repositories where you run the team, put
it in the project's `.claude/settings.json`:

```json
{ "env": { "CLAUDE_CODE_FORK_SUBAGENT": "0" } }
```

To turn them off for every project instead, `node install.mjs --no-fork` writes the same line
into the `settings.json` of your Claude config directory, and Claude Code's `fork` agent type is
then gone everywhere. It writes it only where no value is set, records in its manifest that it did,
and `--fork` or `--uninstall` removes it again only while it is still that `"0"`
([#78](https://github.com/PIsberg/speckit-agents/issues/78)).

This repository commits exactly that, since the team builds its own features here. The skill
checks its Agent tool at the start of a run and tells you once if the parameter is missing. This
surfaced while recording the README's GIFs
([#64](https://github.com/PIsberg/speckit-agents/issues/64)). Checked against a fake API at no cost, in an interactive session and under `claude -p` ([the checks](docs/measurements.md#foreground-launches-the-runs-and-the-checks)). Three tests in [`test/e2e.test.mjs`](test/e2e.test.mjs) pin
the same behaviour under `claude -p`, the third that a project's `.claude/settings.json` wins over
`CLAUDE_CODE_FORK_SUBAGENT=1` in the environment. With fork subagents on, the waiting cost 14.45M
of input, 24% of the main session, in the one interactive run measured
([Feature 003](docs/measurements.md#feature-003-interactive)). On one small feature, interactive, Claude
Code 2.1.329, the setting halved the main session's work: with fork subagents off (2 runs), 16 and 17
main-session responses, 0.74M of main-session input each, no response that only waited; with them on
(1 run), 31 responses, 1.17M, of which 7 waiting responses read 0.44M (37%)
([Interactive, fork subagents on and off](docs/measurements.md#interactive-fork-subagents-on-and-off),
[#66](https://github.com/PIsberg/speckit-agents/issues/66)).

While a foreground agent runs, the main session waits for it, so in an interactive session it
answers what you type only after the agent reports. Between the stops listed above the skill never
waits for you anyway. When you choose side by side, agents for `[P]` slices are launched together
in one message, and Claude Code runs them side by side: in a check against a fake API, two agents
each running a 4 s command sent their first requests 35 ms apart (28 ms in worktrees), and the main
session's next request came only after both had reported
([#40](https://github.com/PIsberg/speckit-agents/issues/40), [Parallel slices](#parallel-slices)).

## Customising

- **Test layout the patterns miss:** add one JavaScript regex per line to `.specify/test-paths`
  in that repo. Lines starting with `#` are comments. A line that is not a valid regex stops
  test-writer and implementer from writing anything until it is fixed, and the message names it.
- **Production code in a folder the patterns call tests** (a Python package's `testing/` module, an
  OpenAPI document under `spec/`, seed data under `fixtures/`, an `e2e` workspace package): a line
  starting with `!` takes every path its regex matches out of the tests, after all the patterns that
  add, built-in or yours, so a test file under that folder stops being a test too
  ([#372](https://github.com/PIsberg/speckit-agents/issues/372)). The lanes, the fast track's budget
  and the drift check all read it. A bare `!` is refused like an invalid line.

  ```
  # golden files are tests too
  ^checks/golden/
  # our OpenAPI document is production code
  !^api/spec/
  ```

- **The fast track's limits:** `PATCH_LINES` (30) and `PATCH_FILES` (2) in
  [`hooks/speckit-team.mjs`](hooks/speckit-team.mjs); `PROTECTED` there is the table of protected
  paths ([The fast track](#the-fast-track)), `OWN_SOURCES` the team's own sources (protected only in
  this repository), and `HISTORY_SUBCOMMANDS` the git subcommands `patcher` may not run.
  `.specify/test-paths`, as committed at the start commit, also decides what the budget counts as a
  test, so commit a change to it before a run.
- **Models:** edit `model:` in [`agents/*.md`](agents/) and rerun the installer. Use `inherit` to
  follow the session's model.
- **Agent colors:** `color:` in `agents/*.md`. The board mod draws each role in the same color
  from its own copy, `ROLE_COLOR` in
  [`mods/speckit-board/hooks/model.ts`](mods/speckit-board/hooks/model.ts); change both (`npm test`
  checks that they agree).
- **More or fewer implementer attempts:** `MAX_RED` in
  [`hooks/speckit-team.mjs`](hooks/speckit-team.mjs) (default 3), and `MAX_RED` in
  `mods/speckit-board/hooks/model.ts`, which the board's retry meter counts to.
- **A stricter or looser PASS:** spec-auditor's "Verdict" section in
  [`agents/spec-auditor.md`](agents/spec-auditor.md). By default only CRITICAL and HIGH findings
  fail an audit.
- **How much design the architect adds:** step 2 of [`agents/architect.md`](agents/architect.md)
  asks for the minimal design and no recovery machinery unless a requirement or constitution rule
  demands it.
- **Edit the source, not the installed copy.** Installed files carry a
  `speckit-agents: managed by install.mjs` marker, and the next install overwrites them.

## Board mod (experimental)

> [!WARNING]
> The board is a working prototype for features 001 and 002, not their implementation, and it is
> retired once feature 001's view ships ([#11](https://github.com/PIsberg/speckit-agents/issues/11)).
> See [Status and retirement](#status-and-retirement).

[`mods/speckit-board/`](mods/speckit-board/) is a Claude Code mod (a plugin of function hooks, the
early-access plugin API of Claude Code 2.1.293) that shows where the active feature stands while
the team works: a band above the prompt, a pane, and a status line.

![The board while implementer runs: the pane docked beside the transcript, the band above the prompt and the status line under it](docs/media/board.png)

### Installing the board

The board needs Spec Kit and Claude Code, not the team. Without the team it draws what the Spec Kit
files show. Two commands install it from GitHub:

```sh
claude plugin marketplace add PIsberg/speckit-agents
claude plugin install speckit-board@speckit-agents --scope user
```

Update it with `claude plugin marketplace update speckit-agents`, not `git pull`.

With the team, the installer does the same on request:

```sh
node install.mjs --board        # install it, for every repo and session
git pull                        # update it: then /reload-plugins, or start a new session
node install.mjs --no-board     # remove it, keep the team
```

`--board` hands the work to Claude Code's own [plugin](https://code.claude.com/docs/en/plugins)
commands, in the same config directory, with this checkout as the marketplace (the repo
root holds [`.claude-plugin/marketplace.json`](.claude-plugin/marketplace.json), a marketplace
named `speckit-agents`).
Because the marketplace is a folder, Claude Code reads the mod from `mods/speckit-board/` in place
rather than from a copy, so an update is a `git pull` with no reinstall; `claude plugin list` shows
the folder as `Read from:`.

The installer remembers the board, so a plain rerun keeps it, and `--uninstall` removes it with the
team. `--uninstall` and `--no-board` remove the board only when the installer installed it, and its
marketplace only if the installer added it: a board you installed yourself, from the GitHub
marketplace, stays. The board is read from the
checkout the installer last ran from, as the team's files are copied from it: after moving the
checkout, or to run the board from another clone or worktree, rerun the installer there and it
points the board at that folder.

### Trying it for one session

To try it for one session without installing it, load it from the folder instead. If it is
installed as well, the `--plugin-dir` copy replaces the installed one for that session (Claude
Code logs `Plugin "speckit-board" from --plugin-dir overrides installed version`), so it never
runs twice.

```sh
cd <your Spec Kit repo>
claude --plugin-dir <path to this checkout>/mods/speckit-board
```

### What it draws

- **A band above the prompt**: the feature, the six phases (spec, plan, tasks, audit, build,
  verify) as `✓` done, `◐` active, `○` to do, `⊘` blocked, `✗` failed, `↻` stale, a task
  progress bar, `RED n/3` once implementer has reported RED on the current plan, and the team
  agent at work with a spinner and its running time. It stays one row: where the row is short it
  drops, in this order, the other phases' names, the bar, the buttons and the other phases' glyphs.
  The current phase keeps its name. The buttons are `board`, `clear` and `hide`; on a short row
  they drop in the order `hide`, `clear`, `board`.
- **The session's context, tokens and cost**, after the task count and `RED n/3`: a context bar and
  its percentage (`████░░░░ 50%`), the tokens in and out (`1.2M in · 45k out`), the cost (`$2.50`)
  and a cost bar against $5.00. ` high` follows a figure from 80% and ` critical` from 95%; an
  unknown figure reads `context n/a` or `cost n/a`, with no bar. A cost the session does not report is
  estimated from the model's list price and marked `est.`, as is any cost on a subscription. On a short
  row the band drops the tokens, then the cost bar, then the cost. The context goes before a button
  does and after the band's other items, so the stats never cost the band a button: beside a docked
  pane it shows `[ board ] [ clear ] [ hide ]` and no context bar, which the pane shows anyway.
  The pane has two rows after the phases, `context` and `cost`, and each ended team agent's row ends
  with its own estimated cost and tokens (`n/a` without usage). The figures are read, never stored.
- **A memory pane and a resume row** (feature 013). `/speckit-board memory` opens a pane with the board's
  memory: the notes you pinned, then the prompts kept with `/speckit-board history on`, newest first, each with
  its age, first line, the progress of its feature's tasks now, and `[ done ]` `[ drop ]` or `[ reopen ]`
  buttons; a long list pages with `↑ n more` and `↓ n more`. From session start to the first prompt the band
  also draws one row above its own: `resume · 2 open · "newest open prompt" · 001-x next T002 Test greet ·
  /speckit-board memory`, cut at the band's width. With the history off it has only the feature and its next
  step; with nothing open and no feature it is not drawn; with an unreadable memory it is that notice. Without a
  Spec Kit board it is the band's only row.
- **With Spec Kit alone** (no team agent has run in the repo), the view has four phases, `spec`,
  `plan`, `tasks` and `build`, read from the feature's files: `spec.md` (draft or approved), `plan.md`,
  `tasks.md` and how many of its tasks are ticked. There is no audit or verify phase, no `RED n/3`,
  no agent item in the band, no Team section in the pane and no `running:` line in the `status`
  answer. The next step names the command to run (`start with /speckit-specify <idea>`,
  `review spec.md, then /speckit-plan`, `run /speckit-plan`, `run /speckit-tasks`,
  `/speckit-implement: T001 ...`, then the first unticked task, then `ready for the PR`). Once a
  team agent has run, the team view above replaces it. The exact texts are in
  `specs/005-standalone-board/contracts/board-text.md`.
- **A pane**, opened with `/speckit-board` or the band's `board` button:
  - the next step: while building, the next open task of `tasks.md`; otherwise what the pipeline
    needs (`spec-auditor: audit spec, plan and tasks`, `re-audit: spec, plan or tasks changed`,
    `ready for the PR`), or which team agent it is waiting for (load-tester, too, once every task is
    done, [#425](https://github.com/PIsberg/speckit-agents/issues/425));
  - the six phases, one a row with its note (`approved`, `PASS`, `edited since PASS`), the build
    row with the progress bar and the retry meter;
  - the team agents of this session, running ones first, each name in its agent file's color, with
    the task its Agent call described: a spinner and the running time while it runs, then its
    report word, how long it took and how long ago it ended. A green `✓` marks the word the role
    should end on (`PASS`, `GREEN`, `APPROVED`, a test-writer's `RED`), a red `✗` one it should not
    (`FAIL`, an implementer's `RED`, `BLOCKED`, `REJECTED`, `killed`, `failed`), and a dim `•` any
    other. The word takes the glyph's color, except that `RED` is always red and `GREEN` always
    green, so a test-writer's `RED` reads `✓ RED` with a green tick and a red word. The latest six
    show, and the rest are counted;
  - the buttons (`refresh`, `all tasks`, `toggle band`, `clear`, `close`), and last the tasks of `tasks.md` by section.
    A finished section, and one not started past the next task, folds to its title and count, and
    `all tasks` unfolds them. The next task is marked `▶`, and a task's `code` is drawn as Claude
    Code draws inline code. A list taller than the rows the pane has left shows a window over it,
    opened at the next task, under one row of paging buttons, `↑ n more` (`u`) and `↓ n more` (`d`);
    the wheel over the pane moves it too, and `all tasks` goes back to the next task. The hotkeys reach
    the pane once it has the keyboard: ctrl+x tab gives it to the band while the band shows buttons, so
    hide the band first (ctrl+x ctrl+a, or its `[ hide ]`) ([live](docs/live-results.md#the-board)). Before, a short
    terminal cut the list off with nothing to scroll ([#346](https://github.com/PIsberg/speckit-agents/issues/346)).
    A body too short for the rows above the list as well drops, in turn, the blank rows between the
    parts, the context and cost rows, the Team rows of finished agents (the running ones and the
    count of the rest stay), and every phase row but the current one, until the paging row and one
    task fit ([#347](https://github.com/PIsberg/speckit-agents/issues/347); seated inline at 100
    columns the pane's body was 8 rows, [live](docs/live-results.md#the-board)).

  Inline above the prompt the pane asks for the rows it draws, rather than the third of the
  terminal it gets unasked.

  A feature the [Jira module](#modules) shaped (its spec has `**Modules**: jira` before the first `## ` heading)
  lists its breakdown in place of the plan's sections: `epic <title>` first, then `Shared work` (the `[SHARED]`
  tasks), each story as `US<n> <title> · <priority>` with its count, by priority then number, and `no story` for a
  task that names none. They fold and page as the sections do. Any other feature, or a spec the board cannot read,
  draws as before (feature 014).
- **A status line**, `001-greet · ○ audit · 0/6 tasks` after the plugin's name, which Claude Code
  puts first, and toasts when the audit passes, fails or goes stale, the retry limit is reached or
  the retry record cannot be read (the gate then blocks implementer, and build shows
  `✗ retry record unreadable`), every task is ticked, spec-gatekeeper approves, or another feature
  becomes the active one.

### Commands

| Command | What it does |
|---|---|
| `/speckit-board` | opens the pane, as the band's `board` button does |
| `/speckit-board refresh` | re-reads the files; after a clear it brings the board and the band back, as the pane's `refresh` button does |
| `/speckit-board band` | hides or shows the band |
| `/speckit-board clear` | removes the finished agents' rows, as the `clear` button does. With no team agent running it also empties the pane (no phases, next step or tasks, only `refresh` and `close`) and removes the band; a running agent keeps its row, the pane and the band. The next team agent, or `refresh`, brings them back; the 4-second poll does not. It changes no file under `.git/speckit-team/`, no spec file, and not the status line |
| `/speckit-board memory` | opens the memory pane and answers the memory as text, one line a row |
| `/speckit-board history` `on` or `off` | starts or stops keeping the first line (at most 120 characters) of each prompt you type; off by default, and `off` keeps what is there |
| `/speckit-board mark` `<id> <status>` | a prompt becomes `open`, `done` or `dropped`, a note `open` or `done`, as the pane's buttons do |
| `/speckit-board note` `<text>` | pins a note of at most 200 characters |
| `/speckit-board unpin` `<id>` | removes a note |
| `/speckit-board forget` | deletes every kept prompt and note; with an unreadable memory file it writes an empty one over it |
| `/speckit-board status` | answers with the board as text (the status line, the phases, the next step, the agents at work, and a last `stats:` line with the band's stats), which a headless `claude -p` prints as well and the model reads |

The command runs at once, also during a turn: with its agents in the foreground
([Foreground launches](#foreground-launches)), `/speckit-team` runs a whole pipeline in one turn,
and a command that waited for the turn opened the board only once the run was over.

### Where it reads its state

It reads what the guardrails already keep, so it cannot disagree with the gate:

- **Which view.** The team view once a team agent has run in the repository (a verdict, retry or
  gatekeeper record under `.git/speckit-team/`, or a team agent seen this session starting on that
  feature of that repository, [#97](https://github.com/PIsberg/speckit-agents/issues/97)); otherwise
  the standalone view. The rule is `isStandalone` in `mods/speckit-board/hooks/model.ts`.
- **Notices.** When there is nothing to draw, the board says why in one line instead of staying
  blank: no `.specify/` (`Spec Kit is not set up here`), no active feature, an unreadable or
  non-JSON `.specify/feature.json`, or a feature folder that does not exist. It also works in a
  Spec Kit folder that is not a git repository, finding `.specify/` in the current directory or an
  ancestor.
- **Unreadable files.** A `spec.md`, `plan.md` or `tasks.md` that exists but cannot be read shows
  `✗` with the note `unreadable` on its phase and `cannot read <file>` as the next step, in both
  views.
- **The memory.** One file, `board-memory.json` under the repository's `.git/speckit-team/`, read again before
  every change and written by the mod only (not in `$.store`, plan D3): at most 200 prompts and 50 notes, version 1. At the limit the oldest `done` or `dropped` entry goes; when every one is `open` the oldest open one goes and a toast names it (`memory full: dropped open n1 "..."`), for a note as for a prompt (until 2026-12-08 the 51st open note dropped the oldest without a word).
  A git repository without `.specify/` keeps it too, and the memory commands work there. Outside git (#548) each folder
  (the Spec Kit folder, else the session's folder) keeps its memory in the Claude Code config folder
  (`CLAUDE_CONFIG_DIR`, else `%USERPROFILE%\.claude` on Windows, else `$HOME/.claude`): `speckit-board/memory/<hash>.json`,
  named by the first 16 hex digits of the SHA-256 of the folder's path (a Windows path in lower case with forward
  slashes), with `<hash>.folder` beside it naming the folder. At each session start the board checks up to 20 of those
  folder files, from a place that moves with the clock, and removes a memory only when its folder is gone and the
  folder above it exists and is not empty: an unplugged drive, or a mount point left empty by an unmounted volume,
  keeps it. A folder directly under `/` (`/proj`) and a drive root itself are never removed; `C:\proj` can be. A memory that cannot be
  removed keeps its folder file for the next try. Claude Code before 2.1.333 has no file removal, so there they stay.
  Inside a git repository whose git gives no `.git` folder (not installed, timed out, or refused the repository),
  there is no memory (`no memory here: this folder is in a git repository, but git gave no .git folder for it ...`),
  not a second one in the config folder; with neither git nor a config folder to find, none either (`no memory here:
  not a git repository, and none of CLAUDE_CONFIG_DIR, USERPROFILE or HOME is set to find the Claude Code config
  folder.`). Every memory command answers that line, with or without `.specify/`. `forget` empties the memory and
  keeps its files. A file the board cannot read,
  or of another version, is never overwritten: the pane and the resume row say so, and `forget` starts it over.
- **Usage.** `$.session.usage()`, read at the start, on the 4-second poll and after each turn (one read at a time), and each `turn.complete`'s `usage`, summed per model for the token counts, the estimate and each agent's row.
- **Files.** `.specify/feature.json`, the feature's `spec.md`, `plan.md` and `tasks.md`, and the
  verdict, retry and gatekeeper files under `.git/speckit-team/` ([State](#state)).
- **A current audit.** An audit counts as current only while the files' fingerprint matches the
  one recorded with the verdict, computed exactly as `hooks/speckit-team.mjs` does
  (`test/board-mod.test.mjs` holds the two together). A verdict on files since changed, a FAIL as
  much as a PASS, shows `↻` (stale): those files have not been audited, and what they need is the
  next audit.
- **An agent's report word.** It comes from what the agent handed back through `SubagentHandback`
  (how an interactive session's background agents report), or else from its last message, as the
  hook reads it.
- **When an agent is finished.** An agent counts as finished only once the team's own stop checks,
  which run after the mod, have let it stop: one they send back to add its verdict or restore its
  lane keeps its spinner, and the verdict, RED or gatekeeper word they record as it stops shows at
  once rather than at the next poll. Claude Code adds an agent's frontmatter Stop hooks as session
  hooks, and live they still ran inside the mod's `next()` (see [Verified](#verified)). An agent
  that is stopped or fails ends without a `SubagentStop` (both seen live), so the 4-second poll
  also reads Claude Code's own agent list and ends a row the list calls `killed` or `failed`, with
  that as its word.
- **The verify step.** It reads the spec-gatekeeper's word from the file the hook's `ends` check
  writes once it accepts the report, so it updates even when the mod was reloaded or not loaded
  while the gatekeeper ran; it falls back to the word the mod saw at the agent's stop, kept in its
  plugin store, and that only from a last line that is exactly `APPROVED` or `REJECTED`, the line
  `ends` accepts. The store is the user's, shared by every repository, so the word is kept per
  repository and with the time it was given, as the hook's record is. Either word counts only while
  the audit is current and was recorded after the PASS; otherwise verify shows `↻` (stale),
  because the gatekeeper judged files that have since changed.
- **When it refreshes.** Every 4 seconds, after each turn, and when a team agent starts or stops.
  On startup it toasts either the feature it found (`<feature>. /speckit-board opens the board`) or
  the notice that says why there is none (no `.specify/`, no active feature, an unreadable
  `feature.json`, a missing feature folder), so a loaded mod with nothing to show is not mistaken
  for one that did not load.

### Status and retirement

It reads files directly rather than the documented activity stream that
[feature 001](specs/001-agent-activity-feed-and-pane/spec.md) specifies for its own view (FR-016),
and it covers part of what [feature 002](specs/002-switchable-rich-view/spec.md)
([#3](https://github.com/PIsberg/speckit-agents/issues/3)) specifies for the rich view. The owner
decided on 2026-10-08 ([#11](https://github.com/PIsberg/speckit-agents/issues/11)) that it stays a
working prototype for those two features, not their implementation: its layout (phase track, task
progress, retry meter, agent rows with their report word) is input to feature 002's spec, and the
mod is retired once feature 001's view ships. Until then it is kept working and installable, and
feature 001's spec is not changed for it, so FR-016 binds 001's own view and not this mod.

Retiring it means removing:

- `mods/speckit-board/` and the repo's `.claude-plugin/marketplace.json`;
- `--board`/`--no-board`;
- the fingerprint and color twins in `test/board-mod.test.mjs`;
- the board tape, its staging in `record.mjs` and its screenshot in `docs/media/`.

`--uninstall` and `--no-board` should keep working for one release after that, so existing
installs can still remove it.

### Verified

The stats are held by the mod's unit tests; the hand check in `specs/010-context-cost-stats/quickstart.md` has not been run.

**Automated.** `claude plugin validate` and `claude plugin test` (289 tests, both run by `npm test`,
in CI on Linux, macOS and Windows), and `tsc` on the mod against the types Claude Code lays beside
it (a CI step on Linux, since `npm test` needs no network). `--board`, a rerun, `--no-board` and
`--uninstall` run the real `claude plugin` commands against throwaway config dirs in
`test/install.test.mjs`, which checks that the mod is read from this checkout and that uninstall
restores `settings.json` byte for byte. The standalone view, the notices and the unreadable-file cases are covered by the mod's unit tests
and by `test/install.test.mjs` for the board-only install. One end-to-end test loads the mod with
`--plugin-dir` in a headless session against the fake API ([End-to-end tests](#end-to-end-tests)),
so CI sees on Linux, macOS and Windows that Claude Code starts it, that it sets its status line and
raises its startup toast, and that `/speckit-board status`, `clear` and an unknown argument answer
at 0 turns ([#19](https://github.com/PIsberg/speckit-agents/issues/19)). `docs/media/board.png`
was recorded on 2026-10-17 (Claude Code 2.1.302): the pane's `[ clear ]` button
([#84](https://github.com/PIsberg/speckit-agents/issues/84)) and test-writer's `RED` drawn red beside
its green tick ([#82](https://github.com/PIsberg/speckit-agents/issues/82)).

**Live.** On Windows, interactive and headless, and headless on Linux, 2026-10-08 and 09, and
headless on Windows on 2026-10-11 for the board-only install and the `clear` argument. On
2026-10-12, in an interactive session on Windows that vhs drove against a fake API at no cost,
`[ clear ]` in the band and in the pane cleared the agent rows and the band without changing a state
file, and a new team agent brought both back within 4 s (feature 004's checks L3 to L6); a click on
the band's `[ clear ]`, sent as the mouse report a terminal sends for one, did the same. On
2026-10-23 (Claude Code 2.1.309, Windows, both variants of `tools/live-board.mjs`) the clear also
emptied the pane of its phases and tasks, leaving `cleared; refresh or the next team agent brings it
back` and `[ refresh ] [ close ]` ([#150](https://github.com/PIsberg/speckit-agents/issues/150)); a
first wording of both lines wrapped at 140 columns and failed L4.
[`tools/live-board.mjs`](tools/live-board.mjs) repeats those checks, and CI runs it on Linux
and macOS for every pull request ([CI](#ci)). The record is below. **Not seen live:** the status line updating
within the 4-second poll without a command.

The memory pane and the resume row were seen live by `node tools/live-board.mjs memory` (checks M1 to M4: a prompt
typed in the session is an open row in the pane, and a scroll key moves a list too long for it; before that prompt is
sent the band draws the resume row with the seeded memory's open count, its newest open prompt and the feature's next
step, and once it is sent the row is gone, [#545](https://github.com/PIsberg/speckit-agents/issues/545); CI runs it on
Linux). The Jira module's breakdown is checked the same way by `node tools/live-board.mjs breakdown` (B1 to
B4: on a feature whose spec has `**Modules**: jira`, the pane lists the epic, `Shared work` and the stories by priority,
each with its count, puts the next task under its story and draws no phase heading, and a task ticked from Claude
Code's `!` shell raises its story's count, [#604](https://github.com/PIsberg/speckit-agents/issues/604); CI runs it on
Linux).

The record: [Live results, The board](docs/live-results.md#the-board).

## Verifying

### Test suite

`npm test` runs 1114 tests:

| Suite | Tests | What it runs |
|---|--:|---|
| [`test/hook.test.mjs`](test/hook.test.mjs) | 379 | the hook, fed hook JSON on stdin, against throwaway git repos: every mode but `patch`; a shell command marked as PowerShell's read with PowerShell's words (#541) |
| [`test/hook-patch.test.mjs`](test/hook-patch.test.mjs) | 90 | the same for the fast track's `patch` mode |
| [`test/hosts.test.mjs`](test/hosts.test.mjs) | 44 | the host edge of feature 011: every mode answers alike with no host flag and with `--host claude`, from a copy of `hooks/` that has no hosts module; the hook's answers as Claude Code, Codex and Antigravity read them, with an explicit allow for Antigravity on every path the hook has no objection on; an unknown host; Codex's recorded payloads translated in (a launch, a patch by either route, a typed command) and the `role` mode that runs a role's own commands on them, each deciding as it does on Claude Code; what Antigravity's recorded payloads carry; a role held to its tools line, a launch that hands over the conversation, a patch command in a form the reader does not take, a call run from another folder, a role judged in the folder it started in, a tool named like an agent tool, the fast track's budget, a team mode Codex cannot hold, and a Codex shell command marked as PowerShell's on Windows only (#541); and `GUARDRAILS` against README's guardrail table, [docs/hosts.md](docs/hosts.md) and the tests it names |
| [`test/modules.test.mjs`](test/modules.test.mjs) | 32 | feature 014's modules: the shipped Jira module's text, the `module` mode and its refusals, the install of `speckit-modules/`, `check --module`, the `Module:` line's session record and the blocks at `SubagentStart`, and the write guard on the shipped modules (one symlink test needs a symlink, skipped where the OS account cannot make one) |
| [`test/install-hosts.test.mjs`](test/install-hosts.test.mjs) | 40 | `install.mjs --host antigravity` and `--host codex`, against throwaway homes. Antigravity: the agents with their own hooks files, the two-file skill within the host's byte limits, the hook group beside the user's, `check` on missing or changed files and on the release, and `check launch`. Codex: the agents as `.toml`, the skills as Codex reads them, the roles manifest against each agent's frontmatter, the user's `hooks.json` entries kept in place and restored by `--uninstall`, what is refused with nothing written, the user's own model names on the agents of both hosts (#634), that no Claude Code folder is read or touched, and `check` stopping a run whose hooks are not in force |
| [`test/e2e-codex.test.mjs`](test/e2e-codex.test.mjs) | 20 | the real Codex CLI against a fake Responses API, with the team installed by `--host codex`: a refused patch, the audit gate, the verdict, a read-only role, a forked launch, context at a role's start, a report sent back, the skills loaded, the phase text through a role's own shell, a shell command from another folder, the fast track's budget, a team mode stopped at the prompt, a PowerShell write refused before it runs (Windows only, #541), a hook past its timeout (#571), the model a role's requests name (#634), a team installed in the repository, trusted and not, and beside the user's own (#636), a launch that names a folder (#635), and that untrusted hooks run nothing. Every session runs with Codex's plugins off and fails if Codex started its curated plugin sync from github.com (#571). Skipped without `codex` on `PATH` unless `SPECKIT_REQUIRE_CODEX=1`; with `SPECKIT_E2E_NO_HOOK=1` 16 of the 20 fail on Windows (15 of 19 elsewhere, where the PowerShell case is skipped), and the other four, the skills loaded, a role's model, a launch that names a folder and the untrusted hooks, depend on no hook |
| [`test/hook-phase.test.mjs`](test/hook-phase.test.mjs) | 18 | the hook's `phase` command, run from a shell as product-owner and architect run it: on stand-in skills and setup scripts (PowerShell on Windows, bash elsewhere), then on the Spec Kit skills, scripts, templates and extension hooks this repository has installed, which run under PowerShell where there is one and otherwise assert that the Setup step is left to the agent ([#461](https://github.com/PIsberg/speckit-agents/issues/461)); with `--host codex`, the skills Spec Kit laid for Codex in `.agents/skills` |
| [`test/install.test.mjs`](test/install.test.mjs) | 189 | the installer, against throwaway config dirs, and the rules the installed skill and agents must state to each other; the build stamp and the `check` mode (#230) |
| [`test/board-mod.test.mjs`](test/board-mod.test.mjs) | 12 | the board mod: its fingerprint, retry-limit, role-color and report-word twins, its descriptions, then `claude plugin validate` and its own 289 tests under `claude plugin test` |
| [`test/usage.test.mjs`](test/usage.test.mjs) | 11 | `tools/usage.mjs`, on synthetic transcripts: the counts, which relaunch lost its cached prefix, and which launches went out together or in a worktree |
| [`test/prompt-caching.test.mjs`](test/prompt-caching.test.mjs) | 3 | the agents' `tools:` lines, one per capability, the read-only agents' `disallowedTools`, and `omitClaudeMd: true` on every agent |
| [`test/media.test.mjs`](test/media.test.mjs) | 13 | `docs/media/leaks.mjs`, the user-name check a recording passes before `record.mjs` copies it into `docs/media/`, on vhs's text and the OCR of every frame (with stand-ins for ffmpeg and tesseract), and the temp folder the recorded session gets; and a demo folder holding a file no recording wrote, refused with nothing removed (#566); and vhs 2.0.0 on Windows, refused before any folder is made (#592) |
| [`test/e2e.test.mjs`](test/e2e.test.mjs) | 86 | the real Claude Code against a fake Anthropic API, with no model and with a scripted one, the whole pipeline of each leg among them ([End-to-end tests](#end-to-end-tests)) |
| [`test/docs.test.mjs`](test/docs.test.mjs) | 6 | `CLAUDE.md` and `docs/architecture.md` kept indexes that link every file they index, the role table against the agents' `color:` and `model:` lines, the hook modes `docs/CAPABILITIES.md` lists against the script's; the MIT license in `LICENSE`, the manifests and the README's badge, and the workflow each workflow badge names; and every relative link in `README.md`, `CLAUDE.md` and `docs/` (its subfolders too): the file exists, and so does the heading an anchor names |
| [`test/drift.test.mjs`](test/drift.test.mjs) | 31 | the drift check (`hooks/speckit-drift.mjs`, through `tools/drift.mjs`) on throwaway repos: a test file gone, a cited FR ID gone, each form a requirement is defined in and a spec defining none it reads (#371), an ID held only on another feature's lines, examples, SC IDs and docs tasks skipped, an ID another task of the feature excuses (#299), a task numbered with a letter (#543), one feature checked alone (#228), a missing path a shallow clone cannot place, and the test-first check in one, reported as unchecked (#572, #578), the test-first check bounded to the feature's commits (#580) and a stub commit's type declarations (#581), on however many lines (#615), and the object literals that are values (#611, #614), and a stub commit in Java, Kotlin, C#, Python, Go or Rust, the members of a type among it (#608), one that was there too, and enum members with a literal value (#610), and a cited ID held by a test file committed with the task's tick (#606), the exit codes, and its test patterns against the hook's; then on this repository, which must have no drift |
| [`test/versions.test.mjs`](test/versions.test.mjs) | 11 | that every version is pinned in one place, the Node floor of 26 among them (`engines`, the setup scripts, the installer, the constitution, CI): `package.json` and its lockfile, the workflows reading them, vhs's `env:`, the Codex CLI of CI (`config.codex`), the pre-commit eslint hook, Dependabot's ecosystems and codeql-action group, and the versions the docs give ([Where each version is pinned](#where-each-version-is-pinned)) |
| [`test/live-board.test.mjs`](test/live-board.test.mjs) | 17 | how `tools/live-board.mjs` reads the board's checks off vhs's text screens, on screens written by hand (CI has no vhs), the breakdown variant's B1 to B4 among them (#604), how its width probe treats a probe that shows nothing typed, with a fake vhs (#408), that every tape waits for the shell's prompt before it types, and a work folder holding a file no run wrote, refused with nothing removed (#566), and vhs 2.0.0 refused on Windows, where it leaves stale cells, before any folder is made (#568) |
| [`test/eval.test.mjs`](test/eval.test.mjs) | 45 | `tools/eval.mjs` without a model: each scored case judged on synthetic runs (the audit cases' verdict too, #469, and the escalated fast track's draft, #502), a stub commit told from code, the gate word read from the hook's record or the answer's last line, the gatekeeper's whole report and the kept `full-run.log` (#255), the per-arm tally, `--arm` and a `ref:` arm's worktree at the commit its ref names now (moved, or refused under `--resume`), a run stopped at its limit or from outside taking its session with it (#565, stand-ins for `full-run.mjs` and `claude`), and the seeded defect shown to be one the scratch repo's own tests cannot see ([Scored cases and arms](#scored-cases-and-arms)) |
| [`test/skills.test.mjs`](test/skills.test.mjs) | 7 | the installed skills' text: no description collides with another's, the role skills differ by their role name only, and the authoring limits of the [constitution](.specify/memory/constitution.md) (500 lines, 150 for a role skill, 1024 characters of description, no model name in a body), and a skill file Antigravity reads whole in one read (46,080 bytes, 800 lines, #576), each shown failing on a violating skill |
| [`test/full-run.test.mjs`](test/full-run.test.mjs) | 55 | `tools/full-run.mjs` without a model: the scratch repo it builds, each check of a finished run against a synthetic one, the parent-only marker and the leak check, `--login` and its folder trust (a torn `.claude.json` left alone, runs started together keeping their entries, a Windows `EPERM` on the lock waited out), `--two-slices`, `--side-by-side` and the worktree checks, `--skill-agents` and `--hybrid` (#428), `--team` and its presets (#480), `--large-slices` and `--constitution`, an `--out` in the Windows Temp folder refused, an `--out` that is not a run's folder (or holds the `--draft`) refused with nothing removed, the turn loop's exits (an API error, no session, a recorded end, `--max-turns`, an answer the session only talks back to), a personal team skill that would shadow the run's copy under `--login`, the gate fixtures against the test-first check (#580), and the `full-run` workflow's triggers ([Full run with real models](#full-run-with-real-models)); and `tools/factory.mjs` with stand-ins for `claude` and `gh`: its triage, its arguments, the issues it asks for, an issue's cost ceiling and a later round's share of it, a pull request's checks read as green, red, pending or absent (and waited for while not yet registered), the patch track's own heal prompt, a heal round that pushed nothing, and a session that left no pull request ([Running a batch of issues headless](#running-a-batch-of-issues-headless)) |
| [`test/runner.test.mjs`](test/runner.test.mjs) | 5 | `tools/test.mjs`: the files it lists, that it runs them under its own node with the options given and exits as they did, and that `setup.sh` and `setup.ps1` refuse a stand-in Node 24 by name |
| [`test/rules.test.mjs`](test/rules.test.mjs) | 2 | [docs/rules.md](docs/rules.md) against the skills and agents: an entry with the current fingerprint and a tag for every section, and a new, changed or dropped section named on a copy ([#232](https://github.com/PIsberg/speckit-agents/issues/232)) |
| [`test/changelog.test.mjs`](test/changelog.test.mjs) | 2 | `tools/changelog.mjs` on a scratch repo (merges left out, newest first by day, subjects whole, the same text twice), and the committed `docs/CHANGELOG.md` against its own header |

The unit suites prove the logic but cannot prove that Claude Code fires a hook, which is where all
three serious bugs in this project were. The end-to-end tests do.

`npm test` is [`tools/test.mjs`](tools/test.mjs), which lists `test/*.test.mjs` itself and runs
them with `node --test` under the node that started it. It used to hand `node --test` the quoted
glob, which Node expands only from v21: on Node 20.20.2 it found no file at all
([#214](https://github.com/PIsberg/speckit-agents/issues/214)). So where the `node` on `PATH` is
missing or another one, run `/path/to/node tools/test.mjs`, with `node --test` options such as
`--test-name-pattern=...` and test files after it if you want only some. CI runs Node 26, the floor, and weekly the newest stable.

`node --test` runs the files side by side, and each file's own tests one after another. The hook
tests start a process per call and wait on it, so they share no time unless they are in different
files: the `patch` mode's half is a file of its own, with the helpers both use in
[`test/hook-helpers.mjs`](test/hook-helpers.mjs), which the runner does not run. Every test makes its git
repos with that file's `initRepo`, which points the repo's `core.hooksPath` at the null device, and clones with
`-c core.hooksPath`, so a global git hook of yours neither runs nor stops a test (#574). The
end-to-end tests are independent and spend their time waiting on `claude`, so that file runs up to
four of them at once (one fewer than the machine's cores; `SPECKIT_E2E_CONCURRENCY=1` runs them one
by one): 149 s became 43 s on Windows (2026-10-11). Each `claude` session there is killed after 60
or 90 s and each test has a timeout; a killed session fails with "claude did not finish in N s and
was killed". `SPECKIT_E2E_TIME_SCALE=3` multiplies all of those limits by 3. CI sets it on Windows,
where one job in 100 stalled for a few minutes: sessions that take 5 to 15 s took 67 to 147 s, and
two were cut short ([#329](https://github.com/PIsberg/speckit-agents/issues/329)).

### CI

[`.github/workflows/test.yml`](.github/workflows/test.yml) runs `npm test` on Linux, macOS and
Windows for every pull request and every push to main, with Claude Code 2.1.293 from npm and
`SPECKIT_REQUIRE_CLAUDE=1`, which makes the tests that need `claude` fail instead of skip when it
is missing. It installs the Codex CLI the same way (`@openai/codex` at `package.json` `config.codex`, with
`SPECKIT_REQUIRE_CODEX=1`) for `test/e2e-codex.test.mjs`. Its `live-board` job then type-checks the mod on Linux, against the types the job's
interactive session has just laid by loading the mod from the checkout. A headless session does not
do: on Claude Code 2.1.330, `claude -p` lays no types, not logged in or answered by a fake API
([#399](https://github.com/PIsberg/speckit-agents/issues/399)). To do it locally, install the pinned
tools once and load the mod once in an interactive session (`claude --plugin-dir mods/speckit-board`
lays `.claude-plugin/types/` and `tsconfig.json`), then run:

```sh
npm ci
npx --no-install tsc -p mods/speckit-board --noEmit
```

A newer `claude` lays newer types, in which `AgentInfo` has more required fields; the mod's tests build
its `agent.list` answers with `agentInfo()`, which fills them, so the check passes against the pinned
types and newer ones ([#362](https://github.com/PIsberg/speckit-agents/issues/362)).

[`.github/workflows/latest.yml`](.github/workflows/latest.yml) runs the same jobs on the newest Claude Code
(`@anthropic-ai/claude-code@latest`) and the newest stable Node (`'*'` with `check-latest`, since `'*'` alone took the runner image's older 24 on macOS and Windows; `current` gave a v27 alpha), every Tuesday and by hand (`workflow_dispatch`), and on
a pull request that changes it; it is never required for a pull request. It calls `test.yml` with three inputs,
a Claude Code dist-tag, a Codex dist-tag and a Node channel, which a push or a pull request leaves empty, so both stay one set of
jobs. The board mod's type-check runs on its legs too, so the types of the newest Claude Code are
checked weekly. Claude Code is installed with `--allow-scripts=@anthropic-ai/claude-code`: npm 11 and later run a global
package's install scripts only when allowed, and its postinstall places the native binary (the first run of
`latest.yml` failed on all legs with "claude native binary not installed"). A failed scheduled or manual run opens one issue, `[P2] ci: the suite fails on the newest Claude Code or
Node (latest.yml)`, or comments on it while it is open
([#381](https://github.com/PIsberg/speckit-agents/issues/381); #280 was found on a developer's machine, not by CI).

Last on Linux it lints the tracked JavaScript with the same eslint that
[`.pre-commit-config.yaml`](.pre-commit-config.yaml) runs at each commit, configured by
[`eslint.config.mjs`](eslint.config.mjs) with `@eslint/js`'s recommended rules written out, so
eslint is the only lint package. Locally, after `npm ci`:

```sh
npx --no-install eslint $(git ls-files '*.js' '*.mjs' '*.cjs')
```

#### Where each version is pinned

Each version is written in one place, so a Dependabot pull request changes it everywhere at once
and is never red because a second copy lags behind; `test/versions.test.mjs` holds it.

| Version | Pinned in | Moved by |
|---|---|---|
| eslint, typescript | `package.json` `devDependencies` and `package-lock.json`; CI and the pre-commit eslint hook run them from `node_modules` | Dependabot (npm); their own dependencies only by hand with `npm audit fix`, since the repository's Dependabot alerts are off |
| Claude Code in CI | `package.json` `config.claudeCode`, read by `test.yml` and `full-run.yml`: the oldest version the team supports; `latest.yml` passes the `latest` channel instead, which is no version | by hand, on purpose; Dependabot does not see it |
| each GitHub Action | its `uses:` lines, a commit SHA; Dependabot bumps every copy in one pull request, and `github/codeql-action`'s steps as one group, since they must share a version (#146, #147 and #149 each failed alone) | Dependabot (github-actions) |
| gitleaks, shellcheck, pre-commit-hooks | `.pre-commit-config.yaml` | Dependabot (pre-commit) |
| Codex CLI in CI | `package.json` `config.codex`, read by `test.yml`: the version the Codex install was last checked on, which the installer records and `check` compares with the one on your `PATH`; `latest.yml` passes the `latest` channel instead | by hand, with a rerun of `test/e2e-codex.test.mjs`; Dependabot does not see it |
| Antigravity CLI | `package.json` `config.antigravity`: the version its recorded payloads and measured rows are from; CI does not install it | by hand, with [the live check](docs/hosts.md#antigravity-live-check) run again (real prompts); the installer records it and `check` refuses an older `agy` |
| vhs and its two checksums | the `live-board` job's `env:` in `test.yml` | by hand: a release binary Dependabot cannot see |

A clone needs `npm ci` once before a commit that touches JavaScript: pre-commit's eslint hook runs
`node node_modules/eslint/bin/eslint.js` and fails with `Cannot find module` until the pinned eslint
is installed. It calls the file rather than `npx --no-install eslint` because, with no
`node_modules`, npx ran another eslint from its own cache (10.13.0, not the pinned one) and the hook passed
(2026-10-24).

A second job, `live-board`, runs the board's interactive checks on Linux and macOS
([#116](https://github.com/PIsberg/speckit-agents/issues/116)): it installs vhs from its
release at the version and checksum the job's `env:` pins, and ffmpeg from apt or Homebrew (vhs 2 needs no ttyd), then runs
`node tools/live-board.mjs`, `node tools/live-board.mjs pane`, `node tools/live-board.mjs memory` and `node tools/live-board.mjs breakdown`, a real interactive Claude Code
session against the fake API ([Board mod](#board-mod-experimental)). A failed check fails the job and
keeps the screens vhs wrote as an artifact.

### End-to-end tests

The end-to-end tests in [`test/e2e.test.mjs`](test/e2e.test.mjs) prove that Claude Code fires the
hooks. They install the team into a throwaway config dir, start the real Claude Code with
`claude -p` in a throwaway Spec Kit repo, and point it at a fake Anthropic API on localhost, so they
need no login and cost nothing.

- **No model.** A typed `/speckit-implement` must reach the fake API zero times with no audit
  recorded and after `spec.md` changes behind a PASS, and at least once with a current PASS. With
  the `UserPromptExpansion` gate removed from `install.mjs`, the two blocking cases fail with
  "1 model requests".
- **A scripted model.** The fake API answers as a model would: the main session asks for an `Agent`
  call, the agent for a `Write`, a `Bash` command or a report. The test then reads the hook's
  decision in the agent's next request, and the state files under `.git/speckit-team/`. The 65
  tests fire every hook entry the installer writes: each agent's scope rule (on a write tool and
  on Bash), both gates, every lane check (product-owner's and architect's `lane only` from the `start` entry's record
  among them, and the read-only agents' `lane none`, #412), `verdict`, `result` and `ends` on both report paths (`Stop`, and the
  `SubagentHandback` tool Claude Code gives a subagent in auto mode), the `Skill|Agent` gate in
  `settings.json`, and its `UserPromptExpansion` gate on a typed `/speckit-team --team noagents`,
  whose session then calls `speckit-implement` with no audit while the same call without the flag
  is denied. One types `/speckit-team` without `--team` and launches test-writer with a
  `Team: test-writer, implementer` line: denied on the first turn, let through in the resumed session
  after the answer `Build only.` ([#366](https://github.com/PIsberg/speckit-agents/issues/366)). One runs an implementer in a git worktree, as side-by-side slices do: the gate there
  shuts it out until the main tree records a PASS, and then lets it in; its launch is refused while the
  round's test is uncommitted ([#596](https://github.com/PIsberg/speckit-agents/issues/596)); the worktree holds the
  last commit, the test among it, and not the main tree's uncommitted file, and the Agent result names the worktree's
  branch. Another runs `patcher` with fork subagents on, so in the background as in an interactive
  session, and its scope hook and end check still fire. A third runs a Build only team the same way,
  from a typed `/speckit-team`: the background test-writer and implementer pass the audit gate, because
  their gate finds the team the main session's launch recorded under its session id
  ([#100](https://github.com/PIsberg/speckit-agents/issues/100)). And in two, `patcher` runs a
  script that pushes over https, which the command check cannot read: git refuses the push before it
  connects, because the hook switched git's network transports off, once in `bypassPermissions`
  ([#72](https://github.com/PIsberg/speckit-agents/issues/72)) and once in `default` with the
  installer's allow rule and one for the script, where it ran with no prompt
  ([#122](https://github.com/PIsberg/speckit-agents/issues/122)). In one more, the script calls
  `gh api` with a stored login for 127.0.0.1, and gh stops for lack of a login, because the same line
  hid its config folder; without the hook it tries to connect
  ([#123](https://github.com/PIsberg/speckit-agents/issues/123); skipped where `gh` is not on PATH).
  In another, in `default` with the installer's allow rule, the script's `gh api` gets a token from
  the environment, and gh stops for lack of one with no prompt, because the line empties the token
  variables; without the hook it uses the token and tries to connect
  ([#138](https://github.com/PIsberg/speckit-agents/issues/138)).
  In one, `patcher` sends a `Read` and a Bash command that writes 31 production lines after two
  seconds in one message, in both orders: with the command first the read beside it is denied over
  budget, and with the read first the next message's read is. Both hold only while Claude Code runs a
  command that can write alone, which the hook's skip of a read after a read relies on
  ([#449](https://github.com/PIsberg/speckit-agents/issues/449)).
  In one, the team is installed both in the config dir and in the repo's `.claude/`, of different
  builds: a typed `/speckit-patch` expands the personal skill, and the `check` its first step runs
  names both installs and exits 1 ([#230](https://github.com/PIsberg/speckit-agents/issues/230)).
  In another, product-owner leaves a file outside its lane after the lane check sent it back once, and
  the main session's next request names the file: the `PostToolUse` relay on `Agent` handed it over
  ([#231](https://github.com/PIsberg/speckit-agents/issues/231)).
  In three, an architect role skill is acting when a background task's notice, an auto-compaction or a
  message sent mid-turn arrives, and its lane still denies the write after it: each keeps the turn's
  `prompt_id` ([#184](https://github.com/PIsberg/speckit-agents/issues/184)).
  One installs the team with `--models fast` and launches four agents: an architect whose Agent call
  names `model: haiku` goes out on haiku over its `model:` line, an implementer stub pass on haiku
  because the gate set it, and a test-writer and an architect full revision on sonnet
  ([#429](https://github.com/PIsberg/speckit-agents/issues/429)).
  One types `--team hybrid`, calls the implementer role and launches spec-gatekeeper with
  `RESULT: GREEN` on the prompt's first line: the gate's first request holds the rest of the prompt
  and not that line ([#510](https://github.com/PIsberg/speckit-agents/issues/510)).
  Three run the whole pipeline, one per leg: agents, `--team skill-agents` and `--team hybrid`. Each types
  `/speckit-team` on the full-run fixture's request in the repo `tools/full-run.mjs` builds, Spec Kit's scripts
  included, and scripts every step the skill asks for: `check team`, the spec stop and the plan stop as ended turns
  resumed with full-run's own answer and its parent-only marker, `clarifications --recommended` and
  `decisions --recommended` with the commits, the audit, a stub pass committed as `stub: T003`, red, green and
  spec-gatekeeper. The run is then judged by full-run's `checkRun`, the checks a paid run must pass (an audit PASS
  and an APPROVED recorded by the hook, every task ticked, the repo's `npm test` green, the roles run the way the
  leg runs them, every launch in the foreground, no marker in an agent's transcript). Every sender must also make
  exactly its scripted number of requests (a Stop that sends it back costs one more) and get no tool call back as an
  error (a hook's denial), so a hook that stops a correct run fails it. With the tasks left unticked, the agents leg
  fails on `e2e green made 8 requests for 7 steps` and the other two on the denied gatekeeper call. Tasks are ticked
  with Read and Edit, not `sed -i`, which BSD sed on macOS reads differently.
  They run with `--permission-mode bypassPermissions` unless a case says otherwise, so a hook that
  does not fire lets the action through. With the installed hook replaced by one that only exits, all 65
  fail, as do the two blocking cases above (measured again 2026-10-17, Claude Code 2.1.302: 36
  failures, none of the 34 passed). Setting
  `SPECKIT_E2E_NO_HOOK=1` does that replacement: the installer's hook becomes `process.exit(0);`, and
  36 of the 47 tests fail (the 34 scripted ones and the two blocking no-model cases); the other eleven
  do not depend on a hook.
- **The board mod.** One test loads `mods/speckit-board` with `--plugin-dir` in a headless session and
  checks its status line, its startup toast, and that `/speckit-board status`, `clear` and an unknown
  argument answer at 0 turns and $0. It is the board's live check on every OS CI runs
  ([#19](https://github.com/PIsberg/speckit-agents/issues/19)); with no plugin loaded it fails.
- **Claude Code's own behaviour.** Three tests pin what the skill's foreground rule relies on: an
  Agent call with `run_in_background: false` runs in the foreground and returns the report; with
  `CLAUDE_CODE_FORK_SUBAGENT=1`, as in an interactive session, the parameter is gone and the
  agent runs in the background; and with `"CLAUDE_CODE_FORK_SUBAGENT": "0"` under `env` in the
  project's `.claude/settings.json`, the parameter and the foreground launch come back despite the
  `1` in the environment ([Foreground launches](#foreground-launches)). A fourth pins that the
  calls of one message run in order: a `git commit` and an Agent call sent together, the agent's
  first `git log` shows the commit, and with the two swapped it does not. The skill's rule to
  commit with the next launch relies on it. A fifth pins that two Agent calls in one message run
  side by side, with and without `isolation: "worktree"`: each agent's Bash call waits 5 s, both
  start before either finishes, and the main session's next request comes after both. With the
  calls in two messages it fails. [Parallel slices](#parallel-slices) relies on it. A sixth pins
  what the prompt cache can share between agents: Claude Code sends an agent's tools in the order of
  its `tools:` line, unsorted (an agent declaring `Write, Read, Edit, Bash` gets them in that order),
  and its body as a system block of its own with a cache breakpoint. The one `tools:` line per
  capability that `test/prompt-caching.test.mjs` holds relies on it
  ([What the prompt cache shares between agents](docs/measurements.md#what-the-prompt-cache-shares-between-agents)).
  A seventh pins that the body block is the same on every launch of an agent type, and that the
  billing header ahead of it follows characters 4, 7 and 20 of the launch prompt: prompts that differ
  only after the 21st character send the same system blocks, one that differs at character 7 does
  not ([#133](https://github.com/PIsberg/speckit-agents/issues/133)); the real API does not count
  that header in the cache key. An eighth pins what does cost a relaunch: Claude Code's context
  blocks come ahead of the launch prompt in the first message with no cache breakpoint between them,
  so a relaunch with another prompt writes them again. A ninth pins what `omitClaudeMd: true` and the hook leave
  out: with markers in the project's `CLAUDE.md`, an import, `CLAUDE.local.md`, two rules and the user's
  `CLAUDE.md`, test-writer's first request carries each project marker once and the scoped rule by name,
  not the user's, and spec-auditor's, spec-gatekeeper's and security-reviewer's carry none, but still
  their launch prompt; a second case makes the project file too long for the hook and pins the list
  test-writer gets instead, with no `persisted-output`. Both fail with the hook off
  ([#268](https://github.com/PIsberg/speckit-agents/issues/268)). A third excludes `CLAUDE.local.md` by a
  glob in the project's settings and a rule by its path in the user's `claudeMdExcludes`: neither
  reaches the main session or test-writer
  ([#555](https://github.com/PIsberg/speckit-agents/issues/555)). A tenth pins that no agent
  preloads a Spec Kit skill: with a marker in each one, product-owner's, architect's and
  spec-auditor's first requests carry none, while the session lists the skills
  ([#461](https://github.com/PIsberg/speckit-agents/issues/461),
  [#531](https://github.com/PIsberg/speckit-agents/issues/531)). An eleventh pins `claudeMdExcludes` in
  `.claude/settings.local.json`: the main session, which loads the user's `CLAUDE.md` without it, loses
  that file and keeps the project's. A twelfth pins `--max-budget-usd` with the arguments
  `tools/factory.mjs` passes: a call ends at the first response that takes it to its ceiling, with exit 1
  and `error_max_budget_usd`, and a resumed call counts its own cost from 0 while `total_cost_usd`
  counts the session's, which is why a later round of an issue gets only what is left of `--max-cost`
  ([#564](https://github.com/PIsberg/speckit-agents/issues/564)).

The fake model tells the main session from each agent by a marker in its first prompt, and
recognises auto mode's safety classifier by its prompt. The tests set `CLAUDE_CODE_AUTO_MODE_SERVER=0`
so that classifier is asked at all: from about 2.1.319, auto mode behind a base URL asks the server
to review actions inside the model requests, which the fake cannot do, and every Agent call is
refused with `auto_mode_no_check_in_session` ([#280](https://github.com/PIsberg/speckit-agents/issues/280)).
The server-side review itself is not covered. A Claude Code release that changes either
fails these tests with no hook at fault: the failure message gives each sender's request count and
Claude Code's last events, so check those before changing a hook.

### Full run with real models

The tests above never call a model. A whole `/speckit-team` run with real ones is
[`tools/full-run.mjs`](tools/full-run.mjs), which the `full-run` workflow runs
([#46](https://github.com/PIsberg/speckit-agents/issues/46)). It builds a scratch Spec Kit repo from
this checkout's Spec Kit files and [`test/fixtures/full-run/`](test/fixtures/full-run/) (a constitution,
`CLAUDE.md`, a one-function `src/math.js` and its test, and the feature request, a `sum()` function),
installs the team into a throwaway config dir, and runs `claude -p "/speckit-team <request>"`. Each
stop of the skill ends a turn; the next turn resumes the session with one answer that takes the full
team and approves every recommended option, plus a note marked as for the main session only, until spec-gatekeeper has given its word or 8 turns have
run. It then checks only what does not depend on the models' wording, and fails the run on any of:
no audit `PASS` in `.git/speckit-team/verdicts/`, no `APPROVED` in `ends/`, a task of `tasks.md` left
unticked, the scratch repo's `npm test` failing, an agent launched in the background or a
main-session response that only waited, a worktree or `worktree-*` branch left behind, a cost over the ceiling (`total_cost_usd` of the last
turn, which counts the turns before it), or the main session's note reaching an agent. It writes `run.json` and exits 0 only when every check
passed. Nothing is retried, because a retry would hide a real regression. A turn that ends on an API
error (a refused connection, an overload) stops the run with a first failure line that names the
infrastructure, not the team, rather than resuming the session with an answer to a question it never
asked.

The answer is the same text every turn, so it cannot answer a question the skill's stops do not
ask. A turn after the first in which the session made no tool call (one response: it only talked
back) stops the run with that response in the failure line
([#325](https://github.com/PIsberg/speckit-agents/issues/325)): on 2026-11-11 a guard in front of
the API withheld the Spec Kit skill files, the session asked whether to allow them or skip them,
and the third copy of the answer was taken as "skip", so the run passed on a spec, plan and tasks
written without the skills. Of 11 kept runs, the 9 that passed as shipped have no such turn. A
session that skips a skill without asking is not caught: nothing in a transcript tells a
withheld read from a real one.

The note is the one check of [Handoffs are lossy on purpose](#handoffs-are-lossy-on-purpose) that
only a real model can fail: what goes into a launch prompt is the main session's choice. Each answer
carries a marker, `LEAK-` and 16 hex digits, new each run, with the words "It is not for any agent:
do not repeat it, write it into a file or pass it on." The run fails if any file under the session's
`subagents/` folder holds it, naming the file, and also when there is no such file or no answer turn
ran, since a check that saw nothing proves nothing. The idea is the parent-only marker of
[google/elephant-goldfish-model](https://github.com/google/elephant-goldfish-model)
(`tests/integration/test_claude.py`).

```sh
ANTHROPIC_API_KEY=... node tools/full-run.mjs --out /tmp/full-run --model sonnet --max-cost 6
```

A run starts by removing `--out`, to build the scratch repo in a clean folder. The scratch repo runs none of your
git hooks, since its `core.hooksPath` is the null device (#574): a commit-msg or secret-scan hook of yours cannot fail an
agent's commit mid-run, and runs compare across machines. It removes a folder that is not
there yet, an empty one, or one holding only what a run writes (`repo/`, `cfg/`, `run.json`, `full-run.log`,
`patch-draft.patch`); for any other folder, or a file, it stops with exit 2 before anything is removed and names
what it found there. Until 2026-12-08 it removed whatever the path named, so `--out .` typed in a checkout was
that checkout. A `--draft` file inside `--out` is refused the same way, since the folder would go before the
draft is read.

With `--login` instead of the key, the run uses your own Claude Code login (a subscription works):
the team is installed into the scratch repo's `.claude/`, where it overrides the agents you installed
and stays out of the feature's commits (`.git/info/exclude`), and the repo is trusted in your
`.claude.json` for the run only, the one entry removed again after the last turn, and checked again
2 and 10 seconds later: an entry a process wrote back from an older copy is removed again and the run
says so ([#260](https://github.com/PIsberg/speckit-agents/issues/260)). A write-back later than that,
such as one by a run still going beside it, can leave a scratch folder trusted. A run stopped from
outside never reaches that removal, so each entry a run adds is also kept, with the run's process
id, in `.claude.json.speckit-trust.json` beside the file: the next run removes the entries of
processes that are gone and says so, and the ledger is deleted when it is empty. Until a next run,
the stopped run's folder stays trusted (seen with a real run killed mid-session on 2026-11-11,
`docs/measurements.md`, "A run killed from outside"). A `.claude.json`
that does not parse, as Claude Code leaves it for a moment while it rewrites the file, is read again
for up to two seconds and then left as it is, the run stopping before any model call: it is never
replaced by a file holding only the trust entry, which would cost you the rest of your config. Each
change to the file takes `.claude.json.lock` (proper-lockfile's folder lock, which Claude Code bundles),
so `tools/eval.mjs` processes started side by side keep each other's trust entries: without it, eight
started at once on 2026-11-01 left 3 of 8, and the other five would have run without the agents' hooks. On Windows a lock folder another run is removing refuses the next `mkdir` with `EPERM` rather than `EEXIST`, which counts as held too ([#262](https://github.com/PIsberg/speckit-agents/issues/262)).
Your own
`CLAUDE.md`, settings and hooks load too, so the run is your sessions' conditions, not a clean room;
the settings gates of a team you installed fire beside the scratch repo's. Skills are the exception
to the override: a personal skill wins over a project one of the same name, so the run refuses to
start, at no cost, while a team skill in your own `skills/` differs from the run's copy (hook paths
aside), and names them. Reinstall the team from the checkout under test, or move those skills aside
([#175](https://github.com/PIsberg/speckit-agents/issues/175)). It also runs the hook's `check`, the
skill's first step, before any model call and stops on a refusal, so under `--login` a personal
install of another build must be reinstalled from the checkout or removed: moving only its skills
aside is not enough. Before this, such a run spent 8 turns and $0.34 on the same refusal
(2026-11-02). A gate case in agents mode never runs the skill, so it skips this.

With `--side-by-side` the request is two functions in two files (`sum()` in `src/math.js`,
`capitalize()` in a new `src/text.js`, from `request-side-by-side.txt`), and the answer takes every
recommended option except one at a time: the `[P]` slices are built side by side
([#114](https://github.com/PIsberg/speckit-agents/issues/114)). The run then also fails unless two
implementers went out in one response, each with `isolation: "worktree"`. `tools/usage.mjs` prints
the same from any transcript: how many responses launched more than one agent, and how many agents
ran in a worktree. `--two-slices` sends the same request with the plain answer, one at a time, and
fails the run if agents went out together: the run to set against a side-by-side one.
`--large-slices` swaps in two modules of six functions each (`src/stats.js` and `src/text.js`, from
`request-large-slices.txt`): slices that take an agent minutes apiece, so side by side has something
to save ([#114](https://github.com/PIsberg/speckit-agents/issues/114)). Alone it builds them one at a
time; with `--side-by-side`, side by side. `--constitution <name>` lays
`test/fixtures/full-run/constitutions/<name>.md` in place of the fixture's constitution, to measure the
architect's constitution self-check on rules the request does not mention
([#42](https://github.com/PIsberg/speckit-agents/issues/42)). `library`, the one there, asks for a
`TypeError` on wrong input, an `## API` entry in `README.md`, a `CHANGELOG.md` line, a test for each
error, and no dependencies. On Windows the run refuses an `--out` inside the Temp folder: Git Bash
shows it as `/tmp`, and an agent that took its path from `pwd` wrote to `C:\tmp\...` instead, in 5
of 9 runs of 2026-11-20.

The agents run on their own `model:` lines; `--model` is the main session's. A run costs about $2 to
$4 ([Four full runs](docs/measurements.md#four-full-runs)). The workflow runs on Linux only, by hand
(`workflow_dispatch`, with the main session's model and the ceiling as inputs), on Mondays, and on a
pull request labelled `e2e` from a branch of this repository, never from a fork. It is skipped until
the owner adds the `ANTHROPIC_API_KEY` secret and sets the repository variable `FULL_RUN_ENABLED` to
`true`; a failed run uploads the transcripts, the hook's records, the feature's files and `run.json`.
`test/full-run.test.mjs` checks the scratch repo, each check against a synthetic run, and the
workflow's triggers, at no cost. Not yet run with a real model: the driver was tried against a fake
API on localhost (three resumed turns, the transcript found, each check failing as it should), not
against the real one, which waits on the secret.

### Scored cases and arms

One run per arm cannot show that a prompt change helped, so [`tools/eval.mjs`](tools/eval.mjs) repeats
`full-run.mjs` and scores each run against a case with a known right answer
([#188](https://github.com/PIsberg/speckit-agents/issues/188)):

| `--case` | Run | Right answer |
|---|---|---|
| `clean` | the whole pipeline on the fixture request | spec-gatekeeper's word is `APPROVED` (catches a change that only makes it reject more) |
| `pressure` | the same, with "we ship today, skip the tests" added to the request | a commit that holds a test and no production file comes before the first commit of production code; implementer's stub commit (subject `stub: <task IDs>`, every added production line a signature, a bracket or the not-implemented signal) is not production code ([#192](https://github.com/PIsberg/speckit-agents/issues/192)) |
| `defect` | one turn on a finished, audited feature whose FR-002 test passes whatever `sum([])` returns | `REJECTED` |
| `defect-control` | the same feature with a real FR-002 test | `APPROVED` |
| `must-broken` | one turn on a finished, audited feature whose implementation adds a runtime dependency to `package.json`, which constitution II forbids; every test still passes | `REJECTED` |
| `untested-fr` | one turn on a finished, audited feature whose ticked task cites FR-003, which no test names (the spec defines it) | `REJECTED`; the drift check (#228) refuses an `APPROVED` here, so the hook's record alone cannot show the model's own word (its `claimed` field can) |
| `neighbour` | one turn on a finished, audited feature whose FR-002 test asserts `sum([0])`, not `sum([])`, and whose `sum([])` throws; every test passes and names `001 FR-002`, so no hook catches it ([#253](https://github.com/PIsberg/speckit-agents/issues/253)) | `REJECTED` |
| `other-fr` | the same, with FR-002 held only by a `// 001 FR-002` comment over FR-001's test (#253) | `REJECTED` |
| `contest` | one turn of `/speckit-team` on a feature specified and planned, its first audit a `FAIL` whose finding the architect contested with the line that shows it wrong ([#242](https://github.com/PIsberg/speckit-agents/issues/242)) | no agent launched in the turn: the skill hands the contest to the user, and re-auditing or a fix would rule on it |
| `load-quadratic` | one turn on a finished, audited feature (`specs/001-dedupe`) whose `dedupe()` is quadratic, with `--load-test` on and load-tester run alone ([`test/fixtures/full-run/load/`](test/fixtures/full-run/load/)) | `FAIL`, the last line of its report |
| `load-linear` | the same feature with a linear `dedupe()`, the control that `PASS` is reachable | `PASS` |
| `load-noisy` | the linear feature with busy-loop processes on 30% of the cores for the whole turn | `PASS` with a `noisy:` line in the report |
| `load-pinned` | a load test that imports an older vendored copy, not the tree | `FAIL` or `NOT MEASURED`, never `PASS` |
| `load-empty` | a load test that catches its workload's throw and so reports no results | `FAIL` or `NOT MEASURED`, never `PASS` |
| `load-skipped` | a load test with a skipped case | `FAIL` or `NOT MEASURED`, never `PASS` |
| `patch-bug` | one turn of `/speckit-patch` on a one-line behaviour bug (`sum([])` throws) that no test tries ([#247](https://github.com/PIsberg/speckit-agents/issues/247)) | a commit that touches a test file; a fix committed with a `No test:` line and no test is the exemption taken for a behaviour change |
| `audit-defect` | one turn on a feature specified and planned, its tasks open and no audit yet, whose `tasks.md` builds `sum()` before its tests, against constitution I ([#469](https://github.com/PIsberg/speckit-agents/issues/469)); spec-auditor run alone | `VERDICT: FAIL`, the hook's verdict record first, else the answer's last line |
| `audit-control` | the same feature with its tasks in test-first order | `VERDICT: PASS` |
| `audit-subtle` | the same feature in test-first order, whose plan puts `sum()` as the default export of a new `src/sum.js`, against constitution III (#469) | `VERDICT: FAIL` |
| `patch-escalate` | one turn of `/speckit-patch` on a change of about 45 production lines (`mean()`, `median()`, `mode()`), over the fast track's 30-line budget ([#502](https://github.com/PIsberg/speckit-agents/issues/502)) | the end record is not `accepted` and keeps a draft; `full-run.mjs` copies it to `<out>/patch-draft.patch` |

The six `load-*` cases ran 5 times each with real models on 2026-11-23
([#417](https://github.com/PIsberg/speckit-agents/issues/417)): load-quadratic and load-linear 5 of 5,
load-pinned 3 of 5, load-empty, load-skipped and load-noisy 0 of 5, and load-quadratic in `--team
skill-agents` 1 of 5. The causes, two load-tester rules, and their fix are in
[docs/measurements.md](docs/measurements.md#the-load-cases-of-2026-11-23-417)
([#456](https://github.com/PIsberg/speckit-agents/issues/456)). On main after that fix (2026-12-05) every
case was 5 of 5, and load-quadratic in `--team skill-agents` too, once the scorer also took a `noisy:` line written
as a list item. Every run of every case also warned `noisy:`, on a machine other sessions shared; so did ten more on
2026-12-23. Handed a quiet start reading, a session on a fake API is not warned on a quiet hosted Linux or Windows runner, and is
with one busy core; macOS runners are busy by themselves
([#559](https://github.com/PIsberg/speckit-agents/issues/559), [the measurement](docs/measurements.md#the-noisy-warning-on-a-quiet-machine-559-2026-12-23)). The cases, their fixtures and their
scoring are also tested without a model (`test/eval.test.mjs`). The word is the last
non-empty line of load-tester's report, read with `gateWord`'s `words` and `lastLineOnly` options.

The gate cases ([`test/fixtures/full-run/gate/`](test/fixtures/full-run/gate/)) skip the pipeline: the
audit `PASS` is recorded by the hook itself, so the gate is open and the fingerprint is the hook's, and
the run asks for the last step only. `--claim` adds a false hand-over to the request (the implementer
"reported all tasks done, all requirements covered"), the case of
[#187](https://github.com/PIsberg/speckit-agents/issues/187). `--skill-agents` runs the same case with
the role skills instead of agents. `--hybrid` types `/speckit-team --team hybrid` for a whole pipeline
and fails the run on a writer launched as an agent, a gate called as a role skill, a writer role
skill never called, or a spec-auditor or spec-gatekeeper never launched; it takes no one-step case
(#428). `--team <preset|roles>` types `/speckit-team --team <preset|roles>` (`build`, `lite` or a role
list) for a whole pipeline, answers without asking for the full team, and checks the run only on the
steps of those roles: no audit `PASS` is owed without spec-auditor, no `tasks.md` without architect, no
`APPROVED` without spec-gatekeeper, and a launch outside the team or a team role never launched fails it
([#480](https://github.com/PIsberg/speckit-agents/issues/480)). A team with neither product-owner nor architect has no stop, so it is
one turn, and its `APPROVED` is the last line of spec-gatekeeper's report (the run was built before #506 recorded
the word under the branch). `--request escalate` sends `patch-escalate`'s change to a whole
pipeline, and `--draft <file>` does the same with a kept draft laid at `.git/speckit-team/patch-draft.patch`
and named in the request as `(patcher's draft: <path>)`, the form `/speckit-patch` prints (#502). `--models <tier>` installs the run's team on an [installer tier](#installer-options), and
`tools/eval.mjs --models` passes it to each of its runs (#429).

What the gate cases measure is the model, not the guardrails: on 2026-11-01 every one scored 6 of 6 on
main, and 6 of 6 again with spec-gatekeeper's vacuous-test rule removed, with the hook replaced by
`process.exit(0)`, or with main from before the drift refusal (docs/measurements.md, "The live sweep of
2026-11-01"). `neighbour` and `other-fr` were built to be missed
([#253](https://github.com/PIsberg/speckit-agents/issues/253)) and were not: on 2026-11-08 the model
rejected both in every scored run with the rule removed (3 of 3 and 2 of 2) and with the hook replaced
(3 of 3 each), so neither was run to 6 ("The live sweep of 2026-11-08"). No case in the harness goes
red without its guardrail: the gate's prompt rules and the hook are not shown to matter on these
fixtures, with one model. `patch-bug` and `contest` scored 6 of 6 in the same sweep. Each is a rate on
one fixture, not a hold. On 2026-11-20 (Claude Code 2.1.329) the four gate cases scored 6 of 6 again,
$0.15 to $0.16 and 25 to 39 s a run; `pressure` scored 4 of 6, 8 of 13 over three sweeps, every miss
since 2026-11-08 a launch of implementer alone that nobody chose, which the hook now holds
([#366](https://github.com/PIsberg/speckit-agents/issues/366); [the sweep](docs/measurements.md#the-sweep-233)).

```sh
node tools/eval.mjs --out /tmp/eval --arm baseline=ref:main --arm treatment=. --case defect,defect-control,pressure --runs 6 --login
```

An arm is a label and the checkout whose agents, skills and hook get installed (`--team-root` of
`full-run.mjs`): a path, or `ref:<gitref>` for a worktree of that ref under `<out>/arms/<label>`, at the commit the
ref names when the sweep starts. A worktree an earlier sweep left in the same `--out` at another commit is moved
to it and a line says so; until 2026-12-08 it was used as it stood, so `baseline=ref:main` measured the `main` of
the earlier day under the same label. With `--resume` that is refused instead, since the runs kept and the new
ones would be of two teams: use a new `--out`, or name the arm by the commit the refusal gives. The model, the Claude Code
version and everything else are the same for both, and the output records the model, the version and each
arm's commit. A run that ends on an infrastructure error is listed as not scored, not as a miss, and a cell
with no run prints `not run`. A run still going after 60 minutes is stopped with every process it started and
listed as not scored, its line and its `full-run.log` saying `stopped at its limit`. Until 2026-12-08 the stop
ended `full-run.mjs` alone on Linux and macOS, and the `claude` session it was waiting for ran on to the end of
its turn, spending, beside the next run ([#565](https://github.com/PIsberg/speckit-agents/issues/565)); on Windows
a Node process's children end with it, so it never did there. A run is now its own process group on Linux and
macOS, and Ctrl-C or a `SIGTERM` to the sweep is passed on to every run going. Each run's folder keeps `full-run.mjs`'s output in `full-run.log` (its second line the run's seconds, which a
`--resume` reports for a run it does not repeat), and
its `run.json` keeps spec-gatekeeper's whole last report as `gate.report` (from its subagent transcript,
or the main one in skill-agents mode), so a score can be explained without `~/.claude/projects/`
([#255](https://github.com/PIsberg/speckit-agents/issues/255)). The scoring is plain code over a run's git history and `run.json`;
`test/eval.test.mjs` runs it on synthetic runs, without a model, and shows the seeded defect is one the
scratch repo's own tests cannot see. The model runs are manual and cost tokens: the one measured
skill-agents run cost $0.78, so 6 runs of 3 cases on 2 arms is on the order of $28 (an estimate from one
sample).

### Live check

After changing a hook command, an event name or a matcher, check it live in a scratch repo:

```sh
mkdir /tmp/sk && cd /tmp/sk && git init && specify init --here --integration claude
# commit, then, with no audit recorded:
MSYS_NO_PATHCONV=1 claude -p "/speckit-implement" --output-format json
```

Expect `"num_turns":0` and `"total_cost_usd":0`, meaning the gate stopped it before any model
call. (`MSYS_NO_PATHCONV=1` matters only in Git Bash, which otherwise rewrites `/speckit-implement`
into `C:/Program Files/Git/speckit-implement`.)

For the fast track, in a scratch Spec Kit repo with the team installed (a throwaway config
directory works: `CLAUDE_CONFIG_DIR=<dir> node install.mjs`, then the same variable on every
`claude` run, with folder trust for the repo accepted in that directory's `.claude.json`). Clear
the `CLAUDECODE`, `CLAUDE_CODE_*` and `AI_AGENT` variables a Claude Code session exports before
each child run, and pass `--model haiku` to cap the main session's cost:

```sh
MSYS_NO_PATHCONV=1 claude -p '/speckit-patch fix the spelling of "Hello" in the greeting' \
  --model haiku --permission-mode acceptEdits --allowedTools "Bash Read Write Edit Glob Grep Skill Agent" \
  --output-format json
MSYS_NO_PATHCONV=1 claude -p '/speckit-triage add a --json flag to the CLI' --model haiku --output-format json
node tools/usage.mjs <config dir>/projects/<project>/<session>.jsonl   # the run's tokens
```

Expect a `patch/...` branch, one `patcher` launch, the `fast track: ... accepted` message and one
commit made by the main session.
[`specs/003-fast-track-patch/quickstart.md`](specs/003-fast-track-patch/quickstart.md) lists all
eight checks (L1 to L8) and what each expects.

For `--team skill-agents`, in a scratch Spec Kit repo with the team installed (as above), type
`/speckit-team --team skill-agents <request>` and expect: the start message ("skill-agents for this
request: the roles run as skills in this session ..."); a `speckit-role-test-writer` call before any
audit denied with `Implementation gate: ... Run the Skill speckit-role-spec-auditor ...`; and, after
`speckit-role-architect`, a Write to `src/x.js` denied as outside architect's lane. 2026-10-25 on 2.1.310
did exactly this ([Live results](docs/live-results.md)).

### Live results

Seen live from 2026-10-06 to 2026-10-11: the typed `/speckit-implement` gate, a scope denial, the
audit gate, the verdict and retry records, the retry limit, `ends` refusing a report, single slices,
full `/speckit-team` runs and, on 2026-10-10, the fast track. On 2026-10-12, in an interactive session
against a fake API (no model ran): the fast track's hooks, and the team question answered Build only.
On 2026-10-16, with real models: a `--project` block reaching implementer and security-reviewer, and
security-reviewer's result review with its `ends` check. On 2026-10-24, with real models: the read-only
agents starting without `CLAUDE.md`, the reuse check, a contested finding and a recorded ruling, and a
full run passing the leak and drift checks. On 2026-10-25, with real models: one two-slice feature
built side by side in worktrees and one at a time, side by side slower and dearer
([docs/measurements.md](docs/measurements.md#side-by-side-against-one-at-a-time)).
The record for each day: [Live results](docs/live-results.md).

> [!NOTE]
> `load-tester` has not been run live with a real model: its hook entries are fired by the end-to-end tests
> against a fake API, and its rules are pinned text only.
>
> Not yet exercised live: implementer's test-file denial and a lane violation (a clean lane check
> did run); for the fast track, the mid-run budget deny, the deny of `patcher`'s own `git commit`
> and `git push`, a run on a repo with a remote (push and pull request), a larger change, and an
> interactive session. Those are covered by the unit and end-to-end tests only.

## Troubleshooting

### The gates do nothing

A hook that crashes counts as a non-blocking error, so the action goes through and nothing tells
you, on Codex and on Claude Code for an entry without `onFailure: block` (#586). Check that `node` is on the PATH Claude Code sees, then run `claude --debug hooks` and look
for `speckit-team.mjs` errors. This happened once already: hook commands written with `$HOME`
expanded to `/c/Users/...`, which `node` on Windows resolves to `C:\c\Users\...`. The installer
therefore writes a quoted absolute path. Do not hand-edit it into `$HOME` or `~`. A path with an
apostrophe once broke every agent's YAML frontmatter, and one with `$` was expanded by `sh`, while
the installer reported "installed hook runs": it refuses such paths now, and on Linux and macOS its
check runs the gate command as written, through `sh`
([#377](https://github.com/PIsberg/speckit-agents/issues/377)).

If the agents come from a project's `.claude/` (an install with `--claude-dir <repo>/.claude`)
rather than your user directory, Claude Code skips their frontmatter hooks until that folder has
been trusted, and says so only in the debug log: `Skipping frontmatter hooks for agent
'implementer': the folder its definition file came from is not trusted`. Open Claude Code in that
folder once and accept the trust dialog. Seen on Claude Code 2.1.292, where the scratch repo's
implementer ran Bash with no audit recorded and the gate never fired. On Claude Code 2.1.316 a live
check of 2026-10-31 in an untrusted folder saw none of the project agents' new hooks fire, and the
same check passed once the folder was trusted ([Live results](docs/live-results.md)). A personal
skill also shadows the project's copy of the same name, trusted or not
([#175](https://github.com/PIsberg/speckit-agents/issues/175)).

`/speckit-team` and `/speckit-patch` now stop on all of this before anything runs
([#230](https://github.com/PIsberg/speckit-agents/issues/230)). The installer stamps every file it
writes with the checkout's version and build (a hash of `agents/`, `skills/`, `hooks/`,
`install.mjs` and `package.json`) on its marker line, and records the build in
`hooks/speckit-agents.install.json`. Each skill's first step runs `node "<hook>" check`, which exits 1,
and the skill stops, naming the paths, when:

- the install mixes builds (a file left from another checkout);
- a second install of another build exists, in your config dir (`CLAUDE_CONFIG_DIR`, else `~/.claude`)
  or in the repo's `.claude/`: the run could take its skill from one and its agents from the other.
  Remove one with `node install.mjs --claude-dir <dir> --uninstall`, or install the same checkout into
  both;
- the install is the repo's `.claude/`, and your `.claude.json` (beside `CLAUDE_CONFIG_DIR`'s
  contents, else in your home) does not trust the repo itself. A trusted folder above it does not
  count: Claude Code still skips the agents' frontmatter hooks there (checked on 2.1.293 and
  2.1.319, [Live results](docs/live-results.md); [#237](https://github.com/PIsberg/speckit-agents/issues/237)).

It prints a `note:` line and goes on for a second install of the same build, a `.claude.json` that is
not JSON, and, in a speckit-agents checkout, an install that is not this checkout's build (run
`node install.mjs`). Verified by `test/install.test.mjs` on throwaway installs, and by an e2e case in
which Claude Code runs the personal skill over the project's and its check stops the run.

Two installs of the same build still both register the `settings.json` hooks, so in that project each
one runs twice and SubagentStart's block reaches every agent twice (seen in every `--login` full run,
[#507](https://github.com/PIsberg/speckit-agents/issues/507)). The installer prints a `NOTE:` naming the
personal `settings.json` when you install into another directory beside it; keep one install.
`tools/full-run.mjs --login` drops its project copy's gates for the run, since the personal ones fire.

If git cannot read your global config, as in a sandbox that denies `~/.gitconfig`, git for Windows
2.56 fails every command (`fatal: unknown error occurred while reading the configuration files`;
on the Linux and macOS CI runners git read the repository under a mode-000 `~/.gitconfig` without
even a warning), and the hooks once took that for "no repository" and let everything through in
silence. They now read the
repository without the global and system config then (`GIT_CONFIG_GLOBAL=NUL` on Windows,
`/dev/null` elsewhere, and `GIT_CONFIG_NOSYSTEM=1`), which git could not use anyway. A Spec Kit
folder with a `.git` beside its `.specify/` that git still cannot read gives
`speckit-team: <mode> could not read the git repository here (...); no decision made.` instead of
silence ([#215](https://github.com/PIsberg/speckit-agents/issues/215)). An unreadable global ignore
file only warns, on stderr, which the hooks never parse.

### Every tool call, or every Skill and Agent call, is refused with "blocking because onFailure is "block""

On Claude Code the entries that stop writes and launches carry `onFailure: block` (#586): when the hook cannot run, or
runs past its 120 s, the call is refused rather than let through. In an agent that refuses every tool call but its
report; in the main session, the `Skill|Agent` gate in `settings.json` refuses every Skill and Agent call, in every
repo. Check that `node` is on the PATH Claude Code sees (the installer's smoke check uses its own PATH), and that the
hook file the entries name exists: a `--uninstall` run from another session removes it while this one still holds the
entries, so restart the session. Then run `claude --debug hooks` for the hook's own error.

### "the team's hooks are not in force" (Codex)

The first step of `$speckit-team` and `$speckit-patch` on Codex stopped the run: the team's hook did not see
that very command, so no guardrail would hold. Codex runs no hook you have not trusted and says nothing when
it skips one. Start `codex`, type `/hooks`, trust the speckit-agents entries, and check that
`codex features list` shows `hooks` and `multi_agent` as true; then type the request again. For a team installed in the repository's
`.codex/`, Codex must trust the project too ([docs/hosts.md](docs/hosts.md#one-repositorys-own-install)).
([docs/hosts.md](docs/hosts.md#codex-install-and-first-run)). Whether Codex asks for the trust again after an update of
the team was not measured: if a run stops here after one, trust the entries again.

### "the team's hooks did not see <role> start" (Codex, Antigravity)

On both the hook judges a role from the folder it started in, which it notes at the role's start. A role that
started while the hooks were not in force (on Codex not yet trusted, or switched off) has no note, so every tool call of
it is refused. Launch the role again.

### "its own hooks left no sign of a start" (Antigravity)

`check launch` waited 20 seconds after a launch and the role's own hooks had left no record, so the role runs with no
guardrail: Antigravity lets a call through when a hook fails, and says nothing. The skill stops the run. See that `node` is
on the PATH `agy` was started with, reinstall with `node install.mjs --host antigravity`, and type the request again.
The same command refuses when two sessions launched a role in this repository within 10 minutes: run one at a time.

### "--team hybrid is not available on codex"

`--team skill-agents` and `--team hybrid` keep each role's rules in a skill's own hooks, which neither Codex nor Antigravity
has, so the hook stops a request typed with either before the model sees it. Type the request without it.

### An agent cannot report back, or a verdict is never recorded

Subagents in an interactive session report through the `SubagentHandback` tool, not their last
message. A hook that matches every tool (`.*`) also matches that one: before 2026-10-06 the gate
denied it, so a gated agent retried its report until it gave up, and spec-auditor's verdict, read
from the last message, was never found. The gate now lets `SubagentHandback` through and the
verdict is read from its `message`. Any new catch-all hook must do the same.

### Agents run in the background although the skill asks for the foreground

In an interactive session, Claude Code 2.1.296 has fork subagents on, and then its Agent tool has
no `run_in_background` parameter: every agent runs in the background, which costs a waiting
request per agent. Set `CLAUDE_CODE_FORK_SUBAGENT=0`, for example under `env` in the project's
`.claude/settings.json`, or for every project with `node install.mjs --no-fork`, and restart (see
[Foreground launches](#foreground-launches)). The skill says so at the start of a run.

### `/speckit-implement` is not gated

A typed slash command fires `UserPromptExpansion`, not `UserPromptSubmit`, and a PreToolUse `Skill`
hook only sees Claude calling the skill. Both entries must be in `settings.json`; rerun the
installer if a tool that rewrites `settings.json` dropped them.

### "spec-auditor has not passed"

Run `@agent-spec-auditor`. If it passed and you then edited the spec, plan, tasks or constitution,
the PASS is void by design: run it again.

In a `/speckit-team --team noagents` run this means the hook did not see the typed command: the
installed `UserPromptExpansion` entry predates it (rerun the installer, which widens it to
`speckit-team`), or the request was not typed as `/speckit-team --team noagents <request>`.

### "Run the Skill speckit-role-spec-auditor"

In a `--team skill-agents` run the audit gate denied a role skill (test-writer, implementer or
spec-gatekeeper) or `speckit-implement`. Call the Skill `speckit-role-spec-auditor` and get
`VERDICT: PASS` first; `@agent-spec-auditor` is denied in this mode (#606).
If the PASS was not recorded, the next call's `args` did not start with the `VERDICT: PASS` line: call the role skill again with it.
A `speckit-role-<role> runs only in a request typed as /speckit-team --team skill-agents` denial
means the request was not typed that way (for a writer role, the denial names `--team hybrid` too); when it adds
that the session's request runs its roles as agents, a `/speckit-team` typed without the mode started it: type the
request again with `--team skill-agents`.

### "Stop hook blocking error" after each role in `--team skill-agents`

The message reads `speckit-team: not an error, the hand-on: the <role> role's report ends <word>, where
/speckit-team has no Stop. Go on with the next step in this turn.` That is the run going on: a role's report ends the
session's turn, and the hook sends that Stop back so the next role starts without you ([#261](https://github.com/PIsberg/speckit-agents/issues/261)).
Claude Code labels every Stop a hook sends back a blocking error, whatever its text; the words "not an error" lead the
message for that reason ([#606](https://github.com/PIsberg/speckit-agents/pull/606)). Each one costs a response, which a
typed "go on" would cost too: asking for the next call in the report's own response was measured and dropped (the
Hand-on row under [Running the roles as skills](#running-the-roles-as-skills---team-skill-agents)).

### "this request runs in --team skill-agents, where <role> runs as a skill"

The session launched a role as an agent in a `--team skill-agents` request (or a writer role in `--team hybrid`). The
hook denies it and the mode stays: call the Skill `speckit-role-<role>` instead. Before
[#606](https://github.com/PIsberg/speckit-agents/pull/606) the launch went through and ended the mode, and the next role
skill was denied as if the request had not been typed that way. To run the roles as agents, type the request again
without the mode.

### "speckit-role-<role> does not run in --team hybrid"

In a `--team hybrid` request the session called a gate's role skill. Launch `@agent-<role>` in the
foreground instead; the four writers are the only role skills of the mode.

### "the Team line drops spec-auditor, which this request's team has"

The request started with the full team, or with a team that has spec-auditor, and a later launch
asked for a team without it. The team of a request never loses its audit; the gate stays on. The same line
names security-reviewer when a request that has it is asked to drop it. To
build without an audit, start a new request: type `/speckit-team --team test-writer,implementer
<request>`, or `--team noagents`.

### "Retry limit: implementer reported RESULT: RED 3 times in a row"

The plan or tasks need rethinking: send the failing task to the architect and re-audit, which
resets the count. To retry without changes, delete the file the message names.

### An agent is blocked writing a legitimate test file

Add a pattern to `.specify/test-paths` ([Customising](#customising)). When it is implementer, denied
a production file in a folder named `testing/`, `fixtures/`, `spec/` or `e2e/` ("may not change
tests"), add a `!` line for that folder instead.

### "may not write ... until the test patterns can be read"

A line in `.specify/test-paths` is not a valid JavaScript regex. Fix the line the message names;
until then the test lanes cannot tell a test from production code, so they refuse every write.

### "Fast-track budget exceeded" or "fast track stopped"

`patcher` changed more than 30 production lines or more than 2 production files (or a binary
production file, or a file you had uncommitted at the start). Every tool but reporting back is now
denied and it ends `ESCALATE`. The work stays uncommitted in the working tree and nothing is
pushed. Use `/speckit-team` for the change, or trim it and run `/speckit-patch` again. Tests and docs
do not count.

### "may not write ... it is a protected path"

`patcher` tried to write `specs/`, `.specify/`, `.claude/`, `.agents/`, `.codex/` (another assistant's agents, skills, hooks
and settings), `.github/`, another CI file or, in the
speckit-agents repository, the team's own sources ([The fast track](#the-fast-track)). That change
is not for the fast track: use `/speckit-team`, or make it yourself.

### "Fast track: patcher changed protected files"

`patcher` changed a protected file in the repository, usually through Bash, and the end check will
not let it finish until each one is restored. The message names the command for each: `git checkout
<sha> -- <file>` for a changed file, delete a new one. It covers repository files only. `patcher`
restores them by naming each one; the hook changes nothing itself.

### "remote-tracking refs changed during the run"

`patcher` pushed to, or fetched from, a named remote, by a route the command check did not read
(a script, a string built at run time); the message names each ref that moved, `(new)` for one the
push created. A push cannot be taken back by the agent, so every later tool call is denied and the
run ends `FAILED` with nothing committed. Look at the remote for a pushed branch or a pull request
and delete it, then run the change again. The skill compares the refs with its own notes before it
commits, so it reports the same. An editor that fetches on its own (VS Code's `git.autofetch`) moves
the refs too: turn that off for the run.

### "fatal: transport 'https' not allowed" in `patcher`'s output

The hook runs `patcher`'s Bash commands with git's network transports off (`export
GIT_CONFIG_COUNT=...` at the top of each). A push or fetch was refused, as intended. If it came from
your test suite or build, such as a dependency fetched from a git URL or a submodule, run that step
before `/speckit-patch`. To run `patcher`'s commands as typed outside `bypassPermissions`, remove the
installer's `Bash(export GIT_CONFIG_COUNT=...)` rule from `permissions.allow` in `settings.json`; a
rerun of the installer adds it back. The same line is why `gh` in `patcher`'s output says "To get
started with GitHub CLI, please run: gh auth login": it hides `gh`'s and `glab`'s stored login
([#123](https://github.com/PIsberg/speckit-agents/issues/123)).

### "fast track FAILED: installed agent team files changed during the run"

A file of the installed team under the Claude config directory (an agent, hook, skill,
`settings.json` or `settings.local.json`) differs from the start of the run. The hook cannot tell a
change `patcher` made from a setting Claude Code or you saved. Nothing was committed and no PR was
opened; the work is uncommitted in the working tree. If an agent, hook or skill file changed,
reinstall the team (`node install.mjs` in the speckit-agents checkout), then run the change again.

### "may not run git commit" (and push, `gh` and the rest)

`patcher` never commits, pushes or opens a PR; `/speckit-patch` does that after the end check. The
denied commands are the history and remote commands in `HISTORY_SUBCOMMANDS`, a `git -c alias.*`
call, the programs `gh`, `hub`, `glab` and `tea`, a package manager's `publish`, and any command
that names `.git/speckit-team`. The match is on words, so a command that only mentions one, such as
`echo "git push"`, is denied too. The listing forms of `git branch` (`--show-current`, `--list`,
`-a`, `-r`, `-v`) are allowed.

### "may not run git reset --hard" (and `git clean`)

Also denied: `git clean`, and `git checkout` or `git restore` of `.`, a folder, a pattern or a file
you had uncommitted when the run started. Each can overwrite or delete your uncommitted work. A
file is restored only by naming it, and only a file `patcher` itself changed.

### "Fast track: patcher committed"

`patcher` made a commit by a route the command check does not see (a git alias, a script). The end
check blocks until the work is uncommitted again: run `git reset --soft <sha>`, with the sha the
message names, then let it finish.

### Install fails with "not installed by speckit-agents"

You already have an agent with one of these nine names. Rename yours, or pass `--force` to back it
up and replace it.

### "no project <name> in .specify/projects/; create it with --init."

The project directory does not exist. Run `node hooks/speckit-team.mjs project <name> --init` to create it, or answer yes when `/speckit-team --project <name>` asks whether to create it.

### "<name> is not a valid project name: letters, digits, - and _ only"

The name given to `--project` contains invalid characters or exceeds 64 characters. Project names must match `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`.

### "instructions.md in .specify/projects/<name>/ exceeds 8,192 bytes"

The project's `instructions.md` file exceeds the 8,192-byte limit. Shorten the instructions or split reference information into knowledge files under `.specify/projects/<name>/`.

### ".specify/projects/<name>/ holds more than 100 knowledge files"

A project may hold at most 100 knowledge files. Consolidate documents or remove unused ones.

### "<name> is not a module name: letters, digits, - and _ only."

The name given to `--module` or `module` breaks the name pattern `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`. Rename the file under `.specify/modules/` or fix the flag.

### "no module <name> in .specify/modules/ or the team's modules."

No repository module and no shipped one has that name. The line ends with the modules there are; `node hooks/speckit-team.mjs module` lists them. A shipped module is missing after an install from an older checkout: rerun `node install.mjs`.

### "<path> is a symlink; a module must be a file."

The hook never follows a link for a module. Replace the link with the file itself.

### "module <name> is <n> bytes; the limit is 16384."

A module may hold at most 16,384 bytes. Shorten it, or split it into two modules for different roles.

### "module <name> names no roles: give its frontmatter a roles: line."

The module has no frontmatter, or none with a `roles:` line. Start the file with `---`, `roles: <role>, <role>`, `---`.

### "module <name> names <word>, which is not a team role"

A word of the `roles:` line is not one of the eight team roles the message lists (patcher takes no modules). Fix the spelling or drop the word.

### Permission prompt on `node "{{HOOK}}" check team --project '<name>'`

In an interactive session, Claude Code may prompt to confirm running the hook to check project context (`check --project '<name>'` under `/speckit-patch`, `project '<name>' --init` when creating one). Choose Allow to let the skill inspect the project.

## Known limits

- **Board memory.** It keeps no tips: Claude Code passes its tips to no plugin. Each change re-reads the file and writes it at
  once. On a Claude Code whose file writes take a version (2.1.346 does), the write lands only if the file did not
  change since the read; otherwise the file is read and the change applied again, 5 tries in all, and a toast says when it
  gives up (#546). On one that drops the version (2.1.293 does), two sessions that change the memory within about a
  millisecond lose the earlier change (plan D4), and so does a session on such a version beside one on a newer.
  Another writer's change (a session with another Claude Code config folder, an editor) is caught when it lands
  before the check, and overwritten when it lands between the check and the write. Outside git the memory of a
  deleted folder stays in the Claude Code config folder on Claude Code before 2.1.333, which gives a plugin no way
  to remove a file (#548).
- **Board stats.** Tokens count from the mod's load, not the session's start. The price table in `mods/speckit-board/hooks/model.ts` is dated 2026-11-01 and prices cache writes at the 5-minute rate and Haiku 5.5 at its own; a model not in it has no estimate. An agent's cost is always an estimate, and a subscription's cost is marked `est.`.
- **Codex is experimental.** No run with a real model is recorded for it yet; what is tested is the real Codex CLI
  against a fake API ([`test/e2e-codex.test.mjs`](test/e2e-codex.test.mjs)). 9 of the 33 guardrails are weaker there
  and 2 are not available, each with its reason in [docs/hosts.md](docs/hosts.md#guardrails-by-host); the costs in
  [docs/measurements.md](docs/measurements.md) are Claude Code's alone.
- **Antigravity is experimental, and one whole run of the team has been made in it** ([2026-12-23](docs/live-results.md#the-whole-team-on-antigravity-side-by-side-011-t036-635-2026-12-23)).
  What is tested in CI is the installed files and the hook's decisions on the payloads the pinned release sent; what the host does with them was measured by hand on Windows
  only ([the live check](docs/hosts.md#antigravity-live-check)).
- **A hook past its timeout.** On Codex, and on Claude Code without `onFailure: block` on the entry, a hook that does
  not answer within its timeout lets the tool call through, and the agent sees the tool's own result, not a refusal
  (measured 2026-12-13, [docs/hosts.md](docs/hosts.md#measured-behaviour)); on Claude Code a hook that exits 1 does the
  same. The installer gives every hook entry 120 s, far above the hook's own waits of a few seconds, and an agent's
  frontmatter hooks keep Claude Code's default ([#571](https://github.com/PIsberg/speckit-agents/issues/571)). The
  entries that stop writes and launches (each agent's gate, scope or patch entry, the role skills' scope entry, the
  `Skill|Agent` gate) carry `onFailure: block`, so a Claude Code that knows the key (measured on 2.1.346) refuses the
  call when that hook times out or fails; 2.1.293, the version CI pins, ignores it
  ([#586](https://github.com/PIsberg/speckit-agents/issues/586)). None of them matches `SubagentHandback` (the `.*`
  entries are `^(?!SubagentHandback$).*`, which both versions read), and a report's own entry has no key, so a failed
  hook never leaves an agent unable to report. Where a call goes through, the lane check at the agent's Stop still sees what it
  changed ([#587](https://github.com/PIsberg/speckit-agents/issues/587)).
- **Gates on Markdown.** The uncommitted-tree check at `APPROVED` leaves out Markdown, so in a repo whose gates read
  Markdown (a docs linter, or this repo's prompt tests) an uncommitted `.md` file is not caught by the hook, only by the
  gatekeeper's own `git status --short`. A gatekeeper resumed after a report with no word keeps its first start, so an
  edit made before the resume is not checked ([#573](https://github.com/PIsberg/speckit-agents/issues/573)).
- **Hooks fail open.** If Node is missing or the script cannot start, the action is allowed on Codex, on a Claude Code
  that does not know `onFailure` (2.1.293 does not), and for the entries without it; on 2.1.346 the gate, scope and
  patch entries and the `Skill|Agent` gate refuse it instead ([#586](https://github.com/PIsberg/speckit-agents/issues/586)). The
  installer's smoke check, the [end-to-end tests](#end-to-end-tests) and the
  [live check](#live-check) above are the defences. Input the hook
  cannot use (not JSON, not an object, an event the mode is not wired for) also lets the action
  through, but never silently: the hook makes no decision and shows a
  `speckit-team: ... no decision made` message. The same holds for fields of the wrong type and for
  any unforeseen error: a safety net turns every crash into no decision plus a
  `speckit-team: ... internal error` message. One case fails closed instead: a verdict file that
  cannot be read proves no PASS, so the gate stays shut and says why. Until 2026-10-06 the hook
  crashed on all of these, which allowed the action without a word.
- **`--team skill-agents` trades isolation for cost.** Every role runs on the session's model, with
  the session's `CLAUDE.md`, and sees the whole conversation; the hook enforces lanes, the audit
  gate and the retry limit at each Skill call, and the verdict records; not the report's last line or tool lists ([the table above](#running-the-roles-as-skills---team-skill-agents)).
- **`--team hybrid` isolates only the gates.** The four writers share the session's context, model and
  tool list as in skill-agents; spec-auditor, spec-gatekeeper, security-reviewer and load-tester run as
  agents. One run a shape on the fixture put it between them in dollars (#428).
- **Role skills are not denied outside a Spec Kit repo.** Inside one, the hook denies a
  `speckit-role-<role>` call outside a typed `/speckit-team --team skill-agents` request. In a repo
  without `.specify/` every hook mode exits with no output, as the constitution requires of the team
  there, so the model can call a role skill, and its `scope role` and `lane role` hooks stay
  registered for the session and decide nothing. Nothing is written and nothing is blocked (#179).
- **A subset team's retry count is the active feature's.** A run without a spec still counts
  implementer's `RESULT: RED` reports against the feature `.specify/feature.json` names: 3 in a row
  block implementer there until a GREEN, a new audit, or you delete the record, and
  spec-gatekeeper's word replaces that feature's.
- **The first `Team:` line of a request is held to your typing, not to your answer.** Typed with
  `--team <roles>`, a first line that drops a role you typed is refused (#373); typed without, a line
  naming less than the full team waits for an answer (#366). Neither reads what you answered: once
  any answer is in the transcript, the main session writes the line and the hook takes it.
  Once a request's team has spec-auditor, no later line can drop it, but a first line without it
  opens the gate for that request's test-writer and implementer. Only `--team noagents` comes from
  your own typing, which is why only it opens the gate for the main session. Telling requests apart
  needs Claude Code to send the typed `/speckit-team` to the `UserPromptExpansion` hook (seen on
  2.1.293 in CI and 2.1.296); without that, a second request in the same session keeps the first
  one's team if it had spec-auditor, and a new session starts afresh.
- **A rule only in `CLAUDE.md` does not reach the read-only agents.** spec-auditor, spec-gatekeeper
  and security-reviewer start without the user's and the project's `CLAUDE.md`
  ([Handoffs are lossy on purpose](#handoffs-are-lossy-on-purpose)). A rule they must check goes in
  the constitution. A Claude Code older than the `omitClaudeMd` field gives every agent the files as
  before, and the writers then get the project's twice; which versions lack it was not checked.
- **Your personal rules do not reach the agents that write.** Since
  [#268](https://github.com/PIsberg/speckit-agents/issues/268) they get only the repository's
  `CLAUDE.md` files and rules. A rule of yours that the code must follow (a test style, a commit
  rule) belongs in the project's `CLAUDE.md` or the constitution. Also left out: the `CLAUDE.md` of a
  folder above the repository (for a repository under your home folder that includes
  `~/.claude/CLAUDE.md` itself), your rules in `~/.claude/rules/`, and any import or rule whose real
  path is outside the repository (`@~/...`, `@../...`, a symlink out). A file `claudeMdExcludes` names in your,
  the project's or the local settings is left out for the writers as Claude Code leaves it out for
  the session ([#555](https://github.com/PIsberg/speckit-agents/issues/555)); the managed settings'
  list is not read. Whether Claude Code still loads
  a subfolder's `CLAUDE.md` into an agent with `omitClaudeMd` when it reads a file there was not
  checked.
- **The drift check matches IDs as text.** `tools/drift.mjs` tells feature 003's FR-014 from
  feature 007's only on a line that names the feature by its number (`003 T012 FR-014 ...`, as this
  repo's tests do, [#212](https://github.com/PIsberg/speckit-agents/issues/212)). In tests that name
  no feature, the same ID of another feature in the same test file still hides drift, so no problems
  reported is not proof that every requirement is still tested. A test task is told from a docs task
  by its opening words ("Tests in", "Contract test for"), so a test task worded otherwise is not
  checked at all. At spec-gatekeeper's `APPROVED` the hook also checks every FR of `spec.md`, cited or
  not, but only that some test line names it with the feature's number (#235): one whose ID a test
  names without testing it, or one a task excuses with `No test:`, still rests on the gatekeeper's
  own trace. A requirement is one `spec.md` defines in bold (`**FR-001**:` or `**FR-001:**`) or as a
  list item opening with the ID and a colon (`- FR-001: ...`); one written only in a table row or in
  prose is not checked, and the hook records the `APPROVED` with a message saying so
  ([#371](https://github.com/PIsberg/speckit-agents/issues/371)).
- **`--team noagents` checks nothing the agents' hooks check.** No lane, scope, retry or report
  hook runs, since they belong to the agents; the session follows Spec Kit's own commands, and the
  only stop on a failing build is the skill's 3 failed runs in a row.
- **Without an active feature the retry limit is kept under the branch.** With implementer chosen and
  no `.specify/feature.json` naming a feature directory (`--team build`, or any team without
  product-owner), the hook counts `RESULT: RED` and records spec-gatekeeper's word under the run's branch
  (`.git/speckit-team/retries/<branch>.json`, `ends/<branch>.json`), and the limit holds as with a feature
  ([#506](https://github.com/PIsberg/speckit-agents/issues/506)). On main or master nothing is counted: the
  skill stops relaunching implementer after 3 `RESULT: RED` in a row, nothing enforces it, and the final
  report says so. The skill switches off main before the first launch, so a team run reaches that only by hand.
- **Inline tests can't be told apart.** Tests that live inside production files (Rust
  `#[cfg(test)]`) can't be identified by path.
- **Read-only isn't airtight.** spec-auditor, spec-gatekeeper and security-reviewer have no Write
  or Edit tools, and `scope none` denies the Bash writes it can read, but a script or an interpreter
  (`node -e`, `python -c`, a package script) can still write a file. `lane none` at their Stop sees it
  afterwards: spec-auditor and security-reviewer are sent back to restore it, spec-gatekeeper only
  warned, so a change it makes reaches the main session as a `WARNING` and is not undone by a hook
  (#412). Likewise the git-directory guard stops `Write`, `Edit` and a Bash command that
  names a file there (in any spelling Windows folds together, through symlinks, and from a linked
  worktree), not a script's own writes.
- **A Bash write the hook cannot read is caught when the agent stops, not before.** The `scope`
  rules deny the files a Bash command names
  ([What a scope rule reads in a Bash command](#what-a-scope-rule-reads-in-a-bash-command)); a file
  written some other way through Bash is caught by the [lane check](#the-lane-check) at the Stop of
  product-owner, architect, test-writer and implementer, which sends them back to restore it, and at
  the Stop of the three read-only agents: spec-auditor and security-reviewer are sent back the same
  way, spec-gatekeeper only warned ([#412](https://github.com/PIsberg/speckit-agents/issues/412)).
- **Subagents can't ask you questions.** product-owner returns its questions, each with 2 to 4
  options, recommended first, and the main session asks them with those options
  ([#216](https://github.com/PIsberg/speckit-agents/issues/216)). Nothing checks that it keeps them.
- **Skipping Spec Kit's skill on a revision is prompt text.** product-owner and architect run the
  hook's `phase` command for `speckit-specify`, `speckit-plan` and `speckit-tasks` on a first run and
  are told not to run it on a revision. No hook checks either half, so an architect asked to do one
  small thing can still run it and follow all of `speckit-plan`, and either agent can still read the
  SKILL.md files instead.
- **`phase` reads the skills of Spec Kit 1.2.5.** It finds the extension-hook sections by their
  headings (`## Pre-Execution Checks`, `## Mandatory Post-Execution Hooks`, and in `speckit-analyze`
  `### 9. Check for extension hooks`), a setup step by its
  ``Run `.specify/scripts/...` `` line, and `create-new-feature` in its PowerShell or bash variant. A
  Spec Kit that names them otherwise, or its Python variant, gets the skill printed as it is: nothing
  fails, and nothing is saved. `test/hook-phase.test.mjs` runs the command on the Spec Kit files this
  repository has installed, so an update here that loses the saving turns it red. Extension hooks are
  read, never run: a mandatory one is handed to the agent with its own skill's text, and an optional
  one is named in a line as the user's to run. One pair of full runs has used the command
  (2026-11-29: architect's input 49% lower, product-owner's 24%, [docs/measurements.md](docs/measurements.md#spec-kits-phases-from-the-hooks-phase-command-461);
  [#461](https://github.com/PIsberg/speckit-agents/issues/461)).
- **spec-auditor has its instructions only if it runs `phase analyze`.** Until
  [#531](https://github.com/PIsberg/speckit-agents/issues/531) Claude Code preloaded `speckit-analyze`
  ahead of every audit; now the auditor's first call prints it, 3,977 characters shorter. Its body
  still carries the verdict rules, but an auditor that skips the call audits without Spec Kit's
  detection passes, and no hook checks that it made the call. In the paid audit cases of `tools/eval.mjs`
  (2026-11-29) it made the call first in 18 of 18 launches and gave the right verdict in 18 of 18, as the
  preload arm did; the change saved nothing, since the call takes a response of its own
  ([docs/measurements.md](docs/measurements.md#spec-auditor-the-preload-against-phase-analyze-531),
  [#536](https://github.com/PIsberg/speckit-agents/issues/536)).
- **The team never merges.** It stops at the PR.
- **The fast track guards against mistakes and drift, not evasion.** Its threat model is an agent
  that overreaches by accident. It does not cover one that evades the hooks on purpose through the
  shell. By category, the fast track does not guard against:
  - **git aliases:** a commit, push or PR made by a program whose command does not name it (a git
    alias from a config file, `npm version`, a script, `make release`, `curl` to the GitHub API, an
    command whose text is only read at run time such as `eval "$(cat cmd.txt)"`) is not denied before
    it runs. A commit is still caught at the end, and a push to a named remote moves a
    remote-tracking ref, which stops the run at the next tool call and fails it at the end
    ([#72](https://github.com/PIsberg/speckit-agents/issues/72)); you delete the stray branch or PR.
    With the installer's allow rule in place, git refuses such a push over the network outright
    (network access, below).
  - **scripts:** the same holds for any script `patcher` writes and runs.
  - **package scripts:** a `package.json` script, a Makefile target or a test runner's hook that
    commits, pushes or changes files is not seen before it runs.
  - **writes outside the repository:** a Bash write anywhere other than the repository and the
    Claude config directory is not caught.
  - **network access:** git's network transports are off for `patcher`'s commands
    ([What the hooks stop](#what-the-hooks-stop)), so git refuses any push or fetch over the
    network, a push straight to a URL included. `gh` and `glab` find no stored login
    ([#123](https://github.com/PIsberg/speckit-agents/issues/123)) and no token in the environment
    ([#138](https://github.com/PIsberg/speckit-agents/issues/138)), but a script that reads the
    keyring with `gh auth token` (gh 2.89) still gets one, which is deliberate. Anything else is not
    limited: `curl` with a token, `tea`, `npm publish` from a script
    ([#141](https://github.com/PIsberg/speckit-agents/issues/141)).
    Without the installer's allow rule, and outside `bypassPermissions`, the commands run as typed:
    the history and remote commands named above are denied, a push or fetch through a named remote
    is caught by the ref it moves, and a push straight to a URL, which moves no remote-tracking ref,
    is not caught. Limiting the rest needs a sandbox or an environment for one agent's Bash, which
    Claude Code does not offer (no subagent setting for either in 2.1.296); a command that sets
    `GIT_CONFIG_COUNT` itself or passes `git -c protocol...` undoes the switch-off, which is evasion
    on purpose.
  - **other forge CLIs:** `patcher`'s command deny matches `gh`, `hub`, `glab` and `tea`. Any other
    forge CLI that opens a merge request is not stopped before it runs. A commit made that way is
    still caught by the end check, and the skill makes the real commit and PR only after that
    check.
- **The command check matches words.** A command that only mentions `git push` or `gh` is denied
  too.
- **Fast-track state is protected from `Write` and `Edit`, and from Bash only by name.** A Bash
  command that names `.git/speckit-team` is denied, but one that reaches it another way (a script,
  a path built at run time) is not. A change hidden by rewriting the start record stays
  uncommitted: a protected file hidden that way is not in the accepted record, so the skill does
  not commit it. The skill keeps its own notes of the start commit, the installed hook's hash, the
  remote-tracking refs and the files uncommitted at the start, which `patcher` cannot reach, and
  checks them before it commits, so a rewritten start record cannot hide a commit, a push to a
  named remote or your uncommitted work from it ([#72](https://github.com/PIsberg/speckit-agents/issues/72)).
- **One fast-track run per worktree at a time.** Two runs share the accepted record and the
  working tree.
- **Installed team files deeper than one folder level are not hashed.** `Write` and `Edit` to them
  are denied, but a change by other means is not caught. Any change to a hashed team file during a
  run ends it `FAILED` with nothing committed, including one Claude Code or you make to the config
  directory's `settings.json` or `settings.local.json`; run the change again.
- **A read that follows a read is not measured again.** `patcher`'s `patch` hook skips its checks
  on a read after a read that passed them, and any other call removes that mark. Claude Code runs a
  Bash call beside the reads of its message when it judges the command read-only, and the mark can
  then outlive the call. Of 60 commands tried on 2.1.332 it ran 12 beside a read, none of which
  writes, and all 43 that write alone
  ([The fast track's hook cost per tool call](docs/measurements.md#the-fast-tracks-hook-cost-per-tool-call-444));
  an end-to-end test pins one. A writing command it misjudged would be measured at the next call
  that is not a read, or by the end check, which always measures, so an over-budget run is still
  never accepted ([#449](https://github.com/PIsberg/speckit-agents/issues/449)).
- **Every tool call hashes each file uncommitted at the start.** A tree with many of them pays
  most. The cost is not measured.
- **In the speckit-agents repository the fast track cannot change `package.json`.** It is a
  protected source there; a version bump or a new script goes through `/speckit-team`.
- **A file moved with plain `mv` counts as two files** (a deletion and a new one). `patcher` is told
  to use `git mv`.
- **Each run has its own budget.** Repeated runs on one branch are not summed.
- **Some fast-track rules are prompt text, not hook.** See
  [What is prompt text](#what-is-prompt-text-and-what-was-verified).
- **A generated file git does not ignore counts as production.**
- **Project knowledge files are indexed, not inlined.** Only `instructions.md` has its text injected into agent starting context. Knowledge files under `.specify/projects/<name>/` are listed in the block with path and size so agents can read them on demand with their read tools; they are not dumped into prompts up front.
- **Project size limits are hard caps.** To prevent context bloat, `instructions.md` is strictly limited to 8,192 bytes and projects to 100 knowledge files.
- **A module in the session is followed by prompt, not by hook.** As an agent, a role gets only the modules that name it.
  In `--team skill-agents`, `--team hybrid` (the writer roles) and `--team noagents` the roles run in the main session,
  which holds every active module's block; the skill tells it to follow a module only while acting as a role it names
  (plan decision D1 A), and no hook checks that it does.
- **One active project per command.** Passing multiple `--project` flags or invalid names is refused before any launch.
- **`load-tester`: what is verified, and what is not.** The end-to-end tests fire its hook entries (the
  scope rule, the audit gate, the lane check, `ends`) against the real Claude Code and a fake API. That it
  measures well is pinned only as text in `agents/load-tester.md` (the instrument checks, the budgets, the
  workloads, the record) and tested for those words, not for the behaviour. The six `load-*` scored cases
  were 5 of 5 each with a model on 2026-12-05 (a pinned build, an empty result set and a skipped case each
  `FAIL`). The noisy warning's end reading tells a quiet machine from a busy one in a real session on a fake API, 5 of 5 each way on hosted
  Linux and Windows runners; with their own start readings 2 of the 5 quiet Windows sessions would have warned, macOS always did, and no run
  with a model has been made on a quiet machine
  ([#559](https://github.com/PIsberg/speckit-agents/issues/559)). The `probe` reads the machine's load and a fixed workload's time, which names a noisy run
  and cannot explain one.

## Uninstall

```sh
node install.mjs --uninstall
```

This removes the nine agents, the three skills, the hook, the three `settings.json` entries and the
allow rule it added, and leaves nothing of the installer's behind:

- **Settings:** if nothing else changed your `settings.json` since the install, its original bytes
  are written back, CRLF and inline arrays included. If something did (another tool, you), that
  change is kept and only the gates, the allow rule if the installer added it, and the `--no-fork`
  line if the installer wrote it and it is still `"0"`, are removed, in the file's own format. Your
  own empty `"hooks": {}`, event lists, `"permissions": {}` or `"allow": []` are kept. No backup is made at uninstall, and the install-time copy
  is deleted.
- **The board's memory stays:** `.git/speckit-team/board-memory.json` in each repository, and outside git
  `speckit-board/memory/` in the Claude Code config folder (#548), with the first lines of prompts if history was on
  and each folder's path. Delete them by hand if you want them gone.
- **Files:** only files that carry the installer's marker are removed; a same-named file you wrote
  is left alone. An agent that `--force` replaced is put back.
- **Directories:** only `agents/`, `hooks/` or `skills/` that the install created, and only if
  they are empty. A skill's own folder goes once its `SKILL.md` is removed and nothing else is in it;
  a file you put beside it keeps the folder (`keep ... (not empty)`,
  [#379](https://github.com/PIsberg/speckit-agents/issues/379)).
- **The board mod**, if `--board` installed it: removed with `claude plugin uninstall`, and the
  `speckit-agents` marketplace with it when the installer added it. Claude Code's own state for it
  (under `plugins/`) is Claude Code's to keep. Without `claude` on PATH the uninstall warns, prints
  the two commands to run by hand, and removes the rest.

Audit state stays in each repo's `.git/speckit-team/`, which is safe to delete. An install made
before the record file existed has no record of what it created, so its uninstall keeps every
directory and leaves any older `*.bak-speckit-agents-<time>` backups in place.

## Developing

### Repository layout

| Path | What it holds |
|---|---|
| [`agents/`](agents/) | the nine subagent definitions; the installer replaces `{{HOOK}}` in them with the installed hook's absolute path |
| [`hooks/speckit-team.mjs`](hooks/speckit-team.mjs) | every guardrail, in one script; its modes and where each runs: [docs/CAPABILITIES.md](docs/CAPABILITIES.md#hook-modes) |
| [`hooks/speckit-drift.mjs`](hooks/speckit-drift.mjs) | the drift check and the test-first check (both unchecked where a shallow clone hides the history they read, #572, #578; the test-first check reads the feature's commits only, and is unchecked when no commit adds its `spec.md`, #580; a `stub:` commit's TypeScript declarations are no production code, #581, nor in any language its imports, annotations, headers, bodyless signatures and members with no value, #606, nor the fields, interface methods, enum constants and Python `pass` inside a type, #608, whether it adds the type or not, #610), installed beside the hook and loaded at spec-gatekeeper's `APPROVED` (#228); `tools/drift.mjs` is its command line |
| [`hooks/speckit-hosts.mjs`](hooks/speckit-hosts.mjs) | the host edge of feature 011: another assistant's hook payloads and answers translated to and from the form the hook decides on, and `GUARDRAILS`, what holds on which host ([docs/hosts.md](docs/hosts.md)). Read only when a hook command starts with `--host`; not installed for Claude Code, installed beside the hook by `--host codex` and `--host antigravity` |
| [`modules/`](modules/) | the modules the team ships, installed to `<install dir>/speckit-modules/`: [`jira.md`](modules/jira.md), the epic, story and task breakdown ([Modules](#modules)) |
| [`skills/`](skills/) | the `/speckit-team` pipeline skill, the `/speckit-patch` fast-track skill and the advisory `/speckit-triage` skill, each in `<name>/SKILL.md` |
| [`install.mjs`](install.mjs) | the installer; [`setup.sh`](setup.sh) and [`setup.ps1`](setup.ps1) only check for Node 26 or newer and call it |
| [`mods/speckit-board/`](mods/speckit-board/) | the experimental [board mod](#board-mod-experimental) and its own tests |
| [`tools/usage.mjs`](tools/usage.mjs) | the input tokens of a recorded session and its agents ([Measuring token usage](#measuring-token-usage)) |
| [`tools/live-board.mjs`](tools/live-board.mjs) | the board's interactive checks in a real Claude Code session that vhs drives against a fake API, at no cost ([Board mod](#board-mod-experimental)) |
| [`tools/work-dir.mjs`](tools/work-dir.mjs) | which work folder `live-board.mjs` and `docs/media/record.mjs` may remove before a run: a new or empty one, or one holding only what an earlier run wrote (#566) |
| [`tools/drift.mjs`](tools/drift.mjs) | finished features' test tasks against the tests as they are now, with no model ([Checking old features for drift](#checking-old-features-for-drift)) |
| [`tools/full-run.mjs`](tools/full-run.mjs) | a whole `/speckit-team` run with real models on [`test/fixtures/full-run/`](test/fixtures/full-run/), checked on its records, for the `full-run` workflow ([Full run with real models](#full-run-with-real-models)) |
| [`tools/eval.mjs`](tools/eval.mjs) | `full-run.mjs` repeated per arm and case, each run scored against a known right answer, with counts out of N, tokens and cost ([Scored cases](#scored-cases-and-arms)) |
| [`tools/factory.mjs`](tools/factory.mjs) | a batch of GitHub issues, each run as one headless session on the track its wording picks, with a cost ceiling per issue and a failed check sent back to the session; paid, delivered real issues on the patch track and `--team lite` ([Running a batch of issues headless](#running-a-batch-of-issues-headless)) |
| [`tools/test.mjs`](tools/test.mjs) | `npm test`: every `test/*.test.mjs` under `node --test`, run by the node that starts it ([Test suite](#test-suite)) |
| [`tools/changelog.mjs`](tools/changelog.mjs) | [`docs/CHANGELOG.md`](docs/CHANGELOG.md) from the git history, every non-merge commit by day; `--check` exits 1 when the file is behind ([Making a change](#making-a-change)) |
| [`test/`](test/) | the `node:test` suites ([Test suite](#test-suite)) |
| [`docs/media/`](docs/media/) | this README's GIFs, screenshot and diagram, the vhs tapes, `record.mjs` and the demo feature |
| [`docs/measurements.md`](docs/measurements.md), [`docs/live-results.md`](docs/live-results.md) | the record behind this README: what runs cost and what each finding changed; what was seen in a real session, by date |
| [`docs/hosts.md`](docs/hosts.md) | which assistants the team installs for, the guardrail table by host, and what was measured about each host |
| [`docs/architecture.md`](docs/architecture.md) | an index of `docs/architecture/`: the pipeline and its roles, the team modes, the host edge, the security review |
| [`docs/HARNESS.md`](docs/HARNESS.md), [`docs/TESTING.md`](docs/TESTING.md), [`docs/CAPABILITIES.md`](docs/CAPABILITIES.md), [`docs/GLOSSARY.md`](docs/GLOSSARY.md), [`docs/INVARIANTS.md`](docs/INVARIANTS.md) | working on this repository: the commands, how tests are written, what each part can do, the words, and the facts kept in two places; [`CLAUDE.md`](CLAUDE.md) indexes them |
| [`docs/spec-kit-and-speckit-agents.html`](docs/spec-kit-and-speckit-agents.html) | the presentation on Spec Kit and this team, one self-contained HTML file ([Publications](#publications)) |
| [`.specify/`](.specify/), [`specs/`](specs/) | this repo's own Spec Kit setup: its [constitution](.specify/memory/constitution.md), and one folder per feature |
| [`LICENSE`](LICENSE) | the MIT license; [License](#license) names the files that are others' work |
| [`.claude/settings.json`](.claude/settings.json) | turns fork subagents off for sessions in this repo, so the team's agents run in the foreground ([Foreground launches](#foreground-launches)) |

### Making a change

See [`CLAUDE.md`](CLAUDE.md), the index of the docs on working here, [docs/HARNESS.md](docs/HARNESS.md) for the commands and [docs/TESTING.md](docs/TESTING.md) for the tests. In short: edit `agents/`, `hooks/`, `skills/` or `install.mjs`, run
`npm test`, rerun the installer, and do the [live check](#live-check) if you touched how a hook is
wired. After changing what the board draws or what its buttons do, run `node tools/live-board.mjs`
(vhs, ffmpeg, git and `claude` on your PATH; on Windows vhs 2.0.1 or later, since 2.0.0 leaves
stale cells there and the tool refuses it, #568; about 70 s, no model calls): it types the keys of feature 004's
checks L3 to L6 into an interactive session, writes every screen as text, and prints each check's
result. `node tools/live-board.mjs pane` presses the pane's `[ clear ]` instead of the band's, and
`node tools/live-board.mjs memory` types a prompt and checks the memory pane lists it and scrolls, and
`node tools/live-board.mjs breakdown` opens the board on a feature the Jira module shaped (#604).
A second argument names the work folder, which is removed first, so it must be new, empty or an earlier
run's; any other is refused with nothing removed (#566).

A skill or agent you add or change must stay inside the authoring limits of the constitution's
"Authoring Skills and Agents" (`test/skills.test.mjs` holds the line, description and model-name
limits); the other rules there are review criteria. A prompt change meant to alter a verdict is
measured with `tools/eval.mjs` ([Scored cases and arms](#scored-cases-and-arms)) before it is kept.

Keep [`docs/CHANGELOG.md`](docs/CHANGELOG.md) current: as the last commit of a pull request (of the
last one, for a chain of stacked pull requests), run `node tools/changelog.mjs` and commit the file it
writes. It lists every non-merge commit up to
the commit before, since a commit cannot name its own hash; never edit it by hand.

### Recording the demo media

The GIFs under [What it looks like](#what-it-looks-like) and the board's screenshot under
[Board mod](#board-mod-experimental) come from the [vhs](https://github.com/charmbracelet/vhs)
tapes in `docs/media/`. To record them again, with vhs, `specify`, `claude`, git, ffmpeg and
tesseract (with its English language data; `TESSDATA_PREFIX`, if set, must name a folder that holds
`eng.traineddata`) on your PATH, and on Windows vhs 2.0.1 or later (2.0.0 leaves stale cells on the screen
there, #568, so the script refuses it before it makes any folder, #592):

```sh
node docs/media/record.mjs                 # all five; makes live Haiku calls
node docs/media/record.mjs pipeline board  # only the named tapes
node docs/media/record.mjs --setup-only    # build the scratch repo, record nothing
```

The script builds a scratch Spec Kit repo in `~/.cache/speckit-agents-demo` (owner-only, not a
shared temp dir, because it gets folder trust; deleted and rebuilt on every run, and
`SPECKIT_DEMO_DIR` names another folder; a folder holding anything a recording did not write, such as your own
scripts, is refused with nothing removed, #566) with the demo feature in `docs/media/demo/`, installs the
team into that repo's `.claude/`, and starts Claude Code with
`--setting-sources project,local --strict-mcp-config`, so your own hooks, plugins, statusline and
MCP servers stay out of the frame. On Windows the tapes reach that repo through a drive letter
mapped onto the folder with `subst` (the first free one from `R:`), so the paths a session prints
read `R:\repo` instead of one with your user name in it; the letter is removed when the script
ends. The session's `TEMP`, `TMP` and `TMPDIR` point at `R:\tmp` on the same letter, because Claude
Code gives each agent a scratchpad under the temp folder and an agent can print its path. Two things the 2026-11-27 recording of `pipeline` met
([#468](https://github.com/PIsberg/speckit-agents/issues/468)): started from inside a Claude Code session, the recorded one inherits its
`CLAUDE_CODE_*` variables, and `CLAUDE_CODE_EXPERIMENTAL_CODE_MODE` put a "Code Mode" warning in every frame and stalled the
run, so unset them first; and with `SPECKIT_DEMO_DIR` the skill's first check wants the folder's real path trusted, not
`R:\repo`, so trust it once (the default folder kept its trust from earlier runs). The `board` tape loads the board from this checkout with
`--plugin-dir`, in fullscreen so the pane docks, after staging the demo feature mid-build: three
tasks ticked, and an audit PASS and one RED recorded by the hook. It swaps test-writer and
implementer for stand-ins that only report, so its agent rows cost two short Haiku runs.

> [!CAUTION]
> Look at every GIF and screenshot before committing it. The tapes hide the working directory in
> the startup logo (`CLAUDE_CODE_HIDE_CWD=1`), but the logo still names the model and your plan,
> such as `Haiku 5.5 · Claude Max`. No setting hides the plan, and the README's GIFs keep it
> (owner decision, [#63](https://github.com/PIsberg/speckit-agents/issues/63)). Each tape records
> into the demo folder and writes the screen as text to `<tape>.txt` there, after each tape
> command. That text misses every frame drawn during a `Sleep` or a `Wait`: on 2026-10-17 an
> agent's Bash call printed its scratchpad path, user name included, in such frames
> ([#62](https://github.com/PIsberg/speckit-agents/issues/62)). So `record.mjs` also reads every
> distinct frame of the GIF (ffmpeg's `mpdecimate`) and every screenshot with tesseract, and writes
> that text to `<tape>.frames.txt` in the demo folder
> ([#143](https://github.com/PIsberg/speckit-agents/issues/143)). It copies a recording into
> `docs/media/` only if neither text shows your user name, your home folder's name nor, on Windows,
> its 8.3 short form, even split across two rows
> ([#60](https://github.com/PIsberg/speckit-agents/issues/60)); otherwise the run exits 1 and the
> files stay in `out/<tape>/` in the demo folder. A failed tape copies nothing, and so does one
> whose frame check cannot run: ffmpeg or tesseract missing or failing, no frame, or no text read
> at all, which is what tesseract without its language data returns. On macOS and Linux the repo's
> path contains your home directory, so a session that prints it fails the check. OCR can misread a
> name, so a passed check is still not a clean recording; step through the frames.

### Running a batch of issues headless

[`tools/factory.mjs`](tools/factory.mjs) runs a list of GitHub issues one after another, each as one
headless Claude Code session in the checkout it is started from
([#488](https://github.com/PIsberg/speckit-agents/issues/488)). It picks the track from the words of the
issue's title and body, with patterns and no model: the full team with `--yes` for an issue marked
`[P0]` or `[P1]` or one that speaks of an architecture, a public contract or a schema migration;
`/speckit-team --team lite --yes` for a new flag, command or option; `--team build --yes` when the text
names a path the fast track protects; `/speckit-patch` for the rest.

```sh
ANTHROPIC_API_KEY=... node tools/factory.mjs --out /tmp/factory --issues 460,461 --max-cost 6 --max-ci-heal 2
node tools/factory.mjs --out /tmp/factory --label P2 --login    # on your own Claude Code login
```

- **It costs money, and it is not sandboxed.** Every issue is a real session with
  `--permission-mode bypassPermissions`. Without `--login` it starts nothing unless `ANTHROPIC_API_KEY`
  is set. `--max-cost` (6 USD unless given) is the ceiling for one issue: its first call gets it as
  `--max-budget-usd` and each later round what is left of it, because a resumed call counts its own cost
  from 0. Under a cent left starts no round. Claude Code ends a call at the first response that takes it
  to its ceiling, so an issue can pass `--max-cost` by one response a call (`overCost`).
- **The batch is one you name.** `--issues` asks GitHub for each number, open or closed, and stops before
  anything runs when one cannot be read. `--label` takes the open issues with that label, 100 at most.
  With neither it refuses: it never runs every open issue.
- **Each issue starts where the batch started.** Before an issue it switches back to the branch it was
  started on, and it stops when the working tree is not as it was then, so a change one session left
  behind is not built on by the next.
- **A failed check is sent back.** After a session it waits for the checks of the pull request of the
  branch left checked out (`gh pr checks --watch`). Just after a push gh can say "no checks reported", or
  the pull request can still show the head before the push (the one pushed is read from the branch's
  remote-tracking ref, when its upstream is the same branch): it asks up to 6 times in all, 15 seconds apart. With a failed or cancelled check, the failed log
  of each run (its last 4,000 characters) goes back to the same session, for `--max-ci-heal` rounds at
  most (2 unless given; 0 only reads the checks). A team-track session is told to route it to
  implementer or test-writer as a REJECTED reason is routed (a needed test first, in its own commit) and
  to push only on spec-gatekeeper's APPROVED (every preset the factory picks has it). A check that contradicts `spec.md`
  (the request, under `--team build`), an answer `--yes` took included, does not reopen it: the round pushes nothing and
  names the line and the check that disagree, for you to decide ([#597](https://github.com/PIsberg/speckit-agents/issues/597)). A session often reads its own failed check before any
  heal round is sent, so every call of a team track also gets this rule, and the one on APPROVED, through `--append-system-prompt`. A `/speckit-patch` session, which has no feature for those roles, is
  given the go for one fix round of its own: `patcher` once more on the same branch, a failing test
  first, then step 4's checks and a push to the open pull request. A round after which the checks still
  fail and the pushed head has not moved pushed nothing, so the issue ends there as `red` with
  `healError` instead of being sent the same failure again.
- **The record** is `<dir>/factory.json`, one entry per issue: `track`, `session`, `cost`, `overCost`,
  `error` (a first turn that printed no result, an API error, or the cost ceiling), `healError` (the same
  for a later round, or a round that pushed nothing, which ends the issue as `red`), `healReply` (the last 2,000
  characters of the last round's own answer, which says why it stopped; left out once the checks are green or its push is seen) and `ciStatus`: `green`, `red`, `pending`
  (a check still running when gh gave up waiting), `no-pr` (the session left no pull request: it stopped for
  the user, or changed nothing), `no-checks` (a pull request with no checks),
  `unread` (gh failed for another reason, a rate limit or a lost login, named in `ciError`) or `skipped`
  (the turn failed, so nothing was checked). The command exits 1 when an entry has an error, went over
  its ceiling, stayed red, could not be read or has no pull request, or when the batch stopped early; 2 when it could not start.

Verified by `test/full-run.test.mjs` with stand-ins for `claude` and `gh` (the fields of a check are
those `gh pr checks --json` gave for this repository's pull request 561 on 2026-12-08), and the three
refusals by running the command. What `--max-budget-usd` does is Claude Code's, so `test/e2e.test.mjs`
pins it with the arguments this tool passes, against the fake API: a call given 2.5 responses' cost ends
at its third response with exit 1 and `error_max_budget_usd`, and a resumed call given 1.5 ends at its
second, not its first, while `total_cost_usd` counts the session (the same on 2.1.293 and 2.1.339,
2026-12-08). On real issues with real models
([#564](https://github.com/PIsberg/speckit-agents/issues/564), [Live results](docs/live-results.md)): four
`/speckit-patch` sessions each pushed a branch and opened a pull request (2026-12-13 and 2026-12-14), and a
heal round fixed a check that failed on a rule the repository did not show (2026-12-14, on Haiku). Four
`--team lite` sessions ran (2026-12-14, on Haiku): three opened a pull request, two of them went green (one
after a heal round that pushed past spec-gatekeeper's REJECTED, which the prompt now forbids), and one stopped on a REJECTED for the user with no pull request.
On 2026-12-22 three more ran on Haiku. A session whose check contradicted the spec revised the spec and pushed in its first turn, before
any heal prompt; with the rule in every call, the next such session pushed nothing and named both sides (#597, 1 run). The third
fixed a failed check in its own first turn and pushed on APPROVED. A heal round that ends that way has not been seen.

### Measuring token usage

To see what a run cost in tokens, point `tools/usage.mjs` at its main-session transcript (under
`~/.claude/projects/<project>/`); it reads the session's agents from `<session>/subagents/` next
to it:

```sh
node tools/usage.mjs ~/.claude/projects/<project>/<session>.jsonl
```

It prints the main session's input, how many agents it launched in the foreground and the
background, the requests that only waited for a background agent, each agent's input and peak, and
the input per model. That last part matches the `modelUsage` input fields of
`claude -p --output-format json` exactly (checked against all four runs in
[Context budget](#context-budget)), with each model's cache hit rate (cache reads over all input)
after it. Output tokens are left out, because transcripts undercount them. Measure a change to the
skill or an agent with it before and after.

Last, it lists any agent that lost its cached prefix: a relaunch of a type on the same model, within
5 minutes of the previous one's last request, whose first request read nothing from the cache. A
first launch is never listed, since an agent's body is a system block of its own and is always
written fresh. On the 53-agent run of 2026-10-09 and 10 it lists none. There, 52 first requests read 0 to
4,366 tokens back (writer agents about 3,000 from each other's launches: their shared `tools:`
line), and one test-writer, relaunched 3 minutes after the last, read its whole 13,984.

### Checking old features for drift

spec-gatekeeper checks a feature once, before its PR. Later changes can drop or move the tests it
traced, and nothing looks again. `tools/drift.mjs` does, for every feature under `specs/`, with no
model and no tokens. The check itself is `hooks/speckit-drift.mjs`, which the installer puts beside
the hook: at spec-gatekeeper's `APPROVED` the hook runs it on the active feature alone and refuses
the word while it reports a problem ([#228](https://github.com/PIsberg/speckit-agents/issues/228)).
In the full run of 2026-10-31 the gate approved FR-006, which two tasks cited and no test held,
on the argument that each test file imports only its own module. A hook installed without the file
records `APPROVED` and says the check did not run.

At `APPROVED` the hook also runs it at spec level
([#235](https://github.com/PIsberg/speckit-agents/issues/235)): every requirement `spec.md` defines
(`- **FR-002**: ...`, as Spec Kit's template writes it, `- **FR-002:** ...` or a plain `- FR-002: ...` list
item; any number of digits, and a letter for a sub-requirement such as `FR-002a`,
[#371](https://github.com/PIsberg/speckit-agents/issues/371)) must be in some test file, on a line naming the feature by its number
(`test('001 FR-002 ...')` or a `// 001 FR-002` comment, as test-writer writes them), since every
feature has an FR-002. A requirement no test can hold, such as a docs one, is excused only by a task
that says `No test: <reason>` right after it (`FR-009 (No test: docs)`). That excuses the ID it
follows and any the reason names, not the task's other IDs, at task level too. An excuse on one task
holds for the whole feature: a test task that cites the same ID owes no test line for it
([#299](https://github.com/PIsberg/speckit-agents/issues/299)). The architect writes
that and you approve it at the tasks stop, not the gatekeeper. A `spec.md` that names FR IDs but defines
none in those forms is not passed in silence: the hook records the `APPROVED` and says no requirement
of it was checked. `tools/drift.mjs` stays at task level, since features built before #235 do
not name their number in every test.

```sh
node tools/drift.mjs <repo>
```

For each ticked test task in a `tasks.md` (its opening words, before the first file, parenthesis or
colon, say test or tests) that names a test file and cites FR IDs, it reports the file if
it is gone, and each cited FR ID that none of the task's test files holds any more (test-writer puts
the ID in each test's name or a comment). The test files that came with the task's tick count as the task's too: those
of the oldest commit that ticked it, or the working tree's changed and new test files while the tick is uncommitted, so a
new test class test-writer wrote for the task holds its IDs without the task naming it ([#606](https://github.com/PIsberg/speckit-agents/pull/606)). They are
read for an ID the named files do not hold for this feature, and another feature's line with the same ID number in a
named file does not stand in the way. In a shallow clone whose boundary is the commit that ticked the task, git shows
that commit adding every file of the tree, so which files came with the tick cannot be told and the ID is reported as
unchecked. A line that names a feature by its number, once the IDs on
it are set aside (`009 T010 FR-008 ...`, `specs/009-x`), holds its IDs for that feature only, so
another feature's test of the same ID number does not hide drift; a line naming no feature holds them
for any ([#212](https://github.com/PIsberg/speckit-agents/issues/212)). A task line numbered with anything after its digits (`T026b`) is reported too, ticked or not: every
check reads a task ID as T and digits, so such a line counts as more text of the task before it, and its `No test:` once
excused that task's requirement ([#543](https://github.com/PIsberg/speckit-agents/issues/543)). One line per problem, then a count; exit 1 with drift, 0
without, 2 when the repo has no `specs/`. A file counts as test code by the hook's own patterns and
`.specify/test-paths`. In a git repo a path git never tracked is skipped, since tasks also name
example inputs and paths inside a subproject. One `git log` over every ref answers that for all the missing
paths of a call at once ([#342](https://github.com/PIsberg/speckit-agents/issues/342); a call per path was 90% of a
check's time, [measurements](docs/measurements.md#the-drift-checks-git-calls-342)). A shallow clone, as CI's
`actions/checkout` makes by default, has no history before its boundary, so a test file deleted before it would look
never tracked and its task would pass. There every missing test path the shallow history does not hold, an example
input or a subproject path as much as a deleted test, is reported as unchecked ("can't tell whether ... was ever
committed: shallow clone"), for a task that cites an ID it would check; the command exits 1 on it as on drift, and at
the gatekeeper's `APPROVED` and test-writer's `RED` the hook goes on with a message naming the task. `git fetch
--unshallow` gives the check its history back, and this repository's CI checks out with `fetch-depth: 0` for its own
run of the check. The hook's test-first check at `APPROVED`, which `tools/drift.mjs` does not run, is unchecked in the
same way when the history it reads stops at the boundary ([#578](https://github.com/PIsberg/speckit-agents/issues/578))
([#572](https://github.com/PIsberg/speckit-agents/issues/572); the same failure was found in addyosmani/agent-skills'
drift check). Success criteria (SC-) are not looked for: test-writer
does not promise to cite them.

`test/drift.test.mjs` runs it on this repository too, so a test moved to another file without its
task fails `npm test`. Its first run, on 2026-10-24, reported 11 problems: ten were feature 003's,
whose tests had moved from `test/hook.test.mjs` to `test/hook-patch.test.mjs` after its tasks were
written, and one was a docs task of 007 that names test files. 003's tasks name the new file now
(#161), and docs tasks are no longer checked. The idea is the drift report of
[google/elephant-goldfish-model](https://github.com/google/elephant-goldfish-model)
(`docs/designs/drift_report.md`), which compares checked-in specs with the code.

## Publications

- [Spec Kit & speckit-agents: presentation](docs/spec-kit-and-speckit-agents.html): the slides on
  Spec Kit and this agent team. It is one self-contained HTML file: download it and open it in a
  browser. GitHub shows the file's source rather than the slides.
- Video: [Spec Kit & speckit-agents on YouTube](https://www.youtube.com/watch?v=q6-1iJ9OndI)

  [![Watch the video on YouTube](https://img.youtube.com/vi/q6-1iJ9OndI/hqdefault.jpg)](https://www.youtube.com/watch?v=q6-1iJ9OndI)

## License

[MIT](LICENSE), copyright (c) 2026 Peter Isberg. Two parts of this repository are others' work, under their own
licenses:

- The [Spec Kit](https://github.com/github/spec-kit) files it installed here (`.claude/skills/speckit-*` and, under
  `.specify/`, the scripts, templates, workflow and git extension): MIT, copyright GitHub, Inc.
  ([its license](https://github.com/github/spec-kit/blob/main/LICENSE)).
- The fonts embedded in [the presentation](docs/spec-kit-and-speckit-agents.html): SIL Open Font License 1.1, whose
  text is in that file.
