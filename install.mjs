#!/usr/bin/env node
// Installs the Spec Kit agent team into a Claude Code config directory. See README.md.
//
//   node install.mjs                 install or update (idempotent)
//   node install.mjs --uninstall     remove everything this installer put there
//   node install.mjs --dry-run       print what would change, write nothing
//   node install.mjs --force         overwrite same-named agents it did not install (backs them up)
//   node install.mjs --claude-dir D  target D instead of $CLAUDE_CONFIG_DIR or ~/.claude
//   node install.mjs --host codex    install for Codex CLI instead (experimental, feature 011): nine agents as
//                                    agents/<role>.toml, the three skills, the hook scripts and its entries in
//                                    hooks.json, into $CODEX_HOME or ~/.codex. Takes --uninstall, --dry-run and
//                                    --force; the board and fork options are Claude Code's and are refused.
//                                    --models NAME puts that model of the host's own on every agent, NAME,NAME2 the
//                                    second one on architect and spec-auditor, and default none, so that they run
//                                    on the session's; later reruns keep it (#634)
//   node install.mjs --host codex --codex-dir D   target D instead; <repo>/.codex installs for that repository alone,
//                                    which Codex loads once it trusts the project (#636)
//   node install.mjs --host antigravity
//                                    install for Antigravity CLI instead (experimental, feature 011): nine agents as
//                                    agents/<role>.md with a hooks file beside each, the three skills, the hook
//                                    scripts and one group in hooks.json, into ~/.gemini/config. The same options
//                                    as for codex
//   node install.mjs --host antigravity --antigravity-dir D   target D instead; <repo>/.agents for that repository alone
//   node install.mjs --board         also install the speckit-board mod; later reruns keep it
//   node install.mjs --no-board      remove the speckit-board mod (only if this installer installed it), keep the team
//   node install.mjs --no-fork       turn Claude Code's fork subagents off for every project, so
//                                    the team's agents run in the foreground; later reruns keep it
//   node install.mjs --fork          remove what --no-fork wrote
//   node install.mjs --models default|sonnet|opus|fast
//                                    which model each agent runs on: default as shipped (opus on architect
//                                    and spec-auditor, sonnet on the rest), sonnet or opus on every agent, or
//                                    fast: sonnet on every agent, and the hook puts stub passes and dictated
//                                    architect revisions on haiku; later reruns keep it (#429)
//
// Any other argument is refused before anything is written.
//
// What gets installed: nine subagents, three skills, eight role skills (speckit-role-<role>), one hook script with its drift check, the shipped modules (speckit-modules/), and settings.json gates
// (PreToolUse, UserPromptExpansion, SubagentStart for the nine roles to record start and inject project context,
// and PostToolUse on Agent to relay what a subagent's hooks said to the main session).
//
// Then, in Claude Code (slash commands you type in a session, not installer flags):
//   /speckit-team <request>                   the pipeline, with the full team
//   /speckit-team --security <request>        opts in the security agent (spec review and result review)
//   /speckit-team --load-test <request>       opts in the load-tester (measures the load surface after green)
//   /speckit-team --project <name> <request>  runs with the standing context from .specify/projects/<name>/
//   /speckit-team --module <names> <request>  hands each module (.specify/modules/<name>.md, or a shipped one
//                                             such as jira) to the roles it names (feature 014)
//   /speckit-team --team <roles> <request>    only the roles you name, comma-separated, from product-owner,
//                                             architect, spec-auditor, test-writer, implementer, load-tester,
//                                             spec-gatekeeper, security-reviewer
//   /speckit-team --team build <request>     test-writer, implementer, spec-gatekeeper; --team lite adds
//                                             product-owner (#464)
//   /speckit-team --team noagents <request>   no agents: the session runs Spec Kit's own commands itself
//   /speckit-team --team skill-agents <request> every role runs as a skill in this session, not a subagent
//                                             (the eight speckit-role-<role> skills, generated from agents/)
//   /speckit-team --team hybrid <request>       product-owner, architect, test-writer and implementer run as
//                                             skills in this session, the gates as agents (#428)
//   /speckit-team --team ? <request>          asks which team runs first; without --team the full team runs
//   /speckit-team --yes <request>             takes every recommendation at the spec and plan stops (#431)
//   /speckit-team --side-by-side <request>    builds [P] slices side by side in worktrees; one at a time otherwise
//   /speckit-patch [--project <name>] <change> the fast track for a small change
//   /speckit-triage <request>                 suggests which of them fits
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SRC = path.dirname(fileURLToPath(import.meta.url));
const MARKER = 'speckit-agents: managed by install.mjs';
// #230: the checkout's build, stamped on every file's marker line, so the hook's `check` can tell an
// install from another checkout, or a second install, from this one. Twin: buildOf() in the hook,
// which computes it for a speckit-agents checkout; held equal by test/install.test.mjs.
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
const VERSION = (() => { try { return JSON.parse(fs.readFileSync(path.join(SRC, 'package.json'), 'utf8')).version ?? '0'; } catch { return '0'; } })();
const BUILD = buildOf(SRC);
const STAMPED = `${MARKER} (speckit-agents ${VERSION}, build ${BUILD})`;
const HOOK_FILE = 'speckit-team.mjs';
// #571, measured 2026-12-13 on Claude Code 2.1.346 and Codex 0.166.0: a hook that outlives its timeout lets the tool
// call through on both hosts, with no word to the agent. The hook's own waits come to a few seconds (a lock, a busy
// rename), but a stalled Windows runner has stretched 15 s of work to 147 s (#329), so the timeout sits far above that.
// A hook that never answers holds the agent this long.
const HOOK_TIMEOUT_S = 120;
// The drift check the hook loads from beside itself at spec-gatekeeper's APPROVED (#228).
const DRIFT_FILE = 'speckit-drift.mjs';// 014: the modules the team ships, installed to <dir>/speckit-modules/ for the hook's `module` mode and `check --module`.
// A checkout without the folder (a partial copy) ships none.
const MODULES = (() => { try { return fs.readdirSync(path.join(SRC, 'modules')); } catch { return []; } })()
  .filter((n) => /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}\.md$/.test(n)).sort();

const AGENTS = ['product-owner', 'architect', 'spec-auditor', 'test-writer', 'implementer', 'load-tester', 'spec-gatekeeper', 'security-reviewer', 'patcher'];
// settings.json gates for the main session. Agent-scoped hooks live in each agent's frontmatter.
const SETTINGS_GATES = [
  // Claude calling the speckit-implement skill itself, and the main session launching an agent (the
  // gate records the launch's Team line there and never decides).
  { event: 'PreToolUse', matcher: 'Skill|Agent' },
  // The user typing /speckit-implement: fires neither UserPromptSubmit nor PreToolUse. The user typing
  // /speckit-team starts a request; typed with --team noagents, it records that no agent runs.
  { event: 'UserPromptExpansion', matcher: 'speckit-implement|speckit\\.implement|speckit-team' },
  // product-owner, architect and the read-only agents have no gate to record where they started, so this
  // does it once, as each starts, for the lane check at their Stop (#88, #412). For all nine roles it also injects the
  // session's project block as the agent's starting context, when the launch named one (007).
  { event: 'SubagentStart', matcher: AGENTS.join('|'), mode: 'start' },
  // What a subagent's hooks said at its Stop reaches only its own transcript; this hands it to the main
  // session once the Agent call returns (#231). Never a decision.
  { event: 'PostToolUse', matcher: 'Agent', mode: 'relay' },
];

