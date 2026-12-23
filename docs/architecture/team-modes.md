# Team modes

[Architecture index](../architecture.md)

By default every role is an agent with its own context, tool list and hooks ([pipeline.md](pipeline.md)). Two typed
forms move roles into the main session.

## Inline mode: `--team skill-agents`

Typed as `/speckit-team --team skill-agents <request>`, the eight team roles (every one but patcher) run in the main session
as installed skills (`speckit-role-<role>`, generated from the agents) and no agent is launched. The
hook keeps a role record from the role's Skill call to the end of that turn (its Stop, or the next
`prompt_id`): `scope role` limits its writes,
`lane role` checks its changes, records spec-auditor's and security-reviewer's verdicts and spec-gatekeeper's word, and sends
back once a Stop on a report the pipeline goes on from (`VERDICT: PASS`, `RESULT: STUB`, `RED`,
`RESULT: GREEN`, #261; a first `VERDICT: FAIL`, `REJECTED`, `FIXED`, a `RESULT: RED` under the limit,
#332), and the
Skill call passes the audit gate before test-writer, implementer and spec-gatekeeper, and the retry limit
before implementer (#341). Not enforced:
the report's last line, each role's own context and tool list. See the README's
[Running the roles as skills](../../README.md#running-the-roles-as-skills---team-skill-agents).

## Hybrid mode: `--team hybrid`

Typed as `/speckit-team --team hybrid <request>`, product-owner, architect, test-writer and
implementer run inline as role skills, under the same role record, `scope role` and `lane role` as in
skill-agents, while spec-auditor, spec-gatekeeper, security-reviewer and load-tester are launched as
agents with their own context, tool list and hooks (#428). The `gate` hook denies a gate's role skill
in this mode, keeps the team record at a gate's launch, and closes the acting writer role there with
its lane and report-word checks; the word may stand on the launch prompt's first line, which the hook
reads and takes out (#510). A writer's agent launch is denied, as every role's is in skill-agents (#606). See the README's
[Writers as skills, gates as agents](../../README.md#writers-as-skills-gates-as-agents---team-hybrid).

## Modules in each mode

A module named with `--module` (feature 014) reaches a role by the same path as the project block
([Modules](../../README.md#modules)):

- **Agents** (the default, and the gates of `--team hybrid`): each launch prompt carries a `Module:` line, the hook
  records the names at the launch and gives each module's block at `SubagentStart` only to the roles its `roles:`
  line names. Held by the hook and by `test/e2e.test.mjs` (`014 T007`).
- **`--team skill-agents`, the writers of `--team hybrid`, `--team noagents`**: the roles run in the main session,
  which read every module's block from step 0's `check`. The skill tells the session to follow a module only while
  acting as a role it names (plan decision D1 A); no hook checks it.
