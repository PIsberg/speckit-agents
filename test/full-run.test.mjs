// Run: npm test (or node tools/test.mjs test/full-run.test.mjs)
// tools/full-run.mjs drives a whole /speckit-team run with real models for the full-run workflow
// (#46). No test here calls a model: they build the scratch repo, judge synthetic run states, and
// read the workflow, so what CI pays for is checked by what it would check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEAM_PRESETS, dropDuplicateGates, teamStops, answer, args, buildRepo, checkRun, firstPrompt, installArgs, newMarker, outProblem, preflightProblem, runFailures, runTurns, shadowingSkills, tempOutProblem, trustFolder, turnError } from '../tools/full-run.mjs';
import { initRepo } from './hook-helpers.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const git = (cwd, ...args) => spawnSync('git', args, { cwd, encoding: 'utf8' });

test('full run: the scratch repo is a committed Spec Kit repo with the fixture, whose own tests pass (#46)', () => {
  const repo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-')), 'repo');
  const { request } = buildRepo(repo);
  for (const f of ['.specify/templates/spec-template.md', '.specify/templates/tasks-template.md', '.specify/init-options.json',
    '.claude/skills/speckit-specify/SKILL.md', '.claude/skills/speckit-plan/SKILL.md', '.claude/skills/speckit-tasks/SKILL.md',
    '.specify/memory/constitution.md', 'CLAUDE.md', 'package.json']) {
    assert.ok(fs.existsSync(path.join(repo, f)), `${f} is in the scratch repo`);
  }
  assert.ok(!fs.existsSync(path.join(repo, '.specify', 'feature.json')), 'no feature is active at the start');
  assert.ok(!fs.existsSync(path.join(repo, 'specs')), 'and none is written');
  assert.doesNotMatch(fs.readFileSync(path.join(repo, '.specify/memory/constitution.md'), 'utf8'), /\[PRINCIPLE_1_NAME\]/, 'the constitution is a real one, not the template');
  assert.match(request, /\S/, 'the feature request is not empty');
  assert.equal(git(repo, 'status', '--short').stdout, '', 'everything is committed');
  assert.equal(git(repo, 'rev-list', '--count', 'HEAD').stdout.trim(), '1');
  assert.equal(git(repo, 'branch', '--show-current').stdout.trim(), 'main');
  // Without NODE_TEST_CONTEXT, which would make the nested runner report here and exit 0 regardless.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT'));
  const t = spawnSync(process.execPath, ['--test'], { cwd: repo, encoding: 'utf8', env });
  assert.equal(t.status, 0, t.stdout + t.stderr);
});

// A finished run as the hook and the transcript leave it, with one thing changed per case.
function state({ verdict = 'PASS', word = 'APPROVED', tasks = '- [x] T001 Write the test\n- [X] T002 Make it pass\n', testsPass = true,
  launches = [{ type: 'product-owner', background: false }], waits = 0, feature = 'specs/001-sum' } = {}) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-state-'));
  initRepo(repo);
  const dir = path.join(repo, '.git', 'speckit-team');
  if (verdict) { fs.mkdirSync(path.join(dir, 'verdicts'), { recursive: true }); fs.writeFileSync(path.join(dir, 'verdicts', '001-sum.json'), JSON.stringify({ verdict, feature })); }
  if (word) { fs.mkdirSync(path.join(dir, 'ends'), { recursive: true }); fs.writeFileSync(path.join(dir, 'ends', '001-sum.json'), JSON.stringify({ word, feature })); }
  if (tasks !== null) { fs.mkdirSync(path.join(repo, feature), { recursive: true }); fs.writeFileSync(path.join(repo, feature, 'tasks.md'), `# Tasks\n\n${tasks}`); }
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'x', type: 'module', scripts: { test: 'node --test' } }));
  fs.mkdirSync(path.join(repo, 'test'));
  fs.writeFileSync(path.join(repo, 'test', 'a.test.js'), `import test from 'node:test';\ntest('a', () => { ${testsPass ? '' : 'throw new Error("red");'} });\n`);
  return { repo, usage: { main: { launches, waits } } };
}
// A resumed session's total_cost_usd counts every turn so far, so a run costs its last turn's figure.
// The leak check's inputs default to a clean run: the marker was sent, and one agent transcript lacks it.
const MARKER = 'LEAK-0123456789abcdef';
const failures = (s, costs = [0.5, 1.5], maxCost = 6, leak = {}) => checkRun({ repo: s.repo, usage: s.usage, costs, maxCost,
  marker: MARKER, markerSent: true, agentTexts: [{ file: 'agent-a.jsonl', text: '{"prompt":"T001: go"}' }], ...leak });

test('full run: a run that passed every check reports no failure (#46)', () => {
  assert.deepEqual(failures(state()), []);
});

test('full run: each check the issue names fails on its own (#46)', () => {
  const cases = [
    [state({ verdict: 'FAIL' }), /audit/i],
    [state({ verdict: null }), /audit/i],
    [state({ word: 'REJECTED' }), /spec-gatekeeper/],
    [state({ word: null }), /spec-gatekeeper/],
    [state({ tasks: '- [x] T001 Write the test\n- [ ] T002 Make it pass\n' }), /T002/],
    [state({ tasks: null }), /tasks\.md/],
    [state({ testsPass: false }), /npm test/],
    [state({ launches: [{ type: 'architect', background: true }] }), /background/],
    [state({ launches: [] }), /no agent/i],
    [state({ waits: 2 }), /wait/i],
  ];
  for (const [s, why] of cases) {
    const f = failures(s);
    assert.equal(f.length, 1, `${why}: ${JSON.stringify(f)}`);
    assert.match(f[0], why);
  }
  assert.deepEqual(failures(state(), [3.5, 5.5], 6), [], 'the turns are not added up: $5.50 is the run');
  const over = failures(state(), [3.5, 6.5], 6);
  assert.equal(over.length, 1);
  assert.match(over[0], /\$6\.50.*\$6/);
});

test('full run: the workflow runs only by hand, weekly or on the e2e label, on Linux, never for a fork, and keeps the transcripts of a failed run (#46)', () => {
  const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'full-run.yml'), 'utf8');
  assert.match(wf, /^ {2}workflow_dispatch:/m);
  assert.match(wf, /^ {2}schedule:\n {4}- cron: /m);
  assert.match(wf, /^ {2}pull_request:\n {4}types: \[labeled\]/m);
  assert.doesNotMatch(wf, /pull_request_target/, 'a fork never gets the secret');
  assert.doesNotMatch(wf, /^ {2}push:/m, 'no run on every push: each costs $2 to $4');
  assert.match(wf, /github\.event\.label\.name == 'e2e'/);
  assert.match(wf, /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/);
  assert.match(wf, /vars\.FULL_RUN_ENABLED == 'true'/, 'skipped, not green, until the owner turns it on');
  assert.match(wf, /runs-on: ubuntu-latest/);
  assert.doesNotMatch(wf, /macos|windows/i);
  assert.match(wf, /ANTHROPIC_API_KEY: \$\{\{ secrets\.ANTHROPIC_API_KEY \}\}/);
  assert.match(wf, /node tools\/full-run\.mjs /);
  assert.match(wf, /MODEL: \$\{\{ inputs\.model \|\| 'sonnet' \}\}/, "the main session's model is an input; the agents keep their own");
  assert.match(wf, /--model "\$MODEL" --max-cost "\$MAX_COST"/);
  assert.doesNotMatch(wf, /run:.*\$\{\{ inputs\./, 'an input never goes into a script\'s text');
  assert.match(wf, /if: failure\(\)\n\s+uses: actions\/upload-artifact@[0-9a-f]{40}/);
  assert.doesNotMatch(wf, /retry|continue-on-error/i, 'a retry would hide a real regression');
  assert.match(wf, /@anthropic-ai\/claude-code@\$\(node -p "require\('\.\/package\.json'\)\.config\.claudeCode"\)/, 'the Claude Code version the test job pins, from package.json');
});

// The skill passes an agent only what its Inputs list, never the conversation (README, "Handoffs are lossy
// on purpose"). Only a real model decides what goes into a launch prompt, so the full run sends a marker
// in its answers marked as not for any agent, and fails if an agent's transcript holds it (the
// parent-only marker of google/elephant-goldfish-model's tests/integration/test_claude.py).
test('full run: the answers carry a parent-only marker, new each run, that no agent may receive', () => {
  const [a, b] = [newMarker(), newMarker()];
  assert.match(a, /^LEAK-[0-9a-f]{16}$/);
  assert.notEqual(a, b, 'a new marker each run, so an old transcript cannot satisfy the check');
  const text = answer(a);
  assert.ok(text.includes(a), 'the answer carries the marker');
  assert.match(text, /not for any agent/, 'and says it is not for any agent');
  assert.match(text, /^Full team. I approve the spec, the plan and the tasks, and I take every recommended option./, 'the answer itself is unchanged');
});

test('full run: the leak check fails on the marker in an agent transcript, and never passes on nothing', () => {
  const leaked = failures(state(), undefined, undefined, { agentTexts: [{ file: 'agent-a.jsonl', text: 'x' }, { file: 'agent-b.jsonl', text: `T001: go. ${MARKER}` }] });
  assert.equal(leaked.length, 1, JSON.stringify(leaked));
  assert.match(leaked[0], /marker/);
  assert.match(leaked[0], /agent-b.jsonl/, 'names the transcript it reached');
  assert.doesNotMatch(leaked[0], /agent-a/);
  const none = failures(state(), undefined, undefined, { agentTexts: [] });
  assert.equal(none.length, 1, JSON.stringify(none));
  assert.match(none[0], /no agent transcript/);
  const unsent = failures(state(), undefined, undefined, { markerSent: false });
  assert.equal(unsent.length, 1, JSON.stringify(unsent));
  assert.match(unsent[0], /never sent/);
});

// --login runs on the owner's own Claude Code login instead of an API key: the team goes into the
// scratch repo's .claude/ (project agents override installed ones) and the repo gets folder trust in
// the owner's .claude.json for the run, without which Claude Code skips the agents' hooks (README,
// "Troubleshooting"). The live checks of 2026-10-24 needed a hand-written driver for this.
test('full run: --login is a flag without a value, and --out is still required', () => {
  assert.deepEqual(args(['--login', '--out', 'x', '--max-cost', '3']), { model: 'sonnet', maxCost: 3, maxTurns: 8, login: true, sideBySide: false, twoSlices: false, skillAgents: false, hybrid: false, case: 'clean', claim: false, teamRoot: ROOT, constitution: null, largeSlices: false, models: null, team: null, request: null, draft: null, out: path.resolve('x') });
  assert.equal(args(['--out', 'x']).login, false);
  assert.throws(() => args(['--login']), /usage/);
  assert.throws(() => args(['--out', 'x', '--nope', '1']), /unknown argument --nope/);
});

test('full run: folder trust is added for the run, and its undo removes only that entry, keeping what changed meanwhile', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-trust-'));
  const conf = path.join(dir, '.claude.json');
  const repo = path.join(dir, 'scratch', 'repo');
  const key = repo.split(path.sep).join('/');
  fs.writeFileSync(conf, JSON.stringify({ numStartups: 4, projects: { 'C:/other': { hasTrustDialogAccepted: true } } }));
  const undo = trustFolder(conf, repo);
  const during = JSON.parse(fs.readFileSync(conf, 'utf8'));
  assert.deepEqual(during.projects[key], { hasTrustDialogAccepted: true });
  assert.equal(during.numStartups, 4);
  // Claude Code rewrites the file while the run goes on; the undo must not put the old copy back.
  fs.writeFileSync(conf, JSON.stringify({ ...during, numStartups: 9 }));
  undo();
  const after = JSON.parse(fs.readFileSync(conf, 'utf8'));
  assert.equal(after.numStartups, 9, 'a change made during the run survives the undo');
  assert.deepEqual(after.projects, { 'C:/other': { hasTrustDialogAccepted: true } }, 'only the run\'s entry is gone');
  // A folder already trusted stays trusted.
  fs.writeFileSync(conf, JSON.stringify({ projects: { [key]: { hasTrustDialogAccepted: true, x: 1 } } }));
  trustFolder(conf, repo)();
  assert.deepEqual(JSON.parse(fs.readFileSync(conf, 'utf8')).projects[key], { hasTrustDialogAccepted: true, x: 1 });
});

