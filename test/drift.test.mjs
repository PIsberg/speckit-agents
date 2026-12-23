// Run: npm test (or node tools/test.mjs test/drift.test.mjs)
// tools/drift.mjs checks every finished feature's test tasks against the tests as they are now: a
// test file a task names that is gone, or a requirement ID the task cites that its test files no
// longer hold. No model: test-writer puts each cited ID in a test's name or a comment, so text is
// enough (the drift report of google/elephant-goldfish-model, docs/designs/drift_report.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import cp, { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { drift } from '../tools/drift.mjs';
import { excusedBy } from '../hooks/speckit-drift.mjs';
import { initRepo, NO_HOOKS } from './hook-helpers.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TOOL = path.join(ROOT, 'tools', 'drift.mjs');

const git = (cwd, ...args) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });

// A repo with one feature: its tasks.md and the files given, relative to the repo. With `removed`, a git
// repo where those files were committed and then deleted, as when a test file is dropped or moved.
function repo(tasks, files = {}, { removed = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skdrift-'));
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  write('specs/001-sum/tasks.md', `# Tasks\n\n## Phase 1\n\n${tasks}`);
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  if (removed.length) {
    initRepo(dir);
    for (const rel of removed) write(rel, 'test("x", () => {});\n');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'tests');
    for (const rel of removed) fs.rmSync(path.join(dir, rel));
  }
  return dir;
}
// Outside a git repo nothing tells a built file from an example, so every missing path is reported.
const SUM_TASKS = '- [X] T001 [US1] Test FR-001 and FR-002 in `test/sum.test.js`: an empty array\n  gives 0 (FR-002).\n'
  + '- [X] T002 [US1] Implement `sum` in `src/math.js` (FR-001)\n';
const SUM_TEST = "test('FR-001 adds the numbers', () => {});\n// FR-002\ntest('an empty array gives 0', () => {});\n";

test('drift: a finished feature whose tests still hold its cited IDs reports nothing', () => {
  const r = drift(repo(SUM_TASKS, { 'test/sum.test.js': SUM_TEST, 'src/math.js': 'export const sum = () => 0;\n' }));
  assert.deepEqual(r.problems, []);
  assert.equal(r.tasks, 1, 'one test task checked; the implementation task names no test file');
  assert.equal(r.features, 1);
});

test('drift: a test file a task names that git tracked and is gone is reported with the feature and task', () => {
  const r = drift(repo(SUM_TASKS, {}, { removed: ['test/sum.test.js'] }));
  assert.equal(r.problems.length, 1, JSON.stringify(r.problems));
  assert.match(r.problems[0], /^specs\/001-sum\/tasks\.md T001: test\/sum\.test\.js is gone$/);
});

// Tasks also name files as test inputs (`fixtures/data.json`) and paths inside a subproject: in a git
// repo a path git never tracked is no file the task built. This repo's own 003 and 005 tasks do both.
test('drift: in a git repo, a path git never tracked is an example, not a file that went missing', () => {
  const tasks = '- [X] T001 Test FR-001 in `test/sum.test.js` with an input like `test/fixtures/x.bin`\n';
  const r = drift(repo(tasks, { 'test/sum.test.js': SUM_TEST }, { removed: ['test/other.test.js'] }));
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.unchecked, [], 'in a full clone the never-tracked path is placed, not left unchecked (#572)');
});

// #342: a `git log --all` per missing path was 90% of a drift(spec) call on this repo (5 calls, ~800 ms of
// ~880 ms for feature 010 on Windows). One call answers for every missing path, with the same outcome.
test('drift (#342): gone, renamed-away and never-tracked paths across tasks are told apart with one git log', () => {
  const tasks = '- [X] T001 Test FR-001 in `test/a.test.js` and `test/gone.test.js`, input `test/fixtures/x.bin`\n'
    + '- [X] T002 Test FR-001 in `test/moved.test.js`, like `test/never.test.js`\n'
    + '- [X] T003 Test FR-001 in `test/b.test.js` with `test/fixtures/y.bin`\n';
  const dir = repo(tasks, { 'test/a.test.js': SUM_TEST, 'test/b.test.js': SUM_TEST }, { removed: ['test/gone.test.js'] });
  fs.writeFileSync(path.join(dir, 'test', 'moved.test.js'), SUM_TEST);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'moved');
  git(dir, 'mv', 'test/moved.test.js', 'test/renamed.test.js');
  git(dir, 'commit', '-qm', 'rename');
  const logs = [];
  const orig = cp.spawnSync;
  cp.spawnSync = (cmd, args, ...rest) => { if (cmd === 'git' && args.includes('log')) logs.push(args.join(' ')); return orig(cmd, args, ...rest); };
  syncBuiltinESMExports();
  let r;
  try { r = drift(dir); } finally { cp.spawnSync = orig; syncBuiltinESMExports(); }
  assert.deepEqual(r.problems.sort(), [
    'specs/001-sum/tasks.md T001: test/gone.test.js is gone',
    'specs/001-sum/tasks.md T002: test/moved.test.js is gone',
  ]);
  assert.equal(logs.length, 1, logs.join('\n'));
});

// #572: in a shallow clone the history before the boundary is missing, so a test file deleted before it looks
// never committed and was skipped as an example: `drift` said "no drift" where a full clone finds the file gone.
// Since nothing there tells a deleted test from an example, the task is reported as unchecked, not passed.
test('drift (#572): a shallow clone reports a missing test path it cannot place as unchecked, not as no drift', () => {
  const dir = repo(SUM_TASKS, {}, { removed: ['test/sum.test.js'] });
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'drop the test');
  fs.writeFileSync(path.join(dir, 'test', 'kept.test.js'), SUM_TEST);
  for (const n of [1, 2]) { fs.writeFileSync(path.join(dir, `f${n}.txt`), String(n)); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', `c${n}`); }
  const full = drift(dir);
  assert.deepEqual(full.problems, ['specs/001-sum/tasks.md T001: test/sum.test.js is gone'], 'the full clone finds it');
  assert.deepEqual(full.unchecked, [], 'a full clone leaves nothing unchecked');
  const shallow = fs.mkdtempSync(path.join(os.tmpdir(), 'skdrift-shallow-'));
  const cl = spawnSync('git', ['clone', '-c', `core.hooksPath=${NO_HOOKS}`, '-q', '--depth', '1', `file://${dir.replace(/\\/g, '/')}`, shallow], { encoding: 'utf8' });
  assert.equal(cl.status, 0, cl.stderr);
  assert.equal(spawnSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: shallow, encoding: 'utf8' }).stdout.trim(), 'true');
  const r = drift(shallow);
  assert.deepEqual(r.problems, []);
  assert.equal(r.unchecked.length, 1, JSON.stringify(r.unchecked));
  assert.match(r.unchecked[0], /^specs\/001-sum\/tasks\.md T001: can't tell whether test\/sum\.test\.js was ever committed: shallow clone/);
  assert.match(r.unchecked[0], /git fetch --unshallow/);
  const cli = spawnSync(process.execPath, [TOOL, shallow], { encoding: 'utf8' });
  assert.equal(cli.status, 1, cli.stdout + cli.stderr);
  assert.match(cli.stdout, /can't tell whether test\/sum\.test\.js/);
  assert.match(cli.stdout, /checked, 1 unchecked$/m);
  assert.doesNotMatch(cli.stdout, /no drift/);
  // A test file the shallow history does hold (in the boundary commit) and that is gone from disk is still drift.
  fs.rmSync(path.join(shallow, 'test', 'kept.test.js'));
  fs.writeFileSync(path.join(shallow, 'specs/001-sum/tasks.md'), '- [X] T001 Test FR-001 in `test/kept.test.js` and `test/sum.test.js`\n');
  const both = drift(shallow);
  assert.deepEqual(both.problems, ['specs/001-sum/tasks.md T001: test/kept.test.js is gone']);
  assert.equal(both.unchecked.length, 1, 'only the path the shallow history cannot place');
  // A task the check does not read, one citing no ID or only IDs a No test: excuses, is not unchecked either.
  fs.writeFileSync(path.join(shallow, 'specs/001-sum/tasks.md'), '- [X] T001 Tests in `test/sum.test.js`\n'
    + '- [X] T002 Test FR-003 (No test: a process rule) in `test/sum.test.js`\n');
  assert.deepEqual(drift(shallow).unchecked, []);
});

test('drift: success criteria (SC-) are not looked for in tests, only requirements (FR-)', () => {
  const tasks = '- [X] T001 Test FR-001 and SC-002 in `test/sum.test.js`\n';
  assert.deepEqual(drift(repo(tasks, { 'test/sum.test.js': SUM_TEST })).problems, []);
});

test('drift: a cited ID that none of the task\'s test files holds any more is reported', () => {
  const r = drift(repo(SUM_TASKS, { 'test/sum.test.js': "test('FR-001 adds the numbers', () => {});\n" }));
  assert.equal(r.problems.length, 1, JSON.stringify(r.problems));
  assert.match(r.problems[0], /^specs\/001-sum\/tasks\.md T001: FR-002 is in none of test\/sum\.test\.js$/);
});

// #212: an ID was matched as text, so another feature's test of the same ID number in the same file hid
// drift. A line that names a feature by its number (`009 T010 FR-008 ...`) now holds the ID for that
// feature only; a line that names none still holds it for any, as before.
test('drift (#212): the same ID of another feature in the same test file does not hide drift', () => {
  const dir = repo('- [X] T001 Test FR-001 in `test/shared.test.js`\n');
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  write('specs/002-avg/tasks.md', '# Tasks\n\n- [X] T004 Test FR-001 and FR-002 in `test/shared.test.js`\n');
  const cases = [
    ["test('001 FR-001 adds the numbers', () => {});\ntest('002 FR-002 averages', () => {});\n", ['specs/002-avg/tasks.md T004: FR-001 is in none of test/shared.test.js for 002-avg (only on lines naming another feature)']],
    ["test('001 FR-001 adds', () => {});\ntest('002 FR-001 FR-002 averages', () => {});\n", []],
    ["test('FR-001 adds', () => {});\n// FR-002\n", []],
    ["test('001 and 002 share FR-001 and FR-002', () => {});\n", []],
    ["// specs/001-sum: FR-001\n// FR-002 in 002-avg\n", ['specs/002-avg/tasks.md T004: FR-001 is in none of test/shared.test.js for 002-avg (only on lines naming another feature)']],
  ];
  for (const [text, problems] of cases) {
    write('test/shared.test.js', text);
    assert.deepEqual(drift(dir).problems, problems, text);
  }
});

test('drift: an unticked task is not built yet, and a test path the repo adds in .specify/test-paths counts', () => {
  const tasks = '- [ ] T001 Test FR-001 in `test/sum.test.js`\n- [x] T002 Test FR-003 in `checks/sum_check.js`\n';
  const missing = drift(repo(tasks, {}));
  assert.deepEqual(missing.problems, [], 'checks/ is no test path by default, and T001 is open');
  const dir = repo(tasks, { '.specify/test-paths': '# extra\n^checks/\n' });
  const r = drift(dir);
  assert.equal(r.problems.length, 1, JSON.stringify(r.problems));
  assert.match(r.problems[0], /T002: checks\/sum_check\.js is gone/);
});

test('drift (#372): a path a ! line of .specify/test-paths takes out is no test file to the check', () => {
  const tasks = '- [x] T001 Tests for FR-001 in `fixtures/sum.test.js`\n';
  assert.equal(drift(repo(tasks, {})).problems.length, 1, 'a test path by default, and gone');
  assert.deepEqual(drift(repo(tasks, { '.specify/test-paths': '!^fixtures/\n' })).problems, [], 'not a test path once taken out');
});

