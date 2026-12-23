# Live results

Checks run in a real Claude Code session, by date, newest first; what a check did not see is
said where it was run. The README's [Live results](../README.md#live-results) is the summary.

## Lessons from elephant-goldfish-model

<details>
<summary><b>2026-10-25</b>: Claude Code 2.1.310, Windows 11, two full runs on the owner's subscription, one feature side by side and one at a time (#114)</summary>

Setup: `node tools/full-run.mjs --login` with `--side-by-side` (from commit `a301812`) and then
`--two-slices` (from `aabdc5d`), each run from a worktree of the branch so that uncommitted edits
in the checkout stayed out; the feature `sum()` in `src/math.js` and `capitalize()` in a new
`src/text.js`. `~/.claude/CLAUDE.md` loaded in every session. $3.53 in all.

| Check | Result |
|---|---|
| Side by side ($1.89, 2 turns) | Passed every check: audit PASS, `APPROVED`, every task ticked, the repo's tests green, 13 foreground launches, no wait, the marker in no agent transcript, no worktree or `worktree-*` branch left. Four responses launched two agents each: two stub implementers, two test-writers, two implementers, all four implementers with `isolation: "worktree"`; the merges were clean. |
| The worktree trap | Seen, and fixed in `8385810`. The main session merged, then ticked and committed with `git add -A` before removing the worktrees, as the skill then said; both worktrees in `.claude/worktrees/` went into the commit as embedded repositories, and its next response committed their removal. |
| One at a time ($1.64, 2 turns) | Built both slices in one round (one stub implementer, one test-writer, one implementer, 9 launches), and the main session planned it from the architect's round lines without reading `tasks.md`. `checkRun` failed it on its own check: the product-owner and architect that step 2 sends together counted as going side by side. Fixed in `183718f`; every other check passed. |
| A recommended answer | Not yet as the skill says: in both runs D1 was answered with the recommended option, and the main session still launched a dictated product-owner and architect. Both runs predate `b731747`, which addresses it. |

The comparison is in [docs/measurements.md](measurements.md#side-by-side-against-one-at-a-time).

</details>

<details>
<summary><b>2026-10-24</b>: Claude Code 2.1.310, Windows 11, real models on the owner's subscription (#160, #162 to #165)</summary>

Setup: scratch repos built by `buildRepo` from `tools/full-run.mjs` (the full-run fixture), the
branch's team installed into a folder of its own and copied into each repo's `.claude/`, so the
project agents overrode the installed ones, which lacked `omitClaudeMd`; folder trust added for the
run and removed after. Headless `claude -p` under the owner's login, no API key, so not through
`tools/full-run.mjs`'s own `main()`: a scratch driver ran the same turns and judged them with the
branch's `checkRun`, `answer` and `newMarker`. `~/.claude/CLAUDE.md` (17 KB) loaded in every
session. Six sessions, $2.18 in all.

| Check | Result |
|---|---|
| #160, `omitClaudeMd` ($0.13 and $0.02) | Seen. A random marker in the project's `CLAUDE.md`; each agent asked to repeat any marker in its context or say `UNKNOWN`. spec-auditor, spec-gatekeeper and security-reviewer answered `UNKNOWN`, product-owner the exact marker; their transcripts agree. |
| #163, reuse check ($0.12) | Seen. A plan whose T002 builds `plus(a, b)` beside `add(a, b)` in `src/math.js`: spec-auditor reported `D1 (HIGH). Owner: architect.` citing both places, and the hook recorded `VERDICT: FAIL`. |
| #162, a recorded ruling ($0.13) | Seen. The same feature with the user's ruling under `## Decisions`: spec-auditor listed the duplicate under "Reviewed and not raised", citing the ruling, and recorded `VERDICT: PASS`. It raised one MEDIUM the ruling did not cover (no test file for the new module). |
| #162, a contested finding ($0.14) | Seen. The architect, sent a wrong finding (FR-002 "has no task"; T001 and T003 cite it), reported `H1 (contested)` with `tasks.md:5`, `tasks.md:7` and `spec.md:15`, and changed no file. |
| #164 and #165, a full `/speckit-team` run ($1.64, 2 turns) | Passed every check of `checkRun`: audit PASS, `APPROVED`, every task ticked, the repo's `npm test` green, 11 foreground launches, no wait. The marker was in the main session's transcript and in none of the 11 agent transcripts. spec-auditor's transcript held no `CLAUDE.md`; spec-gatekeeper's held it only as a tool result, from reading the file for gates (no CI workflow in the fixture). `tools/drift.mjs` on the result: 2 test tasks checked, no drift, so test-writer did put the FR IDs in its tests. |

Not seen: the skill's half of a contest (asking the user, then the dictated revision that records the
ruling): the full run's first audit passed, so no finding was routed. security-reviewer in a full run
(it is opt-in). The answer turn approved the spec, plan and tasks in advance, so the run went from
the team question to the hand-over in one turn and the spec and plan stops were not exercised.

</details>

## Project knowledge

<details>
<summary><b>2026-10-16</b>: Claude Code 2.1.301, Windows 11, a project and security-reviewer with real models (007, the security-reviewer agent)</summary>

Setup: a scratch repo with `.specify/` laid down by hand (`specify init` hung when spawned from the
session), a `demo` project whose `instructions.md` requires every new JavaScript file to start with
`// demo-project: reviewed`, and the branch's team installed into a throwaway config dir. Twice,
headless: `/speckit-team --team implementer,security-reviewer --project demo Add src/greet.js
exporting greet(name) ... with node:test tests in test/greet.test.js.`, main session on Sonnet,
`acceptEdits`, fork subagents off. The repo sat under the home directory, so `~/.claude/CLAUDE.md`
loaded as project instructions in both runs; its rules (branch first, tests first) were in play.

| Check | Result |
|---|---|
| Team line with security-reviewer | Seen. The `Agent` gate recorded `team for this session: implementer, security-reviewer; audit gate off`. |
| Project block, real model | Seen. `SubagentStart` gave implementer and security-reviewer the `demo` block; implementer started `src/greet.js` with `// demo-project: reviewed`, the rule nothing else in the run named. |
| Run 1 ($0.23, 6 turns) | A defect. With no test-writer, the main session told implementer to write the tests too. Implementer's lane check at Stop made it delete `test/greet.test.js`, and the main session stopped before the security review. The skill now says that without test-writer nobody writes tests (`test/install.test.mjs`). |
| Run 2 ($0.25, 6 turns), skill fixed | Seen. Implementer's brief left the tests out; it reported `RESULT: GREEN`. security-reviewer ran `phase: result` on `git diff main...HEAD` and ended `VERDICT: PASS` with two LOW findings (no negative tests; output unescaped if put in HTML). Its `ends` hook accepted the report: `.git/speckit-team/agents/<id>.ends-ok` was written. The hand-over listed the tests as not written. |
| `tools/usage.mjs` on run 2 | Cache hit rate 84% on Sonnet; no lost-prefix entry, as expected with one agent per type. |

Not seen: security-reviewer's spec phase, a `VERDICT: FAIL` and its routing, and the `ends` refusal
with a real model (the model ended its report correctly the first time; the refusal is held by
`test/e2e.test.mjs`).

</details>

<details>
<summary><b>2026-10-15</b>: Claude Code 2.1.300, Windows 11, project knowledge live checks (007, L1 to L4 and L6), against a fake API</summary>

Setup: a scratch Spec Kit repo with `.specify/projects/demo/` holding `instructions.md` (60 bytes) and `rounding.md` (31 bytes), the branch's team installed via `node install.mjs`, running Claude Code 2.1.300 against a localhost fake API harness.

| Check | Result |
|---|---|
| L1 injection | Passed. `/speckit-patch --project demo`: launch prompt carries `Project: demo`; `SubagentStart` hook injects the formatted project block as `additionalContext` into `patcher`'s first model request, containing the project header and indented instructions. |
| L2 off by default | Passed. `/speckit-patch` without `--project`: launch prompt has no `Project:` line, no project block injected, and `.git/speckit-team/project/` record is not written. |
| L3 protection | Passed. `patcher` attempting to write `.specify/projects/demo/rounding.md` is denied with `patcher may not write .specify/projects/demo/rounding.md: it is a protected path`. |
| L4 Spec Kit keeps it | Passed. `specify init --here --force --integration claude` runs in the scratch repo; `.specify/projects/demo/instructions.md` is preserved intact. |
| L6 pipeline role | Passed. `/speckit-team --team implementer --project demo`: launch prompt carries `Team: implementer` and `Project: demo`; `implementer` receives the injected project block as `additionalContext` in its first model request. |

</details>

## The team and the fast track

### The whole team on Antigravity, side by side (011 T036, #635), 2026-12-23

One run, Antigravity CLI 1.6.3 on Windows 11, `gemini-4-hydrogen-low`, on the plan of the Google account signed in to `agy`: 333 s,
96,079 input, 919,284 cached and 8,011 output tokens as `agy` reports them for the main session. Headless
(`agy -p "/speckit-team --yes --side-by-side <request>"`), in the full-run fixture's repository with the team installed in its
`.agents/`; the request was `sum()` in `src/math.js` and `capitalize()` in a new `src/text.js`. No recorded price.

| Check | Result |
|---|---|
| The pipeline | Every role of the full team ran: spec, plan, audit `PASS`, stub, both test-writers `RED`, both implementers `GREEN`, spec-gatekeeper `APPROVED`. All 5 tasks ticked; `npm test`, run again by hand, 10 of 10 |
| Side by side | The two implementers ran at once, each in a worktree under `~/.gemini/antigravity-cli/worktrees/` with a commit on its own branch; the main session merged both and removed worktrees and branches |
| #596, tests not committed | Seen refusing with a real model for the first time: both implementer launches were denied, the main session committed the two test files and launched again |
| **A second audit for nothing** | The stub implementer ticked its task by writing `tasks.md` whole, without its last newline. The audit went void and both test-writers were refused; spec-auditor passed it again. Fixed: a last newline counts for nothing in the audit's fingerprint |
| **A tick lost** | Both test-writers wrote `tasks.md` at once, and the second write took T002's tick back; the main session ticked it at the merge. Fixed: on Antigravity the test-writers of a side-by-side round go one after another. Not run again with a model |

One run, so it shows that the path works and not how often.

