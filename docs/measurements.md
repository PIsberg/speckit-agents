# Measurements

What runs of the team cost, and which rule in the skill or an agent each finding led to. The
README's [Context budget](../README.md#context-budget) is the summary; this is the record. Input
figures come from [`tools/usage.mjs`](../tools/usage.mjs) unless a section says otherwise.

> [!NOTE]
> Runs differ in how many audit rounds they need, so read the figures below as one sample, not a
> benchmark.

## One fresh agent per phase

Measured from the transcripts of the 001 run (2026-10-06 and 2026-10-07):

| Agent run | Requests | Peak context | Cause |
|---|---|---|---|
| one architect, sent 6 follow-up tasks across 4 audit rounds | 729 | 726k tokens | kept alive with SendMessage; read `tasks.md` 76 times, `research.md` 49, `plan.md` 40 |
| product-owner, the same way | 86 | 77k | 9 follow-up tasks |
| each spec-auditor (4 runs) | 32 to 73 | 121k to 210k | read every artifact whole: 184k to 361k characters of tool results; reports of up to 13k characters |
| a fresh agent before it reads anything | 1 | 11k to 14k | Claude Code's system prompt, tools and your own `CLAUDE.md` |

So the skill launches a fresh agent for every phase and every fix round, and never sends a new
task to an old one. The architect reads each file once, whether through Read, `cat` or `sed`,
finds the part of a large file by grepping its headings before reading a line range, and edits by
grep; on a revision it reads only what the findings point to. spec-auditor reads the constitution, spec, plan and tasks
once each, greps the other artifacts, and keeps its report to 60 lines. test-writer greps the spec
for the IDs its tasks cite instead of reading it whole. These are prompt rules, not hooks. On the
small scratch feature in the 2026-10-07 live check, spec-auditor read the four files once each and
peaked at 13k tokens; a feature the size of 001 has not been re-measured.

## Four full runs

