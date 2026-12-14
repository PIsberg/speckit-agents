# speckit-agents

Source for a Claude Code subagent team around GitHub Spec Kit: nine agents, three skills, one hook script and an
installer. This file is an index: each line says what a file holds and when to read it. Read the part you need, not
the whole file; for the README, `grep -n '^#' README.md` first, then that line range.

## Before you change anything
- [docs/INVARIANTS.md](docs/INVARIANTS.md): the facts kept in two places and the test holding each pair. Read it
  before editing `agents/`, `skills/`, `hooks/`, `install.mjs` or `mods/`.
- [docs/HARNESS.md](docs/HARNESS.md): the commands that set up, test, lint and check this repo, and what CI runs.
- [docs/TESTING.md](docs/TESTING.md): where a new test goes, how the end-to-end cases drive Claude Code against a
  fake API, and the traps already met there.
- [.specify/memory/constitution.md](.specify/memory/constitution.md): the rules every change is held to (tests first,
  guardrails never fail silently, docs in the same change). It overrides every other doc.

## What the repo is
- [README.md](README.md): what a user sees and does: install, the pipeline and choosing the team, the guardrail
  table, the audit gate, the retry and lane checks, the fast track, the board mod, troubleshooting, known limits,
  and its "Repository layout", where each file is.
- [docs/CAPABILITIES.md](docs/CAPABILITIES.md): what the team and the tools can do, the hook's modes among them,
  each with its entry point and README section.
- [docs/GLOSSARY.md](docs/GLOSSARY.md): the words used here in a sense of their own (lane, hand-on, stub commit,
  `dictated:`, twin).
- [docs/architecture.md](docs/architecture.md): an index of `docs/architecture/`: the pipeline and its roles, the team
  modes, the host edge, the security review's two gates.
- [docs/hosts.md](docs/hosts.md): which assistants the team installs for, the guardrail table by host, and what was
  measured about each.
- [docs/rules.md](docs/rules.md): every rule of the skills and agents and what holds it; a section added, changed or
  dropped fails `test/rules.test.mjs` until its entry is reviewed.

## Records
- [docs/measurements.md](docs/measurements.md): what runs cost, and which prompt rule each finding led to.
- [docs/live-results.md](docs/live-results.md): what was seen in real sessions, by date.
- [docs/CHANGELOG.md](docs/CHANGELOG.md): every commit by day, written by `node tools/changelog.mjs`.
- [docs/spec-kit-and-speckit-agents.html](docs/spec-kit-and-speckit-agents.html): the presentation on Spec Kit and
  this team.
- `specs/<NNN-feature>/`: one feature's spec, plan, contracts and tasks, and the decisions behind it.

## Never
- Edit `docs/CHANGELOG.md` by hand: regenerate it as a pull request's last commit (a chain's last one).
- Start `tools/factory.mjs`, `tools/full-run.mjs` or `tools/eval.mjs` without the owner's word: they call real
  models, and the factory has delivered real issues on
  the patch track and `--team lite` only (#564, #594).
- Write a tool's version into a workflow, a hook config or a doc: each is pinned in one place, held by
  `test/versions.test.mjs`.
- Build feature 001 or 002 on `mods/speckit-board/`, or change 001's spec for it: a prototype, retired once 001's
  view ships (owner decision, #11).

`.claude/settings.json` sets `CLAUDE_CODE_FORK_SUBAGENT=0`, so the team's agents run in the foreground when it
builds features here. `test/docs.test.mjs` keeps this file an index: at most 80 lines above Spec Kit's block, and a
link to every file in `docs/`.

The SPECKIT block below is Spec Kit's: `speckit-plan` rewrites it to name the plan of the feature it
planned last. Read that plan only when you work on that feature.

<!-- SPECKIT START -->
For additional context about technologies to be used, project structure,
shell commands, and other important information, read the current plan:
`specs/013-board-standalone-memory/plan.md`
<!-- SPECKIT END -->