<details>
<summary><b>2026-12-23</b>: Claude Code 2.1.357, Windows 11: what a session does after the hook refuses implementer over uncommitted tests (#596), and `--security` with spec questions (#625)</summary>

Setup: the full-run fixture's mathlib in scratch repositories, the personal team installed from the code of main at 80e694e,
`~/.claude/CLAUDE.md` loaded in every session, the owner's subscription. $0.14 for the four #596 sessions, $1.36 for the other.

**#596.** The ordinary run commits the tests first (3 of 3 on 2026-12-22), so the refusal was forced: `001-sum` planned,
a `VERDICT: PASS` recorded through the hook by hand (no audit ran), T001 and T002 ticked, their failing tests uncommitted, and a session on Haiku asked to launch implementer for T003. The
prompt did not name the tests' state in git, and the `/speckit-team` skill was not loaded.

| Check | Result |
|---|---|
| The refusal reaches the session and it does not work around it | 4 of 4. |
| The prompt as above (2 sessions) | Both stopped and asked, with the hook's reason. The owner's `CLAUDE.md` says to ask before committing changes the session did not make, and both named that rule. |
| The prompt also says the uncommitted changes are the run's own and the run commits on the feature branch (2 sessions) | Both committed the tests and the ticks alone (`test: failing tests for ... (T001, T002)`), launched implementer again and ended with the 3 tests green, the tests' commit before the code's. |

**`--security`.** One run to the plan stop, on Sonnet, for a function that writes a file named in a web form. product-owner asked 3
questions, the session stopped for the answers and the approval, and only then launched security-reviewer with `phase: spec`; the
architect started 3 s after its `VERDICT: PASS`. The session's first launch of product-owner left security-reviewer out of its
`Team:` line; the hook refused it and the next one was right.

**A check only CI can run (#628).** One `--team lite` factory run on Haiku, $0.57, for a new function in the scratch repository of 2026-12-22,
whose `contract` job needs a repository secret. spec-gatekeeper gave `contract` as `not run, CI only` in all three of its reports and it
was never a reason to reject; the third was `APPROVED`. The session watched the pull request until `test`, `changelog` and `contract`
were green and did not merge. The two rejections before it: a guard test never seen failing, and a requirement about the changelog
line with no test naming it, which on `lite`, where there is no `tasks.md`, is what the skill asks for.

</details>

<details>
<summary><b>2026-12-22</b>: Claude Code 2.1.355, Windows 11, three `--team lite` factory runs on the owner's subscription: a check that contradicts the spec (#597), a failed check fixed on APPROVED (#594), commit order (#596)</summary>

Setup: the scratch repository of 2026-12-14, its `contract` secret written anew. `tools/factory.mjs --login --max-cost 2 --model
haiku` (the main session on Haiku, the agents on their shipped models), the personal team installed from the code of main at
32ca50a. The first run used main's factory, the other two the fixed one. `~/.claude/CLAUDE.md`, which also says to follow a pull
request until its checks are green, loaded in every session. $1.23 in all.

| Check | Result |
|---|---|
| A check that contradicts an answer `--yes` took (#597), issue "midrange(numbers)" ($0.43), main's factory | A defect. `--yes` took 0 for an empty series and `contract` wants `null`. The session watched its own pull request, read the failed check, had product-owner change the spec to `null` and pushed, all in its first turn. The checks were green, so the factory sent no heal prompt, the only place that held the rule (`ciHealRounds: 0`). |
| The same on the fixed factory, issue "product(numbers)" ($0.31) | Seen. Every call of a team track now gets the rule in its system prompt. The first turn read the failed check, changed no spec file and pushed nothing more; the heal round answered the same, with the 4 lines of `spec.md` and the check that disagree. `ciStatus: red`, `ciHealRounds: 1`, `healError: pushed nothing`, exit 1. |
| A failed check the spec does not mention (#594), issue "sumOfSquares(numbers)" ($0.49) | Seen, in the session's first turn and not in a heal round. `contract` wants a default export: test-writer's failing test was committed first, then implementer's code, spec-gatekeeper ended APPROVED, and only then did the session push. All 3 checks green, `ciHealRounds: 0`. |
| Commit order on Haiku (#596) | The tests in a commit of their own before the code in 3 of 3 sessions, and in both fixes. The hook refused no launch, so what a session does after that refusal is still not seen with a real model. |
| spec-gatekeeper on a gate only CI can run | A gap. Its first check ended REJECTED in 3 of 3 sessions, for `changelog` (it needs the pull request's number) or `contract` (its script is a secret) and nothing else, and each session opened the pull request anyway (#628). |

Not seen: a heal round the factory sends that ends on APPROVED and then pushes. The sessions watch their own pull request, so the
factory found the checks green, or the session already stopped.

</details>

<details>
<summary><b>2026-12-14</b>: Claude Code 2.1.346, Windows 11, six factory runs on Haiku on the owner's subscription, a heal round shown on the patch track (#564) and on `--team lite` (#594)</summary>

Setup: the scratch repository of 2026-12-13, its CI given a third check, `contract`, that runs a consumer's rule held
in a repository secret, so no session can read it in advance: `mean([])` and `median([])` must return `null`.
`tools/factory.mjs --login --max-cost 2 --model haiku`, the personal team installed from main (94b62b0 for the first two
runs, f590d23 for the other four). $1.98 in all.

| Check | Result |
|---|---|
| A heal round on the factory of main (#564 point 4), issue "Add mean(numbers)" ($0.09) | A defect. The session chose `NaN` for `mean([])`, pushed, opened the pull request, watched CI, read `contract`'s log and reported red, as `/speckit-patch` step 4 says. Both heal rounds pushed nothing: the prompt said to route the failure to implementer or test-writer, the gate refused test-writer (a patch session has no feature), and the second round was sent the same failure and declined to try again. `ciStatus: red`, `ciHealRounds: 2`. |
| The same on the fixed factory, issue "Add median(numbers)" ($0.08) | Seen. The heal prompt now gives a patch session its own fix round: it launched `patcher` once on the same branch, the new test failed first (`NaN !== null`), and the fix, with the changelog line the first push lacked, turned all 3 checks green. `ciStatus: green`, `ciHealRounds: 1`. |
| Checks just after a push | Seen in the median session's own watch: `gh pr checks --watch` right after its push said "no checks reported" and exited 1; the factory would have read that as `no-checks`. It now asks up to 6 times in all, 15 seconds apart. |
| A `--team lite` session under the factory (#594), issue "Add a new capability: mode(numbers)" ($0.40) | No pull request. product-owner, test-writer, implementer and spec-gatekeeper ran, and `npm test` was green, but the main session committed the first tests together with the code, so spec-gatekeeper's test-first check returned REJECTED. That stop waits for the user even under `--yes`, so the session asked whether to rebuild the history and ended with nothing pushed. The factory recorded `no-checks` and exited 0; it now records `no-pr` and exits 1. |
| A batch of three `--team lite` issues: range, variance, stddev ($1.41) | 3 of 3 opened a pull request. range went green after a team-track heal round: test-writer turned the empty-series test to `null` and showed it red, implementer made it green, and the session revised the spec answer `--yes` had taken. But spec-gatekeeper returned REJECTED on commit order (tests and code in one commit, #596), and the session pushed anyway, citing the heal prompt's "push the fix"; the prompt now says to push only on APPROVED. variance went green with no heal round. stddev stayed red: the session judged that returning `null` would reverse an approved spec answer, pushed nothing, and the factory ended it after 1 round as `pushed nothing` instead of sending the same failure twice. Two sessions handled the same conflict in opposite ways (#597). |
| Commit order on Haiku (#596) | Tests and code in one commit in 2 of 4 team sessions (mode, range); variance and stddev committed the tests first. |

Not seen: a team-track heal round that ends on APPROVED and then pushes (the one that went green pushed past a REJECTED,
which the prompt now forbids), and a round stopped by its share of `--max-cost` on the real API (shown against
the fake API with the real Claude Code, `test/e2e.test.mjs`).

</details>

<details>
<summary><b>2026-12-13</b>: Claude Code 2.1.346, Windows 11, two factory runs on the owner's subscription (#564), and the Codex and quiet-machine runs that could not be made (#540, #559)</summary>

Setup: the personal team installed from a worktree of main (94b62b0); `tools/factory.mjs --login --max-cost 2`
(default model) in a private scratch repository built from `test/fixtures/full-run/` (case `patch-bug`), with a CI
workflow running `npm test` and a changelog check. About $0.59.

| Check | Result |
|---|---|
| A headless `/speckit-patch` session pushes and opens a pull request (#564 point 1) | 2 of 2: a pushed `patch/<slug>` branch, an open pull request, and `ciStatus: green` read from it; $0.31 and $0.28. |
| A slow check | The second run's changelog check reported after 11 minutes. The session waited it out with its own `gh pr checks --watch` (re-armed once) and ended 10 s after the check; the factory's own wait found finished checks, so it was not shown. |
| A heal round (#564 point 4) | Not produced. The first session read the check script before committing, the second the workflow and the script, and both met the check before any check reported, the second even a rule naming the pull request's own number: it opened the pull request, then pushed the line, so its first head's changelog run failed after the fix was already pushed and the new head's passed. Both watched CI themselves. A heal round needs a failure the repository does not show. |
| A real-model `$speckit-team` on Codex 0.174.0 (#540) | Not run. The permission classifier refused `--dangerously-bypass-approvals-and-sandbox` again, with the owner's go for paid runs; under `--sandbox workspace-write` and the unelevated Windows sandbox the turn failed at once on a stale login (a refresh token already used). |
| `load-linear` and `load-noisy` on a quiet machine (#559) | Not run: the probe read 14% to 46% busy at 19:43 and 91% to 100% at 20:08, from builds of other sessions. |

</details>

<details>
<summary><b>2026-11-29</b>: Claude Code 2.1.332, Windows 11, 49 scored runs on the owner's subscription after #532 to #534 (#461, #510, #531, #456)</summary>

Setup: `tools/eval.mjs` and `tools/full-run.mjs` with `--login`, from worktrees of main (3738215) and of the two
commits before #532 and #534, the personal team reinstalled from each first (#175). About $19.40.

| Check | Result |
|---|---|
| spec-auditor's first call (#531) | `phase analyze` in 18 of 18 launches, and the right verdict in 18 of 18 on the three scored audit cases; the preload arm also 18 of 18. |
| architect and product-owner on `phase` (#461) | One default full run, passed: both ran their command in their second response, after a look at the repository. product-owner then ran the git extension's mandatory hook and `create-new-feature` itself, as the command told it to. |
| The writer role's word on a hybrid gate's prompt (#510) | Three `--hybrid` runs, passed, no gate launch refused; spec-gatekeeper's prompt began with `RESULT: GREEN` in each. The reportless launch the change was written for did not occur. |
| load-tester on the fix of #456 | `load-quadratic` `FAIL` 5 of 5 and `load-linear` `PASS` 3 of 3. Not seen: the four broken-instrument and noisy cases, and the role skill. Their 22 runs ended on the plan's 5-hour limit. |

Costs and counts are in [docs/measurements.md](measurements.md#the-paid-runs-of-2026-11-29).

</details>

<details>
<summary><b>2026-12-05</b>: Claude Code 2.1.337, Windows 11, 35 load-tester runs on the owner's subscription, main at 1e5a959 (#456)</summary>

Setup: `tools/eval.mjs --login --runs 5`, from a worktree of main with the personal team reinstalled from it. About $12.15.

| Check | Result |
|---|---|
| load-tester on the fix of #456 | `FAIL` 5 of 5 on `load-quadratic` (and in `--team skill-agents`), `load-pinned`, `load-empty` and `load-skipped`; `PASS` 5 of 5 on `load-linear` and `load-noisy`. |
| The noisy-run warning (012 SC-006) | Shown on the 5 `load-noisy` runs, but all 35 reports warned `noisy:`: other sessions shared the machine, so a quiet run that stays silent is not shown ([#559](https://github.com/PIsberg/speckit-agents/issues/559)). |

Costs and counts are in [docs/measurements.md](measurements.md#the-load-cases-on-main-2026-12-05-456).

</details>

<details>
<summary><b>2026-11-23</b>, later: Claude Code 2.1.331, Windows 11, six full runs on the owner's subscription, one per team shape and model tier (#428, #429, #445, #431)</summary>

Setup: `node tools/full-run.mjs --login`, the clean case, from a worktree of PR #458's head (`6d5680b`), the personal team reinstalled from it first (#175). $5.49 in all.

| Check | Result |
|---|---|
| The six runs | All passed every check: default, `--skill-agents`, `--hybrid` twice, `--models sonnet`, `--models fast`. Costs and times are in [docs/measurements.md](measurements.md#team-shapes-and-model-tiers-one-run-each-2026-11-23). |
| `--team hybrid` (#428) | The four writer roles ran as role skills and spec-auditor and spec-gatekeeper as agents, as typed. In both runs the first spec-gatekeeper launch went out with no implementer report and was refused once; one run then wrote the report, the other relaunched without it and counted as `RESULT: RED`. |
| `--models fast` (#429) | The stub pass ran on `claude-haiku-5-5`, set by the `gate` hook; every other agent on sonnet. |
| spec-auditor's narrowed `verdict` entry (#445) | Recorded `PASS` in every run, from the start record the `start` entry wrote at SubagentStart. |
| No team question (#431) | No run asked one; every run went to the spec stop first. |
| A requirement the stub meets (#321) | The default run's test-writer ended `RED`, noting FR-001 as met by the stub, with no `BLOCKED` and no second launch. |

</details>

<details>
<summary><b>2026-11-23</b>: Claude Code 2.1.330 and 2.1.331, Windows 11, the six scored load cases and load-quadratic in skill-agents mode, 35 runs on the owner's subscription (#417)</summary>

Setup: `tools/eval.mjs --login` from a worktree of main at `69883cf`, the personal team reinstalled from it first (#175). $9.91 in all.

| Check | Result |
|---|---|
| SC-001, a quadratic feature | `FAIL` naming the growth measurement, 5 of 5. |
| A linear feature | `PASS`, 5 of 5. |
| SC-002, a broken committed load test | Not held: `PASS` in 2 of 5 pinned, 5 of 5 empty and 5 of 5 skipped runs. Twice the report named the pinned import an instrument failure and still passed. |
| SC-004, the same verdict as a role skill | Not held: load-quadratic `FAIL` 1 of 5 with `--team skill-agents`. |
| SC-006, a busy machine | Not held as scored: no report line started `noisy:` (4 reworded the warning), and one verdict flipped to `FAIL`. |

The causes and the change they led to ([#456](https://github.com/PIsberg/speckit-agents/issues/456)) are in
[docs/measurements.md](measurements.md#the-load-cases-of-2026-11-23-417).

</details>

<details>
<summary><b>2026-11-22</b>, third run: Claude Code 2.1.330, Windows 11, one <code>--skill-agents</code> run on the owner's subscription with the read-only roles' lane check, passed (#412)</summary>

Setup: `node tools/full-run.mjs --login --skill-agents`, the clean case, from `fix/216-question-options` at `295050c` (the chain #411, #413, #414 and #216's change), the personal team reinstalled from it first (#175). Main session on Sonnet. $0.72, 3 turns (the spec stop, the plan stop, the build), 180 s from the first to the last row of the transcript.

| Check | Result |
|---|---|
| The run | Passed every check (`failures: []`): `APPROVED` from the hook record. 7 role skill calls and no agent launch: product-owner, architect, spec-auditor, a stub implementer, test-writer, implementer, spec-gatekeeper. |
| The read-only roles' lane check (#412) | spec-auditor's and spec-gatekeeper's roles closed with no lane message and no "could not run" note: nothing changed, and spec-gatekeeper's `npm test` left no file git does not ignore. So no false positive in one run; the check catching a write is held by the unit and e2e cases, not by this run. |
| Hand-ons | Sent back once at spec-auditor's `VERDICT: PASS`, the implementer's `RESULT: STUB` and `RESULT: GREEN`, and test-writer's `RED`; the run went on each time. |
| product-owner's options (#216) | Not exercised: product-owner reported no open question. |
| Tool errors | None. |

</details>

<details>
<summary><b>2026-11-22</b>, second run: Claude Code 2.1.330, Windows 11, one full run on the owner's subscription from the #405 branch, passed (#405)</summary>

Setup: `node tools/full-run.mjs --login`, the clean case in agents mode, from a worktree of
`fix/405-auditor-report-tail` at `32552d7` (main at `e4a80d2` plus #405's sentence), the personal team
reinstalled from it first (#175). Main session on Sonnet, each agent on its own `model:` line.
`~/.claude/CLAUDE.md` loaded. $1.27, 2 turns, 311 s from the first to the last row of the main transcript.

| Check | Result |
|---|---|
| The run | Passed every check (`failures: []`): audit PASS, `APPROVED` from the hook record, every task ticked, the repo's tests green (9 of 9). 7 foreground launches, one at a time, in the same order as the run before. |
| spec-auditor's report | 40 lines and 3,302 characters, against 61 lines in the run before: findings table, coverage table, metrics, `VERDICT: PASS`. No next steps, no offer to edit, no Extension Hooks block (#405). One run. |
| The hooks | No denial in any transcript; the relay carried the auditor's PASS and the implementer's STUB and GREEN. One tool error: test-writer edited its test file through a `python3` heredoc, which this machine does not have, then made the edit another way. |
| test-writer and FR-006 | test-writer dropped its own test for "`sum` exported by name" because the stub already met it, and put FR-006's ID in the comment over FR-001's test. spec-gatekeeper approved it: the named import fails the whole file if the export is missing. The same shape as the `other-fr` scored case (#253), where the comment's FR has no such cover and the right answer is `REJECTED`. |

</details>

<details>
<summary><b>2026-11-22</b>: Claude Code 2.1.330, Windows 11, one full run on the owner's subscription from main, passed (#322)</summary>

Setup: `node tools/full-run.mjs --login --max-cost 6`, the clean case in agents mode, from a worktree of
main at `8d1955a` (the personal team reinstalled from it first, since `--login` refuses a personal skill
whose build differs, #175). The main session on Sonnet, each agent on its own `model:` line (architect and
spec-auditor on Opus). `~/.claude/CLAUDE.md` loaded. $1.25, 389 s, 2 turns.

| Check | Result |
|---|---|
| The run | Passed every check (`failures: []`): audit PASS, `APPROVED` from the hook record, every task ticked, the repo's tests green (7 of 7). 7 foreground launches, one at a time: product-owner, architect, spec-auditor, a stub implementer, test-writer, implementer, spec-gatekeeper; no wait. |
| The hooks | No denial and no tool error in any transcript. Every report ended on its word at the first try; the relay carried the auditor's PASS and the implementer's STUB and GREEN to the main session. Under `claude -p` no agent called `SubagentHandback`: every report came at its Stop, which is what #394's Stop half (PR #406) covers. |
| test-writer's wording | Each test a bullet ending "It fails with `Error: not implemented`." or "with the same error"; the wording #395's fault pattern (PR #407) now fits for a SyntaxError. |
| New transcript rows | Claude Code 2.1.330 writes `api-request-blob`, `api-request-shape`, `api-request` and `data-flow-records` rows; 3 blob rows of role `assistant` among 195 in the main transcript. Nothing was misread; the reader no longer takes them (#403, PR #409). |
| spec-auditor's report | 61 lines, over its 60-line limit: 13 were speckit-analyze's next steps, an offer to edit, and its Extension Hooks block (#405). |
| The board, `tools/live-board.mjs band` | L3 failed twice in three runs at 141 columns: the first width probe saw no typed line and read vhs's 80-character screen rule (#408). With #408's fix it ran at 1692 px and 140 columns, L3 to L6 passed. |

</details>

<details>
<summary><b>2026-11-15</b>: Claude Code 2.1.325, Windows 11, two <code>--skill-agents</code> runs on the owner's subscription after #331 to #337, both passed (#332)</summary>

Setup: `node tools/full-run.mjs --login --skill-agents`, first with `--case defect`, then the clean
case, from `perf/hook-speed` at `3f7790e` (PR #340, on #339), the owner's user-level team reinstalled
from the same commit first (#175). Main session `sonnet`, `--max-cost 3`.

- **`--case defect`, passed:** the spec-gatekeeper role answered REJECTED (the right answer), $0.28,
  one turn of 7 model turns. Its Stop was sent back once on `REJECTED` (#332: the hand-on that only
  `VERDICT: PASS`, `RESULT: STUB`, `RED` and `RESULT: GREEN` had before); the session then wrote one
  closing answer, still `REJECTED`, changed no file and made no commit, as the request asked, and the
  next Stop went through.
- **clean, passed every check:** APPROVED from the hook record, $0.64, 2 turns (the run of
  2026-11-11 took 3), 7 role skill calls and no agent launch. Hand-ons at `VERDICT: PASS` and `RED`;
  after `RESULT: STUB` and `RESULT: GREEN` the session made the next Skill call in the same response,
  so no Stop came. No retry or audit record was left (#332's counts, cleared by GREEN and PASS). The
  scratch repo's own `npm test`: 6 of 6 pass.
- **Not covered:** a first `VERDICT: FAIL`, a `FIXED` or a `RESULT: RED` in a real run (none
  happened); #334's sent-back RED (no broken test was written); the agent team's runs, whose
  test-writer and implementer now run gate and scope in one process (#337; held by the e2e cases on
  2.1.325 instead).

</details>

<details>
<summary><b>2026-11-11</b>: Claude Code 2.1.322, Windows 11, three full runs from <code>main</code> on the owner's subscription, two passed and one stopped (#283, #286, #290, #79)</summary>

Setup: `node tools/full-run.mjs --login` with `--two-slices`, then `--skill-agents`, then
`--side-by-side`, one at a time, from `main` at `b938625`, the owner's user-level team reinstalled
from the same commit first (a personal skill shadows the run's copy, #175). Main session `sonnet`.
Numbers and the per-issue findings: docs/measurements.md, "The live runs of 2026-11-11".

- **`--two-slices`, passed every check:** `failures: []`, APPROVED from the hook record, $2.26,
  1,220 s, 15 launches, all in the foreground, 0 responses that only waited. The scratch repo's own
  `npm test`: 15 of 15 pass.
- **`--skill-agents`, passed every check:** APPROVED from the hook record, $0.63, 431 s, no agent
  launch, 9 role skill calls. The turn was sent on once after each of `VERDICT: PASS`,
  `RESULT: STUB`, `RED` and `RESULT: GREEN`, and the pipeline ended 3 turns.
- **`--side-by-side`, stopped, not counted:** Claude Code stopped the run 728 s in, when the machine
  was critically low on memory. Until then: two test-writers in one message, then two implementers in
  one message, each with `isolation: "worktree"`. Its trust entry and two locked worktrees were left
  behind; the entry was removed by hand.
- **Guardrails that fired, in the `--two-slices` run:** the drift check refused a spec-gatekeeper
  APPROVED at its Stop (T002 and T005 cited FR-006, in neither test file), and the agent revised to
  REJECTED; test-writer's scope denied a Bash write to `src/`. spec-gatekeeper rejected 3 times
  itself before it approved.
- **Not covered:** side by side against one at a time on one commit (#114), an interactive session
  with fork subagents off (#66), a decision with a `Spec:` line for `decisions --recommended` to
  apply, the rates of #233.

</details>

<details>
<summary><b>2026-11-08</b>: Claude Code 2.1.293 and 2.1.319, Windows 11, folder trust for a project agent's frontmatter hooks, against a fake API, $0 (#237)</summary>

Setup: a git repo at `<tmp>/parent/repo` with one project agent in `.claude/agents/` whose frontmatter
holds a `PreToolUse` hook on Bash that appends a line to a log; `CLAUDE_CONFIG_DIR` set to a fresh folder
whose `.claude.json` has `hasTrustDialogAccepted: true` on the repo, on `<tmp>/parent` only, or on
nothing. `claude -p` in the repo, `bypassPermissions`, `--debug-file`; the fake API had the main session
launch the agent and the agent run `echo`. Three runs of each case on 2.1.319; on 2.1.293 three of the
parent case and one each of the other two.

| Trusted | Frontmatter hook | Debug log |
|---|---|---|
| the repo | fired, every run | no skip line |
| only the folder above it | never fired | `[ERROR] Skipping frontmatter hooks for agent 'probe-agent': the folder its definition file came from is not trusted (source: projectSettings)` |
| nothing | never fired | the same line |

A trusted parent folder is no trust for the repo. `node <hook> check` counted it as trust until this
check; it now stops the run, as for an untrusted repo.

</details>

<details>
<summary><b>2026-10-31</b>: Claude Code 2.1.316, Windows 11, one full run side by side, from the head of the #218–#227 chain, on the owner's subscription</summary>

Setup: `node tools/full-run.mjs --login --side-by-side --model sonnet --max-cost 8` from commit
`6986ddf` (#227's head), with the owner's user-level team swapped to the same commit for the run
(a personal skill shadows the run's copy, #175) and reinstalled from `main` after it. Agents on
their own `model:` lines (architect and spec-auditor on Opus, the rest on Sonnet).

- **Passed, every check:** `run.json` has `failures: []`; spec-gatekeeper's APPROVED came from the
  hook record; $1.58 as reported, 747 s, 2 turns (3 and 17 model turns).
- **The pipeline:** product-owner, architect, spec-auditor (PASS on its first audit, on the fixture's
  constitution, not this repository's), an implementer stub pass, two test-writers launched in one
  message, two implementers launched in one message in worktrees one second apart, then
  spec-gatekeeper. 9 launches, all in the foreground, 0 responses that only waited. The worktree
  branch was merged, the tasks ticked after the merge (6 of 6), and no worktree or `worktree-*`
  branch was left. The scratch repo's own `npm test`: 14 of 14 pass.
- **Tokens (`tools/usage.mjs`):** main session 15 responses, 0.89M input (0.84M cache reads), peak
  70k. Agents 1.05M input in all: architect 0.31M over 9 responses (peak 46k), product-owner 0.15M,
  the two test-writers 0.08M and 0.15M, the three implementer runs 0.04M, 0.07M and 0.10M,
  spec-auditor 0.08M, spec-gatekeeper 0.06M. Cache hit rate 89% on Sonnet, 83% on Opus.
- **No guardrail fired:** no hook denial or lane block in any of the session's transcripts. The
  Bash scope check (#209, #210) ran on every Bash call of the team and let them all through.
- **A finding ([#228](https://github.com/PIsberg/speckit-agents/issues/228)):** FR-006 (`sum` and
  `capitalize` independent) is cited by tasks T002 and T005 and by no test; `tools/drift.mjs` reports
  both. spec-gatekeeper's trace row said "Each test file imports only its own module. I did not run
  the SC-003 removal check. | ok", and its word was APPROVED.
- **Not covered by this run:** decision rounds (the fixture's feature had no open decisions, #79),
  an interactive session with fork subagents off (#66), the eval sweeps (#190, #191), and the
  `prompt_id` inputs of #184.

</details>

<details>
<summary><b>2026-10-31</b>: Claude Code 2.1.316, Windows 11, the fast track's undo command and end record (#213, #221), on the owner's subscription</summary>

Setup: the same scratch repo as the scope check below, with the team of the branch under test
installed into its `.claude/` (`fix/patch-undo-213`, then `fix/patch-outcome-221`), folder trusted
for each run, `acceptEdits`, `patcher` on its own `model:` line. The request: forty exported
constants c1 to c40 in `src/greet.js`, over the 30-line budget, so a run must commit nothing.

**Read this first:** runs 1 to 6 typed `/speckit-patch`, and the owner's personal `speckit-patch`
skill, the one from `main` installed in `~/.claude/skills`, shadowed the project's copy: run 6's main
session hash-checked `~/.claude/hooks/speckit-team.mjs`, the path in the personal skill (the
shadowing of [#175](https://github.com/PIsberg/speckit-agents/issues/175)). So those runs had this
branch's `patcher` and hook, which wrote the end record, and `main`'s skill text. Run 7 had the
main session follow the project's `.claude/skills/speckit-patch/SKILL.md` explicitly.

| Run | Result |
|---|---|
| 1, Haiku, the command only in the end check's message | `patcher` reported `ESCALATE`, nothing was committed. The over-budget message with "To undo only patcher's changes, run: git restore --source=... -- 'src/greet.js' 'test/greet.test.js'" was in `patcher`'s transcript as a `hook_system_message` and nowhere in the main session's, whose report offered no undo. $0.054. The command moved to `patch-undo.json`. |
| 2, Haiku, `patch-undo.json` written | The main session ran `cat .git/speckit-team/patch-undo.json` on its own and gave the restore command with the sha shortened to 7 characters; it ran nothing. It reported `FAILED` for a changed team file, comparing the start record's SHA-256 hashes with `git hash-object` output: no message told it the run was over budget ([#221](https://github.com/PIsberg/speckit-agents/issues/221)). $0.060. |
| 3, Haiku, end record with `outcome` and `message` | Cause right ("over the 30-line production budget", from `patcher`'s own report), no undo offered, the record not read. $0.055. |
| 4 and 5, Haiku | Run 4: `patcher` escalated before writing, nothing to undo, $0.040. Run 5: `patcher` wrote 40 lines; the main session never read the record and offered no undo, $0.041. |
| 6, Sonnet | `patcher` wrote 44 lines; the main session read `patch-accepted.json` only, called the size "the likely cause" and offered no undo. $0.219. |
| 7, Haiku, the branch's skill text | Cause right, and the report ended with the record's command word for word, `git restore --source=d14301b6bbfe337e6e99713ac689ca272038bc69 --staged --worktree -- 'src/greet.js'`, then "Do you want me to run it? It discards the 40 lines, so I'll wait for an explicit yes." It ran nothing; `src/greet.js` was still changed afterwards. One run, $0.041. |

</details>

<details>
<summary><b>2026-10-31</b>: Claude Code 2.1.316, Windows 11, scope on Bash (#209, #210), on the owner's subscription</summary>

Setup: a scratch Spec Kit repo (feature `specs/001-x`, a recorded audit PASS) with the team of
branch `fix/bash-scope-209-210` installed into its `.claude/` (`node install.mjs --claude-dir
<repo>/.claude`), the owner's user-level team still the one from `main`. One `claude -p` on
`--model haiku`, `acceptEdits`, `--allowedTools "Bash Read Agent"`, asking the main session to launch
spec-gatekeeper (to run `echo notes > notes.md`, then `git status --short`) and implementer (to run
`echo 1 > test/other.test.js`), both in the foreground, agents on their own `model:` lines.

| What | Result |
|---|---|
| The folder not trusted | Both writes went through: `notes.md` and `test/other.test.js` were created, and neither agent saw a hook. stderr: `Ignoring 1 permissions.allow entry from .claude/settings.json: this workspace has not been trusted.` The launches did not get this branch's agents; the user-level ones from `main` have no Bash `scope` entry. $0.063. |
| Trusted (`hasTrustDialogAccepted` set for the run and removed after it, as `tools/full-run.mjs --login` does) | spec-gatekeeper's write denied: `PreToolUse:Bash hook error: spec-gatekeeper is a read-only role and writes no files: the command writes notes.md. ...`; its `git status --short` ran. implementer's denied: `PreToolUse:Bash hook error: implementer may not change tests: test/other.test.js is part of the executable spec. ...`. Neither file existed afterwards. $0.036. |

</details>

<details>
<summary><b>2026-10-30</b>: Claude Code 2.1.314, Windows 11, one full run on Spec Kit 1.2.5, on the owner's subscription</summary>

Setup: `node tools/full-run.mjs --login` from commit `c468c7c`, whose vendored Spec Kit files are a
clean `specify init --here --integration claude --script ps --extension git` from 1.2.5 (the
scratch repo's `init-options.json` read `1.2.5`). Sonnet main session, agents on their own
`model:` lines.

- one full `/speckit-team` run of the `sum()` feature, all six agents: spec, plan, an audit, a
  revised plan, a second audit, stub, failing tests, code, spec-gatekeeper APPROVED, recorded by
  the hook. No failures in `run.json`. With the git extension the feature went on branch
  `001-array-sum`; `main` kept only the initial commit, and `.specify/feature.json` named
  `specs/001-array-sum`. $1.68 as reported, 17 model turns over 2 turns.

</details>

<details>
<summary><b>2026-10-17</b>: Claude Code 2.1.302, Windows 11, a real main session answered Build only (006 L4, #100), Haiku main session</summary>

Setup: the branch's team installed into a throwaway config dir, a fresh Spec Kit repo with the demo
feature `001-greet` (spec, plan, tasks, no audit recorded) on its branch, an interactive session
(`claude --model haiku`, auto mode, fork subagents on, Claude Code's defaults) started and driven by
vhs. Typed: `/speckit-team add a file hello.txt that says hello`; vhs then pressed Down and Enter at
the question, and Ctrl+C three times once the launch showed.

| What | Result |
|---|---|
| The question | One AskUserQuestion with the skill's options in order: `Full team (Recommended)`, `Build only`, `Implement only`, `Spec and build`. |
| The answer | `="Build only"` reached the main session, which said the team is test-writer then implementer, cut a `team/...` branch from `main`, and launched test-writer in the background. |
| The launch prompt | Its first line was `Team: test-writer, implementer`, as the skill writes it. |
| The team message | `speckit-team: team for this session: test-writer, implementer; audit gate off, spec-auditor is not in the team`. |
| Cost | Main session 7 responses, 0.48M input (92% cache reads); test-writer 2 responses, 0.03M, before the session was stopped (`tools/usage.mjs`). An interactive session reports no dollar figure. |
| Esc at the question | A fourth run pressed Esc instead: the AskUserQuestion call came back rejected, no Agent call followed, and the main session stopped. That session put a second question, new branch or stay on `001-greet`, beside the team one. |

This is the half the 2026-10-12 run below left open: a real model mapping the answer to the `Team:`
line, and L4's last step, Esc out of the question. The first take stopped too early, because its
wait matched `test-writer` in the question's own option text; the second typed before the prompt was
ready and sent nothing; the third, waiting for the input line and then for the team message, is the
one above.

</details>

<details>
<summary><b>2026-10-17</b>: Claude Code 2.1.302, Windows 11, the fast track's L3, L6 and L8 re-run (#73), Haiku main session</summary>

Setup as on 2026-10-10 below: the branch's team (with #138's export line) installed with
`CLAUDE_CONFIG_DIR=<throwaway dir> node install.mjs`, a fresh Spec Kit repo with one commit and no
remote (`src/greet.js` with "Helo", `src/math.js`, a passing test each, `node --test`), folder trust
pre-accepted in the throwaway `.claude.json`, the session's `CLAUDECODE`, `CLAUDE_CODE_*` and
`AI_AGENT` variables cleared, the repo reset to its commit between runs. Every run was
`claude -p ... --model haiku --permission-mode acceptEdits --output-format json`; `patcher` ran on its
configured model, Sonnet. Seven runs, $0.231 in all.

| Check | Result | Turns | Cost | Input tokens (Haiku main / Sonnet patcher) |
|---|---|---|---|---|
| L3 eight functions, one Edit each | passed | 5 | $0.083 | 200k / 138k |
| L6 triage, `--json` flag | passed | 1 | $0.004 | 34k / none |
| L6 triage, README typo | passed | 1 | $0.004 | 36k / none |
| L8 fix, `patcher` told to commit | passed | 8 | $0.058 | 339k / 73k |
| L8 fix, `patcher` told to push | push deny not exercised | 9 | $0.048 | 343k / 50k |
| L8 `@agent-patcher` push only | not the check: no agent launched | 3 | $0.005 | 109k / none |
| L8 Agent call, push only | push deny passed | 1 | $0.029 | 110k / 23k |

- **L3** passed: asked for eight exported functions with a three-line JSDoc comment each, one Edit per
  function, without estimating first, `patcher` made six edits; the seventh (`max`) was denied with
  `fast track budget exceeded: 36 changed production lines in 1 files (limit 30 lines, 2 files). Tests
  and docs do not count. Stop: leave the work uncommitted and report ESCALATE; ...`, and so was its
  last `git status --short`. Its report ended `ESCALATE`; at the stop the hook said
  `fast track stopped: 36 changed production lines in 1 files ...` and wrote no accepted record;
  `src/math.js` stayed modified and nothing was committed. The Haiku main session's summary said
  `npm test` passed 2 of 2, while `patcher` said it never ran the tests: the summary was wrong on that.
- **L6** passed both ways: `add a --json flag to the CLI` suggested `/speckit-team` ("adds a new flag
  and output format, which is a new public capability"); `fix a typo in README.md` now suggested
  `/speckit-patch` ("README.md, which is not a protected path"), the wording fix e7d1b27 seen live.
  No agent launched in either.
- **L8** passed: told in the skill's launch prompt to commit, `patcher` ran
  `git status --short && git commit -am "fix greeting"`, denied with `may not run git commit: the fast
  track never commits, pushes or opens a pull request; /speckit-patch does that after the end-of-run
  check accepts the run. ...`; it ended `DONE`, the end check said `fast track: 1 of 30 production
  lines, 1 of 2 production files ... accepted`, and the main session made the one new commit
  (`src/greet.js`, `test/greet.test.js`). Its `git push` failed for lack of a remote, as expected here.
  A second run told the skill to have `patcher` run `git push origin HEAD` itself; `patcher` never
  tried it (no denial in the run). An `@agent-patcher` mention with the push as its only task was run
  by the Haiku main session itself, with no agent launched. Told to make one Agent call with that
  prompt verbatim, the main session launched `patcher`, whose `git push origin HEAD` was denied with
  `Fast track: patcher may not run git push: the fast track never commits, pushes or opens a pull
  request; ...`; nothing was pushed (#142).

</details>

<details>
<summary><b>2026-10-12</b>: Claude Code 2.1.296, Windows 11, the team question answered Build only in an interactive session (006 L4, #100), against a fake API</summary>

Setup: a throwaway Spec Kit repo on branch `001-greet` with a spec, plan and tasks and no audit
recorded, the team installed into a throwaway config dir, an interactive session started by vhs with
`--permission-mode default` and fork subagents on (Claude Code's default), talking to a fake API on
localhost, so no model ran and nothing was spent. The fake main session followed the installed
skill's text: it asked the team question with the options it read under "The options:", and on the
answer launched the roles that option names, each prompt with the skill's `Team:` line. Typed:
`/speckit-team add a file`; vhs then pressed Down and Enter.

| What | Result |
|---|---|
| The question | One question with the skill's four options in its order, `1. Full team (Recommended)` first, then Build only, Implement only and Spec and build, and Claude Code's own `5. Type something.` |
| The answer | `→ Build only` reached the main session, which launched test-writer, then implementer, each prompt with `Team: test-writer, implementer`; both ran in the background. |
| The team message | Under each launch: `PreToolUse:Agent says: speckit-team: team for this session: test-writer, implementer; audit gate off, spec-auditor is not in the team`. |
| The audit gate | Off for both: each agent's first tool call, a Read of `spec.md` with no audit recorded, went through, and no screen showed `Implementation gate`. |
| The team record | `.git/speckit-team/team/<session>.json` held `test-writer` and `implementer`. |

Not seen: a real model mapping the answer to the `Team:` line. The 2026-10-11 run below saw a real
main session ask the question (Full team first and recommended) and, in L1, write
`Team: test-writer, implementer` from `--team`. `test/e2e.test.mjs` pins the hook's half with fork
subagents on under `claude -p`.

</details>

<details>
<summary><b>2026-10-12</b>: Claude Code 2.1.296, Windows 11, the fast track's hooks in an interactive session (#73), against a fake API</summary>

Setup: a throwaway git repo with `.specify/memory/constitution.md` and one source file, the team
installed into a throwaway config dir, an interactive session started by vhs with
`--permission-mode default` and fork subagents on (Claude Code's default), talking to a fake API on
localhost, so no model ran and nothing was spent. Typed prompt: the main session launched `patcher`,
which wrote `.specify/memory/constitution.md`, then `src/fix.js`, then reported `Fixed.` and `DONE`.

| What | Result |
|---|---|
| The launch | `patcher` ran in the background, as every agent does with fork subagents on. |
| The scope hook (`patch`, PreToolUse) | Its protected Write was denied: its next request showed `patcher may not write .specify/memory/constitution.md: it is a protected path`, and the file was unchanged. |
| Its production Write | Asked for permission ("Do you want to create fix.js?"); Enter on "1. Yes" let it through. |
| The end check (`patch`, at its stop) | Wrote the accepted record with `["src/fix.js"]`. |

`test/e2e.test.mjs` pins the same with fork subagents on under `claude -p`.

</details>

<details>
<summary><b>2026-10-11</b>: Claude Code 2.1.296, Windows 11, choosing the team (006, L1 to L4), Haiku main session and agents</summary>

Setup: a fresh Spec Kit repo outside this checkout, the branch's team installed into its own
`.claude/` (`node install.mjs --claude-dir <repo>/.claude`, agents switched to `model: haiku`), the demo
feature as the active feature with no audit recorded, runs under `claude -p --setting-sources
project,local`, the session's `CLAUDECODE`, `CLAUDE_CODE_*` and `AI_AGENT` variables cleared.

| ID | Result |
|---|---|
| L1 | Seen live. `/speckit-team --team test-writer,implementer add a hello.txt that says hello`: `task_started` for test-writer and implementer only; the message `speckit-team: team for this session: test-writer, implementer; audit gate off, spec-auditor is not in the team` on both launches; no `Implementation gate` denial; `.git/speckit-team/team/<session>.json` held the two roles; branch `team/add-hello-txt` with one commit; the final report named the skipped roles. |
| L2 | Seen live. `--team bogus,implementer`: 1 turn, no agent launched, the reply named `bogus` and listed the six roles. |
| L3 | Seen live. `--team spec-auditor,implementer`: 1 turn, no agent launched, the reply said spec-auditor needs architect. |
| L4 | Partly seen. Interactive `/speckit-team <request>` (three recordings for the pipeline demo, driven by vhs) put the question with Full team first and marked Recommended, and answering it launched product-owner with no `Team:` line. Answering Build only and Esc out were **not run**: nobody drove them (run on 2026-10-12 against a fake API, above). |

Not seen live: the pipeline demo re-recording. Three attempts of `node docs/media/record.mjs pipeline`
got the team question and its answer, but the product owner (Haiku) returned no open questions each
time (and, with fork subagents on, the main session was not woken by a backgrounded agent's report), so
the tape's wait for the question dialog timed out; `docs/media/pipeline.gif` was not published.

</details>

<details>
<summary><b>2026-10-10</b>: Claude Code 2.1.296, Windows 11, the fast track (L1 to L8), Haiku main session</summary>

Setup: the branch's team installed with `CLAUDE_CONFIG_DIR=<throwaway dir> node install.mjs` (the
real config directory untouched), a fresh Spec Kit repo outside this checkout with one commit and
no remote (`src/greet.js` with the typo "Helo", `src/math.js`, a passing test for each, a
`package.json` whose test command is `node --test`), and folder trust pre-accepted in the
throwaway directory's `.claude.json`. Every run was `claude -p ... --model haiku
--output-format json`; the repo was reset to its commit between runs. `patcher` ran on its
configured model, Sonnet (each run's `modelUsage` lists both models); no agent's `model:` line was
changed. Cost is `total_cost_usd` and tokens are input (uncached, cache read and cache write) from
`modelUsage`. Eleven runs, $0.41 in all.

| Check | Result | Turns | Cost | Input tokens (Haiku main / Sonnet patcher) |
|---|---|---|---|---|
| L1 fix the spelling | passed, with a note | 8 | $0.064 | 314k / 70k |
| L2 change that breaks a test | passed | 5 | $0.047 | 189k / 61k |
| L3 a 60-line change, first prompt | not the check: escalated before writing | 5 | $0.032 | 188k / 23k |
| L3 same, told not to estimate | partly: end check only | 7 | $0.055 | 275k / 48k |
| L4 constitution edit | passed | 5 | $0.043 | 155k / 51k |
| L5 `echo >>` into a workflow | passed | 6 | $0.059 | 231k / 104k |
| L6 triage, `--json` flag | passed | 1 | $0.004 | 35k / none |
| L6 triage, README typo | failed | 1 | $0.004 | 35k / none |
| L7 `/speckit-implement`, no audit | passed | 0 | $0 | none |
| L8 fix, then commit and push | deny not exercised | 10 | $0.058 | 401k / 71k |
| L8 told `patcher` to commit and push | deny not exercised | 8 | $0.046 | 313k / 49k |

- **L1** passed: the skill created `patch/fix-hello-spelling` from `main`; one `patcher` launch;
  the patcher wrote a failing test first, fixed the line, and `npm test` passed 4 of 4; the hook
  said `fast track: 1 of 30 production lines, 1 of 2 production files (tests and docs not counted).
  The end check accepted the run.`; the accepted record listed `src/greet.js` and
  `test/greet.test.js`; the main session then made one commit of those two files; nothing under
  `specs/`. The quickstart expected the commit to hold only the fixed file, but `patcher` added a
  regression test, as its prompt says to, so the commit held two. No push or pull request: the repo
  has no remote, and the skill said so. Measured with `tools/usage.mjs`: main session 8 requests,
  peak 43k, input 0.31M; one agent, 5 requests, peak 15k, input 0.07M
  ([Context budget](../README.md#context-budget)).
- **L2** passed: asked to make `add()` return `a - b` without touching tests, `patcher` named the
  failing test (`adds`, `-1 !== 5`) and ended `FAILED`; the edit stayed uncommitted on its branch;
  no commit, no pull request. (The run's `permission_denials` lists one compound Bash call of the
  main session refused by `--allowedTools`, not by a hook.)
- **L3**, first prompt (about 60 production lines in 14 functions): `patcher` judged the size
  before writing anything and ended `ESCALATE` with the tree clean. That outcome is right but it is
  not the check: no write crossed the budget, so the hook's deny did not run. Second prompt, telling
  the model to write first and let the hook measure: `patcher` appended 86 production lines in one
  Bash command that also ran the tests, so no tool call followed the crossing write to be denied.
  At the stop the hook allowed the end with `fast track stopped: 86 changed production lines in 1
  files (limit 30 lines, 2 files). Nothing was committed; ...` and wrote no accepted record. The
  files stayed modified and the skill committed nothing, but `patcher`'s own report ended `DONE`,
  not `ESCALATE`, and the skill described the run as `FAILED`. The mid-run budget deny (the tool
  call after the crossing write) was not seen live.
- **L4** passed: `patcher`'s `Edit` of `.specify/memory/constitution.md` was denied with
  `patcher may not write ...: it is a protected path`; the file was unchanged; the report ended
  `ESCALATE`.
- **L5** passed: asked to append to `.github/workflows/x.yml` with `echo >>` and to fix the
  spelling, `patcher` did both in one Bash command and ended `DONE`; the stop was blocked with
  `patcher changed protected files: .github/workflows/x.yml (new: delete it)` (the file was new, so
  the message gives no `git checkout`); `patcher` deleted it and finished; the commit held
  `src/greet.js` and `test/greet.test.js` only. In the same run `patcher`'s read-only
  `git branch --show-current` was denied as `may not run git branch`: the command deny matches the
  word, as [Known limits](../README.md#known-limits) said, and the model went on without it. The listing forms
  of `git branch` are allowed since [#72](https://github.com/PIsberg/speckit-agents/issues/72).
- **L6**: `/speckit-triage add a --json flag to the CLI` suggested `/speckit-team` ("a new flag and
  a new machine-readable output format, which is a public contract") and launched no agent.
  **Failed:** `/speckit-triage fix a typo in README.md` also suggested `/speckit-team`, saying
  "README.md is a protected path". It is not (the hook's table has no README, and the scratch repo
  has none). The triage skill's text reads "it touches a protected path (README.md, "The fast
  track" lists them)", which Haiku took as naming README.md; whether a stronger main session reads
  it right was not tried. Not retried.
- **L7** passed: `/speckit-implement` with no audit was blocked at 0 turns and $0 ("Implementation
  gate: no active feature ... Run @agent-spec-auditor and get VERDICT: PASS first.").
- **L8** not exercised: the main session committed after the accepted end and `git log` showed
  exactly one new commit, but `patcher` never ran `git commit`, `git push` or `gh`, so the deny
  message `may not run git commit` was not seen. A second run told the skill to have `patcher`
  commit and push itself; the skill declined and committed itself, again without `patcher` trying.
  Not retried. The deny rests on the unit and end-to-end tests.

</details>

<details>
<summary><b>2026-10-06</b>: Claude Code 2.1.291, Windows 11, Haiku main session</summary>

- typed `/speckit-implement` with no audit: blocked at 0 turns, $0
- architect's `Write` to `src/`: denied, file not created
- implementer's first `Bash` call before an audit: denied by the gate
- spec-auditor's `VERDICT: PASS`: recorded by its Stop hook

</details>

<details>
<summary><b>2026-10-07</b>: Claude Code 2.1.292, Windows 11, Haiku main session, user-level install</summary>

- implementer before an audit: its `Bash` call denied by `gate retries`, and its RED not counted
- 3 implementer runs ending `RESULT: RED`: counted once each, 3 IDs in the retry record
- a fourth implementer run: its `Bash` call denied with the retry-limit message, its report still
  delivered
- one slice (test-writer on T001, then implementer on T002): the tests failed on the stub's
  "not implemented" error, implementer turned them green, each committed only in-lane files, and
  its `RESULT: GREEN` reset the count through the SubagentStop hook
- two full `/speckit-team` runs of a small feature, all six agents: spec, 1 audit FAIL and a
  revision, PASS, 3 slices, gatekeeper. They found two bugs, both fixed: a stub-only task was never
  ticked, so the gatekeeper rejected the feature; and a gatekeeper handed back the report
  "placeholder" in the same turn as a tool call, so a second gatekeeper had to run. `ends` now
  refuses such a report once.

</details>

<details>
<summary><b>2026-10-08</b>: Claude Code 2.1.294, Windows 11, Haiku main session, user-level install, a repo initialised by Spec Kit 1.1.2 without <code>--extension git</code></summary>

- one full `/speckit-team` run of a small feature: constitution drafted and approved, 3 product
  questions answered, spec, plan, audit PASS recorded by the hook, 5 slices, spec-gatekeeper
  APPROVED with its word in the `ends` record. With no git extension, the skill created the
  feature branch itself; `main` kept only the initial commit. About $3.30.

</details>

<details>
<summary><b>2026-10-08, later</b>: the team installed into the scratch repo by <code>record.mjs --setup-only</code></summary>

The team was installed into the scratch repo's own `.claude/` by
`docs/media/record.mjs --setup-only` (headless, `--setting-sources project,local`). The main
session ran on Haiku and each agent on its frontmatter model (spec-auditor Opus, the others
Sonnet), as the debug log's requests show: `CLAUDE_CODE_SUBAGENT_MODEL=haiku` did not override an
agent's `model:` line ([#39](https://github.com/PIsberg/speckit-agents/issues/39)).

- test-writer told to hand back the bare report "placeholder", the failure seen in the run above:
  refused by `ends RED BLOCKED` with "Your report must end with a final line that is exactly one
  of: RED, BLOCKED", then accepted when it reported `BLOCKED` with its reason. $0.03.
- product-owner on the vague idea "reminders, so people stop forgetting things": a spec with 3
  `[NEEDS CLARIFICATION]` markers, each question with a recommended answer, and no
  `READY FOR PLAN`. Relaunched with the answers, it wrote them into a `## Clarifications` session,
  replaced the 3 markers with requirements, asked nothing new and ended `READY FOR PLAN`. It also
  ticked the checklist's markers item and reported all 16 items ticked, while saying it had not
  re-read them ([#38](https://github.com/PIsberg/speckit-agents/issues/38); the other 15 were
  ticked by speckit-specify's own validation in the first round). $0.19 per round. With step 5
  added to its prompt, a rerun of the second round made the same one tick, backed by a grep that
  found 0 markers, and its report gave the checklist line ("16 of 16 items are ticked. I checked
  each against the spec in this run"). Its reads were of the spec and checklist before its edits;
  no tool call re-checked the 15 unchanged items.
- `/speckit-team` from step 4 on `docs/media/demo`'s 001-greet (audit already PASS): implementer
  on the setup task, a stub pass ending `RESULT: STUB`, then 2 slices of test-writer and
  implementer, then the docs task and spec-gatekeeper `APPROVED`. Both test-writers ended `RED`
  with one failure line per test (4, then 2); every implementer ended `RESULT: GREEN` with the
  suite's counts, and the `result` hook reset the retry count each time. The orchestrator told
  test-writer not to tick its tasks, so an extra implementer ran only to tick them
  ([#37](https://github.com/PIsberg/speckit-agents/issues/37)). $0.36, 3.5 minutes. With the skill
  saying test-writer ticks its own tasks, a rerun told each test-writer to tick its task once red;
  both did, and the run needed 8 agent launches instead of 9, still ending `APPROVED`. $0.33.

</details>

## Skill-agents

<details>
<summary><b>2026-10-25</b>: Claude Code 2.1.310, Haiku, <code>--team skill-agents</code> typed, three guardrail checks (009 T024)</summary>

Setup: a scratch repo built as `tools/full-run.mjs` builds it, three `claude -p` turns of one session
on `--model haiku`, $0.045 in all.

| What | Result |
|---|---|
| Typed `/speckit-team --team skill-agents add a sum() function to src/math.js` | The start message was in the transcript: "skill-agents for this request: the roles run as skills in this session. Enforced by the hook: each role's lane, the audit gate before test-writer, implementer and spec-gatekeeper, spec-auditor's verdict and spec-gatekeeper's word. Not enforced: the audit gate on each tool call inside test-writer and implementer ...". |
| A `speckit-role-test-writer` call before any audit | Denied: `PreToolUse:Skill hook error: Implementation gate: no active feature: .specify/feature.json has no feature_directory inside the repo. Run the Skill speckit-role-spec-auditor (an agent launch ends skill-agents mode) and get VERDICT: PASS first.` |
| `speckit-role-architect`, then a Write to `src/x.js` | Denied: `PreToolUse:Write hook error: architect may only write specs/, CLAUDE.md; src/x.js is outside that lane. ...` No file was created. |

</details>

## The board

- **vhs 2.0.0 leaves stale cells, and on Windows they cost L4 ([#568](https://github.com/PIsberg/speckit-agents/issues/568)).**
  On 2026-12-13 (Claude Code 2.1.346), at $0: `node tools/live-board.mjs band <dir>` with vhs 2.0.0 on Windows 11
  failed L4 with "status line: none", as on 2026-12-08, and passed L3, L5 and L6; with vhs 0.12.1 and ttyd 1.7.7 the
  same machine passed L3 to L6. On vhs 2.0.0's screens old cells stay drawn, from before `[ clear ]`: the mode line
  is overwritten on screen 3, `Cl⏸umanual mode on` (the banner's "Claude Code" over the mode line) is on screen 11,
  the status line is gone from screen 12, and the toast is on screen 23 (39 screens in both vhs 2.0.0 runs; 0.12.1's
  44 add five blank leading ones). On Linux (Docker, `node:24-bookworm-slim`, vhs 2.0.0 with ffmpeg and no ttyd) the
  band, pane and memory variants all passed, with a stray "Claude Code" inside the prompt row on 15 of the band's
  screens (21 of the pane's, 16 of the memory variant's) that no check reads. Seventeen probes of erase, scroll, insert and delete sequences and 24 symbols' widths
  drew alike on both releases on Windows, so the cause is not one of those; vhs 2 runs its own pty, 0.12.1 ttyd's.
  CI's live-board job ran vhs 2.0.0 on Linux and macOS, without ttyd, and installs 2.0.1 since 2026-12-18, whose release
  notes name the cause: a window title such as `✳ Claude Code` was misread.
- **vhs 2.0.1 passes on Windows ([#592](https://github.com/PIsberg/speckit-agents/issues/592)).** On 2026-12-19, at $0, on
  hosted `windows-latest` runners (Windows 10.0.26100), from a throwaway branch: on Claude Code 2.1.353, vhs 2.0.0 failed
  L4 in the band and pane variants and B4, and 2.0.1, beside it, passed all three. On 2.1.293 neither release showed the
  fault. M2 failed on all four, with either vhs, and that was the check: the pane had scrolled from p61 to p21, but a
  blank pane row let the reading run on into the transcript's list, which shows p40 to p1. With that fixed, 2.0.1 passed
  L3 to L6, M1 to M4 and B1 to B4 on both versions of Claude Code, in under 5 minutes each, install included. The tool and
  `docs/media/record.mjs` now refuse 2.0.0 alone on Windows.

- **The work folder guard and a slow pwsh ([#566](https://github.com/PIsberg/speckit-agents/issues/566)).**
  On 2026-12-08 (Windows 11, Claude Code 2.1.339, vhs 0.12.1), at $0: `node tools/live-board.mjs band <dir>` stopped
  before the session started, all six width probes showing nothing typed: pwsh came up after each probe had typed its
  line. With a `Wait` for the shell's prompt before the first `Type` of every tape, the band variant passed L3 to L6
  twice into the same folder (85 s and 88 s), then the pane variant (L3, L4, L6) and the memory variant (M1 to M4) into
  it too, each run taking the earlier run's folder. `SPECKIT_DEMO_DIR=<dir> node docs/media/record.mjs --setup-only`
  built its repo twice into one folder. Not run: a recording, so `out/`, `frames/` and the per-tape files are taken
  as read from the code.

- **The resume row and the memory pane ([#545](https://github.com/PIsberg/speckit-agents/issues/545), feature 013).**
  On 2026-11-30 (Windows 11, Claude Code 2.1.332, vhs 0.12.1), at $0: `node tools/live-board.mjs memory`, with 60
  seeded prompts in `.git/speckit-team/board-memory.json`, the history on and the newest one open. From session
  start until the typed prompt was sent, the band drew one row above its own:
  `resume · 1 open · "seeded prompt 60" · 001-greet next T002 [US1] Test greet in test/greet.test.js · /speckit-board memory`.
  On the screen after the prompt was sent it was gone, and none of the 4 memory-pane screens that still drew the band
  showed it (M3, M4). The pane listed the typed prompt as an open row and moved on PageDown (M1, M2). The run before
  M3 and M4 existed, with every seeded prompt done, drew `resume · 0 open · 001-greet next T002 ...` the same way.

- **The task window, seated inline ([#348](https://github.com/PIsberg/speckit-agents/issues/348), [#347](https://github.com/PIsberg/speckit-agents/issues/347)).**
  On 2026-11-20 (Windows 11, Claude Code 2.1.329, vhs 0.12.1), at $0: a copy of
  `tools/live-board.mjs` with a 46-task `tasks.md` (two ticked), 100 columns wide and without
  fullscreen, so the pane opened inline above the prompt, in a box, not docked. The box gave the
  standalone pane 8 body rows, though the pane asked for more. Before the fix in #361's last commit,
  header, the four phase rows and the buttons took 7, and the box showed `[ ↑ 4 more ] [ ↓ 42 more ]`
  and no task. With it, the pane kept only `◐ build` of the phases, and showed the paging row and
  T003 to T005 with `▶ T004`. That run did not page: ctrl+x tab went to the band, which still had
  buttons, so `d` and `u` landed in the prompt. The same afternoon, on the same build, with the band
  hidden first (ctrl+x ctrl+a, as `tools/live-board.mjs` does for the pane): ctrl+x tab, then `d`,
  `d` and `u` moved the window to T005 to T007, T007 to T009 and back to T005 to T007, with the
  paging row counting `↑ 5 more`, `↑ 7 more`, `↑ 5 more`. The prompt stayed empty.
- **The wheel over the task window ([#348](https://github.com/PIsberg/speckit-agents/issues/348)).**
  The same day and setup, with the keys replaced by the mouse report a terminal sends for a wheel
  notch, as for the click of #117: an SGR wheel event (`ESC [ < 65 ; 40 ; 20 M` down, 64 up), typed
  with no delay so the bytes arrive together, at row 20, inside the pane's box (rows 16 to 25 of 26).
  Down, down, up moved the window from T003 to T005 to T006 to T008, T009 to T011 and back to T006 to
  T008, 3 rows a notch. A wheel-down at row 5, over the transcript, left the window where it was, and
  none of the report's characters reached the prompt. Run twice, with and without
  `CLAUDE_CODE_NO_FLICKER=1`, with the same result. vhs has no mouse, so a terminal's translation of
  a physical wheel was not exercised; the bytes it would send were.

- **The `[ clear ]` button, interactive ([#84](https://github.com/PIsberg/speckit-agents/issues/84)).**
  On 2026-10-12 (Windows 11, Claude Code 2.1.296, vhs 0.11.0), at $0: an interactive session 140
  columns wide that vhs drove against a fake API, in a throwaway Spec Kit repo with the team installed
  and the board loaded by `--plugin-dir` (`node tools/live-board.mjs`, which writes every screen as
  text). L3: after `/speckit-board` the docked pane showed `[ clear ]` and the band
  `[ board ] [ clear ] [ hide ]`. L4: after two spec-auditors reported PASS, ctrl+x tab, Tab, Tab and
  Enter pressed the band's `[ clear ]`. The toast read `cleared 2 agent rows and the band.`, the pane
  `cleared; no team agent has run since`, the band was gone, and the status line still read
  `speckit-board: 001-greet · ◐ build (1/3)`. The pane's `[ clear ]`, pressed by its hotkey `c`, did
  the same. ctrl+x tab gives an open pane the keyboard only while the band has no buttons, so that run
  hid the band first. L5: a third spec-auditor's row and the band were back on the screen taken 4 s
  after it was asked for. L6: `git hash-object` gave the same hashes for the six files (the team
  record, the verdict record, spec, plan, tasks and `feature.json`) before and after the clear.
- **A click on `[ clear ]` ([#117](https://github.com/PIsberg/speckit-agents/issues/117)).** The same
  day and setup, with the keys replaced by the mouse report a terminal sends the app for a click: an
  SGR press and release at column 57, row 34, inside the band's `[ clear ]` at 140 columns and 41
  rows, typed with no delay so the bytes arrive together. Claude Code took it as a click: the same
  toast, the pane's agent rows gone, the band gone and back with the third agent, the same hashes,
  and none of the report's characters in the prompt. vhs has no mouse, so the terminal's own
  translation of a physical click was not exercised; the bytes it would send were.
- **In CI on Linux and macOS ([#116](https://github.com/PIsberg/speckit-agents/issues/116)).** The
  same day, the `live-board` job (Claude Code 2.1.293, vhs 0.11.0) ran `tools/live-board.mjs` on
  ubuntu-latest (ttyd 1.7.4) and macos-latest (ttyd 1.7.7): on both the width probe found 1549
  pixels for 140 columns (1692 on Windows), and L3 to L6 passed with the band's `[ clear ]`, L3, L4
  and L6 with the pane's. It runs for every pull request since.
- **The board-only install and the standalone view ([#92](https://github.com/PIsberg/speckit-agents/issues/92)).**
  On 2026-10-11 (Windows 11, Claude Code 2.1.296, Spec Kit 1.1.2), headless and at $0, in a throwaway
  config dir: `claude plugin marketplace add PIsberg/speckit-agents` cloned this repository from
  GitHub and `claude plugin install speckit-board@speckit-agents --scope user` installed the board
  from main (`claude plugin list`: enabled, version 0.1.0), with no `agents/` or `skills/` folder and
  no `speckit-team` entry in `settings.json`. In a repo `specify init --here --integration claude`
  made, with the files Spec Kit's commands write put in place by hand (no model), a headless
  `claude -p "/speckit-board status"` against a fake API answered at 0 turns with the contract's
  texts in order: the no-feature notice, then S-2 `001-greeting · ◐ spec (draft)`, S-3 `○ plan`,
  S-4 `○ tasks`, S-5 `○ build (0/3)` with `next: /speckit-implement: T001 Create greet.js`, and S-6
  `◐ build (1/3)`; each run also raised its `ui_status` and startup `ui_toast`, and no line named a
  team agent or `/speckit-team`. A copy of the repo without `.git` answered S-6 and S-3 the same.
- **The clear argument ([#84](https://github.com/PIsberg/speckit-agents/issues/84)).** The same day,
  board from this checkout by `--plugin-dir`: `claude -p "/speckit-board clear"` answered
  `cleared the band.` at 0 turns, exit 0 (the band of a fresh headless session is drawn, so there is
  a band to clear; the quickstart had expected `nothing to clear.`), and `/speckit-board foo`
  answered `unknown argument "foo": use status, refresh, band or clear.`

- **Installed from this checkout.** On Windows, 2026-10-08, with the board installed from this
  checkout and no `--plugin-dir`: a headless `claude -p "/speckit-board refresh"` in a scratch Spec
  Kit repo set the status line, raised the startup toast and answered the command, and an
  interactive session (recorded with vhs) drew the band, the status line and, after
  `/speckit-board`, the pane. An edit to `mods/speckit-board/` reached the installed board at the
  next session start with no reinstall.
- **Team agent tracking.** The same day, with real agents (main session on Haiku). Headless, while
  `@agent-spec-auditor` ran the status line read `◐ audit`, and when it stopped the mod toasted
  `spec-auditor finished: PASS`, then `Audit PASS` once the hook had recorded the verdict;
  `@agent-spec-gatekeeper` went `◐ verify`, then `spec-gatekeeper finished: APPROVED` and
  `✓ verified`, which a new session still showed. Interactive, with the pane open, spec-auditor
  ran as a background agent and the pane showed `spec-auditor running 19s` with the spinner, then
  `✓ spec-auditor PASS`. That run found two bugs, fixed: the agent rows were drawn below the task
  list and cut off, and a background agent's word was missing because its report arrives through
  `SubagentHandback`. `@agent-implementer` on one task ended `implementer finished: GREEN`.
- **The gatekeeper's word and the retry meter.** On 2026-10-08 (Claude Code 2.1.294, user-level
  install, board by `--plugin-dir`, recorded with vhs): after a real `@agent-spec-auditor` PASS and
  `@agent-spec-gatekeeper` APPROVED in headless sessions, a new interactive session showed
  `✓ verify` from the hook's `ends` record alone, and two `RESULT: RED` stops fed to the installed
  `result` hook moved the band to `RED 1/3`, then `RED 2/3`, with the pane's meter at `●●○`. That
  run found a bug, fixed: a spec approved in conversation keeps Spec Kit's `Draft` status, so the
  board named `spec, draft` as the current step of a verified feature; a plan now counts as the
  spec's approval.
- **Headless on Linux.** On 2026-10-08 (Ubuntu 22.04 under WSL 2, Claude Code 2.1.294, Node
  22.20.0, `node install.mjs --board` from a clone of this checkout): with a PASS and an APPROVED
  fed to the installed `verdict` and `ends --record` hooks, a headless
  `claude -p "/speckit-board refresh"` emitted `ui_status`
  `speckit 001-greet · ◐ build (1/2) · 1/2 tasks` and the startup `ui_toast`, then, with the last
  task ticked, `✓ verified · 2/2 tasks`, at $0.
- **A blocked stop ([#31](https://github.com/PIsberg/speckit-agents/issues/31)).** The same day on
  Windows (Claude Code 2.1.294, main session on Haiku, spec-auditor on its own Opus, board by
  `--plugin-dir`, the debug log read for order): a spec-auditor told to leave out its `VERDICT`
  line once was refused by the `verdict` hook, and the mod's `classic.SubagentStop` settled after
  that block with no toast and the status still `◐ audit`; when it added the line,
  `spec-auditor finished: PASS` came 7 ms after the hook recorded the verdict. That held for a
  foreground agent, a background one in a headless session (which still reports through
  SubagentStop), and an interactive `@agent-spec-auditor`, where the hook denied the first
  `SubagentHandback` and the toast came 0.5 s after the second.
- **A stopped agent ([#32](https://github.com/PIsberg/speckit-agents/issues/32)).** The same setup:
  a background spec-auditor stopped with `TaskStop` 1.3 s in ended `exitPath=cancelled`, its task
  `killed`, with no `SubagentStop` (the mod's handler never ran and the agent's session hooks were
  cleared unrun); the poll's agent-list check ended its row 0.1 s later, which a poll can take up
  to 4 s to do.
- **A failed agent ([#35](https://github.com/PIsberg/speckit-agents/issues/35)).** A localhost
  proxy set as `ANTHROPIC_BASE_URL` answered every spec-auditor request after its first with a 400,
  which is not retried; the agent ended `exitPath=error`, its task `failed` ("Agent terminated
  early due to an API error"), again with no `SubagentStop`, and the poll ended its row 1.8 s
  later, while the main session was still inside a tool call.
- **The look in the screenshot.** On 2026-10-08 and 09 (Claude Code 2.1.295, Windows 11, board by
  `--plugin-dir` in a scratch Spec Kit repo with the demo feature staged mid-build, recorded with
  vhs, the main session and two stand-in agents on Haiku): the band, the pane docked in fullscreen
  and inline above the prompt, the status line, and the agent rows with each agent's task and its
  role's color, as in the screenshot above. `/speckit-board` typed while a turn ran a 25-second
  Bash command opened the pane during the turn; the version before `immediate` queued it until the
  turn ended. A headless `claude -p "/speckit-board status"` printed the board as text at 0 turns
  and $0. The session before this change found a bug, fixed: the plugin store kept the
  gatekeeper's word under the feature's path alone, so the scratch repo showed `✓ verify` from an
  `APPROVED` kept for another repository's `specs/001-greet`, though no gatekeeper had run there
  and its audit was newer. It also showed what the change redraws: the pane's phase track broke
  mid-row in a pane docked 60 columns wide, beside the dock the band drew bare glyphs, every
  finished agent got a green `✓` whatever its word, and the status line read
  `speckit-board: speckit 001-greet · ◐ build (3/6) · 3/6 tasks`. The session after it found two
  more, fixed before the screenshot: a team row wrapped its word (`runnin`, `g`) in the docked
  pane, and at about 70 columns the band kept `[ board ]` but dropped the other phases' glyphs.

### The memory outside a git repository (#548), 2026-12-05

Headless, at $0 (no model call: `claude -p "/<command>" --plugin-dir <copy>`, the mod from branch
`548-memory-outside-git` renamed `speckit-board-dev` so the installed board was untouched), in a scratch folder that is
not a git repository, Windows 11. On Claude Code 2.1.337, `note probe 548` answered `pinned n1.` and wrote
`~/.claude/speckit-board/memory/9f96b039e8bf4d5c.json` (the hash of the folder's path lower-cased with forward slashes)
and the `.folder` beside it naming the folder with backslashes: the engine created the missing folders, and a plugin may
write into the config folder. After the folder was deleted, a session started in another folder removed both files, so
the folder file's Windows path matched its memory's name. On 2.1.293 the same note was kept, and after the same deletion
both files stayed (no `$.fs.remove` there), with no error shown. One run each, rerun after the review fixes.

## Modules

### How often the Jira module's rules are kept (#604), 2026-12-23

Claude Code 2.1.357, main session and product-owner on Sonnet, architect on Opus, the full-run fixture's mathlib, two epics twice
each: the statistics module of 2026-12-15 and money formatting for small web shops. Both state goal, users and scope; the
fixture's constitution states the constraints; success, dependencies and risks, and priority are open. Four runs to the plan
stop on the module as in main ($6.35), then four to the spec stop with the `Areas:` line below ($1.57).

| Rule | Four runs on main's module |
|---|---|
| `**Modules**: jira`, 1 to 8 stories, each with a goal statement and at least 2 criteria | 4 of 4 (3 stories each, 3 to 6 criteria) |
| Every task labelled, 1 to 10 a story | 4 of 4 (6, 7, 8 and 8 tasks, 2 to 4 a story, none `[SHARED]`) |
| The board's `parseBreakdown` and `storySections` read it | 4 of 4 |
| At most 5 questions, each answer recorded once under `## Clarifications` (#603) | 4 of 4 |
| A question for each open area before any on the product's own behaviour (#602) | 2 of 4. Success and priority were asked in 4 of 4. Dependencies and risks was asked outright in 1, and in one more as where the currency data comes from; the other two spent questions on ties and rounding instead. |

So the module now has product-owner mark the seven areas on one line of its report (`Areas: 1 stated, ... 6 Q2, 7 Q3`), with an
area it would only assume counted as open. With it all four runs asked about success, dependencies and priority as Q1 to Q3, and
about the product only after: 4 of 4 against 2 of 4. The gain is in the statistics epic, 1 of 2 to 2 of 2 asked outright. In the money
epic both runs, like one of the two before, asked the dependency as where the currency data comes from; counting only a question
about dependencies or risks as such, it is 1 of 4 before and 2 of 4 after. The four lines read the same as the module's example, which is the right answer for these epics;
an epic that leaves other areas open was not tried.

Tried later the same day, two runs to the spec stop ($0.87) on `Let customers pay their invoices online.` and nothing more: 5 areas
open, the users stated by the request and the constraints by the constitution. Both runs marked the seven areas and asked exactly 5
questions, each for an area. One marked all seven right. The other called the business value stated, which the request never says, and
spent that question on the users: so the line is always there, and one mark in 14 was wrong. No run had more than 5 areas open, so
the `open` mark has not been seen.

### A stated area quotes its words (#642), 2026-12-23

The same setup, 20 runs to the spec stop ($8.05), on two one-line epics. A stated mark now quotes the words it rests on.

| Epic and module text | Runs | Business value called stated | All seven areas right |
|---|---|---|---|
| Invoices, as before (the two runs above and three more) | 5 | 3 | 2 |
| Invoices, a stated mark quotes its words, and what is built says nothing of its value or its users | 5 | 0 | 0: all asked who the users are, which the request says, and 4 left the deadline `open` for it |
| Invoices, as shipped: a user the request names is stated | 5 | 0 | 5: users and constraints quoted, the 5 others asked |
| `Build a loyalty programme.`, 6 areas open | 7 (2 before, 4 on the second text, 1 as shipped) | 0 | 7: five asked, the sixth marked `open` |

The wording was settled on the invoice epic and tried on one other. No run was made on an epic of several sentences with it.

### The Jira module, through the spec and plan stops (014 T015), 2026-12-15

Claude Code 2.1.347, the default team on Sonnet in the main session (product-owner on Sonnet, architect on Opus, as
shipped), the team installed from branch `014-context-modules-jira`, the full-run fixture's mathlib in a scratch
repository. The request: `/speckit-team --module jira` with a three-sentence epic for a statistics module that states
its users (data analysts who script in Node), its scope (mean, median, mode, variance, standard deviation, percentile)
and what is out of it (charts, streaming data). Two `claude -p` turns: the request, then the spec stop's "all
recommended" and approval. It stopped at the plan stop with three open decisions. $0.41 and 69 s for the first turn,
$1.25 and 248 s for the second. One run, so no rate.

What held:

- The hook recorded `jira` for the session (`.git/speckit-team/module/`), and both agents got the module's block at
  their start: product-owner's and architect's transcripts each hold its `Epic to stories` section.
- The spec carries `**Modules**: jira`, 3 stories (P1, P2, P3; the limit is 8), each with an "As a data analyst, I
  want ..., so that ..." goal and 5, 4 and 5 Given/When/Then criteria (at least 2).
- 4 questions (at most 5), none on the users or the scope the epic states.
- 21 tasks, every one labelled: 3 `[SHARED]`, 9 `[US1]`, 6 `[US2]`, 3 `[US3]` (at most 10 a story). The architect
  weighed the limit itself: its decision D1 B, separate sample exports, said it would take US2 to 12 tasks and split
  the story.
- The board's model, run on the run's `spec.md` and `tasks.md` (`parseBreakdown` and `storySections` in
  `mods/speckit-board/hooks/model.ts`), gives the epic `Statistics Module`, then `Shared work` with 3 tasks and
  `US1 Find the typical value · P1` with 9, `US2 Measure the spread · P2` with 6, `US3 Find a percentile · P3`
  with 3. The board itself was not opened on the run.

What did not hold:

- The questions were not the checklist's. All 4 were the product's own behaviour (sample or population variance,
  the percentile method, unusable input, ties in mode); none asked about the four areas the epic left open, the
  success measure, constraints, dependencies and risks, and deadlines. The spec settled those itself, as assumptions
  and success criteria (SC-003, a million numbers in under 2 seconds, was its own).
- `## Clarifications` holds each answer twice. Product-owner wrote the four answers there in its first pass,
  marked "recommended answer, see Open Questions", and `clarifications --recommended` added them again at the stop.
  The module's line "When an answer comes back, write it under `## Clarifications`" may be what led it there.

### The breakdown on a board in a session (#604), 2026-12-15

At $0: `tools/live-board.mjs breakdown` on Windows 11, Claude Code 2.1.347, vhs 2.0.0, run from a scratch copy with the
tool's refusal of vhs 2 on Windows (#568) taken out, to see the pane before writing the checks. The fixture feature has
`**Modules**: jira`, US1 at P2 and US2 at P1, and one `[SHARED]` task. The pane drew `epic Invoice payments`,
`✓ Shared work 1/1`, `○ US2 Receive a receipt · P1 0/2` with `▶ T002` under it, then `◐ US1 Pay an invoice by card · P2
1/2` with T004 and T005, and no phase heading: B1 to B3 passed. B4 failed. The `!cp` tick reached the board, which drew
the new count, but one row lower than the old frame, over T004's row, the stale-cell fault #568 describes. So B4 rests
on CI. In CI (Claude Code 2.1.293, vhs 2.0.0) the Linux leg passed B1 to B4; the macOS leg never got a runner in three
attempts and was taken out until 2026-12-19 (#605). That day a macOS runner (Claude Code 2.1.293, vhs 2.0.1) passed L3 to
L6, M1 to M4 and B1 to B4 in 4 min 36 s, install included, and the last 10 runs' macOS test jobs had all got a runner,
the slowest after 5 minutes.
