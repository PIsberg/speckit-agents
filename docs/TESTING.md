# Testing

How tests are written here. Which suite runs what: README, [Test suite](../README.md#test-suite). The commands:
[HARNESS.md](HARNESS.md).

## Rules

- Tests first (constitution, I): the test is seen failing for the reason it names before the code that passes it.
  When a test is written after the fact, break the code once and watch it go red.
- Hooks fail open when they crash, so any change that can make the hook throw needs a test.
- No skipped tests. The ones that need `claude` or `codex` skip only when the tool is missing, and CI sets
  `SPECKIT_REQUIRE_CLAUDE=1` and `SPECKIT_REQUIRE_CODEX=1` so they cannot.
- A count stated in a doc (tests, agents, body lengths) is held by a test, or not stated.

## Where a test goes

| You changed | Add a case to |
|---|---|
| a hook mode's decision | `test/hook.test.mjs` (`test/hook-patch.test.mjs` for `patch`), with the helpers in `test/hook-helpers.mjs` |
| a hook entry: its command, event or matcher | `test/e2e.test.mjs`, failing with `SPECKIT_E2E_NO_HOOK=1`; then the [Live check](../README.md#live-check) |
| the installer, or a rule a skill and an agent state to each other | `test/install.test.mjs` ([INVARIANTS.md](INVARIANTS.md)) |
| the host edge | `test/hosts.test.mjs`; a Codex behaviour the edge relies on, `test/e2e-codex.test.mjs`, failing with `SPECKIT_E2E_NO_HOOK=1` |
| a skill's or an agent's text | `test/skills.test.mjs` holds the authoring limits; `docs/rules.md` needs the section's entry (`test/rules.test.mjs`) |
| a doc's links, an index, the license or a workflow badge | `test/docs.test.mjs` |
| a version | `test/versions.test.mjs` |
| a tool in `tools/` | the suite README's table names for it |

## End-to-end cases

Unit tests prove the hook's logic, not that Claude Code fires it; `test/e2e.test.mjs` does. Each case installs the
team into a throwaway config folder, starts the real `claude -p` in a throwaway Spec Kit repo, and points it at a
fake Anthropic API on localhost, so it needs no login and costs nothing ([End-to-end tests](../README.md#end-to-end-tests)).

- The fake API scripts replies per sender, which it tells apart by a marker string in the sender's first user
  message. Each step is one reply: tool calls or text.
- A resumed turn runs `claude --resume` with an `idBase`, so its tool-use IDs do not repeat the turn before's.
- A case that proves a hook entry fires must fail with `SPECKIT_E2E_NO_HOOK=1`. README's "The N tests fire every
  hook entry" is held by `test/install.test.mjs`, which counts from the scope-hook anchor case to the end of the
  file, so a case added after the anchor changes N.
- The full-flow cases run `/speckit-team` from the request to `APPROVED` once per leg (agents, skill-agents, hybrid)
  in the repo `tools/full-run.mjs` builds, and judge it with the same `checkRun` a paid run passes. Every sender
  must make exactly its scripted number of requests (a Stop sent back costs one more), and no tool call may come
  back as an error (a hook's denial). A planned failure, such as a red test run, reports its exit code instead of
  exiting non-zero.

Traps already met:

- A test's git repo runs the user's git hooks unless it says otherwise: a global `core.hooksPath` whose pre-commit
  refuses failed 626 of 985 tests (2026-12-13). Make every repo with `initRepo` from `test/hook-helpers.mjs`, which
  sets the repo's `core.hooksPath` to the null device, and clone with `-c core.hooksPath` (a clone does not inherit
  it); `tools/full-run.mjs`, `tools/live-board.mjs` and `docs/media/record.mjs` set it too. A test in
  `test/hook.test.mjs` fails on an `init` or `clone` argument, or a `git init` or `git clone` in a string, in
  `test/`, `tools/` or `docs/media/` that names no `core.hooksPath` on its line or the next (#574).
- The session inherits the test runner's environment. `fakeEnv` drops `CLAUDE*`, `ANTHROPIC_*`, `AI_AGENT` and
  `NODE_TEST_CONTEXT`; with the last one set, a `node --test` inside the session runs no test file and passes.
- The fake API tells the senders apart by a marker in their first message, read without its system reminders: since
  a release of December 2026, Claude Code's auto mode copies the launching session's prompt into a subagent's first message as one, and
  every agent was taken for the main session (7 cases red, 2026-12-18). The agent's transcript holds that copy as an
  `attachment` entry, so its first `user` entry, which the hook reads, is still its own prompt.
- A scripted shell command runs on Linux, macOS and Windows. BSD sed reads `sed -i 's/../../' file` as a backup
  suffix and changes nothing; edit files with Read and Edit, or with `node -e`.
- spec-gatekeeper's test-first check refuses a stub committed with the tests, or without a `stub:` subject: the
  implementer commits `stub: <task IDs>` itself. TypeScript declaration lines in that commit (types,
  interfaces, `declare`, signatures) count as stubs (#581), and so in any language do imports, package lines,
  annotations, type and function headers, bodyless signatures, members with no value and each language's
  not-implemented signal (`NotImplementedError`, `UnsupportedOperationException`, `TODO()`, `unimplemented!()`);
  runtime code does not (#606). A finding names the commit, and for a `stub:` one the line it read as code. A field of a
  Go or Rust struct, of a Python class or of a Java or C# class (with no modifier too), an enum constant, a Go
  interface's method and a Python class's `pass` or `...` count as stubs inside their type (#608), one that was there
  before the commit too, and so do an enum member with a literal value and a `Protocol` method's `...` (#610). A field
  with a value is still code, so a scratch repo's stub that has one gets the finding.
- A fresh `CODEX_HOME` syncs OpenAI's curated plugins with a `git fetch` from github.com, which can hold
  `codex exec`'s exit until it ends: 14 s of a 15 s session unloaded, past the 150 s limit with four suites at once
  (measured 2026-12-13, Codex 0.166.0). `test/e2e-codex.test.mjs` sets `[features] plugins = false` and fails a
  session whose `CODEX_HOME/.tmp` holds anything of the sync (`plugins.sync.lock`, `plugins-clone-*`) (#571). A
  session still tries `ab.chatgpt.com`; nothing waits on it.

## Checks with a real session

- `tools/live-board.mjs`: the board's checks in an interactive session vhs drives against the fake API, at no cost.
- `tools/full-run.mjs` and `tools/eval.mjs`: real models, paid; a prompt change meant to alter a verdict is measured
  with `tools/eval.mjs` before it is kept ([Scored cases and arms](../README.md#scored-cases-and-arms)).
- `tools/usage.mjs`: a session's input tokens; measure a skill or agent change before and after
  ([Measuring token usage](../README.md#measuring-token-usage)).