const argv = process.argv.slice(2);
const flag = (f) => argv.includes(f);
if (flag('--help') || flag('-h')) {
  const lines = fs.readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n');
  console.log(lines.slice(1, lines.findIndex((l) => l.startsWith('import'))).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(0);
}
const dirArg = argv.indexOf('--claude-dir');
if (dirArg >= 0 && (!argv[dirArg + 1] || argv[dirArg + 1].startsWith('--'))) {
  console.error('ERROR: --claude-dir needs a directory.');
  process.exit(1);
}
// #429: the model tier. The hook reads it from the manifest (`fast`), so its names are a contract with the hook.
const MODEL_TIERS = ['default', 'sonnet', 'opus', 'fast'];
const modelsAt = argv.indexOf('--models');
// 011: the assistant to install for. Claude Code unless --host names another; each host has its own folder option.
const HOSTS = ['claude', 'codex', 'antigravity'];
const hostAt = argv.indexOf('--host');
if (hostAt >= 0 && !HOSTS.includes(argv[hostAt + 1])) {
  console.error('ERROR: --host takes one of claude, codex or antigravity.');
  process.exit(1);
}
const host = hostAt >= 0 ? argv[hostAt + 1] : 'claude';
if (modelsAt >= 0 && host === 'claude' && !MODEL_TIERS.includes(argv[modelsAt + 1])) {
  console.error(`ERROR: --models takes one of ${MODEL_TIERS.join(', ')}.`);
  process.exit(1);
}
// #634: another host's models are named by the user, not mapped from the tiers here, which would go stale with its
// list: one for every role, or two, the second for the roles that run on opus in Claude Code. Antigravity's agent file
// takes three names (research.md R14); Codex takes any its provider has, so a wrong one is found at the role's launch.
const HOST_MODEL = { codex: /^[A-Za-z0-9@][\w.:/@+-]*$/, antigravity: /^(inherit|flash|pro)$/ };
const STRONG_ROLES = ['architect', 'spec-auditor'];
const hostModels = (value) => (value === 'default' ? [] : value.split(','));
const goodHostModels = (value) => typeof value === 'string' && hostModels(value).length <= 2
  && hostModels(value).every((m) => HOST_MODEL[host].test(m) && !MODEL_TIERS.includes(m));
if (modelsAt >= 0 && host !== 'claude' && !goodHostModels(argv[modelsAt + 1])) {
  console.error(`ERROR: --models on ${host} takes default, or ${host === 'codex' ? 'the name of a Codex model' : 'one of inherit, flash or pro'} for every role, and after a comma a second one for ${STRONG_ROLES.join(' and ')}. ${MODEL_TIERS.slice(1).join(', ')} are Claude Code's. Nothing was written.`);
  process.exit(1);
}
const hostDirAt = Object.fromEntries(HOSTS.slice(1).map((h) => [h, argv.indexOf(`--${h}-dir`)]));
for (const [h, i] of Object.entries(hostDirAt)) {
  const problem = i < 0 ? null : !argv[i + 1] || argv[i + 1].startsWith('--') ? 'needs a directory' : host !== h ? `goes with --host ${h}` : null;
  if (!problem) continue;
  console.error(`ERROR: --${h}-dir ${problem}.`);
  process.exit(1);
}
// A mistyped flag used to be ignored: `--dryrun` wrote everything and `--unistall` installed.
const FLAGS = ['--uninstall', '--dry-run', '--force', '--claude-dir', '--board', '--no-board', '--no-fork', '--fork', '--models', '--host', '--codex-dir', '--antigravity-dir'];
const valueAt = [dirArg, modelsAt, hostAt, ...Object.values(hostDirAt)].filter((i) => i >= 0).map((i) => i + 1);
const unknown = argv.find((a, i) => !FLAGS.includes(a) && !valueAt.includes(i));
if (unknown !== undefined) {
  console.error(`ERROR: unknown argument ${unknown}. node install.mjs --help lists the flags.`);
  process.exit(1);
}
// The options that are Claude Code's own: on another host each would be accepted and do nothing.
const CLAUDE_ONLY = { '--board': 'the board mod is a Claude Code plugin', '--no-board': 'the board mod is a Claude Code plugin', '--fork': 'fork subagents are a Claude Code setting',
  '--no-fork': 'fork subagents are a Claude Code setting', '--claude-dir': 'it names a Claude Code folder' };
const misplaced = host === 'claude' ? undefined : Object.keys(CLAUDE_ONLY).find((f) => argv.includes(f));
if (misplaced) {
  console.error(`ERROR: ${misplaced} does not go with --host ${host}: ${CLAUDE_ONLY[misplaced]}. Nothing was written.`);
  process.exit(1);
}
const claudeDir = path.resolve(dirArg >= 0 ? argv[dirArg + 1] : process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'));
const dryRun = flag('--dry-run');
const uninstall = flag('--uninstall');
const force = flag('--force');
const boardFlag = flag('--board');
const noBoard = flag('--no-board');
if (boardFlag && noBoard) {
  console.error('ERROR: --board and --no-board contradict each other.');
  process.exit(1);
}
const forkFlag = flag('--fork');
const noFork = flag('--no-fork');
if (forkFlag && noFork) {
  console.error('ERROR: --fork and --no-fork contradict each other.');
  process.exit(1);
}

// Hooks run in Git Bash or PowerShell on Windows and sh elsewhere. A quoted absolute path with forward
// slashes works in all three. $HOME does not: Git Bash expands it to /c/Users/..., which node.exe
// resolves to C:\c\Users\..., the hook crashes, and a crashed hook fails open without a word.
const hookPath = path.join(claudeDir, 'hooks', HOOK_FILE).split(path.sep).join('/');
// #377: every agent and role skill carries the command in a single-quoted YAML scalar ('node "<path>" gate'), and
// settings.json's gates go through sh, Git Bash or PowerShell. An apostrophe ends the YAML scalar; a double quote
// ends the path's quotes; $ and a backtick are expanded by the shells. Escaping would have to be right for YAML and
// all three shells at once, so such a path is refused before anything is written. Uninstall writes no command.
const UNQUOTABLE = ["'", '"', '$', '`'];
const badChar = UNQUOTABLE.find((c) => hookPath.includes(c));
if (badChar && !uninstall && host === 'claude') {
  console.error(`ERROR: ${claudeDir} holds ${badChar}, which the hook command cannot carry: it is written inside YAML quotes and run `
    + 'through a shell, where it would break the agent files or be expanded, and every guardrail would fail open. '
    + 'Install into a Claude config directory whose path has no \', ", $ or ` (--claude-dir, or CLAUDE_CONFIG_DIR).');
  process.exit(1);
}
const hookCommand = (mode) => `node "${hookPath}" ${mode}`;
const BACKUP = '.bak-speckit-agents';
const log = (verb, what) => console.log(`${dryRun ? '[dry-run] ' : ''}${verb.padEnd(10)} ${what}`);
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
const ours = (f) => (read(f) ?? '').includes(MARKER);

function write(file, content) {
  const old = read(file);
  if (old === content) return log('unchanged', file);
  log(old === null ? 'install' : 'update', file);
  if (dryRun) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function remove(file) {
  if (!fs.existsSync(file)) return;
  log('remove', file);
  if (!dryRun) fs.rmSync(file, { recursive: true, force: true });
}

// 011: another host has its own folder, formats and hooks file, and none of what follows is its business: not Claude
// Code's settings.json, the role skills, the board or the model tiers. installHost() ends the process.
if (host !== 'claude') installHost();

// The role skills of /speckit-team --team skill-agents (and the writers' of --team hybrid): one per team role, generated
// from the agent file.
const ROLE_SKILLS = AGENTS.filter((a) => a !== 'patcher');
const ROLE_PREAMBLE = `You act as the <role> role inline in this session, for /speckit-team --team skill-agents (or --team hybrid, whose writer roles run this way). Your inputs are $ARGUMENTS and the files they name. There is no SubagentHandback here: your report is a message of yours whose last line is the one your Report section names, after which the orchestrating skill goes on. Launch no agent. The hook holds you to the <role> lane until the next role skill or the end of the turn.

`;
function roleSkill(role, agentText) {
  const lines = agentText.replace(/\r\n/g, '\n').split('\n');
  const close = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  if (close < 0) throw new Error(`agents/${role}.md has no frontmatter`);
  const head = [
    '---',
    `# ${MARKER}. Generated from agents/${role}.md: edit that file and reinstall.`,
    `name: speckit-role-${role}`,
    `description: The ${role} role of /speckit-team --team skill-agents, run in this session. Only that skill invokes it.`,
    'user-invocable: false',
    'hooks:',
    '  PreToolUse:',
    '    - matcher: "Write|Edit|MultiEdit|NotebookEdit|Bash"',
    '      hooks:',
    '        - type: command',
    `          command: '${hookCommand('scope role')}'`,
    '          onFailure: block',
    '  Stop:',
    '    - hooks:',
    '        - type: command',
    `          command: '${hookCommand('lane role')}'`,
    '---',
  ];
  return `${head.join('\n')}\n${ROLE_PREAMBLE.replaceAll('<role>', role)}${lines.slice(close + 1).join('\n')}`;
}

function files() {
  return [
    ...AGENTS.map((a) => ({ src: `agents/${a}.md`, dst: path.join(claudeDir, 'agents', `${a}.md`) })),
    { src: 'skills/speckit-team/SKILL.md', dst: path.join(claudeDir, 'skills', 'speckit-team', 'SKILL.md') },
    { src: 'skills/speckit-triage/SKILL.md', dst: path.join(claudeDir, 'skills', 'speckit-triage', 'SKILL.md') },
    { src: 'skills/speckit-patch/SKILL.md', dst: path.join(claudeDir, 'skills', 'speckit-patch', 'SKILL.md') },
    ...ROLE_SKILLS.map((role) => ({ src: `agents/${role}.md`, dst: path.join(claudeDir, 'skills', `speckit-role-${role}`, 'SKILL.md'), role })),
    { src: `hooks/${HOOK_FILE}`, dst: path.join(claudeDir, 'hooks', HOOK_FILE) },
    { src: `hooks/${DRIFT_FILE}`, dst: path.join(claudeDir, 'hooks', DRIFT_FILE) },
    ...MODULES.map((n) => ({ src: `modules/${n}`, dst: path.join(claudeDir, 'speckit-modules', n) })),
  ];
}

// Parsed before anything is written, so a bad settings.json never leaves a half install behind.
const settingsFile = path.join(claudeDir, 'settings.json');
let settingsText, settings;
// Read again after a `claude plugin` command, which changes settings.json itself.
function readSettings() {
  settingsText = read(settingsFile);
  try {
    settings = settingsText === null ? {} : JSON.parse(settingsText);
  } catch (e) {
    console.error(`ERROR: ${settingsFile} is not valid JSON (${e.message}). Fix it, or add the gates by hand (README.md).`);
    process.exit(1);
  }
  // Valid JSON of the wrong shape crashed withGates after the agents were written, or, as an array,
  // dropped the gates without a word.
  const problem = settingsShapeProblem(settings);
  if (problem) {
    console.error(`ERROR: ${settingsFile} is not a settings object (${problem}). Fix it, or add the gates by hand (README.md).`);
    process.exit(1);
  }
}
function settingsShapeProblem(s) {
  const kind = (v) => (v === null ? 'null' : Array.isArray(v) ? 'an array' : typeof v);
  const isObject = (v) => kind(v) === 'object';
  if (!isObject(s)) return `the file holds ${kind(s)}`;
  if (s.env !== undefined && !isObject(s.env)) return `"env" is ${kind(s.env)}`;
  if (s.permissions !== undefined && !isObject(s.permissions)) return `"permissions" is ${kind(s.permissions)}`;
  if (s.permissions?.allow !== undefined && !Array.isArray(s.permissions.allow)) return `"permissions.allow" is ${kind(s.permissions.allow)}, not a list`;
  if (s.hooks === undefined) return null;
  if (!isObject(s.hooks)) return `"hooks" is ${kind(s.hooks)}`;
  for (const [event, groups] of Object.entries(s.hooks)) {
    if (!Array.isArray(groups)) return `"hooks.${event}" is ${kind(groups)}, not a list`;
    if (!groups.every(isObject)) return `"hooks.${event}" holds an entry that is not an object`;
    if (!groups.every((g) => g.hooks === undefined || (Array.isArray(g.hooks) && g.hooks.every(isObject)))) {
      return `"hooks.${event}" holds an entry whose "hooks" is not a list of objects`;
    }
  }
  return null;
}
readSettings();

// What this installer created, so uninstall can remove exactly that and nothing else. It carries
// the ownership marker like every other file the installer writes.
const manifestFile = path.join(claudeDir, 'hooks', 'speckit-agents.install.json');
const manifest = (() => {
  const text = read(manifestFile);
  if (text === null || !text.includes(MARKER)) return null;
  try { return JSON.parse(text); } catch { return null; }
})();
const rel = (f) => path.relative(claudeDir, f).split(path.sep).join('/');
const abs = (r) => path.join(claudeDir, r);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Removing the gates can leave `hooks` or an event list empty, and those are pruned. A user's own
// empty `"hooks": {}` or `"PreToolUse": []` is not ours to remove: it is put back from the original.
function keepEmptyContainers(stripped, original) {
  let next = stripped;
  // The same for an empty `permissions` or `permissions.allow` the export rule was added to.
  if (original?.permissions && typeof original.permissions === 'object' && !next.permissions) next = { ...next, permissions: {} };
  if (Array.isArray(original?.permissions?.allow) && !next.permissions?.allow) next = { ...next, permissions: { ...next.permissions, allow: [] } };
  if (!original?.hooks || typeof original.hooks !== 'object') return next;
  next = { ...next, hooks: { ...(next.hooks ?? {}) } };
  for (const [event, groups] of Object.entries(original.hooks)) {
    if (Array.isArray(groups) && !groups.length && !next.hooks[event]) next.hooks[event] = [];
  }
  return next;
}

// Keep the file's own formatting: indentation, line endings, trailing newline. A file on one line
// stays on one line.
function styleOf(text) {
  if (text === null) return { indent: 2, eol: '\n', trailing: true };
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const indent = /\n([ \t]+)"/.exec(text)?.[1] ?? (text.trim().includes('\n') ? 2 : 0);
  return { indent, eol, trailing: /\r?\n$/.test(text) };
}
function serialize(obj, { indent, eol, trailing }) {
  const json = JSON.stringify(obj, null, indent).replace(/\n/g, eol);
  return trailing ? json + eol : json;
}

const isGate = (g) => (g.hooks ?? []).some((h) => String(h.command ?? '').includes(HOOK_FILE));
// Gate entries are updated where they stand: re-appending them would make every rerun after another
// tool re-sorts settings.json a change.
// #586: a PreToolUse entry that times out or crashes lets the call through on Claude Code; onFailure: block refuses it
// instead (measured on 2.1.346; 2.1.293 ignores the key). Not on other events, where a block has other effects.
const gateHook = (event, mode = 'gate') => ({ type: 'command', command: hookCommand(mode), timeout: HOOK_TIMEOUT_S, ...(event === 'PreToolUse' ? { onFailure: 'block' } : {}) });
function withGates(current, addGates) {
  const next = JSON.parse(JSON.stringify(current));
  const hooks = next.hooks ?? {};
  for (const event of Object.keys(hooks)) {
    const wanted = addGates && SETTINGS_GATES.find((g) => g.event === event);
    let placed = false;
    hooks[event] = hooks[event].flatMap((g) => {
      if (!isGate(g)) return [g];
      if (!wanted || placed) return [];
      placed = true;
      return [{ ...g, matcher: wanted.matcher, hooks: [{ ...g.hooks.find((h) => String(h.command ?? '').includes(HOOK_FILE)), ...gateHook(event, wanted.mode) }] }];
    });
    if (!hooks[event].length) delete hooks[event];
  }
  if (addGates) {
    for (const { event, matcher, mode = 'gate' } of SETTINGS_GATES) {
      if (!(hooks[event] ?? []).some(isGate)) {
        (hooks[event] ??= []).push({ matcher, hooks: [gateHook(event, mode)] });
      }
    }
  }
  if (Object.keys(hooks).length) next.hooks = hooks; else delete next.hooks;
  return next;
}

// --no-fork (#78): with Claude Code's fork subagents on, the default in an interactive session, every
// agent runs in the background and the main session spends a request that only waits on each one.
// Written only where no value is set, and removed only while it is still the "0" this wrote: a
// value the user set is theirs. JSON has no room for the marker, so the manifest records it.
const FORK_ENV = 'CLAUDE_CODE_FORK_SUBAGENT';
function withFork(current, want, added) {
  const next = JSON.parse(JSON.stringify(current));
  const env = next.env;
  if (want) {
    if (env?.[FORK_ENV] !== undefined) return { next, added };
    next.env = { ...(env ?? {}), [FORK_ENV]: '0' };
    return { next, added: true };
  }
  if (added && env?.[FORK_ENV] === '0') {
    delete env[FORK_ENV];
    if (!Object.keys(env).length) delete next.env;
  }
  return { next, added: false };
}

// #122: the line the patch hook puts before each Bash command patcher runs, which switches git's
// network transports off (#72), is allowed exactly, so the rewritten command asks for nothing the
// command itself would not, in every permission mode. Never a prefix rule: an allowed export of any
// git config could set core.fsmonitor or core.sshCommand, which run programs. Its twin is NO_NETWORK in
// the hook; test/hook-patch.test.mjs holds the two together. Written where it is missing, removed only
// if this installer wrote it: JSON has no room for the marker, so the manifest records it.
const NO_NETWORK = [['protocol.allow', 'never'], ['protocol.file.allow', 'user'],
  ...['git', 'ssh', 'http', 'https', 'ext'].map((p) => [`protocol.${p}.allow`, 'never'])];
// #123: the forge CLIs' config folders, which the line points where no stored login is; #138: their
// token variables, which it empties; #140: for glab, a folder name too long for any OS to create;
// #155: for gh, a path ending in `.git`, which no checkout can hold. Twin: NO_FORGE_LOGIN in the hook.
const NO_GLAB_DIR = '.speckit-no-forge-login'.padEnd(256, '-');
const TOKEN_VARS = ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'GITLAB_TOKEN', 'GITLAB_ACCESS_TOKEN', 'OAUTH_TOKEN'];
const NO_FORGE_LOGIN = [['GH_CONFIG_DIR', '.speckit-no-forge-login/.git'], ['GLAB_CONFIG_DIR', NO_GLAB_DIR], ...TOKEN_VARS.map((k) => [k, ''])];
const GIT_PAIRS = `GIT_CONFIG_COUNT=${NO_NETWORK.length} ${NO_NETWORK.map(([k, v], i) => `GIT_CONFIG_KEY_${i}=${k} GIT_CONFIG_VALUE_${i}=${v}`).join(' ')}`;
const NO_NETWORK_RULE = `Bash(export ${GIT_PAIRS} ${NO_FORGE_LOGIN.map(([k, v]) => `${k}=${v}`).join(' ')})`;
// Rules earlier versions of this installer wrote, which the hook's line no longer matches: #122's,
// #123's and #138's (the last two with the folder names #140 and #155 replaced), and #140's.
const OLD_LOGIN = 'GH_CONFIG_DIR=.speckit-no-forge-login GLAB_CONFIG_DIR=.speckit-no-forge-login';
const EMPTY_TOKENS = TOKEN_VARS.map((k) => `${k}=`).join(' ');
const OLD_NO_NETWORK_RULES = [`Bash(export ${GIT_PAIRS})`, `Bash(export ${GIT_PAIRS} ${OLD_LOGIN})`,
  `Bash(export ${GIT_PAIRS} ${OLD_LOGIN} ${EMPTY_TOKENS})`,
  `Bash(export ${GIT_PAIRS} GH_CONFIG_DIR=.speckit-no-forge-login GLAB_CONFIG_DIR=${NO_GLAB_DIR} ${EMPTY_TOKENS})`];
function withNoNetworkRule(current, want, added) {
  const next = JSON.parse(JSON.stringify(current));
  const had = next.permissions?.allow ?? [];
  const allow = added ? had.filter((a) => !OLD_NO_NETWORK_RULES.includes(a)) : had;
  if (allow.length !== had.length) next.permissions.allow = allow;
  if (want) {
    if (allow.includes(NO_NETWORK_RULE)) return { next, added };
    next.permissions = { ...(next.permissions ?? {}), allow: [...allow, NO_NETWORK_RULE] };
    return { next, added: true };
  }
  const left = added ? allow.filter((a) => a !== NO_NETWORK_RULE) : had;
  if (left.length !== had.length) {
    next.permissions.allow = left;
    if (!next.permissions.allow.length) delete next.permissions.allow;
    if (!Object.keys(next.permissions).length) delete next.permissions;
  }
  return { next, added: false };
}

// Whether a command is on PATH, found by its file as a shell would find it. Running `<cmd> --version`
// instead cost 548 of an install's 750 ms on Windows for `specify` alone, a Python start through uv.
function have(cmd) {
  const exts = process.platform === 'win32' ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean) : [''];
  const runnable = (file) => {
    try {
      if (!fs.statSync(file).isFile()) return false;
      if (process.platform !== 'win32') fs.accessSync(file, fs.constants.X_OK);
      return true;
    } catch { return false; }
  };
  return (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter).filter(Boolean)
    .some((dir) => exts.some((ext) => runnable(path.join(dir.replace(/^"(.*)"$/, '$1'), cmd + ext))));
}

// The board mod is a Claude Code plugin, so Claude Code's own plugin commands install it, into the
// same config directory. This checkout is its marketplace (.claude-plugin/marketplace.json) and the
// entry a relative path, so Claude Code reads the mod from mods/speckit-board in place: a git pull
// reaches every session at its next start or /reload-plugins, with nothing to reinstall.
const BOARD = 'speckit-board@speckit-agents';
const MARKETPLACE = 'speckit-agents';
function claude(...args) {
  const opts = { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: claudeDir } };
  // An npm-installed claude on Windows is claude.cmd, which only a shell runs. Quoted, a checkout
  // path with spaces stays one argument; Windows paths cannot hold a double quote.
  const r = process.platform === 'win32'
    ? spawnSync(['claude', ...args].map((a) => `"${a}"`).join(' '), { ...opts, shell: true })
    : spawnSync('claude', args, opts);
  return { ok: r.status === 0, stdout: r.stdout ?? '', said: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() || r.error?.message || `exit ${r.status}` };
}
function claudeList(...args) {
  const r = claude('plugin', ...args, 'list', '--json');
  try { return r.ok ? JSON.parse(r.stdout) : null; } catch { return null; }
}
const NO_CLAUDE = '`claude plugin` did not run. Is Claude Code on PATH?';

