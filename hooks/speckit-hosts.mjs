#!/usr/bin/env node
// speckit-agents: managed by install.mjs. Edit the source repo and reinstall, not this copy.
// The host edge of the Spec Kit agent team (feature 011). hooks/speckit-team.mjs decides on Claude Code's hook
// payloads; this module turns another assistant's payload into that shape and the hook's answer into what that
// assistant reads. The hook loads it only when its command starts with `--host <name>` for a host other than
// claude, so a Claude Code install neither has nor needs this file. What each host does, with its source:
// specs/011-codex-agy-hosts/research.md; both directions: specs/011-codex-agy-hosts/contracts/hosts.md section 3.

// explicitAllow: the host reads an empty answer as a refusal, so every path with no objection must say allow.
// rewrites: the host runs a command a PreToolUse answer rewrote; where it does not, such an answer is dropped.
export const HOSTS = {
  claude: { explicitAllow: false, rewrites: true },
  codex: { explicitAllow: false, rewrites: false },
  antigravity: { explicitAllow: true, rewrites: true },
};

// A host's payload in Claude Code's shape. Identity until each host's translation lands (011 T013, T030).
export function fromHost(host, raw) {
  return raw;
}

const joined = (...parts) => parts.filter((p) => typeof p === 'string' && p).join('\n');

// What the hook emits (`out`, or null when it has no objection), as the text the host reads on stdout.
// `event` is the event in Claude Code's name; undefined when the payload could not be read.
export function toHost(host, event, out) {
  if (host !== 'antigravity') {
    if (!out) return '';
    if (HOSTS[host]?.rewrites === false && out.hookSpecificOutput && 'updatedInput' in out.hookSpecificOutput) {
      const without = (o, key) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));
      const hso = without(out.hookSpecificOutput, 'updatedInput');
      const rest = without(out, 'hookSpecificOutput');
      const keep = Object.keys(hso).some((k) => k !== 'hookEventName') ? { ...rest, hookSpecificOutput: hso } : rest;
      return Object.keys(keep).length ? JSON.stringify(keep) : '';
    }
    return JSON.stringify(out);
  }
  const hso = out?.hookSpecificOutput;
  const say = out?.systemMessage;
  // An event that cannot be read may be a tool call, and a tool call with no explicit allow is refused.
  if (event === 'PreToolUse' || event === undefined || event === null) {
    if (hso?.permissionDecision === 'deny') return JSON.stringify({ decision: 'deny', reason: joined(hso.permissionDecisionReason, say) });
    const answer = { decision: 'allow' };
    if (hso?.updatedInput && typeof hso.updatedInput === 'object') answer.overwrite = hso.updatedInput;
    if (say) answer.reason = say;
    return JSON.stringify(answer);
  }
  if (event === 'Stop' || event === 'SubagentStop') {
    return JSON.stringify(out?.decision === 'block' ? { decision: 'continue', reason: joined(out.reason, say) } : {});
  }
  const steps = [hso?.additionalContext, say].filter((t) => typeof t === 'string' && t).map((t) => ({ systemMessage: { systemMessage: t } }));
  return JSON.stringify(steps.length ? { injectSteps: steps } : {});
}