// #260: after the 2026-11-01 sweep one undone entry was back, though its undo had found and deleted it: a
// process wrote the file again from a copy read before the undo. A writer that does that shortly after
// the undo is caught by the undo's checks, which delete the entry again and say so.
test('full run: an entry written back after the undo is removed again by its later checks (#260)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-trust-'));
  const conf = path.join(dir, '.claude.json');
  const repo = path.join(dir, 'scratch', 'repo');
  const key = repo.split(path.sep).join('/');
  fs.writeFileSync(conf, JSON.stringify({ numStartups: 4, projects: {} }));
  const undo = trustFolder(conf, repo);
  // The stale copy a writer holds, read while the run's entry was there.
  const stale = fs.readFileSync(conf, 'utf8');
  assert.ok(JSON.parse(stale).projects[key]);
  // A process that writes the stale copy back 300 ms after the entry is gone. The undo blocks this one.
  const writer = `const fs = require('fs'); const [f, k, s] = process.argv.slice(1);
    const gone = () => { try { return !JSON.parse(fs.readFileSync(f, 'utf8')).projects?.[k]; } catch { return false; } };
    const t = setInterval(() => { if (gone()) { clearInterval(t); setTimeout(() => { fs.writeFileSync(f, s); process.exit(0); }, 300); } }, 10);
    setTimeout(() => process.exit(2), 20000);`;
  const { spawn } = await import('node:child_process');
  const child = spawn(process.execPath, ['-e', writer, conf, key, stale]);
  const exited = new Promise((done) => child.on('exit', done));
  await new Promise((r) => setTimeout(r, 300));
  const errors = [];
  const realError = console.error;
  console.error = (m) => errors.push(String(m));
  try { undo({ recheck: [1500] }); } finally { console.error = realError; }
  assert.equal(await exited, 0, 'the writer wrote its copy back');
  assert.equal(JSON.parse(fs.readFileSync(conf, 'utf8')).projects[key], undefined, 'the entry written back is gone');
  assert.match(errors.join('\n'), /trust for .* came back after its undo; removed again/);
});

// #260, the second way an entry stays: a run stopped from outside never reaches its undo (2026-11-11: Claude
// Code killed a --login run under memory pressure, and its scratch repo stayed trusted in ~/.claude.json).
// Each entry a run adds is kept, with the run's pid, in a ledger beside the config; the next run removes the
// entries of pids that are gone.
function stoppedRun(conf, repo) {
  const mod = new URL('../tools/full-run.mjs', import.meta.url).href;
  const code = `const m = await import(${JSON.stringify(mod)}); m.trustFolder(process.argv[1], process.argv[2]);`;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code, conf, repo], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
}
function quiet(fn) {
  const errors = [];
  const real = console.error;
  console.error = (m) => errors.push(String(m));
  try { return { value: fn(), errors: errors.join('\n') }; } finally { console.error = real; }
}
test('full run: the next run removes the trust entry of a run that was stopped before its undo, and says so (#260)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-trust-'));
  const conf = path.join(dir, '.claude.json');
  const [a, b] = ['a', 'b'].map((n) => path.join(dir, n, 'repo'));
  const k = (p) => p.split(path.sep).join('/');
  fs.writeFileSync(conf, JSON.stringify({ numStartups: 4, projects: { 'C:/other': { hasTrustDialogAccepted: true } } }));
  stoppedRun(conf, a);
  assert.ok(JSON.parse(fs.readFileSync(conf, 'utf8')).projects[k(a)], 'the stopped run left its entry');
  const { value: undo, errors } = quiet(() => trustFolder(conf, b));
  const during = JSON.parse(fs.readFileSync(conf, 'utf8'));
  assert.deepEqual(Object.keys(during.projects).sort(), ['C:/other', k(b)].sort(), 'the stopped run\'s entry is gone, the user\'s and this run\'s are there');
  assert.match(errors, /trust for .*a\/repo was left by a run that ended without its undo \(pid \d+\); removed/);
  undo();
  assert.deepEqual(JSON.parse(fs.readFileSync(conf, 'utf8')).projects, { 'C:/other': { hasTrustDialogAccepted: true } });
  assert.equal(fs.existsSync(`${conf}.speckit-trust.json`), false, 'an empty ledger is removed');
});

test('full run: a run on the folder a stopped run left trusted still removes the entry at its end (#260)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-trust-'));
  const conf = path.join(dir, '.claude.json');
  const repo = path.join(dir, 'out', 'repo');
  fs.writeFileSync(conf, JSON.stringify({ projects: {} }));
  stoppedRun(conf, repo);
  const { value: undo } = quiet(() => trustFolder(conf, repo));
  assert.ok(JSON.parse(fs.readFileSync(conf, 'utf8')).projects[repo.split(path.sep).join('/')], 'trusted for this run');
  undo();
  assert.deepEqual(JSON.parse(fs.readFileSync(conf, 'utf8')).projects, {});
});

test('full run: the entry of a run still going is left alone, and a ledger that does not parse removes nothing (#260)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-trust-'));
  const conf = path.join(dir, '.claude.json');
  const [a, b] = ['a', 'b'].map((n) => path.join(dir, n, 'repo'));
  const k = (p) => p.split(path.sep).join('/');
  fs.writeFileSync(conf, JSON.stringify({ projects: {} }));
  // This process is the run still going.
  const undoA = trustFolder(conf, a);
  const { value: undoB, errors } = quiet(() => trustFolder(conf, b));
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(conf, 'utf8')).projects).sort(), [k(a), k(b)].sort());
  assert.equal(errors, '');
  undoA(); undoB();
  assert.deepEqual(JSON.parse(fs.readFileSync(conf, 'utf8')).projects, {});
  stoppedRun(conf, a);
  fs.writeFileSync(`${conf}.speckit-trust.json`, '[{"key": ');
  quiet(() => trustFolder(conf, b))
    .value();
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(conf, 'utf8')).projects), [k(a)], 'nothing is removed on a ledger that cannot be read');
});

test('full run: runs started together each keep their trust entry, as tools/eval.mjs runs in parallel need', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-trust-'));
  const conf = path.join(dir, '.claude.json');
  fs.writeFileSync(conf, JSON.stringify({ numStartups: 4, projects: {} }));
  // The children stand in for runs still going, though they exit, so they keep no ledger (`ledger: null`):
  // with one, a child still going would take an exited child's entries for a stopped run's and remove them.
  // Eight processes that wait for the same instant, then each trust 25 repos of their own: on 2026-11-01
  // eight eval processes started at once left 3 of 8 entries, the rest lost to each other's read-modify-write.
  const at = Date.now() + 1500;
  const mod = new URL('../tools/full-run.mjs', import.meta.url).href;
  const repos = Array.from({ length: 8 }, (_, i) => path.join(dir, `run${i}`));
  const all = repos.flatMap((r) => Array.from({ length: 25 }, (_, j) => path.join(r, `repo${j}`)));
  const code = `const m = await import(${JSON.stringify(mod)}); while (Date.now() < ${at}); for (let j = 0; j < 25; j++) m.trustFolder(process.argv[1], process.argv[2] + '/repo' + j, { ledger: null });`;
  const { spawn } = await import('node:child_process');
  const codes = await Promise.all(repos.map((r) => new Promise((done) => spawn(process.execPath, ['--input-type=module', '-e', code, conf, r]).on('exit', done))));
  assert.deepEqual(codes, repos.map(() => 0));
  const after = JSON.parse(fs.readFileSync(conf, 'utf8'));
  assert.deepEqual(Object.keys(after.projects).sort(), all.map((r) => r.split(path.sep).join('/')).sort(), 'every run kept its entry');
  assert.equal(after.numStartups, 4);
  assert.equal(fs.existsSync(`${conf}.lock`), false, 'the lock is released');
});

// #262: on Windows a mkdir of the lock folder while another process is removing it fails with EPERM, not
// EEXIST (seen: 4 of 384 children in 48 sets of 8 started together; CI windows-latest on main after #252).
// That is the lock being held, so the run waits for it instead of stopping.
test('full run: an EPERM or EACCES taking the lock is waited out like a held lock (#262)', () => {
  for (const code of ['EPERM', 'EACCES']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-trust-'));
    const conf = path.join(dir, '.claude.json');
    fs.writeFileSync(conf, JSON.stringify({ projects: {} }));
    const real = fs.mkdirSync;
    let refused = 0;
    fs.mkdirSync = (p, ...rest) => {
      if (p === `${conf}.lock` && refused < 2) { refused++; throw Object.assign(new Error(`${code}: operation not permitted, mkdir '${p}'`), { code }); }
      return real(p, ...rest);
    };
    try {
      trustFolder(conf, path.join(dir, 'repo'));
    } finally { fs.mkdirSync = real; }
    assert.equal(refused, 2, code);
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(conf, 'utf8')).projects), [path.join(dir, 'repo').split(path.sep).join('/')], code);
    assert.equal(fs.existsSync(`${conf}.lock`), false, `${code}: the lock is released`);
  }
});

test('full run: a .claude.json that does not parse is never overwritten, so a half-written file cannot cost the user their config', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-trust-'));
  const conf = path.join(dir, '.claude.json');
  const repo = path.join(dir, 'scratch', 'repo');
  // What a read sees while Claude Code is rewriting the file: the start of the user's config, cut off.
  const torn = '{"numStartups": 4, "projects": {"C:/other": {"hasTrust';
  fs.writeFileSync(conf, torn);
  assert.throws(() => trustFolder(conf, repo, { retries: 2, waitMs: 1 }), /does not parse/);
  assert.equal(fs.readFileSync(conf, 'utf8'), torn, 'the file is left as it was');
  // A file that parses again on a later read is trusted as usual, the user's keys kept.
  let reads = 0;
  const read = () => (++reads < 2 ? torn : JSON.stringify({ numStartups: 4 }));
  trustFolder(conf, repo, { retries: 3, waitMs: 1, read });
  const after = JSON.parse(fs.readFileSync(conf, 'utf8'));
  assert.equal(after.numStartups, 4);
  assert.equal(after.projects[repo.split(path.sep).join('/')].hasTrustDialogAccepted, true);
  // No file at all is a fresh config, not a torn one.
  fs.rmSync(conf);
  trustFolder(conf, repo)();
  assert.deepEqual(JSON.parse(fs.readFileSync(conf, 'utf8')).projects, {});
});

test('full run: without an API key it stops before writing anything and names --login', () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-nokey-')), 'run');
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ANTHROPIC_API_KEY'));
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'full-run.mjs'), '--out', out], { env, encoding: 'utf8' });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /ANTHROPIC_API_KEY is not set.*--login/);
  assert.ok(!fs.existsSync(out), 'nothing written');
});

// main() starts by removing --out, to build the scratch repo in a clean folder. Until 2026-12-08 it removed whatever
// the path named: "--out ." typed in a checkout was the checkout, and a --draft kept in the folder went with it.
test('full run: --out is removed only when it is new, empty, or holds nothing but what a run writes', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-out-'));
  assert.equal(outProblem(path.join(tmp, 'new')), null, 'no such folder yet');
  const empty = path.join(tmp, 'empty');
  fs.mkdirSync(empty);
  assert.equal(outProblem(empty), null);
  // Everything a run, or tools/eval.mjs around it, leaves in the folder.
  const former = path.join(tmp, 'former');
  fs.mkdirSync(path.join(former, 'repo', '.git'), { recursive: true });
  fs.mkdirSync(path.join(former, 'cfg'));
  for (const f of ['run.json', 'full-run.log', 'patch-draft.patch']) fs.writeFileSync(path.join(former, f), 'x');
  assert.equal(outProblem(former), null, 'a former run is replaced');

  const mine = path.join(tmp, 'mine');
  fs.mkdirSync(path.join(mine, 'repo'), { recursive: true });
  fs.writeFileSync(path.join(mine, 'notes.md'), 'keep');
  assert.match(outProblem(mine), /^--out .*mine holds notes\.md, which no run wrote, and a run starts by removing the folder/);
  for (const f of ['a.txt', 'b.txt', 'c.txt', 'd.txt']) fs.writeFileSync(path.join(mine, f), '');
  assert.match(outProblem(mine), /holds a\.txt, b\.txt, c\.txt and 2 more, which no run wrote/, 'a long list is cut');
  assert.match(outProblem(path.join(mine, 'notes.md')), /notes\.md is a file, not a folder/);
  // A draft inside the folder would be removed before it is read.
  const draft = path.join(former, 'patch-draft.patch');
  assert.match(outProblem(former, { draft }), /^--draft .*patch-draft\.patch is inside --out .*former, which the run removes before it reads the draft/);
  assert.equal(outProblem(empty, { draft }), null, 'a draft elsewhere is fine');

  // The command line refuses before anything else, the key included, and removes nothing.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'ANTHROPIC_API_KEY'));
  const cli = (...a) => spawnSync(process.execPath, [path.join(ROOT, 'tools', 'full-run.mjs'), ...a], { env, encoding: 'utf8' });
  const r = cli('--out', mine);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /full-run: --out .*mine holds a\.txt, b\.txt, c\.txt and 2 more, which no run wrote/);
  const d = cli('--out', former, '--draft', draft);
  assert.equal(d.status, 2, d.stdout + d.stderr);
  assert.match(d.stderr, /full-run: --draft .* is inside --out/);
  assert.equal(fs.readFileSync(path.join(mine, 'notes.md'), 'utf8'), 'keep');
  assert.equal(fs.readFileSync(draft, 'utf8'), 'x');
});

