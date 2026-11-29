# Hosts

Which assistants the team installs for, what holds on each, and what was measured about them.

Today the team installs for Claude Code only. Feature 011 adds Codex CLI and Antigravity CLI in three
pull requests ([the plan](../specs/011-codex-agy-hosts/plan.md)). This page arrives with the first, which
adds the host edge and changes nothing for Claude Code: every guardrail below is still "not built yet" on
the two new hosts, and `install.mjs` has no `--host` option yet.

## The host edge

[`hooks/speckit-team.mjs`](../hooks/speckit-team.mjs) decides on Claude Code's hook payloads and answers
in Claude Code's format. A hook command that starts with `--host <name>` names another assistant;
[`hooks/speckit-hosts.mjs`](../hooks/speckit-hosts.mjs) then translates the payload in and the answer
out, so no guardrail's logic differs by host. With no `--host`, or `--host claude`, that module is not
read: `test/hosts.test.mjs` runs every mode from a copy of `hooks/` without it and compares the answers
byte for byte.

| The hook's answer | Claude Code | Codex | Antigravity |
|---|---|---|---|
| no objection | no output | no output | `{"decision":"allow"}` for a tool call and for a payload whose event cannot be read, `{}` otherwise |
| a refused tool call | `permissionDecision: "deny"` with the reason | the same JSON | `{"decision":"deny","reason":...}` |
| a rewritten command (`updatedInput`) | as written | dropped: Codex ignores it | `{"decision":"allow","overwrite":{...}}` |
| a refused stop | `decision: "block"` with the reason | the same JSON | `{"decision":"continue","reason":...}` |
| context at a role's start | `additionalContext` | the same JSON | `injectSteps` with one system message |

A host name the hook does not know, or the module missing from beside the hook, gets one message and no
decision. The payload translation (`fromHost`) is the identity until each host's pull request.

## Guardrails by host

