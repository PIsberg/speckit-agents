// Run: npm test (or node tools/test.mjs test/install.test.mjs)
// Installs into throwaway Claude config dirs (with a space in the path) and checks what lands there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initRepo } from './hook-helpers.mjs';

const INSTALL = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'install.mjs');
const AGENTS = ['product-owner', 'architect', 'spec-auditor', 'test-writer', 'implementer', 'load-tester', 'spec-gatekeeper', 'security-reviewer', 'patcher'];
const UNRELATED = { matcher: 'Bash', hooks: [{ type: 'command', command: 'my-own-hook' }] };

function claudeDir(settings) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skagents-')), 'claude dir');
  fs.mkdirSync(dir);
  if (settings !== undefined) {
    fs.writeFileSync(path.join(dir, 'settings.json'), typeof settings === 'string' ? settings : JSON.stringify(settings, null, 2));
  }
  return dir;
}
const install = (dir, ...args) => spawnSync(process.execPath, [INSTALL, '--claude-dir', dir, ...args], { encoding: 'utf8' });
const settingsOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
const backups = (dir) => fs.readdirSync(dir).filter((f) => f.includes('.bak-speckit-agents'));
// Install then uninstall, returning what is left in the config dir.
function roundTrip(dir) {
  const i = install(dir);
  assert.equal(i.status, 0, i.stderr + i.stdout);
  const u = install(dir, '--uninstall');
  assert.equal(u.status, 0, u.stderr + u.stdout);
  return fs.readdirSync(dir).sort();
}
const bytes = (dir) => fs.readFileSync(path.join(dir, 'settings.json'));
const gates = (s) => Object.entries(s.hooks ?? {}).flatMap(([event, groups]) => groups
  .filter((g) => g.hooks.some((h) => h.command.includes('speckit-team.mjs'))).map((g) => `${event}:${g.matcher}`));
// The settings.json entries the installer owns, as `event:matcher`, sorted.
// SubagentStart matches the eight roles, so every team agent can start with its session's project.
const START_MATCHER = 'product-owner|architect|spec-auditor|test-writer|implementer|load-tester|spec-gatekeeper|security-reviewer|patcher';
// #231: PostToolUse on Agent relays what a subagent's hooks said at its Stop to the main session.
const GATES = ['PostToolUse:Agent', 'PreToolUse:Skill|Agent', `SubagentStart:${START_MATCHER}`, 'UserPromptExpansion:speckit-implement|speckit\\.implement|speckit-team'];
// Prose wraps at any space, so a phrase is matched on the text with its line breaks collapsed.
const flat = (s) => s.replace(/\s+/g, ' ');

test('install lays down agents, skill, hook and both settings gates, keeping other hooks', () => {
  const dir = claudeDir({ model: 'opus', hooks: { PreToolUse: [UNRELATED, {
    matcher: 'Skill', hooks: [{ type: 'command', command: 'node C:/old/place/speckit-team.mjs gate' }] }] } });
  const r = install(dir);
  assert.equal(r.status, 0, r.stderr + r.stdout);

  const hookPath = path.join(dir, 'hooks', 'speckit-team.mjs').split(path.sep).join('/');
  for (const a of AGENTS) {
    assert.ok(fs.existsSync(path.join(dir, 'agents', `${a}.md`)), `agents/${a}.md installed`);
    const text = fs.readFileSync(path.join(dir, 'agents', `${a}.md`), 'utf8');
    assert.doesNotMatch(text, /\{\{HOOK\}\}/, a);
    assert.match(text, /speckit-agents: managed/, a);
  }
  const implementer = fs.readFileSync(path.join(dir, 'agents', 'implementer.md'), 'utf8');
  assert.match(implementer, new RegExp(`node "${hookPath}" gate retries`));
  assert.match(implementer, new RegExp(`node "${hookPath}" result`));
  const securityReviewer = fs.readFileSync(path.join(dir, 'agents', 'security-reviewer.md'), 'utf8');
  assert.match(securityReviewer, new RegExp(`node "${hookPath}" ends "VERDICT: PASS" "VERDICT: FAIL"`));
  assert.ok(fs.existsSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md')));

  // 003 FR-001, FR-006, FR-012, plan.md decision 14: the fast track's agent and skill.
  assert.ok(fs.existsSync(path.join(dir, 'agents', 'patcher.md')), 'agents/patcher.md installed');
  const patcher = fs.readFileSync(path.join(dir, 'agents', 'patcher.md'), 'utf8');
  assert.match(patcher, new RegExp(`node "${hookPath}" patch`));
  // #444: patch judges the protected paths itself, so a write starts one hook process.
  assert.doesNotMatch(patcher, /scope protected/);
  assert.match(patcher, new RegExp(`node "${hookPath}" ends DONE FAILED ESCALATE`));
  assert.ok(fs.existsSync(path.join(dir, 'skills', 'speckit-patch', 'SKILL.md')), 'skills/speckit-patch installed');
  const patchSkill = fs.readFileSync(path.join(dir, 'skills', 'speckit-patch', 'SKILL.md'), 'utf8');
  assert.match(patchSkill, /speckit-agents: managed/);
  assert.match(patchSkill, /^name: speckit-patch$/m);
  assert.match(patchSkill, /^disable-model-invocation: true$/m);
  assert.doesNotMatch(patchSkill, /\{\{HOOK\}\}/);

  const s = settingsOf(dir);
  assert.equal(s.model, 'opus');
  assert.deepEqual(s.hooks.PreToolUse[0], UNRELATED);
  // 003 FR-009: the fast track adds no settings gate, so the team's gates are exactly these.
  assert.deepEqual(gates(s).sort(), GATES);
  assert.ok(!JSON.stringify(s).includes('C:/old/place'), 'stale gate replaced, not duplicated');
  assert.equal(backups(dir).length, 1, 'settings.json backed up before the change');
  assert.match(r.stdout, /verified\s+installed hook runs/);
  assert.match(r.stdout, /\/speckit-patch/, 'the final Next lines name /speckit-patch');
});

// #228: the hook runs the drift check from a second file beside it. Installed alone, spec-gatekeeper's
// APPROVED would be recorded unchecked; installed together, the pair refuses an APPROVED with drift.
test('#228: the drift check is installed beside the hook, and the installed hook runs it', () => {
  const dir = claudeDir();
  const r = install(dir);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const mod = path.join(dir, 'hooks', 'speckit-drift.mjs');
  assert.ok(fs.existsSync(mod), 'hooks/speckit-drift.mjs installed');
  assert.match(fs.readFileSync(mod, 'utf8'), /speckit-agents: managed by install\.mjs/);
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'skdrift-inst-'));
  const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };
  put('.specify/feature.json', JSON.stringify({ feature_directory: 'specs/001-x' }));
  put('specs/001-x/tasks.md', '- [X] T001 Test FR-006 in `test/a.test.js`\n');
  put('test/a.test.js', "test('imports only its own module', () => {});\n");
  initRepo(repo);
  const out = spawnSync(process.execPath, [path.join(dir, 'hooks', 'speckit-team.mjs'), 'ends', '--record', 'APPROVED', 'REJECTED'], {
    input: JSON.stringify({ cwd: repo, hook_event_name: 'PreToolUse', tool_name: 'SubagentHandback', agent_id: 'gk1', tool_input: { message: 'ok\n\nAPPROVED' } }),
    encoding: 'utf8',
  });
  assert.match(out.stdout, /FR-006 is in none of test\/a\.test\.js/, out.stdout + out.stderr);
  assert.equal(install(dir, '--uninstall').status, 0);
  assert.ok(!fs.existsSync(mod), 'uninstall removes it');
});

// 003 FR-002, FR-003, FR-004, FR-006, FR-012, plan.md decision 16 point 3: the prose rules.
test("installed patcher.md states the fast track's rules", () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  assert.ok(fs.existsSync(path.join(dir, 'agents', 'patcher.md')), 'agents/patcher.md installed');
  const text = fs.readFileSync(path.join(dir, 'agents', 'patcher.md'), 'utf8');
  for (const re of [/DONE/, /FAILED/, /ESCALATE/, /regression test/i, /passed, failed, skipped or not run/i,
    /not yours/i, /git mv/i, /never commit/i, /never push/i, /\bgh\b/, /git reset --hard/i, /git clean/i,
    /naming it/i, /never merge/i, /\/speckit-team/, /never start/i]) assert.match(text, re);
  assert.doesNotMatch(text, /gh pr create/);
  assert.doesNotMatch(text, /git switch -c/);
});

// #243: the exemption line is one phrase that patcher's report, the end check (hooks/speckit-team.mjs,
// NO_TEST_LINE) and the skill's reading of the stop all share. Pinned here so a rename reaches all three.
test('the fast track\'s "No test:" exemption is named by patcher.md and the speckit-patch skill (#243)', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const patcher = fs.readFileSync(path.join(dir, 'agents', 'patcher.md'), 'utf8');
  assert.match(patcher, /`No test: <reason>`/);
  const skill = fs.readFileSync(path.join(dir, 'skills', 'speckit-patch', 'SKILL.md'), 'utf8');
  assert.match(skill, /`No test:` line/);
  const hook = fs.readFileSync(path.join(dir, 'hooks', 'speckit-team.mjs'), 'utf8');
  assert.match(hook, /const NO_TEST_LINE = \/\^\[\\s\*>#-\]\*No test:/);
});

// 003 research R15, plan.md decisions 14 to 16, spec audit finding H1: the commit-after-the-check steps.
test('installed speckit-patch skill commits only after the end check, and never on an empty record', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const hookPath = path.join(dir, 'hooks', 'speckit-team.mjs').split(path.sep).join('/');
  assert.ok(fs.existsSync(path.join(dir, 'skills', 'speckit-patch', 'SKILL.md')), 'skills/speckit-patch installed');
  const text = fs.readFileSync(path.join(dir, 'skills', 'speckit-patch', 'SKILL.md'), 'utf8');
  assert.ok(text.includes(`git hash-object -- "${hookPath}"`), 'noted hash of the installed hook');
  for (const re of [/git switch -c patch\//, /patch-accepted\.json/, /git add --/, /git commit -m/, /git add -A/,
    /git push -u origin/, /--force/, /gh pr create/, /DONE/, /passed/, /commit nothing and report the run as FAILED/,
    /never merge/i, /never start/i, /\/speckit-team/]) assert.match(text, re);
  const empty = /`files` is empty[^]*commit nothing, push nothing and open no pull request/i.exec(text);
  assert.ok(empty, 'the empty-record rule is stated');
  assert.ok(empty.index < text.indexOf('git commit -m'), 'the empty-record rule comes before the first git commit -m');
});

// #73, from the sixth spec audit of PR #76: without .specify/ every fast-track hook is inactive (FR-010),
// so patcher would run with no budget and no protected paths. The skill must stop before anything else.
test('installed speckit-patch skill stops first when .specify/ is missing', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const text = fs.readFileSync(path.join(dir, 'skills', 'speckit-patch', 'SKILL.md'), 'utf8');
  const stop = /`\.specify\/` exists\. If not, stop/.exec(text);
  assert.ok(stop, 'the precondition is stated');
  assert.ok(stop.index < text.indexOf('## 2.'), 'it comes before the branch is created');
  assert.ok(stop.index < text.indexOf('Launch `patcher`'), 'and before patcher is launched');
});

// #72, the start record out of patcher's reach: the hook's start record is a file patcher's shell can
// rewrite, so the main session keeps its own copy of what a rewrite could hide. It notes the
// remote-tracking refs before the launch and compares them before it commits, and keeps the files
// dirty at the start out of the commit by its own list.
test("installed speckit-patch skill checks the remote-tracking refs and the dirty files against its own notes before it commits (#72)", () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const text = fs.readFileSync(path.join(dir, 'skills', 'speckit-patch', 'SKILL.md'), 'utf8');
  const step = (n) => flat(text.slice(text.indexOf(`## ${n}.`), text.indexOf(`## ${n + 1}.`)));
  const refs = "git for-each-ref --format='%(refname) %(objectname)' refs/remotes";
  assert.ok(step(2).includes(refs), 'step 2 notes the remote-tracking refs');
  const checks = step(4).slice(0, step(4).indexOf('Otherwise:'));
  assert.ok(checks.includes(refs), 'step 4 lists them again before the commit');
  assert.match(checks, /equal the noted refs/, 'and compares them with the notes');
  assert.match(checks, /dirty in step 1[^.]*`files`[^.]*`untracked`/, 'a file dirty at the start is in neither list');
});

// #213: a failed run left patcher's changes among the developer's uncommitted work. The hook names the
// command that undoes only patcher's changes; the skill offers it and runs it only on an explicit yes.
// #221: the end check's message reaches only patcher's transcript; a skill that guessed the cause of a
// missing accepted record named the wrong one live. It reads the cause from the end record instead.
test('#221: speckit-patch takes the cause of a missing accepted record from the end record, not a guess', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const text = flat(fs.readFileSync(path.join(dir, 'skills', 'speckit-patch', 'SKILL.md'), 'utf8'));
  const commit = text.slice(text.indexOf('## 4.'), text.indexOf('## 5.'));
  assert.match(commit, /patch-undo\.json/, 'step 4 reads the end record');
  assert.match(commit, /`outcome`/);
  assert.match(commit, /`message`/);
  assert.doesNotMatch(commit, /which the hook's message names/, 'no longer relies on a message it never sees');
});

test("#213: speckit-patch offers the hook's undo command after a failed run, and runs it only on an explicit yes", () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const text = flat(fs.readFileSync(path.join(dir, 'skills', 'speckit-patch', 'SKILL.md'), 'utf8'));
  const report = text.slice(text.indexOf('## 5.'), text.indexOf('## 6.'));
  // A SubagentStop message reaches only patcher's transcript (live, 2026-10-31): the skill reads the file.
  assert.match(report, /speckit-team\/patch-undo\.json/, 'reads the undo record');
  assert.match(report, /`sha` equals the start and its `undo` is not `null`/, 'only the record of this run');
  assert.match(report, /only on an explicit yes/);
  // Live (2026-10-31, #221 run): with the undo in a paragraph after the bullets, the ESCALATE report left it out.
  assert.match(report, /^## 5\. Report When nothing was committed[^.]*read `\$\(git rev-parse --git-dir\)\/speckit-team\/patch-undo\.json` first/, 'read first');
  for (const word of ['FAILED', 'ESCALATE']) assert.match(report, new RegExp(`- \`${word}\`:(?:(?!- \`).)*then the undo`), `${word} ends with the undo`);
  for (const cmd of ['git stash', 'git reset --hard', 'git clean', 'git checkout .']) assert.ok(report.includes(`\`${cmd}\``), `names ${cmd} as forbidden`);
});

// #73, live check L3: patcher wrote 86 lines in one Bash call, made no further tool call, so the budget
// deny never reached it, and it reported DONE. A last tool call before the report meets that deny.
test('installed patcher checks the tree once more before reporting, so an over-budget run ends ESCALATE', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const text = fs.readFileSync(path.join(dir, 'agents', 'patcher.md'), 'utf8');
  const last = /Last, just before the report, run `git status --short` again[^]*ESCALATE/.exec(text);
  assert.ok(last, 'the last step is stated');
  assert.ok(last.index < text.indexOf('## Report'), 'in the Process, before the Report');
});

// Speed: each slice built on its own cost up to three agent launches in a row (stubs, red, green),
// each with a fresh start. The skill builds up to 4 slices per round. In the full runs of 2026-10-24
// and 2026-10-25 the architect split sum() into two slices by planning T003 without the empty-array
// case so that T004 would fail against it, which forced two rounds: one test-writer and one
// implementer more. A test that fails against the stub is seen failing already.
test('installed speckit-team skill builds up to 4 slices per round, across phases, never the whole feature', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const architect = flat(fs.readFileSync(path.join(dir, 'agents', 'architect.md'), 'utf8'));
  assert.match(architect, /never plan an implementation that leaves out what a later task adds/i, 'no slice made only to see a test fail');
  assert.match(architect, /fails against the stub is seen failing/i);
  assert.doesNotMatch(architect, /builds a phase at a time/, 'the architect plans for the same rounds as the skill');
  const skill = fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8');
  const section = flat(skill.slice(skill.indexOf('## 4-5.'), skill.indexOf('## 6.')));
  assert.doesNotMatch(section, /a round is the slices of one phase/i, 'a phase is no longer a round of its own');
  assert.match(section, /at most 4 slices/);
  assert.match(section, /phases of `tasks\.md` \([^)]*\) that fit in 4 slices together share a round/, 'small phases share a round');
  assert.match(section, /one stub pass, one test-writer and one implementer per round/i);
  assert.match(section, /Never hand the whole feature to one test-writer or one implementer/);
});