// #114: the only run that can show a real main session building [P] slices side by side. The fixture's
// one-function request has a single slice, so --side-by-side asks for two functions in two files and
// answers the plan stop's question with side by side; the run then fails unless implementers went out
// together in worktrees and every worktree and its branch is gone at the end.
test('full run: --side-by-side asks for two slices in disjoint files and answers side by side (#114)', () => {
  assert.equal(args(['--side-by-side', '--out', 'x']).sideBySide, true);
  assert.equal(args(['--out', 'x']).sideBySide, false);
  const plain = buildRepo(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-p-')), 'repo')).request;
  const { request } = buildRepo(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-sbs-')), 'repo'), { twoSlices: true });
  assert.notEqual(request, plain);
  assert.match(request, /src\/math\.js/);
  assert.match(request, /src\/text\.js/, 'the second slice is in a file of its own');
  const text = answer(MARKER, { sideBySide: true });
  assert.match(text, /side by side/);
  assert.ok(text.includes(MARKER), 'still carries the marker');
  assert.doesNotMatch(answer(MARKER), /side by side/, 'the plain run keeps the recommended one at a time');
  // #431: the plan stop no longer asks, so the run types the flag.
  assert.equal(firstPrompt('add sum()', { sideBySide: true }), '/speckit-team --side-by-side add sum()');
  assert.equal(firstPrompt('add sum()', { sideBySide: true, hybrid: true }), '/speckit-team --side-by-side --team hybrid add sum()');
  assert.equal(firstPrompt('add sum()'), '/speckit-team add sum()');
});

test('full run: a side-by-side run fails unless implementers went out together in worktrees (#114)', () => {
  const together = [{ type: 'implementer', background: false, worktree: true, together: 2 }, { type: 'implementer', background: false, worktree: true, together: 2 }];
  const sbs = (s) => failures(s, undefined, undefined, { sideBySide: true });
  assert.deepEqual(sbs(state({ launches: together })), []);
  for (const launches of [
    [{ type: 'implementer', background: false, worktree: false, together: 1 }],
    [{ type: 'implementer', background: false, worktree: true, together: 1 }],
    [{ type: 'implementer', background: false, worktree: false, together: 2 }, { type: 'implementer', background: false, worktree: false, together: 2 }],
  ]) {
    const f = sbs(state({ launches }));
    assert.equal(f.length, 1, JSON.stringify(f));
    assert.match(f[0], /side by side/);
  }
  assert.deepEqual(failures(state({ launches: [{ type: 'implementer', background: false, worktree: false, together: 1 }] })), [], 'one at a time is fine without the flag');
});

test('full run: a worktree or worktree branch left behind fails the run (#114)', () => {
  const s = state();
  fs.writeFileSync(path.join(s.repo, 'f.txt'), 'x');
  git(s.repo, 'add', '-A');
  git(s.repo, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'x');
  const wt = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-wt-')), 'agent-1');
  assert.equal(git(s.repo, 'worktree', 'add', '-q', '-b', 'worktree-agent-1', wt).status, 0);
  const f = failures(s);
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.match(f[0], /worktree/);
  assert.match(f[0], /agent-1/);
  git(s.repo, 'worktree', 'remove', wt);
  const branch = failures(s);
  assert.equal(branch.length, 1, JSON.stringify(branch));
  assert.match(branch[0], /worktree-agent-1/, 'the branch is left after the worktree went');
  git(s.repo, 'branch', '-D', 'worktree-agent-1');
  assert.deepEqual(failures(s), []);
});

// In the --login run of 2026-10-25 turns 1 to 4 ended on "API Error: Connection refused", and the
// loop still resumed the session with the approval answer, a reply to a question never asked, using
// up 4 of the 8 turns. A turn that ends on an API error now stops the run, which is reported as the
// infrastructure's failure, not the team's; nothing is retried.
test('full run: a turn that ends on an API error stops the run and says it was the infrastructure', () => {
  const refused = { is_error: true, result: 'API Error: Connection refused — a firewall or proxy may be blocking it (ECONNREFUSED)', session_id: 's' };
  assert.match(turnError(refused, 1), /^infrastructure, not the team: API Error: Connection refused/);
  assert.match(turnError({ is_error: false, result: 'API Error: Overloaded', session_id: 's' }, 1), /API Error: Overloaded/, 'the text alone is enough');
  assert.match(turnError(null, 1), /claude printed no result \(exit 1\)/);
  assert.equal(turnError({ is_error: false, result: 'Which roles take part?', session_id: 's' }, 0), null, 'a stop of the skill is no error');
});

// #114 asks for the same feature built one at a time, to set against side by side in tokens and
// wall-clock time. --two-slices sends the two-file request with the plain answer; --side-by-side
// implies it.
test('full run: --two-slices sends the two-file request with the one-at-a-time answer, and --side-by-side implies it (#114)', () => {
  assert.deepEqual([args(['--two-slices', '--out', 'x']).twoSlices, args(['--two-slices', '--out', 'x']).sideBySide], [true, false]);
  assert.deepEqual([args(['--side-by-side', '--out', 'x']).twoSlices, args(['--side-by-side', '--out', 'x']).sideBySide], [true, true]);
  assert.equal(args(['--out', 'x']).twoSlices, false);
  const one = (launches) => failures(state({ launches }), undefined, undefined, { twoSlices: true });
  assert.deepEqual(one([{ type: 'implementer', background: false, worktree: false, together: 1 }]), []);
  const f = one([{ type: 'test-writer', background: false, worktree: false, together: 2 }, { type: 'test-writer', background: false, worktree: false, together: 2 }]);
  assert.equal(f.length, 1, JSON.stringify(f));
  assert.match(f[0], /one at a time/, 'the answer was one at a time, so agents going out together fail the run');
  // The plan stop sends an architect revision and product-owner's Spec: lines in one message (step 2):
  // that is not a build going side by side. The one-at-a-time run of 2026-10-25 failed on it.
  const revision = [{ type: 'product-owner', background: false, worktree: false, together: 2 }, { type: 'architect', background: false, worktree: false, together: 2 }];
  assert.deepEqual(one(revision), [], 'only test-writers and implementers count');
});

// 009 T019: the full run in skill-agents mode (SC-001, SC-004, FR-014).
const CORE = ['product-owner', 'architect', 'spec-auditor', 'test-writer', 'implementer', 'spec-gatekeeper'];
const roleSkills = (roles = CORE) => roles.map((r) => `speckit-role-${r}`);

test('full run: --skill-agents is a flag without a value, off by default (SC-001)', () => {
  assert.equal(args(['--skill-agents', '--out', 'x']).skillAgents, true);
  assert.equal(args(['--out', 'x']).skillAgents, false);
  assert.equal(args(['--skill-agents', '--out', 'x', '--max-cost', '3']).maxCost, 3, 'the flag takes no value');
});

test('full run: the first prompt names the team only in skill-agents mode (SC-001)', () => {
  assert.equal(firstPrompt('add sum()', { skillAgents: true }), '/speckit-team --team skill-agents add sum()');
  assert.equal(firstPrompt('add sum()'), '/speckit-team add sum()');
  assert.equal(firstPrompt('add sum()', { skillAgents: false }), '/speckit-team add sum()');
});

test('full run: skill-agents mode fails on any launch and on a core role skill never called (SC-001, SC-004, FR-014)', () => {
  const run = (main) => checkRun({ repo: state().repo, usage: { main }, costs: [0.5], maxCost: 6, marker: MARKER, markerSent: true,
    agentTexts: [], skillAgents: true });
  const ok = run({ launches: [], waits: 0, skills: roleSkills() });
  assert.deepEqual(ok, [], 'no launch, no agent transcript and all six skills: nothing fails');
  const launched = run({ launches: [{ type: 'architect', background: false }], waits: 0, skills: roleSkills() });
  assert.equal(launched.length, 1, JSON.stringify(launched));
  assert.match(launched[0], /launch/i);
  for (const missing of CORE) {
    const f = run({ launches: [], waits: 0, skills: roleSkills(CORE.filter((r) => r !== missing)) });
    assert.equal(f.length, 1, `${missing}: ${JSON.stringify(f)}`);
    assert.match(f[0], new RegExp(`speckit-role-${missing}`));
  }
  // #176: security-reviewer is opt-in through --security, which a full run never passes.
  const sec = run({ launches: [], waits: 0, skills: [...roleSkills(), 'speckit-role-security-reviewer'] });
  assert.equal(sec.length, 1, JSON.stringify(sec));
  assert.match(sec[0], /speckit-role-security-reviewer was called.*--security/);
});

// #428: the full run in hybrid mode, for the benchmark against agents and skill-agents.
const WRITERS = ['product-owner', 'architect', 'test-writer', 'implementer'];
test('#428 full run: --hybrid is a flag without a value, types --team hybrid, and runs only a whole pipeline', () => {
  assert.equal(args(['--hybrid', '--out', 'x']).hybrid, true);
  assert.equal(args(['--out', 'x']).hybrid, false);
  assert.equal(args(['--hybrid', '--out', 'x', '--max-cost', '3']).maxCost, 3, 'the flag takes no value');
  assert.throws(() => args(['--hybrid', '--skill-agents', '--out', 'x']), /--hybrid and --skill-agents/);
  assert.throws(() => args(['--hybrid', '--out', 'x', '--case', 'defect']), /--hybrid runs only a whole pipeline/);
  assert.throws(() => args(['--hybrid', '--out', 'x', '--case', 'load-linear']), /--hybrid runs only a whole pipeline/);
  assert.equal(firstPrompt('add sum()', { hybrid: true }), '/speckit-team --team hybrid add sum()');
});

test('#428 full run: hybrid mode fails on a writer launched as an agent, a gate called as a skill, and a role never run', () => {
  const run = (main, agentTexts = [{ file: 'agent-a.jsonl', text: '{"prompt":"audit"}' }]) => checkRun({ repo: state().repo, usage: { main },
    costs: [0.5], maxCost: 6, marker: MARKER, markerSent: true, agentTexts, hybrid: true });
  const gates = [{ type: 'spec-auditor', background: false }, { type: 'spec-gatekeeper', background: false }];
  assert.deepEqual(run({ launches: gates, waits: 0, skills: roleSkills(WRITERS) }), [], 'the four writer skills and the two gate agents');
  const writer = run({ launches: [...gates, { type: 'implementer', background: false }], waits: 0, skills: roleSkills(WRITERS) });
  assert.equal(writer.length, 1, JSON.stringify(writer));
  assert.match(writer[0], /implementer was launched as an agent in a hybrid run/);
  const gateSkill = run({ launches: gates, waits: 0, skills: [...roleSkills(WRITERS), 'speckit-role-spec-auditor'] });
  assert.equal(gateSkill.length, 1, JSON.stringify(gateSkill));
  assert.match(gateSkill[0], /speckit-role-spec-auditor was called in a hybrid run/);
  for (const missing of WRITERS) {
    const f = run({ launches: gates, waits: 0, skills: roleSkills(WRITERS.filter((r) => r !== missing)) });
    assert.equal(f.length, 1, `${missing}: ${JSON.stringify(f)}`);
    assert.match(f[0], new RegExp(`the Skill speckit-role-${missing} was never called`));
  }
  for (const gate of ['spec-auditor', 'spec-gatekeeper']) {
    const f = run({ launches: gates.filter((g) => g.type !== gate), waits: 0, skills: roleSkills(WRITERS) });
    assert.equal(f.length, 1, `${gate}: ${JSON.stringify(f)}`);
    assert.match(f[0], new RegExp(`${gate} was never launched`));
  }
  const noTexts = run({ launches: gates, waits: 0, skills: roleSkills(WRITERS) }, []);
  assert.match(noTexts.join('\n'), /no agent transcript was found/, 'the gates are agents, so the leak check needs their transcripts');
});

// #429: the installer's model tier for the run's team, for the sonnet-against-opus benchmark.
test('#429 full run: --models passes a tier to the install, and an unknown tier is refused', () => {
  assert.equal(args(['--out', 'x']).models, null, 'the installer\'s default unless told otherwise');
  for (const tier of ['default', 'sonnet', 'opus', 'fast']) assert.equal(args(['--out', 'x', '--models', tier]).models, tier);
  assert.throws(() => args(['--out', 'x', '--models', 'haiku']), /--models takes one of default, sonnet, opus, fast/);
  assert.deepEqual(installArgs({ models: null }), []);
  assert.deepEqual(installArgs({ models: 'sonnet' }), ['--models', 'sonnet']);
});

test('full run: without the option a run with no launch still fails as before (T019)', () => {
  assert.match(failures(state({ launches: [] }))[0], /no agent/i);
});

test('full run: --case, --claim and --team-root are read, an unknown case is refused, and the defaults change nothing (#188)', () => {
  const o = args(['--out', 'x', '--case', 'defect', '--claim', '--team-root', 'other']);
  assert.equal(o.case, 'defect');
  assert.equal(o.claim, true);
  assert.equal(o.teamRoot, path.resolve('other'));
  assert.throws(() => args(['--out', 'x', '--case', 'nope']), /unknown case nope/);
  assert.equal(args(['--out', 'x']).case, 'clean');
  assert.equal(args(['--out', 'x']).teamRoot, ROOT, 'the team installed is this checkout\'s unless told otherwise');
});

test('full run: a team-root arm installs that checkout\'s agents, so two arms can differ by one prompt line (#188)', () => {
  const arm = fs.mkdtempSync(path.join(os.tmpdir(), 'skarm-'));
  for (const f of ['install.mjs', 'agents', 'skills', 'hooks']) fs.cpSync(path.join(ROOT, f), path.join(arm, f), { recursive: true });
  fs.appendFileSync(path.join(arm, 'agents', 'spec-gatekeeper.md'), '\nARM-MARKER-LINE\n');
  const cfg = path.join(arm, 'cfg');
  const r = spawnSync(process.execPath, [path.join(arm, 'install.mjs'), '--claude-dir', cfg], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(fs.readFileSync(path.join(cfg, 'agents', 'spec-gatekeeper.md'), 'utf8'), /ARM-MARKER-LINE/);
  assert.match(fs.readFileSync(path.join(cfg, 'skills', 'speckit-role-spec-gatekeeper', 'SKILL.md'), 'utf8'), /ARM-MARKER-LINE/);
});

// #175: under --login a personal team skill wins over the project copy the run installs, so the run would
// test the personal version. One that matches this checkout's (hook path aside) is harmless.
test('full run: --login names a personal team skill that differs from the checkout\'s, and only that (#175)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'skshadow-'));
  const [personal, project] = [path.join(tmp, 'home', '.claude'), path.join(tmp, 'repo', '.claude')];
  for (const dir of [personal, project]) {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--claude-dir', dir], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  }
  assert.deepEqual(shadowingSkills(personal, project), [], 'the same version installed in two places, hook paths differing');
  fs.appendFileSync(path.join(personal, 'skills', 'speckit-team', 'SKILL.md'), '\nan older line\n');
  fs.rmSync(path.join(personal, 'skills', 'speckit-patch'), { recursive: true });
  fs.mkdirSync(path.join(personal, 'skills', 'my-own'));
  fs.writeFileSync(path.join(personal, 'skills', 'my-own', 'SKILL.md'), 'not the team\'s');
  assert.deepEqual(shadowingSkills(personal, project), ['speckit-team']);
  assert.deepEqual(shadowingSkills(path.join(tmp, 'nowhere'), project), [], 'no personal skills folder');
});

// The skill's first step is the hook's `check`, which refuses a second install of another build (#230). Run
// on 2026-11-02 from a branch under --login, with the personal skills moved aside: every turn ran check, was
// refused and stopped, 8 turns and $0.34 with nothing built. So the run asks the same question at no cost.
test('full run: the check the skill starts with is asked before any model call, and a refusal is named', () => {
  // The long path: on the Windows runner the temp dir is an 8.3 name (RUNNER~1), and check compares the trust
  // entry with the folder git reports, spelled out.
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'skpre-')));
  const [personal, repo] = [path.join(tmp, 'home', '.claude'), path.join(tmp, 'repo')];
  buildRepo(repo);
  const project = path.join(repo, '.claude');
  for (const dir of [personal, project]) {
    const r = spawnSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--claude-dir', dir], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  }
  const untrust = trustFolder(path.join(personal, '.claude.json'), repo);
  const env = { ...process.env, CLAUDE_CONFIG_DIR: personal };
  assert.equal(preflightProblem({ teamDir: project, repo, env }), null, 'the same build in both places is no problem');
  const stamped = path.join(personal, 'hooks', 'speckit-team.mjs');
  fs.writeFileSync(stamped, fs.readFileSync(stamped, 'utf8').replace(/build [0-9a-f]{12}/, 'build 000000000000'));
  assert.match(preflightProblem({ teamDir: project, repo, env }) ?? '', /two installs of the team/);
  untrust();
});

// #173: main()'s loop, with claude replaced by canned --output-format json results, one per turn.
test('full run: the turn loop stops on an API error, on no session, on a recorded end and at --max-turns (#173)', () => {
  const canned = (results) => {
    const calls = [];
    return { calls, invoke: (prompt, session) => { calls.push({ prompt, session }); const r = results[calls.length - 1]; return { status: r ? 0 : 1, stdout: r ? JSON.stringify(r) : '', stderr: '' }; } };
  };
  const ok = (extra = {}) => ({ session_id: 'sess', total_cost_usd: 0.1, num_turns: 3, result: 'Spec ready. Approve?', ...extra });
  const promptFor = (n) => `prompt ${n + 1}`;
  const quiet = { log: () => {} };

  const err = canned([{ is_error: true, result: 'API Error: Connection refused', session_id: 'sess' }, ok()]);
  const a = runTurns({ maxTurns: 8, promptFor, invoke: err.invoke, ended: () => false, ...quiet });
  assert.equal(err.calls.length, 1, 'no answer is sent after an API error');
  assert.equal(a.turns.length, 1);
  assert.match(a.stopped, /^turn 1: infrastructure, not the team: API Error: Connection refused/);

  const none = canned([ok({ session_id: undefined })]);
  assert.match(runTurns({ maxTurns: 8, promptFor, invoke: none.invoke, ended: () => false, ...quiet }).stopped, /^turn 1: claude returned no session to resume/);
  assert.match(runTurns({ maxTurns: 8, promptFor, invoke: canned([]).invoke, ended: () => false, ...quiet }).stopped, /^turn 1: claude printed no result \(exit 1\)/);

  const ends = canned([ok(), ok(), ok()]);
  const b = runTurns({ maxTurns: 8, promptFor, invoke: ends.invoke, ended: (res, n) => n === 1, ...quiet });
  assert.equal(b.stopped, null);
  assert.deepEqual(ends.calls, [{ prompt: 'prompt 1', session: null }, { prompt: 'prompt 2', session: 'sess' }], 'the second turn resumes the first one\'s session');

  const all = canned([ok(), ok(), ok(), ok()]);
  const c = runTurns({ maxTurns: 3, promptFor, invoke: all.invoke, ended: () => false, ...quiet });
  assert.equal(c.turns.length, 3, '--max-turns');
  assert.equal(c.session, 'sess');
  assert.deepEqual(c.turns.map((t) => t.cost), [0.1, 0.1, 0.1]);

  assert.deepEqual(runFailures(['a check'], 'turn 2: infrastructure'), ['turn 2: infrastructure', 'a check'], 'the stop comes first');
  assert.deepEqual(runFailures(['a check'], null), ['a check']);
});

// #325: in the full run of 2026-11-11 from fix/321 a guard outside the repository withheld the Spec Kit
// skill files. The main session asked whether to allow them or skip them, the canned answer said neither,
// and it asked again in a turn of one response; the answer after that was taken as "skip", and the run
// passed with a spec, plan and tasks written without the skills. An answer the session only talks back to
// did not answer what it asked: of 11 kept runs, the 9 that passed as shipped have no such turn.
test('full run: an answer the session only talks back to stops the run there, and the first turn may be all talk (#325)', () => {
  const canned = (results) => {
    const calls = [];
    return { calls, invoke: (prompt, session) => { calls.push({ prompt, session }); return { status: 0, stdout: JSON.stringify(results[calls.length - 1]), stderr: '' }; } };
  };
  const turn = (num_turns) => ({ session_id: 'sess', total_cost_usd: 0.1, num_turns, result: 'Which do you want?' });
  const promptFor = (n) => `prompt ${n + 1}`;
  const quiet = { log: () => {} };

  const drift = canned([turn(3), turn(2), turn(1), turn(12)]);
  const a = runTurns({ maxTurns: 8, promptFor, invoke: drift.invoke, ended: () => false, ...quiet });
  assert.equal(drift.calls.length, 3, 'no further answer is sent');
  assert.match(a.stopped, /^turn 3: the session made no tool call on the answer/);
  assert.match(a.stopped, /Which do you want\?/, 'what it asked is in the failure');
  // #355: the question's whitespace is folded to one space per run, and its letters are left alone.
  const asked = { session_id: 'sess', total_cost_usd: 0.1, num_turns: 1, result: 'Should I skip\n\nthe   skills?' };
  const spaced = canned([turn(3), turn(2), asked]);
  assert.match(runTurns({ maxTurns: 8, promptFor, invoke: spaced.invoke, ended: () => false, ...quiet }).stopped, /: Should I skip the skills\?$/);

  // The request itself may be answered with a question (which team?) and nothing else.
  const first = canned([turn(1), turn(9), turn(4)]);
  assert.equal(runTurns({ maxTurns: 3, promptFor, invoke: first.invoke, ended: () => false, ...quiet }).stopped, null);

  // A last turn of one response that ends the run is the run's end, not a question.
  const last = canned([turn(3), turn(1)]);
  assert.equal(runTurns({ maxTurns: 8, promptFor, invoke: last.invoke, ended: (res, n) => n === 1, ...quiet }).stopped, null);
});

// #42: the architect's constitution self-check, measured on a constitution other than the fixture's own.
// --constitution <name> lays test/fixtures/full-run/constitutions/<name>.md in place of it; nothing else changes.
test('full run: --constitution lays another fixture constitution, and an unknown one is refused (#42)', () => {
  assert.equal(args(['--out', 'x']).constitution, null, 'the fixture constitution unless told otherwise');
  assert.equal(args(['--out', 'x', '--constitution', 'library']).constitution, 'library');
  assert.throws(() => args(['--out', 'x', '--constitution', 'nope']), /unknown constitution nope; known: library/);
  assert.throws(() => args(['--out', 'x', '--constitution', '../constitution']), /unknown constitution/);
  const read = (o) => { const repo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-c-')), 'repo'); buildRepo(repo, o); return fs.readFileSync(path.join(repo, '.specify', 'memory', 'constitution.md'), 'utf8'); };
  const own = read({});
  const other = read({ constitution: 'library' });
  assert.equal(own, fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'full-run', 'constitution.md'), 'utf8'));
  assert.equal(other, fs.readFileSync(path.join(ROOT, 'test', 'fixtures', 'full-run', 'constitutions', 'library.md'), 'utf8'));
  assert.notEqual(other, own);
  assert.match(other, /MUST/, 'it has MUST rules for the self-check to check');
  assert.doesNotMatch(other, /\[[A-Z_0-9]+\]/, 'and no template placeholder left');
});

