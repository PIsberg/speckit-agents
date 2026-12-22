# Diagram prompt

[Architecture index](../architecture.md)

The prompt that draws [`docs/media/architecture.jpg`](../media/architecture.jpg) again after the pipeline changes:

```text
Software pipeline diagram showing the Spec Kit agent team workflow:
1. Product Owner (blue): writes spec.md.
2. User Approval of spec.md, then Security Reviewer Gate 1 (magenta, opt-in): inspects the approved spec.md for threat modeling, auth, and data exposure. Loops back to Product Owner on FAIL; advances to Architect on PASS; a later change to spec.md is reviewed again.
3. Architect (purple): writes plan.md and tasks.md.
4. Spec Auditor (yellow): verifies plan against constitution.
5. TDD Build Phase: Test Writer (orange, failing tests) & Implementer (green, code).
6. Load Tester (pink, opt-in): measures the feature under load.
7. Spec Gatekeeper (red): acceptance verification.
8. Security Reviewer Gate 2 (magenta, opt-in): inspects git diff and code for OWASP vulnerabilities and secrets. Loops to Implementer on FAIL; advances on PASS.
9. Handover: Git PR and CI checks.
Style: Clean architectural flowchart, colored nodes matching agent colors, directional arrows with loopbacks.
```
