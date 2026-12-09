# Pipeline and roles

[Architecture index](../architecture.md)

The pipeline coordinates subagents around GitHub Spec Kit. Each role has its own write scope, model and color:

| Role | Color | Model | Phase / Scope |
|---|---|---|---|
| [`product-owner`](../../agents/product-owner.md) | blue | sonnet | Spec phase (`spec.md`) |
| [`architect`](../../agents/architect.md) | purple | opus | Plan and tasks phase (`plan.md`, `tasks.md`) |
| [`spec-auditor`](../../agents/spec-auditor.md) | yellow | opus | Spec audit gate (against the constitution) |
| [`test-writer`](../../agents/test-writer.md) | orange | sonnet | TDD red phase (tests only) |
| [`implementer`](../../agents/implementer.md) | green | sonnet | Stubs, then the TDD green phase (production code) |
| [`load-tester`](../../agents/load-tester.md) | pink | sonnet | Opt-in load measurement (`--load-test`), after the build is green, before spec-gatekeeper |
| [`spec-gatekeeper`](../../agents/spec-gatekeeper.md) | red | sonnet | Final verification gate before the pull request |
| [`security-reviewer`](../../agents/security-reviewer.md) | magenta | sonnet | Opt-in security review (`--security`), spec and result phases ([security-review.md](security-review.md)) |
| [`patcher`](../../agents/patcher.md) | cyan | sonnet | The fast track for small fixes (at most 30 production lines and 2 files), outside this pipeline |

The Model column is the shipped tier; `node install.mjs --models default|sonnet|opus|fast` sets every agent's line,
and `fast` also has the `gate` hook put stub passes and `dictated:` revisions on haiku (#429). `test/docs.test.mjs`
holds this table against each agent's `color:` and `model:` lines.

## Order

1. product-owner writes `spec.md`; the run stops once for you to answer its open questions and approve the spec.
2. architect writes `plan.md` and `tasks.md`; the run stops for you to approve the plan.
3. spec-auditor audits spec, plan, tasks and constitution. Nothing is built until its `VERDICT: PASS`.
4. One round at a time: implementer's stubs where a test cannot run without them, test-writer's failing tests
   (`RED`), implementer's code that turns them green (`RESULT: GREEN`).
5. load-tester, when asked; then spec-gatekeeper's `APPROVED` or `REJECTED`; then security-reviewer's result
   phase, when asked; then the pull request, which you merge.

Which rule holds each step, a hook or only the prompt: README, [Guardrails](../../README.md#guardrails). How the team is
chosen: [Choosing the team](../../README.md#choosing-the-team).