One row per row of [README.md's guardrail table](../README.md#guardrails), from `GUARDRAILS` in
`hooks/speckit-hosts.mjs`. A cell is `held` with the test behind it, or `weaker` or `not held` with the
reason. `test/hosts.test.mjs` fails when this table, the data, README's rows or a named test disagree.

| Guardrail | Claude Code | Codex | Antigravity |
|---|---|---|---|
| `scope only <prefixes>` | held: test/e2e.test.mjs: architect's and product-owner's scope hooks deny a Write outside their lanes | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `scope tests` | held: test/e2e.test.mjs: test-writer may not write production code, and its report must end in RED, BLOCKED or FIXED | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `scope no-tests` | held: test/e2e.test.mjs: implementer may not change tests, and its lane check catches a test written through Bash | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `scope protected` | held: test/hook.test.mjs: scope protected: Spec Kit, CI and agent-team paths are denied before the write (FR-007, FR-001, US3-1) | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `patch` | held: test/e2e.test.mjs: over budget, patcher's next tool call is denied and nothing is accepted (FR-007, US3-1) | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `ends DONE FAILED ESCALATE` | held: test/e2e.test.mjs: patcher's report must end in DONE, FAILED or ESCALATE (FR-002, US3-2) | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `scope none` | held: test/e2e.test.mjs: #209 #210: a Bash write outside the lane is denied before it runs, for a writing agent and a read-only one | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| every `scope` rule | held: test/hook.test.mjs: no agent may write the guardrail state under .git/ | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `scope role` | held: test/e2e.test.mjs: 009 T011 FR-008 US3-6 contract 5 and 8: a role skill's lane holds in the session, and a resumed prompt ends the role afterwards | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `lane role` | held: test/e2e.test.mjs: 009 T014 FR-008 US3-6 contract 6: a test written through Bash under the implementer skill blocks the Stop with the lane check | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `gate` | held: test/e2e.test.mjs: test-writer's gate denies its first tool call until spec-auditor has passed | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `gate retries` | held: test/e2e.test.mjs: implementer's RED is counted at its Stop, and the third in a row stops the next implementer | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `result` | held: test/e2e.test.mjs: reports through SubagentHandback: implementer's is counted, spec-gatekeeper's must end in its word | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `gate` | held: test/e2e.test.mjs: a typed /speckit-implement is stopped before any model call until spec-auditor has passed | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `verdict` | held: test/e2e.test.mjs: spec-auditor's Stop asks once for a missing VERDICT line, then records the verdict | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `lane tests` / `lane no-tests` | held: test/e2e.test.mjs: test-writer's Stop: the lane check catches production code written through Bash, and the report must end in RED, BLOCKED or FIXED | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `lane only <prefixes>` | held: test/e2e.test.mjs: product-owner's and architect's Stop: the lane check catches a file written through Bash (#88) | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `lane none` | held: test/e2e.test.mjs: #412: read-only agents' Stop: lane none sends spec-auditor back for a node -e write and warns about spec-gatekeeper's | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `start` | held: test/e2e.test.mjs: a Project line in test-writer's launch puts the project block in its first model request (007 US1, FR-003) | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `project <name> [--init]` | held: test/hook.test.mjs: project: prints the block, instructions indented, knowledge files sorted with sizes, dotfiles left out (007 FR-003, FR-004) | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `check` | held: test/e2e.test.mjs: #230: a personal install shadows a project one of another build, and the skill's check stops the run | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `decisions --recommended` | held: test/hook.test.mjs: decisions --recommended records each answer, renames the section and applies the recommended Spec: lines | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `clarifications --recommended` | held: test/hook.test.mjs: #427: clarifications --recommended records each recommended answer under today's session and drops ## Open Questions | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `phase specify [<short-name>]`, `phase plan`, `phase analyze` | held: test/hook-phase.test.mjs: phase plan runs Spec Kit's two setup scripts and writes what they answered into the skills, in one call | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `relay` | held: test/e2e.test.mjs: #231: an out-of-lane file a subagent leaves behind is named in the main session's next request | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `ends --record APPROVED REJECTED` | held: test/e2e.test.mjs: spec-gatekeeper's report must end in APPROVED or REJECTED, and the word is recorded | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `ends RED BLOCKED FIXED` | held: test/e2e.test.mjs: test-writer may not write production code, and its report must end in RED, BLOCKED or FIXED | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `gate scope load` | held: test/e2e.test.mjs: 012 T006 FR-004: load-tester may write a load test but not production code | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `lane load` | held: test/e2e.test.mjs: #421: load-tester's Stop: lane load sends it back for a file written outside its lane through node -e | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `ends PASS FAIL "NOT MEASURED"` | held: test/e2e.test.mjs: 012 T006 FR-006: load-tester's report without a verdict line is sent back once, naming the three lines, and NOT MEASURED goes through | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `probe [--since <busy>,<ms>]` | held: test/hook.test.mjs: 012 T014 FR-013 SC-006 contract 6: probe prints one reading line and exits 0 in any directory | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |
| `ends "VERDICT: PASS" "VERDICT: FAIL"` | held: test/e2e.test.mjs: security-reviewer's report must end in VERDICT: PASS or VERDICT: FAIL | not held: not built yet: pull request B of feature 011 | not held: not built yet: pull request C of feature 011 |

## Measured behaviour

What the edge relies on today. "Measured" was observed on the owner's machine on the date given; "read"
comes from the vendor's docs and was not reproduced. The full list, with what is still to measure, is in
[research.md](../specs/011-codex-agy-hosts/research.md).

| Host | Fact | Source | Held by |
|---|---|---|---|
| Codex CLI 0.166.0 | No output with exit 0 lets a tool call through, and a `permissionDecision: "deny"` answer stops it | measured 2026-11-03, fake API | test/hosts.test.mjs: 011 T003 FR-006: through the hook, --host codex answers as Claude Code does |
| Codex CLI 0.166.0 | A command rewritten by a hook answer is ignored: the original runs | measured 2026-11-03, fake API | test/hosts.test.mjs: 011 T003 FR-006: toHost gives Claude Code and Codex the hook's JSON, and Antigravity its own decisions |
| Antigravity CLI 1.4.12 | An empty answer refuses a tool call | measured 2026-11-03, 3 prompts | test/hosts.test.mjs: 011 T003 FR-013: through the hook, --host antigravity answers allow explicitly and refuses in its own form |
| Antigravity CLI 1.5.19 | A tool call is refused with `decision: "deny"`, a stop with `decision: "continue"`, and context is injected with `injectSteps` | read 2026-11-29, bundled docs | test/hosts.test.mjs: 011 T003 FR-006: toHost gives Claude Code and Codex the hook's JSON, and Antigravity its own decisions |