// #460: a stub pass is a whole implementer launch (11k to 14k tokens before it reads a file) plus a
// main-session response, and in every round that adds code it ran before the tests. Where the tests import
// a new file that does not exist yet, the stub adds nothing the hook does not already accept: a missing
// production file is a valid RED (#245, held in test/hook.test.mjs). It still pays where a missing symbol
// stops the test from running at all: a new function in a file that exists (ESM's "does not provide an
// export named" is a SyntaxError the hook sends back), or code the tests must compile or type-check against.
test('a stub pass runs only for a new symbol in an existing file or code the tests compile against (#460)', () => {
  const architect = installedAgent('architect');
  const report = architect.slice(architect.indexOf('## Report'));
  assert.match(report, /`stub` only for[^.]*new function or type in a file that exists[^.]*compile or type-check/i, 'the architect writes stub only where it pays');
  assert.match(report, /new file[^.]*needs no stub/i, 'and not for a new file');
  const build = flat(skillSection(teamSkill(), '## 4-5.'));
  assert.match(build, /at most one stub pass, one test-writer and one implementer per round/i);
  assert.match(build, /\*\*Stubs\*\* \(implementer, only for the round's `stub` IDs/, 'the skill stubs what the Round line names');
  assert.match(build, /on a file a task of the round creates being missing/, 'a missing new file is red');
  assert.match(build, /a missing test-side import or module/, 'a missing helper is still broken');
  const writer = installedAgent('test-writer');
  const work = writer.slice(writer.indexOf('## Process'), writer.indexOf('## Lane'));
  assert.match(work, /A function or type missing from a production file that exists is a missing stub: report it/);
  assert.match(work, /new production file a task of the round creates[^.]*is red/i, 'a missing new file is red for test-writer too');
  assert.match(work, /compile or type-check[^.]*missing stub/i, 'unless the tests must compile against it');
  assert.doesNotMatch(work, /A production file, function or type that does not exist yet is a missing stub/, 'the old rule is gone');
});

// #505: with #460 a new file gets no stub, and in both --large-slices runs of 2026-11-27 the architect then created
// each new module with its first functions in round 1 and stubbed the rest into it in rounds 2 and 3: 3 rounds and
// 8 build launches, where the runs of 2026-11-20 (a stub for the whole new file) had 1 round and 3 or 4 launches.
test("#505: all of a new file's functions go in the round that creates it", () => {
  const architect = installedAgent('architect');
  const shape = flat(architect.slice(architect.indexOf('3. Shape `tasks.md`'), architect.indexOf('## Report')));
  assert.match(shape, /a new file needs none, so all its functions go in the round that creates it/);
});

// #512: without architect the brief round's stub depended on test-writer reporting it missing, and the two preset runs of
// 2026-11-27 went on differently after it (--team lite launched test-writer again, --team build did not). A request that
// names a new function in a file that exists is #460's own case for a stub, so it runs first; one found by test-writer
// is followed by test-writer again, so the tests are seen failing on the stubs either way.
test('#512: without architect a named new function in an existing file gets its stub first; one test-writer found gets test-writer again', () => {
  const build = flat(skillSection(teamSkill(), '## 4-5.'));
  assert.match(build, /A stub pass runs first when the request names a new function or type in a file that exists/);
  assert.match(build, /after one test-writer reported, test-writer runs again on the stubs to see its tests fail/);
});

// #524: --team lite (no architect) built from product-owner's spec, whose FR-007 asked for a one-line doc comment; the brief
// round's test-writer tested none of it, and spec-gatekeeper rejected the build, since without tasks.md no `No test:` can
// excuse a requirement. A second test-writer, implementer and gatekeeper followed. The brief round now covers every FR.
test('#524: without architect, the brief round covers every FR of the spec, a docs one too', () => {
  const build = flat(skillSection(teamSkill(), '## 4-5.'));
  assert.match(build, /with product-owner's `spec.md` as the brief, test-writer covers every FR of it, a docs or process one too/);
  assert.match(build, /without `tasks.md` no `No test:` can excuse one/);
});

// #524 again: with the stub first (#512), the implementer wrote sum()'s doc comment into the stub, so the FR-007 test passed
// against it and spec-gatekeeper rejected a test never seen failing. A stub carries no doc comment yet.
test('#524: installed implementer writes no doc comment into a stub', () => {
  const impl = installedAgent('implementer');
  const stub = flat(impl.slice(impl.indexOf('## Stub pass'), impl.indexOf('## ', impl.indexOf('## Stub pass') + 5)));
  assert.match(stub, /no doc comment yet \(a test of one must fail on the stub\)/);
});

// #476: after an ESCALATE, /speckit-patch keeps patcher's work as .git/speckit-team/patch-draft.patch and tells the user to
// type `/speckit-team <change> (patcher's draft: <path>)` (#462). The skill now says who gets that path: product-owner
// and architect read it for the diagnosis, implementer may start from its production hunks once the round is red, and
// test-writer never sees it, so the tests still come from the spec and fail before any code exists.
test("#476: the skill hands patcher's draft to product-owner, architect and implementer, never to test-writer", () => {
  const handoffs = flat(skillSection(teamSkill(), '## Handoffs'));
  const rule = /When the request ends with `\(patcher's draft: <path>\)`[^]*?test-writer[^.]*\./.exec(handoffs)?.[0] ?? '';
  assert.ok(rule, 'the rule names the request form /speckit-patch tells the user to type');
  assert.match(rule, /product-owner and architect[^.]*`Draft: <path>`[^.]*diagnosis[^.]*never apply/i, 'read for the diagnosis, not applied');
  assert.match(rule, /implementer[^.]*after test-writer's `RED`[^.]*production hunks/i, 'implementer starts from it only after RED');
  assert.match(rule, /never to test-writer/i, 'test-writer writes from the spec');
  const patch = fs.readFileSync(path.join(path.dirname(INSTALL), 'skills', 'speckit-patch', 'SKILL.md'), 'utf8');
  assert.ok(patch.includes("(patcher's draft: <draft>)"), 'the form /speckit-patch prints');
});

// #299: in the full runs of 2026-11-08 and 2026-11-11 the architect's test tasks cited a process rule
// ("tests are written first") as covered by their test file. No test can hold one, so the gate rejected,
// the excuse was dictated into tasks.md afterwards, and that edit voided the audit: one architect, one
// spec-auditor and one spec-gatekeeper launch more. The excuse belongs in the first tasks.md, on the task
// that carries the rule out (the drift check takes it from any task of the feature).
test('installed architect excuses a rule of how the work is done when it writes the tasks, on no test task (#299)', () => {
  const architect = flat(installedAgent('architect'));
  const rule = /A test task cites only what a test can fail on[^.]*./.exec(architect)?.[0] ?? '';
  assert.match(rule, /a rule of how the work is done ([^)]*tests first[^)]*)/, 'says what kind of requirement, with the one seen');
  assert.match(rule, /`No test:` on the task that carries it out/, 'and where its excuse goes');
  assert.ok(architect.indexOf(rule) > architect.indexOf('excused by `No test: <reason>`'), 'after the rule that introduces the excuse');
  assert.ok(architect.indexOf(rule) < architect.indexOf('## Report'), 'in the Process');
});

// #577: test-writer and implementer read only tasks.md, the tests and the contracts a task names, never plan.md,
// research.md or data-model.md. Tasks that left a decision to plan.md by a pointer alone ("Follow plan.md Design:
// check order", "plan.md DN1-DN4") lost it: an implementer guessed the order, and in two runs the shipped pattern
// was not the one plan.md chose (docs/measurements.md, "Decisions a task leaves to the plan"). So the architect states in the task
// what a decision fixes, and spec-auditor rates a task that leaves it to the pointer HIGH, owned by the architect.
test('#577: architect states in each task what plan.md decides for it, and spec-auditor rates a pointer alone HIGH', () => {
  const implementer = flat(installedAgent('implementer'));
  const writer = flat(installedAgent('test-writer'));
  assert.match(implementer, /`plan\.md`, `research\.md` and `data-model\.md` stay unread/, 'premise: implementer reads no plan');
  assert.match(writer, /`plan\.md`, `research\.md` and the rest of the spec stay unread/, 'premise: test-writer reads no plan');
  const architect = flat(installedAgent('architect'));
  const rule = /Every task states what a decision in `plan\.md`, `research\.md` or `data-model\.md` fixes for it.*?\.(?= |$)/.exec(architect)?.[0] ?? '';
  assert.match(rule, /not the ID alone/, 'the ID beside the decision, never instead of it');
  assert.match(rule, /a test task what its tests can fail on \(a pattern, a message, an edge case's result\)/, 'test tasks too, since test-writer reads no plan');
  assert.match(rule, /an implementation task what no test holds \(the order of the checks\)/, 'and implementation tasks');
  assert.match(architect, /test-writer and implementer read none of them/, 'and why');
  assert.match(architect, /point to it elsewhere by its ID \([^)]*\), except what a task needs from `plan\.md`/, 'the say-it-once rule gives way only there');
  assert.match(architect, /spell out each case or its expected text beyond what a decision fixes/, 'the test-task rule leaves room for it');
  const auditor = flat(installedAgent('spec-auditor'));
  const check = /A task that leaves behaviour to `plan\.md`, `research\.md` or `data-model\.md` by a pointer alone.*?\.(?= |$)/.exec(auditor)?.[0] ?? '';
  assert.match(check, /HIGH, owned by the architect/, 'routes a revision: MEDIUM is never routed');
  assert.match(check, /test-writer and implementer read none of the three/, 'and says why');
  assert.match(auditor, /Report every such task as one finding, citing each task's line/, 'one revision clears them all');
  assert.match(auditor, /A pointer beside the stated behaviour is fine, as is one to behaviour a cited FR, a contract the task names or the slice's test task states/, 'a harmless pointer is no finding');
  assert.ok(auditor.indexOf(check) < auditor.indexOf('## Verdict'), 'in the Process');
});

// #298: in the full run of 2026-11-11 spec-gatekeeper asked for a test of behaviour the code already had.
// The test passes at once, so only breaking the code shows it can fail, and test-writer may not write
// there: told to break src/, it was denied and ended BLOCKED with its tests committed, then RED for tests
// green by design. The main session broke and restored src/ twice with nothing but its own word that it
// was restored, and the gate approved on that word. Each half of the rule is in another file.
test('installed skill, test-writer and spec-gatekeeper agree on who shows a test added after the code failing (#298)', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const skill = flat(fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8'));
  const verify = skill.slice(skill.indexOf('## 6. Verify'), skill.indexOf('## 7. Hand over'));
  assert.match(verify, /test of behaviour the code already has[^.]*test-writer[^.]*`FIXED`/, 'the skill sends it to test-writer, which ends FIXED');
  assert.match(verify, /never ask test-writer to change production code/i);
  assert.match(verify, /one Bash call[^.]*`git checkout -- <file>`[^.]*`git status --short`/, 'the main session breaks and restores in one call');
  assert.match(verify, /output[^.]*spec-gatekeeper/, 'and the gate gets the output, not a claim');
  const writer = flat(installedAgent('test-writer'));
  const report = writer.slice(writer.indexOf('## Report'));
  assert.match(report, /test of behaviour the code already has[^.]*passing[^.]*production line[^.]*`FIXED`/, 'test-writer names the line to break and ends FIXED');
  const gate = flat(installedAgent('spec-gatekeeper'));
  assert.match(gate, /test added after the code counts only when your prompt shows it failing on broken code[^.]*`git status --short`/i, 'the gate takes the output');
  // #308: the rule also said "or break it yourself", which a read-only role cannot, and it read as a demand for
  // every test. In the side-by-side run of 2026-11-11 the gate tried the break, was denied, and rejected a
  // build whose stubs, tests and code were committed in that order.
  assert.doesNotMatch(gate, /break it yourself/i, 'a read-only role is not told to break the code');
  assert.match(gate, /test committed before the code that passes it[^.]*needs no run on broken code/i, 'a test-first test needs no break');
  assert.match(gate, /never break the code yourself/i, 'and the gate does not try');
});

// In the --login run of 2026-10-25 the main session spent a response (60k input) right after the
// audit PASS only to `cat tasks.md` and plan the rounds. The architect knows them when it writes the
// tasks, so its report carries one line per round and the skill launches the first round from it.
test('installed architect reports the rounds, and the skill builds from those lines without reading tasks.md', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const architect = flat(fs.readFileSync(path.join(dir, 'agents', 'architect.md'), 'utf8'));
  const report = architect.slice(architect.indexOf('## Report'));
  assert.ok(report.includes('`Round <n>: stub <IDs>; red <IDs>; green <IDs>`'), 'one line per round in the report');
  assert.match(report, /`\[P\]`/, 'and whether its slices can go side by side');
  const skill = flat(fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8'));
  const build = skill.slice(skill.indexOf('## 4-5.'), skill.indexOf('## 6.'));
  assert.match(build, /`Round <n>:` lines[^.]*architect's last report/);
  assert.match(build, /read `tasks\.md` only when/);
});

// #70: the plan stop and the dictated revision are a contract between the skill and the architect.
// The skill greps plan.md for the section and starts a prompt with the prefix; renaming either on
// one side only would quietly bring back a revision round per decision.
test('installed speckit-team skill and architect agree on the decisions section and the dictated revision', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const architect = fs.readFileSync(path.join(dir, 'agents', 'architect.md'), 'utf8');
  const skill = fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8');
  for (const [name, text] of [['architect.md', architect], ['speckit-team SKILL.md', skill]]) {
    for (const term of ['`## Open Decisions`', '`dictated:`', '`needs revision`']) {
      assert.ok(text.includes(term), `${name} names ${term}`);
    }
  }
  // The read rule names the shell reads the 003 architects re-read files with, and the narrow form.
  for (const re of [/`cat`/, /`sed`/, /grep -n "\^## "/, /forbidden/]) assert.match(architect, re);
  // The decisions' reasoning stays in plan.md, so the report keeps its cap; the skill batches its questions.
  assert.match(architect, /At most 15 lines/);
  assert.match(skill, /at most 4 questions/);
});

// An owner may contest a finding with file:line evidence instead of editing for it (the CONTEST path of
// google/elephant-goldfish-model's skills/egm_resolve/SKILL.md). The skill hands the contest to the user,
// the owner records an upheld one, and the reviewers do not raise a recorded ruling again. Each half is
// in another file: an owner that may not contest makes every wrong finding a revision and a re-audit.
test('installed skill, owners and reviewers agree on contesting a finding and recording the ruling', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const read = (...p) => flat(fs.readFileSync(path.join(dir, ...p), 'utf8'));
  const audit = flat(skillSection(fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8'), '## 3. Audit: spec-auditor'));
  for (const owner of ['architect', 'product-owner']) {
    const text = read('agents', `${owner}.md`);
    assert.match(text, /`contested`/, `${owner} may report a finding contested`);
    assert.match(text, /contested[^.]*file:line/, `${owner} cites file:line evidence for a contest`);
    assert.match(text, /do not edit for it/i, `${owner} leaves a contested finding unedited`);
  }
  assert.match(read('agents', 'architect.md'), /upheld[^.]*`## Decisions`/, 'architect records an upheld contest under ## Decisions');
  assert.match(read('agents', 'product-owner.md'), /upheld[^.]*`## Clarifications`/, 'product-owner records an upheld contest under ## Clarifications');
  assert.match(audit, /`contested`/, 'step 3 handles a contested finding');
  assert.match(audit, /contested[^.]*user/i, 'step 3 hands a contest to the user');
  assert.match(audit, /AskUserQuestion/, 'step 3 asks the user about it');
  assert.match(audit, /upheld[^.]*`dictated:`/, 'an upheld contest goes to its owner as a dictated revision');
  const spec = flat(skillSection(fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8'), '## 1. Spec: product-owner'));
  assert.match(spec, /security-reviewer[\s\S]*contested finding as in step 3/i, 'the spec-phase security review takes contests the same way');
  for (const reviewer of ['spec-auditor', 'security-reviewer']) {
    const text = read('agents', `${reviewer}.md`);
    assert.match(text, /`## Decisions`[^.]*`## Clarifications`[^.]*not (a finding|raised) again/, `${reviewer} does not raise a recorded ruling again`);
  }
});

// A plan that builds what the repo already has costs every later phase: a test-writer and an implementer
// for code that should not exist. The architect greps before it adds a function, type or module, and
// spec-auditor checks the tasks' new names the same way and fails a second implementation (the reuse
// check of google/elephant-goldfish-model's agents/zoom_out.md). The auditor's half is bounded to the
// names the tasks list, so it reads matching lines, not the codebase.
test('installed architect and spec-auditor check the plan for code the repo already has', () => {
  const architect = installedAgent('architect');
  const auditor = installedAgent('spec-auditor');
  assert.match(architect, /grep the source for one that already does the job/, 'architect looks before it adds');
  assert.match(architect, /reuse it[^.]*file and symbol/, 'and names what it reuses in the task');
  assert.match(auditor, /new (files?, )?functions?[^.]*grep the source/i, 'spec-auditor greps for each new name the tasks list');
  assert.match(auditor, /second implementation[^.]*HIGH[^.]*architect/, 'a duplicate is HIGH and the architect owns it');
  assert.match(auditor, /read only the (matching|lines)/i, 'the check reads matching lines only');
});

// #405: speckit-analyze ends with a tail written for a person: "you can run /speckit-implement", an
// offer to suggest edits (which the read-only auditor cannot make) and an `## Extension Hooks` block
// naming /speckit-git-commit. In the full run of 2026-11-22 that tail was 13 of the report's 61 lines,
// over the 60-line limit, and none of it was for the main session, which decides what runs next.
test('#405: installed spec-auditor leaves speckit-analyze\'s next steps, offers and Extension Hooks out of its report', () => {
  const auditor = installedAgent('spec-auditor');
  const report = auditor.slice(auditor.indexOf('## Report'));
  assert.match(report, /next steps?[^.]*offers?[^.]*Extension Hooks|Extension Hooks[^.]*next steps?/i, 'the Report section names the tail to leave out');
  assert.match(report, /main session decides what runs next/i, 'and says why: the main session runs the pipeline');
});

// #461: speckit-analyze opens with a prerequisite script that only finds the feature directory and checks that spec.md,
// plan.md and tasks.md exist, and checks .specify/extensions.yml once before and once after the analysis. In 98
// spec-auditor transcripts of the 2026-11 runs on this machine, 129 of 694 responses did nothing else, about 1.3 a
// launch. #531: the hook's `phase analyze` does both and prints the skill without them, so the auditor preloads
// nothing and its first call is that command.
test('#531: installed spec-auditor preloads no skill and starts with phase analyze, which finds the feature and checks the hooks', () => {
  const auditor = installedAgent('spec-auditor');
  assert.doesNotMatch(auditor, /skills: - speckit-analyze/, 'no preload: the command prints the skill');
  const work = flat(auditor.slice(auditor.indexOf('## Process'), auditor.indexOf('## Verdict')));
  // #536: the reads go beside the command, so the first response is not the command alone.
  assert.match(work, /Your first response is `node "[^"]+" phase analyze` and, beside it, one read each of the constitution and of `spec\.md`, `plan\.md` and `tasks\.md` in the feature directory your launch names: follow what the command prints on the active feature, read-only\./);
  assert.doesNotMatch(work, /phase analyze`, alone/);
  assert.match(work, /run no prerequisite script and read no `\.specify\/extensions\.yml`/, 'neither setup call is left to the model');
  assert.match(work, /list a mandatory one as one line, not run/, 'a mandatory hook is reported, not dropped');
  assert.match(work, /specify init --here --integration claude/, 'what a missing skill means');
  assert.doesNotMatch(auditor, /preloaded/, 'nothing is preloaded any more');
  // Both halves: the command the body names is one the installed hook takes, with the line the body acts on.
  const [, hookPath] = /`node "([^"]+)" phase analyze`/.exec(work);
  const r = spawnSync(process.execPath, [hookPath, 'phase', 'analyze'], { cwd: specRepo(), encoding: 'utf8' });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /^speckit-team: phase: \.claude\/skills\/speckit-analyze\/SKILL\.md is missing: the repo needs `specify init --here --integration claude`\.$/m);
  // The role skills are generated from the bodies, so none can name a preload either.
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'skills', 'speckit-role-spec-auditor', 'SKILL.md'), 'utf8'), /preloaded/);
});

// #511: all 6 spec-auditor reports of the runs of 2026-11-27 also named the two optional speckit.git.commit hooks they did
// not run, a line or a paragraph the main session reads for nothing each time.
test('#511: installed spec-auditor says nothing of an optional hook', () => {
  const auditor = installedAgent('spec-auditor');
  const work = flat(auditor.slice(auditor.indexOf('## Process'), auditor.indexOf('## Verdict')));
  assert.match(work, /not run; an optional one, never\./);
});

// #511 again: after that rule the 4 reports of 2026-11-27's second batch still said "None is mandatory, so none was run or
// listed": speckit-analyze prints an `## Extension Hooks` block for each optional hook, and the agent split
// the difference. The rule names the block and the sentence it put in its place.
test("#511: installed spec-auditor prints no Extension Hooks block, not even to say none is mandatory", () => {
  const auditor = installedAgent('spec-auditor');
  const work = flat(auditor.slice(auditor.indexOf('## Process'), auditor.indexOf('## Verdict')));
  assert.match(work, /print no `## Extension Hooks` block and no line on optional ones, not even that none is mandatory/);
});

// specs/004-board-clear/findings.md, 1, 7, 8 and 9: the plan stop settles the decisions, the spec
// lines they change and the IDs they drop in one round. A plan decision that contradicted FR-012
// failed the first audit (a product-owner and a second audit, 6 minutes); five questions took a call
// the skill did not mention; a grep cut at 200 columns hid four mentions of a dropped task (one more
// architect). Each rule has a half in another file, so renaming it on one side brings the cost back.
test('installed skill, architect and product-owner settle the plan decisions and their spec lines in one round', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const read = (...p) => flat(fs.readFileSync(path.join(dir, ...p), 'utf8'));
  const skill = read('skills', 'speckit-team', 'SKILL.md');
  const architect = read('agents', 'architect.md');
  const owner = read('agents', 'product-owner.md');
  const stop = skill.slice(skill.indexOf('## 2.'), skill.indexOf('## 3.'));
  // The line carries the text it replaces, so the main session edits without looking the place up: in two
  // full runs of 2026-11-08 finding it took a response of its own. Both halves, or the quote goes unused.
  assert.ok(architect.includes('`Spec: <ID>: "<the line as it is, whole>" becomes "<its new wording>"`'), 'architect quotes the spec line an option changes, with its new wording');
  assert.ok(architect.includes('`Spec: under <heading>: add "<line>"`'), 'and says where a new line goes');
  assert.ok(stop.includes('in place of the text it quotes'), 'the plan stop replaces the quoted text');
  for (const term of ['`Spec:`', 'product-owner', 'same message']) assert.ok(stop.includes(term), `the plan stop names ${term}`);
  assert.match(owner.slice(owner.indexOf('## Inputs'), owner.indexOf('## Process')), /plan decisions/);
  assert.match(skill.slice(0, skill.indexOf('## 1.')), /at most 4 questions/, 'the limit is stated before the first stop');
  assert.ok(stop.includes("sed -n '/^## Open Decisions/,$p'"), 'the section is read in one command');
  assert.match(stop, /more than 4/);
  assert.match(stop, /every recommended option/);
  for (const [name, text] of [['architect.md', architect], ['speckit-team SKILL.md', skill]]) {
    assert.match(text, /every mention/, `${name}: a dropped ID is one edit for every mention`);
  }
  assert.match(architect, /`cut`/);
});

// In the full run of 2026-10-24 the answer took the recommended option, and an architect and a
// product-owner were launched for one Edit each (0.16M tokens). The architect writes the plan and the
// tasks as its recommendations make them, so taking them changes only the record, which the main
// session writes itself. Each half is in another file.
test('installed skill records answers that take every recommendation itself, which the architect plans for', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const skill = flat(fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8'));
  const stop = skill.slice(skill.indexOf('## 2.'), skill.indexOf('## 3.'));
  assert.match(flat(fs.readFileSync(path.join(dir, 'agents', 'architect.md'), 'utf8')), /`plan\.md` and `tasks\.md` as your recommended options make them/);
  // #310: the command reads the options by their first characters, and nothing told the architect how to write
  // them: three runs of 2026-11-11 gave "- **A (", "- **Option A (" and "**Option B (" with no bullet.
  const arch = flat(fs.readFileSync(path.join(dir, 'agents', 'architect.md'), 'utf8'));
  assert.ok(arch.includes('`### D1: <question>`'), 'the decision heading');
  assert.ok(arch.includes('`- **A (recommended): <option>**`') && arch.includes('`- **B: <option>**`'), 'the option lines, as the command reads them');
  assert.match(stop, /every answer is the option the architect recommended[^.]*launch no one/i);
  assert.ok(stop.includes('`Answer (<date>): <option>, as recommended`'), 'the record line');
  assert.ok(stop.includes('rename `## Open Decisions` to `## Decisions`'));
  assert.match(stop, /each chosen `Spec:` line[^.]*`spec\.md`/i, 'the main session applies the chosen spec lines');
  assert.match(stop, /replace it without reading `spec\.md` first/, 'no read to find the place');
  // The record is one command of the hook (test/hook.test.mjs holds what it writes), chained to the commit.
  assert.match(stop, /one Bash call: `node "[^"]+" decisions --recommended`, chained with `&&` to the commit/, 'the skill runs the command');
  assert.match(stop, /On exit 1 it changed nothing/, 'and says what a refusal means');
  assert.match(stop, /Otherwise send all the answers to one architect revision/);
  // The side-by-side run of 2026-10-25 (Sonnet main session) still launched a dictated product-owner
  // for a new Edge Cases line and a dictated architect for the record, 0.16M and 44 s: the Handoffs
  // bullet routed answers to a dictated architect, and a `Spec:` line that adds a line was not covered.
  assert.match(stop, /never a dictated revision/i, 'the rule names the path the run took');
  assert.match(stop, /a line it adds[^.]*where the `Spec:` line puts it/i, 'a Spec: line that adds a line is covered');
  const handoffs = skill.slice(skill.indexOf('## Handoffs'), skill.indexOf('## Pace'));
  assert.match(handoffs, /answers that all take the recommended option are no revision[^.]*step 2/i, 'the Handoffs bullet says so too');
});

// specs/004-board-clear/findings.md, 4: past the Bash tool's default 2 minutes Claude Code moves a
// command to the background, where a subagent cannot wait for it (sleep is blocked, Monitor is not
// its tool). One implementer waited 234 s that way on an `npm test` it then ran again. Every agent
// that runs a suite says so.
test('every installed agent that runs tests gives the run a Bash timeout that covers it', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  for (const a of ['test-writer', 'implementer', 'spec-gatekeeper', 'patcher']) {
    const text = flat(fs.readFileSync(path.join(dir, 'agents', `${a}.md`), 'utf8'));
    for (const re of [/`timeout`/, /600000 ms/, /moves the command to the background/]) assert.match(text, re, a);
  }
});

// specs/004-board-clear/findings.md, 2 and 3: a test can be red and still wrong. A width bound no
// layout could meet was red for another reason, then cost an implementer RED and two more launches;
// two type errors in test code would have failed CI's tsc. A number that cannot hold blocks the round.
test('installed test-writer runs the type check and reports a task number no implementation can meet', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const text = flat(fs.readFileSync(path.join(dir, 'agents', 'test-writer.md'), 'utf8'));
  const work = text.slice(text.indexOf('## Process'), text.indexOf('## Lane'));
  assert.match(work, /type check/);
  assert.match(work, /smallest and the largest case/);
  assert.match(text.slice(text.indexOf('## Report')), /numbers that cannot hold/);
});

// #257: only a first run follows Spec Kit's phase instructions, so product-owner and architect read them
// then, and a revision leaves them unread. product-owner's few rules from speckit-clarify live in its body.
test("installed product-owner and architect read Spec Kit's skills on a first run, and a revision does not", () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const raw = (a) => fs.readFileSync(path.join(dir, 'agents', `${a}.md`), 'utf8').replace(/\r\n/g, '\n');
  for (const a of ['product-owner', 'architect']) assert.doesNotMatch(raw(a).split(/^---$/m)[1], /^skills:/m, `${a} preloads no skill`);
  assert.doesNotMatch(raw('spec-auditor').split(/^---$/m)[1], /^skills:/m, 'spec-auditor takes its skill from phase analyze (#531)');
  const owner = flat(raw('product-owner'));
  assert.match(owner, /New feature: run `node "[^"]+" phase specify <short-name>`, the short name 2 to 4 words in kebab case/, 'a first spec follows speckit-specify from the hook (#461)');
  assert.match(owner, /Leave the SKILL\.md file unread\. Existing feature: edit its `spec\.md` in place and do not run that command/);
  assert.doesNotMatch(owner, /speckit-clarify/, 'its rules are in the body, so the body does not send it there');
  for (const rule of ['`## Clarifications`', '`### Session YYYY-MM-DD`', '`- Q: <question> → A: <answer>`', 'at most 5, highest impact first', 'at most 5 words']) {
    assert.ok(owner.includes(rule), `product-owner states ${rule}`);
  }
  const architect = flat(raw('architect'));
  assert.match(architect, /Run `node "[^"]+" phase plan` and follow what it prints: Spec Kit's speckit-plan, then speckit-tasks/, 'a first plan follows both from the hook (#461)');
  assert.match(architect, /Leave the SKILL\.md files unread\. If it says a skill is missing, stop/);
  assert.match(architect, /A revision edits the artifacts in place and does not run `phase plan`/);
  for (const a of ['product-owner', 'architect']) assert.match(flat(raw(a)), /specify init --here --integration claude/, `${a} says what a missing skill means`);
  // #461, both halves: the command each body names is one the installed hook takes, and in a repo without Spec Kit's
  // skills it answers with the line the bodies tell the agent to act on.
  const repo = specRepo();
  for (const [text, command] of [[owner, / phase specify <short-name>`/], [architect, / phase plan`/]]) {
    const [, hookPath, args] = /`node "([^"]+)" (phase (?:specify <short-name>|plan))`/.exec(text);
    assert.match(text, command);
    const r = spawnSync(process.execPath, [hookPath, ...args.replace('<short-name>', 'user-auth').split(' ')], { cwd: repo, encoding: 'utf8' });
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stdout, /^speckit-team: phase: \.claude\/skills\/speckit-\S+\/SKILL\.md .*missing: the repo needs `specify init --here --integration claude`\.$/m);
  }
});

// #254: a task cited FR-009 and told test-writer to keep a test as it is. test-writer did, no test file named
// the ID, and the drift check refused the APPROVED: one more test-writer and spec-gatekeeper (0.13M input) to
// add a comment. The two prompts disagreed, so test-writer's says a kept test takes the comment too, and that
// such a test is no new test, which its report would otherwise have to list as already passing.
test('installed test-writer names a cited ID on a test the task says to keep', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const text = flat(fs.readFileSync(path.join(dir, 'agents', 'test-writer.md'), 'utf8'));
  const work = text.slice(text.indexOf('## Process'), text.indexOf('## Lane'));
  assert.match(work, /a test the task says to keep[^.]*comment/i, 'the ID goes on a kept test as a comment');
  assert.match(work, /comment changes no behaviour/i, 'why that does not break "keep it as it is"');
  assert.match(work, /kept test is not a new test/i, 'it does not count as a test that already passes');
});

// #321: in the full run of 2026-11-11 from main a task said "cover FR-001", the export by name. The stub
// already exported it, so the test of only that passed, test-writer ended BLOCKED, and a second launch
// dropped the test (68 s, 0.1M input). Such a requirement is held by the tests that call the symbol.
test('installed test-writer writes no test of its own for a requirement the stub already meets (#321)', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const text = flat(fs.readFileSync(path.join(dir, 'agents', 'test-writer.md'), 'utf8'));
  const work = text.slice(text.indexOf('## Process'), text.indexOf('## Lane'));
  const rule = /A requirement the stub already meets[^.]*./i.exec(work)?.[0] ?? '';
  assert.match(rule, /export|signature/i, 'what such a requirement looks like');
  assert.match(rule, /no test of its own/i, 'no test that cannot be red');
  assert.match(rule, /comment/i, 'its ID goes on the tests that call it, as a comment');
  assert.match(rule, /do not report it as already passing/i, 'and it is no reason to end BLOCKED');
});

// specs/004-board-clear/findings.md, 5 and 6: product-owner's and architect's hooks see Write and
// Edit only, and no stop check reads their Bash writes. And in Claude Code 2.1.296 a report arrives as
// the agent's hand-back message, which the Agent tool's result only points to.
test('installed product-owner and architect write files with the tools their hook sees; the skill reads hand-backs', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  for (const a of ['product-owner', 'architect']) {
    const text = flat(fs.readFileSync(path.join(dir, 'agents', `${a}.md`), 'utf8'));
    assert.match(text.slice(text.indexOf('## Lane'), text.indexOf('## Report')), /Write and Edit[^]*Bash/, a);
  }
  const skill = flat(fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8'));
  assert.match(skill.slice(skill.indexOf('## Handoffs'), skill.indexOf('## Pace')), /`SubagentHandback`/);
});

// #209, #210: a Bash write was seen only at Stop for the writing agents, and never for the read-only
// ones. Every team agent's scope hook now also runs on Bash; the read-only three get `scope none`.
test('#209 #210: every team agent with Bash runs its scope hook on Bash, and the role skills do too', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const hookPath = path.join(dir, 'hooks', 'speckit-team.mjs').split(path.sep).join('/');
  const expected = { 'product-owner': 'only specs/ .specify/feature.json', architect: 'only specs/ CLAUDE.md', 'test-writer': 'tests',
    implementer: 'no-tests', 'load-tester': 'load', 'spec-auditor': 'none', 'spec-gatekeeper': 'none', 'security-reviewer': 'none' };
  // #337: test-writer and implementer run their scope rule in the gate's process, one node per tool call.
  const gated = { 'test-writer': 'gate scope', implementer: 'gate retries scope', 'load-tester': 'gate scope' };
  for (const [a, rule] of Object.entries(expected)) {
    const text = fs.readFileSync(path.join(dir, 'agents', `${a}.md`), 'utf8').replace(/\r\n/g, '\n');
    const fm = text.slice(0, text.indexOf('\n---', 4));
    const entry = new RegExp(`- matcher: "([^"]+)"\\n\\s+hooks:\\n\\s+- type: command\\n\\s+command: 'node "${hookPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" ${gated[a] ?? 'scope'} ${rule}'`).exec(fm);
    assert.ok(entry, `${a}: a ${gated[a] ?? 'scope'} ${rule} entry`);
    if (gated[a]) {
      assert.equal(entry[1], '^(?!SubagentHandback$).*', `${a}: the gate's matcher, every tool but the report (#586)`);
      assert.equal(fm.match(/\.mjs" (?:scope|gate)\b/g)?.length, 1, `${a}: no second gate or scope entry, so one process per tool call`);
    } else assert.ok(entry[1].split('|').includes('Bash'), `${a}: its scope matcher "${entry[1]}" covers Bash`);
    assert.ok(fm.indexOf(entry[0]) > fm.indexOf('PreToolUse:') && (fm.indexOf('  Stop:') < 0 || fm.indexOf(entry[0]) < fm.indexOf('  Stop:')), `${a}: at PreToolUse`);
    if (rule === 'none') assert.match(fm, /^disallowedTools:.*\bWrite\b/m, `${a}: scope none only for an agent that cannot write`);
  }
  const patcher = fs.readFileSync(path.join(dir, 'agents', 'patcher.md'), 'utf8');
  assert.match(patcher, /- matcher: "\^\(\?!SubagentHandback\$\)\.\*"\r?\n\s+hooks:\r?\n\s+- type: command\r?\n\s+command: '.*" patch'/, 'patcher\'s writes and Bash are patch mode\'s, one process a call (#444), every tool but the report (#586)');
  assert.equal(patcher.split(/^---$/m)[1].match(/\.mjs" (?:scope|gate|patch)\b/g)?.length, 3, 'patch at PreToolUse (every tool but the report, and the report, #586) and at Stop, nothing beside it');
  for (const role of Object.keys(expected)) {
    const skill = fs.readFileSync(path.join(dir, 'skills', `speckit-role-${role}`, 'SKILL.md'), 'utf8');
    assert.match(skill, /- matcher: "Write\|Edit\|MultiEdit\|NotebookEdit\|Bash"\r?\n\s+hooks:\r?\n\s+- type: command\r?\n\s+command: '.*" scope role'/, `speckit-role-${role}`);
  }
});

// #88: a file product-owner or architect writes through Bash was never checked. The settings.json
// SubagentStart entry records where each starts, and the Stop's `lane only` holds the agent to exactly
// the prefixes its scope rule allows: the two lists are one fact, kept in two places.
test('#88 product-owner and architect: SubagentStart records their start, and their Stop checks the scope prefixes', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const hookPath = path.join(dir, 'hooks', 'speckit-team.mjs').split(path.sep).join('/');
  const start = settingsOf(dir).hooks.SubagentStart;
  assert.equal(start.length, 1);
  assert.equal(start[0].matcher, START_MATCHER);
  assert.equal(start[0].hooks[0].command, `node "${hookPath}" start`);
  for (const [a, prefixes] of [['product-owner', 'specs/ .specify/feature.json'], ['architect', 'specs/ CLAUDE.md']]) {
    const text = fs.readFileSync(path.join(dir, 'agents', `${a}.md`), 'utf8');
    const scope = new RegExp(`node "${hookPath}" scope only ([^']+)'`).exec(text)?.[1];
    const lane = new RegExp(`node "${hookPath}" lane only ([^']+)'`).exec(text)?.[1];
    assert.equal(scope, prefixes, `${a}: scope only`);
    assert.equal(lane, scope, `${a}: the Stop's lane only names the scope rule's prefixes`);
    const fm = text.slice(0, text.indexOf('\n---', 4));
    assert.ok(fm.indexOf('  Stop:') > 0 && fm.indexOf('lane only') > fm.indexOf('  Stop:'), `${a}: lane only runs at Stop`);
  }
  assert.equal(install(dir, '--uninstall').status, 0);
  const after = fs.existsSync(path.join(dir, 'settings.json')) ? settingsOf(dir) : {};
  assert.equal(after.hooks?.SubagentStart, undefined, 'uninstall removes the entry');
});

// 007 T006: an install made before 007 has the two-role matcher; a reinstall widens it, and a second
// reinstall changes nothing.
test('007 a reinstall over the old SubagentStart matcher rewrites it to the seven roles, once', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const s = settingsOf(dir);
  s.hooks.SubagentStart[0].matcher = 'product-owner|architect';
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(s, null, 2));
  assert.equal(install(dir).status, 0);
  const again = settingsOf(dir).hooks.SubagentStart;
  assert.equal(again.length, 1);
  assert.equal(again[0].matcher, START_MATCHER);
  const once = bytes(dir);
  assert.equal(install(dir).status, 0);
  assert.deepEqual(bytes(dir), once, 'a second reinstall changes nothing');
});