// #114: slices that take one agent minutes each, so building them side by side has something to save.
// --large-slices sends a two-module request of several functions each and implies --two-slices.
test('full run: --large-slices sends a two-file request with several functions a file and implies two slices (#114)', () => {
  const o = args(['--out', 'x', '--large-slices']);
  assert.deepEqual([o.largeSlices, o.twoSlices, o.sideBySide], [true, true, false]);
  assert.deepEqual([args(['--out', 'x', '--large-slices', '--side-by-side']).sideBySide, args(['--out', 'x']).largeSlices], [true, false]);
  const small = buildRepo(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-s-')), 'repo'), { twoSlices: true }).request;
  const { request } = buildRepo(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-l-')), 'repo'), { twoSlices: true, largeSlices: true });
  assert.notEqual(request, small);
  const files = [...new Set(request.match(/src\/\w+\.js/g))];
  assert.equal(files.length, 2, 'two slices, each in a file of its own');
  assert.ok((request.match(/\b[a-z][A-Za-z]*\([a-z, ]*\)/g) ?? []).length >= 10, 'at least five functions a slice');
});

// Seen 2026-11-20: with --out under the Windows Temp folder, Git Bash's pwd prints it as /tmp/..., an agent
// passed that path to Write, and Claude Code wrote C:\tmp\... instead: in 5 of 9 runs product-owner's spec
// never reached the scratch repo and was written again. The run refuses such a folder on Windows.
test('full run: on Windows an --out under the Temp folder is refused, anywhere else is not', () => {
  const tmp = 'C:\\Users\\me\\AppData\\Local\\Temp';
  assert.match(tempOutProblem('C:\\Users\\me\\AppData\\Local\\Temp\\run1', { platform: 'win32', tmp }), /Temp folder.*\/tmp.*C:\\tmp/s);
  assert.match(tempOutProblem('c:\\users\\ME\\appdata\\local\\temp\\x\\y', { platform: 'win32', tmp }) ?? '', /Temp folder/, 'case does not matter on Windows');
  assert.equal(tempOutProblem(tmp, { platform: 'win32', tmp }) === null, false, 'the folder itself too');
  assert.equal(tempOutProblem('C:\\dev\\runs\\1', { platform: 'win32', tmp }), null);
  assert.equal(tempOutProblem('C:\\Users\\me\\AppData\\Local\\Temporary\\1', { platform: 'win32', tmp }), null, 'a sibling whose name starts the same is not under it');
  assert.equal(tempOutProblem('/tmp/run1', { platform: 'linux', tmp: '/tmp' }), null, 'elsewhere /tmp is /tmp');
});

test('full run: the command refuses an --out under the Temp folder before writing anything', { skip: process.platform !== 'win32' && 'the Temp folder is /tmp itself only on Windows' }, () => {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-temp-')), 'run');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'full-run.mjs'), '--out', out], { env: { ...process.env, ANTHROPIC_API_KEY: 'not-a-key' }, encoding: 'utf8' });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /Temp folder/);
  assert.ok(!fs.existsSync(out), 'nothing written');
});

// 012 T010 FR-002 SC-003: load-tester is opt-in through --load-test, which a full run never passes.
test('012 T010 FR-002 SC-003: checkRun fails a run that launched load-tester or called speckit-role-load-tester', () => {
  const agents = checkRun({ repo: state().repo, usage: { main: { launches: [{ type: 'product-owner', background: false }, { type: 'load-tester', background: false }], waits: 0 } },
    costs: [0.5], maxCost: 6, marker: MARKER, markerSent: true, agentTexts: [{ file: 'agent-a.jsonl', text: '{"prompt":"T001: go"}' }] });
  assert.ok(agents.some((f) => /load-tester/.test(f) && /--load-test/.test(f)), JSON.stringify(agents));
  const skills = checkRun({ repo: state().repo, usage: { main: { launches: [], waits: 0, skills: [...roleSkills(), 'speckit-role-load-tester'] } },
    costs: [0.5], maxCost: 6, marker: MARKER, markerSent: true, agentTexts: [], skillAgents: true });
  assert.equal(skills.length, 1, JSON.stringify(skills));
  assert.match(skills[0], /speckit-role-load-tester was called.*--load-test/);
  const clean = checkRun({ repo: state().repo, usage: { main: { launches: [], waits: 0, skills: roleSkills() } },
    costs: [0.5], maxCost: 6, marker: MARKER, markerSent: true, agentTexts: [], skillAgents: true });
  assert.deepEqual(clean, [], 'control: no load-tester, no failure');
});

// #488: tools/factory.mjs headless issue-to-PR batch orchestrator with triage routing and CI self-healing loop.
test('#488: tools/factory.mjs triages issues into patch, build, lite or full track, and drives batch + CI self-healing', async () => {
  const factory = await import('../tools/factory.mjs');
  // 1. Triage routing
  const typo = factory.triageIssue({ number: 10, title: 'Fix typo in README.md', body: 'Change Helo to Hello in README.md.' });
  assert.equal(typo.track, 'patch');
  assert.match(typo.command, /^\/speckit-patch /);

  const prot = factory.triageIssue({ number: 11, title: 'Fix regex in hooks/speckit-team.mjs', body: 'One-line fix in hooks/speckit-team.mjs.' }, { project: 'core' });
  assert.equal(prot.track, 'build');
  assert.match(prot.command, /^\/speckit-team --project core --team build --yes /);

  const lite = factory.triageIssue({ number: 12, title: 'Add --format flag to output', body: 'New CLI flag --format json|text in one slice.' });
  assert.equal(lite.track, 'lite');
  assert.match(lite.command, /^\/speckit-team --team lite --yes /);

  const full = factory.triageIssue({ number: 13, title: '[P0] Multi-module architecture for distributed caching', body: 'Add public contract, schema migration and 4 modules.' });
  assert.equal(full.track, 'full');
  assert.match(full.command, /^\/speckit-team --yes /);

  // 2. CI self-healing loop
  const green = factory.ciHealPrompt([{ name: 'test (ubuntu-latest)', state: 'SUCCESS' }], '');
  assert.equal(green.status, 'green');
  assert.equal(green.prompt, null);

  const red1 = factory.ciHealPrompt([{ name: 'test (windows-latest)', state: 'FAILURE' }], 'AssertionError: expected /a/b got \\a\\b', { round: 1, maxRounds: 2 });
  assert.equal(red1.status, 'heal');
  assert.match(red1.prompt, /test \(windows-latest\)/);
  assert.match(red1.prompt, /AssertionError/);

  const exhausted = factory.ciHealPrompt([{ name: 'test (windows-latest)', state: 'FAILURE' }], 'still failing', { round: 3, maxRounds: 2 });
  assert.equal(exhausted.status, 'exhausted');
  assert.equal(exhausted.prompt, null);

  // 3. Batch execution with CI heal round
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'skfactory-'));
  const prompts = [];
  let ciCalls = 0;
  const summary = factory.runBatch({
    out,
    issues: [{ number: 42, title: 'Fix typo in README.md', body: 'Simple typo.' }],
    invoke: (prompt, session) => {
      prompts.push({ prompt, session });
      return { status: 0, stdout: JSON.stringify({ session_id: 's42', total_cost_usd: 0.08 * prompts.length, num_turns: 2, result: 'DONE' }), stderr: '' };
    },
    checkCi: () => {
      ciCalls++;
      return ciCalls === 1
        ? { checks: [{ name: 'lint', state: 'FAILURE' }], logs: 'Missing semicolon' }
        : { checks: [{ name: 'lint', state: 'SUCCESS' }], logs: '' };
    },
  });
  assert.equal(summary.results.length, 1);
  assert.equal(summary.results[0].number, 42);
  assert.equal(summary.results[0].track, 'patch');
  assert.equal(summary.results[0].ciStatus, 'green');
  assert.equal(summary.results[0].ciHealRounds, 1);
  assert.equal(prompts.length, 2, 'initial run + 1 CI self-heal turn');
  assert.ok(fs.existsSync(path.join(out, 'factory.json')));
});

