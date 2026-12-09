# Security review: two gates

[Architecture index](../architecture.md)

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