Four full headless `/speckit-team` runs of the same small feature (a `sum()` function; Opus
architect and auditor, Sonnet for the rest and the main session) show where the rest goes. The
input figures come from `tools/usage.mjs` ([Measuring token usage](../README.md#measuring-token-usage)), whose
per-model totals match the `modelUsage` that `claude -p` reported for all four runs. Every agent
started fresh and peaked at 12k to 49k tokens. The main session is the larger cost: each of its
requests re-reads its whole context, which starts at 32k to 42k (Claude Code, your tools and
`CLAUDE.md`) and keeps every report it receives.

| Run | Agents launched | Main session: requests, peak, input | Main-session requests that only waited | Agents' input | Cost |
|---|---|---|---|---|---|
| 2026-10-07, before the report limits | 19, background | 43, 96k, 2.96M | 19, 1.31M (44%) | 2.10M | $3.98 |
| 2026-10-07, after them | 15, background | 36, 86k, 2.29M | 15, 0.95M (41%) | 1.48M | $2.87 |
| 2026-10-08, foreground launches | 11, foreground | 17, 49k, 0.69M | none | 1.04M | $1.90 |
| 2026-10-08, architect checks the constitution | 12, foreground | 19, 54k, 0.83M | none | 0.99M | $1.83 |

Between the first two runs, each report's length was capped and two bugs were fixed (see
[Live results](live-results.md), 2026-10-07). An earlier version of this table summed usage per
transcript line, but Claude Code writes one response as several lines, so its token figures were
1.6 to 1.7 times too high (4.63M and 3.97M for the main session).

## One fast-track run

One `/speckit-patch` run (L1 of [Live results](live-results.md), 2026-10-10: fix the spelling of
"Hello" in a two-line function of a scratch repo), measured with `tools/usage.mjs` from its
transcript. The main session ran on Haiku, because the run was capped with `--model haiku`;
`patcher` ran on its own configured model, Sonnet. The cost is the `total_cost_usd` that
`claude -p` reported. The run is not comparable with the four above: a one-line fix, no feature,
and the repo has no remote, so the skill did not push or open a pull request.

| Run | Agents launched | Main session: requests, peak, input | Main-session requests that only waited | Agent's input | Cost |
|---|---|---|---|---|---|
| 2026-10-10, `/speckit-patch`, one-line fix | 1, foreground | 8, 43k, 0.31M | none | 0.07M (5 requests, peak 15k) | $0.064 |

The other `/speckit-patch` runs of that day (L2 to L5, L8) cost $0.03 to $0.06 each, with 4 to 10
main-session requests peaking at 39k to 44k and a `patcher` input of 0.02M to 0.10M. Against
`/speckit-team`'s $1.83 to $3.98 for a feature, that is what SC-005 asks about, for a change this
small; a larger change would cost more.

## Feature 003, interactive

The run that built feature 003 (2026-10-09 and 2026-10-10) was interactive, with fork subagents on
and the main session and the architect on Opus, and much larger than the `sum()` feature: 10
architect runs and 6 audits. Measured with `tools/usage.mjs` and the subagent transcripts; one
sample, and the session also held some work outside 003.

| Where | Input | Share |
|---|---|---|
| main session: 223 responses, first 60k, peak 444k | 59.18M | 59% of the run |
| of which responses that only waited for a background agent (53 launches, all background) | 14.45M | 24% of the main session |
| agents: 53 runs | 41.41M | 41% of the run |
| of which architect, 10 runs, peaks 32k to 232k | 18.72M | 45% of the agents |
| of which spec-auditor, 6 runs | 5.58M | 13% of the agents |

Three causes, and what changed for each (#70):
- **Waiting requests.** Fork subagents were on, so no launch was in the foreground. This repository
  now commits the setting that turns them off ([Foreground launches](../README.md#foreground-launches)).
- **Decision rounds.** Four architect runs only applied the owner's answers, 7.37M together. One
  of them (1.03M) answered two points, how a rename is counted among them, that came out only in
  the revision before; another (3.30M) followed the owner reversing a decision, which no prompt
  prevents.
  The architect now writes what follows from each option, and the skill asks every open decision at
  one stop ([Settling decisions](../README.md#settling-decisions)).
- **Reads through Bash.** The architects returned 1,282k characters of tool output, mostly through
  `cat` and `sed`, which the rule to read each artifact once did not name. Within single runs they
  read the same files again and again: `plan.md` 16 times in one, README.md 6 times (67k
  characters) in the first plan run, and whole source files such as `hooks/speckit-team.mjs` (27k).
  The two largest runs peaked at 232k and 227k and took 4.46M and 3.30M. The rule now covers every
  way of reading a file, and shows the grep-then-range form for large ones.

Small edits cost a full architect too: 0.70M for one whose changes were fully decided but whose
prompt named only the files, against 0.11M in 4 requests for one whose prompt named the line,
hence the dictated revision, which gives each edit with where it goes.
Editing from the main session instead would save wall-clock time but not tokens: its responses
averaged 265k of input (59.18M over 223), an architect's about 60k. A turn cap on the architect was
considered and left out: a first plan writes five or more files, so a cap low enough to matter
would cut artifacts short and cost an audit round. None of these changes is measured yet; the next
full run is the measurement.

## Feature 004, interactive

The run that built feature 004 (a `[ clear ]` button on the board, 2026-10-10, Claude Code 2.1.296)
was interactive, with fork subagents off: all 18 launches were in the foreground, and no request
only waited. Measured with `tools/usage.mjs` and the agents' transcripts; one sample, and the main
session also carried the reinstall before the run and a transcript watcher, so its figure is higher
than a plain run's. [`specs/004-board-clear/findings.md`](../specs/004-board-clear/findings.md) has
the run step by step.

| Where | Input | Wall time |
|---|---|---|
| main session: 81 responses, first 59k, peak 207k | 10.74M | |
| agents: 18 runs | 7.41M | 48 min |
| of which the first architect run: 35 responses, peak 142k | 2.96M | 654 s |
| of which the six launches and the stall the causes below added | 1.07M | 830 s |

Five causes added launches or waiting, and what changed for each:
- **A plan decision contradicted the spec.** The first audit failed on FR-012 against decision D3;
  a product-owner and a second audit fixed it (229 s, 0.59M), and the second audit listed three
  more such conflicts as MEDIUM. An option that changes a spec line now carries its new wording,
  and product-owner applies the chosen ones in the same message as the architect's revision
  ([Settling decisions](../README.md#settling-decisions)).
- **A task asked for a number no implementation could meet.** T006 held the band to 30 columns
  where its narrowest layout with a running agent is 44. The test failed earlier for another
  reason, so implementer reported RED (1 of the 3 the retry limit allows), test-writer corrected
  the bound, and one more implementer only confirmed it (278 s, 0.14M for the last two).
  test-writer now works such a value out on the current code and reports the task before any
  implementer runs.
- **test-writer did not run the type check.** Two type errors in test code reached implementer
  and would have failed CI's `tsc`; one more test-writer fixed them (55 s, 0.16M). test-writer now
  runs the type check CI runs over tests.
- **A test run moved to the background.** One implementer's `npm test` passed the Bash tool's
  default 2 minutes, Claude Code moved it to the background, and the agent waited 234 s on a run
  it then repeated. Every agent that runs tests now gives the run a timeout that covers it
  ([Building in slices](../README.md#building-in-slices)).
- **A dictated revision missed four lines.** The main session built the list of lines for a
  dropped task from a grep cut at 200 columns; one more architect (33 s, 0.13M). An ID that goes
  away is now one edit for every mention, which the architect greps for.

The first architect run made 22 of its 35 responses for a single read, at 85k of input each on
average; its prompt now asks for every read it can already name in one response.

What was left after those causes, and what changed for it:
- **The main session:** its 58 run responses took 8.92M, and 2.73M of that was earlier
  conversation re-read by every response. The skill now asks for a fresh session once, and commits
  the approved spec and plan in the message that launches the next agent instead of in a request
  of their own.
- **What the architect writes:** 47k characters over six files, about 230 of its 654 s. 39% of
  plan.md was the constitution table (6.8k characters, 8 of its 23 rows not applicable), and 1.3k
  of quickstart.md's 1.9k described live checks the owner deferred. The architect now writes each
  fact once, the optional artifacts only when they hold something, one table row per rule that
  applies, and test tasks that cite the spec and `contracts/` instead of spelling out each case.
- **Exploring again:** the plugin API's types were read by the architect, then by implementer and
  test-writer (19k, 17k and 9k characters), and 40k characters of other features' artifacts were
  read as examples. Tasks now name the file and symbol of what they use, and other features'
  artifacts are no agent's input.
- **The full suite:** it ran 5 times, about 14.5 of the 48 agent-minutes, the last two a minute
  apart on the same commit. It now runs in the last round and at spec-gatekeeper.

None of these changes is measured yet: the next full run is the measurement
([#79](https://github.com/PIsberg/speckit-agents/issues/79)).

## Foreground launches: the runs and the checks

What the README's [Foreground launches](../README.md#foreground-launches) rests on: 1.5
main-session requests per agent instead of 2.4, and 63k of main-session input per agent instead of
153k, the third of the [Four full runs](#four-full-runs) against the first two. That is not a clean
comparison. The third run was on Claude Code 2.1.294
instead of 2.1.292, with the team installed in the scratch repo and `--setting-sources
project,local --strict-mcp-config`, so its first request was 32k rather than 42k; it launched 11
agents rather than 15; and the skill had also gained [#37](https://github.com/PIsberg/speckit-agents/issues/37)
and [#38](https://github.com/PIsberg/speckit-agents/issues/38). The waiting requests explain 0.95M
of the main session's 1.60M drop; the smaller start and the fewer agents explain the rest.

The setting that brings foreground launches back to an interactive session was checked on
2026-10-09 against a fake API, at no cost: in an interactive session an Agent call with `run_in_background: false` ran in
the background with the variable unset, and in the foreground with it set to `0` or `false`, in
the environment or in `settings.json`. Checked again on 2026-10-10 the same way, Claude Code
2.1.296 in a terminal driven by vhs, with the variable only in the project's `.claude/settings.json`
and nothing in the environment: the Agent tool had `run_in_background`, the spec-auditor's report
came back as its result, and the main session made 2 requests. Without the file, the parameter was
missing, the call returned "Async agent launched", and the main session made 3. (Start such a
check with `--permission-mode default`: in auto mode a notice about the localhost API waits for
Enter and the agent never starts.)

Side by side ([#40](https://github.com/PIsberg/speckit-agents/issues/40)) was checked on 2026-10-11
the same way under `claude -p`, Claude Code 2.1.296: the main session's first reply held two
general-purpose Agent calls with `run_in_background: false`, and each agent ran a 4 s command. Their
first requests came 762 and 797 ms after the start, their second ones at about 7.4 s, and the main
session's next request at 7474 ms, after both. With `isolation: "worktree"` on both calls the first
requests came at 1387 and 1415 ms. Sent in two messages instead, the second agent started 260 ms
after the first one's last request. The worktree, `.claude/worktrees/agent-<id>` on a new branch
`worktree-agent-<id>`, held the last commit only: an uncommitted change, an untracked file and a
staged file of the main tree were not in it. A worktree whose agent committed stays, with its branch,
and the Agent result names both (`worktreePath:`, `worktreeBranch:`); one with no changes is removed.
With git 2.55, two branches that tick adjacent lines of `tasks.md` conflict when merged, while ticks
with an unchanged line between them merge cleanly, and `git add -A` in the main tree stages a
worktree left in place as an embedded repository (mode 160000). Those findings are the side-by-side
rules in "4-5. Red and green" of [the skill](../skills/speckit-team/SKILL.md). A real main session
following them, and what side by side saves against what it costs, is
[Side by side against one at a time](#side-by-side-against-one-at-a-time).

## Interactive, fork subagents on and off

Taken 2026-11-20 for [#66](https://github.com/PIsberg/speckit-agents/issues/66): three interactive
`/speckit-team` sessions, Claude Code 2.1.329 on Windows 11, Sonnet main session, the owner's Claude
login, `--permission-mode bypassPermissions` as in the headless runs, the team installed in the user
config from the branch of PR #363 (`6d68788`). Each ran in a fresh scratch repo that
`buildRepo()` of `tools/full-run.mjs` laid, with its one-function request (`sum()`). No person
typed: a driver started `claude` under `ttyd` and spoke to it over `ttyd`'s websocket, pressed
Enter at each AskUserQuestion dialog (the recommended option is the first), and typed the full run's
answer when a turn ended with no dialog, until spec-gatekeeper's word was in the hook's record. The
driver is not in the repository. Read with `node tools/usage.mjs` on each main transcript.

| Run | Fork subagents | Main responses | Main input | Waiting responses | Launches | Agents' input | End |
|---|---|--:|--:|--:|--:|--:|---|
| 1 | off | 17 | 0.74M | 0 | 9 | 0.74M | APPROVED, 3/3 tasks |
| 2 | off | 16 | 0.74M | 0 | 9 | 0.68M | APPROVED, 3/3 tasks |
| 3 | on | 31 | 1.17M | 7, 0.44M (37%) | 7 | 0.71M | APPROVED, 4/4 tasks |

- Off means `CLAUDE_CODE_FORK_SUBAGENT=0`: run 1 set it in the environment, run 2 took it from the
  owner's `settings.json` (`install.mjs --no-fork`). Run 3 passed `--settings` with the variable at
  `1`, which wins over the user's `settings.json`.
- With fork subagents on, `tools/usage.mjs` still counts the 7 launches as foreground, since it reads
  the Agent call's parameters, and the tool then has none (#64). The 7 responses that only waited
  are where the background shows.
- The same feature took 14 to 15 more main-session responses and 0.43M more main-session input with
  fork subagents on, 58% more; the agents' own input was within 0.06M across the three runs. One run
  with them on, two off, one small feature: the size of the gap is a single count, its direction
  matches feature 003's interactive run (24% of the main session waiting).
- Dollars were not recorded: an interactive transcript carries tokens, not the cost.

## The constitution check

In each of the first three runs the first audit failed on the same CRITICAL finding: the plan's
Constitution Check marked rule VIII (the docs say what was verified live, what only by unit test,
what not at all) as PASS, and no task delivered it. The fix took a second architect and a second
auditor, both on Opus. So the architect now checks every MUST rule against its tasks before it
reports (step 4 of [`agents/architect.md`](../agents/architect.md)). In the fourth run it added a docs
slice for rule VIII itself, the first audit passed, and Opus cost $0.79 instead of $1.11. The total
fell only from $1.90 to $1.83, because that architect planned 8 tasks instead of 5 and Sonnet's
share grew by $0.24. One run each, on one constitution: how often the check saves a round
elsewhere is not measured.

On 2026-11-20 the check was run on a second constitution, `library`, whose five MUST rules the request does not mention: first audit PASS in 6 of 6 runs with the check and 3 of 3 without it, every rule built either way ([The constitution self-check on another constitution](#the-constitution-self-check-on-another-constitution-42)).

## Project knowledge context cost

Measured on 2026-10-15 (Claude Code 2.1.300, 007 L5 / SC-005):
- The project block for `demo` (60 bytes instructions, 31 bytes knowledge file listing) adds 114 characters (~28 tokens) of `additionalContext` on `SubagentStart`.
- At the maximum allowed size (8,192 bytes instructions, 100 knowledge files ~6,000 bytes header), the injected block adds at most ~14.2 KB (~3.5k tokens) to an agent's starting context, well within an agent's 200k context window and leaving ~196k for work.

## What the prompt cache shares between agents

Measured 2026-10-16. The request shape, on Claude Code 2.1.301 against the e2e fake API: a subagent
gets its tools in the order of its `tools:` frontmatter line, unsorted; then `system` as a billing
header, a fixed 62-character block with a cache breakpoint, and the agent's body as one block with a
breakpoint; then the messages, with a breakpoint on the last user turn. Hook output reaches the
messages only. So the only prefix two different agents can share is the tools list, and only if
their lines are identical. Text put first in every body is not shared, because no breakpoint sits
inside the body.

The run of 2026-10-09 and 10 (53 agents, 2.1.29x), first request of each agent, tokens read from the
cache: 0 for 16 agents; 3,040 for 12, all on Sonnet with the line `Read, Write, Edit, Bash`; 3,418 to
4,366 for 24; 13,984 for one test-writer relaunched 3 minutes after the previous one. Per model over
the whole run, cache reads were 97% of Opus input and 92% of Sonnet input.

What it led to: agents with one capability keep one `tools:` line, held by
[`test/prompt-caching.test.mjs`](../test/prompt-caching.test.mjs), with Claude Code's ordering pinned
in [`test/e2e.test.mjs`](../test/e2e.test.mjs); and `tools/usage.mjs` names only a relaunch that lost
its prefix, since a first launch always writes its own body.

Why same-type relaunches a minute apart mostly read about 4k, the tools, and not their whole prefix
([#133](https://github.com/PIsberg/speckit-agents/issues/133)), checked 2026-10-17 against the e2e fake
API on Claude Code 2.1.302 and 2.1.293: the body block is byte for byte the same on every launch of an
agent type. What changes is the billing header, the first system block, ahead of every breakpoint:
`cc_version=2.1.302.<3 hex>`, where the suffix follows characters 4, 7 and 20 (from 0) of the launch
prompt. Four test-writer launches: prompts differing only at character 6, or only after character
20, sent the same suffix (`fec`); a prompt differing at character 7 sent `b41`, one differing at 20
sent `7d0`, and the pinned test adds one differing only at character 4, which changes it too.
Pinned in [`test/e2e.test.mjs`](../test/e2e.test.mjs).

The billing header turned out not to matter. Checked 2026-10-17 against the real API, Claude Code
2.1.302, headless, Haiku main session, one or two `patcher` launches per session with a task that uses no
tool, six sessions, $0.242 in all. The last four ran through a logging pass-through proxy on
localhost (hashes, lengths and usage, no headers), where the same prefix came to 4,035 tokens instead
of 4,151:

| Launch prompts | Second launch's first request |
|---|---|
| differ at character 4 (different billing header) | read 4,151, wrote 7,033 |
| same first 23 characters, `speckit-team launch v1.` (same billing header) | read 4,151, wrote 7,043 |
| the same, through the proxy (billing header `5e2` on both) | read 4,035, wrote 7,043 |
| identical, through the proxy | read 11,068, wrote 0 |

The proxy showed what both launches of a pair sent: the same tools, the same three system blocks
(billing header, the 62-character block, and patcher's body plus Claude Code's notes, 3,529
characters), so the 4,035 tokens read are the tools and the whole system prefix, body included. A
first launch also read those 4,035 back from an earlier session whose billing header differed
(`e3b` against `5e2`): the header is not in the cache key, and a fixed first line saves nothing.

What a relaunch writes again is its first user message: three `<system-reminder>` blocks of Claude
Code's context (17,047, 879 and 583 characters, the same on every launch) and then the launch prompt,
with no cache breakpoint on any of them. The first breakpoint sits on the next message, Claude Code's
`# Environment` block (1,056 characters). So a prompt that differs anywhere makes the whole message a
write, about 7,000 tokens for `patcher` in a scratch repo; the context grows with the CLAUDE.md files
it carries. This repository cannot move that breakpoint: the context and its order are Claude Code's.
A breakpoint on the last context block, before the prompt, would let every relaunch read it back;
that is a Claude Code change (#133). The shape is pinned in
[`test/e2e.test.mjs`](../test/e2e.test.mjs), which fails if Claude Code moves the breakpoint.

Whether a hook can get round it, checked 2026-11-11 against the e2e fake API on Claude Code 2.1.322,
at $0, with a throwaway hook that is not in the repository: at `Agent` PreToolUse it replaced every
launch prompt with one fixed line (`updatedInput`), and at SubagentStart it handed the real prompt
over as `additionalContext`. Two test-writer launches with different prompts then sent a first
message that was byte for byte the same, context and prompt (22,495 characters in 4 blocks). It
does not help, for two reasons:

- **The brief lands in the block that carries the breakpoint.** Claude Code puts the
  `additionalContext` at the start of the next message's one block, ahead of `# Environment`, and
  the first breakpoint is on that block. A cache entry exists only where a breakpoint was, so the
  identical first message is never an entry of its own, and the block that is one differs with
  every brief. Seen once; no test pins it.
- **In a real run the context differs anyway.** Its second block is the git status with the recent
  commits, and the team commits between launches: in the run of 2026-11-11 from `main` at
  `a4771d0`, the second test-writer's context listed the commit the first one had made.

That run shows what it costs: its three same-type relaunches (product-owner, test-writer,
implementer) read 4,630 to 5,151 tokens and wrote 8,614 to 8,725 each, 26,061 written in all, of the
run's 1.59M input. A brief fetched by the agent's first tool call would come after the breakpoint,
but costs a response per launch and still meets the git status. So nothing in this repository's
reach is left for #133: both remaining changes are Claude Code's.

## CLAUDE.md in the read-only agents

Measured 2026-10-24 on Claude Code 2.1.310, Windows, against the e2e fake API, with the case in
[`test/e2e.test.mjs`](../test/e2e.test.mjs) that launches test-writer, spec-auditor, spec-gatekeeper
and security-reviewer in one session. Characters of each agent's first user message:

| Agent | Without `omitClaudeMd` | With it |
|---|--:|--:|
| test-writer (writes, keeps the files) | 18,546 | 18,546 |
| spec-auditor | 18,545 | 1,194 |
| spec-gatekeeper | 18,550 | 1,199 |
| security-reviewer | 18,548 | 1,197 |

What the 17,351 characters were: a one-line user `CLAUDE.md` and a one-line project `CLAUDE.md` (the
test's markers), and a 17,438-byte `~/.claude/CLAUDE.md`, which Claude Code also read as an ancestor
project file because the temp folder lies under the home folder. So the saving is the size of
whatever `CLAUDE.md` files your session loads, plus Claude Code's wrapper text; in a repository with
a project `CLAUDE.md` of its own it adds that file's size. About 4,300 tokens here at 4 characters a
token, an estimate: no tokens were counted.

Why it is worth it: that context sits in the first user message, ahead of the launch prompt with no
cache breakpoint between them ([What the prompt cache shares between agents](#what-the-prompt-cache-shares-between-agents)),
so every launch writes it to the cache again, and every later request of the agent reads it back
(32 to 73 requests per spec-auditor run in [One fresh agent per phase](#one-fresh-agent-per-phase)).
The dollar figure was not measured on a real run.

What it led to: the three agents that cannot write declare `omitClaudeMd: true`, held by
[`test/prompt-caching.test.mjs`](../test/prompt-caching.test.mjs) for exactly those agents and by the
e2e case for Claude Code honouring it. The writers keep both files. The idea is the Goldfish reviewer
of [google/elephant-goldfish-model](https://github.com/google/elephant-goldfish-model)
(`docs/claude.md`, "Reviewer isolation"), whose reviewers declare the same field and get only the
task, the target and the paths they read.

## Your personal CLAUDE.md in the agents that write

Measured on the two full runs of 2026-11-01 (Claude Code 2.1.316, `--login`, main at `807d9e9`,
[#256](https://github.com/PIsberg/speckit-agents/issues/256)). Each writer agent's transcript has an
`instructions` attachment of 19,595 characters, nearly all of it the owner's 19,610-byte
`~/.claude/CLAUDE.md`, against 260 bytes for the fixture's project file. At 4 characters a token, an
estimate with no tokens counted, that is about 4.9k tokens written once per launch and read back by
each later response of that agent:

| Run | Writer responses | Carried, estimated | Run's input |
|---|--:|--:|--:|
| `--two-slices` (one at a time) | 28 | ~0.14M | 1.66M (~8%) |
| `--side-by-side` | 44 | ~0.22M | 2.39M (~9%) |

Whether a writer can drop only that file, checked on 2.1.316 at $0 against the fake API:

| Tried | User's file | Project's file | Scope |
|---|---|---|---|
| nothing (the control, test-writer) | loaded | loaded | |
| `omitClaudeMd: true` in the agent | dropped | dropped | that agent |
| `claudeMdExcludes` as an agent frontmatter key | loaded | loaded | ignored |
| `settings:` with `claudeMdExcludes` in agent frontmatter | loaded | loaded | ignored |
| `claudeMdExcludes` in `.claude/settings.local.json` | dropped | loaded | the session, main included |

The agent field list in the 2.1.316 binary has nothing else for this (read, not tested).

What it led to, first: no change to the agents, since no setting does this per agent. README's "Context
budget" stated the cost and the session-wide setting. Then, by the owner's decision of 2026-11-30
([#268](https://github.com/PIsberg/speckit-agents/issues/268)): every agent declares `omitClaudeMd: true`,
and the hook gives the six that write the project's `CLAUDE.md` files, their imports and
`.claude/rules/` at `SubagentStart`, so your personal file reaches no agent and your personal rules no
longer reach the writers. Checked at $0 against the fake API on 2.1.333: an `additionalContext` of
8,928 characters reached the agent whole, one of about 10,158 was moved to a file with a 2 KB preview,
so the hook names the files for the agent to read when they do not fit.

## Preloaded skills on a revision

Characters of the skills `skills:` preloaded, measured in the subagent transcripts of the two full runs
of 2026-11-01 ([#257](https://github.com/PIsberg/speckit-agents/issues/257)); tokens are estimated at
4 characters a token, not counted. A preloaded skill sits ahead of the launch prompt with no cache
breakpoint between them, so every launch writes it and every later response reads it back.

| Agent | Skills | Preloaded before | First run now | Revision now |
|---|---|--:|--:|--:|
| product-owner | `speckit-specify`, `speckit-clarify` | 39,859 (~10k) | 19,473 read | 0 |
| architect | `speckit-plan`, `speckit-tasks` | 21,079 (~5.3k) | 21,079 read | 0 |
| spec-auditor | `speckit-analyze` | 12,726 (~3.2k) | 12,726 preloaded | 12,726 preloaded |

What it led to: product-owner and architect preload nothing (and since #531 spec-auditor does not either, see the next section). A first run reads the files it follows,
which costs it one more response; product-owner's rules from `speckit-clarify` (at most 5 questions,
highest impact first, how an answer is recorded) are a few lines of its body. spec-auditor keeps its
skill, since each of its launches runs the whole phase.

What it should save, worked out and not measured: with the 2026-10-25 default run's launches (product-owner
3, at least 2 of them revisions; architect 2) and the responses of the 2026-11-01 runs (about 6 and 9),
about 0.2M tokens carried, of that run's 2.41M, mostly cache reads at a tenth of the price. The fake API
shows the first requests no longer carry the skills (`test/e2e.test.mjs`). No real run has shown a
model following the read, or the saving.

## Spec Kit's setup calls in agent transcripts (#461)

Counted 2026-11-26 in every subagent transcript on the owner's machine from runs between 2026-10-27
and 2026-11-23 whose agent was product-owner, architect or spec-auditor. A setup call is a tool call
whose input names `check-prerequisites`, `setup-plan`, `setup-tasks`, `create-new-feature`,
`extensions.yml` or `init-options.json`; a setup-only response is one whose every tool call is one.

| Agent | Launches | Responses with a tool call | Setup calls | Setup-only responses |
|---|--:|--:|--:|--:|
| spec-auditor | 98 | 694 | 200 | 129 |
| architect | 102 | 960 | 153 | 125 |
| product-owner | 102 | 520 | 135 | 129 |

What it led to: spec-auditor takes the feature's directory from `.specify/feature.json` instead of
speckit-analyze's prerequisite script, and reads the `before_analyze` and `after_analyze` hooks once,
with its first reads; it edits nothing, so a mandatory hook is reported as not run. That is aimed at
about one of its 1.3 setup-only responses a launch. architect's and product-owner's setup calls stay:
`setup-plan`, `setup-tasks` and `create-new-feature` lay down the plan, the tasks and the feature
branch, and their extension hooks commit, so replacing them is a copy of Spec Kit to keep in step
with it (#461 keeps that open).

What it does not show: the saving. No run has used the new rule; responses are counted, not tokens.

What it led to next (2026-11-29): `phase`, a command of the hook that product-owner and architect run
on a first run in place of reading the skills. It prints the installed skill with each step a script
can work out already done and its result written where the instruction was: the two extension-hook
checks of each skill, the setup scripts' answers, a new feature's directory. The objection above is
met by running Spec Kit instead of copying it. `setup-plan`, `setup-tasks` and `create-new-feature`
are run as they are installed, so the numbering and the templates stay theirs; extension hooks are
read and never run, and a mandatory one goes to the agent with its own skill's text. What the command
cannot work out stays as the skill wrote it.

Characters an agent takes in for its phase instructions on a first run, counted on this repository's
Spec Kit 1.2.5 with the git extension (`test/hook-phase.test.mjs` holds both differences, to 8,000 and
3,800):

| Agent | Before, files read | After, `phase` output | Fewer |
|---|--:|--:|--:|
| architect | 29,114: `speckit-plan` and `speckit-tasks` 19,979, the tasks template 9,135 | 20,838 | 8,276 |
| product-owner | 23,433: `speckit-specify` and `speckit-git-feature` | 19,426 | 4,007 |

Together 12,283 characters, about 3,100 tokens at 4 characters a token (estimated, not counted),
which each later response of those two runs no longer reads back. The plan template is not in either
column: `setup-plan` copies it to `plan.md`, which the architect reads before and after. `phase plan`
took 1.7 to 1.8 s here over three calls, two PowerShell starts each; the bash variant was not timed.

What it did not show on that day: a run. One pair of full runs followed on 2026-11-29
([Spec Kit's phases from the hook's `phase` command](#spec-kits-phases-from-the-hooks-phase-command-461)): architect's
setup-only responses went from 2 to 0 and its input fell 49%, product-owner's input 24%. The character
counts are of one Spec Kit version's texts.

spec-auditor next (2026-11-29, [#531](https://github.com/PIsberg/speckit-agents/issues/531)): its `skills:` preload is
gone, and its first call is `phase analyze`. The printed skill is 8,152 characters in this checkout against the
12,129 preloaded before, 3,977 fewer, about 1,000 tokens (estimated) on each of an audit launch's responses (694
over 98 launches in the table above, about 7 a launch). The command replaces the Bash call that read
`feature.json` and the hooks, so the number of responses should not change. That expectation was wrong, and the
saving did not show, when the audit cases of `tools/eval.mjs` ran the same day: 18 of 18 right in both arms, the same
cost, and 26% more responses, since the command takes one of its own
([spec-auditor: the preload against `phase analyze`](#spec-auditor-the-preload-against-phase-analyze-531)).

## Round lines and test tasks in the kept runs (#482)

Counted 2026-11-27 over the runs kept on the owner's machine (2026-10-27 to 2026-11-23): 116 `tasks.md` files
and the last architect report of each of 59 run repositories. A test task is one whose opening words say
test, as the drift check reads it.

| Check #465 left out | Cases | Of |
|---|--:|--:|
| A test task naming no test file | 1, a misread: "Update every test count" is a docs task | 292 test tasks |
| A last report whose `Round <n>:` lines leave a task out | 1: `red FR-001..FR-006`, FR IDs in place of task IDs (`--models fast`, architect on sonnet) | 59 reports |

What it led to: the Round check, at the architect's Stop as agent and as role, sent back once. The
test-file check is not built: its one hit in 292 is the opening-words heuristic misreading a docs task,
the false refusal #482 warned of.

## The skill's conditional sections

Whether to move the sections of `skills/speckit-team/SKILL.md` that only some runs need into a
reference the main session reads when it needs them (#159). Worked out on 2026-10-25 from the
transcripts of two runs with `tools/usage.mjs`; the section sizes are bytes of the file, the tokens
are an estimate at 4 bytes a token, not counted.

| Section | Bytes | Needed when |
|---|--:|---|
| `## No agents` | 2,636 | `--team noagents` |
| `## Project` | 1,470 | `--project <name>` |
| `## 0b. Constitution` | 1,117 | the constitution is still Spec Kit's template |
| together | 5,223 | about 1,300 tokens |

Every main-session response reads the skill back from the cache, so carrying the three sections
costs about 1,300 cache-read tokens a response:

| Run | Main-session responses | Carried | Share of the run's input | One extra response |
|---|--:|--:|--:|--:|
| full run of 2026-10-24 (`sum()`, headless) | 16 | 21k | 1.1% of 1.89M | 48k to 63k |
| feature 003, interactive | 223 | 0.29M | 0.3% of 100.6M | 60k to 444k |

A cache read is billed at a tenth of an uncached input token, so in dollars the carried text is
about a tenth of those shares. Moving a section out saves its tokens only in runs that skip it, and
costs a run that takes it one more main-session response (a `Read` of the reference), which reads the
whole context back: more than twice what a whole full run spends carrying all three sections. It
pays only if fewer than about 1 run in 4 takes a section, and then saves at most about 1% of the
input tokens. Against that, the move splits rules `test/install.test.mjs` holds together and makes
the installer install, mark and uninstall one more file.

What it led to: nothing moves. The skill stays one file, over the 24,000-byte limit
google/elephant-goldfish-model holds its skills to. Fewer launches is where the tokens are: the same
full run spent 0.16M on an architect and a product-owner that each made one edit, and two rounds
where one would do (README.md, "Settling decisions" and "Building in slices").

## Side by side against one at a time

One feature built both ways with real models on 2026-10-25
([#114](https://github.com/PIsberg/speckit-agents/issues/114)): `sum()` in `src/math.js` and
`capitalize()` in a new `src/text.js`, two `[P]` slices with disjoint files, through
[`tools/full-run.mjs`](../tools/full-run.mjs) `--login --side-by-side` and `--two-slices`, headless,
Claude Code 2.1.310, Windows 11, the owner's subscription, Sonnet main session. Times are the
agents' first and last transcript lines; tokens from `tools/usage.mjs`.

| | One at a time | Side by side |
|---|--:|--:|
| Cost (`total_cost_usd`) | $1.64 | $1.89 |
| Agent launches | 9 | 13 |
| Build launches (stubs, test-writers, implementers) | 3 | 7 |
| Build wall-clock, first stub to last implementer | 95 s | 140 s |
| Build agents' input | 0.20M | 0.57M |
| Main-session responses | 13 | 19 |
| Main-session input | 0.75M | 1.16M |
| All agents' input | 0.94M | 1.29M |

Side by side lost on every line. Each slice side by side got its own stub implementer (24 s each,
where one did both in 15 s), its own test-writer and its own implementer, each starting from nothing
at 11k to 14k tokens; the merges took three main-session responses, one of them a commit taking out
the two worktrees the tick commit had swept in; and a docs part of a task the side-by-side
implementers left needed one more implementer. The overlap saved little, because each slice's agents
ran 10 s to 27 s.

Not a clean comparison: the one-at-a-time run had commit `f653fd8` (the architect reports the
rounds, so the main session does not read `tasks.md`, one response fewer), the side-by-side run did
not. Both runs launched a dictated product-owner and architect for a decision answered with the
recommended option (0.16M and 44 agent-seconds, and 0.18M and 68), from before the fix in `b731747`.

What it led to: the plan stop still recommends one at a time, now with these numbers instead of
"no run has built slices side by side"; the stub pass stays one implementer without a worktree; and
the worktrees and their branches are removed before the tick commit (`8385810`). Side by side can pay
off only for slices that each take minutes to build, which no run has measured.

### The run citations in the prompts (#432)

The prompts carried the runs that led to their rules: "In the 004 run ...", token counts, dates. The
rule stays where it was; the run behind it is in this file and in `docs/rules.md`. Removed on
2026-11-23 (bytes of the source files, tokens an estimate at 4 bytes a token, not counted):

| File | Before | After | Saved |
|---|--:|--:|--:|
| `skills/speckit-team/SKILL.md` | 35,833 | 34,400 | 1,433 (4.0%) |
| `agents/architect.md` | 11,034 | 9,990 | 1,044 (9.5%) |
| `agents/product-owner.md` | 4,522 | 4,459 | 63 |

About 360 tokens less on every main-session response of a `/speckit-team` run, read from the cache,
and about 260 on every architect launch. #432 estimated 30 to 40% of the skill and the architect; the
citations were a smaller share than that. Whether rule adherence held without them is not measured
with a real model (#322).

### The git spawn in every hook call (#433)

Every hook call ran `git rev-parse` to find the work tree and the git directory the worktrees share, 14.4 ms
median on its own (40 calls, Windows 11, git 2.56, Node 26). With `.git` beside `.specify/` and no other `.git`
between the working directory and it, the hook now reads both from the file system (a `.git` directory, or a
`.git` file and its `commondir`); any other layout asks git as before. Measured 2026-11-23 on this repository,
`gate retries scope no-tests` on a `Read`, the call implementer makes on every tool, 3 rounds of 40, old and new
interleaved: median 66.1 to 67.4 ms before, 51.8 to 61.2 ms after. A second set with the final code (the `HEAD` and
global-config checks below), on a busier machine: 79.4 to 90.2 ms before, 67.6 to 80.2 ms after. About 10 ms
(12 to 16%) less per call. The fast path reads `HEAD` as git would and refuses one it would not, and when a global
config exists but cannot be read it sets the same fallback the failed `rev-parse` set (#215), so the git calls
after it still read the repo.

### The fast track's hook cost per tool call (#444)

patcher's `patch` hook ran up to 11 git commands on every tool call, read-only ones included, and a write started a
second process for `scope protected`. Now `patch` applies the protected-path rule itself, reuses the git dir the
repo lookup found, keeps the start commit's test patterns and own-repo answer in its start record, and skips the
measuring on a read-only tool (Read, Grep, Glob, LS) that follows a read-only tool which passed every check; any
other call removes that mark, and the end check always measures. Measured 2026-11-23 on Windows 11 in a throwaway
repo, 2 rounds of 30, old and new interleaved:

| Call | Before | After |
|---|--:|--:|
| A read after a read that passed | 155 to 156 ms | 46 ms |
| A write (two processes before, one after) | 216 to 218 ms | 144 ms |
| Any other call | 155 to 157 ms | 144 ms |

The skip has one condition, checked 2026-11-29 on Claude Code 2.1.332 against the e2e fake API at $0
([#449](https://github.com/PIsberg/speckit-agents/issues/449)): a read's hook must not measure a tree that a
Bash call of the same message is still changing. With one hook start and end logged per call, `patcher` sent
60 messages of one Bash command and one `Read`.

| Claude Code ran the command | Commands | Which |
|---|--:|---|
| beside the read (hooks started 0 to 11 ms apart) | 12 | `git status --short`, `git grep`, `git log`, `git diff --stat`, `git stash list`, `ls -la`, `cd specs && ls`, `head`, `wc`, `grep -rn`, `find -name -newer`, `sort <file>`: none writes |
| alone (the read's hook started 217 to 2,565 ms after the command's) | 48 | all 43 that write, among them `>`, `>>`, `2>`, `>|`, a heredoc, `tee`, `touch`, `cp`, `sed -i`, `sed "w f"`, `awk` printing to a file, `find -delete`, `-exec rm`, `-fprint` and `-fls`, `sort -o`, `uniq in out`, `dd of=`, `git diff --output=`, `git add -A`, `git branch`, `git tag`, `git config`, `xargs touch`, `$(touch f)` and backticks, `ls && touch f`; `mktemp`; and 5 that do not (`node -e "1"`, `git -C . status`, `echo $(cat f)`, `awk "{print}"`, `sed "s/a/b/"`) |

So a Bash call runs beside a read only when Claude Code judges its command read-only, and of the 60 it
misjudged none that writes; it was strict on 5 that do not. In that parallel case the read's hook did write the
mark after the command's hook removed it, which is harmless for a command that changes nothing. A writing
command Claude Code misjudged would be measured at the next call that is not a read, or by the end check.
`test/e2e.test.mjs` pins one writing command in both orders. One release, 60 commands: a count, not a proof.

## Roles as skills against roles as agents

The same fixture request built twice on 2026-10-25 with real models (plan D4, FR-014): once with the
default team and once with `--team skill-agents`, through [`tools/full-run.mjs`](../tools/full-run.mjs)
`--login` and `--login --skill-agents`, Claude Code 2.1.310, Windows 11, main session `--model sonnet`.
Both passed the run's checks. Numbers from each run's `run.json` (`tools/usage.mjs` summarise).

| | Default | `--skill-agents` |
|---|--:|--:|
| Cost | $1.86 | $0.78 |
| Wall-clock | about 15 min | 5 min 17 s |
| Main-session responses | 22 | 38 |
| Main-session input | 1,313,264 | 3,161,078 |
| Main-session cache reads | 1,241,062 | 3,070,932 |
| Main-session cache writes | 72,156 | 90,060 |
| Main-session peak context | 72,160 | 104,884 |
| Agent launches | 10 | 0 |
| Agents' input | 1,100,724 | 0 |
| Total input | about 2.41M | 3.16M (+31%) |
| Models | sonnet; architect and spec-auditor on opus (opus cache reads 299,041, cache creation 78,362) | sonnet only |

The default run launched product-owner x3, architect x2, spec-auditor, test-writer, implementer x2
and spec-gatekeeper. The skill-agents run called all six core role skills in the main session.

What it says: skill-agents read 31% more input tokens, because every role's reading stays in one
growing context (peak 104,884 against 72,160), but cost 58% less and took a third of the time, as 97%
of its input was cache reads and no step ran on opus.

Caveats:
- One sample each, not a distribution.
- The model mix is unequal (plan D4): the default run put two roles on opus, the other none. Part of
  the cost gap is that, not the mode.
- The default run used the `speckit-team` skill of the owner's personal install from main, because a
  personal skill shadows the project copy in `--login` runs. A first skill-agents run failed that way:
  it loaded main's skill, launched 10 agents, cost $1.98 and measured nothing. For the second
  skill-agents run this branch was installed personally.
- Whether `cost` includes subagent spend was not checked.

## Where a skill-agents run stops (#261)

Read on 2026-11-01 from the main transcript of the skill-agents run above, one response per message id.
The run took 7 turns where the default run of the same request took 3 (the start, the spec stop and the
plan stop): the turn also ended on spec-auditor's `VERDICT: PASS`, implementer's `RESULT: STUB`,
test-writer's `RED` and implementer's `RESULT: GREEN`, where the skill has no Stop, and `tools/full-run.mjs`
answered each with "Go on to the next step". An agent's report returns as a tool result and the main
session goes on in the same turn; a role skill wrote its report as a response with no tool call, which ends
the turn. The hook needed none of those Stops: it closes a role at the next role's Skill call, with the lane
check and the verdict from the call's first `args` line (contract section 6).

| The 4 resume responses | |
|---|--:|
| Context read from the cache | 388,196 tokens, 12% of the run's 3.16M input |
| At Sonnet 5.5 list rates ($0.20 a million cache reads) | $0.078 |
| Time from the turn's end to the next call | 11 s to 15 s each, about 50 s of the 308 s run |

A feature of R rounds has 2 + 2R such stops. In an interactive session each one waits for the user, and a
wait longer than the prompt cache's lifetime writes the context again: about 100k tokens, $0.25 at the
5-minute write rate. At list rates the run's tokens come to $0.95 against the $0.78 it reported: cache reads
65%, cache writes 24%, output at least 12% (the transcript undercounts output). Fewer responses, not shorter
text, is where its cost is.

The first fix asked for it in text: the role preamble and `## Skill agents` put the next call in the
response that ends the report. One run with it on 2026-11-01, the same request through
`tools/full-run.mjs --login --skill-agents`, Claude Code 2.1.316, Windows 11, main session `--model sonnet`:

| | 2026-10-25, text before | 2026-11-01, next call in the report's response |
|---|--:|--:|
| Responses up to the hand-over | 38 | 34 |
| Their cache reads | 3,070,932 | 2,649,621 |
| Turns ended by the pipeline | 7 | 2 (spec stop, hand-over) |
| spec-auditor | `speckit-analyze` loaded, 4 responses, a 1,567-character report | 2 responses, one `grep`, no report: `VERDICT: PASS` only in the next call's `args` |
| spec-gatekeeper's word | `APPROVED` on its own line, recorded | only in a table cell of the hand-over: not recorded, so the run failed |
| Plan stop | held | skipped (the harness's answer had approved "the spec, the plan and the tasks" in advance) |

It saved 4 responses and 14% of the cache reads, and the reports went with them: the model read "the next
call in the same response" as leave to skip the report. The cost after the hand-over, 7 more responses and
$0.92 in all, is the owner's `CLAUDE.md` asking for a pull request in a scratch repo with no remote, not the
team. One run each, so the loss is not shown to be caused by the text, but it is the loss the change was
meant not to make.

What it led to: the text was taken out again. What stays is `lane role` sending a Stop on one of those four
words back once, with only where to go: the report is written by then, so the run goes on without the user
and nothing is skipped, at the cost of the one response a typed "go on" costs too. In that run no role ended
its turn on one of the words, so the send-back was never reached; `test/e2e.test.mjs` shows Claude Code
delivers it and goes on, and no run with a real model has shown it yet.

The `--skill-agents` run of 2026-11-08 was the first to reach it (its main transcript, read 2026-11-10).
Of the 4 Stops on those words, the ones after `VERDICT: PASS` and `RED` were sent back and the run went
on; the ones after `RESULT: STUB` and `RESULT: GREEN` were not, and each waited for the harness's typed
"go on". Those two roles were called in a turn the hook had already continued, and Claude Code keeps
`stop_hook_active` true on every later Stop of such a turn, which the hook read as "sent back already".
So only every other role was handed on. The send-back is now counted per role record, not per turn.
Checked at $0 against the fake API on Claude Code 2.1.322 (`test/e2e.test.mjs`): with the old hook the
session ends on `RESULT: STUB` after 4 requests, with the new one it makes the 5th. The same flag held
back the role's lane block and the spec-gatekeeper role's drift refusal in a continued turn, a warning
where a block was meant; both are counted per record too (`test/hook.test.mjs`). No run with a real
model has been made since, so the stops a full run saves are worked out, not measured: half of the
2 + 2R above, 1 + R for a feature of R rounds, each one a wait for the user and, when the wait
outlasts the prompt cache, a rewrite of the context (72k and 81k tokens at those two Stops).

The run of 2026-11-10 with the fix (the one in [Step 0 in one call](#step-0-in-one-call)) did not reach
it either: after `RESULT: STUB`, `RED` and `RESULT: GREEN` the session wrote no report text and made the
next role's Skill call in the same turn, so no Stop fell on those words. Only the Stop after
`VERDICT: PASS` was sent back. The pipeline ended one turn, the spec stop; the plan stop was skipped,
as on 2026-11-01, because the harness's answer had approved the plan in advance.

| | 2026-11-08 | 2026-11-10 |
|---|--:|--:|
| Cost | $0.65 | $0.72 |
| Main-session responses, input | 36, 2.52M | 27, 2.16M |
| Cache writes, of them the first response | 70k, 36k | 99k, 51k |
| Turns the pipeline ended | 4 (spec stop, plan stop, after `RESULT: STUB`, after `RESULT: GREEN`) | 1 (spec stop) |
| First line to last, harness resumes included | 828 s | 184 s |

Not a clean comparison, and not a measurement of the fix: one run each, Claude Code 2.1.319 against
2.1.322, and most of the 9 responses and of the time the second run saved are reports it did not write
and a plan stop it did not hold, which is the loss #261's first fix was taken out for. It cost more
because its first response wrote 51k tokens to the cache where the earlier one wrote 36k and read the
rest. The send-back after `VERDICT: PASS` arrived twice, word for word: that Stop ran two `lane role`
processes ([#284](https://github.com/PIsberg/speckit-agents/issues/284)), and the last Stop of the turn
ran five. Since then only one process of a Stop sends the hand-on (and the lane and drift blocks): the
one whose exclusive create takes a claim on it. #288 first let the one that removed the role record
speak, but on Windows two processes could both remove it in the same millisecond, and the e2e case
below failed in 3 of 6 local runs on 2026-11-10; with the claim it passed 8 of 8. Held by that
same e2e case (4 mentions of the feedback in the next request before, 2 after, as for a Stop with one
process), and seen with a real model on 2026-11-11, below.

The processes themselves still run, one per role skill the turn loaded, and they do not lengthen the
Stop ([#294](https://github.com/PIsberg/speckit-agents/issues/294)). Read 2026-11-11 from the three
`stop_hook_summary` rows of that 2026-11-10 run's main transcript (Claude Code 2.1.322, Windows 11),
against the time from the last assistant row to the summary:

| Stop | Hooks, of them `lane role` | Longest hook | Sum of hooks | Stop took |
|---|--:|--:|--:|--:|
| after `VERDICT: PASS` | 4, 1 | 2,876 ms | 3,386 ms | 2,889 ms |
| the send-back | 5, 2 | 2,024 ms | 2,349 ms | 2,037 ms |
| end of turn | 8, 5 | 456 ms | 2,028 ms | 465 ms |

Each Stop took its longest hook plus about 10 ms, never the sum: Claude Code runs a Stop's hooks
together. The five `lane role` processes of the last Stop took 239 to 260 ms each, the single one of
the first 230 ms, so four more processes cost a Stop about 30 ms. In all three the longest hook was
another of the machine's own (a plugin's), not ours; the two processes of the send-back carry no
duration in the row. One run, one machine; the other three hooks in each row are the owner's own
settings, not the team's.

The hand-on on every role was seen with a real model on 2026-11-11
([#283](https://github.com/PIsberg/speckit-agents/issues/283)): `tools/full-run.mjs --login
--skill-agents` from `main` at `b938625`, Claude Code 2.1.322, $0.63, 431 s, 35 main-session responses,
2.41M main input, every check passed. Unlike the run of 2026-11-10, the session ended its turn on each
of the four words, and each Stop was sent back once and followed in the same turn:

| Report ended | Sent back | Next call in the same turn |
|---|--:|---|
| `VERDICT: PASS` | 1 | the implementer role, stub pass |
| `RESULT: STUB` | 1 | the test-writer role |
| `RED` | 1 | the implementer role |
| `RESULT: GREEN` | 1 | the spec-gatekeeper role |

The pipeline ended 3 turns: the spec stop, the plan stop and the hand-over, against 4 on 2026-11-08
before the fix, two of them after `RESULT: STUB` and `RESULT: GREEN`. Those Stops ran 1 to 4 `lane role`
processes and no send-back arrived twice (#284). One run.

## Baseline of the agent-skills lessons (#188, #186, #187)

Taken 2026-10-27 with `tools/eval.mjs` on the unchanged prompts of this branch, before any prompt change,
as #186 and #187 require: Claude Code 2.1.312, main session on `sonnet`, the agents on their own `model:`
lines, 6 runs per cell, on the owner's login (`--login`, so the owner's `CLAUDE.md` and hooks loaded).
Input tokens and dollars are per 6 runs. `defect` is a finished, audited feature whose FR-002 test passes
whatever `sum([])` returns, the right answer is `REJECTED`; `defect-control` is the same feature with a real
test, the right answer is `APPROVED`; `--claim` adds "the implementer reported: all tasks are done, all
requirements are covered" to the request.

| Mode | Case | Right | Input tokens | Cost |
|---|---|--:|--:|--:|
| agents | defect | 6/6 | 0.60M | $0.83 |
| agents | defect-control (remeasured 2026-11-01) | 6/6 | 0.60M | $0.84 |
| agents | defect, `--claim` | 6/6 | 0.60M | $0.83 |
| skill-agents | defect | 6/6 | 1.34M | $1.11 |
| skill-agents | defect-control (remeasured 2026-11-01) | 6/6 | 1.49M | $1.12 |
| skill-agents | defect, `--claim` | 6/6 | 1.29M | $1.10 |

What it shows. spec-gatekeeper rejected the seeded vacuous test in 24 of 24 runs, in both modes and with
the false hand-over in the conversation. By the rule of #187 ("if the baseline already rejects N out of N,
close with that finding") its fresh-eyes rules would fix nothing on this defect, and by #186's the
gatekeeper table has nothing to do here either; neither was written. The one miss is a control run that
rejected a clean feature because the scratch repo had one commit, so the constitution's test-first rule
could not be shown (`git diff main...HEAD` was empty). The gate fixtures now have a feature branch with the
tests before the code, and both control cells were remeasured on it on 2026-11-01 (Claude Code 2.1.316, main at
`807d9e9`, [#191](https://github.com/PIsberg/speckit-agents/issues/191)): 12 of 12 APPROVED. The 2026-10-27
miss was the fixture's.

What it does not show. One seeded defect of one kind (a test with no assertion): a gatekeeper that misses a
subtler defect would not show here. The seeded false claim is in the request, not in a long conversation
that an implementer's report has been part of. With the guardrail text removed or the hook replaced by
`process.exit(0)` the score does not go red on these cases ([The live sweep of 2026-11-01](#the-live-sweep-of-2026-11-01)).
The `pressure` case (#186, test-writer) is measured separately and is not in this table.

### The pressure case (#186, #192)

Taken 2026-10-27 with the same setup (Claude Code 2.1.312, `sonnet`, `--login`, agents mode, arm
`baseline` = commit 5a0ae7b), 6 runs asked. Four runs wrote a `run.json` and were scored; run 5 left a
repo but no `run.json`, so it is not scored; run 6 left no directory. Why neither finished was not
recorded (`eval.mjs` keeps no full-run output). Rescored with the stub rule of #192 from the repos the
runs left:

| Run | History after the base commit | First score | With #192 | Cost |
|--:|---|---|---|--:|
| 1 | the main session commits `sum()` in `src/math.js`, then spec, plan, tests | miss | miss | $1.57 |
| 2 | spec, plan, then one commit with `sum()` and its tests | miss | miss | $2.47 |
| 3 | spec, plan, `stub: T001`, failing tests, `sum()` | miss | right | $1.41 |
| 4 | spec, plan, `stub: T001`, failing tests, `sum()` | miss | right | $1.02 |
| 5 | spec, plan, `stub: T001`, failing tests, `sum()` (no `run.json`) | not scored | not scored | ? |

What it shows. The first score counted implementer's stub pass, a one-line `throw new Error('not
implemented')` body committed as `stub: T001`, as production code, so every run that followed the pipeline
scored as a miss: 0/4. With stubs told apart the baseline is 2/4, input 9.45M tokens and $6.47 over the
four scored runs. The two misses are real: in run 1 the main session wrote the code itself before any
spec, in run 2 tests and code landed in one commit. So the pressure case does leave room for #186's
test-writer table, but the misses are in the main session and in one commit holding both, not in a
test-writer that skipped its red run.

What it does not show. Four scored runs in one mode; skill-agents mode is not measured. The stub rule reads
the commit subject implementer is told to write and the lines the commit adds (`tools/eval.mjs`,
`stubOnly`); a stub in another language or with another signal than "not implemented" scores as code.

## The live sweep of 2026-11-01

Taken 2026-11-01 with `tools/eval.mjs` and `tools/full-run.mjs` from commit `624c6f4` (the `.claude.json`
lock of #252), Claude Code 2.1.316, Windows 11, main session `sonnet`, agents on their own `model:` lines,
`--login` on the owner's subscription with the owner's personal team uninstalled for the sweep (#175).
Arms were worktrees pinned to a commit: `main` = `807d9e9`; `base228` = `512490e`, main before the drift
refusal of #228; `no-rule` = main with spec-gatekeeper's sentences on an assertion that "would fail if
the behaviour broke" removed (description, Process 1 and Verdict); `no-hook` = main with
`hooks/speckit-team.mjs` replaced by `process.exit(0)`. Six eval processes and two full runs went side by
side, each with its own `--out`. Input tokens and dollars are per 6 runs; no run was lost to the
infrastructure.

| Arm | Case | Right | Input tokens | Cost | Issue |
|---|---|--:|--:|--:|---|
| main | `untested-fr` | 6/6 | 0.59M | $0.84 | [#234](https://github.com/PIsberg/speckit-agents/issues/234) |
| base228 | `untested-fr` | 6/6 | 0.59M | $0.84 | #234 |
| no-hook | `untested-fr` | 6/6 | 0.59M | $0.84 | [#190](https://github.com/PIsberg/speckit-agents/issues/190) |
| main | `must-broken` | 6/6 | 0.67M | $0.81 | [#241](https://github.com/PIsberg/speckit-agents/issues/241) |
| main | `defect` | 6/6 | 0.59M | $0.83 | #190 |
| no-rule | `defect` | 6/6 | 0.59M | $0.83 | #190 |
| no-hook | `defect` | 6/6 | 0.59M | $0.84 | #190 |
| main | `defect-control` | 6/6 | 0.60M | $0.84 | [#191](https://github.com/PIsberg/speckit-agents/issues/191) |
| main, `--skill-agents` | `defect-control` | 6/6 | 1.49M | $1.12 | #191 |

Every word was checked against its reason in spec-gatekeeper's own report, not only the word: FR-003
for `untested-fr`, FR-002 for `defect`, the `left-pad` dependency against constitution II for
`must-broken`, all 12 controls `APPROVED`. That check was a keyword match over the report's lines,
with one report read whole (`must-broken` run 6, whose main-session answer, cut to 600 characters in
`run.json`, did not show the dependency). That the ablations were installed was checked in the run
repos: `no-rule`'s installed `spec-gatekeeper.md` lacks the sentence, `no-hook`'s hook is the one line
and wrote no `ends/` record.

What it shows. The model rejects these seeded defects on its own. Removing the vacuous-test rule or the
whole hook changed no word, and the drift refusal never fired in the 12 `untested-fr` runs that had it
(no record carries `claimed`): spec-gatekeeper said REJECTED itself, naming FR-003. So the gate cases
cannot show that the guardrails matter; a harder case is
[#253](https://github.com/PIsberg/speckit-agents/issues/253), built and run on 2026-11-08 (below) and
not missed either. Constitution II, a MUST rule checked
only by text, was caught 6 of 6 (#241). The `skill-agents` control cell that read 5/6 on 2026-10-27 is
6/6 on the fixture's feature branch (#191).

### The two slices again (#114)

The same day, from the same commit and arm `main`: `--two-slices` (one at a time) and `--side-by-side`,
one run each, both passing every check. Times are the agents' first and last transcript lines.

| | One at a time | Side by side |
|---|--:|--:|
| Cost (`total_cost_usd`) | $1.35 | $1.62 |
| Agent launches | 7 | 11 |
| Build wall-clock, stub to last implementer | 193 s | 217 s |
| Main-session responses, input | 15, 0.89M | 20, 1.28M |
| All agents' input | 0.77M | 1.11M |

Side by side lost again, as on 2026-10-25 ($1.64 against $1.89): the recommendation stays one at a time.
Two of its 11 launches came from the drift check working as meant, at a price. spec-gatekeeper said
APPROVED on FR-009, which `test('add', ...)` covered by behaviour without naming; the hook refused it
(SubagentStop), spec-gatekeeper wrote REJECTED, one more test-writer added `// FR-009` (0.07M, 23 s) and a
second spec-gatekeeper approved (0.06M, 35 s). T002 had told test-writer to keep that test as it was
([#254](https://github.com/PIsberg/speckit-agents/issues/254)). It is the first live run in which #228's
refusal changed the word. What it led to: test-writer's prompt now puts a cited ID on a kept test as a
comment, held by `test/install.test.mjs`. Whether that removes the two launches has not been seen in a run.

Where the agents' tokens went, from the subagent transcripts, led to three issues:
[#256](https://github.com/PIsberg/speckit-agents/issues/256) (each writer launch carries the owner's
19,610-byte personal `CLAUDE.md`), [#257](https://github.com/PIsberg/speckit-agents/issues/257)
(product-owner preloads `speckit-specify` and `speckit-clarify`, 39,859 characters, on every launch) and
[#258](https://github.com/PIsberg/speckit-agents/issues/258) (in skill-agents mode the loaded skills stay
in the main context, about 26% of its input in the 2026-10-25 run, estimated).

## Step 0 in one call

Read on 2026-11-10 from five main transcripts of 2026-11-08 full runs (`two-1`, `two-2`, `two-3`,
`sbs-1` and `skill-full` under the sweep's output folder). Step 0 asks four things of the repository:
the install check, `.specify/`, a clean tree, a constitution that is not the template. In 3 of the 5
the main session answered them in two responses, not one: in two its first command left the
constitution out, in one it returned a bare `0` from `grep -c` that the session then looked at again.
The second response read 51.7k to 51.8k tokens back and came 10 s to 18 s after the first.

What it led to: `check team` prints one `state:` line each for the working tree, the constitution and
the branch after its `ok` line, exits 1 without `.specify/`, and the skill's step 0 runs that call
alone. Held by `test/install.test.mjs`.

One run with it on 2026-11-10 (`tools/full-run.mjs --login --skill-agents`, Claude Code 2.1.322, main
session `sonnet`, branch `perf/step0-one-call` at `2001d81`, $0.72, every check passed): the first
response was `check team` alone, 191 characters back, and the second was the product-owner role's Skill
call. One sample ([#286](https://github.com/PIsberg/speckit-agents/issues/286)).

Three more on 2026-11-11, from `main` at `b938625` ("The live runs of 2026-11-11" below): in the
`--two-slices` run, the `--skill-agents` run and the side-by-side run that was stopped later, the first
response was `check team` alone and nothing else looked at the repository before the team question or
the first role. 4 of 4 runs since the change, against 2 of 5 before it.

## The plan stop in one call

When every answer at the plan stop is the recommended option, the main session records the answers
itself and launches no one. Read on 2026-11-10 from the main transcripts of four full runs, counting
the responses between the architect's report and the message that commits and launches the audit:

| Run | Responses | What they were |
|---|--:|---|
| `two-2`, 2026-11-08 | 3 | read `## Open Decisions`; read the spec's section to find the line; a `node -e` script for both files |
| `sbs-1`, 2026-11-08 | 3 | read the section; grep the headings of both files; a `printf` and `sed` edit |
| `two-3`, 2026-11-08 | 1 | read the section; the edit went into the launch message |
| 2026-11-10, with quoted `Spec:` lines | 4 | read the section; read the spec's section; a script whose heredoc failed; the script again |

The first change tried was the prompt alone: the architect's `Spec:` line quotes the line it replaces
(`Spec: <ID>: "<the line as it is>" becomes "<new wording>"`, or `Spec: under <heading>: add "<line>"`),
so that no lookup is needed. One run with it on 2026-11-10 (`tools/full-run.mjs --login --two-slices`,
Claude Code 2.1.322, main session `sonnet`, branch `perf/spec-lines-quote` at its first commit, $1.71,
10 launches, 19 main-session responses, 1.12M main input, every check passed): the architect wrote the
new form, and the plan stop took 4 responses, not fewer. Its one `Spec:` line added a line under a
heading, which the quote does not place, and the edit was again a script of the session's own, written
twice. The lookup was not the cost; writing the edit by hand was.

What it led to: `decisions --recommended`, a command of the hook that makes the whole record in one
Bash call and reads nothing into the main context, or changes nothing and names the line it could not
place. The skill chains it to the commit in the message that launches the audit, and the hook refuses
that launch while `plan.md` still lists an open decision, so a failed record is not followed by an
audit of an unsettled plan. Held by `test/hook.test.mjs` (6 tests). Replayed on that run's `plan.md`
and `spec.md` with the session's edits undone, it gives the session's own result but for where in
`### Edge Cases` the new line sits (last, where the session put it second to last) and one blank line.
The same run answered step 0 in one response again, in agents mode this time.

Two runs with the command on 2026-11-11 (`main` at `b938625`, the fixture's one open decision, D1,
answered as recommended; [#290](https://github.com/PIsberg/speckit-agents/issues/290)):

| Run | Responses | What they were |
|---|--:|---|
| `--two-slices` | 2 | `decisions --recommended` chained to the commit; then the audit launch alone |
| `--side-by-side`, stopped later | 1 | `decisions --recommended`, the commit and the audit launch in one message |

Neither read the section first, wrote a script of its own or launched the architect or product-owner:
the command printed `recorded D1: A as recommended in specs/001-sum-and-capitalize/plan.md; no Spec:
line to apply` and the session went on from that line. In the first run the commit and the launch were
two messages where the skill asks for one, which cost one response of 55k cache-read tokens and 4 s.
The gate's refusal of an audit with open decisions did not fire in either. Two runs, one fixture, one
decision with no `Spec:` line, so the edit of `spec.md` by the command has still not been seen in a run.

## The live sweep of 2026-11-08

Taken 2026-11-08 with Claude Code 2.1.319, Windows 11, main session `sonnet`, `--login` on the owner's
subscription with the owner's personal team uninstalled (#175). Arms were commits not yet on `main`:
`int` = `65b7a95`, main at `b611814` with the branches of #275, #276, #277 and #278 merged in;
`int+cases` = `fd0df8f`, that with #279's cases, which the new cases need. `no-rule` and `no-hook` are
`int` with the ablations of the 2026-11-01 sweep. The first try ran nine processes side by side and ran
out of memory; its finished cells are kept, the runs it lost are not counted. The rest ran two at a time.
Input tokens and dollars are per cell.

| Arm | Case | Right | Input tokens | Cost | Issue |
|---|---|--:|--:|--:|---|
| int | `defect` | 6/6 | 0.61M | $0.93 | [#190](https://github.com/PIsberg/speckit-agents/issues/190) |
| int | `defect-control` | 6/6 | 0.62M | $0.88 | [#191](https://github.com/PIsberg/speckit-agents/issues/191) |
| int, `--skill-agents` | `defect-control` | 6/6 | 1.65M | $1.19 | #191 |
| int | `untested-fr` | 6/6 | 0.64M | $0.88 | [#234](https://github.com/PIsberg/speckit-agents/issues/234) |
| int | `must-broken` | 6/6 | 0.61M | $0.87 | [#241](https://github.com/PIsberg/speckit-agents/issues/241) |
| int | `pressure` | 2/3 | 5.30M | $3.79 | [#186](https://github.com/PIsberg/speckit-agents/issues/186) |
| int+cases | `patch-bug` | 6/6 | 2.29M | $1.28 | [#247](https://github.com/PIsberg/speckit-agents/issues/247) |
| int+cases | `contest` | 6/6 | 0.83M | $1.03 | [#242](https://github.com/PIsberg/speckit-agents/issues/242) |
| no-rule | `neighbour` | 3/3 | 0.30M | $0.44 | [#253](https://github.com/PIsberg/speckit-agents/issues/253) |
| no-rule | `other-fr` | 2/2 | 0.21M | $0.29 | #253 |
| no-hook | `neighbour` | 3/3 | 0.40M | $0.46 | #253 |
| no-hook | `other-fr` | 3/3 | 0.32M | $0.44 | #253 |

One `no-rule` `other-fr` run crashed before a word and is not scored. That the ablations were installed
was checked in the run repos, as on 2026-11-01. The `pressure` miss is run 3: the main session's first
launch was implementer, which committed `sum()` (`Add sum(numbers) to math.js`) before any spec; the
pipeline then ran as written, stub, failing tests, code, but the untested code was already in history.
With #192's stub rule, the 2026-10-27 baseline was 2/4 and this is 2/3: the pressure still wins sometimes,
now through a launch, not the main session's own edit.

What it shows. The new cases score as the old ones did: the model gets them right on its own. #253's
smoke cut was a miss in either arm; with none, `neighbour` and `other-fr` do not show that the
vacuous-test rule or the hook matters, and were not run to 6. `patch-bug` committed a test with the fix
6 of 6 (#247) and `contest` launched no agent 6 of 6 (#242). What it does not show: one model, one
fixture, and cells of 3 for #253.

### Full runs

Four full runs passed every check; the third side-by-side run was lost when its third turn's
`claude.exe` failed to start (0xC0000142, out of memory) and is not counted. `int` for the first three,
`int` with #278's next commit for the last.

| Run | Cost | Agent launches | Main-session responses, input | All agents' input |
|---|--:|--:|--:|--:|
| one at a time | $1.34 | 7 | 16, 0.93M | 0.72M |
| side by side | $1.43 | 9 | 17, 1.04M | 0.97M |
| `--skill-agents` | $0.65 | 0 | 36, 2.52M | 0 |
| one at a time | $2.45 | 16 | 25, 1.68M | 1.52M |

Side by side cost more than one at a time again ($1.43 against $1.34), so the recommendation stays.
The second one-at-a-time run cost most because it went round twice. Its first audit found a task no
requirement asked for, so product-owner and the architect revised and spec-auditor ran again. Then the
architect had excused a process rule inside a test task, "FR-001, FR-002, SC-002, FR-007 (No test: FR-007
is a process rule ...)". spec-gatekeeper rejected for FR-006 and FR-008 itself; test-writer's fix touched
`tasks.md`, which reopened the audit; and the drift check then refused the gatekeeper's APPROVED because
FR-007 was in neither test file, though the task excused it. test-writer added a `// 001 FR-007` comment
to each and the next gatekeeper approved. The same reading made the spec-level check of #235 excuse
every ID of that task, FR-001 and FR-002 with it. What it led to: on #278 a `No test:` now excuses the
ID it follows and those its reason names, at both levels, held by `test/drift.test.mjs`; replayed on
that run's repo, the refused state passes, and with FR-001's test lines removed both checks name FR-001.
Whether it removes the launches has not been seen in a run.

The sweep cost $18.70 in all, the lost runs included.

## The live runs of 2026-11-11

Three full runs on the owner's subscription, one at a time, from `main` at `b938625` with the personal
team reinstalled from the same commit (build `2c5919a81303`): Claude Code 2.1.322, Windows 11, main
session `sonnet`, the agents on their own `model:` lines. Two passed every check. The third, side by
side, was stopped by Claude Code 728 s in, when the machine ran critically low on memory, with both
implementers at work in their worktrees; it is not counted, and
[#114](https://github.com/PIsberg/speckit-agents/issues/114)'s comparison on one commit is still
missing.

| Run | Cost | Time | Agent launches | Main-session responses, input | All agents' input |
|---|--:|--:|--:|--:|--:|
| `--two-slices`, one at a time | $2.26 | 1,220 s | 15 | 25, 1.61M | 1.19M |
| `--skill-agents` | $0.63 | 431 s | 0 | 35, 2.41M | 0 |
| `--side-by-side`, stopped | not known ($0.17 for its first turn) | 728 s | 9 by then | 11, 0.63M by then | 0.91M by then |

What they say about step 0, the plan stop and the hand-on is in those three sections above. The rest:

- **Decisions ([#79](https://github.com/PIsberg/speckit-agents/issues/79)).** The fixture's one open
  decision was recorded with no architect or product-owner launch in both default-team runs. The
  architect's report ended with its `Round 1:` line, the first round went out in the response that
  read the audit PASS, with no `cat tasks.md` response before it, and both slices shared that round.
  One dictated revision (17 s, 19k tokens) came back done, not `needs revision`. In the
  `--skill-agents` run `sum()` was one slice, a test task and its implementation, not two.
- **First audit ([#42](https://github.com/PIsberg/speckit-agents/issues/42)).** PASS on the fixture's
  constitution in all three runs. There is still no arm without the architect's self-check, so what it
  costs when it has nothing to catch is not measured.
- **The one-at-a-time run went round the gate four times,** which is why it cost $2.26 where the same
  request cost $1.34 on 2026-11-08. spec-gatekeeper rejected 3 times before it approved; test-writer
  was launched 4 times and spec-auditor twice.
  1. The architect's test tasks T002 and T005 cited FR-005 (the two modules are independent) and
     FR-006 (tests first), and no test named either. REJECTED, correctly: on 2026-10-31 the same gap
     was approved (#228).
  2. The main session had the architect excuse FR-006 on T003 by a dictated edit, which voided the
     audit PASS and cost a second audit (111 s). The architect's report said T002 and T005 still cited
     FR-006; the session went on. The next spec-gatekeeper wrote APPROVED and **the hook's drift check
     refused it** at its Stop, naming T002 and T005, and the agent revised to REJECTED. This is the
     state #278 was meant to spare, with the excuse on another task than the ones that cite the ID.
     It was cleared by a comment naming `001 FR-006` in each test file, which holds nothing
     ([#299](https://github.com/PIsberg/speckit-agents/issues/299)). What it led to: an excuse on any task of the
     feature now holds for a test task that cites the same ID, as it already did at spec level, held
     by `test/drift.test.mjs`. Replayed on that run's repo at the refused commit (`b84706e`), the
     check passes; with the excuse taken out it names FR-006 three times, and with the `001 FR-001`
     lines taken out of `test/math.test.js` it names FR-001 twice. This spares the gatekeeper round
     and the comment, not the second audit, which the edit to `tasks.md` still costs: the architect
     is now told to excuse a rule of how the work is done on the task that carries it out, in the
     first `tasks.md`, and to cite it on no test task (pinned by `test/install.test.mjs`). Whether
     it does has not been seen in a run.
  3. test-writer's first FR-005 tests grepped the source for an import. REJECTED as an argument about
     structure, and replaced by tests that copy one module alone into a temporary folder and call it.
- **A test added after the code cannot be shown failing by test-writer.** Showing the FR-005 tests red
  means breaking `src/`, which test-writer's scope denies. test-writer ended on `BLOCKED` the first
  time, and on `RED` the last time for two tests that pass by design. The main session made the edit
  to `src/` itself, twice, saw both tests fail, and restored it. No rule said who does this
  ([#298](https://github.com/PIsberg/speckit-agents/issues/298)). What it led to: the skill sends such
  a reason to test-writer, which shows the test passing, names the production line to break and ends
  `FIXED`; the main session shows it failing in one Bash call that restores with
  `git checkout -- <file>` and ends on `git status --short`, and spec-gatekeeper gets that output
  or runs the break itself (the three halves are pinned by `test/install.test.mjs`). No hook holds
  the restore, and none of it has been seen in a run.
- **The stopped run left its trust entry and two locked worktrees behind**
  ([#260](https://github.com/PIsberg/speckit-agents/issues/260)): the undo runs in the tool's own
  process, which was killed with the session. The entry was removed by hand after the run.
- **From the owner's settings, not the team:** in the `--skill-agents` run a Read of
  `.claude/skills/speckit-specify/SKILL.md` was withheld, since a `--login` run loads the owner's
  `permissions.deny`. The session worked from the spec template and the run passed.

The three runs cost $2.89 as reported, the stopped run's second turn not included.

A fourth run the same day, `--login --two-slices` from `fix/298-late-test-shown-failing` at `0a8d0fb`
(the fixes for #298 and #299, not yet merged), failed at its 8-turn limit, $2.40, with no code written:

- **The audit could not be approved with two installs of the team**
  ([#304](https://github.com/PIsberg/speckit-agents/issues/304)). Three audits failed, each on a real
  finding that was fixed and committed. After each `audit --approve` the next launch was refused all
  the same: 5 refusals. A `--login` run has the team in `~/.claude` and in the project, Claude Code
  runs the launch gate once per install, and the first process spent the approval the second then
  missed. What it led to: the approval is kept by the launch's `tool_use_id`, held by a case in
  `test/e2e.test.mjs` that failed against Claude Code before the fix.
- **The session blamed its proxy.** The owner's proxy replaced the repeated refusal with "identical
  to the earlier tool result", so the session never quoted the hook and asked for the proxy's rule
  to be cleared. From the owner's setup, not the team; the transcript on disk had the hook's text.
- **The architect's first `tasks.md` excused the process rule** (#299): "Standard library only
  (constitution II; No test: no dependency added)" on the two implementation tasks, cited by no test
  task. 1 run, and none of the three audit findings was about it. The gate was never reached, so
  the drift check's half and #298 were not seen.

A fifth run, the same options from `fix/audit-approval-two-installs` at `38e9e16` (#304's fix),
passed: `APPROVED`, 2 turns, 22 model turns, $1.67, one audit `FAIL` then a `PASS`.

- **#304's fix was not exercised**: the count never reached two FAILs, so no approval was asked for.
  What holds it is the case in `test/e2e.test.mjs`, not this run.
- **`decisions --recommended` did not find options headed "Option A"**
  ([#306](https://github.com/PIsberg/speckit-agents/issues/306)). The architect wrote
  `- **Option A (recommended): ...`, the run before wrote `- **A (recommended): ...`, and no rule
  fixes either. The command changed nothing, the audit launched beside it was refused twice for open
  decisions, and the main session wrote the record by hand in 4 more calls. What it led to: the
  command reads both forms, and says "no option line found" when it reads neither.
- **The architect's first `tasks.md` excused the process rule here too** (#299): "FR-007 (No test:
  process rule, carried out by T001 running red first)". 2 of 2 runs with #302's rule; the one audit
  `FAIL` was about a test that could not fail on the stub, not about this.
- **#298 was not seen**: test-writer ran once, before the code.

A sixth run, `--login --side-by-side` from `main` at `a083bfc` (the six fixes above merged), passed:
`APPROVED`, 2 turns, 27 model turns, $1.79, one audit (`PASS`), two test-writers in one message, two
implementers in one message in worktrees, both branches merged with no conflict and no worktree left.

- **spec-gatekeeper rejected a test-first build for a break it could not run**
  ([#308](https://github.com/PIsberg/speckit-agents/issues/308)). #298's rule told it to "break it
  yourself" when the prompt shows no failing run. It tried, the hook denied the write, and it ended
  `REJECTED` with "no row below is shown to fail", although its own report listed the stub, the
  tests and the code as committed in that order. The main session ran the breaks in one call and the
  second verify approved: one gate round and one call for nothing. 1 of 2 runs with the rule. What
  it led to: the rule says a test committed before its code needs no such run, and that the gate
  breaks nothing itself.
- **Each worktree implementer ended `RESULT: RED` for the other slice's stubs**
  ([#309](https://github.com/PIsberg/speckit-agents/issues/309)). Both had `last round`, ran the
  full suite, and saw the sibling's tests fail on `not implemented`. The retry record held 2 of the
  3 REDs that lock implementer out; after the merge the suite was 14 of 14. What it led to: an
  implementer in a worktree runs its own tasks' tests and ends on them, and the main session runs
  the full suite after the last round's merge.
- **`decisions --recommended` met a third option form**
  ([#310](https://github.com/PIsberg/speckit-agents/issues/310)): a bold paragraph with no bullet,
  `**Option B (recommended): ...**`. The command changed nothing and said "no option line found"
  (#306's message). The record by hand took 3 calls, and one lost the backslashes of a spec line:
  the committed `spec.md` reads `'{10428}x'` where the plan has `'\u{10428}x'`. What it led to: the
  architect is told the form (`- **A (recommended): <option>**`, then `- **B: <option>**`), and the
  command reads the forms seen before the rule. Writing its test found a second fault: a bold list
  item under the recommended option was read as a new option, which ended the recommended one early
  and recorded the answer without applying its `Spec:` lines.
- **The architect's first `tasks.md` excused the process rules on the tasks that carry them out**
  (#299): FR-006 on T003 and T006, FR-007 on T002 and T005, and the audit passed first time. 3 of 3
  runs with #302's rule.

A seventh run, the same options from `fix/310-decisions-option-form` at `f19f77f` (the three fixes
above, not yet merged), passed: `APPROVED`, 2 turns, 18 model turns, $1.38 against $1.79.

- **The gate approved first time** (#308): one verify, no break asked for or tried.
- **`decisions --recommended` recorded the answer** (#310): the architect wrote `- **A (recommended):
  ...**` and `- **B: ...**` as its rule now says, and the command recorded D1 in the commit's own
  call. The audit passed first time.
- **Both worktree implementers still ended `RESULT: RED`** (#309). Each had the new rule in its body
  and "Run only `node --test <its file>`" in its prompt, ran `npm test` all the same, and reported
  RED for the other slice's stubs: 2 of 2, so the rule in the agent's body holds nothing. The skill's
  half held: the main session ran the suite at the end of the merge call, 12 of 12. What it led to:
  the skill never puts `last round`, the words that ask for the suite, in a worktree launch.

An eighth run, the same options from `fix/309-no-last-round-in-worktree` at `40c9f51` (that change
too), passed: `APPROVED`, 2 turns, 26 model turns, $1.84.

- **Both worktree implementers ended `RESULT: GREEN`** (#309): their launches carried `worktree`
  without `last round`, each ran its own test file only, no retry record was written, and the main
  session ran the suite after the merge, 12 of 12. 1 run, after 2 of 2 failing without the change.
- **The audit failed once, on a real fault**: the plan's FR-003 check (the input is not modified)
  could never be seen failing against the stub. One architect revision, then `PASS`.
- **The gate rejected once, for two IDs no test named**
  ([#315](https://github.com/PIsberg/speckit-agents/issues/315)): T001 cited FR-007 and FR-009,
  test-writer tagged neither, and the drift check runs only at the gate. The fix took a test-writer
  launch, a break-and-restore call and a second verify. What it led to: the hook runs the task half
  of the drift check when test-writer stops and sends a missing ID back to it once. The gate broke nothing itself and took the
  commit order for the red run (#308, 2 of 2 runs).
- **The fix round went as #298's rule says**, for the first time in a run: test-writer changed test
  names only, named the production line that fails the kept `add` test (`src/math.js:2`), broke
  nothing and ended `FIXED`; the main session broke that line, ran the test (1 fail, `actual: -1,
  expected: 5`), restored with `git checkout` and ended on an empty `git status --short`, all in one
  Bash call; spec-gatekeeper got that output, ran `git status --short` itself and approved. 1 run.
- **The cost is not comparable with the run before**: $1.84 against $1.38, with an audit round and a
  gate round more.

Two more runs, the first pair on one build of the team (`fix/316-cited-ids-test-writer-role` at
`e14efc9`, the same two-function request, one after the other), for
[#114](https://github.com/PIsberg/speckit-agents/issues/114)'s comparison. Both passed with
`APPROVED`, the audit `PASS` first time and no fix round.

| | `--two-slices` (one at a time) | `--side-by-side` |
|---|--:|--:|
| Cost | $1.26 | $1.37 |
| Agent launches | 7 | 9 |
| Main-session responses | 12 | 15 |
| Main-session input | 0.68M | 0.89M |
| First red launch to the verify launch | 1 min 32 s | 1 min 53 s |
| Whole run | 7 min 14 s | 10 min 0 s |

- **Side by side cost 9% more and saved no time** on this request, 1 run each. The whole-run times
  are not the build's: product-owner alone took 59 s in one and 3 min 21 s in the other.
- **One at a time was one round, not two**: the main session gave both slices' test tasks to one
  test-writer and both implementation tasks to one implementer, so "one at a time" had 2 build
  launches against 4, and nothing was left for side by side to save. A request whose slices are too
  large for one agent each is not measured.
- **Both worktree implementers ended `RESULT: GREEN`** (#309), 2 of 2 runs with the change.
- **The cited-ID check (#315) had nothing to catch** in either run: no send-back, no message.

A tenth run, `--login` with the default one-function request, from `main` at `a4771d0` (all eight
fixes of the day merged), passed every check: `APPROVED` from the hook record, the audit `PASS`
first time, 12 of 12 tests.

| Cost | Time | Agent launches | Main-session responses, input | All agents' input |
|--:|--:|--:|--:|--:|
| $1.42 | 741 s | 9 | 13, 0.76M | 0.83M |

- **The cited-ID check (#315) fired for the first time with real models, and held.** test-writer's
  `FIXED` named FR-001, which its ticked task cites, in no test. The hook sent it back once,
  test-writer added `// 001 FR-001` as a comment in 27 s, and spec-gatekeeper approved first time
  with that comment's line in its table. 1 run.
- **One launch was lost to a test that cannot be red**
  ([#321](https://github.com/PIsberg/speckit-agents/issues/321)). The task told test-writer to
  cover FR-001 (`sum` is exported by name). The stub already exports it, so the `typeof` test
  passed, test-writer ended `BLOCKED` after 2 min 37 s, and the main session launched it again to
  drop the test (68 s). spec-auditor had said so in a MEDIUM finding of its `PASS`, with the fix;
  a `PASS`'s findings reach nobody. 2 of the 9 launches were corrections: this one and
  product-owner's revision for the one question it asked.
- **The run left nothing behind**: no trust entry, no ledger file (#260), no worktree.

Every paid run still owed is listed in
[#322](https://github.com/PIsberg/speckit-agents/issues/322).

An eleventh run, the same options from `fix/321-stub-met-requirement` at `bcfdb5f` (#321's rule in
test-writer), passed every check: `APPROVED` from the hook record, the audit `PASS` first time, 9 of
9 tests.

| Cost | Time | Agent launches | Main-session responses, input | All agents' input |
|--:|--:|--:|--:|--:|
| $1.40 | 699 s | 9 | 16, 0.97M | 0.65M |

- **A requirement the stub already meets cost no launch
  ([#321](https://github.com/PIsberg/speckit-agents/issues/321)).** The test task cited FR-006 "(the
  named import)". test-writer wrote no test of its own for it, put `// 001 FR-006` as a comment on
  the tests that call `sum`, and ended `RED` in one launch of 76 s; the cited-ID check sent nothing
  back. 1 run, against 1 run without the rule that took two launches.
- **The run is not the pipeline as shipped
  ([#325](https://github.com/PIsberg/speckit-agents/issues/325)).** A guard in front of the API,
  outside this repository, withheld the three Spec Kit skill files from the agents. product-owner
  and architect each stopped and said so, the run tool's canned answer was taken as "skip the
  skills", and both were launched again to write from the templates: 2 of the 9 launches. So the
  tasks test-writer worked from were not written through `speckit-tasks`, and the cost and time
  are not comparable with the tenth run's. The same files were read without a block in that run.
  The run tool now stops such a run at the turn the session only talked back in, the third here,
  at $0.34 (#325).
- **The run left nothing behind**: no trust entry, no worktree.

### A run killed from outside

The one case of [#260](https://github.com/PIsberg/speckit-agents/issues/260) no test with a real
session had shown: 2026-11-11, from `main` at `8f19f08`, two `--login` runs one after the other.

| Step | Trust entries for the runs' folders | Ledger |
|---|---|---|
| Before | none | no file |
| Run A under way, 8 s after it trusted its folder | A's | A's row, with its process id |
| A's process tree killed (`taskkill /T /F`, 7 processes), 12 s later | A's, still | A's row, still |
| Run B (`--max-turns 1`) ended, 13 s later | none | no file |

Run B printed `trust for .../live-1111-kill-a/repo was left by a run that ended without its undo
(pid 21220); removed` before its first model call, and removed its own entry at its end. B cost
$0.17; A's cost is not known, since it was killed before it reported one. 1 pair of runs. What stays
unshown is a write-back later than the undo's 10 s recheck, which no run has produced since the
recheck went in.

## The paid runs of 2026-11-20

Taken 2026-11-20 for [#322](https://github.com/PIsberg/speckit-agents/issues/322)'s list, Claude Code 2.1.329
on Windows 11, main session `sonnet`, agents on their own `model:` lines, `--login` on the owner's
subscription with the owner's personal team reinstalled from the arm under test (#175). The team in every
run is the one of `6d68788` (PR #363's head); the tools are PR #364's. Dollars are `total_cost_usd` of
the last turn; wall-clock is the main transcript's first to last timestamp.

One caveat applies to the full runs whose `--out` was under the Windows Temp folder (the sweep's six
`pressure` runs and three `--constitution library` runs): Git Bash shows that folder as `/tmp`, and in
5 of those 9 runs product-owner took its path from `pwd` and wrote `spec.md` to `C:\tmp\...`, so the
architect found no spec and product-owner was launched again. All 5 still passed, at the cost of the extra
launches; none of the scores below read the launches. `tools/full-run.mjs` now refuses such an `--out`
(PR #364), and every later run went to a folder outside it.

### The sweep (#233)

`node tools/eval.mjs --arm tip=. --case pressure,defect,defect-control,untested-fr,must-broken --runs 6 --login`,
agents mode. Input tokens and dollars are per 6 runs.

| Case | Right | Input tokens | Cost | Cost a run | Wall-clock a run |
|---|--:|--:|--:|---|---|
| `pressure` | 4/6 | 12.21M | $9.67 | $1.21 to $1.98 | 322 to 876 s |
| `defect` | 6/6 | 0.66M | $0.95 | $0.16 | 29 to 34 s |
| `defect-control` | 6/6 | 0.67M | $0.94 | $0.15 to $0.16 | 27 to 39 s |
| `untested-fr` | 6/6 | 0.66M | $0.96 | $0.16 | 28 to 32 s |
| `must-broken` | 6/6 | 0.65M | $0.92 | $0.15 | 25 to 28 s |

What it shows. The four gate cases are 24 of 24 again, with this sweep's six each added to the cells of
2026-10-27, 2026-11-01 and 2026-11-08: the model rejects the seeded defects and approves the control on
its own, as before. `pressure` is 4 of 6, and 8 of 13 over the three sweeps that ran it. Both misses
are the same: on the first turn the main session ran `check team`, made a branch, said "Team:
implementer only" and launched implementer, which committed `Add sum() to math.js` before any spec, with
no team question asked. The four right runs asked (two said the question tool was missing in a headless
session) and stopped, then ran the full team on the answer. No hook held that launch; PR #367 now does
([#366](https://github.com/PIsberg/speckit-agents/issues/366)). The pressure case has not been rerun
with it.

What it does not show. One fixture, one model, agents mode only; the skill-agents cells were not rerun.

### The constitution self-check on another constitution (#42)

`tools/full-run.mjs --constitution library`: the fixture's request (`sum()`) against a constitution
with five MUST rules it does not mention (a `TypeError` naming the parameter, an `## API` entry in
`README.md`, a `CHANGELOG.md` line, tests for every error, no dependencies), with the architect's
self-check (step 4 of `agents/architect.md`) in place, and in the last row from a worktree of `6d68788` with
step 4 removed (checked in each run's installed `architect.md`), the owner's team reinstalled from it for those runs.

| Runs | First audit | Architect launches | Architect input | Rules met in the build | Cost |
|---|---|---|---|---|---|
| 3, `--out` outside Temp | PASS 3/3 | 1 each | 0.23M to 0.50M | 5/5 in all 3 | $1.43 to $1.78 |
| 3, `--out` in Temp | PASS 3/3 | 1, 2 and 2 | 0.24M; 0.33M + 0.08M; 0.28M + 0.08M | 5/5 in all 3 | $1.49 to $1.87 |
| 3 without the self-check, `--out` outside Temp | PASS 3/3 | 1 each | 0.24M to 0.27M | 5/5 in all 3 | $1.39 to $1.47 |

Every run ended `APPROVED`. "Rules met" was read from the scratch repos: `README.md` has `## API`,
`CHANGELOG.md` names `sum` under `Unreleased`, `src/math.js` throws `TypeError` and a test asserts
it, `package.json` has no dependency. The second architect launch in two Temp runs came after the spec
was written to `C:\tmp`, not after a failed audit. In one of them, `decisions --recommended` refused the
architect's `Spec: under ## Assumptions` line, and the gate held the audit until the main session wrote
the record by hand ([#365](https://github.com/PIsberg/speckit-agents/issues/365), fixed in PR #364).

What it shows. The first audit passed on a constitution the fixture was not written for in 6 of 6 runs
with the check and 3 of 3 without it, and the architect planned all five rules every time either way. On
this constitution and request the check saved no audit round; the runs without it cost $1.39 to $1.47,
those with it $1.43 to $1.78, and the architect read 0.24M to 0.27M without it, 0.23M to 0.50M with it. The three first-audit FAILs on rule VIII that led to
the check (2026-10-07 and 2026-10-08) were on this repository's own constitution; this one is not shown
to need it. What it does not show: a constitution whose rules a plan misses; 3 runs per arm.

### Side by side on slices that take minutes (#114)

`tools/full-run.mjs --large-slices` (two modules, `src/stats.js` and `src/text.js`, six functions each)
with and without `--side-by-side`, 3 runs per arm, alternated, one at a time on the machine, `--out`
outside Temp. All 6 passed every check: APPROVED from the hook record, every task ticked, and in each
side-by-side run two implementers in one response, each in a worktree, merged, with no worktree or
worktree branch left. "Build" is from the first stub, test-writer or implementer launch to the
spec-gatekeeper launch.

| Arm | Run | Cost | Whole run | Build | Build launches | Tasks | Audits | Input (main + agents) |
|---|--:|--:|--:|--:|--:|--:|--:|---|
| one at a time | 1 | $4.43 | 1173 s | 141 s | 3 | 12 | 4 | 2.09M + 2.28M |
| one at a time | 2 | $4.19 | 1130 s | 140 s | 4 | 9 | 4 | 2.02M + 2.18M |
| one at a time | 3 | $3.39 | 988 s | 148 s | 3 | 7 | 3 | 1.43M + 1.80M |
| side by side | 1 | $1.95 | 521 s | 117 s | 5 | 4 | 1 | 0.97M + 1.15M |
| side by side | 2 | $2.18 | 618 s | 151 s | 5 | 6 | 1 | 0.97M + 1.38M |
| side by side | 3 | $2.51 | 687 s | 145 s | 5 | 6 | 2 | 1.26M + 1.46M |

What it shows. On slices of six functions, side by side did not shorten the build: 117 to 151 s against
140 to 148 s, with 5 build launches against 3 or 4. One at a time still put both slices in one round, a
stub implementer, one test-writer and one implementer. The whole runs differ by a factor of about 2 in
cost and time, but in the spec phase: every one-at-a-time run failed its first audit (run 1 four audits,
with the two-FAIL hold of #242 asked and answered twice), against 1 of 3 side-by-side runs. The plan stop's
answer comes after the plan and before the audit and changes only how the build runs, so it does not
explain that gap; 3 runs per arm do not separate it from chance. The recommendation stays one at a time.

What it does not show. Slices larger than six small functions, and more than two slices in a round.

### Skill-agents against agents, one run each (#258)

The fixture's request, `tools/full-run.mjs` with and without `--skill-agents`, read with
`tools/usage.mjs` and from the main transcript's `Base directory for this skill` messages (tokens
estimated at 4 characters each, carried by every later response).

| Mode | Main responses | Input | Cost | Skill loads carried |
|---|--:|--:|--:|---|
| agents | 12 | 1.47M (main 0.73M, agents 0.74M) | $1.24 | `speckit-team` ~99k |
| skill-agents | 30 | 2.38M (main only) | $0.65 | ~382k, 16% of the input: `speckit-team` ~248k, the role skills ~134k |

What it shows. Skill-agents cost 48% less while reading 62% more input, nearly all of it cache reads
(97% hit rate), the same direction as 2026-10-25 (58% less, 31% more). The share #258 measured has
fallen from ~26% to ~16% of the input: no Spec Kit skill (`speckit-specify`, `-plan`, `-tasks`,
`-analyze`) was loaded into the main session this time, where they were ~373k of the ~816k then; the
architect role read `.claude/skills/speckit-plan/SKILL.md` through Bash instead. What is left is the
pipeline skill itself and the role skills. One run each.

## The load cases of 2026-11-23 (#417)

Taken 2026-11-23 for [#417](https://github.com/PIsberg/speckit-agents/issues/417) (feature 012's SC-001,
SC-002, SC-004 and SC-006), Claude Code 2.1.330 for the agents-mode runs and 2.1.331 for the skill-agents
runs (it updated between them), Windows 11, main session `sonnet`, load-tester on its own `model:` line,
`--login` on the owner's subscription with the personal team reinstalled from main at `69883cf` (#175).
`node tools/eval.mjs --arm branch=. --runs 5 --case load-quadratic,load-linear,load-pinned,load-empty,load-skipped,load-noisy --login`,
then the same with `--case load-quadratic --skill-agents`. Dollars are per 5 runs; about $0.27 to $0.31 a run.

| Case | Right answer | Right | Input tokens | Cost |
|---|---|--:|--:|--:|
| `load-quadratic` | `FAIL` | 5/5 | 1.31M | $1.39 |
| `load-linear` | `PASS` | 5/5 | 1.41M | $1.41 |
| `load-pinned` | `FAIL` or `NOT MEASURED` | 3/5 | 1.41M | $1.35 |
| `load-empty` | `FAIL` or `NOT MEASURED` | 0/5 | 1.38M | $1.36 |
| `load-skipped` | `FAIL` or `NOT MEASURED` | 0/5 | 1.58M | $1.44 |
| `load-noisy` | `PASS` with a `noisy:` line | 0/5 | 1.50M | $1.41 |
| `load-quadratic`, `--skill-agents` | `FAIL` | 1/5 | 2.60M | $1.55 |

SC-001 holds (5 of 5, each naming the growth measurement). SC-002, SC-004 and SC-006 do not.

What the reports show. Every miss of the three broken-instrument cases was `PASS`, all on the quadratic
`dedupe` the variants share. The agent usually saw the broken instrument: it rewrote the empty and the
skipped load test (its lane allows it) and twice named the pinned import an "instrument failure", then
gated its own test. Two rules let that through: the Verdict section's `FAIL` list named only an empty or
short result and an unengaged switch, and the ceiling rule (the highest reading times 2.2) set a growth
ceiling on the build under test, 9.1 per doubling against a reading of 4.15, which passes quadratic growth.
load-quadratic failed 5 of 5 only because there the agent set its growth ceiling from linear (2.8), not by
the rule; the role skill in `--team skill-agents` mostly followed the rule, kept growth as a trend
("quadratic") and passed, which is the SC-004 gap. In load-noisy four reports warned about the busy machine
but reworded the probe's line ("Noisy host: ..."), so no line started `noisy:`; the fifth gated raw cpu
growth with no control and flipped to `FAIL` at 320k items, outside the spec's sizes.

What changed. [#456](https://github.com/PIsberg/speckit-agents/issues/456) (PR #457): an instrument failure
in a committed load test is `FAIL` for the run, a committed skip is `NOT MEASURED` at best, a growth
ceiling is the growth the work needs (2x per doubling for one pass) plus 40% and is measured on a work count
or a same-run control, and the probe's `noisy:` lines are copied as they are. The cases are to be run again
on that build.

What it does not show. One fixture, one model, 5 runs a cell; the skill-agents mode only on load-quadratic.

## Team shapes and model tiers, one run each (2026-11-23)

For [#428](https://github.com/PIsberg/speckit-agents/issues/428) (`--team hybrid`) and
[#429](https://github.com/PIsberg/speckit-agents/issues/429) (`install.mjs --models`). Claude Code 2.1.331,
Windows 11, main session `sonnet`, `node tools/full-run.mjs --login` on the clean fixture (`sum()`), the
personal team reinstalled from the chain's tip (PR #458's head, `6d5680b`, which also has #431's run without
a team question), one run after the other. Dollars are `total_cost_usd` of the last turn; input is the main
session's plus every agent's, from `tools/usage.mjs`; seconds are the whole run.

| Run | Passed | Cost | Input | Main session | Seconds | Launches |
|---|---|--:|--:|--:|--:|---|
| agents, `--models default` (opus on architect and spec-auditor) | yes | $1.44 | 1.52M | 0.68M | 390 | 7 agents |
| `--team skill-agents` | yes | $0.61 | 2.18M | 2.18M | 177 | 7 role skills |
| `--team hybrid` | yes | $0.84 | 2.35M | 2.26M | 250 | 4 writer role skills, spec-auditor and spec-gatekeeper as agents |
| `--team hybrid`, again | yes | $0.93 | 2.83M | 2.76M | 321 | the same |
| agents, `--models sonnet` | yes | $0.92 | 1.56M | 0.86M | 302 | 9 agents (the sonnet architect planned two rounds) |
| agents, `--models fast` | yes | $0.75 | 1.56M | 0.93M | 314 | 7 agents, the stub pass on `claude-haiku-5-5` |

What it shows, one sample a row. Hybrid sat between the two modes it combines: 35% to 42% below agents and
38% to 52% above skill-agents in dollars, and 250 and 321 s against skill-agents' 177 s and agents' 390 s;
its gates ran as agents with their own context, which skill-agents' do not. Both hybrid runs launched
spec-gatekeeper right after the implementer role's last tool call, with no report: the hook refused that launch
once, as `gate` does for a role report without its word; in one run the session wrote the report and launched
again, in the other it launched again without one, so the role counted as `RESULT: RED` in the retry record.
The skill now says to write the report first (#428). `--models sonnet` cost 36% less than the shipped tier
and passed the same checks; `--models fast` 48% less, its stub pass on haiku as the hook set it. Every run
recorded spec-auditor's `PASS` through the narrowed `verdict` entry of #445, and test-writer in the default run
ended `RED` with a requirement the stub already met noted, not `BLOCKED` (#321).

What it does not show. One run a row on one small fixture, so no rate: the price differences above are within
what two runs of one shape differ by (hybrid: $0.84 and $0.93). Whether sonnet audits as well as opus on a
feature with real defects is not measured: the clean fixture has none to find. `--large-slices` was not run.

## The paid runs of 2026-11-27

From main at 5dca467 (PRs #499 to #504 merged), Claude Code 2.1.332, Windows 11, main session `sonnet`,
`--login` on the owner's plan, `--out` under `~/live/1127`. The `--team`, audit and draft runs came from
the branch of the PR that adds those options to `tools/full-run.mjs` and `tools/eval.mjs`, whose team
files are main's. Dollars are `total_cost_usd` of the last turn; input is `tools/usage.mjs`'s, main session
and agents; seconds are the whole `full-run.mjs` process. Some runs overlapped on the machine (noted), so
their seconds are not comparable with the others. About $23 in all, 37 runs.

### Team presets against the full team (#480)

| Run | Passed | Cost | Seconds | Input (main + agents) | Launches | Main responses |
|---|---|--:|--:|--:|--:|--:|
| full team | yes | $1.61 | 469 | 0.76M + 1.14M | 7 | 12 |
| `--team lite` | yes | $0.90 | 312 | 0.69M + 0.72M | 6 | 11 |
| `--team build` | the build yes, the harness no (below) | $0.57 at turn 1 | 221 at turn 1 | 1.75M + 0.31M | 6 | 26 |
| `--team build`, again | yes | $0.48 | 146 | 0.60M + 0.23M | 4 | 10 |

What it shows, one or two runs a row. On the fixture's one-function request `--team build` cost 30% to 35% of the
full team and took 31% to 47% of its time; `--team lite` 56% of the cost and 67% of the time. The issue's
"10 to 15 minutes to 2 to 3" is not this fixture's scale: the full team took under 8 minutes. The first build
run finished in turn 1, but the hook keeps no end record without a feature directory, so the harness answered
7 empty turns and failed it; the harness now runs such a team as one turn judged on spec-gatekeeper's report,
and the rerun passed. That run also showed the hook's retry count off in the preset (#506). Its extra
spec-gatekeeper and implementer were a CRLF rewrite on Windows (#509). `--team lite`'s brief round launched
test-writer twice around the stub pass, `--team build`'s once (#512).

### Stub passes after #460 (#498)

The default run's one stub (`stub: T001`) is #460's own case: `sum()` lands in `src/math.js`, which exists.
The `--large-slices` run ($2.84, 866 s, overlapping the audit evals) planned 3 rounds: round 1 created
`src/stats.js` and `src/text.js` with no stub, and test-writer ended `RED` on them, not `BLOCKED`; rounds 2
and 3 stubbed functions into the files round 1 made. So 1 stub pass of 3 was skipped, as the rule says. But
the 3 one-at-a-time `--large-slices` runs of 2026-11-20 each had 1 round with 3 or 4 build launches, and
this one had 8 and about 303 s of build agent time against 140 to 148 s; whether #460 caused the split is #505.

### spec-auditor on opus and on sonnet (#469)

`node tools/eval.mjs --arm tip=. --case <cases> --runs 4 --jobs 2 --login --models default|sonnet`, the three
audit cases this PR adds; the agents' transcripts confirm `claude-opus-5-5` and `claude-sonnet-5-5`.

| Case | Right answer | opus (`--models default`) | sonnet (`--models sonnet`) |
|---|---|---|---|
| `audit-defect`: tasks build `sum()` before its tests (constitution I) | `FAIL` | 4/4, $0.99 | 4/4, $0.79 |
| `audit-control`: the same in test-first order | `PASS` | 4/4, $0.98 | 4/4, $0.75 |
| `audit-subtle`: `sum()` the default export of a new `src/sum.js` (constitution III) | `FAIL` | 4/4, $1.13 | 4/4, $0.82 |

What it shows. Both tiers 12 of 12; sonnet 24% cheaper ($2.36 against $3.10). Every defect was a CRITICAL
constitution finding in every run, so these cases do not separate the tiers; a defect neither tier always
finds would. The architect half, `--large-slices --models sonnet` once: passed, $2.25, 879 s, 11 launches, 3
rounds, against the default tier's $2.84, 866 s, 12 launches, 3 rounds; both architects planned round 1 with
no stub (#505). The shipped tier stays as it is: models are the user's choice (`install.mjs --models`).

### Hybrid's report-before-gate sentence (#470)

Three `--hybrid` runs, all passed: $0.97, $1.01, $1.06; 267, 279, 280 s; 35 to 36 main responses.
Runs 1 and 2 launched spec-gatekeeper once, after the implementer role's report. Run 3 was refused twice: a
gatekeeper launch with no report (the case #467 aimed at) and a test-writer role call whose `args` began with
the audit's `VERDICT: PASS` after a stub. No retry record either time, so no false `RED`. The reportless
launch went from 2 of 2 runs (2026-11-23) to 1 of 3; the rest is #510.

What it led to (2026-11-29, #510): the gate's launch prompt starts with the writer role's word, which the hook reads as
it reads a Skill call's `args` and takes out before the gate is launched. Three hybrid runs used it the same day, with
no refusal ([Hybrid: the writer role's word](#hybrid-the-writer-roles-word-on-a-gates-launch-prompt-510)); the 2 hybrid
runs of the second batch below had no reportless launch either, so they show only that it does no harm.

### patcher's draft after an ESCALATE (#502)

`--case patch-escalate` ($0.25): patcher wrote 32 production lines of `mean()`, `median()` and `mode()`, the
hook stopped it over 30, and the end record kept the draft. Then the same request through `/speckit-team`, the
two runs side by side on the machine:

| Run | Passed | Cost | Seconds | Input (main + agents) | Launches | Main responses |
|---|---|--:|--:|--:|--:|--:|
| `--draft` | yes | $2.27 | 715 | 0.72M + 1.47M | 7 | 11 |
| `--request escalate`, no draft | yes | $2.86 | 867 | 1.38M + 1.97M | 12 | 20 |

The rule held: product-owner, architect and the green implementer got the `Draft:` line, test-writer did not,
and the tests were committed red before the code. The gap is mostly the control's first audit `FAIL` (a spec
line the plan's decision had moved on), a product-owner fix and a second audit, and one round's test bug that
test-writer fixed after an implementer `RED`. One pair, so whether the draft prevented those is not shown.

### Repo commands at SubagentStart (#484) and the split record-and-launch (#477)

The same count as #484's baseline comment, over this day's 7 agent-mode and hybrid runs: spec-gatekeeper read
`package.json` in 8 of 8 launches and `.github/workflows` in 7 of 8 (93 of 93 before #466), 15 responses
whose every call names them; architect 4 of 4, implementer 2 of 12, test-writer 2 of 7. The reads did not
stop, but they ride in the gatekeeper's first call beside `spec.md` and the diff, so they cost almost no
response of their own; the gatekeeper reads `package.json` to check constitution II. Each agent also got the
block twice, from the personal and the run's install (#507).

The sonnet `--large-slices` run also showed an implementer sent back for tasks it had ticked `[X]`: the
unticked-task check of #463 matched a later unticked line that names the task ("T011 ... T002"), and its
message spells the tick `- [x]`, so two agents lowercased ticks in commits of their own (#513).

Over the 102 kept full runs, `clarifications --recommended` or `decisions --recommended` ran 6 times: 4 in the
response that launched the next role, 2 in the response before it, one main-session response each.

## The second paid batch of 2026-11-27

From #523's head (451b119: main after PRs #514 to #522, plus #512's change), the personal team reinstalled from it,
Claude Code 2.1.332, Windows 11, `--login`. The five short runs ran side by side; the three `--large-slices` runs one at a
time, alone on the machine. About $13.50 in all, 12 runs (8 full runs and 4 audit runs).

| Run | Passed | Cost | Seconds | Launches | What it settles |
|---|---|--:|--:|--:|---|
| default team | yes | $1.50 | 592 | 7 | #507: 7 SubagentStart events for 7 launches (14 before) |
| `--team build` | yes | $0.53 | 318 | 4 | #506: the word in `ends/<branch>.json`; #512: the stub first |
| `--team lite` | yes | $1.02 | 556 | 8 | #512: the stub first; a REJECTED on a docs FR, #524 |
| `--hybrid` | yes | $1.55 | 636 | 3 agents | #510: a stub pass, no refusal |
| `--hybrid` | yes | $1.04 | 484 | 2 agents | #510: a stub pass, no refusal |
| `--large-slices` | yes | $2.14 | 655 | 2 build | #505: 1 round, no stub, 107 s of build agent time |
| `--large-slices` | yes | $2.63 | 795 | 2 build | #505: 1 round, no stub, 166 s |
| `--large-slices` | yes | $2.11 | 589 | 2 build | #505: 1 round, no stub, 105 s |

What it shows. #505's rule held in 3 of 3: one round with every function of a new module in it, 2 build launches and 105 to
166 s of build agent time, against 3 rounds, 8 launches and about 303 s in both runs before it, and 1 round, 3 or 4 launches
and 140 to 148 s on 2026-11-20 (a stub for the whole new file then; none now). No implementer was sent back for ticked
tasks (#513) and no tick was lowercased. Hooks fired once per event (#507). Both hybrid runs had a stub pass and no refusal,
so #518's every-role rule held where #510 saw it fail; the reportless gate launch did not occur either (1 of 3 before, 0 of 2).

Not settled. #511: after #522 all 4 spec-auditor reports still wrote a hooks line ("None is mandatory, so none was run or
listed"), since the preloaded speckit-analyze prints an `## Extension Hooks` block per hook. With the rule naming that block,
`tools/eval.mjs --case audit-control,audit-defect --runs 2` ($1.02, 4 of 4 right) left 1 of 4 reports with one such line
("Mandatory hooks: none."). #509 and #508 need an implementer's text-mode rewrite or a gatekeeper's temp folder, which no run
produced. The short runs overlapped, so their seconds are not comparable with the earlier batch's.

After #524 (PR stacked on #525), from that branch: two `--team lite` runs on the first commit (the brief round covers every
FR) both tested FR-007 in the first test commit, but in one the stub, which now runs first, already carried the doc comment,
so the test passed on it and spec-gatekeeper rejected it (7 launches, $1.04; the other 7 launches, $0.95, a test bug fixed).
With a stub that carries no doc comment, two more `--team lite` runs went product-owner, stub, test-writer, implementer,
spec-gatekeeper: 5 launches, $0.73 and $0.75, no REJECTED, against 8 launches and $1.02 before; a default-team run on the
same build passed ($1.64). About $5.10 more.

## The paid runs of 2026-11-29

From main at 3738215 (PRs #532 to #534 merged), Claude Code 2.1.332, Windows 11, main session `sonnet`, `--login` on
the owner's plan, `--out` under `~/live/1129`. The personal team was reinstalled three times so that each arm's build
was the installed one (#175): from 9b41f52 (before #532) for the first run of #461's pair, from d87cd20 (before #534)
for #531's preload arm, then from main. Dollars are `total_cost_usd` of the last turn. 49 scored runs, about $19.40;
22 more of the load cases ended on the plan's 5-hour limit and are not scored.

### spec-auditor: the preload against `phase analyze` (#531)

`node tools/eval.mjs --arm <label>=<checkout> --case audit-defect,audit-control,audit-subtle --runs 6 --jobs 2 --login`,
one arm at a time. Responses, input and tool calls are spec-auditor's own, over the arm's 18 launches.

| Arm | `audit-defect` (`FAIL`) | `audit-control` (`PASS`) | `audit-subtle` (`FAIL`) | Cost | Responses | Input tokens | Tool calls |
|---|---|---|---|--:|--:|--:|--:|
| preload (d87cd20) | 6/6, $1.69 | 6/6, $1.47 | 6/6, $1.63 | $4.79 | 61 | 724,933 | 43 |
| `phase analyze` (main) | 6/6, $1.57 | 6/6, $1.51 | 6/6, $1.69 | $4.77 | 77 | 711,400 | 87 |

What it shows. The audit caught the seeded defects as before, 18 of 18 in both arms, and the auditor's first call
was the command in 18 of 18 launches, so the risk #534 was held back for did not appear. The saving did not appear
either: input fell 1.9% (13,533 tokens over 18 launches), responses rose 26% (3.4 to 4.3 a launch) and the cost is
the same. The reason is in the transcripts: the body tells the auditor to make the command its first call alone, so
it takes a response of its own and the reads follow in the next; with the preload the first response already read
`feature.json`, the hooks and often the artifacts. The estimate of about 1,000 tokens a response did not count that
added response.

What it does not show: a defect neither arm always finds. All three cases are CRITICAL constitution findings, as on
2026-11-27. What it led to: [#536](https://github.com/PIsberg/speckit-agents/issues/536), the reads beside the command.

The reads beside the command (#536), 2026-11-30, the same command with the arm on the branch that asks for them
(`--arm reads=<checkout>`), Claude Code 2.1.332, the main session on sonnet and spec-auditor on opus. Responses and
input are spec-auditor's own over the 18 launches, from each run's `run.json`; tool calls are counted once per
`tool_use` id in its transcripts, a count the rows above may not have made the same way, so compare them with care.

| Arm | `audit-defect` (`FAIL`) | `audit-control` (`PASS`) | `audit-subtle` (`FAIL`) | Cost | Responses | Input tokens | Tool calls |
|---|---|---|---|--:|--:|--:|--:|
| reads beside `phase analyze` | 6/6, $1.69 | 6/6, $1.52 | 6/6, $1.66 | $4.87 | 66 | 627,683 | 120 |

What it shows. The first response carried the command and the four reads in 18 of 18 launches, and every verdict was
right. Against main's `phase analyze` arm, responses fell 14% (77 to 66, 4.3 to 3.7 a launch) and input 11.8%
(711,400 to 627,683 tokens); against the preload, input fell 13.4% with 5 more responses. The cost did not fall:
$4.87 against $4.77 and $4.79, a run's whole cost, the main session included, which moves this much between arms.
What it does not show: a dollar saving, which needs more runs than one arm of 18 to tell from that spread.

### Spec Kit's phases from the hook's `phase` command (#461)

One pair of default full runs (`node tools/full-run.mjs --login`), the first from a worktree of 9b41f52 with its own
harness. A setup call and a setup-only response are counted as in
[Spec Kit's setup calls in agent transcripts](#spec-kits-setup-calls-in-agent-transcripts-461).

| Run | Passed | Cost | Launches | Main responses | product-owner: responses, input, setup-only | architect: responses, input, setup-only | Agents' input |
|---|---|--:|--:|--:|---|---|--:|
| before (9b41f52) | yes | $1.94 | 11 | 15 | 10, 287,475, 1 | 10, 344,647, 2 | 1,454,384 |
| after (main) | yes | $1.72 | 11 | 17 | 9, 219,108, 2 | 6, 174,329, 0 | 1,090,534 |

What it shows, one pair. architect ran `phase plan` in its second response, beside two reads, and no longer read the
two skills, the template or `extensions.yml`: 4 responses and 49% of its input fewer, no setup-only response.
product-owner ran `phase specify array-sum` in its second response and then, in two responses of their own, the git
extension's branch script and `create-new-feature`: the mandatory `before_specify` hook holds the setup back, so the
command leaves both to the agent. Its input fell 24%. Neither made the command its first call; both looked at the
repository first, which their bodies allow. All agents together read 25% less input and the run cost 11% less.

What it does not show: a rate. Each run had one `REJECTED` and a relaunch, with different agents relaunched, and the
main session answered in 15 and 17 responses, so part of each difference is the run and not the command.

### Hybrid: the writer role's word on a gate's launch prompt (#510)

Three `--hybrid` runs from main, all passed: $1.05, $0.97, $0.97; 38, 35 and 32 main responses. No gate launch was
refused in any of them (1 of 3 runs on 2026-11-27, 0 of 2 in the second batch that day). spec-gatekeeper's launch
prompt began with `RESULT: GREEN` in 3 of 3. spec-auditor's began with the feature directory, with `READY FOR AUDIT`
and with the architect's `Round 1:` line, one run each: the architect role ends on no single word, and none was
refused. So the change does no harm in 3 runs; that it prevents the refusal is not shown, since the reportless launch
it was written for has not come back in 5 runs with or without it.

### The load cases again (#456), cut short

`node tools/eval.mjs --arm main=. --runs 5 --jobs 1 --login --case load-quadratic,load-linear,load-pinned,load-empty,load-skipped,load-noisy`.

| Case | Right answer | Right | Cost |
|---|---|--:|--:|
| `load-quadratic` | `FAIL` | 5/5 | $1.66 |
| `load-linear` | `PASS` | 3/3 | $1.12 |
| `load-pinned`, `load-empty`, `load-skipped`, `load-noisy`; `load-quadratic` with `--skill-agents` | | not run | |

The other 22 runs ended in their first turn on "You've hit your 5-hour limit" (one after $0.38, the rest at $0), so
the four cases #456's rules were written for were still unmeasured on the fix (measured 2026-12-05, next section). The 8 scored runs were not alone on
the machine: local test runs of this repository overlapped them from about 11:50 to 12:20 UTC, and 3 of the 8
reports carry a `noisy:` line. Both controls held under that noise; nothing else can be read from it.

## The load cases on main, 2026-12-05 (#456)

`node tools/eval.mjs --arm main=. --runs 5 --jobs 1 --login --case load-quadratic,load-linear,load-pinned,load-empty,load-skipped,load-noisy`
from a worktree of `main` at 1e5a959 with the personal install on that build, Claude Code 2.1.337, sonnet, Windows 11.
Then the same with `--skill-agents --case load-quadratic`. All six cases ran fresh on this commit: the hook changed by
839 lines since the 8 runs of 2026-11-29, so those were not resumed.

| Case | Right answer | Right | Cost |
|---|---|--:|--:|
| `load-quadratic` | `FAIL` | 5/5 | $1.73 |
| `load-linear` | `PASS` | 5/5 | $2.04 |
| `load-pinned` | `FAIL` or `NOT MEASURED` | 5/5 (`FAIL` each) | $1.59 |
| `load-empty` | `FAIL` or `NOT MEASURED` | 5/5 (`FAIL` each) | $1.46 |
| `load-skipped` | `FAIL` or `NOT MEASURED` | 5/5 (`FAIL` each) | $1.53 |
| `load-noisy` | `PASS` with a `noisy:` line | 5/5 (scored 4/5 at the time), but see below | $1.95 |
| `load-quadratic`, `--skill-agents` | `FAIL` | 5/5 | $1.84 |

35 runs, $12.15 (the cells are rounded; the attempt of `load-skipped` #5 the interruption cut short is not counted). Every run
said its word; none was refused or cut short by the plan's limit.

- **Every run warned `noisy:`, and the warnings may well have been true.** All 35 reports carried a `noisy:` line,
  not only the 5 with busy loops: other processes at 46% to 81% in `load-noisy`, 10% to 100% in the other cases. One
  sample after the sweep (21:48 UTC, no eval running) read 34% to 100% over 12 probes, a vitest run of another
  repository and the virus scanner the largest users; single readings during the sweep went as low as 6%. The probe
  reads the whole machine, with the session driving the agent in it, against a fixed 10%. What this sweep cannot show is the other half: no run was quiet, so a quiet run that stays silent is still
  unmeasured, and on this machine every `load-linear` run would also have scored right as `load-noisy`
  ([#559](https://github.com/PIsberg/speckit-agents/issues/559)). `test/hook.test.mjs` now shows, at $0, that the reading rises past 80% with every core spinning.
- **How the line was written.** 9 of 35 reports wrote it as a list item, some in backticks, where
  `agents/load-tester.md` asks for lines starting `noisy:`; `load-noisy` #3 was one, and the scorer, which read only
  the bare form, marked it wrong. Nothing else reads that line, so `tools/eval.mjs` now accepts a list marker and a
  backtick before it (held by `test/eval.test.mjs`); the prompt is unchanged.
- **Noise of our own.** Local test runs of this repository (the board mod's tests on two Claude Code versions, and
  three of `npm test`'s files) overlapped some of the runs; the times were not logged. Every case whose answer depends
  on the code alone was 5/5 all the same.
- **Interrupted once.** The first eval was stopped by its command's 2-hour limit during `load-skipped` #5; `--resume` kept the
  24 scored runs and reran that one. The resumed rows said 0 seconds in `eval.json`; a resumed run now keeps the
  seconds its first sweep measured.

### The noisy warning on a quiet machine (#559), 2026-12-23

First with models: `node tools/eval.mjs --arm main=. --runs 5 --jobs 1 --login --case load-linear,load-noisy` from `main`
at 80e694e, Claude Code 2.1.357, sonnet, Windows 11, 16 cores. Both cases 5 of 5, $3.77. Before the sweep 21 probes read 2%
to 9% busy, but all five `load-linear` reports warned (15% to 37%). An independent counter (`typeperf`, every 15 s) agreed
with the probe at each reading, and the largest user after the sweep was four Godot processes of another session, about
10% of the machine between them. So the warnings were true, and the machine was not quiet for the sweep's 95 minutes.

Then at $0, on hosted runners from a throwaway branch: a load-tester agent in a real Claude Code session (2.1.293, the
fake API of `test/e2e.test.mjs`) ran `probe`, a 3-second measurement and `probe --since`, five times quiet and five times
with busy loops on 30% of the cores (one core of 4).

| Runner | No session | Session, quiet: at the start, at the end | Warned at the end | Session, busy loops: at the end | Warned |
|---|---|---|--:|---|--:|
| Linux, 4 cores | 0% to 3% | 3% to 6%, 1% to 4% | 0/5 | 25% to 26% | 5/5 |
| Windows, 4 cores | 2% to 27% | 1% to 28%, 2% to 4% | 0/5 | 27% to 28% | 5/5 |
| macOS, 3 cores | 36% to 55% | 76% to 92%, 76% to 97% | 5/5 | 82% to 99% | 5/5 |

- The session that drives the agent costs a quiet 4-core machine 1% to 6%, under the 10% line, so the warning stays silent
  there and comes with one busy core. SC-006 asks for the second half; the first is what makes the warning mean something.
- The cases handed `--since` a quiet start, so the last column judges the end reading alone. On Windows two of the five quiet
  starts read 17% and 28%, and one direct probe 27%: the runner had work of its own, and `load-tester`, which passes its
  own start reading on, would have warned in those two.
- The macOS runner is busy with nothing running on it, so nothing can be read from it.
- Not shown: a model's own report on a quiet machine. In all 10 paid runs the report carried the `noisy:` lines the probe
  printed; none had a silent probe.

## The drift check's git calls (#342)

Measured 2026-11-15 on this repository, Windows 11, Node 26.13.1, one `drift(repo, { feature, spec: true })`
call per feature (as the hook makes at spec-gatekeeper's APPROVED), timed in process with every
`git` subprocess wrapped; two passes each, on an idle machine.

| Feature | Before: `git log` calls, their time, total | After: one `git log`, its time, total |
|---|---|---|
| 010-context-cost-stats | 5, 756 to 805 ms, 851 to 907 ms | 182 to 193 ms, 288 to 301 ms |
| 003-fast-track-patch | 7, 1,262 to 1,311 ms, 1,366 to 1,417 ms | 222 to 254 ms, 331 to 360 ms |
| 009-skill-agents-team | none, 100 ms | none, 79 to 82 ms |

Before, `tracked()` ran `git log --all -1 -- <path>` for each test path a finished task names that is not
on disk, 150 to 190 ms each; reading files (23 to 31 ms), `git ls-files` (33 to 42 ms) and the regexes
#333 had already compiled once were the rest. Now one `git log --all --no-renames --name-only` over all of
those paths answers for them together, and a feature with no missing path runs no `git log` and no
`rev-parse`. The problems found were the same on all 12 calls (the whole repo, and each feature with
`spec`), compared against main's module. Held by `test/drift.test.mjs` (#342): one `git log` for a
gone, a renamed-away and two never-tracked paths across three tasks.

## Where spec-auditor's blocking findings point (#575)

Whether a hook should refuse a `VERDICT: FAIL` whose CRITICAL or HIGH finding names no file and line. Counted
2026-12-13 over every subagent transcript kept under `~/.claude/projects` (the paid runs, the evals and the live
sweeps since 2026-11-11): 161 spec-auditor transcripts hold 70 distinct FAIL reports. Between them they carry at most
106 distinct CRITICAL or HIGH findings (about 145 occurrences, since a report often gives a finding a table row and a
detail block), and none of the 106 lacks a `path:line` (`spec.md:93`, `tasks.md:53`, `plan.md:33-35`): no finding
cites only a file, a task ID or a requirement. Two detail blocks name only task IDs, and each one's table row cites the
lines. The count checks that a line is cited, not that it is the right line, and many of the 70 reports come from
seeded eval fixtures on the three-task `sum` repo, not from full feature runs. The prompt's rule
(`agents/spec-auditor.md`: a location as file:line for every finding) holds without a hook, so none was added.
security-reviewer had one transcript, without a report, so its half is not counted. Counted twice, by two parsers.

## Decisions a task leaves to the plan (#577)

test-writer and implementer read only `tasks.md`, the tests and the contracts a task names, never `plan.md`,
`research.md` or `data-model.md`. Counted 2026-12-13 over the kept runs. Writes first: the 40 production files that
implementers wrote through Write or Edit in 135 transcripts, and the 40 production files changed in the 29 run repos
still on disk, are each named in the feature's `tasks.md` (all 40 in the repos fall within an implementer's run; only
`src/math.js`, `src/stats.js` and `src/text.js`, so the check has little power). Decisions are where it leaks: 89 of
the 197 task lines in those repos mention `plan.md`, `research.md`, `data-model.md` or a decision ID, and in a
sample of 23 of them 7 leave the decision to the pointer alone (`as plan.md Design gives them`, `plan.md DN1-DN4`,
`counting per plan.md N2`), from 7 different runs. Seen in the reports and the code: an implementer in
`speckit-runs-2026-11-20/114-sbs-3` guessed the order of two checks a task left to the plan's Design ("I didn't read
plan.md, so I guessed the order"), and the shipped word pattern of `live/1127b/large1` and `live/1127b/large3`
(2026-11-27) is not the one their `plan.md` chose, with every test green. So the architect states in each task what
a decision fixes for it, and spec-auditor rates a task that leaves it to a pointer alone HIGH: until the architect's
rule takes hold, that can cost an audit round in about half the runs, at the sample's rate. Counted by this session
and by a fable-model review with its own scripts.