// #488, the command line: the first version parsed --max-cost and --login and used neither, asked gh for the open
// issues and kept those it was given (so an issue past the first 30, or a closed one, was dropped without a word),
// never looked at a pull request's checks, and read no checks, or checks still running, as green.
test('#488 factory: the command line bounds an issue\'s cost, finds every issue it was given, and reads a pull request\'s checks', async () => {
  const f = await import('../tools/factory.mjs');
  // 1. Arguments: a value that is missing or no number is refused, and so is a batch nobody named.
  assert.throws(() => f.parseFactoryArgs(['--out', 'x', '--issues', '1', '--max-cost', 'lots']), /--max-cost takes a number/);
  assert.throws(() => f.parseFactoryArgs(['--out', 'x', '--issues', '460,abc']), /--issues takes issue numbers/);
  assert.throws(() => f.parseFactoryArgs(['--out', 'x', '--issues', '1', '--max-ci-heal', '-1']), /--max-ci-heal takes a whole number/);
  assert.throws(() => f.parseFactoryArgs(['--out', 'x']), /--issues or --label/);
  assert.throws(() => f.parseFactoryArgs(['--issues', '1', '--out']), /--out takes a value/);
  assert.throws(() => f.parseFactoryArgs(['--out', 'x', '--label', '--login']), /--label takes a value/);
  const o = f.parseFactoryArgs(['--out', 'x', '--issues', '460, 461', '--max-cost', '2.5', '--max-ci-heal', '0', '--login']);
  assert.deepEqual([o.issues, o.maxCost, o.maxCiHeal, o.login], [[460, 461], 2.5, 0, true]);

  // 2. Each issue given is asked for by number; one gh cannot read stops the batch before anything runs.
  const asked = [];
  const gh = (args) => {
    asked.push(args.join(' '));
    if (args[0] === 'issue' && args[1] === 'view') {
      return args[2] === '999' ? { status: 1, stdout: '', stderr: 'GraphQL: Could not resolve to an issue' }
        : { status: 0, stdout: JSON.stringify({ number: Number(args[2]), title: 'T' + args[2], body: 'B' }), stderr: '' };
    }
    if (args[0] === 'issue' && args[1] === 'list') return { status: 0, stdout: JSON.stringify([{ number: 7, title: 'L', body: '' }]), stderr: '' };
    return { status: 1, stdout: '', stderr: 'unexpected' };
  };
  assert.deepEqual(f.fetchIssues({ issues: [460, 461] }, gh).map((i) => i.number), [460, 461]);
  assert.deepEqual(asked, ['issue view 460 --json number,title,body', 'issue view 461 --json number,title,body']);
  assert.throws(() => f.fetchIssues({ issues: [460, 999] }, gh), /issue #999 could not be read: GraphQL: Could not resolve/);
  asked.length = 0;
  assert.deepEqual(f.fetchIssues({ label: 'P2' }, gh).map((i) => i.number), [7]);
  assert.match(asked[0], /^issue list --label P2 --state open --limit \d+ --json number,title,body$/);

  // 3. The ceiling reaches claude, and a resumed turn names its session.
  const first = f.claudeArgs('/speckit-patch x', { model: 'sonnet', maxCost: 2.5 });
  assert.equal(first[first.indexOf('--max-budget-usd') + 1], '2.5');
  assert.ok(!first.includes('--resume'));
  const next = f.claudeArgs('fix', { model: 'sonnet', maxCost: 2.5, resume: 's1' });
  assert.equal(next[next.indexOf('--resume') + 1], 's1');

  // 4. Checks still running are not green, and neither is a cancelled one (gh's bucket, as gh pr checks --json gives it).
  assert.equal(f.ciHealPrompt([{ name: 'test', state: 'IN_PROGRESS', bucket: 'pending' }], '').status, 'pending');
  assert.equal(f.ciHealPrompt([{ name: 'test', state: 'SUCCESS', bucket: 'pass' }, { name: 'docs', state: 'SKIPPED', bucket: 'skipping' }], '').status, 'green');
  assert.equal(f.ciHealPrompt([{ name: 'test', state: 'CANCELLED', bucket: 'cancel' }], 'log').status, 'heal');
  assert.equal(f.ciHealPrompt([{ name: 'a', bucket: 'fail', state: 'FAILURE' }, { name: 'b', bucket: 'pending', state: 'QUEUED' }], 'log').status, 'heal');

  // 5. A pull request's checks through gh: waited for, read with their failed logs once per run, or null without any.
  const link = (run, job) => 'https://github.com/o/r/actions/runs/' + run + '/job/' + job;
  const calls = [];
  const ghChecks = (rows) => (args) => {
    calls.push(args.join(' '));
    if (args.join(' ').startsWith('pr checks --watch')) return { status: rows.some((r) => r.bucket === 'fail') ? 1 : 0, stdout: '', stderr: '' };
    if (args.join(' ').startsWith('pr checks --json')) return { status: rows.some((r) => r.bucket === 'fail') ? 1 : 0, stdout: JSON.stringify(rows), stderr: '' };
    if (args[0] === 'run' && args[1] === 'view') return { status: 0, stdout: 'log of run ' + args[2], stderr: '' };
    return { status: 1, stdout: '', stderr: 'unexpected' };
  };
  const red = f.prChecks(ghChecks([{ name: 'test (windows-latest)', state: 'FAILURE', bucket: 'fail', link: link(11, 1) },
    { name: 'test (ubuntu-latest)', state: 'FAILURE', bucket: 'fail', link: link(11, 2) }, { name: 'CodeQL', state: 'SUCCESS', bucket: 'pass', link: 'https://github.com/o/r/runs/5' }]));
  assert.equal(red.checks.length, 3);
  assert.equal(red.logs, 'log of run 11', 'two failed jobs of one run: its failed log is read once');
  assert.ok(calls[0].startsWith('pr checks --watch'), 'the checks are waited for before they are read');
  assert.deepEqual(f.prChecks(() => ({ status: 1, stdout: '', stderr: 'no pull requests found for branch "x"' })), { noPr: true });

  // 6. The batch: over the ceiling no heal round starts; no checks is not green; a turn that failed is no result to check.
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'skfactory-'));
  const issue = (n) => ({ number: n, title: 'Fix typo in README.md', body: '' });
  const turn = (cost) => ({ status: 0, stdout: JSON.stringify({ session_id: 's', total_cost_usd: cost, num_turns: 3, result: 'DONE' }), stderr: '' });
  const failing = () => ({ checks: [{ name: 'lint', state: 'FAILURE', bucket: 'fail' }], logs: 'x' });
  let turns = 0;
  const over = f.runBatch({ out, issues: [issue(1)], maxCost: 1, invoke: () => { turns++; return turn(1.2); }, checkCi: failing });
  assert.equal(turns, 1, 'no heal round once the issue has cost more than --max-cost');
  assert.deepEqual([over.results[0].ciStatus, over.results[0].overCost, over.results[0].ciHealRounds], ['red', true, 0]);
  const under = f.runBatch({ out, issues: [issue(1)], maxCost: 1, maxCiHeal: 1, invoke: () => turn(0.2), checkCi: failing });
  assert.deepEqual([under.results[0].ciStatus, under.results[0].overCost, under.results[0].ciHealRounds], ['red', false, 1]);
  assert.equal(f.runBatch({ out, issues: [issue(1)], invoke: () => turn(0.1), checkCi: () => null }).results[0].ciStatus, 'no-checks');
  assert.equal(f.runBatch({ out, issues: [issue(1)], invoke: () => turn(0.1), checkCi: () => ({ checks: [{ name: 't', bucket: 'pending' }], logs: '' }) }).results[0].ciStatus, 'pending');
  let checked = 0;
  const apiError = f.runBatch({ out, issues: [issue(1)], invoke: () => ({ status: 0, stdout: JSON.stringify({ session_id: 's', is_error: true, result: 'API Error: 529' }), stderr: '' }), checkCi: () => { checked++; return failing(); } });
  assert.match(apiError.results[0].error, /infrastructure/);
  assert.equal(checked, 0, 'a turn that ended in an API error opened nothing to check');
  assert.throws(() => f.runBatch({ out, issues: [issue(1)], invoke: () => ({ status: null, stdout: null, stderr: null, error: Object.assign(new Error('spawnSync claude ENOENT'), { code: 'ENOENT' }) }) }), /claude did not start/);

  // 7. An issue starts where the batch started: when that cannot be had, the batch stops and says at which issue.
  const ran = [];
  const stopped = f.runBatch({ out, issues: [issue(1), issue(2), issue(3)], invoke: (p) => { ran.push(p); return turn(0.1); },
    prepare: (i) => (i.number === 2 ? 'the working tree changed' : null) });
  assert.equal(ran.length, 1);
  assert.match(stopped.stopped, /issue #2: the working tree changed/);
  assert.deepEqual(stopped.results.map((r) => r.number), [1]);
});

