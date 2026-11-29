# Architecture

Overview of the Spec Kit agent team architecture, role execution lifecycle, and dual-phase review insertion.

![speckit-agents architecture](media/architecture.jpg)

## Pipeline and Roles

The pipeline coordinates autonomous subagents around GitHub Spec Kit. Each agent operates with defined scopes, models, and color-coded themes:

| Role | Color | Model | Phase / Scope |
|---|---|---|---|
| [`product-owner`](../agents/product-owner.md) | blue | sonnet | Spec phase (`spec.md`) |
| [`architect`](../agents/architect.md) | purple | opus | Plan & tasks phase (`plan.md`, `tasks.md`) |
| [`spec-auditor`](../agents/spec-auditor.md) | yellow | opus | Spec audit gate (against constitution) |
| [`test-writer`](../agents/test-writer.md) | orange | sonnet | TDD red phase (tests only) |
| [`implementer`](../agents/implementer.md) | green | sonnet | TDD green phase (production code) |
| [`spec-gatekeeper`](../agents/spec-gatekeeper.md) | red | sonnet | Final verification gate before PR |
| [`security-reviewer`](../agents/security-reviewer.md) | magenta | sonnet | Opt-in security review (spec & result phases) |
| [`patcher`](../agents/patcher.md) | cyan | sonnet | Fast track for small fixes (at most 30 lines) |

The Model column is the shipped tier; `node install.mjs --models default|sonnet|opus|fast` sets every agent's line,
and `fast` also has the `gate` hook put stub passes and `dictated:` revisions on haiku (#429).

### Inline mode: `--team skill-agents`

Typed as `/speckit-team --team skill-agents <request>`, the same seven roles run in the main session
as installed skills (`speckit-role-<role>`, generated from the agents) and no agent is launched. The
hook keeps a role record from the role's Skill call to the end of that turn (its Stop, or the next
`prompt_id`): `scope role` limits its writes,
`lane role` checks its changes, records spec-auditor's verdict and spec-gatekeeper's word, and sends
back once a Stop on a report the pipeline goes on from (`VERDICT: PASS`, `RESULT: STUB`, `RED`,
`RESULT: GREEN`, #261; a first `VERDICT: FAIL`, `REJECTED`, `FIXED`, a `RESULT: RED` under the limit,
#332), and the
Skill call passes the audit gate before test-writer, implementer and spec-gatekeeper, and the retry limit
before implementer (#341). Not enforced:
the report's last line, each role's own context and tool list. See the README's
"Running the roles as skills".

### Hybrid mode: `--team hybrid`

Typed as `/speckit-team --team hybrid <request>`, product-owner, architect, test-writer and
implementer run inline as role skills, under the same role record, `scope role` and `lane role` as in
skill-agents, while spec-auditor, spec-gatekeeper, security-reviewer and load-tester are launched as
agents with their own context, tool list and hooks (#428). The `gate` hook denies a gate's role skill
in this mode, keeps the team record at a gate's launch, and closes the acting writer role there with
its lane and report-word checks; the word may stand on the launch prompt's first line, which the hook
reads and takes out (#510). A writer launched as an agent ends the mode. See the README's
"Writers as skills, gates as agents".

## Hosts other than Claude Code

The pipeline above is Claude Code's. For another assistant the same hook script decides, behind one edge
([docs/hosts.md](hosts.md), feature 011):

- A hook command that starts with `--host <name>` makes the hook load `hooks/speckit-hosts.mjs`, which turns
  that assistant's payload into Claude Code's shape before any guardrail reads it, and the hook's answer into
  what that assistant reads. No guardrail branches on the host.
- Codex has no hooks of an agent's own, only one `hooks.json` for every session. Its five entries all run the
  `role` mode, which reads the acting role from the payload and runs the commands of that role's frontmatter,
  recorded at install in `speckit-roles.json`. A call with no role is the main session's and gets the
  settings gates.
- The skills and agent bodies have one source. For Codex the installer adds `--host codex` to every hook
  command in them, types the team's commands with `$`, and appends one `## On Codex` section.
- Codex runs no hook the user has not trusted and says nothing about it, so a run starts with `check`, which
  stops unless the team's hook saw that very call.

## Security Reviewer Dual-Gate Lifecycle

The `security-reviewer` agent is an opt-in reviewer (`/speckit-team --security` or `--team ...,security-reviewer`) executing in two inspection gates:

1. **Spec Review Phase (`phase: spec`)**:
   - Runs after `product-owner` reports `READY FOR PLAN`, before the user reviews `spec.md`.
   - Inspects `spec.md`, `plan.md`, and constitution for threat models, trust boundaries, auth/access controls, and sensitive data exposure.
   - On `FAIL` (CRITICAL or HIGH findings), routes findings back to `product-owner` (or the user if absent), then re-runs. After two FAILs the findings go to the user.
   - On `PASS`, advances to the user's stop for the spec and its open questions (#427).

2. **Result Review Phase (`phase: result`)**:
   - Runs after `spec-gatekeeper` verification (or after the final build round when `spec-gatekeeper` is absent), before handover.
   - Inspects the git diff (`git diff main...HEAD`), changed files, dependencies, and automated tests for OWASP vulnerabilities, secrets, and injection flaws.
   - On `FAIL` (CRITICAL or HIGH findings), routes findings to `implementer` or `test-writer` (or the user if absent). The fix changes code `spec-gatekeeper` approved, so `spec-gatekeeper` (when chosen) verifies again before the re-run. After two FAILs the findings go to the user.
   - Either phase's report must end in `VERDICT: PASS` or `VERDICT: FAIL`: an `ends` hook refuses it once otherwise.
   - On `PASS`, proceeds to PR handover.

```mermaid
flowchart TD
    PO["product-owner (blue)"] --> S1["security-reviewer: Phase Spec (magenta)"]
    S1 -- "FAIL (CRITICAL/HIGH)" --> PO
    S1 -- "PASS" --> Stop1["Stop: User reviews spec"]
    Stop1 --> Arch["architect (purple)"]
    Arch --> Audit["spec-auditor (yellow)"]
    Audit --> Build["test-writer (orange) & implementer (green)"]
    Build --> Gate["spec-gatekeeper (red)"]
    Gate --> S2["security-reviewer: Phase Result (magenta)"]
    S2 -- "FAIL (CRITICAL/HIGH)" --> Build
    S2 -- "PASS" --> Handover["Handover: PR & CI"]
```

## AI Architecture Diagram Prompt

Use this prompt to generate updated architectural diagrams:

```text
Software pipeline diagram showing Spec Kit agent team workflow with 7 roles:
1. Product Owner (blue): writes spec.md.
2. Security Reviewer Gate 1 (magenta): inspects spec.md for threat modeling, auth, and data exposure. Loops back on FAIL; advances to User Approval on PASS.
3. Architect (purple): writes plan.md and tasks.md.
4. Spec Auditor (yellow): verifies plan against constitution.
5. TDD Build Phase: Test Writer (orange, failing tests) & Implementer (green, code).
6. Spec Gatekeeper (red): acceptance verification.
7. Security Reviewer Gate 2 (magenta): inspects git diff and code for OWASP vulnerabilities and secrets. Loops to Implementer on FAIL; advances on PASS.
8. Handover: Git PR and CI checks.
Style: Clean architectural flowchart, colored nodes matching agent colors, directional arrows with loopbacks.
```