test('drift: the command exits 1 on drift, 0 without, and 2 where there are no features', () => {
  const run = (dir) => spawnSync(process.execPath, [TOOL, dir], { encoding: 'utf8' });
  const clean = run(repo(SUM_TASKS, { 'test/sum.test.js': SUM_TEST }));
  assert.equal(clean.status, 0, clean.stdout + clean.stderr);
  assert.match(clean.stdout, /1 test task in 1 feature checked, no drift/);
  const drifted = run(repo(SUM_TASKS, {}));
  assert.equal(drifted.status, 1, drifted.stdout + drifted.stderr);
  assert.match(drifted.stdout, /T001: test\/sum\.test\.js is gone/);
  assert.match(drifted.stdout, /1 problem/);
  const none = run(fs.mkdtempSync(path.join(os.tmpdir(), 'skdrift-none-')));
  assert.equal(none.status, 2, none.stdout + none.stderr);
  assert.match(none.stderr, /no specs\//);
});

// The check decides what a test file is the way the hook's test lanes do; a pattern added on one side
// only would make it miss tests the hook knows, or check files it does not. Since #228 the check lives in
// hooks/speckit-drift.mjs, which the hook loads at spec-gatekeeper's APPROVED and tools/drift.mjs runs.
test("drift: the check's TEST_PATTERNS are the hook's", () => {
  const patterns = (f) => /const TEST_PATTERNS = \[[\s\S]*?\n\];/.exec(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n'))?.[0];
  const hook = patterns('hooks/speckit-team.mjs');
  assert.ok(hook, 'the hook declares TEST_PATTERNS');
  assert.equal(patterns('hooks/speckit-drift.mjs'), hook);
});

// #228: spec-gatekeeper's APPROVED is checked against the active feature only; another feature's drift
// is not this feature's to fix. A feature directory outside specs/ is checked too, and a feature without
// tasks.md has nothing to drift.
test('drift (#228): one feature checks only that feature, wherever its directory is', () => {
  const dir = repo(SUM_TASKS, { 'test/sum.test.js': SUM_TEST });
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  write('specs/002-avg/tasks.md', '# Tasks\n\n- [X] T004 Test FR-006 in `test/avg.test.js`\n');
  write('test/avg.test.js', "test('averages', () => {});\n");
  assert.equal(drift(dir).problems.length, 1, 'the whole repo has one problem, in 002');
  assert.deepEqual(drift(dir, { feature: 'specs/001-sum' }).problems, []);
  const one = drift(dir, { feature: 'specs/002-avg' });
  assert.deepEqual(one.problems, ['specs/002-avg/tasks.md T004: FR-006 is in none of test/avg.test.js']);
  assert.equal(one.features, 1);
  write('work/003-x/tasks.md', '- [X] T001 Test FR-001 in `test/x.test.js`\n');
  write('test/x.test.js', '// nothing\n');
  assert.deepEqual(drift(dir, { feature: 'work/003-x' }).problems, ['work/003-x/tasks.md T001: FR-001 is in none of test/x.test.js']);
  assert.deepEqual(drift(dir, { feature: 'specs/009-none' }), { features: 0, tasks: 0, problems: [], unchecked: [] });
});

// A docs or measurement task names test files too ("held by `test/install.test.mjs`", "run
// `test/docs.test.mjs`") without promising that they hold its IDs: only a task that says it writes
// tests, before the first file it names, is checked. This repo's 007 T016 is such a docs task.
test('drift: a task that names test files but does not write tests is not checked', () => {
  const tasks = '- [X] T001 Docs in the same change (FR-014): `README.md` gets a section, held by\n  `test/sum.test.js`. Run `npm test` for `test/sum.test.js`.\n'
    + '- [X] T002 [P] [US1] Contract tests for FR-003 in `test/sum.test.js`\n';
  const r = drift(repo(tasks, { 'test/sum.test.js': SUM_TEST }));
  assert.equal(r.tasks, 1, 'T002 is a test task, T001 is not');
  assert.equal(r.problems.length, 1, JSON.stringify(r.problems));
  assert.match(r.problems[0], /T002: FR-003 is in none of test\/sum\.test\.js/);
});

// The check on this repository itself: a test moved to another file without its task updated (#161)
// fails here instead of waiting for someone to run the tool.
test('drift: this repository\'s finished features name the test files that hold their IDs', () => {
  const r = drift(ROOT);
  assert.deepEqual(r.problems, []);
  // #572: in a shallow clone the check cannot place a missing path, so CI's checkout fetches the whole history.
  assert.deepEqual(r.unchecked, [], 'a shallow clone of this repo cannot be checked: git fetch --unshallow');
  assert.ok(r.tasks >= 30, `checked ${r.tasks} test tasks`);
});

// #235: with `spec`, every requirement the feature's spec.md defines must be held by some test file, on a
// line naming the feature by its number (test-writer names tests `001 FR-002 ...`), since FR numbers repeat
// across features. A requirement no test can hold is excused only by a task that cites it with `No test:
// <reason>`: the architect writes it and the user approves it at the tasks stop, not the gatekeeper.
test('drift (#235): with spec, every FR of spec.md needs a test line naming its feature, or a task\'s No test:', () => {
  const SPEC = '# Spec\n\n- **FR-001**: adds.\n- **FR-002**: empty gives 0.\n- **FR-003**: docs in README.\n\nFR-001 again in prose.\n';
  const tasks = '- [X] T001 Test FR-001 and FR-002 in `test/sum.test.js`\n- [X] T002 Implement `sum` (FR-001)\n';
  const files = { 'specs/001-sum/spec.md': SPEC, 'test/sum.test.js': "test('001 FR-001 adds', () => {});\n// 001 FR-002\n" };
  const one = (extra = {}, t = tasks) => drift(repo(t, { ...files, ...extra }), { feature: 'specs/001-sum', spec: true }).problems;
  const p = one();
  assert.equal(p.length, 1, JSON.stringify(p));
  assert.match(p[0], /^specs\/001-sum\/spec\.md FR-003: no test names it with 001/);
  assert.deepEqual(one({}, `${tasks}- [X] T003 Docs for FR-003 in \`README.md\`. No test: prose, read by spec-auditor\n`), [], 'a task\'s No test: excuses it');
  assert.equal(one({}, `${tasks}- [X] T003 Docs in \`README.md\`. No test: prose\n`).length, 1, 'a No test: that cites another ID excuses nothing');
  // A line naming no feature, or another feature, does not hold it: every feature has an FR-003.
  assert.equal(one({ 'test/old.test.js': "test('FR-003 docs', () => {});\n// 002 FR-003\n" }).length, 1, 'FR-003 named without 001, or with 002');
  assert.deepEqual(one({ 'test/more/docs.test.js': '// 001 FR-003\n' }), [], 'any test file of the repo holds it, with the number');
  // Without `spec`, only test tasks' cited IDs are checked, as before.
  assert.deepEqual(drift(repo(tasks, files), { feature: 'specs/001-sum' }).problems, []);
  // A feature without spec.md has nothing to check at spec level.
  assert.deepEqual(drift(repo(tasks, { 'test/sum.test.js': files['test/sum.test.js'] }), { feature: 'specs/001-sum', spec: true }).problems, []);
});

// #371: the spec level read only `**FR-001**` as a requirement, and both levels only three digits. A spec bolding the
// colon too (`**FR-001:**`), a plain list item, a fourth digit or a lettered sub-requirement had no requirement
// to check, and APPROVED was recorded in silence.
test('drift (#371): a requirement bolded with its colon, a plain list item, four digits or a letter suffix is checked too', () => {
  const at = (line, tests) => drift(repo('- [X] T001 implement\n', { 'specs/001-sum/spec.md': `# Spec\n\n${line}\n`, 'test/sum.test.js': tests }),
    { feature: 'specs/001-sum', spec: true });
  for (const line of ['- **FR-001**: adds.', '- **FR-001:** adds.', '- FR-001: adds.', '1. FR-001: adds.', '- **FR-1001**: adds.', '- **FR-001a**: adds.']) {
    const id = /FR-\w+/.exec(line)[0];
    assert.deepEqual(at(line, '// names no requirement\n').problems.map((p) => p.split(':')[0]), [`specs/001-sum/spec.md ${id}`], line);
    assert.deepEqual(at(line, `// 001 ${id}\n`).problems, [], `${line} held by a test line`);
  }
  assert.equal(at('- **FR-001a**: adds.', '// 001 FR-001\n').problems.length, 1, 'FR-001 does not hold FR-001a');
  assert.equal(at('- **FR-001**: adds.', '// 001 FR-001a\n').problems.length, 1, 'nor FR-001a FR-001');
  const tasks = '- [X] T001 Tests for FR-001a and FR-1001 in `test/sum.test.js`\n';
  assert.deepEqual(drift(repo(tasks, { 'test/sum.test.js': '// FR-001a\n' })).problems,
    ['specs/001-sum/tasks.md T001: FR-1001 is in none of test/sum.test.js'], 'the task level cites them too');
});

// #543: every reader of tasks.md takes a task ID as T and digits. A line numbered T002b was read as more text of
// T001, and its "No test:" then excused the last ID of T001, so a requirement with no test passed (seen on feature
// 011: T026b excused FR-025 of T026). Such a line is reported, ticked or not, so it is renumbered before any check
// reads round it.
test('drift (#543): a task numbered with a letter is reported, since every check would read it as part of the task before it', () => {
  const tasks = '- [X] T001 [US1] Tests for FR-001 in `test/sum.test.js`, and the edge of FR-002.\n'
    + '- [ ] T001b [US1] Time the run by hand (SC-004 (No test: timed by hand)).\n'
    + '- [X] T002 [US1] Implement `sum` in `src/math.js`\n';
  const r = drift(repo(tasks, { 'test/sum.test.js': '// FR-001\n' }));
  assert.ok(r.problems.some((p) => /^specs\/001-sum\/tasks\.md T001b: a task ID is T and digits/.test(p)), JSON.stringify(r.problems));
  // Renumbered, the excuse is T003's own and FR-002 is owed its test again.
  const fixed = drift(repo(tasks.replace('T001b', 'T003'), { 'test/sum.test.js': '// FR-001\n' }));
  assert.deepEqual(fixed.problems, ['specs/001-sum/tasks.md T001: FR-002 is in none of test/sum.test.js']);
  // An ID in the text of a task, or a requirement with a letter, is no task line.
  const plain = '- [X] T001 [US1] Tests for FR-001a in `test/sum.test.js` (see T001b in the old plan)\n';
  assert.deepEqual(drift(repo(plain, { 'test/sum.test.js': '// FR-001a\n' })).problems, []);
});

test('drift (#371): a spec that names FR IDs but defines none the check reads says so instead of passing', () => {
  const at = (spec) => drift(repo('- [X] T001 implement\n', { 'specs/001-sum/spec.md': spec, 'test/sum.test.js': '// none\n' }),
    { feature: 'specs/001-sum', spec: true });
  const r = at('# Spec\n\n| ID | Requirement |\n|---|---|\n| FR-001 | adds |\n| FR-002 | empty gives 0 |\n');
  assert.deepEqual(r.problems, []);
  assert.equal(r.unchecked.length, 1);
  assert.match(r.unchecked[0], /^specs\/001-sum\/spec\.md names FR-001, FR-002 but defines none/);
  assert.deepEqual(at('# Spec\n\nNo requirements yet.\n').unchecked, [], 'a spec with no FR ID has nothing to say');
  assert.deepEqual(at('- **FR-001**: adds.\n').unchecked, [], 'nor one whose requirements were read');
});

// In the full run of 2026-11-08 the architect excused a process rule inside a test task: "Tests in
// `test/math.test.js` for ... FR-001, FR-002, SC-002, FR-007 (No test: FR-007 is a process rule ...)".
// The task check still asked for FR-007 in the test file, refusing APPROVED twice, and the spec check
// excused FR-001 and FR-002 with it. A No test: excuses the ID it follows and those its reason names,
// at both levels, and no other ID of the task.
test('drift (#235): a No test: excuses the ID it follows and those its reason names, not the task\'s others', () => {
  const SPEC = '- **FR-001**: adds.\n- **FR-002**: empty gives 0.\n- **FR-003**: test first.\n- **FR-004**: JSDoc.\n';
  const run = (tasks, tests) => drift(repo(tasks, { 'specs/001-sum/spec.md': SPEC, 'test/sum.test.js': tests }),
    { feature: 'specs/001-sum', spec: true }).problems;
  const T1 = '- [X] T001 Tests in `test/sum.test.js` for FR-001, FR-002, FR-003 (No test: a process rule, seen in git history)\n';
  const T2 = '- [X] T002 Implement `sum` (FR-001; No test: JSDoc is documentation, FR-004)\n';
  assert.deepEqual(run(T1 + T2, '// 001 FR-001\n// 001 FR-002\n'), [], 'FR-003 needs no test line, in its task or the spec');
  const p = run(T1 + T2, '// 001 FR-001\n');
  assert.equal(p.length, 2, JSON.stringify(p));
  assert.ok(p.every((x) => /FR-002/.test(x)), 'FR-002, cited before the excuse, is still owed at both levels');
  assert.equal(run(T1, '// 001 FR-001\n// 001 FR-002\n').length, 1, 'FR-004 is excused only by T002');
  assert.deepEqual([...excusedBy('make it name `src/text.js` too (FR-009). No test: documentation.')], ['FR-009']);
  assert.deepEqual([...excusedBy('Tests for FR-001 and FR-002 (No test: FR-002 is a process rule)')], ['FR-002']);
});

// In the full run of 2026-11-11 the test tasks cited a process rule (FR-006, tests first) and the excuse
// went on the implementation task, where the main session had it dictated. The spec check took the
// excuse, the task check did not: it refused spec-gatekeeper's APPROVED until each test file carried a
// comment naming FR-006, which holds nothing (#299). An ID any task of the feature excuses is owed by no
// test task of that feature; another feature's excuse, or none, changes nothing.
test('drift (#299): an ID another task of the feature excuses is not asked of the test task that cites it', () => {
  const SPEC = '- **FR-001**: adds.\n- **FR-006**: tests are written first.\n';
  const T1 = '- [X] T001 Tests in `test/sum.test.js` for FR-001, FR-006\n';
  const T2 = '- [X] T002 Implement `sum` (FR-001). FR-006 (No test: a process rule, shown by the git history).\n';
  const BARE = '- [X] T002 Implement `sum` (FR-001)\n';
  const run = (tasks, tests, more = {}) => drift(repo(tasks, { 'specs/001-sum/spec.md': SPEC, 'test/sum.test.js': tests, ...more }),
    { feature: 'specs/001-sum', spec: true }).problems;
  assert.deepEqual(run(T1 + T2, '// 001 FR-001\n'), [], 'excused on T002, so T001 owes no line for it');
  const none = run(T1 + BARE, '// 001 FR-001\n');
  assert.equal(none.length, 2, JSON.stringify(none));
  assert.ok(none.every((x) => /FR-006/.test(x)), 'with no excuse it is owed at both levels');
  const p = run(T1 + T2, '// nothing\n');
  assert.equal(p.length, 2, JSON.stringify(p));
  assert.ok(p.every((x) => /FR-001/.test(x)), 'FR-001, cited by both tasks and excused by neither, is still owed');
  const other = run(T1 + BARE, '// 001 FR-001\n', { 'specs/002-text/tasks.md': '- [X] T001 Docs. FR-006 (No test: prose)\n' });
  assert.equal(other.length, 2, 'an excuse in another feature\'s tasks.md excuses nothing here');
  assert.deepEqual(run(T1 + T2.replace('[X]', '[ ]'), '// 001 FR-001\n'), [], 'the excuse counts ticked or not, as at spec level');
});

test('drift (#235): a test file git ignores, or one under node_modules, holds nothing', () => {
  const dir = repo('- [X] T001 Test FR-001 in `test/sum.test.js`\n', {
    'specs/001-sum/spec.md': '- **FR-001**: adds.\n- **FR-002**: empty.\n',
    'test/sum.test.js': '// 001 FR-001\n', 'node_modules/x/test/a.test.js': '// 001 FR-002\n',
  });
  assert.deepEqual(drift(dir, { feature: 'specs/001-sum', spec: true }).problems, ['specs/001-sum/spec.md FR-002: no test names it with 001 (put "001 FR-002" in a test\'s name or a comment, or give a task that cites it "No test: <reason>")']);
});

// #465: requirements spec.md defines that no test task cites (one that writes tests and names a test file) and no task
// excuses, found from spec.md and tasks.md alone, before any test exists: the architect's Stop checks them.
test('#465: planned() names a spec requirement no test task cites and none excuses', async () => {
  const { planned } = await import('../hooks/speckit-drift.mjs');
  const dir = repo('- [ ] T001 [US1] Tests for FR-001 in `test/sum.test.js`\n- [ ] T002 Implement sum in `src/math.js` (FR-001, FR-002)\n'
    + '- [ ] T003 Docs for FR-004 in `README.md`. No test: prose\n- [ ] T004 Implement FR-005 in `src/b.js`\n',
  { 'specs/001-sum/spec.md': '- **FR-001**: sums.\n- **FR-002**: empty gives 0.\n- **FR-004**: documented.\n- **FR-005**: fast.\n' });
  assert.deepEqual(planned(dir, 'specs/001-sum'), ['FR-002', 'FR-005']);
  const ok = repo('- [ ] T001 Tests for FR-001 in `test/sum.test.js`\n', { 'specs/001-sum/spec.md': '- **FR-001**: sums.\n' });
  assert.deepEqual(planned(ok, 'specs/001-sum'), []);
  assert.deepEqual(planned(repo('- [ ] T001 x\n'), 'specs/001-sum'), [], 'no spec.md: nothing');
  const noTasks = fs.mkdtempSync(path.join(os.tmpdir(), 'skdrift-'));
  fs.mkdirSync(path.join(noTasks, 'specs/001-sum'), { recursive: true });
  fs.writeFileSync(path.join(noTasks, 'specs/001-sum/spec.md'), '- **FR-001**: x\n');
  assert.deepEqual(planned(noTasks, 'specs/001-sum'), [], 'no tasks.md yet: nothing');
});

// #486: Test-First commit causality in git history at spec-gatekeeper's APPROVED. When the feature's commits (here
// after the root, which holds the spec; #580) modify production files, a test-only commit must precede the first non-stub production commit.
test('#486: drift with testFirst checks that a test-only commit precedes the first production commit', () => {
  const mk = (commits) => {
    const dir = repo(SUM_TASKS, { 'specs/001-sum/spec.md': '- **FR-001**: sums.\n- **FR-002**: empty.\n', 'src/math.js': 'export const add = (a, b) => a + b;\n' });
    initRepo(dir, '-b', 'main');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'base');
    git(dir, 'checkout', '-q', '-b', '001-sum');
    for (const [msg, files] of commits) {
      for (const [rel, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
        fs.writeFileSync(path.join(dir, rel), text);
      }
      git(dir, 'add', '-A');
      git(dir, 'commit', '-qm', msg);
    }
    return dir;
  };
  const TEST_BODY = "test('001 FR-001 adds', () => {});\n// 001 FR-002\n";
  const STUB_BODY = "export const sum = () => { throw new Error('not implemented'); };\n";
  const PROD_BODY = 'export const sum = (n) => n.reduce((a, b) => a + b, 0);\n';

  const ok = mk([['test: failing tests', { 'test/sum.test.js': TEST_BODY }], ['feat: sum', { 'src/math.js': PROD_BODY }]]);
  assert.deepEqual(drift(ok, { feature: 'specs/001-sum', spec: true, testFirst: true }).problems, [], 'test commit before production commit');

  const withStub = mk([['stub: T002', { 'src/math.js': STUB_BODY }], ['test: failing tests', { 'test/sum.test.js': TEST_BODY }], ['feat: sum', { 'src/math.js': PROD_BODY }]]);
  assert.deepEqual(drift(withStub, { feature: 'specs/001-sum', spec: true, testFirst: true }).problems, [], 'stub commit before test commit is allowed');

  // A subject may hold any text, the @@ of a diff hunk too: the commit keeps its files.
  const marks = mk([['feat: read @@ hunks', { 'src/math.js': PROD_BODY }], ['test: after code', { 'test/sum.test.js': TEST_BODY }]]);
  assert.match(drift(marks, { feature: 'specs/001-sum', spec: true, testFirst: true }).problems.join(), /before the first test commit.*"feat: read @@ hunks" \(src\/math\.js\)/);

  // #636: a commit of another assistant's project folder is no production code.
  const tooling = mk([['chore: the team', { '.codex/hooks/x.mjs': 'export const x = 1;\n', '.agents/hooks.json': '{}\n' }], ['test: failing tests', { 'test/sum.test.js': TEST_BODY }], ['feat: sum', { 'src/math.js': PROD_BODY }]]);
  assert.deepEqual(drift(tooling, { feature: 'specs/001-sum', spec: true, testFirst: true }).problems, [], 'an assistant\'s folder first');

  const codeFirst = mk([['feat: sum', { 'src/math.js': PROD_BODY }], ['test: after code', { 'test/sum.test.js': TEST_BODY }]]);
  const p1 = drift(codeFirst, { feature: 'specs/001-sum', spec: true, testFirst: true }).problems;
  assert.equal(p1.length, 1, JSON.stringify(p1));
  assert.match(p1[0], /Test-first|committed before/i);

  const bundled = mk([['feat and test together', { 'test/sum.test.js': TEST_BODY, 'src/math.js': PROD_BODY }]]);
  const p2 = drift(bundled, { feature: 'specs/001-sum', spec: true, testFirst: true }).problems;
  assert.equal(p2.length, 1, JSON.stringify(p2));
  assert.match(p2[0], /Test-first|committed before|apart from/i);
});

// #496: tools/drift.mjs CLI accepts --spec and --feature <dir>, reports r.unchecked, and full-run.yml passes --allow-scripts=@anthropic-ai/claude-code.
// #580: the test-first check read the whole history and dropped only the root commit, so a repo with code committed
// before the team (every real one) got a finding for a feature built test-first, and the gatekeeper's APPROVED was
// refused. It reads the feature's own commits now: those after the commit that added its spec.md.
test('drift (#580): the test-first check reads only the feature\'s commits, from the one that added its spec.md', () => {
  const opts = { feature: 'specs/001-sum', spec: true, testFirst: true };
  const TEST_BODY = "test('001 FR-001 adds', () => {});\n// 001 FR-002\n";
  const PROD_BODY = 'export const sum = (n) => n.reduce((a, b) => a + b, 0);\n';
  const mk = (feature) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skdrift-hist-'));
    const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
    const commit = (m, files) => { for (const [rel, text] of Object.entries(files)) put(rel, text); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', m); };
    initRepo(dir, '-b', 'main');
    commit('root', { 'README.md': '# app\n' });
    commit('old code, no tests', { 'src/old.js': 'export const old = 1;\n' });
    commit('old code and its test together', { 'src/old.js': 'export const old = 2;\n', 'test/old.test.js': '// old\n' });
    commit('spec: 001', { 'specs/001-sum/spec.md': '- **FR-001**: sums.\n- **FR-002**: empty.\n', 'specs/001-sum/tasks.md': `# Tasks\n\n${SUM_TASKS}` });
    for (const [m, files] of feature) commit(m, files);
    return dir;
  };
  const testFirst = drift(mk([['test: failing', { 'test/sum.test.js': TEST_BODY }], ['feat: sum', { 'src/math.js': PROD_BODY }]]), opts);
  assert.deepEqual([testFirst.problems, testFirst.unchecked], [[], []], 'built test-first after older code-first history');
  const codeFirst = drift(mk([['feat: sum', { 'src/math.js': PROD_BODY }], ['test: after', { 'test/sum.test.js': TEST_BODY }]]), opts);
  assert.equal(codeFirst.problems.length, 1, JSON.stringify(codeFirst.problems));
  assert.match(codeFirst.problems[0], /^specs\/001-sum: Test-first check: production code was committed before the first test commit/);
  // The spec's own commit is the feature's: tests committed with it count, and code committed with it is a finding.
  const SPEC = { 'specs/001-sum/spec.md': '- **FR-001**: sums.\n- **FR-002**: empty.\n', 'specs/001-sum/tasks.md': `# Tasks\n\n${SUM_TASKS}` };
  const mkFrom = (feature) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skdrift-hist-'));
    const commit = (m, files) => {
      for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); }
      git(dir, 'add', '-A'); git(dir, 'commit', '-qm', m);
    };
    const rm = (rel) => { git(dir, 'rm', '-rq', rel); git(dir, 'commit', '-qm', `rm ${rel}`); };
    const mv = (a, b) => { git(dir, 'mv', a, b); git(dir, 'commit', '-qm', `mv ${a}`); };
    initRepo(dir, '-b', 'main');
    commit('root', { 'README.md': '# app\n' });
    commit('old code, no tests', { 'src/old.js': 'export const old = 1;\n' });
    for (const step of feature) step({ commit, rm, mv });
    return dir;
  };
  const withSpec = drift(mkFrom([({ commit }) => commit('spec and failing tests', { ...SPEC, 'test/sum.test.js': TEST_BODY }), ({ commit }) => commit('feat', { 'src/math.js': PROD_BODY })]), opts);
  assert.deepEqual([withSpec.problems, withSpec.unchecked], [[], []], 'tests committed with the spec count');
  const codeWithSpec = drift(mkFrom([({ commit }) => commit('spec and code', { ...SPEC, 'src/math.js': PROD_BODY }), ({ commit }) => commit('tests', { 'test/sum.test.js': TEST_BODY })]), opts);
  assert.equal(codeWithSpec.problems.length, 1, 'code committed with the spec, tests later, is a finding');
  // A spec deleted and added again: the feature starts at the oldest add, so its first tests still count.
  const readded = drift(mkFrom([
    ({ commit }) => commit('spec', SPEC), ({ commit }) => commit('tests', { 'test/sum.test.js': TEST_BODY }),
    ({ rm }) => rm('specs/001-sum/spec.md'), ({ commit }) => commit('spec again', { 'specs/001-sum/spec.md': SPEC['specs/001-sum/spec.md'] }),
    ({ commit }) => commit('feat', { 'src/math.js': PROD_BODY })]), opts);
  assert.deepEqual([readded.problems, readded.unchecked], [[], []], 'the oldest add starts the feature');
  // A feature folder renamed between its tests and its code: --follow finds where the spec was first added.
  const renamed = drift(mkFrom([
    ({ commit }) => commit('spec', { 'specs/009-sum/spec.md': SPEC['specs/001-sum/spec.md'], 'specs/009-sum/tasks.md': SPEC['specs/001-sum/tasks.md'] }),
    ({ commit }) => commit('tests', { 'test/sum.test.js': TEST_BODY }), ({ mv }) => mv('specs/009-sum', 'specs/001-sum'),
    ({ commit }) => commit('feat', { 'src/math.js': PROD_BODY })]), opts);
  assert.deepEqual([renamed.problems, renamed.unchecked], [[], []], 'the rename is followed');
  // No commit adds the feature's spec.md: nothing says where the feature starts, so the check says it did not run.
  const dir = repo(SUM_TASKS, { 'specs/001-sum/spec.md': '- **FR-001**: sums.\n- **FR-002**: empty.\n', 'test/sum.test.js': TEST_BODY });
  initRepo(dir, '-b', 'main');
  fs.writeFileSync(path.join(dir, 'README.md'), '# app\n');
  git(dir, 'add', 'README.md');
  git(dir, 'commit', '-qm', 'root');
  const loose = drift(dir, opts);
  assert.deepEqual(loose.problems, []);
  assert.deepEqual(loose.unchecked, ["specs/001-sum: Test-first check: can't tell: no commit adds specs/001-sum/spec.md, so nothing says where the feature starts; commit the spec to check it"]);
});

