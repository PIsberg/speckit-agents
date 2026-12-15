# Harness

The commands that set up, test, lint and check this repository, and what CI runs. What each suite covers and how
many tests it has: README, [Test suite](../README.md#test-suite). How to write a test here: [TESTING.md](TESTING.md).

## Setup

- Node at the floor `package.json` `engines` names, or newer ([Requirements](../README.md#requirements)).
- `npm ci` once per clone. CI's lint, the board's type-check and pre-commit's eslint hook run the pinned eslint and
  typescript from `node_modules`; without them a commit that touches JavaScript fails with `Cannot find module`.
- `claude` on `PATH` for the end-to-end tests, `codex` for `test/e2e-codex.test.mjs`. Without them those tests
  skip, and a skip is not a pass.
- `node install.mjs` after changing `agents/`, `skills/`, `hooks/` or `install.mjs`: sessions run the installed
  copy, not this checkout ([Install](../README.md#install), [Installer options](../README.md#installer-options)).

## Test

| Command | What it does |
|---|---|
| `npm test` | every `test/*.test.mjs` through `tools/test.mjs`, no network beyond localhost. About 11 minutes on the owner's Windows machine, so send the output to a file and read it, rather than wait on one call |
| `node tools/test.mjs test/hook.test.mjs` | one file; `node --test` options go before the files (`--test-name-pattern=x`) |
| `SPECKIT_REQUIRE_CLAUDE=1`, `SPECKIT_REQUIRE_CODEX=1` | the tests that need `claude` or `codex` fail instead of skipping; CI sets both |
| `SPECKIT_E2E_CONCURRENCY=1` | the end-to-end tests one at a time (up to four at once by default) |
| `SPECKIT_E2E_TIME_SCALE=3` | triples their timeouts and session kill timers (CI's Windows leg, #329) |
| `SPECKIT_E2E_NO_HOOK=1` | installs `process.exit(0)` as the hook: every case that proves a hook entry fires must fail ([TESTING.md](TESTING.md#end-to-end-cases)) |

## Lint and type-check

- `npx --no-install eslint $(git ls-files '*.js' '*.mjs' '*.cjs')`: the tracked files, as CI lints them. `npx eslint .`
  also reads untracked folders, so it can fail on files no commit holds.
- `npx --no-install tsc -p mods/speckit-board --noEmit`, after loading the mod once in an interactive session, which
  lays its types ([CI](../README.md#ci)).
- `.pre-commit-config.yaml` runs eslint, gitleaks, shellcheck and the whitespace and end-of-file fixers at each commit.

## Checks by hand

- README, [Live check](../README.md#live-check): after changing a hook's command, event or matcher.
- `node tools/live-board.mjs [pane|memory|breakdown] [<work folder>]`: after changing what the board draws or what its buttons
  do. Needs vhs, ffmpeg, git and `claude` on `PATH`, and on Windows a vhs 0.x release with ttyd (vhs 2 is refused
  there, #568); about 70 s; no model calls.
- `node tools/drift.mjs`: finished features' test tasks against the tests as they are now, no model
  ([Checking old features for drift](../README.md#checking-old-features-for-drift)).
- `tools/full-run.mjs`, `tools/eval.mjs` and `tools/factory.mjs` call real models: paid, or the owner's plan limit
  under `--login`. Run them only on the owner's word ([Full run with real models](../README.md#full-run-with-real-models)).

## Before a pull request

- `node tools/changelog.mjs`, committed as the pull request's last commit (the last one's, for a chain);
  `--check` exits 1 when `docs/CHANGELOG.md` is behind ([Making a change](../README.md#making-a-change)).
- Every doc the change makes wrong, in the same change (constitution, VIII).

## CI

- `.github/workflows/test.yml`: `npm test` on Linux, macOS and Windows, from a checkout with the whole history
  (`fetch-depth: 0`, which the drift check's run on this repository needs, #572), with the oldest supported Claude Code
  (`package.json` `config.claudeCode`, moved by hand) and the Codex CLI of `config.codex`, both required; then
  the lint on Linux; and a `live-board` job on Linux (macOS off for now, #605), with the mod's type-check on Linux.
- `.github/workflows/latest.yml`: the same jobs weekly on the newest Claude Code and Node (#381).
- `.github/workflows/full-run.yml`: a whole run with real models; manual, weekly, or on the `e2e` label, and
  skipped until `FULL_RUN_ENABLED` and the key are set.
- Every version is pinned in one place, held by `test/versions.test.mjs`: README,
  [Where each version is pinned](../README.md#where-each-version-is-pinned). Never write one into a workflow, a hook
  config or a doc.
- "The job was not acquired by Runner of type hosted" on a macOS job is GitHub's capacity, not the change: rerun
  the failed jobs.
