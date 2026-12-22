# Security review: two gates

[Architecture index](../architecture.md)

The `security-reviewer` agent is an opt-in reviewer (`/speckit-team --security` or `--team ...,security-reviewer`) executing in two inspection gates:

1. **Spec Review Phase (`phase: spec`)**:
   - Runs after the user's stop for the spec and its open questions (#427), so it reads `spec.md` with the answers in it (#625).
   - Inspects `spec.md`, `plan.md`, and constitution for threat models, trust boundaries, auth/access controls, and sensitive data exposure.
   - On `FAIL` (CRITICAL or HIGH findings), routes findings back to `product-owner` ; the stop repeats on the revision, then the review re-runs. After two FAILs the findings go to the user.
   - On `PASS`, advances to `architect`. The `gate` hook refuses the architect without that `PASS`, and again once `spec.md` has changed since.

2. **Result Review Phase (`phase: result`)**:
   - Runs after `spec-gatekeeper` verification (or after the final build round when `spec-gatekeeper` is absent), before handover.
   - Inspects the git diff (`git diff main...HEAD`), changed files, dependencies, and automated tests for OWASP vulnerabilities, secrets, and injection flaws.
   - On `FAIL` (CRITICAL or HIGH findings), routes findings to `implementer` or `test-writer` (or the user if absent). The fix changes code `spec-gatekeeper` approved, so `spec-gatekeeper` (when chosen) verifies again before the re-run. After two FAILs the findings go to the user.
   - Either phase's report must end in `VERDICT: PASS` or `VERDICT: FAIL`: an `ends` hook refuses it once otherwise.
   - On `PASS`, proceeds to PR handover.

```mermaid
flowchart TD
    PO["product-owner (blue)"] --> Stop1["Stop: User answers and approves spec"]
    Stop1 --> S1["security-reviewer: Phase Spec (magenta)"]
    S1 -- "FAIL (CRITICAL/HIGH)" --> PO
    S1 -- "PASS" --> Arch["architect (purple)"]
    Arch --> Audit["spec-auditor (yellow)"]
    Audit --> Build["test-writer (orange) & implementer (green)"]
    Build --> Gate["spec-gatekeeper (red)"]
    Gate --> S2["security-reviewer: Phase Result (magenta)"]
    S2 -- "FAIL (CRITICAL/HIGH)" --> Build
    S2 -- "PASS" --> Handover["Handover: PR & CI"]
```