// #578: the test-first check once dropped the first commit it saw as the base. In a shallow clone that is the boundary,
// so the answer followed the depth: a false finding at depth 2, a pass that read nothing at depth 1. Where the history
// it reads stops at the clone's boundary, the check reports itself unchecked.
test('drift (#578): in a shallow clone the test-first check is unchecked, neither a finding nor a pass', () => {
  const dir = repo(SUM_TASKS, { 'specs/001-sum/spec.md': '- **FR-001**: sums.\n', 'src/math.js': 'export const add = (a, b) => a + b;\n' });
  initRepo(dir, '-b', 'main');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'base');
  fs.mkdirSync(path.join(dir, 'test'));
  fs.writeFileSync(path.join(dir, 'test', 'sum.test.js'), "test('001 FR-001 adds', () => {});\n// 001 FR-002\n");
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'test: failing tests');
  fs.writeFileSync(path.join(dir, 'src', 'math.js'), 'export const sum = (n) => n.reduce((a, b) => a + b, 0);\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'feat: sum');
  const opts = { feature: 'specs/001-sum', spec: true, testFirst: true };
  const full = drift(dir, opts);
  assert.deepEqual([full.problems, full.unchecked], [[], []], 'the full clone passes: the tests came first');
  for (const depth of ['1', '2']) {
    const shallow = fs.mkdtempSync(path.join(os.tmpdir(), `skdrift-tf${depth}-`));
    const cl = spawnSync('git', ['clone', '-c', `core.hooksPath=${NO_HOOKS}`, '-q', '--depth', depth, `file://${dir.replace(/\\/g, '/')}`, shallow], { encoding: 'utf8' });
    assert.equal(cl.status, 0, cl.stderr);
    const r = drift(shallow, opts);
    assert.deepEqual(r.problems, [], `depth ${depth}: no test-first finding`);
    assert.equal(r.unchecked.length, 1, `depth ${depth}: ${JSON.stringify(r.unchecked)}`);
    assert.match(r.unchecked[0], /^specs\/001-sum: Test-first check: can't tell: the history it reads stops at a shallow clone's boundary; run git fetch --unshallow to check it$/);
  }
  // A full clone made shallow by a shallow fetch of another branch still holds HEAD's whole history: it is checked.
  git(dir, 'checkout', '-q', '-b', 'other');
  fs.writeFileSync(path.join(dir, 'other.txt'), 'x\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'other');
  git(dir, 'checkout', '-q', 'main');
  const mixed = fs.mkdtempSync(path.join(os.tmpdir(), 'skdrift-tfmix-'));
  assert.equal(spawnSync('git', ['clone', '-c', `core.hooksPath=${NO_HOOKS}`, '-q', '--single-branch', '-b', 'main', `file://${dir.replace(/\\/g, '/')}`, mixed], { encoding: 'utf8' }).status, 0);
  assert.equal(spawnSync('git', ['fetch', '-q', '--depth', '1', 'origin', 'other'], { cwd: mixed, encoding: 'utf8' }).status, 0);
  assert.equal(spawnSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: mixed, encoding: 'utf8' }).stdout.trim(), 'true');
  const m = drift(mixed, opts);
  assert.deepEqual([m.problems, m.unchecked], [[], []], 'checked, and the tests came first');
  // The spec added after the boundary, but a branch merged into the feature reaches it. Whether that branch holds the
  // spec commit (#582) is past the boundary too, so the check cannot tell.
  const side = fs.mkdtempSync(path.join(os.tmpdir(), 'skdrift-side-'));
  const at = (m, rel, text) => { fs.mkdirSync(path.dirname(path.join(side, rel)), { recursive: true }); fs.writeFileSync(path.join(side, rel), text); git(side, 'add', '-A'); git(side, 'commit', '-qm', m); };
  initRepo(side, '-b', 'main');
  at('root', 'README.md', '# app\n');
  git(side, 'checkout', '-q', '-b', 'side');
  for (const n of [1, 2, 3, 4]) at(`side ${n}`, `src/side${n}.js`, `export const s = ${n};\n`);
  git(side, 'checkout', '-q', 'main');
  at('x1', 'docs/x1.md', 'x\n');
  at('x2', 'docs/x2.md', 'x\n');
  at('spec', 'specs/001-sum/spec.md', '- **FR-001**: sums.\n');
  at('tests', 'test/sum.test.js', "test('001 FR-001', () => {});\n");
  git(side, 'merge', '-q', '--no-ff', '-m', 'merge side', 'side');
  at('feat', 'src/math.js', 'export const sum = () => 0;\n');
  const sideShallow = fs.mkdtempSync(path.join(os.tmpdir(), 'skdrift-sides-'));
  assert.equal(spawnSync('git', ['clone', '-c', `core.hooksPath=${NO_HOOKS}`, '-q', '--depth', '5', `file://${side.replace(/\\/g, '/')}`, sideShallow], { encoding: 'utf8' }).status, 0);
  const bound = spawnSync('git', ['rev-parse', '--git-path', 'shallow'], { cwd: sideShallow, encoding: 'utf8' }).stdout.trim();
  const spec = spawnSync('git', ['log', '--format=%H', '-1', '--', 'specs/001-sum/spec.md'], { cwd: sideShallow, encoding: 'utf8' }).stdout.trim();
  assert.ok(!fs.readFileSync(path.resolve(sideShallow, bound), 'utf8').includes(spec), 'the spec commit is not a boundary');
  const s = drift(sideShallow, { feature: 'specs/001-sum', testFirst: true });
  assert.deepEqual(s.problems, []);
  assert.match(s.unchecked.join('\n'), /Test-first check: can't tell: the history it reads stops at a shallow clone's boundary/);
});

// #581: a stub pass that only declares types (a TypeScript declaration file) has no body to throw from, so it cannot
// carry the not-implemented signal, and the check counted it as production code before the tests: feature 013's
// `stub: T001` (types/index.d.ts only) would have had the gatekeeper's APPROVED refused. In a stub: commit, a TypeScript
// file's declaration lines (types, interfaces, declare, signatures) count as stubs; runtime code still does not.
// #582: a branch merged into the feature after its spec (main, to pick up a fix) brings its own commits into the range
// #580 reads. They are not the feature's: a merge whose other parent does not hold the feature's spec commit is left
// out with all it brings. A branch cut from the feature, as an implementer's worktree is, still counts.
test('drift (#582): commits a merged-in branch brings are not the feature\'s; a worktree branch cut from the feature still counts', () => {
  const opts = { feature: 'specs/001-sum', spec: true, testFirst: true };
  const TEST_BODY = "test('001 FR-001 adds', () => {});\n// 001 FR-002\n";
  const PROD_BODY = 'export const sum = (n) => n.reduce((a, b) => a + b, 0);\n';
  const mk = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skdrift-merge-'));
    let t = 1_700_000_000;
    const at = (cmd, ...args) => {
      t += 60;
      const d = `@${t} +0000`;
      const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', cmd, ...args], { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: d, GIT_COMMITTER_DATE: d } });
      assert.equal(r.status, 0, r.stderr);
    };
    const commit = (m, files) => {
      for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); }
      git(dir, 'add', '-A'); at('commit', '-qm', m);
    };
    initRepo(dir, '-b', 'main');
    commit('root', { 'README.md': '# app\n' });
    git(dir, 'switch', '-q', '-c', '001-sum');
    commit('spec: 001', { 'specs/001-sum/spec.md': '- **FR-001**: sums.\n- **FR-002**: empty.\n', 'specs/001-sum/tasks.md': `# Tasks\n\n${SUM_TASKS}` });
    return { dir, commit, at, sw: (b, c) => git(dir, 'switch', '-q', ...(c ? ['-c', b] : [b])) };
  };
  // main gets a code fix after the spec; the feature merges main in, then goes test-first.
  const a = mk();
  a.sw('main'); a.commit('fix: hotfix on main', { 'src/hotfix.js': 'export const fix = 1;\n' });
  a.sw('001-sum'); a.at('merge', '-q', '--no-edit', 'main');
  a.commit('test: failing', { 'test/sum.test.js': TEST_BODY });
  a.commit('feat: sum', { 'src/math.js': PROD_BODY });
  const merged = drift(a.dir, opts);
  assert.deepEqual([merged.problems, merged.unchecked], [[], []], 'main merged in is not the feature');
  // A worktree branch cut from the feature after its spec, coding before the feature's test: still a finding.
  const b = mk();
  b.sw('wt', true); b.commit('feat: sum in a worktree', { 'src/math.js': PROD_BODY });
  b.sw('001-sum'); b.commit('test: after', { 'test/sum.test.js': TEST_BODY });
  b.at('merge', '-q', '--no-edit', 'wt');
  const wt = drift(b.dir, opts);
  assert.equal(wt.problems.length, 1, `a branch cut from the feature is the feature's: ${JSON.stringify(wt.problems)}`);
  assert.match(wt.problems[0], /Test-first check: production code was committed before the first test commit/);
  // main merged in AND the feature itself coding first: the feature's own finding stays.
  const c = mk();
  c.sw('main'); c.commit('fix: hotfix on main', { 'src/hotfix.js': 'export const fix = 1;\n' });
  c.sw('001-sum'); c.at('merge', '-q', '--no-edit', 'main');
  c.commit('feat: sum', { 'src/math.js': PROD_BODY });
  c.commit('test: after', { 'test/sum.test.js': TEST_BODY });
  const own = drift(c.dir, opts);
  assert.equal(own.problems.length, 1, `the feature's own code-first order is still a finding: ${JSON.stringify(own.problems)}`);
  // main merges the feature, main first: main's commits since the fork are still not the feature's.
  const d = mk();
  d.sw('main'); d.commit('fix: hotfix on main', { 'src/hotfix.js': 'export const fix = 1;\n' });
  d.sw('001-sum');
  d.commit('test: failing', { 'test/sum.test.js': TEST_BODY });
  d.commit('feat: sum', { 'src/math.js': PROD_BODY });
  d.sw('main'); d.at('merge', '-q', '--no-ff', '--no-edit', '001-sum');
  const intoMain = drift(d.dir, opts);
  assert.deepEqual([intoMain.problems, intoMain.unchecked], [[], []], 'the feature merged into main, main first');
  // A shallow clone cut inside a worktree branch cannot tell whether it holds the spec: unchecked, never a silent pass.
  const sh = fs.mkdtempSync(path.join(os.tmpdir(), 'skdrift-mergesh-'));
  assert.equal(spawnSync('git', ['clone', '-c', `core.hooksPath=${NO_HOOKS}`, '-q', '--depth', '3', '-b', '001-sum', `file://${b.dir.replace(/\\/g, '/')}`, sh], { encoding: 'utf8' }).status, 0);
  const cut = drift(sh, opts);
  assert.deepEqual(cut.problems, []);
  assert.match(cut.unchecked.join('\n'), /can't tell: the history it reads stops at a shallow clone's boundary/);
});

test('drift (#581): type declarations in a stub: commit are no production code; runtime code in it still is', () => {
  const opts = { feature: 'specs/001-sum', spec: true, testFirst: true };
  const TEST_BODY = "test('001 FR-001 adds', () => {});\n// 001 FR-002\n";
  const TYPES = 'export type Sum = { total: number };\ndeclare module "lib" {\n  interface Api {\n    sum: Sum\n  }\n}\n';
  const mk = (stubFiles) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skdrift-dts-'));
    const commit = (m, files) => {
      for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); }
      git(dir, 'add', '-A'); git(dir, 'commit', '-qm', m);
    };
    initRepo(dir, '-b', 'main');
    commit('root', { 'README.md': '# app\n' });
    commit('spec', { 'specs/001-sum/spec.md': '- **FR-001**: sums.\n- **FR-002**: empty.\n', 'specs/001-sum/tasks.md': `# Tasks\n\n${SUM_TASKS}` });
    commit('stub: T001', stubFiles);
    commit('test: failing', { 'test/sum.test.js': TEST_BODY });
    commit('feat: sum', { 'src/math.js': 'export const sum = (n) => n.reduce((a, b) => a + b, 0);\n' });
    return drift(dir, opts);
  };
  const types = mk({ 'types/index.d.ts': TYPES });
  assert.deepEqual([types.problems, types.unchecked], [[], []], 'types only');
  const withSignal = mk({ 'types/index.d.ts': TYPES, 'src/math.js': "export const sum = () => { throw new Error('not implemented'); };\n" });
  assert.deepEqual(withSignal.problems, [], 'types and a not-implemented body');
  const logic = mk({ 'types/index.d.ts': TYPES, 'src/math.js': 'export const sum = (n) => n.length;\n' });
  assert.equal(logic.problems.length, 1, 'real logic in a stub commit is still code before the tests');
  assert.match(logic.problems[0], /Test-first check: production code was committed before the first test commit/);
  const one = (files, why) => assert.equal(mk(files).problems.length, 1, why);
  const none = (files, why) => assert.deepEqual(mk(files).problems, [], why);
  one({ 'types/index.d.ts': TYPES, 'src/math.ts': 'export const sum = (n: number[]) => n.length;\n' }, 'real logic in a .ts beside the types');
  none({ 'types/index.d.mts': TYPES }, '.d.mts and .d.cts are declarations too');
  none({ 'src/types.ts': 'export type Total = number;\nexport interface Sum {\n  total: Total;\n  add(n: number): Total;\n}\n' }, 'types declared in a plain .ts');
  none({ 'src/math.ts': "export interface Sum { total: number }\nexport function sum(n: number[]): number {\n  throw new Error('not implemented');\n}\n" }, 'an interface beside a not-implemented body');
  none({ 'types/lib.d.ts': 'export declare function sum(n: number[]): number;\n' }, 'a declared function has no body');
  one({ 'src/logic.d.ts': 'export function sum(n) {\n  return n.reduce((a, b) => a + b, 0);\n}\n' }, 'runtime code in a .d.ts is code');
  one({ 'src/config.js': 'export const config = {\n  retries: 3,\n};\n' }, 'a property line in a JavaScript file is no declaration');
  // Not in a stub: commit, a declaration file is production code like any other.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skdrift-dts2-'));
  const commit = (m, files) => {
    for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); }
    git(dir, 'add', '-A'); git(dir, 'commit', '-qm', m);
  };
  initRepo(dir, '-b', 'main');
  commit('root', { 'README.md': '# app\n' });
  commit('spec', { 'specs/001-sum/spec.md': '- **FR-001**: sums.\n- **FR-002**: empty.\n', 'specs/001-sum/tasks.md': `# Tasks\n\n${SUM_TASKS}` });
  commit('types: T001', { 'types/index.d.ts': TYPES });
  commit('test: failing', { 'test/sum.test.js': TEST_BODY });
  assert.equal(drift(dir, opts).problems.length, 1, 'a types commit without the stub: subject counts as code');
});

