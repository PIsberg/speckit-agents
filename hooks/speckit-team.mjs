#!/usr/bin/env node
// speckit-agents: managed by install.mjs. Edit the source repo and reinstall, not this copy.
// Guardrails for the Spec Kit agent team. How it works: README.md of the speckit-agents repo.
// Called from agent frontmatter hooks and from ~/.claude/settings.json. Every mode is a
// no-op outside a git repo that contains .specify/, so registering it globally is safe.
//
//   scope only <prefix>...  PreToolUse Write/Edit: allow only paths under these prefixes
//   scope tests             PreToolUse Write/Edit: allow only test files and specs/*/tasks.md
//   scope no-tests          PreToolUse Write/Edit: allow anything except test files and .specify/
//   scope protected         PreToolUse Write/Edit: deny CI, Spec Kit, specs/ and .claude/ paths, the installed
//                           team, and in the speckit-agents repo its own sources; allow the rest. patcher's writes get
//                           this rule from `patch` (#444); the mode stays for the tests and a hand-wired entry
//   gate                    PreToolUse / UserPromptExpansion: block implementation until
//                           spec-auditor has passed the current spec, plan, tasks, constitution; skipped in a
//                           subagent whose session's team (recorded at the main session's launch of a team
//                           role from its `Team:` line, never a decision) lacks spec-auditor, and for the main
//                           session after the user typed /speckit-team --team noagents. Also refuses, once per file, the
//                           main session's implementer launch while test files are uncommitted (#596)
//   gate retries            the same, and also block implementer after MAX_RED REDs in a row
//   gate [retries] scope <rule>  the same, then on a write or Bash call the scope rule, in one process (#337)
//   verdict                 SubagentStop of spec-auditor: record its VERDICT line
//   result                  SubagentHandback / Stop of implementer: count its RESULT line
//   ends [--record] <word>... SubagentHandback / Stop: the report's last line must be one of the words;
//                           --record keeps the accepted word for the feature (spec-gatekeeper's)
//   start                   SubagentStart of product-owner, architect and the read-only agents: record where the
//                           agent started, for the lane check at its Stop; never a decision
//   lane tests|no-tests|none|only <prefix>...  SubagentStop: check the agent's whole diff, including Bash writes
//                           (`none`: every changed file; spec-gatekeeper is only warned, #412)
//   patch                   PreToolUse (any tool): deny once the fast track's change passes its line and file budget,
//                           or it runs a history/remote command or a wholesale restore; run a Bash command it lets
//                           through with git's network transports off (in bypassPermissions, or where the installed
//                           settings.json allows the export line); SubagentHandback, SubagentStop and
//                           Stop: the end check (protected files, commits, the installed team's hashes, budget, a production change with no test unless the report says `No test:`) and the accepted record;
//                           the Stop after a handback counts the handback's `No test:` line (#354)
//   project <name> [--init] Not a hook: the skills run it from Bash. Prints the project's block (feature 007) or one
//                           refusal line, exit 0 or 1; --init creates .specify/projects/<name>/ with a starter file
//   relay                   PostToolUse of Agent in the main session: hands it what the hooks said inside its
//                           subagents (kept under notices/ as they said it), as additionalContext; never a decision
//   check                   Not a hook: the pipeline skills' first step (#230). Exit 1 when the team that would run
//                           is not this install alone (mixed builds, a second install of another build, a project
//                           install in a folder Claude Code has not trusted); `note:` lines otherwise.
//   check team              the same, then `state:` lines for /speckit-team's step 0: working tree, constitution, branch
//   check [team] --project <name>  the same, then the project mode's block; exit 1 with its refusal line (#338)
//   decisions --recommended Not a hook: /speckit-team's plan stop runs it when every answer is the recommended option.
//                           Records the answers in plan.md and applies the recommended `Spec:` lines to spec.md, or
//                           changes nothing and exits 1. `gate` refuses a spec-auditor launch while a decision is open
//   clarifications --recommended Not a hook: /speckit-team's spec stop runs it when every answer is the recommended one
//                           (#427). Records spec.md's `## Open Questions` under `## Clarifications` and drops the section,
//                           or changes nothing and exits 1. `gate` refuses an architect or spec-auditor launch while one is open
//   phase specify [<short-name>] | phase plan | phase analyze  Not a hook: product-owner's and architect's first call on a
//                           first run (#461), spec-auditor's on every launch (#531, where no hook is the agent's to run).
//                           Prints Spec Kit's installed skill for the phase with what a script can work out written in: the
//                           extension hooks checked, the setup run by Spec Kit's own scripts. What it cannot work out stays
//                           as the skill wrote it; exit 1 only for a missing skill or an argument it does not take
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Windows looks for a program in the current folder before PATH, so a git.exe in the repository would run as git.
process.env.NoDefaultCurrentDirectoryInExePath = '1';

const TEST_PATTERNS = [
  /(^|\/)(test|tests|__tests__|testing|testdata|test-data|fixtures|e2e|spec)\//i,
  /(^|\/)src\/(it|integrationTest|testFixtures)\//,
  /(^|\/)test_[^/]*\.py$/,
  /_test\.(go|py|rs|exs|dart|c|cc|cpp)$/,
  /\.(test|spec)\.[cm]?[jt]sx?$/,
  /(Test|Tests|IT|Spec)\.(java|kt|kts|groovy|scala|cs)$/,
  /_spec\.rb$/,
  /Tests?\.swift$/,
];
const TASKS_FILE = /^specs\/[^/]+\/tasks\.md$/;
// 012: the `load` lane. A load test is a test (isTest) whose path says load; load-test.md is the role's record.
const LOAD_PATTERNS = [/(^|[/._-])load([/._-]|$)/i, /[a-z0-9]Load(Tests?|IT|Spec)\.[A-Za-z]+$/];
const LOAD_RECORD = /^specs\/[^/]+\/load-test\.md$/;
// Spec Kit's config is in no agent's code lane: feature.json picks the feature the gate and the retry
// count are kept for, and test-paths decides what counts as a test.
const SPECKIT_CONFIG = /^\.specify\//;
// Implementer may report RED this many times in a row on one plan and tasks, then the gate stops it.
const MAX_RED = 3;
// The fast track's budget: production lines and production files changed since the run started.
const PATCH_LINES = 30;
const PATCH_FILES = 2;
// Documentation is not production code; a docs/ folder is not a doc rule (research R3).
// .txt is documentation only under docs/ or with a documentation-style name (owner decision 2026-10-10);
// requirements.txt and CMakeLists.txt are production.
const DOC_PATTERNS = [
  /\.(md|mdx|markdown|rst|adoc|asciidoc)$/i,
  /^docs\/.*\.txt$/i,
  /(^|\/)(README|CHANGELOG|CHANGES|HISTORY|NEWS|LICENSE|NOTICE|AUTHORS|CONTRIBUTING|COPYING)\.txt$/i,
];
const isDoc = (rel) => DOC_PATTERNS.some((re) => re.test(rel));

// Paths the fast track never changes, repo-relative, matched case-insensitively from the start.
const PROTECTED = [
  [/^\.specify\//i, "Spec Kit's config and the constitution"],
  [/^specs\//i, 'feature specs, plans and tasks, which belong to /speckit-team'],
  [/^\.claude\//i, "the project's Claude Code agents, skills, hooks and settings"],
  [/^\.(agents|codex)\//i, "the project's agents, skills, hooks and settings for another assistant"],
  [/^\.github\//i, 'CI workflows and repository settings'],
  [/^(\.gitlab-ci\.yml|\.circleci\/|azure-pipelines\.yml|Jenkinsfile|\.pre-commit-config\.yaml)/i, 'CI and commit-hook configuration'],
];
// Only in the speckit-agents repository itself (recognised by isOwnRepo).
const OWN_SOURCES = [
  [/^hooks\/speckit-(team|drift|hosts)\.mjs$/i, "the agent team's own sources"],
  [/^agents\/[^/]+\.md$/i, "the agent team's own sources"],
  [/^skills\/[^/]+\/SKILL\.md$/i, "the agent team's own sources"],
  [/^install\.mjs$/i, "the agent team's own sources"],
  [/^package\.json$/i, 'its package name marks this repository as speckit-agents'],
];

// Projects (feature 007): .specify/projects/<name>/ holds instructions.md and knowledge files.
const PROJECTS_DIR = '.specify/projects';
const PROJECT_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const MAX_INSTRUCTIONS = 8192;
const MAX_KNOWLEDGE = 100;
// Every line break a /m regex knows: CR, LF, U+2028 and U+2029. Built at run time, since a U+2028 in a regex
// literal is itself a line break in the source.
const LINE_BREAKS = new RegExp(`\r\n|[\r${String.fromCharCode(0x2028, 0x2029)}]`, 'g');
// A file name that could start a line of its own in the block: a control character or a line separator.
const NEWLINE = String.fromCharCode(10);
const UNSAFE_NAME = new RegExp(`[\x00-\x1f\x7f${String.fromCharCode(0x2028, 0x2029)}]`);
// What `project <name> --init` writes; left unchanged it counts as no instructions.
const starterText = (name) => `# ${name}: project instructions\n\n`
  + `Replace this file with the rules every agent should follow for ${name}, one per line.\n`
  + 'Put reference documents (API docs, style guides, domain notes) beside it as knowledge files.\n';

// 011: an assistant other than Claude Code is named by a leading `--host <name>`, which the installer writes into
// every hook command of that host. Without it, and for `--host claude`, nothing below differs and
// hooks/speckit-hosts.mjs, which translates that host's payloads and answers, is not read.
const ARGV = process.argv.slice(2);
const HOST = ARGV[0] === '--host' ? String(ARGV[1] ?? '') : 'claude';
// `role` (below) replaces both with the command the acting role's frontmatter has for the event.
// `--role <role>` after it names the agent whose own hooks file runs the command, on a host whose payload names none.
const HOST_ROLE = HOST !== 'claude' && ARGV[2] === '--role' ? String(ARGV[3] ?? '') : null;
let [mode, ...args] = ARGV[0] === '--host' ? ARGV.slice(HOST_ROLE === null ? 2 : 4) : ARGV;
// `project` and `check` are run by the skills from Bash, not by Claude Code: they answer on stdout with
// exit 0 or 1, written synchronously, since a pipe on Windows drops what is still queued at process.exit.
const CLI = mode === 'project' || mode === 'module' || mode === 'check' || mode === 'audit' || mode === 'decisions' || mode === 'clarifications' || mode === 'phase' || mode === 'probe';
const projectSay = (text, code) => { fs.writeSync(1, `${text}\n`); process.exit(code); };
const projectRefuse = (why) => projectSay(`speckit-team: ${mode}: ${why}`, 1);
// Claude Code always sends a JSON object, so anything else is a wiring fault. Parsing must not throw:
// a crashed hook is a non-blocking error, and the action would go through with nobody told. The
// CLI modes read no stdin: run from Bash, it may be held open and never end.
const raw = CLI ? '{}' : (() => { try { return fs.readFileSync(0, 'utf8'); } catch { return ''; } })();
let input = {};
let inputProblem = null;
try {
  const parsed = JSON.parse(raw);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) input = parsed;
  else inputProblem = `input is ${Array.isArray(parsed) ? 'an array' : parsed === null ? 'null' : typeof parsed}, not a hook event`;
} catch {
  inputProblem = raw.trim() ? 'input is not valid JSON' : 'input is empty';
}
// 011: the host edge. A host the hook does not know, or the module gone from beside it, is a wiring fault: one
// message and no decision, never a throw. `hostAnswered` is for a host that reads an empty answer as a refusal.
let hostEdge = null;
let hostAnswered = false;
// The tool name as the host sent it, for a message that names the tool.
let sentTool = null;
if (HOST !== 'claude') {
  let hostProblem = null;
  try {
    hostEdge = await import('./speckit-hosts.mjs');
    if (!Object.hasOwn(hostEdge.HOSTS ?? {}, HOST)) hostProblem = `unknown host "${HOST}": the installer writes claude, codex or antigravity`;
  } catch {
    hostProblem = `hooks/speckit-hosts.mjs is missing or unreadable beside the hook: reinstall the team (node install.mjs --host ${HOST})`;
  }
  if (hostProblem) {
    if (CLI) projectRefuse(hostProblem);
    process.stdout.write(JSON.stringify({ systemMessage: `speckit-team: ${hostProblem}; no decision made.` }));
    process.exit(0);
  }
  if (!inputProblem) {
    const sent = input.tool_name ?? input.toolCall?.name;
    sentTool = typeof sent === 'string' ? sent : null;
    try {
      const translated = hostEdge.fromHost(HOST, input, process.platform, HOST_ROLE);
      if (translated && typeof translated === 'object' && !Array.isArray(translated)) input = translated;
    } catch (e) {
      input = {};
      inputProblem = `the ${HOST} payload could not be read (${e?.message ?? e})`;
    }
  }
}
// The team of a /speckit-team run, recorded at the main session's Agent launch (contracts/team-choice.md, 7).
const CORE_ROLES = ['product-owner', 'architect', 'spec-auditor', 'test-writer', 'implementer', 'spec-gatekeeper'];
const TEAM_ROLES = ['product-owner', 'architect', 'spec-auditor', 'test-writer', 'implementer', 'load-tester', 'spec-gatekeeper', 'security-reviewer'];
const SESSION_ID = /^[\w-]{1,128}$/;
if (HOST_ROLE !== null && !inputProblem && ![...TEAM_ROLES, 'patcher'].includes(HOST_ROLE)) inputProblem = `unknown role "${HOST_ROLE}" after --role: reinstall the team (node install.mjs --host ${HOST})`;
// 011, security review 2026-11-29: Codex puts the folder a call names for itself (its workdir) in the payload's
// `cwd` (measured on 0.166.0, test/e2e-codex.test.mjs), and the hook finds its repository from `cwd`. A role could so
// pick the repository it is judged in: a nested one with no audit record and no lane, or a folder that is none. So
// `role` notes the folder a team agent starts in, beside the hook (no file of a repository the team is installed in,
// #636), and judges each
// later call of that agent from it. A patch's relative paths are resolved against the folder the call named first; a
// shell command from another folder is marked unreadable, since its relative paths are the shell's to resolve. A
// team role with no note that can be read (the hooks were not in force when it started, or the note is gone) has
// every tool call refused: `startUnknown`, answered below once the answer can be written. The note is as safe as
// this script, which sits in the same folder: a role that can write there needs no other way round.
let startUnknown = null;
if (hostEdge && mode === 'role' && !inputProblem && [...TEAM_ROLES, 'patcher'].includes(input.agent_type) && SESSION_ID.test(String(input.agent_id ?? ''))) {
  try {
    const starts = path.join(path.dirname(fileURLToPath(import.meta.url)), 'speckit-agents.starts');
    const mine = path.join(starts, `${input.agent_id}.json`);
    const sent = typeof input.cwd === 'string' && input.cwd ? path.resolve(input.cwd) : null;
    if (input.hook_event_name === 'SubagentStart') {
      if (sent) {
        fs.mkdirSync(starts, { recursive: true });
        fs.writeFileSync(mine, JSON.stringify({ cwd: sent, at: new Date().toISOString() }));
        const ignore = path.join(starts, '.gitignore');
        if (!fs.existsSync(ignore)) fs.writeFileSync(ignore, '*\n');
        // Notes no call has touched for two days belong to sessions long over.
        for (const f of fs.readdirSync(starts).filter((n) => n.endsWith('.json'))) {
          const old = path.join(starts, f);
          try { if (Date.now() - fs.statSync(old).mtimeMs > 2 * 86_400_000) fs.rmSync(old, { force: true }); } catch { /* gone already */ }
        }
      }
    } else {
      let home = null;
      try { home = JSON.parse(fs.readFileSync(mine, 'utf8'))?.cwd; } catch { /* no note, or not one */ }
      if (typeof home !== 'string' || !home) startUnknown = `the team's hooks did not see ${input.agent_type} start, so the folder it runs in cannot be told`;
      else {
        try { const now = new Date(); fs.utimesSync(mine, now, now); } catch { /* the note still reads */ }
        if (sent && path.relative(home, sent) !== '') {
          const ti = input.tool_input;
          if (input.tool_name === 'Edit' && Array.isArray(ti?.file_paths)) {
            input = { ...input, tool_input: { ...ti, file_paths: ti.file_paths.map((p) => (typeof p === 'string' ? path.resolve(sent, p) : p)) } };
          } else if (typeof ti?.file_path === 'string') {
            input = { ...input, tool_input: { ...ti, file_path: path.resolve(sent, ti.file_path) } };
          } else if ((input.tool_name === 'Bash' || input.tool_family === 'Bash') && !input.host_unreadable) {
            input = { ...input, host_unreadable: "a shell command run from another folder than the session's (run it from the repository's folder)" };
          }
        }
        if (sent) input = { ...input, cwd: home };
      }
    }
  } catch (e) {
    startUnknown = `where ${input.agent_type} started could not be read (${e?.message ?? e})`;
  }
}
let event = input.hook_event_name;
// What the hook answers with, as its host reads it: Claude Code's JSON unless another host was named.
const answerText = (obj) => (hostEdge ? hostEdge.toHost(HOST, event, obj) : JSON.stringify(obj));
let refusedCall = false;
const sayAnswer = (obj) => {
  const text = answerText(obj); hostAnswered = true; refusedCall = obj?.hookSpecificOutput?.permissionDecision === 'deny' || obj?.decision === 'block';
  if (text) process.stdout.write(text);
};
if (hostEdge?.HOSTS[HOST].explicitAllow && !CLI) {
  process.on('exit', (code) => {
    if (hostAnswered || code !== 0) return;
    try { fs.writeSync(1, hostEdge.toHost(HOST, event, null)); } catch { /* nothing left to answer with */ }
  });
}
// An always-on entry of the main session that fired inside a launched agent: that agent's own entries decide.
if (input.host_skip === true) process.exit(0);
// A team role's tool call from a folder that cannot be checked against where the role started: refused here, before
// the hook looks for a repository in a folder the role chose. Its report (a stop) is not a tool call and goes on.
if (startUnknown && event === 'PreToolUse') {
  const text = answerText({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny',
    permissionDecisionReason: `speckit-team: ${input.agent_type}'s call cannot be checked: ${startUnknown}, so it was not run. Launch the role again.` } });
  hostAnswered = true;
  try { fs.writeSync(1, text); } catch { /* nothing left to answer with */ }
  process.exit(0);
}
// Fields used as paths must be strings; any other type is treated as absent.
const str = (v) => (typeof v === 'string' && v ? v : null);
const agentId = str(input.agent_id);
// The name of an agent's state files under agents/, and of patch's start record. An id that is not word
// characters is hashed, so a path segment in it can never place a file outside the state directory.
const AGENT_ID = /^[\w-]{1,128}$/;
const keyOf = (id) => id && (AGENT_ID.test(id) ? id : `id-${createHash('sha256').update(id).digest('hex').slice(0, 32)}`);
const agentKey = keyOf(agentId);
// Safety net under every specific check below: a hook must never exit with a crash, because Claude
// Code then lets the action through and says nothing. Inside a Spec Kit repo any error that slips
// through becomes no decision plus a visible message; outside one it stays silent.
let inSpecKitRepo = false;
process.on('uncaughtException', (e) => {
  if (CLI) projectRefuse(`internal error (${e?.message ?? e}).`);
  if (inSpecKitRepo) {
    sayAnswer({ systemMessage: `speckit-team: ${mode} hit an internal error (${e?.message ?? e}); no decision made.` });
  }
  process.exit(0);
});
// The events each mode is wired to. Any other event gets no decision rather than a guess.
const WIRED = {
  scope: ['PreToolUse'],
  gate: ['PreToolUse', 'UserPromptExpansion'],
  verdict: ['PreToolUse', 'SubagentStop', 'Stop'],
  result: ['PreToolUse', 'SubagentStop', 'Stop'],
  ends: ['PreToolUse', 'SubagentStop', 'Stop'],
  lane: ['SubagentStop', 'Stop'],
  start: ['SubagentStart'],
  patch: ['PreToolUse', 'SubagentStop', 'Stop'],
  relay: ['PostToolUse'],
};
const who = input.agent_type || 'the main session';

// maxBuffer: with Node's default of 1 MiB a longer answer throws, so a long list of untracked files read as none.
const git = (cwd, ...a) => {
  try {
    return execFileSync('git', ['-c', 'core.quotepath=off', ...a], {
      cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20,
    }).trim();
  } catch {
    return null;
  }
};
const lines = (s) => (s ? s.split('\n').filter(Boolean) : []);
const readOr = (f, fallback) => { try { return fs.readFileSync(f, 'utf8'); } catch { return fallback; } };
// A message a role-skill step passes on with whatever the hook decides next (contract section 8).
const hookStartNs = process.hrtime.bigint();
let note = null;
const addNote = (m) => { note = [note, m].filter(Boolean).join('\n'); };
// #231: set once the state folder is known, for a hook running in a subagent (see keepNotice below).
let keepNotice = null;
let recordActivity = null;
const emit = (obj) => {
  const say = [note, obj.systemMessage].filter(Boolean).join('\n');
  if (say && keepNotice) keepNotice(say);
  if (recordActivity) {
    const hso = obj.hookSpecificOutput;
    const dec = hso?.permissionDecision === 'deny' ? 'deny'
      : obj.decision === 'block' ? 'block'
      : mode === 'start' ? 'start'
      : (mode === 'verdict' || mode === 'result' || mode === 'ends') ? 'record'
      : 'allow';
    recordActivity(dec);
  }
  sayAnswer(say ? { ...obj, systemMessage: say } : obj);
  process.exit(0);
};
const finish = () => {
  if (note) emit({});
  if (recordActivity) recordActivity(mode === 'start' ? 'start' : 'allow');
  process.exit(0);
};
const deny = (reason) => emit({ hookSpecificOutput: {
  hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } });
const block = (reason) => emit({ decision: 'block', reason });

const cwd = str(input.cwd) ?? process.cwd();
// `probe` (012): how busy the machine is and how fast a fixed workload runs, so a load test can say when
// other processes disturbed it. `node:os` and `node:crypto` only; synchronous.
const cpuTimes = () => os.cpus().reduce((a, c) => {
  const t = Object.values(c.times).reduce((x, y) => x + y, 0);
  return { idle: a.idle + c.times.idle, total: a.total + t };
}, { idle: 0, total: 0 });
function probeReading() {
  const a = cpuTimes();
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  const b = cpuTimes();
  const total = b.total - a.total;
  const busy = total > 0 ? Math.min(100, Math.max(0, Math.round((1 - (b.idle - a.idle) / total) * 100))) : 0;
  const buf = Buffer.alloc(1024 * 1024, 7);
  const runs = [];
  for (let i = 0; i < 5; i++) {
    const t0 = process.hrtime.bigint();
    for (let j = 0; j < 64; j++) createHash('sha256').update(buf).digest();
    runs.push(Number(process.hrtime.bigint() - t0) / 1e6);
  }
  runs.sort((x, y) => x - y);
  return { busy, ms: Math.round(runs[2] * 100) / 100 };
}
function noisyLines(start, end) {
  const out = [];
  const worst = Math.max(start.busy, end.busy);
  if (worst >= 10) out.push(`noisy: other processes used ${worst}% of the machine (10% or more)`);
  if (end.ms >= start.ms * 1.2) out.push(`noisy: the fixed probe ran ${Math.round((end.ms / start.ms - 1) * 100)}% slower at the end than at the start (20% or more)`);
  return out;
}
if (mode === 'probe') {
  let start = null;
  if (args.length) {
    const parts = args[0] === '--since' && args.length === 2 ? args[1].split(',') : null;
    const nums = parts && parts.length === 2 && parts.every((x) => /^\d+(\.\d+)?$/.test(x.trim())) ? parts.map(Number) : null;
    if (!nums || !(nums[1] > 0)) projectRefuse('--since takes two non-negative numbers, busy percent and probe ms, as --since <busy>,<ms>; the second above 0');
    start = { busy: nums[0], ms: nums[1] };
  }
  const end = probeReading();
  const lines = [`probe: busy ${end.busy}% probe ${end.ms} ms${start ? ` (start: busy ${start.busy}%, probe ${start.ms} ms)` : ''}`];
  if (start) lines.push(...noisyLines(start, end));
  projectSay(lines.join('\n'), 0);
}
// Most calls come from outside any Spec Kit repo: the settings.json gates run on every Skill and Agent
// call in every repo. The repo's root is the working directory or an ancestor of it, so when none of them
// holds .specify/ the answer needs no git process. A GIT_DIR or GIT_WORK_TREE can put the work tree
// elsewhere, so git decides then, as it does when the directory cannot be resolved.
function specifyAbove(dir) {
  if (process.env.GIT_DIR || process.env.GIT_WORK_TREE) return true;
  let d;
  try { d = fs.realpathSync.native(path.resolve(dir)); } catch { return true; }
  for (;;) {
    if (fs.existsSync(path.join(d, '.specify'))) return d;
    const up = path.dirname(d);
    if (up === d) return false;
    d = up;
  }
}
// Every hook mode stays silent outside a Spec Kit repo; the project mode is asked a question and says no.
const notSpecKit = () => (CLI ? projectRefuse('no .specify/ in this repository.') : process.exit(0));
const specDir = specifyAbove(cwd);
if (!specDir) notSpecKit();
// One git process for the work tree's root and the git directory every worktree shares.
// #215: a global config git may not read (a sandbox that denies ~/.gitconfig) fails every git command
// on git 2.56, and a failed call here read as "no repo", so every mode let the action through in
// silence. Then the repo is read without the global and system config, which git could not use
// anyway: NUL on Windows, where git refuses Node's \\.\nul. A Spec Kit folder git still cannot read,
// though a .git sits beside its .specify/, gets a visible no-decision instead of silence.
// #433: the git spawn costs about 20 ms a hook call on Windows. When .git sits beside .specify/ and no other .git
// lies between the working directory and it, the two directories are read from the file system: a .git directory,
// or a .git file naming a linked worktree's or a submodule's git dir (whose commondir file names the shared one).
// Anything else (no .git there, a nested repo, GIT_DIR, an unreadable file) asks git as before.
function fsRepoDirs() {
  if (typeof specDir !== 'string') return null;
  try {
    let d = fs.realpathSync.native(path.resolve(cwd));
    while (d !== specDir) {
      if (fs.existsSync(path.join(d, '.git'))) return null;
      const up = path.dirname(d);
      if (up === d) return null;
      d = up;
    }
    const dotGit = path.join(specDir, '.git');
    const st = fs.statSync(dotGit);
    let gitDir = dotGit;
    if (st.isFile()) {
      const m = /^gitdir: (.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'));
      if (!m) return null;
      gitDir = path.resolve(specDir, m[1].trim());
    } else if (!st.isDirectory()) return null;
    const named = path.join(gitDir, 'commondir');
    const common = fs.existsSync(named) ? path.resolve(gitDir, fs.readFileSync(named, 'utf8').trim()) : gitDir;
    // A HEAD git would refuse (#215's damaged repo) goes to git, which says so.
    if (!/^(ref: refs\/\S+|[0-9a-f]{40}|[0-9a-f]{64})\s*$/.test(fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8'))) return null;
    // #215: a global config that exists but cannot be read fails every git command on Windows; the later calls
    // then need the same fallback repoDirs() sets after a failed rev-parse.
    const home = process.env.HOME || process.env.USERPROFILE || os.homedir();
    const globals = process.env.GIT_CONFIG_GLOBAL ? [process.env.GIT_CONFIG_GLOBAL]
      : [path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'git', 'config'), path.join(home, '.gitconfig')];
    for (const f of globals) {
      try { fs.readFileSync(f); } catch (e) {
        if (e?.code !== 'ENOENT' && e?.code !== 'ENOTDIR') { process.env.GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : os.devNull; process.env.GIT_CONFIG_NOSYSTEM = '1'; break; }
      }
    }
    const slash = (p) => fs.realpathSync.native(p).split(path.sep).join('/');
    return [slash(specDir), slash(common), slash(gitDir)];
  } catch { return null; }
}
function repoDirs() {
  const fast = fsRepoDirs();
  if (fast) return fast;
  const args = ['-c', 'core.quotepath=off', 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir', '--git-dir'];
  const once = () => {
    try { return { out: execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) }; } catch (e) {
      return { err: String(e?.stderr ?? e?.message ?? '') };
    }
  };
  let r = once();
  if ('err' in r && /reading the configuration files|unable to access/.test(r.err)) {
    process.env.GIT_CONFIG_GLOBAL = process.platform === 'win32' ? 'NUL' : os.devNull;
    process.env.GIT_CONFIG_NOSYSTEM = '1';
    r = once();
  }
  if ('out' in r) return lines(r.out.trim());
  if (/not a git repository/i.test(r.err) && !(typeof specDir === 'string' && fs.existsSync(path.join(specDir, '.git')))) return [];
  const why = r.err.trim().split(/\r?\n/).filter(Boolean).pop() || 'git failed';
  if (CLI) projectRefuse(`git could not read the repository here (${why}).`);
  return emit({ systemMessage: `speckit-team: ${mode} could not read the git repository here (${why}); no decision made.` });
}
// #444: the third is the worktree's own git dir, which the fast track's records use.
const [root, commonDir, ownGitDir] = repoDirs();
if (!root || !commonDir || !fs.existsSync(path.join(root, '.specify'))) notSpecKit();
inSpecKitRepo = true;

// #228: the drift check, a second file beside this script, loaded only by the modes that can close
// spec-gatekeeper's report: `ends --record`, and `gate` and `lane role`, which close a skill-agents role; and
// by test-writer's `ends`, for the half of it that reads the tasks alone (#315).
// Loaded here, inside a Spec Kit repo, so no other repo pays for it. A missing or broken file is kept as
// the error, and APPROVED is then recorded with a message that the check did not run (constitution II).
// #336: `gate` closes a role only at a Skill call; it also runs on every tool call of test-writer and
// implementer, which never need the module.
const driftModule = mode === 'ends' || (mode === 'gate' && event === 'PreToolUse' && input.tool_name === 'Skill')
  || (mode === 'lane' && (args[0] === 'role' || input.agent_type === 'architect'))
  ? await import(new URL('./speckit-drift.mjs', import.meta.url).href).catch((e) => e) : null;
// The active feature's drift: { problems }, or { failed } when the check could not run. Without `spec`, only the
// IDs its ticked test tasks cite, which is all a round's test-writer owes.
function driftOf(feat, spec = true) {
  if (typeof driftModule?.drift !== 'function') return { failed: driftModule?.message ?? 'speckit-drift.mjs has no drift()' };
  const t = spec ? teamOf() : null;
  const testFirst = spec && (!t || (t.roles.includes('test-writer') && t.roles.includes('implementer')));
  try { const r = driftModule.drift(root, { feature: feat, spec, testFirst }); return { problems: r.problems, unchecked: r.unchecked ?? [] }; } catch (e) { return { failed: e?.message ?? String(e) }; }
}
// #465: the requirements of the feature's spec.md no test task of its tasks.md cites or excuses; [] when the check cannot run.
function plannedOf(feat) {
  try { return typeof driftModule?.planned === 'function' ? driftModule.planned(root, feat) : []; } catch { return []; }
}
const planRefusal = (ids) => `Plan check: tasks.md leaves ${ids.join(', ')} of spec.md with no test task. Cite each on a test task that names `
  + 'its test file, or give the task that covers it "No test: <reason>" (a process or docs rule), then finish. '
  + 'Found now, it costs one edit; at spec-gatekeeper it costs a new audit and a round (#465).';
// #482: the unticked task IDs of tasks.md that an architect report's `Round <n>:` lines leave out, in task order. None for a
// report with no Round line: a revision that leaves tasks.md alone gives none. A range (`T002-T004`, `T002 to T004`) names
// every ID in it.
function roundGaps(feat, report) {
  if (!feat || typeof report !== 'string') return [];
  const rounds = report.split('\n').filter((l) => /\bRound\s*\d+\s*:/.test(l)).join(' ');
  if (!rounds) return [];
  const named = new Set(rounds.match(/\bT\d{3,}\b/g) ?? []);
  for (const m of rounds.matchAll(/\bT(\d{3,})\s*(?:-|–|to|\.\.)\s*T(\d{3,})\b/g)) {
    for (let k = Number(m[1]); k <= Number(m[2]) && k - Number(m[1]) < 1000; k++) named.add(`T${String(k).padStart(m[1].length, '0')}`);
  }
  const open = [...readOr(path.join(root, feat, 'tasks.md'), '').matchAll(/^\s*[-*]\s+\[ \]\s+(T\d{3,})\b/gm)].map((m) => m[1]);
  return [...new Set(open)].filter((id) => !named.has(id));
}
const roundRefusal = (ids) => `Round check: the \`Round <n>:\` lines of your report leave out ${ids.join(', ')} of tasks.md, so the main `
  + 'session would have to read tasks.md to build them. Name every task ID in one round\'s stub, red or green list, then send '
  + 'the report again (#482).';
// #235: besides the cited IDs of test tasks, every FR of spec.md must be in a test line naming the feature's number.
// #606: a test-first finding is commit order, which no test and no code change can fix: it is a reason of its own, owned
// by the user, never filed under the requirements no test holds (whose owner, test-writer, could do nothing with it).
const TEST_FIRST_PROBLEM = /: Test-first check: /;
const driftRefusal = (name, problems) => {
  const held = problems.filter((p) => !TEST_FIRST_PROBLEM.test(p));
  const order = problems.filter((p) => TEST_FIRST_PROBLEM.test(p));
  return [
    held.length ? `${name}'s APPROVED is refused: requirements that no test holds (the drift check: each ID a test `
      + 'task cites must be in one of its test files, and every FR of spec.md in a test line naming the feature\'s number, '
      + `as test-writer writes "001 FR-002" in a test's name or a comment):\n${held.join('\n')}\n`
      + 'A requirement no test holds cannot be approved, whatever argument covers it. Report each as a rejection reason '
      + '(owner: test-writer, who adds the test, or the ID to the test that already covers it) and end with REJECTED.' : null,
    order.length ? `${name}'s APPROVED is refused: the test-first check (constitution I) read the feature's commits and found `
      + `production code committed before its failing tests:\n${order.join('\n')}\n`
      + 'Commit order is history: no test and no code change fixes it, so it is neither test-writer\'s nor implementer\'s. '
      + 'Report it as a rejection reason (owner: the user, who decides whether to rewrite the branch so the tests come first '
      + 'or to hand it over with the finding standing) and end with REJECTED.' : null,
  ].filter(Boolean).join('\n\n');
};
// #573: the code spec-gatekeeper's gates ran on but no commit holds: files changed in the tree it started on (its
// start record) and still uncommitted now. Not Markdown, specs/, .specify/ or an assistant's folder (.claude/, .codex/, .agents/), which no gate runs as code. An
// untracked file counts unless it is build or test output (coverage/, dist/, junit*.xml), editor or OS state (.vscode/,
// .idea/, .DS_Store) or a log: a missed `git add` counts. A lockfile an earlier gatekeeper run of the feature wrote is
// kept with its hash in gate-output/ and does not count while it is as that run left it, hashed at this start; nor does
// one the gates write after the start, which is not in the start record. spec-gatekeeper's record is its own, written at
// SubagentStart and again at a resumed agent's first tool call: `lane none`, a Stop hook of the same agent, removes the
// shared one.
const gateStartFile = (key) => path.join(stateDir, 'agents', `${key}.gate-start.json`);
const gateOutputFile = (feat) => path.join(stateDir, 'gate-output', `${path.basename(feat)}.json`);
const NOT_GATED = (rel) => /\.(md|markdown)$/i.test(rel) || /^(specs|\.specify|\.claude|\.codex|\.agents)\//.test(rel);
const OUTPUT_PATH = /(^|\/)(coverage|\.nyc_output|htmlcov|test-results|\.pytest_cache|__pycache__|\.tox|\.gradle|\.cache|dist|build|target)\/|(^|\/)(junit[^/]*|TEST-[^/]*)\.xml$|\.(tsbuildinfo|lcov)$|(^|\/)\.coverage$/;
const NOT_CODE_UNTRACKED = (rel) => OUTPUT_PATH.test(rel) || /(^|\/)(\.vscode|\.idea|\.vs|\.fleet|\.history|\.venv|venv|node_modules)\//.test(rel)
  || /(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(rel) || /\.(log|tmp|swp|swo|bak|orig|rej)$/i.test(rel);
const LOCKFILE = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|Cargo\.lock|poetry\.lock|uv\.lock|Pipfile\.lock|composer\.lock|Gemfile\.lock|go\.sum|gradle\.lockfile|packages\.lock\.json)$/;
const validStart = (base) => base && typeof base === 'object' && Array.isArray(base.dirty) && base.dirty.every((r) => typeof r === 'string');
// spec-gatekeeper's start: the shared record plus the hash of each lockfile already changed.
function gateStartRecord() {
  const start = startRecord();
  if (start?.dirty) start.locks = Object.fromEntries(start.dirty.filter((rel) => LOCKFILE.test(rel)).map((rel) => [rel, stateOf(rel)]));
  return start;
}
const gateOutput = (feat) => {
  const m = readState(gateOutputFile(feat));
  return m && m.files && typeof m.files === 'object' && !Array.isArray(m.files) ? m.files : {};
};
const startLock = (base, rel) => (base.locks && typeof base.locks === 'object' ? base.locks[rel] : undefined);
// A lockfile as an earlier run left it, when this run started.
const leftByGates = (base, wrote, rel) => typeof wrote[rel] === 'string' && wrote[rel] === startLock(base, rel);
// { files }; { unreadable } when a start record exists but cannot be read; { missing } without one; { unlisted } when
// git cannot list what is uncommitted now.
function uncommittedAtStart(base, feat) {
  if (base === undefined) return { missing: true };
  if (!validStart(base)) return { unreadable: true };
  const wrote = gateOutput(feat);
  const before = base.dirty.filter((rel) => !NOT_GATED(rel) && !leftByGates(base, wrote, rel));
  if (!before.length) return { files: [] };
  const changed = changedSince('HEAD');
  if (!changed) return { unlisted: true };
  const now = new Set(changed);
  const untracked = new Set(lines(git(root, 'ls-files', '--others', '--exclude-standard')));
  return { files: before.filter((rel) => now.has(rel) && !(untracked.has(rel) && NOT_CODE_UNTRACKED(rel))).sort() };
}
// The lockfiles this run's gates wrote, with their hash now, for the feature's next run: one changed since this start,
// or one an earlier run left that this run started from (its gates may write it again).
function keepGateOutput(base, feat) {
  if (!validStart(base)) return;
  const wrote = gateOutput(feat);
  const files = {};
  const changed = changedSince('HEAD');
  // Unknown, so the record of the run before stays.
  if (!changed) return;
  for (const rel of changed) {
    if (!LOCKFILE.test(rel) || (base.dirty.includes(rel) && !leftByGates(base, wrote, rel))) continue;
    const h = stateOf(rel);
    if (h) files[rel] = h;
  }
  const f = gateOutputFile(feat);
  try {
    if (Object.keys(files).length) writeJson(f, { feature: feat, files, at: new Date().toISOString() });
    else fs.rmSync(f, { force: true });
  } catch { /* the next run is refused for them, and says so */ }
}
const listed = (files) => (files.length > 10 ? `${files.slice(0, 10).join(', ')} and ${files.length - 10} more` : files.join(', '));
const uncommittedRefusal = (name, files) => `${name}'s APPROVED is refused: the working tree held uncommitted changes when it started, so its `
  + `gates ran on code no commit holds: ${listed(files)}. A gate run on files the change does not contain says nothing about the `
  + 'change. Report the gates as not run (owner: the main session, which asks the user whether those files belong to the change, '
  + 'commits them if they do and stashes them if not, then runs spec-gatekeeper again) and end with REJECTED.';
const uncommittedUnread = (name, why = 'its start record is unreadable') => `speckit-team: the uncommitted-tree check could not run for ${name}: ${why}, `
  + 'so APPROVED is recorded without knowing whether its gates ran on uncommitted code (#573).';
// #315, #316: test-writer's RED or FIXED while a ticked test task cites an ID none of its test files holds.
const citedRefusal = (word, problems) => `Your ${word} leaves requirements a ticked test task cites in none of its test files:\n${problems.join('\n')}\n`
  + 'Put each ID in the name or a comment of the test that holds it, after the feature\'s number ("001 FR-002"); '
  + 'on a test the task says to keep, as a comment. A task that is not yours: leave it and say so. Then send the full report.';
const citedStands = (name, word, problems) => `speckit-team: ${name} reported ${word} with cited requirements no test names: ${problems.join('; ')}. `
  + 'spec-gatekeeper\'s APPROVED is refused while they stand.';
const citedUnchecked = (name, word, failed) => `speckit-team: the cited-ID check could not run (${failed}), so ${name}'s ${word} goes on without it.`;
// #371: a spec whose FR IDs the check cannot read as requirements, #572: a missing test path a shallow clone cannot
// place, #578: a test-first check whose history stops at a shallow boundary, and #580: one with no commit adding the
// feature's spec.md, are recorded, and the user told so.
const driftPartly = (name, unchecked) => `speckit-team: ${name}'s APPROVED is recorded without part of the drift check: ${unchecked.join('; ')}`;
const citedPartly = (name, word, unchecked) => `speckit-team: ${name}'s ${word} goes on without part of the cited-ID check: ${unchecked.join('; ')}`;
const driftUnchecked = (name, failed) => `speckit-team: the drift check could not run (${failed}), so ${name}'s APPROVED is `
  + 'recorded without it. Reinstall the team (node install.mjs) to put speckit-drift.mjs beside the hook.';

// The valid project names under .specify/projects/, sorted; symlinked entries are not projects.
function projectNames() {
  try {
    return fs.readdirSync(path.join(root, PROJECTS_DIR), { withFileTypes: true })
      .filter((e) => e.isDirectory() && PROJECT_NAME.test(e.name)).map((e) => e.name).sort();
  } catch { return []; }
}
// A project's block (contracts/project.md, section 3) or why there is none. Symlinks are never
// followed: a project is files in this repository.
function renderProject(name) {
  const refused = (why) => ({ refused: `${why} Projects: ${projectNames().join(', ') || 'none'}.` });
  if (typeof name !== 'string' || !PROJECT_NAME.test(name)) return refused(`${name} is not a project name: letters, digits, - and _ only.`);
  const rel = `${PROJECTS_DIR}/${name}`;
  let entry;
  try { entry = fs.readdirSync(path.join(root, PROJECTS_DIR), { withFileTypes: true }).find((e) => e.name === name); } catch { /* no projects */ }
  if (entry?.isSymbolicLink()) return refused(`${rel} is a symlink; a project must be a directory in the repository.`);
  if (!entry?.isDirectory()) return refused(`no project ${name} in ${PROJECTS_DIR}/; create it with --init.`);
  const dir = path.join(root, rel);
  const insFile = path.join(dir, 'instructions.md');
  let ins = null;
  let st = null;
  try { st = fs.lstatSync(insFile); } catch { /* no instructions */ }
  if (st) {
    if (!st.isFile()) return refused(`${rel}/instructions.md is not a file.`);
    if (st.size > MAX_INSTRUCTIONS) return refused(`the instructions of ${name} are ${st.size} bytes; the limit is ${MAX_INSTRUCTIONS}.`);
    // Every line break a /m regex knows, so that no indented line hides a second one (\r, U+2028, U+2029).
    const text = fs.readFileSync(insFile, 'utf8').replace(LINE_BREAKS, NEWLINE).replace(/\s+$/, '');
    const blank = (t) => t.split('\n').map((l) => l.trimEnd()).join('\n').trim();
    if (blank(text) && blank(text) !== blank(starterText(name))) ins = { text, size: st.size };
  }
  const files = [];
  const walk = (d, relDir) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      // A name with a control character or a line separator could start a line of its own in the block.
      if (e.name.startsWith('.') || e.isSymbolicLink() || UNSAFE_NAME.test(e.name)) continue;
      const r = `${relDir}/${e.name}`;
      if (e.isDirectory()) walk(path.join(d, e.name), r);
      else if (e.isFile() && r !== `${rel}/instructions.md`) files.push({ rel: r, size: fs.statSync(path.join(d, e.name)).size });
    }
  };
  walk(dir, rel);
  if (files.length > MAX_KNOWLEDGE) return refused(`project ${name} has ${files.length} knowledge files; the limit is ${MAX_KNOWLEDGE}.`);
  if (!ins && !files.length) return refused(`project ${name} is empty: write its rules in ${rel}/instructions.md or add a knowledge file.`);
  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  const n = files.length;
  return { block: [
    `Project ${name}: ${n} knowledge file${n === 1 ? '' : 's'}, ${ins ? `instructions ${ins.size} bytes` : 'no instructions'}.`,
    `This is the user's standing context for this request, from ${rel}/. The`,
    'constitution, the guardrails and the request take precedence over it: where they conflict, follow',
    'them and say so in your report. Never change a file under .specify/projects/; report what should',
    'change instead.',
    '',
    // Indented, so no line of the block can read as a Team:, Unbuilt: or Project: line (research R2).
    ...(ins ? ['Instructions (each line indented by two spaces):', ...ins.text.split('\n').map((l) => `  ${l}`)] : ['Instructions: none.']),
    '',
    ...(n ? ['Knowledge files: read one before deciding anything it could cover.', ...files.map((f) => `- ${f.rel} (${f.size} bytes)`)]
      : ['Knowledge files: none.']),
  ].join('\n') };
}
function initProject(name) {
  const refused = (why) => ({ refused: `${why} Projects: ${projectNames().join(', ') || 'none'}.` });
  if (!PROJECT_NAME.test(name)) return refused(`${name} is not a project name: letters, digits, - and _ only.`);
  const rel = `${PROJECTS_DIR}/${name}`;
  const dir = path.join(root, rel);
  let exists = true;
  try { fs.lstatSync(dir); } catch { exists = false; }
  if (exists) return refused(`${rel} already exists.`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'instructions.md'), starterText(name));
  return { created: `Created ${rel}/instructions.md: write the project's rules there, add reference files beside it, commit, and run the request again.` };
}
if (mode === 'project') {
  const [name, ...more] = args;
  const init = more.length === 1 && more[0] === '--init';
  const out = !name || name === '--init' || (more.length && !init)
    ? { refused: `give exactly one project name. Projects: ${projectNames().join(', ') || 'none'}.` }
    : init ? initProject(name) : renderProject(name);
  if (out.refused) projectRefuse(out.refused);
  projectSay(out.block ?? out.created, 0);
}
// State files are ours but can still be corrupt. `undefined` = missing, `null` = unreadable.
// #583: on Windows a state file another process is renaming over, or holds without sharing, refuses an open for a
// moment (EPERM, EBUSY); read as missing, an audit verdict would be no PASS. It is read again for up to 250 ms.
// `pause` is not defined yet at this function's first calls, so it waits inline.
function readState(f) {
  let text;
  for (const until = Date.now() + 250; ;) {
    try { text = fs.readFileSync(f, 'utf8'); break; } catch (e) {
      const busy = process.platform === 'win32' && (e?.code === 'EPERM' || e?.code === 'EBUSY' || e?.code === 'EACCES');
      if (!busy || Date.now() >= until) { text = undefined; break; }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2 + Math.floor(Math.random() * 6));
    }
  }
  if (text === undefined) return undefined;
  try { return JSON.parse(text); } catch { return null; }
}


// What is wrong with the agent and hooks files of these roles in an install folder, against the hashes its record holds; null
// for nothing. For a host whose roles carry their own hooks (Antigravity).
function roleFilesProblem(home, build, roles) {
  const rec = readState(path.join(home, 'hooks', 'speckit-agents.install.json'));
  if (!rec || typeof rec !== 'object' || !rec.files || typeof rec.files !== 'object' || rec.build !== build) return 'the install record (hooks/speckit-agents.install.json) is missing, unreadable or of another build';
  const bad = roles.flatMap((r) => [`agents/${r}.md`, `agents/${r}-hooks.json`]).filter((rel) => {
    try { return createHash('sha256').update(fs.readFileSync(path.join(home, rel))).digest('hex') !== rec.files[rel]; } catch { return true; }
  });
  return bad.length ? `${bad.join(', ')} ${bad.length > 1 ? 'are' : 'is'} missing or not as installed` : null;
}

// 011 FR-007: `role`, the one command of a host whose hooks are global to every session and cannot be tied to an
// agent (Codex). It finds the acting role in the payload's agent_type and runs the commands that role's Claude Code
// frontmatter has for the event, and for every caller the commands Claude Code's settings.json gets; both come from
// speckit-roles.json, which the installer writes beside the hook from agents/*.md and SETTINGS_GATES (data-model.md of
// feature 011). One command goes on in this process as if it had been the command line; several run one child each, in
// order, and the first refusal wins. An agent the team does not know matches no role command and is left alone.
if (mode === 'role' && !inputProblem) {
  const selfFile = fileURLToPath(import.meta.url);
  const manifestFile = path.join(path.dirname(selfFile), 'speckit-roles.json');
  const selfBuild = /managed by install\.mjs \(speckit-agents \S+, build ([0-9a-f]{12})\)/.exec(readOr(selfFile, ''))?.[1] ?? null;
  const manifest = readState(manifestFile);
  const plain = (o) => o && typeof o === 'object' && !Array.isArray(o);
  const usable = plain(manifest) && plain(manifest.roles) && (!selfBuild || manifest.build === selfBuild);
  const acting = str(input.agent_type);
  const teamAgents = [...TEAM_ROLES, 'patcher'];
  if (event === 'PreToolUse' && teamAgents.includes(acting) && str(input.host_unreadable)) {
    deny(`speckit-team: ${acting}'s call cannot be checked: ${input.host_unreadable} could not be read, so it was not run. `
      + 'Make the change with one patch that names its files, or one file at a time.');
  }
  // A launch whose agent cannot be read, from the main session: refused when it names a team agent anywhere.
  if (event === 'PreToolUse' && !acting && input.tool_name === 'Agent' && str(input.host_unreadable) && teamAgents.some((r) => (str(input.tool_input?.raw) ?? '').includes(r))) {
    deny(`speckit-team: this launch cannot be checked: ${input.host_unreadable} could not be read, so it was not run. Launch one agent, by its name.`);
  }
  if (event === 'PreToolUse' && teamAgents.includes(acting) && input.host_typed === true) {
    deny(`speckit-team: ${acting} may not type into a running command: what the text does there cannot be checked. Run the step as one command that needs no input.`);
  }
  // FR-010: a team role reviews or builds from its prompt alone. A launch that hands it this conversation is refused.
  if (event === 'PreToolUse' && input.tool_name === 'Agent') {
    const launching = str(input.tool_input?.subagent_type);
    if ((teamAgents.includes(launching) && input.tool_input?.fork_context === true) || (!launching && teamAgents.includes(acting))) {
      deny(`speckit-team: ${launching ?? acting} starts from its prompt, not from this conversation: launch it with its agent type and without fork_context.`);
    }
  }
  // 011 FR-020: on Antigravity a role's rules are in a hooks file of its own, and one that is not there, or fails, is
  // skipped without a sign (R21). So a launch goes only while the role's files are the installed ones, and leaves a note
  // that it was asked for, once nothing refused it; the role's own start leaves another. `check launch` compares them.
  if (hostEdge?.HOSTS[HOST].roleHooks && SESSION_ID.test(str(input.session_id) ?? '')) {
    const launching = event === 'PreToolUse' && !acting && input.tool_name === 'Agent' ? str(input.tool_input?.subagent_type) : null;
    const notes = path.join(commonDir, 'speckit-team', 'launched', input.session_id);
    const noted = (name, role) => {
      fs.mkdirSync(notes, { recursive: true });
      fs.writeFileSync(path.join(notes, `${name}.json`), JSON.stringify({ role, build: selfBuild, at: new Date().toISOString() }));
    };
    // The launch by its call's id, so a return that says the host refused it takes back that note and no other (#641).
    const callId = /^[\w-]{1,80}$/.test(str(input.tool_use_id) ?? '') ? input.tool_use_id : null;
    const askedName = (role) => `asked-${role}.${callId ?? 'call'}.`;
    if (event === 'PostToolUse' && !acting && input.host_refused === true && callId && teamAgents.includes(str(input.tool_input?.subagent_type))) {
      try {
        const mine = fs.readdirSync(notes).filter((n) => n.startsWith(askedName(input.tool_input.subagent_type))).map((n) => path.join(notes, n));
        const [newest] = mine.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
        if (newest) fs.rmSync(newest);
      } catch { /* the note stays, and check launch stops the run */ }
    }
    if (launching && !teamAgents.includes(launching) && teamAgents.includes(launching.trim().toLowerCase())) {
      deny(`speckit-team: launch the agent by its own name, ${launching.trim().toLowerCase()}: under another spelling its start cannot be told from another role's.`);
    }
    if (teamAgents.includes(launching)) {
      const bad = roleFilesProblem(path.dirname(path.dirname(selfFile)), selfBuild, [launching]);
      if (bad) deny(`speckit-team: ${launching} was not launched: ${bad}, so it would run without its guardrails. Reinstall the team (${reinstallHere()}) and run this again.`);
      process.on('exit', (code) => { if (code === 0 && !refusedCall) { try { noted(`${askedName(launching)}${process.pid}`, launching); } catch { /* check launch then finds none it can use, and stops the run */ } } });
    }
    if (event === 'SubagentStart' && teamAgents.includes(acting) && agentId) {
      try { noted(keyOf(agentId), acting); } catch { /* the same */ }
    }
  }
  // FR-015: the first step of both pipeline skills is a shell call of this hook's `check`. When the host's hooks are
  // in force that call passes here first, and this notes it; `check` then passes only with a fresh note of its own
  // build. A host that skipped the hooks leaves none, whatever its reason and however silently.
  if (event === 'PreToolUse' && !acting && input.tool_name === 'Bash' && /speckit-team\.mjs["']?\s+--host\s+\S+\s+check(\s|$)/.test(str(input.tool_input?.command) ?? '')) {
    try {
      const armedDir = path.join(commonDir, 'speckit-team', 'armed');
      const sid = str(input.session_id);
      fs.mkdirSync(armedDir, { recursive: true });
      fs.writeFileSync(path.join(armedDir, `${sid && SESSION_ID.test(sid) ? sid : 'session'}.json`), JSON.stringify({ build: selfBuild, host: HOST, at: new Date().toISOString() }));
    } catch { /* check then says the hooks are not in force, which is the safe reading */ }
  }
  // Antigravity's prompt hook runs before every model call. The step the user typed is judged once, and typed again it is
  // another step (data-model.md, the typed-prompt record); a record that cannot be written has it judged again.
  if (event === 'UserPromptExpansion' && str(input.host_step) && SESSION_ID.test(str(input.session_id) ?? '')) {
    const { host_step: step, host_relay: relay, ...typedInput } = input;
    const typedFile = path.join(commonDir, 'speckit-team', 'typed', `${input.session_id}.json`);
    if (readState(typedFile)?.step === step) { input = relay; event = relay.hook_event_name; } else {
      input = typedInput;
      try { fs.mkdirSync(path.dirname(typedFile), { recursive: true }); fs.writeFileSync(typedFile, JSON.stringify({ step, at: new Date().toISOString() })); } catch { /* judged again */ }
    }
  }
  // While a team role runs, a shell or write call that names no agent cannot be told from the role's own with its
  // identity dropped (spec 011, Edge Cases), so it is refused. The record is laid at the role's start, and goes at
  // its stop or when the wait for it returns.
  // Not where a payload always tells the main session from an agent.
  const runSession = str(input.session_id);
  const runningDir = !hostEdge?.HOSTS[HOST].namesSession && runSession && SESSION_ID.test(runSession) ? path.join(commonDir, 'speckit-team', 'running', runSession) : null;
  const runningFile = (id) => path.join(runningDir, `${keyOf(id)}.json`);
  if (runningDir) {
    try {
      if (event === 'SubagentStart' && teamAgents.includes(acting) && agentId) {
        fs.mkdirSync(runningDir, { recursive: true });
        fs.writeFileSync(runningFile(agentId), JSON.stringify({ role: acting, at: new Date().toISOString() }));
      }
      if (event === 'SubagentStop' && agentId) fs.rmSync(runningFile(agentId), { force: true });
      // Only the main session's wait, and only for a target its answer gives as completed: a timeout, another
      // agent's result or an answer that cannot be read leaves the record, which then goes at the role's stop.
      if (event === 'PostToolUse' && !acting && input.tool_name === 'Agent' && Array.isArray(input.tool_input?.targets)) {
        let status = null;
        try { const res = typeof input.tool_response === 'string' ? JSON.parse(input.tool_response) : input.tool_response; status = plain(res) && plain(res.status) ? res.status : null; } catch { /* unreadable: nothing is dropped */ }
        for (const id of input.tool_input.targets) {
          if (str(id) && status && plain(status[id]) && Object.hasOwn(status[id], 'completed')) fs.rmSync(runningFile(id), { force: true });
        }
      }
    } catch { /* the record is a second line of defence, never a reason to stop */ }
    // Refused by default: only launching, waiting for, messaging and closing an agent pass, by the name the host sent.
    // The names are exact (`isAgentTool`): a tool whose name only ends like one is refused with the rest.
    if (event === 'PreToolUse' && !acting && !hostEdge?.isAgentTool?.(sentTool)) {
      let live = [];
      try { live = fs.readdirSync(runningDir).map((f) => readState(path.join(runningDir, f))?.role).filter((r) => teamAgents.includes(r)); } catch { /* none */ }
      if (live.length) {
        deny(`speckit-team: ${[...new Set(live)].join(', ')} is running, and this call names no agent, so it cannot be told from that role's own. `
          + 'Wait for the role to report, then run it again.');
      }
    }
  }
  // #636: with the team in the user's folder and the project's, Codex puts neither copy of a typed skill in the request
  // (measured on 0.166.0), so the model would answer the bare words. Stopped here, since the skill's own check never runs.
  if (HOST === 'codex' && !acting && event.startsWith('UserPrompt') && /^\s*\/speckit-(team|patch|triage)(?=\s|$)|(^|\s)\$speckit-(team|patch|triage)(?![\w-])/.test(str(input.prompt) ?? '')) {
    const [a, b] = codexSkillDirs();
    if (b) block(`speckit-team: ${twoOnCodex(a, b)}`);
  }
  if (!usable) {
    // Without the manifest a team role would run with no rule at all: its calls and its launch are refused.
    const launched = input.tool_name === 'Agent' ? str(input.tool_input?.subagent_type) : null;
    const named = teamAgents.includes(acting) ? acting : teamAgents.includes(launched) ? launched : null;
    if (named && event === 'PreToolUse') {
      deny(`speckit-team: ${manifestFile.split(path.sep).join('/')} is missing, unreadable or of another build than the hook, so ${named}'s rules cannot be applied. `
        + `Reinstall the team (${reinstallHere()}) and run this again.`);
    }
    process.exit(0);
  }
  // FR-009: a host with no per-agent tool list gives a role every tool, so the role's own tools line is applied here.
  const roleTools = acting && Object.hasOwn(manifest.roles, acting) && plain(manifest.roles[acting]) && Array.isArray(manifest.roles[acting].tools) ? manifest.roles[acting].tools : null;
  if (roleTools && event === 'PreToolUse') {
    const family = str(input.tool_family) ?? str(input.tool_name);
    const writes = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'];
    // A report is never held back by the tools line, nor are the tools the host gives every agent.
    const always = ['SubagentHandback', ...(hostEdge?.HOSTS[HOST].ownTools ?? [])];
    if (!always.includes(input.tool_name) && !roleTools.includes(family) && !(writes.includes(family) && roleTools.some((t) => writes.includes(t)))) {
      const what = HOST === 'codex' && writes.includes(family) && sentTool !== family ? 'patch files' : `use ${sentTool ?? family}`;
      deny(`speckit-team: ${acting} may not ${what}: its tools are ${roleTools.join(', ')}. Do the step with those, or report that it needs another role.`);
    }
  }
  const eventKey = event === 'SubagentStop' ? 'Stop' : event;
  const subject = event === 'SubagentStart' ? acting : event === 'UserPromptExpansion' ? str(input.command_name) : str(input.tool_name);
  const matches = (e) => {
    if (e.matcher === undefined || e.matcher === null) return true;
    try { return new RegExp(`^(?:${e.matcher})$`).test(subject ?? ''); } catch { return false; }
  };
  const commands = (set) => (plain(set) && Array.isArray(set[eventKey]) ? set[eventKey] : [])
    .filter((e) => plain(e) && Array.isArray(e.args) && e.args.length && e.args.every((a) => typeof a === 'string' && a) && matches(e));
  const roleSet = acting && Object.hasOwn(manifest.roles, acting) && plain(manifest.roles[acting]) ? manifest.roles[acting].hooks : null;
  const entries = [...commands(manifest.session), ...commands(roleSet)];
  if (!entries.length) process.exit(0);
  if (entries.length === 1) [mode, ...args] = entries[0].args;
  else {
    const said = []; const context = []; let updated = null;
    for (const e of entries) {
      const r = spawnSync(process.execPath, [selfFile, ...e.args], { input: JSON.stringify(input), encoding: 'utf8' });
      const parsed = (() => { try { return { ok: true, out: r.stdout ? JSON.parse(r.stdout) : null }; } catch { return { ok: false }; } })();
      const out = parsed.out;
      if (r.status !== 0 || !parsed.ok) { said.push(`speckit-team: role could not run "${e.args.join(' ')}" for ${acting ?? 'the main session'}; that check made no decision.`); continue; }
      if (!out) continue;
      if (out.hookSpecificOutput?.permissionDecision === 'deny' || out.decision === 'block') emit(out);
      if (typeof out.systemMessage === 'string' && out.systemMessage) said.push(out.systemMessage);
      if (typeof out.hookSpecificOutput?.additionalContext === 'string' && out.hookSpecificOutput.additionalContext) context.push(out.hookSpecificOutput.additionalContext);
      if (plain(out.hookSpecificOutput?.updatedInput)) updated = out.hookSpecificOutput.updatedInput;
    }
    const all = {};
    if (said.length) all.systemMessage = said.join('\n');
    if (context.length || updated) all.hookSpecificOutput = { hookEventName: event, ...(context.length ? { additionalContext: context.join('\n\n') } : {}), ...(updated ? { updatedInput: updated } : {}) };
    if (Object.keys(all).length) emit(all);
    process.exit(0);
  }
}

// Unusable input makes no decision, so the action proceeds exactly as it did when the hook crashed,
// but the user is told instead of nothing happening silently.
const noDecision = (why) => emit({ systemMessage: `speckit-team: ${mode} got unusable input (${why}); no decision made.` });
if (inputProblem) noDecision(inputProblem);
if (WIRED[mode] && !WIRED[mode].includes(event)) {
  noDecision(`${event ? `event ${event}` : 'no hook_event_name'} is not one ${mode} is wired for`);
}
const stateDir = path.join(commonDir, 'speckit-team');
// #370: an accepted report leaves a marker per agent (result, ends-ok), so the Stop that follows its hand-back is not
// judged a second time. An agent that works again after one (resumed with SendMessage) makes a tool call first, which
// ends the old report: every marker goes, so its next report is checked and counted afresh. A refusal's own marker
// stays while no report was accepted, so a report is still sent back once, never twice. spec-auditor's verdict mode
// keeps its own reset. A report with no tool call before it is told apart by markedReport() (#394).
let gateRestart = false;
if (event === 'PreToolUse' && agentKey && str(input.tool_name) && input.tool_name !== 'SubagentHandback') {
  const marker = (m) => path.join(stateDir, 'agents', `${agentKey}.${m}`);
  try { if (input.tool_name === 'Bash') fs.rmSync(marker('untested.json'), { force: true }); } catch { /* non-blocking */ }
  if (fs.existsSync(marker('result')) || fs.existsSync(marker('ends-ok'))) {
    try {
      for (const m of ['result', 'result-asked', 'ends-ok', 'ends-asked', 'red-asked', 'cited-asked', 'untested.json', 'untested-asked', 'eol-asked']) fs.rmSync(marker(m), { force: true });
      // #573: a resumed spec-gatekeeper runs its gates again on the tree as it is now; its start is written below, once
      // the helpers it needs are defined.
      gateRestart = input.agent_type === 'spec-gatekeeper';
    } catch (e) {
      addNote(`speckit-team: ${who}'s last report could not be closed (${e.message}); its next report may go unchecked.`);
    }
  }
}

// Compare paths the way the file system will resolve them: through symlinks of the part that exists,
// and on Windows ignoring case and trailing dots and spaces in names (".GIT", ".git." are ".git").
// real() resolves symlinks, junctions and 8.3 short names of the part that exists.
// Kept for the call: a loop in a command asks for the same paths again and again (#638).
function real(p) {
  const at = path.resolve(p);
  const known = real.known ??= new Map();
  if (!known.has(at)) known.set(at, realOf(at));
  return known.get(at);
}
function realOf(p) {
  let base = p; const rest = [];
  while (!fs.existsSync(base) && path.dirname(base) !== base) { rest.unshift(path.basename(base)); base = path.dirname(base); }
  try { base = fs.realpathSync.native(base); } catch { /* keep the resolved path */ }
  return path.join(base, ...rest);
}
function canonical(p) {
  const segs = real(p).split(path.sep).map((s, i) => (i ? s.replace(/[. ]+$/, '') : s));
  const joined = segs.join('/');
  return process.platform === 'win32' ? joined.toLowerCase() : joined;
}
const gitDirs = [...new Set([path.join(root, '.git'), path.dirname(stateDir)])].map(canonical);
const inGitDir = (p) => { const c = canonical(p); return gitDirs.some((d) => c === d || c.startsWith(`${d}/`)); };

const ownRepo = new Map();
function isOwnRepo(rev) {
  if (!ownRepo.has(rev)) {
    let own = false;
    try {
      const pkg = JSON.parse(git(root, 'cat-file', 'blob', `${rev}:package.json`));
      own = !!pkg && typeof pkg === 'object' && pkg.name === 'speckit-agents';
    } catch { /* not JSON, or no such blob */ }
    ownRepo.set(rev, own);
  }
  return ownRepo.get(rev);
}
function isProtected(rel, rev = 'HEAD') {
  const hit = PROTECTED.find(([re]) => re.test(rel)) ?? (isOwnRepo(rev) ? OWN_SOURCES.find(([re]) => re.test(rel)) : undefined);
  return hit ? hit[1] : null;
}
// The repo-relative, forward-slash path of file as the file system will resolve it, null when outside.
// Both sides resolved alike: git reports the real root, Claude Code passes the path it was given,
// and a symlinked or short-named way into the repo must not read as outside it.
function repoRel(file) {
  const rel = path.relative(real(root), real(path.resolve(cwd, file))).split(path.sep).join('/');
  return rel.startsWith('..') || path.isAbsolute(rel) ? null : rel;
}
// The installed team: agents/, hooks/, skills/ and the settings files beside the running hook.
const TEAM_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
function isTeamFile(abs) {
  const c = canonical(abs); const t = canonical(TEAM_DIR);
  return ['/agents/', '/hooks/', '/skills/', '/speckit-modules/'].some((d) => c.startsWith(t + d)) || ['settings.json', 'settings.local.json', 'hooks.json', 'config.toml'].some((f) => c === `${t}/${f}`);
}
// #636: the files of it the installer wrote, for every role: one of them, a folder that holds one, or a pattern that names
// one. Installed in a repository, the team shares agents/ and skills/ with the project's own, which stay the implementer's.
// `keeps`: true for a command that changes nothing in a folder it names (mkdir), 'index' for one that changes only git's
// index (git restore --staged, git rm --cached), 'into' for a new file in the folder a pattern matches, so none of its name
// need be there.
function isInstalledFile(abs, keeps = false) {
  if (keeps === 'index') return false;
  const c = canonical(abs); const t = canonical(TEAM_DIR);
  const names = [...TEAM_ROLES, 'patcher'].join('|');
  const of = (rel) => /^(settings(\.local)?\.json|hooks\.json|config\.toml)$/.test(rel) || /^(hooks\/speckit-|speckit-modules\/)/.test(rel)
    || new RegExp(`^agents/(${names})(\\.md|\\.toml|-hooks\\.json)$`).test(rel) || /^skills\/speckit-(team|patch|triage|role-[\w-]+)(\/|$)/.test(rel);
  if (c.startsWith(`${t}/`) && of(c.slice(t.length + 1))) return true;
  const glob = /[*?[]/.test(c);
  if (!glob && c !== t && !c.startsWith(`${t}/`)) return false; // not the folders above it: `cp -r lib/. .` and `git restore .` are everyday commands
  if (!glob && keeps === true) return false;
  const entries = (rel) => { try { return fs.readdirSync(path.join(TEAM_DIR, rel)).map((n) => (rel ? `${rel}/${n}` : n)); } catch { return []; } };
  const held = ['', 'agents', 'hooks', 'skills', 'speckit-modules'].flatMap(entries).map((rel) => (process.platform === 'win32' ? rel.toLowerCase() : rel)).filter(of).map((rel) => `${t}/${rel}`);
  if (!glob) return held.some((f) => f.startsWith(`${c}/`));
  // As the shell matches: within one name, and a leading dot only where the pattern has one. A bracket reads as anything.
  const like = c.split('/').map((s) => (/^[*?[]/.test(s) ? '(?!\\.)' : '') + s.replace(/\[.*|\*+|\?|[.+^${}()|\]\\]/g, (x) => ('*['.includes(x[0]) ? '[^/]*' : x === '?' ? '[^/]' : `\\${x}`)));
  const hits = (parts, f) => new RegExp(`^${parts.join('/')}(/|$)`).test(f);
  // A pattern that goes on below an installed folder names what is in it, if anything there matches.
  const inside = (f) => { try { return fs.readdirSync(f, { recursive: true }).map((n) => canonical(path.join(f, String(n)))); } catch { return []; } };
  return held.some((f) => hits(like, f) || (like.length > f.split('/').length && hits(like.slice(0, f.split('/').length), f) && (keeps === 'into' || inside(f).some((x) => hits(like, x)))));
}

// #636: the folders another host reads a team from, the user's and this repository's. Function declarations, since the
// role dispatcher above runs before the constants below are set.
function hostTeamDirs() {
  const h = hostEdge.HOSTS[HOST];
  return [(h.userEnv && process.env[h.userEnv]) || path.join(os.homedir(), h.userDir), path.join(root, h.projectDir)];
}
// The folders whose skills Codex reads: .agents too, where a team installed for Antigravity lies (measured on 0.166.0).
function codexSkillDirs() {
  return [...hostTeamDirs(), path.join(root, '.agents')].filter((d, i, all) => hasTeamSkill(d) && all.findIndex((x) => canonical(x) === canonical(d)) === i);
}
// The command that repairs this very install, whichever folder it is in.
function reinstallHere() {
  return `node install.mjs --host ${HOST} --${HOST}-dir "${path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').split(path.sep).join('/')}"`;
}
function hasTeamSkill(dir) {
  try { return fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8').includes('speckit-agents: managed by install.mjs'); } catch { return false; }
}
function twoOnCodex(a, b) {
  const [x, y] = [a, b].map((d) => d.split(path.sep).join('/'));
  const off = (d) => `node install.mjs --host ${path.posix.basename(d) === '.agents' ? 'antigravity --antigravity-dir' : 'codex --codex-dir'} "${d}" --uninstall`;
  return `two installs of the team: ${x} and ${y}. Codex then gives the model neither copy of a typed team command. `
    + `Remove one: ${off(x)}, or ${off(y)}.`;
}

// Modules (feature 014, specs/014-context-modules-jira/contracts/module.md): a way of working the user names for a
// run, from the repository's .specify/modules/<name>.md or shipped with the team in <install dir>/speckit-modules/;
// the repository's file of a name wins. A module is guidance: its text never decides a guardrail (FR-009).
const MODULES_DIR = '.specify/modules';
const SHIPPED_MODULES = path.join(TEAM_DIR, 'speckit-modules');
const MAX_MODULE = 16384;
const MODULE_FILE = /^([A-Za-z0-9][A-Za-z0-9_-]{0,63})\.md$/;
// The modules there are, by name, sorted; a repository module hides the shipped one of its name.
function moduleNames() {
  const found = new Map();
  for (const [dir, source] of [[SHIPPED_MODULES, 'shipped'], [path.join(root, MODULES_DIR), 'repository']]) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { /* none there */ }
    for (const e of entries) {
      const m = MODULE_FILE.exec(e.name);
      if (m && (e.isFile() || e.isSymbolicLink())) found.set(m[1], source);
    }
  }
  return [...found].map(([name, source]) => ({ name, source })).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
const moduleList = () => {
  const all = moduleNames();
  return `Modules: ${all.length ? all.map((m) => `${m.name} (${m.source})`).join(', ') : 'none'}.`;
};
// A module's block (contract C4) and the roles it names, or why there is none (C2). Symlinks are never followed.
function renderModule(name) {
  const refused = (why) => ({ refused: `${why} ${moduleList()}` });
  if (typeof name !== 'string' || !PROJECT_NAME.test(name)) return refused(`${name} is not a module name: letters, digits, - and _ only.`);
  const places = [
    { rel: `${MODULES_DIR}/${name}.md`, abs: path.join(root, MODULES_DIR, `${name}.md`), source: 'repository' },
    { rel: null, abs: path.join(SHIPPED_MODULES, `${name}.md`), source: 'shipped' },
  ];
  for (const { rel, abs, source } of places) {
    let st;
    try { st = fs.lstatSync(abs); } catch { continue; }
    const shown = rel ?? `${name}.md in the team's modules`;
    if (st.isSymbolicLink()) return refused(`${shown} is a symlink; a module must be a file.`);
    if (!st.isFile()) return refused(`${shown} is not a file.`);
    if (st.size > MAX_MODULE) return refused(`module ${name} is ${st.size} bytes; the limit is ${MAX_MODULE}.`);
    const text = fs.readFileSync(abs, 'utf8').replace(LINE_BREAKS, NEWLINE);
    const front = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(text);
    const line = front?.[1].split('\n').find((l) => /^roles:/.test(l));
    const words = line ? line.slice('roles:'.length).split(',').map((w) => w.trim()).filter(Boolean) : [];
    if (!words.length) return refused(`module ${name} names no roles: give its frontmatter a roles: line.`);
    const bad = words.find((w) => !TEAM_ROLES.includes(w));
    if (bad !== undefined) return refused(`module ${name} names ${bad}, which is not a team role (${TEAM_ROLES.join(', ')}).`);
    const roles = TEAM_ROLES.filter((r) => words.includes(r));
    // The frontmatter (the roles and the installer's marker) never reaches an agent.
    const body = (front ? text.slice(front[0].length) : text).replace(/\s+$/, '');
    return { roles, source, size: st.size, block: [
      `Module ${name} (${source}): applies to ${roles.join(', ')}; ${st.size} bytes.`,
      `This is a way of working the user chose for this request, from ${rel ?? "the team's modules"}.`,
      "The constitution, the guardrails, the request and the project's instructions take precedence over it:",
      'where they conflict, follow them and say so in your report. It changes no lane and opens no gate. Never',
      'change a module file; report what should change instead.',
      '',
      // Indented, so no line of the block can read as a Team:, Unbuilt:, Project: or Module: line.
      'Module text (each line indented by two spaces):',
      ...body.split('\n').map((l) => `  ${l}`),
    ].join('\n') };
  }
  return refused(`no module ${name} in ${MODULES_DIR}/ or the team's modules.`);
}
if (mode === 'module') {
  if (args.length > 1) projectRefuse(`give at most one module name. ${moduleList()}`);
  if (!args.length) projectSay(moduleList(), 0);
  const out = renderModule(args[0]);
  if (out.refused) projectRefuse(out.refused);
  projectSay(out.block, 0);
}

// A line that is not a valid regex leaves the test lanes undecidable: scope denies and lane says it
// could not run, instead of crashing, which would let every write through. A line starting `!` takes the paths
// it matches out of the tests, after every pattern that adds, built-in or not (#372): a production folder named
// testing/, fixtures/, spec/ or e2e/. A bare `!` would take out every path, so it is a bad line too.
function parseTestPaths(text) {
  const patterns = [...TEST_PATTERNS]; const drops = []; const bad = [];
  text.split('\n').forEach((l, i) => {
    const t = l.trim();
    if (!t || t.startsWith('#')) return;
    const drop = t.startsWith('!');
    const src = drop ? t.slice(1).trim() : t;
    try {
      if (!src) throw new Error('empty');
      (drop ? drops : patterns).push(new RegExp(src));
    } catch { bad.push(`.specify/test-paths line ${i + 1} \`${t}\``); }
  });
  const isTest = (rel) => patterns.some((re) => re.test(rel)) && !drops.some((re) => re.test(rel));
  return { isTest, bad: bad.length ? `${bad.join(', ')} ${bad.length > 1 ? 'are not valid regular expressions' : 'is not a valid regular expression'}` : null };
}
// Read once per run, from the working tree.
const testPaths = parseTestPaths(readOr(path.join(root, '.specify', 'test-paths'), ''));
const isTest = testPaths.isTest;
// The same patterns as committed at a revision: the fast track measures with the rules the run started under.
const testsAtMemo = new Map();
function testsAt(rev) {
  if (!testsAtMemo.has(rev)) {
    const t = parseTestPaths(git(root, 'cat-file', 'blob', `${rev}:.specify/test-paths`) ?? '');
    testsAtMemo.set(rev, { isTest: t.isTest, bad: t.bad });
  }
  return testsAtMemo.get(rev);
}
const isLoadTest = (rel) => isTest(rel) && LOAD_PATTERNS.some((re) => re.test(rel));
// #418: a load test that says load only through a directory and is in commit `at` may be a functional test of a
// module named load, so the lane leaves it alone; a new file there, or one whose own name says load, stays in.
const oldDirLoad = (rel, at) => isLoadTest(rel) && !LOAD_PATTERNS.some((re) => re.test(rel.split('/').pop()))
  && git(root, 'cat-file', '-e', `${at}:${rel}`) !== null;
const inLane = (rule, rel) => (rule === 'load' ? !SPECKIT_CONFIG.test(rel) && (isLoadTest(rel) || LOAD_RECORD.test(rel)) : rule === 'tests' ? !SPECKIT_CONFIG.test(rel) && (isTest(rel) || TASKS_FILE.test(rel)) : !isTest(rel) && !SPECKIT_CONFIG.test(rel));
// A prefix ending in / is a directory; anything else must match the whole path.
const inPrefixes = (prefixes, rel) => prefixes.some((p) => rel === p || (p.endsWith('/') && rel.startsWith(p)));

// The active feature as a repo-relative path. Spec Kit accepts an absolute feature_directory too;
// joined under the root as-is it named four missing files, and that fingerprint never went stale.
// Anything that is not a path inside the repo is no feature, which keeps the gate closed.
function feature() {
  let dir;
  try { dir = str(JSON.parse(readOr(path.join(root, '.specify', 'feature.json'), '')).feature_directory); } catch { return null; }
  if (!dir) return null;
  const rel = path.relative(real(root), real(path.resolve(root, dir))).split(path.sep).join('/');
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : null;
}

// Ticking a task checkbox must not invalidate the audit, so checkbox state is normalised away.
function fingerprint(feat) {
  const files = ['.specify/memory/constitution.md', `${feat}/spec.md`, `${feat}/plan.md`, `${feat}/tasks.md`];
  const h = createHash('sha256');
  for (const f of files) {
    const text = readOr(path.join(root, f), '<missing>')
      .replace(/\r\n/g, '\n').replace(/^(\s*[-*]\s+\[)[xX ](\])/gm, '$1 $2');
    // A role that writes a whole file back may drop or double its last newline, which changes no line of it.
    h.update(`${f}\0${text === '<missing>' ? text : `${text.replace(/\n+$/, '')}\n`}\0`);
  }
  return h.digest('hex').slice(0, 16);
}
// #506: a run with no feature directory (a team without product-owner, such as --team build) keeps its retry count
// and the gatekeeper's word under the branch the skill switched to, so neither guardrail is silently off. Never on
// main or master, nor a detached HEAD: those are no run of their own. One git call, only when there is no feature.
function branchKey() {
  const b = git(root, 'symbolic-ref', '--quiet', '--short', 'HEAD');
  if (!b || b === 'main' || b === 'master') return null;
  return `no-feature/${b.replace(/[^A-Za-z0-9._-]+/g, '-')}`;
}
const runFeature = () => feature() ?? branchKey();
const verdictFile = (feat) => path.join(stateDir, 'verdicts', `${path.basename(feat)}.json`);
const baseFile = (id) => path.join(stateDir, 'agents', `${id}.json`);
// #587: left by `lane` when it removes an agent's record after its check, so a later Stop with no new start (a resumed
// agent, a report sent back) is not taken for a start that never ran.
const laneDoneFile = (id) => path.join(stateDir, 'agents', `${id}.lane-done`);
const retryFile = (feat) => path.join(stateDir, 'retries', `${path.basename(feat)}.json`);
// #376: the retry record is read, added to and written back by every implementer's report. Two reports at once (slices
// built side by side) each read the old list and one RED was lost, so the change runs under a lock file created with
// wx, and the record is written to a temporary file and renamed over, so a reader never meets half a file. A lock
// older than LOCK_STALE_MS was left by a process that died, and is taken over. One not freed within LOCK_WAIT_MS is
// waited out no longer: the change runs unlocked, as before #376, and says so.
const LOCK_WAIT_MS = 3000;
const LOCK_STALE_MS = 10000;
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
function locked(f, fn) {
  const lock = `${f}.lock`;
  fs.mkdirSync(path.dirname(f), { recursive: true });
  let held = false;
  for (const until = Date.now() + LOCK_WAIT_MS; !held && Date.now() < until;) {
    try { fs.writeFileSync(lock, String(process.pid), { flag: 'wx' }); held = true; } catch (e) {
      if (e?.code !== 'EEXIST') break;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > LOCK_STALE_MS) { fs.rmSync(lock, { force: true }); continue; } } catch { /* freed meanwhile */ }
      pause(10 + Math.floor(Math.random() * 20));
    }
  }
  if (!held) addNote(`speckit-team: ${lock} was not freed within ${LOCK_WAIT_MS} ms, so the retry count was changed without it; a RED reported at the same moment may be lost.`);
  try { return fn(); } finally { if (held) fs.rmSync(lock, { force: true }); }
}
// A record another process may read while it is rewritten (the team record, read by a background agent's gate while
// the main session launches the next agent): written whole by a rename, so a reader finds the old or the new one.
function writeJsonAtomic(f, obj, waitMs = 3000) {
  const tmp = `${f}.${process.pid}.tmp`;
  writeJson(tmp, obj);
  // Windows refuses a rename over a file another process holds open without delete sharing, as a reader polling it
  // does: try again, with a jittered pause, for up to waitMs (#583: a fixed 21 tries gave up under 8 parallel
  // launches). Elsewhere a refused rename is permanent. A write under locked() waits less, so the lock is not held long.
  const until = Date.now() + waitMs;
  for (;;) {
    try { fs.renameSync(tmp, f); return; } catch (e) {
      const busy = process.platform === 'win32' && (e?.code === 'EPERM' || e?.code === 'EACCES' || e?.code === 'EBUSY');
      if (!busy || Date.now() >= until) {
        fs.rmSync(tmp, { force: true });
        if (!busy) throw e;
        // Never a launch with no decision: a record written in place can be read torn, one not written is lost.
        writeJson(f, obj);
        addNote(`speckit-team: ${path.basename(path.dirname(f))}/${path.basename(f)} was written in place: another process held it for ${waitMs} ms (#583).`);
        return;
      }
      pause(2 + Math.floor(Math.random() * 15));
    }
  }
}
const endsFile = (feat) => path.join(stateDir, 'ends', `${path.basename(feat)}.json`);
const securityFile = (feat) => path.join(stateDir, 'security', `${path.basename(feat)}.json`);
const loadFile = (feat) => path.join(stateDir, 'load', `${path.basename(feat)}.json`);
const reportFile = (role) => path.join(stateDir, 'reports', `${role}.json`);
const saveReport = (role, feat, word, text) => {
  if (!role || !feat || !text) return;
  try { writeJson(reportFile(role), { role, feature: feat, word, text: String(text).slice(0, 4000), at: new Date().toISOString() }); } catch { /* non-blocking */ }
};
const specFingerprint = (feat) => createHash('sha256').update(readOr(path.join(root, feat, 'spec.md'), '<missing>').replace(/\r\n/g, '\n')).digest('hex').slice(0, 16);
// #625: what a security review is about, taken when it starts: the phase its launch prompt or `args` names, and the spec.md
// it reads. As the audit's start record (#77): a verdict stamped at the end would pass text nobody reviewed. The phase is a
// line of its own, and two that differ are none.
const phaseIn = (prompt) => {
  const named = new Set([...prompt.matchAll(/^[ \t*`-]*phase:[ \t]*(spec|result)[ \t*`.]*\r?$/gim)].map((m) => m[1].toLowerCase()));
  return named.size === 1 ? [...named][0] : null;
};
const securityStart = (feat, prompt) => ({ feature: feat, specFingerprint: feat ? specFingerprint(feat) : null,
  phase: phaseIn(prompt ?? '') });
// Record the verdict of a spec review for holdSecuritySpec; returns why it was not, or null. A result review leaves the
// spec's verdict as it is: its findings are implementer's, and its PASS says nothing about the spec. A launch names one of the
// two (needPhase), so a phase this does not know is a lost record: its PASS passes nothing and its FAIL counts.
function recordSecurity(who, feat, verdict, start, by) {
  if (start?.phase === 'result') return null;
  const unnamed = !start || typeof start !== 'object' ? 'its start was not recorded' : start.phase !== 'spec' ? 'its launch named no phase' : null;
  if (unnamed && verdict === 'PASS') {
    return `speckit-team: ${who}'s VERDICT: PASS was not recorded: ${unnamed}, so it passes no spec. Run it again with \`phase: spec\` on a line of its own in its prompt before the architect.`;
  }
  if (verdict === 'PASS' && (start.feature !== feat || start.specFingerprint !== specFingerprint(feat))) {
    return `speckit-team: ${who}'s VERDICT: PASS was not recorded: ${feat}/spec.md changed after it started reading, so it passes no spec. Run it again with \`phase: spec\` on a line of its own in its prompt before the architect.`;
  }
  writeJsonAtomic(securityFile(feat), { verdict, word: `VERDICT: ${verdict}`, feature: feat, specFingerprint: specFingerprint(feat), head: git(root, 'rev-parse', 'HEAD'), at: new Date().toISOString(), ...by });
  return unnamed ? `speckit-team: ${unnamed}, so ${who}'s VERDICT: ${verdict} counts against the spec: the architect waits for a \`phase: spec\` review that passes it.` : null;
}
// #625: a review that names no phase, or both, gives a verdict nobody can place, so it is not started.
const needPhase = (prompt, how) => {
  if (phaseIn(prompt)) return;
  deny(`speckit-team: this security review names no phase, so its verdict could not be told from the other review's. ${how} with \`phase: spec\` or \`phase: result\` on a line of its own.`);
};
// #242: spec-auditor FAILs in a row, per feature (see holdAudit). Defined here, above the gate mode that calls it.
const AUDIT_FAIL_LIMIT = 2;
const auditFile = (feat) => path.join(stateDir, 'audit', `${path.basename(feat)}.json`);
const auditRecord = (feat) => { const a = readState(auditFile(feat)); return a && typeof a === 'object' ? a : {}; };
// REDs count only against the plan and tasks they were made on: a revision starts from zero.
const redCount = (r, feat) => (r && r.fingerprint === fingerprint(feat) && Array.isArray(r.red) ? r.red.length : 0);
const writeJson = (f, obj) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(obj, null, 1)); };

// #231: a hook's systemMessage in a subagent lands in that subagent's transcript only, and under claude -p
// nobody sees it: an out-of-lane file left behind, a lane check that could not run, an APPROVED recorded
// as REJECTED. So each one is also kept under notices/, by the session the subagent's input names (the
// main session's), and `relay`, on the main session's PostToolUse of Agent, hands them over once.
const noticeFile = (sessionId) => path.join(stateDir, 'notices', `${sessionId}.jsonl`);
const activityFile = path.join(stateDir, 'activity.jsonl');
const noticeSession = str(input.session_id);
// #494: privacy-safe, fail-open JSONL activity and guardrail telemetry stream (.git/speckit-team/activity.jsonl).
// Skip inside patch mode so feature 003's FR-009 test (only patch/ exists under stateDir during patch PreToolUse) holds.
if (!CLI && mode !== 'patch' && mode !== 'relay') {
  recordActivity = (decision) => {
    try {
      const ti = input.tool_input || {};
      const rawTarget = str(ti.file_path ?? ti.notebook_path);
      const target = rawTarget ? repoRel(path.resolve(cwd, rawTarget)) : null;
      const role = str(input.agent_type) ?? (noticeSession && SESSION_ID.test(noticeSession) ? readState(roleFile(noticeSession))?.role ?? null : null);
      const ms = Math.round(Number(process.hrtime.bigint() - hookStartNs) / 1e4) / 100;
      const row = {
        v: 1, at: new Date().toISOString(), session_id: noticeSession ?? null, agent_id: agentId ?? null,
        role: role ?? null, feature: feature(), event: str(event) ?? null, mode: str(mode) ?? null,
        tool: str(input.tool_name) ?? null, target, decision, rule: args[0] ?? mode ?? null, ms,
      };
      fs.mkdirSync(stateDir, { recursive: true });
      fs.appendFileSync(activityFile, `${JSON.stringify(row)}\n`);
    } catch { /* Constitution III: observers never block */ }
  };
}
if (agentId && noticeSession && SESSION_ID.test(noticeSession) && mode !== 'relay') {
  keepNotice = (text) => {
    try {
      fs.mkdirSync(path.dirname(noticeFile(noticeSession)), { recursive: true });
      fs.appendFileSync(noticeFile(noticeSession), `${JSON.stringify({ agent: str(input.agent_type) ?? 'an agent', at: new Date().toISOString(), text: text.slice(0, 2000) })}\n`);
    } catch { /* the terminal still shows it */ }
  };
}
if (mode === 'relay') {
  if (input.tool_name !== 'Agent' || !noticeSession || !SESSION_ID.test(noticeSession)) process.exit(0);
  // Taken by renaming first, so a notice a parallel agent adds meanwhile goes to the next relay, not nowhere.
  const taken = `${noticeFile(noticeSession)}.${process.pid}`;
  try { fs.renameSync(noticeFile(noticeSession), taken); } catch { process.exit(0); }
  const rows = lines(readOr(taken, '')).flatMap((l) => {
    try { const r = JSON.parse(l); return typeof r?.text === 'string' ? [`- ${r.agent}: ${r.text}`] : []; } catch { return []; }
  });
  fs.rmSync(taken, { force: true });
  if (!rows.length) process.exit(0);
  emit({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext:
    `speckit-team: the team's hooks said this to the agents that just ran; it reached only their transcripts, so act on it here:\n${rows.join('\n')}` } });
}
const teamFile = (sessionId) => path.join(stateDir, 'team', `${sessionId}.json`);
// #366: a request typed without --team, whose team the user has not chosen yet: where its transcript stood then.
const choiceFile = (sessionId) => path.join(stateDir, 'choice', `${sessionId}.json`);
// 009: the role acting in a skill-agents request's main session (data-model.md).
const roleFile = (sessionId) => path.join(stateDir, 'role', `${sessionId}.json`);
// #284: every role skill loaded in a turn leaves its own `lane role` Stop hook, and Claude Code starts them
// together (five at the last Stop of the 2026-11-10 run), each having read the record before any wrote it.
// Whichever send-back (`why`: 'lane', 'drift', 'hand-on') one Stop makes, the process whose exclusive create
// takes its claim makes it; the others end with no output. Not an unlink: on Windows two processes can both
// unlink one file in the same millisecond (3 of 6 runs of the #261 e2e case had two winners). Keyed by the
// record's start, so a later role of the session never finds an earlier one's claim. A claim that cannot be
// made for another reason lets the process go on, as before #284.
const roleClaim = (sessionId, rec, why) => path.join(stateDir, 'role',
  `${sessionId}.${why}.${createHash('sha256').update(`${rec.role}\0${rec.at}\0${rec.sha}`).digest('hex').slice(0, 16)}.claim`);
function claimed(rec, why) {
  try { fs.writeFileSync(roleClaim(str(input.session_id), rec, why), '', { flag: 'wx' }); return true; } catch (e) { return e?.code !== 'EEXIST'; }
}
// What a claim holds when its send-back went out but the record could not say so: the next Stop then falls
// back to stop_hook_active, as it did before #284.
const UNRECORDED = 'unrecorded';
// Removes a session's role record and every claim on it.
function dropRoleFiles(sessionId) {
  fs.rmSync(roleFile(sessionId), { force: true });
  dropRoleClaims(sessionId);
}
// The claims alone: a role call replaces the record itself in one rename, so a Stop or gate reading it never finds none.
function dropRoleClaims(sessionId) {
  let names = [];
  try { names = fs.readdirSync(path.join(stateDir, 'role')); } catch { /* no folder, no claims */ }
  for (const n of names) if (n.startsWith(`${sessionId}.`) && n.endsWith('.claim')) fs.rmSync(path.join(stateDir, 'role', n), { force: true });
}
// #429: the model a main-session launch goes out on instead of its agent's `model:` line, or null. Only under the
// `fast` tier the installer records in its manifest beside this script, and only for the two mechanical launches the
// skill marks: implementer's stub pass (a line starting `stub`) and architect's dictated revision (`dictated:`).
function quickModel(role, ti) {
  if (ti?.model !== undefined) return null;
  const prompt = typeof ti?.prompt === 'string' ? ti.prompt : '';
  const mechanical = (role === 'implementer' && /^stub\b/m.test(prompt)) || (role === 'architect' && /^dictated:/m.test(prompt));
  if (!mechanical) return null;
  const m = readState(path.join(TEAM_DIR, 'hooks', 'speckit-agents.install.json'));
  return m && typeof m === 'object' && String(m.managedBy).includes('speckit-agents: managed by install.mjs') && m.models === 'fast' ? 'haiku' : null;
}
// The role skills a typed `--team skill-agents` (every role) or `--team hybrid` (the writers) needs, found from this
// script's own folder.
function missingRoleSkills(roles = TEAM_ROLES) {
  return roles.filter((r) => !fs.existsSync(path.join(TEAM_DIR, 'skills', `speckit-role-${r}`, 'SKILL.md')));
}
// #428: in `--team hybrid` the roles that write run as skills in the session, and the gates as agents, each in its own
// context with its own tool list. A gate's role skill is denied there, and a writer's agent launch (#606).
const HYBRID_WRITERS = ['product-owner', 'architect', 'test-writer', 'implementer'];
const HYBRID_START = (load) => `speckit-team: hybrid for this request: product-owner, architect, test-writer and implementer run as skills in this session; spec-auditor, spec-gatekeeper, security-reviewer and load-tester run as agents. `
  + `Enforced by the hook: each writer role's lane, the audit gate before test-writer, implementer${load ? ', load-tester' : ''} and spec-gatekeeper, `
  + "the gates' verdicts and words, their own context and tool list as agents, and the retry limit at each implementer call (3 RESULT: RED in a row on the active feature). "
  + 'Not enforced: the audit gate on each tool call inside test-writer and implementer (a spec, plan or tasks edit there is caught when the next of them or a gate starts), '
  + "the retry limit without an active feature (the skill counts), each writer role's own context (every writer role sees this conversation) and tool list "
  + "(a writer role may use every tool of this session, MCP tools included), and a writer role's lane after its turn ends without a Stop "
  + "(an interrupt or an API error; the role's lane check and report then do not run).";
// The start message of a typed --team skill-agents request; it names load-tester only when --load-test was typed (#419:
// 012 FR-002, no added text in a run without the role).
const SKILL_AGENTS_START = (load) => (load
  ? `speckit-team: skill-agents for this request: the roles run as skills in this session. Enforced by the hook: each role's lane, the audit gate before test-writer, implementer, load-tester and spec-gatekeeper, spec-auditor's and security-reviewer's verdicts and spec-gatekeeper's word, and the retry limit at each implementer call (3 RESULT: RED in a row on the active feature). Not enforced: the audit gate on each tool call inside test-writer and implementer, and inside load-tester (a spec, plan or tasks edit there is caught when the next of them or spec-gatekeeper starts), the retry limit without an active feature (the skill counts), the check that a report ends in its word, each role's own context (every role sees this conversation), each agent's tool list (a role may use every tool of this session, MCP tools included, and a read-only role's write through one is not checked), and a role's lane after its turn ends without a Stop (an interrupt or an API error; the role's lane check and report then do not run).`
  : `speckit-team: skill-agents for this request: the roles run as skills in this session. Enforced by the hook: each role's lane, the audit gate before test-writer, implementer and spec-gatekeeper, spec-auditor's and security-reviewer's verdicts and spec-gatekeeper's word, and the retry limit at each implementer call (3 RESULT: RED in a row on the active feature). Not enforced: the audit gate on each tool call inside test-writer and implementer (a spec, plan or tasks edit there is caught when the next of them or spec-gatekeeper starts), the retry limit without an active feature (the skill counts), the check that a report ends in its word, each role's own context (every role sees this conversation), each agent's tool list (a role may use every tool of this session, MCP tools included, and a read-only role's write through one is not checked), and a role's lane after its turn ends without a Stop (an interrupt or an API error; the role's lane check and report then do not run).`);
// The project of a session's launches (feature 007, contracts/project.md section 5): a name, never content.
const projectFile = (sessionId) => path.join(stateDir, 'project', `${sessionId}.json`);
const parseProject = (prompt) => /^Project: ?([A-Za-z0-9][A-Za-z0-9_-]{0,63})[ \t]*$/m.exec(prompt)?.[1] ?? null;
// The modules of a session's launches (feature 014, contracts/module.md C6): names, never content.
const moduleFile = (sessionId) => path.join(stateDir, 'module', `${sessionId}.json`);
// #596: the uncommitted test files an implementer launch was refused for, and how soon a launch after it is one of the
// same message (holdTests).
const testsHeldFile = (sessionId) => path.join(stateDir, 'tests-held', `${sessionId}.json`);
const SAME_MESSAGE_MS = 2000;
// The names of the Module line, in the order given, each once; [] without one.
const parseModules = (prompt) => [...new Set((/^Module: ?([A-Za-z0-9][A-Za-z0-9_-]{0,63}(?:, ?[A-Za-z0-9][A-Za-z0-9_-]{0,63})*)[ \t]*$/m
  .exec(prompt)?.[1] ?? '').split(',').map((w) => w.trim()).filter(Boolean))];
// null: not a string or no Team line; { bad }: the first word that is no role ('' for none).
function parseTeam(prompt) {
  if (typeof prompt !== 'string') return null;
  const m = /^Team:(.*)$/m.exec(prompt);
  if (!m) return null;
  const words = m[1].split(',').map((w) => {
    const raw = w.trim().toLowerCase();
    return raw === 'security' ? 'security-reviewer' : raw;
  }).filter(Boolean);
  if (!words.length) return { bad: '' };
  const bad = words.find((w) => !TEAM_ROLES.includes(w));
  if (bad !== undefined) return { bad };
  return { roles: TEAM_ROLES.filter((r) => words.includes(r)) };
}
// The roles a typed `/speckit-team` names (contract section 1): the words after a leading `--team` up
// to and including the first that does not end in a comma, lower case. null without `--team`. Leading
// `--project <name>`, `--module <names>` or `--security` flags are skipped, so the flags go in any order.
function typedRoles(args) {
  let words = args.trim().split(/\s+/);
  const seen = new Set();
  while (words.length > 0) {
    if ((words[0] === '--project' || words[0] === '--module') && !seen.has(words[0])) {
      seen.add(words[0]);
      words = words.slice(2);
    } else if (words[0] === '--security' && !seen.has('--security')) {
      seen.add('--security');
      words = words.slice(1);
    } else if (['--load-test', '--yes', '--side-by-side', '--resume'].includes(words[0]) && !seen.has(words[0])) {
      // #431, #487: --yes, --side-by-side and --resume lead the arguments as --load-test does.
      seen.add(words[0]);
      words = words.slice(1);
    } else break;
  }
  const extra = [...(seen.has('--load-test') ? ['load-tester'] : []), ...(seen.has('--security') ? ['security-reviewer'] : [])];
  if (words[0] !== '--team') return extra.length ? [...CORE_ROLES, ...extra] : null;
  const list = [];
  for (const w of words.slice(1)) { list.push(w); if (!w.endsWith(',')) break; }
  return list.join('').split(',').flatMap((w) => {
    const raw = w.toLowerCase();
    return raw === 'security' ? ['security-reviewer'] : TEAM_PRESETS[raw] ?? [raw];
  }).filter(Boolean);
}
// #464: role-list presets of a typed --team; a name in the list, so they combine with roles (`--team build,security`).
const TEAM_PRESETS = { build: ['test-writer', 'implementer', 'spec-gatekeeper'], lite: ['product-owner', 'test-writer', 'implementer', 'spec-gatekeeper'] };
// The session's team record, { roles, noagents }, or null when missing or unreadable (the full gates
// then apply). `noagents` comes only from a typed `/speckit-team --team noagents`.
function teamOf() {
  const id = str(input.session_id);
  if (!id || !SESSION_ID.test(id)) return null;
  const r = readState(teamFile(id));
  if (!r || !Array.isArray(r.roles) || !r.roles.every((x) => TEAM_ROLES.includes(x))) return null;
  return { roles: r.roles, noagents: r.noagents === true && r.roles.length === 0, skillAgents: r.skillAgents === true,
    hybrid: r.skillAgents === true && r.hybrid === true, security: r.security === true, request: r.request === true };
}
// A subagent skips the audit check when its session's team lacks spec-auditor; the main session only
// in a request the user typed as `/speckit-team --team noagents`.
const auditSkipped = () => { const t = teamOf(); return Boolean(t) && (agentId ? !t.roles.includes('spec-auditor') : t.noagents); };

function auditProblem() {
  const feat = feature();
  if (!feat) return 'no active feature: .specify/feature.json has no feature_directory inside the repo';
  const v = readState(verdictFile(feat));
  if (v === undefined) return `spec-auditor has not passed ${feat}`;
  // Fail closed: a verdict that cannot be read proves no PASS.
  if (!v || typeof v !== 'object') return `the verdict file for ${feat} is unreadable, so no PASS can be proven`;
  if (v.verdict !== 'PASS') return `spec-auditor's last verdict on ${feat} was ${v.verdict} (${v.at})`;
  if (v.fingerprint !== fingerprint(feat)) {
    return `spec, plan, tasks or constitution changed after the audit of ${feat} (${v.at})`;
  }
  return null;
}

// No rename detection: a rename is listed by its new path only, and a test moved out of the test tree
// would read as one new production file.
// A lane's start: HEAD and the files already changed then, which its check leaves out; null without a HEAD. `dirty` is
// null when git could not list them, which every reader of the record calls incomplete or unreadable.
function startRecord() {
  const sha = git(root, 'rev-parse', 'HEAD');
  return sha ? { sha, dirty: changedSince('HEAD') } : null;
}
// #509: production files whose line endings flipped since the agent started, as a script's text-mode rewrite on
// Windows does: every line of the diff changes. Read from git's own diff, with and without --ignore-cr-at-eol, so
// core.autocrlf's checkout conversion is never taken for one. A new, untracked file has none to keep.
function eolFlips(base) {
  if (!base) return [];
  const changed = (...extra) => new Map(lines(git(root, 'diff', '--numstat', '--no-renames', ...extra, base, '--'))
    .map((l) => l.split('\t')).filter(([a, d]) => /^\d+$/.test(a) && /^\d+$/.test(d)).map(([a, d, f]) => [f, Number(a) + Number(d)]));
  const all = changed();
  if (!all.size) return [];
  const real = changed('--ignore-cr-at-eol');
  return [...all].filter(([rel, n]) => !isTest(rel) && !rel.startsWith('specs/') && !rel.startsWith('.specify/') && n > (real.get(rel) ?? 0))
    .map(([rel]) => `${rel} changed its line endings (to ${readOr(path.join(root, rel), '').includes('\r\n') ? 'CRLF' : 'LF'})`);
}
// Null when git cannot list them: read as an empty list, every check of the changed files would pass in silence.
const UNLISTED = 'git could not list the changed files';
function changedSince(base) {
  const tracked = git(root, 'diff', '--no-renames', '--name-only', base);
  const untracked = git(root, 'ls-files', '--others', '--exclude-standard');
  return tracked === null || untracked === null ? null : [...new Set([...lines(tracked), ...lines(untracked)])];
}

// The auditor to run next: in a skill-agents request its role skill, since an agent launch is denied there (#606).
// #428: in a hybrid request spec-auditor is an agent.
const auditorRef = () => (teamOf()?.skillAgents && !teamOf().hybrid
  ? 'the Skill speckit-role-spec-auditor (not an agent: skill-agents runs every role as a skill)' : '@agent-spec-auditor');

// 009: the scope rule of each role skill, equal to the `scope` hook in agents/<role>.md (a test holds the twin).
// Keys in double quotes, values in single: the twin test in test/hook.test.mjs reads this literal.
const ROLE_LANES = {
  "product-owner": ['only', 'specs/', '.specify/feature.json'],
  "architect": ['only', 'specs/', 'CLAUDE.md'],
  "spec-auditor": ['none'],
  "test-writer": ['tests'],
  "implementer": ['no-tests'],
  "load-tester": ['load'],
  "spec-gatekeeper": ['none'],
  "security-reviewer": ['none'],
};
const ROLE_SKILL = /(^|:)speckit-role-([a-z-]+)$/;
// #412, 009 D7 revised 2026-11-22: the read-only roles' lane check at close. spec-gatekeeper runs the repo's tests, whose
// output must never block its close, so a change it leaves is only warned about, as agent and as role skill alike.
const LANE_WARN_ONLY = new Set(['spec-gatekeeper']);
const READ_ONLY_ROLES = ['spec-auditor', 'spec-gatekeeper', 'security-reviewer'];

// The JSONL lines of a file from byte `offset`, or null when it cannot be read.
function linesAfter(file, offset) {
  if (typeof file !== 'string' || !file) return null;
  try {
    const buf = fs.readFileSync(file);
    return lines(buf.subarray(Number.isInteger(offset) && offset > 0 ? offset : 0).toString('utf8'));
  } catch { return null; }
}
// #366: whether the user answered since the request was typed: a prompt of theirs, or the result of an
// AskUserQuestion call. The command's expansion, the skill's text, reminders and hook feedback are not answers.
// A transcript that cannot be read proves nothing either way, so it holds nothing (hooks fail open).
const NOT_AN_ANSWER = /^(<|Base directory for this skill|Stop hook feedback|\[Request interrupted)/;
function answeredSince(rec) {
  // #397: a transcript that does not exist yet holds no answer. Claude Code writes it some time after the request, and a
  // first launch can come before that; read as unreadable, it counted as answered and the hold failed open.
  const unwritten = typeof rec?.transcript === 'string' && rec.transcript && !fs.existsSync(rec.transcript);
  const entries = Number.isInteger(rec?.offset) ? (unwritten ? [] : linesAfter(rec.transcript, rec.offset)) : null;
  if (!entries) return true;
  const asks = new Set();
  for (const l of entries) {
    let e;
    try { e = JSON.parse(l); } catch { continue; }
    const content = e?.message?.content;
    if (e?.type === 'assistant' && Array.isArray(content)) for (const c of content) if (c?.type === 'tool_use' && c.name === 'AskUserQuestion') asks.add(c.id);
    if (e?.type !== 'user' || e.isMeta === true) continue;
    const parts = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : [];
    for (const c of parts) {
      if (c?.type === 'tool_result' && asks.has(c.tool_use_id)) return true;
      if (c?.type === 'text' && typeof c.text === 'string' && c.text.trim() && !NOT_AN_ANSWER.test(c.text.trimStart())) return true;
    }
  }
  return false;
}
// #447: whether the user answered since a held request: a launch in a later turn than the request's (another prompt_id; a new
// turn starts only from a prompt) or, within it, an answer in the transcript. A record without the request's prompt_id
// takes this held launch's, so the next turn is told apart without waiting for its transcript row to be written.
function answeredLater(choice, id) {
  const now = str(input.prompt_id);
  if (typeof choice?.prompt_id === 'string' && now && now !== choice.prompt_id) return true;
  if (answeredSince(choice)) return true;
  if (now && typeof choice?.prompt_id !== 'string' && choice && typeof choice === 'object') {
    try { writeJson(choiceFile(id), { ...choice, prompt_id: now }); } catch { /* unrecorded: the transcript decides, as before */ }
  }
  return false;
}
// The role ended when the record holds a prompt_id and this call carries another: a new prompt is a new turn.
// A record or input without a string prompt_id leaves the role live.
function roleEnded(rec) {
  return typeof rec?.prompt_id === 'string' && rec.prompt_id !== '' && str(input.prompt_id) !== null && str(input.prompt_id) !== rec.prompt_id;
}
function dropRole(rec) {
  const id = str(input.session_id);
  if (id && SESSION_ID.test(id)) dropRoleFiles(id);
  return `speckit-team: the ${rec.role} role ended with its turn and no Stop ran; its lane check and report did not run. Call the Skill speckit-role-${rec.role} again to continue it.`;
}

// The files changed since a start record that fall outside a lane. Only a hex commit id reaches git's
// argument list: "--output=..." would be read as an option.
function laneOutside(base, rule, prefixes, whoName) {
  const no = (why) => ({ problem: `lane check could not run for ${whoName}: ${why}` });
  if (!base || typeof base !== 'object') return no('its start record is unreadable.');
  if (typeof base.sha !== 'string' || !/^[0-9a-f]{40,64}$/.test(base.sha) || !Array.isArray(base.dirty)) return no('its start record is incomplete.');
  if ((rule === 'tests' || rule === 'no-tests' || rule === 'load') && testPaths.bad) return no(`${testPaths.bad}.`);
  // A diff against a commit git cannot find fails, and a failed diff would read as "nothing changed".
  if (git(root, 'cat-file', '-e', `${base.sha}^{commit}`) === null) return no(`its start commit ${base.sha.slice(0, 12)} is not in this repo.`);
  // `none`, a read-only role's (#412): every changed file is outside.
  const fits = (rel) => (rule === 'only' ? inPrefixes(prefixes, rel) : rule === 'none' ? false
    : inLane(rule, rel) && !(rule === 'load' && oldDirLoad(rel, base.sha)))
    // #636: a team installed in the repository. Claude Code itself writes settings.local.json when the user allows a command.
    && (/(^|\/)settings\.local\.json$/.test(rel) || !isInstalledFile(path.join(root, rel)));
  const changed = changedSince(base.sha);
  if (!changed) return no(`${UNLISTED}.`);
  return { outside: changed.filter((rel) => !base.dirty.includes(rel) && !fits(rel)) };
}

// The main session's assistant texts after a role's start offset, or null when the transcript cannot be read.
function roleTexts(file, offset) {
  const rows = linesAfter(file, offset);
  return rows === null ? null : rows.map((l) => assistantText(l, true)).filter(Boolean);
}
// Record what the closing role reported (contract section 6, step 2): the auditor's VERDICT or the gatekeeper's word.
// `last` is one more text after the transcript's: the first `args` line of the next Skill call, or the Stop's last message.
function recordReport(rec, last = null, where = 'stop') {
  if (rec.role !== 'spec-auditor' && rec.role !== 'spec-gatekeeper' && rec.role !== 'security-reviewer') return;
  // A null offset: the transcript was unreadable when the role started, so its texts cannot be told from
  // earlier turns' and only `last` counts.
  const startUnknown = rec.offset === null;
  const read = startUnknown ? null : roleTexts(rec.transcript, rec.offset);
  const texts = [...(read ?? []), ...(last ? [last] : [])];
  const unread = () => addNote(startUnknown
    ? `speckit-team: the ${rec.role} role's report was not recorded: the transcript could not be read when the ${rec.role} role started, `
      + `so its report cannot be told from earlier turns. Call the Skill speckit-role-${rec.role} again.`
    : `speckit-team: the ${rec.role} role's report was not recorded: its transcript could not be read.`);
  const feat = feature() ?? rec.feature;
  const at = new Date().toISOString();
  if (rec.role === 'spec-auditor') {
    const verdict = verdictIn(texts.join('\n'));
    if (!verdict) {
      if (read === null) return unread();
      refuseOnce(rec, where, 'word', noWordWhy(rec.role, where));
      addNote('speckit-team: no VERDICT line was found in the spec-auditor role\'s turn, so nothing was recorded. '
        + 'Call the Skill speckit-role-spec-auditor again and end its report with `VERDICT: PASS` or `VERDICT: FAIL`'
        + (where === 'skill' ? ', and start the `args` of the next Skill call with that line.' : '.'));
      return;
    }
    if (!feat) { addNote(`speckit-team: the spec-auditor role's VERDICT: ${verdict} was not recorded: no active feature.`); return; }
    if (!rec.fingerprint || rec.fingerprint !== fingerprint(feat)) {
      addNote(`speckit-team: the spec-auditor role's VERDICT: ${verdict} was not recorded: spec, plan, tasks or constitution of ${feat} `
        + 'changed after it started reading them, so it describes files that are gone. The last recorded verdict stands; '
        + 'call the Skill speckit-role-spec-auditor again on the current files.');
      return;
    }
    writeJsonAtomic(verdictFile(feat), { verdict, feature: feat, fingerprint: fingerprint(feat), at, agent_id: null, role: rec.role });
    // #332: FAILs in a row, as the agent's (#242), counted once per role record; a PASS clears the count.
    if (claimed(rec, 'count')) {
      if (verdict === 'PASS') fs.rmSync(auditFile(feat), { force: true });
      else writeJson(auditFile(feat), { feature: feat, fails: (Number(auditRecord(feat).fails) || 0) + 1, approved: false, at });
    }
    addNote(`spec-auditor role recorded VERDICT: ${verdict} for ${feat}`);
    return;
  }
  // #625: as the agent's at `ends`, for holdSecuritySpec: unrecorded, the architect role was refused for good.
  if (rec.role === 'security-reviewer') {
    const verdict = securityWord(texts);
    if (!verdict) {
      if (read === null) return unread();
      refuseOnce(rec, where, 'word', noWordWhy(rec.role, where));
      addNote('speckit-team: the security-reviewer role ended without a final VERDICT: PASS or VERDICT: FAIL line, so no verdict was recorded.');
      return;
    }
    if (!feat) { addNote(`speckit-team: the security-reviewer role's VERDICT: ${verdict} was not recorded: no active feature.`); return; }
    const unrecorded = recordSecurity('the security-reviewer role', feat, verdict, rec.security, { agent_id: null, role: rec.role });
    if (unrecorded) addNote(unrecorded);
    return;
  }
  // #185: the report and the hand-over can share one response, so the last word line counts, not the last line.
  const word = [...texts].reverse().map(lastGatekeeperWord).find(Boolean);
  if (!word) {
    if (read === null) return unread();
    refuseOnce(rec, where, 'word', noWordWhy(rec.role, where));
    addNote('speckit-team: the spec-gatekeeper role ended without a final APPROVED or REJECTED line, so no word was recorded.');
    return;
  }
  if (!feat) { addNote(`speckit-team: the spec-gatekeeper role's ${word} was not recorded: no active feature.`); return; }
  // #228, as for the agent: sent back once at Stop, or denied once at the next role call (#351), the role
  // staying the acting one; then recorded as REJECTED.
  const drifted = word === 'APPROVED' ? driftOf(feat) : null;
  const atStart = word === 'APPROVED' ? uncommittedAtStart(rec, feat) : { files: [] };
  keepGateOutput(rec, feat);
  const unclean = atStart.files ?? [];
  if (atStart.unreadable) addNote(uncommittedUnread('the spec-gatekeeper role'));
  if (atStart.unlisted) addNote(uncommittedUnread('the spec-gatekeeper role', UNLISTED));
  if (drifted?.problems?.length || unclean.length) {
    const name = 'the spec-gatekeeper role';
    const why = [drifted?.problems?.length ? driftRefusal(name, drifted.problems) : null, unclean.length ? uncommittedRefusal(name, unclean) : null];
    refuseOnce(rec, where, 'drift', why.filter(Boolean).join('\n\n'));
    writeJson(endsFile(feat), { word: 'REJECTED', claimed: 'APPROVED', drift: drifted?.problems ?? [], ...(unclean.length ? { uncommitted: unclean } : {}), feature: feat, at, agent_id: null, role: rec.role });
    addNote(`speckit-team: the spec-gatekeeper role's APPROVED was recorded as REJECTED: ${[...(drifted?.problems ?? []), ...(unclean.length ? [`uncommitted when it started: ${listed(unclean)}`] : [])].join('; ')}`);
    return;
  }
  if (drifted?.failed) addNote(driftUnchecked('the spec-gatekeeper role', drifted.failed));
  if (drifted?.unchecked?.length) addNote(driftPartly('the spec-gatekeeper role', drifted.unchecked));
  writeJson(endsFile(feat), { word, feature: feat, at, agent_id: null, role: rec.role });
}

// Whether a role's Stop may still be sent back for `why` ('lane', 'drift'): once per role record, counted in
// the record. Not `stop_hook_active`: Claude Code keeps it true for the rest of a turn a Stop hook continued,
// so a role called after an earlier role's hand-on would never be sent back (the 2026-11-08 skill-agents run
// waited for the user after RESULT: STUB and RESULT: GREEN). A record that cannot be written falls back to it.
// One process of a Stop sends it back (#284, `claimed`); the others end with no output and leave the record.
// A process of that Stop can also start after the send-back was written (Linux CI, PR #295): `sentStop` holds
// the Stop it went out at, told by its last message and the transcript's size, which every process of one
// Stop is given and a later Stop is not: the block's feedback and a new response come between, so the
// transcript has grown even when the message repeats ("RED"). Without either the Stop cannot be told, and it
// counts as a later one, as before #284.
function stopKey() {
  const last = str(input.last_assistant_message);
  const t = str(input.transcript_path);
  if (last === null || t === null) return null;
  let size;
  try { size = fs.statSync(t).size; } catch { return null; }
  return createHash('sha256').update(`${size}\0${last}`).digest('hex').slice(0, 16);
}
function sendBackOnce(rec, why) {
  const sent = Array.isArray(rec.sentBack) ? rec.sentBack : [];
  const stop = stopKey();
  if (sent.includes(why)) {
    if (stop !== null && rec.sentStop?.[why] === stop) finish();
    return false;
  }
  const id = str(input.session_id);
  const claim = roleClaim(id, rec, why);
  if (!claimed(rec, why)) {
    let held = '';
    try { held = fs.readFileSync(claim, 'utf8'); } catch { /* gone or unreadable: another process holds it */ }
    if (held !== UNRECORDED) finish();
    return !input.stop_hook_active;
  }
  try { writeJsonAtomic(roleFile(id), { ...rec, sentBack: [...sent, why], sentStop: { ...(rec.sentStop && typeof rec.sentStop === 'object' ? rec.sentStop : {}), [why]: stop } }); } catch {
    try { fs.writeFileSync(claim, UNRECORDED); } catch { /* the claim stays empty: later Stops say nothing */ }
    return !input.stop_hook_active;
  }
  return true;
}

// #240: the output of a RED that ran no expectation, or null. A missing module is one only when it is a
// test file (#245): a RED for a production file not written yet is valid. #374: a SyntaxError is a fault only as
// the line a runtime prints for a file that does not parse, `SyntaxError: <message>` opening a line, after a
// file:line (`test/a.test.mjs:1`), `Uncaught` or pytest's `E`; a test expecting one names it in its assertion. #395: also
// after a task ID and the file (`T001 test/a.test.mjs: SyntaxError: ...`), and as the error a code span quotes after
// "fails with", test-writer's wording for every failure in the full run of 2026-11-22.
const RED_FAULTS = [/^[ \t>*-]*(?:T\d{3,}[ \t]+)?(?:(?:Uncaught|E|[^\s:]*[/\\.]\S*)[ \t]+)?(?<f>SyntaxError): \S/m,
  /\bfail(?:s|ed)? with `(?<f>SyntaxError): [^`\s]/,
  /\bReferenceError: [\w$.]+ is not defined\b/, /\bNameError: name '[^']+' is not defined\b/];
const redFaultIn = (text) => { const m = RED_FAULTS.map((re) => text.match(re)).find(Boolean); return m ? (m.groups?.f ?? m[0]) : missingTestModule(text); };
const redFaultWhy = (fault) => `Your RED reports ${fault}: the test file did not run, so none of its expectations was checked. `
  + 'Fix that error so the test runs and fails on its expectation, then send the full report.';
// Kept once per reporter and fault in ends/red-faults.json: the Stop after a hand-back repeats the same report.
// `row` names the reporter: an agent's agent_id, or (#334) a role's start, role_at. Returns the note to say.
function keepRedFault(row, who) {
  const file = path.join(stateDir, 'ends', 'red-faults.json');
  const kept = readState(file);
  const rows = Array.isArray(kept) ? kept : [];
  if (!rows.some((r) => r?.agent_id === row.agent_id && r?.role_at === row.role_at && r?.fault === row.fault)) {
    writeJson(file, [...rows, { ...row, at: new Date().toISOString() }]);
  }
  return `speckit-team: ${who} reported RED on ${row.fault}, which is not red for the right reason. Kept in ends/red-faults.json.`;
}

// #245: a missing module that the repo's test patterns call a test file (a helper, a fixture), as
// "Cannot find module <path>, a test file", or null. Only a path the error names is judged: Node ESM's
// absolute path, a relative one resolved against Node CJS's Require stack, else a relative one with its
// leading ./ and ../ dropped (as a report paraphrases it), or a Python module. A package name, or a path
// outside the repo, is no fault: refusing a valid RED is worse than letting a broken one through.
const NODE_MISSING = /Cannot find module '?([^'\s]+?)'?(?: imported from [^\r\n]+)?[ \t]*(?:\r?\n[ \t]*Require stack:[ \t]*\r?\n[ \t]*- ([^\r\n]+))?(?=\s|$)/g;
const PY_MISSING = /No module named '([\w.]+)'/g;
// The path comes from a report the model wrote, so it is compared as text and never touched: no fs call
// on it, and a UNC or device path (\\host\share, //host, \\?\, \\.\) is refused before path.resolve, since
// on Windows opening one connects to that host and offers the user's NTLM credentials. Only the root is
// resolved, with the session's cwd: a test run prints paths as the cwd spells them (/var for /private/var
// on macOS, a short RUNNER~1 folder on Windows), so the root as the cwd spells it is matched as well.
let rootFormsMemo;
function rootForms() {
  if (rootFormsMemo) return rootFormsMemo;
  const real = (p) => { try { return fs.realpathSync.native(p); } catch { return p; } };
  const forms = [root, real(root)];
  const up = path.relative(real(cwd), real(root));
  if (path.isAbsolute(cwd) && !/^[\\/]{2}/.test(cwd) && !path.isAbsolute(up) && /^(\.\.([\\/]|$))*$/.test(up)) forms.push(path.resolve(cwd, up));
  return (rootFormsMemo = [...new Set(forms)]);
}
function repoRelative(abs) {
  if (/^[\\/]{2}/.test(abs)) return null;
  const p = path.resolve(abs);
  if (/^[\\/]{2}/.test(p)) return null;
  for (const base of rootForms()) {
    const rel = path.relative(base, p);
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) return fwdPath(rel).replace(/^\.claude\/worktrees\/[^/]+\//, '');
  }
  return null;
}
function missingTestModule(text) {
  for (const [, spec, from] of String(text).matchAll(NODE_MISSING)) {
    let file = spec;
    // A file URL with a host names a share; only a local one (file:///) is read.
    if (spec.startsWith('file:')) { try { file = /^file:\/\/\//i.test(spec) ? fileURLToPath(spec) : ''; } catch { file = ''; } }
    let rel = null;
    if (path.isAbsolute(file) || /^[A-Za-z]:[\\/]/.test(file)) rel = repoRelative(file);
    // With a Require stack, the requiring file is the only base: one that is a share or not absolute is no fault.
    else if (/^\.\.?[\\/]/.test(file) && from) rel = path.isAbsolute(from.trim()) ? repoRelative(path.join(path.dirname(from.trim()), file)) : null;
    else if (/^\.\.?[\\/]/.test(file)) rel = path.posix.normalize(fwdPath(file)).replace(/^(\.\.?\/)+/, '');
    if (rel && isTest(rel)) return `Cannot find module ${rel}, a test file`;
  }
  for (const [, mod] of String(text).matchAll(PY_MISSING)) {
    const rel = `${mod.replaceAll('.', '/')}.py`;
    if (isTest(rel)) return `No module named '${mod}', a test file`;
  }
  return null;
}

// #489: zero-dependency secret/credential pattern scan for the changed files of an agent, a role and the fast track. Above
// closeRole and the modes that call it: a const read before its line has run throws, and a hook that throws fails open.
const SECRET_PATTERNS = [
  /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{30,}\b/,
  /\bsk-ant-[A-Za-z0-9_-]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bglpat-[A-Za-z0-9_-]{20,}/,
  /\bxox[abeoprs]-[A-Za-z0-9-]{20,}/,
  /\bAIza[A-Za-z0-9_-]{35}/,
  /\b[sr]k_live_[A-Za-z0-9]{20,}\b/,
];
const ENV_FILE = /(^|\/)\.env(\.(?!example$|sample$|template$)[^/]+)?$/i;
function secretsInFiles(rels) {
  const hits = [];
  for (const rel of rels) {
    if (isTest(rel) || isDoc(rel)) continue;
    if (ENV_FILE.test(rel) && fs.existsSync(path.join(root, rel))) { hits.push(`${rel} (.env file)`); continue; }
    const text = readOr(path.join(root, rel), '');
    if (SECRET_PATTERNS.some((re) => re.test(text))) hits.push(rel);
  }
  return hits;
}
// The files changed since a start record, less those already changed then; none when the record or git cannot say.
const changedByRun = (base) => (Array.isArray(base.dirty) && typeof base.sha === 'string' && /^[0-9a-f]{40,64}$/.test(base.sha)
  ? (changedSince(base.sha) ?? []).filter((rel) => !base.dirty.includes(rel)) : []);
const secretWhy = (name, secrets) => `Secret scan: ${name} added secret or credential patterns in: ${secrets.join(', ')}. `
  + 'Remove the hardcoded secret or .env file before finishing.';
// The files, never the value: this text is kept in transcripts.
const secretStands = (name, secrets) => `WARNING: ${name} left secret or credential patterns in: ${secrets.join(', ')}. Remove them before you commit.`;

// Close the acting role (contract section 6) at a Skill call ('skill': denies on a lane violation, else
// returns), at a gate's Agent launch in a hybrid request ('agent', #428: as 'skill', with the launch prompt's first line where `args` has its own, #510) or at
// Stop ('stop': blocks on one, else removes the record and ends the hook).
// `gate`, given at a Skill call, runs once the record is known live and before its lane is judged: a spec,
// plan or tasks edit made inside the role is then named by the audit gate (tests/hook.test.mjs, T007).
// What the call that closes a role adds to the transcript's texts: the first line of the next Skill call's `args`, or
// (#510) of a gate's launch prompt in a hybrid request, since the response that holds the call is not in the transcript
// when its hook runs; at Stop, the last message.
const handedOver = (at) => (at === 'skill' ? str(input.tool_input?.args)?.split('\n')[0]
  : at === 'agent' ? str(input.tool_input?.prompt)?.split('\n')[0] : str(input.last_assistant_message)) ?? null;
// #510: a gate's launch prompt without the acting writer role's word on its first line, or null when that line is not
// one (or nothing would be left). The word is for this hook: the gate starts on its Inputs, not on the writer's claim.
function withoutWord(rec, prompt) {
  if (!rec || typeof rec !== 'object' || !Object.hasOwn(END_WORDS, rec.role) || typeof prompt !== 'string') return null;
  const [first, ...rest] = prompt.split('\n');
  const left = rest.join('\n').replace(/^\s+/, '');
  return END_WORDS[rec.role].includes(lastWord(first)) && left ? left : null;
}
function closeRole(rec, at, gate = null) {
  const id = str(input.session_id);
  const drop = () => { if (id && SESSION_ID.test(id)) dropRoleFiles(id); };
  const done = () => { if (at === 'stop') { drop(); finish(); } };
  if (!rec || typeof rec !== 'object' || !Object.hasOwn(ROLE_LANES, rec.role)) {
    addNote('speckit-team: lane check could not run for the acting role: its role record is unreadable or incomplete.');
    return done();
  }
  if (roleEnded(rec)) { addNote(dropRole(rec)); return at === 'stop' ? finish() : undefined; }
  recordReport(rec, handedOver(at), at);
  if (gate) gate();
  const [rule, ...prefixes] = ROLE_LANES[rec.role];
  const secrets = secretsInFiles(changedByRun(rec));
  {
    const r = laneOutside(rec, rule, prefixes, rec.role);
    if ('problem' in r) { addNote(`speckit-team: ${r.problem}`); return done(); }
    if (r.outside.length) {
      const text = `Lane check: ${rec.role} changed files outside its lane: ${r.outside.join(', ')}. `
        + `Restore them (git checkout ${rec.sha.slice(0, 12)} -- <file>, or delete new files), then go on.`;
      if (!LANE_WARN_ONLY.has(rec.role)) {
        if (at !== 'stop') deny(text);
        if (sendBackOnce(rec, 'lane')) block(text);
      }
      drop();
      if (secrets.length) addNote(secretStands(rec.role, secrets));
      emit({ systemMessage: `WARNING: ${rec.role} left changes outside its lane: ${r.outside.join(', ')}` });
    }
  }
  // #489: as the agent's at its Stop, sent back once and then said.
  if (secrets.length) {
    if (!LANE_WARN_ONLY.has(rec.role)) refuseOnce(rec, at, 'secret', secretWhy(rec.role, secrets));
    addNote(secretStands(rec.role, secrets));
  }
  // #316: the test-writer role's RED or FIXED, as the agent's at `ends` (#315): blocked once at Stop, denied
  // once at the next role call (the record keeps it, so the same call made again goes through), then said.
  // #334: first, as the agent's (#240), a RED on a parse or name error or a missing test module.
  // #351: a test-writer or implementer report with none of its words, as `ends` and `result` refuse the agent's
  // once. Only when the role's texts could be read: an unreadable transcript cannot tell a report without one.
  const said = rec.role === 'test-writer' || rec.role === 'implementer' ? roleReport(rec, at).word : null;
  const unsaid = said === undefined && rec.offset !== null && roleTexts(rec.transcript, rec.offset) !== null;
  if (unsaid) {
    refuseOnce(rec, at, 'word', noWordWhy(rec.role, at));
    addNote(`speckit-team: the ${rec.role} role ended without a final line that is one of: ${END_WORDS[rec.role].join(', ')}`
      + (rec.role === 'implementer' ? ', so it counts as RESULT: RED, as the agent\'s report does.' : '.'));
  }
  if (rec.role === 'test-writer') {
    const { text, word } = roleReport(rec, at);
    const feat = feature() ?? rec.feature;
    const fault = word === 'RED' ? redFaultIn(text) : null;
    if (fault) {
      refuseOnce(rec, at, 'fault', redFaultWhy(fault));
      addNote(keepRedFault({ agent_id: null, role_at: rec.at ?? null, fault }, 'the test-writer role'));
    }
    const cited = feat && (word === 'RED' || word === 'FIXED') ? driftOf(feat, false) : null;
    if (cited?.failed) addNote(citedUnchecked('the test-writer role', word, cited.failed));
    if (cited?.unchecked?.length) addNote(citedPartly('the test-writer role', word, cited.unchecked));
    if (cited?.problems?.length) {
      refuseOnce(readState(roleFile(id)) ?? rec, at, 'cited', citedRefusal(word, cited.problems));
      addNote(citedStands('the test-writer role', word, cited.problems));
    }
  }
  // #479: the role's GREEN while a task its call's args named is unticked, as the agent's at `result` (#463).
  if (rec.role === 'implementer' && said === 'RESULT: GREEN') {
    const open = untickedOf(feature() ?? rec.feature, rec.launch);
    if (open.length) refuseOnce(rec, at, 'ticks', untickedWhy(open, "your Skill call's args name"));
  }
  if (rec.role === 'implementer') countResult(rec, unsaid ? 'RESULT: RED' : said);
  // #465: the architect role, as the agent at its Stop.
  if (rec.role === 'architect') {
    const gaps = plannedOf(feature() ?? rec.feature);
    if (gaps.length) refuseOnce(rec, at, 'plan', planRefusal(gaps));
    // #482: the report is the Stop's last message, or the role's last text before the call that closes it.
    const texts = rec.offset === null ? null : roleTexts(rec.transcript, rec.offset);
    const report = (at === 'stop' ? str(input.last_assistant_message) : null) ?? texts?.at(-1) ?? null;
    const missed = roundGaps(feature() ?? rec.feature, report);
    if (missed.length) refuseOnce(rec, at, 'rounds', roundRefusal(missed));
    const dWhy = dryRunDecisions(feature() ?? rec.feature);
    if (dWhy) refuseOnce(rec, at, 'decisions', dWhy);
  }
  if (rec.role === 'product-owner') {
    const qWhy = dryRunClarifications(feature() ?? rec.feature);
    if (qWhy) refuseOnce(rec, at, 'clarifications', qWhy);
  }
  // No count is needed here: the record goes with the hand-on, so a Stop with no new role call finds none.
  if (at === 'stop') {
    const word = handOnWord(rec);
    if (word) {
      // #284: one process of this Stop says it. Its claim stays until the session's next role record, so a
      // process of this Stop that comes late still finds it.
      if (!claimed(rec, 'hand-on')) return finish();
      fs.rmSync(roleFile(id), { force: true });
      // Only where to go: the report is already written. #261's run showed text asking for the next call
      // in the report's own response cost the reports themselves (no audit report, no gatekeeper word).
      // #606: Claude Code shows every Stop sent back as a "Stop hook blocking error"; the label is its own, so the message
      // says first that this one is none, for the user who reads it and the session that would report it as a failure.
      block(`speckit-team: not an error, the hand-on: the ${rec.role} role's report ends ${word}, where /speckit-team has no Stop. Go on with the next step in this turn.`);
    }
  }
  return done();
}

// Send a role's report back once for `key` ('fault', 'cited'): blocked at Stop, denied at the next role call.
// At a call the record keeps the key, so the same call made again goes through. Returns when it stands.
// #351: why a role's report is sent back for its missing end word, in the words of the agent's `ends`.
function noWordWhy(role, at) {
  const words = { 'spec-auditor': ['VERDICT: PASS', 'VERDICT: FAIL'], 'spec-gatekeeper': ['APPROVED', 'REJECTED'], 'security-reviewer': ['VERDICT: PASS', 'VERDICT: FAIL'], ...END_WORDS }[role];
  return `The ${role} role's report has no final line that is exactly one of: ${words.join(', ')}. `
    + (at === 'skill' ? "Start the `args` of this Skill call with the report's last line, that word, and make the call again."
      : at === 'agent' ? "Start this launch's prompt with the report's last line, that word, on a line of its own, and make the launch again." : 'End the report with that line.');
}
function refuseOnce(rec, at, key, why) {
  if (at === 'stop') { if (sendBackOnce(rec, key)) block(why); return; }
  const sent = Array.isArray(rec.sentBack) ? rec.sentBack : [];
  if (sent.includes(key)) return;
  try { writeJsonAtomic(roleFile(str(input.session_id)), { ...rec, sentBack: [...sent, key] }); } catch { return; }
  deny(why);
}
// The closing test-writer or implementer role's report: the last of its texts (and the closing call's) that
// ends on one of its words, and that word; { text: '', word: undefined } without one.
function roleReport(rec, at) {
  const texts = [...((rec.offset === null ? null : roleTexts(rec.transcript, rec.offset)) ?? []),
    handedOver(at)].filter(Boolean);
  const text = [...texts].reverse().find((t) => END_WORDS[rec.role].includes(lastWord(t))) ?? '';
  return { text, word: text ? lastWord(text) : undefined };
}
// #332: the implementer role's REDs in a row, in the agent's retry record (`result`): GREEN clears it, STUB
// leaves it. Counted once per role record (#284: every role skill's Stop hook runs at one Stop).
function countResult(rec, word) {
  const feat = feature() ?? rec.feature;
  if (!feat || !word || word === 'RESULT: STUB' || !claimed(rec, 'count')) return;
  const f = retryFile(feat);
  if (word === 'RESULT: GREEN') { locked(f, () => fs.rmSync(f, { force: true })); return; }
  const red = locked(f, () => {
    const prev = readState(f);
    if (prev === null) return null;
    const list = [...(redCount(prev, feat) ? prev.red : []), `role:${rec.at ?? new Date().toISOString()}`];
    writeJsonAtomic(f, { feature: feat, fingerprint: fingerprint(feat), red: list }, 1000);
    return list;
  });
  if (red === null) { addNote(`speckit-team: the implementer role reported RESULT: RED, but the retry record ${f} is unreadable; delete it to reset the count.`); return; }
  if (red.length >= MAX_RED) {
    addNote(`speckit-team: the implementer role reported RESULT: RED ${red.length} times in a row on ${feat}: the retry limit. Do not call it again; `
      + 'the architect rethinks plan.md or tasks.md (a new audit resets the count), or the user decides.');
  }
}

// #261: the report words /speckit-team goes on from without a Stop, and every word each of those roles may
// end on, so that a later word that may go to the user (BLOCKED after RED) wins. #332: steps 3 and 6 go on
// from a FAIL, a REJECTED, a FIXED and a RED too, except a FAIL or a RED at its limit, which go to the user.
const HAND_ON = { 'test-writer': ['RED', 'FIXED'], implementer: ['RESULT: STUB', 'RESULT: GREEN', 'RESULT: RED'] };
const END_WORDS = { 'test-writer': ['RED', 'BLOCKED', 'FIXED'], implementer: ['RESULT: STUB', 'RESULT: GREEN', 'RESULT: RED'] };
// The hand-on word the closing role's last message ends its report with, or null.
function handOnWord(rec) {
  const text = str(input.last_assistant_message) ?? roleTexts(rec.transcript, rec.offset)?.pop() ?? '';
  const feat = feature() ?? rec.feature;
  if (rec.role === 'spec-auditor') {
    const verdict = verdictIn(text);
    if (verdict === 'PASS') return 'VERDICT: PASS';
    return verdict === 'FAIL' && !(feat && Number(auditRecord(feat).fails) >= AUDIT_FAIL_LIMIT) ? 'VERDICT: FAIL' : null;
  }
  if (rec.role === 'spec-gatekeeper') return lastGatekeeperWord(text) === 'REJECTED' ? 'REJECTED' : null;
  // #625: the spec stop comes before the review, so its PASS goes on to the architect (and the result's to the hand-over).
  if (rec.role === 'security-reviewer') return securityWord([text]) === 'PASS' ? 'VERDICT: PASS' : null;
  if (!Object.hasOwn(HAND_ON, rec.role)) return null;
  const word = text.split('\n').map(lastWord).reverse().find((w) => END_WORDS[rec.role].includes(w));
  if (word === 'RESULT: RED' && feat && redCount(readState(retryFile(feat)), feat) >= MAX_RED) return null;
  return HAND_ON[rec.role].includes(word) ? word : null;
}

// Two ways a report arrives: as the SubagentHandback tool's message (PreToolUse, the normal case in
// interactive sessions) or as the agent's last message (SubagentStop, e.g. under claude -p).
// Only a string is a report: String(['VERDICT: PASS']) would otherwise read as a PASS.
const reportText = (viaHandback) => (viaHandback
  ? (typeof input.tool_input?.message === 'string' ? input.tool_input.message : '') : lastAssistantText());

// One JSONL row to its assistant text: '' for a malformed or non-assistant row and, with `mainOnly`, a sidechain row.
function assistantText(line, mainOnly) {
  try {
    const r = JSON.parse(line);
    if (mainOnly && r?.isSidechain) return '';
    // #403: only an assistant row is a message of the agent's; api-request-blob rows (2.1.330) repeat earlier ones.
    if (r?.type !== 'assistant') return '';
    const m = r.message;
    if (m?.role !== 'assistant') return '';
    return typeof m.content === 'string' ? m.content
      : (m.content || []).filter((p) => p.type === 'text').map((p) => p.text).join('\n');
  } catch { return ''; }
}
// The last VERDICT line of a report, or null.
function verdictIn(text) {
  const found = [...text.matchAll(/^[\s*>#]*VERDICT:?[\s*]*(PASS|FAIL)\b/gim)].pop();
  return found ? found[1].toUpperCase() : null;
}
// The word a report ends with, upper-cased.
function lastWord(text) {
  const last = text.trim().split('\n').pop() ?? '';
  return last.replace(/^[\s*>#`]+|[\s*`.]+$/g, '').toUpperCase();
}
// The verdict of a security review's texts, or undefined: the last of them with a VERDICT line has to end on it exactly, as
// the agent's `ends` asks. "VERDICT: PASS once ..." is none, and an earlier PASS does not outlive a later line.
function securityWord(texts) {
  return /^VERDICT: (PASS|FAIL)$/.exec(lastWord([...texts].reverse().find((t) => t.split('\n').some((l) => lastWord(l).startsWith('VERDICT'))) ?? ''))?.[1];
}
// The last line of a text that is only APPROVED or REJECTED once markdown is stripped, or null: a word
// inside a sentence is not one.
function lastGatekeeperWord(text) {
  return text.split('\n').map(lastWord).reverse().find((w) => w === 'APPROVED' || w === 'REJECTED') ?? null;
}

// #463: the task IDs of an implementer's launch prompt still unticked in the feature's tasks.md; none for a stub pass or a
// worktree launch, which tick nothing by rule, or when the agent's transcript cannot be read.
// What the check needs of an implementer's launch prompt, never its text: its task IDs, and whether it is a stub pass or a
// worktree launch.
const launchOf = (prompt) => ({ ids: [...new Set(prompt.match(/\bT\d{3,}\b/g) ?? [])].sort(), stub: /^\s*stub\b/m.test(prompt), worktree: /\bworktree\b/.test(prompt) });
// #463, #490: the main session's test-writer and implementer launches the gate let through, oldest first, until
// SubagentStart claims one: its transcript may not be on disk yet at its Stop (CI's macOS runner, as #397 found for the main session's).
const launchesFile = (sid) => path.join(stateDir, 'launches', `${sid}.json`);
const launchFile = (key) => path.join(stateDir, 'agents', `${key}.launch.json`);
function recordLaunch(sid, prompt, role = 'implementer') {
  const f = launchesFile(sid);
  locked(f, () => {
    const prev = readState(f);
    const now = Date.now();
    const kept = (Array.isArray(prev) ? prev : []).filter((l) => now - Date.parse(l?.at) < 30 * 60_000
      && !(role === 'security-reviewer' && l.role === role)); // #625: one review at a time, so an older one never started
    writeJsonAtomic(f, [...kept, { role, ...launchOf(prompt), ...(role === 'security-reviewer' ? { phase: securityStart(null, prompt).phase } : {}), at: new Date(now).toISOString() }], 1000);
  });
}
function claimLaunch(sid, key, role = 'implementer') {
  const f = launchesFile(sid);
  let claimed = null;
  locked(f, () => {
    const prev = readState(f);
    if (!Array.isArray(prev) || !prev.length) return;
    const idx = prev.findIndex((l) => !l.role || l.role === role);
    if (idx < 0) return;
    claimed = prev[idx];
    writeJson(launchFile(key), claimed);
    writeJsonAtomic(f, [...prev.slice(0, idx), ...prev.slice(idx + 1)], 1000);
  });
  return claimed;
}
// #463: the task IDs of an implementer's launch prompt still unticked in the feature's tasks.md; none for a stub pass or a
// worktree launch, which tick nothing by rule, or when neither the claimed launch nor the agent's transcript says.
function untickedOfPrompt(feat) {
  return untickedOf(feat, launchOfAgent());
}
// #479: the same for any launch record ({ ids, stub, worktree }), the agent's or the implementer role's.
function untickedOf(feat, launch) {
  if (!feat || !launch || !Array.isArray(launch.ids) || launch.stub || launch.worktree) return [];
  const tasks = readOr(path.join(root, feat, 'tasks.md'), '');
  // #513: the task's own line, the ID right after its checkbox; a later open task that names it is not it.
  const open = new Set([...tasks.matchAll(/^\s*[-*]\s+\[ \]\s+(T\d{3,})\b/gm)].map((m) => m[1]));
  return launch.ids.filter((id) => open.has(id));
}
const untickedWhy = (open, named) => `RESULT: GREEN, but tasks.md still has ${open.join(', ')} unticked, which ${named}. Tick each task you finished (- [X]); `
  + 'name any you did not finish and why. Then end with RESULT: GREEN again.';
function launchOfAgent() {
  let launch = agentKey ? readState(launchFile(agentKey)) : null;
  if (!launch || !Array.isArray(launch.ids)) {
    const first = lines(readOr(str(input.agent_transcript_path) ?? '', '')).map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .find((r) => r?.type === 'user');
    const c = first?.message?.content;
    const prompt = typeof c === 'string' ? c : Array.isArray(c) ? c.map((p) => (typeof p?.text === 'string' ? p.text : '')).join('\n') : '';
    launch = prompt ? launchOf(prompt) : null;
  }
  return launch;
}

function lastAssistantText() {
  const last = str(input.last_assistant_message);
  if (last) return last;
  // A number would reach readFileSync as a file descriptor, so only a string is a path.
  const entries = lines(readOr(str(input.agent_transcript_path) ?? '', '')).reverse();
  for (const l of entries) {
    const c = assistantText(l, false);
    if (c) return c;
  }
  return '';
}

// Why `actor` under `ruleArgs` may not write the file at `abs` (named `shown`), or null when it may.
// Through Bash (#209) a read-only role may still write outside the repo, as a check's log in a temp folder.
function laneProblem(actor, ruleArgs, abs, shown, viaBash, keeps = false) {
  // Verdicts and retry counts live in the git dir; an agent that could write there could reset its own
  // limit. Checked before the outside-the-repo exit: a linked worktree's state is in the main checkout.
  if (inGitDir(abs)) {
    return `${actor} may not write ${shown}: the git directory holds the team's guardrail state (verdicts, retry counts). `
      + 'Report what you need instead; only the user resets that state.';
  }
  // 014 D-P4: the modules the team ships are written by its installer only, whatever the rule.
  if (canonical(abs).startsWith(`${canonical(TEAM_DIR)}/speckit-modules/`)) {
    return `${actor} may not write ${shown}: it is a module the team ships. Report what should change instead.`;
  }
  if (isInstalledFile(abs, keeps) || (ruleArgs[0] === 'protected' && isTeamFile(abs))) {
    return `${actor} may not write ${shown}: it belongs to the installed agent team (its hook, agents, skills or settings). `
      + (ruleArgs[0] === 'protected' ? 'Stop and report ESCALATE; the developer uses /speckit-team.' : 'Its installer writes it. Report what should change instead.');
  }
  if (ruleArgs[0] === 'none' && !viaBash) return `${actor} is a read-only role and writes no files. Report what should change instead.`;
  const rel = repoRel(abs);
  if (rel === null) return null;
  if (ruleArgs[0] === 'none') return `${actor} is a read-only role and writes no files: the command writes ${rel}. Report what should change instead.`;
  const [rule, ...prefixes] = ruleArgs;
  const why = rule === 'protected' ? isProtected(rel, 'HEAD') : null;
  if (why) {
    // Name the path as the caller wrote it; matching used the case the disk reports.
    const typed = path.relative(path.resolve(root), abs).split(path.sep).join('/');
    const named = typed && !typed.startsWith('..') && !path.isAbsolute(typed) ? typed : rel;
    return `${actor} may not write ${named}: it is a protected path (${why}). The fast track does not change it. `
      + 'Stop and report ESCALATE; the developer uses /speckit-team.';
  }
  if ((rule === 'tests' || rule === 'no-tests' || rule === 'load') && testPaths.bad) {
    return `${actor} may not write ${rel} until the test patterns can be read: ${testPaths.bad}. `
      + 'Report this to the user, who fixes the file; do not edit it yourself.';
  }
  if (rule === 'only' && !inPrefixes(prefixes, rel)) {
    return `${actor} may only write ${prefixes.join(', ')}; ${rel} is outside that lane. `
      + 'Tests belong to test-writer and production code to implementer: report what should change instead.';
  }
  if (rule === 'tests' && !inLane('tests', rel)) {
    if (SPECKIT_CONFIG.test(rel)) {
      return `${actor} may not write ${rel}: .specify/ holds Spec Kit's config or a project's files, not a test. Report what should change instead.`;
    }
    return `${actor} writes only test files and ticks tasks.md; ${rel} is production code and belongs to implementer. `
      + 'If it is a test file the patterns miss, add a regex line to .specify/test-paths.';
  }
  if (rule === 'load' && !inLane('load', rel)) {
    return `${actor} (load-tester) writes only load tests and specs/<feature>/load-test.md; ${rel} is outside that lane. `
      + 'Production code, functional tests, tasks.md and the spec belong to other roles: report what should change instead.';
  }
  if (rule === 'load' && oldDirLoad(rel, 'HEAD')) {
    return `${actor} (load-tester) may not change ${rel}: it was there before this run and says load only through its directory, `
      + 'so it may be a functional test (FR-004, #418). Write a new load test, or one whose own name says load (`*.load.test.*`, `*LoadTest.*`), '
      + 'and report what should change in this one instead.';
  }
  if (rule === 'no-tests' && SPECKIT_CONFIG.test(rel)) {
    return `${actor} may not write ${rel}: .specify/ holds Spec Kit's config, which picks the active feature and what counts as a test. `
      + 'Report what should change instead.';
  }
  if (rule === 'no-tests' && !inLane('no-tests', rel)) {
    return `${actor} may not change tests: ${rel} is part of the executable spec. `
      + 'If the test is wrong, stop and report it with evidence so test-writer or the human can fix it.';
  }
  return null;
}
// A Bash command scope judges after the shell reader is defined, further down (#209, #210).
let scopeBash = null;

// #230: `check`, the first step of /speckit-team and /speckit-patch, run from Bash. Is the team that would
// run this install alone? Exit 1, which the skills stop on, when the install mixes builds, when a second
// install of another build exists (a personal skill shadows a project one of the same name, #175, so a run
// can take its skill from one and its agents from the other), or when this is a project install in a
// folder Claude Code has not trusted (it skips the frontmatter hooks of agents from such a folder). A
// `note:` line, exit 0, for a second install of the same build, a trust file it cannot read, and, in a
// speckit-agents checkout, an install that is not this checkout.
const STAMP = /speckit-agents: managed by install\.mjs \(speckit-agents (\S+), build ([0-9a-f]{12})\)/;
// The build install.mjs stamps for a checkout at `dir`. Twin: buildOf() in install.mjs, held equal by
// test/install.test.mjs.
function buildOf(dir) {
  const h = createHash('sha256');
  const list = (d, keep) => { try { return fs.readdirSync(path.join(dir, d)).filter(keep).sort().map((n) => `${d}/${n}`); } catch { return []; } };
  const files = [...list('agents', (n) => n.endsWith('.md')), ...list('skills', (n) => !n.startsWith('.')).map((d) => `${d}/SKILL.md`),
    ...list('hooks', (n) => n.endsWith('.mjs')), 'install.mjs', 'package.json'];
  for (const f of files) {
    let text = '<missing>';
    try { text = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n'); } catch { /* counted as missing */ }
    h.update(`${f}\0${text}\0`);
  }
  return h.digest('hex').slice(0, 12);
}
// The files of an install folder that carry the marker, each with its build (null: no stamp).
function installAt(dir) {
  const ls = (d) => { try { return fs.readdirSync(path.join(dir, d)); } catch { return []; } };
  const rels = [...ls('agents').filter((n) => n.endsWith('.md') || n.endsWith('.toml')).map((n) => `agents/${n}`),
    ...ls('skills').map((n) => `skills/${n}/SKILL.md`), ...ls('hooks').filter((n) => n.endsWith('.mjs')).map((n) => `hooks/${n}`)];
  return rels.flatMap((rel) => {
    const text = readOr(path.join(dir, rel), '');
    return text.includes('speckit-agents: managed by install.mjs') ? [{ rel, build: STAMP.exec(text)?.[2] ?? null }] : [];
  });
}
const fwdPath = (p) => p.split(path.sep).join('/');
// Whether Claude Code has trusted `dir` itself: true, false, or null when its file is unreadable. A trusted
// folder above it does not count: Claude Code still skips the project agents' frontmatter hooks (#237).
function trusted(dir) {
  const conf = process.env.CLAUDE_CONFIG_DIR ? path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(os.homedir(), '.claude.json');
  const text = readOr(conf, undefined);
  if (text === undefined) return { ok: false, conf };
  let projects;
  try { projects = JSON.parse(text)?.projects ?? {}; } catch { return { ok: null, conf }; }
  const norm = (p) => { const f = fwdPath(p).replace(/\/+$/, ''); return process.platform === 'win32' ? f.toLowerCase() : f; };
  const accepted = new Set(Object.entries(projects).filter(([, v]) => v?.hasTrustDialogAccepted === true).map(([k]) => norm(k)));
  return { ok: accepted.has(norm(path.resolve(dir))), conf };
}
// #487: deterministic checkpoint state for an active feature, so a resumed or /clear-reset session can
// fast-forward past completed phases whose audit fingerprint still holds.
function featureCheckpoint(feat) {
  const specText = readOr(path.join(root, feat, 'spec.md'), undefined);
  if (specText === undefined) return 'spec';
  const qs = openQuestions(specText);
  if (qs.length || specText.includes('[NEEDS CLARIFICATION')) return `spec-questions${qs.length ? `: ${qs.join(', ')}` : ''}`;
  const planText = readOr(path.join(root, feat, 'plan.md'), undefined);
  const tasksText = readOr(path.join(root, feat, 'tasks.md'), undefined);
  if (planText === undefined || tasksText === undefined) return 'plan';
  const ds = openDecisions(planText);
  if (ds.length) return `plan-decisions: ${ds.join(', ')}`;
  if (auditProblem() !== null) return 'audit';
  const open = [...tasksText.matchAll(/^\s*[-*]\s+\[ \]\s+(T\d+)\b/gm)].map((m) => m[1]);
  if (open.length) return `build: ${open.join(', ')}`;
  const e = readState(endsFile(feat));
  return e?.word === 'APPROVED' ? 'approved' : 'verify';
}
// `check team`: what step 0 of /speckit-team asks of the repo, one `state:` line each, so the main session
// needs no call of its own for them. In 3 of the 5 full runs of 2026-11-08 it spent a second response there.
function repoState() {
  const out = [];
  const st = git(root, 'status', '--porcelain');
  const files = (st ?? '').split('\n').filter(Boolean).map((l) => l.replace(/^\s*\S+\s+/, ''));
  if (st === null) out.push('state: working tree could not be read: run git status');
  else if (!files.length) out.push('state: working tree clean');
  else {
    out.push(`state: working tree has ${files.length} uncommitted file${files.length === 1 ? '' : 's'}: ${files.slice(0, 8).join(', ')}`
      + `${files.length > 8 ? ` and ${files.length - 8} more` : ''}: ask before going on`);
  }
  const text = readOr(path.join(root, '.specify', 'memory', 'constitution.md'), undefined);
  if (text === undefined) out.push('state: constitution is missing: run step 0b');
  else if (/\[(PROJECT_NAME|PRINCIPLE_\d+_NAME)\]/.test(text)) out.push('state: constitution is still the template: run step 0b');
  else out.push('state: constitution holds rules');
  const branch = git(root, 'branch', '--show-current');
  out.push(branch ? `state: on branch ${branch}` : 'state: not on a branch');
  const feat = feature();
  // #606: a feature.json another branch left names a folder this tree lacks: no feature is active, whatever it says.
  if (feat && !fs.existsSync(path.join(root, feat))) {
    out.push(`state: no active feature: .specify/feature.json names ${feat}, which does not exist (left by another branch); the spec step starts a new one, so ignore it`);
  } else if (feat) out.push(`state: feature ${feat} (${featureCheckpoint(feat)})`);
  return out;
}
// 011 FR-020, `check launch`: whether the hooks of the role launched just now run. It has no payload, so it reads the
// session with the newest launch, and with two that launched in the last ten minutes it cannot tell which is its own.
function checkLaunch(build) {
  if (!hostEdge?.HOSTS[HOST].roleHooks) projectRefuse('launch is for --host antigravity, where each role carries its own hooks.');
  const dir = path.join(stateDir, 'launched');
  const NEAR_MS = 10 * 60_000;
  const read = (sid) => { try { return fs.readdirSync(path.join(dir, sid)).map((n) => ({ sid, n, ...readState(path.join(dir, sid, n)) })).map((r) => ({ ...r, t: Date.parse(r.at) })).filter((r) => r.role && r.t); } catch { return []; } };
  let sids = []; try { sids = fs.readdirSync(dir); } catch { /* none */ }
  const asked = sids.flatMap(read).filter((r) => r.n.startsWith('asked-') && r.build === build && r.t <= Date.now() + 5000).sort((a, b) => b.t - a.t);
  // The skill runs this right after the launch, so an older note is another launch's and says nothing of this one.
  if (!asked.length || Date.now() - asked[0].t > 2 * 60_000) projectRefuse('no launch of a team role in the last 2 minutes is on record: the launch was refused, or the team\'s hooks are not in force and no guardrail holds. Launch nothing more; run the first step\'s check and show its output.');
  const recent = asked.filter((r) => r.sid === asked[0].sid ? asked[0].t - r.t < NEAR_MS : Date.now() - r.t < NEAR_MS);
  if (new Set(recent.map((r) => r.sid)).size > 1) projectRefuse('two sessions launched a team role in this repository in the last 10 minutes, so this one\'s cannot be told apart. Run one at a time: stop the role, and start again when the other is done.');
  // A role starts a moment after its launch, so its record is waited for: 20 s, or less where a test says so.
  const asks = Number(process.env.SPECKIT_TEAM_LAUNCH_WAIT_MS);
  const until = Date.now() + (asks > 0 ? Math.min(asks, 20_000) : 20_000);
  let missing;
  for (;;) {
    const starts = read(asked[0].sid).filter((r) => !r.n.startsWith('asked-') && r.build === build);
    missing = [...new Set(recent.map((a) => a.role))].filter((role) => {
      const asks = recent.filter((a) => a.role === role); const own = starts.filter((r) => r.role === role).sort((a, b) => b.t - a.t);
      // Launched in one step (each within 15 s of the next, #635), each needs a start of its own; an earlier step is over.
      const step = asks.findIndex((a, i) => i > 0 && asks[i - 1].t - a.t >= 15_000);
      return asks.slice(0, step < 0 ? undefined : step).some((a, i) => !(own[i]?.t >= a.t));
    });
    if (!missing.length || Date.now() >= until) break;
    pause(200);
  }
  if (missing.length) projectRefuse(`${missing.join(', ')}: its own hooks left no sign of a start, so it runs with no guardrail. Stop it, take none of its work, and show the user this line.`);
  projectSay(`speckit-team: check launch: ok, the hooks of ${recent.map((a) => a.role).join(', ')} are in force.`, 0);
}
if (mode === 'check') {
  const self = STAMP.exec(readOr(fileURLToPath(import.meta.url), ''));
  if (!self) projectRefuse('this hook is not an installed copy (it carries no build stamp). Install the team with node install.mjs and run the skill from it.');
  const [, version, build] = self;
  // #338: `check [team] --project <name>` also prints the project mode's block, so a skill's first step is one call.
  if (args[0] === 'launch' && args.length === 1) checkLaunch(build);
  const team = args[0] === 'team';
  const rest = args.slice(team ? 1 : 0);
  // 014: --project <name> and --module <name>[,<name>...], in any order, each at most once (contracts/module.md C5).
  const flags = {};
  for (let i = 0; i < rest.length; i += 2) {
    const [flag, value] = [rest[i], rest[i + 1]];
    if (!['--project', '--module'].includes(flag) || value === undefined || value.startsWith('--') || flag in flags) {
      projectRefuse(`takes [team], at most --project <name> and at most --module <name>[,<name>...], not ${rest.join(' ')}. Projects: ${projectNames().join(', ') || 'none'}.`);
    }
    flags[flag] = value;
  }
  const here = fwdPath(TEAM_DIR);
  const problems = []; const notes = [];
  const other = installAt(TEAM_DIR).filter((f) => f.build !== build);
  if (other.length) {
    problems.push(`${here} mixes builds: its hook is build ${build}, but ${other.map((f) => `${f.rel} is ${f.build ? `build ${f.build}` : 'unstamped'}`).join(', ')}. `
      + `Reinstall from one checkout: node install.mjs ${HOST === 'claude' ? '--claude-dir' : `--host ${HOST} --${HOST}-dir`} "${here}".`);
  }
  // A second install, in the host's folder for the user or for this repository.
  const [personal, project] = HOST === 'claude' ? [process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), path.join(root, '.claude')] : hostTeamDirs();
  // In a linked worktree the project's folder is a checkout of the main one's, whose hook this is.
  const copy = HOST !== 'claude' && canonical(TEAM_DIR) === canonical(path.join(path.dirname(commonDir), path.basename(project)))
    && installAt(project).every((f) => f.build === build) ? project : null;
  for (const dir of [personal, project, ...(HOST === 'codex' ? [path.join(root, '.agents')] : [])].filter((d) => canonical(d) !== canonical(TEAM_DIR) && d !== copy)) {
    const files = installAt(dir);
    if (!files.length) continue;
    const builds = [...new Set(files.map((f) => f.build ?? 'unstamped'))];
    const two = `two installs of the team: ${here} (build ${build}) and ${fwdPath(dir)} (${builds.map((b) => (b === 'unstamped' ? b : `build ${b}`)).join(', ')})`;
    if (HOST === 'codex') problems.push(twoOnCodex(TEAM_DIR, dir));
    else if (HOST !== 'claude') {
      // Which of the two Antigravity takes is not measured, so only two of one build may run.
      if (builds.length === 1 && builds[0] === build) notes.push(`note: ${two}, the same build.`);
      else problems.push(`${two}, so a run can take its skill from one and its agents from the other. Remove one (node install.mjs --host ${HOST} --${HOST}-dir "${fwdPath(dir)}" --uninstall), or install the same checkout into both.`);
    } else if (builds.length === 1 && builds[0] === build) notes.push(`note: ${two}, the same build; a personal skill is the one Claude Code runs.`);
    else {
      problems.push(`${two}. Claude Code takes a personal skill over a project one of the same name (#175), so a run can take its skill `
        + `from one and its agents from the other. Remove one (node install.mjs --claude-dir "${fwdPath(dir)}" --uninstall), or install the same checkout into both.`);
    }
  }
  if (HOST === 'claude' && canonical(project) === canonical(TEAM_DIR)) {
    const t = trusted(root);
    if (t.ok === false) {
      problems.push(`the team is installed in ${here}, and Claude Code has not trusted ${fwdPath(root)} (${fwdPath(t.conf)}; a trusted folder above it does not count): `
        + 'it skips the frontmatter hooks of agents from a folder it has not trusted, so their guardrails would not run. '
        + `Open Claude Code in ${fwdPath(root)} once and accept the trust dialog.`);
    }
    if (t.ok === null) notes.push(`note: could not tell whether Claude Code trusts ${fwdPath(root)}: ${fwdPath(t.conf)} is not JSON. Untrusted, the agents' frontmatter hooks do not run.`);
  }
  if (isOwnRepo('HEAD')) {
    const mine = buildOf(root);
    if (mine !== build) notes.push(`note: the installed team is build ${build}, not this checkout's (build ${mine}): run node install.mjs to run what is checked out.`);
  }
  // 011 FR-015, FR-016: on another host, whether its hooks are in force, which rules are weaker there, and whether
  // the host is newer than the version this build was checked on (contracts/hosts.md section 4).
  const hostLines = [];
  if (hostEdge) {
    if (HOST === 'codex') {
      const armedDir = path.join(stateDir, 'armed');
      const fresh = (f) => {
        const r = readState(path.join(armedDir, f));
        const age = r && typeof r === 'object' && typeof r.at === 'string' ? Date.now() - Date.parse(r.at) : NaN;
        return r?.build === build && age < 60_000 && age > -5_000;
      };
      let armed = false;
      try { armed = fs.readdirSync(armedDir).some(fresh); } catch { /* no record */ }
      if (!armed) {
        problems.push("the team's hooks are not in force: Codex did not run them for this call, so no guardrail would hold. "
          + 'Start codex, type /hooks and trust the speckit-agents entries: Codex runs no hook you have not trusted, and says nothing when it skips one. '
          + (canonical(project) === canonical(TEAM_DIR) ? `The team is installed in this repository (${here}), whose hooks and agents Codex loads only once it trusts the project: accept that when codex asks. ` : '')
          + 'If they are trusted, see that codex features list shows hooks as true. Then run this again.');
      }
    }
    const again = `Reinstall the team: ${reinstallHere()}.`;
    if (hostEdge.HOSTS[HOST].roleHooks) {
      hostLines.push(`experimental: the team on ${HOST} is experimental; docs/hosts.md of the speckit-agents repo says what holds there.`);
      const bad = roleFilesProblem(TEAM_DIR, build, [...TEAM_ROLES, 'patcher']);
      if (bad) problems.push(`${bad}, so a role would run without its guardrails. ${again}`);
      const entries = readState(path.join(TEAM_DIR, 'hooks', 'speckit-agents.install.json'))?.hookEntries;
      const group = readState(path.join(TEAM_DIR, 'hooks.json'))?.['speckit-agents'];
      if (!group || !entries || JSON.stringify(group) !== JSON.stringify(entries)) problems.push(`the speckit-agents group of ${here}/hooks.json is missing or not as installed, so neither a launch nor a typed command is checked. ${again}`);
    }
    // The repository's Spec Kit, set up for another assistant only: its skills lie where this host does not look.
    const kit = hostEdge.HOSTS[HOST].specKit?.integration;
    const setUp = readState(path.join(root, '.specify', 'integration.json'))?.installed_integrations;
    if (kit && Array.isArray(setUp) && setUp.length && setUp.every((x) => typeof x === 'string') && !setUp.includes(kit)) {
      // The file is the repository's: a name is shown only when it is one.
      const names = setUp.length <= 8 && setUp.every((x) => /^[a-z0-9][a-z0-9_-]{0,39}$/i.test(x)) ? setUp.join(', ') : 'another assistant';
      notes.push(`note: this repository's Spec Kit is set up for ${names}, not for ${HOST}. The team runs as it is, since its roles read Spec Kit's steps from where they lie; to type Spec Kit's own commands on ${HOST} too, run specify init --here --integration ${kit}.`);
    }
    // One line per reason, with every rule it covers.
    const weaker = new Map();
    for (const g of hostEdge.GUARDRAILS ?? []) {
      const cell = g[HOST];
      if (!cell || cell.status === 'held') continue;
      const why = `${cell.status === 'weaker' ? '' : 'not held: '}${cell.reason}`;
      weaker.set(why, [...(weaker.get(why) ?? []), g.rule]);
    }
    for (const [why, rules] of weaker) hostLines.push(`weaker: ${rules.join(', ')}: ${why}`);
    const pinned = str(readState(path.join(TEAM_DIR, 'hooks', 'speckit-agents.install.json'))?.checkedOn);
    const parts = (v) => /(\d+)\.(\d+)\.(\d+)/.exec(v ?? '')?.slice(1).map(Number);
    let installed = null;
    // Run from the temp folder with the current folder taken out of Windows' search: a repository must not be able
    // to supply the program this runs by holding a file of its name.
    try {
      installed = /\d+\.\d+\.\d+/.exec(spawnSync(`${HOST === 'codex' ? 'codex' : 'agy'} --version`, { shell: true, encoding: 'utf8', timeout: 8000, cwd: os.tmpdir(),
        env: { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' } }).stdout ?? '')?.[0] ?? null;
    } catch { /* not on PATH */ }
    const [a, b] = [parts(installed), parts(pinned)];
    const ahead = a && b ? a[0] - b[0] || a[1] - b[1] || a[2] - b[2] : null;
    if (ahead > 0) hostLines.push(`newer: ${HOST} ${installed} is newer than ${pinned}, the last version checked`);
    // Plan D6: an older Antigravity lets a call through, or refuses it, on other answers than the ones checked.
    if (hostEdge.HOSTS[HOST].floor && ahead < 0) problems.push(`${HOST} ${installed} is older than ${pinned}, the oldest release the team's hooks are known to work on. Update it, then run this again.`);
    if (hostEdge.HOSTS[HOST].floor && ahead === null) notes.push(`note: agy --version gave no version, so whether this release is one the hooks were checked on (${pinned ?? 'unknown'} or newer) is not known.`);
  }
  if (problems.length) projectSay(problems.map((p) => `speckit-team: check: ${p}`).join('\n'), 1);
  const shown = flags['--project'] !== undefined ? renderProject(flags['--project']) : null;
  if (shown?.refused) projectRefuse(shown.refused);
  // Each module once, in the order named (D-P5); any refused one is the whole answer.
  const modules = flags['--module'] === undefined ? [] : [...new Set(flags['--module'].split(','))].map(renderModule);
  const no = modules.find((m) => m.refused);
  if (no) projectRefuse(no.refused);
  projectSay([`speckit-team: check: ok, speckit-agents ${version} build ${build} in ${here}`, ...notes, ...hostLines, ...(team ? repoState() : []),
    ...(shown ? [shown.block] : []), ...modules.flatMap((m) => ['', m.block])].join('\n'), 0);
}

// The tools a scope rule judges: the writer agents' frontmatter matcher for it before #337.
const SCOPED_TOOLS = /^(Write|Edit|MultiEdit|NotebookEdit|Bash)$/;
// The write scope of a PreToolUse Write, Edit or Bash call: decides and exits, or for Bash sets scopeBash,
// which is judged at the end of this script. Run by `scope`, and by `gate ... scope <rule>` (#337).
// 011 FR-008: the further paths one write call names. Claude Code's write tools name one file (file_path, or
// notebook_path); another host's edit tool can change several in one call, and the host edge passes them as
// file_paths. Null when the field is there and is not a list of paths: never read as nothing to check.
function morePaths(ti) {
  const many = ti.file_paths;
  if (many === undefined || many === null) return [];
  return Array.isArray(many) && many.every((p) => str(p)) ? many : null;
}
function scopeCheck(sargs) {
  const ti = input.tool_input || {};
  const viaBash = input.tool_name === 'Bash';
  const given = viaBash ? ti.command : ti.file_path ?? ti.notebook_path;
  const more = viaBash ? [] : morePaths(ti);
  if (more === null) noDecision('tool_input.file_paths is not a list of paths');
  const none = given === undefined || given === null || given === '';
  if (none && !more.length) process.exit(0);
  // patcher's Bash calls are patch mode's to judge, with the fast track's own rules.
  if (viaBash && sargs[0] === 'protected') process.exit(0);
  const file = str(given);
  if (!file && !none) noDecision(`tool_input.${viaBash ? 'command' : 'file_path'} is ${Array.isArray(given) ? 'an array' : typeof given}, not a ${viaBash ? 'command' : 'path'}`);
  // 009: `scope role` holds the main session to the acting role skill's lane (contract section 5).
  let ruleArgs = sargs;
  let actor = who;
  if (sargs[0] === 'role') {
    const id = str(input.session_id);
    if (agentId || !id || !SESSION_ID.test(id)) process.exit(0);
    const rec = readState(roleFile(id));
    if (rec === undefined) process.exit(0);
    if (!rec || typeof rec !== 'object' || !Object.hasOwn(ROLE_LANES, rec.role)) {
      deny('speckit-team: the role record for this session is unreadable or incomplete, so no role lane can be applied. '
        + 'Report this to the user, who removes the file; do not edit it yourself.');
    }
    if (roleEnded(rec)) { addNote(dropRole(rec)); finish(); }
    ruleArgs = ROLE_LANES[rec.role];
    actor = rec.role;
  }
  // #541: a command the host edge marked as PowerShell's is read with PowerShell's words.
  if (viaBash) scopeBash = { command: file, actor, ruleArgs, shell: input.tool_shell };
  else {
    const files = [...(file ? [file] : []), ...more];
    for (const f of files) {
      const why = laneProblem(actor, ruleArgs, path.resolve(cwd, f), f, false);
      if (why) deny(why);
    }
    // #486: an implementer Write/Edit to a production file marks it untested until a Bash test command runs.
    if (agentKey && ruleArgs[0] === 'no-tests') {
      for (const f of files) {
        const rel = repoRel(path.resolve(cwd, f));
        if (rel && !TASKS_FILE.test(rel) && !isDoc(rel) && !rel.startsWith('specs/')) {
          try { writeJson(path.join(stateDir, 'agents', `${agentKey}.untested.json`), { file: rel, at: new Date().toISOString() }); } catch { /* non-blocking */ }
        }
      }
    }
    process.exit(0);
  }
}
if (gateRestart) {
  try { const start = gateStartRecord(); if (start) writeJson(gateStartFile(agentKey), start); } catch (e) {
    addNote(`speckit-team: ${who}'s new start record could not be written (${e.message}); its next APPROVED is checked against its first start.`);
  }
}
if (mode === 'scope') scopeCheck(args);

if (mode === 'gate') {
  // A typed /speckit-implement fires UserPromptExpansion, not UserPromptSubmit or PreToolUse(Skill).
  const typed = event === 'UserPromptExpansion';
  // A typed /speckit-team starts a request, whose team is chosen afresh (FR-009). Typed with
  // `--team noagents`, it records that no agent runs. Only the user's own typing does that: a model
  // cannot type a slash command. Never a decision (contract section 7).
  if (typed && /(^|:)speckit[-.]team$/.test(input.command_name || '')) {
    const id = str(input.session_id);
    if (!id || !SESSION_ID.test(id)) process.exit(0);
    fs.rmSync(teamFile(id), { force: true });
    fs.rmSync(projectFile(id), { force: true });
    fs.rmSync(choiceFile(id), { force: true });
    dropRoleFiles(id);
    const roles = typedRoles(str(input.command_args) ?? (str(input.prompt) ?? '').replace(/^\s*\/\S*/, ''));
    // #366: without --team the skill asks which team runs; record where the transcript stood, so a launch of a
    // smaller team can be held until the user's answer is in it. #373: with --team and a list of team roles, the
    // same record keeps them, so a launch whose Team line drops one is held the same way. A list the skill refuses
    // (a word that is no team role) records nothing: no launch follows it.
    const typedTeam = roles?.length && roles.every((r) => TEAM_ROLES.includes(r)) ? TEAM_ROLES.filter((r) => roles.includes(r)) : null;
    // #431: `--team ?` asks the team question; without --team the full team runs unasked. Both hold a smaller team.
    const ask = roles?.length === 1 && roles[0] === '?';
    if (roles === null || ask || typedTeam) {
      const t = str(input.transcript_path);
      let offset = null;
      // A session's first prompt comes before its transcript exists: everything in it is after the request.
      try { if (t) offset = fs.statSync(t).size; } catch (e) { if (e.code === 'ENOENT') offset = 0; }
      if (offset !== null) writeJson(choiceFile(id), { session_id: id, transcript: t, offset, ...(typedTeam ? { typed: typedTeam } : {}), ...(ask ? { ask: true } : {}), ...(str(input.prompt_id) ? { prompt_id: str(input.prompt_id) } : {}), at: new Date().toISOString() });
    }
    // `skill-agents noagents` and `hybrid noagents` (or `hybrid skill-agents`) are refused combinations, which the skill
    // reports; the hook records nothing.
    const afterTeam = (str(input.command_args) ?? (str(input.prompt) ?? '').replace(/^\s*\/\S*/, '')).trim().split(/\s+/);
    const nextWord = (afterTeam[afterTeam.indexOf('--team') + 2] ?? '').toLowerCase();
    const typedMode = roles?.length === 1 && (roles[0] === 'skill-agents' ? nextWord !== 'noagents'
      : roles[0] === 'hybrid' && nextWord !== 'noagents' && nextWord !== 'skill-agents') ? roles[0] : null;
    if (typedMode) {
      const hybrid = typedMode === 'hybrid';
      // 011: these two modes keep each role's rules in a skill's own hooks. On a host without them the request is
      // stopped here, since run there it would hold nothing and say nothing about it.
      if (hostEdge && !hostEdge.HOSTS[HOST].skillHooks) block(`speckit-team: --team ${typedMode} is not available on ${HOST}: its rules are declared in a skill's hooks, which ${HOST} does not have. Type the request without it; the roles then run as agents, each held by the team's hooks.`);
      const missing = missingRoleSkills(hybrid ? HYBRID_WRITERS : TEAM_ROLES);
      if (missing.length) block(`speckit-team: --team ${typedMode} needs the role skills ${missing.map((r) => `speckit-role-${r}`).join(', ')}, which are not installed. Run node install.mjs and type the request again.`);
      writeJsonAtomic(teamFile(id), { session_id: id, roles: TEAM_ROLES, skillAgents: true, ...(hybrid ? { hybrid: true } : {}), ...(afterTeam.includes('--security') ? { security: true } : {}), at: new Date().toISOString() });
      emit({ systemMessage: (hybrid ? HYBRID_START : SKILL_AGENTS_START)(afterTeam.includes('--load-test')) });
    }
    if (roles?.length !== 1 || roles[0] !== 'noagents') process.exit(0);
    writeJsonAtomic(teamFile(id), { session_id: id, roles: [], noagents: true, at: new Date().toISOString() });
    emit({ systemMessage: 'speckit-team: no agents for this request: /speckit-implement in this session skips the audit gate until the next /speckit-team or team agent launch' });
  }
  if (typed && !/(^|:)speckit[-.]implement$/.test(input.command_name || '')) process.exit(0);
  // Reporting back is not work. Gating SubagentHandback leaves a blocked agent unable to say so.
  if (event === 'PreToolUse' && input.tool_name === 'SubagentHandback') process.exit(0);
  if (event === 'PreToolUse' && input.tool_name === 'Agent') {
    // Never a decision, but one: only the team and project records change, and only at the main session's launch
    // of a team role (or patcher, for the project). A subagent's Agent call (#102) and a launch of any
    // other agent (#103) change nothing. The exception is the third spec-auditor launch after two FAILs (#242).
    const id = str(input.session_id);
    const role = str(input.tool_input?.subagent_type)?.toLowerCase();
    if (agentId || !id || !SESSION_ID.test(id) || typeof input.tool_input?.prompt !== 'string') process.exit(0);
    if (!TEAM_ROLES.includes(role) && role !== 'patcher') process.exit(0);
    // #606: in --team skill-agents every role, and in --team hybrid each writer, runs as a skill. Let through, the launch
    // would replace the request's team record below and end the mode in silence: the next role skill call was then
    // denied as if the request had not been typed that way. Denied before anything is written, so the mode stays.
    const asSkill = role === 'patcher' ? null : teamOf();
    if (asSkill?.skillAgents && (!asSkill.hybrid || HYBRID_WRITERS.includes(role))) {
      const typedAs = asSkill.hybrid ? 'hybrid' : 'skill-agents';
      deny(`speckit-team: this request runs in --team ${typedAs}, where ${role} runs as a skill: call the Skill speckit-role-${role} `
        + `with the role's Inputs as its args, not an agent. A launch would end the mode. To run the roles as agents, the user types `
        + `the request again without --team ${typedAs}.`);
    }
    if (role === 'architect' || role === 'spec-auditor') holdQuestions(feature());
    if (role === 'architect') {
      const line = parseTeam(input.tool_input.prompt);
      const own = line && !('bad' in line) ? line.roles : [];
      // The typed team holds until the user has answered; a launch without the review after that is their choice.
      const choice = readState(choiceFile(id));
      const typed = Array.isArray(choice?.typed) && !(own.length && choice.typed.includes('security-reviewer') && !own.includes('security-reviewer') && answeredLater(choice, id)) ? choice.typed : [];
      holdSecuritySpec(feature(), [...own, ...typed]);
    }
    if (role === 'spec-auditor') holdAudit(feature(), str(input.tool_use_id));
    const line = parseTeam(input.tool_input.prompt);
    if (role === 'implementer' && (!line || 'bad' in line || line.roles.includes('test-writer'))) {
      holdTests(id, input.tool_input.prompt, str(input.tool_use_id), 'launch implementer again');
    }
    // The project for the agents this launch starts (feature 007): set from the Project line, or removed.
    // #331: every notice is collected and said once at the end, after the record is written.
    const named = parseProject(input.tool_input.prompt);
    fs.rmSync(projectFile(id), { force: true });
    if (named) {
      const r = renderProject(named);
      if (r.refused) addNote(`speckit-team: the Project line names ${named}, which is not a project (${r.refused}); agents start without project context`);
      else writeJson(projectFile(id), { session_id: id, name: named, at: new Date().toISOString() });
    }
    // 014 C6: the modules for the agents this launch starts, set from the Module line or removed; never for patcher.
    fs.rmSync(moduleFile(id), { force: true });
    const modules = [];
    for (const name of role === 'patcher' ? [] : parseModules(input.tool_input.prompt)) {
      const r = renderModule(name);
      if (r.refused) addNote(`speckit-team: the Module line names ${name}, which is not a module (${r.refused}); agents start without it`);
      else modules.push(name);
    }
    if (modules.length) writeJson(moduleFile(id), { session_id: id, names: modules, at: new Date().toISOString() });
    if (role === 'patcher') finish();
    // #428: a gate's launch in a hybrid request keeps the request's team and closes the acting writer role, whose lane
    // and report are checked as at the next role skill call: a gate never starts on a writer's unchecked changes.
    const hy = teamOf();
    if (hy?.hybrid && !HYBRID_WRITERS.includes(role)) {
      if (role === 'security-reviewer') needPhase(input.tool_input.prompt, 'Launch it again');
      const live = readState(roleFile(id));
      if (live !== undefined) closeRole(live, 'agent');
      dropRoleFiles(id);
      if (role === 'security-reviewer') { try { recordLaunch(id, input.tool_input.prompt, role); } catch { /* unrecorded: its PASS is then not recorded, and says so */ } }
      // #510: the role's word on the prompt's first line was read above; the gate is launched without it.
      const rest = withoutWord(live, input.tool_input.prompt);
      if (rest !== null) emit({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { ...input.tool_input, prompt: rest } } });
      finish();
    }
    const team = parseTeam(input.tool_input.prompt);
    // #366: a team smaller than the full one, in a request typed without --team, goes only after the user's answer.
    const choice = readState(choiceFile(id));
    if (choice !== undefined && Array.isArray(choice?.typed)) {
      // #373, #489: the roles the user typed after --team (or via --security / --load-test), held until the user says otherwise.
      const launched = team && !('bad' in team) ? team.roles : CORE_ROLES;
      const dropped = choice.typed.filter((r) => (CORE_ROLES.includes(r) || r === 'load-tester' || r === 'security-reviewer') && !launched.includes(r));
      if (dropped.length && !answeredLater(choice, id)) {
        deny(`speckit-team: the user typed --team ${choice.typed.join(',')}, and this Team: line drops ${dropped.join(', ')}. `
          + 'Launch with the roles the user typed, in pipeline order; to run fewer, ask the user first and launch only after the answer.');
      }
    } else if (choice !== undefined) {
      const smaller = Boolean(team) && !('bad' in team) && !CORE_ROLES.every((r) => team.roles.includes(r));
      if (smaller && !answeredLater(choice, id)) {
        deny(choice?.ask === true
          ? 'speckit-team: nobody chose this team. The request was typed with --team ?, so ask the team question (## Team of the skill) and stop; '
            + 'launch with this Team: line only after the user has answered. The full team, the recommended option, needs no answer.'
          : 'speckit-team: nobody chose this team. The request was typed without --team, so the full team runs: launch with no Team: line. '
            + 'To run fewer roles the user types /speckit-team --team <roles> <request>, or --team ? <request> to be asked.');
      }
    }
    // No Team line, or one naming a non-role: the full team (FR-002).
    let roles = team && !('bad' in team) ? team.roles : CORE_ROLES;
    const was = teamOf();
    // #527: security-reviewer and load-tester are opt-in. In a request /speckit-team recorded (its team, or the typed
    // request's choice before the first launch), a launch of one goes only when that team has it or the launch's own
    // Team: line names it. A session with no recorded request is not judged.
    const OPT_IN = { 'security-reviewer': '--security', 'load-tester': '--load-test' };
    if (OPT_IN[role] && !(team && !('bad' in team) && team.roles.includes(role))) {
      // Judged only in a request typed as /speckit-team: its choice record at the first launch, then the team record's
      // `request` mark (or a skill-agents or hybrid record, which only a typed request writes).
      const typedReq = choice !== undefined || was?.request === true || was?.skillAgents === true;
      const has = !typedReq ? true : choice !== undefined ? Array.isArray(choice?.typed) && choice.typed.includes(role)
        : was.skillAgents && role === 'security-reviewer' ? was.security : was.roles.includes(role);
      if (!has) {
        deny(`speckit-team: ${role} is not in this request's team: it runs only with ${OPT_IN[role]} or when --team names it. `
          + 'Go on without it; if the user asked for it in this request, launch it with a Team: line that names it.');
      }
    }
    // An @-mention outside any request is the user's own review, whatever its phase.
    if (role === 'security-reviewer' && (team || choice !== undefined || was?.request === true)) needPhase(input.tool_input.prompt, 'Launch it again');
    // Within a request the team never loses spec-auditor once it has it (#101), nor security-reviewer (#625): each has a
    // gate that reads the team. A typed /speckit-team starts the next request. The rest of the line still narrows the team.
    for (const [gatekeeper, gate] of [['spec-auditor', 'the audit gate stays on'], ['security-reviewer', 'the architect still waits for its PASS on the spec']]) {
      if (!was?.roles.includes(gatekeeper) || roles.includes(gatekeeper) || (gatekeeper === 'security-reviewer' && was.skillAgents)) continue;
      roles = TEAM_ROLES.filter((r) => r === gatekeeper || roles.includes(r));
      addNote(`speckit-team: the Team line drops ${gatekeeper}, which this request's team has; ${gate}. A new /speckit-team request chooses a new team.`);
    }
    writeJsonAtomic(teamFile(id), { session_id: id, roles, ...(choice !== undefined || was?.request === true ? { request: true } : {}), at: new Date().toISOString() });
    // Only once the team is on record: a launch refused above leaves the choice, so the next one is held to it too.
    if (choice !== undefined) fs.rmSync(choiceFile(id), { force: true });
    if (team && 'bad' in team) addNote(`speckit-team: the Team line names ${team.bad}, not a team role; the full team's gates apply`);
    else if (team) addNote(`speckit-team: team for this session: ${roles.join(', ')}; audit gate ${roles.includes('spec-auditor') ? 'on' : 'off, spec-auditor is not in the team'}`);
    if (was?.noagents) addNote("speckit-team: a team agent was launched in a no-agents request; the full team's gates apply from here");
    // #429: under `--models fast` a stub pass and a dictated revision go out on haiku. Only the model changes, and only
    // when the call names none.
    // #463, #490: the test-writer or implementer launch this gate lets through, for its SubagentStart to claim.
    if (role === 'implementer' || role === 'test-writer' || role === 'security-reviewer') { try { recordLaunch(id, input.tool_input.prompt, role); } catch { /* unrecorded: the transcript decides */ } }
    const quick = quickModel(role, input.tool_input);
    if (quick) emit({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { ...input.tool_input, model: quick } } });
    finish();
  }
  if (event === 'PreToolUse' && input.tool_name === 'Skill') {
    const ti = input.tool_input || {};
    const skillName = ti.skill_name || ti.skill || ti.name || '';
    const roleSkill = typeof skillName === 'string' ? ROLE_SKILL.exec(skillName)?.[2] : null;
    if (roleSkill && TEAM_ROLES.includes(roleSkill)) {
      // A role skill call of the main session (contract section 4).
      if (agentId) process.exit(0);
      const id = str(input.session_id);
      const current = teamOf();
      if (!current?.skillAgents) {
        // #606: a request whose roles run as agents (a /speckit-team typed without the mode, or a team agent's launch) is
        // named, so the call is not read as a mistyped request.
        const asAgents = current && !current.noagents
          ? ` This session's request runs its roles as agents: launch @agent-${roleSkill}, or the user types the request again as /speckit-team --team skill-agents <request>.` : '';
        deny(`speckit-role-${roleSkill} runs only in a request typed as /speckit-team --team skill-agents <request>`
          + `${HYBRID_WRITERS.includes(roleSkill) ? ' or /speckit-team --team hybrid <request>' : ''}.${asAgents}`);
      }
      if (teamOf().hybrid && !HYBRID_WRITERS.includes(roleSkill)) {
        deny(`speckit-role-${roleSkill} does not run in --team hybrid: ${roleSkill} runs as an agent there. Launch @agent-${roleSkill} in the foreground.`);
      }
      if (roleSkill === 'security-reviewer') needPhase(str(input.tool_input?.args) ?? '', 'Call the Skill again');
      const auditGate = () => {
        const gap = ['test-writer', 'implementer', 'load-tester', 'spec-gatekeeper'].includes(roleSkill) ? auditProblem() : null;
        if (gap) deny(`Implementation gate: ${gap}. Run ${auditorRef()} and get VERDICT: PASS first.`);
      };
      const live = readState(roleFile(id));
      if (live !== undefined) closeRole(live, 'skill', auditGate);
      auditGate();
      // #341: the agent's `gate retries` limit, on the role's call. After closeRole, which counts the RED it closes.
      if (roleSkill === 'implementer' && feature()) retryLimit(feature());
      // #353: the audit's holds (open decisions, the two-FAIL limit of #242) on the role's call, as on the
      // agent's launch. After closeRole, which counts the FAIL it closes.
      if (roleSkill === 'architect' || roleSkill === 'spec-auditor') holdQuestions(feature());
      if (roleSkill === 'architect') holdSecuritySpec(feature());
      if (roleSkill === 'spec-auditor') holdAudit(feature(), str(input.tool_use_id));
      if (roleSkill === 'implementer') holdTests(id, str(input.tool_input?.args) ?? '', str(input.tool_use_id), 'call the Skill speckit-role-implementer again');
      const start = roleSkill === 'spec-gatekeeper' ? gateStartRecord() : startRecord();
      if (start) {
        const transcript = str(input.transcript_path);
        // #180: an unreadable transcript leaves the role's start unknown (null), never 0, which would read
        // earlier turns as the role's report.
        let offset = null;
        try { if (transcript) offset = fs.statSync(transcript).size; } catch { /* unreadable: start unknown */ }
        const feat = feature();
        // The last role's Stops are over: its claims (#284) go once the new record has replaced the old one whole, so a
        // late Stop of the last role never finds no record. A record that cannot be written takes the old one with it.
        const rec = {
          session_id: id, role: roleSkill, ...start, transcript: transcript ?? null, offset, prompt_id: str(input.prompt_id),
          feature: feat, fingerprint: roleSkill === 'spec-auditor' && feat ? fingerprint(feat) : null, at: new Date().toISOString(),
          // #479: what the unticked-task check needs of the call's args, never their text.
          launch: roleSkill === 'implementer' ? launchOf(str(input.tool_input?.args) ?? '') : null,
          ...(roleSkill === 'security-reviewer' ? { security: securityStart(feat, str(input.tool_input?.args)) } : {}),
        };
        try { writeJsonAtomic(roleFile(id), rec); } catch (e) { dropRoleFiles(id); throw e; }
        dropRoleClaims(id);
      }
      finish();
    }
    if (!/(^|:)speckit[-.]implement$/.test(typeof skillName === 'string' ? skillName : '')) process.exit(0);
  }
  const problem = auditSkipped() ? null : auditProblem();
  if (problem) {
    const reason = `Implementation gate: ${problem}. Run ${auditorRef()} and get VERDICT: PASS first.`;
    if (typed) block(reason);
    deny(reason);
  }
  const feat = runFeature();
  if (args[0] === 'retries' && feat) retryLimit(feat);
  if (agentId) {
    // #587: start writes the record; one it took in another tree (a worktree launch it could not tell) is taken again
    // here, in the agent's own tree.
    const had = readState(baseFile(agentKey));
    if (had === undefined || (had && typeof had.root === 'string' && had.root !== root)) {
      const start = startRecord();
      if (start) { writeJson(baseFile(agentKey), { ...start, root }); fs.rmSync(laneDoneFile(agentKey), { force: true }); }
    }
  }
  // #337: `gate [retries] scope <rule>` is test-writer's and implementer's one PreToolUse entry, so a write
  // or Bash call costs one process and one git call instead of two. The scope rule sees write tools only.
  // #493: deny bare unfiltered full-suite test commands in a worktree implementer.
  if (event === 'PreToolUse' && input.tool_name === 'Bash' && input.agent_type === 'implementer' && agentKey && readState(launchFile(agentKey))?.worktree === true) {
    const cmd = str(input.tool_input?.command) ?? '';
    // Each command as typed, less its redirections, the group it opens or closes and what is set or timed before it.
    const BARE_TEST = /^(?:(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:test|t)|pytest|cargo\s+test|node\s+--test)(?:\s+(?:-q|-v+|-x|-s|--quiet|--verbose|--silent|--all|--workspace|--))*$/;
    const plain = (seg) => seg.trim().replace(/^[({\s]+|[)}\s]+$/g, '').replace(/^(?:(?:env|time|[A-Za-z_]\w*=(?:'[^']*'|"[^"]*"|[^\s'"]*))\s+)+/, '');
    if (cmd.replace(/(?:\d*>>?&\d|&>>?\s*\S+|\d*(?:>>?|<)\s*[^\s&|;<>]+)/g, ' ').split(/[;&|\n]+/).some((seg) => BARE_TEST.test(plain(seg)))) {
      deny('Worktree test scope: do not run the full test suite in a worktree (sibling slices are not built here). Pass only your slice\'s test file path(s) to the test runner.');
    }
  }
  const scopeAt = args.indexOf('scope');
  if (scopeAt < 0 || event !== 'PreToolUse' || !SCOPED_TOOLS.test(str(input.tool_name) ?? '')) process.exit(0);
  scopeCheck(args.slice(scopeAt + 1));
}

// The retry limit: deny once implementer (agent or role, #341) reported RESULT: RED MAX_RED times in a row on
// the current plan and tasks, or when the count cannot be read.
function retryLimit(feat) {
  const r = readState(retryFile(feat));
  if (r === null) {
    deny(`Retry limit: the retry record for ${feat} is unreadable, so no further attempt can be allowed. `
      + `Delete ${retryFile(feat)} to reset it.`);
  }
  if (redCount(r, feat) < MAX_RED) return;
  // A team without architect has nobody to rethink the plan (#106, contract section 5).
  const team = teamOf();
  const next = team && !team.roles.includes('architect')
    ? "There is no architect in this run's team, so the user decides"
    : 'The architect rethinks plan.md or tasks.md (the new audit resets the count), or the user decides';
  deny(`Retry limit: implementer reported RESULT: RED ${MAX_RED} times in a row on ${feat} with the current plan and tasks. `
    + `Stop and report back; do not try to reset the count. ${next}, and only the user retries unchanged by deleting ${retryFile(feat)}.`);
}

// #242: after two spec-auditor FAILs in a row, the main session's next launch of it is refused until the user
// says to go on. The count is per feature and a PASS clears it. `audit --approve` is run by the skill only on
// the user's yes, and spends the approval on one launch. The hook refuses; it cannot tell the user's yes from a model's.
// `decisions --recommended`: the plan stop's record when every answer is the option the architect recommended
// (skill step 2). Under each `### D<n>` of plan.md's `## Open Decisions` it adds the Answer line, renames the
// section `## Decisions` (or moves the entries under one that exists), and applies the recommended options'
// `Spec:` lines to spec.md. All or nothing: a line it cannot place is named and no file changes. In the full
// runs of 2026-11-08 and 2026-11-10 the main session wrote these edits by hand in 3 to 4 responses.
// The IDs of the `### D<n>` entries under plan.md's `## Open Decisions`, in order; none when the section is absent.
function openDecisions(planText) {
  const lines = planText.split(/\r?\n/);
  const start = lines.findIndex((l) => /^## Open Decisions\s*$/.test(l));
  if (start < 0) return [];
  const ids = [];
  for (let i = start + 1; i < lines.length && !/^## /.test(lines[i]); i += 1) { const m = /^### (D\d+)\b/.exec(lines[i]); if (m) ids.push(m[1]); }
  return ids;
}
const SPEC_FORMS ='`Spec: <ID>: "<the line as it is>" becomes "<new wording>"` or `Spec: under <heading>: add "<line>"`';
function recordRecommended(planText, specText, planRel, specRel, day) {
  const eolOf = (t) => (t.includes('\r\n') ? '\r\n' : '\n');
  const planEol = eolOf(planText); const specEol = eolOf(specText);
  let plan = planText.split(planEol);
  const start = plan.findIndex((l) => /^## Open Decisions\s*$/.test(l));
  if (start < 0) return { problems: [`${planRel} has no ## Open Decisions section`] };
  const nextSection = (lines, from) => { const i = lines.findIndex((l, n) => n > from && /^## /.test(l)); return i < 0 ? lines.length : i; };
  const end = nextSection(plan, start);
  const heads = [];
  for (let i = start + 1; i < end; i += 1) { const m = /^### (D\d+)\b/.exec(plan[i]); if (m) heads.push({ i, id: m[1] }); }
  if (!heads.length) return { problems: [`the ## Open Decisions section of ${planRel} lists no ### D<n> decision`] };
  const problems = []; const answers = []; const edits = [];
  heads.forEach((h, n) => {
    const to = n + 1 < heads.length ? heads[n + 1].i : end;
    // An option starts `- **A`, as the architect is told to write it, or `- **Option A` (#306), or either without
    // the bullet (#310): all were seen before the rule. A bold item that goes on in words (`- **A letter`) is detail.
    const opts = [];
    for (let i = h.i + 1; i < to; i += 1) { const m = /^(?:- )?\*\*(?:Option )?([A-Z])(?![A-Za-z]| [a-z])/.exec(plan[i]); if (m) opts.push({ letter: m[1], from: i, rec: /\(recommended\)/i.test(plan[i]) }); }
    const k = opts.findIndex((o) => o.rec);
    if (k < 0) { problems.push(opts.length ? `${h.id}: no option is marked (recommended)` : `${h.id}: no option line found (one starts "- **A (recommended):" or "- **B:")`); return; }
    answers.push({ i: h.i, id: h.id, letter: opts[k].letter });
    for (let i = opts[k].from; i < (k + 1 < opts.length ? opts[k + 1].from : to); i += 1) {
      const m = /^\s*Spec:\s*(.*?)\s*$/.exec(plan[i]);
      if (!m) continue;
      const add = /^under (.+?): add "(.*)"$/.exec(m[1]);
      const at = m[1].indexOf(': "'); const rest = at < 0 ? '' : m[1].slice(at + 3); const sep = rest.indexOf('" becomes "');
      if (add) edits.push({ id: h.id, heading: add[1], line: add[2] });
      else if (sep >= 0 && rest.endsWith('"') && rest.length > sep + 11) edits.push({ id: h.id, old: rest.slice(0, sep), neu: rest.slice(sep + 11, -1) });
      else problems.push(`${h.id}: not ${SPEC_FORMS}: ${plan[i].trim()}`);
    }
  });
  let spec = specText.split(specEol).join('\n');
  const title = (l) => (/^#{1,6}\s+(.*?)\s*$/.exec(l)?.[1] ?? null)?.replace(/\s*\*\([^)]*\)\*$/, '').toLowerCase() ?? null;
  for (const e of edits) {
    if ('old' in e) {
      const times = e.old ? spec.split(e.old).length - 1 : 0;
      if (times === 1) spec = spec.split(e.old).join(e.neu);
      else problems.push(times ? `${e.id}: the quoted text is in ${specRel} ${times} times: ${e.old}` : `${e.id}: the quoted text is not in ${specRel}: ${e.old}`);
      continue;
    }
    const lines = spec.split('\n');
    // #365: a heading may be named with its markers, "under ## Assumptions", as well as without.
    const h = lines.findIndex((l) => title(l) === e.heading.trim().replace(/^#{1,6}\s+/, '').toLowerCase());
    if (h < 0) { problems.push(`${e.id}: ${specRel} has no heading "${e.heading}"`); continue; }
    let stop = lines.findIndex((l, n) => n > h && (/^#{1,6}\s/.test(l) || /^---\s*$/.test(l)));
    if (stop < 0) stop = lines.length;
    let last = stop - 1;
    while (last > h && !lines[last].trim()) last -= 1;
    lines.splice(last + 1, 0, ...(last === h ? ['', e.line] : [e.line]));
    spec = lines.join('\n');
  }
  if (problems.length) return { problems };
  for (const a of [...answers].reverse()) plan.splice(a.i + 1, 0, '', `Answer (${day}): ${a.letter}, as recommended`);
  const kept = plan.findIndex((l) => /^## Decisions\s*$/.test(l));
  if (kept < 0) plan[start] = '## Decisions';
  else {
    const trim = (ls) => { const out = [...ls]; while (out.length && !out[0].trim()) out.shift(); while (out.length && !out.at(-1).trim()) out.pop(); return out; };
    const block = trim(plan.splice(start, nextSection(plan, start) - start).slice(1));
    const d = plan.findIndex((l) => /^## Decisions\s*$/.test(l));
    let into = nextSection(plan, d);
    while (into > d + 1 && !plan[into - 1].trim()) into -= 1;
    plan.splice(into, 0, '', ...block, ...(into < plan.length ? [] : ['']));
  }
  while (plan.length > 1 && !plan.at(-1).trim() && !plan.at(-2).trim()) plan.pop();
  return { problems, plan: plan.join(planEol), spec: spec.split('\n').join(specEol), answers, applied: edits.length };
}
if (mode === 'decisions') {
  const feat = feature();
  if (!feat || args.length !== 1 || args[0] !== '--recommended') projectRefuse(feat ? 'the only argument is --recommended' : 'no feature is active');
  const planRel = `${feat}/plan.md`; const specRel = `${feat}/spec.md`;
  const planText = readOr(path.join(root, planRel), undefined); const specText = readOr(path.join(root, specRel), undefined);
  if (planText === undefined || specText === undefined) projectRefuse(`${planText === undefined ? planRel : specRel} cannot be read`);
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const r = recordRecommended(planText, specText, planRel, specRel, day);
  if (r.problems.length) {
    projectSay([...r.problems, 'nothing was changed; record the answers by hand, as step 2 of the skill says'].map((p) => `speckit-team: decisions: ${p}`).join('\n'), 1);
  }
  if (r.spec !== specText) fs.writeFileSync(path.join(root, specRel), r.spec);
  fs.writeFileSync(path.join(root, planRel), r.plan);
  projectSay(`speckit-team: decisions: recorded ${r.answers.map((a) => `${a.id}: ${a.letter}`).join(', ')} as recommended in ${planRel}; `
    + `${r.applied ? `${r.applied} Spec: line${r.applied === 1 ? '' : 's'} applied to ${specRel}` : 'no Spec: line to apply'}`, 0);
}
// `clarifications --recommended` (#427): the spec stop's record when every answer is the one product-owner
// recommended. product-owner writes spec.md as if each recommendation were taken and lists the questions under
// `## Open Questions`, `### Q<n>: <question>` with option lines as in plan.md's decisions. This adds
// `- Q: <question> → A: <answer>` under `## Clarifications`, `### Session <today>` (made before the first
// `##` section when missing), and drops `## Open Questions`. All or nothing, like `decisions`. A question that already has
// a `- Q:` line under `## Clarifications` gets that line replaced in place, not a second one (#603: product-owner had
// written its recommendations there before the stop, and the spec listed each answer twice).
// The IDs of the `### Q<n>` entries under spec.md's `## Open Questions`, in order; none when the section is absent.
function openQuestions(specText) {
  const lines = specText.split(/\r?\n/);
  const start = lines.findIndex((l) => /^## Open Questions\s*$/.test(l));
  if (start < 0) return [];
  const ids = [];
  for (let i = start + 1; i < lines.length && !/^## /.test(lines[i]); i += 1) { const m = /^### (Q\d+)\b/.exec(lines[i]); if (m) ids.push(m[1]); }
  return ids;
}
function recordClarifications(specText, specRel, day) {
  const eol = specText.includes('\r\n') ? '\r\n' : '\n';
  const spec = specText.split(eol);
  const start = spec.findIndex((l) => /^## Open Questions\s*$/.test(l));
  if (start < 0) return { problems: [`${specRel} has no ## Open Questions section`] };
  let end = spec.findIndex((l, n) => n > start && /^## /.test(l));
  if (end < 0) end = spec.length;
  const heads = [];
  for (let i = start + 1; i < end; i += 1) { const m = /^### (Q\d+):?\s*(.*?)\s*$/.exec(spec[i]); if (m) heads.push({ i, id: m[1], question: m[2] }); }
  if (!heads.length) return { problems: [`the ## Open Questions section of ${specRel} lists no ### Q<n> question`] };
  const problems = []; const answers = [];
  heads.forEach((h, n) => {
    const to = n + 1 < heads.length ? heads[n + 1].i : end;
    const opts = [];
    for (let i = h.i + 1; i < to; i += 1) {
      const m = /^(?:- )?\*\*(?:Option )?([A-Z])(?![A-Za-z]| [a-z])(\s*\(recommended\))?:?\s*(.*?)\*\*:?\s*(.*?)\s*$/i.exec(spec[i]);
      if (m) opts.push({ letter: m[1], rec: Boolean(m[2]), answer: (m[3] || m[4]).replace(/\.$/, '') });
    }
    const k = opts.findIndex((o) => o.rec);
    if (k < 0) problems.push(opts.length ? `${h.id}: no option is marked (recommended)` : `${h.id}: no option line found (one starts "- **A (recommended):" or "- **B:")`);
    else if (!h.question || !opts[k].answer) problems.push(`${h.id}: the question or its recommended answer is empty`);
    else answers.push({ id: h.id, letter: opts[k].letter, line: `- Q: ${h.question} → A: ${opts[k].answer}` });
  });
  const rest = [...spec.slice(0, start), ...spec.slice(end)];
  if (rest.some((l) => l.includes('[NEEDS CLARIFICATION'))) problems.push(`${specRel} still has a [NEEDS CLARIFICATION] marker, which no recommended answer settles`);
  if (problems.length) return { problems };
  while (rest.length && !rest.at(-1).trim()) rest.pop();
  const out = [...rest, ''];
  const section = (from) => { const i = out.findIndex((l, n) => n > from && /^## /.test(l)); return i < 0 ? out.length : i; };
  let c = out.findIndex((l) => /^## Clarifications\s*$/.test(l));
  if (c < 0) {
    let at = out.findIndex((l) => /^## /.test(l));
    if (at < 0) at = out.length - 1;
    out.splice(at, 0, '## Clarifications', '', '');
    c = at;
  }
  const cEnd = section(c);
  const asked = (q) => q.toLowerCase().replace(/\s+/g, ' ').replace(/[\s?.:]+$/, '').trim();
  const lines = [];
  for (const a of answers) {
    const q = asked(/^- Q: (.*?) → A:/.exec(a.line)[1]);
    const at = out.findIndex((l, n) => n > c && n < cEnd && asked(/^\s*- Q:\s*(.*?)\s*(?:→|->)/.exec(l)?.[1] ?? '\0') === q);
    if (at >= 0) out[at] = a.line; else lines.push(a.line);
  }
  const sess = out.findIndex((l, n) => n > c && n < cEnd && l.trim() === `### Session ${day}`);
  if (!lines.length) { /* every question was already listed: its line now holds the answer */ } else if (sess >= 0) {
    let to = out.findIndex((l, n) => n > sess && /^#{2,3} /.test(l));
    if (to < 0) to = out.length;
    let last = to - 1;
    while (last > sess && !out[last].trim()) last -= 1;
    out.splice(last + 1, 0, ...(last === sess ? ['', ...lines] : lines));
  } else {
    let last = cEnd - 1;
    while (last > c && !out[last].trim()) last -= 1;
    out.splice(last + 1, 0, '', `### Session ${day}`, '', ...lines);
  }
  // One blank line before the section that follows.
  const after = section(c);
  let blank = after - 1;
  while (blank > c && !out[blank].trim()) blank -= 1;
  out.splice(blank + 1, after - blank - 1, ...(after < out.length ? [''] : []));
  while (out.length > 1 && !out.at(-1).trim() && !out.at(-2).trim()) out.pop();
  if (out.at(-1).trim()) out.push('');
  return { problems, spec: out.join(eol), answers };
}
if (mode === 'clarifications') {
  const feat = feature();
  if (!feat || args.length !== 1 || args[0] !== '--recommended') projectRefuse(feat ? 'the only argument is --recommended' : 'no feature is active');
  const specRel = `${feat}/spec.md`;
  const specText = readOr(path.join(root, specRel), undefined);
  if (specText === undefined) projectRefuse(`${specRel} cannot be read`);
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const r = recordClarifications(specText, specRel, day);
  if (r.problems.length) {
    projectSay([...r.problems, 'nothing was changed; relaunch product-owner with the answers, as step 1 of the skill says'].map((p) => `speckit-team: clarifications: ${p}`).join('\n'), 1);
  }
  fs.writeFileSync(path.join(root, specRel), r.spec);
  projectSay(`speckit-team: clarifications: recorded ${r.answers.map((a) => `${a.id}: ${a.letter}`).join(', ')} as recommended in ${specRel}`, 0);
}
// `phase <specify [short-name]|plan>` (#461): Spec Kit's phase skills, partially evaluated. product-owner and architect
// each spent more than one response a launch on setup alone (docs/measurements.md, "Spec Kit's setup calls in agent
// transcripts"): reading extensions.yml for each skill's two hook checks, running the setup scripts, numbering a
// directory. Each of those steps has one answer in a given repository, so this command works it out and prints the
// installed skill with the answer in place of the instructions to find it. Nothing of Spec Kit is copied here: the
// text is the SKILL.md the repository has, a setup is run by the script that text names, the directory is made by
// Spec Kit's create-new-feature. Whatever cannot be worked out (a renamed section, a script that fails, a YAML form
// the reader does not take, a hook that must run first) stays as the skill wrote it, with a `note:` line, so the
// worst case is what the agents did before. Exit 1 only for a missing skill or an argument it does not take.
const PHASES = { specify: ['speckit-specify'], plan: ['speckit-plan', 'speckit-tasks'], analyze: ['speckit-analyze'] };
// #531: spec-auditor's phase. It edits nothing, so it runs no hook: a mandatory one is named as not run (#500), an
// optional one is not named at all, since a named one came back in its reports (#511), and no hook holds the setup.
const READ_ONLY_PHASES = ['analyze'];
// Claude Code saves a Bash output over 30,000 characters to a file, and reading that file back costs it twice.
const PHASE_CAP = 26000;
const SHORT_NAME = /^[A-Za-z0-9]+(-[A-Za-z0-9]+){0,7}$/;
// speckit-analyze makes its second check in a numbered step under `## Execution Steps`, so a part is cut at `###` too.
const HOOK_SECTION = /^(?:## (?:Pre-Execution Checks|Mandatory Post-Execution Hooks)|### (?:\d+\. )?Check for extension hooks)[ \t]*\n/;
// A skill's setup step: a script of Spec Kit's own and its flags, nothing a shell would read.
const SETUP_RUN = /Run `(\.specify\/scripts\/[\w./-]+\.(?:ps1|sh))((?: --?[A-Za-z][\w-]*)*)`.*$/m;
// Spec Kit's script that numbers a feature directory, copies the spec template into it and writes feature.json:
// the variant init-options.json names, its JSON flag, its timestamp flag, its short-name flag.
const CREATE_FEATURE = [['ps', '.specify/scripts/powershell/create-new-feature.ps1', '-Json', '-Timestamp', '-ShortName'],
  ['sh', '.specify/scripts/bash/create-new-feature.sh', '--json', '--timestamp', '--short-name']];
const TOO_LONG = 'Not printed: it would pass what one Bash output holds.';
const unfronted = (text) => text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/^---\n[\s\S]*?\n---\n+/, '');

// The `hooks:` map of .specify/extensions.yml as Spec Kit writes it: events, each a block list of flat mappings of
// scalars. An empty map without the file; null for any other YAML form, and the skills' own checks then stand.
function extensionHooks() {
  const text = readOr(path.join(root, '.specify', 'extensions.yml'), undefined);
  const out = Object.create(null);
  if (text === undefined) return out;
  let inHooks = false; let eventIndent = null; let list = null; let item = null; let keyCol = null;
  const scalar = (v) => {
    const s = (v ?? '').trim();
    if (/^[|>{[&*!%@`]/.test(s)) return undefined;
    const q = /^(['"])(.*)\1$/.exec(s);
    return q ? q[2] : s.replace(/\s+#.*$/, '');
  };
  for (const line of text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')) {
    if (!line.trim() || /^\s*#/.test(line) || /^(---|\.\.\.)\s*$/.test(line)) continue;
    if (/^\S/.test(line)) {
      inHooks = /^hooks:\s*(#.*)?$/.test(line);
      if (!inHooks && /^hooks\s*:/.test(line) && !/^hooks:\s*(\{\s*\}|null|~)\s*(#.*)?$/.test(line)) return null;
      list = null; item = null;
      continue;
    }
    if (!inHooks) continue;
    const indent = /^[ \t]*/.exec(line)[0];
    if (indent.includes('\t')) return null;
    const first = /^ *- +([\w-]+):(?: +(.*))?$/.exec(line);
    if (first) {
      const v = scalar(first[2]);
      if (!list || v === undefined) return null;
      keyCol = line.indexOf(first[1]);
      item = Object.create(null); item[first[1]] = v; list.push(item);
      continue;
    }
    const m = /^ *([\w.-]+):(?: +(.*))?$/.exec(line);
    if (!m) return null;
    eventIndent ??= indent.length;
    if (indent.length === eventIndent) {
      if (!/^(\[\s*\])?$/.test((m[2] ?? '').replace(/\s+#.*$/, '').trim())) return null;
      list = []; out[m[1]] = list; item = null;
      continue;
    }
    const v = scalar(m[2]);
    if (!item || indent.length !== keyCol || v === undefined) return null;
    item[m[1]] = v;
  }
  return out;
}
// The hooks of one event that Spec Kit's skills would act on, as slash commands: enabled, with no condition (a
// condition is the HookExecutor's to judge, so the skills leave such a hook out). null when one says neither
// `optional: true` nor `optional: false`, or names no command a skill folder could hold.
function hooksAt(all, key) {
  const live = (all[key] ?? []).filter((h) => !/^false$/i.test(h.enabled ?? '') && /^(null|~)?$/i.test(h.condition ?? ''));
  if (live.some((h) => !/^\w[\w-]*(\.\w[\w-]*)*$/.test(h.command ?? '') || !/^(true|false)$/i.test(h.optional ?? ''))) return null;
  const names = (optional) => [...new Set(live.filter((h) => /^true$/i.test(h.optional) === optional).map((h) => `/${h.command.replaceAll('.', '-')}`))];
  return { must: names(false), may: names(true) };
}
// Spec Kit's own script, run as its skill says, from the repo root: its JSON object and what it said on stderr,
// or why there is none. Only a missing interpreter tries the next one, so no script runs twice. PowerShell gets the
// script through -Command, which can first set the output to UTF-8: redirected, Windows PowerShell and pwsh write
// the OEM code page, where the tasks template's arrow is a control character no JSON parser takes. Every flag is
// one this script matched or built ([\w-] only), so none needs quoting; the path is single-quoted.
function runSpecKit(rel, flags) {
  const file = path.join(root, rel);
  if (!fs.existsSync(file)) return { error: `${rel} is not there` };
  const ps = ['-NoProfile', ...(process.platform === 'win32' ? ['-ExecutionPolicy', 'Bypass'] : []), '-Command',
    `[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false; & '${file.replaceAll("'", "''")}' ${flags.join(' ')}`];
  for (const argv of rel.endsWith('.ps1') ? [['pwsh', ...ps], ['powershell', ...ps]] : [['bash', file, ...flags]]) {
    const r = spawnSync(argv[0], argv.slice(1), { cwd: root, encoding: 'utf8', timeout: 120000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    if (r.error?.code === 'ENOENT') continue;
    // eslint-disable-next-line no-control-regex -- the colour codes PowerShell puts around an error
    const said = lines(String(r.stderr ?? '').replace(/\x1b\[[0-9;]*m/g, '').replace(/\r/g, '')).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
      .join('; ').replaceAll('\\', '/').replace(/\.$/, '').slice(0, 300);
    if (r.error || r.status !== 0) return { error: `it ${r.error ? `could not run: ${r.error.message}` : `exited ${r.status}`}${said ? `: ${said}` : ''}` };
    const last = lines(String(r.stdout ?? '').replace(/\r/g, '')).map((l) => l.trim()).filter((l) => l.startsWith('{')).pop();
    try {
      const json = JSON.parse(last);
      if (json && typeof json === 'object' && !Array.isArray(json)) return { json, said };
    } catch { /* said below */ }
    return { error: 'it printed no JSON object' };
  }
  return { error: `no ${rel.endsWith('.ps1') ? 'PowerShell (pwsh or powershell)' : 'bash'} on PATH` };
}
// What a script answered, on one line: `KEY=value` pairs with paths in forward slashes, which Read and Git Bash both
// take. A value of several lines (the tasks template) goes to the end of the output, under its key.
function answered(r, name, st) {
  const pairs = Object.entries(r.json).map(([k, v]) => {
    // setup-tasks lists the documents of a plan phase that, in this one call, has not run yet.
    if (k === 'AVAILABLE_DOCS' && st.later) return `${k}=what the plan phase writes (this ran before it)`;
    if (typeof v === 'string' && (v.includes('\n') || v.length > 400)) {
      const title = `${k} (${name})`;
      st.blocks.set(title, { title, text: v.replace(/\r\n?/g, '\n').trim(), instead: `${TOO_LONG} Take it from the file the other values name, or run the script yourself.` });
      return `${k}=at the end of this output`;
    }
    return `${k}=${typeof v !== 'string' ? JSON.stringify(v) : path.isAbsolute(v) || /^[A-Za-z]:\\/.test(v) ? v.replaceAll('\\', '/') : v}`;
  });
  return `${pairs.join(', ')}.${r.said ? ` It said: ${r.said}.` : ''}`;
}
// 011, FR-025: where Spec Kit laid its own skills in this repository. The host's integration first, then Claude
// Code's, whose text is the same but for the command prefix; with no host named, Claude Code's alone, as before.
function specKitSkill(name) {
  const own = hostEdge?.HOSTS[HOST].specKit?.skills;
  const files = [...(own ? [`${own}/${name}/SKILL.md`] : []), `.claude/skills/${name}/SKILL.md`];
  return files.find((f) => (readOr(path.join(root, f), '') ?? '').trim()) ?? files[0];
}
// A mandatory hook's own skill, printed once after the phase skills so that running it takes no read of its file.
function instructionsOf(slash, st) {
  if (!st.blocks.has(slash)) {
    const rel = specKitSkill(slash.slice(1));
    const text = readOr(path.join(root, rel), undefined);
    st.blocks.set(slash, text === undefined ? null : { title: `${slash} (${rel})`, text: unfronted(text).trim(), instead: `${TOO_LONG} Read \`${rel}\`.` });
  }
  return st.blocks.get(slash);
}
// One skill with its extension-hook checks and its setup step worked out. `before` says what precedes the
// Outline: 'must' for a mandatory hook, 'unknown' when the section stands unchecked, else null. Either holds the
// setup back, since Spec Kit runs a before-hook first.
function evaluateSkill(name, text, hooks, st) {
  let before = null;
  let body = unfronted(text).split(/^(?=#{2,3} )/m).map((part) => {
    const head = HOOK_SECTION.exec(part);
    if (!head) return part;
    const keys = [...new Set([...part.matchAll(/`hooks\.((?:before|after)_\w+)`/g)].map((m) => m[1]))];
    const pre = keys.length === 1 ? keys[0].startsWith('before_') : head[0].startsWith('## Pre');
    const at = hooks && keys.length === 1 ? hooksAt(hooks, keys[0]) : null;
    if (!at) { if (pre && !st.readOnly) before = 'unknown'; return part; }
    const checked = `${head[0]}\nChecked by this command (\`hooks.${keys[0]}\` in \`.specify/extensions.yml\`): `;
    if (st.readOnly) {
      const list = at.must.map((c) => `\`${c}\``).join(' and ');
      return `${checked}${at.must.length ? `mandatory, and not yours to run, since you edit nothing: list ${list} in your report as one line, not run.`
        : at.may.length ? 'no mandatory hook. Print no `## Extension Hooks` block and no line about hooks.' : 'no hook to run.'}\n\n`;
    }
    if (pre && at.must.length) before = 'must';
    const named = at.must.map((c) => `\`${c}\`${instructionsOf(c, st) ? ' (its instructions are at the end of this output)' : ''}`).join(' and ');
    const it = at.must.length === 1 ? 'it' : 'them';
    const may = at.may.length ? `Optional, for the user to run, so print no \`## Extension Hooks\` block: ${at.may.map((c) => `\`${c}\``).join(', ')}.` : '';
    const say = at.must.length
      ? [pre ? `run ${named} now and wait for ${it} before the Outline.` : `before you report, run ${named} and wait for ${it}.`, may].filter(Boolean).join(' ')
      : may ? `no mandatory hook. ${may}` : 'no hook to run.';
    return `${checked}${say}\n\n`;
  }).join('');
  const m = SETUP_RUN.exec(body);
  if (m && !m[1].includes('..')) {
    const cmd = `${m[1]}${m[2]}`;
    const why = before === 'must' ? 'a mandatory hook runs before it' : before ? 'its extension hooks could not be checked first'
      : st.held ? `${st.held}'s setup comes first` : null;
    const r = why ? { error: why } : runSpecKit(m[1], m[2].split(' ').filter(Boolean));
    if (r.error) {
      st.held ??= name;
      st.notes.push(`\`${cmd}\` was not run (${r.error}): run it yourself, as ${name}'s Setup step says.`);
    } else body = body.replace(m[0], () => `Done by this command, which ran \`${cmd}\`: ${answered(r, name, st)}`);
  }
  return { body, before };
}
// speckit-specify names no script for its directory step, so the model numbered the directory, copied the template
// and wrote feature.json by hand. Spec Kit ships a script that does the three; this runs it, or names its command
// line when something comes first: a mandatory hook (the git extension's branch, numbered before the directory
// exists), or the short name.
function createFeature(short, before, st) {
  const made = 'the feature directory, its spec.md and .specify/feature.json';
  if (process.env.SPECIFY_FEATURE_DIRECTORY) { st.notes.push(`SPECIFY_FEATURE_DIRECTORY is set: make ${made} as the skill says.`); return; }
  let opts = {};
  try { opts = JSON.parse(readOr(path.join(root, '.specify', 'init-options.json'), '{}')) ?? {}; } catch { /* numbered in sequence, as Spec Kit does without the file */ }
  const there = CREATE_FEATURE.filter(([, rel]) => fs.existsSync(path.join(root, rel)));
  const pick = there.find(([kind]) => kind === opts.script) ?? there[0];
  if (!pick) { st.notes.push('no create-new-feature script under `.specify/scripts/`: make the feature directory as the skill says.'); return; }
  const [, rel, json, stamp, nameFlag] = pick;
  // speckit-specify reads the numbering from init-options.json; the script takes it as a flag.
  const flags = [json, ...((opts.feature_numbering ?? opts.branch_numbering) === 'timestamp' ? [stamp] : []), nameFlag];
  const line = (n) => `${rel} ${flags.join(' ')} '${n}' '${n}'`;
  if (before || !short) {
    const [why, when] = before === 'must' ? ['a mandatory hook runs first', 'after it, ']
      : before ? ['the extension hooks could not be checked', "after the skill's own check of them, "] : ['no short name was given', ''];
    st.lead.push(`not made yet (${why}): ${when}in place of the skill's steps that make ${made}, run \`${line(short ?? '<short-name>')}\` from the repo root.`);
    return;
  }
  const was = feature();
  const r = runSpecKit(rel, [...flags, short, short]);
  if (r.error) { st.notes.push(`\`${line(short)}\` was not run (${r.error}): make ${made} as the skill says.`); return; }
  const now = feature();
  if (!now || now === was || !fs.existsSync(path.join(root, now, 'spec.md'))) {
    st.notes.push(`\`${line(short)}\` ran (${answered(r, 'speckit-specify', st)}) but .specify/feature.json names no new directory with a spec.md: check what it made, and finish the skill's directory steps yourself.`);
  } else {
    st.lead.push(`made ${now} with its spec.md (the spec template) and .specify/feature.json, by Spec Kit's \`${rel}\`: ${answered(r, 'speckit-specify', st)} Leave out the skill's steps that make them; no git branch was made.`);
  }
}
if (mode === 'phase') {
  const names = Object.hasOwn(PHASES, args[0] ?? '') ? PHASES[args[0]] : null;
  if (!names || args.length > (args[0] === 'specify' ? 2 : 1)) projectRefuse(`takes \`specify [<short-name>]\`, \`plan\` or \`analyze\`, not ${args.join(' ') || 'nothing'}.`);
  const short = args[1];
  if (short !== undefined && !SHORT_NAME.test(short)) projectRefuse(`the short name is 2 to 4 words of letters and digits joined by hyphens (user-auth), not ${JSON.stringify(short)}.`);
  const files = names.map(specKitSkill);
  const texts = files.map((f) => readOr(path.join(root, f), ''));
  const gone = files.filter((f, i) => !texts[i].trim());
  if (gone.length) projectRefuse(`${gone.join(' and ')} ${gone.length === 1 ? 'is' : 'are'} missing: the repo needs \`specify init --here --integration ${hostEdge?.HOSTS[HOST].specKit?.integration ?? 'claude'}\`.`);
  const one = names.length === 1;
  let out;
  try {
    const st = { blocks: new Map(), notes: [], lead: [], held: null, later: false, readOnly: READ_ONLY_PHASES.includes(args[0]) };
    const hooks = extensionHooks();
    if (!hooks) st.notes.push('`.specify/extensions.yml` is in a form this command does not read: check the extension hooks yourself, as each skill says.');
    const done = names.map((n, i) => { st.later = i > 0; return evaluateSkill(n, texts[i], hooks, st); });
    if (args[0] === 'specify') createFeature(short, done[0].before, st);
    const say = (l) => `speckit-team: phase ${args[0]}: ${l}`;
    out = [say(`${names.join(', then ')}, as Spec Kit installed ${one ? 'it' : 'them'}, with what this command did written in. `
      + `Follow ${one ? 'it' : 'them in that order'} from this output and leave the SKILL.md file${one ? '' : 's'} unread.`),
    ...st.lead.map(say), ...st.notes.map((n) => say(`note: ${n}`)),
    ...names.map((n, i) => `\n===== ${n} =====\n${done[i].body.trim()}`)].join('\n');
    for (const b of [...st.blocks.values()].filter(Boolean)) {
      out += `\n\n===== ${b.title} =====\n${out.length + b.text.length > PHASE_CAP ? b.instead : b.text}`;
    }
  } catch (e) {
    projectRefuse(`could not work ${one ? 'the skill' : 'the skills'} out (${e?.message ?? e}): Read ${files.join(' and ')} and follow ${one ? 'it as it is' : 'them as they are'}.`);
  }
  projectSay(out, 0);
}
// Called at a main-session launch of architect or spec-auditor: a plan or an audit of a spec whose questions
// nobody answered would be redone once they are.
function holdQuestions(feat) {
  if (!feat) return;
  const open = openQuestions(readOr(path.join(root, feat, 'spec.md'), ''));
  if (open.length) {
    deny(`speckit-team: ${feat}/spec.md still has open questions (${open.join(', ')}), so this launch would read a spec nobody settled. `
      + `Settle them at the spec stop first: node "${process.argv[1]}" clarifications --recommended when every answer is the recommended one, `
      + 'otherwise a product-owner revision with the answers. Then launch again.');
  }
}
// #491: zero-write dry-run checks for ## Open Questions and ## Open Decisions at product-owner and architect Stop.
function dryRunClarifications(feat) {
  if (!feat) return null;
  const specRel = `${feat}/spec.md`;
  const specText = readOr(path.join(root, specRel), '');
  if (!specText) return null;
  if (openQuestions(specText).length) {
    const r = recordClarifications(specText, specRel, '2026-01-01');
    if (r.problems.length) return `Open Questions check: ${r.problems.join('; ')}. Fix the formatting in ${specRel} so clarifications --recommended can record them.`;
  } else if (specText.includes('[NEEDS CLARIFICATION')) {
    return `Open Questions check: ${specRel} still has a [NEEDS CLARIFICATION] marker outside ## Open Questions. Put open questions under ## Open Questions as ### Q<n> with a (recommended) option.`;
  }
  return null;
}
function dryRunDecisions(feat) {
  if (!feat) return null;
  const planRel = `${feat}/plan.md`; const specRel = `${feat}/spec.md`;
  const planText = readOr(path.join(root, planRel), ''); const specText = readOr(path.join(root, specRel), '');
  if (!planText || !openDecisions(planText).length) return null;
  const r = recordRecommended(planText, specText, planRel, specRel, '2026-01-01');
  return r.problems.length ? `Open Decisions check: ${r.problems.join('; ')}. Fix the formatting in ${planRel} so decisions --recommended can record them.` : null;
}
// #489: when security-reviewer is in the session's team (not default skill-agents/hybrid unless --security was active), architect
// waits for security-reviewer's last verdict on the feature to be PASS, on spec.md as it is now (#625): the review comes after
// the spec stop, so the answers are in the text it read, and a later change (a decision's Spec: line, an audit fix) is not.
// `named`: the roles of the launch's own Team line and of the typed request, since a request's first launch comes before its
// team is on record.
function holdSecuritySpec(feat, named = []) {
  if (!feat) return;
  const t = teamOf();
  const onRecord = Boolean(t) && t.roles.includes('security-reviewer') && !(t.skillAgents && !t.security);
  if (!onRecord && !named.includes('security-reviewer')) return;
  const s = readState(securityFile(feat));
  if (!s || typeof s !== 'object' || s.verdict !== 'PASS') {
    deny(`speckit-team: security-reviewer is in this session's team and has not passed ${feat}/spec.md${s?.verdict ? ` (last verdict: ${s.verdict})` : ''}. `
      + 'Run security-reviewer (phase: spec) and get VERDICT: PASS before launching architect.');
  }
  if (s.specFingerprint !== specFingerprint(feat)) {
    deny(`speckit-team: ${feat}/spec.md has changed since security-reviewer passed it, so the plan would rest on text nobody reviewed. `
      + 'Run security-reviewer (phase: spec) again and get VERDICT: PASS before launching architect.');
  }
}
if (mode === 'audit') {
  const feat = feature();
  if (!feat || args.length !== 1 || args[0] !== '--approve') {
    fs.writeSync(1, `speckit-team: audit: ${feat ? 'the only argument is --approve' : 'no feature is active'}\n`);
    process.exit(1);
  }
  writeJson(auditFile(feat), { ...auditRecord(feat), feature: feat, approved: true, launch: null, at: new Date().toISOString() });
  fs.writeSync(1, `speckit-team: the next spec-auditor launch for ${feat} may run, once.\n`);
  process.exit(0);
}
// Called at a main-session launch of spec-auditor (the gate mode's Agent branch): refuses the launch after
// AUDIT_FAIL_LIMIT FAILs in a row, unless an approval is waiting, which it spends. Otherwise it changes nothing.
// The approval is spent on a launch, kept by its tool_use_id: with the team installed for the user and in the
// project, Claude Code runs this once per install for one launch, and the second process must not refuse the
// launch the first one let through (the full run of 2026-11-11 ended there).
function holdAudit(feat, launch) {
  if (!feat) return;
  // The skill records the plan stop's answers in the message that launches the audit; a record that failed
  // there must not be followed by an audit of a plan nobody settled.
  const open = openDecisions(readOr(path.join(root, feat, 'plan.md'), ''));
  if (open.length) {
    deny(`speckit-team: ${feat}/plan.md still has open decisions (${open.join(', ')}), so the audit would read a plan nobody settled. `
      + `Settle them at the plan stop first: node "${process.argv[1]}" decisions --recommended when every answer is the recommended option, `
      + 'otherwise the architect revision. Then launch the audit again.');
  }
  const a = auditRecord(feat);
  if (!(Number(a.fails) >= AUDIT_FAIL_LIMIT)) return;
  if (a.approved) { writeJson(auditFile(feat), { ...a, approved: false, launch: launch || null }); return; }
  if (launch && a.launch === launch) return;
  deny(`speckit-team: spec-auditor has reported VERDICT: FAIL ${a.fails} times in a row on ${feat}, so a further audit is refused until the user says to go on. `
    + `Ask the user (AskUserQuestion): audit again, or stop and fix the spec first. Only on a yes, run node "${process.argv[1]}" audit --approve, then launch the audit again. A PASS clears the count.`);
}

// #596: implementer does not start while test files are uncommitted: its commit would hold tests and code together, and the
// test-first check would refuse the finished run for a history no role can change. Refused once per file, so a test file
// that is the user's own never locks a run. A stub pass comes before the tests, so it is let through. The record names the
// files already said; it goes when a launch finds none, so a file changed again in a later round is said again. Load
// tests are not named: the skill commits them with spec-gatekeeper's launch, or stashes them on an accepted FAIL. Refused
// too while the record is fresh: a second install's process judging the same launch (#304), or a sibling launched in the
// same message, which comes before the model has read the refusal.
function holdTests(id, prompt, launch, again) {
  // `stub` on a line of its own or before a task ID, as the skill writes it, not a line of failing output.
  if (/^\s*stub\b[:,]?[ \t]*(T\d{3,}|$)/m.test(prompt)) return;
  const f = testsHeldFile(id);
  const changed = git(root, 'rev-parse', 'HEAD') ? changedSince('HEAD') : [];
  if (!changed) { addNote(`speckit-team: uncommitted test files could not be checked before implementer: ${UNLISTED}.`); return; }
  const files = changed.filter((rel) => isTest(rel) && !isLoadTest(rel)).sort();
  if (!files.length) { try { fs.rmSync(f, { force: true }); } catch { /* no record to remove */ } return; }
  const had = readState(f);
  const said = Array.isArray(had?.files) ? had.files : [];
  const age = Date.now() - Date.parse(had?.at);
  const fresh = Boolean(launch && had?.launch === launch) || (age >= 0 && age < SAME_MESSAGE_MS);
  const held = fresh || files.some((rel) => !said.includes(rel));
  // Written whole, and only when it says something new: a sibling launch may be reading it.
  if (!held && files.length === said.length) return;
  try { writeJsonAtomic(f, held ? { files, launch: launch ?? null, at: fresh ? had.at : new Date().toISOString() } : { files }, 1000); } catch {
    // Without a record the refusal would come at every launch.
    if (held) addNote(`speckit-team: test files are not committed: ${listed(files)}, and the launch was not refused: its record could not be written`);
    return;
  }
  if (!held) return;
  deny(`speckit-team: test files are not committed: ${listed(files)}. Implementer's commit would hold them with its code, so the `
    + "history would not show them failing first; in a feature's first round spec-gatekeeper's test-first check refuses that, and no role can change it afterwards. Commit them, with tasks.md if its ticks "
    + 'changed, by path, in a commit of their own on the feature branch (never main or master): `test: failing tests for <feature> (<task IDs>)`. '
    + `Then ${again}. A file that is not this run's stays as it is: the same launch made again goes through.`);
}

const securityStartFile = (key) => path.join(stateDir, 'agents', `${key}.security-start.json`);
const auditStartFile = (key) => path.join(stateDir, 'agents', `${key}.audit-start.json`);
if (mode === 'verdict') {
  // The auditor's start (`start` at SubagentStart, #445) records the files it starts from: a verdict is about the files
  // it read, and one that finishes after they changed would stamp itself on files nobody audited (#77). An auditor
  // resumed after a fix keeps its first start, so its verdict on the changed files is not recorded (owner decision
  // 2026-11-23: the skill never resumes an agent, and the narrowed matcher saves a process on every audit tool call).
  const startFile = agentKey && auditStartFile(agentKey);
  const doneFile = agentKey && path.join(stateDir, 'agents', `${agentKey}.verdict-done`);
  if (event === 'PreToolUse' && input.tool_name !== 'SubagentHandback') process.exit(0);
  const viaHandback = event === 'PreToolUse';
  const text = reportText(viaHandback);
  const found = verdictIn(text);
  const feat = feature();
  const ask = 'End your report with a final line that is exactly `VERDICT: PASS` or `VERDICT: FAIL`.';
  // The Stop after a handback is the same report: neither recorded twice nor asked for again.
  if (markedReport(doneFile, viaHandback, [path.join(stateDir, 'agents', `${agentKey}.verdict-asked`)])) process.exit(0);
  if (!found) {
    if (viaHandback) {
      // Refuse once, so the report gets its verdict; never twice, so the agent is never gagged.
      const asked = agentKey && path.join(stateDir, 'agents', `${agentKey}.verdict-asked`);
      if (!asked || fs.existsSync(asked)) process.exit(0);
      writeJson(asked, {});
      deny(`${ask} Add it and send the report again.`);
    }
    const prev = feat && readState(verdictFile(feat));
    if (input.stop_hook_active || (prev && agentId && prev.agent_id === agentId)) process.exit(0);
    block(ask);
  }
  if (!feat) process.exit(0);
  const verdict = found;
  markReport(doneFile, viaHandback, { verdict });
  // No start record (an auditor that made no tool call, or a main-thread Stop) keeps the old rule:
  // the verdict is on the files as they are now. An unreadable one proves nothing, so it is stale.
  const start = startFile ? readState(startFile) : undefined;
  if (start !== undefined && (!start || start.feature !== feat || start.fingerprint !== fingerprint(feat))) {
    emit({ systemMessage: `spec-auditor's VERDICT: ${verdict} was not recorded: spec, plan, tasks or constitution of ${feat} changed after it started `
      + `reading them${start?.at ? ` (${start.at})` : ''}, so it describes files that are gone. The last recorded verdict stands; run @agent-spec-auditor again on the current files.` });
  }
  writeJsonAtomic(verdictFile(feat), {
    verdict, feature: feat, fingerprint: fingerprint(feat), at: new Date().toISOString(), agent_id: agentId,
  });
  saveReport('spec-auditor', feat, verdict, text);
  // #242: FAILs in a row, per feature. A PASS clears the count; a FAIL spends any approval.
  if (verdict === 'PASS') fs.rmSync(auditFile(feat), { force: true });
  else writeJson(auditFile(feat), { feature: feat, fails: (Number(auditRecord(feat).fails) || 0) + 1, approved: false, at: new Date().toISOString() });
  emit({ systemMessage: `spec-auditor recorded VERDICT: ${verdict} for ${feat}` });
}

// Every implementer report ends with RESULT: GREEN, RED or STUB. GREEN clears the count, STUB (the
// signatures-only pass before tests are written) leaves it, RED adds one. A report that still has no
// RESULT line after one request counts as RED: it did not show the tests passing.
if (mode === 'result') {
  const viaHandback = event === 'PreToolUse';
  if (viaHandback && input.tool_name !== 'SubagentHandback') process.exit(0);
  const feat = runFeature();
  if (!feat) process.exit(0);
  // The Stop that follows a counted handback is the same attempt, not a second one.
  const done = agentKey && path.join(stateDir, 'agents', `${agentKey}.result`);
  if (markedReport(done, viaHandback, [path.join(stateDir, 'agents', `${agentKey}.result-asked`)])) process.exit(0);
  const found = [...reportText(viaHandback).matchAll(/^[\s*>#]*RESULT:?[\s*]*(GREEN|RED|STUB)\b/gim)].pop();
  if (!found) {
    const ask = 'End your report with a final line that is exactly `RESULT: GREEN`, `RESULT: RED` or `RESULT: STUB`.';
    const asked = agentKey && path.join(stateDir, 'agents', `${agentKey}.result-asked`);
    // Refuse once, so the report gets its result; never twice, so the agent is never gagged.
    if (viaHandback && asked && !fs.existsSync(asked)) { writeJson(asked, {}); deny(`${ask} Add it and send the report again.`); }
    if (!viaHandback && !input.stop_hook_active) block(ask);
  }
  const result = found ? found[1].toUpperCase() : 'RED';
  // #463: a GREEN while tasks its own prompt names are still unticked cost a gatekeeper REJECTED and a launch to tick
  // them; sent back once per agent, naming them.
  if (result === 'GREEN') {
    // #486: a GREEN while a production file was written via Write/Edit with no Bash run after it is sent back once.
    const untestedPath = agentKey && path.join(stateDir, 'agents', `${agentKey}.untested.json`);
    const untested = untestedPath ? readState(untestedPath) : null;
    const untestedAsked = agentKey && path.join(stateDir, 'agents', `${agentKey}.untested-asked`);
    if (untested?.file && untestedAsked && !fs.existsSync(untestedAsked)) {
      const why = `RESULT: GREEN, but ${untested.file} was modified after your last Bash test run. Run the tests on the final code before reporting RESULT: GREEN.`;
      writeJson(untestedAsked, {});
      fs.rmSync(untestedPath, { force: true });
      if (viaHandback) deny(why);
      if (!input.stop_hook_active) block(why);
    }
    const flips = agentKey ? eolFlips(readState(baseFile(agentKey))?.sha) : [];
    const eolAsked = agentKey && path.join(stateDir, 'agents', `${agentKey}.eol-asked`);
    if (flips.length && eolAsked && !fs.existsSync(eolAsked)) {
      const why = `RESULT: GREEN, but ${flips.join(', ')}, which rewrites every line of the diff. `
        + 'Restore the endings the file had (a script that rewrites a file in text mode converts them on Windows; change files with the Edit tool), commit, then end with RESULT: GREEN again.';
      writeJson(eolAsked, {});
      if (viaHandback) deny(why);
      if (!input.stop_hook_active) block(why);
    }
    const open = untickedOfPrompt(feat);
    const asked = agentKey && path.join(stateDir, 'agents', `${agentKey}.ticks-asked`);
    if (open.length && asked && !fs.existsSync(asked)) {
      const why = untickedWhy(open, 'your prompt names');
      if (viaHandback) { writeJson(asked, {}); deny(why); }
      if (!input.stop_hook_active) { writeJson(asked, {}); block(why); }
    }
  }
  markReport(done, viaHandback, { result });
  saveReport('implementer', feat, result, reportText(viaHandback));
  // An implementer the audit gate stopped never got to work: its RED is not an attempt.
  const closed = auditSkipped() ? null : auditProblem();
  if (closed) emit({ systemMessage: `implementer reported ${result} while the gate was closed (${closed}); not counted.` });
  const f = retryFile(feat);
  // #376: read and written under the lock; emit exits the process, so nothing is said until the lock is freed.
  const counted = locked(f, () => {
    const prev = readState(f);
    if (prev === null) return { unreadable: true };
    if (result === 'STUB') return {};
    if (result === 'GREEN') { fs.rmSync(f, { force: true }); return {}; }
    const list = [...(redCount(prev, feat) ? prev.red : []), agentId ?? new Date().toISOString()];
    writeJsonAtomic(f, { feature: feat, fingerprint: fingerprint(feat), red: list }, 1000);
    return { red: list };
  });
  if (counted.unreadable) {
    emit({ systemMessage: `speckit-team: implementer reported ${result}, but the retry record ${f} is unreadable; delete it to reset the count.` });
  }
  if (result === 'STUB') emit({ systemMessage: `implementer reported STUB for ${feat}; the retry count is unchanged.` });
  if (result === 'GREEN') emit({ systemMessage: `implementer reported GREEN for ${feat}; the retry count is reset.` });
  const { red } = counted;
  emit({ systemMessage: red.length >= MAX_RED
    ? `implementer reported RED for ${feat} (${red.length} of ${MAX_RED}): retry limit reached. Route to the architect or the user.`
    : `implementer reported RED for ${feat} (${red.length} of ${MAX_RED} before the retry limit).` });
}

// #394: the key of a Stop's report: the agent's transcript size (the main session's when there is none) and its last
// message. The agent's transcript grows between two reports, so a resumed agent's next Stop has another key; every
// hook process of one Stop has the same. null when either is missing.
function reportKey() {
  const last = str(input.last_assistant_message);
  const t = str(input.agent_transcript_path) ?? str(input.transcript_path);
  if (last === null || t === null) return null;
  let size;
  try { size = fs.statSync(t).size; } catch { return null; }
  return createHash('sha256').update(`${size}\0${last}`).digest('hex').slice(0, 16);
}
// #394: whether the report this hook is judging is the one a marker (`file`) closed. A hand-back is always a new
// report. A Stop repeats a hand-back's report once, right after it (the marker becomes the Stop's), and a Stop's
// when its key is the same or cannot be told. A new report removes the marker and the mode's ask-once markers
// (`asked`), so it is checked, sent back once and counted afresh, as #370 does at the agent's next tool call.
function markedReport(file, viaHandback, asked = []) {
  if (!file || !fs.existsSync(file)) return false;
  if (!viaHandback) {
    const m = readState(file);
    const key = reportKey();
    if (m?.via !== 'stop') {
      try { writeJson(file, { ...(m && typeof m === 'object' ? m : {}), via: 'stop', key }); } catch { /* spared again, as before #394 */ }
      return true;
    }
    if (key === null || m.key === null || m.key === key) return true;
  }
  try {
    for (const f of [file, ...asked]) fs.rmSync(f, { force: true });
  } catch (e) {
    addNote(`speckit-team: ${who}'s last report could not be closed (${e.message}); its next report may go unchecked.`);
    return true;
  }
  return false;
}
function markReport(file, viaHandback, data = {}) {
  if (file) writeJson(file, { ...data, via: viaHandback ? 'handback' : 'stop', key: viaHandback ? null : reportKey() });
}

// A report that does not end in its verdict word is unfinished, however it got sent: refuse it once,
// so the agent finishes and resends; never twice, so it is never gagged.
if (mode === 'ends') {
  const viaHandback = event === 'PreToolUse';
  const record = args[0] === '--record';
  const words = record ? args.slice(1) : args;
  if (!words.length || (viaHandback && input.tool_name !== 'SubagentHandback')) process.exit(0);
  const ok = agentKey && path.join(stateDir, 'agents', `${agentKey}.ends-ok`);
  if (markedReport(ok, viaHandback, ['ends-asked', 'red-asked', 'cited-asked'].map((m) => path.join(stateDir, 'agents', `${agentKey}.${m}`)))) process.exit(0);
  const word = lastWord(reportText(viaHandback));
  // #240: a RED whose output is a parse or name error ran no expectation. Sent back once, as a missing word is;
  // a second report still on the error goes through and is kept in red-faults.json, never gagged.
  const fault = word === 'RED' ? redFaultIn(reportText(viaHandback)) : null;
  if (fault && agentKey) {
    const asked1 = path.join(stateDir, 'agents', `${agentKey}.red-asked`);
    if (!fs.existsSync(asked1)) {
      writeJson(asked1, {});
      const why = redFaultWhy(fault);
      if (viaHandback) deny(why);
      if (!input.stop_hook_active) block(why);
    }
  }
  const faultNote = fault ? keepRedFault({ agent_id: agentId ?? null, fault }, who) : null;
  // #315: test-writer's RED or FIXED while a ticked test task cites an ID none of its test files holds. Sent
  // back once per agent, while it has the files open; after that the report goes through and the message says
  // what is missing, which spec-gatekeeper's APPROVED is refused for (#228). BLOCKED is never checked.
  let citedNote = null;
  if (!record && (word === 'RED' || word === 'FIXED') && words.includes(word)) {
    const feat = feature();
    const cited = feat ? driftOf(feat, false) : null;
    if (cited?.failed) citedNote = citedUnchecked(who, word, cited.failed);
    else if (cited?.unchecked?.length) citedNote = citedPartly(who, word, cited.unchecked);
    if (cited?.problems?.length) {
      const asked2 = agentKey && path.join(stateDir, 'agents', `${agentKey}.cited-asked`);
      if (asked2 && !fs.existsSync(asked2)) {
        writeJson(asked2, {});
        const why = citedRefusal(word, cited.problems);
        if (viaHandback) deny(why);
        if (!input.stop_hook_active) block(why);
      }
      citedNote = citedStands(who, word, cited.problems);
    }
  }
  if (words.includes(word)) {
    // Kept on disk next to the audit verdict, so a view of the pipeline (the board mod) reads the
    // gatekeeper's word from the same place whether or not it saw the agent stop. Only on --record:
    // test-writer's RED after a REJECTED would otherwise read as the gatekeeper's word.
    const feat = record && runFeature();
    const at = new Date().toISOString();
    // #228: APPROVED is refused, at every hand-back and once at Stop, while the drift check finds a cited
    // requirement no test holds. REJECTED always goes through, so the agent is never gagged.
    // A branch key has no tasks.md for the drift check to read (#506).
    const drifted = feat && feature() && word === 'APPROVED' ? driftOf(feat) : null;
    // --record is spec-gatekeeper's, whatever agent_type says.
    const gk = str(input.agent_type) ?? 'spec-gatekeeper';
    const gateStart = feat && agentKey ? readState(gateStartFile(agentKey)) : undefined;
    // Judged before this run's lockfiles replace the earlier run's in gate-output/.
    const atStart = feat && word === 'APPROVED' ? uncommittedAtStart(gateStart, feat) : { files: [] };
    if (feat) keepGateOutput(gateStart, feat);
    const unclean = atStart.files ?? [];
    if (drifted?.problems?.length || unclean.length) {
      const why = [drifted?.problems?.length ? driftRefusal(gk, drifted.problems) : null, unclean.length ? uncommittedRefusal(gk, unclean) : null]
        .filter(Boolean).join('\n\n');
      if (viaHandback) deny(why);
      if (!input.stop_hook_active) block(why);
      markReport(ok, viaHandback);
      writeJson(endsFile(feat), { word: 'REJECTED', claimed: 'APPROVED', drift: drifted?.problems ?? [], ...(unclean.length ? { uncommitted: unclean } : {}), feature: feat, at, agent_id: agentId });
      const said = [...(drifted?.problems ?? []), ...(unclean.length ? [`uncommitted when it started: ${listed(unclean)}`] : [])];
      emit({ systemMessage: `speckit-team: ${gk}'s APPROVED was recorded as REJECTED: ${said.join('; ')}` });
    }
    markReport(ok, viaHandback);
    if (feat) writeJson(endsFile(feat), { word, feature: feat, at, agent_id: agentId });
    // #489, #492: record security-reviewer and load-tester verdicts and persist accepted report under .git/speckit-team/reports/.
    let securityNote = null;
    const activeFeat = feature();
    const roleForRep = str(input.agent_type) ?? (record ? 'spec-gatekeeper' : null);
    if (activeFeat && roleForRep) saveReport(roleForRep, activeFeat, word, reportText(viaHandback));
    if (activeFeat && input.agent_type === 'security-reviewer') {
      securityNote = recordSecurity('security-reviewer', activeFeat, verdictIn(word), agentKey ? readState(securityStartFile(agentKey)) : null, { agent_id: agentId });
    } else if (activeFeat && input.agent_type === 'load-tester') {
      writeJson(loadFile(activeFeat), { word, feature: activeFeat, head: git(root, 'rev-parse', 'HEAD'), at, agent_id: agentId });
    }
    const notes = [drifted?.failed ? driftUnchecked(gk, drifted.failed) : null,
      drifted?.unchecked?.length ? driftPartly(gk, drifted.unchecked) : null, atStart.unreadable ? uncommittedUnread(gk) : atStart.unlisted ? uncommittedUnread(gk, UNLISTED) : atStart.missing ? uncommittedUnread(gk, 'no start record (its SubagentStart was not seen)') : null,
      faultNote, citedNote, securityNote].filter(Boolean);
    if (notes.length) emit({ systemMessage: notes.join('\n') });
    if (recordActivity) recordActivity('record');
    process.exit(0);
  }
  const ask = `Your report must end with a final line that is exactly one of: ${words.join(', ')}. `
    + 'Finish the work first, then send the full report.';
  const asked = agentKey && path.join(stateDir, 'agents', `${agentKey}.ends-asked`);
  if (viaHandback && asked && !fs.existsSync(asked)) { writeJson(asked, {}); deny(ask); }
  if (!viaHandback && !input.stop_hook_active) block(ask);
  process.exit(0);
}

// product-owner, architect and the read-only agents have no gate to record their start on a first tool call, so the
// settings.json entry records it here, at SubagentStart, for the lane check at their Stop (#88, #412). Never a decision.
// The same entry starts every team agent with its session's project, if the launch named one (feature
// 007): the block goes to the agent as additionalContext. Never a decision.
// #380: per-agent markers (agents/), per-session records (team/, project/, choice/, tests-held/, launches/, notices/, role/) and
// the fast track's records (patch/, patch-clean/) are kept only while a run may still read them. The SubagentStart entry, one process per launch, removes those
// older than PRUNE_DAYS, at most once a day (a .pruned stamp). Never verdicts/, retries/, ends/, audit/, gate-output/, security/ or load/: they
// hold a feature's standing. Nothing here may throw, since a hook that crashes fails open.
const PRUNE_DAYS = 30;
const DAY_MS = 86400000;
// 011: one folder a session under launched/, each pruned as the flat ones are and dropped when it is empty.
const launchedDirs = () => { try { return fs.readdirSync(path.join(stateDir, 'launched')).map((d) => `launched/${d}`); } catch { return []; } };
function pruneState(now = Date.now()) {
  if (!fs.existsSync(stateDir)) return;
  const stamp = path.join(stateDir, '.pruned');
  try { if (now - fs.statSync(stamp).mtimeMs < DAY_MS) return; } catch { /* never pruned here */ }
  const cutoff = now - PRUNE_DAYS * DAY_MS;
  for (const d of ['agents', 'team', 'project', 'module', 'choice', 'patch', 'patch-clean', 'reports', 'tests-held', 'launches', 'notices', 'role', 'typed', ...launchedDirs()]) {
    let names;
    try { names = fs.readdirSync(path.join(stateDir, d)); } catch { continue; }
    for (const n of names) {
      const f = path.join(stateDir, d, n);
      try { const s = fs.lstatSync(f); if (s.isFile() && s.mtimeMs < cutoff) fs.rmSync(f, { force: true }); } catch { /* the next file */ }
    }
    if (d.startsWith('launched/')) { try { fs.rmdirSync(path.join(stateDir, d)); } catch { /* still in use */ } }
  }
  try {
    const st = fs.lstatSync(activityFile);
    if (st.isFile() && (st.mtimeMs < now - 7 * DAY_MS || st.size > 10 * 1024 * 1024)) fs.rmSync(activityFile, { force: true });
  } catch { /* no activity.jsonl */ }
  try { fs.writeFileSync(stamp, new Date(now).toISOString()); } catch { /* pruned again on the next launch */ }
}

// #466: what the building and checking agents would otherwise read package.json and the workflows for: the test, lint,
// typecheck and build scripts and the CI `run:` steps, each cut to a line, the whole under 800 characters. '' when the repo
// names none. Read from files at each start, no git call.
const META_AGENTS = ['architect', 'test-writer', 'implementer', 'spec-gatekeeper', 'load-tester', 'patcher'];
function repoMeta() {
  const cut = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const out = [];
  let scripts = {};
  try { const p = JSON.parse(readOr(path.join(root, 'package.json'), 'null')); if (p && typeof p.scripts === 'object' && p.scripts) scripts = p.scripts; } catch { /* unreadable: skipped */ }
  for (const name of ['test', 'lint', 'typecheck', 'build']) {
    if (typeof scripts[name] === 'string') out.push(`- ${name === 'test' ? 'npm test' : `npm run ${name}`}: ${cut(scripts[name].replace(/\s+/g, ' '), 120)}`);
  }
  if (typeof scripts.test === 'string') {
    const t = scripts.test.trim();
    const single = /^node\s+tools\/test\.mjs\b/.test(t) ? 'node tools/test.mjs <path> (or npm test -- <path>)'
      : /^node\s+--test\b/.test(t) ? 'node --test <path> (or npm test -- <path>)'
      : /\b(vitest|jest|mocha|ava)\b/.test(t) ? `npx ${RegExp.$1} <path> (or npm test -- <path>)` : null;
    if (single) out.push(`- Single test file: ${single}`);
  }
  const wf = path.join(root, '.github', 'workflows');
  let runs = [];
  try {
    for (const f of fs.readdirSync(wf).filter((n) => /\.ya?ml$/.test(n)).sort()) {
      runs.push(...[...readOr(path.join(wf, f), '').matchAll(/^\s*-?\s*run:\s*(\S.*)$/gm)].map((m) => m[1].replace(/^['"]|['"]$/g, '').trim()).filter((r) => r && !/^[|>][-+\d]*(?:\s+#.*)?$/.test(r)));
    }
  } catch { /* no workflows */ }
  runs = [...new Set(runs)].slice(0, 6);
  if (runs.length) out.push(`- CI runs: ${cut(runs.join('; '), 240)}`);
  if (!out.length) return '';
  const text = ['Repository commands (speckit-team, read from package.json and .github/workflows; use them instead of reading those files):', ...out].join('\n');
  return cut(text, 800);
}

// #490: slice the assigned tasks from tasks.md and (for test-writer) cited FR-### definitions from spec.md at SubagentStart.
function sliceTasks(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*[-*]\s+\[([ xX])\]\s+(T\d+)\b/.exec(line);
    if (m) out.push({ id: m[2], text: line });
    else if (!line.trim() || /^#/.test(line)) out.push(null);
    else if (out.at(-1)) out.at(-1).text += `\n${line}`;
  }
  return out.filter(Boolean);
}
function assignedSlice(type, launch) {
  if (!launch || !Array.isArray(launch.ids) || !launch.ids.length) return '';
  const feat = feature();
  if (!feat) return '';
  const tasksText = readOr(path.join(root, feat, 'tasks.md'), '');
  if (!tasksText) return '';
  const matched = sliceTasks(tasksText).filter((t) => launch.ids.includes(t.id));
  if (!matched.length) return '';
  const parts = [`Assigned tasks from ${feat}/tasks.md (do not re-read tasks.md for them):\n${matched.map((t) => t.text).join('\n')}`];
  if (type === 'test-writer') {
    const frIds = [...new Set(matched.flatMap((t) => t.text.match(/\bFR-\d+[a-z]?\b/g) ?? []))];
    if (frIds.length) {
      const specText = readOr(path.join(root, feat, 'spec.md'), '');
      const frLines = specText.split(/\r?\n/).filter((l) => frIds.some((id) => new RegExp(`(\\*\\*${id}:?\\*\\*|^[ \\t]*(?:[-*+]|\\d+[.)])[ \\t]+${id}[ \\t]*:)`).test(l)));
      if (frLines.length) parts.push(`Cited requirements from ${feat}/spec.md:\n${frLines.join('\n')}`);
    }
  }
  const block = parts.join('\n\n');
  return block.length > 1500 ? `${block.slice(0, 1499)}…` : block;
}
// #268: every agent declares omitClaudeMd: true, so none gets Claude Code's CLAUDE.md files, the user's ~/.claude/CLAUDE.md
// among them (about 8% of a full run's input, #256). The agents that write get the project's instructions here instead,
// as Claude Code loads them for the main session at start: CLAUDE.md, .claude/CLAUDE.md and CLAUDE.local.md at the
// repository root, each followed by the files it @imports (five deep, none inside a code block or span, each once), then the rules in .claude/rules/ that name no paths, whole, and one line naming each rule that does,
// which Claude Code loads only when a matching file is read. Not the CLAUDE.md files of folders above the repository:
// for a repository under the home folder those include ~/.claude/CLAUDE.md, the file this leaves out. Claude Code moves
// an additionalContext of 10,000 characters or more to a file and shows its first 2 KB (seen on 2.1.333, #268), which
// would hide the blocks after it too; so when the files do not fit in `room` bytes, the agent gets their names to read
// instead. Only Claude Code's agents: another host reads its own instruction files. Never throws: a file that cannot be
// read is left out, and so is any file whose real path is outside the repository: an import of ~/ or ../, an absolute
// one, a symlink out. Claude Code asks the user before it follows such an import; this hook cannot ask, and a cloned
// repository's CLAUDE.md must not pull the user's other files into an agent.
const WRITER_AGENTS = ['product-owner', 'architect', 'test-writer', 'implementer', 'load-tester', 'patcher'];
const CONTEXT_ROOM = 9800;
// #555: Claude Code skips a CLAUDE.md or rule file that claudeMdExcludes names, in the user's, the project's or the local
// settings (arrays from each, together), as a glob or an exact path matched against the file's absolute path; the hook
// does the same for the files it gives. Managed settings are not read. A settings file that is not JSON adds nothing.
function claudeMdExcluded() {
  const cfg = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  const patterns = [];
  for (const f of [path.join(cfg, 'settings.json'), path.join(root, '.claude', 'settings.json'), path.join(root, '.claude', 'settings.local.json')]) {
    let list;
    try { list = JSON.parse(fs.readFileSync(f, 'utf8'))?.claudeMdExcludes; } catch { continue; }
    if (Array.isArray(list)) patterns.push(...list.filter((p) => typeof p === 'string' && p.trim()));
  }
  const flags = process.platform === 'win32' ? 'i' : '';
  const res = patterns.map((p) => new RegExp(`^${p.trim().replaceAll('\\', '/').split(/(\*\*\/|\*\*|\*|\?)/).map((part) => (
    part === '**/' ? '(?:.*/)?' : part === '**' ? '.*' : part === '*' ? '[^/]*' : part === '?' ? '[^/]' : part.replace(/[.+^${}()|[\]\\]/g, '\\$&'))).join('')}$`, flags));
  return (abs) => { const p = abs.split(path.sep).join('/'); return res.some((re) => re.test(p)); };
}
function projectInstructions(room) {
  const excluded = claudeMdExcluded();
  const seen = new Set();
  const files = [];
  const top = path.resolve(root);
  let realTop = top;
  try { realTop = fs.realpathSync.native(top); } catch { /* compared as given */ }
  const inside = (real) => { const r = path.relative(realTop, real); return r && !r.startsWith('..') && !path.isAbsolute(r) ? r.split(path.sep).join('/') : ''; };
  const name = (abs) => { try { return inside(fs.realpathSync.native(abs)) || abs; } catch { return abs; } };
  const load = (abs, depth) => {
    let key;
    try { key = fs.realpathSync.native(path.resolve(abs)); } catch { return; }
    const rel = inside(key);
    if (!rel || seen.has(key) || depth > 5 || excluded(key)) return;
    let text;
    try { if (!fs.statSync(key).isFile()) return; text = fs.readFileSync(key, 'utf8'); } catch { return; }
    seen.add(key);
    files.push({ name: rel, text: text.trimEnd() });
    let fenced = false;
    for (const line of text.split(/\r?\n/)) {
      if (/^\s*(```|~~~)/.test(line)) { fenced = !fenced; continue; }
      if (fenced) continue;
      const bare = line.replace(/`[^`]*`/g, '');
      for (const m of bare.matchAll(/(?:^|\s)@((?:~\/|\.{1,2}\/)?[^\s@]+)/g)) {
        const target = m[1].startsWith('~/') ? path.join(os.homedir(), m[1].slice(2)) : path.resolve(path.dirname(key), m[1]);
        load(target, depth + 1);
      }
    }
  };
  for (const f of ['CLAUDE.md', path.join('.claude', 'CLAUDE.md'), 'CLAUDE.local.md']) load(path.join(top, f), 0);
  const scoped = [];
  let rules = [];
  try { rules = fs.readdirSync(path.join(top, '.claude', 'rules'), { recursive: true }).map(String).filter((n) => n.endsWith('.md')).sort(); } catch { /* no rules */ }
  for (const n of rules) {
    const abs = path.join(top, '.claude', 'rules', n);
    try { if (excluded(fs.realpathSync.native(abs))) continue; } catch { continue; }
    let text;
    try { text = fs.readFileSync(abs, 'utf8'); } catch { continue; }
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? '';
    const m = /^paths:[ \t]*(.*)$/m.exec(front);
    if (!m) { load(abs, 0); continue; }
    const listed = m[1].trim() ? [m[1].trim()] : [...front.slice(m.index + m[0].length).matchAll(/^\s+-\s*(.+)$/gm)].map((x) => x[1]);
    scoped.push(`${name(abs)} (${listed.map((p) => p.replace(/^['"]|['"]$/g, '')).join(', ')})`);
  }
  const rest = scoped.length ? [`Rules for some paths, which Claude Code would load when a matching file is read: read one before you work on a path it names: ${scoped.join('; ')}.`] : [];
  if (!files.length && !rest.length) return '';
  const whole = ["Project instructions (speckit-team #268: this repository's CLAUDE.md files and rules, which this agent does not load itself; the user's own CLAUDE.md is left out):",
    ...files.map((f) => `--- ${f.name} ---\n${f.text}`), ...rest].join('\n\n');
  if (Buffer.byteLength(whole) <= room) return whole;
  return [`Project instructions (speckit-team #268): this repository's CLAUDE.md files and rules are too long to give here, and this agent does not load them itself. Before your first other step, read each of these files whole, in this order: ${files.map((f) => `${f.name} (${f.text.length} characters)`).join(', ')}.`, ...rest].join('\n\n');
}
// #492: zero-copy agent-to-agent report handoff at SubagentStart. Each report with the line that names its file, for a
// start that has no room for it.
function upstreamReports(type, launch) {
  const feat = feature();
  if (!feat) return [];
  const readRep = (role) => { const r = readState(reportFile(role)); return r && r.feature === feat && typeof r.text === 'string' ? r : null; };
  const parts = [];
  const add = (role, word, r) => parts.push({ text: `Upstream ${role} report (${word}):\n${r.text}`,
    short: `Upstream ${role} report (${word}): too long to give here. Before your first other step, read its \`text\` in ${reportFile(role).split(path.sep).join('/')}.` });
  if (type === 'implementer' && !launch?.stub) {
    const tw = readRep('test-writer');
    if (tw && (tw.word === 'RED' || tw.word === 'FIXED')) add('test-writer', tw.word, tw);
    const gk = readRep('spec-gatekeeper');
    if (gk && gk.word === 'REJECTED') add('spec-gatekeeper', gk.word, gk);
    const sr = readRep('security-reviewer');
    if (sr && (sr.word === 'VERDICT: FAIL' || sr.word === 'FAIL')) add('security-reviewer', sr.word, sr);
  } else if (type === 'product-owner' || type === 'architect') {
    const v = readState(verdictFile(feat));
    const sa = readRep('spec-auditor');
    if (sa && sa.word === 'FAIL' && v?.verdict === 'FAIL') add('spec-auditor', 'FAIL', sa);
    const sr = readRep('security-reviewer');
    const sec = readState(securityFile(feat));
    if (sr && (sr.word === 'VERDICT: FAIL' || sr.word === 'FAIL') && sec?.verdict === 'FAIL') add('security-reviewer', 'FAIL', sr);
  }
  return parts;
}
// A project's or a module's block with the line that names the command printing it, which every role's scope rule lets
// it run, for a start that has no room for the block.
const cliBlock = (kind, name, text) => ({ text, short: `The ${kind} ${name}, which the user chose for this request and which applies to your role, is too long to give here. `
  + `Before your first other step, run \`node "${process.argv[1].split(path.sep).join('/')}"${HOST === 'claude' ? '' : ` --host ${HOST}`} ${kind} ${name}\` and read its whole output.` });

if (mode === 'start') {
  pruneState();
  const type = str(input.agent_type);
  // #463, #490: test-writer or implementer claims the oldest launch the gate recorded for this session.
  const sid = str(input.session_id);
  let claimedLaunch = null;
  if ((type === 'implementer' || type === 'test-writer' || type === 'security-reviewer') && agentId && AGENT_ID.test(agentId) && sid && SESSION_ID.test(sid)) {
    try { claimedLaunch = claimLaunch(sid, agentKey, type); } catch { /* the transcript decides */ }
  }
  // #445: spec-auditor's audit starts with the agent, so its verdict PreToolUse entry runs only on SubagentHandback.
  if (type === 'spec-auditor' && agentId && AGENT_ID.test(agentId) && !fs.existsSync(auditStartFile(agentKey))) {
    const feat = feature();
    if (feat) writeJson(auditStartFile(agentKey), { feature: feat, fingerprint: fingerprint(feat), at: new Date().toISOString() });
  }
  if (type === 'security-reviewer' && agentId && AGENT_ID.test(agentId) && !fs.existsSync(securityStartFile(agentKey))) {
    writeJson(securityStartFile(agentKey), { ...securityStart(feature(), null), phase: claimedLaunch?.phase ?? null, at: new Date().toISOString() });
  }
  // #587: the writer agents' record too, so their lane check at Stop does not hang on the first tool call's gate, whose
  // hook may not finish (past its timeout the host lets the call through, #571). A worktree launch keeps the gate's
  // record, taken in the agent's own tree.
  const laneWriter = (type === 'test-writer' || type === 'implementer' || type === 'load-tester') && !claimedLaunch?.worktree;
  const needBase = (type === 'product-owner' || type === 'architect' || READ_ONLY_ROLES.includes(type) || laneWriter) && agentId && AGENT_ID.test(agentId) && !fs.existsSync(baseFile(agentKey));
  const needGate = type === 'spec-gatekeeper' && agentId && AGENT_ID.test(agentId) && !fs.existsSync(gateStartFile(agentKey));
  const start = needBase || needGate ? (needGate ? gateStartRecord() : startRecord()) : null;
  // A record that cannot be written is said, not an internal error that stops the start (#380, #587).
  if (needBase && !start) addNote(`speckit-team: ${type}'s lane check cannot run: the repo has no commit yet to start it from.`);
  if (start && needBase) {
    try { writeJson(baseFile(agentKey), { ...start, root }); fs.rmSync(laneDoneFile(agentKey), { force: true }); } catch (e) {
      addNote(`speckit-team: ${type}'s lane start record could not be written (${e?.code ?? e?.message}); its lane check at Stop cannot run.`);
    }
  }
  if (start && needGate) writeJson(gateStartFile(agentKey), start);
  const id = str(input.session_id);
  if (!type || !id || !SESSION_ID.test(id)) { if (note) emit({}); process.exit(0); }
  const meta = META_AGENTS.includes(type) ? repoMeta() : '';
  const slice = (type === 'implementer' || type === 'test-writer') ? assignedSlice(type, claimedLaunch) : '';
  const reports = upstreamReports(type, claimedLaunch);
  const writer = HOST === 'claude' && WRITER_AGENTS.includes(type);
  // While the whole is over CONTEXT_ROOM, the longest block that has a short form takes it. The project's instructions
  // give way first: projectInstructions names its files when they do not fit beside the blocks. On every host: Codex
  // cuts the middle out of a context of more than about 10,000 characters (#626, measured on 0.166.0).
  const give = (chosen, quiet) => {
    const parts = [...chosen, { text: meta }, { text: slice }, ...reports].filter((p) => p.text);
    let context;
    for (;;) {
      const others = parts.map((p) => p.text).join('\n\n');
      let instructions = '';
      try { instructions = writer ? projectInstructions(CONTEXT_ROOM - Buffer.byteLength(others) - 2) : ''; } catch { /* starts without them */ }
      context = [instructions, others].filter(Boolean).join('\n\n');
      if (Buffer.byteLength(context) <= CONTEXT_ROOM) break;
      const long = parts.filter((p) => p.short && p.short.length < p.text.length).sort((a, b) => b.text.length - a.text.length)[0];
      if (!long) break;
      long.text = long.short;
      delete long.short;
    }
    if (context || !quiet) emit({ hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: context } });
    if (note) emit({});
  };
  // 014 C6, D-P5: the blocks of the recorded modules that name this role, after the project's block.
  const moduleBlocks = [];
  const mods = TEAM_ROLES.includes(type) ? readState(moduleFile(id)) : undefined;
  if (mods !== undefined && (!mods || typeof mods !== 'object' || !Array.isArray(mods.names))) {
    addNote(`speckit-team: the module record ${moduleFile(id)} is unreadable; ${type} starts without modules.`);
  } else if (mods !== undefined) {
    for (const name of mods.names) {
      const m = renderModule(name);
      if (m.refused) addNote(`speckit-team: module ${name} could not be given to ${type} (${m.refused}); it starts without it.`);
      else if (m.roles.includes(type)) moduleBlocks.push(cliBlock('module', name, m.block));
    }
  }
  const rec = readState(projectFile(id));
  if (rec === undefined) { give(moduleBlocks, !moduleBlocks.length); if (recordActivity) recordActivity('start'); process.exit(0); }
  if (!rec || typeof rec !== 'object') emit({ systemMessage: `speckit-team: the project record ${projectFile(id)} is unreadable; ${type} starts without project context.` });
  const r = renderProject(rec.name);
  if (r.refused) emit({ systemMessage: `speckit-team: project ${rec.name} could not be given to ${type} (${r.refused}); it starts without project context.` });
  give([cliBlock('project', rec.name, r.block), ...moduleBlocks]);
}

if (mode === 'lane' && args[0] === 'role') {
  // 009: the acting role skill's Stop (contract section 6).
  const id = str(input.session_id);
  if (agentId || !id || !SESSION_ID.test(id)) process.exit(0);
  const rec = readState(roleFile(id));
  if (rec === undefined) process.exit(0);
  closeRole(rec, 'stop');
}

if (mode === 'lane') {
  // `only <prefix>...` holds product-owner and architect to the prefixes of their scope rule.
  const [rule, ...prefixes] = args;
  const f = agentId && baseFile(agentKey);
  const base = f && readState(f);
  if (!base) {
    if (base === null) emit({ systemMessage: `speckit-team: lane check could not run for ${who}: its start record is unreadable.` });
    // #587: every agent with a lane check gets its record at SubagentStart, so a missing one is said, unless this lane
    // check already ran and removed it (a later Stop with no new start).
    if (f && base === undefined && !fs.existsSync(laneDoneFile(agentKey))) emit({ systemMessage: `speckit-team: lane check could not run for ${who}: it has no start record (its start hook did not run or finish, or the repo had no commit).` });
    process.exit(0);
  }
  // #587: a record taken in another tree than the one this Stop reads would blame or hide the wrong files.
  if (typeof base.root === 'string' && base.root !== root) {
    emit({ systemMessage: `speckit-team: lane check could not run for ${who}: its start record is of ${base.root}, not ${root}.` });
  }
  const found = laneOutside(base, rule, prefixes, who);
  if ('problem' in found) emit({ systemMessage: `speckit-team: ${found.problem}` });
  const { outside } = found;
  // #375: sent back once per lane record, counted in its own marker. Not stop_hook_active: Claude Code keeps it true
  // for the rest of a turn another Stop hook (ends, result) continued, so lane would only warn about a file written
  // after that. A marker that cannot be written falls back to the flag.
  const asked = path.join(stateDir, 'agents', `${agentKey}.lane-asked`);
  if (outside.length && !fs.existsSync(asked) && !(rule === 'none' && LANE_WARN_ONLY.has(input.agent_type))) {
    let first = !input.stop_hook_active;
    try { writeJson(asked, {}); first = true; } catch { /* the flag decides */ }
    if (first) {
      block(`Lane check: ${who} changed files outside its lane: ${outside.join(', ')}. `
        + `Restore them (git checkout ${base.sha.slice(0, 12)} -- <file>, or delete new files), then finish.`);
    }
  }
  // #489: block accidental secret or credential patterns in changed files at lane Stop.
  const secrets = secretsInFiles(changedByRun(base));
  const secretAsked = path.join(stateDir, 'agents', `${agentKey}.secret-asked`);
  if (secrets.length && !fs.existsSync(secretAsked) && !LANE_WARN_ONLY.has(input.agent_type)) {
    let first = !input.stop_hook_active;
    try { writeJson(secretAsked, {}); first = true; } catch { /* the flag decides */ }
    if (first) {
      block(secretWhy(who, secrets));
    }
  }
  // #465: the architect is sent back once while a requirement of spec.md has no test task, before the audit reads it.
  const plannedFeat = input.agent_type === 'architect' ? feature() : null;
  const gaps = plannedFeat ? plannedOf(plannedFeat) : [];
  const planAsked = path.join(stateDir, 'agents', `${agentKey}.plan-asked`);
  if (gaps.length && !fs.existsSync(planAsked)) {
    let first = !input.stop_hook_active;
    try { writeJson(planAsked, {}); first = true; } catch { /* the flag decides */ }
    if (first) block(planRefusal(gaps));
  }
  // #482: the architect's report names every unticked task in its Round lines, so the main session need not read tasks.md.
  const missed = plannedFeat ? roundGaps(plannedFeat, lastAssistantText()) : [];
  const roundsAsked = path.join(stateDir, 'agents', `${agentKey}.rounds-asked`);
  if (missed.length && !fs.existsSync(roundsAsked)) {
    let first = !input.stop_hook_active;
    try { writeJson(roundsAsked, {}); first = true; } catch { /* the flag decides */ }
    if (first) block(roundRefusal(missed));
  }
  // #491: dry-run clarifications and decisions parsers at product-owner and architect Stop.
  const dryWhy = input.agent_type === 'product-owner' ? dryRunClarifications(feature())
    : input.agent_type === 'architect' ? dryRunDecisions(feature()) : null;
  const dryAsked = path.join(stateDir, 'agents', `${agentKey}.dry-asked`);
  if (dryWhy && !fs.existsSync(dryAsked)) {
    let first = !input.stop_hook_active;
    try { writeJson(dryAsked, {}); first = true; } catch { /* the flag decides */ }
    if (first) block(dryWhy);
  }
  fs.rmSync(f, { force: true });
  try { writeJson(laneDoneFile(agentKey), {}); } catch { /* a later Stop then says it has no record */ }
  fs.rmSync(asked, { force: true });
  fs.rmSync(secretAsked, { force: true });
  fs.rmSync(planAsked, { force: true });
  fs.rmSync(roundsAsked, { force: true });
  fs.rmSync(dryAsked, { force: true });
  const left = [outside.length ? `WARNING: ${who} left changes outside its lane: ${outside.join(', ')}` : null,
    secrets.length ? secretStands(who, secrets) : null].filter(Boolean);
  if (left.length) emit({ systemMessage: left.join('\n') });
  process.exit(0);
}

// The fast track: patcher's change since its first tool call must stay within PATCH_LINES production
// lines in PATCH_FILES production files. Tests and docs do not count (FR-005).
const patchFile = (key) => path.join(stateDir, 'patch', `${key}.json`);
// #354: whether a handback's report had its `No test:` line, for the Stop after it, which is the same report
// but reads the agent's last message. Only that: the Stop runs the whole end check again, so a marker
// patcher's shell wrote grants no more than the line would.
const handbackFile = (key) => path.join(stateDir, 'patch', `${key}.handback.json`);
const HEX64 = /^[0-9a-f]{64}$/;
function stateOf(rel) {
  try { return createHash('sha256').update(fs.readFileSync(path.join(root, rel))).digest('hex'); } catch { return null; }
}
// SHA-256 of each installed team file (agents/, hooks/, skills/<name>/, the two settings files), keyed by
// its TEAM_DIR-relative path; null for a missing settings file. Never throws.
function teamState() {
  const out = {};
  const hash = (rel) => { try { return createHash('sha256').update(fs.readFileSync(path.join(TEAM_DIR, rel))).digest('hex'); } catch { return null; } };
  const entries = (rel) => { try { return fs.readdirSync(path.join(TEAM_DIR, rel), { withFileTypes: true }); } catch { return []; } };
  const files = (rel) => { for (const e of entries(rel)) if (e.isFile()) out[`${rel}/${e.name}`] = hash(`${rel}/${e.name}`); };
  try {
    files('agents'); files('hooks');
    for (const e of entries('skills')) if (e.isDirectory()) files(`skills/${e.name}`);
    for (const f of ['settings.json', 'settings.local.json']) out[f] = hash(f);
  } catch { /* contributes nothing */ }
  return out;
}
const teamChanged = (before) => {
  const now = teamState();
  return [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((k) => (before[k] ?? null) !== (now[k] ?? null)).sort();
};
// The remote-tracking refs, name to commit. A push or a fetch moves one, whatever the command that did
// it looked like, so this is checked by outcome, not by reading commands (#72).
function remoteRefs() {
  return Object.fromEntries(lines(git(root, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/remotes')).map((l) => l.split(' ')));
}
const remotesChanged = (before) => {
  const now = remoteRefs();
  return [...new Set([...Object.keys(before), ...Object.keys(now)])].filter((k) => before[k] !== now[k]).sort()
    .map((k) => (before[k] === undefined ? `${k} (new)` : now[k] === undefined ? `${k} (deleted)` : k));
};
function measure(start) {
  const sha = start.sha;
  const must = (out) => { if (out === null) throw new Error('git could not measure the change'); return out; };
  const tests = testsAt(sha);
  const dirty = new Set(Object.keys(start.dirty));
  const cls = (rel) => (isProtected(rel, sha) ? 'protected' : tests.isTest(rel) ? 'test' : isDoc(rel) ? 'doc' : 'prod');
  const parseNumstat = (out) => {
    const map = new Map(); const t = out.split('\0');
    for (let i = 0; i < t.length;) {
      const m = /^(-|\d+)\t(-|\d+)\t([^]*)$/.exec(t[i]);
      if (!m) { i++; continue; }
      const stat = { ins: Number(m[1]) || 0, del: Number(m[2]) || 0, bin: m[1] === '-' };
      if (m[3] === '') { map.set(t[i + 2], stat); i += 3; } else { map.set(m[3], stat); i++; }
    }
    return map;
  };
  const stats = parseNumstat(must(git(root, 'diff', '--find-renames', '--numstat', '-z', sha)));
  const tokens = must(git(root, 'diff', '--find-renames', '--name-status', '-z', sha)).split('\0');
  const r = { lines: 0, files: 0, binary: [], protectedChanged: [], committed: false, dirtyTouched: [], changed: [], untracked: [] };
  const changed = new Set(); const untracked = new Set();
  const note = (rel, set) => { if (cls(rel) !== 'protected') { changed.add(rel); if (set) set.add(rel); } };
  const prod = (rel, n, bin) => { r.files++; r.lines += n; if (bin) r.binary.push(rel); };
  for (let i = 0; i < tokens.length && tokens[i];) {
    const status = tokens[i];
    const renamed = status[0] === 'R';
    const old = renamed ? tokens[i + 1] : null;
    const rel = renamed ? tokens[i + 2] : tokens[i + 1];
    i += renamed ? 3 : 2;
    if (dirty.has(rel) || (old !== null && dirty.has(old))) continue;
    const st = stats.get(rel) ?? { ins: 0, del: 0, bin: false };
    const c = cls(rel);
    note(rel); if (old !== null) note(old);
    if (!renamed) {
      if (c === 'protected') r.protectedChanged.push({ path: rel, isNew: status === 'A' });
      else if (c === 'prod') prod(rel, status === 'D' ? st.del : Math.max(st.ins, st.del), st.bin && status !== 'D');
      continue;
    }
    const co = cls(old);
    if (c === 'protected' || co === 'protected') {
      r.protectedChanged.push({ path: old, isNew: false }, { path: rel, isNew: true });
    } else if (co === 'prod' && c === 'prod') {
      prod(rel, Math.max(st.ins, st.del), st.bin && status !== 'R100');
    } else if (co === 'prod' || c === 'prod') {
      const pair = parseNumstat(must(git(root, 'diff', '--no-renames', '--numstat', '-z', sha, '--', old, rel)));
      if (co === 'prod') prod(old, (pair.get(old) ?? st).del, false);
      else { const p = pair.get(rel) ?? st; prod(rel, p.ins, p.bin); }
    }
  }
  for (const rel of must(git(root, 'ls-files', '--others', '--exclude-standard', '-z')).split('\0').filter(Boolean)) {
    if (dirty.has(rel)) continue;
    const c = cls(rel);
    note(rel, untracked);
    if (c === 'protected') { r.protectedChanged.push({ path: rel, isNew: true }); continue; }
    if (c !== 'prod') continue;
    let buf; try { buf = fs.readFileSync(path.join(root, rel)); } catch { buf = Buffer.alloc(0); }
    if (buf.subarray(0, 8000).includes(0)) prod(rel, 0, true);
    else prod(rel, buf.length ? buf.toString('latin1').split('\n').length - (buf[buf.length - 1] === 10 ? 1 : 0) : 0, false);
  }
  r.committed = git(root, 'rev-parse', 'HEAD') !== sha;
  const swept = r.committed
    ? new Set(must(git(root, 'diff', '--no-renames', '--name-only', '-z', sha, 'HEAD')).split('\0')) : new Set();
  r.dirtyTouched = [...dirty].filter((rel) => stateOf(rel) !== start.dirty[rel] || swept.has(rel)).sort();
  r.changed = [...changed].sort(); r.untracked = [...untracked].sort();
  return r;
}

// Bash commands the fast track may not run: history and remote commands (research R15) and wholesale
// restores that can overwrite the developer's uncommitted work (plan.md decision 16 point 3).
const HISTORY_SUBCOMMANDS = new Set(['commit', 'commit-tree', 'merge', 'rebase', 'cherry-pick', 'revert', 'am', 'stash', 'tag',
  'branch', 'switch', 'update-ref', 'symbolic-ref', 'notes', 'replace', 'filter-branch', 'push', 'pull', 'fetch', 'clone', 'remote',
  'ls-remote', 'submodule', 'send-email', 'request-pull']);
const GIT_OPTIONS_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env']);
const program = (w) => w.split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, '');
// The subcommand index after the git word at words[i], skipping git's options.
function afterGitOptions(words, i) {
  let j = i + 1;
  while (j < words.length && words[j].startsWith('-')) j += GIT_OPTIONS_WITH_VALUE.has(words[j]) ? 2 : 1;
  return j;
}
const FORGE_CLIS = new Set(['gh', 'hub', 'glab', 'tea']);
const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
// git branch that only lists: live check L5 saw `git branch --show-current` denied (#72).
const BRANCH_READ_ONLY = new Set(['--show-current', '--list', '-l', '-a', '--all', '-r', '--remotes', '-v', '-vv', '--verbose', '--no-color', '--no-column']);
// A program word names a denied program by its last path segment, or as a glob that matches it
// (/usr/bin/g?t runs git when the file is there).
const DENIED_PROGRAMS = ['git', ...FORGE_CLIS, ...PACKAGE_MANAGERS];
function programOf(w) {
  const base = program(w);
  if (DENIED_PROGRAMS.includes(base) || !/[*?[]/.test(base)) return base;
  // A glob the shell would take literally (an unclosed [) is no regex either: it names itself.
  let re;
  try { re = new RegExp(`^${base.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.').replace(/\[!/g, '[^')}$`); } catch { return base; }
  return DENIED_PROGRAMS.find((p) => re.test(p)) ?? base;
}

// The command read as a shell reads it, enough to see which programs it runs (#72 and its two security
// reviews): quotes and escapes, $'...', line continuations, $VAR and ${VAR} (read where they are used,
// split on IFS when unquoted, ${X:-default}), for-loop variables, command and process substitutions
// (empty, and their own text read as commands), redirections and their targets dropped, and {a,b}
// brace expansion. Returns the simple commands, each a list of words. `pin` forces one variable to one
// value everywhere, for a loop that may have assigned it later in the text. Not a shell: a string built
// at run time (eval, read, a function) is not seen, and the end check still catches what gets through.
const BRACE_OPEN = '\u0001'; const BRACE_COMMA = '\u0002'; const BRACE_CLOSE = '\u0003';
function braceExpand(word) {
  const open = word.indexOf(BRACE_OPEN);
  if (open < 0) return [word];
  let depth = 0; const commas = [];
  for (let k = open; k < word.length; k++) {
    if (word[k] === BRACE_OPEN) depth++;
    else if (word[k] === BRACE_COMMA && depth === 1) commas.push(k);
    else if (word[k] === BRACE_CLOSE && --depth === 0) {
      const head = word.slice(0, open); const tail = word.slice(k + 1);
      if (!commas.length) return braceExpand(`${head}{${word.slice(open + 1, k)}}${tail}`);
      const cuts = [open, ...commas, k];
      return cuts.slice(1).flatMap((c, n) => braceExpand(head + word.slice(cuts[n] + 1, c) + tail));
    }
  }
  // eslint-disable-next-line no-control-regex -- the brace markers are control characters on purpose
  return [word.replace(/[\u0001-\u0003]/g, (m) => ({ [BRACE_OPEN]: '{', [BRACE_COMMA]: ',', [BRACE_CLOSE]: '}' })[m])];
}
function ansiC(body) {
  const esc = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' };
  return body.replace(/\\(x[0-9a-fA-F]{1,2}|u[0-9a-fA-F]{1,4}|U[0-9a-fA-F]{1,8}|[0-7]{1,3}|c.|.)/g, (_, e) => {
    if (/^[xuU]/.test(e)) return String.fromCodePoint(parseInt(e.slice(1), 16));
    if (/^[0-7]/.test(e)) return String.fromCharCode(parseInt(e, 8));
    if (e[0] === 'c') return String.fromCharCode(e.charCodeAt(1) & 31);
    return esc[e] ?? `\\${e}`;
  });
}
// $$, the process id: the quote, bracket or brace after it is one of its own (#638).
const pid = (src, k) => src[k] === '$' && src[k + 1] === '$';
// The index after the double quote that closes the one at src[i].
function doubleEnd(src, i) {
  for (let k = i + 1; k < src.length; k++) {
    if (src[k] === '\\' || pid(src, k)) k++;
    else if (src[k] === '"') return k + 1;
    else if (src[k] === '$' && src[k + 1] === '(') k = balanced(src, k + 1, '(', ')')[1] - 1;
    else if (src[k] === '$' && src[k + 1] === '{') k = balanced(src, k + 1, '{', '}', true)[1] - 1;
    else if (src[k] === '`') { const e = src.indexOf('`', k + 1); k = e < 0 ? src.length : e; }
  }
  return src.length;
}
// The text between the bracket at src[i] and its partner, the index after the partner, and whether there is one.
// Quotes and a nested $(...) are stepped over; an apostrophe is only a quote outside double quotes (#632), so
// `inDouble` is for a ${...} that stands in them.
// The here-document whose << stands at src[i]: its delimiter, whether that was quoted, <<- (tabs before it are cut), and
// where its word ends; null where no word follows.
function hereDoc(src, i) {
  const word = /<<(-?)[ \t]*((?:'[^']*'|"[^"]*"|\\[^]|[^\s;&|<>()'"\\])+)/y;
  word.lastIndex = i;
  const m = word.exec(src);
  return m && { delim: m[2].replace(/['"\\]/g, ''), quoted: /['"\\]/.test(m[2]), strip: m[1] === '-', end: word.lastIndex };
}
// Where the body that starts at src[j] ends, and where the text goes on after its delimiter's line. In a $( ) bash also ends
// it at a line where the ) follows the delimiter (`EOF)`), and goes on from there.
function hereEnd(src, j, h, inSub = false) {
  while (j < src.length) {
    const e = src.indexOf('\n', j);
    const line = src.slice(j, e < 0 ? undefined : e).replace(/\r$/, '');
    const next = e < 0 ? src.length : e + 1;
    const tabs = h.strip ? /^\t*/.exec(line)[0].length : 0;
    if (line.slice(tabs) === h.delim) return { end: j, next };
    if (inSub && line.startsWith(h.delim, tabs) && /^[ \t]*\)/.test(line.slice(tabs + h.delim.length))) return { end: j, next: j + tabs + h.delim.length };
    j = next;
  }
  return { end: src.length, next: src.length };
}
// Follows the `case x in a) ... ;; esac` in a text read one character at a time, outside its quotes: true for the ( or )
// of a pattern (#638). A quote, an escape or an expansion in a word makes it no word of the shell's.
function casePatterns() {
  const cases = []; let word = ''; let start = true; let sep = ''; let prev = '';
  const ended = () => {
    const w = word; word = '';
    if (!w) return;
    const top = cases.at(-1);
    if (top?.at === 'pattern') { if (w === 'esac' && !top.begun) { cases.pop(); start = true; } else top.begun = true; return; }
    if (top?.at === 'head') { if (top.words++ && w === 'in') Object.assign(top, { at: 'pattern', begun: false }); return; }
    if (start && w === 'case') { cases.push({ at: 'head', words: 0 }); return; }
    if (start && w === 'esac' && top) { cases.pop(); return; }
    start = start && (RESERVED.has(w) || CLOSES.has(w) || w === '{' || w === '}' || w === 'time');
  };
  return (c) => {
    const last = prev; prev = c;
    if (!/[\s;&|()<>]/.test(c)) { word += c; sep = ''; return false; }
    ended();
    const top = cases.at(-1);
    if (top?.at === 'pattern') {
      if (c === '(') { top.begun = true; return true; }
      if (c === ')') { top.at = 'body'; start = true; sep = ''; return true; }
      return false;
    }
    // >& and <& start no command, and after a redirection none of the shell's own words stands.
    if (/[<>]/.test(c)) start = false;
    else if (/[;&|()\n]/.test(c) && !(c === '&' && /[<>]/.test(last))) start = true;
    if (top?.at === 'body' && ((sep === ';' && c === ';') || (sep === ';' && c === '&'))) Object.assign(top, { at: 'pattern', begun: false });
    sep = c === ';' ? ';' : '';
    return false;
  };
}
function balanced(src, i, openCh, closeCh, inDouble = false) {
  let depth = 0; let before = '';
  // In a $( ), <( ) or >( ), whose text is commands and not an array's words, the ) of a case's pattern ends nothing.
  const inCase = openCh === '(' && /[$<>]/.test(src[i - 1] ?? '') ? casePatterns() : null;
  const docs = inCase && src[i + 1] !== '(' ? [] : null;
  for (let k = i; k < src.length; k++) {
    const c = src[k]; const last = before; before = 'x'; // the character before, as the shell joins the line; x: inside a word
    if (c === '\\' && src[k + 1] === '\n') { before = last; k++; continue; }
    // A comment in a $(...) or an array ends at its line; an apostrophe in it opens nothing.
    if (c === '#' && openCh === '(' && /[ \t\n;&|()<>]/.test(last)) { const e = src.indexOf('\n', k); k = (e < 0 ? src.length : e) - 1; continue; }
    if (inCase && k > i) {
      // A here-document's body is text to its delimiter; << in (( )) shifts, and <<< takes a word.
      if (docs && c === '<' && src[k + 1] === '<') {
        const h = src[k + 2] === '<' ? null : hereDoc(src, k);
        inCase('<');
        if (h) docs.push(h);
        k = h ? h.end - 1 : src[k + 2] === '<' ? k + 2 : k + 1;
        continue;
      }
      if (c === '\n' && docs?.length) { inCase(c); for (const h of docs.splice(0)) k = hereEnd(src, k + 1, h, true).next - 1; before = c; continue; }
      if (c === '(' && src[k + 1] === '(') { const sum = arithmetic(src, k); if (sum) { inCase('x'); k = sum[1] - 1; continue; } }
      if (inCase(c)) { before = c; continue; }
    }
    if (c === '\\') { k++; continue; }
    if (pid(src, k)) { k++; continue; }
    if (c === '$' && src[k + 1] === "'" && !inDouble) { k += 2; while (k < src.length && src[k] !== "'") k += src[k] === '\\' ? 2 : 1; continue; }
    if (c === "'" && !inDouble) { const e = src.indexOf("'", k + 1); k = e < 0 ? src.length : e; continue; }
    if (c === '"') { k = doubleEnd(src, k) - 1; continue; }
    if (c === '$' && src[k + 1] === '(') { k = balanced(src, k + 1, '(', ')')[1] - 1; continue; }
    if (c === '$' && src[k + 1] === '{') { k = balanced(src, k + 1, '{', '}', inDouble)[1] - 1; continue; }
    before = c;
    if (c === openCh) depth++;
    else if (c === closeCh && --depth === 0) return [src.slice(i + 1, k), k + 1, true];
  }
  return [src.slice(i + 1), src.length, false];
}
// The text of the arithmetic at src[i], where `((` stands, and the index after its `))`; null when the inner bracket
// does not close right before the outer one, where the shell runs it as commands: `((cp a b) )` (#632).
function arithmetic(src, i) {
  if (src[i] !== '(' || src[i + 1] !== '(') return null;
  const [inner, after] = balanced(src, i + 1, '(', ')');
  return src[after] === ')' ? [inner, after + 1] : null;
}
// A simple command without the shell's own words before it (`then cp a b`, `! rm x`, `do sed -i ...`), #632.
const RESERVED = new Set(['if', 'then', 'elif', 'else', 'while', 'until', 'do', '!', 'coproc']);
// `time` before one of them, or before a command made of others, is the shell's too.
const unreserved = (words) => {
  let k = 0;
  for (; k < words.length; k++) {
    if (RESERVED.has(words[k])) continue;
    const next = words[k] === 'time' ? words[k + 1] === '-p' ? k + 2 : k + 1 : -1;
    if (next < 0 || !(RESERVED.has(words[next]) || OPENS.has(words[next]))) break;
    k = next - 1;
  }
  return words.slice(k);
};
// The words that open and close a command made of others, as { and ( do (#638).
const OPENS = new Set(['if', 'while', 'until', 'for', 'select', 'case']);
const CLOSES = new Set(['fi', 'done', 'esac']);
// Whether a { or } after these words is the shell's own: at a command's start, a { after time, coproc NAME or function
// NAME, a } right after a command made of others (#638).
function braceLeads(c, cur) {
  const w = unreserved(cur);
  if (!w.length) return true;
  if (c === '{') return /^(time( -p)?|function \S+)$/.test(w.join(' ')) || (w.length === 1 && cur.includes('coproc'));
  return w.every((x) => CLOSES.has(x)) || (w[0] === '[[' && w.at(-1) === ']]');
}
// pwd, git or PWD given another meaning on the line, so what they print is not known (#638); an alias is one of MOVES.
const REDEFINES = new Set(['pwd', 'git']);
// The key beside the names in `assigned` that holds each for-loop, by the loops around it, its variable and its words.
const LOOPS = Symbol('loops');
// #640: beside it, for each command that may write, the loops and guarded parts its words and its folder depend on.
const SITES = Symbol('sites');
// Programs that write nothing but what a redirection names: which way a line went does not matter to them.
const WRITES_NOTHING = new Set(['ls', 'echo', 'printf', 'true', 'false', ':', 'pwd', 'test', '[', '[[', 'cat', 'wc', 'head', 'tail', 'du', 'sleep', 'grep', 'exit', 'return', 'break', 'continue', 'set', 'shift', 'export', 'read']);
// Text that may change a variable, or how a case compares, in a way this reading does not follow.
const MAY_SET_ANY = /\b(eval|source|read|mapfile|readarray|unset|getopts|let|select|nocasematch|extglob)\b|\bprintf\s+-v|\(\(|(^|[;&|\s])\.\s/;
// Whether a case's word is one the pattern takes; null for a pattern this does not read (an expansion, a class, extglob).
function caseTakes(raw, word) {
  const text = raw.replace(/^\s*(#[^\n]*\n\s*)*\(?\s*/, '').trimEnd();
  let re = ''; const part = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    if (/[$`\\()#~]/.test(c)) return null;
    if (c === "'" || c === '"') {
      const e = text.indexOf(c, k + 1); const inner = text.slice(k + 1, e < 0 ? undefined : e);
      if (e < 0 || (c === '"' && /[$`\\]/.test(inner))) return null;
      re += part(inner); k = e;
    } else if (c === '[') {
      const m = /^\[([!^]?)([\w ./-]+)\]/.exec(text.slice(k));
      if (!m) return null;
      re += `[${m[1] && '^'}${m[2]}]`; k += m[0].length - 1;
    } else re += c === '*' ? '[^]*' : c === '?' ? '[^]' : c === '|' ? '|' : /\s/.test(c) ? '' : part(c);
  }
  try { return new RegExp(`^(?:${re})$`).test(word); } catch { return null; }
}
const SETS_NAMES = new Set(['read', 'mapfile', 'readarray', 'unset', 'getopts', 'let', 'printf']);
// printf sets only what follows its -v; the rest is text it prints.
function setsPwd([prog, ...a]) {
  if (prog === 'printf') return /^-v ?PWD$/.test(a[0] === '-v' ? `-v ${a[1]}` : a[0] ?? '');
  // What read's -p, -d, -i, -n, -N, -t and -u take is no name it sets.
  const names = prog === 'read' ? a.filter((w, i) => !/^-[ers]*[dinNptu]$/.test(a[i - 1] ?? '')) : a;
  return SETS_NAMES.has(prog) && names.some((w) => /(^|\W)PWD\b/.test(w));
}
// A value only known at run time: a substitution's output, $@ or $1, an unset variable, an expansion
// this reading does not compute. Where git's subcommand or a program word would be, it is denied.
const DYN = '\u0004';
// Programs whose arguments writesOf() does not read, so that one only the run can tell hides no option that writes.
const ARGS_UNREAD = new Set(['node', 'python', 'python3', 'java', 'mvn', 'gradle', 'make', 'go', 'echo', 'printf', 'true', 'test', '[']);
// The outcome of a choice a reading leaves open (#640): unknown too, and told from what is unknown in every reading.
const OPEN = `${DYN}?`;
// #508: a plain mktemp prints a path in the OS temp folder ($TMPDIR, else the system's), never the repo. Only one plain
// mktemp command counts: no metacharacter, quote or expansion, no -p or --tmpdir=DIR, and a template only with -t or
// --tmpdir (without them mktemp makes it in the current folder). A temp folder inside the repo does not count.
function mktempPath(inner) {
  const s = String(inner).trim();
  if (!/^mktemp(\s+[\w.=-]+)*$/.test(s)) return null;
  const a = s.split(/\s+/).slice(1);
  const inTmp = a.some((w) => /^-[dqu]*t[dqu]*$/.test(w) || w === '--tmpdir');
  for (const w of a) {
    if (/^-[dqut]+$/.test(w) || ['--directory', '--quiet', '--dry-run', '--tmpdir'].includes(w)) continue;
    if (inTmp && /^[\w.][\w.-]*X{3,}[\w.-]*$/.test(w)) continue;
    return null;
  }
  const dir = path.resolve(process.env.TMPDIR || os.tmpdir());
  if (repoRel(dir) !== null) return null;
  return `${dir.split(path.sep).join('/')}/mktemp.XXXXXX`;
}
// #508: text that may change what a later mktemp prints, in a way this reading does not follow: TMPDIR set by name, read,
// printf -v, eval, a sourced file, declare, export, local or env; mktemp redefined by a function, an alias, hash, enable,
// PATH or BASH_ENV. Any of them makes that mktemp a value only the run can tell (fail closed).
// Not a complete list, nor meant to be: scope none is not airtight (an interpreter's writes pass, README, Known limits); it
// catches a role's mistaken write, and this keeps a plain mktemp from being one.
const MAY_SET_TMPDIR = /tmpdir|path|bash_env|bash_cmds|\b(eval|source|read|mapfile|readarray|declare|typeset|export|local|readonly|env|alias|hash|enable|function|let|getopts|select)\b|\bprintf\s+-v|\w\s*\(\s*\)|\w\[[^\]]*\]\+?=|(^|[;&|(\n]\s*)\.\s/i;
// What pwd or git rev-parse prints for the folder the command starts in, asked of git, so that `rm "$(git rev-parse
// --show-toplevel)/a"` names a (#632): the plain command only. After a word of MOVES, or git's own variables, it is not known.
const FOLDER_MOVES = new Set(['cd', 'pushd', 'popd']);
const MOVES = new Set(['cd', 'pushd', 'popd', 'eval', 'source', '.', 'alias']);
const asked = new Map();
function namedPath(inner) {
  const s = String(inner).trim();
  if (s === 'pwd') return slashed(cwd);
  if (!/^git rev-parse (--show-toplevel|--git-dir|--absolute-git-dir|--git-common-dir|--git-path [\w./-]+)$/.test(s)) return null;
  if (!asked.has(s)) { const out = git(cwd, ...s.split(' ').slice(1))?.trim(); asked.set(s, out ? slashed(path.resolve(cwd, out)) : null); }
  return asked.get(s);
}
const slashed = (p) => p.split(path.sep).join('/');
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'ash', 'mksh', 'busybox']);
// `withWrites` (#209, #210, for scope on Bash) also reads what the command writes: each simple command
// carries its redirection targets as `writes`, a here-document's body is text unless a shell reads it,
// a # comment is skipped, and > inside [[ ]] or (( )) compares. Off, the reading is as it always was.
function shellCommands(src, pin = null, assigned = null, depth = 0, inherit = {}, withWrites = false) {
  // Too deep to read is not read as harmless: the caller denies the command (fail closed).
  if (depth > 8) throw new Error('nested more than 8 levels deep');
  const cmds = []; const vars = { ...inherit }; let cur = []; let word = null; let quoted = false; let braces = 0;
  // Not $TMPDIR's value: only a mktemp after it is unknown (vars keys that no shell name can be).
  if (MAY_SET_TMPDIR.test(src)) vars['#tmpdir'] = '1';
  let curWrites = []; let heredocs = []; let lineStart = 0; let unread = null;
  // How the commands are joined (#638): where the list and the part of a pipeline being read start in cmds, whether that
  // part follows a |, the operator last read and where; `blocks` keeps these for the { }, ( ) or if ... fi around them.
  // `cases` is, for each case ... esac open here, whether a pattern comes next.
  let list = 0; let part = 0; let piped = false; let joined = ''; let joinedAt = -1; let set = false; const blocks = []; const cases = [];
  // #640: a part of the text that may not run (what follows ||, an arm of an if or a case, a while's body) is a choice read
  // like a loop's word: `parts` holds the ones open here. vars['#from'] has, for each variable and for the folder ('#dir'), the
  // loops and choices its value depends on; '#reads' those the words of the command being read do.
  const parts = []; let groups = 0; const subs = new Map(); let bodyAt = null; let count = 0; let defines = false; let after = ''; let closed = 0; let fromVar = false; let headAt = 0; let patternAt = 0;
  const here = vars['#path'] ?? ''; vars['#text'] ??= src;
  if (!vars['#word']) vars['#reads'] = new Set();
  const reads = vars['#reads']; const from = (name) => vars['#from']?.[name] ?? [];
  const depends = (name, keys) => { vars['#from'] = { ...vars['#from'], [name]: [...new Set(keys)] }; };
  const record = (name, value) => { vars[name] = value; depends(name, reads); if (assigned) (assigned[name] ??= new Set()).add(value); };
  const choice = (key, words, deps = [], folder = false) => { if (!assigned) return; const all = assigned[LOOPS] ??= new Map(); all.set(key, { words: new Set(words), deps: [...all.get(key)?.deps ?? [], ...deps], folder }); };
  const newGroup = () => { const group = { at: cmds.length, key: `?${here}:${groups++}`, arms: [], count: 0, all: false, loose: false, changed: false, names: false, word: null, hit: false, fall: false }; choice(group.key, [], inLoops()); return group; };
  const enter = (group, { or = false, never = false } = {}) => { group.end ??= cmds.length; const arm = String(group.count++); if (!never) group.arms.push(arm); parts.push({ group, arm, or, never, depth: blocks.length, from: cmds.length, vars: { ...vars } }); };
  const leave = () => {
    const { group, arm, or, never, exits, skips, from: at, vars: was } = parts.pop(); const tail = joinedAt === cmds.length;
    const names = Object.keys(was).filter((k) => k[0] !== '#' && (vars[k] !== was[k] || vars['#from']?.[k] !== was['#from']?.[k])); const moved = vars['#dir'] !== was['#dir'];
    const changed = !never && !exits && (moved || names.length > 0); group.changed ||= changed; group.names ||= changed && names.length > 0;
    const chosen = pin?.loops?.get(group.key); const runs = !never && (chosen === undefined || chosen === arm);
    if (!runs) { const cut = cmds.splice(at); for (const c of cut) assigned?.[SITES]?.delete(c.site); pin?.left?.push({ cut, guard: or ? (group.chained ? [] : cmds.slice(at - 1, at)) : arm === '0' || (arm === '1' && group.all) ? cmds.slice(group.at, group.end) : [], then: !or && arm === '0' }); } else if (exits) apart(at);
    // In the reading that takes it, nothing after an arm that ends the shell (or the pass of a loop) runs: '#over' says from
    // where, until the subshell, the function or the loop around it ends.
    if (!runs) vars['#over'] = was['#over']; else if ((exits || skips) && chosen === arm) vars['#over'] ??= { at, loop: !exits };
    // An arm that only moves the folder may leave it where it was: writesOf() sees whether it does.
    if (runs && moved && !names.length && cmds.length > at) { (cmds[at].starts ??= []).push(group.key); (cmds.at(-1).ends ??= []).push(group.key); }
    if (!runs || exits) { for (const k of names) { vars[k] = was[k]; depends(k, was['#from']?.[k] ?? []); } vars['#dir'] = was['#dir']; depends('#dir', was['#from']?.['#dir'] ?? []); }
    if (changed) {
      for (const k of [...names, ...(moved ? ['#dir'] : [])]) depends(k, [...from(k), ...was['#from']?.[k] ?? [], group.key]);
      if (pin?.other && (!pin.unknown || group.open || pin.unknown.has(group.key))) { for (const k of names) vars[k] = pin.other; if (moved) cmds.push(['cd', pin.other]); }
    }
    // What follows a || runs because the command before it failed: a cd there moved nothing, and where it does not run, it did.
    if (or && chosen !== undefined && at) cmds[at - 1][(chosen === arm) !== (cmds[at - 1].negated === true) ? 'failed' : 'worked'] = true;
    if (!or) list = part = cmds.length;
    if (tail) joinedAt = cmds.length;
    lineStart = Math.min(lineStart, cmds.length);
    return runs;
  };
  const leaveTo = (depth) => { while (parts.length && parts.at(-1).depth >= depth) leave(); };
  const finish = (group) => choice(group.key, group.changed ? [...group.arms, ...(!group.loose && (group.all || (group.word !== null && group.hit)) ? [] : ['none'])] : [], [], !group.names);
  // Back to the variables a ( ) started with; one it set first stays, since its value is the only one known.
  const back = (was) => {
    const own = Object.entries(vars['#from'] ?? {}).filter(([k]) => !Object.hasOwn(was, k) && k !== '#dir');
    for (const k of Object.keys(was)) if (k[0] !== '#') vars[k] = was[k];
    vars['#over'] = was['#over']; vars['#dir'] = was['#dir']; vars['#from'] = { ...Object.fromEntries(own), ...was['#from'] };
  };
  // A word of the shell's own where a command starts: where the arms of an if and the body of a while begin and end.
  const shellWord = (w) => {
    const b = blocks.at(-1);
    if (!b) return;
    if (/^(elif|else|fi|done|esac)$/.test(w)) leaveTo(blocks.length);
    if (b.group && (b.kind === 'if' ? w === 'then' || w === 'else' : b.kind !== 'case' && w === 'do')) { if (w === 'else') b.group.all = true; enter(b.group); }
    if (!CLOSES.has(w)) return;
    if (b.group) finish(b.group);
    // A break or a continue ends here, and so may an exit in a loop over words that may be none.
    if (w === 'done' && vars['#over'] && (vars['#over'].loop || b.maybe)) vars['#over'] = b.over;
    // A loop that ran to its end leaves its last word; one a break may have ended leaves any.
    if (w === 'done' && b.loop && b.last !== undefined && !b.broke && vars[b.name] === b.value && from(b.name).join() === b.loop) { vars[b.name] = b.last; depends(b.name, b.reads); }
  };
  // The word a case compares, where the text gives it: the variable of a loop around it that only the loop sets.
  const caseWord = (raw) => {
    const text = vars['#text'];
    if (MAY_SET_ANY.test(text)) return null;
    const name = /^"?\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})"?$/.exec(raw)?.slice(1).find(Boolean);
    if (!name || new RegExp(`(^|[^\\w$-])${name}(\\[[^\\]]*\\])?[:+]?=`).test(text) || text.match(new RegExp(`\\bfor\\s+${name}\\b`, 'g'))?.length !== 1) return null;
    const word = vars[name] ?? '*';
    return from(name).length === 1 && inLoops().includes(from(name)[0]) && !/[*?[\\]/.test(word) && !word.includes(DYN) ? word : null;
  };
  const casePart = (raw) => {
    const group = blocks.at(-1)?.kind === 'case' ? blocks.at(-1).group : null;
    if (!group) return;
    let takes = true;
    if (group.word !== null) { takes = group.fall || (!group.hit && caseTakes(raw, group.word)); if (takes === null) { group.word = null; takes = true; } else if (takes) group.hit = true; }
    group.fall = false; if (/^\s*\(?\s*\*\s*$/.test(raw)) group.all = true;
    enter(group, { never: !takes });
  };
  // IFS unset is the shell's default, so an unquoted ${IFS} splits words (git${IFS}push).
  const value = (name) => { for (const k of from(name)) reads.add(k); if (withWrites && word === null && !unprefixed(cur).length) fromVar = true; return valueOf(name); };
  const valueOf = (name) => (pin && pin.name === name ? pin.value : vars[name] ?? (name === 'IFS' ? ' \t\n' : name === 'PWD' && !vars['#moved'] ? slashed(cwd) : undefined));
  const printed = (inner) => (vars.TMPDIR === undefined && !vars['#tmpdir'] && mktempPath(inner))
    || (!vars['#moved'] && !Object.keys(vars).some((k) => k.startsWith('GIT_')) && namedPath(inner)) || DYN;
  const push = () => {
    if (word === null) { quoted = false; return; }
    const w = word; const plain = !quoted; word = null; quoted = false; braces = 0;
    const m = /^([A-Za-z_]\w*)=([^]*)$/.exec(w);
    if (m && unreserved(cur).every((c) => ['export', 'declare', 'local', 'readonly', 'typeset'].includes(c) || c.startsWith('-'))) { record(m[1], m[2]); set = true; return; }
    const opens = withWrites && plain && unreserved(cur).every((x) => CLOSES.has(x));
    if (opens) shellWord(w);
    if (withWrites && w === 'esac' && plain && cases.length && cases.at(-1) !== '(' && unreserved(cur).every((x) => CLOSES.has(x))) cases.pop();
    if (opens && CLOSES.has(w)) { close(); closed++; } // at once: the next word may close the one around it (fi fi)
    cur.push(...braceExpand(w).filter((x) => x !== '' || !w.includes(BRACE_OPEN)));
    if (withWrites && w === 'in' && unreserved(cur)[0] === 'case' && unreserved(cur).length > 2) {
      const w0 = unreserved(cur)[1];
      leads(); cases.push(true); cur = []; patternAt = i;
      if (blocks.at(-1)?.group) Object.assign(blocks.at(-1).group, { word: caseWord(src.slice(headAt, i).trim().replace(/in$/, '').trim()), open: w0.includes(OPEN) });
    }
    if (withWrites && w === 'case' && unreserved(cur).length === 1) headAt = i;
  };
  // Text the shell runs as a command (a substitution, sh -c, eval, a here-string to a shell) is
  // read as commands of its own, with the variables known at that point.
  const inLoops = () => [...new Set([...vars['#loops'] ?? [], ...blocks.flatMap((b) => b.loop ?? []), ...parts.map((p) => p.group.key)])];
  // `inSub`: the text of a $( ) or <( ), where bash ends a here-document at `EOF)` too.
  // `given`: text the words of this command made (sh -c "rm $f"), which depends on what they did. Returns its name.
  const sub = (inner, own = true, inSub = false, given = false) => {
    if (vars['#word']) return null;
    const path = place(); const over = vars['#over'] && { at: -1, loop: false };
    if (own) edge(1);
    cmds.push(...shellCommands(inner, pin, assigned, depth + 1, { ...vars, '#sub': inSub ? '1' : undefined, '#loops': given ? [...new Set([...inLoops(), ...reads])] : inLoops(), '#path': path, '#over': over }, withWrites));
    if (own) edge(-1);
    return path;
  };
  // A substitution's own name is where it stands, so leaving a part out renames none after it (#640).
  const place = () => { const at = `${here}/${bodyAt ?? i}`; const n = subs.get(at) ?? 0; subs.set(at, n + 1); return `${at}.${n}`; };
  // Where a subshell starts (1) and ends (-1), as a command of no words: a cd inside it ends with it (#632).
  const edge = (n) => { if (withWrites) cmds.push(Object.assign([], { subshell: n })); };
  // The commands read since `from` ran in a shell of their own: a part of a pipeline, a list in the background (#638).
  const apart = (from) => { if (cmds.length > from) { cmds.splice(from, 0, Object.assign([], { subshell: 1 })); edge(-1); } };
  const open = (kind) => { const group = /^(if|while|until|case)$/.test(kind) ? newGroup() : null; blocks.push({ list, part, piped, kind, group, over: vars['#over'], guarded: after === '&&' || kind === 'for' || kind === 'select' }); list = part = cmds.length; piped = false; };
  const leads = () => { for (const w of cur) { if (OPENS.has(w)) open(w); if (!RESERVED.has(w) && w !== 'time' && w !== '-p') break; } };
  const close = () => { if (piped) apart(part); if (blocks.length) { const b = blocks.pop(); ({ list, part, piped } = b); if (b.vars) back(b.vars); if (b.kind === 'function') vars['#over'] = b.over; } };
  // The end of a command at an operator, or at a line's end, which ends nothing right after && || or |.
  const join = (op) => {
    end();
    // An assignment is a command that leaves none in cmds: the list goes on past it, or ends there.
    const only = set && joinedAt === cmds.length; set = false;
    if (op === '\n' && !only && joinedAt === cmds.length && /^(&&|\|\||\||\|&)$/.test(joined)) return;
    if (only && cmds.at(-1)?.joined === '&&') cmds.at(-1).joined = op;
    if (cmds.length) cmds.at(-1).joined ??= op;
    const pipe = op === '|' || op === '|&';
    if ((pipe || piped || op === '&') && parts.length) parts.at(-1).exits = false; // it ended a shell of its own
    if (pipe || piped) apart(part);
    let chained = false; // a || b || c: b may not have run where c does not
    if (!pipe) while (parts.at(-1)?.or && parts.at(-1).depth >= blocks.length) { chained = true; const { group } = parts.at(-1); if (!leave() && cmds.length) cmds.at(-1).joined = op; finish(group); }
    // What ended in a pipeline or in the background ended a shell of its own.
    if ((pipe || piped || op === '&') && vars['#over']?.at >= (op === '&' ? list : part)) vars['#over'] = undefined;
    if (op === '&') apart(list);
    if (cmds.length) cmds.at(-1).joined ??= op;
    piped = pipe; part = cmds.length;
    if (!pipe && op !== '&&' && op !== '||') list = cmds.length;
    joined = op; joinedAt = cmds.length; after = op;
    if (withWrites && op === '||') enter(Object.assign(newGroup(), { chained }), { or: true });
  };
  // The substitutions in text that is no command itself: arithmetic, ${x:-...}, a here-document's body (#632). In a
  // word ('word') and in an array's words ('list', where a comment may stand) a quoted one is none (#638).
  const embedded = (text, as = 'text') => {
    let inDouble = false;
    for (let k = 0; k < text.length; k++) {
      if (text[k] === '\\' || pid(text, k)) k++;
      else if (text[k] === '$' && text[k + 1] === '{') { const [inner, after] = balanced(text, k + 1, '{', '}', as === 'text' || inDouble); embedded(inner, as === 'text' || inDouble ? 'text' : 'word'); k = after - 1; }
      else if (as !== 'text' && text[k] === '"') inDouble = !inDouble;
      else if (as !== 'text' && !inDouble && text[k] === '$' && text[k + 1] === "'") { k += 2; while (k < text.length && text[k] !== "'") k += text[k] === '\\' ? 2 : 1; }
      else if (as !== 'text' && !inDouble && text[k] === "'") { const e = text.indexOf("'", k + 1); k = e < 0 ? text.length : e; }
      else if (as === 'list' && text[k] === '#' && !inDouble && /^$|[ \t\n]/.test(text[k - 1] ?? '')) { const e = text.indexOf('\n', k); k = e < 0 ? text.length : e; }
      else if (text[k] === '$' && text[k + 1] === '(') {
        const sum = arithmetic(text, k + 1);
        const [inner, after] = sum ?? balanced(text, k + 1, '(', ')');
        if (sum) embedded(inner); else sub(inner, true, true);
        k = after - 1;
      } else if (text[k] === '`') { const e = text.indexOf('`', k + 1); sub(text.slice(k + 1, e < 0 ? undefined : e)); k = e < 0 ? text.length : e; }
    }
  };
  // A word's text as the shell expands it, joined, for text that is run again.
  // The commands substituted in it are not its text: embedded() reads those.
  const expanded = (text) => shellCommands(text, pin, null, depth + 1, { ...vars, '#word': '1' }).flat().join(' ');
  const end = () => {
    push();
    const done = withWrites ? unreserved(cur) : cur;
    if (withWrites) { for (const w of cur) { if (!CLOSES.has(w)) break; if (closed) closed--; else close(); } leads(); }
    closed = 0; const not = withWrites && cur.slice(0, cur.length - done.length).filter((w) => w === '!').length % 2 === 1;
    cur = [];
    if (curWrites.length) { done.writes = curWrites; curWrites = []; }
    const loop = unreserved(done);
    if (loop[0] === 'for' && loop[2] === 'in') {
      const words = loop.slice(3); const uses = [...reads]; for (const v of words) record(loop[1], v);
      // One loop is its name and words, and the loops around it: a reading may ask for one word, and its body then has that.
      const around = inLoops(); const key = [...around, ...loop.slice(1)].join('\0');
      choice(key, words, [...around, ...uses]);
      if (blocks.length) Object.assign(blocks.at(-1), { loop: key, name: loop[1], last: words.at(-1), reads: uses, maybe: !words.length || words.some((v) => v.includes(DYN) || /[*?[]/.test(v)) });
      depends(loop[1], [key]);
      if (pin?.loops) vars[loop[1]] = pin.loops.get(key) ?? (pin.unknown && !pin.unknown.has(key) && !key.includes(OPEN) ? undefined : pin.other) ?? vars[loop[1]];
      if (blocks.length) blocks.at(-1).value = vars[loop[1]];
    }
    if (done.some((w) => MOVES.has(w)) || (loop[0] === 'function' && REDEFINES.has(loop[1])) || (loop.some((w) => SETS_NAMES.has(w)) && setsPwd(unprefixed(loop)))) vars['#moved'] = '1';
    if (withWrites && done.some((w) => program(w) === 'git')) done.vars = { ...vars };
    if (done.length || done.writes) { cmds.push(done); for (const h of heredocs) h.cmd ??= done; }
    if (withWrites) {
      const run = unprefixed(done); const prog = program(run[0] ?? '');
      if (not) done.negated = true;
      if (vars['#over']) done.over = true;
      if (assigned && !done.over && (done.writes || loop[0] === 'for' || (run.length && (fromVar || !WRITES_NOTHING.has(prog))))) {
        done.site = `${here}:${count}`; (assigned[SITES] ??= new Map()).set(done.site, [...inLoops(), ...reads, ...from('#dir')]);
      }
      count++;
      if (FOLDER_MOVES.has(prog)) movesFolder();
      if (done.includes('break') || done.includes('eval')) for (const b of blocks) b.broke = true;
      // A part that ends the shell leaves nothing to what follows it.
      if (loop[0] === 'function') defines = true;
      const sure = parts.length && after !== '&&' && !blocks.slice(parts.at(-1).depth).some((b) => b.vars || b.guarded || b.kind === 'function');
      if (sure && (prog === 'exit' || (prog === 'return' && blocks.some((b) => b.kind === 'function')))) parts.at(-1).exits = true;
      if (sure && /^(break|continue)$/.test(prog) && run.length === 1 && blocks.slice(0, parts.at(-1).depth).some((b) => /^(for|select|while|until)$/.test(b.kind))) parts.at(-1).skips = true;
    }
    const shellAt = done.findIndex((w, k) => SHELLS.has(program(w)) && /^-[A-Za-z]*c[A-Za-z]*$/.test(done[k + 1] ?? ''));
    if (shellAt >= 0 && done[shellAt + 2] !== undefined) { sub(done[shellAt + 2], true, false, true); done.script = cmds.at(-1); }
    const evalAt = done.indexOf('eval');
    if (evalAt >= 0) {
      const n = cmds.length; const path = sub(done.slice(evalAt + 1).join(' '), false, false, true);
      // A choice in its text is one of this shell's own.
      if (withWrites && cmds.slice(n).some((c) => FOLDER_MOVES.has(program(c[0] ?? '')))) movesFolder([...assigned?.[LOOPS] ?? []].filter(([k, { words }]) => words.size > 1 && (k.startsWith(`?${path}:`) || k.startsWith(`?${path}/`))).map(([k]) => k));
    }
    if (!vars['#word']) reads.clear();
    fromVar = false;
    if (done.length) after = '';
  };
  const movesFolder = (more = []) => { vars['#dir'] = (vars['#dir'] ?? 0) + 1; depends('#dir', [...from('#dir'), ...reads, ...more]); };
  const add = (s) => { word = (word ?? '') + s; };
  // A word any part of which is quoted is no word of the shell's own (esac).
  const addQuoted = (s) => { quoted = true; add(s); };
  // An unquoted expansion is split into words on IFS (the command's own, if it sets one).
  const addSplit = (v) => {
    const ifs = vars.IFS ?? ' \t\n';
    // `case $x in` with x empty still has its word.
    if (!v) { if (withWrites && word === null && cur.at(-1) === 'case' && unreserved(cur).length === 1) add(''); return; }
    const parts = ifs ? v.split(new RegExp(`[${ifs.replace(/[\]\\^-]/g, '\\$&')}]`)) : [v];
    parts.forEach((p, n) => { if (n) push(); if (p) add(p); });
  };
  // $... at src[i]: returns the index after it, having added its value to the word.
  const dollar = (i, quoted) => {
    const put = (v, split = false) => { const s = v ?? DYN; if (quoted && !split) add(s); else addSplit(s); };
    if (src[i] === '`') { const e = src.indexOf('`', i + 1); const inner = src.slice(i + 1, e < 0 ? undefined : e); sub(inner); add(printed(inner)); return e < 0 ? src.length : e + 1; }
    const c = src[i + 1];
    if (c === '(') {
      const sum = arithmetic(src, i + 1);
      if (sum) { embedded(sum[0]); add('0'); return sum[1]; }
      const [inner, after, closed] = balanced(src, i + 1, '(', ')');
      if (withWrites && !closed) throw new Error('a $( with no )');
      sub(inner, true, true); add(printed(inner)); return after;
    }
    if (c === '{') {
      const [inner, after, closed] = balanced(src, i + 1, '{', '}', quoted);
      if (withWrites && !closed) throw new Error('a ${ with no }');
      embedded(inner, quoted ? 'text' : 'word');
      const m = /^(!?)(#?)([A-Za-z_]\w*|[@*#?$!0-9-])(\[[^\]]*\])?([^]*)$/.exec(inner);
      if (!m) { add(DYN); return after; }
      const [, bang, hash, name, index, op] = m;
      if (hash && !op) { add('0'); return after; }
      let v = /^[@*0-9]$/.test(name) ? DYN : value(name);
      if (bang) v = v === undefined || v === DYN ? DYN : value(v);
      const whole = /^\[[@*]\]$/.test(index ?? '');
      if (index && !whole && v !== undefined && v !== DYN) { const n = Number(index.slice(1, -1)); v = Number.isInteger(n) ? v.split(/\s+/)[n] : DYN; }
      if (/^:?[-=]/.test(op)) { if (v === undefined || v === '') v = expanded(op.replace(/^:?[-=]/, '')); }
      else if (/^:?\+/.test(op)) v = v?.includes(OPEN) ? OPEN : v ? expanded(op.replace(/^:?\+/, '')) : '';
      else if (op && !/^:?\?/.test(op) && !/^(\^\^?|,,?|~~?)$/.test(op)) v = DYN;
      put(v, whole);
      return after;
    }
    const m = /^[A-Za-z_]\w*/.exec(src.slice(i + 1));
    if (m) { put(value(m[0])); return i + 1 + m[0].length; }
    if (c && /[@*0-9]/.test(c)) { add(DYN); return i + 2; }
    if (c && /[#?$!-]/.test(c)) { add('0'); return i + 2; }
    add('$'); return i + 1;
  };
  // The bodies of the here-documents opened on the line that ended before src[from]; returns where the
  // next line starts. A body a shell on that line reads is commands; any other is text, whose $(...)
  // and `...` still run unless the delimiter was quoted.
  const isShell = (cmd) => SHELLS.has(program(unprefixed(cmd)[0] ?? ''));
  const shellOnLine = () => cmds.slice(lineStart).some(isShell);
  // A here-string that could not be read matters where a shell on the line takes its commands from its input.
  const readsInput = (cmd) => {
    let [prog, ...a] = unprefixed(cmd);
    if (program(prog ?? '') === 'busybox') [prog, ...a] = a;
    if (!SHELLS.has(program(prog ?? ''))) return false;
    for (let k = 0; k < a.length; k++) {
      if (/^-[A-Za-z]*c/.test(a[k])) return false; // -C is another option
      if (/^-[A-Za-z]*s/.test(a[k])) return true;
      if (/^[-+][a-z]*[oO]$|^--(rcfile|init-file)$/.test(a[k])) k++;
      else if (!/^[-+]/.test(a[k])) return a[k].includes(DYN) || /^\/(dev|proc)\//.test(a[k]);
    }
    return true;
  };
  const unreadByShell = () => cmds.slice(lineStart).some(readsInput);
  const hereBodies = (from) => {
    let j = from;
    const toShell = shellOnLine();
    if (unread && unreadByShell()) throw unread;
    if (!/^\|/.test(joined)) unread = null; // after a | the shell that reads it may be on the next line
    for (const h of heredocs) {
      const { end: bodyEnd, next } = hereEnd(src, j, h, Boolean(vars['#sub']));
      const body = src.slice(j, bodyEnd); const n = cmds.length; bodyAt = j;
      j = next;
      if (h.cmd && !cmds.includes(h.cmd)) continue; // in a part not run in this reading
      const own = toShell && h.cmd && SHELLS.has(program(unprefixed(h.cmd)[0] ?? ''));
      // The shell that opens it runs the substitutions in it, before the one that reads it moves to another folder.
      if (own && !h.quoted && unprefixed(h.cmd).length < h.cmd.length) embedded(body);
      const before = cmds.length - n;
      if (toShell) sub(body); else if (!h.quoted) embedded(body);
      if (cmds.length === n) continue;
      // What a shell reads runs in that shell's place on the line, in the folder env -C gave it (#638).
      const at = own ? cmds.indexOf(h.cmd) + 1 : n; const size = cmds.length - n;
      if (own) { const read = cmds.splice(n); cmds.splice(at - 1, 1, ...read.slice(0, before), h.cmd, ...read.slice(before)); h.cmd.script = read.at(-1); }
      // The lists and pipelines of the lines after it start past it.
      if (list >= at) list += size;
      if (part >= at) part += size;
      if (joinedAt >= at) joinedAt += size;
      for (const p of parts) if (p.from >= at) p.from += size;
    }
    heredocs = []; bodyAt = null;
    return j;
  };
  // Past a line's end, with the here-documents opened on that line.
  const nextLine = (from) => {
    const j = hereBodies(from);
    lineStart = cmds.length;
    return j;
  };
  let i = 0;
  // Bash splits words on a space and a tab; \r is a line's end written on Windows. Off, the reading is as it always was.
  const blank = withWrites ? /[ \t\r\n]/ : /\s/; const ends = withWrites ? /[ \t\r\n;&|<>()]/ : /[\s;&|<>()]/;
  while (i < src.length) {
    const c = src[i];
    // An unquoted ~ or ~/ that starts a word, or an assignment's value, is the home folder (#638).
    if (c === '~' && (withWrites || vars['#word']) && /^($|[\s/;&|<>()])/.test(src.slice(i + 1, i + 2)) && (word === null || /^[A-Za-z_]\w*=$/.test(word))) {
      add(vars.HOME ?? slashed(os.homedir())); i++; continue;
    }
    if (c === '\\') { if (src[i + 1] === '\n') i += 2; else if (src.startsWith('\r\n', i + 1)) i += 3; else { addQuoted(src[i + 1] ?? ''); i += 2; } continue; }
    if (c === "'") { const e = src.indexOf("'", i + 1); addQuoted(src.slice(i + 1, e < 0 ? undefined : e)); i = e < 0 ? src.length : e + 1; continue; }
    if (c === '$' && src[i + 1] === "'") {
      let k = i + 2; while (k < src.length && src[k] !== "'") k += src[k] === '\\' ? 2 : 1;
      addQuoted(ansiC(src.slice(i + 2, k))); i = k + 1; continue;
    }
    if (c === '"') {
      addQuoted(''); i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\' && '"\\$`\n'.includes(src[i + 1])) { if (src[i + 1] !== '\n') add(src[i + 1]); i += 2; continue; }
        if (src[i] === '$' || src[i] === '`') { i = dollar(i, true); continue; }
        add(src[i]); i++;
      }
      i++; continue;
    }
    if (c === '$' || c === '`') { i = dollar(i, false); continue; }
    if (withWrites && c === '#' && word === null) { const e = src.indexOf('\n', i); i = e < 0 ? src.length : e; continue; }
    if (withWrites && c === '(' && word === null && (!unreserved(cur).length || (cur.length === 1 && cur[0] === 'for'))) {
      const sum = arithmetic(src, i);
      if (sum) { end(); embedded(sum[0]); i = sum[1]; continue; }
    }
    if (withWrites && (c === '<' || c === '>') && unreserved(cur)[0] === '[[') { add(c); i++; continue; }
    if (c === '<' || c === '>' || (c === '&' && src[i + 1] === '>')) {
      if ((c === '<' || c === '>') && src[i + 1] === '(') {
        const [inner, after, closed] = balanced(src, i + 1, '(', ')');
        if (withWrites && !closed) throw new Error('a <( with no )');
        sub(inner, true, true); i = after; continue;
      }
      if (word !== null && !quoted && /^\d+$/.test(word)) word = null; else push();
      let k = i; while (k < src.length && /[<>&|]/.test(src[k])) k++;
      const op = src.slice(i, k);
      if (op.endsWith('&') && /[\d-]/.test(src[k] ?? '')) { i = k + 1; continue; }
      const dup = withWrites && op.endsWith('&') && /^[ \t]+(\d+|-)(?=$|[\s;&|<>()`])/.exec(src.slice(k, k + 40));
      if (dup) { i = k + dup[0].length; continue; }
      const strip = withWrites && op === '<<' && src[k] === '-';
      if (strip) k++;
      while (k < src.length && /[ \t]/.test(src[k])) k++;
      // The target: one word, quotes kept together. A here-string may be a script for a shell.
      const from = k;
      while (k < src.length && !ends.test(src[k])) {
        if (pid(src, k)) k += 2;
        else if (withWrites && src[k] === '"') k = doubleEnd(src, k);
        else if (withWrites && src[k] === '$' && (src[k + 1] === '(' || src[k + 1] === '{')) k = balanced(src, k + 1, src[k + 1], src[k + 1] === '(' ? ')' : '}')[1];
        else if (withWrites && src[k] === '`') { const e = src.indexOf('`', k + 1); k = e < 0 ? src.length : e + 1; }
        else if (src[k] === "'" || src[k] === '"') { const e = src.indexOf(src[k], k + 1); k = e < 0 ? src.length : e + 1; } else k++;
      }
      if ((withWrites || op === '<<<') && op !== '<<') embedded(src.slice(from, k), 'word');
      if (op === '<<<') {
        const n = cmds.length;
        // Text to any program but a shell: there it need not read as commands. The line's end says which it is.
        try { sub(expanded(src.slice(from, k)), true, false, true); } catch (e) { unread = e; cmds.length = n; }
      }
      if (withWrites && op.includes('>')) curWrites.push(expanded(src.slice(from, k)));
      if (withWrites && op === '<<') {
        const raw = src.slice(from, k);
        heredocs.push({ delim: raw.replace(/['"\\]/g, ''), quoted: /['"\\]/.test(raw), strip });
      }
      i = k; continue;
    }
    // An array assignment, a=(git push): its words are its value, as "${a[@]}" gives them back.
    if (c === '(' && word !== null && /^[A-Za-z_]\w*\+?=$/.test(word) && cur.every((w) => ['export', 'declare', 'local', 'readonly', 'typeset'].includes(w) || w.startsWith('-'))) {
      const [inner, after, closed] = balanced(src, i, '(', ')');
      if (withWrites && !closed) throw new Error('an array with no )');
      embedded(inner, 'list');
      record(word.replace(/\+?=$/, ''), expanded(inner));
      word = null; quoted = false; i = after; continue;
    }
    if (withWrites && cases.at(-1) && /[()|\n]/.test(c)) {
      // A pattern of a case is no command, and its brackets are no subshell's (#638).
      const open = cases.length; push();
      if (cases.length < open) continue; // it was esac: what ends its command is read as after any other
      if (c === '(') cases[cases.length - 1] = '(';
      if (c === ')') { cur = []; cases[cases.length - 1] = false; list = part = cmds.length; casePart(src.slice(patternAt, i)); }
      if (c === '\n') { i = nextLine(i + 1); } else i++;
      continue;
    }
    if (c === '\n' && withWrites) {
      push();
      if (unreserved(cur)[0] === 'case' && unreserved(cur).length === 2 && !heredocs.length) { i++; continue; } // `in` may stand on the next line
      join('\n'); i = nextLine(i + 1); continue; }
    if (withWrites && /[;&|]/.test(c)) {
      const [op] = /^(;;&|;;|;&|&&|\|\||\|&|.)/.exec(src.slice(i, i + 3));
      join(op); i += op.length;
      if (cases.length && op.length > 1 && op[0] === ';') {
        cases[cases.length - 1] = true; patternAt = i;
        const group = blocks.at(-1)?.group; const ran = parts.length > 0 && !parts.at(-1).never;
        leaveTo(blocks.length);
        // ;& runs the next arm as well and ;;& goes on comparing: more than one arm may run.
        // The arms from here are a choice of their own then, beside the ones before.
        if (group && op !== ';;') {
          group.loose = true; finish(group);
          blocks.at(-1).group = Object.assign(newGroup(), { loose: true, open: group.open, word: group.word, hit: op === ';&' && group.hit, fall: ran && op === ';&' });
        }
      }
      continue;
    }
    if (c === '(' && /^\([ \t]*\)/.test(src.slice(i, i + 9))) { const [name, ...more] = unreserved(word === null ? cur : [...cur, word]); if (!more.length && REDEFINES.has(name)) vars['#moved'] = '1'; defines = !more.length; }
    if (withWrites && c === '(') { end(); edge(1); open('('); blocks.at(-1).vars = { ...vars }; i++; continue; }
    if (withWrites && c === ')') { end(); leaveTo(blocks.length); close(); edge(-1); i++; continue; }
    if (c === '\n' || c === ';' || c === '&' || c === '|' || c === '(' || c === ')') { end(); i++; continue; }
    if (blank.test(c)) { push(); i++; continue; }
    // As a command's argument a brace is a word like any other.
    const lead = !withWrites || (/[{}]/.test(c) && braceLeads(c, cur));
    if (withWrites && !lead && word === null && (c === '{' || c === '}') && ends.test(src[i + 1] ?? ' ')) { add(c); i++; continue; }
    if ((c === '{' || c === '}') && word === null && (withWrites && c === '}' ? /[\s;&|()<>]/ : /[\s;]/).test(src[i + 1] ?? ' ')) { end(); if (withWrites) { if (c === '{') open(defines ? 'function' : '{'); else close(); } defines = false; i++; continue; }
    if (c === '{') { braces++; add(BRACE_OPEN); i++; continue; }
    if (c === ',' && braces > 0) { add(BRACE_COMMA); i++; continue; }
    if (c === '}' && braces > 0) { braces--; add(BRACE_CLOSE); i++; continue; }
    add(c); i++;
  }
  if (withWrites) join(''); else end();
  if (unread && unreadByShell()) throw unread;
  // Patterns to the end of the text: a case never closed, or a quoted word taken for one. What came after `in` is unread.
  if (cases.length) throw new Error('a case with no esac');
  return cmds;
}
// Every reading worth checking: the command as it runs once, then once per value each assigned
// variable takes, so a loop that reassigns it later in the text is read with that value too.
function readings(command) {
  const assigned = {};
  const first = shellCommands(command, null, assigned);
  const pins = Object.entries(assigned).flatMap(([name, values]) => [...values].map((v) => ({ name, value: v })));
  if (pins.length > 64) throw new Error(`more than 64 assigned values (${pins.length})`);
  return [first, ...pins.map((p) => shellCommands(command, p))].map((cmds) => cmds.flatMap((c) => [...c, SEP]));
}

// #209, #210: what a Bash command writes, before it runs. The targets of its redirections, and of the
// commands that create, change or delete the files they name (rm, mv, cp, ln, install, touch, mkdir,
// truncate, shred, tee, sed -i, perl -i, dd of=, git rm, mv, restore and checkout of paths, and the files
// git archive, format-patch, worktree add and an --output write, #352), resolved
// against the folder a cd or git -C before them moved to. `unknown` is a target only the run can tell
// (a variable, a substitution, a cd into one, xargs or find feeding a writer); `tree` a git command that
// changes the working tree or the history as a whole. Not a shell: what an interpreter writes (node -e,
// python -c, a package script) is not seen, and the lane check at Stop is still the line for the lanes.
// Programs that only run another, and what each takes before it: `short`, the letters whose value is the rest of
// their word or the next word; `long`, the long options with a value, attached with = or the next word, by any prefix
// getopt_long takes; `operands`, the words of its own that come before the command (timeout's duration, taskset's
// mask or list, chrt's priority). `chdir` is the letter of the option that names the folder the command runs in, and the
// shortest prefix of --chdir it is known by (#638). Any other option is a flag.
const PREFIX_PROGRAMS = {
  sudo: { chdir: ['D', 5], short: 'ugCDhpRrTtU', long: ['--user', '--group', '--close-from', '--chdir', '--host', '--prompt', '--chroot', '--role', '--type', '--command-timeout', '--other-user'] },
  doas: { short: 'uC' },
  env: { chdir: ['C', 3], short: 'uC', long: ['--unset', '--chdir'] },
  command: {}, builtin: {}, nohup: {}, setsid: {},
  exec: { short: 'a' },
  nice: { short: 'n', long: ['--adjustment'] },
  time: { short: 'fo', long: ['--format', '--output'] },
  timeout: { short: 'ks', long: ['--kill-after', '--signal'], operands: 1 },
  stdbuf: { short: 'ioe', long: ['--input', '--output', '--error'] },
  ionice: { short: 'cnpPu', long: ['--class', '--classdata', '--pid', '--pgid', '--uid'] },
  taskset: { operands: 1 },
  chrt: { short: 'TPD', long: ['--sched-runtime', '--sched-period', '--sched-deadline'], operands: 1 },
};
const EVERY_ARG = new Set(['rm', 'rmdir', 'unlink', 'touch', 'mkdir', 'truncate', 'shred', 'tee']);
const TO_DEST = new Set(['cp', 'ln', 'install', 'mv']);
const VALUE_OPTIONS = { touch: ['-d', '-t', '-r', '--date', '--time', '--reference'], mkdir: ['-m', '--mode'],
  truncate: ['-s', '-r', '--size', '--reference'], shred: ['-n', '-s', '--iterations', '--size', '--random-source'] };
// cp, mv, install and ln: the options that take a value besides -t and --target-directory. A long one is [name, the
// shortest prefix read as it]. A prefix two options share fails in the tool, so any length reads right, except that
// `--strip` whole is install's flag and only `--strip-p` and longer its valued option.
const TO_DEST_OPTIONS = {
  cp: { short: 'S', long: [['--suffix', 3], ['--sparse', 3], ['--no-preserve', 3]] },
  mv: { short: 'S', long: [['--suffix', 3]] },
  ln: { short: 'S', long: [['--suffix', 3]] },
  install: { short: 'mogS', long: [['--suffix', 3], ['--mode', 3], ['--owner', 3], ['--group', 3], ['--strip-program', 9]] },
};
// The git commands that write nothing, in every form or in the forms gitReadsOnly names; any other (an alias, a git
// command added since) is a write only the run can tell, so a read-only role is refused it (#632).
const GIT_READS = new Set(['annotate', 'archive', 'blame', 'cat-file', 'check-attr', 'check-ignore', 'check-mailmap', 'check-ref-format', 'cherry',
  'count-objects', 'describe', 'diff', 'diff-files', 'diff-index', 'diff-tree', 'for-each-ref', 'format-patch', 'fsck', 'get-tar-commit-id', 'grep', 'help',
  'log', 'ls-files', 'ls-remote', 'ls-tree', 'merge-base', 'merge-tree', 'name-rev', 'patch-id', 'range-diff', 'request-pull', 'rev-list', 'rev-parse',
  'shortlog', 'show', 'show-branch', 'show-index', 'show-ref', 'status', 'stripspace', 'var', 'verify-commit', 'verify-pack', 'verify-tag', 'version', 'whatchanged']);
const GIT_CONFIG_VALUED = ['-f', '--file', '--blob', '--type', '--default', '--comment', '--value', '--url'];
const GIT_CONFIG_WORDS = ['get', 'list', 'set', 'unset', 'rename-section', 'remove-section', 'edit'];
// The file `git config -f` names, read as git reads it: options end at the first name, a subcommand aside, and the
// value of another option (--comment -f) is not one. `file` is undefined without one; `end` is where the names start; `opts` are the options, without their values.
function configOptions(a) {
  let file; let k = 0; const opts = [];
  for (; k < a.length; k++) {
    const w = a[k];
    if (w === '--') { k++; break; }
    if (!w.startsWith('-')) { if (k === 0 && GIT_CONFIG_WORDS.includes(w)) continue; break; }
    opts.push(w);
    if (longIs(w, '--no-file', 6)) file = undefined;
    else if (longIs(w, '--file', 5)) file = w.includes('=') ? w.slice(w.indexOf('=') + 1) : a[++k];
    else if (w.startsWith('--')) { if (!w.includes('=') && GIT_CONFIG_VALUED.some((v) => v.startsWith('--') && longIs(w, v, 3))) k++; }
    else if (w.includes('f')) file = w.slice(w.indexOf('f') + 1) || a[++k];
  }
  return { file, opts, end: k };
}
const GIT_TREE = new Set(['add', 'am', 'apply', 'branch', 'checkout', 'cherry-pick', 'clean', 'clone', 'commit', 'commit-tree', 'fetch',
  'filter-branch', 'gc', 'init', 'merge', 'notes', 'prune', 'pull', 'push', 'rebase', 'replace', 'reset', 'revert', 'stash', 'submodule',
  'switch', 'symbolic-ref', 'tag', 'update-index', 'update-ref', 'worktree',
  'bisect', 'bundle', 'checkout-index', 'config', 'hash-object', 'interpret-trailers', 'read-tree', 'lfs', 'reflog', 'remote', 'repack', 'sparse-checkout']);
// The forms of those that only read.
function gitReadsOnly(sub, a) {
  const pos = a.filter((w) => !w.startsWith('-'));
  if (sub === 'branch') return !a.some((w) => /^-[dDmMcCfu]$|^--(delete|move|copy|force|set-upstream-to|unset-upstream|edit-description|track)/.test(w))
    && (!pos.length || a.some((w) => /^(-l|--list|-a|--all|-r|--remotes|--contains|--no-contains|--merged|--no-merged|--points-at)$/.test(w)));
  if (sub === 'tag') return !a.some((w) => /^-[dafsmuF]$|^--(delete|annotate|force|sign|message|file)/.test(w))
    && (!pos.length || a.some((w) => /^(-l|--list|--contains|--no-contains|--merged|--no-merged|--points-at)$/.test(w)));
  if (sub === 'config') {
    if (a.some((w) => w === '-e' || ['--add', '--replace-all', '--unset', '--unset-all', '--rename-section', '--remove-section', '--edit'].some((name) => longIs(w, name, 3)))) return false;
    // Git's options end at the first name: in `git config a.b -f` the -f is the value it sets.
    const { opts, end } = configOptions(a); const words = [...(GIT_CONFIG_WORDS.includes(a[0]) ? [a[0]] : []), ...a.slice(end)];
    if (['set', 'unset', 'rename-section', 'remove-section', 'edit'].includes(words[0])) return false;
    return words.length < 2 || ['get', 'list'].includes(words[0]) || opts.some((w) => w === '-l' || w === '--list' || /^--get(-|$)/.test(w));
  }
  if (sub === 'remote') return !pos.length || ['show', 'get-url'].includes(pos[0]);
  if (sub === 'reflog') return !['expire', 'delete', 'drop', 'write'].includes(a[0]);
  if (sub === 'lfs') return !a.length || ['ls-files', 'status', 'env', 'version'].includes(a[0]);
  if (sub === 'bisect') return ['log', 'view', 'visualize', 'terms'].includes(a[0]);
  if (sub === 'sparse-checkout') return ['list', 'check-rules'].includes(a[0]);
  if (sub === 'bundle') return ['verify', 'list-heads'].includes(a[0]);
  if (sub === 'hash-object') return !a.some((w) => /^-[a-z]*w/.test(w));
  if (sub === 'interpret-trailers') return !a.some((w) => longIs(w, '--in-place'));
  if (sub === 'symbolic-ref') return pos.length < 2 && !a.some((w) => w === '-d' || longIs(w, '--delete', 3) || w === '-m');
  if (sub === 'stash') return ['list', 'show'].includes(a[0]);
  if (sub === 'apply') return a.some((w) => /^--(check|stat|numstat|summary)$/.test(w)) && !a.includes('--apply');
  if (sub === 'worktree') return a[0] === 'list';
  if (sub === 'submodule') return !a.length || ['status', 'summary'].includes(a[0]);
  if (sub === 'notes') return !a.length || ['list', 'show'].includes(a[0]);
  return false;
}
// The operands of a command. `valueOptions` are its options that take the next word as their value: a short one
// alone or last in a group (`-pm 755`; what follows it inside the group is its value instead, `-m755`), a long one
// by any prefix getopt_long takes unless its value is attached (`--size 0`, `--si 0`, not `--size=0`). A prefix
// two options share fails in the tool and writes nothing, so reading it as the valued one only drops a word.
function positionals(a, valueOptions = []) {
  const shorts = valueOptions.filter((v) => !v.startsWith('--')).map((v) => v[1]);
  const longs = valueOptions.filter((v) => v.startsWith('--'));
  const pos = []; let options = true;
  for (let k = 0; k < a.length; k++) {
    const w = a[k];
    if (options && w === '--') { options = false; continue; }
    if (!options || !w.startsWith('-') || w === '-') { pos.push(w); continue; }
    if (w.startsWith('--')) { if (!w.includes('=') && longs.some((v) => longIs(w, v, 3))) k++; continue; }
    if ([...w.slice(1)].findIndex((c) => shorts.includes(c)) === w.length - 2) k++;
  }
  return pos;
}
// The operands of cp, mv, install or ln, and the folder -t or --target-directory names (null without one), with
// every option read as the tool reads it: -t alone, last in a group (`-Dt dir`) or with the folder attached, the
// long name by any prefix with its value attached or as the next word (`--target dir`, `--t=dir`), and the other
// valued options the same way, so that neither a folder nor a suffix is taken for a file to copy.
function destOperands(prog, a) {
  const { short, long } = TO_DEST_OPTIONS[prog];
  const pos = []; let into = null;
  for (let k = 0; k < a.length; k++) {
    const w = a[k];
    if (w === '--') { pos.push(...a.slice(k + 1)); break; }
    if (!w.startsWith('-') || w === '-') { pos.push(w); continue; }
    if (w.startsWith('--')) {
      const target = longIs(w, '--target-directory', 3);
      if (!target && !long.some(([name, min]) => longIs(w, name, min))) continue;
      const value = w.includes('=') ? w.slice(w.indexOf('=') + 1) : a[++k];
      if (target) into = value ?? null;
      continue;
    }
    const c = [...w].findIndex((ch, n) => n > 0 && (ch === 't' || short.includes(ch)));
    if (c < 0) continue;
    const value = c < w.length - 1 ? w.slice(c + 1) : a[++k];
    if (w[c] === 't') into = value ?? null;
  }
  return { into, pos };
}
// The words after sudo, env NAME=value, nohup and the other programs that only run the next one.
// The folders they change to on the way go to `moves`, in order, and what env sets to `set` (#638).
function unprefixed(words, moves = [], set = {}) {
  let w = words; let k = 0;
  const assigns = (x) => { const m = /^([A-Za-z_]\w*)=([^]*)$/.exec(x); if (m) set[m[1]] = m[2]; return Boolean(m); };
  for (;;) {
    const p = k < w.length ? program(w[k]) : '';
    if (!Object.hasOwn(PREFIX_PROGRAMS, p)) break;
    const { short = '', long = [], operands = 0, chdir = null } = PREFIX_PROGRAMS[p];
    k++;
    while (k < w.length) {
      const x = w[k];
      if (p === 'env' && assigns(x)) { k++; continue; }
      if (x === '--') { k++; while (p === 'env' && assigns(w[k] ?? '')) k++; break; }
      if (!x.startsWith('-')) break;
      // env -S splits its string into more of its own words: assignments, then the command.
      const split = p === 'env' && (x === '-S' ? w[k + 1] ?? '' : x.startsWith('-S') ? x.slice(2) : longIs(x, '--split-string', 3) ? (x.includes('=') ? x.slice(x.indexOf('=') + 1) : w[k + 1] ?? '') : null);
      if (typeof split === 'string') {
        const taken = x === '-S' || (x.startsWith('--') && !x.includes('=')) ? 2 : 1;
        w = [...w.slice(0, k), ...split.trim().split(/\s+/).filter(Boolean), ...w.slice(k + taken)];
        continue;
      }
      if (chdir && longIs(x, '--chdir', chdir[1])) moves.push(x.includes('=') ? x.slice(x.indexOf('=') + 1) : w[k + 1] ?? '');
      if (x.startsWith('--')) { k += !x.includes('=') && long.some((name) => longIs(x, name, 3)) ? 2 : 1; continue; }
      const c = [...x].findIndex((ch, n) => n > 0 && short.includes(ch));
      if (chdir && x[c] === chdir[0]) moves.push(c === x.length - 1 ? w[k + 1] ?? '' : x.slice(c + 1));
      k += c === x.length - 1 ? 2 : 1;
    }
    k += operands;
  }
  return w.slice(k);
}
// sed -i and perl -i: the files they rewrite. The first operand is the script unless -e or -f gave one.
function inPlaceFiles(prog, a) {
  let inPlace = false; let script = false; const pos = []; let options = true;
  for (let k = 0; k < a.length; k++) {
    const w = a[k];
    if (options && w === '--') { options = false; continue; }
    if (options && w.startsWith('--')) {
      // sed's long options by any prefix getopt_long takes (`--in-pl`, `--expr=s/a/b/`); perl has none of these.
      if (prog !== 'sed') continue;
      if (longIs(w, '--in-place', 3)) inPlace = true;
      else if (longIs(w, '--expression', 3) || longIs(w, '--file', 4)) { script = true; if (!w.includes('=')) k++; }
      else if (longIs(w, '--line-length', 3) && !w.includes('=')) k++;
      continue;
    }
    if (options && w.startsWith('-') && w.length > 1) {
      for (let c = 1; c < w.length; c++) {
        if (w[c] === 'i') { inPlace = true; break; }
        if ((prog === 'sed' ? 'ef' : 'eE').includes(w[c])) { script = true; if (c === w.length - 1) k++; break; }
        if (prog === 'sed' && w[c] === 'l') { if (c === w.length - 1) k++; break; }
        // perl's -0 and -l take digits attached and the group goes on after them (`-0pi`, `-0777pi`, `-lpi`); the
        // rest of the word after the others is their own value.
        if (prog === 'perl' && w[c] === '0' && /x/i.test(w[c + 1] ?? '')) { c++; while (/[0-9a-f]/i.test(w[c + 1] ?? '')) c++; continue; }
        if (prog === 'perl' && (w[c] === '0' || w[c] === 'l')) { while (/[0-7]/.test(w[c + 1] ?? '')) c++; continue; }
        if (prog === 'perl' && 'IMmxCdDFV'.includes(w[c])) break;
      }
      continue;
    }
    pos.push(w);
  }
  return inPlace ? (script ? pos : pos.slice(1)) : [];
}
// #352: the command xargs runs, after its options; one that takes a value (-n 1, -I {}, --max-args 1) takes
// the next word with it unless the value is attached (-n1). No command means echo, which writes nothing.
const XARGS_VALUED = 'adEILnPsJRS';
// Long options by any prefix, as getopt_long reads them (`--max-a 1`); an ambiguous one fails and runs nothing.
const XARGS_LONG_VALUED = ['--arg-file', '--delimiter', '--max-args', '--max-procs', '--max-chars', '--process-slot-var'];
function xargsCommand(a) {
  for (let k = 0; k < a.length; k++) {
    const w = a[k];
    if (w === '--') return a.slice(k + 1);
    if (!w.startsWith('-') || w === '-') return a.slice(k);
    if (w.startsWith('--')) { if (!w.includes('=') && XARGS_LONG_VALUED.some((n) => n.startsWith(w))) k++; continue; }
    for (let c = 1; c < w.length; c++) {
      // -e, -i and -l take an optional value, only attached: the rest of the word is theirs.
      if ('eil'.includes(w[c])) break;
      if (XARGS_VALUED.includes(w[c])) { if (c === w.length - 1) k++; break; }
    }
  }
  return [];
}
// #352: a runner under xargs or -exec is read for what it runs in turn; a shell's script, run once per
// input with the input as its arguments, is not read, so it counts as a write the run alone can tell.
const writesUnseen = (words) => {
  const w = unprefixed(words); const p = program(w[0] ?? '');
  if (p === 'xargs') return writesUnseen(xargsCommand(w.slice(1)));
  if (p === 'find') {
    const a = w.slice(1);
    return a.some((x) => /^-(delete|fprint0?|fprintf|fls)$/.test(x)) || a.some((x, k) => /^-(exec|execdir|ok|okdir)$/.test(x) && writesUnseen(a.slice(k + 1)));
  }
  if (SHELLS.has(p)) return true;
  const { words: run, script } = unrunner(w);
  if (script || (run.length && toolWrites(program(run[0]), run.slice(1)))) return true;
  return EVERY_ARG.has(p) || TO_DEST.has(p) || p === 'git' || (p === 'dd' && w.some((x) => x.startsWith('of=')))
    || ((p === 'sed' || p === 'perl') && w.some((x) => /^-[a-zA-Z0-9]*i/.test(x) || longIs(x, '--in-place', 3)));
};
// #378: the package runners that only run a tool's binary: npx, pnpx and bunx, and the exec and dlx of npm, pnpm and
// yarn. The words of the tool they run, after their own options (-p and --package take a value). A script they run
// (`npx -c '...'`, `--call`) is not read, so it comes back as `script`: a write only the run can tell.
function unrunner(words) {
  let w = words; const p = program(w[0] ?? '');
  if (['npm', 'pnpm', 'yarn'].includes(p) && ['exec', 'dlx', 'x'].includes(w[1])) w = w.slice(2);
  else if (['npx', 'pnpx', 'bunx'].includes(p)) w = w.slice(1);
  else return { words };
  // Only options known to change nothing about what runs are skipped; any other (`--call` by any prefix, pnpm's
  // `--shell-mode`, one not known here) may hand the runner a script, so it fails closed.
  let k = 0;
  while (k < w.length && w[k].startsWith('-')) {
    if (w[k] === '--') { k++; break; }
    if (/^(-p|--package)$/.test(w[k])) { k += 2; continue; }
    if (/^(-y|--yes|--no|--no-install|-q|--quiet|-s|--silent|--ignore-existing|--bun|--package=.*)$/.test(w[k])) { k++; continue; }
    return { words: [], script: true };
  }
  return { words: w.slice(k) };
}
// A long option as getopt_long takes it: the whole name or any prefix of it of at least `min` characters, with its
// value attached or as the next word. An ambiguous prefix fails in the tool and writes nothing, so reading it as
// every option it could be only errs toward a deny.
const longIs = (w, name, min = 4) => { const m = /^(--[A-Za-z][\w-]*)(=|$)/.exec(w); return Boolean(m) && m[1].length >= min && name.startsWith(m[1]); };
// Whether the last of an option and its --no- form turns it on, as git reads them (#640).
const lastSays = (opts, on, off) => { const w = opts.findLast((o) => on(o) || off(o)); return w !== undefined && on(w); };
// The words before `--` that are options, without the values of the options in `valued` (short ones as written,
// long ones by name, abbreviations included): a check flag that is another option's value (`--exclude -n`) is not
// one. `stop` is an option after which every word is an operand (unzip's -x).
function optionWords(a, { valued = [], stop = null } = {}) {
  const out = [];
  for (let k = 0; k < a.length; k++) {
    const w = a[k];
    if (w === '--' || (stop && w === stop)) break;
    if (!w.startsWith('-') || w === '-') continue;
    out.push(w);
    if (w.includes('=')) continue;
    if (valued.some((v) => (v.startsWith('--') ? longIs(w, v) : w === v || new RegExp(`^-[A-Za-z]*${v.slice(1)}$`).test(w)))) k++;
  }
  return out;
}
// #378: formatters and linters that write the files they are given when a flag says so (`write`), or unless a
// flag says they only check (`check`). What they write depends on their config and the files they find, so it is
// a write only the run can tell. Go and LLVM take a boolean flag with one dash or two, and `=true`.
const BOOL_ON = '(=(1|t|true))?$';
const FORMATTERS = {
  prettier: { write: /^(--write|-w)$/ }, eslint: { write: /^--fix$/ }, stylelint: { write: /^--fix(=|$)/ }, standard: { write: /^--fix$/ },
  xo: { write: /^--fix$/ }, tslint: { write: /^--fix$/ }, gofmt: { write: new RegExp(`^--?w${BOOL_ON}`, 'i') },
  goimports: { write: new RegExp(`^--?w${BOOL_ON}`, 'i') }, 'clang-format': { write: new RegExp(`^--?i${BOOL_ON}`, 'i') },
  autopep8: { write: /^(-i|--in-place)$/ }, black: { check: /^--(check|diff)$/ }, isort: { check: /^(--check-only|--check|-c|--diff)$/ },
  rustfmt: { check: /^--check$/ }, dprint: { sub: 'fmt', check: /^--(check|diff)$/ },
  ruff: { sub: 'format', check: /^--(check|diff)$/, fix: /^--(fix|fix-only)$/ }, cargo: { sub: 'fmt', check: /^--check$/ },
  terraform: { sub: 'fmt', check: /^-(check|diff)$/ }, biome: { write: /^--(write|apply|apply-unsafe|fix)$/ },
};
// #412: a package script handed a flag that makes the formatter or linter it runs rewrite files (`npm run lint -- --fix`,
// `pnpm lint --fix`). The script's tool is not on the line, so this is a write only the run can tell. `=false` turns it off.
const SCRIPT_RUNNERS = ['npm', 'pnpm', 'yarn', 'bun'];
const SCRIPT_WRITE = /^--(fix|fix-only|write|apply|apply-unsafe)(=(?!(0|f|false)$).*)?$/i;
const scriptWriteFlag = (prog, a) => (SCRIPT_RUNNERS.includes(prog) ? a.find((w) => SCRIPT_WRITE.test(w)) ?? null : null);
function formatterWrites(prog, a) {
  const f = FORMATTERS[prog];
  if (!f || a.some((w) => /^(--version|--help|-h|-V)$/.test(w))) return false;
  if (f.fix && a.some((w) => f.fix.test(w))) return true;
  if (f.sub) return a[0] === f.sub && !a.some((w) => f.check.test(w));
  if (f.write) return a.some((w) => f.write.test(w));
  return !a.some((w) => f.check.test(w));
}
// Whether a short-option group (`-avn`) holds one of `letters` before a letter of `valued`, whose value is the rest
// of the word (`-aen` is -a and -e with the value n).
function groupHas(w, letters, valued) {
  if (!/^-[^-]/.test(w)) return false;
  for (const c of w.slice(1)) { if (valued.includes(c)) return false; if (letters.includes(c)) return true; }
  return false;
}
// #378: whether tar extracts: its mode letters old style (`xzf`) or as options (`-x`, `--extract`, `--get`, by any
// prefix getopt_long takes). A word that only looks like one errs toward a deny.
const tarExtracts = (a) => (a[0] && !a[0].startsWith('-') ? /x/.test(a[0]) : false)
  || a.some((w) => /^-[A-Za-z]*x/.test(w) || longIs(w, '--extract', 5) || longIs(w, '--get', 4));
const RSYNC_VALUED = ['-e', '-f', '-B', '-T', '-M', '--exclude', '--include', '--filter', '--rsh', '--exclude-from', '--include-from',
  '--files-from', '--log-file', '--log-file-format', '--temp-dir', '--partial-dir', '--backup-dir', '--compare-dest', '--copy-dest',
  '--link-dest', '--suffix', '--chmod', '--chown', '--usermap', '--groupmap', '--password-file', '--out-format', '--max-size',
  '--min-size', '--timeout', '--contimeout', '--port', '--sockopts', '--bwlimit', '--modify-window', '--iconv', '--rsync-path',
  '--info', '--debug', '--skip-compress', '--block-size', '--max-delete', '--checksum-choice', '--compress-choice',
  '--compress-level', '--outbuf', '--stop-after', '--stop-at', '--write-batch', '--only-write-batch', '--read-batch', '--protocol',
  '--remote-option'];
const PATCH_VALUED = ['-p', '-i', '-o', '-d', '-B', '-D', '-F', '-r', '-V', '-z', '-Y', '-g', '--strip', '--input', '--output',
  '--directory', '--prefix', '--ifdef', '--fuzz', '--reject-file', '--version-control', '--suffix', '--basename-prefix', '--get',
  '--quoting-style', '--reject-format', '--read-only'];
// #396: the folder an extract or a sync writes into, read only where the line leaves no doubt: every option is one
// these lists know (no abbreviations), the folder is named once by a word of its own, and no member list or option can
// put a file elsewhere (a member named before -C, -P, --to-command, a snapshot or log file, --remove-source-files).
// `null` for anything else, which stays a write only the run can tell.
const TAR_SAFE_LETTERS = 'xzjJZvpokm';
const TAR_SAFE_LONG = ['--extract', '--get', '--gzip', '--gunzip', '--ungzip', '--bzip2', '--xz', '--zstd', '--verbose',
  '--keep-old-files', '--skip-old-files', '--no-same-owner', '--no-same-permissions', '--touch'];
function tarDest(a) {
  let dest = null; let k = 0;
  const take = (v) => { if (dest !== null || v === undefined || v.startsWith('-')) return false; dest = v; return true; };
  // The old-style bundle (`xzf a.tgz`): its f takes the next word; a C there is read by position, so it fails closed.
  if (a[0] && !a[0].startsWith('-')) {
    k = 1;
    for (const c of a[0]) {
      if (c === 'f') { if (a[k++] === undefined) return null; } else if (!TAR_SAFE_LETTERS.includes(c)) return null;
    }
  }
  for (; k < a.length; k++) {
    const w = a[k];
    if (w === '-C' || w === '--directory') { if (!take(a[++k])) return null; continue; }
    if (w.startsWith('--directory=')) { if (!take(w.slice(12))) return null; continue; }
    if (w === '--file' || w === '--strip-components') { k++; continue; }
    if (w.startsWith('--file=') || w.startsWith('--strip-components=')) continue;
    if (w.startsWith('--')) { if (TAR_SAFE_LONG.includes(w)) continue; return null; }
    if (w.startsWith('-') && w.length > 1) {
      // A group of safe letters; an f takes the rest of the word, or the next word when it is last.
      const g = w.slice(1);
      const f = g.indexOf('f');
      if (![...(f < 0 ? g : g.slice(0, f))].every((c) => TAR_SAFE_LETTERS.includes(c))) return null;
      if (f === g.length - 1) k++;
      continue;
    }
    return null;
  }
  return dest;
}
function unzipDest(a) {
  let dest = null; const operands = [];
  for (let k = 0; k < a.length; k++) {
    const w = a[k];
    if (w === '-d') { if (dest !== null || a[k + 1] === undefined || a[k + 1].startsWith('-')) return null; dest = a[++k]; continue; }
    if (w.startsWith('-')) { if (/^-[oqnja]+$/.test(w)) continue; return null; }
    operands.push(w);
  }
  return operands.length === 1 ? dest : null;
}
const RSYNC_SAFE_LETTERS = 'arvlptgoDzhcuHqi';
const RSYNC_SAFE_LONG = ['--archive', '--recursive', '--verbose', '--quiet', '--links', '--perms', '--times', '--group', '--owner',
  '--devices', '--specials', '--compress', '--human-readable', '--checksum', '--update', '--delete', '--delete-before',
  '--delete-during', '--delete-after', '--progress', '--itemize-changes', '--stats', '--hard-links', '--existing',
  '--ignore-existing', '--size-only'];
function rsyncDest(a) {
  const operands = [];
  for (let k = 0; k < a.length; k++) {
    const w = a[k];
    if (w === '--exclude' || w === '--include') { k++; continue; }
    if (w.startsWith('--exclude=') || w.startsWith('--include=')) continue;
    if (w.startsWith('--')) { if (RSYNC_SAFE_LONG.includes(w)) continue; return null; }
    if (w.startsWith('-') && w.length > 1) { if ([...w.slice(1)].every((c) => RSYNC_SAFE_LETTERS.includes(c))) continue; return null; }
    operands.push(w);
  }
  const dest = operands.at(-1);
  // A remote destination (`host:path`, `host::module`) is not a file here; a Windows drive letter is.
  if (operands.length < 2 || (/^[^/\\]*:/.test(dest) && !/^[A-Za-z]:[/\\]/.test(dest))) return null;
  return dest;
}
// #396, the security review of #402: what can still move the files of an extract or a sync whose folder was read.
// Options a variable adds (GNU tar's TAR_OPTIONS, unzip's UNZIP and UNZIPOPT, here or in the hook's own environment;
// rsync's popt aliases in ~/.popt or /etc/popt), a link already under the folder (a symlink or a junction, walked up
// to FOLDER_WALK entries, more counts as one), and another command on the line that may make one (anything but
// FOLDER_COMPANIONS: `mkdir -p x && tar -xf a.tar -C x` passes, `ln -s ... x/sub && tar ...` does not).
const FOLDER_WALK = 5000;
const FOLDER_COMPANIONS = new Set(['mkdir', 'cd', 'pushd', 'popd', 'ls', 'echo', 'printf', 'true', 'pwd', 'test', '[', 'rm', 'rmdir', 'cat',
  'wc', 'head', 'tail', 'du', 'sleep']);
function linkUnder(root) {
  let st;
  try { st = fs.lstatSync(root); } catch { return false; }
  if (st.isSymbolicLink()) return true;
  if (!st.isDirectory()) return false;
  let budget = FOLDER_WALK;
  const stack = [root];
  while (stack.length) {
    let entries;
    try { entries = fs.readdirSync(stack.pop(), { withFileTypes: true }); } catch { return true; }
    for (const e of entries) {
      if (--budget < 0 || e.isSymbolicLink()) return true;
      if (e.isDirectory()) stack.push(path.join(e.parentPath ?? e.path, e.name));
    }
  }
  return false;
}
function folderDoubt(prog, folder, abs, { command, others, assigned, wrapped }) {
  // A wrapper (env, sudo, nice, timeout, a runner) may bring variables or options of its own. The names are the ones
  // the shell assigns once it has removed quotes (`env TAR_"OPTIONS=-P"`, `export UNZ"IP"=...`); the raw line is
  // matched as well, which only errs toward a deny.
  if (wrapped) return `what ${prog} writes when another program runs it`;
  const optionVar = /^(TAR_\w+|UNZIP|UNZIPOPT)$/i;
  if ((prog === 'tar' || prog === 'unzip') && (/\b(TAR_\w+|UNZIP|UNZIPOPT)\b/.test(command) || assigned.some((k) => optionVar.test(k))
    || Object.keys(process.env).some((k) => optionVar.test(k)))) {
    return `what ${prog} writes with the options a variable adds`;
  }
  if (prog === 'rsync' && [path.join(os.homedir(), '.popt'), '/etc/popt', '/etc/popt.d'].some((f) => fs.existsSync(f))) {
    return 'what rsync writes with the aliases popt adds';
  }
  if (others.some((p) => !FOLDER_COMPANIONS.has(p))) return `what ${prog} writes into ${folder} after the rest of the line`;
  if (abs !== null && linkUnder(abs)) return `what ${prog} writes through a link under ${folder}`;
  return null;
}
// #378: what curl, wget, sort, awk -i inplace, patch, tar, unzip and rsync write: `targets` they name, and `unknown`
// when only the run can tell (a file named by its URL, an archive's contents, a patch's files, a sync's destination).
function toolWrites(prog, a) {
  const out = { targets: [], unknown: null };
  // The value of an option, attached (`-ofile`, `--output=file`) or as the next word, with short options grouped
  // and the valued one last (`-sSLo file`); a long one by any prefix when the tool takes prefixes.
  const valuesOf = (short, long, prefixes = false) => a.flatMap((w, k) => {
    const isLong = long && (prefixes ? longIs(w, long) : w === long || w.startsWith(`${long}=`));
    if (isLong) return w.includes('=') ? [w.slice(w.indexOf('=') + 1)] : a[k + 1] === undefined ? [] : [a[k + 1]];
    if (short && new RegExp(`^-[A-Za-z]*${short}$`).test(w)) return a[k + 1] === undefined ? [] : [a[k + 1]];
    if (short && w.startsWith(`-${short}`) && w.length > 2 && !w.startsWith('--')) return [w.slice(2)];
    return [];
  });
  if (prog === 'curl') {
    // Like wget, curl writes through many options (-O, -D, -c, --trace, --stderr, --output-dir, ...), -K files and
    // ~/.curlrc, so every curl is a write only the run can tell; the file -o names is judged as well.
    out.targets = valuesOf('o', '--output').filter((v) => v !== '-');
    out.unknown = 'what curl writes';
  } else if (prog === 'wget') {
    // Where wget writes is set by its options (-O, the logs, --save-cookies, --warc-file and more), by -e commands, by
    // --config, and by WGETRC or ~/.wgetrc, which a command line does not show. So every wget is a write only the run
    // can tell; the files its options name are judged as well. A read-only role fetches with curl instead.
    out.targets = [...valuesOf('O', '--output-document', true).filter((v) => v !== '-'), ...valuesOf('o', '--output-file', true),
      ...valuesOf('a', '--append-output', true)];
    out.unknown = 'what wget writes';
  } else if (prog === 'sort') out.targets = valuesOf('o', '--output', true);
  else if (prog === 'awk' || prog === 'gawk') {
    // Which operands are files depends on gawk's options; telling them apart is not worth a reader that can be wrong.
    if (a.some((w) => /inplace/.test(w))) out.unknown = 'the files awk -i inplace rewrites';
  } else if (prog === 'patch') {
    if (!optionWords(a, { valued: PATCH_VALUED }).some((w) => longIs(w, '--dry-run', 5))) out.unknown = 'the files patch changes';
  } else if (prog === 'tar') {
    if (tarExtracts(a)) {
      const dest = tarDest(a);
      if (dest === null) out.unknown = 'what tar extracts'; else { out.targets = [path.posix.join(dest, '*')]; out.folder = dest; }
    }
  } else if (prog === 'unzip') {
    // unzip turns an option off with a - inside its group (`-l-`) or a doubled dash (`--l`): such a word fails closed.
    const opts = optionWords(a, { valued: ['-d', '-P', '-O', '-I'], stop: '-x' });
    if (opts.some((w) => /^--|^-.+-/.test(w)) || !opts.some((w) => groupHas(w, 'lptvZ', 'dPOI'))) {
      const dest = unzipDest(a);
      if (dest === null) out.unknown = 'what unzip extracts'; else { out.targets = [path.posix.join(dest, '*')]; out.folder = dest; }
    }
  } else if (prog === 'rsync') {
    if (!optionWords(a, { valued: RSYNC_VALUED }).some((w) => longIs(w, '--dry-run', 5) || groupHas(w, 'n', 'efBTM'))) {
      const dest = rsyncDest(a);
      if (dest === null) out.unknown = 'what rsync copies into its destination'; else { out.targets = [path.posix.join(dest, '*')]; out.folder = dest; }
    }
  } else if (formatterWrites(prog, a)) out.unknown = `the files ${prog} rewrites`;
  else if (scriptWriteFlag(prog, a)) out.unknown = `the files the package script run with ${scriptWriteFlag(prog, a)} rewrites`;
  return out.targets.length || out.unknown ? out : null;
}
const gitDirAt = new Map(); // asked once a folder: a loop reads the same command again and again
function bashWrites(command) {
  const assigned = {};
  const found = writesOf([...shellCommands(command, null, assigned, 0, {}, true)], command, assigned);
  // That reading runs every part and has each loop's last word. Where a word or a part is a choice, each command is judged in
  // the readings that choose what it depends on (#638, #640), the outer loop first, since an inner loop's words may name the
  // outer's variable; what does not depend on one another is not combined.
  if (![...assigned[LOOPS] ?? []].some(([, loop]) => loop.words.size > 1)) return found;
  const MOST = 512; const MOST_READ = 1_000_000; const read = new Map(); const todo = []; let size = 0;
  const tooMany = () => new Error(`a loop over more than ${MOST} words or combinations of them, whose writes depend on which`);
  // `unknown`: the choices whose outcome this reading leaves open, so that what depends on one shows.
  const reading = (chosen, unknown = []) => {
    const id = JSON.stringify([[...chosen], unknown]);
    if (!read.has(id)) {
      const names = {}; const left = []; const pin = { loops: chosen, left, ...(unknown.length ? { other: OPEN, unknown: new Set(unknown) } : {}) };
      const cmds = shellCommands(command, pin, names, 0, {}, true);
      size += cmds.length;
      if (size > MOST_READ) throw tooMany();
      const seen = { bySite: new Map(), still: new Map(), left }; writesOf([...cmds], command, assigned, seen);
      const r = { chosen, loops: names[LOOPS] ?? new Map(), sites: names[SITES] ?? new Map(), walked: new Set(), ...seen };
      read.set(id, r);
      // A command only this reading has, in an arm the others leave out, starts from here.
      if (!unknown.length) for (const site of r.sites.keys()) if (!chosen.size || !read.get('[[],[]]').sites.has(site)) todo.push([site, chosen]);
    }
    return read.get(id);
  };
  const keysOf = (r, site) => { const all = new Set(r.sites.get(site)); for (const key of all) for (const k of r.loops.get(key)?.deps ?? []) all.add(k); return all; };
  // The readings that choose everything `site` depends on but `skip`; false when they are more than MOST.
  const walk = (site, chosen, skip, leaves, walked) => {
    const r = reading(chosen);
    if (!r.sites.has(site) || walked.has(r)) return true;
    walked.add(r);
    const all = keysOf(r, site); const next = [...r.loops].find(([key, loop]) => loop.words.size > 1 && all.has(key) && !chosen.has(key) && !skip.has(key));
    if (!next) return leaves.push(r) <= MOST;
    return [...next[1].words].every((w) => walk(site, new Map([...chosen, [next[0], w]]), skip, leaves, walked));
  };
  const NONE = { targets: [], unknown: [], tree: [], finds: [] };
  const writes = (r, site) => r.bySite.get(site) ?? NONE;
  const same = (r, site, keys, parts = ['targets', 'unknown', 'tree']) => { const w = reading(r.chosen, keys).bySite.get(site); const own = writes(r, site); return w && !w.open && !w.hides && parts.every((k) => JSON.stringify(w[k]) === JSON.stringify(own[k])); };
  const kept = new Map(); const keep = (r, site) => { if (!kept.has(site)) kept.set(site, new Set()); kept.get(site).add(r); };
  const base = reading(new Map());
  for (const [site, chosen] of todo) { // and the ones a reading adds
    const start = reading(chosen); let leaves = [];
    if (start.walked.has(site)) continue;
    start.walked.add(site);
    // One that writes the same whatever they are is tried once.
    const many = [...start.loops].filter(([k, loop]) => loop.words.size > 1 && !chosen.has(k) && keysOf(start, site).has(k)).map(([k]) => k);
    if (many.length > 4 && same(start, site, many, Object.keys(NONE))) { keep(start, site); continue; }
    // More than are worth trying: what the command writes may still not depend on all of them. A choice left open that
    // changes nothing is no choice of this command's, nor is a part that brings the folder back to where it found it.
    if (!walk(site, chosen, new Set(), leaves, new Set())) {
      if (same(start, site, many)) leaves = [start];
      else {
        const still = many.filter((k) => start.loops.get(k).folder && start.still.get(k)); const open = many.filter((k) => !still.includes(k) && same(start, site, [k]));
        leaves = [];
        if (!walk(site, chosen, new Set([...still, ...open]), leaves, new Set())) throw tooMany();
        if (!leaves.every((r) => still.every((k) => r.still.get(k) !== false) && (!open.length || same(r, site, open)))) throw tooMany();
      }
      for (const r of leaves) if (writes(r, site).finds.length) keep(reading(r.chosen, many), site);
    }
    for (const r of leaves) keep(r, site);
  }
  // A command no reading judged is judged as the first one has it.
  for (const site of base.sites.keys()) if (!kept.has(site)) keep(base, site);
  const out = { targets: [], unknown: [], tree: [], finds: [] }; const seen = new Set();
  for (const [site, rs] of kept) for (const r of rs) for (const k of Object.keys(out)) for (const x of writes(r, site)[k]) { const id = k + JSON.stringify(x); if (!seen.has(id)) { seen.add(id); out[k].push(x); } }
  return out;
}
// What the simple commands of a shell command write, in bashWrites' shape; psWrites (#541) gives it PowerShell's.
// `seen` (#640): `left`, the parts this reading leaves out, each with its condition; `bySite` gets what each command (its `site`) writes,
// and `still`, for a part that only moves the folder, whether it ends in the one it started in.
function writesOf(cmds, command, assigned, seen = null) {
  const found = { targets: [], unknown: [], tree: [], finds: [] };
  let dir = cwd; let adrift = false; // whether a folder left open was gone to
  const shown = (w) => w.replaceAll(DYN, '$(...)');
  const at = (w, base = dir, keeps = false) => {
    if (w.includes(DYN)) { found.unknown.push(shown(w)); return; }
    if (/^\/dev\//.test(w) || /^nul$/i.test(w)) return;
    if (base === null && !path.isAbsolute(w)) { found.unknown.push(adrift ? `${shown(OPEN)}/${w}` : w); return; }
    found.targets.push({ abs: path.resolve(base ?? cwd, w), shown: w, keeps });
  };
  const isDir = (w) => dir !== null && !w.includes(DYN) && (() => { try { return fs.statSync(path.resolve(dir, w)).isDirectory(); } catch { return false; } })();
  const exists = (w, base) => base !== null && !w.includes(DYN) && fs.existsSync(path.resolve(base, w));
  const into = (d, base) => ((adrift ||= d.includes(OPEN)), d === '-' || d.includes(DYN) || (base === null && !path.isAbsolute(d)) ? null : path.resolve(base ?? cwd, d));
  // A cd to a folder that is not there leaves the shell where it is (#638). Only a plain relative path is looked up, and
  // only while no command before it can have made the folder; any other is read as if the cd worked. The commands of a
  // shell's script and of a loop's body are in the list themselves.
  const makesNone = (c) => { const w = unprefixed(c); const p = program(w[0] ?? ''); return !w.length || CLOSES.has(w[0]) || w[0] === 'for' || (c.script && SHELLS.has(p)) || ['export', 'touch', 'exit', 'return', 'break', 'continue'].includes(p) || (p !== 'mkdir' && FOLDER_COMPANIONS.has(p)); };
  const missing = (d, before) => !/^[/~-]|[*?[\\]/.test(d) && !d.includes(DYN) && !path.isAbsolute(d) && dir !== null && fs.existsSync(dir) && !fs.existsSync(path.resolve(dir, d))
    && !process.env.CDPATH && !Object.hasOwn(assigned, 'CDPATH') && before.every(makesNone);
  // The line tests for the folder, and a part left out may make it: where that part does not run, it was there.
  const made = (d) => {
    const is = (w) => w.replace(/\/+$/, '') === d.replace(/\/+$/, '');
    // The one test that is the whole condition: true when it asks whether the folder is there, false when whether it is not.
    const asks = (guard) => {
      const [c, ...more] = guard.filter((g) => unprefixed(g).length); const [p, ...a] = c ? unprefixed(c) : [];
      if (more.length || !/^(\[|\[\[|test)$/.test(program(p ?? ''))) return null;
      const not = a[0] === '!'; const [op, f, ...rest] = not ? a.slice(1) : a;
      return /^-[de]$/.test(op) && f !== undefined && is(f) && rest.every((w) => /^\]\]?$/.test(w)) ? not === (c.negated === true) : null;
    };
    const makes = (c) => { const w = unprefixed(c); return program(w[0] ?? '') === 'mkdir' && positionals(w.slice(1), VALUE_OPTIONS.mkdir).some((p) => is(p) || p.startsWith(`${d.replace(/\/+$/, '')}/`)); };
    return seen?.left.some(({ cut, guard, then }) => asks(guard) === !then && cut.some(makes));
  };
  const outer = []; const wrapped = []; let stays = null; const began = new Map();
  let last = null;
  // Whether a word left open may be an option, or the name of what a runner runs, which the reading would then not show.
  const options = seen && (/\$\{[!#]?(\w+|[@*#?$!-])(\[[^\]]*\])?:?[-+=]/.test(command) || Object.values(assigned).some((values) => [...values].some((v) => /(^|\s)-/.test(v))));
  const hides = (cmd) => { const p = program(unprefixed(cmd)[0] ?? ''); const open = cmd.filter((w) => w.includes(OPEN)); return open.length > 0 && !ARGS_UNREAD.has(p) && !WRITES_NOTHING.has(p) && (options || open.some((w) => w.includes('-')) || !(EVERY_ARG.has(p) || TO_DEST.has(p) || ['sed', 'perl', 'git', 'find', 'for'].includes(p))); };
  const settle = () => {
    if (seen && last?.cmd.site !== undefined) {
      const was = seen.bySite.get(last.cmd.site); const own = Object.fromEntries(Object.keys(found).map((k) => [k, [...was?.[k] ?? [], ...found[k].slice(last.marks[k])]]));
      seen.bySite.set(last.cmd.site, { ...own, open: was?.open || (unprefixed(last.cmd)[0] ?? '').includes(OPEN),
        hides: was?.hides || hides(last.cmd) });
    }
  };
  for (const [n, cmd] of cmds.entries()) {
    settle(); last = { cmd, marks: Object.fromEntries(Object.entries(found).map(([k, v]) => [k, v.length])) };
    // env -C moved its own command only, with the script a shell runs in it; a list after a cd that failed is over at
    // its ;, its line's end or ||.
    while (wrapped.length && (!wrapped.at(-1).script || wrapped.at(-1).script === cmds[n - 1])) dir = wrapped.pop().dir;
    if (stays && /^(;.*|&|\n|\|\|)$/.test(cmds[n - 1].joined ?? '')) { dir = stays.dir; stays = null; }
    if (seen) {
      for (const k of cmds[n - 1]?.ends ?? []) seen.still.set(k, seen.still.get(k) !== false && began.get(k) === dir && dir !== null && !stays);
      for (const k of cmd.starts ?? []) began.set(k, stays ? null : dir);
    }
    if (cmd.subshell === 1) { outer.push({ dir, stays }); stays = null; }
    else if (cmd.subshell === -1 && outer.length) ({ dir, stays } = outer.pop()); // the ) of a case in $( ) may open none
    if (cmd.over) continue; // after an exit in this reading
    for (const t of cmd.writes ?? []) at(t);
    const moves = []; const envSets = {};
    const words = unprefixed(cmd, moves, envSets);
    if (!words.length) continue;
    // Bash runs no program of that name, so the text around it was not read right.
    if (words[0] === '{' || words[0] === '}') throw new Error('a brace where a command starts');
    if (moves.length) { wrapped.push({ dir, script: cmd.script }); for (const d of moves) dir = into(d, dir); }
    const prog = program(words[0]); const a = words.slice(1);
    const { words: run, script } = unrunner(words);
    if (script) { found.unknown.push(`the script ${prog} runs`); continue; }
    const tool = run.length ? toolWrites(program(run[0]), run.slice(1)) : null;
    if (tool) {
      tool.targets.forEach((w) => at(w));
      if (tool.unknown) found.unknown.push(tool.unknown);
      if (tool.folder !== undefined) {
        const others = cmds.filter((c) => c !== cmd).map((c) => unprefixed(c)).filter((w) => w.length).map((w) => program(w[0]));
        const abs = tool.folder.includes(DYN) || (dir === null && !path.isAbsolute(tool.folder)) ? null : path.resolve(dir ?? cwd, tool.folder);
        const doubt = folderDoubt(program(run[0]), tool.folder, abs,
          { command, others, assigned: Object.keys(assigned), wrapped: cmd.length !== words.length || run !== words });
        if (doubt) found.unknown.push(doubt);
      }
      continue;
    }
    if (prog === 'cd' || prog === 'pushd') {
      const d = positionals(a)[0];
      if (cmd.failed) continue;
      if (d === undefined) dir = os.homedir();
      else if (cmd.joined && !cmd.worked && !made(d) && missing(d, cmds.slice(0, n))) { if (cmd.joined === '&&') { stays = { dir }; dir = into(d, dir); } }
      else dir = into(d, dir);
    } else if (prog === 'popd') dir = null;
    else if (EVERY_ARG.has(prog)) positionals(a, VALUE_OPTIONS[prog]).forEach((w) => at(w, dir, prog === 'mkdir'));
    else if (TO_DEST.has(prog)) {
      const { into, pos } = destOperands(prog, a);
      const sources = into === null ? pos.slice(0, -1) : pos;
      const dest = into ?? pos.at(-1);
      if (dest === undefined) continue;
      if (prog === 'mv') sources.forEach((w) => at(w));
      if (prog === 'ln' && !sources.length && into === null) at(path.basename(dest));
      else if (into !== null || sources.length > 1 || dest.endsWith('/') || isDir(dest)) sources.forEach((s) => at(path.join(dest, path.basename(s)), dir, 'into'));
      else at(dest);
    } else if (prog === 'sed' || prog === 'perl') inPlaceFiles(prog, a).forEach((w) => at(w));
    else if (prog === 'dd') a.filter((w) => w.startsWith('of=')).forEach((w) => at(w.slice(3)));
    else if (prog === 'xargs') {
      const rest = xargsCommand(a);
      if (writesUnseen(rest)) found.unknown.push(`what xargs hands to ${rest[0]}`);
    } else if (prog === 'find') {
      // The folders it starts in, null for one only the run can tell, for the fast track's rule on the git directory (#632).
      // -E, -X, -d, -s, -x and -f are BSD's; the folders of -files0-from are in a file (#638).
      let s = 0; const from = a.includes('-files0-from') ? [DYN] : [];
      for (; /^-(-|f|[HLPEXdsx]+|O\d*|D)$/.test(a[s] ?? ''); s++) {
        if (a[s] === '-f') from.push(a[++s] ?? DYN); else if (a[s] === '-D') s++; else if (a[s] === '--') { s++; break; }
      }
      const tests = a.findIndex((x, k) => k >= s && /^[-(!]/.test(x)); from.push(...a.slice(s, tests < 0 ? undefined : tests));
      for (const r of from.length ? from : ['.']) found.finds.push(r.includes(DYN) || (dir === null && !path.isAbsolute(r)) ? null : path.resolve(dir ?? cwd, r));
      // Every -exec, not only the first (#352): `-exec echo {} ; -exec rm {} ;` runs both.
      const runs = a.flatMap((w, k) => (/^-(exec|execdir|ok|okdir)$/.test(w) ? [a.slice(k + 1)] : []));
      const writer = runs.find((rest) => writesUnseen(rest));
      // -fprint, -fprint0, -fprintf and -fls write the file they name.
      a.forEach((w, k) => { if (/^-(fprint0?|fprintf|fls)$/.test(w) && a[k + 1] !== undefined) at(a[k + 1]); });
      if (a.includes('-delete')) found.unknown.push('what find -delete removes');
      else if (writer) found.unknown.push(`what find hands to ${writer[0]}`);
    } else if (prog === 'git') {
      let k = 1; let base = dir; let gitDir = null;
      while (k < words.length && words[k].startsWith('-')) {
        if (longIs(words[k], '--git-dir', 9)) gitDir = words[k].includes('=') ? words[k].slice(words[k].indexOf('=') + 1) : words[k + 1] ?? '';
        if (words[k] === '-C') { const d = words[k + 1]; base = d === undefined || d.includes(DYN) || base === null ? null : path.resolve(base, d); }
        k += GIT_OPTIONS_WITH_VALUE.has(words[k]) ? 2 : 1;
      }
      const sub = words[k]; const ga = words.slice(k + 1);
      if (sub === undefined) continue;
      // #352: a file a git command writes by name: any --output (diff, log, show, format-patch), archive's -o,
      // format-patch's -o or --output-directory (into the current folder without one, unless --stdout), and
      // the folder worktree add or move fills. A folder is judged by a file in it, as the lane is by files.
      // git takes a long option by any prefix of it (`--out=x`, `--output-dir x`); an ambiguous one fails and
      // writes nothing, so reading every prefix as the option only errs toward a deny.
      const longValue = (w, j, name) => {
        const m = /^(--[a-z][a-z-]*)(?:=(.*))?$/s.exec(w);
        if (!m || !name.startsWith(m[1])) return null;
        return { long: m[1], value: m[2] ?? ga[j + 1] };
      };
      // -o in a group of short options (`-vo x`, `-9ox`), as git's option parser reads them.
      const short = (w, j) => {
        if (!/^-[^-]/.test(w)) return undefined;
        const at0 = w.indexOf('o');
        return at0 < 0 ? undefined : at0 === w.length - 1 ? ga[j + 1] : w.slice(at0 + 1);
      };
      if (sub === 'format-patch') {
        // Every folder or file it names is judged. The patches go to the current folder too unless --stdout
        // is certainly in force (git refuses -o with --stdout, so this only errs toward a deny): the last
        // of --stdout and --no-stdout before `--`, after a word that cannot have taken it as its value (no
        // word, a positional, or a commit count like -3). Its options are not listed here: diff options it
        // takes (-S, -G, -O ...) carry values a word list would misread.
        ga.forEach((w, j) => {
          const o = longValue(w, j, '--output-directory');
          if (o?.long === '--output') { if (o.value !== undefined) at(o.value, base); return; }
          const d = o ? o.value : short(w, j);
          if (d !== undefined) at(path.posix.join(d, '*.patch'), base);
        });
        const end = ga.includes('--') ? ga.indexOf('--') : ga.length;
        const last = Math.max(ga.lastIndexOf('--stdout', end - 1), ga.lastIndexOf('--no-stdout', end - 1));
        const before = ga[last - 1];
        // A --no-s... word may be --no-stdout abbreviated, so with one the patches may land here.
        const stdout = last >= 0 && ga[last] === '--stdout' && !ga.slice(0, end).some((w) => /^--no-s/.test(w))
          && (before === undefined || !before.startsWith('-') || /^-\d+$/.test(before));
        if (!stdout) found.unknown.push('the patch files git format-patch writes');
      } else {
        ga.forEach((w, j) => {
          const o = longValue(w, j, '--output');
          const f = o ? o.value : sub === 'archive' ? short(w, j) : undefined;
          if (f !== undefined) at(f, base);
        });
      }
      if (sub === 'worktree' && (ga[0] === 'add' || ga[0] === 'move')) {
        // --reason by any prefix, as git reads it (`--reas x`).
        const wa = ga.slice(1);
        const pos = positionals(wa, ['-b', '-B', ...wa.filter((w) => /^--re[a-z-]*$/.test(w) && '--reason'.startsWith(w))]);
        const made = ga[0] === 'add' ? pos[0] : pos[1];
        if (made !== undefined) at(path.posix.join(made, '*'), base);
      }
      if (sub.includes(DYN)) found.unknown.push(`git ${shown(sub)}`);
      else if (sub === 'rm' || sub === 'mv') positionals(ga).forEach((w) => at(w, base, sub === 'rm' && lastSays(optionWords(ga), (o) => longIs(o, '--cached', 5), (o) => longIs(o, '--no-cached', 6)) && 'index'));
      else if (sub === 'restore') {
        if (ga.some((w) => longIs(w, '--pathspec-from-file', 13))) found.unknown.push('git restore --pathspec-from-file');
        const opts = optionWords(ga, { valued: ['-s', '--source'] });
        const index = lastSays(opts, (w) => /^-[mpqSW]*S/.test(w) || longIs(w, '--staged', 5), (w) => longIs(w, '--no-staged', 6)) && !lastSays(opts, (w) => /^-[mpqSW]*W/.test(w) || longIs(w, '--worktree', 3), (w) => longIs(w, '--no-worktree', 6));
        positionals(ga, ['-s', '--source']).forEach((w) => at(w, base, index && 'index'));
      } else if (sub === 'checkout' && !ga.some((w) => /^(-b|-B|--orphan|--detach)$/.test(w))) {
        const sep = ga.indexOf('--');
        const pos = sep >= 0 ? ga.slice(sep + 1) : positionals(ga);
        const paths = sep >= 0 ? pos : pos.filter((w) => w.includes(DYN) || exists(w, base));
        paths.forEach((w) => at(w, base));
        if (sep < 0 && paths.length < pos.length) found.tree.push(`git ${shown(words.slice(1).join(' '))}`);
      } else if (GIT_TREE.has(sub)) {
        if (gitReadsOnly(sub, ga)) continue;
        // `git config -f file` writes the file it names, judged like any other.
        const inFile = sub === 'config' ? configOptions(ga).file : undefined;
        if (inFile !== undefined) { at(inFile, base); continue; }
        found.tree.push(`git ${shown(words.slice(1).join(' '))}`);
        // The configuration of this repository names programs git runs (core.hooksPath, an alias): no role's to set.
        // Another repository's is, as a test sets one up; so is the user's own, which is outside every lane unless a
        // variable on the line puts its file in the repository (#638).
        if (sub !== 'config') continue;
        const set = (name) => envSets[name] ?? cmd.vars?.[name];
        const { opts } = configOptions(ga); const wide = opts.some((w) => w.startsWith('--no-')) ? undefined : opts.findLast((w) => longIs(w, '--global') || longIs(w, '--system'));
        if (wide) {
          const named = set(longIs(wide, '--system') ? 'GIT_CONFIG_SYSTEM' : 'GIT_CONFIG_GLOBAL');
          if (named) at(named, base);
          else if (longIs(wide, '--global')) {
            if (set('HOME')) at(path.posix.join(set('HOME'), '.gitconfig'), base);
            // Git takes this one only when it is there and ~/.gitconfig is not.
            const xdg = set('XDG_CONFIG_HOME') && path.posix.join(set('XDG_CONFIG_HOME'), 'git/config');
            if (xdg && (xdg.includes(DYN) || exists(xdg, base)) && !exists(path.posix.join(set('HOME') ?? slashed(os.homedir()), '.gitconfig'), base)) at(xdg, base);
          }
          continue;
        }
        // GIT_CONFIG is the file of a git config with no option that names one. It and GIT_DIR count beside the folder, not in
        // its place: set without export they do not reach git.
        if (set('GIT_CONFIG')) at(set('GIT_CONFIG'), base);
        for (const d of [gitDir ?? '.', ...(gitDir === null && set('GIT_DIR') ? [set('GIT_DIR')] : [])]) {
          const from = into(d, base);
          if (from === null) { found.unknown.push('the configuration of a repository'); continue; }
          if (!gitDirAt.has(from)) gitDirAt.set(from, git(from, 'rev-parse', '--absolute-git-dir'));
          const own = gitDirAt.get(from);
          if (own && inGitDir(own.trim()) && !found.targets.some((t) => t.shown === '.git/config')) found.targets.push({ abs: path.join(gitDirs[0], 'config'), shown: '.git/config' });
        }
      } else if (!GIT_READS.has(sub)) found.unknown.push(`what git ${shown(sub)} changes`);
    }
  }
  settle();
  return found;
}

// #541: a role's shell command under PowerShell (Codex on Windows, 011 research.md R9), read into the simple commands
// writesOf judges: each write cmdlet and its aliases become the POSIX command or the redirection that writes the same
// paths, other programs (git, npm, node) keep their words, and the commands inside a script block, a group, a
// subexpression, Invoke-Expression of a literal or a nested pwsh -Command are read as well. A \ is a path separator on
// Windows and never an escape in PowerShell, so it is read as /. What this cannot read with certainty throws, and the
// caller denies the command for every role with a lane: a .NET call, splatting, an unknown or ambiguous parameter of a
// write cmdlet, Invoke-Expression of a value, an encoded command, an unclosed quote. A write only the run can tell (a
// variable target, Start-Process, a method call on a value) goes to `extra`, as bashWrites' unknown.
const PS_DASH = '-\u{2013}\u{2014}\u{2015}';
const PS_SQ = "'\u{2018}\u{2019}\u{201a}\u{201b}";
const PS_DQ = '"\u{201c}\u{201d}\u{201e}';
// One character of a quote set: never the empty string, which String.includes finds in any string.
const psIn = (set, ch) => typeof ch === 'string' && ch.length === 1 && set.includes(ch);
const PS_ALIASES = { sc: 'set-content', ac: 'add-content', clc: 'clear-content', ni: 'new-item', md: 'mkdir', ri: 'remove-item', rm: 'remove-item',
  del: 'remove-item', erase: 'remove-item', rd: 'remove-item', rmdir: 'remove-item', cpi: 'copy-item', cp: 'copy-item', copy: 'copy-item',
  mi: 'move-item', mv: 'move-item', move: 'move-item', rni: 'rename-item', ren: 'rename-item', tee: 'tee-object', iwr: 'invoke-webrequest',
  irm: 'invoke-restmethod', sl: 'set-location', cd: 'set-location', chdir: 'set-location', pushd: 'push-location', popd: 'pop-location',
  iex: 'invoke-expression', '%': 'foreach-object', saps: 'start-process', start: 'start-process', sort: 'sort-object', si: 'set-item', sp: 'set-itemproperty',
  epcsv: 'export-csv', icm: 'invoke-command', ii: 'invoke-item', sajb: 'start-job', epal: 'export-alias', epsn: 'export-pssession' };
const PS_COMMON_VALUED = ['erroraction', 'warningaction', 'informationaction', 'errorvariable', 'warningvariable', 'informationvariable',
  'outvariable', 'outbuffer', 'pipelinevariable', 'progressaction'];
const PS_COMMON_SWITCHES = ['verbose', 'debug', 'whatif', 'confirm'];
const PS_COMMON_ALIASES = { ea: 'erroraction', wa: 'warningaction', infa: 'informationaction', ev: 'errorvariable', wv: 'warningvariable',
  iv: 'informationvariable', ov: 'outvariable', ob: 'outbuffer', pv: 'pipelinevariable', proga: 'progressaction', vb: 'verbose', db: 'debug',
  wi: 'whatif', cf: 'confirm' };
const PS_LITERAL = { pspath: 'literalpath', lp: 'literalpath' };
const PS_ITEM = ['path', 'literalpath', 'filter', 'include', 'exclude', 'credential'];
const psContent = { pos: ['path', 'value'], valued: [...PS_ITEM, 'value', 'encoding', 'stream'], switches: ['force', 'nonewline', 'passthru', 'asbytestream'], aliases: PS_LITERAL, kind: 'write' };
const psNew = { pos: ['path'], valued: ['path', 'name', 'itemtype', 'value', 'credential'], switches: ['force'], aliases: { type: 'itemtype', target: 'value' }, kind: 'new' };
const psCopy = { pos: ['path', 'destination'], valued: [...PS_ITEM, 'destination', 'fromsession', 'tosession'], switches: ['container', 'force', 'recurse', 'passthru'], aliases: PS_LITERAL };
const psFile = { pos: ['filepath'], valued: ['filepath', 'literalpath', 'inputobject', 'encoding'], switches: ['append'], aliases: { path: 'filepath', ...PS_LITERAL }, kind: 'write' };
// The cmdlets that write a path their parameters name, with the parameters they take: a parameter is matched by its
// name, an alias, or a prefix of one name only, as PowerShell binds it.
const PS_WRITERS = {
  'set-content': psContent, 'add-content': psContent,
  'clear-content': { ...psContent, pos: ['path'], valued: [...PS_ITEM, 'stream'], switches: ['force'] },
  'out-file': { ...psFile, pos: ['filepath', 'encoding'], valued: [...psFile.valued, 'width'], switches: ['append', 'force', 'noclobber', 'nonewline'] },
  'tee-object': { ...psFile, valued: [...psFile.valued, 'variable'] },
  'new-item': psNew, mkdir: { ...psNew, kind: 'new' },
  'remove-item': { pos: ['path'], valued: [...PS_ITEM, 'stream'], switches: ['force', 'recurse'], aliases: PS_LITERAL, kind: 'write' },
  'copy-item': { ...psCopy, kind: 'cp' },
  'move-item': { ...psCopy, kind: 'mv' },
  'rename-item': { pos: ['path', 'newname'], valued: ['path', 'literalpath', 'newname', 'credential'], switches: ['force', 'passthru'], aliases: PS_LITERAL, kind: 'rename' },
  'set-location': { pos: ['path'], valued: ['path', 'literalpath', 'stackname'], switches: ['passthru'], aliases: PS_LITERAL, kind: 'cd' },
  'push-location': { pos: ['path'], valued: ['path', 'literalpath', 'stackname'], switches: ['passthru'], aliases: PS_LITERAL, kind: 'cd' },
};
// Cmdlets that write somewhere their parameters do not plainly name, or run what does: a write only the run can tell.
const PS_UNSEEN = new Set(['start-process', 'start-job', 'start-threadjob', 'invoke-command', 'invoke-item', 'export-csv', 'export-clixml',
  'set-item', 'set-itemproperty', 'new-itemproperty', 'remove-itemproperty', 'expand-archive', 'compress-archive', 'set-acl',
  'start-bitstransfer', 'new-psdrive', 'out-printer', 'set-variable', 'clear-item', 'clear-itemproperty',
  'start-transcript', 'new-modulemanifest', 'save-module', 'save-script', 'save-help', 'export-alias', 'export-formatdata', 'export-pssession']);
const PS_UNREADABLE = new Set(['new-object', 'add-type', 'set-alias', 'new-alias', 'import-alias']);
const PS_WIN_UNSEEN = new Set(['mklink', 'fsutil', 'certutil', 'icacls', 'attrib', 'takeown', 'expand', 'compact', 'cipher', 'bitsadmin',
  'replace', 'esentutl', 'extrac32', 'makecab', 'wsl', '7z']);
// The switches of robocopy and xcopy that change nothing but the destination, which is judged whole.
const ROBOCOPY_SWITCHES = /^\/(s|e|z|b|zb|j|copyall|nocopy|secfix|timfix|purge|mir|mov|move|create|fat|256|sl|sj|nodcopy|nooffload|compress|a|xc|xn|xo|xx|xl|is|it|xj|xjd|xjf|fft|dst|l|x|v|ts|fp|bytes|ns|nc|nfl|ndl|np|eta|tee|njh|njs|unicode|sec|im|xf|xd|r:\d+|w:\d+|mt(:\d+)?|lev:\d+|max:\d+|min:\d+|maxage:\d+|minage:\d+|maxlad:\d+|minlad:\d+|copy:[datsou]+|dcopy:[datex]+|ia:[rashcneto]+|xa:[rashcneto]+|a\+:[rashcnet]+|a-:[rashcnet]+|ipg:\d+)$/i;
const XCOPY_SWITCHES = /^\/(s|e|i|y|-y|q|f|l|h|r|k|c|u|t|v|w|z|b|j|n|o|x|g|p|compress|d(:[\d/-]+)?|exclude:.+)$/i;
const PS_KEYWORDS = new Set(['if', 'elseif', 'else', 'while', 'for', 'foreach', 'switch', 'do', 'until', 'try', 'catch', 'finally', 'trap',
  'return', 'exit', 'throw', 'break', 'continue', 'function', 'filter', 'param', 'begin', 'process', 'end', 'data', 'in', 'class', 'enum']);
const psBalanced = (src, i, open, close) => {
  // From src[i] === open: the text inside and the index after the matching close, skipping quoted text.
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    const c = src[j];
    if (c === '\u{60}') { j++; continue; }
    if (psIn(PS_SQ, c)) { j = psSingle(src, j)[1] - 1; continue; }
    if (psIn(PS_DQ, c)) { j = psDoubleEnd(src, j) - 1; continue; }
    if (c === '#' && (j === 0 || /[\s;|&({]/.test(src[j - 1]))) { const e = src.indexOf('\n', j); j = e < 0 ? src.length : e; continue; }
    if (c === open) depth++;
    else if (c === close && --depth === 0) return [src.slice(i + 1, j), j + 1];
  }
  throw new Error(`an unclosed ${open}`);
};
// A single-quoted string from src[i]: its text ('' is one ') and the index after it.
function psSingle(src, i) {
  let text = '';
  for (let j = i + 1; j < src.length; j++) {
    if (psIn(PS_SQ, src[j])) { if (psIn(PS_SQ, src[j + 1])) { text += "'"; j++; continue; } return [text, j + 1]; }
    text += src[j];
  }
  throw new Error('an unclosed quote');
}
function psDoubleEnd(src, i) {
  for (let j = i + 1; j < src.length; j++) {
    if (src[j] === '\u{60}') { j++; continue; }
    if (src[j] === '$' && src[j + 1] === '(') { j = psBalanced(src, j + 1, '(', ')')[1] - 1; continue; }
    if (psIn(PS_DQ, src[j])) { if (psIn(PS_DQ, src[j + 1])) { j++; continue; } return j + 1; }
  }
  throw new Error('an unclosed quote');
}
const PS_ESCAPES = { n: '\n', t: '\t', r: '\r', 0: '\0', a: '\x07', b: '\b', e: '\x1b', f: '\f', v: '\v' };
function psCommands(src, depth = 0, extra = []) {
  if (depth > 8) throw new Error('nested more than 8 levels deep');
  const cmds = [];
  let words = []; let word = null; let writes = []; let redirect = false; let call = null; let piped = false;
  const add = (s, kind) => { if (word === null) word = { t: '', quoted: false, variable: false, parts: 0 }; word.t += s; word.parts++; if (kind === 'q') word.quoted = true; if (kind === 'v' || kind === 'b') word.variable = true; if (kind === 'b') word.block = word.parts === 1; else word.block = false; };
  const push = () => {
    if (word === null) return;
    const w = word; word = null;
    if (redirect) { redirect = false; if (!(w.variable && /^\$null$/i.test(w.raw ?? ''))) writes.push(w.t); return; }
    words.push(w);
  };
  const sub = (inner) => { cmds.push(...psCommands(inner, depth + 1, extra)); };
  const end = () => {
    push();
    if (redirect) throw new Error('a redirection with no target');
    const ws = words; const wr = writes; const op = call; const fed = piped;
    words = []; writes = []; call = null; piped = false;
    if (ws.length || wr.length) cmds.push(...psStatement(ws, wr, op, depth, extra, fed));
  };
  // $... at src[i] outside single quotes: adds its value (DYN, or $null as written) and returns the index after it.
  const dollar = (i) => {
    const c = src[i + 1];
    if (c === '(') { const [inner, after] = psBalanced(src, i + 1, '(', ')'); sub(inner); add(DYN, 'v'); return after; }
    if (c === '{') { const [, after] = psBalanced(src, i + 1, '{', '}'); add(DYN, 'v'); return after; }
    const m = /^(?:[A-Za-z]+:)?[\w?]+/.exec(src.slice(i + 1)) ?? /^[$^?_]/.exec(src.slice(i + 1));
    if (!m) { add('$'); return i + 1; }
    const raw = src.slice(i, i + 1 + m[0].length);
    add(DYN, 'v'); if (word.parts === 1) word.raw = raw;
    return i + 1 + m[0].length;
  };
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '\u{60}') { if (src[i + 1] === '\n') i += 2; else if (src.startsWith('\r\n', i + 1)) i += 3; else { add(src[i + 1] ?? ''); i += 2; } continue; }
    if (word === null && c === '<' && src[i + 1] === '#') { const e = src.indexOf('#>', i + 2); if (e < 0) throw new Error('an unclosed comment'); i = e + 2; continue; }
    if (word === null && c === '#') { const e = src.indexOf('\n', i); i = e < 0 ? src.length : e; continue; }
    if (c === '\n' || c === ';') { end(); i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { push(); i++; continue; }
    if (c === '|') { const or = src[i + 1] === '|'; end(); piped = !or; i += or ? 2 : 1; continue; }
    if (c === '&') {
      if (src[i + 1] === '&') { end(); i += 2; continue; }
      push();
      if (!words.length && call === null) { call = '&'; i++; continue; }
      end(); i++; continue;
    }
    // A redirection ends the word before it: `echo x>f` writes f (the security review of #551).
    if (c === '>' || (word === null && /[*1-6]/.test(c) && src[i + 1] === '>')) {
      push();
      let j = c === '>' ? i + 1 : i + 2;
      if (src[j] === '>') j++;
      if (src[j] === '&' && /[1-6]/.test(src[j + 1] ?? '')) { i = j + 2; continue; }
      redirect = true; i = j; continue;
    }
    if (c === '<') throw new Error('a < (PowerShell has no input redirection)');
    if (c === ',') { push(); words.push({ t: ',', comma: true }); i++; continue; }
    if (c === '(' || c === '{') {
      const [inner, after] = psBalanced(src, i, c, c === '(' ? ')' : '}');
      sub(inner); add(DYN, c === '{' ? 'b' : 'v');
      i = after; continue;
    }
    if (c === ')' || c === '}') throw new Error(`an unmatched ${c}`);
    // A .NET type or static call, wherever it stands (`$x=[IO.File]::WriteAllText(...)`): a type literal opening a
    // word, or :: outside quotes (the security review of #551). A wildcard path such as [ab]*.txt fails closed with it.
    if (c === ':' && src[i + 1] === ':') throw new Error('a .NET type or call');
    if (c === '[' && (word === null || /[=+]$/.test(word.t)) && /^\[[A-Za-z_][\w.\u{60}]*(\[[^\]\n]*\])?\]/u.test(src.slice(i, i + 200))) throw new Error('a .NET type or call');
    if (c === '@' && word === null) {
      const n = src[i + 1];
      if (n === '(' || n === '{') { const [inner, after] = psBalanced(src, i + 1, n, n === '(' ? ')' : '}'); sub(inner); add(DYN, 'v'); i = after; continue; }
      if (psIn(PS_SQ, n) || psIn(PS_DQ, n)) {
        const close = `\n${psIn(PS_SQ, n) ? "'" : '"'}@`;
        const e = src.indexOf(close, i + 2);
        if (e < 0) throw new Error('an unclosed here-string');
        const body = src.slice(src.indexOf('\n', i) + 1, e);
        if (psIn(PS_DQ, n) && body.includes('$')) { if (/\$\(/.test(body)) throw new Error('a subexpression in a here-string'); add(DYN, 'q'); } else add(body, 'q');
        i = e + close.length; continue;
      }
      if (/[A-Za-z_]/.test(n ?? '')) throw new Error('splatting');
    }
    if (c === '$') { i = dollar(i); continue; }
    if (psIn(PS_SQ, c)) { const [text, after] = psSingle(src, i); add(text, 'q'); i = after; continue; }
    if (psIn(PS_DQ, c)) {
      const e = psDoubleEnd(src, i);
      add('', 'q');
      for (let j = i + 1; j < e - 1; j++) {
        const d = src[j];
        if (d === '\u{60}') { const n = src[j + 1] ?? ''; add(PS_ESCAPES[n] ?? n); j++; continue; }
        if (psIn(PS_DQ, d) && psIn(PS_DQ, src[j + 1])) { add('"'); j++; continue; }
        if (d === '$' && /[A-Za-z_{(?^$:]/.test(src[j + 1] ?? '')) {
          if (src[j + 1] === '(') { const [inner, after] = psBalanced(src, j + 1, '(', ')'); sub(inner); add(DYN); j = after - 1; continue; }
          if (src[j + 1] === '{') { const [, after] = psBalanced(src, j + 1, '{', '}'); add(DYN); j = after - 1; continue; }
          const m = /^(?:[A-Za-z]+:)?[\w?]+|^[$^?_]/.exec(src.slice(j + 1));
          add(DYN); j += m ? m[0].length : 0; continue;
        }
        add(d);
      }
      i = e; continue;
    }
    // A method call on a value, or further down it (#632): (Get-Item a).Delete(), $f.MoveTo(...), $h.File.Delete().
    if (c === '.' && word !== null && word.t.includes(DYN) && /^\.\w+\(/.test(src.slice(i))) {
      extra.push(`what the method call ${/^\.(\w+)/.exec(src.slice(i))[1]}() changes`);
      const open = src.indexOf('(', i);
      const [inner, after] = psBalanced(src, open, '(', ')'); sub(inner); i = after; continue;
    }
    add(c); i++;
  }
  end();
  return cmds;
}
// The words a parameter of a write cmdlet binds: { name: [values] }. Throws on what PowerShell would not bind as written.
function psBind(name, spec, ws) {
  const all = [...spec.valued, ...spec.switches, ...PS_COMMON_VALUED, ...PS_COMMON_SWITCHES];
  const aliases = { ...PS_COMMON_ALIASES, ...(spec.aliases ?? {}) };
  const resolve = (typed) => {
    const t = typed.toLowerCase();
    if (aliases[t]) return aliases[t];
    if (all.includes(t)) return t;
    const hits = all.filter((p) => p.startsWith(t));
    if (hits.length !== 1) throw new Error(`the parameter -${typed} of ${name}`);
    return hits[0];
  };
  const bound = {}; let next = 0;
  const take = (k) => {
    const vals = [];
    let j = k;
    if (ws[j] === undefined || ws[j].comma) throw new Error(`a parameter of ${name} with no value`);
    vals.push(ws[j].t);
    while (ws[j + 1]?.comma && ws[j + 2] && !ws[j + 2].comma) { vals.push(ws[j + 2].t); j += 2; }
    return [vals, j];
  };
  for (let k = 0; k < ws.length; k++) {
    const w = ws[k];
    if (w.comma) throw new Error(`a list where ${name} takes none`);
    if (!w.quoted && w.t.length > 1 && PS_DASH.includes(w.t[0]) && !w.t.startsWith(DYN, 1) && /^[A-Za-z]/.test(w.t[1])) {
      const colon = w.t.indexOf(':');
      const p = resolve(colon < 0 ? w.t.slice(1) : w.t.slice(1, colon));
      if (spec.switches.includes(p) || PS_COMMON_SWITCHES.includes(p)) continue;
      if (colon >= 0 && colon < w.t.length - 1) { (bound[p] ??= []).push(w.t.slice(colon + 1)); continue; }
      const [vals, j] = take(k + 1); (bound[p] ??= []).push(...vals); k = j; continue;
    }
    while (next < spec.pos.length && bound[spec.pos[next]]) next++;
    if (next >= spec.pos.length) throw new Error(`more positional values than ${name} takes`);
    const [vals, j] = take(k); (bound[spec.pos[next++]] ??= []).push(...vals); k = j;
  }
  return bound;
}
const psPath = (w) => w.replaceAll('\\', '/');
// One statement's words as the simple commands writesOf reads.
function psStatement(ws, writes, call, depth, extra, piped = false) {
  const out = [];
  const done = (words, w = []) => { const cmd = words.map(psPath); if (w.length) cmd.writes = w.map(psPath); out.push(cmd); return out; };
  // An assignment: what is after = is the statement (its groups were read already).
  if (ws[0]?.variable && ws[0].parts === 1 && ws[1] && /^[-+*/%?]?=$/.test(ws[1].t)) ws = ws.slice(2);
  else if (ws[0]?.variable && ws[0].t.startsWith(DYN) && /^[-+*/%?]?=/.test(ws[0].t.slice(1))) ws = ws.slice(1);
  // ForEach-Object given a member name calls it on each item (`| % Delete`): a property and a method look alike, so any
  // name is refused. Piped or not (-InputObject), only script blocks, by position or as -Begin, -Process, -End or
  // -Parallel, and -ThrottleLimit's number pass (the second and third security reviews of #551). The name is the one
  // the command runs (the fourth): module-qualified, quoted behind &, an alias, or `foreach` in a pipeline, which is
  // the alias there and not the keyword.
  // Behind & or . a word is always a command, so no keyword is taken off there (the fifth review).
  const viaAlias = ws[0] && ws[0].t.toLowerCase() === 'foreach' && (call !== null || (piped && !ws[0].quoted));
  if (!viaAlias && call === null) while (ws.length && !ws[0].quoted && PS_KEYWORDS.has(ws[0].t.toLowerCase())) ws = ws.slice(1);
  const named = ws[0] && !ws[0].t.includes(DYN) && (!ws[0].quoted || call !== null) ? program(psPath(ws[0].t)) : '';
  if (viaAlias || (PS_ALIASES[named] ?? named) === 'foreach-object') {
    const args = ws.slice(1);
    for (let k = 0; k < args.length; k++) {
      const w = args[k];
      if (w.block) continue;
      if (!w.quoted && /^-(b|be|beg|begi|begin|p|pr|pro|proc|proce|proces|process|e|en|end|pa|par|para|paral|parall|paralle|parallel)$/i.test(w.t)) continue;
      if (!w.quoted && /^-(t|th|thr|thro|throt|thrott|throttl|throttle|throttlel|throttleli|throttlelim|throttlelimi|throttlelimit)$/i.test(w.t) && /^\d+$/.test(args[k + 1]?.t ?? '')) { k++; continue; }
      throw new Error('a member ForEach-Object calls on each item');
    }
  }
  if (!ws.length) return done([], writes);
  if (ws[0].t === '.' && !ws[0].quoted && call === null) { extra.push('the script . runs'); return done([], writes); }
  const head = ws[0].t;
  if (head.includes(DYN)) {
    if (call !== null) extra.push('a command only the run can name');
    return done(ws.map((w) => w.t), writes);
  }
  const prog = program(psPath(head));
  const name = PS_ALIASES[prog] ?? prog;
  const rest = ws.slice(1);
  const spec = PS_WRITERS[name];
  if (spec) {
    const b = psBind(name, spec, rest);
    const paths = [...(b.path ?? []), ...(b.literalpath ?? []), ...(b.filepath ?? [])];
    // A write cmdlet fed by a pipeline binds the path of each item it gets (`Get-ChildItem test | Remove-Item`): which
    // paths only the run can tell (the security review of #551). Tee-Object into a variable writes no file.
    if (piped && !paths.length && spec.kind !== 'cd' && !(name === 'tee-object' && b.variable)) throw new Error(`${name} with its path from the pipeline`);
    if (spec.kind === 'write') return done([], [...writes, ...paths]);
    if (spec.kind === 'new') {
      const at = paths.length ? paths : ['.'];
      const made = b.name ? at.flatMap((p) => b.name.map((n) => path.posix.join(psPath(p), psPath(n)))) : at;
      return done([], [...writes, ...made]);
    }
    if (spec.kind === 'rename') return done([], [...writes, ...paths, ...paths.flatMap((p) => (b.newname ?? []).map((n) => path.posix.join(path.posix.dirname(psPath(p)), psPath(n))))]);
    if (spec.kind === 'cd') return done(['cd', ...paths.slice(0, 1)], writes);
    const safe = (w) => (w.startsWith('-') ? `./${w}` : w);
    return done([spec.kind, '--', ...paths.map(safe), safe((b.destination ?? ['.'])[0])], writes);
  }
  if (name === 'pop-location') return done(['popd'], writes);
  if (name === 'invoke-webrequest' || name === 'invoke-restmethod') {
    const outs = rest.flatMap((w, k) => {
      const m = /^[-\u{2013}\u{2014}\u{2015}](outf(?:i(?:le?)?)?)(?::(.+))?$/iu.exec(w.quoted ? '' : w.t);
      if (!m) return [];
      return m[2] !== undefined ? [m[2]] : rest[k + 1] ? [rest[k + 1].t] : [];
    });
    return done([], [...writes, ...outs]);
  }
  if (name === 'invoke-expression') {
    const arg = rest.filter((w) => !(!w.quoted && /^-command$/i.test(w.t)));
    if (arg.length !== 1 || arg[0].t.includes(DYN)) throw new Error('Invoke-Expression of a value only the run can tell');
    out.push(...psCommands(arg[0].t, depth + 1, extra));
    return done([], writes);
  }
  if (PS_UNSEEN.has(name)) { extra.push(`what ${name} writes`); return done([], writes); }
  // An object built on the spot, compiled code or an alias made here can write anything under any name.
  if (PS_UNREADABLE.has(name)) throw new Error(`${name}`);
  // A script runs what it holds.
  if (/\.(ps1|psm1|bat|cmd)$/i.test(head)) { extra.push(`the script ${psPath(head)} runs`); return done([], writes); }
  // Windows' own copy programs write into their destination; its other file tools write where only the run can tell.
  // Their source and destination come first; robocopy /MOV and /MOVE take the files out of the source as well, and a
  // job file (/JOB) brings options this does not see (the second security review of #551).
  // A native program gets a switch with its quotes taken off, so a quoted /MOV is a switch too; a switch not known to
  // be harmless, and an argument only the run can tell, are refused, and a log switch writes its file (the third review).
  if (prog === 'robocopy' || prog === 'xcopy') {
    if (rest.some((w) => w.t.includes(DYN))) throw new Error(`${prog} with an argument only the run can tell`);
    const isSwitch = (w) => w.t.startsWith('/');
    if (rest.slice(0, 2).some(isSwitch)) throw new Error(`${prog} with a switch before its folders`);
    const [from, to] = rest.slice(0, 2).map((w) => psPath(w.t).replace(/\/+$/, ''));
    const logs = [];
    for (const s of rest.slice(2).filter(isSwitch).map((w) => w.t)) {
      const log = /^\/(?:uni)?log\+?:(.+)$/i.exec(s);
      if (prog === 'robocopy' && log) { logs.push(log[1]); continue; }
      if (!(prog === 'robocopy' ? ROBOCOPY_SWITCHES : XCOPY_SWITCHES).test(s)) throw new Error(`${prog} ${s}`);
    }
    const moved = prog === 'robocopy' && rest.slice(2).some((w) => /^\/mov(e)?$/i.test(w.t)) && from !== undefined ? [`${from}/*`] : [];
    return done([], [...writes, `${to ?? '.'}/*`, ...moved, ...logs]);
  }
  if (PS_WIN_UNSEEN.has(prog)) { extra.push(`what ${prog} writes`); return done([], writes); }
  if (prog === 'pwsh' || prog === 'powershell') {
    for (let k = 0; k < rest.length; k++) {
      const w = rest[k].quoted ? '' : rest[k].t.toLowerCase();
      if (/^[-/]e(c|n|nc|nco|ncod|ncode|ncoded|ncodedc|ncodedco|ncodedcom|ncodedcomm|ncodedcomma|ncodedcomman|ncodedcommand)?$/.test(w)) throw new Error('an encoded command');
      if (/^[-/](c|co|com|comm|comma|comman|command)$/.test(w)) {
        const text = rest.slice(k + 1).map((x) => x.t).join(' ');
        if (text.includes(DYN)) throw new Error('a nested command only the run can tell');
        out.push(...psCommands(text, depth + 1, extra));
        return done([], writes);
      }
      if (/^[-/](wd|workingdirectory)$/.test(w)) throw new Error('a nested shell in another folder');
      if (/^[-/]/.test(w) && !/^[-/](f|file)$/.test(w)) { if (/^[-/](ex|executionpolicy|of|outputformat|if|inputformat|w|windowstyle|config|configurationname|settingsfile|custompipename)$/.test(w)) k++; continue; }
      extra.push(`what ${prog} runs`);
      return done([], writes);
    }
    return done([], writes);
  }
  if (prog === 'cmd') { extra.push('what cmd runs'); return done([], writes); }
  if (SHELLS.has(prog)) {
    const k = rest.findIndex((w) => /^-[a-z]*c[a-z]*$/i.test(w.t));
    if (k >= 0 && rest[k + 1]) { out.push(...shellCommands(rest[k + 1].t, null, {}, depth + 1, {}, true)); return done([], writes); }
  }
  return done(ws.filter((w) => !w.comma).map((w) => w.t), writes);
}
function psWrites(command) {
  const extra = [];
  const found = writesOf(psCommands(command, 0, extra), command, {});
  found.unknown.push(...extra);
  return found;
}

// scope on a Bash call (#209, #210): every target the command writes is judged as a Write to it would be.
// A read-only role is also denied a target only the run can tell and a git command that changes the
// tree; a writing role is not, since its lane check at Stop still sees what the command did.
if (scopeBash) {
  const { command, actor, ruleArgs, shell } = scopeBash;
  let found;
  try { found = shell === 'powershell' ? psWrites(command) : bashWrites(command); } catch (e) {
    deny(`${actor} may not run this command: it is too involved to read (${e.message}), so what it writes cannot be checked against its lane. Write it more simply.`);
  }
  // A file git ignores (a test log, a coverage report) is no change the lane check would see either.
  // The git directory is never exempt, nor is the installed team. Only a path inside the repo reaches git's argument list, after --.
  const ignored = (abs) => {
    const rel = repoRel(abs);
    return rel !== null && !inGitDir(abs) && !isInstalledFile(abs) && git(root, 'check-ignore', '-q', '--', rel) !== null;
  };
  const outside = found.targets.flatMap((t) => { const why = laneProblem(actor, ruleArgs, t.abs, t.shown, true, t.keeps); return why ? [{ ...t, why }] : []; });
  // Asked of git a hundred at a time, since a loop may name hundreds; one it did not list by the name given is asked alone.
  const rels = outside.map((t) => repoRel(t.abs)).filter((rel) => rel !== null); const listed = new Set();
  if (rels.length > 1) for (let k = 0; k < rels.length; k += 100) for (const l of (git(root, 'check-ignore', '--', ...rels.slice(k, k + 100)) ?? '').split('\n')) listed.add(l.trim());
  for (const { abs, why } of outside) {
    if (!(listed.has(repoRel(abs)) && !inGitDir(abs) && !isInstalledFile(abs)) && !ignored(abs)) deny(`${why} (The Bash command writes it; the hook read the command and did not run it.)`);
  }
  if (ruleArgs[0] === 'none' && found.unknown.length) {
    deny(`${actor} is a read-only role and writes no files: this command writes to ${found.unknown[0]}, which only the run can tell. `
      + 'Run it without the write, or report what should change instead.');
  }
  if (ruleArgs[0] === 'none' && found.tree.length) {
    deny(`${actor} is a read-only role and writes no files: \`${found.tree[0]}\` changes the working tree or the history. Report what should change instead.`);
  }
  process.exit(0);
}
// Words, with only a command separator (; & | newline) as a boundary between them: anything else the
// shell drops or substitutes, such as `` or $(...), still leaves git next to its subcommand.
const SEP = '\0';
const flatWords = (command) => command.split(/([;&|\n]+)|[\s(){}<>`"'$!]+/).filter((t) => t !== undefined && t !== '').map((t) => (/^[;&|\n]+$/.test(t) ? SEP : t));
function historyWords(words) {
  const simple = (k) => { const end = words.indexOf(SEP, k); return words.slice(k, end < 0 ? undefined : end); };
  for (let i = 0; i < words.length; i++) {
    const prog = programOf(words[i]);
    if (FORGE_CLIS.has(prog)) return prog;
    if (PACKAGE_MANAGERS.has(prog) && simple(i + 1).includes('publish')) return `${prog} publish`;
    if (prog !== 'git') continue;
    const j = afterGitOptions(words, i);
    const sub = words[j];
    if (sub === undefined || sub === SEP) continue;
    if (sub.includes(DYN)) return 'git with a subcommand known only at run time';
    if (sub === 'branch' && simple(j + 1).every((w) => BRANCH_READ_ONLY.has(w))) continue;
    if (HISTORY_SUBCOMMANDS.has(sub)) return `git ${sub}`;
    if (sub === 'checkout' && !simple(j + 1).includes('--')) return 'git checkout';
    // A word git does not know as a command may be the value of an option this list lacks
    // (git --attr-source x push): the next words are then the subcommand.
    if (!GIT_READ_COMMANDS.has(sub)) {
      const next = simple(j + 1).slice(0, 2).find((w) => HISTORY_SUBCOMMANDS.has(w));
      if (next) return `git ${next}`;
    }
  }
  // A program only known at run time ($TOOL, a substitution) given a history or forge command.
  for (let i = 0; i + 1 < words.length; i++) {
    if (words[i].includes(DYN) && RUN_TIME_SUSPECT.has(words[i + 1])) return 'a program known only at run time';
  }
  return null;
}
const GIT_READ_COMMANDS = new Set(['status', 'diff', 'log', 'show', 'add', 'mv', 'rm', 'restore', 'reset', 'grep', 'blame', 'annotate',
  'ls-files', 'ls-tree', 'rev-parse', 'rev-list', 'describe', 'config', 'init', 'apply', 'format-patch', 'shortlog', 'cat-file',
  'hash-object', 'check-ignore', 'check-attr', 'help', 'version', 'var', 'reflog', 'show-ref', 'for-each-ref', 'name-rev',
  'merge-base', 'diff-tree', 'diff-files', 'diff-index', 'count-objects', 'fsck', 'archive', 'clean', 'checkout', 'worktree',
  'range-diff', 'whatchanged', 'cherry', 'interpret-trailers', 'check-ref-format', 'stage']);
const RUN_TIME_SUSPECT = new Set([...HISTORY_SUBCOMMANDS, 'pr', 'mr', 'release', 'api', 'repo', 'publish', 'pull-request']);
function historyCommand(command) {
  if (typeof command !== 'string') return null;
  const flat = historyWords(flatWords(command));
  if (flat) return flat;
  let read;
  // A command this reading cannot finish is denied, not let through: the hook fails closed here.
  try { read = readings(command); } catch (e) { return `a command the hook could not read (${e?.message ?? e})`; }
  // The fast track's start record and accepted record decide the end check; a shell write could reset them.
  const state = /\.git[\\/]+speckit-team(?![\w.-])/i;
  if (state.test(command) || read.some((ws) => ws.some((w) => state.test(w)))) return "a command on the fast track's state";
  // The flat words keep the old rule that a command which only mentions git push is denied too.
  // Name the program when any reading can; "known only at run time" only when none can.
  const found = read.map(historyWords).filter(Boolean);
  if (found.length) return found.find((f) => !f.includes('known only at run time')) ?? found[0];
  // An alias defined on the command line runs whatever it names, under a name no list can know.
  const alias = (ws) => ws.some((w, k) => programOf(w) === 'git' && ws.slice(k + 1).some((a, n, rest) => /^-c\s*alias\./i.test(a) || (a === '-c' && /^alias\./i.test(rest[n + 1] ?? ''))));
  return [flatWords(command), ...read].some(alias) ? 'git -c alias' : null;
}
function gitCalls(command) {
  const calls = [];
  for (const seg of command.split(/[\n;&|()]+/)) {
    const words = seg.split(/[\s"'`]+/).filter(Boolean);
    for (let i = 0; i < words.length; i++) {
      if (program(words[i]) !== 'git') continue;
      const j = afterGitOptions(words, i);
      if (j < words.length) calls.push({ sub: words[j], args: words.slice(j + 1) });
    }
  }
  return calls;
}
// The same calls as the shell runs them: quotes and variables read, a value only the run can tell left as DYN.
function gitCallsRead(command) {
  let read;
  try { read = readings(command); } catch { return []; } // historyCommand has denied a command that cannot be read
  return read.flatMap((words) => words.flatMap((w, i) => {
    if (programOf(w) !== 'git') return [];
    const end = words.indexOf(SEP, i); const own = words.slice(i, end < 0 ? undefined : end);
    const j = afterGitOptions(own, 0);
    return j < own.length ? [{ sub: own[j], args: own.slice(j + 1) }] : [];
  }));
}
// #632: a command that writes in the git directory, by the folder and path it reaches there, not by its text: the
// run's record is kept there, and so is the configuration that names git's hooks.
function gitDirCommand(command, shell) {
  if (typeof command !== 'string') return null;
  const named = 'a command that writes in the git directory';
  let found;
  // A command not read to its end is refused, as scope refuses it. PowerShell's reader stops at ordinary commands too
  // (splatting, a .NET call), so there only one that names the git directory is.
  try { found = shell === 'powershell' ? psWrites(command) : bashWrites(command); } catch (e) {
    if (shell !== 'powershell') return `a command the hook could not read (${e?.message ?? e})`;
    return /\.git(?![\w-])/i.test(command) ? named : null;
  }
  const glob = (p) => new RegExp(`^${p.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.').replace(/\[[^\]]*\]?/g, '.')}$`, 'i');
  const holds = (abs) => {
    if (inGitDir(abs) || /^\.git(\/|$)/.test(repoRel(abs) ?? '')) return true;
    const c = canonical(abs);
    if (gitDirs.some((d) => d.startsWith(`${c}/`))) return true;
    // A pattern (.g*, .*) is compared with the name it would match in the folder it stands in.
    const parts = c.split('/'); const k = parts.findIndex((p) => /[*?[]/.test(p));
    if (k < 0) return false;
    const re = glob(parts[k]);
    return (parts[k].startsWith('.') || parts[k].startsWith('[')) && gitDirs.some((d) => {
      const own = d.split('/'); return parts.slice(0, k).join('/') === own.slice(0, k).join('/') && own.length > k && re.test(own[k]);
    });
  };
  if (found.targets.some((t) => holds(t.abs))) return named;
  if (!found.unknown.length || shell === 'powershell') return found.unknown.length && /\.git(?![\w-])/i.test(command) ? named : null;
  // What find or xargs hands on is not named: refused when a word leads into the git directory, or when a find that
  // starts above it could hand on something kept there.
  const parsed = shellCommands(command, null, null, 0, {}, true);
  if (parsed.some((c) => [...c, ...(c.writes ?? [])].some((w) => /(^|[\\/])\.git([\\/]|$)/i.test(w) || (!w.includes(DYN) && !w.startsWith('-') && inGitDir(path.resolve(cwd, w)))))) return named;
  if (parsed.some((c) => c.includes('rev-parse') && c.some((w) => /^--(absolute-)?git-/.test(w)))) return named;
  // What a find's tests leave out is not worked out here: started in the folder it means, it needs none.
  return found.finds.some((r) => r === null || holds(r)) ? 'a find that starts above the git directory and hands what it finds to a command that writes (start it in the folder you mean: find src ...)' : null;
}
function treeCommand(command, start) {
  if (typeof command !== 'string') return null;
  const wholesale = (w) => {
    if (w === '.' || w === '..' || w.includes(DYN) || w.endsWith('/') || /[*?[]/.test(w) || w.startsWith(':')) return true;
    try { if (fs.statSync(path.resolve(cwd, w)).isDirectory()) return true; } catch { /* not an existing path */ }
    const rel = repoRel(w);
    return rel !== null && Object.prototype.hasOwnProperty.call(start.dirty, rel);
  };
  for (const { sub, args } of [...gitCalls(command), ...gitCallsRead(command)]) {
    const reset = sub === 'reset' && ['--hard', '--merge'].find((name) => args.some((a) => longIs(a, name, 3)));
    if (reset) return `git reset ${reset}`;
    if (sub === 'reset' && args.some((a) => a.includes(DYN))) return 'git reset with a word known only at run time';
    if (sub === 'clean' || sub === 'checkout-index' || sub === 'read-tree') return `git ${sub}`;
    if ((sub === 'checkout' || sub === 'restore') && args.some((a) => longIs(a, '--pathspec-from-file', 13))) return `git ${sub} --pathspec-from-file`;
    let paths = null;
    if (sub === 'checkout' && args.includes('--')) paths = args.slice(args.indexOf('--') + 1);
    else if (sub === 'restore') {
      const dd = args.indexOf('--');
      if (dd >= 0) paths = args.slice(dd + 1);
      else paths = args.filter((a, k) => !a.startsWith('-') && !['-s', '--source'].includes(args[k - 1]));
    }
    const hit = paths?.find(wholesale);
    if (hit !== undefined) return `git ${sub === 'checkout' ? 'checkout --' : 'restore'} ${hit.replaceAll(DYN, '$(...)')}`;
  }
  return null;
}

// Step 6 of the patch PreToolUse path: a command that only restores protected files (contracts/hook-cli.md).
function restoreAllowed(command, start, m) {
  if (typeof command !== 'string' || /[;&|`$<>\n\r]/.test(command)) return false;
  const w = command.trim().split(/\s+/);
  const entry = (word, isNew) => { const rel = repoRel(word); return rel !== null && m.protectedChanged.some((e) => e.path === rel && e.isNew === isNew); };
  if (w[0] === 'rm') {
    let k = 1;
    if (w[k] === '-f') k++;
    if (w[k] === '--') k++;
    const paths = w.slice(k);
    return paths.length > 0 && paths.every((p) => !p.startsWith('-') && entry(p, true));
  }
  if (w[0] !== 'git') return false;
  if (w[1] === 'reset') return m.committed && w.length === 4 && w[2] === '--soft' && !w[3].startsWith('-');
  const args = w.slice(2);
  let paths;
  if (w[1] === 'checkout') {
    const dd = args.indexOf('--');
    if (dd < 0 || dd > 1 || (dd === 1 && args[0].startsWith('-'))) return false;
    paths = args.slice(dd + 1);
  } else if (w[1] === 'restore') {
    paths = [];
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (a === '--') { paths.push(...args.slice(k + 1)); break; }
      if (a === '-s') { k++; continue; }
      if (a.startsWith('--source=') || a === '--staged' || a === '--worktree') continue;
      if (a.startsWith('-')) return false;
      paths.push(a);
    }
  } else return false;
  return paths.length > 0 && paths.every((p) => entry(p, false));
}

// #213: the commands that undo patcher's changes since `sha` and nothing else: measure() leaves out
// protected files (the end check makes patcher restore those) and files uncommitted at the start, which
// hold the developer's own work. A path the start commit lacks is removed by git restore too. Single
// quotes for a POSIX shell, the Bash tool's. Kept in patch-undo.json and named in the failure messages;
// the hook never runs them, and the skill asks first. null: none.
const shellQuote = (p) => `'${p.replace(/'/g, "'\\''")}'`;
function undoCommand(sha, m) {
  const tracked = m.changed.filter((rel) => !m.untracked.includes(rel));
  return [
    tracked.length ? `git restore --source=${sha} --staged --worktree -- ${tracked.map(shellQuote).join(' ')}` : null,
    m.untracked.length ? `rm -f -- ${m.untracked.map(shellQuote).join(' ')}` : null,
  ].filter(Boolean).join(' && ') || null;
}
// #462: patcher's own changes since `sha` as one patch (the files undoCommand would take back, so never the developer's
// uncommitted work), for /speckit-team to start from after an ESCALATE. `git diff --no-index` exits 1 when the files
// differ, so its output is taken from the error. null when there is nothing, or git cannot make it.
function draftPatch(sha, m) {
  const raw = (args) => {
    try { return execFileSync('git', ['-c', 'core.quotepath=off', ...args], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 << 20 }); } catch (e) { return typeof e?.stdout === 'string' && e.status === 1 ? e.stdout : null; }
  };
  const tracked = m.changed.filter((rel) => !m.untracked.includes(rel));
  const parts = [tracked.length ? raw(['diff', '--binary', sha, '--', ...tracked]) : '',
    ...m.untracked.map((rel) => raw(['diff', '--no-index', '--binary', '--', '/dev/null', rel]))];
  if (parts.some((p) => p === null)) return null;
  const text = parts.join('');
  return text.trim() ? text : null;
}
const undoSentence = (sha, m) => {
  const undo = undoCommand(sha, m);
  return undo ? ` To undo only patcher's changes, run: ${undo}. Ask the developer first: it discards them.` : '';
};

// The end of a fast-track run (contracts/hook-cli.md "End of run"). Exits.
// #243: the exemption line of patcher's report for a production change with no test (twin: agents/patcher.md, the skill).
const NO_TEST_LINE = /^[\s*>#-]*No test:[ \t]*\S/im;

function endCheck(start, viaHandback, key, acceptedFile, undoFile) {
  const s12 = start.sha.slice(0, 12);
  let m;
  try { m = measure(start); } catch (e) {
    emit({ systemMessage: `speckit-team: fast-track check could not run for ${who}: ${e?.message ?? e}.` });
  }
  const refuse = (reason) => (viaHandback ? deny(reason) : block(reason));
  if (m.protectedChanged.length) {
    refuse(`Fast track: ${who} changed protected files: `
      + m.protectedChanged.map((e) => (e.isNew ? `${e.path} (new: delete it)` : `${e.path} (git checkout ${s12} -- ${e.path})`)).join(', ')
      + '. Restore them, then finish. The hook changes nothing itself.');
  }
  if (m.committed) {
    refuse(`Fast track: ${who} committed (${m.lines} lines in ${m.files} files since ${s12}). The fast track never commits; /speckit-patch commits after this check. `
      + `Run git reset --soft ${s12} so the work stays uncommitted, then finish.`);
  }
  // The end record (#213, #221): what takes the run back, and what the end check decided and why. A
  // SubagentStop message reaches only patcher's own transcript, never the main session, so the skill reads
  // these from a file next to the accepted record. Written before the message goes out, in its words.
  const end = (outcome, message) => {
    // #462: a run not accepted keeps patcher's work as a patch beside the record.
    const draftFile = path.join(path.dirname(undoFile), 'patch-draft.patch');
    const patch = outcome === 'accepted' ? null : draftPatch(start.sha, m);
    if (patch) fs.writeFileSync(draftFile, patch); else fs.rmSync(draftFile, { force: true });
    writeJson(undoFile, { key, sha: start.sha, undo: undoCommand(start.sha, m), draft: patch ? fwdPath(draftFile) : null, outcome, message, at: new Date().toISOString() });
    emit({ systemMessage: message });
  };
  const team = teamChanged(start.team);
  if (team.length) {
    end('failed', `fast track FAILED: installed agent team files changed during the run: ${team.map((t) => `${TEAM_DIR}/${t}`).join(', ')}. `
      + 'The fast track cannot restore them, and cannot tell a change patcher made from a setting Claude Code or you saved. '
      + 'The end check did not accept the run, so /speckit-patch commits nothing and opens no pull request; the work is uncommitted in the working tree. '
      + 'Check those files (if an agent, hook or skill file changed, reinstall the team with node install.mjs from the speckit-agents checkout), then run the change again.'
      + undoSentence(start.sha, m));
  }
  // A push cannot be taken back by the agent, so this fails the run rather than blocking the stop.
  const moved = remotesChanged(start.remotes);
  if (moved.length) {
    end('failed', `fast track FAILED: remote-tracking refs changed during the run: ${moved.join(', ')}. `
      + 'A push or a fetch happened, which the fast track never does, so the end check did not accept the run: /speckit-patch commits nothing and opens no pull request; the work is uncommitted in the working tree. '
      + 'Check the remote for a pushed branch or a pull request before you run the change again.'
      + undoSentence(start.sha, m));
  }
  if (m.lines > PATCH_LINES || m.files > PATCH_FILES || m.binary.length || m.dirtyTouched.length) {
    end('stopped', `fast track stopped: ${m.lines} changed production lines in ${m.files} files (limit ${PATCH_LINES} lines, ${PATCH_FILES} files)`
      + (m.binary.length ? `; binary production files: ${m.binary.join(', ')}` : '')
      + (m.dirtyTouched.length ? `; changed although they had uncommitted changes when the run started: ${m.dirtyTouched.join(', ')}` : '')
      + '. Nothing was committed; the work is uncommitted in the working tree. Use /speckit-team for this change.'
      + undoSentence(start.sha, m));
  }
  // #243: a change in behaviour comes with its regression test (patcher's Process 2). The hook cannot tell a
  // behaviour change from a typo, so a production change with no test file in the run is stopped, unless the
  // report says why it has none: a line `No test: <reason>`. A docs-only change has no production lines to check.
  const tests = testsAt(start.sha);
  const repText = reportText(viaHandback);
  const noTestExempt = NO_TEST_LINE.test(repText) || (!viaHandback && readState(handbackFile(key))?.noTest === true);
  if (m.lines > 0 && !m.changed.some((rel) => tests.isTest(rel)) && !noTestExempt) {
    end('stopped', `fast track stopped: ${m.lines} changed production lines and no test file changed. A change in behaviour needs a regression test, shown failing. `
      + 'If the change has no behaviour (a typo, a comment, a config value), the report says so in a line `No test: <reason>`. '
      + 'Nothing was committed; the work is uncommitted in the working tree. Write the test or add that line, then run the change again.'
      + undoSentence(start.sha, m));
  }
  // #489: block accidental secret or credential patterns in changed files at patch Stop.
  const patchSecrets = secretsInFiles(m.changed);
  if (patchSecrets.length) {
    refuse(`Fast track: ${who} added secret or credential patterns in: ${patchSecrets.join(', ')}. `
      + 'Remove the hardcoded secret or .env file before finishing.');
  }
  // #486: a patcher run that edited files via Write/Edit and reports DONE without a Bash test run after the edit is sent back once.
  const patchUntested = path.join(stateDir, 'patch', `${key}.untested.json`);
  const patchAsked = path.join(stateDir, 'patch', `${key}.untested-asked`);
  const repWord = lastWord(repText);
  if (m.lines > 0 && !noTestExempt && repWord !== 'FAILED' && repWord !== 'ESCALATE') {
    const u = readState(patchUntested);
    if (u?.file && !fs.existsSync(patchAsked)) {
      writeJson(patchAsked, {});
      fs.rmSync(patchUntested, { force: true });
      refuse(`Fast track: ${u.file} was modified after your last Bash test run. Run the tests on the final code before finishing.`);
    }
  }
  fs.rmSync(patchUntested, { force: true });
  fs.rmSync(patchAsked, { force: true });
  writeJson(acceptedFile, { key, sha: start.sha, files: m.changed, untracked: m.untracked, lines: m.lines, filesTouched: m.files, at: new Date().toISOString() });
  end('accepted', `fast track: ${m.lines} of ${PATCH_LINES} production lines, ${m.files} of ${PATCH_FILES} production files (tests and docs not counted). The end check accepted the run.`);
}

// #72, the structural option. A Bash command the hook lets through runs with git's network transports
// switched off, in the environment's config scope above every config file, so a push or fetch from a
// script, a package script, an alias or a string built at run time fails too. Paths on disk keep git's
// default. Claude Code checks each part of the rewritten command against the user's rules: the export
// line needs a rule of its own, or every command the user allowed would ask again (2.1.296: "The
// following part requires approval: export ..."; deny rules still matched). So it is rewritten in
// bypassPermissions, where no rule is consulted, and in any other mode only while the installed
// settings.json allows this exact line, which install.mjs writes (#122). Twin: NO_NETWORK in install.mjs.
const NO_NETWORK = [['protocol.allow', 'never'], ['protocol.file.allow', 'user'],
  ...['git', 'ssh', 'http', 'https', 'ext'].map((p) => [`protocol.${p}.allow`, 'never'])];
// #123: a forge's API does not go through git. gh and glab read their stored login through their
// config folder; one that does not exist names no host, so a script's `gh pr merge` or `gh api` stops
// for lack of a login before any request. Relative, so the line, and install.mjs's exact rule for it,
// are the same on every machine. #138: a token in the environment, as in CI, skips the stored login,
// so the forge CLIs' token variables are set to empty, which gh and glab read as unset (owner
// decision: a test suite that reads them sees none under patcher). `gh auth token`, which reads the
// keyring directly (gh 2.89), still works. #140: glab creates its config folder on its first run, and
// wrote one that only did not exist yet into the user's repository. Its folder is a name longer than
// the 255 bytes a path component may have, which cannot be created on Linux, macOS or Windows, from any
// working directory: glab 1.123.0 then stops before any request. gh 2.89 on Linux refuses to start at
// all with that name. #155: gh's folder, relative, was one a repository could commit, handing gh a
// login. It ends in `.git`, a path part git refuses to track at any depth, so no checkout holds it; its
// parent need not exist, so it also names nothing in a worktree, where `.git` is a file (under
// `.git/...` gh 2.89 on Linux does not start there). Twin: NO_FORGE_LOGIN in install.mjs.
const NO_GLAB_DIR = '.speckit-no-forge-login'.padEnd(256, '-');
const NO_FORGE_LOGIN = [['GH_CONFIG_DIR', '.speckit-no-forge-login/.git'], ['GLAB_CONFIG_DIR', NO_GLAB_DIR],
  ...['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'GITLAB_TOKEN', 'GITLAB_ACCESS_TOKEN', 'OAUTH_TOKEN'].map((k) => [k, ''])];
const allowedExactly = (line) => {
  let s; try { s = JSON.parse(readOr(path.join(TEAM_DIR, 'settings.json'), 'null')); } catch { return false; }
  return Array.isArray(s?.permissions?.allow) && s.permissions.allow.includes(`Bash(${line})`);
};
function letThrough() {
  const ti = input.tool_input || {};
  if (input.tool_name !== 'Bash' || typeof ti.command !== 'string') process.exit(0);
  // Pairs the environment already passes keep their numbers; these follow them.
  const n = Number(process.env.GIT_CONFIG_COUNT);
  const from = Number.isInteger(n) && n > 0 ? n : 0;
  const pairs = NO_NETWORK.map(([k, v], i) => `GIT_CONFIG_KEY_${from + i}=${k} GIT_CONFIG_VALUE_${from + i}=${v}`).join(' ');
  const line = `export GIT_CONFIG_COUNT=${from + NO_NETWORK.length} ${pairs} ${NO_FORGE_LOGIN.map(([k, v]) => `${k}=${v}`).join(' ')}`;
  if (input.permission_mode !== 'bypassPermissions' && !allowedExactly(line)) process.exit(0);
  emit({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { ...ti, command: `${line}\n${ti.command}` } } });
}

if (mode === 'patch') {
  const acceptedFile = path.join(ownGitDir, 'speckit-team', 'patch-accepted.json');
  const undoFile = path.join(path.dirname(acceptedFile), 'patch-undo.json');
  const viaHandback = event === 'PreToolUse' && input.tool_name === 'SubagentHandback';
  const isEnd = viaHandback || event !== 'PreToolUse';
  const key = keyOf(agentId ?? str(input.session_id));
  // Every call removes the accepted record and the undo record: each stands only while the last call was an end check.
  fs.rmSync(acceptedFile, { force: true });
  fs.rmSync(undoFile, { force: true });
  if (!key) noDecision('no agent_id or session_id to keep the start record under');
  // #354: a tool call is new work, so its report is a new one: the last handback's `No test:` line no longer counts.
  if (!isEnd) fs.rmSync(handbackFile(key), { force: true });
  const f = patchFile(key);
  if (isEnd && !fs.existsSync(f)) process.exit(0);
  // #444: a read-only tool right after a read-only tool that passed every check changes nothing the checks
  // measure, so it skips them (about 60 ms of git on Windows). Any other call removes the mark first, so what a
  // Bash or write call changed is measured at the next call; the end check always measures.
  // #449: that holds while a call that writes runs alone in its message. Claude Code runs a Bash call beside
  // reads only when it judges the command read-only, and then a read's hook can write the mark after the
  // command's hook removed it. A writing command it misjudged would be measured at the next call that is not a
  // read, or at the end. Pinned in test/e2e.test.mjs; the commands tried are in docs/measurements.md.
  const readOnly = !isEnd && ['Read', 'Grep', 'Glob', 'LS'].includes(input.tool_name);
  const cleanFile = path.join(stateDir, 'patch-clean', path.basename(f));
  if (readOnly && fs.existsSync(cleanFile) && fs.existsSync(f)) letThrough();
  fs.rmSync(cleanFile, { force: true });
  if (viaHandback) writeJson(handbackFile(key), { noTest: NO_TEST_LINE.test(reportText(true)), at: new Date().toISOString() });
  if (!fs.existsSync(f)) {
    const sha = git(root, 'rev-parse', 'HEAD');
    if (!sha) deny('Fast track: this repo has no commit to measure the change from. Commit first, or use /speckit-team.');
    const changed = changedSince('HEAD');
    if (!changed) deny(`Fast track: the budget cannot be measured: ${UNLISTED}. Report this and stop.`);
    const dirty = Object.fromEntries(changed.map((rel) => [rel, stateOf(rel)]));
    fs.mkdirSync(path.dirname(f), { recursive: true });
    // #444: the start commit's test patterns and whether it is this repo, read once instead of on every call.
    const testPaths = git(root, 'cat-file', 'blob', `${sha}:.specify/test-paths`) ?? '';
    try { fs.writeFileSync(f, JSON.stringify({ sha, dirty, team: teamState(), remotes: remoteRefs(), testPaths, own: isOwnRepo(sha), at: new Date().toISOString() }, null, 1), { flag: 'wx' }); } catch { /* written by a parallel call */ }
  }
  const start = readState(f);
  const plain = (o) => o && typeof o === 'object' && !Array.isArray(o);
  if (!plain(start) || typeof start.sha !== 'string' || !/^[0-9a-f]{40,64}$/.test(start.sha) || !plain(start.dirty)
    || !plain(start.team) || !Object.values(start.team).every((v) => v === null || (typeof v === 'string' && HEX64.test(v)))
    || !plain(start.remotes) || !Object.values(start.remotes).every((v) => typeof v === 'string' && /^[0-9a-f]{40,64}$/.test(v))
    || !Object.values(start.dirty).every((v) => v === null || (typeof v === 'string' && HEX64.test(v)))
    || git(root, 'cat-file', '-e', `${start.sha}^{commit}`) === null) {
    if (isEnd) emit({ systemMessage: `speckit-team: fast-track check could not run for ${who}: ${f} is unreadable or names a commit this repo does not have.` });
    deny(`Fast track: the budget cannot be measured: ${f} is unreadable or names a commit this repo does not have. `
      + 'Report this; the user deletes the file to start over.');
  }
  if (typeof start.own === 'boolean' && !ownRepo.has(start.sha)) ownRepo.set(start.sha, start.own);
  if (typeof start.testPaths === 'string' && !testsAtMemo.has(start.sha)) {
    const t = parseTestPaths(start.testPaths);
    testsAtMemo.set(start.sha, { isTest: t.isTest, bad: t.bad });
  }
  const bad = testsAt(start.sha).bad;
  if (bad) {
    if (isEnd) emit({ systemMessage: `speckit-team: fast-track check could not run for ${who}: ${bad} (as committed at ${start.sha.slice(0, 12)}).` });
    deny(`Fast track: the budget cannot be measured: ${bad} (as committed at ${start.sha.slice(0, 12)}). `
      + 'Report this to the user, who fixes and commits the file, then starts a new run.');
  }
  if (isEnd) endCheck(start, viaHandback, key, acceptedFile, undoFile);
  // #444: the protected-path check `scope protected` made in a second process.
  const wti = input.tool_input || {};
  const isWrite = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(input.tool_name);
  const wrote = isWrite ? str(wti.file_path ?? wti.notebook_path) : null;
  // 011 FR-008: a write call of another host can name several files; each is checked like the one.
  const wroteMore = isWrite ? morePaths(wti) : [];
  if (wroteMore === null) deny('Fast track: the paths of this call cannot be read (tool_input.file_paths is not a list of paths). Report this; nothing was written.');
  const wrotePaths = [...(wrote ? [wrote] : []), ...wroteMore];
  for (const p of wrotePaths) { const w = laneProblem(who, ['protected'], path.resolve(cwd, p), p, false); if (w) deny(w); }
  const moved = remotesChanged(start.remotes);
  if (moved.length) {
    deny(`Fast track: remote-tracking refs changed during the run: ${moved.join(', ')}. A push or a fetch happened, which the fast track never does. `
      + 'Stop and report ESCALATE; the developer checks the remote.');
  }
  const ti = input.tool_input || {};
  for (const given of wrotePaths) {
    const rel = repoRel(given);
    const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
    const hit = rel === null ? undefined : Object.keys(start.dirty).find((k) => same(k, rel));
    if (hit) {
      deny(`Fast track: ${hit} had uncommitted changes when the run started. They are the developer's work, so the fast track leaves the file alone. `
        + 'If the change needs this file, report ESCALATE; the developer commits or stashes that work first, or uses /speckit-team.');
    }
    if (!rel || !isDoc(rel)) {
      try { writeJson(path.join(stateDir, 'patch', `${key}.untested.json`), { file: rel ?? str(given), at: new Date().toISOString() }); } catch { /* non-blocking */ }
    }
  }
  if (input.tool_name === 'Bash') {
    const cmd = ti.command;
    const h = historyCommand(cmd);
    if (h) {
      deny(`Fast track: ${who} may not run ${h}: the fast track never commits, pushes or opens a pull request; /speckit-patch does that after the end-of-run check accepts the run. `
        + 'Change the working tree only, run the tests, and report DONE, FAILED or ESCALATE.');
    }
    const t = treeCommand(cmd, start);
    if (t) {
      deny(`Fast track: ${who} may not run ${t}: it can overwrite or delete files that had uncommitted changes when the run started, which are the developer's work. `
        + 'Restore a file by naming it (git checkout <sha12> -- <file>); never ., a folder or a pattern. If that is not enough, report ESCALATE.');
    }
    const g = gitDirCommand(cmd, input.tool_shell);
    if (g) {
      deny(`Fast track: ${who} may not run ${g}: the run's record and the repository's configuration are kept there, and the end-of-run check reads them. `
        + 'Change the working tree only, run the tests, and report DONE, FAILED or ESCALATE.');
    }
    fs.rmSync(path.join(stateDir, 'patch', `${key}.untested.json`), { force: true });
  }
  let m;
  try { m = measure(start); } catch (e) {
    deny(`Fast track: the budget cannot be measured: ${e?.message ?? e}. Report this; the user starts a new run.`);
  }
  const pending = m.protectedChanged.length > 0 || m.committed;
  if (m.lines > PATCH_LINES || m.files > PATCH_FILES || m.binary.length || m.dirtyTouched.length) {
    if (input.tool_name === 'Bash' && restoreAllowed(ti.command, start, m)) letThrough();
    deny(`Fast-track budget exceeded: ${m.lines} changed production lines in ${m.files} files (limit ${PATCH_LINES} lines, ${PATCH_FILES} files)`
      + (m.binary.length ? `; binary production files are not allowed: ${m.binary.join(', ')}` : '')
      + (m.dirtyTouched.length ? `; changed or committed although they had uncommitted changes when the run started, so the change cannot be measured: ${m.dirtyTouched.join(', ')}` : '')
      + '. Tests and docs do not count. Stop: leave the work uncommitted and report ESCALATE; the developer re-runs the change with /speckit-team.'
      + (pending ? ` First restore the protected files, naming each one (git checkout ${start.sha.slice(0, 12)} -- <file>, or rm <file> for a new file), and undo any commit (git reset --soft ${start.sha.slice(0, 12)}).` : ''));
  }
  // 011 US5-1: a call that names several files is counted before it writes: the production files it would add to
  // those already changed. One file a call is counted as before, by the next call's measurement.
  if (wrotePaths.length > 1) {
    const tests = testsAt(start.sha);
    const isProd = (rel) => !isProtected(rel, start.sha) && !tests.isTest(rel) && !isDoc(rel);
    const named = [...new Set(wrotePaths.map((p) => repoRel(p)).filter((rel) => rel && isProd(rel)))];
    const added = named.filter((rel) => !m.changed.includes(rel));
    if (m.files + added.length > PATCH_FILES) {
      deny(`Fast-track budget exceeded: this call names ${named.length} production files, ${m.files + added.length} with those already changed (limit ${PATCH_FILES} files). `
        + 'Nothing was written. Tests and docs do not count. If the change needs them all, report ESCALATE; the developer re-runs it with /speckit-team.');
    }
  }
  if (readOnly) { fs.mkdirSync(path.dirname(cleanFile), { recursive: true }); fs.writeFileSync(cleanFile, ''); }
  letThrough();
}
