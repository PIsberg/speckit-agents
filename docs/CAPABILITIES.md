# Capabilities

What the team and this repository's tools can do, each with where it lives and the README section that explains
it. Where every file is: README, [Repository layout](../README.md#repository-layout). The words: [GLOSSARY.md](GLOSSARY.md).

## Tracks

| Capability | Entry | README |
|---|---|---|
| The whole pipeline: spec, plan, audit, test-first build, final gate, pull request | `/speckit-team <request>` (`skills/speckit-team/`) | [The pipeline skill](../README.md#the-pipeline-skill) |
| A small change in one pass: one `patcher`, at most 30 production lines and 2 files | `/speckit-patch <request>` (`skills/speckit-patch/`) | [The fast track](../README.md#the-fast-track) |
| A suggested track for a request; runs nothing | `/speckit-triage <request>` (`skills/speckit-triage/`) | [Quick start](../README.md#3-a-small-change-the-fast-track) |
| One Spec Kit phase alone | Spec Kit's own command | [Running one phase](../README.md#running-one-phase) |

## Choosing the team

The first words of a `/speckit-team` request; `--team` is not an installer flag
([Choosing the team](../README.md#choosing-the-team)).

| Form | What runs |
|---|---|
| `--team <roles>`, or a preset | the roles named; an absent role's check is reported as skipped (#480) |
| `--team skill-agents` | every role as a skill in the main session ([Running the roles as skills](../README.md#running-the-roles-as-skills---team-skill-agents)) |
| `--team hybrid` | the writers as skills, the gates as agents ([Writers as skills, gates as agents](../README.md#writers-as-skills-gates-as-agents---team-hybrid)) |
| `--team noagents` | Spec Kit's own commands in the main session, no agent |
| `--security`, `--load-test` | adds security-reviewer, or load-tester |
| `--yes` | answers both stops in advance with every recommended option |
| `--project <name>` | hands every agent the project's knowledge ([Project knowledge](../README.md#project-knowledge)) |

## Installer

`node install.mjs` installs the nine agents, the three skills and the hook for Claude Code, and generates the eight
`speckit-role-<role>` skills from `agents/<role>.md` for the two modes that run roles as skills. `--host codex`
(experimental) installs for Codex instead, with `hooks/speckit-hosts.mjs` and `speckit-roles.json`, which records each
role's frontmatter commands for the `role` mode, and `--host antigravity` (experimental) for Antigravity, with the same two
and a hooks file beside each agent ([hosts.md](hosts.md)). The flags: [Installer options](../README.md#installer-options).

## Hook modes

One script, `hooks/speckit-team.mjs`, decides every guardrail; the mode is its first argument. What each entry
refuses, and where it is registered: README, [Guardrails](../README.md#guardrails). `test/docs.test.mjs` holds this list
against the modes the script runs.

| Mode | Runs at | Does |
|---|---|---|
| `scope` | PreToolUse of a write (agent frontmatter, role skills) | lets a role write only inside its lane |
| `gate` | PreToolUse, and `UserPromptExpansion` of the typed commands | holds implementation back until spec-auditor passed, and an implementer launch, once, while test files are uncommitted (#596); with `retries`, the retry limit; with `scope <rule>`, the scope rule in the same process |
| `verdict` | spec-auditor's handback and Stop | records its `VERDICT:` line |
| `result` | implementer's handback and Stop | counts its `RESULT:` line, and sends back a `GREEN` that leaves a named task unticked |
| `ends` | a role's handback and Stop | sends back a report whose last line is not one of the role's words; `--record` keeps spec-gatekeeper's, and the drift check and the uncommitted-tree check (#573) run at `APPROVED` |
| `start` | `SubagentStart` (settings) | records where a role starts, for its lane check and the audit's record, and hands writers their context |
| `lane` | a role's Stop | checks the role's whole diff, Bash writes and commits included, against its lane |
| `patch` | every tool call and the Stop of patcher | the fast track's budget and its end check |
| `relay` | PostToolUse of Agent (settings) | hands the main session what the hooks said inside its subagents |
| `role` | every Codex and Antigravity hook entry | finds the acting role and runs that role's frontmatter commands |
| `project <name> [--init]` | the skills, from Bash | prints the project's knowledge block, or creates the project |
| `module [<name>]` | the user and `/speckit-team`, from Bash | lists the modules (repository and shipped), or prints one module's block (feature 014) |
| `check [team] [--project <name>] [--module <names>]` | each pipeline skill's first step | stops a run whose team is not this install alone (#230); with `--module`, prints each module's block or stops on a refused one |
| `check launch` | the skill on Antigravity, straight after each launch | stops a run whose role started without its own hooks (feature 011) |
| `decisions --recommended` | the plan stop | records every recommended answer in `plan.md` and applies its `Spec:` lines, or changes nothing |
| `clarifications --recommended` | the spec stop | records the open questions as answered with their recommendations, once each (#603), or changes nothing (#427) |
| `phase <specify, plan or analyze>` | product-owner's, architect's and spec-auditor's first call | prints Spec Kit's phase skill with its setup done (#461, #531) |
| `audit --approve` | the user, after a refusal names it | lets the next spec-auditor launch for the feature run, once |
| `probe` | load-tester, before its first and after its last measurement | how busy the machine is, so a load test can say when its numbers are noisy |

## Tools

| Tool | What it does | README |
|---|---|---|
| `tools/test.mjs` | `npm test`: every `test/*.test.mjs` under the node that runs it (#214) | [Test suite](../README.md#test-suite) |
| `tools/changelog.mjs` | `docs/CHANGELOG.md` from `git log --no-merges`; `--check` says if it is behind | [Making a change](../README.md#making-a-change) |
| `tools/drift.mjs` | finished features' test tasks against the tests as they are now, no model; the hook loads `hooks/speckit-drift.mjs` for the same check at `APPROVED` (#228) | [Checking old features for drift](../README.md#checking-old-features-for-drift) |
| `tools/usage.mjs` | a session's input tokens from its transcript | [Measuring token usage](../README.md#measuring-token-usage) |
| `tools/live-board.mjs` | the board's interactive checks, vhs driving a real session against a fake API at $0 | [Making a change](../README.md#making-a-change) |
| `tools/work-dir.mjs` | which work folder `live-board.mjs` and `docs/media/record.mjs` may remove before a run (#566) | [Recording the demo media](../README.md#recording-the-demo-media) |
| `tools/full-run.mjs` | a whole `/speckit-team` run with real models on `test/fixtures/full-run/`, checked on its records; paid | [Full run with real models](../README.md#full-run-with-real-models) |
| `tools/eval.mjs` | `full-run.mjs` repeated per arm and case, each run scored against a known right answer; paid | [Scored cases and arms](../README.md#scored-cases-and-arms) |
| `tools/factory.mjs` | a batch of GitHub issues, each as one headless session; paid; delivered real issues on the patch track and `--team lite` (#564, #594) | [Running a batch of issues headless](../README.md#running-a-batch-of-issues-headless) |

## Board mod

`mods/speckit-board/`: an experimental board in the Claude Code interface that draws the run, and the session's
context, tokens and cost. A prototype, retired once feature 001's view ships (#11)
([Board mod](../README.md#board-mod-experimental)).