// #606: a stub pass in Java, Kotlin, C#, Python, Go or Rust was counted as production code before the tests, because
// the check knew only JavaScript's not-implemented text and TypeScript's declarations: an import, a package line, an
// annotation, a signature over several lines, `"Not yet implemented"`, `raise NotImplementedError` or a Python `def`
// line each made the `stub: T002` commit code, and spec-gatekeeper's APPROVED was refused for the order the skill
// itself sets (a Gradle project's skill-agents run, 2026-12-16). Runtime code in a stub: commit still counts.
test('drift (#606): a stub: commit in a JVM, .NET, Python, Go or Rust project is no production code; runtime code in it still is', () => {
  const opts = { feature: 'specs/001-sum', spec: true, testFirst: true };
  const TEST_BODY = "test('001 FR-001 adds', () => {});\n// 001 FR-002\n";
  // One git fast-import writes the commits of every case, each on a branch of its own in one repo, and HEAD then names
  // the branch to read: with a repo for each case the test took 2.5 minutes.
  const EMPTY = initRepo(fs.mkdtempSync(path.join(os.tmpdir(), 'skdrift-empty-')), '-b', 'main', '--template=');
  const many = (cases) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skdrift-jvm-'));
    fs.cpSync(EMPTY, dir, { recursive: true });
    const stream = []; let at = 1700000000;
    const data = (text) => `data ${Buffer.byteLength(text)}\n${text}\n`;
    const commit = (branch, m, files) => {
      stream.push(`commit refs/heads/${branch}\ncommitter t <t@example.invalid> ${at++} +0000\n${data(m)}`);
      for (const [rel, text] of Object.entries(files)) stream.push(`M 100644 inline ${rel}\n${data(text)}`);
      stream.push('\n');
    };
    const SPEC = { 'specs/001-sum/spec.md': '- **FR-001**: sums.\n- **FR-002**: empty.\n', 'specs/001-sum/tasks.md': `# Tasks\n\n${SUM_TASKS}` };
    const TEST = { 'src/test/java/com/example/BagRulesTest.java': TEST_BODY };
    cases.forEach(({ base, files }, i) => {
      commit(`c${i}`, 'root', { 'README.md': '# app\n', ...base });
      commit(`c${i}`, 'spec', SPEC);
      commit(`c${i}`, 'stub: T002', files);
      commit(`c${i}`, 'test: failing', TEST);
      commit(`c${i}`, 'feat: sum', Object.fromEntries(Object.entries(files).map(([rel, text]) => [rel, `${text}// built\n`])));
    });
    for (const [rel, text] of Object.entries({ ...SPEC, ...TEST })) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); }
    const run = (args, input = '') => { const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', input }); assert.equal(r.status, 0, r.stderr); };
    run(['fast-import', '--quiet'], stream.join(''));
    run(['read-tree', 'c0']);
    return cases.map((_, i) => { fs.writeFileSync(path.join(dir, '.git', 'HEAD'), `ref: refs/heads/c${i}\n`); return drift(dir, opts); });
  };
  const mk = (base, files) => many([{ base, files }])[0];
  const JAVA = 'src/main/java/com/example/BagRules.java';
  const OLD = 'package com.example;\n\npublic class BagRules {\n    public int weight() {\n        return 8;\n    }\n}\n';
  const withMethod = (method, imports = '') => OLD.replace('package com.example;\n', `package com.example;\n${imports}`).replace(/}\n$/, `${method}}\n`);
  // none: a stub; adds: code, for the line it names. Both wait in cases for the end of the test; one is read at once.
  const cases = [];
  const none = (base, files, why) => cases.push({ base, files, why });
  const adds = (files, line, why, base = {}) => cases.push({ base, files, why, line });
  const code = (r, why) => {
    assert.equal(r.problems.length, 1, `${why}: ${JSON.stringify(r.problems)}`);
    assert.match(r.problems[0], /^specs\/001-sum: Test-first check: production code was committed before the first test commit/, why);
    return r.problems[0];
  };
  const one = (base, files, why) => code(mk(base, files), why);
  // A new method in a file that exists, with what a Java stub brings: an import, an annotation, a signature over
  // three lines, a Javadoc-free body that throws.
  none({ [JAVA]: OLD }, { [JAVA]: withMethod('    @Deprecated\n    public BigDecimal cabinBagSize(\n            String origin,\n            int passengers) {\n        throw new UnsupportedOperationException("Not yet implemented");\n    }\n', '\nimport java.math.BigDecimal;\n') }, 'Java: import, annotation, a signature over three lines');
  none({ [JAVA]: OLD }, { [JAVA]: withMethod('    public int cabinBagSize(String origin) {\n        throw new UnsupportedOperationException();\n    }\n') }, 'Java: UnsupportedOperationException with no message');
  none({ [JAVA]: OLD }, { [JAVA]: withMethod('    public int cabinBagSize(String origin) {\n        throw new UnsupportedOperationException(\n            "not implemented");\n    }\n') }, 'Java: the signal split over two lines');
  // A new file in a language that compiles its tests as one unit: the type the tests reference, with its signatures.
  none({}, { 'src/main/java/com/example/Sizer.java': 'package com.example;\n\nimport java.util.List;\n\npublic interface Sizer {\n    int size(List<String> bags);\n}\n', 'src/main/java/com/example/CabinBag.java': 'package com.example;\n\npublic record CabinBag(int width, int height) {}\n' }, 'Java: a new interface and a new record');
  none({}, { 'src/main/kotlin/Bags.kt': 'package com.example\n\nimport java.time.Instant\n\nfun cabinBagSize(origin: String): Int = TODO()\n\ninterface Sizer {\n    fun size(n: Int): Int\n}\n' }, 'Kotlin: TODO() and an interface');
  none({}, { 'src/Bags.cs': 'using System;\n\nnamespace Example {\n    public class Bags {\n        [Obsolete]\n        public int Size(int x) => throw new NotImplementedException();\n    }\n}\n' }, 'C#: using, namespace, an attribute, NotImplementedException');
  none({}, { 'app/bags.py': 'from dataclasses import dataclass\n\n\n@dataclass\nclass Bag:\n    def size(self, origin: str) -> int:\n        raise NotImplementedError\n' }, 'Python: import, decorator, class and def lines, NotImplementedError');
  none({}, { 'bags/bags.go': 'package bags\n\nimport (\n\t"errors"\n)\n\nfunc Size(origin string) (int, error) {\n\tpanic("not implemented")\n}\n' }, 'Go: an import block and panic');
  none({}, { 'src/bags.rs': 'use std::fmt;\n\npub fn size(origin: &str) -> u32 {\n    unimplemented!()\n}\n' }, 'Rust: use and unimplemented!()');
  // Review of #606: what each language's own style writes was still read as code: C#'s brace on a line of its own, a
  // constructor, an auto-property, Rust's mod line for a new file and a type that ends in a semicolon, a field or a
  // property with a type and no value.
  none({}, { 'src/Bags.cs': 'using System;\n\nnamespace Example\n{\n    public class Bags\n    {\n        public int Width { get; private set; }\n\n        public Bags(int width)\n        {\n            throw new NotImplementedException();\n        }\n\n        public int Size(int x)\n        {\n            throw new NotImplementedException();\n        }\n    }\n}\n' }, 'C#: braces on their own lines, a constructor, an auto-property');
  none({ 'src/lib.rs': 'pub mod old;\n' }, { 'src/lib.rs': 'pub mod old;\npub mod bags;\nmod sizes;\npub use bags::Sizer;\n', 'src/bags.rs': 'pub struct Sizer;\n\nimpl Sizer {\n    pub fn size(&self) -> u32 {\n        todo!()\n    }\n}\n', 'src/sizes.rs': 'pub(crate) struct Meters(pub u32);\n' }, 'Rust: mod lines, a re-export, a unit and a tuple struct');
  none({}, { 'src/main/java/com/example/Bag.java': 'package com.example;\n\npublic class Bag {\n    private final int width;\n    protected List<String> tags;\n\n    public Bag(int width) {\n        throw new UnsupportedOperationException("not implemented");\n    }\n}\n' }, 'Java: fields with no value');
  none({}, { 'src/main/kotlin/Bag.kt': 'package com.example\n\ninterface Bag {\n    val width: Int\n    fun size(): Int\n}\n\nabstract class Base {\n    protected abstract var name: String?\n}\n' }, 'Kotlin: properties with a type and no value');
  // #608: members that only the type body around them tells from code, each with a line of the same shape outside one.
  none({}, { 'bags/bags.go': 'package bags\n\ntype Bag struct {\n\tWidth  int\n\tTags, Marks []string `json:"tags"`\n\t*Base\n\tOn func(origin string) error\n\tInner struct {\n\t\tDepth int\n\t}\n}\n\ntype Sizer interface {\n\tio.Reader\n\tSize(origin string) (int, error)\n\tClose()\n}\n\nfunc (b Bag) Size() int {\n\tpanic("not implemented")\n}\n' }, 'Go: struct fields and interface methods');
  none({}, { 'src/bags.rs': "pub struct Bag<'a> {\n    pub width: u32,\n    pub(crate) tags: Vec<&'a str>,\n    on: fn(u32) -> u32,\n}\n\npub enum Size {\n    Small,\n    Custom(u32, u32),\n    Named {\n        width: u32,\n    },\n}\n" }, 'Rust: struct fields and enum variants');
  none({}, { 'app/bags.py': 'from dataclasses import dataclass\n\n\nclass BagError(Exception):\n    pass\n\n\n@dataclass\nclass Bag:\n    width: int\n    tags: list[str]\n\n    def size(self) -> int:\n        raise NotImplementedError\n\n    height: int\n' }, 'Python: class fields, before and after a method');
  none({}, { 'src/main/java/com/example/Size.java': 'package com.example;\n\npublic enum Size {\n    SMALL,\n    MEDIUM, LARGE;\n\n    int width() {\n        throw new UnsupportedOperationException();\n    }\n}\n', 'src/main/java/com/example/Bag.java': 'package com.example;\n\nclass Bag {\n    int width;\n    List<String> tags;\n}\n' }, 'Java: enum constants on their own lines, package-private fields');
  none({}, { 'src/main/kotlin/Size.kt': 'enum class Size {\n    SMALL,\n    LARGE\n}\n', 'src/Size.cs': 'public enum Size\n{\n    Small,\n    Large\n}\n', 'src/size.ts': 'export const enum Size {\n  Small,\n  Large,\n}\n' }, 'Kotlin, C# with its brace on the next line and TypeScript: enum constants');
  none({}, { 'my bags/bags.go': 'package bags\n\ntype Bag struct {\n\tWidth int\n}\n' }, 'a path with a space, which git ends with a tab');
  // Review of #608: what else a type's body holds, and what closes a block.
  none({}, { 'src/main/java/com/example/Bag.java': 'package com.example;\n\nclass Bag {\n    enum Size {\n        SMALL,\n        LARGE;\n\n        int rank;\n    }\n\n    int size() {\n        throw new UnsupportedOperationException("not implemented }");\n    }\n\n    int width;\n}\n', 'src/Point.cs': 'public struct Point\n{\n    int x;\n}\n' }, 'Java and C#: a field after a nested enum, after its constants and after a brace in a string');
  none({}, { 'src/job.rs': 'pub struct Job {\n    fut: Pin<Box<dyn Future<Output = ()> + Send>>,\n}\n\npub union Raw {\n    word: u32,\n}\n\npub enum Shape {\n    Point { x: u32, y: u32 },\n}\n' }, 'Rust: a type that binds an associated type, a union, a variant on one line');
  none({}, { 'src/b\u{e4}gs/bags.go': 'package bags\n\ntype Size int\n\ntype Option func(*Bag) error\n\ntype Bag struct {\n\tWidth int `json:"}"`\n\tHeight int\n}\n' }, 'Go: a path git would quote, named types, a brace in a tag');
  none({}, { 'app/sizer.py': 'class Sizer:\n    ...\n' }, 'Python: a class with an empty body');
  none({}, { 'src/make.ts': 'export const make = (opts: {\n  width: number;\n}) => {\n  throw new Error("not implemented");\n};\n' }, 'TypeScript: an inline type of a parameter');
  adds({ 'bags/bags.go': 'package bags\n\ntype Bag struct {\n\tWidth int\n}\n\nfunc Size(b Bag) {\n\tlaunch(b)\n}\n' }, 'launch(b)', 'Go: a call in a function after a struct');
  adds({ 'bags/bags.go': 'package bags\n\ntype Sizer interface {\n\tSize() int\n}\n\nfunc Run() {\n\tlaunch()\n}\n' }, 'launch()', 'Go: a call after an interface');
  adds({ 'bags/bags.go': 'package bags\n\nfunc Make(w int) Bag {\n\treturn Bag{\n\t\tw,\n\t}\n}\n' }, 'w,', 'Go: a value of a composite literal');
  adds({ 'src/bags.rs': 'pub struct Bag {\n    pub width: u32,\n}\n\npub fn make(w: u32) -> Bag {\n    Bag {\n        width: w,\n    }\n}\n' }, 'width: w,', 'Rust: a field of a struct literal');
  adds({ 'app/bags.py': 'class Bag:\n    width: int\n\n    def size(self):\n        total: int\n        raise NotImplementedError\n' }, 'total: int', 'Python: a line of a method is not in the class body');
  adds({ 'app/bags.py': 'class Bag:\n    width: int = compute()\n' }, 'width: int = compute()', 'Python: a field with a value');
  adds({ 'app/bags.py': 'def size(origin):\n    pass\n' }, 'pass', 'Python: a function that silently does nothing signals nothing');
  adds({ 'src/main/java/com/example/Size.java': 'package com.example;\n\npublic enum Size {\n    SMALL(compute()),\n}\n' }, 'SMALL(compute()),', 'Java: an enum constant that runs code');
  adds({ 'src/main/java/com/example/Size.java': 'package com.example;\n\npublic enum Size {\n    SMALL;\n\n    static String label(char c) {\n        if (c == \'}\') {\n        }\n        counter;\n    }\n}\n' }, 'counter;', 'Java: a brace in a character closes no block');
  // Review of #608: the values of a literal in a type's body, or assigned in TypeScript, are no members.
  adds({ 'app/bags.py': 'class Bag:\n    LIMITS = {\n        1: 55,\n        2: 40,\n    }\n' }, '1: 55,', 'Python: a dict in a class body');
  adds({ 'app/bags.py': 'class Bag:\n    LIMITS: dict[str, int] = {\n        "cabin": {\n            small: launch,\n        },\n    }\n' }, 'small: launch,', 'Python: a nested dict in a class body');
  adds({ 'src/config.ts': 'export const config = {\n  inner: {\n    width: 55,\n  },\n};\n' }, 'width: 55,', 'TypeScript: an object literal');
  const hunks = { 'bags/bags.go': 'package bags\n\ntype Old struct {\n\tWidth int\n}\n\nfunc Run() int {\n\tprepare()\n\treturn 1\n}\n' };
  assert.match(one(hunks, { 'bags/bags.go': hunks['bags/bags.go'].replace('type Old', 'type Bag').replace('return 1', 'return total') }, 'Go: a later hunk of the file'), /it adds "return total"/, 'a line added to a function is in no type');
  // #610: a member added to a type that exists: the type around it is in the file, not among the added lines.
  const grow = (rel, from, at, line, why) => none({ [rel]: from }, { [rel]: from.replace(at, () => `${at}${line}`) }, why);
  const growBad = (rel, from, at, line, why) => {
    adds({ [rel]: from.replace(at, () => `${at}${line}`) }, line.trim(), why, { [rel]: from });
  };
  const GO = 'package bags\n\nimport (\n\t"fmt"\n)\n\ntype Bag struct {\n\tWidth int\n}\n\nfunc (b Bag) Print() {\n\tfmt.Println(b.Width)\n}\n';
  grow('bags/bags.go', GO, '\tWidth int\n', '\tHeight int\n', 'Go: a field added to a struct that exists');
  grow('bags/bags.go', GO, '\t"fmt"\n', '\t"errors"\n', 'Go: an import added to a block that exists');
  growBad('bags/bags.go', GO, '\tfmt.Println(b.Width)\n', '\tlaunch(b)\n', 'Go: a call added to a function that exists');
  const PY = 'class Bag:\n    width: int\n\n    def size(self) -> int:\n        total = 1\n        return total\n';
  grow('app/bags.py', PY, '    width: int\n', '    height: int\n', 'Python: a field added to a class that exists');
  growBad('app/bags.py', PY, '        total = 1\n', '        height: int\n', 'Python: a line added to a method that exists');
  growBad('app/bags.py', PY, '    width: int\n', '    height: int = compute()\n', 'Python: a field with a computed value added to a class that exists');
  grow('src/bags.rs', 'pub struct Bag {\n    width: u32,\n}\n', '    width: u32,\n', '    height: u32,\n', 'Rust: a field added to a struct that exists');
  growBad('src/bags.rs', 'fn make() -> Bag {\n    Bag {\n        width: 1,\n    }\n}\n', '        width: 1,\n', '        height: h,\n', 'Rust: a line added to a struct literal that exists');
  grow('src/main/java/com/example/Size.java', 'package com.example;\n\npublic enum Size {\n    SMALL,\n    LARGE\n}\n', '    SMALL,\n', '    MEDIUM,\n', 'Java: a constant added to an enum that exists');
  growBad('src/config.ts', 'export const limits = {\n  width: 55,\n};\n', '  width: 55,\n', '  height: 40,\n', 'TypeScript: a value added to an object literal that exists');
  growBad('src/labels.ts', "export const labels = {\n  close: 'a } b',\n  width: 55,\n};\n", '  width: 55,\n', '  height: 40,\n', 'TypeScript: a brace in a single-quoted string closes no literal');
  // A file with more text than git show's default buffer holds is read too, and a line too long to read is no reason.
  const big = `package bags\n\n${'// filler filler filler filler filler\n'.repeat(60000)}var data = "${'x'.repeat(5000)}"\n\ntype Bag struct {\n\tWidth int\n}\n`;
  grow('bags/bags.go', big, '\tWidth int\n', '\tHeight int\n', 'Go: a field added in a file of 2 MB with a long line');
  // #610: an enum member whose value is a literal, which no code computes.
  none({}, { 'src/size.ts': 'export enum Size {\n  Small = \'small\',\n  Large = "large",\n  Other = 3,\n  Flag = 1 << 4,\n}\n', 'src/Size.cs': 'public enum Size\n{\n    Small = 1,\n    Large = 0x10\n}\n', 'src/size.rs': 'pub enum Size {\n    Small = 1,\n    Large = -2,\n}\n' }, 'TypeScript, C# and Rust: enum members with a literal value');
  none({}, { 'app/size.py': 'import enum\nfrom enum import Enum, auto\n\n\nclass Size(Enum):\n    SMALL = "small"\n    LARGE = 2\n    OTHER = auto()\n\n\nclass Flag(str, enum.Enum):\n    ON = \'on\'\n\n\nclass Bits(enum.IntFlag):\n    A = enum.auto()\n' }, 'Python: Enum members');
  none({}, { 'bags/size.go': 'package bags\n\ntype Size int\n\nconst (\n\tSmall Size = iota + 1\n\tMedium\n\tLarge\n\t_\n)\n\nconst (\n\tKB = 1 << (10 * (iota + 1))\n\tMB\n)\n\ntype Color string\n\nconst (\n\tRed Color = "red"\n\tBlue Color = "blue"\n\tA Color = "a"\n\tB Color = "b"\n\tC Color = "c"\n\tD Color = "d"\n\tE Color = "e"\n\tF Color = "f"\n\tG Color = "g"\n)\n' }, 'Go: const blocks that enumerate a type, one longer than a join');
  none({}, { 'src/main/java/com/example/Size.java': 'package com.example;\n\npublic enum Size {\n    SMALL(55, "s"),\n    LARGE(\n        70,\n        "l");\n\n    private final int width;\n    private final String label;\n\n    Size(int width, String label) {\n        this.width = width;\n        this.label = label;\n    }\n}\n', 'src/main/kotlin/Size.kt': 'enum class Size(val width: Int) {\n    SMALL(55),\n    LARGE(70)\n}\n' }, 'Java and Kotlin: enum constants with literal arguments, and the constructor that stores them');
  adds({ 'src/size.ts': 'export enum Size {\n  Small = compute(),\n}\n' }, 'Small = compute(),', 'TypeScript: an enum member that runs code');
  adds({ 'src/size.ts': 'export enum Size {\n  Small = `a${compute()}`,\n}\n' }, 'Small = `a${compute()}`,', 'TypeScript: an enum member whose template runs code');
  adds({ 'app/size.py': 'class Size(Enum):\n    SMALL = compute()\n' }, 'SMALL = compute()', 'Python: an Enum member that runs code');
  adds({ 'app/size.py': 'class Size(Base):\n    SMALL = 2\n' }, 'SMALL = 2', 'Python: a class attribute with a value is no Enum member');
  adds({ 'app/size.py': 'class Size(Enum):\n    def rank(self):\n        rank = 2\n' }, 'rank = 2', 'Python: a line of an Enum\'s method');
  adds({ 'bags/rate.go': 'package bags\n\nconst (\n\tRate = 0.25\n)\n' }, 'Rate = 0.25', 'Go: a constant with a value and no type enumerates nothing');
  adds({ 'bags/rate.go': 'package bags\n\nfunc F() {\n\tcount = iota\n}\n' }, 'count = iota', 'Go: the same shape outside a const block');
  adds({ 'src/main/java/com/example/Size.java': 'package com.example;\n\npublic enum Size {\n    SMALL(55);\n\n    Size(int width) {\n        this.width = width * 2;\n    }\n}\n' }, 'this.width = width * 2;', 'Java: an enum constructor that computes');
  adds({ 'src/main/java/com/example/Bag.java': 'package com.example;\n\npublic class Bag {\n    void widen(int width) {\n        this.width = width;\n    }\n}\n' }, 'this.width = width;', 'Java: a setter is no enum constructor');
  adds({ 'src/main/java/com/example/Size.java': 'package com.example;\n\npublic enum Size {\n    SMALL;\n\n    void widen(int width) {\n        this.width = width;\n    }\n}\n' }, 'this.width = width;', 'Java: nor is a setter in an enum');
  // #610: a Python Protocol's or abstract class's method, whose body is the three dots, and docstrings.
  none({}, { 'app/sizer.py': '"""Sizes of bags.\n\nreturn nothing: see # 5\n"""\nfrom abc import ABC, abstractmethod\nfrom typing import Protocol\n\n\nclass Sizer(Protocol):\n    """Sizes a bag."""\n\n    def size(self, origin: str) -> int: ...\n\n    def weigh(\n        self,\n        origin: str,\n    ) -> int:\n        """Weighs it. # not a comment"""\n        ...\n\n\nclass Base(ABC):\n    r\'\'\'A base.\n    It has = two lines.\n    \'\'\'\n\n    @abstractmethod\n    def size(self) -> int:\n        "One line."\n        ...\n\n\nclass Meta(metaclass=abc.ABCMeta):\n    @abc.abstractmethod\n    async def size(self) -> int:\n        ...\n' }, 'Python: Protocol and abstract methods, docstrings');
  grow('app/sizer.py', 'class Sizer(Protocol):\n    def size(self) -> int: ...\n', '    def size(self) -> int: ...\n', '    def weigh(self) -> int: ...\n', 'Python: a method added to a Protocol that exists');
  adds({ 'app/sizer.py': 'class Sizer:\n    def size(self) -> int:\n        ...\n' }, '...', 'Python: a method of an ordinary class that silently returns None');
  adds({ 'app/sizer.py': 'class Sizer(Protocol):\n    def size(self) -> int:\n        if x:\n            ...\n' }, 'if x:', 'Python: code in a Protocol\'s method');
  adds({ 'app/sizer.py': 'class Sizer(Protocol):\n    """Sizes."""; launch()\n' }, '; launch()', 'Python: code after a docstring');
  adds({ 'app/sizer.py': 'class Sizer:\n    width: int\n    """Sizes."""\n' }, '"""Sizes."""', 'Python: a string that opens no block is no docstring');
  // Review of #610: a line that was there and is misread moves no added line into a type it is not in.
  const swap = (rel, from, at, line, why, bad = line.trim()) => {
    adds({ [rel]: from.replace(at, () => line) }, bad, why, { [rel]: from });
  };
  const PROMPT = 'PROMPT = """Summarise the bag.\nAnswer:\n"""\n\n\nclass Bag:\n    width: int\n';
  growBad('app/prompts.py', PROMPT, '    width: int\n', '    total = launch(width)\n', 'Python: code after a string whose line ends in a colon');
  grow('app/prompts.py', PROMPT, '    width: int\n', '\n\ndef size(origin):\n    raise NotImplementedError\n', 'Python: a stub after such a string');
  swap('app/prompts.py', PROMPT, 'Answer:\n', 'Result: str\n', 'Python: a line of a string that is no docstring');
  swap('src/query.ts', 'export const query = `\nwidth\n`;\n', 'width\n', 'height: number;\n', 'TypeScript: a line of a template is data, whatever its shape');
  adds({ 'app/bags.py': 'def size(origin):\n    """Size of the bag."""\n' }, 'def size(origin):', 'Python: a function that holds its docstring alone returns None');
  adds({ 'app/bags.py': 'class Bag:\n    def size(self):\n        """Size.\n\n        Of the bag.\n        """\n\n    width: int\n' }, 'def size(self):', 'Python: so does a method');
  const PARSE = (cond) => `package com.example;\n\npublic class Bag {\n    private int total;\n\n    int parse(String line) {\n        if (${cond}) {\n            return 0;\n        }\n        throw new UnsupportedOperationException();\n    }\n}\n`;
  for (const cond of ['line.contains(" // ")', 'line.contains("Bag #")', 'line.equals(" /* ")', "line.charAt(0) == '\"'"]) swap(JAVA, PARSE(cond), '        throw new UnsupportedOperationException();\n', '        return total;\n', `Java: a line after ${cond}`);
  for (const text of ['String close = "x"; /* matches } */', '/* an unmatched\n           } in a comment */', 'String close = """\n            }\n            """;']) swap(JAVA, PARSE('done').replace('        if', () => `        ${text}\n        if`), '        throw new UnsupportedOperationException();\n', '        return total;\n', `Java: a line after ${text}`);
  swap('src/main/kotlin/Size.kt', 'enum class Size {\n    SMALL;\n\n    fun label(): String {\n        if (name == "Bag #1") {\n            return "x"\n        }\n        TODO()\n    }\n}\n', '        TODO()\n', '        launch()\n', 'Kotlin: a call after a string with a #');
  for (const param of ['sep=" # "', 'n=10 // 2']) swap('app/size.py', `class Size(Enum):\n    SMALL = 1\n\n    def half(self, ${param}):\n        raise NotImplementedError\n`, '        raise NotImplementedError\n', '        total = 5\n', `Python: a line of an Enum's method with ${param}`);
  swap('src/main/java/com/example/Size.java', 'package com.example;\n\npublic enum Size {\n    SMALL(\n        55,\n        "s");\n}\n', '        55,\n', '        compute(),\n', 'Java: a line added inside a constant\'s arguments');
  swap('src/main/java/com/example/Size.java', 'package com.example;\n\npublic enum Size {\n    SMALL;\n\n    private static final int LIMIT =\n        55;\n}\n', '        55;\n', '        compute(5);\n', 'Java: a line that goes on after an =');
  swap(JAVA, 'package com.example;\n\npublic class Bag {\n    void run() {\n        log(\n            "not implemented",\n            a);\n    }\n}\n', '            a);\n', '            compute());\n', 'Java: a signal that was there does not cover a line added to it');
  adds({ 'src/main/kotlin/Size.kt': 'enum class Size(val label: String) {\n    SMALL("${compute()}")\n}\n' }, 'SMALL("${compute()}")', 'Kotlin: a string that runs code');
  adds({ 'src/state.c': 'enum status next(enum status s) {\n    ready = 1;\n}\n' }, 'ready = 1;', 'C: a function that returns an enum is no enum');
  adds({ 'src/a.go': 'package a\n\nfunc F(count *int) {\n\t*count = 5\n}\n' }, '*count = 5', 'Go: a line that starts with a star is a comment only in one');
  adds({ 'app/sizer.py': 'class Sizer(ABC):\n    def ready(self) -> bool: ...\n' }, 'def ready(self) -> bool: ...', 'Python: a method of an abstract class that is not abstract itself');
  adds({ 'app/sizer.py': 'class Sizer:\n    def ready(self) -> bool: ...\n' }, 'def ready(self) -> bool: ...', 'Python: nor of an ordinary one');
  none({}, { 'app/sizer.py': 'class Sizer(BaseSizer):\n    @property\n    @abc.abstractmethod\n    def size(self) -> int:\n        """Sizes it."""\n\n    @abstractmethod\n    def ready(self, sep=" # ") -> bool: ...\n' }, 'Python: abstract methods, whatever the class is');
  adds({ 'bags/rate.go': 'package bags\n\nconst (\n\tMaxRetries int = 3\n)\n' }, 'MaxRetries int = 3', 'Go: a constant of a built-in type enumerates nothing');
  adds({ 'src/size.ts': 'export enum Size {\n  Small = other,\n}\n' }, 'Small = other,', 'TypeScript: an enum member set to a name');
  adds({ 'src/size.rs': 'pub enum Size {\n    Small = compute(),\n}\n' }, 'Small = compute(),', 'Rust: a discriminant that runs code');
  none({}, { 'src/main/java/com/example/Size.java': 'package com.example;\n\npublic enum Size {\n    SMALL(55, true);\n\n    Size(int width, boolean cabin) {\n        this.width = width;\n        this.cabin = cabin;\n    }\n}\n' }, 'Java: a boolean argument');
  // Second review of #610: what the scanner and the block stack took for something else.
  adds({ 'src/query.ts': 'export const query = {\n  where: {\n    width: 55,\n  },\n};\n' }, 'width: 55,', 'TypeScript: an object under a key named where');
  growBad('src/query.ts', 'export default {\n  extends: {\n    width: 55,\n  },\n};\n', '    width: 55,\n', '    height: 40,\n', 'TypeScript: a value added under a key named extends');
  const PATHS = (re) => `const SLASHES = ${re};\n\n/** Sizes a bag. */\nexport function size(origin: string): number {\n  throw new Error('not implemented');\n}\n`;
  for (const re of ['/\\/*$/', '/[/*]/', '{ trailing: /\\/*$/ }']) {
    const at = `${PATHS(re).split('\n')[0]}\n`;
    const p = one({ 'src/paths.ts': PATHS(re) }, { 'src/paths.ts': PATHS(re).replace(at, () => `${at}export function norm(p: string): string {\n  return launch(p);\n}\n`) }, `TypeScript: a function after ${re}`);
    assert.ok(p.includes('it adds "return launch(p);"'), p);
    grow('src/paths.ts', PATHS(re), at, "export function norm(p: string): string {\n  throw new Error('not implemented');\n}\n", `TypeScript: a stub after ${re}`);
  }
  swap('src/main/kotlin/Size.kt', 'enum class Size {\n    SMALL, LARGE;\n\n    fun render(open: Boolean): String {\n        val close = "${if (open) "" else "}"}"\n        TODO()\n        val start = "${if (open) "{" else ""}"\n        return start + close\n    }\n}\n', '        TODO()\n', '        launch()\n', 'Kotlin: a call between strings nested in templates');
  for (const [from, to] of [['BIG = WIDTH >\n        limit(5);', 'compute(5);'], ['BIG = DEBUG ?\n        1 :\n        limit(5);', 'compute(5);']]) swap('src/main/java/com/example/Size.java', `package com.example;\n\npublic enum Size {\n    SMALL;\n\n    private static final boolean ${from}\n}\n`, '        limit(5);\n', `        ${to}\n`, 'Java: a line that goes on after an operator');
  none({}, { 'bags/num.go': 'package bags\n\ntype Number interface {\n\t~int | ~int64 |\n\t\t~float64\n}\n' }, 'Go: a constraint over two lines');
  none({}, { 'src/main/kotlin/Bags.kt': '/* outer /* inner */ still a comment */\nfun size(): Int = TODO()\n', 'src/bags.rs': '/* outer\n/* inner */\nlaunch(); */\npub fn size() -> u32 {\n    todo!()\n}\n' }, 'Kotlin and Rust: a comment in a comment');
  const HELP = 'def helper(origin):\n    """Helps."""\n';
  for (const after of ['', '\n\nclass Bag:\n    width: int\n']) none({ 'app/help.py': HELP + after }, { 'app/help.py': HELP.replace('(origin)', '(origin, limit)') + after }, 'Python: a parameter added to a function that did nothing before');
  // #611: an object literal passed to a call, or in an array, holds values, but for a decorator's; a signal in the call
  // covers what is passed with it, as a stub that throws an HTTP error writes it.
  const APP = 'export function start() {\n  createApp({\n    width: 55,\n  });\n}\n';
  growBad('src/app.ts', APP, '    width: 55,\n', '    height: 40,\n', 'TypeScript: a value added to an object a call is given');
  adds({ 'src/app.ts': 'export function start() {\n  createApp(root, {\n    width: 55,\n  });\n  throw new Error("not implemented");\n}\n' }, 'width: 55,', 'TypeScript: a later argument; a signal after the call covers nothing in it');
  adds({ 'src/app.ts': 'createApp(\n  {\n    width: 55,\n  },\n);\n' }, 'width: 55,', 'TypeScript: an argument on a line of its own');
  growBad('src/sizes.ts', 'register([\n  {\n    nested: {\n      width: 55,\n    },\n  },\n]);\n', '      width: 55,\n', '      height: 40,\n', 'TypeScript: an object in an array');
  swap('src/sizes.ts', 'export const sizes = [\n  {\n    name,\n  },\n  {\n    width: 55,\n  },\n];\n', '    width: 55,\n', '    width: 40,\n', 'TypeScript: a later object of an array');
  adds({ 'src/bag.ts': 'export class Bag {\n  @Input() size = {\n    width: 55,\n  };\n}\n' }, 'width: 55,', 'TypeScript: a decorated property with a value');
  none({}, { 'src/http.ts': 'export function size(opts: {\n  width: number;\n}, more: Record<string, {\n  height: number;\n}>): number {\n  throw new HttpException({\n    status: 501,\n    message: "not implemented",\n  });\n}\n\nexport function weigh(res: Response): void {\n  res.status(501).json({\n    code: 501,\n    error: { message: "not implemented" },\n  });\n}\n\nexport function fit(): void {\n  throw new Error("not implemented", {\n    cause: undefined,\n  });\n}\n' }, 'TypeScript: what a stub passes with its signal, and inline types');
  none({}, { 'src/bag.component.ts': "@Component({\n  selector: 'app-bag',\n  providers: [\n    {\n      provide: SIZER,\n      useClass: Sizer,\n    },\n  ],\n})\nexport class BagComponent {}\n" }, "TypeScript: a decorator's object");
  // #612: a Rust header goes on through its where clause, whose bounds hold no code.
  const WHERE = 'pub struct Bag<T>\nwhere\n    T: Copy,\n    for<\'a> &\'a T: Into<u32>,\n{\n    width: T,\n}\n';
  grow('src/bag.rs', WHERE, '    width: T,\n', '    height: T,\n', 'Rust: a field added to a struct with a where clause');
  none({}, { 'src/bag.rs': WHERE + '\npub enum Size<T>\nwhere\n    T: Copy,\n{\n    Small,\n    Custom(T),\n}\n\npub struct Pair<T>(T)\nwhere\n    T: Copy;\n\npub fn size<T>(bag: T) -> u32\nwhere\n    T: Copy,\n{\n    todo!()\n}\n' }, 'Rust: a struct, an enum, a tuple struct and a function with a where clause');
  adds({ 'src/bag.rs': 'pub fn make<T>(w: T) -> Bag<T>\nwhere\n    T: Copy,\n{\n    width: w,\n}\n' }, 'width: w,', 'Rust: a function with a where clause opens no type');
  adds({ 'src/bag.rs': 'pub struct Pair<T>(T)\nwhere\n    T: Copy;\n\nfn run() {\n    launch(1);\n}\n' }, 'launch(1);', 'Rust: code after a where clause that ends in a semicolon');
  adds({ 'src/bag.rs': 'pub struct Pair<T>(T)\nwhere\n    T: Copy;\n\nstatic SIZE: u32 = compute();\n' }, 'static SIZE: u32 = compute();', 'Rust: a computed static after one');
  // Third review of #610 to #612.
  const UNIT = 'pub struct Bag<T>(T);\nimpl<T> Marker for Bag<T>\nwhere\n    T: Copy,\n{}\n';
  growBad('src/bag.rs', UNIT, '{}\n', 'pub const LIMIT: u32 = compute(3);\n', 'Rust: code after a where clause that ends in {}');
  adds({ 'src/bag.rs': 'pub fn zero<T>() -> T\nwhere T: Default { T::default() }\n' }, 'where T: Default { T::default() }', 'Rust: a body on the line of the where clause');
  adds({ 'src/config.ts': "export const defaults = () => ({\n  port: 8080,\n  banner: 'not implemented',\n});\n" }, 'port: 8080,', 'TypeScript: a signal in data covers no literal an arrow returns');
  adds({ 'src/config.ts': "export const config = {\n  server: makeServer({\n    port: 8080,\n    banner: 'not implemented',\n  }),\n};\n" }, 'port: 8080,', 'TypeScript: nor one in an assigned literal');
  adds({ 'src/app.ts': 'register(getApp(), new Map<string, number>(), {\n  width: 55,\n});\n' }, 'width: 55,', 'TypeScript: an argument after calls and types');
  none({}, { 'src/app.module.ts': '@Module({\n  imports: [\n    ConfigModule.forRoot({\n      isGlobal: true,\n    }),\n  ],\n  controllers: [BagController],\n})\nexport class AppModule {}\n' }, 'TypeScript: a call in an array of a decorator');
  none({}, { 'src/bag.controller.ts': "export class BagController {\n  @UseInterceptors(FileInterceptor('file', {\n    dest: './uploads',\n  }))\n  create(\n    @Body({\n      transform: true,\n    })\n    dto: Dto,\n  ): Promise<Bag> {\n    throw new Error('not implemented');\n  }\n}\n" }, 'TypeScript: a call in a decorator, and a decorated parameter');
  adds({ 'src/bag.ts': "export class Bag {\n  @Input('size') size = make({\n    width: 55,\n  });\n}\n" }, 'width: 55,', 'TypeScript: a call after a decorator that closed');
  none({}, { 'src/http.ts': "export function size(): number {\n  throw new HttpException(\n    {\n      status: 501,\n      error: 'later',\n    },\n    HttpStatus.NOT_IMPLEMENTED,\n  );\n}\n" }, 'TypeScript: the signal after the literal, in the same call');
  none({}, { 'src/http.ts': "export function size(): number {\n  throw failure(501, {\n    error: 'later',\n  },\n  HttpStatus.NOT_IMPLEMENTED);\n}\n" }, 'TypeScript: and after a later argument');
  grow('src/bag.ts', 'export interface Bag {\n  sizes: [\n    {\n      width: number;\n    },\n  ];\n}\n', '      width: number;\n', '      height: number;\n', 'TypeScript: an object type in a tuple');
  grow('src/bag.ts', 'export function size(\n  width: number,\n): number {\n  return width;\n}\n', '  width: number,\n', '  opts: {\n    height: number;\n  },\n', 'TypeScript: a parameter added to a signature');
  for (const text of ['`{"a": ${a}}`', '`query { bag(id: ${id}) {`', "'${'"]) growBad('src/config.ts', `const t = ${text};\nexport const config = {\n  width: 55,\n};\n`, '  width: 55,\n', '  height: 40,\n', `TypeScript: a literal after the string ${text}`);
  grow('src/Bag.cs', 'class Bag\n{\n    string open = "{";\n    string both = $"{{{open}";\n    int width;\n}\n', '    int width;\n', '    int height;\n', 'C#: a field after strings with a brace');
  // #614: so does one after an operator no type has, in a branch of a conditional, or given to a JSX attribute.
  for (const given of ['given ??', 'given ||', 'given &&', 'given ? null :']) growBad('src/settings.ts', `export const settings = ${given} {\n  retries: 3,\n};\n`, '  retries: 3,\n', '  timeout: 40,\n', `TypeScript: a value in a literal after ${given}`);
  const PICK = 'export const size = big\n  ? {\n      width: 55,\n    }\n  : {\n      width: 40,\n    };\n';
  for (const [at, branch] of [['      width: 55,\n', 'first'], ['      width: 40,\n', 'second']]) growBad('src/settings.ts', PICK, at, '      height: 30,\n', `TypeScript: a value in the ${branch} branch of a conditional`);
  growBad('src/settings.ts', 'export function size(big: boolean) {\n  return big\n    ? base\n    : {\n        width: 55,\n      };\n}\n', '        width: 55,\n', '        height: 30,\n', 'TypeScript: a branch after one that is no literal');
  growBad('src/settings.ts', 'export const size = big ? {\n  width: 55,\n} : {\n  width: 40,\n};\n', '  width: 40,\n', '  height: 30,\n', 'TypeScript: branches on the lines of their braces');
  growBad('src/settings.ts', 'export const pick = <T extends Map<string, Bag>>(bag: T) => bag.size ? {\n  width: 55,\n} : null;\n', '  width: 55,\n', '  height: 30,\n', 'TypeScript: a conditional in a generic function');
  growBad('src/settings.ts', 'createApp(given ?? {\n  width: 55,\n});\n', '  width: 55,\n', '  height: 30,\n', 'TypeScript: an argument after an operator');
  growBad('src/settings.ts', 'export const size = pick(big\n  ? {\n      width: 55,\n    }\n  : null);\n', '      width: 55,\n', '      height: 30,\n', 'TypeScript: a conditional that starts inside a call');
  growBad('src/settings.ts', 'export function* sizes() {\n  yield {\n    width: 55,\n  };\n}\n', '    width: 55,\n', '    height: 30,\n', 'TypeScript: a literal a generator yields');
  growBad('src/Bag.tsx', 'export const Bag = () => (\n  <Box\n    style={{\n      width: 55,\n    }}\n  />\n);\n', '      width: 55,\n', '      height: 30,\n', 'TypeScript: a literal given to a JSX attribute');
  none({}, { 'src/http.ts': "export function size(given?: Body): number {\n  throw failure(given ?? {\n    error: 'later',\n  }, HttpStatus.NOT_IMPLEMENTED);\n}\n\nexport function weigh(late: boolean): number {\n  throw failure(late ? {\n    error: 'later',\n  } : {\n    error: 'never',\n  }, HttpStatus.NOT_IMPLEMENTED);\n}\n" }, 'TypeScript: a chosen argument beside the signal');
  // A conditional type holds types in its branches, and so does what follows a parameter list or a pattern.
  for (const type of [
    'export type Size<T> = T extends string ? {\n  width: number;\n} : {\n  height: number;\n};\n',
    'export type Size<T> = T extends string\n  ? {\n      width: number;\n    }\n  : T extends number\n    ? {\n        depth: number;\n      }\n    : {\n        height: number;\n      };\n',
    'export type Size<T> =\n  T extends {\n    open: boolean;\n  }\n    ? string\n    : {\n        width: number;\n      };\n',
    'export interface Bag<T> {\n  size: T extends string\n    ? {\n        width: number;\n      }\n    : null;\n}\n',
    "export function Bag({\n  width,\n}: {\n  width: number;\n}): number {\n  throw new Error('not implemented');\n}\n",
    "export function size(big: boolean)\n  : {\n    width: number;\n  } {\n  throw new Error('not implemented');\n}\n",
  ]) grow('src/size.ts', type, /^ *width: number;\n/m.exec(type)[0], '  length: number;\n', `TypeScript: a member added to a type in ${type}`);
  // Review of #614: what it read wrongly, as [why, file before, file after, the line at fault, none when it is a stub].
  for (const [why, base, text, line] of [
    ['condition with type arguments over lines', `export type Size<T> = T extends Record<\n  string,\n  unknown\n>\n  ? {\n      width: number;\n    }\n  : never;\n`, `export type Size<T> = T extends Record<\n  string,\n  unknown\n>\n  ? {\n      width: number;\n      length: number;\n    }\n  : never;\n`],
    ['return type after a conditional default', `export function size(n = big ? 1 : 2) : {\n  width: number;\n} {\n  throw new Error('not implemented');\n}\n`, `export function size(n = big ? 1 : 2) : {\n  width: number;\n  length: number;\n} {\n  throw new Error('not implemented');\n}\n`],
    ['return type on its own line after one', `export function size(n = big ? 1 : 2)\n  : {\n  width: number;\n} {\n  throw new Error('not implemented');\n}\n`, `export function size(n = big ? 1 : 2)\n  : {\n  width: number;\n  length: number;\n} {\n  throw new Error('not implemented');\n}\n`],
    ['else after a chain', `export const size = big\n  ? builder\n      .width(55)\n      .build()\n  : {\n      width: 55,\n    };\n`, `export const size = big\n  ? builder\n      .width(55)\n      .build()\n  : {\n      width: 55,\n      height: 30,\n    };\n`, `height: 30,`],
    ['else after a callback chain', `export const size = big\n  ? list.map((x) => {\n      return x;\n    })\n    .filter(Boolean)\n  : {\n      width: 55,\n    };\n`, `export const size = big\n  ? list.map((x) => {\n      return x;\n    })\n    .filter(Boolean)\n  : {\n      width: 55,\n      height: 30,\n    };\n`, `height: 30,`],
    ['else after a sum', `export const size = big\n  ? base +\n    extra\n  : {\n      width: 55,\n    };\n`, `export const size = big\n  ? base +\n    extra\n  : {\n      width: 55,\n      height: 30,\n    };\n`, `height: 30,`],
    ['else after a template of two lines', `export const size = big\n  ? \`a\nb\`\n  : {\n      width: 55,\n    };\n`, `export const size = big\n  ? \`a\nb\`\n  : {\n      width: 55,\n      height: 30,\n    };\n`, `height: 30,`],
    ['signal in data, chosen in an arrow', '', `export const defaults = () => (given ?? {\n  port: 8080,\n  banner: 'not implemented',\n});\n`, `port: 8080,`],
    ['signal in data, JSX in an arrow', `export const Bag = () => (<Box style={{\n  width: 55,\n  content: 'not implemented',\n}} />);\n`, `export const Bag = () => (<Box style={{\n  width: 55,\n  height: 30,\n  content: 'not implemented',\n}} />);\n`, `height: 30,`],
    ['parameter default chosen', '', `export function size(opts = given || {\n  width: 55,\n}): number {\n  throw new Error('not implemented');\n}\n`, `width: 55,`],
    ['a property named extends', `export const size = base.extends ? {\n  width: 55,\n} : null;\n`, `export const size = base.extends ? {\n  width: 55,\n  height: 30,\n} : null;\n`, `height: 30,`],
    ['a class header on the line', `export class Bag<T> extends Base<T> { size = big ? {\n  width: 55,\n} : null;\n}\n`, `export class Bag<T> extends Base<T> { size = big ? {\n  width: 55,\n  height: 30,\n} : null;\n}\n`, `height: 30,`],
    ['no space after the question mark', `export const size = big ?{\n  width: 55,\n} : null;\n`, `export const size = big ?{\n  width: 55,\n  height: 30,\n} : null;\n`, `height: 30,`],
    ['JSX braces on lines of their own', `export const Bag = () => (\n  <Box\n    style={\n      {\n        width: 55,\n      }\n    }\n  />\n);\n`, `export const Bag = () => (\n  <Box\n    style={\n      {\n        width: 55,\n        height: 30,\n      }\n    }\n  />\n);\n`, `height: 30,`],
    ['tuple branch', `export type Size<T> = T extends string\n  ? [\n      {\n        width: number;\n      },\n    ]\n  : never;\n`, `export type Size<T> = T extends string\n  ? [\n      {\n        width: number;\n        height: number;\n      },\n    ]\n  : never;\n`],
    ['grouped argument with its signal', '', `export function size(given?: Body): number {\n  throw failure(given ?? {\n    error: 'later',\n  }, HttpStatus.NOT_IMPLEMENTED);\n}\nexport function weigh(given?: Body): Promise<number> {\n  return Promise.reject<number>(given || {\n    error: 'not implemented',\n  });\n}\n`],
    ['no space before the question mark', `export const size = big? {\n  width: 55,\n} : null;\n`, `export const size = big? {\n  width: 55,\n  height: 30,\n} : null;\n`, `height: 30,`],
    ['signal in data, chosen in an arrow with no space', '', `export const defaults = () =>(given ?? {\n  port: 8080,\n  banner: 'not implemented',\n});\n`, `port: 8080,`],
    ['a member after a template of two lines', `export type Size =\n  | \`a\nb\`\n  | 'c';\n`, `export type Size =\n  | \`a\nb\`\n  | 'c'\n  | 'd';\n`],
    ['a conditional return type', `export function size<T>(n: T): T extends string\n  ? {\n      width: number;\n    }\n  : null {\n  throw new Error('not implemented');\n}\n`, `export function size<T>(n: T): T extends string\n  ? {\n      width: number;\n      length: number;\n    }\n  : null {\n  throw new Error('not implemented');\n}\n`],
  ]) {
    const rel = text.includes('<Box') ? 'src/size.tsx' : 'src/size.ts'; const from = base ? { [rel]: base } : {};
    if (line) adds({ [rel]: text }, line, why, from); else none(from, { [rel]: text }, why);
  }
  // A line one character past the longest that is read, with the brace it ends in.
  const HEAD = `export function size(${'q'.repeat(1962)}: number): void {`;
  for (const more of [0, 1, 2, 3]) grow('src/size.ts', `${HEAD.replace('q', 'q'.repeat(more + 1))}\n  throw new Error('not implemented');\n}\n\nexport interface Bag {\n  width: number;\n}\n`, '  width: number;\n', '  length: number;\n', `TypeScript: a member after a line of ${HEAD.length + more} characters`);
  // #615: a type, an interface and a declare statement hold no runtime code, whatever lines they take; nor does a list of
  // an import or an export, or a member or an overload with no body. One commit adds them all, since each must pass.
  none({}, Object.fromEntries(Object.entries({
    'union': `export type Size =\n  | 'small'\n  | 'large';\n`,
    'union of objects': `export type Event =\n  | { kind: 'open'; width: number }\n  | {\n      kind: 'close';\n    };\n`,
    'intersection': `export type Bag = Base &\n  Sized & {\n    width: number;\n  };\n`,
    'conditional': `export type Size<T> =\n  T extends string\n    ? string\n    : {\n        width: number;\n      };\n`,
    'conditional infer fn': `export type Ret<T> = T extends (...args: infer A) => infer R\n  ? R\n  : never;\n`,
    'mapped': `export type Opt<T> = {\n  [K in keyof T]?: T[K];\n};\n`,
    'mapped as': `export type Opt<T> = {\n  readonly [K in keyof T as \`get\${K}\`]-?: () => T[K];\n};\n`,
    'index signature': `export interface Bag {\n  [key: string]: number;\n}\n`,
    'fn property': `export interface Bag {\n  onOpen: (width: number) => void;\n  onClose?: () => Promise<void>;\n}\n`,
    'generic method': `export interface Bag {\n  pick<T>(key: T): T;\n}\n`,
    'call signature': `export interface Bag {\n  (width: number): string;\n  new (width: number): Bag;\n}\n`,
    'method over lines': `export interface Bag {\n  pick(\n    key: string,\n    more: number,\n  ): void;\n}\n`,
    'method fn param': `export interface Bag {\n  each(fn: (n: number) => void): void;\n}\n`,
    'tuple': `export type Pair = [\n  string,\n  number,\n];\n`,
    'fn type over lines': `export type Fn = (\n  a: string,\n  b: number,\n) => void;\n`,
    'generic params': `export type Pick2<\n  T extends object,\n  K = string,\n> = Pick<T, K>;\n`,
    'interface extends lines': `export interface Bag\n  extends Base,\n    Sized {\n  width: number;\n}\n`,
    'Record multi': `export type Map2 = Record<\n  string,\n  number\n>;\n`,
    'no semicolons': `export type Size =\n  | 'small'\n  | 'large'\n\nexport interface Bag {\n  onOpen: () => void\n}\n`,
    'literal types': `export interface Bag {\n  kind: 'open' | 'close';\n  size: 1 | 2;\n  go: typeof launch;\n}\n`,
    'declare module': `declare module 'bags' {\n  export function size(n: number): number;\n  export const limit: number;\n  export default size;\n}\n`,
    'declare global': `declare global {\n  interface Window {\n    bag: () => void;\n  }\n}\n`,
    'declare class': `export declare class Bag {\n  constructor(width: number);\n  size(): number;\n  readonly width: number;\n}\n`,
    're-exports': `export type { Bag } from './bag';\nexport { size } from './size';\nexport * from './all';\n`,
    'abstract class': `export abstract class Bag {\n  abstract size(n: number): number;\n  protected abstract readonly width: number;\n}\n`,
    'overloads': `export function size(n: number): number;\nexport function size(n: string): string;\nexport function size(n: unknown): unknown {\n  throw new Error('not implemented');\n}\n`,
    'import over lines': `import {\n  size,\n  weigh,\n} from './size';\nexport type A = string;\n`,
    'import type over lines': `import type {\n  Size,\n  Bag as Sack,\n} from './size';\nexport type A = string;\n`,
    'export list over lines': `export {\n  size,\n  type Bag,\n} from './size';\nexport type A = string;\n`,
    'class fields': `export class Bag {\n  private width: number;\n  private readonly height: number;\n  static limit?: number;\n  protected onOpen: () => void;\n  name!: string;\n}\n`,
    'class methods': `export class Bag implements Sized {\n  constructor(private readonly repo: Repo) {}\n\n  private async size(n: number): Promise<number> {\n    throw new Error('not implemented');\n  }\n}\n`,
    'class overloads': `export class Bag {\n  pick(n: number): string;\n  private pick(opts: { n: number }): string;\n  private pick(n: unknown): string {\n    throw new Error('not implemented');\n  }\n}\n`,
    'enum': `export enum Size {\n  Small = 'small',\n  Large = 'large',\n}\nexport const enum Kind {\n  A,\n  B,\n}\n`,
    'interface in function': `export function f(): void {\n  type Local =\n    | 'a'\n    | 'b';\n  throw new Error('not implemented');\n}\n`,
    'arrow stub': `export const size = (n: number): number => {\n  throw new Error('not implemented');\n};\n`,
    'namespace types': `export declare namespace Bags {\n  type Size = 'a' | 'b';\n  function open(width: number): void;\n}\n`,
    'nested fn type': `export type A = {\n  run: (\n    a: string,\n  ) => void;\n  b: [string, number];\n}[];\nexport type B = string;\n`,
    'alias indexed': `export type A = Bag[\n  'size'\n];\nexport interface C {}\n`,
    'comments inside': `export type A =\n  // first\n  | 'a'\n  /* second */\n  | 'b';\n`,
    'keyof split': `export type A =\n  keyof Bag;\nexport type B =\n  & Bag\n  & Sized;\n`,
    'generic interface': `export interface Bag<\n  T extends object,\n  K = string,\n> extends Base<T> {\n  get size(): number;\n  set size(n: number);\n}\n`,
    'template type': `export type A = \`\${string}-\${number}\`;\nexport type B =\n  | \`a\${string}\`\n  | 'b';\n`,
    'declare const obj': `export declare const bag: {\n  size: () => number;\n};\ndeclare function go(\n  a: string,\n): void;\n`,
    'semicolonless overloads': `export function size(n: number): number\nexport function size(n: string): string\nexport function size(n: unknown): unknown {\n  throw new Error('not implemented')\n}\n`,
  }).map(([name, text]) => [`src/${name.replace(/ /g, '-')}.ts`, text])), 'TypeScript: declarations over several lines');
  for (const [why, text, line] of [
    ['no-semi alias then call', `export type A = string\nlaunch()\n`, `launch()`],
    ['object alias then call', `export type A = {\n  a: string;\n}\nlaunch();\n`, `launch();`],
    ['union then call', `export type A =\n  | 'a'\n  | 'b';\nlaunch();\n`, `launch();`],
    ['code after a closed alias', `export type A = {\n  a: string;\n}; launch();\n`, `}; launch();`],
    ['code after an interface brace', `export interface A {\n  a: string;\n} launch();\n`, `} launch();`],
    ['interface then array call', `export interface A {\n  a: string;\n}\n[1].forEach(go);\n`, `[1].forEach(go);`],
    ['interface then value', `export interface A {\n  a: string;\n}\nexport const b = {\n  width: 55,\n};\n`, `width: 55,`],
    ['alias then ternary', `export type A = string;\nready\n  ? launch()\n  : stop();\n`, `ready`],
    ['function body on a line', `export function size(): number { return 3; }\n`, `export function size(): number { return 3; }`],
    ['function body and semicolon', `export function size(n: number): number { return 3; };\n`, `export function size(n: number): number { return 3; };`],
    ['function object return body', `export function size(): { a: number } { return go(); }\n`, `export function size(): { a: number } { return go(); }`],
    ['method body on a line', `export class Bag {\n  private size(): number { return 3; }\n}\n`, `private size(): number { return 3; }`],
    ['field value', `export class Bag {\n  private size: number = compute();\n}\n`, `private size: number = compute();`],
    ['field arrow', `export class Bag {\n  private size = () => compute();\n}\n`, `private size = () => compute();`],
    ['static block', `export class Bag {\n  static {\n    launch();\n  }\n}\n`, `launch();`],
    ['param default', `export function size(n: number = compute()): number;\n`, `export function size(n: number = compute()): number;`],
    ['export default call', `export default launch(3);\n`, `export default launch(3);`],
    ['namespace code', `export namespace Bags {\n  launch();\n}\n`, `launch();`],
    ['call list', `register(\n  size,\n  weigh,\n);\n`, `register( size, weigh, );`],
    ['shorthand list', `export const bag = {\n  size,\n  weigh,\n};\n`, `size,`],
    ['generic call after alias', `export type A = Map<string, number>\nlaunch<number>(3)\n`, `launch<number>(3)`],
    ['interface closes then const on line', `export interface A {\n  a: string;\n} const b = compute();\n`, `} const b = compute();`],
    ['type in function closes it', `export function f(): void {\n  type A =\n    | 'a'\n}\nlaunch();\n`, `launch();`],
    ['type in function then code', `export function f(): void {\n  type A = {\n    a: string;\n  };\n  launch();\n}\n`, `launch();`],
    ['after declare module', `declare module 'x' {\n  const a: string;\n}\nlaunch();\n`, `launch();`],
    ['type closed with the function around it', `export function f(): void {\n  type A =\n    | 'a' }\nlaunch();\n`, `launch();`],
    ['type whose strings are misread', `export type A = \`\${\`{\`}\`;\nlaunch();\n`, `launch();`],
  ]) adds({ 'src/size.ts': text }, line, `TypeScript: ${why}`);
  // Review of #615, as [why, file, the line at fault, none when it is a stub].
  for (const [why, text, line, rel = 'src/size.ts'] of [
    ['a type that ends in a property named infer', `export type User = typeof User.infer\n\nexport class Users {\n  save(u: User) {\n    db.write(u)\n  }\n}\n`, `db.write(u)`],
    ['a type that ends in a property named is', `export type Ready = typeof Bag.is\nexport const ready = connect()\n`, `export const ready = connect()`],
    ['a declared name that is a type word', `declare let is\nlaunch()\n`, `launch()`],
    ['an array after an interface on its last line', `export interface A {\n  a: string\n} [1, 2].forEach(launch);\n`, `} [1, 2].forEach(launch);`],
    ['a negation after an interface on its last line', `export interface A {\n  a: string\n} !launch();\n`, `} !launch();`],
    ['a block after an interface on its last line', `export interface A {\n  a: string\n} { launch(); }\n`, `} { launch(); }`],
    ['a string after an interface on its last line', `export interface A {\n  a: string\n} "x".split("").forEach(launch);\n`, `} "x".split("").forEach(launch);`],
    ['a regular expression after an interface on its last line', `export interface A {\n  a: string\n} /x/.test(s) && launch()\n`, `} /x/.test(s) && launch()`],
    ['an empty array after an interface on its last line', `export interface A {\n  a: string\n} [].concat(launch());\n`, `} [].concat(launch());`],
    ['code after a declare block on its last line', `declare module 'x' {\n  const a: string;\n} [1].forEach(launch);\n`, `} [1].forEach(launch);`],
    ['a comment right after a type', `export type A = string// note:\nlaunch()\n`, `launch()`],
    ['a call named constructor', `export type A = string;\nconstructor(launch())\n`, `constructor(launch())`],
    ['a call after a declare on its line', `declare const a: number; launch();\n`, `declare const a: number; launch();`],
    ['a call after an interface on its line', `export interface A { a: string } launch();\n`, `export interface A { a: string } launch();`],
    ['a call after an alias on its line', `export type A = string; launch();\n`, `export type A = string; launch();`],
    ['a private method with a body', `export class A {\n  #run() { return launch(); }\n}\n`, `#run() { return launch(); }`],
    ['a private field with a value', `export class A {\n  #x = launch();\n}\n`, `#x = launch();`, 'src/size.js'],
    ['a computed member name', `export class A {\n  [launch()]: string;\n}\n`, `[launch()]: string;`],
    ['a property with a function in an object', `export const a = {\n  run: () => launch(),\n};\n`, `run: () => launch(),`],
    ['a block after an interface', `export interface A {\n  a: string\n}\n{\n  launch();\n}\n`, `launch();`],
    ['class members', `export class Bag {\n  #width: number;\n  onOpen: () => void;\n  handlers: Map<string, (n: number) => void>;\n  each(fn: (n: number) => void): void;\n  each(fn: unknown): void {\n    throw new Error('not implemented');\n  }\n  pick<T>(key: T): T;\n  find(id: string): { bag: Bag };\n  find(id: string): unknown {\n    throw new Error('not implemented');\n  }\n}\n`, null],
    ['abstract members', `export abstract class Bag {\n  abstract get size(): number;\n  abstract [Symbol.iterator](): Iterator<number>;\n}\n`, null],
    ['private fields in JavaScript', `#!/usr/bin/env node\nexport class Bag {\n  #width;\n  size() {\n    throw new Error('not implemented');\n  }\n}\n`, null, 'src/size.js'],
    ['overloads with defaults, strings and object types', `export function create<T = unknown>(): Box<T>;\nexport function cmp(op: '<=' | '>='): boolean;\nexport function open(ch: '{'): void;\nexport function isWide(x: unknown): x is { width: number };\nexport function pick<T>(x: T): T extends string ? { s: T } : never;\nexport function pick(x: unknown): unknown {\n  throw new Error('not implemented');\n}\n`, null],
    ['braces on lines of their own', `export interface Bag\n{\n  onOpen: () => void;\n}\n\ndeclare class Sack\n{\n  onOpen: () => void;\n}\n`, null],
    ['an import with attributes', `export {\n  a,\n  b,\n} from './x.json' with { type: 'json' };\nexport type A = string;\n`, null],
    ['type parameters over lines', `export function size<\n  T extends object,\n  K = string,\n>(n: T): K {\n  throw new Error('not implemented');\n}\n\nexport class Bag<\n  T extends object,\n> {\n  width: number;\n}\n`, null],
    ['a default export of a name', `export class Bag {\n  width: number;\n}\n\nexport default Bag;\n`, null],
    ['ten parameters', `export function size(\n  p0: number,\n  p1: number,\n  p2: number,\n  p3: number,\n  p4: number,\n  p5: number,\n  p6: number,\n  p7: number,\n  p8: number,\n  p9: number,\n): void {\n  throw new Error('not implemented');\n}\n`, null],
    ['an array right after an interface on its last line', `export interface A {\n  a: string\n}[1, 2].forEach(launch);\n`, `}[1, 2].forEach(launch);`],
    ['a body after type parameters over lines', `export function size<\n  T extends Bag,\n>(n: T): number {\n  return n.size;\n}\n`, `return n.size;`],
    ['a class overload with an operator in a string', `export class Bag {\n  pick<T>(op: '<=' | '{'): T;\n  pick(op: string): unknown {\n    throw new Error('not implemented');\n  }\n}\n`, null],
    ['type parameters that end on the line of the last one', `export function f<\n  T>(a: T): T {\n  return compute(a);\n}\nlaunch();\n`, `return compute(a);`],
    ['type parameters that end after a brace', `export function f<\n  T extends {\n    id: string;\n  }>(a: T): T {\n  return compute(a);\n}\n`, `return compute(a);`],
    ['class type parameters that end on the last one', `export class Store<\n  S,\n  A> extends Base<S> {\n  run() {\n    launch();\n  }\n}\n`, `launch();`],
    ['an object a mixin is given', `export class A extends mixin({\n  handler: launch()\n}) {\n  greet(): string {\n    throw new Error('not implemented');\n  }\n}\n`, `handler: launch()`],
    ['a function a mixin is given', `export class A extends mixin(function () {\n  launch(1);\n}) {\n}\n`, `launch(1);`],
    ['a method that starts on the line of its class', `export class A { run() {\n  launch(1);\n}}\n`, `launch(1);`],
    ['a key named class', `export function view() {\n  return h('div', {\n    class: {\n      active: this.isActive\n    }\n  });\n}\n`, `active: this.isActive`, 'src/size.js'],
    ['a method named class', `export const a = {\n  class() {\n    launch(1);\n  }\n};\n`, `launch(1);`],
    ['code after an overload on its line', `export function f(a: number): void; launch();\n`, `export function f(a: number): void; launch();`],
    ['a default export called on the next line', `export default launch\n();\n`, `();`, 'src/size.js'],
    ['a private field in a class expression', `module.exports = class Bag {\n  #width;\n  size() {\n    throw new Error('not implemented');\n  }\n};\n`, null, 'src/size.js'],
    ['a private field in a class a function returns', `export function mix(Base: Ctor) {\n  return class extends Base {\n    #cache;\n    size(): number {\n      throw new Error('not implemented');\n    }\n  };\n}\n`, null],
    ['type parameters with type arguments and a function', `export function f<\n  T extends Map<\n    string,\n    number\n  >,\n  K extends (a: string) => void,\n>(a: T, k: K): T {\n  throw new Error('not implemented');\n}\n`, null],
    ['nine parameters of a method and an arrow', `export class Bag {\n  create(\n    p0: number,\n    p1: number,\n    p2: number,\n    p3: number,\n    p4: number,\n    p5: number,\n    p6: number,\n    p7: number,\n    p8: number,\n  ): void {\n    throw new Error('not implemented');\n  }\n}\nexport const make = (\n  p0: number,\n  p1: number,\n  p2: number,\n  p3: number,\n  p4: number,\n  p5: number,\n  p6: number,\n  p7: number,\n  p8: number,\n): void => {\n  throw new Error('not implemented');\n};\n`, null],
    ['nine arguments beside a signal', `launch(\n  'not implemented',\n  p0,\n  p1,\n  p2,\n  p3,\n  p4,\n  p5,\n  p6,\n  p7,\n  p8,\n);\n`, `p6,`],
  ]) if (line) adds({ [rel]: text }, line, `TypeScript: ${why}`); else none({}, { [rel]: text }, `TypeScript: ${why}`);
  // #617: a body on the line of its type, a statement that calls something on its first line, and a call given an
  // empty object or function, as [why, file, text, the line at fault, none when it is a stub].
  for (const [why, rel, text, line] of [
    [`a static block on the line of its class`, 'src/one.ts', `export class K { static { launch() } }\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`, `export class K { static { launch() } }`],
    [`a method body on the line of its class`, 'src/one.ts', `export class K { run() { launch() } }\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`, `export class K { run() { launch() } }`],
    [`a try on one line`, 'src/one.ts', `try { launch() } catch {}\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`, `try { launch() } catch {}`],
    [`an if with an empty body`, 'src/one.ts', `if (launch()) {}\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`, `if (launch()) {}`],
    [`a while with an empty body`, 'src/one.ts', `while (poll()) {}\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`, `while (poll()) {}`],
    [`an if that calls`, 'src/one.ts', `export function z(): void {\n  if (launch()) {\n  }\n  throw new Error('not implemented');\n}\n`, `if (launch()) {`],
    [`a call with an empty object`, 'src/one.ts', `launch({\n});\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`, `launch({`],
    [`a call with an empty function`, 'src/one.ts', `server.listen(80, () => {\n});\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`, `server.listen(80, () => {`],
    [`Kotlin init on the line of its class`, 'src/main/kotlin/One.kt', `class K { init { launch() } }\nfun z(): Int = TODO()\n`, `class K { init { launch() } }`],
    [`Kotlin init on the line of its object`, 'src/main/kotlin/One.kt', `object K { init { launch() } }\nfun z(): Int = TODO()\n`, `object K { init { launch() } }`],
    [`Go if that calls`, 'bags/one.go', `package bags\n\nfunc Run() {\n	if launch() {\n	}\n	panic("not implemented")\n}\n`, `if launch() {`],
    [`Rust body on the line of its impl`, 'src/one.rs', `impl K { fn run(&self) { launch() } }\npub fn z() {\n    todo!()\n}\n`, `impl K { fn run(&self) { launch() } }`],
    [`C# call in a method`, 'src/One.cs', `class Z\n{\n    void Run()\n    {\n        Launch();\n    }\n}\n`, `Launch();`],
    [`C# method with no modifier`, 'src/One.cs', `class Z\n{\n    void Run()\n    {\n        throw new NotImplementedException();\n    }\n\n    Task<int> Size(string origin)\n    {\n        throw new NotImplementedException();\n    }\n}\n`],
    [`Java method with its brace below`, 'src/main/java/One.java', `class Z\n{\n    int size(String origin)\n    {\n        throw new UnsupportedOperationException();\n    }\n}\n`],
    [`Java interface on a line`, 'src/main/java/One.java', `public interface Sizer { int size(String origin); }\n`],
    [`C# interface on a line`, 'src/One.cs', `public interface ISizer { int Size(string origin); }\n`],
    [`Go types on a line`, 'bags/one.go', `package bags\n\ntype Sizer interface{ Size(origin string) int }\n\ntype Bag struct{ Width int }\n\nfunc Z() {\n	panic("not implemented")\n}\n`],
    [`Rust trait on a line`, 'src/one.rs', `pub trait Sizer { fn size(&self, origin: &str) -> u32; }\n`],
    [`Java default method on the line of its interface`, 'src/main/java/One.java', `public interface Sizer { default int size() { return compute(); } }\nclass Z {\n    void z() {\n        throw new UnsupportedOperationException();\n    }\n}\n`, `public interface Sizer { default int size() { return compute(); } }`],
    [`a signal in what a call is given`, 'src/one.ts', `export function z(res: Response): void {\n  res.status(501).json({\n    error: 'not implemented',\n  });\n}\n`],
    [`a decorator with an empty object`, 'src/one.ts', `@Injectable({\n})\nexport class Bag {}\n`],
    [`a method with an empty pattern`, 'src/one.js', `export class Bag {\n  size({\n  }) {\n    throw new Error('not implemented');\n  }\n}\n`],
    [`a switch and a catch that call nothing`, 'src/one.ts', `export function z(kind: string): void {\n  switch (kind) {\n    default:\n      throw new Error('not implemented');\n  }\n}\n`, `default:`],
    [`ts: export class Empty {}`, 'src/one.ts', `export class Empty {}\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`],
    [`ts: export class BagError extends Error {}`, 'src/one.ts', `export class BagError extends Error {}\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`],
    [`ts: export class Bag {`, 'src/one.ts', `export class Bag {\n  constructor(private readonly repo: Repo) {}\n  size(): number { throw new Error('not implemented'); }\n}\n`],
    [`ts: export enum Size { A, B }`, 'src/one.ts', `export enum Size { A, B }\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`],
    [`ts: export interface Bag { size(): number }`, 'src/one.ts', `export interface Bag { size(): number }\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`],
    [`ts: export class A extends mixin(B) {}`, 'src/one.ts', `export class A extends mixin(B) {}\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`],
    [`java: public class BagException extends RuntimeException {}`, 'src/main/java/One.java', `public class BagException extends RuntimeException {}\nclass Z {\n    void z() {\n        throw new UnsupportedOperationException();\n    }\n}\n`],
    [`java: public enum Size { SMALL, LARGE }`, 'src/main/java/One.java', `public enum Size { SMALL, LARGE }\nclass Z {\n    void z() {\n        throw new UnsupportedOperationException();\n    }\n}\n`],
    [`java: public record Bag(int width, String origin) {}`, 'src/main/java/One.java', `public record Bag(int width, String origin) {}\nclass Z {\n    void z() {\n        throw new UnsupportedOperationException();\n    }\n}\n`],
    [`java: class A {`, 'src/main/java/One.java', `class A {\n    int size() { throw new UnsupportedOperationException(); }\n}\n`],
    [`kt: data class Bag(val width: Int, val origin: String)`, 'src/main/kotlin/One.kt', `data class Bag(val width: Int, val origin: String)\nfun z(): Int = TODO()\n`],
    [`kt: interface Sizer { fun size(origin: String): Int }`, 'src/main/kotlin/One.kt', `interface Sizer { fun size(origin: String): Int }\n`],
    [`kt: class BagException(message: String) : RuntimeException(message)`, 'src/main/kotlin/One.kt', `class BagException(message: String) : RuntimeException(message)\nfun z(): Int = TODO()\n`],
    [`kt: object Bags {}`, 'src/main/kotlin/One.kt', `object Bags {}\nfun z(): Int = TODO()\n`],
    [`kt: enum class Size { SMALL, LARGE }`, 'src/main/kotlin/One.kt', `enum class Size { SMALL, LARGE }\nfun z(): Int = TODO()\n`],
    [`kt: sealed interface Event { data class Open(val width: Int) : Event }`, 'src/main/kotlin/One.kt', `sealed interface Event { data class Open(val width: Int) : Event }\nfun z(): Int = TODO()\n`],
    [`kt: class A { fun size(): Int = TODO() }`, 'src/main/kotlin/One.kt', `class A { fun size(): Int = TODO() }\n`],
    [`go: type Empty struct{}`, 'bags/one.go', `package bags\n\ntype Empty struct{}\n\nfunc Z() {\n	panic("not implemented")\n}\n`],
    [`rs: pub struct Bag { pub width: u32 }`, 'src/one.rs', `pub struct Bag { pub width: u32 }\npub fn z() {\n    todo!()\n}\n`],
    [`rs: pub enum Size { Small, Custom(u32) }`, 'src/one.rs', `pub enum Size { Small, Custom(u32) }\npub fn z() {\n    todo!()\n}\n`],
    [`rs: pub struct Unit;`, 'src/one.rs', `pub struct Unit;\nimpl Marker for Unit {}\npub fn z() {\n    todo!()\n}\n`],
    [`rs: impl Bag { pub fn size(&self) -> u32 { todo!() } }`, 'src/one.rs', `impl Bag { pub fn size(&self) -> u32 { todo!() } }\n`],
    [`ts: export const noop = (): void => {};`, 'src/one.ts', `export const noop = (): void => {};\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`, `export const noop = (): void => {};`],
    [`ts: launch({});`, 'src/one.ts', `launch({});\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`, `launch({});`],
    [`ts: launch(() => {});`, 'src/one.ts', `launch(() => {});\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`, `launch(() => {});`],
    [`ts: launch(1, {})`, 'src/one.ts', `launch(1, {})\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`, `launch(1, {})`],
    [`java: class K { static { launch(); } }`, 'src/main/java/One.java', `class K { static { launch(); } }\nclass Z {\n    void z() {\n        throw new UnsupportedOperationException();\n    }\n}\n`, `class K { static { launch(); } }`],
    [`java: class K { int size() { return compute(); } }`, 'src/main/java/One.java', `class K { int size() { return compute(); } }\nclass Z {\n    void z() {\n        throw new UnsupportedOperationException();\n    }\n}\n`, `class K { int size() { return compute(); } }`],
    [`java: class K {`, 'src/main/java/One.java', `class K {\n    void run() {\n        new Thread(this::go) {};\n        throw new UnsupportedOperationException();\n    }\n}\n`, `new Thread(this::go) {};`],
    [`kt: fun run() { launch() }`, 'src/main/kotlin/One.kt', `fun run() { launch() }\nfun z(): Int = TODO()\n`, `fun run() { launch() }`],
    [`cs: class K { static K() { Launch(); } }`, 'src/One.cs', `class K { static K() { Launch(); } }\nclass Z\n{\n    void Run()\n    {\n        throw new NotImplementedException();\n    }\n}\n`, `class K { static K() { Launch(); } }`],
    [`cs: class K { int Size() { return Compute(); } }`, 'src/One.cs', `class K { int Size() { return Compute(); } }\nclass Z\n{\n    void Run()\n    {\n        throw new NotImplementedException();\n    }\n}\n`, `class K { int Size() { return Compute(); } }`],
    [`go: func init() { launch() }`, 'bags/one.go', `package bags\n\nfunc init() { launch() }\n\nfunc Z() {\n	panic("not implemented")\n}\n`, `func init() { launch() }`],
    [`rs: fn run() { launch() }`, 'src/one.rs', `fn run() { launch() }\npub fn z() {\n    todo!()\n}\n`, `fn run() { launch() }`],
  ]) if (line) adds({ [rel]: text }, line, why); else none({}, { [rel]: text }, why);
  // Review of #617: what it refused or let pass wrongly.
  for (const [why, rel, text, line] of [
    [`Rust enum with struct variants on a line`, 'src/one.rs', `pub enum Shape { Circle { radius: f64 }, Square { side: f64 } }\npub fn z() {\n    todo!()\n}\n`],
    [`Kotlin interface in a class on a line`, 'src/main/kotlin/One.kt', `class Foo { interface Listener { fun on(e: Event) } }\nfun z(): Int = TODO()\n`],
    [`Swift struct in a struct on a line`, 'src/One.swift', `struct Outer { struct Inner { var x: Int } }\nfunc z() -> Int {\n    fatalError("not implemented")\n}\n`],
    [`TypeScript class members with object types on a line`, 'src/one.ts', `export class Client { constructor(private opts: { debug: boolean }) {} }\nexport class Config { options: { debug: boolean } }\nexport abstract class A { abstract f(o: { a: number }): void }\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`],
    [`Rust unit body`, 'src/one.rs', `pub fn init() {\n    ()\n}\npub fn z() {\n    todo!()\n}\n`],
    [`Rust if let`, 'src/one.rs', `fn y(o: Option<i32>) -> i32 {\n    if let Some(x) = o {\n        todo!()\n    }\n    todo!()\n}\n`],
    [`Rust if let of a call`, 'src/one.rs', `fn y() -> i32 {\n    if let Some(x) = launch() {\n        todo!()\n    }\n    todo!()\n}\n`, `if let Some(x) = launch() {`],
    [`Swift availability`, 'src/One.swift', `func show() {\n    if #available(iOS 15, *) {\n        fatalError("not implemented")\n    }\n    fatalError("not implemented")\n}\n`],
    [`TypeScript for await`, 'src/one.ts', `export async function drain(s: AsyncIterable<Bag>): Promise<void> {\n  for await (const bag of s) {\n    throw new Error('not implemented');\n  }\n}\n`],
    [`type parameters with leading commas`, 'src/one.ts', `export function f<\n  T\n  , U\n>(a: T, b: U): void {\n  throw new Error('not implemented');\n}\n`],
    [`abstract method with an empty object type`, 'src/one.ts', `export abstract class A {\n  configure(options: {\n  });\n}\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`],
    [`JavaScript methods named as statements`, 'src/one.js', `export class P {\n  catch(onRejected = noop()) {\n    throw new Error('not implemented');\n  }\n  for(name) {\n    throw new Error('not implemented');\n  }\n}\n`],
    [`C# local declaration before a block`, 'src/One.cs', `class G\n{\n    public void M()\n    {\n        int size();\n        {\n        }\n        throw new NotImplementedException();\n    }\n}\n`],
    [`a comparison in a default after type parameters`, 'src/one.ts', `export function f<\n  T,\n>(a: T, small = (n: number) => n < 3): void {\n  launch();\n}\n`, `launch();`],
    [`C# query that makes an object`, 'src/One.cs', `class Z\n{\n    void Run()\n    {\n        var q =\n            from b in Old()\n            select new Bag(Compute(b))\n            {\n            };\n    }\n}\n`, `var q =`],
    [`C# object after ??`, 'src/One.cs', `class G\n{\n    public void M()\n    {\n        ?? new Foo(a)\n        {\n        }\n        throw new NotImplementedException();\n    }\n}\n`, `?? new Foo(a)`],
    [`C# object a query selects`, 'src/One.cs', `class G\n{\n    public void M()\n    {\n        select new Customer(c.Id)\n        {\n        }\n        throw new NotImplementedException();\n    }\n}\n`, `select new Customer(c.Id)`],
    [`C# condition of a filter`, 'src/One.cs', `class G\n{\n    public void M()\n    {\n        when Check(x)\n        {\n        }\n        throw new NotImplementedException();\n    }\n}\n`, `when Check(x)`],
    [`a long call with a typed arrow first`, 'src/one.ts', `register(\n  (x: number) => x,\n  launch(),\n  fire(),\n  a,\n  b,\n  c,\n  d,\n  e,\n  () => {\n    throw new Error('not implemented');\n  },\n);\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`, `register( (x: number) => x, launch(), fire(), a, b, c, d,`],
    [`C# and Java headers of many shapes`, 'src/One.cs', `public class G\n{\n    string? Find(string id)\n    {\n        throw new NotImplementedException();\n    }\n    async Task<Bag?> LoadAsync(string id, CancellationToken ct)\n    {\n        throw new NotImplementedException();\n    }\n    void Run([FromBody] Bag bag)\n    {\n        throw new NotImplementedException();\n    }\n}\n`],
    [`a function after a class that closed`, 'src/one.ts', `reg(class A {}, function () {\n  launch();\n});\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`, `launch();`],
    [`a class whose type parameter has an empty bound`, 'src/one.ts', `export class Bag<T extends {}, K = string> extends Base<{ id: T }> {\n  onOpen: () => void;\n}\n`, `onOpen: () => void;`],
  ]) if (line) adds({ [rel]: text }, line, why); else none({}, { [rel]: text }, why);
  // #637: declarations it refused, and one-line bodies that run code it let pass.
  for (const [why, rel, text, line] of [
    [`CommonJS names`, 'src/one.js', `function z() {\n  throw new Error('not implemented');\n}\nmodule.exports = { z };\nexports.y = z;\n`],
    [`CommonJS names over lines`, 'src/one.js', `function z() {\n  throw new Error('not implemented');\n}\nmodule.exports = {\n  z,\n};\n`],
    [`CommonJS with a call`, 'src/one.js', `module.exports = { z: launch() };\nexport function z() {\n  throw new Error('not implemented');\n}\n`, `module.exports = { z: launch() };`],
    [`CommonJS of a call`, 'src/one.js', `module.exports = launch();\nexport function z() {\n  throw new Error('not implemented');\n}\n`, `module.exports = launch();`],
    [`CommonJS with a value over lines`, 'src/one.ts', `module.exports = {\n  width: 55,\n};\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`, `width: 55,`],
    [`TypeScript class with a field on a line`, 'src/one.ts', `export class Config { name: string; }\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`],
    [`TypeScript enum with values on a line`, 'src/one.ts', `export enum Color { Red = "red", Green = "green" }\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`],
    [`TypeScript enum with a computed value on a line`, 'src/one.ts', `export enum Color { Red = pick(), Green = "green" }\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`, `export enum Color { Red = pick(), Green = "green" }`],
    [`TypeScript class with a value on a line`, 'src/one.ts', `export class Config { name: string; id = next(); }\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`, `export class Config { name: string; id = next(); }`],
    [`Java class with fields on a line`, 'src/main/java/One.java', `class Bag { int width; String origin; }\ninterface Z { void z(); }\n`],
    [`Kotlin suspend in an interface`, 'src/main/kotlin/One.kt', `interface Repo {\n    suspend fun load(id: Id): Bag\n    operator fun get(id: Id): Bag\n}\nfun z(): Int = TODO()\n`],
    [`Kotlin type alias`, 'src/main/kotlin/One.kt', `typealias Sizes = Map<String, Int>\nfun z(): Int = TODO()\n`],
    [`Swift enum cases`, 'src/One.swift', `enum Size: String {\n    case small\n    case large = "L", huge\n}\nindirect enum Tree {\n    case leaf(Int), node(Tree, Tree)\n    case run(() -> Void)\n}\nfunc z() -> Int {\n    fatalError("not implemented")\n}\n`],
    [`Swift call in an enum`, 'src/One.swift', `enum Size {\n    case small\n    static func boot() {\n        launch()\n    }\n}\nfunc z() -> Int {\n    fatalError("not implemented")\n}\n`, `launch()`],
    [`Rust enum with values on a line`, 'src/one.rs', `pub enum Level { Low = 1, High = 2 }\npub fn z() {\n    todo!()\n}\n`],
    [`Rust type aliases`, 'src/one.rs', `pub type Result<T> = std::result::Result<T, Error>;\ntype Hook = Box<dyn Fn(i32) -> i32>;\npub trait Bags {\n    type Item;\n    type Key: Ord;\n    unsafe fn raw(&self) -> Bag;\n}\npub fn z() {\n    todo!()\n}\n`],
    [`Swift computed property on a line`, 'src/One.swift', `struct Bag { var size: Int { items.count } }\nfunc z() -> Int {\n    fatalError("not implemented")\n}\n`, `struct Bag { var size: Int { items.count } }`],
    [`Swift deinit on a line`, 'src/One.swift', `class Boot { deinit { cleanup() } }\nfunc z() -> Int {\n    fatalError("not implemented")\n}\n`, `class Boot { deinit { cleanup() } }`],
    [`Swift protocol properties on a line`, 'src/One.swift', `protocol Sized { var size: Int { get } }\nstruct Bag { var size: Int; var origin: String }\nfunc z() -> Int {\n    fatalError("not implemented")\n}\n`],
    [`Kotlin lazy on a line`, 'src/main/kotlin/One.kt', `class Bag { val size by lazy { items.size } }\nfun z(): Int = TODO()\n`, `class Bag { val size by lazy { items.size } }`],
    [`Kotlin delegate on a line`, 'src/main/kotlin/One.kt', `class Bag { val size by cached(items) }\nfun z(): Int = TODO()\n`, `class Bag { val size by cached(items) }`],
    [`Kotlin class that delegates`, 'src/main/kotlin/One.kt', `class Bag(val b: Sized) : Sized by b { val width: Int }\nfun z(): Int = TODO()\n`],
    [`Rust function after a struct on a line`, 'src/one.rs', `struct Bag { items: Vec<Item> } fn boot() { launch() }\npub fn z() {\n    todo!()\n}\n`, `struct Bag { items: Vec<Item> } fn boot() { launch() }`],
    [`Kotlin init after a function on a line`, 'src/main/kotlin/One.kt', `class K { fun a() {} init { launch() } }\nfun z(): Int = TODO()\n`, `class K { fun a() {} init { launch() } }`],
    [`JavaScript call after a class on a line`, 'src/one.js', `class A {} launch()\nexport function z() {\n  throw new Error('not implemented');\n}\n`, `class A {} launch()`],
    [`JavaScript private method in a condition`, 'src/one.js', `export class A {\n  z(x) {\n    if (this.#check(x)) {\n    }\n    throw new Error('not implemented');\n  }\n}\n`, `if (this.#check(x)) {`],
    [`Rust enum of tuple and struct variants on a line`, 'src/one.rs', `pub enum Shape { Dot(u8), Circle { radius: f64 }, Wrap(Box<u8>), Square { side: f64 } }\npub fn z() {\n    todo!()\n}\n`],
    [`Rust function after an enum on a line`, 'src/one.rs', `enum Level { Low, High } fn boot() -> Result<A, B> { launch() }\npub fn z() {\n    todo!()\n}\n`, `enum Level { Low, High } fn boot() -> Result<A, B> { launch() }`],
    [`C# property with a body on a line`, 'src/One.cs', `class K { int Size { get { return Compute(); } } }\ninterface Z { void Z(); }\n`, `class K { int Size { get { return Compute(); } } }`],
    [`Swift property that observes on a line`, 'src/One.swift', `class K { var size: Int { didSet { launch() } } }\nfunc z() -> Int {\n    fatalError("not implemented")\n}\n`, `class K { var size: Int { didSet { launch() } } }`],
    [`CommonJS of a required module`, 'src/one.js', `module.exports = require('./boot');\nexport function z() {\n  throw new Error('not implemented');\n}\n`, `module.exports = require('./boot');`],
    [`TypeScript call after an enum on a line`, 'src/one.ts', `export enum Size { A } launch()\nexport function z(): void {\n  throw new Error('not implemented');\n}\n`, `export enum Size { A } launch()`],
    [`Swift call after a case`, 'src/One.swift', `case small; launch()\nfunc z() -> Int {\n    fatalError("not implemented")\n}\n`, `case small; launch()`],
    [`Rust alias and a call`, 'src/one.rs', `type A = B; launch();\npub fn z() {\n    todo!()\n}\n`, `type A = B; launch();`],
    [`JavaScript call of a name like a keyword`, 'src/one.js', `unsafe(launch);\nexport function z() {\n  throw new Error('not implemented');\n}\n`, `unsafe(launch);`],
  ]) if (line) adds({ [rel]: text }, line, why); else none({}, { [rel]: text }, why);
  // The same beside lines that were there.
  swap('src/One.cs', `class Z\n{\n    void Run()\n    {\n        var q =\n            from b in Old()\n            select b;\n    }\n}\n`, `            from b in Old()\n            select b;`, `            from b in Bags()\n            select b.Width;`, 'C#: a query line is no method header', 'from b in Bags()');
  none({ 'src/one.ts': `export function z(res: Response): void {\n  res.json({\n    error: 'not implemented',\n  });\n}\n` }, { 'src/one.ts': `export function z(res: Response): void {\n  res.status(501).json({\n    error: 'not implemented',\n  })\n}\n\nexport type Z = string;\n` }, 'TypeScript: a call around lines that were there');
  // A minified line that was there: each slash cost a read of the line so far, 8 s for this one.
  const MIN = 'a=b/c;'.repeat(80000);
  const from = Date.now();
  one({ 'src/min.js': `${MIN}\n` }, { 'src/min.js': `${MIN}\nlaunch();\n` }, 'a call after a minified line');
  assert.ok(Date.now() - from < 4000, `read at once, not in ${Math.round((Date.now() - from) / 1000)} s`);
  // A brace in a regular expression is none. Where the brackets do not add up, the added lines are read alone, as before #610.
  grow('src/sizer.ts', 'export const patterns = {\n  open: /\\{/,\n};\n\nexport interface Sizer {\n  size(origin: string): number;\n}\n', '  size(origin: string): number;\n', '  weigh(origin: string): number;\n', 'TypeScript: an interface after a brace in a regular expression');
  growBad('bags/bags.go', 'package bags\n\n#if A {\n}\n}\n\ntype Bag struct {\n\tWidth int\n}\n', '\tWidth int\n', '\tHeight int\n', 'a type in a file whose brackets do not add up is not known');
  grow(JAVA, 'package com.example;\n\npublic class Bag\n        implements Sized {\n    int width;\n}\n', '    int width;\n', '    int height;\n', 'Java: a class header over two lines');
  grow('app/bags.py', 'class Bag:\n    def label(self):\n        return """\nBag:\n"""\n\n    width: int\n', '    width: int\n', '    height: int\n', 'Python: a field after a string that is not indented');
  // Lines that were there cost no more for what they hold: 4 MB of unclosed quotes and of spaces, which took the first
  // version of this 12 s, and it grew with the file.
  const slow = `package bags\n\n${`x := ${'\\"'.repeat(990)}\n`.repeat(1000)}${`y := 1${' '.repeat(1900)}z\n`.repeat(1000)}\ntype Bag struct {\n\tWidth int\n}\n`;
  const start = Date.now();
  one({ 'bags/bags.go': slow }, { 'bags/bags.go': `${slow}launch()\n` }, 'a call after 4 MB of slow lines');
  assert.ok(Date.now() - start < 8000, `read at once, not in ${Math.round((Date.now() - start) / 1000)} s`);
  // An added line that starts with ++ is not git's line naming the next file.
  adds({ 'src/a.c': 'void f() {\n++ count;\n}\n' }, '++ count;', 'an added line git shows as +++');
  // Runtime code in a stub: commit is still code, and the finding names the commit and the line that made it so.
  const logic = one({ [JAVA]: OLD }, { [JAVA]: withMethod('    public int cabinBagSize(String origin) {\n        return origin.length() * 2;\n    }\n') }, 'Java: a real body');
  assert.match(logic, /"stub: T002" \(src\/main\/java\/com\/example\/BagRules\.java\)/, 'the finding names the commit and its files');
  assert.match(logic, /not read as a stub: it adds "return origin\.length\(\) \* 2;"/, 'and the line that is not a stub');
  one({}, { 'app/bags.py': 'def size(origin):\n    return len(origin) * 2\n' }, 'Python: a real body');
  one({ [JAVA]: OLD }, { [JAVA]: withMethod('    public int cabinBagSize(String origin) {\n        compute(origin,\n            2);\n        throw new UnsupportedOperationException();\n    }\n') }, 'Java: a call over two lines beside the signal');
  one({}, { 'src/config.js': 'export const config = {}\n' }, 'an assignment ending in braces is code');
  // CodeQL js/redos on PR #606: the Go import-block pattern backtracked exponentially on this line (1.2 s at 22 repeats).
  one({}, { 'bags/bags.go': `import(""${' ""'.repeat(40)}x\n` }, 'a pathological import line is read in linear time, and is code');
  one({ [JAVA]: OLD }, { [JAVA]: withMethod('    public int cabinBagSize(String origin) {\n        return compute(origin);\n    }\n    int compute(String o);\n') }, 'a return of a call is no signature');
  one({}, { 'src/load.js': 'use(promise);\nobject.freeze(x)\n' }, 'a call named use or on object is no declaration');
  one({}, { 'src/load.js': "export function load() {\n  promise.then(() => {\n    save(\n      1);\n    throw new Error('not implemented');\n  });\n}\n" }, 'a signal in a callback does not carry the code beside it');
  // Review of #606: a parenthesis inside a string opened a join that ran on over the next lines, and the signal on the
  // first one then covered the code after it; only a line that ends inside its parentheses is joined now.
  one({ [JAVA]: OLD }, { [JAVA]: withMethod('    public String label(String origin) {\n        log.warn("not implemented (yet");\n        return origin.trim();\n    }\n') }, 'a parenthesis in a string joins nothing: the return after it is code');
  one({}, { 'app/bags.py': "def size(origin):\n    note = 'not implemented ('\n    return len(origin) * 2\n" }, 'nor does one in a single-quoted string');
  // In JavaScript and TypeScript a line shaped like a bodyless signature is a call.
  one({}, { 'src/load.js': 'void launch(1);\n' }, 'JavaScript: a call after void is no signature');
  one({}, { 'src/app.ts': 'export default createApp(config);\n' }, 'TypeScript: an exported call is no signature');
  one({ [JAVA]: OLD }, { [JAVA]: withMethod('    private final Repo repo = new Repo();\n') }, 'a field with a value is code');
  one({}, { 'src/main/kotlin/Bag.kt': 'class Bag {\n    val width: Int = compute()\n}\n' }, 'a property with a value is code');
  // A line no stub holds (a minified file, a line of data) is code, with no pattern run on it: several are quadratic
  // on a line they do not match, the string one on an unclosed quote, and 0.9 MB of those took minutes (git show's
  // output past 64 MB is not read at all, and the commit is then code).
  const began = Date.now();
  one({}, { 'src/min.js': `"${'\\"'.repeat(450000)}\n` }, 'a 0.9 MB line is code');
  // Review of #608: so is a statement whose joined lines pass that length, though none of them does alone.
  const quotes = '\\"'.repeat(600);
  one({}, { 'bags/data.go': `f("${quotes}(\n${`${quotes},\n`.repeat(7)}`.repeat(60) }, 'joined lines past the length are code');
  assert.ok(Date.now() - began < 60000, `read at once, not in ${Math.round((Date.now() - began) / 1000)} s`);
  // A stub: commit that adds no line the check reads says so, not that it adds one.
  const bare = one({ 'src/a.js': 'a();\nb();\n' }, { 'src/a.js': 'a();\n' }, 'a stub: commit that only removes lines');
  assert.match(bare, /not read as a stub: it adds no not-implemented signal and no declaration, and a stub: commit holds/);
  // Frozen: a case added after this line would not be read.
  many(Object.freeze(cases)).forEach((r, i) => {
    const { why, line } = cases[i];
    if (line === undefined) { assert.deepEqual([r.problems, r.unchecked], [[], []], why); return; }
    const p = code(r, why);
    assert.ok(p.includes(`it adds "${line}"`), `${why}: ${p}`);
  });
});

