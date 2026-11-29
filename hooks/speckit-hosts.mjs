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