// Returns whether this installer added the marketplace and installed the plugin, and an error if a step
// failed. A plugin found already installed keeps pluginBefore: it is the user's unless we installed it.
function installBoard(addedBefore, pluginBefore) {
  const markets = claudeList('marketplace');
  if (!markets) return { added: addedBefore, plugin: pluginBefore, error: NO_CLAUDE };
  let added = addedBefore;
  let market = markets.find((m) => m.name === MARKETPLACE);
  // Ours but read from another checkout (this one moved, or a second clone or worktree ran
  // --board): the board follows the checkout the installer runs from, as the team's files do.
  // Real paths, so a checkout under a symlinked folder (macOS's /var) is not re-pointed every rerun.
  const realOf = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
  const samePath = (a, b) => process.platform === 'win32' ? realOf(a).toLowerCase() === realOf(b).toLowerCase() : realOf(a) === realOf(b);
  const repoint = Boolean(market && addedBefore && market.source === 'directory' && !samePath(market.path, SRC));
  if (repoint) {
    const r = removeBoard(true, true);
    if (r.error) return { added, plugin: pluginBefore, error: r.error };
    market = undefined;
  }
  if (!market) {
    log('install', `marketplace ${MARKETPLACE} (${SRC})`);
    if (!dryRun) {
      const r = claude('plugin', 'marketplace', 'add', SRC);
      if (!r.ok) return { added, plugin: pluginBefore, error: r.said };
    }
    added = true;
  }
  // A dry run removed nothing, so the list would still show what a real run replaces.
  const installed = !(dryRun && repoint) && (claudeList() ?? []).find((p) => p.id === BOARD && p.scope === 'user');
  if (installed) {
    log('unchanged', `${BOARD} (read from ${installed.readFromFolder ?? installed.installPath})`);
    return { added, plugin: pluginBefore };
  }
  log('install', BOARD);
  if (!dryRun) {
    const r = claude('plugin', 'install', BOARD, '--scope', 'user');
    if (!r.ok) return { added, plugin: pluginBefore, error: r.said };
  }
  return { added, plugin: true };
}

