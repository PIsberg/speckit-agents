#!/usr/bin/env node
// speckit-agents: managed by install.mjs. Edit the source repo and reinstall, not this copy.
// The host edge of the Spec Kit agent team (feature 011). hooks/speckit-team.mjs decides on Claude Code's hook
// payloads; this module turns another assistant's payload into that shape and the hook's answer into what that
// assistant reads. The hook loads it only when its command starts with `--host <name>` for a host other than
// claude, so a Claude Code install neither has nor needs this file. What each host does, with its source:
// specs/011-codex-agy-hosts/research.md; both directions: specs/011-codex-agy-hosts/contracts/hosts.md section 3.

import fs from 'node:fs';
import path from 'node:path';

// explicitAllow: the host reads an empty answer as a refusal, so every path with no objection must say allow.
// rewrites: the host runs a command a PreToolUse answer rewrote; where it does not, such an answer is dropped.
// skillHooks: a skill may declare hooks of its own, which is where --team skill-agents and --team hybrid keep a
// role's rules; where it may not, the hook stops a request typed with either.
// specKit: the Spec Kit integration of the host and where it lays Spec Kit's own skills in a repository, which the
// hook's `phase` command reads (Codex: measured on Spec Kit 1.2.5, 2026-11-29; Antigravity the same release, 2026-12-22).
// Absent: Claude Code's place only.
// namesSession: a payload always tells the main session from an agent, so a call with no role is the main session's.
// roleHooks: each agent carries its own hooks file, so the hook compares those files with the install and sees each start.
// floor: the release the hooks were checked on is the oldest supported (plan D6).
// ownTools: tools of the host's own that no `tools:` list names and a role keeps (research.md R25).
// userDir, projectDir: where the host looks for a user's team and for a repository's (#636); userEnv moves the first.
export const HOSTS = {
  claude: { explicitAllow: false, rewrites: true, skillHooks: true },
  codex: { explicitAllow: false, rewrites: false, skillHooks: false, specKit: { integration: 'codex', skills: '.agents/skills' },
    userEnv: 'CODEX_HOME', userDir: '.codex', projectDir: '.codex' },
  antigravity: { explicitAllow: true, rewrites: true, skillHooks: false, namesSession: true, roleHooks: true, floor: true, specKit: { integration: 'agy', skills: '.agents/skills' },
    ownTools: ['send_message', 'manage_task', 'list_resources', 'read_resource'], userDir: '.gemini/config', projectDir: '.agents' },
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
function folderOf(raw, ti, keys = ['workdir', 'cwd', 'dir']) {
  if (!isObject(ti)) return {};
  const named = keys.filter((k) => ti[k] !== undefined && ti[k] !== null && ti[k] !== '');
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

// ---- Antigravity (011 T030; research.md R21 to R33, measured on 1.6.1) ----
// The steps of a conversation's transcript, or null when it cannot be read. A line still being written is left out.
function stepsOf(file) {
  if (typeof file !== 'string' || !file) return null;
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  return text.split('\n').flatMap((l) => { try { const s = JSON.parse(l); return isObject(s) ? [s] : []; } catch { return []; } });
}
const isTyped = (s) => s.source === 'USER_EXPLICIT' && s.type === 'USER_INPUT';
// A typed step's own key: its index with its time, since a conversation taken back a few steps uses an index again.
const keyOfStep = (s) => `step-${s.step_index} ${s.created_at ?? ''}`.trim();
// The step the user typed that this model call answers: its key; null when the call answers something else (a role's
// message, the model's own tool call); undefined when the transcript does not say. A step a hook injected
// (SYSTEM_SDK) is read past: a SessionStart hook of the user's own puts one after the first prompt.
function typedStep(steps, before) {
  if (!steps || !Number.isInteger(before)) return undefined;
  const at = new Map(steps.map((s) => [s.step_index, s]));
  for (let i = before - 1; i >= 0; i--) {
    const s = at.get(i);
    if (!s) return undefined;
    if (s.source !== 'SYSTEM_SDK') return isTyped(s) ? keyOfStep(s) : null;
  }
  return undefined;
}
// The user's turn, for the hook's "has the user answered since": the last step they typed.
const turnOf = (steps) => { const s = steps?.findLast(isTyped); return s ? { prompt_id: keyOfStep(s) } : {}; };
// The last text of a role, which is what the host hands its parent when it goes idle (R26); a Stop payload has none.
// Whether the transcript already holds the closing text when the Stop hook runs is not measured, so an unfinished
// one is read again for up to a second. One that is still not there gives nothing, so the report counts as having no
// last line: an earlier message of the role is not its report.
function lastText(file) {
  const said = (s) => s.source === 'MODEL' && s.type === 'PLANNER_RESPONSE';
  for (const until = Date.now() + 1000; ;) {
    const steps = stepsOf(file);
    const closed = steps?.findLast((s) => s.source === 'MODEL');
    if (closed && said(closed) && typeof closed.content === 'string' && closed.content.trim() && !closed.tool_calls?.length) return closed.content;
    if (!steps || Date.now() >= until) return undefined;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  }
}
// A tool call by the name and the input the hook reads. `write_file`, `read_file`, `run_command`, `invoke_subagent` and
// `send_message` were recorded; any other tool that by its name changes files is judged by the paths it names, and one
// that names none is unreadable. A name this does not know stays as it is, so a role's tools line refuses it.
const AGY_NO_PATH = ['Content', 'Overwrite', 'toolSummary'];
const AGY_FOLDER = ['Cwd', 'cwd', 'WorkingDirectory', 'WorkDir', 'Dir'];
function agyTool(raw, parent, platform) {
  const call = isObject(raw.toolCall) ? raw.toolCall : {};
  const name = typeof call.name === 'string' ? call.name : '';
  const args = isObject(call.args) ? call.args : {};
  const text = (v) => typeof v === 'string' && v !== '';
  const id = text(call.id) ? { tool_use_id: call.id } : {};
  if (name === 'run_command') {
    const out = { ...id, tool_name: 'Bash', tool_input: { command: args.CommandLine } };
    if (!text(args.CommandLine)) return { ...out, host_unreadable: 'the command of a run_command call' };
    const folder = folderOf(raw, args, AGY_FOLDER);
    if (folder.unreadable || folder.dir) return { ...out, host_unreadable: 'a shell command run from another folder than the session\'s (run it from the repository\'s folder)' };
    return platform === 'win32' ? { ...out, tool_shell: 'powershell' } : out;
  }
  if (name === 'write_file' || name === 'read_file') {
    const out = { ...id, tool_name: name === 'write_file' ? 'Write' : 'Read', tool_input: { file_path: args.Path, ...(name === 'write_file' ? { content: args.Content } : {}) } };
    return text(args.Path) ? out : { ...out, host_unreadable: `the path of a ${name} call` };
  }
  if (name === 'invoke_subagent') {
    const out = { ...id, tool_name: 'Agent', tool_input: { subagent_type: args.TypeName, prompt: typeof args.Prompt === 'string' ? args.Prompt : '', description: args.Role } };
    return text(args.TypeName) ? out : { ...out, tool_input: { raw: JSON.stringify(args) }, host_unreadable: 'the agent an invoke_subagent call names' };
  }
  // A message to the conversation that launched the role is its report, before the parent has it (R26).
  if (name === 'send_message' && parent !== null && (args.Recipient === parent || !text(args.Recipient))) {
    return { ...id, tool_name: 'SubagentHandback', tool_input: { message: args.Message } };
  }
  // Its arguments for typing into a running command were not recorded, so any text beside the action and the task counts.
  if (name === 'manage_task' && Object.entries(args).some(([k, v]) => !/^(Action|TaskId|toolSummary)$/.test(k) && (typeof v === 'string' ? v !== '' : isObject(v) || Array.isArray(v)))) {
    return { ...id, tool_name: name, tool_family: 'Bash', tool_input: args, host_typed: true };
  }
  if (/write|edit|create|replace|delete|remove|move|rename|copy|patch|notebook/i.test(name)) {
    // An argument that is neither a path by its name nor known to be none could be a file this would not check.
    const isPath = (k) => /path|file|target|dest|source/i.test(k);
    const known = Object.keys(args).every((k) => isPath(k) || AGY_NO_PATH.includes(k));
    const paths = Object.entries(args).filter(([k]) => isPath(k)).map(([, v]) => v);
    return known && paths.length && paths.every(text) ? { ...id, tool_name: 'Edit', tool_input: { file_paths: paths } }
      : { ...id, tool_name: 'Edit', tool_input: {}, host_unreadable: `the paths of a ${name} call` };
  }
  return { ...id, tool_name: name || undefined, tool_input: args };
}
// What Antigravity says when it starts no agent (R34). Any other error may come after the start, so it takes back nothing.
const AGY_REFUSED = /not found or not allowed to be invoked|failed to resolve workspace URIs/;
// The payload names no agent (R24): `role` is the `--role` the installer wrote into that agent's own hook commands.
// Without one the call came through an always-on entry, which also fires inside a launched agent (R23), where the two
// ids differ; that agent's own entries decide there, so `host_skip` tells the hook to make no decision.
function fromAntigravity(raw, platform, role) {
  const event = raw.hookEventName;
  const own = raw.conversationId;
  const session = raw.rootConversationId ?? own;
  const base = { hook_event_name: event, session_id: session, cwd: raw.cwd ?? raw.workspacePaths?.[0] };
  if (role) Object.assign(base, { agent_type: role, agent_id: own, agent_transcript_path: raw.transcriptPath });
  else if (own !== session) return { ...base, host_skip: true };
  else base.transcript_path = raw.transcriptPath;
  if (role && event === 'SessionStart') return { ...base, hook_event_name: 'SubagentStart' };
  if (role && event === 'Stop') {
    // A role the user or an error stopped is not told to go on: only a stop of its own making is sent back.
    const ownStop = raw.terminationReason === undefined || raw.terminationReason === 'NO_TOOL_CALL';
    return { ...base, hook_event_name: 'SubagentStop', stop_hook_active: raw.continuationActive === true || !ownStop, last_assistant_message: lastText(raw.transcriptPath) };
  }
  if (event === 'PreToolUse' || event === 'PostToolUse') {
    const tool = agyTool(raw, role ? session : null, platform);
    // A launch's return is not where the role's work comes back (that is `relay` below), so it is no Agent call. One the
    // host refused has its reason in `error` and no result (R34): `host_refused` takes back the note that it was asked for.
    if (event === 'PostToolUse' && tool.tool_name === 'Agent') {
      const refused = !raw.result && AGY_REFUSED.test(String(raw.error ?? ''));
      return { ...base, tool_name: 'invoke_subagent', tool_input: tool.tool_input, tool_use_id: tool.tool_use_id, ...(refused ? { host_refused: true } : {}) };
    }
    return { ...base, ...tool, ...(!role && tool.tool_name === 'Agent' ? turnOf(stepsOf(raw.transcriptPath)) : {}) };
  }
  if (!role && event === 'PreInvocation') {
    // This fires before every model call, with the turn's prompt each time, a wake-up by a role included (R29). A
    // command is judged at the call that answers its typing; at any other, what the team's hooks said inside a role is
    // handed over, which on Claude Code is the return of the Agent call.
    const relay = { ...base, hook_event_name: 'PostToolUse', tool_name: 'Agent' };
    const m = typeof raw.lastUserInput === 'string' ? /^\s*\/(speckit[-.](?:implement|team))(?=\s|$)[ \t]*([\s\S]*)$/.exec(raw.lastUserInput) : null;
    if (!m || raw.invocationNum > 0) return relay;
    const step = typedStep(stepsOf(raw.transcriptPath), raw.initialNumSteps);
    if (step === null) return relay;
    return { ...base, hook_event_name: 'UserPromptExpansion', command_name: m[1], command_args: m[2].trim(), ...(step === undefined ? {} : { prompt_id: step, host_step: step, host_relay: relay }) };
  }
  return base;
}

// A host's payload in Claude Code's shape. `role` is the `--role` of an Antigravity agent's own hook command.
export function fromHost(host, raw, platform = process.platform, role = null) {
  if (!isObject(raw)) return raw;
  return host === 'codex' ? fromCodex(raw, platform) : host === 'antigravity' ? fromAntigravity(raw, platform, role) : raw;
}

const AGY_ARGS = { command: 'CommandLine', file_path: 'Path', content: 'Content', prompt: 'Prompt', subagent_type: 'TypeName' };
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
    // `overwrite` is merged into the call's own arguments, so a field Antigravity has no name for is left out.
    if (isObject(hso?.updatedInput)) {
      const kept = Object.entries(hso.updatedInput).filter(([k, v]) => Object.hasOwn(AGY_ARGS, k) && v !== undefined).map(([k, v]) => [AGY_ARGS[k], v]);
      if (kept.length) answer.overwrite = Object.fromEntries(kept);
    }
    if (say) answer.reason = say;
    return JSON.stringify(answer);
  }
  if (event === 'Stop' || event === 'SubagentStop') {
    return JSON.stringify(out?.decision === 'block' ? { decision: 'continue', reason: joined(out.reason, say) } : {});
  }
  // A refused typed command: the reason is shown and the turn ends before any model call (R29, R32).
  if (out?.decision === 'block') return JSON.stringify({ injectSteps: [{ errorMessage: { userMessage: joined(out.reason, say) } }], terminationBehavior: 'terminate' });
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
const HOST_CLI = 'test/hosts.test.mjs: 011 T026: the hook\'s shell commands print the same with the host named';
const CODEX_SHELL = { status: 'weaker', reason: "held for a patch, for a shell write before it runs (PowerShell's on Windows too, #541) and at the role's stop; text typed into a running command is not read before it takes effect, for which Codex sends no hook" };
const CODEX_NO_SKILL_HOOKS = { status: 'not held', reason: "--team skill-agents and --team hybrid are not available on Codex: their rules are declared in a skill's hooks, which Codex does not have, so the hook stops a request typed with either" };
// Antigravity (011, its third pull request), on the payloads 1.6.1 sent: AGY_ROLES is the twin of CODEX_ROLES.
const AGY_ROLES = 'test/hosts.test.mjs: 011 T029 FR-006 FR-011 US4-2: on Antigravity each role\'s own commands decide as they do on Claude Code, for write_file, a shell write, a message and a stop';
const AGY_REPORT = 'test/hosts.test.mjs: 011 T029 US4-5: on Antigravity a report without its last line is refused before the parent has it, sent back once at the stop, and recorded';
const AGY_NO_SKILL_HOOKS = { status: 'not held', reason: '--team skill-agents and --team hybrid are not available on Antigravity: a skill there has no hooks of its own, so the hook stops a request typed with either' };
export const GUARDRAILS = [
  { rule: '`scope only <prefixes>`', claude: held('test/e2e.test.mjs: architect\'s and product-owner\'s scope hooks deny a Write outside their lanes'), codex: CODEX_SHELL, antigravity: held(AGY_ROLES) },
  { rule: '`scope tests`', claude: held('test/e2e.test.mjs: test-writer may not write production code, and its report must end in RED, BLOCKED or FIXED'), codex: CODEX_SHELL, antigravity: held(AGY_ROLES) },
  { rule: '`scope no-tests`', claude: held('test/e2e.test.mjs: implementer may not change tests, and its lane check catches a test written through Bash'), codex: CODEX_SHELL, antigravity: held(AGY_ROLES) },
  { rule: '`scope protected`', claude: held('test/hook.test.mjs: scope protected: Spec Kit, CI and agent-team paths are denied before the write (FR-007, FR-001, US3-1)'), codex: CODEX_SHELL, antigravity: held(AGY_ROLES) },
  { rule: '`patch`', claude: held('test/e2e.test.mjs: over budget, patcher\'s next tool call is denied and nothing is accepted (FR-007, US3-1)'), codex: { status: 'weaker', reason: "the budget, the protected paths and the history commands hold; git's network transports stay on, since Codex ignores a command a hook rewrote; and a shell write is read as in the scope rows" }, antigravity: { status: 'weaker', reason: "the budget, the protected paths and the history commands hold; git's network transports stay on, since whether a command a hook rewrote passes the user's own permission rules on Antigravity is not measured" } },
  { rule: '`ends DONE FAILED ESCALATE`', claude: held('test/e2e.test.mjs: patcher\'s report must end in DONE, FAILED or ESCALATE (FR-002, US3-2)'), codex: held(CODEX_ROLES), antigravity: held(AGY_ROLES) },
  { rule: '`scope none`', claude: held('test/e2e.test.mjs: #209 #210: a Bash write outside the lane is denied before it runs, for a writing agent and a read-only one'), codex: CODEX_SHELL, antigravity: held(AGY_ROLES) },
  { rule: 'every `scope` rule', claude: held('test/hook.test.mjs: no agent may write the guardrail state under .git/'), codex: CODEX_SHELL, antigravity: held(AGY_ROLES) },
  { rule: '`scope role`', claude: held('test/e2e.test.mjs: 009 T011 FR-008 US3-6 contract 5 and 8: a role skill\'s lane holds in the session, and a resumed prompt ends the role afterwards'), codex: CODEX_NO_SKILL_HOOKS, antigravity: AGY_NO_SKILL_HOOKS },
  { rule: '`lane role`', claude: held('test/e2e.test.mjs: 009 T014 FR-008 US3-6 contract 6: a test written through Bash under the implementer skill blocks the Stop with the lane check'), codex: CODEX_NO_SKILL_HOOKS, antigravity: AGY_NO_SKILL_HOOKS },
  { rule: '`gate`', claude: held('test/e2e.test.mjs: test-writer\'s gate denies its first tool call until spec-auditor has passed'), codex: held('test/e2e-codex.test.mjs: 011 T022 US1-3: on Codex, every tool call of an implementer is refused until the audit has passed, and its report still comes back'), antigravity: held('test/hosts.test.mjs: 011 T029 US1-3: on Antigravity, before the audit passed, every tool call of an implementer is refused and its report still goes') },
  { rule: '`gate retries`', claude: held('test/e2e.test.mjs: implementer\'s RED is counted at its Stop, and the third in a row stops the next implementer'), codex: held(CODEX_ROLES), antigravity: held(AGY_ROLES) },
  { rule: '`result`', claude: held('test/e2e.test.mjs: reports through SubagentHandback: implementer\'s is counted, spec-gatekeeper\'s must end in its word'), codex: held(CODEX_ROLES), antigravity: held(AGY_REPORT) },
  { rule: '`gate`', claude: held('test/e2e.test.mjs: a typed /speckit-implement is stopped before any model call until spec-auditor has passed'), codex: { status: 'weaker', reason: 'a typed $speckit-implement is refused before the audit passed, and a launch is recorded; a model that follows the implement skill by itself makes no call a hook sees on Codex' }, antigravity: { status: 'weaker', reason: 'a typed /speckit-implement is stopped before any model call until the audit passed, and a launch is recorded; a model that follows the implement skill by itself makes no call a hook sees on Antigravity' } },
  { rule: '`verdict`', claude: held('test/e2e.test.mjs: spec-auditor\'s Stop asks once for a missing VERDICT line, then records the verdict'), codex: held('test/e2e-codex.test.mjs: 011 T022 US1-4: on Codex, spec-auditor\'s verdict is recorded at its stop, and a later change to the spec shuts the gate again'), antigravity: held(AGY_REPORT) },
  { rule: '`lane tests` / `lane no-tests`', claude: held('test/e2e.test.mjs: test-writer\'s Stop: the lane check catches production code written through Bash, and the report must end in RED, BLOCKED or FIXED'), codex: held('test/e2e-codex.test.mjs: 011 T022 FR-011: on Codex, a report without its last word is sent back once, and the lane check reads what the role wrote through the shell'), antigravity: held(AGY_ROLES) },
  { rule: '`lane only <prefixes>`', claude: held('test/e2e.test.mjs: product-owner\'s and architect\'s Stop: the lane check catches a file written through Bash (#88)'), codex: held(CODEX_ROLES), antigravity: held(AGY_ROLES) },
  { rule: '`lane none`', claude: held('test/e2e.test.mjs: #412: read-only agents\' Stop: lane none sends spec-auditor back for a node -e write and warns about spec-gatekeeper\'s'), codex: held(CODEX_ROLES), antigravity: held(AGY_ROLES) },
  { rule: '`start`', claude: held('test/e2e.test.mjs: a Project line in test-writer\'s launch puts the project block in its first model request (007 US1, FR-003)'), codex: held('test/e2e-codex.test.mjs: 011 T022 FR-026: on Codex, what the start hook hands a role is in the role\'s first request'), antigravity: held('test/hosts.test.mjs: 011 T029 FR-026: on Antigravity what the start hook hands a role is injected before its first model call') },
  { rule: '`project <name> [--init]`', claude: held('test/hook.test.mjs: project: prints the block, instructions indented, knowledge files sorted with sizes, dotfiles left out (007 FR-003, FR-004)'), codex: held(HOST_CLI), antigravity: held(HOST_CLI) },
  { rule: '`module [<name>]`', claude: held('test/modules.test.mjs: 014 FR-013 FR-002: module lists the repository\'s modules with their source, or none'), codex: held(HOST_CLI), antigravity: held(HOST_CLI) },
  { rule: '`check`', claude: held('test/e2e.test.mjs: #230: a personal install shadows a project one of another build, and the skill\'s check stops the run'), codex: held('test/install-hosts.test.mjs: 011 T018 FR-015 US2-1 SC-005: on Codex, check stops the run unless the team\'s hook saw the check\'s own call just now'), antigravity: held('test/install-hosts.test.mjs: 011 T033 FR-015: on Antigravity, check stops the run when an installed agent, its hooks file or the hook group is missing or changed') },
  { rule: '`decisions --recommended`', claude: held('test/hook.test.mjs: decisions --recommended records each answer, renames the section and applies the recommended Spec: lines'), codex: held(HOST_CLI), antigravity: held(HOST_CLI) },
  { rule: '`clarifications --recommended`', claude: held('test/hook.test.mjs: #427: clarifications --recommended records each recommended answer under today\'s session and drops ## Open Questions'), codex: held(HOST_CLI), antigravity: held(HOST_CLI) },
  { rule: '`phase specify [<short-name>]`, `phase plan`, `phase analyze`', claude: held('test/hook-phase.test.mjs: phase plan runs Spec Kit\'s two setup scripts and writes what they answered into the skills, in one call'), codex: held(HOST_CLI), antigravity: held(HOST_CLI) },
  { rule: '`relay`', claude: held('test/e2e.test.mjs: #231: an out-of-lane file a subagent leaves behind is named in the main session\'s next request'), codex: held('test/hosts.test.mjs: 011 T012: what the team\'s hooks said inside a role reaches the main session when its wait returns'), antigravity: held('test/hosts.test.mjs: 011 T029: on Antigravity what the team\'s hooks said inside a role reaches the main session at its next model call') },
  { rule: '`ends --record APPROVED REJECTED`', claude: held('test/e2e.test.mjs: spec-gatekeeper\'s report must end in APPROVED or REJECTED, and the word is recorded'), codex: held(CODEX_ROLES), antigravity: held(AGY_ROLES) },
  { rule: '`ends RED BLOCKED FIXED`', claude: held('test/e2e.test.mjs: test-writer may not write production code, and its report must end in RED, BLOCKED or FIXED'), codex: held('test/e2e-codex.test.mjs: 011 T022 FR-011: on Codex, a report without its last word is sent back once, and the lane check reads what the role wrote through the shell'), antigravity: held(AGY_REPORT) },
  { rule: '`gate scope load`', claude: held('test/e2e.test.mjs: 012 T006 FR-004: load-tester may write a load test but not production code'), codex: CODEX_SHELL, antigravity: held(AGY_ROLES) },
  { rule: '`lane load`', claude: held('test/e2e.test.mjs: #421: load-tester\'s Stop: lane load sends it back for a file written outside its lane through node -e'), codex: held(CODEX_ROLES), antigravity: held(AGY_ROLES) },
  { rule: '`ends PASS FAIL "NOT MEASURED"`', claude: held('test/e2e.test.mjs: 012 T006 FR-006: load-tester\'s report without a verdict line is sent back once, naming the three lines, and NOT MEASURED goes through'), codex: held(CODEX_ROLES), antigravity: held(AGY_ROLES) },
  { rule: '`probe [--since <busy>,<ms>]`', claude: held('test/hook.test.mjs: 012 T014 FR-013 SC-006 contract 6: probe prints one reading line and exits 0 in any directory'), codex: held(HOST_CLI), antigravity: held(HOST_CLI) },
  { rule: '`ends "VERDICT: PASS" "VERDICT: FAIL"`', claude: held('test/e2e.test.mjs: security-reviewer\'s report must end in VERDICT: PASS or VERDICT: FAIL'), codex: held(CODEX_ROLES), antigravity: held(AGY_ROLES) },
];
// A Markdown table cell: a backslash first, so the escape of a pipe cannot itself be undone by one in the text.
const cellText = (c) => (c.status === 'held' ? `held: ${c.evidence}` : `${c.status}: ${c.reason}`).replace(/\\/g, '\\\\').replace(/\|/g, '\\|');
export function renderGuardrails() {
  return ['| Guardrail | Claude Code | Codex | Antigravity |', '|---|---|---|---|',
    ...GUARDRAILS.map((g) => `| ${g.rule} | ${cellText(g.claude)} | ${cellText(g.codex)} | ${cellText(g.antigravity)} |`)].join('\n');
}