// #89: at the 004 plan stop the one decision the owner changed was work no requirement asked for. Work
// that nothing requires is an open decision whose recommended option leaves it out; what CLAUDE.md or a
// constitution MUST rule asks for is required, so the architect never recommends against them.
test('#89 installed architect makes work nothing requires an open decision that recommends leaving it out', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const body = flat(fs.readFileSync(path.join(dir, 'agents', 'architect.md'), 'utf8'));
  const step5 = body.slice(body.indexOf('5. Write each decision'), body.indexOf('On a revision with'));
  assert.match(step5, /no FR, SC or scenario/);
  assert.match(step5, /constitution MUST rule/);
  assert.match(step5, /`CLAUDE\.md`/);
  assert.match(step5, /recommended option leaves (it|the work) out/);
  const readme = flat(mdSection(repoText('README.md'), '#### Settling decisions'));
  assert.match(readme, /recommended option leaves (it|the work) out/, 'README, Settling decisions');
});

// The 004 architect's first pass wrote 47k characters in about 230 of its 654 s; the constitution
// table was 39% of plan.md, the quickstart mostly live checks the owner deferred, and the plugin API's
// types were explored three times (19k, 17k and 9k characters). The architect writes each fact once,
// leaves the cases to test-writer, and maps the code; neither it nor product-owner reads other
// features' artifacts as examples (40k characters in 004).
test('installed architect writes each fact once, cites the spec instead of spelling out cases, and maps the code', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const read = (a) => flat(fs.readFileSync(path.join(dir, 'agents', `${a}.md`), 'utf8'));
  const architect = read('architect');
  const inputs = architect.slice(architect.indexOf('## Inputs'), architect.indexOf('## Process'));
  const work = architect.slice(architect.indexOf('## Process'), architect.indexOf('## Context'));
  assert.match(inputs, /Other features' artifacts are not inputs/);
  for (const doc of ['`research.md` only', '`data-model.md` only', '`contracts/` only', '`quickstart.md` only']) assert.ok(work.includes(doc), doc);
  for (const term of ['each fact once', 'one row per rule', 'do not spell out each case', 'file and symbol']) assert.ok(work.includes(term), term);
  const owner = read('product-owner');
  assert.match(owner.slice(owner.indexOf('## Inputs'), owner.indexOf('## Process')), /Other features' specs are not inputs/);
  const writer = read('test-writer');
  assert.match(writer.slice(writer.indexOf('## Inputs'), writer.indexOf('## Process')), /not the whole file/);
  assert.match(writer, /a test for each scenario and FR/);
  assert.match(writer, /saved to a file/);
});

// The full suite ran 5 times in the 004 run, about 14.5 of the 48 agent-minutes; the last
// implementer's run and spec-gatekeeper's were a minute apart on the same commit. Rounds now run the
// tests that cover their change, and only the last round, which the skill names, runs the full suite.
test('installed implementer runs the full suite only in the round the skill calls the last', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const implementer = flat(fs.readFileSync(path.join(dir, 'agents', 'implementer.md'), 'utf8'));
  assert.match(implementer, /full suite only when your prompt says `last round`/);
  const skill = flat(fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8'));
  assert.ok(skill.slice(skill.indexOf('## 4-5.'), skill.indexOf('## 7.')).includes('`last round`'), 'the skill names the last round');
});

// #430: the last implementer's full suite and spec-gatekeeper's gates ran back to back on one commit with
// nothing changed between them. With spec-gatekeeper in the team, no launch asks an implementer for the suite
// and the main session runs none after a side-by-side merge: spec-gatekeeper's run is the one full run.
test('installed skill asks for the full suite only when spec-gatekeeper will not run it next (#430)', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const skill = flat(fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8'));
  const inputs = skill.slice(skill.indexOf('- implementer: the round'), skill.indexOf('- spec-gatekeeper: the feature directory'));
  assert.match(inputs, /`last round` when no round follows and spec-gatekeeper is not in the team/);
  const build = skill.slice(skill.indexOf('## 4-5.'), skill.indexOf('## 5b.'));
  assert.match(build, /implementer gets `last round` unless spec-gatekeeper is in the team/, 'the one-round brief');
  assert.match(build, /\*\*Green\*\* \(implementer, the round's implementation task IDs, and `last round` when no round follows and spec-gatekeeper is not in the team\)/);
  assert.match(build, /with spec-gatekeeper in the team the suite runs once, at spec-gatekeeper, on the implementer's commit/);
  assert.match(build, /after the last round's merge, unless spec-gatekeeper is in the team/, 'no main-session run ahead of the gatekeeper');
  const verify = skill.slice(skill.indexOf('## 6.'), skill.indexOf('## 7.'));
  assert.ok(!/with `last round`/.test(verify.slice(0, verify.indexOf('If security-reviewer is in the team'))), 'step 6 runs only with spec-gatekeeper, so its implementers never get the suite');
  assert.match(verify, /never `last round`/);
  const security = verify.slice(verify.indexOf('If security-reviewer is in the team'));
  assert.match(security, /`last round` only when spec-gatekeeper is not in the team/);
  const implementer = flat(fs.readFileSync(path.join(dir, 'agents', 'implementer.md'), 'utf8'));
  assert.match(implementer, /without `last round`, spec-gatekeeper or the main session runs it on your commit/);
});

// #40, checked against a fake API with Claude Code 2.1.296 and git 2.55: a worktree starts from the
// last commit, so it lacks test-writer's uncommitted tests; ticks on adjacent lines of tasks.md in two
// branches conflict when merged; and `git add -A` commits a worktree left in place as an embedded
// repository. test/e2e.test.mjs pins the worktree's start and the branch its result names.
test('installed skill and implementer agree on building [P] slices side by side in worktrees (#40)', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const implementer = flat(fs.readFileSync(path.join(dir, 'agents', 'implementer.md'), 'utf8'));
  assert.match(implementer, /When your prompt says `worktree`, tick nothing/);
  assert.match(implementer, /never with `worktree`/, 'the stub pass ticks nothing in a worktree either');
  const skill = flat(fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8'));
  const side = skill.slice(skill.indexOf('Only with `--side-by-side` (step 2)'), skill.indexOf('## 6.'));
  for (const term of ['`isolation: "worktree"`', '`worktree` in its prompt', 'in the message that launches the implementers', 'After each implementer step, in one Bash call', '`worktreeBranch`', 'in task order', '`git worktree remove`', '`git branch -d`']) {
    assert.ok(side.includes(term), term);
  }
  // The side-by-side run of 2026-10-25 (#114): the tick commit's git add -A ran while both worktrees
  // were still in .claude/worktrees/ and committed them, and the stub pass went out as two
  // implementers in worktrees and a merge where one implementer does it in seconds.
  const removed = side.indexOf('`git worktree remove`');
  const ticked = side.indexOf('tick the tasks each report names as done and commit');
  assert.ok(ticked > removed && removed >= 0, 'the worktrees and their branches go before the tick commit');
  assert.match(side, /stub pass stays one implementer, without a worktree/);
  // #309: side-by-side implementers get `last round`, which meant the full suite, and a worktree holds the
  // other slice's stubs. In the run of 2026-11-11 both made their own tests pass and ended RESULT: RED, 2 of
  // the 3 REDs that lock implementer out, on a build that was 14 of 14 once merged.
  assert.match(implementer, /full suite only when your prompt says `last round` and not `worktree`/, 'no full suite in a worktree');
  assert.match(implementer, /the full suite among them in the last round outside a worktree/, 'so GREEN there is the tests it ran');
  assert.match(side, /never the full suite[^.]*at the end of that call after the last round's merge/, 'the main session runs the suite once merged');
  assert.match(side, /relaunch one implementer without a worktree[^.]*`last round`/, 'and a failure there goes to one implementer');
  // The run after that rule (2026-11-11, from f19f77f): both implementers had it, had "Run only <their file>" in
  // their prompt as well, ran `npm test` all the same and ended RED. `last round` is what asks for the suite, so
  // the skill, which writes the prompt, leaves it out of a worktree launch.
  assert.match(side, /`worktree` in its prompt and never `last round`/, 'a worktree launch is never the last round');
  const ask = skill.slice(skill.indexOf('slices whose tasks are all `[P]`'), skill.indexOf('## 3.'));
  // #114: the two runs of 2026-10-25 built one two-slice feature both ways, so the recommendation
  // stands on numbers and no longer on there being no run.
  // #431: one at a time is the default and nothing is asked; the numbers stay as the reason.
  assert.match(ask, /one at a time unless the request has `--side-by-side`; do not ask\. In two real runs of one two-slice feature side by side took 140 s and 7 build launches against 95 s and 3/);
  assert.doesNotMatch(ask, /no run with real models/);
});

// The main session is the run's largest cost: in 004 its 58 run responses took 8.92M, 2.73M of it
// earlier conversation re-read by every response. While an agent works the user sees its Agent
// description and its tool calls, never its text (checked against Claude Code 2.1.296's interface).
// test/e2e.test.mjs pins that the calls of one message run in order, which the commit-and-launch rule needs.
test('installed skill keeps the main session short and tells the user what each agent does', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const skill = flat(fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8'));
  assert.match(skill.slice(skill.indexOf('## 0.'), skill.indexOf('## 0b.')), /`\/clear`/);
  assert.equal(skill.split('in the message that launches').length - 1, 4, 'the spec (with the architect\'s launch, or the security review\'s, #625), the plan and, side by side, the round\'s tests are committed with the next launch');
  for (const term of ['Before each launch', '`duration_ms`', 'Agent call\'s `description`']) assert.ok(skill.includes(term), term);
});

// README.md, "The team", gives the agent bodies' length. It said 26 to 43 lines while architect.md
// had 65 (2026-10-10), so the numbers are counted here: lines after the frontmatter, blank ones left out.
test("README states the agent bodies' length as agents/*.md has it", () => {
  const repo = path.dirname(INSTALL);
  const body = (a) => fs.readFileSync(path.join(repo, 'agents', `${a}.md`), 'utf8').replace(/\r\n/g, '\n')
    .split(/^---$/m).slice(2).join('---').split('\n').filter((l) => l.trim()).length;
  const team = AGENTS.filter((a) => a !== 'patcher').map(body);
  const readme = flat(fs.readFileSync(path.join(repo, 'README.md'), 'utf8'));
  assert.ok(readme.includes(`Those bodies are ${Math.min(...team)} to ${Math.max(...team)} lines`), `team bodies: ${team.join(', ')}`);
  assert.ok(readme.includes(`its ${body('patcher')}-line body`), `patcher body: ${body('patcher')}`);
});

// security-reviewer made the team eight, and the README went on saying seven in five places.
test('README counts the agents and their description characters as agents/*.md has them', () => {
  const repo = path.dirname(INSTALL);
  const files = fs.readdirSync(path.join(repo, 'agents')).filter((f) => f.endsWith('.md'));
  assert.deepEqual(files.map((f) => f.replace(/\.md$/, '')).sort(), [...AGENTS].sort(), 'AGENTS names every agent file');
  const n = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'][files.length];
  const chars = files.reduce((sum, f) => sum
    + (/^description: (.*)$/m.exec(fs.readFileSync(path.join(repo, 'agents', f), 'utf8'))?.[1].trimEnd().length ?? 0), 0);
  const readme = flat(fs.readFileSync(path.join(repo, 'README.md'), 'utf8'));
  for (const phrase of [`A team of ${n} [Claude Code subagents]`, `the ${n} subagents |`, `the ${n} subagent definitions`,
    `one of these ${n} names`, `These ${n} total`, `(${chars.toLocaleString('en-US')} counted in the \`description:\` lines)`]) {
    assert.ok(readme.includes(phrase), `README.md: ${phrase}`);
  }
});

// 003 FR-013, FR-012, US5-1, US5-2 (T015): the advisory triage skill.
test('installed speckit-triage skill is advisory, names both commands and the four signals, and uninstalls', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const file = path.join(dir, 'skills', 'speckit-triage', 'SKILL.md');
  assert.ok(fs.existsSync(file), 'skills/speckit-triage installed');
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /speckit-agents: managed by install\.mjs/);
  assert.match(text, /^name: speckit-triage$/m);
  assert.match(text, /^disable-model-invocation: true$/m);
  for (const re of [/\/speckit-patch/, /\/speckit-team/, /launches no agent/i, /invokes no skill/i,
    /public contract/i, /protected path/i, /\b30\b/, /\b2\b/]) assert.match(text, re);
  const u = install(dir, '--uninstall');
  assert.equal(u.status, 0, u.stderr + u.stdout);
  assert.ok(!fs.existsSync(path.join(dir, 'skills', 'speckit-triage')), 'skills/speckit-triage removed');
  const h = spawnSync(process.execPath, [INSTALL, '--help'], { encoding: 'utf8' });
  assert.match(h.stdout, /\/speckit-triage/, '--help names /speckit-triage');
});

test('refuses to replace a patcher.md it did not install', () => {
  const dir = claudeDir();
  const mine = path.join(dir, 'agents', 'patcher.md');
  fs.mkdirSync(path.dirname(mine), { recursive: true });
  fs.writeFileSync(mine, '---\nname: patcher\ndescription: my own\n---\n');
  const r = install(dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /patcher\.md/);
  assert.equal(fs.readFileSync(mine, 'utf8'), '---\nname: patcher\ndescription: my own\n---\n');
});

test('a second install changes nothing', () => {
  const dir = claudeDir({});
  install(dir);
  const before = fs.readFileSync(path.join(dir, 'settings.json'), 'utf8');
  assert.ok(fs.existsSync(path.join(dir, 'skills', 'speckit-patch')));
  const r = install(dir);
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stdout, /^(install|update) /m);
  assert.equal(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), before);
  assert.equal(backups(dir).length, 1);
});

test('installed hook commands run through a shell from a path with a space', { skip: spawnSync('bash', ['-c', 'node --version']).status !== 0 }, () => {
  const dir = claudeDir();
  install(dir);
  const text = fs.readFileSync(path.join(dir, 'agents', 'implementer.md'), 'utf8');
  const commands = [...text.matchAll(/command: '(.+)'/g)].map((m) => m[1]);
  // gate retries scope, result, lane, and result at Stop: #337 merged gate and scope into one command.
  assert.equal(commands.length, 4);
  for (const cmd of commands) {
    // Claude Code runs hook commands in a shell (Git Bash on Windows). Outside a Spec Kit repo the
    // hook must exit 0, so this catches quoting and space-in-path breakage. It cannot catch the
    // $HOME (/c/Users/...) crash: an interactive Git Bash converts that path for node, Claude Code's
    // hook runner does not. The installer's own smoke check runs node without a shell and does.
    const r = spawnSync('bash', ['-c', cmd], { input: '{}', encoding: 'utf8', cwd: os.tmpdir() });
    assert.equal(r.status, 0, `${cmd}\n${r.stderr}`);
  }
});

test('refuses to replace agents it did not install, unless --force', () => {
  const dir = claudeDir();
  const mine = path.join(dir, 'agents', 'architect.md');
  fs.mkdirSync(path.dirname(mine), { recursive: true });
  fs.writeFileSync(mine, '---\nname: architect\ndescription: my own\n---\n');

  const r = install(dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /architect\.md/);
  assert.equal(fs.readFileSync(mine, 'utf8'), '---\nname: architect\ndescription: my own\n---\n');
  assert.ok(!fs.existsSync(path.join(dir, 'hooks')), 'nothing installed on refusal');

  assert.equal(install(dir, '--force').status, 0);
  assert.match(fs.readFileSync(mine, 'utf8'), /speckit-agents: managed/);
  const [backup] = fs.readdirSync(path.dirname(mine)).filter((f) => f.startsWith('architect.md.bak-'));
  assert.match(fs.readFileSync(path.join(path.dirname(mine), backup), 'utf8'), /my own/);
});

test('--dry-run writes nothing', () => {
  const dir = claudeDir({ hooks: { PreToolUse: [UNRELATED] } });
  const before = fs.readFileSync(path.join(dir, 'settings.json'), 'utf8');
  const r = install(dir, '--dry-run');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\[dry-run\] install/);
  assert.deepEqual(fs.readdirSync(dir), ['settings.json']);
  assert.equal(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), before);
});

// A mistyped flag was ignored, so `--dryrun` wrote everything and `--unistall` installed.
// #377: every agent and role skill carries the hook command in a single-quoted YAML scalar, with the path in double
// quotes, and settings.json's gates run it through sh. An apostrophe ended the YAML scalar, and a $ or a backtick
// was expanded by sh, yet the install said "installed hook runs". Such a path is refused before anything is written.
test('#377: a config directory whose path holds an apostrophe, a double quote, $ or a backtick is refused, nothing written', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'skq-'));
  const chars = process.platform === 'win32' ? ["'", '$', '`'] : ["'", '"', '$', '`'];
  for (const ch of chars) {
    const dir = path.join(base, `o${ch}brien`, '.claude');
    const r = install(dir);
    assert.equal(r.status, 1, `${ch}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, new RegExp(`holds ${ch === '$' ? '\\$' : ch}, which`));
    assert.equal(fs.existsSync(dir), false, `${ch}: nothing written`);
  }
  const spaced = path.join(base, 'with space', '.claude');
  assert.equal(install(spaced, '--no-board').status, 0, 'a space is fine');
  assert.equal(install(path.join(base, "o'brien", '.claude'), '--uninstall').status, 0, 'uninstall of such a path is not refused');
});

test('an unknown argument, or --claude-dir followed by a flag, is refused before anything is written', () => {
  for (const typo of ['--dryrun', '--unistall', 'uninstall', '--board=yes']) {
    const dir = claudeDir({ hooks: { PreToolUse: [UNRELATED] } });
    const before = bytes(dir);
    const r = install(dir, typo);
    assert.equal(r.status, 1, `${typo}: ${r.stdout}`);
    assert.match(r.stderr, new RegExp(`unknown argument ${typo}.*--help`), typo);
    assert.deepEqual(fs.readdirSync(dir), ['settings.json'], typo);
    assert.deepEqual(bytes(dir), before, typo);
  }
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'skagents-cwd-'));
  const r = spawnSync(process.execPath, [INSTALL, '--claude-dir', '--dry-run'], { encoding: 'utf8', cwd });
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, /--claude-dir needs a directory/);
  assert.deepEqual(fs.readdirSync(cwd), [], 'nothing installed into a directory named --dry-run');
});

test('--uninstall removes only what it installed', () => {
  const dir = claudeDir({ hooks: { PreToolUse: [UNRELATED] } });
  install(dir);
  fs.writeFileSync(path.join(dir, 'agents', 'my-agent.md'), '---\nname: my-agent\n---\n');
  const r = install(dir, '--uninstall');
  assert.equal(r.status, 0, r.stderr);
  for (const a of AGENTS) assert.ok(!fs.existsSync(path.join(dir, 'agents', `${a}.md`)), a);
  assert.ok(!fs.existsSync(path.join(dir, 'skills', 'speckit-team')));
  assert.ok(!fs.existsSync(path.join(dir, 'skills', 'speckit-patch')));
  assert.ok(!fs.existsSync(path.join(dir, 'hooks', 'speckit-team.mjs')));
  assert.ok(fs.existsSync(path.join(dir, 'agents', 'my-agent.md')));
  assert.deepEqual(settingsOf(dir).hooks, { PreToolUse: [UNRELATED] });
});

test('a settings.json that is not JSON is left alone', () => {
  const dir = claudeDir('{ "hooks": { // a comment\n } }');
  const r = install(dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not valid JSON/);
  assert.equal(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), '{ "hooks": { // a comment\n } }');
  assert.deepEqual(fs.readdirSync(dir), ['settings.json'], 'no half install: fail before writing anything');
});

// JSON of the wrong shape parsed fine, then either crashed the installer with a TypeError after the
// agents were written, or (an array) went through with the gates silently left out.
test('a settings.json that is JSON but not settings is left alone too', () => {
  for (const text of ['null', '[]', '"x"', '{"hooks":[]}', '{"hooks":{"PreToolUse":{}}}', '{"hooks":{"PreToolUse":[null]}}',
    '{"hooks":{"PreToolUse":[{"hooks":{}}]}}', '{"hooks":{"PreToolUse":[{"hooks":[null]}]}}']) {
    const dir = claudeDir(text);
    const r = install(dir);
    assert.equal(r.status, 1, `${text}: ${r.stdout}`);
    assert.match(r.stderr, /settings\.json/, text);
    assert.doesNotMatch(r.stderr, /TypeError/, text);
    assert.equal(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), text);
    assert.deepEqual(fs.readdirSync(dir), ['settings.json'], `${text}: no half install`);
  }
});

// Uninstall leaves the config as it found it (SC-009 as the owner decided on 2026-10-06): the same
// settings, in their own formatting, and no file or directory of the installer's left behind.
// #379: uninstall removed each installed skill by removing its folder, recursively, so a file somebody put beside an
// installed SKILL.md went with it. It removes SKILL.md, then the folder only once it is empty.
test('#379: uninstall keeps a file somebody put in an installed skill folder, and the folder with it', () => {
  const dir = claudeDir();
  assert.equal(install(dir, '--no-board').status, 0);
  const notes = path.join(dir, 'skills', 'speckit-team', 'my-notes.md');
  fs.writeFileSync(notes, 'mine\n');
  const dry = install(dir, '--uninstall', '--dry-run');
  assert.match(dry.stdout, /keep\s+.*speckit-team \(not empty\)/);
  const r = install(dir, '--uninstall');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(fs.readFileSync(notes, 'utf8'), 'mine\n', 'the file stays');
  assert.equal(fs.existsSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md')), false, 'the installed SKILL.md goes');
  assert.match(r.stdout, /keep\s+.*speckit-team \(not empty\)/);
  assert.equal(fs.existsSync(path.join(dir, 'skills', 'speckit-triage')), false, 'an installed skill folder with nothing else in it goes');
});

// #586: a PreToolUse hook that times out or crashes lets the call through on Claude Code (measured 2026-12-13 on 2.1.346:
// a timeout past its limit, and an exit 1, each let a Write through). `onFailure: block` refuses the call instead, so
// the entries that stop writes and launches carry it: each agent's gate, scope or patch entry, the role skills' scope
// entry, and the settings.json Skill|Agent gate. No blocking entry matches SubagentHandback: a handback refused because
// a hook failed would leave the agent no way to report (the gate lets a handback through for that reason), so the
// `.*` entries match every tool but that one, and patcher's handback end check sits in its handback entry without the
// key. Claude Code 2.1.293 ignores the key, and both versions read the lookahead matcher (measured).
test('#586: the entries that stop writes and launches carry onFailure: block, and none of them blocks a handback', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const preGroups = (text) => {
    const fm = text.split('\n---')[0].replace(/\r\n/g, '\n');
    const pre = fm.slice(fm.indexOf('\n  PreToolUse:') + 1);
    const end = pre.slice(1).search(/\n {2}[A-Za-z]+:/);
    const sec = `${end < 0 ? pre : pre.slice(0, end + 1)}\n`;
    return sec.split(/\n {4}- matcher: /).slice(1).map((g) => `${g}\n`).map((g) => ({
      matcher: /^"(.*)"/.exec(g)[1],
      hooks: [...g.matchAll(/command: '([^']*)'\n((?: {10}\w+: [^\n]*\n)*)/g)].map((m) => ({ cmd: m[1], block: /onFailure: block/.test(m[2]) })),
    }));
  };
  const guards = /" (gate|scope|patch)\b/;
  let seen = 0;
  for (const f of fs.readdirSync(path.join(dir, 'agents')).filter((n) => n.endsWith('.md'))) {
    for (const { matcher, hooks } of preGroups(fs.readFileSync(path.join(dir, 'agents', f), 'utf8'))) {
      const handback = new RegExp(`^(?:${matcher})$`).test('SubagentHandback');
      for (const { cmd, block } of hooks) {
        assert.equal(block, guards.test(cmd) && !handback, `${f} ${matcher}: ${cmd}`);
        seen += 1;
      }
      if (matcher.includes('(?!')) assert.ok(new RegExp(`^(?:${matcher})$`).test('Write'), `${f}: ${matcher} still sees a Write`);
    }
  }
  assert.ok(seen >= 15, `every agent's PreToolUse entries were read (${seen})`);
  const role = fs.readFileSync(path.join(dir, 'skills', 'speckit-role-test-writer', 'SKILL.md'), 'utf8');
  assert.deepEqual(preGroups(role).flatMap((g) => g.hooks.map((h) => h.block)), [true], 'the role skill\'s scope entry');
  const settings = JSON.parse(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'));
  for (const [event, groups] of Object.entries(settings.hooks)) {
    for (const g of groups.filter((x) => x.hooks.some((h) => h.command.includes('speckit-team.mjs')))) {
      assert.equal(g.hooks[0].onFailure, event === 'PreToolUse' ? 'block' : undefined, `settings.json ${event}`);
    }
  }
});

test('install then uninstall into an empty config dir leaves it empty', () => {
  const dir = claudeDir();
  assert.deepEqual(roundTrip(dir), []);
});

// #571: an upgrade rewrites the installer's own entries (a hook timeout of 15 s became 120 s). A settings.json the
// installer created is not the user's, so it takes no backup of it, and uninstall still leaves the folder empty.
test('#571: install, an upgrade that rewrites the hook entries, then uninstall, leaves an empty config dir empty', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const f = path.join(dir, 'settings.json');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replaceAll('"timeout": 120', '"timeout": 15'));
  const up = install(dir);
  assert.equal(up.status, 0, up.stderr + up.stdout);
  assert.ok(gates(JSON.parse(fs.readFileSync(f, 'utf8'))).length > 0);
  assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /"timeout": 15\b/, 'the upgrade raises the timeout');
  const u = install(dir, '--uninstall');
  assert.equal(u.status, 0, u.stderr + u.stdout);
  assert.deepEqual(fs.readdirSync(dir).sort(), []);
});