// What holds where (011 FR-014, contracts/hosts.md section 5): one entry per row of README.md's guardrail table, in
// its order, `rule` being the row's first cell. A host's cell is held, with the test or live check behind it, or
// weaker or not held, with the reason. docs/hosts.md shows the table; test/hosts.test.mjs holds the three together.
const held = (evidence) => ({ status: 'held', evidence });
const B = { status: 'not held', reason: 'not built yet: pull request B of feature 011' };
const C = { status: 'not held', reason: 'not built yet: pull request C of feature 011' };
export const GUARDRAILS = [
  { rule: '`scope only <prefixes>`', claude: held('test/e2e.test.mjs: architect\'s and product-owner\'s scope hooks deny a Write outside their lanes'), codex: B, antigravity: C },
  { rule: '`scope tests`', claude: held('test/e2e.test.mjs: test-writer may not write production code, and its report must end in RED, BLOCKED or FIXED'), codex: B, antigravity: C },
  { rule: '`scope no-tests`', claude: held('test/e2e.test.mjs: implementer may not change tests, and its lane check catches a test written through Bash'), codex: B, antigravity: C },
  { rule: '`scope protected`', claude: held('test/hook.test.mjs: scope protected: Spec Kit, CI and agent-team paths are denied before the write (FR-007, FR-001, US3-1)'), codex: B, antigravity: C },
  { rule: '`patch`', claude: held('test/e2e.test.mjs: over budget, patcher\'s next tool call is denied and nothing is accepted (FR-007, US3-1)'), codex: B, antigravity: C },
  { rule: '`ends DONE FAILED ESCALATE`', claude: held('test/e2e.test.mjs: patcher\'s report must end in DONE, FAILED or ESCALATE (FR-002, US3-2)'), codex: B, antigravity: C },
  { rule: '`scope none`', claude: held('test/e2e.test.mjs: #209 #210: a Bash write outside the lane is denied before it runs, for a writing agent and a read-only one'), codex: B, antigravity: C },
  { rule: 'every `scope` rule', claude: held('test/hook.test.mjs: no agent may write the guardrail state under .git/'), codex: B, antigravity: C },
  { rule: '`scope role`', claude: held('test/e2e.test.mjs: 009 T011 FR-008 US3-6 contract 5 and 8: a role skill\'s lane holds in the session, and a resumed prompt ends the role afterwards'), codex: B, antigravity: C },
  { rule: '`lane role`', claude: held('test/e2e.test.mjs: 009 T014 FR-008 US3-6 contract 6: a test written through Bash under the implementer skill blocks the Stop with the lane check'), codex: B, antigravity: C },
  { rule: '`gate`', claude: held('test/e2e.test.mjs: test-writer\'s gate denies its first tool call until spec-auditor has passed'), codex: B, antigravity: C },
  { rule: '`gate retries`', claude: held('test/e2e.test.mjs: implementer\'s RED is counted at its Stop, and the third in a row stops the next implementer'), codex: B, antigravity: C },
  { rule: '`result`', claude: held('test/e2e.test.mjs: reports through SubagentHandback: implementer\'s is counted, spec-gatekeeper\'s must end in its word'), codex: B, antigravity: C },
  { rule: '`gate`', claude: held('test/e2e.test.mjs: a typed /speckit-implement is stopped before any model call until spec-auditor has passed'), codex: B, antigravity: C },
  { rule: '`verdict`', claude: held('test/e2e.test.mjs: spec-auditor\'s Stop asks once for a missing VERDICT line, then records the verdict'), codex: B, antigravity: C },
  { rule: '`lane tests` / `lane no-tests`', claude: held('test/e2e.test.mjs: test-writer\'s Stop: the lane check catches production code written through Bash, and the report must end in RED, BLOCKED or FIXED'), codex: B, antigravity: C },
  { rule: '`lane only <prefixes>`', claude: held('test/e2e.test.mjs: product-owner\'s and architect\'s Stop: the lane check catches a file written through Bash (#88)'), codex: B, antigravity: C },
  { rule: '`lane none`', claude: held('test/e2e.test.mjs: #412: read-only agents\' Stop: lane none sends spec-auditor back for a node -e write and warns about spec-gatekeeper\'s'), codex: B, antigravity: C },
  { rule: '`start`', claude: held('test/e2e.test.mjs: a Project line in test-writer\'s launch puts the project block in its first model request (007 US1, FR-003)'), codex: B, antigravity: C },
  { rule: '`project <name> [--init]`', claude: held('test/hook.test.mjs: project: prints the block, instructions indented, knowledge files sorted with sizes, dotfiles left out (007 FR-003, FR-004)'), codex: B, antigravity: C },
  { rule: '`check`', claude: held('test/e2e.test.mjs: #230: a personal install shadows a project one of another build, and the skill\'s check stops the run'), codex: B, antigravity: C },
  { rule: '`decisions --recommended`', claude: held('test/hook.test.mjs: decisions --recommended records each answer, renames the section and applies the recommended Spec: lines'), codex: B, antigravity: C },
  { rule: '`clarifications --recommended`', claude: held('test/hook.test.mjs: #427: clarifications --recommended records each recommended answer under today\'s session and drops ## Open Questions'), codex: B, antigravity: C },
  { rule: '`phase specify [<short-name>]`, `phase plan`, `phase analyze`', claude: held('test/hook-phase.test.mjs: phase plan runs Spec Kit\'s two setup scripts and writes what they answered into the skills, in one call'), codex: B, antigravity: C },
  { rule: '`relay`', claude: held('test/e2e.test.mjs: #231: an out-of-lane file a subagent leaves behind is named in the main session\'s next request'), codex: B, antigravity: C },
  { rule: '`ends --record APPROVED REJECTED`', claude: held('test/e2e.test.mjs: spec-gatekeeper\'s report must end in APPROVED or REJECTED, and the word is recorded'), codex: B, antigravity: C },
  { rule: '`ends RED BLOCKED FIXED`', claude: held('test/e2e.test.mjs: test-writer may not write production code, and its report must end in RED, BLOCKED or FIXED'), codex: B, antigravity: C },
  { rule: '`gate scope load`', claude: held('test/e2e.test.mjs: 012 T006 FR-004: load-tester may write a load test but not production code'), codex: B, antigravity: C },
  { rule: '`lane load`', claude: held('test/e2e.test.mjs: #421: load-tester\'s Stop: lane load sends it back for a file written outside its lane through node -e'), codex: B, antigravity: C },
  { rule: '`ends PASS FAIL "NOT MEASURED"`', claude: held('test/e2e.test.mjs: 012 T006 FR-006: load-tester\'s report without a verdict line is sent back once, naming the three lines, and NOT MEASURED goes through'), codex: B, antigravity: C },
  { rule: '`probe [--since <busy>,<ms>]`', claude: held('test/hook.test.mjs: 012 T014 FR-013 SC-006 contract 6: probe prints one reading line and exits 0 in any directory'), codex: B, antigravity: C },
  { rule: '`ends "VERDICT: PASS" "VERDICT: FAIL"`', claude: held('test/e2e.test.mjs: security-reviewer\'s report must end in VERDICT: PASS or VERDICT: FAIL'), codex: B, antigravity: C },
];
// A Markdown table cell: a backslash first, so the escape of a pipe cannot itself be undone by one in the text.
const cellText = (c) => (c.status === 'held' ? `held: ${c.evidence}` : `${c.status}: ${c.reason}`).replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
export function renderGuardrails() {
  return ['| Guardrail | Claude Code | Codex | Antigravity |', '|---|---|---|---|',
    ...GUARDRAILS.map((g) => `| ${g.rule} | ${cellText(g.claude)} | ${cellText(g.codex)} | ${cellText(g.antigravity)} |`)].join('\n');
}