// Removes the mod when this installer installed it (pluginBefore), and the marketplace when it added it.
function removeBoard(addedBefore, pluginBefore) {
  const plugins = claudeList();
  if (!plugins) return { added: addedBefore, plugin: pluginBefore, error: NO_CLAUDE };
  if (pluginBefore && plugins.some((p) => p.id === BOARD && p.scope === 'user')) {
    log('remove', BOARD);
    if (!dryRun) {
      const r = claude('plugin', 'uninstall', BOARD, '--scope', 'user');
      if (!r.ok) return { added: addedBefore, plugin: pluginBefore, error: r.said };
    }
  }
  if (addedBefore && (claudeList('marketplace') ?? []).some((m) => m.name === MARKETPLACE)) {
    log('remove', `marketplace ${MARKETPLACE}`);
    if (!dryRun) {
      const r = claude('plugin', 'marketplace', 'remove', MARKETPLACE);
      if (!r.ok) return { added: addedBefore, plugin: pluginBefore, error: r.said };
    }
  }
  return { added: false, plugin: false };
}
const boardByHand = `remove it by hand: claude plugin uninstall ${BOARD}, then claude plugin marketplace remove ${MARKETPLACE}`;

if (uninstall) {
  const m = manifest ?? {};
  const pluginBefore = m.addedPlugin ?? Boolean(m.board);
  const hadBoard = Boolean(m.board || m.addedMarketplace);
  if (hadBoard) {
    // A warning, not a stop: removing the team must not depend on Claude Code being on PATH.
    const { error } = removeBoard(Boolean(m.addedMarketplace), pluginBefore);
    if (error) console.log(`WARNING: the board mod was not removed (${error}); ${boardByHand}.`);
    readSettings();
  }
  for (const { dst } of files()) {
    if (!fs.existsSync(dst)) continue;
    if (!ours(dst)) { log('keep', `${dst} (not installed by speckit-agents)`); continue; }
    remove(dst);
    // #379: a skill's folder goes only once nothing else is in it; a file somebody put beside SKILL.md stays.
    if (!dst.endsWith('SKILL.md')) continue;
    const folder = path.dirname(dst);
    let rest;
    try { rest = fs.readdirSync(folder).filter((n) => !(dryRun && n === 'SKILL.md')); } catch { continue; }
    if (rest.length) { log('keep', `${folder} (not empty)`); continue; }
    log('remove', folder);
    if (!dryRun) { try { fs.rmdirSync(folder); } catch { /* gone, or filled meanwhile */ } }
  }
  // Put back what --force replaced.
  for (const { path: p, backup } of m.forceBackups ?? []) {
    if (!fs.existsSync(abs(backup)) || (fs.existsSync(abs(p)) && !ours(abs(p)))) continue;
    log('restore', abs(p));
    if (!dryRun) fs.renameSync(abs(backup), abs(p));
  }
  // Settings: the original bytes when nothing else changed them since install; otherwise the current
  // settings without the gates, in the file's own format. Never a backup at uninstall.
  if (settingsText !== null) {
    const backup = m.settingsBackup && read(abs(m.settingsBackup));
    let original;
    try { original = backup === null || backup === undefined ? null : JSON.parse(backup); } catch { original = null; }
    const stripped = keepEmptyContainers(withNoNetworkRule(withFork(withGates(settings, false), false, Boolean(m.addedForkEnv)).next,
      false, Boolean(m.addedNoNetworkRule)).next, original);
    if (original?.env && !stripped.env) stripped.env = {};
    // `claude plugin uninstall` and `marketplace remove` leave these keys behind as `{}`.
    for (const key of hadBoard ? ['enabledPlugins', 'extraKnownMarketplaces'] : []) {
      const v = stripped[key];
      if (v && typeof v === 'object' && !Object.keys(v).length && original?.[key] === undefined) delete stripped[key];
    }
    if (original !== null && same(original, stripped)) {
      if (backup === settingsText) log('unchanged', settingsFile); else write(settingsFile, backup);
    } else if (m.createdSettings && same(stripped, {})) {
      remove(settingsFile);
    } else if (!same(stripped, settings)) {
      write(settingsFile, serialize(stripped, styleOf(settingsText)));
    }
    if (m.settingsBackup) remove(abs(m.settingsBackup));
  }
  remove(manifestFile);
  // Only directories this installer created, and only once empty.
  for (const d of m.createdDirs ?? []) {
    try {
      if (fs.readdirSync(abs(d)).length) { log('keep', `${abs(d)} (not empty)`); continue; }
      log('remove', abs(d));
      if (!dryRun) fs.rmdirSync(abs(d));
    } catch { /* already gone */ }
  }
  console.log('\nUninstalled. Per-repo audit state stays in each repo\'s .git/speckit-team/ (safe to delete).');
  process.exit(0);
}

const [major] = process.versions.node.split('.').map(Number);
if (major < 26) {
  console.error(`ERROR: Node ${process.versions.node} found; the hooks need Node 26 or newer.`);
  process.exit(1);
}

// #429: the tier given, else the one the last install recorded, else the shipped lines.
const models = modelsAt >= 0 ? argv[modelsAt + 1] : MODEL_TIERS.includes(manifest?.models) ? manifest.models : 'default';
// An agent's frontmatter `model:` line for the tier; `default` keeps the source's.
const withModel = (text) => (models === 'default' ? text : text.replace(/^model: .*$/m, `model: ${models === 'opus' ? 'opus' : 'sonnet'}`));
// Rendered before anything is written, so a source that cannot be rendered writes nothing.
const rendered = new Map();
try {
  for (const { src, dst, role } of files()) {
    const text = fs.readFileSync(path.join(SRC, src), 'utf8');
    const source = !role && /^agents[\\/]/.test(src) ? withModel(text) : text;
    rendered.set(dst, (role ? roleSkill(role, text) : source).replaceAll('{{HOOK}}', hookPath).replace(MARKER, STAMPED));
  }
} catch (e) {
  console.error(`ERROR: ${e.message}`);
  process.exit(1);
}