// #480: --team build and --team lite against the full team; a preset runs fewer roles, so the run is
// judged on the steps of the roles it has.
test('#564 factory: a call stopped at its cost ceiling says so, and a heal round gets what is left of the issue\'s ceiling', async () => {
  const f = await import('../tools/factory.mjs');
  // Claude Code's result for a call stopped by --max-budget-usd (2.1.293 and 2.1.339, test/e2e.test.mjs): an error
  // with this subtype and no text. It is the ceiling, not the infrastructure, and running it again costs the same.
  const stopped = { session_id: 's', is_error: true, subtype: 'error_max_budget_usd', result: '', total_cost_usd: 1.02 };
  assert.match(turnError(stopped, 1), /cost ceiling/);
  assert.doesNotMatch(turnError(stopped, 1), /infrastructure|run it again/);

  // A resumed call counts its own cost from 0, so each heal round is given what the issue has left.
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'skfactory-'));
  const issue = { number: 7, title: 'Fix typo in README.md', body: '' };
  const failing = () => ({ checks: [{ name: 'lint', state: 'FAILURE', bucket: 'fail' }], logs: 'x' });
  const turn = (cost, extra = {}) => ({ status: 0, stdout: JSON.stringify({ session_id: 's', total_cost_usd: cost, num_turns: 3, result: 'DONE', ...extra }), stderr: '' });
  const costs = [0.4, 0.9, 1.02];
  const budgets = [];
  const r = f.runBatch({ out, issues: [issue], maxCost: 1, maxCiHeal: 5, checkCi: failing,
    invoke: (prompt, session, budget) => { budgets.push(budget); return turn(costs[budgets.length - 1]); } });
  assert.deepEqual(budgets, [1, 0.6, 0.1], 'the first call gets the ceiling, each heal round the rest of it');
  assert.deepEqual([r.results[0].ciStatus, r.results[0].ciHealRounds, r.results[0].overCost], ['red', 2, true]);

  // Nothing left is no round: a call that ended at the ceiling to the cent would otherwise get a whole new one.
  let calls = 0;
  const spent = f.runBatch({ out, issues: [issue], maxCost: 1, checkCi: failing, invoke: () => { calls++; return turn(1); } });
  assert.equal(calls, 1, 'no heal round with nothing of the ceiling left');
  assert.deepEqual([spent.results[0].ciStatus, spent.results[0].ciHealRounds, spent.results[0].overCost], ['red', 0, false]);

  // A heal round the ceiling stopped is named in the record: its checks are red because the money ran out.
  const cut = f.runBatch({ out, issues: [issue], maxCost: 1, maxCiHeal: 5, checkCi: failing,
    invoke: (prompt, session) => (session ? { status: 1, stdout: JSON.stringify(stopped), stderr: '' } : turn(0.5)) });
  assert.deepEqual([cut.results[0].ciStatus, cut.results[0].ciHealRounds], ['red', 1]);
  assert.match(cut.results[0].healError, /cost ceiling/);
  assert.equal(cut.results[0].error, null, 'the first turn itself had no error');

  // Without a ceiling (the function's default) a call is given none.
  const free = [];
  f.runBatch({ out, issues: [issue], maxCiHeal: 1, checkCi: failing, invoke: (p, s, budget) => { free.push(budget); return turn(0.3); } });
  assert.deepEqual(free, [Infinity, Infinity]);
  assert.deepEqual(f.claudeArgs('x', { model: 'haiku', maxCost: 0.6, resume: 's' }).slice(-4), ['--max-budget-usd', '0.6', '--resume', 's']);
});

// #597: a heal round that stops for the user says why only in its own answer, so the record and the log keep it for as
// long as the round is not known to have pushed, whatever GitHub answers next.
test('#597 factory: the answer of a heal round that stopped is kept, also when GitHub cannot be read after it', async () => {
  const f = await import('../tools/factory.mjs');
  const failed = [{ name: 'contract', state: 'FAILURE', bucket: 'fail' }];
  const red = (head) => ({ checks: failed, logs: 'null expected', head });
  const said = (text, more = {}) => ({ status: 0, stdout: JSON.stringify({ session_id: 's', total_cost_usd: 0.1, num_turns: 3, result: text, ...more }), stderr: '' });
  const long = 'START' + 'x'.repeat(2500) + ' FR-003 and contract disagree';
  const batch = (cis, replies, maxCiHeal) => {
    const lines = []; let c = 0; let r = 0;
    const s = f.runBatch({ out: fs.mkdtempSync(path.join(os.tmpdir(), 'skfactory-')), issues: [{ number: 7, title: 'Add --format flag to output', body: '' }], maxCiHeal,
      checkCi: () => cis[Math.min(c++, cis.length - 1)], invoke: () => replies[Math.min(r++, replies.length - 1)], log: (l) => lines.push(l) });
    return { ...s.results[0], log: lines.join('\n') };
  };
  const unread = batch([red('a'), { error: 'gh pr checks: rate limit' }], [said('DONE'), said(long)], 2);
  assert.equal(unread.ciStatus, 'unread');
  assert.equal(unread.healReply, long.slice(-2000), 'the end of the answer, where the reason is');
  assert.match(unread.log, /FR-003 and contract disagree/, 'the log prints it too');
  const noHead = batch([red('a'), red(null)], [said('DONE'), said('FR-003 disagrees')], 1);
  assert.deepEqual([noHead.ciStatus, noHead.healReply], ['red', 'FR-003 disagrees'], 'a head gh did not give is no sign of a push');
  const later = batch([red('a'), red(null), red('a')], [said('DONE'), said('one'), said('two')], 3);
  assert.deepEqual([later.ciHealRounds, later.healError, later.healReply], [2, 'pushed nothing', 'two'], 'a head missed once does not hide that nothing moved');
  // An answer belongs to its own round, and a failed turn's text is healError's already.
  const none = batch([red('a'), red('b')], [said('DONE'), said('one'), { status: 1, stdout: '', stderr: 'boom' }], 2);
  assert.ok(none.healError);
  assert.equal(none.healReply, undefined, 'round 2 answered nothing; round 1\'s answer is not its');
  const blind = batch([red('a'), red(null)], [said('DONE'), said('one'), { status: 1, stdout: '', stderr: 'boom' }], 2);
  assert.deepEqual([blind.ciHealRounds, blind.healReply], [2, undefined], 'nor when no head told the rounds apart');
  const api = batch([red('a')], [said('DONE'), said('API Error: 529 overloaded', { is_error: true })], 2);
  assert.match(api.healError, /529/);
  assert.equal(api.healReply, undefined);
  const firstMissed = batch([red(null), red('a')], [said('DONE'), said('FR-003 disagrees')], 1);
  assert.deepEqual([firstMissed.ciStatus, firstMissed.healReply], ['red', 'FR-003 disagrees'], 'a first head gh did not give makes the next no push');
  const running = batch([red('a'), { checks: [{ name: 'contract', bucket: 'pending', state: 'IN_PROGRESS' }], logs: '', head: 'b' }], [said('DONE'), said('one')], 1);
  assert.deepEqual([running.ciStatus, running.healReply], ['pending', undefined], 'pushed, its checks still running');
  const pushed = batch([red('a'), red('b')], [said('DONE'), said('one')], 1);
  assert.deepEqual([pushed.ciStatus, pushed.healReply], ['red', undefined], 'a round that pushed has its answer in the pull request');
});