for (const [name, text] of [
  ['CRLF with 4 spaces', '{\r\n    "model": "opus",\r\n    "hooks": {\r\n        "PreToolUse": []\r\n    }\r\n}\r\n'],
  ['compact one line with inline arrays', '{"model":"opus","permissions":{"deny":["Grep","Glob"]}}'],
  ['tabs, no trailing newline', '{\n\t"model": "opus",\n\t"env": {\n\t\t"A": "1"\n\t}\n}'],
  ['a user\'s own empty hooks object', '{\n  "hooks": {}\n}\n'],
]) {
  test(`round trip restores ${name} byte for byte, with nothing left behind`, () => {
    const dir = claudeDir(text);
    assert.deepEqual(roundTrip(dir), ['settings.json']);
    assert.equal(bytes(dir).toString('utf8'), text);
  });
}

test('a change another tool made between install and uninstall is kept, in the file\'s own format', () => {
  const dir = claudeDir('{\r\n    "model": "opus"\r\n}\r\n');
  assert.equal(install(dir).status, 0);
  const s = settingsOf(dir);
  s.theme = 'dark';
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(s, null, 4).replace(/\n/g, '\r\n') + '\r\n');
  assert.equal(install(dir, '--uninstall').status, 0);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['settings.json']);
  assert.equal(bytes(dir).toString('utf8'), '{\r\n    "model": "opus",\r\n    "theme": "dark"\r\n}\r\n');
});

test('a reinstall after another tool re-sorted settings.json changes nothing', () => {
  const dir = claudeDir({ hooks: { PreToolUse: [UNRELATED] } });
  install(dir);
  const s = settingsOf(dir);
  s.hooks.PreToolUse.reverse(); // the gate entry now comes first, as a key-sorting tool leaves it
  const resorted = JSON.stringify(s, null, 2) + '\n';
  fs.writeFileSync(path.join(dir, 'settings.json'), resorted);
  const r = install(dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'), resorted);
});

test('uninstall removes the directories it created and keeps ones that were already there', () => {
  const dir = claudeDir();
  fs.mkdirSync(path.join(dir, 'agents'));
  assert.deepEqual(roundTrip(dir), ['agents']);
});

test('uninstall puts back an agent that --force replaced', () => {
  const dir = claudeDir();
  const mine = path.join(dir, 'agents', 'architect.md');
  fs.mkdirSync(path.dirname(mine));
  fs.writeFileSync(mine, '---\nname: architect\ndescription: my own\n---\n');
  assert.equal(install(dir, '--force').status, 0);
  assert.equal(install(dir, '--uninstall').status, 0);
  assert.equal(fs.readFileSync(mine, 'utf8'), '---\nname: architect\ndescription: my own\n---\n');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'agents')), ['architect.md']);
});

test('--help lists every flag, --board, --no-board, --no-fork and --fork included', () => {
  const r = spawnSync(process.execPath, [INSTALL, '--help'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  for (const f of ['--uninstall', '--dry-run', '--force', '--claude-dir', '--board', '--no-board', '--no-fork', '--fork']) assert.match(r.stdout, new RegExp(`${f}\\b`));
  assert.match(r.stdout, /\/speckit-patch/);
  assert.doesNotMatch(r.stdout, /^import/m);
});

// #78: in the 003 run fork subagents were on, all 53 agents ran in the background, and 24% of the main
// session's input was responses that only waited. --no-fork writes the setting once, for every project.
const forkEnv = (dir) => settingsOf(dir).env?.CLAUDE_CODE_FORK_SUBAGENT;
test('--no-fork turns fork subagents off in settings.json; reruns keep it; --fork and uninstall remove it', () => {
  const dir = claudeDir({ model: 'opus', env: { MY_VAR: '1' } });
  const before = bytes(dir);
  assert.equal(install(dir).status, 0);
  assert.equal(forkEnv(dir), undefined, 'opt-in: a plain install does not set it');
  let r = install(dir, '--no-fork');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(forkEnv(dir), '0');
  assert.equal(settingsOf(dir).env.MY_VAR, '1', "the user's own env is kept");
  assert.equal(install(dir).status, 0);
  assert.equal(forkEnv(dir), '0', 'a rerun without the flag keeps it');
  r = install(dir, '--fork');
  assert.equal(r.status, 0, r.stderr + r.stdout);
  assert.equal(forkEnv(dir), undefined, '--fork removes what --no-fork wrote');
  assert.equal(install(dir, '--no-fork').status, 0);
  assert.equal(install(dir, '--uninstall').status, 0);
  assert.deepEqual(bytes(dir), before, 'uninstall restores settings.json byte for byte');
});

test('--no-fork leaves a value the user set alone, and uninstall does not remove it', () => {
  for (const value of ['1', '0']) {
    const dir = claudeDir({ env: { CLAUDE_CODE_FORK_SUBAGENT: value } });
    assert.equal(install(dir, '--no-fork').status, 0);
    assert.equal(forkEnv(dir), value, `kept ${value}`);
    assert.equal(install(dir, '--fork').status, 0);
    assert.equal(forkEnv(dir), value, `--fork does not remove the user's ${value}`);
    assert.equal(install(dir, '--uninstall').status, 0);
    assert.equal(forkEnv(dir), value, `uninstall keeps the user's ${value}`);
  }
});

test('--no-fork into an empty config dir, then uninstall, leaves it empty', () => {
  const dir = claudeDir();
  assert.equal(install(dir, '--no-fork').status, 0);
  assert.equal(forkEnv(dir), '0');
  assert.equal(install(dir, '--uninstall').status, 0);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('--fork and --no-fork together, or an env that is not an object, are refused before anything is written', () => {
  const dir = claudeDir();
  const r = install(dir, '--fork', '--no-fork');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /contradict/);
  assert.deepEqual(fs.readdirSync(dir), []);
  const bad = claudeDir({ env: ['CLAUDE_CODE_FORK_SUBAGENT=0'] });
  const b = install(bad, '--no-fork');
  assert.equal(b.status, 1);
  assert.match(b.stderr, /"env" is an array/);
  assert.deepEqual(fs.readdirSync(bad), ['settings.json']);
});

// #122: the patch hook's export line (git's network transports off for patcher, #72) is allowed exactly,
// so the rewritten command asks for nothing the command itself would not. Never a prefix rule: an
// allowed export of any git config could set core.fsmonitor or core.sshCommand, which run programs.
const exportRules = (dir) => (settingsOf(dir).permissions?.allow ?? []).filter((a) => a.startsWith('Bash(export GIT_CONFIG_COUNT='));
test("install allows the patch hook's export line exactly and once, keeps the user's permissions, and uninstall removes only it (#122)", () => {
  const dir = claudeDir({ model: 'opus', permissions: { allow: ['Bash(npm test:*)'], deny: ['Read(./.env)'] } });
  const before = bytes(dir);
  assert.equal(install(dir).status, 0);
  const [rule, ...more] = exportRules(dir);
  assert.equal(more.length, 0);
  assert.match(rule, /^Bash\(export GIT_CONFIG_COUNT=7 GIT_CONFIG_KEY_0=protocol\.allow GIT_CONFIG_VALUE_0=never [^*]*\)$/, 'exact: no wildcard');
  assert.deepEqual(settingsOf(dir).permissions, { allow: ['Bash(npm test:*)', rule], deny: ['Read(./.env)'] });
  assert.equal(install(dir).status, 0);
  assert.deepEqual(exportRules(dir), [rule], 'a rerun adds no second copy');
  assert.equal(install(dir, '--uninstall').status, 0);
  assert.deepEqual(bytes(dir), before, 'uninstall restores settings.json byte for byte');
});

// #123 added the forge CLIs' config folders to the line, #138 their token variables, #140 gave glab's
// folder a name too long to create and #155 gh's a `.git` part, so the rules earlier installs wrote no
// longer match it. A reinstall replaces each where this installer wrote it, and leaves a user's copy.
const SHORT_DIR = '.speckit-no-forge-login';
const NO_GLAB_DIR = SHORT_DIR.padEnd(256, '-');
const NO_GH_DIR = `${SHORT_DIR}/.git`;
const shortDirs = (rule) => rule.replaceAll(NO_GLAB_DIR, SHORT_DIR).replaceAll(NO_GH_DIR, SHORT_DIR);
const EARLIER = [
  ['#122', (rule) => rule.replace(/ GH_CONFIG_DIR=.*\)$/, ')')],
  ['#123', (rule) => shortDirs(rule.replace(/ GH_TOKEN=.*\)$/, ')'))],
  ['#138', shortDirs],
  ['#140', (rule) => rule.replaceAll(NO_GH_DIR, SHORT_DIR)],
];
for (const [issue, earlier] of EARLIER) test(`a reinstall replaces the export rule an install of ${issue} wrote, and the line names no stored forge login or token (#123, #138, #140, #155)`, () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const [rule] = exportRules(dir);
  assert.ok(rule.endsWith(` GH_CONFIG_DIR=${NO_GH_DIR} GLAB_CONFIG_DIR=${NO_GLAB_DIR} GH_TOKEN= GITHUB_TOKEN= GH_ENTERPRISE_TOKEN= GITHUB_ENTERPRISE_TOKEN= GITLAB_TOKEN= GITLAB_ACCESS_TOKEN= OAUTH_TOKEN=)`), rule);
  const old = earlier(rule);
  assert.notEqual(old, rule);
  const s = settingsOf(dir);
  s.permissions.allow = s.permissions.allow.map((a) => (a === rule ? old : a));
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify(s, null, 2));
  assert.equal(install(dir).status, 0);
  assert.deepEqual(exportRules(dir), [rule], 'the old rule is gone, the new one is there once');
  const gone = claudeDir({ model: 'opus' });
  assert.equal(install(gone).status, 0);
  const g = settingsOf(gone);
  g.permissions.allow = [old];
  fs.writeFileSync(path.join(gone, 'settings.json'), JSON.stringify(g, null, 2));
  assert.equal(install(gone, '--uninstall').status, 0);
  assert.deepEqual(settingsOf(gone), { model: 'opus' }, 'uninstall removes the old rule it wrote, too');
  const user = claudeDir({ permissions: { allow: [old] } });
  assert.equal(install(user).status, 0);
  assert.deepEqual(exportRules(user), [old, rule], "a user's own copy of the old rule stays");
});

test("a user's own copy of the export rule stays after uninstall (#122)", () => {
  const ours = claudeDir();
  assert.equal(install(ours).status, 0);
  const [rule] = exportRules(ours);
  const dir = claudeDir({ permissions: { allow: [rule] } });
  assert.equal(install(dir).status, 0);
  assert.deepEqual(exportRules(dir), [rule]);
  assert.equal(install(dir, '--uninstall').status, 0);
  assert.deepEqual(settingsOf(dir).permissions, { allow: [rule] }, 'not the installer\'s to remove');
});

test('permissions or permissions.allow of the wrong shape are refused before anything is written (#122)', () => {
  for (const [permissions, why] of [[['x'], /"permissions" is an array/], [{ allow: 'Bash(x)' }, /"permissions\.allow" is string, not a list/]]) {
    const dir = claudeDir({ permissions });
    const r = install(dir);
    assert.equal(r.status, 1, r.stdout);
    assert.match(r.stderr, why);
    assert.deepEqual(fs.readdirSync(dir), ['settings.json']);
  }
});

test('--board and --no-board together are refused before anything is written', () => {
  const dir = claudeDir();
  const r = install(dir, '--board', '--no-board');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /contradict/);
  assert.deepEqual(fs.readdirSync(dir), []);
});