const collisions = [...files().map(({ dst }) => dst), manifestFile].filter((dst) => fs.existsSync(dst) && !ours(dst));
if (collisions.length && !force) {
  console.error('ERROR: these files exist and were not installed by speckit-agents:');
  for (const dst of collisions) console.error(`  ${dst}`);
  console.error(`Rename your own agents, or rerun with --force to back them up (*${BACKUP}) and replace them.`);
  process.exit(1);
}

console.log(`Installing the Spec Kit agent team into ${claudeDir}\n`);
// Recorded before anything is written: which of these directories this install creates.
const createdDirs = [...new Set([...(manifest?.createdDirs ?? []),
  ...['agents', 'hooks', 'skills', 'speckit-modules'].filter((d) => !fs.existsSync(abs(d)))])];
const forceBackups = [...(manifest?.forceBackups ?? [])];
for (const { dst } of files()) {
  if (collisions.includes(dst)) {
    log('backup', `${dst} -> ${path.basename(dst)}${BACKUP}`);
    if (!dryRun) fs.copyFileSync(dst, `${dst}${BACKUP}`);
    forceBackups.push({ path: rel(dst), backup: rel(`${dst}${BACKUP}`) });
  }
  write(dst, rendered.get(dst));
}

// One backup of the user's own settings, taken the first time this installer changes them, kept
// under a fixed name and removed again on uninstall.
const wantFork = !forkFlag && (noFork || Boolean(manifest?.forkOff));
const fork = withFork(withGates(settings, true), wantFork, Boolean(manifest?.addedForkEnv));
const rule = withNoNetworkRule(fork.next, true, Boolean(manifest?.addedNoNetworkRule));
const nextSettings = rule.next;
let settingsBackup = manifest?.settingsBackup ?? null;
if (same(nextSettings, settings) && settingsText !== null) {
  log('unchanged', settingsFile);
} else {
  // A file this installer created is its own, not the user's: an upgrade that rewrites it takes no backup (#571).
  if (settingsText !== null && !settingsBackup && !manifest?.createdSettings) {
    settingsBackup = `settings.json${BACKUP}`;
    log('backup', `${settingsFile} -> ${settingsBackup}`);
    if (!dryRun) fs.writeFileSync(abs(settingsBackup), settingsText);
  }
  write(settingsFile, serialize(nextSettings, styleOf(settingsText)));
}

// After the settings are written: the plugin commands add their own keys to the same file.
const wantBoard = !noBoard && (boardFlag || Boolean(manifest?.board));
const addedBefore = Boolean(manifest?.addedMarketplace);
const pluginBefore = manifest?.addedPlugin ?? Boolean(manifest?.board);
const boardResult = wantBoard ? installBoard(addedBefore, pluginBefore)
  : noBoard ? removeBoard(addedBefore, pluginBefore)
  : { added: addedBefore, plugin: pluginBefore };
write(manifestFile, `${JSON.stringify({
  managedBy: MARKER,
  build: BUILD,
  version: VERSION,
  createdDirs,
  createdSettings: manifest?.createdSettings ?? settingsText === null,
  settingsBackup,
  forceBackups,
  // The intent, kept when a step failed, so the next rerun tries again.
  board: wantBoard,
  addedMarketplace: boardResult.added,
  addedPlugin: boardResult.plugin,
  forkOff: wantFork,
  addedForkEnv: fork.added,
  addedNoNetworkRule: rule.added,
  models,
}, null, 2)}\n`);

if (!dryRun) {
  // Run the installed hook the way Claude Code will. Outside a Spec Kit repo it must exit 0 silently. On Linux and
  // macOS that is the command string as written, through sh (#377); on Windows the shell is Git Bash or PowerShell,
  // which this cannot pick for Claude Code, so node is started directly.
  const smoke = process.platform === 'win32'
    ? spawnSync('node', [hookPath, 'gate'], { input: '{}', encoding: 'utf8', cwd: os.tmpdir(), shell: false })
    : spawnSync('/bin/sh', ['-c', hookCommand('gate')], { input: '{}', encoding: 'utf8', cwd: os.tmpdir() });
  if (smoke.status !== 0) {
    console.error(`\nERROR: the installed hook does not run: ${smoke.error?.message ?? smoke.stderr}`);
    console.error('Until this is fixed every guardrail fails open, or on a Claude Code that knows onFailure (#586) refuses every call it guards. Is `node` on the PATH Claude Code sees?');
    process.exit(1);
  }
  log('verified', 'installed hook runs');
}

const missing = [['git', 'required by every hook'], ['claude', 'Claude Code itself'],
  ['specify', 'per repo: uv tool install specify-cli --from git+https://github.com/github/spec-kit.git; uv itself: README.md, Requirements']]
  .filter(([cmd]) => !have(cmd));
for (const [cmd, why] of missing) console.log(`WARNING: \`${cmd}\` not found on PATH (${why}).`);