// #564, the paid run of 2026-12-14: a /speckit-patch session's CI went red on a check it could not read in advance,
// and both heal rounds pushed nothing. The heal prompt sent it to implementer and test-writer, which a patch session
// has no feature for (the gate refused test-writer), and the second round was sent the same failure again.
test('#564 factory: a patch-track heal round is the session\'s own fix round, and a round that pushes nothing ends the issue', async () => {
  const f = await import('../tools/factory.mjs');
  const failed = [{ name: 'contract', state: 'FAILURE', bucket: 'fail' }];
  const log = 'contract: mean([]) must return null; got NaN';
  const patch = f.ciHealPrompt(failed, log, { round: 1, maxRounds: 2, track: 'patch' });
  assert.equal(patch.status, 'heal');
  assert.doesNotMatch(patch.prompt, /implementer|test-writer|spec-gatekeeper/, 'a patch session has no feature for those roles');
  assert.doesNotMatch(patch.prompt, /spec\.md|--yes/, 'nor a spec an answer was taken in (#597)');
  assert.match(patch.prompt, /\/speckit-patch/);
  assert.match(patch.prompt, /fails? .*first/i, 'a test that fails for this reason comes first');
  assert.ok(patch.prompt.endsWith(log));
  for (const track of ['build', 'lite', 'full', undefined]) {
    const team = f.ciHealPrompt(failed, log, { track }).prompt;
    assert.match(team, /implementer or test-writer/, 'the team tracks route the failure to their roles');
    // 2026-12-14, #594: a lite session's heal round pushed past spec-gatekeeper's REJECTED, and the issue read green.
    assert.match(team, /push only on its APPROVED/, 'every team preset has spec-gatekeeper, and its verdict is the last word');
    assert.match(team, /ends REJECTED, push nothing/);
    assert.match(team, /committed before implementer starts/, 'a test and its fix in one commit is a REJECTED on commit order (#596)');
    assert.match(team, /handle its REJECTED as the skill says/, 'a first REJECTED is routed, as the skill does, not the end');
    // #597, two Haiku sessions with one prompt (2026-12-14): one revised the answer --yes took, one would not. The
    // owner decided on 2026-12-20: a check does not reopen the spec, the round stops and names both sides.
    // --team build has no spec.md: its brief is the request.
    assert.match(team, /contradicts spec\.md \(the request, where there is none\), an answer --yes took included, revise no spec, plan or task file and push nothing/);
    assert.match(team, /name the line and the check that disagree/, 'the user is told what to decide');
  }

  // The batch hands each issue's track to its heal prompt.
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'skfactory-'));
  const turn = (cost) => ({ status: 0, stdout: JSON.stringify({ session_id: 's', total_cost_usd: cost, num_turns: 3, result: 'DONE' }), stderr: '' });
  const heads = (...shas) => { let i = 0; return () => ({ checks: failed, logs: log, head: shas[Math.min(i++, shas.length - 1)] }); };
  const prompts = [];
  f.runBatch({ out, issues: [{ number: 5, title: 'Add mean(numbers)', body: '' }], maxCiHeal: 1, checkCi: heads('a', 'b'),
    invoke: (p) => { prompts.push(p); return turn(0.1); } });
  assert.doesNotMatch(prompts[1], /test-writer/);
  assert.match(prompts[1], /launch patcher once/);
  assert.match(prompts[1], /create no branch/);
  assert.match(prompts[1], /open none/, 'the pull request is there already');
  prompts.length = 0;
  f.runBatch({ out, issues: [{ number: 6, title: 'Add --format flag to output', body: '' }], maxCiHeal: 1, checkCi: heads('a', 'b'),
    invoke: (p) => { prompts.push(p); return turn(0.1); } });
  assert.match(prompts[1], /implementer or test-writer/);

  // A heal round after which the pull request's head is where it was pushed nothing: no second round is sent the same failure.
  let calls = 0;
  const still = f.runBatch({ out, issues: [{ number: 5, title: 'Add mean(numbers)', body: '' }], maxCiHeal: 2, checkCi: heads('a', 'a', 'a'),
    invoke: () => { calls++; return turn(0.1 * calls); } });
  assert.equal(calls, 2, 'the first call and one heal round');
  assert.deepEqual([still.results[0].ciStatus, still.results[0].ciHealRounds], ['red', 1]);
  assert.match(still.results[0].healError, /pushed nothing/);
  // Its reply says why, such as the spec answer a check contradicts (#597), and is the user's only sight of it.
  assert.equal(still.results[0].healReply, 'DONE');
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'factory.json'), 'utf8')).results[0].healReply, 'DONE', 'kept in the record');
  // A round that pushed nothing but reran a flaky check to green is green: the head is judged only while checks fail.
  let reran = 0;
  const flaky = f.runBatch({ out, issues: [{ number: 5, title: 'Add mean(numbers)', body: '' }], maxCiHeal: 2, invoke: () => turn(0.1),
    checkCi: () => (++reran === 1 ? { checks: failed, logs: log, head: 'a' } : { checks: [{ name: 'contract', bucket: 'pass' }], logs: '', head: 'a' }) });
  assert.deepEqual([flaky.results[0].ciStatus, flaky.results[0].healError], ['green', undefined]);
  // A round that pushed goes on to the next.
  calls = 0;
  const moved = f.runBatch({ out, issues: [{ number: 5, title: 'Add mean(numbers)', body: '' }], maxCiHeal: 2, checkCi: heads('a', 'b', 'c'),
    invoke: () => { calls++; return turn(0.1 * calls); } });
  assert.equal(calls, 3);
  assert.deepEqual([moved.results[0].ciStatus, moved.results[0].ciHealRounds, moved.results[0].healError], ['red', 2, undefined]);
  assert.equal(moved.results[0].healReply, undefined, 'a round that pushed has its answer in the pull request');

  // prChecks reads the head the checks belong to.
  const gh = (args) => {
    const a = args.join(' ');
    if (a.startsWith('pr checks --watch')) return { status: 1, stdout: '', stderr: '' };
    if (a.startsWith('pr checks --json')) return { status: 1, stdout: JSON.stringify([{ name: 'contract', state: 'FAILURE', bucket: 'fail', link: 'https://github.com/o/r/actions/runs/9/job/1' }]), stderr: '' };
    if (a.startsWith('pr view --json headRefOid')) return { status: 0, stdout: JSON.stringify({ headRefOid: 'd88c762' }), stderr: '' };
    if (args[0] === 'run') return { status: 0, stdout: log, stderr: '' };
    return { status: 1, stdout: '', stderr: 'unexpected ' + a };
  };
  assert.equal(f.prChecks(gh).head, 'd88c762');
  assert.equal(f.prChecks((args) => (args[0] === 'pr' && args[1] === 'view' ? { status: 1, stdout: '', stderr: 'HTTP 502' } : gh(args))).head, null, 'a head gh cannot read is unknown');

  // The prompt names the patch skill's steps by number; those steps are where it says.
  const skill = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'speckit-patch', 'SKILL.md'), 'utf8');
  for (const step of ['## 2. Before launching', '## 3. Launch', '## 4. Commit']) assert.ok(skill.includes('\n' + step + '\n'), 'SKILL.md has ' + step);
  assert.match(skill, /Launch `patcher` once, in the foreground/);
  for (const n of [2, 3, 4]) assert.match(patch.prompt, new RegExp('step ' + n + '\\b'));
});

// #564, 2026-12-14: right after a push GitHub has not registered the new run yet, and gh pr checks says
// "no checks reported" (seen in the heal round's own watch); read as no checks, the issue was recorded as no-checks.
// 2026-12-22, a real run on Haiku: the session watched its own pull request, read the failed check, revised the spec answer
// --yes had taken and pushed, all in its first turn, so the heal prompt that forbids it was never sent (0 heal rounds).
test('#597: the rule that a check does not reopen the spec reaches a team session from its first turn, and a patch session never', async () => {
  const f = await import('../tools/factory.mjs');
  const rule = (args) => { const i = args.indexOf('--append-system-prompt'); return i < 0 ? null : args[i + 1]; };
  const o = { model: 'haiku', maxCost: 1 };
  for (const track of ['full', 'lite', 'build']) {
    for (const resume of [null, 's1']) {
      const said = rule(f.claudeArgs('x', { ...o, track, resume }));
      assert.match(said ?? '', /does not reopen the spec[^]*an answer --yes took included, revise no spec, plan or task file and push nothing, and name the line and the check that disagree/, `${track} ${resume}`);
      assert.match(said, /also when other instructions say to work until the checks are green/);
      assert.match(said, /push only on spec-gatekeeper's APPROVED/);
    }
  }
  assert.equal(rule(f.claudeArgs('x', { ...o, track: 'patch' })), null, 'no spec there');
  // The batch tells each call its track, the heal rounds as well.
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sk-factory-'));
  const tracks = [];
  f.runBatch({ out, maxCiHeal: 1, issues: [{ number: 1, title: 'Add a new capability: x', body: '' }, { number: 2, title: 'Fix a typo', body: '' }],
    checkCi: () => ({ checks: [{ name: 't', bucket: 'fail' }], logs: 'x', head: String(tracks.length) }),
    invoke: (prompt, session, budget, track) => { tracks.push(track); return { status: 0, stdout: JSON.stringify({ session_id: 's', total_cost_usd: 0.1, num_turns: 1, result: 'DONE' }), stderr: '' }; } });
  assert.deepEqual(tracks, ['lite', 'lite', 'patch', 'patch']);
});
test('#564 factory: checks not registered yet right after a push are waited for, a branch with none is no-checks', async () => {
  const f = await import('../tools/factory.mjs');
  let asked = 0;
  const waits = [];
  const late = (args) => {
    const a = args.join(' ');
    if (a.startsWith('pr checks')) {
      if (a.startsWith('pr checks --json')) asked++;
      return asked < 3 && !a.startsWith('pr checks --watch') ? { status: 1, stdout: '', stderr: "no checks reported on the 'patch/x' branch" }
        : asked < 3 ? { status: 1, stdout: '', stderr: "no checks reported on the 'patch/x' branch" }
          : { status: 0, stdout: JSON.stringify([{ name: 'test', state: 'SUCCESS', bucket: 'pass' }]), stderr: '' };
    }
    if (a.startsWith('pr view')) return { status: 0, stdout: JSON.stringify({ headRefOid: 'abc' }), stderr: '' };
    return { status: 1, stdout: '', stderr: 'unexpected ' + a };
  };
  const seen = f.prChecks(late, { wait: (ms) => waits.push(ms) });
  assert.deepEqual(seen?.checks.map((c) => c.bucket), ['pass'], 'read once the run is registered');
  assert.equal(waits.length, 2);
  const none = [];
  assert.equal(f.prChecks(() => ({ status: 1, stdout: '', stderr: 'no checks reported' }), { wait: (ms) => none.push(ms) }), null);
  assert.deepEqual(none, [15_000, 15_000, 15_000, 15_000, 15_000], 'a branch with no checks is asked about 6 times, 75 s in all');
  const nopr = [];
  assert.deepEqual(f.prChecks(() => ({ status: 1, stdout: '', stderr: 'no pull requests found for branch "x"' }), { wait: (ms) => nopr.push(ms) }), { noPr: true });
  assert.equal(nopr.length, 0, 'no pull request is not waited for');

  // A pull request that still shows the head before the push is asked about again until it shows the pushed one.
  let views = 0;
  const lagging = (args) => {
    const a = args.join(' ');
    if (a.startsWith('pr view')) return { status: 0, stdout: JSON.stringify({ headRefOid: ++views < 3 ? 'old' : 'new' }), stderr: '' };
    if (a.startsWith('pr checks --json')) return { status: 1, stdout: JSON.stringify([{ name: 'test', bucket: views < 2 ? 'fail' : 'pass' }]), stderr: '' };
    return { status: 0, stdout: '', stderr: '' };
  };
  const lagWaits = [];
  const synced = f.prChecks(lagging, { expect: 'new', wait: (ms) => lagWaits.push(ms) });
  assert.deepEqual([synced.head, lagWaits.length, synced.checks[0].bucket], ['new', 2, 'pass']);

  // Any other gh failure is no reading, not no checks: the issue is recorded as unread and the batch exits 1.
  const limited = f.prChecks(() => ({ status: 1, stdout: '', stderr: 'HTTP 403: API rate limit exceeded' }), { wait: () => assert.fail('not waited for') });
  assert.match(limited.error, /rate limit/);
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'skfactory-'));
  const unread = f.runBatch({ out, issues: [{ number: 1, title: 'Fix typo', body: '' }], checkCi: () => limited,
    invoke: () => ({ status: 0, stdout: JSON.stringify({ session_id: 's', total_cost_usd: 0.1, num_turns: 1, result: 'DONE' }), stderr: '' }) });
  assert.deepEqual([unread.results[0].ciStatus, unread.results[0].ciError], ['unread', limited.error]);
  // ... also while the pull request still shows an older head.
  const behindAndFailing = f.prChecks((args) => (args[1] === 'view' ? { status: 0, stdout: JSON.stringify({ headRefOid: 'old' }), stderr: '' } : { status: 1, stdout: '', stderr: 'HTTP 502: Bad Gateway' }),
    { expect: 'new', wait: () => assert.fail('not waited for') });
  assert.match(behindAndFailing.error, /502/);

  // Each ask reads the head before the checks, so a head that moves between them makes the checks look behind, not current.
  const order = [];
  f.prChecks((args) => { order.push(args.slice(0, 2).join(' ')); return args[1] === 'view' ? { status: 0, stdout: '{"headRefOid":"h"}', stderr: '' } : { status: 0, stdout: '[{"name":"t","bucket":"pass"}]', stderr: '' }; });
  assert.ok(order.indexOf('pr view') < order.lastIndexOf('pr checks'), order.join(', '));

  // The pushed head is the upstream's only when the upstream is the same branch on a remote.
  const gitOf = (branch, up, sha) => (...args) => ({ stdout: args[0] === 'branch' ? branch + '\n' : args.includes('--abbrev-ref') ? up + '\n' : sha + '\n' });
  assert.equal(f.pushedHead(gitOf('patch/x', 'origin/patch/x', 'abc')), 'abc');
  assert.equal(f.pushedHead(gitOf('fix/y', 'origin/main', 'abc')), null, 'a branch cut from origin/main tracks it, and that never moves');
  assert.equal(f.pushedHead(gitOf('patch/x', '', '')), null, 'no upstream');
});