// #606: test-writer wrote a new test class for T005, which the task did not name, and put FR-004 there; the cited-ID check
// read only the three files T005 named and refused the RED, and the only way past was a comment in a named file. The
// test files that came with the task's tick (its commit, or the working tree while the tick is uncommitted) hold its IDs
// too; a test file that did not come with it still does not.
test('drift (#606): a cited ID held by a test file committed with the task\'s tick, not named by the task, counts', () => {
  const TASKS = '- [ ] T005 [US1] Tests for FR-004 and FR-008 in `src/test/java/app/RoutesTest.java`\n';
  const NAMED = 'src/test/java/app/RoutesTest.java';
  const NEW = 'src/test/java/app/CabinBagTest.java';
  const mk = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skdrift-tick-'));
    const put = (rel, text) => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
    const commit = (m, files) => { for (const [rel, text] of Object.entries(files)) put(rel, text); git(dir, 'add', '-A'); git(dir, 'commit', '-qm', m); };
    initRepo(dir, '-b', 'main');
    commit('root', { 'README.md': '# app\n', [NAMED]: 'class RoutesTest {}\n', 'specs/017-bags/tasks.md': `# Tasks\n\n${TASKS}` });
    return { dir, put, commit, ticked: { 'specs/017-bags/tasks.md': `# Tasks\n\n${TASKS.replace('[ ]', '[X]')}` } };
  };
  const opts = { feature: 'specs/017-bags' };
  // Committed together with the tick, as test-writer's commit does.
  const a = mk();
  a.commit('test: failing tests for 017 (T005)', { ...a.ticked, [NAMED]: 'class RoutesTest {} // 017 FR-008\n', [NEW]: '// 017 FR-004\nclass CabinBagTest {}\n' });
  assert.deepEqual(drift(a.dir, opts).problems, [], 'held by the new class committed with the tick');
  // The tick not committed yet: the working tree's new test files count.
  const b = mk();
  b.put('specs/017-bags/tasks.md', b.ticked['specs/017-bags/tasks.md']);
  b.put(NAMED, 'class RoutesTest {} // 017 FR-008\n');
  b.put(NEW, '// 017 FR-004\nclass CabinBagTest {}\n');
  assert.deepEqual(drift(b.dir, opts).problems, [], 'held by an untracked new class while the tick is uncommitted');
  // A test file that came in another commit does not hold the task's ID, and the finding says what it read.
  const c = mk();
  c.commit('older test', { [NEW]: '// 017 FR-004\nclass CabinBagTest {}\n' });
  c.commit('test: failing tests for 017 (T005)', { ...c.ticked, [NAMED]: 'class RoutesTest {} // 017 FR-008\n', 'src/test/java/app/OtherTest.java': '// 017 FR-008\n' });
  assert.deepEqual(drift(c.dir, opts).problems, [`specs/017-bags/tasks.md T005: FR-004 is in none of ${NAMED}, nor in src/test/java/app/OtherTest.java, committed with its tick`]);
  // The tick's files hold an ID only on a line naming this feature or none, as a named file does.
  const d = mk();
  d.commit('test: failing tests for 017 (T005)', { ...d.ticked, 'specs/016-old/spec.md': '# 016\n', [NAMED]: 'class RoutesTest {} // 017 FR-008\n', [NEW]: '// 016 FR-004\n' });
  assert.equal(drift(d.dir, opts).problems.length, 1, 'a line naming another feature holds nothing');
  // Review of #606. A named file that holds the ID on another feature's line (every feature has an FR-004) does not stop
  // the tick's files from being read.
  const e = mk();
  e.commit('test: failing tests for 017 (T005)', { ...e.ticked, 'specs/016-old/spec.md': '# 016\n', [NAMED]: 'class RoutesTest {} // 017 FR-008\n// 016 FR-004\n', [NEW]: '// 017 FR-004\nclass CabinBagTest {}\n' });
  assert.deepEqual(drift(e.dir, opts).problems, [], 'held by the new class though a named file holds it for 016');
  // The tick is found as the check reads a task line: by the whole ID (T100 is not T1000) and with any space after the box.
  const f = mk();
  const two = (a, b) => `# Tasks\n\n- [${a}]  T100 Tests for FR-004 in \`${NAMED}\`\n- [${b}] T1000 Tests for FR-008 in \`${NAMED}\`\n`;
  f.commit('tasks', { 'specs/017-bags/tasks.md': two(' ', ' ') });
  f.commit('test: T1000', { 'specs/017-bags/tasks.md': two(' ', 'X'), [NAMED]: 'class RoutesTest {} // 017 FR-008\n', 'src/test/java/app/OtherTest.java': '// 017 FR-004\n' });
  f.commit('test: T100', { 'specs/017-bags/tasks.md': two('X', 'X'), [NEW]: '// nothing\n' });
  assert.deepEqual(drift(f.dir, opts).problems, [`specs/017-bags/tasks.md T100: FR-004 is in none of ${NAMED}, nor in ${NEW}, committed with its tick`]);
  // A project in a subdirectory of its git repository: git's paths are read relative to it.
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'skdrift-sub-'));
  const inApp = (m, files) => {
    for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(top, 'app', rel)), { recursive: true }); fs.writeFileSync(path.join(top, 'app', rel), text); }
    git(top, 'add', '-A'); git(top, 'commit', '-qm', m);
  };
  initRepo(top, '-b', 'main');
  inApp('root', { [NAMED]: 'class RoutesTest {}\n', 'specs/017-bags/tasks.md': `# Tasks\n\n${TASKS}` });
  inApp('test: failing tests for 017 (T005)', { ...e.ticked, [NAMED]: 'class RoutesTest {} // 017 FR-008\n', [NEW]: '// 017 FR-004\nclass CabinBagTest {}\n' });
  assert.deepEqual(drift(path.join(top, 'app'), opts).problems, [], 'the tick\'s commit is read from a subdirectory');
  fs.writeFileSync(path.join(top, 'app', NEW), '// nothing\n');
  git(top, 'commit', '-qam', 'the class loses the ID');
  fs.writeFileSync(path.join(top, 'app', 'specs/017-bags/tasks.md'), `# Tasks\n\n${TASKS.replace('[ ]', '[X]').replace('T005', 'T006')}`);
  fs.writeFileSync(path.join(top, 'app', NEW), '// 017 FR-004\n');
  assert.deepEqual(drift(path.join(top, 'app'), opts).problems, [], 'and so is the working tree, for a tick not committed yet');
  // A file that came with an uncommitted tick is not called committed.
  const h = mk();
  h.put('specs/017-bags/tasks.md', h.ticked['specs/017-bags/tasks.md']);
  h.put(NAMED, 'class RoutesTest {} // 017 FR-008\n');
  h.put(NEW, '// nothing\n');
  assert.deepEqual(drift(h.dir, opts).problems, [`specs/017-bags/tasks.md T005: FR-004 is in none of ${NAMED}, nor in ${NEW}, changed with its uncommitted tick`]);
  // A shallow clone's boundary commit lists every file of the tree, so which came with the tick cannot be told there:
  // unchecked, as a path it cannot place is (#572), and never a pass on an ID any test file of the tree holds.
  const s = mk();
  s.commit('older test', { 'src/test/java/app/OtherTest.java': '// 017 FR-004\n' });
  s.commit('test: failing tests for 017 (T005)', { ...s.ticked, [NAMED]: 'class RoutesTest {} // 017 FR-008\n' });
  assert.deepEqual(drift(s.dir, opts).problems, [`specs/017-bags/tasks.md T005: FR-004 is in none of ${NAMED}`], 'a finding in the whole clone');
  const shallow = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skdrift-tick-shallow-')), 'c');
  assert.equal(spawnSync('git', ['clone', '-c', `core.hooksPath=${NO_HOOKS}`, '-q', '--depth', '1', `file://${s.dir.replace(/\\/g, '/')}`, shallow], { encoding: 'utf8' }).status, 0);
  const cut = drift(shallow, opts);
  assert.deepEqual([cut.problems, cut.unchecked], [[], ["specs/017-bags/tasks.md T005: can't tell which test files came with its tick, so whether one holds FR-004: shallow clone, whose history stops at its boundary; run git fetch --unshallow to check it"]]);
});