// #507: a project install beside a personal one: both settings.json files register the gates, so in that project
// every settings hook runs twice and SubagentStart's block reaches each agent twice.
const personalDir = path.resolve(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'));
function samePath(a, b) { return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b; }
if (!samePath(personalDir, claudeDir)) {
  const personalSettings = path.join(personalDir, 'settings.json');
  let other = null;
  try { other = JSON.parse(fs.readFileSync(personalSettings, 'utf8')); } catch { /* none */ }
  if (Object.values(other?.hooks ?? {}).some((list) => Array.isArray(list) && list.some(isGate))) {
    console.log(`NOTE: ${personalSettings} also registers the team's hooks, so in a project with this install each settings hook runs twice (#507). `
      + `Keep one: node install.mjs --uninstall --claude-dir ${claudeDir}, or uninstall the personal one.`);
  }
}

if (boardResult.error) {
  console.error(`\nERROR: the team is installed, the board mod is not ${noBoard ? 'removed' : 'installed'}:\n${boardResult.error}`);
  console.error(noBoard ? `Rerun with --no-board, or ${boardByHand}.` : 'Rerun the installer once that is fixed; it remembers the board.');
  process.exit(1);
}

console.log(`
Done. Next:
  1. Restart Claude Code (agents load at session start).
  2. In a repo: specify init --here --integration claude (/speckit-team drafts the constitution with you).
  3. Run a feature: /speckit-team <feature idea>    or one phase: @agent-architect ...
     With no agents, Spec Kit's own commands in one session: /speckit-team --team noagents <feature idea>
  4. A small change: /speckit-patch <change>
  Not sure which track: /speckit-triage <request>`);
if (wantBoard) console.log(`  The board: /speckit-board in a session. ${boardResult.added
  ? 'After a git pull here, /reload-plugins picks up its changes.'
  : `Update it with: claude plugin marketplace update ${MARKETPLACE}`}`);

// ---- 011: a host other than Claude Code --------------------------------------------------------------------
// The hook commands of each agent's frontmatter and of SETTINGS_GATES, for a host whose hooks are global and cannot
// be tied to an agent: the hook's `role` mode reads this to give the acting role its own rules (data-model.md of
// feature 011). `args` is a command after the hook path, split on spaces outside double quotes.
function rolesManifest(agentTexts) {
  const words = (cmd) => [...cmd.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
  const roles = {};
  for (const [role, text] of Object.entries(agentTexts)) {
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const close = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
    if (close < 0) throw new Error(`agents/${role}.md has no frontmatter`);
    const head = lines.slice(1, close);
    const tools = (head.find((l) => l.startsWith('tools:')) ?? '').slice(6).split(',').map((t) => t.trim()).filter(Boolean);
    const hooks = {};
    let list = null; let matcher;
    for (const line of head.slice(head.indexOf('hooks:') + 1)) {
      if (/^\S/.test(line)) break;
      const event = /^ {2}(\w+):\s*$/.exec(line)?.[1];
      if (event) { list = []; hooks[event] = list; matcher = undefined; continue; }
      if (/^ {4}- /.test(line)) matcher = /^ {4}- matcher: "(.*)"\s*$/.exec(line)?.[1];
      const cmd = /^\s+command: 'node "\{\{HOOK\}\}" (.+)'\s*$/.exec(line)?.[1];
      if (cmd && list) list.push({ ...(matcher === undefined ? {} : { matcher }), args: words(cmd) });
    }
    if (!head.includes('hooks:') || !Object.values(hooks).some((l) => l.length)) throw new Error(`agents/${role}.md declares no hook command`);
    roles[role] = { tools, hooks };
  }
  const session = {};
  for (const { event, matcher, mode = 'gate' } of SETTINGS_GATES) (session[event] ??= []).push({ matcher, args: [mode] });
  return { managedBy: STAMPED, build: BUILD, roles, session };
}
// What a host other than Claude Code is told about a skill or an agent written for Claude Code: one section added to
// the source text, so each prompt keeps one source (FR-002). No model is named in either (constitution, Authoring).
// Functions, not constants: installHost() runs before this part of the file is reached.
function hostSkillNote(hookFile) {
  return { antigravity: `## On Antigravity

This skill was written for Claude Code. On Antigravity, read it with these differences; where one conflicts with a step, it wins.

- \`$ARGUMENTS\` is what the user typed after the command.
- Launch a role with \`invoke_subagent\`: \`TypeName\` is the role's name (\`product-owner\`, \`architect\` and so on) and \`Prompt\` is the launch prompt the step describes, its \`Team:\`, \`Unbuilt:\`, \`Project:\` and \`Module:\` lines included. Your next call, in the same turn, is \`node "${hookFile}" --host antigravity check launch\`: if it exits 1, the role runs with no guardrail, so stop it, show the output and end the run.
- After that check, say in one line which role runs and end your turn: its report comes as a message that wakes you. Do not poll it, and do nothing else while it runs. When it goes idle the host sends its last text once more: a report you have already acted on is not a second one.
- One role at a time, also where a step launches two in one message, except for \`--side-by-side\` below. \`run_in_background\`, fork subagents and \`SubagentHandback\` are Claude Code's: skip the sentences about them.
- With \`--side-by-side\`, launch the test-writers of those slices one after another: they share one folder, \`write_file\` replaces a whole file, and two at once lose each other's ticks in \`tasks.md\`. Launch the implementers in one turn, each with \`Workspace: "branch"\` where the step says \`isolation: "worktree"\`, then \`check launch\` once for all of them, and wait until every one of them has reported before you go on. No result names \`worktreePath\` or \`worktreeBranch\`: \`git worktree list\` shows both, with the agent's \`Role\` in the name, so give each slice's agent a \`Role\` of its own. These worktrees are outside the repository. Remove only those of this round.
- \`--team skill-agents\` and \`--team hybrid\` are not available on Antigravity: say so in one line and stop.
- Where a step says AskUserQuestion, ask in plain text: each question with its options as a numbered list, the recommended one first; then end your turn and wait for the answer.
- The first step's \`check\` also says whether the team's files on Antigravity are the installed ones. If it exits 1, show its output and stop: nothing may be launched. Show its \`weaker:\` and \`newer:\` lines to the user once, before the first launch.
- Where a step says Bash, use \`run_command\` from the repository's folder; Read is \`read_file\`, and Write and Edit are \`write_file\`.
`, codex: `## On Codex

This skill was written for Claude Code. On Codex, read it with these differences; where one conflicts with a step above, it wins.

- A command of this team is typed with \`$\`: \`$speckit-team\`, \`$speckit-patch\`, \`$speckit-triage\`.
- Launch a role with \`spawn_agent\`: \`agent_type\` is the role's name (\`product-owner\`, \`architect\` and so on) and \`message\` is the launch prompt the step describes, its \`Team:\`, \`Unbuilt:\` and \`Project:\` lines included. Never set \`fork_context\` and never leave \`agent_type\` out: a role starts from its prompt alone, and a hook refuses a launch that hands it this conversation. Then call \`wait_agent\` for that agent; its report is what the wait returns. While a role runs, do nothing else: a hook refuses your other tool calls until it has reported.
- One role at a time. \`--side-by-side\`, worktree isolation, \`run_in_background\`, fork subagents and \`SubagentHandback\` are Claude Code's: skip the sentences about them, and if \`--side-by-side\` was typed, say in one line that it is not available on Codex and build one slice at a time.
- \`--team skill-agents\` and \`--team hybrid\` are not available on Codex: say so in one line and stop.
- Where a step says AskUserQuestion, ask in plain text: each question with its options as a numbered list, the recommended one first; then end your turn and wait for the answer.
- The first step's \`check\` also says whether Codex's hooks are in force. If it exits 1, show its output and stop: nothing may be launched while no guardrail holds. Show its \`weaker:\` and \`newer:\` lines to the user once, before the first launch.
- Where a step says Bash, use the shell tool; a file is changed with \`apply_patch\`.
` };
}
function hostAgentNote() {
  return { antigravity: `## On Antigravity

These instructions were written for Claude Code. On Antigravity: Bash is \`run_command\`, run from the folder you were given to work in (the repository's, or your own worktree of it), each step as one command that needs no input; Read is \`read_file\`; Write and Edit are \`write_file\`, which takes the whole file: read a file in full before you write it back, and leave every line you were not asked to change as it was. Send your report once, whole, with \`send_message\` to the conversation that launched you, and end there: a hook reads it and may refuse it, saying what is missing; correct the report and send it again. Sentences about Claude Code's own limits (its Bash \`timeout\`, its output limit, \`SubagentHandback\`) do not apply. If a \`node\` command these instructions name cannot run in your shell, stop and report that with its output; never go on without it. A gate of the repository whose command cannot run is reported as not run, never as passed.` , codex: `## On Codex

These instructions were written for Claude Code. On Codex: read files through the shell, and where this text says Write or Edit, change files with \`apply_patch\`, one patch that names its files, alone in its call (no \`cd\`, no shell wrapper, nothing after it) and run from the repository's folder; where it says Bash, use the shell tool. Do not type into a running command: run each step as one command that needs no input. If the shell tool returns while a command is still running, wait for it with an empty \`write_stdin\` until it has ended, and only then go on: its output is part of the step. Sentences about Claude Code's own limits (its Bash \`timeout\`, its output limit, \`SubagentHandback\`) do not apply: your report is your last message. If a \`node\` command these instructions name cannot run in your shell, stop and report that with its output; never go on without it.` };
}
// A source text as another host gets it: every hook command names the host, a team command takes the host's prefix
// (`$` on Codex, `/` as here on Antigravity), Spec Kit's integration is the host's, and the host's section follows.
function renderFor(hostName, text, hookFile, note) {
  const own = text.replace(/\n+$/, '').replaceAll('node "{{HOOK}}" ', `node "{{HOOK}}" --host ${hostName} `).replaceAll('{{HOOK}}', hookFile)
    .replaceAll('--integration claude', `--integration ${{ codex: 'codex', antigravity: 'agy' }[hostName]}`);
  return `${hostName === 'codex' ? own.replace(/(^|[\s`(])\/(speckit-(?:team|patch|triage|implement))\b/gm, '$1$$$2') : own}\n\n${note[hostName]}`;
}
// The frontmatter lines and the body of an agent's source.
function agentParts(role, text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const close = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  if (close < 0) throw new Error(`agents/${role}.md has no frontmatter`);
  const head = lines.slice(1, close);
  const description = (head.find((l) => l.startsWith('description:')) ?? '').slice(12).trim();
  if (!description) throw new Error(`agents/${role}.md has no description`);
  return { head, description, body: lines.slice(close + 1).join('\n') };
}
// An agent as Antigravity reads one: its tools by that host's names, which it enforces for the file tools, and its own
// hooks file (research.md R14, R23, R25). A misspelt tool name may hang the agent, so an unknown one stops the install.
function agyTools(role, head) {
  const names = { Bash: 'run_command', Read: 'read_file', Write: 'write_file', Edit: 'write_file' };
  const tools = (head.find((l) => l.startsWith('tools:')) ?? '').slice(6).split(',').map((t) => t.trim()).filter(Boolean);
  const unknown = tools.find((t) => !names[t]);
  if (unknown || !tools.length) throw new Error(`agents/${role}.md: ${unknown ? `the tool ${unknown} has no Antigravity name here` : 'no tools line'}`);
  return [...new Set(tools.map((t) => names[t]))];
}
function agyAgent(role, text, hookFile, model) {
  const { head, description, body } = agentParts(role, text);
  if (/: | #|^['"&*[{>|%@`]/.test(description)) throw new Error(`agents/${role}.md: its description needs quotes in YAML`);
  return ['---', `# ${STAMPED}. Generated from agents/${role}.md: edit that file and reinstall.`, `name: ${role}`, `description: ${description}`,
    ...(model ? [`model: ${model}`] : []), 'tools:', ...agyTools(role, head).map((t) => `  - ${t}`), 'mainAgent: false', 'hooks:', `  - ./${role}-hooks.json`, '---',
    renderFor(host, body, hookFile, hostAgentNote()), ''].join('\n');
}
// A skill for Antigravity, by file name. A typed skill is inlined and cut after 24,000 bytes (R29), and one read_file gives
// 46,080 (R30): a longer skill is a short SKILL.md that runs `check` itself and has the full text read (plan D5).
function agySkill(name, text, hookFile, fullFile) {
  const AGY_INLINE_BYTES = 24_000;
  const whole = renderFor(host, text.replace(/\r\n/g, '\n'), hookFile, hostSkillNote(hookFile)).replace(MARKER, STAMPED);
  if (Buffer.byteLength(whole) <= AGY_INLINE_BYTES) return { 'SKILL.md': whole };
  const note = hostSkillNote(hookFile)[host];
  const close = whole.indexOf('\n---\n', 4) + 5;
  const steps = whole.slice(close, whole.length - note.length).trim();
  return {
    'FULL.md': `<!-- ${STAMPED}. The steps of /${name}; SKILL.md beside it is what the command shows. -->\n\n${steps}\n`,
    'SKILL.md': `${whole.slice(0, close)}
Run the Spec Kit team on what the user typed after \`/${name}\`. The steps are too long for a typed command, so they are in a file of their own.

1. Run \`node "${hookFile}" --host antigravity check team\`, alone in its call. If it exits 1, show its output and stop: nothing may be launched. This is step 0's call; run it again there only with \`--project\` or \`--module\`, as those sections say.
2. Read \`${fullFile}\` whole with \`read_file\`. If the result says it was cut, read on from there until you have the last section, \`## 7. Hand over\`. Launch nothing before that.
3. Follow it from its first section, with the differences below.

${note}`,
  };
}
// An agent as Codex reads one: agents/<role>.toml with a name, a description and the body as developer instructions,
// in a literal string, which TOML copies as written. No model unless --models names one (#634): the role runs on the one
// Codex is set to (FR-005).
function tomlAgent(role, text, hookFile, model) {
  const { description, body: source } = agentParts(role, text);
  const body = renderFor(host, source, hookFile, hostAgentNote());
  if (body.includes("'''")) throw new Error(`agents/${role}.md holds ''', which a TOML literal string cannot carry`);
  return [`# ${STAMPED}. Generated from agents/${role}.md: edit that file and reinstall.`, `name = ${JSON.stringify(role)}`,
    `description = ${JSON.stringify(description)}`, ...(model ? [`model = ${JSON.stringify(model)}`] : []), `developer_instructions = '''`, body, "'''", ''].join('\n');
}
function installHost() {
  const agy = host === 'antigravity';
  const userDir = path.resolve(agy ? path.join(os.homedir(), '.gemini', 'config') : process.env.CODEX_HOME || path.join(os.homedir(), '.codex'));
  const dir = hostDirAt[host] >= 0 ? path.resolve(argv[hostDirAt[host] + 1]) : userDir;
  // #636: a repository's own folder, which the host reads beside the user's.
  const slash = (p) => p.split(path.sep).join('/');
  const inRepo = !samePath(dir, userDir) && path.basename(dir) === (agy ? '.agents' : '.codex') && fs.existsSync(path.join(path.dirname(dir), '.git'));
  const at = (...r) => path.join(dir, ...r);
  const relOf = (f) => path.relative(dir, f).split(path.sep).join('/');
  const hookFile = at('hooks', HOOK_FILE).split(path.sep).join('/');
  const bad = UNQUOTABLE.find((c) => hookFile.includes(c));
  if (bad && !uninstall) {
    console.error(`ERROR: ${dir} holds ${bad}, which the hook command cannot carry through a shell. Install into a folder whose path has none (${agy ? '--antigravity-dir' : '--codex-dir, or CODEX_HOME'}).`);
    process.exit(1);
  }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // Parsed before anything is written, so a bad hooks.json never leaves a half install behind.
  const hooksFile = at('hooks.json');
  const hooksText = read(hooksFile);
  // Antigravity's file is an object of named groups (research.md R12); the team's is one of them.
  const GROUP = 'speckit-agents';
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const commandsOf = (g) => (isObj(g) ? Object.values(g).flat().filter(isObj).flatMap((e) => [e, ...(Array.isArray(e.hooks) ? e.hooks : [])]).map((e) => e?.command).filter((c) => c !== undefined) : []);
  const ourGroup = (g) => { const c = commandsOf(g); return c.length > 0 && c.every((x) => String(x).includes(HOOK_FILE)); };
  const groupsProblem = (o) => {
    if (!isObj(o)) return 'it is not an object of named hook groups';
    const odd = Object.keys(o).find((k) => !isObj(o[k]));
    if (odd !== undefined) return `its group "${odd}" is not an object`;
    return o[GROUP] && !ourGroup(o[GROUP]) ? `its group "${GROUP}" holds a hook this installer did not write; give that group another name` : null;
  };
  let current = {};
  if (hooksText !== null) {
    try { current = JSON.parse(hooksText); } catch (e) {
      console.error(`ERROR: ${hooksFile} is not valid JSON (${e.message}). Fix it and run this again; nothing was written.`);
      process.exit(1);
    }
    const problem = agy ? groupsProblem(current) : settingsShapeProblem(current);
    if (problem) {
      console.error(`ERROR: ${hooksFile} is not a hooks file (${problem}). Fix it and run this again; nothing was written.`);
      process.exit(1);
    }
  }
  const recordFile = at('hooks', 'speckit-agents.install.json');
  const record = (() => {
    const text = read(recordFile);
    if (text === null || !text.includes(MARKER)) return null;
    try { return JSON.parse(text); } catch { return null; }
  })();
  // Codex has one hooks.json for every session and no hooks of an agent's own, so every entry runs `role`, which
  // picks the acting role's rules. PreToolUse matches every tool (plan D1); PostToolUse only the wait for an agent.
  const command = `node "${hookFile}" --host ${host} role`;
  const ENTRIES = [{ event: 'PreToolUse', matcher: '.*' }, { event: 'PostToolUse', matcher: '.*wait.*' }, { event: 'UserPromptSubmit' },
    { event: 'SubagentStart', matcher: '.*' }, { event: 'SubagentStop', matcher: '.*' }];
  const mine = (g) => (g.hooks ?? []).some((h) => String(h.command ?? '').includes(HOOK_FILE));
  const group = ({ matcher }) => ({ ...(matcher === undefined ? {} : { matcher }), hooks: [{ type: 'command', command, timeout: HOOK_TIMEOUT_S }] });
  // The team's entries updated where they stand, added where they are missing, or taken out; the user's own keep
  // their place, and a list is dropped only when taking ours out emptied it.
  const agyCommand = (role) => ({ type: 'command', command: role ? `node "${hookFile}" --host ${host} --role ${role} role` : command, timeout: HOOK_TIMEOUT_S });
  // The always-on group: a launch and its return, and the call that answers a typed command. Nothing that matches another tool (FR-017).
  const alwaysOn = { PreToolUse: [{ matcher: 'invoke_subagent', hooks: [agyCommand()] }], PostToolUse: [{ matcher: 'invoke_subagent', hooks: [agyCommand()] }], PreInvocation: [agyCommand()] };
  const roleHooks = (role) => `${JSON.stringify({ [GROUP]: { SessionStart: [agyCommand(role)], PreToolUse: [{ matcher: '*', hooks: [agyCommand(role)] }], Stop: [agyCommand(role)] } }, null, 2)}\n`;
  const withEntries = (obj, add) => {
    const next = JSON.parse(JSON.stringify(obj));
    if (agy) {
      if (add) next[GROUP] = alwaysOn; else delete next[GROUP];
      return next;
    }
    const hooks = next.hooks ?? {};
    for (const event of Object.keys(hooks)) {
      if (!hooks[event].some(mine)) continue;
      const wanted = add && ENTRIES.find((e) => e.event === event);
      let placed = false;
      hooks[event] = hooks[event].flatMap((g) => {
        if (!mine(g)) return [g];
        if (!wanted || placed) return [];
        placed = true;
        return [group(wanted)];
      });
      if (!hooks[event].length) delete hooks[event];
    }
    if (add) for (const e of ENTRIES) if (!(hooks[e.event] ?? []).some(mine)) (hooks[e.event] ??= []).push(group(e));
    if (Object.keys(hooks).length) next.hooks = hooks; else delete next.hooks;
    return next;
  };
  const targets = [
    ...AGENTS.map((role) => ({ src: `agents/${role}.md`, dst: at('agents', `${role}.${agy ? 'md' : 'toml'}`), role })),
    ...['speckit-team', 'speckit-triage', 'speckit-patch'].map((n) => ({ src: `skills/${n}/SKILL.md`, dst: at('skills', n, 'SKILL.md'), skill: n })),
    ...[HOOK_FILE, DRIFT_FILE, 'speckit-hosts.mjs'].map((n) => ({ src: `hooks/${n}`, dst: at('hooks', n) })),
    ...MODULES.map((n) => ({ src: `modules/${n}`, dst: at('speckit-modules', n) })),
  ];
  const rolesFile = at('hooks', 'speckit-roles.json');
  // Antigravity only: a hooks file beside each agent, and the full text of a skill too long to be typed. A hooks file
  // is JSON in the host's own shape, with no place for the marker line: it is the installer's when every command in it is.
  const roleHooksFile = (role) => at('agents', `${role}-hooks.json`);
  const fullFile = (skill) => at('skills', skill, 'FULL.md');
  const extras = agy ? [...AGENTS.map(roleHooksFile), ...targets.filter((t) => t.skill).map((t) => fullFile(t.skill))] : [];
  const isOurs = (f) => {
    if (!f.endsWith('-hooks.json')) return ours(f);
    try { const o = JSON.parse(read(f)); return Object.keys(o).join() === GROUP && ourGroup(o[GROUP]); } catch { return false; }
  };

  if (uninstall) {
    const r = record ?? {};
    for (const dst of [...extras, ...targets.map((t) => t.dst), rolesFile]) {
      if (!fs.existsSync(dst)) continue;
      if (!isOurs(dst)) { log('keep', `${dst} (not installed by speckit-agents)`); continue; }
      remove(dst);
      if (!dst.endsWith('SKILL.md')) continue;
      const folder = path.dirname(dst);
      let rest;
      try { rest = fs.readdirSync(folder).filter((n) => !(dryRun && n === 'SKILL.md')); } catch { continue; }
      if (rest.length) { log('keep', `${folder} (not empty)`); continue; }
      log('remove', folder);
      if (!dryRun) { try { fs.rmdirSync(folder); } catch { /* gone, or filled meanwhile */ } }
    }
    for (const { path: p, backup } of r.forceBackups ?? []) {
      if (!fs.existsSync(at(backup)) || (fs.existsSync(at(p)) && !isOurs(at(p)))) continue;
      log('restore', at(p));
      if (!dryRun) fs.renameSync(at(backup), at(p));
    }
    // hooks.json: the original bytes when nothing else changed it since the install; otherwise what is there now
    // without the team's entries, in the file's own format.
    if (hooksText !== null) {
      const backup = r.hooksBackup ? read(at(r.hooksBackup)) : null;
      let original = null;
      try { original = backup === null ? null : JSON.parse(backup); } catch { /* treated as no backup */ }
      const stripped = keepEmptyContainers(withEntries(current, false), original);
      if (original !== null && same(original, stripped)) {
        if (backup === hooksText) log('unchanged', hooksFile); else write(hooksFile, backup);
      } else if (r.createdHooksFile && same(stripped, {})) remove(hooksFile);
      else if (!same(stripped, current)) write(hooksFile, serialize(stripped, styleOf(hooksText)));
      if (r.hooksBackup) remove(at(r.hooksBackup));
    }
    remove(recordFile);
    // Where each team agent of a session started, noted by the hook beside itself (speckit-team.mjs, "the folder a
    // team agent starts in"): the hook's own files, in a folder of its own name.
    const starts = at('hooks', 'speckit-agents.starts');
    if (fs.existsSync(starts)) {
      log('remove', starts);
      if (!dryRun) fs.rmSync(starts, { recursive: true, force: true });
    }
    for (const d of r.createdDirs ?? []) {
      try {
        if (fs.readdirSync(at(d)).length) { log('keep', `${at(d)} (not empty)`); continue; }
        log('remove', at(d));
        if (!dryRun) fs.rmdirSync(at(d));
      } catch { /* already gone */ }
    }
    console.log(`\nUninstalled from ${dir}. Per-repo audit state stays in each repo's .git/speckit-team/ (safe to delete).`);
    process.exit(0);
  }

  const [nodeMajor] = process.versions.node.split('.').map(Number);
  if (nodeMajor < 26) {
    console.error(`ERROR: Node ${process.versions.node} found; the hooks need Node 26 or newer.`);
    process.exit(1);
  }
  // A plain rerun keeps the models an earlier one named; a record that holds none, or something else, names none.
  const models = modelsAt >= 0 ? argv[modelsAt + 1] : goodHostModels(record?.models) ? record.models : 'default';
  const modelOf = (role) => { const [first, second = first] = hostModels(models); return STRONG_ROLES.includes(role) ? second : first; };
  // Rendered before anything is written, so a source that cannot be rendered writes nothing.
  const rendered = new Map();
  try {
    const agentTexts = {};
    for (const { src, dst, role, skill } of targets) {
      const text = fs.readFileSync(path.join(SRC, src), 'utf8');
      if (role) agentTexts[role] = text;
      if (agy && skill) {
        const full = fullFile(skill);
        for (const [name, body] of Object.entries(agySkill(skill, text, hookFile, full.split(path.sep).join('/')))) rendered.set(name === 'FULL.md' ? full : dst, body);
        continue;
      }
      rendered.set(dst, role ? (agy ? agyAgent : tomlAgent)(role, text, hookFile, modelOf(role)) : (skill ? renderFor(host, text, hookFile, hostSkillNote(hookFile)) : text.replaceAll('{{HOOK}}', hookFile)).replace(MARKER, STAMPED));
      if (agy && role) rendered.set(roleHooksFile(role), roleHooks(role));
    }
    rendered.set(rolesFile, `${JSON.stringify(rolesManifest(agentTexts), null, 1)}\n`);
  } catch (e) {
    console.error(`ERROR: ${e.message}`);
    process.exit(1);
  }
  const collisions = [...rendered.keys(), recordFile].filter((dst) => fs.existsSync(dst) && !isOurs(dst));
  if (collisions.length && !force) {
    console.error('ERROR: these files exist and were not installed by speckit-agents:');
    for (const dst of collisions) console.error(`  ${dst}`);
    console.error(`Rename your own, or rerun with --force to back them up (*${BACKUP}) and replace them.`);
    process.exit(1);
  }

  // The host version this build was last checked on (package.json config): the first step warns when the installed one is newer.
  const checkedOn = (() => { try { return JSON.parse(fs.readFileSync(path.join(SRC, 'package.json'), 'utf8')).config?.[host] ?? null; } catch { return null; } })();
  console.log(`Installing the Spec Kit agent team for ${agy ? 'Antigravity' : 'Codex'} into ${dir}\n`);
  // Recorded before anything is written: which of these folders this install creates, innermost first.
  const createdDirs = [...new Set([...(record?.createdDirs ?? []), ...['agents', 'hooks', 'skills', 'speckit-modules', '.'].filter((d) => !fs.existsSync(at(d)))])];
  const forceBackups = [...(record?.forceBackups ?? [])];
  for (const [dst, text] of rendered) {
    if (collisions.includes(dst)) {
      log('backup', `${dst} -> ${path.basename(dst)}${BACKUP}`);
      if (!dryRun) fs.copyFileSync(dst, `${dst}${BACKUP}`);
      forceBackups.push({ path: relOf(dst), backup: relOf(`${dst}${BACKUP}`) });
    }
    write(dst, text);
  }
  // A skill that has become short enough to be typed whole leaves no full text of an earlier build beside it.
  for (const f of extras) if (!rendered.has(f) && isOurs(f)) remove(f);
  // One backup of the user's own hooks.json, taken the first time this installer changes it.
  const next = withEntries(current, true);
  let hooksBackup = record?.hooksBackup ?? null;
  if (same(next, current) && hooksText !== null) log('unchanged', hooksFile);
  else {
    // A file this installer created is its own, not the user's: an upgrade that rewrites it takes no backup (#571).
    if (hooksText !== null && !hooksBackup && !record?.createdHooksFile) {
      hooksBackup = `hooks.json${BACKUP}`;
      log('backup', `${hooksFile} -> ${hooksBackup}`);
      if (!dryRun) fs.writeFileSync(at(hooksBackup), hooksText);
    }
    write(hooksFile, serialize(next, styleOf(hooksText)));
  }
  // On Antigravity each role carries its own rules, so `check` compares the agents and their hooks files with these.
  const files = agy ? { files: Object.fromEntries([...rendered].filter(([dst]) => path.dirname(dst) === at('agents'))
    .map(([dst, text]) => [relOf(dst), createHash('sha256').update(text).digest('hex')])) } : {};
  write(recordFile, `${JSON.stringify({ managedBy: MARKER, build: BUILD, version: VERSION, host, createdDirs,
    createdHooksFile: record?.createdHooksFile ?? hooksText === null, hooksBackup, forceBackups, hookEntries: agy ? alwaysOn : ENTRIES.map(group), ...files, ...(models === 'default' ? {} : { models }), checkedOn }, null, 2)}\n`);

  if (!dryRun) {
    // Run the installed hook as the host will. Outside a Spec Kit repo it must exit 0 with nothing to say, which
    // Antigravity has to be told as an allow: it reads an empty answer as a refusal.
    const input = agy ? { hookEventName: 'PreToolUse', conversationId: 'install', rootConversationId: 'install', cwd: os.tmpdir(), toolCall: { name: 'read_file', args: { Path: 'x' } } } : {};
    const smoke = spawnSync('node', [hookFile, '--host', host, 'role'], { input: JSON.stringify(input), encoding: 'utf8', cwd: os.tmpdir(), shell: false });
    if (smoke.status !== 0 || smoke.stdout !== (agy ? '{"decision":"allow"}' : '')) {
      console.error(`\nERROR: the installed hook does not run: ${smoke.error?.message ?? (smoke.stderr || smoke.stdout)}`);
      console.error('Every guardrail fails open until this is fixed. Is `node` on the PATH ' + (agy ? 'Antigravity' : 'Codex') + ' sees?');
      process.exit(1);
    }
    log('verified', 'installed hook runs');
  }
  for (const [cmd, why] of [['git', 'required by every hook'], agy ? ['agy', 'Antigravity CLI itself'] : ['codex', 'Codex CLI itself']].filter(([cmd]) => !have(cmd))) console.log(`WARNING: \`${cmd}\` not found on PATH (${why}).`);
  if (inRepo && !agy) console.log(`NOTE: this is one repository's install: Codex loads its agents and hooks only once it trusts the project, and asks when codex starts there.`);
  const holdsTeam = (d) => (read(path.join(d, 'skills', 'speckit-team', 'SKILL.md')) ?? '').includes(MARKER);
  // Codex reads the skills in a repository's .agents too, which is where Antigravity's install goes.
  const agents = path.join(path.dirname(dir), '.agents');
  if (inRepo && agy) console.log(`NOTE: Codex reads the skills in ${slash(dir)} too. In this repository it then has this team's skill without its guardrails, or, with a team of its own installed, gives the model neither copy. Use Codex here only without this install: Antigravity's own folder, ${slash(userDir)}, is not read by it.`);
  if (inRepo && !agy && holdsTeam(agents)) console.log(`NOTE: ${slash(agents)} also holds the team, for Antigravity, and Codex reads its skills: a typed team command then gets neither copy, and the hook stops it. Take one out: node install.mjs --host antigravity --antigravity-dir "${slash(agents)}" --uninstall.`);
  if (inRepo && holdsTeam(userDir)) {
    console.log(`NOTE: ${slash(userDir)} also holds the team, so this repository has two (#636). ${agy ? 'Of two different builds, the first step stops the run.' : 'Codex then gives the model neither copy of a typed team command, and the hook stops it.'} `
      + `Keep one: node install.mjs --host ${host} --${host}-dir "${slash(dir)}" --uninstall, or the same with "${slash(userDir)}".`);
  }
  if (agy) {
    console.log(`
Done. Next:
  1. In a repo set up with Spec Kit (specify init --here --integration agy), start agy and run a feature:
     /speckit-team <feature idea>. Its first step checks that the team's files are the installed ones, and names
     each guardrail that is weaker here than on Claude Code.
  2. A small change: /speckit-patch <change>
  3. After an update of Antigravity CLI, look at that first step's lines again: the hooks were checked on ${checkedOn}.
  Antigravity support is experimental: docs/hosts.md says what holds there and what does not.`);
    process.exit(0);
  }
  console.log(`
Done. Next:
  1. Required: trust the team's hooks. Start codex, type /hooks and trust the speckit-agents entries. Codex runs no
     hook you have not trusted and says nothing when it skips one, so until then no guardrail is in force.
  2. See that Codex has hooks and agents on: codex features list shows hooks and multi_agent as true.
  3. In a repo set up with Spec Kit, run a feature: $speckit-team <feature idea>
  4. A small change: $speckit-patch <change>
  Codex support is experimental: docs/hosts.md says what holds there and what does not.`);
  process.exit(0);
}