// #594, the paid run of 2026-12-14: a --team lite session stopped on a REJECTED only the user can answer, pushed
// nothing, and the factory recorded the issue as no-checks and exited 0, as if it had been delivered.
test('#594 factory: a session that left no pull request is no-pr, and the batch exits 1', async () => {
  const f = await import('../tools/factory.mjs');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'skfactory-'));
  const turn = { status: 0, stdout: JSON.stringify({ session_id: 's', total_cost_usd: 0.4, num_turns: 9, result: 'Stopping here on one decision that is yours.' }), stderr: '' };
  const r = f.runBatch({ out, issues: [{ number: 9, title: 'Add a new capability: mode(numbers)', body: '' }], invoke: () => turn,
    checkCi: () => f.prChecks(() => ({ status: 1, stdout: '', stderr: 'no pull requests found for branch "001-mode-function"' }), { wait: () => assert.fail('not waited for') }) });
  assert.equal(r.results[0].ciStatus, 'no-pr');
  assert.equal(f.batchFailed(r), true, 'an issue with no pull request is not delivered');
  // A pull request with no checks is still no-checks, and passes.
  const quiet = f.runBatch({ out, issues: [{ number: 9, title: 'Fix typo', body: '' }], invoke: () => turn, checkCi: () => null });
  assert.equal(quiet.results[0].ciStatus, 'no-checks');
  assert.equal(f.batchFailed(quiet), false);
  // The rest of the exit rule, one arm at a time.
  const entry = (o) => ({ results: [{ error: null, status: 0, overCost: false, ciStatus: 'green', ...o }] });
  for (const [o, failedWant] of [[{}, false], [{ ciStatus: 'pending' }, false], [{ ciStatus: 'red' }, true], [{ ciStatus: 'unread' }, true],
    [{ error: 'API Error' }, true], [{ status: 1 }, true], [{ status: null }, true], [{ overCost: true }, true]]) {
    assert.equal(f.batchFailed(entry(o)), failedWant, JSON.stringify(o));
  }
  assert.equal(f.batchFailed({ stopped: 'issue #2: the working tree changed', results: [] }), true);
});

test('#480 full run: --team takes a preset or a role list, types it, and runs only a whole pipeline in agents mode', () => {
  assert.equal(args(['--out', 'x']).team, null, 'the full team unless told otherwise');
  for (const t of ['build', 'lite', 'test-writer,implementer']) assert.equal(args(['--out', 'x', '--team', t]).team, t);
  assert.throws(() => args(['--out', 'x', '--team', 'nope']), /--team takes build, lite or a comma-separated list of team roles/);
  assert.throws(() => args(['--out', 'x', '--team', 'build', '--hybrid']), /--team and --hybrid/);
  assert.throws(() => args(['--out', 'x', '--team', 'build', '--skill-agents']), /--team and --skill-agents/);
  assert.throws(() => args(['--out', 'x', '--team', 'build', '--case', 'defect']), /--team runs only a whole pipeline/);
  assert.equal(firstPrompt('add sum()', { team: 'build' }), '/speckit-team --team build add sum()');
  assert.match(answer(MARKER), /^Full team\. /);
  assert.doesNotMatch(answer(MARKER, { team: 'build' }), /Full team/, 'an answer that asks for the full team would contradict the typed preset');
  assert.match(answer(MARKER, { team: 'build', sideBySide: true }), /^I approve the spec, the plan and the tasks, .*side by side/, 'side by side with a typed team keeps its choice and drops the full team');
  assert.match(answer(MARKER, { team: 'build' }), /I approve the spec, the plan and the tasks/);
});

test('#480 full run: a --team run is checked only on the steps of its roles, and fails on a launch outside the team', () => {
  const agents = (...types) => types.map((type) => ({ type, background: false }));
  const build = agents('test-writer', 'implementer', 'spec-gatekeeper');
  // No spec-auditor: no audit PASS. No architect: no tasks.md.
  const bare = state({ verdict: null, tasks: null, launches: build });
  assert.deepEqual(failures(bare, [0.5], 6, { team: 'build' }), []);
  assert.ok(failures(bare).some((f) => /audit PASS/.test(f)), 'the full team still needs the audit');
  assert.ok(failures(bare).some((f) => /no tasks\.md/.test(f)), 'the full team still needs tasks.md');
  const lite = state({ verdict: null, tasks: null, launches: agents('product-owner', 'test-writer', 'implementer', 'spec-gatekeeper') });
  assert.deepEqual(failures(lite, [0.5], 6, { team: 'lite' }), []);
  const outside = failures(state({ verdict: null, tasks: null, launches: [...build, ...agents('architect')] }), [0.5], 6, { team: 'build' });
  assert.equal(outside.length, 1, JSON.stringify(outside));
  assert.match(outside[0], /architect was launched, but the run's team is build \(test-writer, implementer, spec-gatekeeper\)/);
  const rejected = failures(state({ verdict: null, tasks: null, word: 'REJECTED', launches: build }), [0.5], 6, { team: 'build' });
  assert.ok(rejected.some((f) => /APPROVED/.test(f)), 'spec-gatekeeper is in the team, so its APPROVED is still owed');
  const noGate = failures(state({ verdict: null, tasks: null, word: null, launches: agents('test-writer', 'implementer') }), [0.5], 6, { team: 'test-writer,implementer' });
  assert.deepEqual(noGate, [], 'without spec-gatekeeper no last word is owed');
  for (const role of ['test-writer', 'implementer', 'spec-gatekeeper']) {
    const f = failures(state({ verdict: null, tasks: null, launches: build.filter((l) => l.type !== role) }), [0.5], 6, { team: 'build' });
    assert.ok(f.some((x) => x.includes(`${role} was never launched`)), `${role}: ${JSON.stringify(f)}`);
  }
});

test('#480 full run: the --team presets are the hook\'s TEAM_PRESETS (twins)', () => {
  const hook = fs.readFileSync(path.join(ROOT, 'hooks', 'speckit-team.mjs'), 'utf8');
  const literal = hook.match(/const TEAM_PRESETS = (\{[^\n]*\});/)[1];
  assert.deepEqual(Function(`return ${literal}`)(), TEAM_PRESETS);
});

test('#480 full run: a team without product-owner and architect has no stop, so it is one turn judged on spec-gatekeeper\'s report', () => {
  assert.equal(teamStops('build'), false, 'test-writer, implementer and spec-gatekeeper: no spec stop and no plan stop');
  assert.equal(teamStops('lite'), true, 'product-owner stops at the spec');
  assert.equal(teamStops(null), true, 'the full team');
  assert.equal(teamStops('architect,test-writer,implementer'), true, 'architect stops at the plan');
  // Without product-owner there is no feature directory, so the hook keeps no end record: the word is the report's.
  const agents = (...types) => types.map((type) => ({ type, background: false }));
  const s = state({ verdict: null, tasks: null, word: null, launches: agents('test-writer', 'implementer', 'spec-gatekeeper') });
  assert.deepEqual(failures(s, [0.5], 6, { team: 'build', markerSent: false, gateSeen: 'APPROVED' }), []);
  const rejected = failures(s, [0.5], 6, { team: 'build', markerSent: false, gateSeen: 'REJECTED' });
  assert.equal(rejected.length, 1, JSON.stringify(rejected));
  assert.match(rejected[0], /spec-gatekeeper's last report ends REJECTED, not APPROVED/);
  assert.ok(failures(s, [0.5], 6, { team: 'build', markerSent: false }).some((f) => /APPROVED is not recorded/.test(f)), 'no record and no report is still a failure');
  assert.ok(failures(s, [0.5], 6, { team: 'lite', gateSeen: 'APPROVED' }).some((f) => /APPROVED is not recorded/.test(f)), 'a team with a feature directory still needs the record');
});

test('#507 full run: under --login the project copy drops the settings hooks the personal install already registers', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skdup-'));
  const gate = (hook, mode = 'gate') => ({ type: 'command', command: `node "${hook}/speckit-team.mjs" ${mode}`, timeout: 15 });
  const personal = path.join(dir, 'personal.json');
  const project = path.join(dir, 'project.json');
  fs.writeFileSync(personal, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Skill|Agent', hooks: [gate('/home/u/.claude/hooks')] }] } }));
  fs.writeFileSync(project, JSON.stringify({ permissions: { allow: ['Bash(x)'] }, hooks: {
    PreToolUse: [{ matcher: 'Skill|Agent', hooks: [gate('/r/.claude/hooks')] }, { matcher: 'Bash', hooks: [{ type: 'command', command: 'mine.sh' }] }],
    SubagentStart: [{ matcher: 'architect', hooks: [gate('/r/.claude/hooks', 'start')] }] } }));
  assert.equal(dropDuplicateGates(project, personal), 2);
  const left = JSON.parse(fs.readFileSync(project, 'utf8'));
  assert.deepEqual(left, { permissions: { allow: ['Bash(x)'] }, hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'mine.sh' }] }] } }, 'only the team\'s gates go; the rest stays');
  fs.writeFileSync(personal, JSON.stringify({}));
  fs.writeFileSync(project, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Skill|Agent', hooks: [gate('/r/.claude/hooks')] }] } }));
  assert.equal(dropDuplicateGates(project, personal), 0, 'without a personal install the project copy keeps its gates');
  assert.equal(dropDuplicateGates(project, path.join(dir, 'missing.json')), 0);
});

test('#527 full run: a run that launched security-reviewer unasked fails, as one that launched load-tester does', () => {
  const s = state({ launches: [{ type: 'product-owner', background: false }, { type: 'security-reviewer', background: false }] });
  const f = failures(s);
  assert.ok(f.some((x) => /security-reviewer was launched, but the run did not pass --security/.test(x)), JSON.stringify(f));
  const named = state({ verdict: null, tasks: null, launches: ['test-writer', 'implementer', 'spec-gatekeeper', 'security-reviewer'].map((type) => ({ type, background: false })) });
  assert.ok(!failures(named, [0.5], 6, { team: 'build,security' }).some((x) => /security-reviewer/.test(x)), 'a --team that names it asked for it');
});

// #580: the gate fixtures commit spec, plan, tasks and the failing tests together, then the code. The test-first
// check reads the feature's commits from the spec's own, so those tests count: a range that left the spec's commit
// out refused the defect-control case's right answer, APPROVED.
test('#580: the gate fixtures pass the test-first check: their tests are committed with the spec, before the code', async () => {
  const { drift } = await import('../hooks/speckit-drift.mjs');
  for (const name of ['defect-control', 'defect']) {
    const repo = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'skfull-tf-')), 'repo');
    buildRepo(repo, { case: name });
    const r = drift(repo, { feature: 'specs/001-sum', testFirst: true });
    assert.deepEqual([r.problems.filter((p) => /Test-first/.test(p)), r.unchecked], [[], []], name);
  }
});
