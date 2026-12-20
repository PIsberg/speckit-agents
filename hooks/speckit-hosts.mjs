#!/usr/bin/env node
// speckit-agents: managed by install.mjs. Edit the source repo and reinstall, not this copy.
// The host edge of the Spec Kit agent team (feature 011). hooks/speckit-team.mjs decides on Claude Code's hook
// payloads; this module turns another assistant's payload into that shape and the hook's answer into what that
// assistant reads. The hook loads it only when its command starts with `--host <name>` for a host other than
// claude, so a Claude Code install neither has nor needs this file. What each host does, with its source:
// specs/011-codex-agy-hosts/research.md; both directions: specs/011-codex-agy-hosts/contracts/hosts.md section 3.

import path from 'node:path';

// explicitAllow: the host reads an empty answer as a refusal, so every path with no objection must say allow.
// rewrites: the host runs a command a PreToolUse answer rewrote; where it does not, such an answer is dropped.
// skillHooks: a skill may declare hooks of its own, which is where --team skill-agents and --team hybrid keep a
// role's rules; where it may not, the hook stops a request typed with either.
// specKit: the Spec Kit integration of the host and where it lays Spec Kit's own skills in a repository, which the
// hook's `phase` command reads (Codex: measured on Spec Kit 1.2.5, 2026-11-29). Absent: Claude Code's place only.
export const HOSTS = {
  claude: { explicitAllow: false, rewrites: true, skillHooks: true },
  codex: { explicitAllow: false, rewrites: false, skillHooks: false, specKit: { integration: 'codex', skills: '.agents/skills' } },
  antigravity: { explicitAllow: true, rewrites: true, skillHooks: false },
};

