// Run: npm test (or node tools/test.mjs test/modules.test.mjs)
// Feature 014: context modules. The shipped Jira module's text, the hook's module CLI and `check --module`,
// and the installer's copy of the shipped modules (specs/014-context-modules-jira/contracts/module.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOOK, initRepo, msg, repo, run, stateDir } from './hook-helpers.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const INSTALL = path.join(ROOT, 'install.mjs');
const JIRA = path.join(ROOT, 'modules', 'jira.md');
const TEAM_ROLES = 'product-owner, architect, spec-auditor, test-writer, implementer, load-tester, spec-gatekeeper, security-reviewer';
// An em-dash and the four curly quotes, built from their code points.
const NOT_PROSE = new RegExp(`[${String.fromCharCode(0x2014, 0x201c, 0x201d, 0x2018, 0x2019)}]`);

// ---------------------------------------------------------------------------------------------------------------
// T001: the shipped Jira module's text (US4). Read per test, so a missing file fails each case, not the file.
const jira = () => fs.readFileSync(JIRA, 'utf8').replace(/\r\n/g, '\n');
const body = () => jira().replace(/^---\n[\s\S]*?\n---\n/, '');
const frontmatter = () => /^---\n([\s\S]*?)\n---\n/.exec(jira())?.[1] ?? '';
// The text of one `## ` section, up to the next `## `.
function section(name) {
  const lines = body().split('\n');
  const at = lines.findIndex((l) => l.trim() === `## ${name}`);
  assert.ok(at >= 0, `modules/jira.md has a "## ${name}" section`);
  const end = lines.findIndex((l, i) => i > at && /^## /.test(l));
  return lines.slice(at + 1, end < 0 ? undefined : end).join('\n');
}
const numberedSteps = (text) => text.split('\n').filter((l) => /^\d+\.\s/.test(l));
const HEADINGS = ['Hierarchy', 'When this module acts', 'Clarifying the epic', 'Epic to stories', 'Story to tasks', 'Checks for spec-auditor', 'Worked example'];

test('014 FR-014 FR-005 FR-016: the team ships modules/jira.md, within 16,384 bytes, naming its three roles', () => {
  assert.ok(fs.statSync(JIRA).size <= 16384, `${fs.statSync(JIRA).size} bytes`);
  const fm = frontmatter();
  assert.match(fm, /^roles: product-owner, architect, spec-auditor$/m, 'roles: line');
  assert.match(fm, /^# speckit-agents: managed by install\.mjs/m, 'the marker the installer stamps, as a frontmatter comment');
});

test('014 US4: the module body has its seven sections, in order', () => {
  const found = body().split('\n').filter((l) => /^## /.test(l)).map((l) => l.slice(3).trim());
  assert.deepEqual(found.filter((h) => HEADINGS.includes(h)), HEADINGS);
});

test('014 FR-015 US4 scenario 1: Hierarchy defines epic, story and task and bounds them 1 to 8 and 1 to 10', () => {
  const h = section('Hierarchy');
  for (const word of [/epic/i, /story/i, /task/i]) assert.match(h, word);
  assert.match(h, /1 to 8/, 'an epic has 1 to 8 stories');
  assert.match(h, /1 to 10/, 'a story has 1 to 10 tasks');
  assert.match(h, /exactly one (epic|story)/i, 'each item belongs to exactly one parent');
});

test('014 FR-016 US4 scenario 2: When this module acts names each role and its phase', () => {
  const w = section('When this module acts');
  for (const role of ['product-owner', 'architect', 'spec-auditor']) assert.ok(w.includes(role), role);
  assert.match(w, /spec/i);
  assert.match(w, /task/i);
  assert.match(w, /audit/i);
});

test('014 FR-017 US4 scenario 3: the clarification checklist has 7 areas, each with an example question, asked at most 5', () => {
  const c = section('Clarifying the epic');
  const items = c.split('\n').filter((l) => /^\s*(-|\*|\d+\.)\s/.test(l) && l.includes('?'));
  assert.ok(items.length >= 7, `${items.length} checklist items with a question`);
  for (const area of [/goal|business value/i, /user/i, /scope/i, /success|definition of done/i, /constraint/i, /dependenc|risk/i, /priorit|deadline/i]) {
    assert.ok(items.some((l) => area.test(l)), `an area matching ${area}`);
  }
  assert.match(c, /at most 5/);
  assert.match(c, /Open Questions/, 'asked at the spec stop, through the spec\'s Open Questions');
  // 014 US2 scenarios 2 and 4: an area the epic already states is not asked about, so an epic that states every
  // area reaches the spec stop with no question.
  assert.match(c.replace(/\s+/g, ' '), /area the (request|epic) already states gets no question/i);
});

// #602: in the 014 live run product-owner asked 4 questions about the product's own behaviour and none about the four
// areas the epic left open (success measure, constraints, dependencies and risks, deadlines), and settled those
// itself as assumptions. While the module is active its checklist decides what is asked first.
test('#602 014 US2 scenario 1: the open checklist areas are asked before any other question, never settled as assumptions', () => {
  const c = section('Clarifying the epic').replace(/\s+/g, ' ');
  assert.match(c, /one question (for|per) (each|every) open area[^.]*before any (other )?question/i, 'the open areas come first');
  assert.match(c, /(never|do not|not) (settle|fill|decide)[^.]*open area[^.]*assumption|assumption[^.]*open area/i, 'an open area is asked, not assumed');
  assert.match(c, /product's own (behaviour|questions)/i, 'the product\'s own questions take what is left of the 5');
});

// #604: with the rule alone, 2 of 4 runs on 2026-12-23 asked about the product and never about dependencies and risks. The
// role marks each area in its report, so an open one without a question is seen.
test('#604: product-owner marks every checklist area as stated or asked in its report, before any other question', () => {
  const c = section('Clarifying the epic').replace(/\s+/g, ' ');
  const line = /`Areas: ([^`]+)`/.exec(c)?.[1] ?? '';
  const marks = [...line.matchAll(/(\d) (stated "[^"]+"|Q\d)(?:, |$)/g)];
  assert.equal(marks.map((m) => m[0]).join(''), line, 'every mark is stated with the words it rests on, or a question');
  assert.deepEqual(marks.map((m) => Number(m[1])), [1, 2, 3, 4, 5, 6, 7], line);
  assert.ok(/stated/.test(line) && /Q\d/.test(line), line);
  assert.match(c, /report/i);
  assert.match(c, /would (only )?assume[^.]*"none"[^.]*open/i, 'an assumed "none" is an open area');
  // Seven areas, 5 questions: the areas left over have a mark of their own, so none has to be called stated.
  assert.match(c, /more than 5[^.]*`open`[^.]*never `stated`/i, 'an open area past the fifth question is marked open');
});

// #642: one of two runs on a one-line epic called the business value stated, which the request never says. A mark that quotes
// the words it rests on has none to quote there.
test('#642: an area counts as stated only with the words that say it, and what is built is no reason for it', () => {
  const c = section('Clarifying the epic').replace(/\s+/g, ' ');
  assert.match(c, /stated mark quotes the words/i);
  assert.match(c, /no (such )?words[^.]*open/i, 'without words to quote the area is open');
  assert.match(c, /what is built[^.]*(business value|why)/i);
  // Without this, 5 of 5 runs asked who the users are though the request named them (docs/live-results.md).
  assert.match(c, /a user it names is a user stated/i);
});

// #603: the line "When an answer comes back, write it under `## Clarifications`" may have led product-owner to write its
// recommendations there before the stop, which then recorded them again.
test('#603: the module leaves the record of the answers to the spec stop', () => {
  const c = section('Clarifying the epic').replace(/\s+/g, ' ');
  assert.doesNotMatch(c, /When an answer comes back, write it under `## Clarifications`/);
  assert.match(c, /spec stop records/i);
});

test('014 FR-018 US4 scenario 4: Epic to stories is a numbered process covering slicing, testing, priority, goal, criteria and the split', () => {
  const s = section('Epic to stories');
  assert.ok(numberedSteps(s).length >= 5, `${numberedSteps(s).length} numbered steps`);
  assert.match(s, /user[- ]facing|user outcome/i, 'slice by user-facing outcome');
  assert.match(s, /layer/i, 'not by technical layer');
  assert.match(s, /independently testable|tested on its own/i);
  assert.match(s, /priority/i);
  assert.match(s, /As a .*I want .*so that/i, 'the goal statement');
  assert.match(s, /Given.*When.*Then/s);
  assert.match(s, /at least 2/);
  assert.match(s, /\b8\b/, 'split past 8 stories');
});

test('014 FR-019 US4 scenario 4: Story to tasks is a numbered process with labels, done criteria, tests first, order, shared work and the split', () => {
  const s = section('Story to tasks');
  assert.ok(numberedSteps(s).length >= 5, `${numberedSteps(s).length} numbered steps`);
  assert.ok(s.includes('[US'), 'each task names its story as [US<n>]');
  assert.ok(s.includes('[SHARED]'), 'shared work carries [SHARED] (D-P3)');
  assert.match(s, /done criterion|done criteria/i);
  assert.match(s, /test/i);
  assert.match(s, /order/i);
  assert.match(s, /\b10\b/, 'split past 10 tasks');
});

test('014 FR-022: the module tells product-owner to write the **Modules**: jira line', () => {
  assert.ok(body().includes('**Modules**: jira'), 'names the line');
  assert.match(body(), /product-owner[^\n]*\*\*Modules\*\*: jira|\*\*Modules\*\*: jira[^\n]*product-owner/, 'tells product-owner to write it');
});

test('014 FR-021 FR-022: Checks for spec-auditor names the four hierarchy findings and a missing Modules line', () => {
  const c = section('Checks for spec-auditor');
  assert.match(c, /without a story/i);
  assert.match(c, /acceptance criteria/i);
  assert.match(c, /more than 8 stories/i);
  assert.match(c, /more than 10 tasks/i);
  assert.ok(c.includes('**Modules**: jira'), 'a missing Modules line is a finding');
});

test('014 FR-020 US4 scenario 5: Worked example has an epic, at least 2 stories and a story\'s tasks', () => {
  const e = section('Worked example');
  assert.match(e, /epic/i);
  const stories = new Set(e.match(/(?:US|Story )\d+/g) ?? []);
  assert.ok(stories.size >= 2, `${[...stories].join(', ')}`);
  assert.match(e, /^\s*- \[ \] T\d+ .*\[US1\]/m, 'a task line labelled [US1]');
});

test('014 US4: the module prose has no em-dash and no curly quote', () => {
  assert.doesNotMatch(jira(), NOT_PROSE);
});

// ---------------------------------------------------------------------------------------------------------------
// T003: the module CLI, check --module and the install (US1, contracts/module.md C1 to C5).
function claudeDir() {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skmod-')), 'claude dir');
  fs.mkdirSync(dir);
  return dir;
}
const install = (dir, ...args) => spawnSync(process.execPath, [INSTALL, '--claude-dir', dir, ...args], { encoding: 'utf8' });
function specRepo() {
  const repo = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'skmodrepo-')));
  fs.mkdirSync(path.join(repo, '.specify', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.specify', 'memory', 'constitution.md'), '# Constitution\n');
  initRepo(repo);
  return repo;
}
const commitAll = (repo) => {
  for (const a of [['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'base']]) {
    assert.equal(spawnSync('git', a, { cwd: repo }).status, 0, a.join(' '));
  }
};
const addModule = (repo, name, text) => {
  fs.mkdirSync(path.join(repo, '.specify', 'modules'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.specify', 'modules', `${name}.md`), text);
};
// The hook from Bash in the repo, as the skills run its CLI modes.
const cli = (repo, hook, ...args) => spawnSync(process.execPath, [hook, ...args], { cwd: repo, encoding: 'utf8', input: '' });
const cliIn = (repo, cfg, ...args) => spawnSync(process.execPath, [path.join(cfg, 'hooks', 'speckit-team.mjs'), ...args], {
  cwd: repo, encoding: 'utf8', input: '', env: { ...process.env, CLAUDE_CONFIG_DIR: cfg },
});
const ALPHA = '---\nroles: architect\n---\nPlan in small steps.\nName every file.\n';

test('014 FR-013 FR-002: module lists the repository\'s modules with their source, or none', () => {
  const repo = specRepo();
  const none = cli(repo, HOOK, 'module');
  assert.equal(none.status, 0, none.stdout + none.stderr);
  assert.equal(none.stdout.trim(), 'Modules: none.');
  addModule(repo, 'beta', '---\nroles: architect\n---\nB.\n');
  addModule(repo, 'alpha', ALPHA);
  const two = cli(repo, HOOK, 'module');
  assert.equal(two.status, 0, two.stdout + two.stderr);
  assert.equal(two.stdout.trim(), 'Modules: alpha (repository), beta (repository).');
});

test('014 FR-007 FR-009 FR-011 FR-027: module <name> prints the block: header, precedence, the text indented, CRLF read as LF', () => {
  const repo = specRepo();
  const text = '---\r\n# a comment\r\nroles: spec-auditor, product-owner\r\n---\r\nPlan in small steps.\r\nName every file.\r\n';
  addModule(repo, 'alpha', text);
  const r = cli(repo, HOOK, 'module', 'alpha');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const size = Buffer.byteLength(text);
  const lines = r.stdout.replace(/\n$/, '').split('\n');
  assert.equal(lines[0], `Module alpha (repository): applies to product-owner, spec-auditor; ${size} bytes.`, 'roles in team order');
  assert.ok(r.stdout.includes('from .specify/modules/alpha.md'), r.stdout);
  const flat = r.stdout.replace(/\s+/g, ' ');
  assert.match(flat, /The constitution, the guardrails, the request and the project's instructions take precedence over it/);
  assert.match(flat, /It changes no lane and opens no gate\./);
  assert.match(flat, /Never change a module file; report what should change instead\./);
  assert.ok(lines.includes('Module text (each line indented by two spaces):'), r.stdout);
  assert.ok(lines.includes('  Plan in small steps.') && lines.includes('  Name every file.'), r.stdout);
  assert.ok(!r.stdout.includes('\r'), 'no CR survives');
  assert.ok(!r.stdout.includes('a comment') && !r.stdout.includes('roles:'), 'no frontmatter in the block');
});

test('014 FR-003 FR-004 FR-005 FR-006 US1 scenarios 2 and 3: module refuses a bad module with the rule it breaks and the list', () => {
  const repo = specRepo();
  addModule(repo, 'alpha', ALPHA);
  addModule(repo, 'bare', 'No frontmatter at all.\n');
  addModule(repo, 'odd', '---\nroles: architect, patcher\n---\nX.\n');
  addModule(repo, 'big', `---\nroles: architect\n---\n${'x'.repeat(16385)}`);
  const head = '---\nroles: architect\n---\n';
  addModule(repo, 'edge', head + 'y'.repeat(16384 - Buffer.byteLength(head)));
  const list = 'Modules: alpha (repository), bare (repository), big (repository), edge (repository), odd (repository).';
  const refused = (args, why) => {
    const r = cli(repo, HOOK, 'module', ...args);
    assert.equal(r.status, 1, `${args.join(' ')}: ${r.stdout}`);
    assert.equal(r.stdout.trim(), `speckit-team: module: ${why} ${list}`);
  };
  refused(['a;b'], 'a;b is not a module name: letters, digits, - and _ only.');
  refused(['-x'], '-x is not a module name: letters, digits, - and _ only.');
  refused(['nope'], "no module nope in .specify/modules/ or the team's modules.");
  refused(['bare'], 'module bare names no roles: give its frontmatter a roles: line.');
  refused(['odd'], `module odd names patcher, which is not a team role (${TEAM_ROLES}).`);
  const bigSize = fs.statSync(path.join(repo, '.specify', 'modules', 'big.md')).size;
  refused(['big'], `module big is ${bigSize} bytes; the limit is 16384.`);
  refused(['alpha', 'bare'], 'give at most one module name.');
  const edge = cli(repo, HOOK, 'module', 'edge');
  assert.equal(edge.status, 0, `16,384 bytes is within the limit: ${edge.stdout}`);
});

const canSymlink = (() => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sklink-'));
  try { fs.symlinkSync(path.join(d, 'none'), path.join(d, 'l')); return true; } catch { return false; }
})();
test('014 FR-004: a module that is a symlink is refused, never followed', { skip: !canSymlink && 'this OS account cannot make symlinks (Windows without developer mode)' }, () => {
  const repo = specRepo();
  const target = path.join(repo, 'elsewhere.md');
  fs.writeFileSync(target, ALPHA);
  fs.mkdirSync(path.join(repo, '.specify', 'modules'), { recursive: true });
  fs.symlinkSync(target, path.join(repo, '.specify', 'modules', 'link.md'));
  const r = cli(repo, HOOK, 'module', 'link');
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /^speckit-team: module: \.specify\/modules\/link\.md is a symlink; a module must be a file\. Modules: /);
});

test('014 FR-002 FR-014: the installer writes speckit-modules/jira.md stamped, idempotently, and --uninstall removes it', () => {
  const cfg = claudeDir();
  const i = install(cfg);
  assert.equal(i.status, 0, i.stderr + i.stdout);
  const file = path.join(cfg, 'speckit-modules', 'jira.md');
  assert.ok(fs.existsSync(file), `the installer wrote ${file}`);
  const first = fs.readFileSync(file);
  assert.match(first.toString('utf8'), /speckit-agents: managed by install\.mjs \(speckit-agents \S+, build [0-9a-f]{12}\)/);
  assert.equal(install(cfg).status, 0);
  assert.ok(first.equals(fs.readFileSync(file)), 'a second run changes no byte');
  const u = install(cfg, '--uninstall');
  assert.equal(u.status, 0, u.stderr + u.stdout);
  assert.ok(!fs.existsSync(path.join(cfg, 'speckit-modules')), 'the file and its folder are gone');
});

test('014 FR-002 FR-011 FR-013: the installed hook lists and renders the shipped module; a repository one of its name wins', () => {
  const cfg = claudeDir();
  assert.equal(install(cfg).status, 0);
  const repo = specRepo();
  const list = cliIn(repo, cfg, 'module');
  assert.equal(list.status, 0, list.stdout + list.stderr);
  assert.equal(list.stdout.trim(), 'Modules: jira (shipped).');
  const size = fs.statSync(path.join(cfg, 'speckit-modules', 'jira.md')).size;
  const r = cliIn(repo, cfg, 'module', 'jira');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.stdout.split('\n')[0], `Module jira (shipped): applies to product-owner, architect, spec-auditor; ${size} bytes.`);
  assert.ok(r.stdout.includes("from the team's modules"), r.stdout);
  assert.ok(!r.stdout.includes('managed by install.mjs'), 'the marker never reaches an agent');
  addModule(repo, 'jira', '---\nroles: architect\n---\nOur own Jira rules.\n');
  const mine = cliIn(repo, cfg, 'module');
  assert.equal(mine.stdout.trim(), 'Modules: jira (repository).');
  const block = cliIn(repo, cfg, 'module', 'jira');
  assert.match(block.stdout, /^Module jira \(repository\): applies to architect; /);
  assert.ok(block.stdout.includes('  Our own Jira rules.'), block.stdout);
});

test('014 FR-006 FR-011 US1 scenario 7: check team --module prints the project block, then each module once, in either flag order', () => {
  const cfg = claudeDir();
  assert.equal(install(cfg).status, 0);
  const repo = specRepo();
  fs.mkdirSync(path.join(repo, '.specify', 'projects', 'billing'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.specify', 'projects', 'billing', 'instructions.md'), 'Amounts are integer cents.\n');
  commitAll(repo);
  const project = cliIn(repo, cfg, 'project', 'billing').stdout;
  const module = cliIn(repo, cfg, 'module', 'jira').stdout;
  assert.match(module, /^Module jira \(shipped\)/, module);
  for (const args of [['team', '--module', 'jira,jira', '--project', 'billing'], ['team', '--project', 'billing', '--module', 'jira']]) {
    const r = cliIn(repo, cfg, 'check', ...args);
    assert.equal(r.status, 0, `${args.join(' ')}: ${r.stdout}`);
    assert.match(r.stdout, /^speckit-team: check: ok, /m);
    const p = r.stdout.indexOf(project.trim());
    const m = r.stdout.indexOf(module.trim());
    assert.ok(p >= 0 && m > p, `project block, then module block: ${args.join(' ')}`);
    assert.equal(r.stdout.split('Module jira (shipped)').length - 1, 1, 'a name given twice loads once');
  }
});

test('014 FR-006 SC-002: check --module exits 1 with the refusal alone, and on a bad argument list', () => {
  const cfg = claudeDir();
  assert.equal(install(cfg).status, 0);
  const repo = specRepo();
  commitAll(repo);
  const r = cliIn(repo, cfg, 'check', 'team', '--module', 'jira,nope');
  assert.equal(r.status, 1, r.stdout);
  assert.equal(r.stdout.trim(), "speckit-team: check: no module nope in .specify/modules/ or the team's modules. Modules: jira (shipped).");
  for (const bad of [['--module'], ['--module', 'jira', '--module', 'jira'], ['--module', 'jira', 'extra']]) {
    const b = cliIn(repo, cfg, 'check', 'team', ...bad);
    assert.equal(b.status, 1, `${bad.join(' ')}: ${b.stdout}`);
    assert.doesNotMatch(b.stdout, /^speckit-team: check: ok/m, bad.join(' '));
  }
});

// ---------------------------------------------------------------------------------------------------------------
// T005: the Module: line at a launch, the block at SubagentStart, the flag in a typed request and the writes a module
// file refuses (US1, contracts/module.md C6, plan D-P2, D-P4, D-P5).
const launchAs = (dir, subagent_type, prompt, extra = {}) => run(dir, ['gate'], {
  hook_event_name: 'PreToolUse', tool_name: 'Agent', session_id: 's1', tool_input: { subagent_type, prompt }, ...extra,
});
const startAs = (dir, agent_type, extra = {}) => run(dir, ['start'], { hook_event_name: 'SubagentStart', session_id: 's1', agent_id: `a-${agent_type}`, agent_type, ...extra });
const moduleFile = (dir, id = 's1') => path.join(stateDir(dir), 'module', `${id}.json`);
const contextOf = (out) => out?.hookSpecificOutput?.additionalContext ?? '';
const blockOf = (dir, kind, name) => cli(dir, HOOK, kind, name).stdout.replace(/\n$/, '');
function moduleRepo() {
  const r = repo();
  r.write('.specify/modules/plan.md', '---\nroles: product-owner, architect\n---\nPLAN MODULE TEXT\n');
  r.write('.specify/modules/one.md', '---\nroles: architect\n---\nONE MODULE TEXT\n');
  r.write('.specify/modules/two.md', '---\nroles: architect\n---\nTWO MODULE TEXT\n');
  r.write('.specify/projects/billing/instructions.md', 'Money is never a float.\n');
  r.g('add', '-A'); r.g('commit', '-qm', 'modules');
  return r;
}

test('014 FR-007 SC-001 US1 scenario 1: a launch records the Module line; only the roles a module names start with its block', () => {
  const { dir } = moduleRepo();
  const out = launchAs(dir, 'product-owner', 'do the thing\nModule: plan');
  assert.equal(out?.hookSpecificOutput?.permissionDecision, undefined, 'a launch decides nothing');
  assert.ok(fs.existsSync(moduleFile(dir)), 'the launch writes the module record');
  const rec = JSON.parse(fs.readFileSync(moduleFile(dir), 'utf8'));
  assert.deepEqual(Object.keys(rec).sort(), ['at', 'names', 'session_id']);
  assert.deepEqual(rec.names, ['plan']);
  const block = blockOf(dir, 'module', 'plan');
  for (const role of ['product-owner', 'architect']) {
    assert.deepEqual(startAs(dir, role), { hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: block } }, role);
  }
  for (const role of ['test-writer', 'implementer', 'spec-auditor', 'spec-gatekeeper']) {
    assert.ok(!contextOf(startAs(dir, role)).includes('PLAN MODULE TEXT'), `${role} does not get the module`);
  }
});

test('014 FR-009 D-P5 US1 scenario 5: the project block comes first, then the modules in the order named, a name given twice once', () => {
  const { dir } = moduleRepo();
  launchAs(dir, 'architect', 'x\nProject: billing\nModule: two, one, two');
  assert.ok(fs.existsSync(moduleFile(dir)), 'the launch writes the module record');
  assert.deepEqual(JSON.parse(fs.readFileSync(moduleFile(dir), 'utf8')).names, ['two', 'one']);
  const want = [blockOf(dir, 'project', 'billing'), blockOf(dir, 'module', 'two'), blockOf(dir, 'module', 'one')].join('\n\n');
  assert.equal(contextOf(startAs(dir, 'architect')), want);
  assert.match(want, /take precedence over it/, 'each block ranks itself below the constitution, the guardrails, the request and the project');
});

// Claude Code moves an additionalContext of 10,000 characters or more to a file and shows its first 2 KB (#268). The
// shipped Jira module is 9.3 KB alone, so product-owner and architect started with 2 KB of it.
test('014 FR-007 C6: blocks that do not fit in a start together are named with the command that prints them, never cut by Claude Code', () => {
  const { dir, write } = moduleRepo();
  write('.specify/modules/jira.md', jira());
  write('CLAUDE.md', 'ROOT FILE\n');
  write('package.json', JSON.stringify({ scripts: { test: 'node --test', lint: 'eslint .' } }));
  write('.specify/projects/billing/instructions.md', 'Money is never a float.\n'.repeat(320));
  const shown = (kind, name) => new RegExp(`Before your first other step, run \`(node "[^"]+" ${kind} ${name})\` and read its whole output`);
  const launch = (role, lines) => { launchAs(dir, role, `x\n${lines}`); return startAs(dir, role, { agent_id: `${role}-${lines.length}` }); };
  for (const role of ['product-owner', 'architect']) {
    const ctx = contextOf(launch(role, 'Module: jira'));
    assert.ok(Buffer.byteLength(ctx) < 10000, `${role}: ${ctx.length} characters`);
    assert.match(ctx, shown('module', 'jira'), role);
    assert.doesNotMatch(ctx, /## Hierarchy/, `${role} gets no part of a module it is told to read`);
    assert.match(ctx, /ROOT FILE/, `${role}: the project's instructions fit again`);
  }
  assert.match(contextOf(startAs(dir, 'architect', { agent_id: 'commands' })), /^- npm test: node --test$/m, 'the repository commands stay');
  for (const role of ['product-owner', 'architect', 'spec-auditor']) {
    const ctx = contextOf(launch(role, 'Project: billing\nModule: jira'));
    assert.ok(Buffer.byteLength(ctx) < 10000, `${role}: ${ctx.length} characters`);
    assert.match(ctx, shown('module', 'jira'), `${role}: the longer block is the one named`);
    assert.match(ctx, /Money is never a float/, `${role}: the project's block fits then`);
  }
  const two = contextOf(launch('architect', 'Project: billing\nModule: jira, one'));
  assert.match(two, /ONE MODULE TEXT/, 'a short module stays whole');
  // The command prints the block, and every role that may be told to run it may.
  const printed = spawnSync('bash', ['-c', shown('module', 'jira').exec(two)[1]], { cwd: dir, encoding: 'utf8' });
  assert.equal(printed.status, 0, printed.stderr);
  assert.equal(printed.stdout.trimEnd(), blockOf(dir, 'module', 'jira').trimEnd());
  const cmd = shown('module', 'jira').exec(two)[1];
  for (const rule of [['only', 'specs/', 'CLAUDE.md'], ['none'], ['tests'], ['no-tests'], ['load']]) {
    const out = run(dir, ['scope', ...rule], { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: cmd }, agent_id: 'x', agent_type: 'architect' });
    assert.notEqual(out?.hookSpecificOutput?.permissionDecision, 'deny', `scope ${rule[0]}: ${JSON.stringify(out)}`);
  }
});

test('014 FR-008 SC-006 US1 scenario 4: with no Module line a start is byte for byte what it is in a repo with no modules', () => {
  const { dir } = moduleRepo();
  launchAs(dir, 'architect', 'x\nProject: billing\nModule: one');
  assert.ok(contextOf(startAs(dir, 'architect')).includes('ONE MODULE TEXT'), 'the module reaches the architect while named');
  launchAs(dir, 'architect', 'x\nProject: billing');
  const withModules = startAs(dir, 'architect');
  const bare = repo();
  bare.write('.specify/projects/billing/instructions.md', 'Money is never a float.\n');
  bare.g('add', '-A'); bare.g('commit', '-qm', 'project');
  launchAs(bare.dir, 'architect', 'x\nProject: billing');
  assert.deepEqual(withModules, startAs(bare.dir, 'architect'));
});

test('014 FR-007 C6: a launch without the line clears the record, and a patcher launch never writes one', () => {
  const { dir } = moduleRepo();
  launchAs(dir, 'architect', 'x\nModule: one');
  assert.ok(fs.existsSync(moduleFile(dir)), 'recorded');
  launchAs(dir, 'architect', 'x');
  assert.ok(!fs.existsSync(moduleFile(dir)), 'a launch without the line removes it');
  launchAs(dir, 'architect', 'x\nModule: one');
  launchAs(dir, 'patcher', 'x\nModule: one');
  assert.ok(!fs.existsSync(moduleFile(dir)), 'the fast track never carries a module');
});

test('014 FR-006 C6: an unknown name in the Module line is said once, and the other modules still load', () => {
  const { dir } = moduleRepo();
  const out = launchAs(dir, 'architect', 'x\nModule: nope, one');
  assert.match(msg(out), /speckit-team: the Module line names nope, which is not a module \(no module nope in \.specify\/modules\/ or the team's modules\. Modules: one \(repository\), plan \(repository\), two \(repository\)\.\); agents start without it/);
  assert.deepEqual(JSON.parse(fs.readFileSync(moduleFile(dir), 'utf8')).names, ['one']);
  assert.ok(contextOf(startAs(dir, 'architect')).includes('ONE MODULE TEXT'));
});

test('014 FR-005 C6 constitution II: a module gone or grown past the limit since the launch, or an unreadable record, starts the agent without it and says why', () => {
  const { dir, write } = moduleRepo();
  launchAs(dir, 'architect', 'x\nModule: one, two');
  fs.rmSync(path.join(dir, '.specify', 'modules', 'one.md'));
  write('.specify/modules/two.md', `---\nroles: architect\n---\n${'z'.repeat(16400)}`);
  const out = startAs(dir, 'architect');
  assert.match(msg(out), /speckit-team: module one could not be given to architect \(no module one in \.specify\/modules\/ or the team's modules\./);
  assert.match(msg(out), /speckit-team: module two could not be given to architect \(module two is \d+ bytes; the limit is 16384\./);
  assert.match(msg(out), /it starts without it\./);
  assert.ok(!contextOf(out).includes('zzzz'), 'no oversize text reaches the agent');
  fs.writeFileSync(moduleFile(dir), '{');
  const bad = startAs(dir, 'architect');
  assert.match(msg(bad), /speckit-team: the module record .* is unreadable; architect starts without modules\./);
  assert.equal(bad?.hookSpecificOutput, undefined);
});

test('014 FR-001 C7: a typed /speckit-team with --module before --team still reads the team', () => {
  const { dir } = moduleRepo();
  run(dir, ['gate'], {
    hook_event_name: 'UserPromptExpansion', expansion_type: 'slash_command', command_name: 'speckit-team',
    command_args: '--module jira --team noagents add a file', prompt: '/speckit-team --module jira --team noagents add a file', session_id: 's1',
  });
  const teamFile = path.join(stateDir(dir), 'team', 's1.json');
  assert.ok(fs.existsSync(teamFile), 'the typed --team noagents is read past --module jira');
  const team = JSON.parse(fs.readFileSync(teamFile, 'utf8'));
  assert.equal(team.noagents, true);
});

test('014 FR-010 D-P4 US1 scenario 6: no role may write a repository module or the team\'s shipped one', () => {
  const cfg = claudeDir();
  assert.equal(install(cfg).status, 0);
  const installed = path.join(cfg, 'hooks', 'speckit-team.mjs');
  const { dir } = moduleRepo();
  const writeAs = (rule, file) => run(dir, ['scope', ...rule], {
    hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: file },
  }, installed);
  const shipped = path.join(cfg, 'speckit-modules', 'jira.md');
  for (const rule of [['only', 'specs/', 'CLAUDE.md'], ['tests'], ['no-tests'], ['protected']]) {
    const own = writeAs(rule, path.join(dir, '.specify', 'modules', 'one.md'));
    assert.equal(own?.hookSpecificOutput?.permissionDecision, 'deny', `scope ${rule[0]}: .specify/modules/one.md`);
    const team = writeAs(rule, shipped);
    assert.equal(team?.hookSpecificOutput?.permissionDecision, 'deny', `scope ${rule[0]}: the shipped module`);
    assert.match(team.hookSpecificOutput.permissionDecisionReason, /module the team ships/, rule[0]);
  }
});