// The installer warns about git, claude or specify missing from PATH. It used to run `<cmd> --version`
// through a shell for each, and `specify --version` (a Python start through uv) took 548 of an
// install's 750 ms on Windows. It now looks for the file on PATH, as a shell would, and runs nothing.
test('the PATH check finds a command by its file and never runs it; a missing one is still named', () => {
  const dir = claudeDir();
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'skpath-'));
  const ran = path.join(bin, 'ran');
  fs.writeFileSync(path.join(bin, 'specify'), `#!/bin/sh\necho x > "${ran}"\nexit 1\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'specify.cmd'), `@echo x> "${ran}"\r\n@exit /b 1\r\n`);
  const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  const nodeDir = path.dirname(process.execPath);
  const r = spawnSync(process.execPath, [INSTALL, '--claude-dir', dir], { encoding: 'utf8', env: { ...process.env, [pathKey]: `${bin}${path.delimiter}${nodeDir}` } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.doesNotMatch(r.stdout, /`specify` not found on PATH/, 'a specify file on PATH counts as found');
  assert.ok(!fs.existsSync(ran), 'and it was never run');
  const onNodePath = (cmd) => ['', '.exe', '.cmd'].some((x) => fs.existsSync(path.join(nodeDir, cmd + x)));
  if (!onNodePath('git')) assert.match(r.stdout, /WARNING: `git` not found on PATH/, 'a command on no PATH folder is named');
});

// The board goes in through `claude plugin`. When that fails (no claude, a broken one) the team
// still installs, the run fails naming the board, and uninstall warns and still removes the team.
// A claude that always fails goes first on PATH: CI's setup-node folder holds node and the real
// claude side by side, so trimming PATH to node's folder does not take claude away.
test('--board with a failing Claude Code installs the team, fails, and uninstall still cleans up', () => {
  const dir = claudeDir();
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'skbin-'));
  fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'claude.cmd'), '@exit /b 1\r\n');
  const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  const env = { ...process.env, [pathKey]: `${bin}${path.delimiter}${process.env[pathKey]}` };
  const run = (...args) => spawnSync(process.execPath, [INSTALL, '--claude-dir', dir, ...args], { encoding: 'utf8', env });
  const i = run('--board');
  assert.equal(i.status, 1, i.stdout + i.stderr);
  assert.match(i.stderr, /the team is installed, the board mod is not installed/);
  assert.ok(fs.existsSync(path.join(dir, 'agents', 'architect.md')));
  const u = run('--uninstall');
  assert.equal(u.status, 0, u.stdout + u.stderr);
  assert.match(u.stdout, /WARNING: the board mod was not removed/);
  assert.deepEqual(fs.readdirSync(dir), []);
});

// Real `claude plugin` runs against the throwaway config dir. Spawned without a shell, so a missing
// claude, or an npm-installed claude.cmd, reports these skipped, not passed, except in CI, where
// SPECKIT_REQUIRE_CLAUDE=1 makes them run and fail.
const claudeIn = (dir, ...args) => spawnSync('claude', args, { encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: dir }, stdio: ['ignore', 'pipe', 'pipe'] });
const noClaude = spawnSync('claude', ['--version'], { stdio: ['ignore', 'pipe', 'pipe'] }).status === 0 || process.env.SPECKIT_REQUIRE_CLAUDE === '1' ? false : 'no claude executable on PATH';
const boardIn = (dir) => JSON.parse(claudeIn(dir, 'plugin', 'list', '--json').stdout).find((p) => p.id === 'speckit-board@speckit-agents');
const marketsIn = (dir) => JSON.parse(claudeIn(dir, 'plugin', 'marketplace', 'list', '--json').stdout).map((m) => m.name);
// Claude Code reports a folder by its real path: macOS's temp dir /var/... comes back as /private/var/....
const sameFolder = (a, b) => assert.equal(fs.realpathSync.native(a).toLowerCase(), fs.realpathSync.native(b).toLowerCase());

test('--board installs the mod read from this checkout; reruns keep it; --no-board removes it', { skip: noClaude }, () => {
  const dir = claudeDir();
  const i = install(dir, '--board');
  assert.equal(i.status, 0, i.stdout + i.stderr);
  const board = boardIn(dir);
  assert.equal(board?.scope, 'user');
  sameFolder(board.readFromFolder, path.join(path.dirname(INSTALL), 'mods', 'speckit-board'));

  const again = install(dir);
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.match(again.stdout, /unchanged\s+speckit-board@speckit-agents/);

  const off = install(dir, '--no-board');
  assert.equal(off.status, 0, off.stdout + off.stderr);
  assert.equal(boardIn(dir), undefined);
  assert.ok(!marketsIn(dir).includes('speckit-agents'));
  assert.ok(fs.existsSync(path.join(dir, 'agents', 'architect.md')), 'the team stays');
  const later = install(dir);
  assert.equal(later.status, 0, later.stdout + later.stderr);
  assert.equal(boardIn(dir), undefined, 'a rerun after --no-board does not bring it back');
});

test('uninstall removes the board and its marketplace and restores settings byte for byte', { skip: noClaude }, () => {
  // Not `model`: Claude Code rewrites "opus" to "opus[1m]" whenever a `claude` command touches it.
  const text = '{\n    "env": {\n        "A": "1"\n    }\n}\n';
  const dir = claudeDir(text);
  assert.equal(install(dir, '--board').status, 0);
  assert.ok(boardIn(dir));
  const u = install(dir, '--uninstall');
  assert.equal(u.status, 0, u.stdout + u.stderr);
  assert.equal(boardIn(dir), undefined);
  assert.ok(!marketsIn(dir).includes('speckit-agents'));
  assert.equal(bytes(dir).toString('utf8'), text);
  assert.deepEqual(backups(dir), []);
});

test('--board from another checkout points the board at that checkout', { skip: noClaude }, () => {
  const dir = claudeDir();
  assert.equal(install(dir, '--board').status, 0);
  // A second checkout (a clone, a worktree, or this one moved) with what the installer reads.
  const other = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skagents-checkout-')), 'other checkout');
  for (const p of ['install.mjs', 'agents', 'hooks', 'skills', '.claude-plugin', path.join('mods', 'speckit-board')]) {
    fs.cpSync(path.join(path.dirname(INSTALL), p), path.join(other, p), { recursive: true });
  }
  const r = spawnSync(process.execPath, [path.join(other, 'install.mjs'), '--claude-dir', dir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  sameFolder(boardIn(dir).readFromFolder, path.join(other, 'mods', 'speckit-board'));
  assert.equal(install(dir, '--uninstall').status, 0);
  assert.equal(boardIn(dir), undefined);
  assert.ok(!marketsIn(dir).includes('speckit-agents'));
});

test('a marketplace the user added is not removed with the board', { skip: noClaude }, () => {
  const dir = claudeDir();
  assert.equal(claudeIn(dir, 'plugin', 'marketplace', 'add', path.dirname(INSTALL)).status, 0);
  assert.equal(install(dir, '--board').status, 0);
  assert.equal(install(dir, '--uninstall').status, 0);
  assert.equal(boardIn(dir), undefined);
  assert.ok(marketsIn(dir).includes('speckit-agents'));
});

// 005 US2, D2-A, D6-A: a board the user installed (here from the checkout's marketplace, standing in for
// the GitHub one) is not the installer's to remove; a board --board installed still is.
const userBoard = (dir) => {
  assert.equal(claudeIn(dir, 'plugin', 'marketplace', 'add', path.dirname(INSTALL)).status, 0);
  const p = claudeIn(dir, 'plugin', 'install', 'speckit-board@speckit-agents', '--scope', 'user');
  assert.equal(p.status, 0, p.stdout + p.stderr);
  assert.ok(boardIn(dir));
};
const manifestPath = (dir) => path.join(dir, 'hooks', 'speckit-agents.install.json');

test('005 D6-A: a board the user installed survives --board then --uninstall, with its marketplace', { skip: noClaude }, () => {
  const dir = claudeDir();
  userBoard(dir);
  const i = install(dir, '--board');
  assert.equal(i.status, 0, i.stdout + i.stderr);
  assert.doesNotMatch(i.stdout, /git pull/, 'the board is not read from this checkout, so no git pull advice');
  const before = fs.readFileSync(manifestPath(dir));
  const again = install(dir, '--board');
  assert.equal(again.status, 0, again.stdout + again.stderr);
  assert.deepEqual(fs.readFileSync(manifestPath(dir)), before, 'a rerun leaves the manifest byte for byte');
  const u = install(dir, '--uninstall');
  assert.equal(u.status, 0, u.stdout + u.stderr);
  assert.ok(boardIn(dir), 'the user\'s board is still installed');
  assert.ok(marketsIn(dir).includes('speckit-agents'), 'and so is its marketplace');
});

test('005 D6-A: a board the user installed survives --board then --no-board, with its marketplace', { skip: noClaude }, () => {
  const dir = claudeDir();
  userBoard(dir);
  assert.equal(install(dir, '--board').status, 0);
  const off = install(dir, '--no-board');
  assert.equal(off.status, 0, off.stdout + off.stderr);
  assert.ok(boardIn(dir), 'the user\'s board is still installed');
  assert.ok(marketsIn(dir).includes('speckit-agents'), 'and so is its marketplace');
});

test('005 D6-A: a board --board installed is still removed, also from a manifest without addedPlugin', { skip: noClaude }, () => {
  const dir = claudeDir();
  assert.equal(install(dir, '--board').status, 0);
  assert.ok(boardIn(dir));
  const m = JSON.parse(fs.readFileSync(manifestPath(dir), 'utf8'));
  delete m.addedPlugin;
  fs.writeFileSync(manifestPath(dir), `${JSON.stringify(m, null, 2)}\n`);
  const u = install(dir, '--uninstall');
  assert.equal(u.status, 0, u.stdout + u.stderr);
  assert.equal(boardIn(dir), undefined);
  assert.ok(!marketsIn(dir).includes('speckit-agents'));
});

// 006 D1, contract section 7: the gate also sees Agent launches, to record the team.
test('the gate entry matches Skill and Agent, replaces the older Skill-only one, and goes on uninstall (006 T005, contract 7)', () => {
  const dir = claudeDir({ hooks: { PreToolUse: [UNRELATED, {
    matcher: 'Skill', hooks: [{ type: 'command', command: 'node "C:/old/place/speckit-team.mjs" gate' }] }] } });
  const r = install(dir);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const s = settingsOf(dir);
  assert.deepEqual(gates(s).sort(), GATES);
  assert.deepEqual(s.hooks.PreToolUse[0], UNRELATED);
  const entry = s.hooks.PreToolUse.find((g) => g.matcher === 'Skill|Agent');
  const hookPath = path.join(dir, 'hooks', 'speckit-team.mjs').split(path.sep).join('/');
  assert.equal(entry.hooks.length, 1);
  assert.equal(entry.hooks[0].command, `node "${hookPath}" gate`);
  assert.ok(!s.hooks.PreToolUse.some((g) => g.matcher === 'Skill'), 'no Skill-only entry of ours left');
  const first = bytes(dir);
  assert.equal(install(dir).status, 0);
  assert.ok(bytes(dir).equals(first), 'a second install changes no byte');
  assert.equal(install(dir, '--uninstall').status, 0);
  assert.deepEqual(gates(settingsOf(dir)), []);
  assert.deepEqual(settingsOf(dir).hooks, { PreToolUse: [UNRELATED] });
});

// #101, --team noagents: the typed /speckit-team starts a request and can record that no agent runs,
// so the UserPromptExpansion gate also matches it. A reinstall rewrites the older entry in place.
test('the UserPromptExpansion gate also matches a typed /speckit-team; a reinstall widens the older entry (#101, noagents)', () => {
  const old = 'speckit-implement|speckit\\.implement';
  const dir = claudeDir({ hooks: { UserPromptExpansion: [UNRELATED, {
    matcher: old, hooks: [{ type: 'command', command: 'node "C:/old/place/speckit-team.mjs" gate', timeout: 15 }] }] } });
  assert.equal(install(dir).status, 0);
  const s = settingsOf(dir);
  assert.deepEqual(gates(s).sort(), GATES);
  assert.deepEqual(s.hooks.UserPromptExpansion[0], UNRELATED, "the user's own entry stays first");
  assert.equal(s.hooks.UserPromptExpansion.length, 2, 'rewritten in place, not added beside the old one');
  const matcher = new RegExp(`^(${s.hooks.UserPromptExpansion[1].matcher})$`);
  for (const name of ['speckit-implement', 'speckit.implement', 'speckit-team']) assert.match(name, matcher, name);
  for (const name of ['speckit-patch', 'speckit-triage', 'speckit-specify']) assert.doesNotMatch(name, matcher, name);
  const first = bytes(dir);
  assert.equal(install(dir).status, 0);
  assert.ok(bytes(dir).equals(first), 'a second install changes no byte');
});

// 006 slices 4 to 6 (T008, T010, T012): the prompts carry contract sections 1 to 6 of
// specs/006-choose-team-size/contracts/team-choice.md. The prompts are read as installed.
const TEAM_ORDER = AGENTS.filter((a) => a !== 'patcher');
const teamSkill = () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  return fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
};
const installedAgent = (a) => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  assert.ok(fs.existsSync(path.join(dir, 'agents', `${a}.md`)), `agents/${a}.md installed`);
  return flat(fs.readFileSync(path.join(dir, 'agents', `${a}.md`), 'utf8'));
};
// The text of one `## ` section, heading line included, up to the next `## ` heading.
function skillSection(skill, heading) {
  const at = skill.indexOf(`\n${heading}`);
  assert.ok(at >= 0, `skill has a section ${heading}`);
  const rest = skill.slice(at + 1);
  const next = rest.indexOf('\n## ', 3);
  return next < 0 ? rest : rest.slice(0, next);
}
// The first 400 characters after a section's heading line: where a role condition must stand.
const sectionHead = (skill, heading) => flat(skillSection(skill, heading).split('\n').slice(1).join('\n')).slice(0, 400);

// #216: product-owner's questions reach the user through AskUserQuestion, which takes 2 to 4 options a question. The agent
// chose its options (Process 4) but its report carried only the recommended answer, so the main session made the other
// options up, and a fifth option the agent was allowed did not fit the call. The report now lists them, recommended first,
// and the skill relays them as listed. A role skill is generated from the same agent body, so --team skill-agents gets it too.
test('#216: product-owner reports 2 to 4 options a question, recommended first; the skill relays them as listed', () => {
  const po = installedAgent('product-owner');
  assert.match(po, /2 to 4 exclusive options/, 'no more options than AskUserQuestion takes');
  assert.doesNotMatch(po, /2 to 5 exclusive options/);
  const report = po.slice(po.indexOf('## Report'));
  assert.match(report, /each open question[^.]*options[^.]*recommended (one )?first/i, 'the report lists every option, recommended first');
  const spec = flat(skillSection(teamSkill(), '## 1. Spec: product-owner'));
  assert.match(spec, /AskUserQuestion[^.]*product-owner's options[^.]*as (it )?listed/i, 'the skill relays the options the agent listed');
});

// #427: runs launched product-owner a second time only to write answers that took every recommendation, then
// stopped twice (questions, then the spec). product-owner now writes the spec as if each recommendation were
// taken and lists the questions under `## Open Questions`; the skill asks them at the spec stop and, when every
// answer is the recommended one, records them with `clarifications --recommended` and launches no product-owner.
test('#427: product-owner writes the recommended answers in and lists the questions; the skill records them with no launch', () => {
  const po = installedAgent('product-owner');
  assert.match(po, /as if the user took each recommended option/);
  assert.match(po, /`## Open Questions`, the spec's last section/);
  assert.match(po, /`### Q<n>: <question>`/);
  assert.match(po, /`- \*\*A \(recommended\): <answer>\.\*\* <one line of reasoning>`/, 'the option form the hook parses');
  assert.match(po, /remove each answered question from `## Open Questions`/, 'a revision leaves no answered question open');
  const report = po.slice(po.indexOf('## Report'));
  assert.match(report, /`READY FOR PLAN`, and only when no `\[NEEDS CLARIFICATION\]` marker remains/);
  const spec = flat(skillSection(teamSkill(), '## 1. Spec: product-owner'));
  assert.match(spec, /\*\*Stop:\*\* one stop for the questions and the spec/);
  assert.match(spec, /every answer is the recommended one[^.]*launch no product-owner/);
  assert.match(spec, /`node "[^"]+" clarifications --recommended`[^.]*chained with `&&` to the commit/);
  assert.match(spec, /On exit 1 it changed nothing[^.]*relaunch product-owner with the answers/);
  assert.match(spec, /Only an explicit approval of `spec\.md` ends the stop/, 'an answer about a later phase is not approval');
});

test('006 T008 FR-001 FR-005 FR-006: skill takes --team, names the six roles as the hook does, refuses before any launch', () => {
  const skill = teamSkill();
  assert.match(skill.split('\n').find((l) => l.startsWith('argument-hint:')), /--team/);
  assert.ok(skill.indexOf('\n## 0. Preconditions') < skill.indexOf('\n## Team'), '## Team comes after ## 0. Preconditions');
  assert.ok(skill.indexOf('\n## Team') < skill.indexOf('\n## 0b.'), '## Team comes before ## 0b.');
  const team = flat(skillSection(skill, '## Team'));
  const hookSrc = fs.readFileSync(path.join(path.dirname(INSTALL), 'hooks', 'speckit-team.mjs'), 'utf8');
  const inHook = hookSrc.match(/const TEAM_ROLES = \[([^\]]*)\]/)[1].split(',').map((s) => s.trim().replace(/['"]/g, '')).filter(Boolean);
  assert.deepEqual(inHook, TEAM_ORDER, 'TEAM_ROLES in the hook equals agents/*.md without patcher');
  const listed = new RegExp(TEAM_ORDER.map((r) => '`?' + r + '`?').join('[,\\s]+(?:and\\s+)?'));
  assert.match(team, listed, 'the role names, in pipeline order');
  assert.match(team, /patcher/, 'patcher is named as not a team role');
  assert.match(team, /first word/i, '--team counts only as the first word');
  assert.match(team, /case-insensitive|case insensitive|regardless of case/i);
  assert.match(team, /twice|once/i, 'a name given twice counts once');
  assert.match(team, /order/i, 'order does not matter');
  assert.match(team, /ends? (in|with) a comma|does not end in a comma/i, 'the role list ends at the first word without a trailing comma');
  assert.match(team, /all six|every role|full team/i);
  assert.match(team, /before (anything|any agent|the first|launching)|nothing is launched|before any launch/i, 'the refusal comes before any launch');
  assert.match(team, /not a team role/i, 'unknown name refusal reason');
  assert.match(team, /empty/i, 'empty team refused');
  assert.match(team, /neither `?test-writer`? nor `?implementer`?/i, 'neither build role refused');
  assert.match(team, /`?architect`? without `?product-owner`?/i);
  assert.match(team, /`?spec-auditor`? without `?architect`?/i);
  assert.match(team, /one-line|one line/i, 'the start notice is one line');
  assert.match(team, /skipped/i, 'the start notice names the skipped steps');
});

test('006 T008 FR-002 US2-1: the Team line is quoted exactly, in pipeline order, and a full-team run has none', () => {
  const skill = teamSkill();
  assert.ok(flat(skill).includes('Team: test-writer, implementer'), 'the line is quoted in the contract form');
  const handoffs = flat(skillSection(skill, '## Handoffs'));
  assert.match(handoffs, /`?Team:`? line/);
  assert.match(handoffs, /full[- ]team run[^.]*\b(no|without|not)\b[^.]*Team|Team[^.]*\b(no|not|never)\b[^.]*full[- ]team/i, 'a full-team run carries no Team line');
  assert.match(handoffs, /lower case|lowercase/i);
  assert.match(handoffs, /pipeline order/i);
});

test('006 T010 FR-003 FR-004 FR-007 US1-1: every step names its role as its condition', () => {
  const skill = teamSkill();
  const cond = (heading, role) => assert.match(sectionHead(skill, heading), new RegExp(`\\b(only|skip|unless|without|when|if)\\b[^]*?${role}`, 'i'), `${heading} opens with the condition on ${role}`);
  cond('## 1.', 'product-owner');
  cond('## 2.', 'architect');
  cond('## 3.', 'spec-auditor');
  cond('## 6.', 'spec-gatekeeper');
  const zero = sectionHead(skill, '## 0b.');
  for (const r of ['architect', 'spec-auditor', 'spec-gatekeeper']) assert.ok(zero.includes(r), `## 0b. condition names ${r}`);
  assert.match(zero, /only|skip/i);
});

test('006 T010 FR-004 FR-008: findings and REJECTED reasons go to a chosen role, otherwise to the user', () => {
  const skill = teamSkill();
  const audit = flat(skillSection(skill, '## 3.'));
  assert.match(audit, /not (in the team|chosen)|absent|unchosen/i);
  assert.match(audit, /user/);
  const verify = flat(skillSection(skill, '## 6.'));
  assert.match(verify, /REJECTED[^.]*(not chosen|absent|unchosen|chosen)/i);
  assert.match(verify, /user/);
});

test('006 T010 FR-012 US1-2 US1-4: without product-owner the skill makes the team/ branch before the first launch, then runs one brief round', () => {
  const raw = teamSkill();
  const skill = flat(raw);
  assert.ok(skill.includes('git switch -c team/'), 'the branch command of contract section 4');
  assert.match(skill, /kebab case/);
  assert.match(skill, /at most 40 characters/);
  assert.match(skill, /(main|master)[^.]*before the first launch|before the first launch[^.]*(main|master)/i);
  const build = flat(skillSection(raw, '## 4-5.'));
  assert.match(build, /brief/i);
  assert.match(build, /one round/i);
  assert.match(build, /request text|approved `?spec\.md`?/i, 'the brief is the request text or the spec');
  assert.match(build, /`last round`/);
  assert.match(build, /stub pass[^.]*only when[^.]*missing production symbol|missing production symbol[^.]*stub/i);
  assert.match(build, /tick nothing|ticks nothing|no `?tasks\.md`?/i);
});

test('006 T010 FR-007 SC-003 contract 5: unbuilt tasks, the Unbuilt: line and the start of spec-gatekeeper', () => {
  const skill = teamSkill();
  assert.ok(flat(skill).includes('Unbuilt: T001, T003, T005'), 'the line is quoted in the contract form');
  const verify = flat(skillSection(skill, '## 6.'));
  assert.match(verify, /`?Unbuilt:`? line/);
  assert.match(verify, /implementer[^.]*absent|absent[^.]*implementer|without implementer/i, 'no implementer launched for an absent role');
  assert.match(verify, /test-writer[^.]*`?RED`?/, 'spec-gatekeeper starts after the last test-writer RED when implementer is absent');
  assert.match(verify, /chosen roles'? tasks|tasks of the chosen roles|task of a chosen role/i, 'the unticked-task rule is limited to the chosen roles');
  const handoffs = flat(skillSection(skill, '## Handoffs'));
  assert.match(handoffs, /spec-gatekeeper:[^]*`?Unbuilt:`?/, 'Handoffs names the Unbuilt: line for spec-gatekeeper');
  assert.match(handoffs, /next launch[^.]*(whichever|any) role|(whichever|any) role[^.]*next launch/i, 'approved files are committed with the next launch, whichever role');
});

test('006 T010 FR-007 D7: with no active feature the skill counts implementer REDs and hands the output to the user', () => {
  const build = flat(skillSection(teamSkill(), '## 4-5.'));
  assert.match(build, /no active feature/i);
  assert.match(build, /3 (implementer )?(`?RESULT: RED`?|REDs?) in a row/);
  assert.match(build, /(hand|give)s? the (failing )?output to the user/i);
  assert.match(build, /After 3 REDs in a row the hook blocks implementer/, 'the existing sentence still stands');
  assert.match(build, /counts under the run's branch \(#506\); only on main or master it counts nothing/, 'the hook counts a run with no feature by its branch');
});

test('006 T010 FR-008 SC-005: the final report lists roles that ran, skipped rows, unticked tasks and the D7 count', () => {
  const report = flat(skillSection(teamSkill(), '## 7.'));
  assert.match(report, /roles? that ran|ran\b/i);
  assert.match(report, /skipped/i);
  assert.match(report, /unticked/i);
  assert.match(report, /retry limit[^.]*skill'?s count|skill'?s count[^.]*retry limit/i);
});

test('006 T010 FR-004 FR-005: step 0b runs only for architect, spec-auditor or spec-gatekeeper; without product-owner the draft goes with the first launch', () => {
  const zero = flat(skillSection(teamSkill(), '## 0b.'));
  assert.match(zero, /without `?product-owner`?[^.]*(first launch|commit)|(first launch|commit)[^.]*without `?product-owner`?/i);
  assert.match(zero, /first launch/);
  assert.match(zero, /template stays|skipped/i);
});

test('006 T010 FR-007 contract 5 (implementer row): without implementer a missing production symbol is red, a syntax error is still sent back, no stub step', () => {
  const build = flat(skillSection(teamSkill(), '## 4-5.'));
  assert.match(build, /(implementer is absent|without `?implementer`?|`?implementer`? (is )?absent)/i);
  assert.match(build, /missing production symbol or module[^.]*(red|lists)/i);
  assert.match(build, /syntax error[^.]*(sent|send)[^.]*back|still sends? back a syntax error/i);
  assert.match(build, /no stub (step|pass)|runs no stub|stub step[^.]*(skipped|not run)/i);
  assert.match(build, /A syntax error, a missing test-side import or module, an undefined name or a compile error is a broken test/, 'the existing rule still stands for the full team');
});

test('006 T012 FR-012 contract 4: test-writer and implementer read a brief in place of task IDs and tick nothing', () => {
  for (const a of ['test-writer', 'implementer']) {
    const body = installedAgent(a);
    assert.match(body, /brief/i, `${a} reads a brief`);
    assert.match(body, /in place of (the )?task IDs|instead of (the )?task IDs/i, `${a}: brief in place of task IDs`);
    assert.match(body, /tick nothing|ticks nothing|do not tick|no `?tasks\.md`?/i, `${a} ticks nothing for a brief`);
  }
});

test('006 T012 FR-007 contract 5: test-writer without implementer in the Team line lists a missing production symbol and ends RED', () => {
  const body = installedAgent('test-writer');
  assert.match(body, /`?Team:`? line/);
  assert.match(body, /lacking `?implementer`?|without `?implementer`?|no `?implementer`?|`?implementer`? is (absent|not in)/i);
  assert.match(body, /instead of `?BLOCKED`?/i);
});

test('006 T012 FR-007 SC-003 SC-005 contract 5: spec-gatekeeper reads Team: and Unbuilt:, skips only Unbuilt IDs, reports absent-role checks as skipped', () => {
  const body = installedAgent('spec-gatekeeper');
  assert.match(body, /`?Team:`?/);
  assert.match(body, /`?Unbuilt:`?/);
  assert.match(body, /skips? (exactly )?(the )?`?Unbuilt:?`? (IDs|tasks)|`?Unbuilt:?`? IDs[^.]*skip/i, 'skips exactly the Unbuilt IDs');
  assert.match(body, /any other (open )?task[^.]*(rejects?|REJECTED)|other (open )?tasks? still/i, 'any other open task still rejects');
  assert.match(body, /no `?tasks\.md`?[^.]*skip|skips?[^.]*no `?tasks\.md`?/i, 'no tasks.md skips the open-task check');
  assert.match(body, /skipped[^.]*not (as )?a (REJECTED )?(reason|rejection)|not (as )?a REJECTED reason[^.]*skipped/i, 'a check whose role is absent is skipped, not a reason');
  assert.match(body, /no `?spec\.md`?[^.]*brief|brief[^.]*no `?spec\.md`?/i, 'traces the brief when there is no spec.md');
});

// 006 slice 7 (T014): contract section 8, the team question, in the installed skill's `## Team`.
test('006 T014 FR-010 US4-1 US4-2 contract 8: with no --team the skill asks one AskUserQuestion, full team first and recommended, answer checked like --team, a **Stop:**', () => {
  const team = skillSection(teamSkill(), '## Team');
  const flatTeam = flat(team);
  assert.match(flatTeam, /AskUserQuestion/, 'the question is an AskUserQuestion call');
  assert.match(flatTeam, /(no|without) (roles|`--team`)[^.]*ask|ask[^.]*(no roles|without `--team`|no `--team`)/i, 'asked when no roles are named');
  assert.match(flatTeam, /before (any|the first) (launch|agent)|before anything is launched/i, 'asked before any launch');
  assert.match(flatTeam, /single[- ]select|one choice|pick one/i, 'single select');
  assert.match(flatTeam, /Full team \(Recommended\)/, 'full team is the recommended option');
  const options = ['Full team', 'Build and verify', 'Implement only', 'Spec and build'].map((o) => flatTeam.indexOf(o));
  assert.ok(options.every((i) => i >= 0), 'all four options are listed');
  assert.deepEqual([...options].sort((a, b) => a - b), options, 'full team first, in contract order');
  assert.match(flatTeam, /Spec and build, no audit or verification[^.]*product-owner[^.]*architect[^.]*test-writer[^.]*implementer/i, 'fourth option carries its four roles');
  assert.match(flatTeam, /Other|free[- ]text/i, 'a free-text answer is possible');
  assert.match(flatTeam, /(free[- ]text|Other)[^.]*(refus|check)|(refus|check)[^.]*(free[- ]text|Other)/i, 'the free-text answer is checked by the same refusals');
  assert.match(flatTeam, /(never|not|no longer) asked|(is|are) not asked|does not ask|asks? nothing|only when/i, 'a request with --team is not asked');
  assert.match(flatTeam, /once/i, 'asked once');
  assert.ok(/\*\*Stop:\*\*/.test(team), 'the question is marked **Stop:**');
  const stopAt = team.indexOf('**Stop:**');
  assert.ok(stopAt > team.indexOf('AskUserQuestion'), 'the Stop marker belongs to the question');
});

// 006 T016 FR-011, constitution VIII, contract section 8: the docs say how to choose the team.
const repoText = (...p) => fs.readFileSync(path.join(path.dirname(INSTALL), ...p), 'utf8').replace(/\r\n/g, '\n');
const mdSection = (text, heading) => {
  const level = heading.match(/^#+/)[0].length;
  const start = text.indexOf('\n' + heading + '\n');
  if (start < 0) return '';
  const rest = text.slice(start + heading.length + 2);
  const end = rest.search(new RegExp(`^#{1,${level}} `, 'm'));
  return end < 0 ? rest : rest.slice(0, end);
};
const WORD_NUM = { two: 2, three: 3, four: 4 };

test('006 T016 FR-011: README has a "Choosing the team" section whose table names every role', () => {
  const sec = mdSection(repoText('README.md'), '#### Choosing the team');
  assert.ok(sec, 'README.md has a "#### Choosing the team" subsection');
  const hookSrc = repoText('hooks', 'speckit-team.mjs');
  const roles = hookSrc.match(/const TEAM_ROLES = \[([^\]]*)\]/)[1].split(',').map((s) => s.trim().replace(/['"]/g, '')).filter(Boolean);
  assert.equal(roles.length, 8); // 012 T024 FR-017: load-tester joins the seven
  const rows = sec.split('\n').filter((l) => l.trim().startsWith('|'));
  for (const r of roles) {
    const row = rows.find((l) => l.includes(r));
    assert.ok(row, `the table has a row for ${r}`);
    assert.ok(row.split('|').filter((c) => c.trim()).length >= 3, `${r}'s row names the steps and the guardrails skipped`);
  }
  assert.match(sec, /--team/);
});

test('006 T016 FR-011: README guardrail table names Skill|Agent for the settings.json gate', () => {
  const row = repoText('README.md').split('\n').find((l) => /^\| `gate` \| `settings\.json`/.test(l));
  assert.ok(row, 'the gate row of the settings.json guardrail table');
  assert.ok(row.includes('Skill|Agent'), row);
});

// #107: `--team` is an argument of the slash command, so the help lists it under the slash commands,
// apart from the installer's own flags, and never as `node install.mjs --team`.
test('006 T016 FR-011, #107: node install.mjs --help names /speckit-team --team under the slash commands, not among the flags', () => {
  const lines = spawnSync(process.execPath, [INSTALL, '--help'], { encoding: 'utf8' }).stdout.split('\n');
  const heading = lines.findIndex((l) => /slash commands/i.test(l) && /not installer flags/i.test(l));
  assert.ok(heading >= 0, 'a heading that says these are slash commands, not installer flags');
  const flags = lines.findIndex((l) => /node install\.mjs --uninstall/.test(l));
  assert.ok(flags >= 0 && flags < heading, 'the installer flags come first, the slash commands after them');
  const team = lines.filter((l) => l.includes('--team'));
  assert.ok(team.length >= 1, '--help names --team');
  for (const l of team) assert.match(l, /\/speckit-team/, `every --team line names /speckit-team: ${l}`);
  assert.ok(lines.findIndex((l) => l.includes('--team')) > heading, 'under the heading');
  assert.ok(!lines.some((l) => /node install\.mjs\s+--team/.test(l)), 'never as an installer flag');
  assert.ok(lines.slice(heading).some((l) => /--team noagents/.test(l)), 'the no-agents run is named');
  for (const cmd of ['/speckit-patch', '/speckit-triage']) assert.ok(lines.slice(heading).some((l) => l.includes(cmd)), cmd);
});

// --team noagents: the main session runs Spec Kit's own commands, with no agent and no Team line.
test('noagents: the skill runs Spec Kit itself for a typed --team noagents, launches no agent and keeps the spec and plan stops', () => {
  const skill = teamSkill();
  const team = flat(skillSection(skill, '## Team'));
  assert.match(team, /`--team noagents`/, '## Team names --team noagents');
  assert.match(team, /typ(ed|ing|e it)/i, 'it is chosen by typing it');
  assert.match(team, /`?noagents`? (together )?with (a|any) role|`?noagents`? and (a|any) role/i, 'noagents with a role is refused');
  const na = skillSection(skill, '## No agents');
  const flatNa = flat(na);
  assert.match(flatNa, /no Agent call|launch(es)? no agent|never (call|launch)/i, 'no agent at all');
  assert.match(flatNa, /no `Team:` line/i);
  const order = ['speckit-specify', 'speckit-plan', 'speckit-tasks', 'speckit-implement'].map((s) => na.indexOf(`\`${s}\``));
  assert.ok(order.every((i) => i >= 0), `the four Spec Kit skills are named: ${order}`);
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'in pipeline order');
  assert.ok((na.match(/\*\*Stop:\*\*/g) || []).length >= 2, 'the spec stop and the plan stop');
  assert.match(flatNa, /AskUserQuestion/, 'open questions go to the user');
  assert.match(flatNa, /3 (failed )?(test )?runs?[^.]*in a row|3 times in a row/i, 'the fix loop is capped');
  assert.match(flatNa, /(audit|spec-auditor)[^.]*skipped|skipped[^.]*(audit|spec-auditor)/i, 'the report names the skipped audit');
  assert.match(flatNa, /## 7|step 7/i, 'hand-over as step 7');
  assert.match(flatNa, /denie[sd]|denial/i, 'what to do when the gate still denies speckit-implement');
  assert.ok(skill.indexOf('\n## No agents') > skill.indexOf('\n## Team') && skill.indexOf('\n## No agents') < skill.indexOf('\n## 0b.'),
    '## No agents sits between ## Team and ## 0b.');
});

test('noagents: README "Choosing the team" and the guardrail table describe --team noagents and the typed /speckit-team gate', () => {
  const sec = flat(mdSection(repoText('README.md'), '#### Choosing the team'));
  assert.match(sec, /--team noagents/);
  assert.match(sec, /speckit-specify[^.]*speckit-plan[^.]*speckit-tasks[^.]*speckit-implement/, 'the four Spec Kit commands, in order');
  const row = repoText('README.md').split('\n').find((l) => /^\| `gate` \| `settings\.json`/.test(l));
  assert.match(row, /speckit-team/, 'the settings.json gate row names the typed /speckit-team');
  assert.match(row, /noagents/);
});

test('006 T016 FR-011: docs/INVARIANTS.md names the Team: and Unbuilt: lines as held by test/install.test.mjs', () => {
  const rules = repoText('docs/INVARIANTS.md');
  for (const word of ['Team:', 'Unbuilt:']) {
    const para = rules.split(/\n(?=- )/).find((p) => p.includes(word));
    assert.ok(para, `a Rules bullet names ${word}`);
    assert.ok(flat(para).includes('test/install.test.mjs'), `${word} is held by test/install.test.mjs`);
  }
});

// #427 merged the questions and the spec approval into one stop: three, from the four of 006 D4. #431 asks the team
// question only on --team ?: two.
test('006 T016 D4 contract 8 #431: README says two stops, the spec first, and names --team ? and --yes', () => {
  const readme = repoText('README.md');
  const a = flat(readme).match(/You decide at (\w+) stops/);
  assert.ok(a && WORD_NUM[a[1]] === 2, `"You decide at ... stops": ${a && a[0]}`);
  const b = flat(readme).match(/It stops for you at (\w+) points/);
  assert.ok(b && WORD_NUM[b[1]] === 2, `"It stops for you at ... points": ${b && b[0]}`);
  const after = readme.slice(readme.indexOf('It stops for you at')).split('\n').slice(1);
  const items = [];
  let cur = null;
  for (const l of after) {
    if (/^\d+\. /.test(l)) { cur = l; items.push(l); }
    else if (cur && /^\s+\S/.test(l)) items[items.length - 1] += ' ' + l.trim();
    else if (items.length && !l.trim()) break;
    else if (items.length) break;
  }
  assert.equal(items.length, 2, items.join(' / '));
  assert.match(flat(items[0]), /questions and approve the spec, in one stop/, 'the first is the spec stop, questions included (#427)');
  assert.match(flat(items[1]), /approve the plan and tasks/, 'the second is the plan stop');
  const tail = flat(readme.slice(readme.indexOf('It stops for you at'), readme.indexOf('It stops for you at') + 2500));
  assert.match(tail, /`--team \?` adds a first stop/, 'the team question only on --team ?');
  assert.match(tail, /`--yes` answers both stops/, '--yes answers both');
});

test('006 T016 constitution VIII: README e2e counts equal the tests from the scope-hook case to the end of e2e.test.mjs', () => {
  const e2e = repoText('test', 'e2e.test.mjs');
  const from = e2e.indexOf("test(\"architect's and product-owner's scope hooks deny a Write outside their lanes\"");
  assert.ok(from >= 0, 'the anchor test exists');
  const n = (e2e.slice(from).match(/^test\(/gm) || []).length;
  const sec = flat(mdSection(repoText('README.md'), '### End-to-end tests'));
  assert.ok(sec.includes(`The ${n} tests fire every hook entry`), `README says "The ${n} tests fire every hook entry"`);
  assert.ok(sec.includes(`all ${n} fail`), `README says "all ${n} fail"`);
  assert.ok(sec.includes('Skill|Agent'), 'the sentence names the Skill|Agent gate');
});

// 006 T019 FR-010, US4-1, constitution VIII: the pipeline demo shows the first stop. #431: no team question without --team.
test('006 T019 #431: pipeline.tape goes from the idea straight to the product owner dialog, with no team question', () => {
  const tape = repoText('docs', 'media', 'pipeline.tape');
  const lines = tape.split('\n');
  assert.match(lines[0], /product.owner/i, 'first-line comment names the product owner stop');
  assert.doesNotMatch(lines[0], /team question/i);
  const type = lines.findIndex((l) => /^Type "\/speckit-team /.test(l));
  const wait = lines.findIndex((l) => /^Wait\+Screen@10m \/Submit\|Esc to cancel\//.test(l));
  assert.ok(type >= 0 && wait > type, 'Type line, then the product owner wait');
  assert.doesNotMatch(lines[type], /--team/, 'typed without --team');
  const between = lines.slice(type + 1, wait).join('\n');
  assert.doesNotMatch(between, /Full team/, 'no team dialog to wait for');
  assert.doesNotMatch(between, /^Enter$/m, 'nothing to answer before the product owner dialog');
});

test('006 T019 #431: README "The pipeline" names product-owner\'s questions and the spec as the first of two stops', () => {
  const sec = flat(mdSection(repoText('README.md'), '### The pipeline'));
  assert.ok(!/three stops|four stops/.test(sec), 'no three- or four-stop wording');
  assert.match(sec, /product-owner's questions[^.]*first of the pipeline's two stops/i);
  const alt = sec.match(/!\[([^\]]*)\]\(docs\/media\/pipeline\.gif\)/);
  assert.ok(alt, 'pipeline.gif image');
  assert.doesNotMatch(alt[1], /which team/i, 'alt text names no team question');
});

// 014 T008: speckit-team SKILL.md takes --module, checks each module before any launch, writes a Module: line after
// Project: in every launch prompt and never the block; the in-session modes follow a module only while acting as a role
// it names (D1 A); speckit-patch refuses the flag (C7).
test('014 T008 FR-001 FR-007 FR-011 FR-012: speckit-team skill parses --module, checks before launch, writes the Module: line', () => {
  const skill = teamSkill();
  assert.match(skill.split('\n').find((l) => l.startsWith('argument-hint:')), /\[--module <name>(\[,<name>\.\.\.\])?\]/);
  assert.match(sectionHead(skill, '## Team'), /--module/, 'the leading-flags sentence of ## Team names --module');

  const mod = flat(skillSection(skill, '## Module'));
  assert.match(mod, /check team --module '<names>'/);
  assert.match(mod, /--project/, 'combined with --project in the one check call');
  assert.match(mod, /exit 1[^.]*stop[^.]*nothing launched|stop with nothing launched/i);
  assert.match(mod, /Module <name>|`Module /, "tells the user each block's Module header line");

  const handoffs = flat(skillSection(skill, '## Handoffs'));
  assert.match(handoffs, /`?Module:`? line[^.]*after[^.]*`?Project:`?/i);
  assert.match(handoffs, /never paste[^.]*module|module[^.]*never paste/i);

  for (const h of ['## Skill agents', '## No agents']) {
    assert.match(flat(skillSection(skill, h)), /module[^.]*only while acting as a role it names/i, h);
  }

  const twin = /^Module: ?([A-Za-z0-9][A-Za-z0-9_-]{0,63}(?:, ?[A-Za-z0-9][A-Za-z0-9_-]{0,63})*)[ \t]*$/m;
  const sample = skill.match(/^ *Module: [A-Za-z0-9_, -]+$/m)?.[0]?.trim();
  assert.ok(sample && twin.test(sample), `sample Module line "${sample}" matches the hook's C6 pattern`);

  const patch = fs.readFileSync(path.join(path.dirname(INSTALL), 'skills', 'speckit-patch', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(flat(patch), /--module[^.]*modules apply to \/speckit-team only/);
  const inv = fs.readFileSync(path.join(path.dirname(INSTALL), 'docs', 'INVARIANTS.md'), 'utf8');
  assert.match(inv, /Module:/, 'docs/INVARIANTS.md names the Module: twin');
});
// 007 T010: speckit-team SKILL.md parses --project, validates with the project CLI mode,
// writes the Project: line in every launch prompt when the flag was given, and never pastes the block.
test('007 T010 FR-002 FR-003 FR-005 FR-007 FR-011 FR-015: speckit-team skill parses --project, checks before launch, writes Project: line', () => {
  const skill = teamSkill();
  assert.match(skill.split('\n').find((l) => l.startsWith('argument-hint:')), /\[--project <name>\]/);
  const dir = claudeDir();
  install(dir);
  const installed = fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8');
  assert.match(installed, /node "[^"]+speckit-team\.mjs" project/);

  assert.ok(flat(skill).includes('Project: billing') || flat(skill).includes('Project: <name>'), 'names the Project: line');
  const handoffs = flat(skillSection(skill, '## Handoffs'));
  assert.match(handoffs, /after (the )?`?Team:`? (and `?Unbuilt:`? )?line/i);
  assert.match(handoffs, /every (role|agent)[^.]*fix round/i);
  assert.match(handoffs, /never paste (the )?(block|instructions)|do not paste/i);
  assert.match(handoffs, /Inputs[^.]*Project:|Project:[^.]*exception/i, 'Project: line is the exception to Inputs only');

  const na = flat(skillSection(skill, '## No agents'));
  assert.match(na, /follow (the )?(block|project's instructions)/i);
  assert.match(na, /this request only|later request[^.]*disregard/i);

  const proj = flat(skillSection(skill, '## Project'));
  assert.match(proj, /tell the user in one line|start notice[^.]*project/i);
  assert.match(flat(skillSection(skill, '## 7. Hand over')), /project/i);

  assert.match(proj, /no project|does not exist/i);
  assert.match(proj, /AskUserQuestion/i);
  assert.match(proj, /--init/);
  assert.match(proj, /stop/i);

  assert.match(proj, /twice/i);
  assert.match(proj, /no name|missing name/i);
  assert.match(proj, /before (any|the first) launch|nothing is launched/i);

  assert.match(proj, /pattern|\^[A-Za-z0-9]|letters, digits/i);
  assert.match(proj, /single-quote|'<\w+>'/i);

  assert.match(handoffs, /without (the )?flag|no project[^.]*no `?Project:`? line|only when (the )?flag/i);

  const twin = /^Project: ?([A-Za-z0-9][A-Za-z0-9_-]{0,63})$/m;
  const sample = skill.match(/Project: [A-Za-z0-9_-]+/)?.[0];
  assert.ok(sample && twin.test(sample), `sample Project line "${sample}" matches hook twin pattern`);
});

// 007 T012 FR-002 FR-007 FR-011 FR-015 US3-1 US3-2: speckit-patch parses --project,
// validates before branch creation, injects Project: line in launch, reports active project,
// and speckit-triage keeps --project.
test('007 T012: installed speckit-patch and speckit-triage handle --project <name>', () => {
  const dir = claudeDir();
  install(dir);
  const patchText = fs.readFileSync(path.join(dir, 'skills', 'speckit-patch', 'SKILL.md'), 'utf8');
  assert.match(patchText.split('\n').find((l) => l.startsWith('argument-hint:')), /\[--project <name>\]/);

  const step2 = patchText.slice(patchText.indexOf('## 2.'), patchText.indexOf('## 3.'));
  assert.match(step2, /node "[^"]+speckit-team\.mjs" project/);
  assert.match(step2, /switch -c patch\//);
  assert.ok(step2.indexOf('project') < step2.indexOf('switch -c patch/'), 'project check comes before creating the branch');
  assert.match(step2, /stop/i);

  const step3 = patchText.slice(patchText.indexOf('## 3.'), patchText.indexOf('## 4.'));
  assert.match(step3, /Project:\s*(<name>|[A-Za-z0-9_-]+)/);

  assert.match(patchText, /twice/i);
  assert.match(patchText, /no name|missing name/i);

  assert.match(step2, /tell the user in one line|active project/i);
  const step5 = patchText.slice(patchText.indexOf('## 5.'));
  assert.match(step5, /project/i);

  const triageText = fs.readFileSync(path.join(dir, 'skills', 'speckit-triage', 'SKILL.md'), 'utf8');
  assert.match(triageText, /--project/);
});

test('installed security-reviewer agent has security review instructions and correct frontmatter', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  assert.ok(fs.existsSync(path.join(dir, 'agents', 'security-reviewer.md')), 'agents/security-reviewer.md installed');
  const text = fs.readFileSync(path.join(dir, 'agents', 'security-reviewer.md'), 'utf8');
  assert.match(text, /speckit-agents: managed/);
  assert.match(text, /^name:\s*security-reviewer$/m);
  assert.match(text, /^color:\s*magenta$/m);
  assert.match(text, /disallowedTools:.*Write/);
  assert.match(text, /spec/i, 'mentions spec review');
  assert.match(text, /threat|vulnerabilit|injection|secret/i, 'covers security concepts');
  assert.match(text, /result|diff/i, 'mentions reviewing the result or diff');
});

test('installed speckit-team skill documents opting in security-reviewer via --security or --team, and its spec and result review phases', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const text = fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8');
  assert.match(text.split('\n').find((l) => l.startsWith('argument-hint:')), /--security/);
  const teamSec = flat(skillSection(text, '## Team'));
  assert.match(teamSec, /security-reviewer/);
  assert.match(teamSec, /--security/);
  assert.match(teamSec, /opt-in|opting in/i);
  assert.match(text, /security-reviewer[^.]*spec/i);
  assert.match(text, /security-reviewer[^.]*(result|verify|diff)/i);
  assert.match(text, /route CRITICAL and HIGH findings to product-owner \(or to the user/i);
  assert.match(text, /route CRITICAL and HIGH findings to implementer \(or test-writer, or to the user/i);
});

// Live run 2026-10-16 (`--team implementer,security-reviewer`, a request naming a test file): the main
// session told implementer to write the tests too, the lane check made it delete them, and the run
// stopped before the security review. Without test-writer the brief leaves tests out.
test('installed speckit-team skill keeps tests out of the brief of a team without test-writer', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const round = flat(skillSection(fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8'), '## 4-5. Red and green, one round at a time'));
  assert.match(round, /Without test-writer, nobody writes tests: never ask implementer for a test file/);
  assert.match(round, /hand-over lists the tests the request named as not written/);
});

// A fix for a result-phase finding changes code spec-gatekeeper already approved, so the skill sends it
// back through verification; and, as with the audit, two FAILs in a row go to the user, not a third round.
test('installed speckit-team skill re-verifies a security fix and stops security rounds after two FAILs', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const text = flat(fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8'));
  const spec = /If security-reviewer is in the team: after that approval[^\n]*?phase: spec`.*?On PASS, launch the architect\./.exec(text)?.[0];
  const result = /If security-reviewer is in the team: after spec-gatekeeper.*?proceed to handover\./.exec(text)?.[0];
  assert.ok(spec && result, 'both security-reviewer phases are in the skill');
  for (const phase of [spec, result]) assert.match(phase, /After two FAILs, hand the findings to the user/);
  assert.match(result, /re-run spec-gatekeeper[^.]*before[^.]*security-reviewer/);
});


// #629: the factory's sessions had this rule from #597; a session started any other way changed the spec to pass a check.
test('#629: the skill says a failed check does not reopen the spec, as the factory tells its sessions', async () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const step = flat(skillSection(fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8'), '## 7. Hand over'));
  const rule = /A failed check does not reopen the spec:[^]*?for the user to decide\./.exec(step)?.[0];
  assert.ok(rule, step);
  const { ciHealPrompt } = await import(new URL('../tools/factory.mjs', import.meta.url).href);
  const factory = ciHealPrompt([{ name: 'test', bucket: 'fail' }], 'x').prompt;
  for (const said of [/contradicts `?spec\.md`? \(the request, where there is none\)/, /an answer `?--yes`? took included/, /push nothing/, /name the line and the check that disagree/]) {
    assert.match(rule, said);
    assert.match(factory, said, 'both places say it');
  }
  assert.ok(step.indexOf('watch CI until it is green') < step.indexOf(rule), 'where the skill says to watch CI');
});

// #625, owner decision 2026-12-22: the review reads the spec with the user's answers in it, not the draft.
test('#625: the skill has the spec reviewed for security after the user approved it, and again after a later change', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const step = flat(skillSection(fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8'), '## 1. Spec: product-owner'));
  const stop = step.indexOf('**Stop:** one stop for the questions and the spec');
  const approved = step.indexOf('Only an explicit approval of `spec.md` ends the stop');
  const review = step.indexOf('`phase: spec`');
  assert.ok(stop >= 0 && approved > stop && review > approved, `${stop} ${approved} ${review}`);
  assert.equal(step.indexOf('`phase: spec`', review + 1), -1, 'one launch of it');
  assert.match(step, /repeat the stop on the revision/);
  assert.match(step, /The hook refuses the architect while `spec\.md` differs from the text that passed/);
  // Without product-owner the step has no stop, and the review still comes before the architect.
  assert.match(step, /without it, do only the security review that ends this step/);
  assert.match(step, /\(without product-owner, before the architect\), launch security-reviewer/);
});

// #628, owner decision 2026-12-22: three real sessions were REJECTED for a gate no local run can pass, and each opened
// its pull request over the verdict.
test('#628: a gate only CI can run does not reject, one that was merely not run does, and the hand-over waits for it', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const gate = flat(fs.readFileSync(path.join(dir, 'agents', 'spec-gatekeeper.md'), 'utf8'));
  assert.match(gate, /`not run, CI only`, owner the main session/);
  assert.match(gate, /name the workflow line that shows it/);
  assert.match(gate, /A gate you could run here and did not \(a missing tool, a timeout\) is plain `not run`/);
  assert.match(gate, /any gate failed or did not run \(`not run, CI only` alone does not reject\)/);
  const skill = fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8');
  assert.match(flat(skillSection(skill, '## 7. Hand over')), /`not run, CI only`.*the run is not done until that check is green/);
});


// 009 T001 (FR-009, FR-012, FR-013, SC-007, contract section 2): one role skill per team role, generated
// from agents/<role>.md.
const roleSkillPath = (dir, role) => path.join(dir, 'skills', `speckit-role-${role}`, 'SKILL.md');
const afterFrontmatter = (text) => {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  assert.equal(lines[0], '---');
  const close = lines.indexOf('---', 1);
  assert.ok(close > 0, 'closing frontmatter line');
  return lines.slice(close + 1).join('\n');
};

test('009 T001 FR-013 FR-012 contract 2: install writes speckit-role-<role> for the seven team roles, none for patcher', () => {
  const dir = claudeDir();
  const r = install(dir);
  assert.equal(r.status, 0, r.stderr + r.stdout);
  const hookPath = path.join(dir, 'hooks', 'speckit-team.mjs').split(path.sep).join('/');
  for (const role of TEAM_ORDER) {
    const file = roleSkillPath(dir, role);
    assert.ok(fs.existsSync(file), `skills/speckit-role-${role}/SKILL.md installed`);
    const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    const head = text.slice(0, text.indexOf('\n---', 4));
    assert.match(head, /speckit-agents: managed by install\.mjs/, role);
    assert.match(head, new RegExp(`^name: speckit-role-${role}$`, 'm'), role);
    assert.match(head, /^description: .*\/speckit-team --team skill-agents/m, role);
    assert.match(head, /^user-invocable: false$/m, role);
    assert.ok(head.includes(`node "${hookPath}" scope role`), `${role}: scope role command with the installed hook path`);
    assert.ok(head.includes(`node "${hookPath}" lane role`), `${role}: lane role command with the installed hook path`);
    assert.match(head, /matcher: "Write\|Edit\|MultiEdit\|NotebookEdit\|Bash"/, role);
    assert.match(head, /^\s*PreToolUse:/m, role);
    assert.match(head, /^\s*Stop:/m, role);
    for (const key of ['context', 'agent', 'model', 'allowed-tools']) {
      assert.doesNotMatch(head, new RegExp(`^${key}:`, 'm'), `${role}: no ${key}: key`);
    }
    assert.doesNotMatch(text, /\{\{HOOK\}\}/, role);
    // FR-013: the body after the preamble is the installed agent's body, byte for byte.
    const body = afterFrontmatter(fs.readFileSync(path.join(dir, 'agents', `${role}.md`), 'utf8'));
    const skillBody = afterFrontmatter(text);
    assert.ok(skillBody.endsWith(body), `${role}: the skill ends with agents/${role}.md after its frontmatter`);
    const preamble = skillBody.slice(0, skillBody.length - body.length);
    assert.match(preamble, new RegExp(role), `${role}: the preamble names the role`);
    assert.match(preamble, /skill-agents/, role);
    assert.match(preamble, /\$ARGUMENTS/, role);
    assert.match(preamble, /SubagentHandback/, role);
  }
  assert.ok(!fs.existsSync(path.join(dir, 'skills', 'speckit-role-patcher')), 'no skill for patcher');
});

test('009 T001 FR-009: a rerun logs unchanged for each role skill; --uninstall removes the seven folders', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const again = install(dir);
  assert.equal(again.status, 0, again.stderr + again.stdout);
  for (const role of TEAM_ORDER) {
    assert.match(again.stdout, new RegExp(`unchanged\\s+.*speckit-role-${role}`), role);
  }
  assert.ok(TEAM_ORDER.every((r) => fs.existsSync(roleSkillPath(dir, r))));
  assert.equal(install(dir, '--uninstall').status, 0);
  assert.ok(TEAM_ORDER.every((r) => !fs.existsSync(path.dirname(roleSkillPath(dir, r)))), 'the folders are gone');
  assert.deepEqual(roundTrip(claudeDir()), [], 'a round trip leaves nothing behind');
});

test('009 T001 FR-009: a role skill the user wrote is refused, and --force backs it up', () => {
  const dir = claudeDir();
  const own = roleSkillPath(dir, 'architect');
  const mine = '---\nname: speckit-role-architect\n---\nmine\n';
  fs.mkdirSync(path.dirname(own), { recursive: true });
  fs.writeFileSync(own, mine);
  const r = install(dir);
  assert.notEqual(r.status, 0, 'install refuses');
  assert.equal(fs.readFileSync(own, 'utf8'), mine);
  assert.ok(!fs.existsSync(path.join(dir, 'hooks')), 'nothing installed on refusal');
  const f = install(dir, '--force');
  assert.equal(f.status, 0, f.stderr + f.stdout);
  assert.match(fs.readFileSync(own, 'utf8'), /managed by install\.mjs/);
  const kept = fs.readdirSync(path.dirname(own)).filter((n) => n.includes('.bak-speckit-agents'));
  assert.equal(kept.length, 1, 'the user file is backed up');
  assert.equal(fs.readFileSync(path.join(path.dirname(own), kept[0]), 'utf8'), mine);
});

// #462: an ESCALATE with a saved draft is a three-way choice, never a silent undo that throws patcher's work away.
test('#462: speckit-patch offers to keep patcher\'s draft on ESCALATE, and still never starts /speckit-team', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const report = flat(fs.readFileSync(path.join(dir, 'skills', 'speckit-patch', 'SKILL.md'), 'utf8').split('## 5. Report')[1]);
  assert.match(report, /When the record's `draft` is not `null`, ask with AskUserQuestion, recommended first: keep the draft and restore the tree \(run the undo exactly as given, then `git switch -` back to where the run started, and tell the user to type `\/speckit-team <the change> \(patcher's draft: <draft>\)`\); keep the changes in the working tree and stop; or undo and stop\. Without a `draft`, then the undo\./);
  assert.match(report, /Never start `\/speckit-team`\./);
});

test('#428: --help names /speckit-team --team hybrid', () => {
  const r = spawnSync(process.execPath, [INSTALL, '--help'], { encoding: 'utf8' });
  assert.match(r.stdout, /\/speckit-team --team hybrid <request> +product-owner, architect, test-writer and implementer run as/);
});

test('009 T001: --help names /speckit-team --team skill-agents', () => {
  const r = spawnSync(process.execPath, [INSTALL, '--help'], { encoding: 'utf8' });
  assert.match(r.stdout, /\/speckit-team --team skill-agents/);
});

test('009 T001 Installation Constraints: an agent file without frontmatter fails the install before anything is written', () => {
  const other = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skagents-checkout-')), 'bad checkout');
  for (const p of ['install.mjs', 'agents', 'hooks', 'skills']) {
    fs.cpSync(path.join(path.dirname(INSTALL), p), path.join(other, p), { recursive: true });
  }
  fs.writeFileSync(path.join(other, 'agents', 'architect.md'), 'no frontmatter here\n');
  const dir = claudeDir();
  const r = spawnSync(process.execPath, [path.join(other, 'install.mjs'), '--claude-dir', dir], { encoding: 'utf8' });
  assert.notEqual(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(fs.readdirSync(dir), [], 'the claude dir is still empty');
});

// 009 T005 (contract section 1, plan D2, P3, P5, D8): the installed skill's skill-agents text.
test('009 T005 FR-001 FR-006: argument-hint names skill-agents; ## Team gives the refusals and keeps the question as it was', () => {
  const skill = teamSkill();
  assert.match(skill.split('\n').find((l) => l.startsWith('argument-hint:')), /skill-agents/);
  const team = flat(skillSection(skill, '## Team'));
  assert.match(team, /--team skill-agents/);
  assert.match(team, /skill-agents.{0,200}(no|any) role name/i, 'skill-agents with a role name is refused');
  assert.match(team, /skill-agents.{0,300}noagents|noagents.{0,300}skill-agents/, 'with noagents is refused');
  assert.match(team, /free-text answer of `?skill-agents`?/, 'a free-text answer is not the mode');
  assert.match(team, /typed as `\/speckit-team --team skill-agents <request>`/);
  const question = team.slice(team.indexOf('With no roles named'), team.indexOf('A free-text answer ("Other")'));
  assert.ok(question.includes('Full team (Recommended)'), 'the question is located');
  assert.doesNotMatch(question, /skill-agents/, 'the four options do not mention it');
  assert.match(team, /does not offer it|not one of the question's options/i);
  assert.match(team, /valid names/);
});

test('009 T005 FR-001 FR-002 FR-003 FR-004 FR-007 contract 1, plan P5 D8: ## Skill agents maps launches to one Skill call at a time', () => {
  const skill = teamSkill();
  assert.ok(skill.indexOf('\n## No agents') < skill.indexOf('\n## Skill agents'), '## Skill agents comes after ## No agents');
  const sec = flat(skillSection(skill, '## Skill agents'));
  assert.match(sec, /no Agent call/i);
  assert.match(sec, /Skill call to `?speckit-role-<role>`?/);
  assert.match(sec, /`?args`?/);
  assert.match(sec, /## Handoffs/, 'the role Inputs are the Handoffs bullets');
  assert.match(sec, /Inputs/);
  assert.match(sec, /one line naming the role|in one line.{0,40}role/i, 'one line naming the role before each call');
  assert.match(sec, /one role (Skill call )?(at a time|per response)/i);
  assert.match(sec, /never two in one message|not two in one message/i);
  assert.match(sec, /side by side/i, 'the side-by-side launches become sequential');
  assert.match(sec, /Spec:/, 'the architect revision with product-owner Spec: lines');
  assert.match(sec, /previous role|after the previous/i);
  assert.match(sec, /called again/i, 'a role continued after the user answers is called again (D8)');
  assert.match(sec, /before it writes/i);
  assert.match(sec, /steps 1 to 6/);
  assert.match(sec, /stops? .{0,40}hold/i);
  assert.match(sec, /`--side-by-side` does not apply/, '#431: side by side is a typed flag, which skill-agents ignores');
  assert.match(sec, /--project/);
  // #335: the block is already in the session from ## Project step 2: no project command without a name (it
  // exits 1), and no copy of the block in every role call's args.
  assert.match(sec, /## Project` step 2/);
  assert.doesNotMatch(sec, /node "\{\{HOOK\}\}" project`/, 'no project command without a name');
  assert.match(sec, /never (paste|put) .{0,40}into .{0,40}`args`/i, 'the block is never pasted into args');
  assert.match(sec, /## No agents/, 'the project block is followed as ## No agents step 1');
  // #176: security-reviewer runs only with --security, at both points.
  assert.match(sec, /With `--security`, security-reviewer runs at both points/);
  assert.doesNotMatch(sec.replace(/With `--security`, security-reviewer runs at both points/, ''), /security-reviewer/, 'security-reviewer is named only with --security');
  assert.match(sec, /3 .{0,40}`?RESULT: RED`? in a row/, 'the skill counts RED itself');
  assert.match(sec, /start message/i, 'the hook start message is mentioned as not repeated');
  assert.match(sec, /not repeat|does not repeat|never repeat/i);
});

// #428: the hybrid team's skill text, the half the hook's `gate` does not hold (which roles are Skill calls and
// which are Agent launches, and that a writer is never launched as an agent).
test('#428: argument-hint and ## Team name --team hybrid; ## Hybrid makes the writers Skill calls and the gates foreground agents', () => {
  const skill = teamSkill();
  assert.match(skill.split('\n').find((l) => l.startsWith('argument-hint:')), /\|hybrid\]/);
  const team = flat(skillSection(skill, '## Team'));
  assert.match(team, /typed as `\/speckit-team --team hybrid <request>`/);
  assert.match(team, /free-text answer of `hybrid` is not that choice/);
  assert.match(team, /- `hybrid` with a role name, or followed by `noagents` or `skill-agents`/);
  const question = team.slice(team.indexOf('With no roles named'), team.indexOf('A free-text answer ("Other")'));
  assert.doesNotMatch(question, /hybrid/, 'the question does not offer it');
  assert.ok(skill.indexOf('\n## Skill agents') < skill.indexOf('\n## Hybrid'), '## Hybrid follows ## Skill agents');
  const sec = flat(skillSection(skill, '## Hybrid'));
  assert.match(sec, /product-owner, architect, test-writer and implementer run as `## Skill agents` says/);
  assert.match(sec, /one Skill call to `speckit-role-<role>`, one role per response, and you count its RED/);
  assert.match(sec, /Never launch one of them as an agent: the hook denies it\./);
  assert.match(sec, /spec-auditor, spec-gatekeeper, security-reviewer \(with `--security`\) and load-tester \(with `--load-test`\) are Agent launches in the foreground/);
  assert.match(sec, /with no `Team:` line/);
  assert.match(sec, /`--side-by-side` does not apply/);
  assert.match(sec, /every Agent launch carries the `Project:` line/);
  // The hybrid full runs of 2026-11-23: both launched spec-gatekeeper right after the implementer role's last tool call, with no
  // report; the hook refused once, and in one run the relaunch came with no report either and counted as RESULT: RED.
  assert.match(sec, /A gate's launch prompt starts with the writer role's report's last line \(`RESULT: GREEN`, `RED`\) on a line of its own, as the next Skill call's `args` would: the hook reads the word there and takes the line out, so the gate never sees it\./);
});

// #181 L2 and L3: what T006 and SC-002 promise of the skill text. Every /speckit-team run reads the skill, so
// the mode's text is capped; the team question is the one of 1030987, the last main before feature 009.
// #431: the options are the same; the question is asked only on `--team ?`.
const TEAM_QUESTION_BEFORE_009 = '`--team ?` (the list is the one word `?`) asks instead, once, before any launch, with one AskUserQuestion call, a single-select question. **Stop:** wait for the answer. The options:\n1. Full team (Recommended): all six roles.\n2. Build and verify: test-writer, implementer, spec-gatekeeper.\n3. Implement only: implementer.\n4. Spec and build, no audit or verification: product-owner, architect, test-writer, implementer.\n\n';
test('#181 009 T006 SC-002: the skill-agents text stays under 3,000 characters, the team question is unchanged, and a dirty tree is asked about', () => {
  const source = repoText('skills/speckit-team/SKILL.md').replace(/\r\n/g, '\n');
  const team = skillSection(source, '## Team');
  const added = skillSection(source, '## Skill agents').length + team.split('\n').filter((l) => /skill-agents/.test(l)).join('\n').length;
  assert.ok(added <= 3000, `## Skill agents and the ## Team lines naming skill-agents are ${added} characters`);
  assert.equal(team.slice(team.indexOf('`--team ?` (the list'), team.indexOf('A free-text answer ("Other")')), TEAM_QUESTION_BEFORE_009);
  // Spec edge case: a dirty tree gets the default run's precondition, which ## Skill agents runs as written.
  assert.match(skillSection(source, '## 0. Preconditions'), /`state: working tree clean`\. On any other working tree line, ask before going on\./);
  assert.match(flat(skillSection(source, '## Skill agents')), /Steps 0 to 7 run as written/);
});

// 009 T022 FR-010, Constitution VIII, plan P4: the docs describe `--team skill-agents`.
test('009 T022 FR-010: README has a skill-agents section naming the enforced and not-enforced guardrails and what was verified how', () => {
  const readme = repoText('README.md');
  const m = readme.match(/^(#{2,5}) [^\n]*skill-agents[^\n]*$/m);
  assert.ok(m, 'README.md has a heading that names skill-agents');
  const sec = flat(mdSection(readme, m[0]));
  assert.ok(sec, 'the section has a body');
  assert.match(sec, /--team skill-agents/);
  assert.match(sec, /enforced/i);
  assert.match(sec, /not enforced|not-enforced/i);
  for (const part of [/lane/i, /audit gate/i, /verdict/i, /retry limit/i, /every role sees this conversation|sees (this|the) conversation/i, /tool list/i]) {
    assert.match(sec, part, `the section names ${part}`);
  }
  assert.match(sec, /verified live/i, 'says what was verified live');
  assert.match(sec, /by test|only by test|tests? (only|cover)/i, 'says what was verified by test');
});

test('009 T022 FR-010: README guardrail table has `scope role` and `lane role` rows', () => {
  const lines = repoText('README.md').split('\n');
  for (const mode of ['scope role', 'lane role']) {
    const row = lines.find((l) => l.startsWith('| `' + mode));
    assert.ok(row, `the guardrail table has a row for ${mode}`);
    assert.ok(row.split('|').filter((c) => c.trim()).length >= 3, `${mode} row names where it runs and what it stops`);
  }
});

test('009 T022 FR-010: README "Requirements" Claude Code row names skill frontmatter hooks: and user-invocable', () => {
  const row = repoText('README.md').split('\n').find((l) => /^\| \[Claude Code\]/.test(l));
  assert.ok(row, 'the Claude Code row of Requirements');
  assert.match(row, /skill frontmatter `hooks:`/);
  assert.match(row, /user-invocable/);
});

test('009 T022 FR-010: docs/INVARIANTS.md names the ROLE_LANES twin', () => {
  const rules = repoText('docs/INVARIANTS.md');
  assert.ok(rules, 'docs/INVARIANTS.md exists');
  assert.match(rules, /ROLE_LANES/);
});

// #507: a personal install and a project install both register SETTINGS_GATES, so in that project every settings
// hook ran twice and SubagentStart's block reached each agent twice (every --login full run is such a setup).
// Installing into another directory while the personal config carries the gates says so.
test('#507: an install beside a personal install that has the gates says each settings hook will run twice', () => {
  const personal = fs.mkdtempSync(path.join(os.tmpdir(), 'skpers-'));
  const project = fs.mkdtempSync(path.join(os.tmpdir(), 'skproj-'));
  const env = { ...process.env, CLAUDE_CONFIG_DIR: personal };
  const run = (...args) => spawnSync(process.execPath, [INSTALL, ...args], { encoding: 'utf8', env });
  const quiet = run('--claude-dir', project);
  assert.equal(quiet.status, 0, quiet.stderr);
  assert.doesNotMatch(quiet.stdout, /run twice/, 'no personal install yet');
  assert.equal(run().status, 0, 'the personal install');
  const again = run('--claude-dir', project);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /also registers the team's hooks, so in a project with this install each settings hook runs twice \(#507\)/);
  assert.ok(again.stdout.includes(path.join(personal, 'settings.json')), again.stdout);
  assert.doesNotMatch(run().stdout, /run twice/, 'the personal install itself says nothing');
});

// 009 T028 FR-008 FR-010, plan D10, Constitution VIII: the report's last line travels in the next Skill call's args.
test("009 T028 FR-008 plan D10: the installed ## Skill agents says the Skill call after spec-auditor's or spec-gatekeeper's report starts its args with that report's last line", () => {
  const sec = flat(skillSection(teamSkill(), '## Skill agents'));
  assert.match(sec, /spec-auditor/);
  assert.match(sec, /spec-gatekeeper/);
  assert.match(sec, /starts? its `?args`? with .{0,60}last line/i, 'args starts with the report last line');
});

// #510: the hook reads every role's word from the next Skill call's args (END_WORDS: test-writer's RED, the implementer's
// RESULT:), but the skill named only the two gates', so in a hybrid run the call after the implementer role's stub started
// with the audit's VERDICT: PASS and was refused.
test("#510: the Skill call after any role's report starts its args with that role's own last line", () => {
  const sec = flat(skillSection(teamSkill(), '## Skill agents'));
  assert.match(sec, /after any role's report, the next Skill call starts its `args` with that report's last line/);
  assert.match(sec, /`RESULT: STUB`/, "the implementer role's word is one of them");
  assert.match(sec, /never an earlier role's/, "not the audit's VERDICT after a later role reported");
});

test('009 T028 FR-008 FR-010 plan D10: README skill-agents section says the verdict and word are also read from the args line and the Stop last message', () => {
  const readme = repoText('README.md');
  const m = readme.match(/^(#{2,5}) [^\n]*skill-agents[^\n]*$/m);
  assert.ok(m, 'README.md has a heading that names skill-agents');
  const sec = flat(mdSection(readme, m[0]));
  assert.match(sec, /`?args`? line/i, 'names the args line');
  assert.match(sec, /Stop.{0,80}last (assistant )?message|last (assistant )?message.{0,80}Stop/i, "names the Stop's last message");
  assert.match(sec, /verdict.{0,200}\bword\b.{0,200}\bargs\b|\bargs\b.{0,200}verdict.{0,100}\bword\b/i, 'verdict and word are read from args');
});

test('009 T028 FR-010 plan D10: docs/INVARIANTS.md names the args report line as a skill half and a hook half', () => {
  const rules = flat(repoText('docs/INVARIANTS.md'));
  assert.ok(rules, 'docs/INVARIANTS.md exists');
  assert.match(rules, /`args`.{0,200}(report|last) line|(report|last) line.{0,200}`args`/i, 'the args report line');
  assert.match(rules, /`args`.{0,300}(skill|Skill)[^.]{0,80}hook|(skill|Skill)[^.]{0,80}hook.{0,300}`args`/i, 'a skill half and a hook half');
});

// --- #230: the team that runs is the team the user thinks ---
// On 2026-10-31 (Claude Code 2.1.316) three setups ran something other than the install the user meant,
// and nothing said so: a personal skill shadowing the project's copy, a project install in a folder not
// trusted (its agents' hooks skipped), and an install from an old checkout. The installer now stamps one
// build into every file it writes, and `check`, which both pipeline skills run first, compares them.
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const STAMP = /speckit-agents: managed by install\.mjs \(speckit-agents (\S+), build ([0-9a-f]{12})\)/;
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
// Every file under an install folder that carries the ownership marker, with its stamp.
function stamps(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(md|mjs)$/.test(e.name) && fs.readFileSync(p, 'utf8').includes('speckit-agents: managed by install.mjs')) {
        out.push({ file: p, m: STAMP.exec(fs.readFileSync(p, 'utf8')) });
      }
    }
  };
  for (const sub of ['agents', 'skills', 'hooks']) if (fs.existsSync(path.join(dir, sub))) walk(path.join(dir, sub));
  return out;
}
function specRepo() {
  const repo = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'skcheck-')));
  fs.mkdirSync(path.join(repo, '.specify', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.specify', 'memory', 'constitution.md'), '# Constitution\n');
  initRepo(repo);
  return repo;
}
const fwd = (p) => p.split(path.sep).join('/');
const trust = (cfg, dir, accepted = true) => fs.writeFileSync(path.join(cfg, '.claude.json'),
  JSON.stringify({ projects: { [fwd(dir)]: { hasTrustDialogAccepted: accepted } } }));
// The installed hook's check, as a skill runs it: from Bash in the repo, no stdin, the user's config dir.
const check = (installDir, repo, cfg) => spawnSync(process.execPath, [path.join(installDir, 'hooks', 'speckit-team.mjs'), 'check'], {
  cwd: repo, encoding: 'utf8', input: '', env: { ...process.env, CLAUDE_CONFIG_DIR: cfg },
});
const restamp = (dir, build) => {
  for (const { file } of stamps(dir)) {
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(STAMP, `speckit-agents: managed by install.mjs (speckit-agents ${VERSION}, build ${build})`));
  }
};

test('#230: every file the installer writes carries one build stamp, and a second run changes nothing', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const all = stamps(dir);
  assert.ok(all.length >= 8 + 3 + 7 + 2, `${all.length} stamped files`);
  for (const s of all) assert.ok(s.m, `${s.file} carries the stamp`);
  assert.equal(new Set(all.map((s) => s.m[2])).size, 1, 'one build');
  assert.equal(all[0].m[1], VERSION);
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'hooks', 'speckit-agents.install.json'), 'utf8'));
  assert.equal(manifest.build, all[0].m[2]);
  const before = all.map((s) => fs.readFileSync(s.file, 'utf8'));
  assert.equal(install(dir).status, 0);
  assert.deepEqual(stamps(dir).map((s) => fs.readFileSync(s.file, 'utf8')), before);
});

test('#230: check passes for one install and names it', () => {
  const cfg = claudeDir();
  assert.equal(install(cfg).status, 0);
  const r = check(cfg, specRepo(), cfg);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(r.stdout.startsWith(`speckit-team: check: ok, speckit-agents ${VERSION} build `), r.stdout);
  assert.match(r.stdout, /^speckit-team: check: ok, speckit-agents \S+ build [0-9a-f]{12} in /);
  assert.doesNotMatch(r.stdout, /note:/);
});

test('#230: check stops on a file of another build in the same install', () => {
  const cfg = claudeDir();
  assert.equal(install(cfg).status, 0);
  const f = path.join(cfg, 'agents', 'implementer.md');
  fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(STAMP, `speckit-agents: managed by install.mjs (speckit-agents ${VERSION}, build 000000000000)`));
  const r = check(cfg, specRepo(), cfg);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /implementer\.md/);
  assert.match(r.stdout, /build 000000000000/);
  assert.match(r.stdout, /node install\.mjs/);
});

test('#230: a personal and a project install of different builds stop the check from either side, and of one build only note it', () => {
  const cfg = claudeDir();
  const repo = specRepo();
  const project = path.join(repo, '.claude');
  assert.equal(install(cfg).status, 0);
  assert.equal(install(project).status, 0);
  trust(cfg, repo);
  restamp(project, 'ffffffffffff');
  for (const side of [cfg, project]) {
    const r = check(side, repo, cfg);
    assert.equal(r.status, 1, r.stdout);
    assert.ok(r.stdout.includes(fwd(cfg)), `names the personal install: ${r.stdout}`);
    assert.ok(r.stdout.includes(fwd(project)), `names the project install: ${r.stdout}`);
    assert.match(r.stdout, /personal skill/);
  }
  assert.equal(install(project).status, 0, 'reinstalled from the same checkout');
  const same = check(cfg, repo, cfg);
  assert.equal(same.status, 0, same.stdout);
  assert.match(same.stdout, /^note: .*two installs/m);
});

test('#230: a project install in a folder Claude Code has not trusted stops the check', () => {
  const cfg = claudeDir();
  const repo = specRepo();
  const project = path.join(repo, '.claude');
  assert.equal(install(project).status, 0);
  const none = check(project, repo, cfg);
  assert.equal(none.status, 1, none.stdout);
  assert.match(none.stdout, /not trusted/);
  assert.match(none.stdout, /frontmatter hooks/);
  trust(cfg, repo, false);
  assert.equal(check(project, repo, cfg).status, 1, 'an entry that says no');
  trust(cfg, repo);
  assert.equal(check(project, repo, cfg).status, 0);
  // #237: Claude Code does not inherit trust from a folder above (probed 2026-11-08 on 2.1.293 and
  // 2.1.319: only the repo's own entry let the project agent's frontmatter hook fire).
  trust(cfg, path.dirname(repo));
  const parent = check(project, repo, cfg);
  assert.equal(parent.status, 1, `a folder above it trusted is not trust: ${parent.stdout}`);
  assert.doesNotMatch(parent.stdout, /or a folder above it/);
  fs.writeFileSync(path.join(cfg, '.claude.json'), '{ not json');
  const unread = check(project, repo, cfg);
  assert.equal(unread.status, 0, unread.stdout);
  assert.match(unread.stdout, /^note: .*could not tell whether/m);
});

// In a speckit-agents checkout the install is compared with the checkout: the hook computes the build the
// installer would stamp, so the two build functions are held equal here.
test('#230: in a speckit-agents checkout, check notes an install that is not this checkout', () => {
  const co = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'skcheck-co-')));
  for (const rel of ['install.mjs', 'package.json', 'agents', 'hooks', 'skills/speckit-team', 'skills/speckit-patch', 'skills/speckit-triage']) {
    fs.cpSync(path.join(ROOT, rel), path.join(co, rel), { recursive: true });
  }
  fs.mkdirSync(path.join(co, '.specify', 'memory'), { recursive: true });
  fs.writeFileSync(path.join(co, '.specify', 'memory', 'constitution.md'), '# Constitution\n');
  initRepo(co);
  for (const a of [['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'co']]) spawnSync('git', a, { cwd: co });
  const cfg = claudeDir();
  const i = spawnSync(process.execPath, [path.join(co, 'install.mjs'), '--claude-dir', cfg], { encoding: 'utf8' });
  assert.equal(i.status, 0, i.stderr);
  const same = check(cfg, co, cfg);
  assert.equal(same.status, 0, same.stdout);
  assert.doesNotMatch(same.stdout, /note:/, 'installed from this checkout');
  fs.appendFileSync(path.join(co, 'agents', 'architect.md'), '\nA new rule.\n');
  const behind = check(cfg, co, cfg);
  assert.equal(behind.status, 0, behind.stdout);
  assert.match(behind.stdout, /^note: .*not this checkout's/m);
  assert.match(behind.stdout, /node install\.mjs/);
});

// Step 0 of /speckit-team asks four things of the repo. In 3 of the 5 full runs of 2026-11-08 the main
// session spent a second response on them (51k to 52k tokens each): `check team` answers all in one call.
const checkTeam = (installDir, repo, cfg) => spawnSync(process.execPath, [path.join(installDir, 'hooks', 'speckit-team.mjs'), 'check', 'team'], {
  cwd: repo, encoding: 'utf8', input: '', env: { ...process.env, CLAUDE_CONFIG_DIR: cfg },
});
const commitAll = (repo) => {
  for (const a of [['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'base']]) {
    assert.equal(spawnSync('git', a, { cwd: repo }).status, 0, a.join(' '));
  }
};
test('check team: state lines say the tree is clean, the constitution holds rules, and the branch', () => {
  const cfg = claudeDir();
  const repo = specRepo();
  assert.equal(install(cfg).status, 0);
  commitAll(repo);
  const branch = spawnSync('git', ['branch', '--show-current'], { cwd: repo, encoding: 'utf8' }).stdout.trim();
  const r = checkTeam(cfg, repo, cfg);
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /^speckit-team: check: ok, /m);
  assert.match(r.stdout, /^state: working tree clean$/m);
  assert.match(r.stdout, /^state: constitution holds rules$/m);
  assert.ok(r.stdout.includes(`state: on branch ${branch}\n`), r.stdout);
  const plain = check(cfg, repo, cfg);
  assert.equal(plain.status, 0, plain.stdout);
  assert.doesNotMatch(plain.stdout, /^state:/m, 'the fast track\'s check is unchanged');
});

test('check team: a dirty tree is named with its files, a template or missing constitution sends to step 0b', () => {
  const cfg = claudeDir();
  const repo = specRepo();
  assert.equal(install(cfg).status, 0);
  commitAll(repo);
  const constitution = path.join(repo, '.specify', 'memory', 'constitution.md');
  fs.writeFileSync(path.join(repo, 'notes.txt'), 'x\n');
  fs.writeFileSync(constitution, '# [PROJECT_NAME] Constitution\n\n### [PRINCIPLE_1_NAME]\n');
  const template = checkTeam(cfg, repo, cfg);
  assert.equal(template.status, 0, template.stdout);
  assert.match(template.stdout, /^state: working tree has 2 uncommitted files: \.specify\/memory\/constitution\.md, notes\.txt: ask before going on$/m);
  assert.match(template.stdout, /^state: constitution is still the template: run step 0b$/m);
  fs.rmSync(constitution);
  const missing = checkTeam(cfg, repo, cfg);
  assert.equal(missing.status, 0, missing.stdout);
  assert.match(missing.stdout, /^state: constitution is missing: run step 0b$/m);
  for (let i = 0; i < 12; i += 1) fs.writeFileSync(path.join(repo, `n${String(i).padStart(2, '0')}.txt`), 'x\n');
  const many = checkTeam(cfg, repo, cfg);
  assert.match(many.stdout, /^state: working tree has 14 uncommitted files: (\S+, ){7}\S+ and 6 more: ask before going on$/m, many.stdout);
});

test('check team: a problem still exits 1 and prints no state line', () => {
  const cfg = claudeDir();
  const repo = specRepo();
  const project = path.join(repo, '.claude');
  assert.equal(install(cfg).status, 0);
  assert.equal(install(project).status, 0);
  trust(cfg, repo);
  restamp(project, 'ffffffffffff');
  const r = checkTeam(cfg, repo, cfg);
  assert.equal(r.status, 1, r.stdout);
  assert.doesNotMatch(r.stdout, /^state:/m);
});

// #338: with --project the skill's step 0 and its project block were two Bash calls, two responses that each
// re-read the conversation. `check team --project <name>` answers both in one.
const checkWith = (installDir, repo, cfg, ...args) => spawnSync(process.execPath, [path.join(installDir, 'hooks', 'speckit-team.mjs'), 'check', ...args], {
  cwd: repo, encoding: 'utf8', input: '', env: { ...process.env, CLAUDE_CONFIG_DIR: cfg },
});
test('#338: check team --project prints the state lines and the project block in one call', () => {
  const cfg = claudeDir();
  const repo = specRepo();
  assert.equal(install(cfg).status, 0);
  fs.mkdirSync(path.join(repo, '.specify', 'projects', 'billing'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.specify', 'projects', 'billing', 'instructions.md'), 'Amounts are integer cents.\n');
  commitAll(repo);
  const r = checkWith(cfg, repo, cfg, 'team', '--project', 'billing');
  assert.equal(r.status, 0, r.stdout);
  assert.match(r.stdout, /^speckit-team: check: ok, /m);
  assert.match(r.stdout, /^state: working tree clean$/m);
  assert.match(r.stdout, /^Project billing: 0 knowledge files, instructions 27 bytes\.$/m);
  assert.match(r.stdout, /Amounts are integer cents\./);
  const project = spawnSync(process.execPath, [path.join(cfg, 'hooks', 'speckit-team.mjs'), 'project', 'billing'], { cwd: repo, encoding: 'utf8', input: '' });
  assert.ok(r.stdout.endsWith(project.stdout), 'the block is the project mode\'s, unchanged, at the end');
  // The fast track's check takes it too, without state lines.
  const plain = checkWith(cfg, repo, cfg, '--project', 'billing');
  assert.equal(plain.status, 0, plain.stdout);
  assert.doesNotMatch(plain.stdout, /^state:/m);
  assert.ok(plain.stdout.endsWith(project.stdout), plain.stdout);
});

test('#338: check --project exits 1 on a project it refuses, and on a check problem without the block', () => {
  const cfg = claudeDir();
  const repo = specRepo();
  assert.equal(install(cfg).status, 0);
  commitAll(repo);
  const missing = checkWith(cfg, repo, cfg, 'team', '--project', 'nope');
  assert.equal(missing.status, 1, missing.stdout);
  assert.match(missing.stdout, /no project nope in \.specify\/projects\/; create it with --init\./);
  assert.doesNotMatch(missing.stdout, /^state:/m);
  for (const bad of [['--project'], ['--project', 'a;b'], ['--project', 'x', 'extra']]) {
    const r = checkWith(cfg, repo, cfg, 'team', ...bad);
    assert.equal(r.status, 1, `${bad.join(' ')}: ${r.stdout}`);
    assert.doesNotMatch(r.stdout, /^speckit-team: check: ok/m, bad.join(' '));
  }
  const project = path.join(repo, '.claude');
  assert.equal(install(project).status, 0);
  trust(cfg, repo);
  restamp(project, 'ffffffffffff');
  fs.mkdirSync(path.join(repo, '.specify', 'projects', 'billing'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.specify', 'projects', 'billing', 'instructions.md'), 'Rules.\n');
  const problem = checkWith(cfg, repo, cfg, 'team', '--project', 'billing');
  assert.equal(problem.status, 1, problem.stdout);
  assert.match(problem.stdout, /two installs of the team/);
  assert.doesNotMatch(problem.stdout, /^Project billing/m);
});

test('#338: both skills get the project block from their check call, not a second Bash call', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const team = fs.readFileSync(path.join(dir, 'skills', 'speckit-team', 'SKILL.md'), 'utf8');
  const step0 = flat(skillSection(team, '## 0. Preconditions'));
  assert.match(step0, /check team --project '<name>'/, 'step 0 runs the combined call with --project');
  const proj = flat(skillSection(team, '## Project'));
  assert.doesNotMatch(proj, /run `node "[^"]+" project '<name>'`/, 'no separate project call');
  assert.match(proj, /project '<name>' --init/, 'creating a project is still its own call');
  assert.match(proj, /line that starts `Project <name>:`/, 'the header is not the first line any more');
  const patch = fs.readFileSync(path.join(dir, 'skills', 'speckit-patch', 'SKILL.md'), 'utf8');
  const pre = flat(skillSection(patch, '## 1. Preconditions'));
  assert.match(pre, /check --project '<name>'/);
  assert.doesNotMatch(flat(skillSection(patch, '## 2. Before launching')), /run `node "[^"]+" project '<name>'`/);
});

test('#230: the hook as checked out, not installed, refuses the check', () => {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'hooks', 'speckit-team.mjs'), 'check'], { cwd: specRepo(), encoding: 'utf8', input: '' });
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stdout, /not an installed copy/);
});

test('#230: both pipeline skills run the check first and stop on its exit 1', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const hookPath = fwd(path.join(dir, 'hooks', 'speckit-team.mjs'));
  for (const [skill, heading] of [['speckit-team', '## 0. Preconditions'], ['speckit-patch', '## 1. Preconditions']]) {
    const text = fs.readFileSync(path.join(dir, 'skills', skill, 'SKILL.md'), 'utf8');
    const section = text.slice(text.indexOf(heading));
    const first = section.split('\n').find((l) => l.startsWith('- '));
    assert.ok(first?.includes(`node "${hookPath}" check`), `${skill}: first precondition runs the check: ${first}`);
    assert.match(flat(section.slice(0, 900)), /exit 1.{0,80}stop|stop.{0,80}exit 1/i, skill);
  }
});

// ---- 012 load-tester: the installed role and the skill text ----
// 012 T003 also updates AGENTS, START_MATCHER and the #209/#210 test's maps above (FR-003, FR-017).
test('012 T003 FR-001 FR-003 FR-017 contract 2: the installed load-tester has its tools, colour, hooks and body sections', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const hookPath = path.join(dir, 'hooks', 'speckit-team.mjs').split(path.sep).join('/');
  assert.ok(fs.existsSync(path.join(dir, 'agents', 'load-tester.md')), 'agents/load-tester.md installed');
  const text = fs.readFileSync(path.join(dir, 'agents', 'load-tester.md'), 'utf8').replace(/\r\n/g, '\n');
  const fm = text.slice(0, text.indexOf('\n---', 4));
  assert.match(fm, /speckit-agents: managed by install\.mjs/);
  assert.match(fm, /^name:\s*load-tester$/m);
  assert.match(fm, /^model:\s*sonnet$/m);
  assert.match(fm, /^color:\s*pink$/m);
  assert.match(fm, /^tools:\s*Bash, Edit, Read, Write$/m);
  assert.doesNotMatch(fm, /^disallowedTools:/m);
  assert.match(fm, /^omitClaudeMd: true$/m, 'the project files come from the hook (#268)');
  assert.ok(fm.includes(`node "${hookPath}" gate scope load`), 'the gate and the load lane in one process');
  assert.ok(fm.includes(`node "${hookPath}" lane load`), 'the Stop lane check');
  assert.ok(fm.includes('ends PASS FAIL "NOT MEASURED"'), 'the verdict words');
  assert.match(fm, /matcher: "SubagentHandback"/);
  assert.match(fm, /^\s*Stop:/m);
  assert.ok(fm.indexOf('lane load') < fm.lastIndexOf('ends PASS FAIL'), 'lane before ends at Stop');
  const body = text.slice(text.indexOf('\n---', 4) + 4);
  assert.ok(body.split('\n').length <= 101, 'the body is at most 100 lines');
  for (const h of ['Inputs', 'Lane', 'Process', 'Verdict', 'Report']) assert.match(body, new RegExp(`^## ${h}\\b`, 'm'), `section ${h}`);
});

test('012 T003 FR-006 FR-007 contract 4: the Report section names value, unit, ceiling or control, and the three last lines', () => {
  const body = flat(installedAgent('load-tester'));
  const report = body.slice(body.indexOf('## Report'));
  assert.match(report, /value/i);
  assert.match(report, /unit/i);
  assert.match(report, /ceiling/i);
  assert.match(report, /control/i);
  for (const w of ['PASS', 'FAIL', 'NOT MEASURED']) assert.ok(report.includes(w), w);
  assert.match(report, /Measurements[^]*Not measured[^]*Warnings/, 'the report order');
  assert.match(report, /40 lines/);
});

test('012 T003 FR-001 contract 2: the role skill speckit-role-load-tester is generated, and --help names --load-test and load-tester', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const file = roleSkillPath(dir, 'load-tester');
  assert.ok(fs.existsSync(file), 'skills/speckit-role-load-tester/SKILL.md installed');
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  assert.match(text, /^name: speckit-role-load-tester$/m);
  assert.match(text, /scope role/);
  assert.match(text, /lane role/);
  const help = spawnSync(process.execPath, [INSTALL, '--help'], { encoding: 'utf8' });
  assert.match(help.stdout + help.stderr, /--load-test/);
  assert.match(help.stdout + help.stderr, /load-tester/);
});

test('012 T008 FR-001 FR-002 contract 1: the skill takes --load-test as a leading flag and names load-tester in the Team, Handoffs and Skill agents sections', () => {
  const skill = teamSkill();
  assert.match(skill.split('\n').find((l) => l.startsWith('argument-hint:')), /--load-test/);
  const team = flat(skillSection(skill, '## Team'));
  assert.match(team, /`--team`, `--security`(,| and) `--load-test`|`--load-test`/);
  assert.match(team, /load-tester/);
  assert.match(team, /opt-in|--load-test/i);
  assert.match(team, /(not|never) in the (default|full) team|only when (asked|requested|named)|opt-in/i, 'never in the default team');
  const handoffs = flat(skillSection(skill, '## Handoffs'));
  assert.match(handoffs, /- load-tester:/, 'a Handoffs bullet for its Inputs');
  assert.match(handoffs, /load-tester:[^-]*feature directory/i);
  const sa = flat(skillSection(skill, '## Skill agents'));
  assert.match(sa, /load-tester/);
  assert.match(sa, /--load-test/);
});

test('012 T008 FR-005 FR-006 FR-010 FR-016 US1-1 US1-2 US5-1: step 5b runs after green and before spec-gatekeeper, stops on any verdict but PASS, and commits and stashes as D6 A says', () => {
  const skill = teamSkill();
  const a = skill.indexOf('\n## 4-5.'), b = skill.indexOf('\n## 5b. Load test: load-tester'), c = skill.indexOf('\n## 6.');
  assert.ok(a >= 0 && b > a && c > b, '## 5b. Load test: load-tester sits between ## 4-5. and ## 6.');
  const sec = flat(skillSection(skill, '## 5b. Load test: load-tester'));
  assert.match(sectionHead(skill, '## 5b. Load test: load-tester'), /\b(only|skip|unless|without|when|if)\b[^]*?load-tester/i, 'opens with the condition on load-tester');
  assert.match(sec, /foreground/);
  assert.match(sec, /\*\*Stop:\*\*/, 'a Stop');
  assert.match(sec, /FAIL/);
  assert.match(sec, /NOT MEASURED/);
  assert.match(sec, /last line/i);
  assert.match(sec, /(absent|different|any other)[^.]*last line|last line[^.]*(absent|different|any other)/i, 'an absent or other last line is refused');
  assert.match(sec, /committed? in the message that launches spec-gatekeeper|commit[^.]*launch(es)? spec-gatekeeper/i, 'its files are committed with the next launch');
  assert.match(sec, /accept/i);
  assert.match(sec, /only `?load-test\.md`?|`?load-test\.md`? only/i, 'on accept only the record is committed');
  assert.ok(sec.includes('git stash push --include-untracked'), 'the load tests are stashed');
  assert.match(sec, /specs\/<[^>]*>\/load-test\.md|load-test\.md/);
  const seven = flat(skillSection(skill, '## 7. Hand over'));
  assert.match(seven, /stash/i, 'step 7 names the stash');
  assert.match(seven, /load tests?|files/i);
});

// #422: on an accepted FAIL the skill stashes the load tests. A stash without a pathspec takes every uncommitted
// change, the round's unmerged ticks among them. This runs the skill's own command in a scratch repo with a tick
// in tasks.md and an unrelated untracked file beside the load test: only the load test may go into the stash.
test('#422: the accept path stashes the load tests it names and nothing else', () => {
  const sec = skillSection(teamSkill(), '## 5b. Load test: load-tester');
  const cmd = /`(git stash push [^`]*)`/.exec(sec)?.[1];
  assert.ok(cmd, 'step 5b gives the stash command');
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'speckit-422-'));
  const git = (...a) => spawnSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'core.autocrlf=false', ...a], { cwd: repo, encoding: 'utf8' });
  initRepo(repo);
  fs.writeFileSync(path.join(repo, 'tasks.md'), '- [ ] T001\n');
  git('add', 'tasks.md'); git('commit', '-qm', 'tasks');
  fs.writeFileSync(path.join(repo, 'tasks.md'), '- [X] T001\n');
  fs.mkdirSync(path.join(repo, 'test', 'load'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'test', 'load', 'a.load.test.mjs'), 'load\n');
  fs.writeFileSync(path.join(repo, 'notes.txt'), 'mine\n');
  const args = cmd.replace('<the load test files>', 'test/load/a.load.test.mjs').split(/\s+/).slice(1);
  const r = git(...args);
  assert.equal(r.status, 0, r.stderr);
  const status = git('status', '--short').stdout.split('\n').filter(Boolean).sort();
  assert.deepEqual(status, [' M tasks.md', '?? notes.txt'], 'the tick and the unrelated file stay');
  assert.equal(git('show', '--name-only', '--format=', 'stash@{0}^3').stdout.trim(), 'test/load/a.load.test.mjs', 'the load test is in the stash');
  fs.rmSync(repo, { recursive: true, force: true });
});

// #424: FR-016 has a load test run under the project's ordinary test command. Where that command lists its files
// or needs config (a package.json script, a surefire includes list), a new load test needs an edit outside lane
// load, which the role cannot make: it reports NOT MEASURED with the edit, never PASS on a test nothing runs.
test('#424: load-tester reports NOT MEASURED, naming the edit, when the test command would not run a new load test', () => {
  const lt = installedAgent('load-tester');
  assert.match(lt, /would not pick a new load test up without an edit outside your lane[^]*?end `NOT MEASURED` and name the edit/);
  assert.match(lt, /never `PASS` on a load test the command does not run/);
});

test('012 T008 FR-002 edge cases: an opt-in role not asked for gets no skipped row, and a team with no implementer is still measured', () => {
  const skill = teamSkill();
  const seven = flat(skillSection(skill, '## 7. Hand over'));
  assert.match(seven, /load-tester[^.]*(not asked|opt-in|--load-test)[^.]*(no|not)[^.]*skipped|(no|not)[^.]*skipped[^.]*load-tester/i, 'step 7: no skipped row for load-tester when not asked');
  const sec = flat(skillSection(skill, '## 5b. Load test: load-tester'));
  assert.match(sec, /no implementer|without (an )?implementer|as it stands/i);
  assert.match(sec, /NOT MEASURED[^.]*(listed|reported|report)|report[^.]*NOT MEASURED/i, 'NOT MEASURED goes on but is reported');
});

// ---- 012 load-tester: instrument, budget and workload rules in the installed body ----
test('012 T012 FR-008 FR-009 US2-1 US2-2 US2-3 US2-4 US1-3: the body checks the artifact, the result count, the skips and the switch, and names the no-runner case', () => {
  const body = installedAgent('load-tester');
  const proc = body.slice(body.indexOf('## Process'), body.indexOf('## Verdict'));
  assert.match(proc, /working tree/i, 'the artifact measured is the working tree\'s build');
  assert.match(proc, /(pinned|older|published|other than)[^.]*(release|build|version|artifact)|resolved/i, 'which artifact the harness resolved');
  assert.match(proc, /empty|non-empty/i, 'an empty result set');
  assert.match(proc, /expected count|expected number|fewer than expected|short of/i, 'the expected count');
  assert.match(proc, /exit status|exit code/i, 'whatever the harness exit status');
  assert.match(proc, /skipp?ed[^.]*(not passed|never (a )?pass|listed|Not measured)/i, 'a skip is listed as skipped');
  assert.match(proc, /(engag|took effect)[^.]*(assert|first|fail)|(assert|first)[^.]*(engag)/i, 'a feature switch is asserted engaged first');
  assert.match(proc, /(cache|routing|early exit)/i, 'the switch examples');
  assert.match(proc, /no (way|runner|benchmark)[^.]*NOT MEASURED|NOT MEASURED[^.]*no (way|runner)/i, 'no way to run a benchmark gives NOT MEASURED');
  const verdict = body.slice(body.indexOf('## Verdict'), body.indexOf('## Report'));
  assert.match(verdict, /instrument/i, 'an instrument check failing is FAIL');
  assert.match(verdict, /empty|expected count|short/i, 'an empty or short result set is FAIL');
  assert.match(verdict, /switch|engage/i, 'a switch that did not engage is FAIL');
  assert.match(verdict, /skip/i, 'skips alone give NOT MEASURED');
});

test('012 T016 FR-011 FR-012 FR-013 US3-1 US3-2 US3-3 US3-4 SC-005: the body probes before and after, gates only on deterministic measures, and writes a budget only after its failing first run', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const hookPath = path.join(dir, 'hooks', 'speckit-team.mjs').split(path.sep).join('/');
  const body = flat(fs.readFileSync(path.join(dir, 'agents', 'load-tester.md'), 'utf8'));
  assert.ok(body.includes(`node "${hookPath}" probe`), 'runs the installed hook probe');
  assert.match(body, /probe --since/, 'and probe --since after the measurements');
  assert.ok(body.indexOf('" probe') < body.indexOf('probe --since'), 'probe before probe --since');
  assert.match(body, /noisy/i, 'the noisy warning');
  assert.match(body, /10%/);
  assert.match(body, /20%/);
  assert.match(body, /(allocat|work count|ratio|accuracy)/i, 'deterministic measures');
  assert.match(body, /wall-clock[^.]*(trend|never gat|not gat)|(trend|never gat)[^.]*wall-clock/i, 'wall-clock is a trend');
  assert.match(body, /processor time|cpu time/i);
  assert.match(body, /2\.2x|2\.2 times/i, 'the 2.2x default margin');
  assert.match(body, /(project|constitution)[^.]*tighten|tighten[^.]*(project|constitution)/i, 'a project may tighten it');
  assert.match(body, /(no workload can meet|cannot meet|impossible)[^.]*ceiling|ceiling[^.]*(no workload can meet|cannot meet|impossible)/i, 'first a ceiling nothing can meet');
  assert.match(body, /fail(ing|ed)? first run|first (run )?(is )?(seen )?fail/i, 'the failing first run');
  assert.match(body, /re-?derive/i, 're-derive from a failing run');
  assert.match(body, /never raise|do not raise|not raise the (number|ceiling)/i, 'never raise the number until green');
  assert.match(body, /(highest|max)[^.]*reading/i, 'the margin is over the highest reading');
  assert.match(body, /(row|budget)[^.]*only after[^.]*fail|only after[^.]*fail[^.]*(row|budget)/i, 'a budget row only after the failing first run');
});

test('012 T018 FR-014 US4-1 US4-2 US4-3 US4-4 US4-5: the body sweeps sizes, separates cold from warm, sweeps concurrency, reports error rates and subtracts a host control', () => {
  const body = installedAgent('load-tester');
  const proc = body.slice(body.indexOf('## Process'), body.indexOf('## Verdict'));
  assert.match(proc, /(four|4) sizes|at least (four|4)/i, 'at least four sizes');
  assert.match(proc, /doubl/i, 'each double the last');
  assert.match(proc, /per doubling|each doubling/i, 'growth per doubling');
  assert.match(proc, /cold[^.]*warm|warm[^.]*cold/i, 'cold and warm apart');
  assert.match(proc, /vary|varied|distinct|different inputs/i, 'inputs varied so a cache cannot answer');
  assert.match(proc, /concurren/i, 'a concurrency sweep');
  assert.match(proc, /queue/i, 'flat throughput with rising latency is a queue, not a regression');
  assert.match(proc, /false[- ]positive/i);
  assert.match(proc, /false[- ]negative/i);
  assert.match(proc, /(changes?|flips?) (a )?verdicts?[^.]*FAIL|FAIL[^.]*(changes?|flips?) (a )?verdicts?/i, 'a speed gain that changes verdicts is FAIL');
  assert.match(proc, /(do-nothing|no-op|empty) control/i, 'a do-nothing control');
  assert.match(proc, /host/i);
  assert.match(proc, /subtract/i);
  assert.match(proc, /where the feature has|each where|only where|when the feature/i, 'each dimension only where the feature has it');
});

// ---- 012 load-tester: harness, record and comparison rules in the installed body ----
test('012 T020 FR-016 US5-1 contract 5: the body puts load tests in a path lane `load` accepts, reduced by default, the full sweep behind a named environment variable', () => {
  const body = installedAgent('load-tester');
  const proc = body.slice(body.indexOf('## Process'), body.indexOf('## Verdict'));
  assert.match(proc, /(ordinary|normal|existing) test command/i, 'the reduced version runs under the ordinary test command');
  assert.match(proc, /reduced|small version|smaller/i, 'a reduced version by default');
  assert.match(proc, /full sweep/i, 'the full sweep');
  assert.match(proc, /environment variable|env var/i, 'selected by an environment variable');
  assert.match(proc, /(name|names|document|write)[^.]*(environment variable|env var)|(environment variable|env var)[^.]*(procedure|record|load-test\.md)/i, 'the procedure names the variable');
  assert.match(proc, /(test\/load\/|\.load\.test\.|LoadTest)[^.]*(lane|path|accept)|(lane|path)[^.]*accept/i, 'load tests go where lane load accepts them');
  assert.match(proc, /(fail|red)[^.]*(breach|ceiling)|(breach|ceiling)[^.]*(fail|red)/i, 'the reduced test fails the command on a breach');
  assert.match(proc, /(seen|see|watch|confirm)[^.]*fail(ing)?[^.]*(breach|ceiling|impossible)|(impossible|breach)[^.]*(seen|see)[^.]*fail/i, 'seen failing on a breach before it is kept');
});

test('012 T020 FR-016 US5-2 contract 5: the body leaves specs/<feature>/load-test.md with Procedure, Environment, Budgets and Readings', () => {
  const body = installedAgent('load-tester');
  assert.match(body, /load-test\.md/);
  for (const sec of ['## Procedure', '## Environment', '## Budgets', '## Readings']) assert.ok(body.includes(sec), `the record has ${sec}`);
  assert.match(body, /date[^.]*(OS|processor)|(OS|processor)[^.]*date/i, 'the environment: date, OS, processor');
  assert.match(body, /versions? compared|compared versions?/i, 'the versions compared');
  assert.match(body, /(rewrite|rewritten|overwrit)[^.]*(each|every) run|(each|every) run[^.]*(rewrite|overwrit)/i, 'rewritten on each run');
});

test('012 T020 FR-015 US5-3: the body compares versions in one sitting, alternating order, and calls a difference real only when the ranges do not overlap', () => {
  const body = installedAgent('load-tester');
  assert.match(body, /one sitting/i);
  assert.match(body, /alternat/i, 'alternating order');
  assert.match(body, /ranges? (do(es)? not|don't|never) overlap|non-?overlapping ranges?|only when the ranges/i, 'real only when the ranges do not overlap');
});

test('012 T020 edge cases: capped load lists the tiers left out as skipped, an unexplained move says the cause is unknown, an unreproducible FAIL is unstable with both readings', () => {
  const body = installedAgent('load-tester');
  assert.match(body, /cap(ped)?[^.]*tiers?|tiers?[^.]*cap(ped)?/i, 'a capped run names the tiers the cap left out');
  assert.match(body, /(cause|reason)[^.]*unknown|unknown[^.]*(cause|reason)/i, 'a move with no code change: the cause is unknown');
  assert.match(body, /(do not|never|not) guess/i, 'and it is not guessed');
  assert.match(body, /unstable/i, 'a FAIL that does not reproduce is unstable');
  assert.match(body, /both readings/i, 'with both readings');
});

test('012 T020 FR-016 contract 2: the load-tester body stays within 100 lines and its Process has a harness and record step', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  const raw = fs.readFileSync(path.join(dir, 'agents', 'load-tester.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.ok(raw.split(/^---$/m)[2].trim().split('\n').length <= 100, 'the body (frontmatter excluded) is at most 100 lines');
  const proc = raw.slice(raw.indexOf('## Process'), raw.indexOf('## Verdict'));
  assert.match(proc, /^\d+\. (Harness|Record)/mi, 'a numbered Process step for the harness and record');
});

// 012 T024 FR-017: the README guardrail table describes the load-tester's hook entries (red until T025).
test('012 T024 FR-017: README guardrail table has rows for `gate scope load`, `lane load`, `ends PASS FAIL "NOT MEASURED"` and `probe`', () => {
  const lines = repoText('README.md').split('\n');
  for (const mode of ['gate scope load', 'lane load', 'ends PASS FAIL "NOT MEASURED"', 'probe']) {
    const row = lines.find((l) => l.startsWith('| `' + mode));
    assert.ok(row, `the guardrail table has a row for ${mode}`);
    assert.ok(row.split('|').filter((c) => c.trim()).length >= 3, `${mode} row names where it runs and what it stops`);
  }
});

// #429: --models picks every agent's `model:` line at install, the user's choice kept by later reruns; `fast` also has
// the hook put stub passes and dictated revisions on haiku.
const agentModel = (dir, a) => /^model: (.*)$/m.exec(fs.readFileSync(path.join(dir, 'agents', `${a}.md`), 'utf8'))?.[1];
const SHIPPED_MODELS = { 'product-owner': 'sonnet', architect: 'opus', 'spec-auditor': 'opus', 'test-writer': 'sonnet', implementer: 'sonnet',
  'load-tester': 'sonnet', 'spec-gatekeeper': 'sonnet', 'security-reviewer': 'sonnet', patcher: 'sonnet' };
test('#429: --models sets every agent\'s model line, a plain rerun keeps it, --models default puts the shipped lines back', () => {
  const dir = claudeDir();
  assert.equal(install(dir).status, 0);
  for (const [a, m] of Object.entries(SHIPPED_MODELS)) assert.equal(agentModel(dir, a), m, `shipped: ${a}`);
  assert.equal(JSON.parse(fs.readFileSync(manifestPath(dir), 'utf8')).models, 'default');
  for (const tier of ['sonnet', 'opus']) {
    const r = install(dir, '--models', tier);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    for (const a of Object.keys(SHIPPED_MODELS)) assert.equal(agentModel(dir, a), tier, `${tier}: ${a}`);
    assert.equal(JSON.parse(fs.readFileSync(manifestPath(dir), 'utf8')).models, tier);
    assert.equal(install(dir).status, 0);
    for (const a of Object.keys(SHIPPED_MODELS)) assert.equal(agentModel(dir, a), tier, `${tier} after a plain rerun: ${a}`);
  }
  assert.equal(install(dir, '--models', 'fast').status, 0);
  for (const a of Object.keys(SHIPPED_MODELS)) assert.equal(agentModel(dir, a), 'sonnet', `fast: ${a}`);
  assert.equal(JSON.parse(fs.readFileSync(manifestPath(dir), 'utf8')).models, 'fast');
  assert.equal(install(dir, '--models', 'default').status, 0);
  for (const [a, m] of Object.entries(SHIPPED_MODELS)) assert.equal(agentModel(dir, a), m, `back to shipped: ${a}`);
  // Only the model line changes: every other line of the agent is the source's.
  const src = fs.readFileSync(path.join(path.dirname(INSTALL), 'agents', 'architect.md'), 'utf8').replace(/\r\n/g, '\n').split('\n');
  install(dir, '--models', 'sonnet');
  const out = fs.readFileSync(path.join(dir, 'agents', 'architect.md'), 'utf8').replace(/\r\n/g, '\n').split('\n');
  const differ = out.filter((l, i) => l !== src[i] && !l.includes('speckit-agents: managed by install.mjs') && !src[i]?.includes('{{HOOK}}'));
  assert.deepEqual(differ, ['model: sonnet']);
});

test('#429: an unknown or missing --models value is refused before anything is written', () => {
  for (const args of [['--models', 'haiku'], ['--models'], ['--models', '--dry-run']]) {
    const dir = claudeDir();
    const r = install(dir, ...args);
    assert.equal(r.status, 1, JSON.stringify(args));
    assert.match(r.stderr, /--models takes one of default, sonnet, opus, fast/, JSON.stringify(args));
    assert.deepEqual(fs.readdirSync(dir), [], `${JSON.stringify(args)}: nothing written`);
  }
});

test('#429: --help names --models and its four tiers', () => {
  const r = spawnSync(process.execPath, [INSTALL, '--help'], { encoding: 'utf8' });
  assert.match(r.stdout, /--models default\|sonnet\|opus\|fast/);
});

// #431: fewer mandatory stops. No --team runs the full team unasked and --team ? asks; --yes answers the spec and plan
// stops with every recommendation; side by side is opt-in with --side-by-side and never asked.
test('#431: ## Team runs the full team without --team, asks only on --team ?, and reads --yes and --side-by-side as leading flags', () => {
  const team = flat(skillSection(teamSkill(), '## Team'));
  assert.match(team, /`--team`, `--security`, `--load-test`, `--project`, `--yes` and `--side-by-side` lead the arguments/);
  assert.match(team, /With no roles named \(no `--team`\), the full team runs: ask nothing/);
  assert.match(team, /`--team \?` \(the list is the one word `\?`\) asks instead, once, before any launch, with one AskUserQuestion call/);
  assert.match(team, /- `\?` with a role name: `\?` asks for the team and takes none;/);
  assert.match(team, /`--yes` answers the spec stop and the plan stop in advance with every recommended option/);
  assert.match(team, /step 0b's constitution approval, and every stop a FAIL, a REJECTED or a limit brings, still wait for the user/);
});

test('#431: steps 1 and 2 take the recommendations under --yes, and step 2 never asks about side by side', () => {
  const skill = teamSkill();
  assert.match(flat(skillSection(skill, '## 1. Spec: product-owner')), /With `--yes` \(## Team\), this stop takes every recommended answer and the approval without asking/);
  const plan = flat(skillSection(skill, '## 2. Plan and tasks: architect'));
  assert.match(plan, /With `--yes` \(## Team\), this stop takes every recommended answer and the approval without asking/);
  assert.match(plan, /build them one at a time unless the request has `--side-by-side`; do not ask/);
  assert.doesNotMatch(plan, /ask at the\s+same stop, with AskUserQuestion, whether to build them/);
  assert.match(flat(skillSection(skill, '## 4-5. Red and green, one round at a time')), /Only with `--side-by-side` \(step 2\), the slices/);
  assert.match(flat(skillSection(skill, '## Skill agents')), /`--side-by-side` does not apply/);
  assert.match(flat(skillSection(skill, '## Hybrid')), /Side-by-side slices are not built: `--side-by-side` does not apply\./);
});

// #456: in #417's scored runs a broken committed load test (pinned, swallowed errors, a skip) ended PASS 11 of 14 times,
// once with the instrument failure named in the report; and a growth ceiling set on the build under test passed the
// quadratic dedupe the cases are built on.
test('#456: a broken committed load test decides the verdict, and a growth ceiling comes from the growth the work needs', () => {
  const body = flat(installedAgent('load-tester'));
  const verdict = body.slice(body.indexOf('## Verdict'), body.indexOf('## Report'));
  assert.match(verdict, /An instrument failure in a committed load test \(a pinned or older build, swallowed errors or an empty result, an assertion that cannot fail\) is FAIL for the run, even when you write a working load test beside it\./);
  assert.match(verdict, /A committed load test with a skipped case ends the run NOT MEASURED at best\./);
  const proc = body.slice(body.indexOf('## Process'), body.indexOf('## Verdict'));
  assert.match(proc, /A growth-per-doubling ceiling is the growth the work needs \(one pass over the input: 2x per doubling\) plus 40%, never a reading of the build under test, which would pass the cost you are there to catch\./);
  // #417 load-noisy: 4 of 5 reports reworded the probe's warning ("Noisy host: ..."), and one gated raw cpu growth with no
  // control and flipped to FAIL at a size the spec does not name.
  assert.match(proc, /Measure growth on a work count or on the ratio to a same-run control, never on raw time\./);
  assert.match(proc, /copy its `noisy:` lines under Warnings as they are, each line starting `noisy:`/);
});

// #464: the presets in ## Team, option 2 of the team question with verification, and triage suggesting them.
test('#464: ## Team defines --team build and --team lite, and /speckit-triage suggests them', () => {
  const team = flat(skillSection(teamSkill(), '## Team'));
  assert.match(team, /`--team build` is test-writer, implementer and spec-gatekeeper; `--team lite` is product-owner, test-writer, implementer and spec-gatekeeper\. A preset combines with role names \(`--team build,security`\)/);
  assert.match(team, /2\. Build and verify: test-writer, implementer, spec-gatekeeper\./);
  const tri = fs.readFileSync(path.join(path.dirname(INSTALL), 'skills', 'speckit-triage', 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.match(flat(tri), /suggest `\/speckit-team --team build` for a change that needs no spec questions or plan \(a bug fix or a small addition over the fast track's budget\), `\/speckit-team --team lite` when it needs a spec but one slice/);
});

// #606: the skill and agent text the six findings of a skill-agents run on a Gradle project changed, each pinned so a
// later edit that drops it fails here.
test('#606: skill-agents never launches a role as an agent, a test-first reason goes to the user, a hand-on is no error, and compiled tests stub new files', () => {
  const skill = teamSkill();
  assert.match(flat(skillSection(skill, '## Handoffs')), /With `--team skill-agents` or `--team hybrid`, a role that runs as a skill is a Skill call, never an agent: see those sections\./);
  const sa = flat(skillSection(skill, '## Skill agents'));
  assert.match(sa, /one Skill call to `speckit-role-<role>`, with `args` the role's Inputs from `## Handoffs`; never an agent, which the hook denies\./);
  assert.match(sa, /A Stop the hook sends back with `not an error, the hand-on` is the run going on: take the next step, and tell the user nothing failed\./);
  assert.match(flat(skillSection(skill, '## 6. Verify: spec-gatekeeper')), /A test-first reason \(code committed before its tests\) is history no role can change: hand it to the user\./);
  const rounds = flat(skillSection(skill, '## 4-5. Red and green, one round at a time'));
  assert.match(rounds, /or code the tests must compile against, a new file too where the tests compile as one unit: Java, Kotlin, C#, Go, Rust\)/);
  assert.match(rounds, /round creates being missing \(where the tests compile as one unit, that file is a stub instead\)/);
  const agent = (n) => flat(fs.readFileSync(path.join(path.dirname(INSTALL), 'agents', `${n}.md`), 'utf8'));
  const arch = agent('architect');
  assert.match(arch, /except where the tests compile as one unit \(Java, Kotlin, C#, Go, Rust\): there one missing type stops every test from compiling, so a new file the tests name is a stub too/);
  assert.match(arch, /A task that states a fact about a file that exists \(a fixture stays byte-identical, a file holds only X\) is checked against that file before it is written: grep it\./);
  assert.match(arch, /a test failing on its absence being red, except where the tests compile as one unit\)/);
  assert.match(agent('test-writer'), /Where the tests compile as one unit \(Java, Kotlin, C#, Go, Rust: one missing type fails the whole test build\) it is a missing stub instead; with no stub pass to follow, run your other tests with the test that needs it held aside, then put it back and list it as red\./);
});