// The files a Codex patch names: every `*** Add File:`, `*** Update File:`, `*** Delete File:` and `*** Move to:`
// line. Lines are trimmed first, so a header Codex would accept with other spacing is not missed, and any other line
// that starts with `***` makes the whole patch unreadable: this must never read fewer files than Codex writes. Null
// for text that is no patch, names no file, or has such a line; the caller never reads null as nothing to check.
const PATCH_MARK = /^\*\*\* (?:Begin Patch|End Patch|End of File)$/;
const PATCH_FILE = /^\*\*\* (?:Add File|Update File|Delete File|Move to): (.+)$/;
export function patchPaths(patch) {
  if (typeof patch !== 'string') return null;
  const out = [];
  let begun = false;
  for (const whole of patch.split(/\r?\n/)) {
    const line = whole.trim();
    if (!line.startsWith('***')) continue;
    if (line === '*** Begin Patch') { begun = true; continue; }
    if (PATCH_MARK.test(line)) continue;
    const file = PATCH_FILE.exec(line)?.[1].trim();
    if (!file) return null;
    if (!out.includes(file)) out.push(file);
  }
  return begun && out.length ? out : null;
}
// The patch text of a shell command that is one apply_patch call (research.md R2c: Codex applies it and the hook
// sees a Bash command). Undefined for a command that names no patch command, which stays the shell judge's. Null
// for one that names it anywhere and is not provably one patch and nothing else: Codex applies a patch from more
// forms than this reads (after a cd, inside a shell wrapper), a shell could run the rest, and the shell judge does
// not know the command writes files. Read: a here-document with a quoted delimiter (its body is copied as written,
// with no expansion), whose delimiter is the command's last line and no line before it; or one single-quoted
// argument. Both under either name Codex accepts.
function shellPatch(command) {
  // The name is looked for with quotes and backslashes taken out, as the shell takes them out before it runs a word.
  // A name put together some other way (a variable, a substitution) is a program this cannot read, like a write
  // through an interpreter: the lane check at the role's stop reads what it wrote.
  if (typeof command !== 'string' || !/apply[_-]?patch/i.test(command.replace(/['"\\]/g, ''))) return undefined;
  const here = /^\s*apply_?patch\s*<<[ \t]*(['"])([A-Za-z_][A-Za-z0-9_]*)\1[ \t]*\r?\n([\s\S]*)$/.exec(command);
  if (here) {
    const lines = here[3].split(/\r?\n/);
    while (lines.length && lines.at(-1) === '') lines.pop();
    const body = lines.slice(0, -1);
    if (lines.at(-1) !== here[2] || body.includes(here[2])) return null;
    return body.join('\n');
  }
  const quoted = /^\s*apply_?patch\s+'([^']*)'\s*$/.exec(command);
  return quoted ? quoted[1] : null;
}
// The folder a call names for itself (`workdir`), which its relative paths start from. `dir` when it is a folder
// inside the session's; nothing when it is the session's own; `unreadable` when it is anywhere else, is not text, or
// is named twice. The session's folder stays the one the hook finds its repository from, whatever a call names: a
// role must not choose the repository it is judged in (a nested one has no audit record and no lane).
function folderOf(raw, ti) {
  if (!isObject(ti)) return {};
  const named = ['workdir', 'cwd', 'dir'].filter((k) => ti[k] !== undefined && ti[k] !== null && ti[k] !== '');
  if (!named.length) return {};
  const base = typeof raw.cwd === 'string' && raw.cwd ? path.resolve(raw.cwd) : null;
  if (named.length > 1 || typeof ti[named[0]] !== 'string' || !base) return { unreadable: true };
  const dir = path.resolve(base, ti[named[0]]);
  const rel = path.relative(base, dir);
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) return { unreadable: true };
  return rel === '' ? {} : { dir };
}
const isObject = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
// A patch as a write of the files it names. `host_unreadable` says what could not be read: the hook refuses that
// call for a team role and leaves it alone for anyone else.
const asPatch = (raw, text, what, dir) => {
  const paths = patchPaths(text);
  return paths ? { ...raw, tool_name: 'Edit', tool_input: { file_paths: dir ? paths.map((p) => path.resolve(dir, p)) : paths } } : { ...raw, tool_name: 'Edit', tool_input: {}, host_unreadable: what };
};
// The agent tools by the exact names Codex sends: bare, or with the namespace of its multi-agent tools in front.
const AGENT_TOOL_NAMES = ['spawn_agent', 'wait_agent', 'wait', 'send_input', 'send_message', 'close_agent', 'resume_agent', 'list_agents', 'interrupt_agent'];
export const isAgentTool = (name, only = AGENT_TOOL_NAMES) => typeof name === 'string' && only.includes(name.startsWith('multi_agent_v1') ? name.slice('multi_agent_v1'.length) : name);
function fromCodex(raw, platform) {
  const event = raw.hook_event_name;
  const name = raw.tool_name;
  const ti = raw.tool_input;
  if ((event === 'PreToolUse' || event === 'PostToolUse') && typeof name === 'string') {
    // A launch: the Agent call the gate reads its Team:, Unbuilt: and Project: lines from. Its return is not where
    // the agent's work comes back; the wait is, so the wait is the Agent call that `relay` answers.
    if (name === 'spawn_agent' && event === 'PreToolUse' && isObject(ti)) {
      return { ...raw, tool_name: 'Agent', tool_input: { ...ti, subagent_type: ti.agent_type, prompt: ti.message, description: ti.task_name } };
    }
    if (event === 'PostToolUse' && isAgentTool(name, ['wait', 'wait_agent'])) return { ...raw, tool_name: 'Agent' };
    if (name === 'apply_patch') {
      const folder = folderOf(raw, ti);
      if (folder.unreadable) return { ...raw, tool_name: 'Edit', tool_input: {}, host_unreadable: 'the folder an apply_patch call runs in (it is outside the session\'s)' };
      const text = typeof ti === 'string' ? ti : isObject(ti) ? [ti.input, ti.patch, ti.command, ti.cmd].find((v) => typeof v === 'string') : undefined;
      return asPatch(raw, text, 'the patch of an apply_patch call', folder.dir);
    }
    if (name === 'Bash' && isObject(ti)) {
      const folder = folderOf(raw, ti);
      if (folder.unreadable) return { ...raw, host_unreadable: 'the folder a shell command runs in (it is outside the session\'s)' };
      const text = shellPatch(ti.command ?? ti.cmd);
      if (text !== undefined) return asPatch(raw, text, 'a shell command that names apply_patch and is not one patch alone', folder.dir);
      // A patch's paths were resolved against the folder above. A shell command's cannot be: its relative paths are
      // the shell's to resolve, so it is read only when it runs from the session's folder.
      if (folder.dir) return { ...raw, host_unreadable: 'a shell command run from another folder than the session\'s (run it from the repository\'s folder)' };
      // #541: on Windows Codex runs a role's command as `pwsh.exe -Command '<command>'` (research.md R9), and its payload
      // does not name the shell (test/fixtures/hosts/codex/PreToolUse-Bash-sub.json), so the edge says so and scope
      // reads the command with PowerShell's words.
      if (platform === 'win32') return { ...raw, tool_shell: 'powershell' };
    }
  }
  // write_stdin continues a command the shell tool started. A poll (no text) belongs to that tool, for a role's tools
  // line. Text typed into the command is marked and not judged: what it does depends on the process reading it, so
  // the hook refuses it for a team role. Anything but a string in `chars`, or text in a field this does not know, is
  // unreadable, never a poll.
  if (event === 'PreToolUse' && name === 'write_stdin') {
    const KNOWN = ['session_id', 'chars', 'yield_time_ms', 'max_output_tokens'];
    const odd = !isObject(ti) || (ti.chars !== undefined && typeof ti.chars !== 'string')
      || Object.entries(ti).some(([k, v]) => !KNOWN.includes(k) && (typeof v === 'string' ? v !== '' : v !== null && typeof v === 'object'));
    if (odd) return { ...raw, tool_family: 'Bash', host_unreadable: 'the input of a write_stdin call' };
    return ti.chars ? { ...raw, tool_family: 'Bash', host_typed: true } : { ...raw, tool_family: 'Bash' };
  }
  // A command typed by the user in the main session. A role's first prompt is its launch message, never one.
  if (event === 'UserPromptSubmit' && !raw.agent_type && typeof raw.prompt === 'string') {
    const m = /^\s*[$/](speckit[-.](?:implement|team))(?=\s|$)[ \t]*([\s\S]*)$/.exec(raw.prompt);
    if (m) return { ...raw, hook_event_name: 'UserPromptExpansion', command_name: m[1], command_args: m[2].trim() };
  }
  return raw;
}

// A host's payload in Claude Code's shape. Antigravity's translation lands with its pull request (011 T030).
export function fromHost(host, raw, platform = process.platform) {
  return host === 'codex' && isObject(raw) ? fromCodex(raw, platform) : raw;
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
  // An event that cannot be read may be a tool call. Antigravity 1.4.12 refused one with no explicit allow; 1.6.1 does not.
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
// Codex (011, its second pull request). CODEX_ROLES is the case that runs every command of every role through
// `role` on a Codex payload; the others are the cases that exercise that one row.
const CODEX_ROLES = 'test/hosts.test.mjs: 011 T026 FR-011: on Codex each role\'s own commands decide as they do on Claude Code, for a patch, a shell write and a stop';
const CODEX_CLI = 'test/hosts.test.mjs: 011 T026: the hook\'s shell commands print the same with the host named';
const CODEX_SHELL = { status: 'weaker', reason: "held for a patch, for a shell write before it runs (PowerShell's on Windows too, #541) and at the role's stop; text typed into a running command is not read before it takes effect, for which Codex sends no hook" };
const CODEX_NO_SKILL_HOOKS = { status: 'not held', reason: "--team skill-agents and --team hybrid are not available on Codex: their rules are declared in a skill's hooks, which Codex does not have, so the hook stops a request typed with either" };
const C = { status: 'not held', reason: 'not built yet: pull request C of feature 011' };
export const GUARDRAILS = [
  { rule: '`scope only <prefixes>`', claude: held('test/e2e.test.mjs: architect\'s and product-owner\'s scope hooks deny a Write outside their lanes'), codex: CODEX_SHELL, antigravity: C },
  { rule: '`scope tests`', claude: held('test/e2e.test.mjs: test-writer may not write production code, and its report must end in RED, BLOCKED or FIXED'), codex: CODEX_SHELL, antigravity: C },
  { rule: '`scope no-tests`', claude: held('test/e2e.test.mjs: implementer may not change tests, and its lane check catches a test written through Bash'), codex: CODEX_SHELL, antigravity: C },
  { rule: '`scope protected`', claude: held('test/hook.test.mjs: scope protected: Spec Kit, CI and agent-team paths are denied before the write (FR-007, FR-001, US3-1)'), codex: CODEX_SHELL, antigravity: C },
  { rule: '`patch`', claude: held('test/e2e.test.mjs: over budget, patcher\'s next tool call is denied and nothing is accepted (FR-007, US3-1)'), codex: { status: 'weaker', reason: "the budget, the protected paths and the history commands hold; git's network transports stay on, since Codex ignores a command a hook rewrote; and a shell write is read as in the scope rows" }, antigravity: C },
  { rule: '`ends DONE FAILED ESCALATE`', claude: held('test/e2e.test.mjs: patcher\'s report must end in DONE, FAILED or ESCALATE (FR-002, US3-2)'), codex: held(CODEX_ROLES), antigravity: C },
  { rule: '`scope none`', claude: held('test/e2e.test.mjs: #209 #210: a Bash write outside the lane is denied before it runs, for a writing agent and a read-only one'), codex: CODEX_SHELL, antigravity: C },
  { rule: 'every `scope` rule', claude: held('test/hook.test.mjs: no agent may write the guardrail state under .git/'), codex: CODEX_SHELL, antigravity: C },
  { rule: '`scope role`', claude: held('test/e2e.test.mjs: 009 T011 FR-008 US3-6 contract 5 and 8: a role skill\'s lane holds in the session, and a resumed prompt ends the role afterwards'), codex: CODEX_NO_SKILL_HOOKS, antigravity: C },
  { rule: '`lane role`', claude: held('test/e2e.test.mjs: 009 T014 FR-008 US3-6 contract 6: a test written through Bash under the implementer skill blocks the Stop with the lane check'), codex: CODEX_NO_SKILL_HOOKS, antigravity: C },
  { rule: '`gate`', claude: held('test/e2e.test.mjs: test-writer\'s gate denies its first tool call until spec-auditor has passed'), codex: held('test/e2e-codex.test.mjs: 011 T022 US1-3: on Codex, every tool call of an implementer is refused until the audit has passed, and its report still comes back'), antigravity: C },
  { rule: '`gate retries`', claude: held('test/e2e.test.mjs: implementer\'s RED is counted at its Stop, and the third in a row stops the next implementer'), codex: held(CODEX_ROLES), antigravity: C },
  { rule: '`result`', claude: held('test/e2e.test.mjs: reports through SubagentHandback: implementer\'s is counted, spec-gatekeeper\'s must end in its word'), codex: held(CODEX_ROLES), antigravity: C },
  { rule: '`gate`', claude: held('test/e2e.test.mjs: a typed /speckit-implement is stopped before any model call until spec-auditor has passed'), codex: { status: 'weaker', reason: 'a typed $speckit-implement is refused before the audit passed, and a launch is recorded; a model that follows the implement skill by itself makes no call a hook sees on Codex' }, antigravity: C },
  { rule: '`verdict`', claude: held('test/e2e.test.mjs: spec-auditor\'s Stop asks once for a missing VERDICT line, then records the verdict'), codex: held('test/e2e-codex.test.mjs: 011 T022 US1-4: on Codex, spec-auditor\'s verdict is recorded at its stop, and a later change to the spec shuts the gate again'), antigravity: C },
  { rule: '`lane tests` / `lane no-tests`', claude: held('test/e2e.test.mjs: test-writer\'s Stop: the lane check catches production code written through Bash, and the report must end in RED, BLOCKED or FIXED'), codex: held('test/e2e-codex.test.mjs: 011 T022 FR-011: on Codex, a report without its last word is sent back once, and the lane check reads what the role wrote through the shell'), antigravity: C },
  { rule: '`lane only <prefixes>`', claude: held('test/e2e.test.mjs: product-owner\'s and architect\'s Stop: the lane check catches a file written through Bash (#88)'), codex: held(CODEX_ROLES), antigravity: C },
  { rule: '`lane none`', claude: held('test/e2e.test.mjs: #412: read-only agents\' Stop: lane none sends spec-auditor back for a node -e write and warns about spec-gatekeeper\'s'), codex: held(CODEX_ROLES), antigravity: C },
  { rule: '`start`', claude: held('test/e2e.test.mjs: a Project line in test-writer\'s launch puts the project block in its first model request (007 US1, FR-003)'), codex: held('test/e2e-codex.test.mjs: 011 T022 FR-026: on Codex, what the start hook hands a role is in the role\'s first request'), antigravity: C },
  { rule: '`project <name> [--init]`', claude: held('test/hook.test.mjs: project: prints the block, instructions indented, knowledge files sorted with sizes, dotfiles left out (007 FR-003, FR-004)'), codex: held(CODEX_CLI), antigravity: C },
  { rule: '`module [<name>]`', claude: held('test/modules.test.mjs: 014 FR-013 FR-002: module lists the repository\'s modules with their source, or none'), codex: held(CODEX_CLI), antigravity: C },
  { rule: '`check`', claude: held('test/e2e.test.mjs: #230: a personal install shadows a project one of another build, and the skill\'s check stops the run'), codex: held('test/install-hosts.test.mjs: 011 T018 FR-015 US2-1 SC-005: on Codex, check stops the run unless the team\'s hook saw the check\'s own call just now'), antigravity: C },
  { rule: '`decisions --recommended`', claude: held('test/hook.test.mjs: decisions --recommended records each answer, renames the section and applies the recommended Spec: lines'), codex: held(CODEX_CLI), antigravity: C },
  { rule: '`clarifications --recommended`', claude: held('test/hook.test.mjs: #427: clarifications --recommended records each recommended answer under today\'s session and drops ## Open Questions'), codex: held(CODEX_CLI), antigravity: C },
  { rule: '`phase specify [<short-name>]`, `phase plan`, `phase analyze`', claude: held('test/hook-phase.test.mjs: phase plan runs Spec Kit\'s two setup scripts and writes what they answered into the skills, in one call'), codex: held(CODEX_CLI), antigravity: C },
  { rule: '`relay`', claude: held('test/e2e.test.mjs: #231: an out-of-lane file a subagent leaves behind is named in the main session\'s next request'), codex: held('test/hosts.test.mjs: 011 T012: what the team\'s hooks said inside a role reaches the main session when its wait returns'), antigravity: C },
  { rule: '`ends --record APPROVED REJECTED`', claude: held('test/e2e.test.mjs: spec-gatekeeper\'s report must end in APPROVED or REJECTED, and the word is recorded'), codex: held(CODEX_ROLES), antigravity: C },
  { rule: '`ends RED BLOCKED FIXED`', claude: held('test/e2e.test.mjs: test-writer may not write production code, and its report must end in RED, BLOCKED or FIXED'), codex: held('test/e2e-codex.test.mjs: 011 T022 FR-011: on Codex, a report without its last word is sent back once, and the lane check reads what the role wrote through the shell'), antigravity: C },
  { rule: '`gate scope load`', claude: held('test/e2e.test.mjs: 012 T006 FR-004: load-tester may write a load test but not production code'), codex: CODEX_SHELL, antigravity: C },
  { rule: '`lane load`', claude: held('test/e2e.test.mjs: #421: load-tester\'s Stop: lane load sends it back for a file written outside its lane through node -e'), codex: held(CODEX_ROLES), antigravity: C },
  { rule: '`ends PASS FAIL "NOT MEASURED"`', claude: held('test/e2e.test.mjs: 012 T006 FR-006: load-tester\'s report without a verdict line is sent back once, naming the three lines, and NOT MEASURED goes through'), codex: held(CODEX_ROLES), antigravity: C },
  { rule: '`probe [--since <busy>,<ms>]`', claude: held('test/hook.test.mjs: 012 T014 FR-013 SC-006 contract 6: probe prints one reading line and exits 0 in any directory'), codex: held(CODEX_CLI), antigravity: C },
  { rule: '`ends "VERDICT: PASS" "VERDICT: FAIL"`', claude: held('test/e2e.test.mjs: security-reviewer\'s report must end in VERDICT: PASS or VERDICT: FAIL'), codex: held(CODEX_ROLES), antigravity: C },
];
// A Markdown table cell: a backslash first, so the escape of a pipe cannot itself be undone by one in the text.
const cellText = (c) => (c.status === 'held' ? `held: ${c.evidence}` : `${c.status}: ${c.reason}`).replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
export function renderGuardrails() {
  return ['| Guardrail | Claude Code | Codex | Antigravity |', '|---|---|---|---|',
    ...GUARDRAILS.map((g) => `| ${g.rule} | ${cellText(g.claude)} | ${cellText(g.codex)} | ${cellText(g.antigravity)} |`)].join('\n');
}