test('#496: tools/drift.mjs CLI accepts --spec and --feature flags and reports r.unchecked warnings; full-run.yml passes --allow-scripts', () => {
  const dir = repo('- [X] T001 Test FR-001 in `test/sum.test.js`\n', {
    'specs/001-sum/spec.md': '- **FR-001**: adds.\n- **FR-002**: empty.\n',
    'specs/002-other/tasks.md': '- [X] T001 Test FR-009 in `test/missing.test.js`\n',
    'test/sum.test.js': "test('001 FR-001 adds', () => {});\n",
  });
  const cli = (...a) => spawnSync(process.execPath, [TOOL, ...a], { encoding: 'utf8' });

  // 1. --feature scopes CLI check to specs/001-sum (ignoring specs/002-other's missing test file)
  const scoped = cli('--feature', 'specs/001-sum', dir);
  assert.equal(scoped.status, 0, scoped.stdout + scoped.stderr);
  assert.match(scoped.stdout, /1 test task in 1 feature checked, no drift/);

  // 2. --spec + --feature catches spec-level missing FR-002
  const specCheck = cli('--spec', '--feature', 'specs/001-sum', dir);
  assert.equal(specCheck.status, 1, specCheck.stdout + specCheck.stderr);
  assert.match(specCheck.stdout, /specs\/001-sum\/spec\.md FR-002: no test names it with 001/);

  // 3. r.unchecked is printed and exits 1 when --spec is passed on a spec whose FR format DEFINED cannot parse
  const uncheckedDir = repo('- [X] T001 implement\n', {
    'specs/001-sum/spec.md': '# Spec\n\n| ID | Req |\n|---|---|\n| FR-001 | adds |\n',
    'test/sum.test.js': '// none\n',
  });
  const unch = cli('--spec', uncheckedDir);
  assert.equal(unch.status, 1, unch.stdout + unch.stderr);
  assert.match(unch.stdout, /names FR-001 but defines none/);

  // 4. .github/workflows/full-run.yml includes --allow-scripts=@anthropic-ai/claude-code
  const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'full-run.yml'), 'utf8');
  assert.match(wf, /npm install -g --allow-scripts=@anthropic-ai\/claude-code /);
});
