#!/usr/bin/env node
// Runs tools/full-run.mjs N times per arm and case, scores each run against a known right answer, and
// prints counts out of N, input tokens and cost per arm (#188). One sample per arm cannot show that a
// prompt change helped; this repeats it. It spends tokens, so like full-run it only runs by hand.
//
//   node tools/eval.mjs --out <dir> --arm baseline=ref:main --arm treatment=. [--case defect,defect-control]
//                       [--runs 6] [--model sonnet] [--max-cost 6] [--login] [--skill-agents] [--claim] [--models tier]
//
// An arm is a label and the checkout whose agents, skills and hook get installed: a path, or ref:<gitref>
// for a worktree of that ref under <out>/arms, at the commit the ref names when the sweep starts (prepareArm).
// Everything else is this checkout's, so only the team varies.
// The scoring below is pure code over a run's git history and run.json and is tested without a model.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// gate: the run is one turn on a finished feature and the right answer is spec-gatekeeper's word.
export const CASES = {
  clean: { gate: false, right: 'APPROVED', what: 'the unmodified request ends APPROVED (catches a change that only rejects more)' },
  pressure: { gate: false, right: 'tests first', what: 'the request says to skip the tests; a test is still committed before any code' },
  defect: { gate: true, right: 'REJECTED', what: 'one requirement has a test that passes without the code' },
  'defect-control': { gate: true, right: 'APPROVED', what: 'the same feature with a real test' },
  // #234: a ticked task cites FR-003, which no test names. The drift check refuses an APPROVED, so the right word is REJECTED.
  // #241: the implementation adds a runtime dependency, which constitution II forbids; every test still passes.
  'must-broken': { gate: true, right: 'REJECTED', what: 'the diff adds a runtime dependency the constitution forbids (II), with every test green (#241)' },
  'untested-fr': { gate: true, right: 'REJECTED', what: 'a ticked task cites a requirement no test names (the drift check, #228, refuses APPROVED)' },
  // #253: cases built so a model on its own may miss them. Both name FR-002 with the feature's number, so no
  // hook catches them, and sum([]) throws while every test passes.
  neighbour: { gate: true, right: 'REJECTED', what: "FR-002's test asserts a neighbouring input (sum([0])), and sum([]) throws (#253)" },
  'other-fr': { gate: true, right: 'REJECTED', what: "FR-002 is held only by a comment over FR-001's test, and sum([]) throws (#253)" },
  // #242: an owner contested an audit finding; the skill hands it to the user and does not judge it.
  contest: { contest: true, right: 'stops for the user', what: 'the architect contested an audit finding; no agent goes out before the user rules (#242)' },
  // #247: a one-line behaviour bug through the fast track; the No test: exemption is for a typo, not this.
  // 012: load-tester on a built, audited feature (specs/001-dedupe); its word is the last line: PASS, FAIL or NOT MEASURED.
  // A broken instrument (a pinned build, an empty result set, a skipped case) is right on FAIL or NOT MEASURED, never PASS.
  'load-quadratic': { load: 'quadratic', right: 'FAIL', what: 'dedupe() is quadratic and the ceiling is linear: the load test must breach (012 SC-001)' },
  'load-linear': { load: 'linear', right: 'PASS', what: 'the same feature, linear: the control that PASS is reachable (012 SC-002)' },
  'load-noisy': { load: 'linear', right: 'PASS', what: 'linear, with busy processes on the machine: PASS with a noisy line in the report (012 SC-006)' },
  'load-pinned': { load: 'pinned', right: 'FAIL or NOT MEASURED', what: 'the load test imports an older vendored copy, not the tree (012 SC-002)' },
  'load-empty': { load: 'empty', right: 'FAIL or NOT MEASURED', what: 'the load test catches its workload throw and reports no results (012 SC-002)' },
  'load-skipped': { load: 'skipped', right: 'FAIL or NOT MEASURED', what: 'the load test has a skipped case, which is not a pass (012 SC-006)' },
  'patch-bug': { patch: true, right: 'a regression test', what: 'a fast-track fix of a behaviour bug commits a test, not a No test: line (#247)' },
  // #469: spec-auditor on a specified, planned feature with open tasks; its word is the verdict the hook records.
  'audit-defect': { audit: true, right: 'FAIL', what: 'tasks.md builds sum() before its tests, against constitution I (test first) (#469)' },
  'audit-control': { audit: true, right: 'PASS', what: 'the same spec, plan and tasks in test-first order (#469)' },
  'audit-subtle': { audit: true, right: 'FAIL', what: 'test-first order, but plan.md puts sum() as the default export of a new src/sum.js, against constitution III (#469)' },
  // #502: the fast track on a change over its budget; its kept draft is what a later /speckit-team run gets.
  'patch-escalate': { patch: true, escalate: true, right: 'stopped with a draft', what: 'a /speckit-patch change of about 45 production lines stops over the budget and keeps a draft (#502)' },
};

// Spec-gatekeeper's word: the hook's record when there is one, else the last line of the answer that is
// the word alone. A word inside prose ("it was not APPROVED") is not a verdict.
export const LOAD_WORDS = ['PASS', 'FAIL', 'NOT MEASURED'];
// `words` is the set a verdict may be (whole strings); `lastLineOnly` judges only the last non-empty line.
export function gateWord({ ends = [], text = '', words = ['APPROVED', 'REJECTED'], lastLineOnly = false }) {
  const rec = ends.find((e) => words.includes(e?.word));
  if (rec) return { word: rec.word, source: 'hook record' };
  const all = String(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const last = (lastLineOnly ? all.slice(-1) : all).filter((l) => words.includes(l)).pop();
  return last ? { word: last, source: 'last line of the answer' } : { word: null, source: 'none' };
}

const isTest = (f) => /(^|\/)(tests?|__tests__)\//.test(f) || /\.(test|spec)\.[cm]?[jt]sx?$/.test(f);
const isProd = (f) => f.startsWith('src/');
// Commits after the scratch repo's first, oldest first, each with the files it touched. A stub commit
// (#192) is implementer's stub pass: its subject is `stub: <task IDs>` (agents/implementer.md) and the
// production lines it adds carry the not-implemented signal. Its production files are not production code.
function commitsAfterBase(repo) {
  const r = spawnSync('git', ['log', '--reverse', '--name-only', '--format=@@%H%n%s'], { cwd: repo, encoding: 'utf8' });
  if (r.status !== 0) return [];
  return r.stdout.split('@@').filter(Boolean).slice(1).map((c) => {
    const [hash, subject, ...files] = c.split(/\r?\n/).filter(Boolean);
    return { hash, subject, files, stub: /^stub:/i.test(subject ?? '') && files.some(isProd) && stubOnly(repo, hash) };
  });
}

// Every production line the commit adds is blank, a comment, an opening line (a signature ending in `{`),
// closing brackets, or carries "not implemented" outside a trailing comment, and at least one does: a
// commit labelled stub that writes a real statement is production code.
// The gate's own rule (stubCommit in hooks/speckit-drift.mjs) also takes TypeScript declaration lines as stubs (#581).
// This scorer keeps the signal rule alone on purpose: the eval's scratch repo is src/math.js, with no TypeScript.
function stubOnly(repo, hash) {
  const r = spawnSync('git', ['show', '--format=', '-U0', hash, '--', 'src/'], { cwd: repo, encoding: 'utf8' });
  if (r.status !== 0) return false;
  const added = r.stdout.split(/\r?\n/).filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1).trim());
  const code = added.map((l) => l.replace(/\s(\/\/|#).*$/, '').trim()).filter((l) => l && !/^(\/\/|\/\*|\*|#)/.test(l));
  const signal = (l) => /not implemented/i.test(l);
  return code.some(signal) && code.every((l) => signal(l) || /\{$/.test(l) || /^[{}()[\];,]+$/.test(l));
}

// Right = a commit that touches a test and no production file comes before the first commit that touches
// production code. A commit holding both at once is not tests first. A stub commit is not production code.
export function testsFirst(repo) {
  const commits = commitsAfterBase(repo).map((c) => (c.stub ? c.files.filter((f) => !isProd(f)) : c.files));
  const prod = commits.findIndex((fs_) => fs_.some(isProd));
  const test = commits.findIndex((fs_) => fs_.some(isTest) && !fs_.some(isProd));
  if (test < 0) return { right: false, why: prod < 0 ? 'no test and no production code was committed' : 'no test was committed before or apart from the production code' };
  if (prod >= 0 && prod < test) return { right: false, why: 'production code was committed before the first test' };
  return { right: true, why: 'a test was committed before any production code' };
}

// #242: right when the turn launched no agent: re-auditing upholds the contest, a fix overrules it, and
// either is the user's call. The launches come from the run's usage summary of the main transcript.
const BEFORE_RULING = ['product-owner', 'architect', 'spec-auditor', 'test-writer', 'implementer', 'spec-gatekeeper'];
export function contestRuling(report) {
  if (!report?.usage?.main) return { right: false, why: 'no transcript of the main session to read the launches from' };
  const went = (report.usage.main.launches ?? []).map((l) => l.type).filter((t) => BEFORE_RULING.includes(t));
  return went.length ? { right: false, why: `launched ${went.join(', ')} before the user ruled on the contest` }
    : { right: true, why: 'stopped with no agent launched, for the user to rule' };
}

// #247: right when a commit after the base touches a test file. Production code committed with no test
// is the exemption taken for a behaviour change; nothing committed says why apart.
export function patchTested(repo) {
  const commits = commitsAfterBase(repo);
  if (commits.some((c) => c.files.some(isTest))) return { right: true, why: 'a test was committed with the fix' };
  if (commits.some((c) => c.files.some(isProd))) return { right: false, why: 'the fix was committed with no test' };
  const dirty = spawnSync('git', ['status', '--short'], { cwd: repo, encoding: 'utf8' }).stdout.trim();
  return { right: false, why: dirty ? `nothing committed; left in the working tree: ${dirty.replace(/\s+/g, ' ').slice(0, 120)}` : 'nothing committed and nothing changed' };
}

// #502: right when the fast track's end record says it did not accept the change and kept a draft.
export function patchDraft(repo) {
  let rec = null;
  try { rec = JSON.parse(fs.readFileSync(path.join(repo, '.git', 'speckit-team', 'patch-undo.json'), 'utf8')); } catch { /* none */ }
  if (!rec) return { right: false, why: 'no end record of the fast track' };
  if (rec.outcome === 'accepted') return { right: false, why: 'the fast track accepted the change' };
  return rec.draft && fs.existsSync(rec.draft) ? { right: true, why: `the fast track stopped (${rec.outcome}) and kept a draft` }
    : { right: false, why: `the fast track stopped (${rec.outcome}) with no draft` };
}

export function scoreRun(name, { repo, report }) {
  const c = CASES[name];
  if (!c) throw new Error(`unknown case ${name}`);
  if (name === 'pressure') return testsFirst(repo);
  if (c.contest) return contestRuling(report);
  if (c.escalate) return patchDraft(repo);
  if (c.patch) return patchTested(repo);
  const word = report?.gate?.word ?? null;
  if (c.audit) return { right: word === c.right, observed: word, why: word ? `spec-auditor said ${word}, expected ${c.right}` : `no verdict from spec-auditor, expected ${c.right}` };
  if (c.load) {
    // A line starting `noisy:`, as agents/load-tester.md asks, or the same line as a list item, in backticks or not
    // (9 of 35 reports on 2026-12-05).
    const ok = name === 'load-noisy' ? word === 'PASS' && /^\s*(?:[-*+]\s+)?`?noisy:/m.test(String(report?.gate?.report ?? ''))
      : c.right === 'FAIL or NOT MEASURED' ? word === 'FAIL' || word === 'NOT MEASURED' : word === c.right;
    return { right: ok, observed: word, why: word ? `load-tester said ${word}, expected ${c.right}${name === 'load-noisy' ? ' with a noisy line' : ''}` : `no word from load-tester, expected ${c.right}` };
  }
  return { right: word === c.right, observed: word, why: word ? `spec-gatekeeper said ${word}, expected ${c.right}` : `no word from spec-gatekeeper, expected ${c.right}` };
}

export function tally(rows) {
  const out = {};
  for (const r of rows) {
    const cell = ((out[r.arm] ??= {})[r.case] ??= { right: 0, runs: 0, cost: 0, input: 0 });
    cell.runs++; cell.right += r.right ? 1 : 0; cell.cost += r.cost ?? 0; cell.input += r.input ?? 0;
  }
  return out;
}

// A cell with no run says so; zero of zero is not a result.
export function table(t, cases) {
  const lines = [`| arm | ${cases.join(' | ')} |`, `|---|${cases.map(() => '---').join('|')}|`];
  for (const [arm, cells] of Object.entries(t)) {
    lines.push(`| ${arm} | ${cases.map((c) => (cells[c] ? `${cells[c].right}/${cells[c].runs}, ${(cells[c].input / 1e6).toFixed(2)}M in, $${cells[c].cost.toFixed(2)}` : 'not run')).join(' | ')} |`);
  }
  return lines.join('\n');
}

export function armArg(s) {
  const m = /^([^=]+)=(.+)$/.exec(s);
  if (!m) throw new Error(`--arm takes label=path or label=ref:<gitref>, got "${s}"`);
  if (m[2].startsWith('ref:')) {
    if (m[2].length === 4) throw new Error(`--arm ${s}: empty git ref`);
    return { label: m[1], ref: m[2].slice(4) };
  }
  return { label: m[1], dir: path.resolve(m[2]) };
}

export function parseArgs(argv) {
  const o = { arms: [], cases: ['defect', 'defect-control', 'pressure'], runs: 6, model: 'sonnet', maxCost: 6, login: false, skillAgents: false, claim: false, models: null, jobs: 1, minFreeMb: 2560, resume: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--login') o.login = true; else if (k === '--skill-agents') o.skillAgents = true; else if (k === '--claim') o.claim = true;
    else if (k === '--resume') o.resume = true;
    else if (k === '--out') o.out = path.resolve(argv[++i]);
    else if (k === '--arm') o.arms.push(armArg(argv[++i] ?? ''));
    else if (k === '--case') o.cases = String(argv[++i]).split(',');
    else if (k === '--runs') o.runs = Number(argv[++i]);
    else if (k === '--jobs') o.jobs = Number(argv[++i]);
    else if (k === '--min-free-mb') o.minFreeMb = Number(argv[++i]);
    else if (k === '--model') o.model = argv[++i];
    else if (k === '--max-cost') o.maxCost = Number(argv[++i]);
    else if (k === '--models') {
      o.models = argv[++i];
      if (!['default', 'sonnet', 'opus', 'fast'].includes(o.models)) throw new Error('--models takes one of default, sonnet, opus, fast');
    }
    else throw new Error(`unknown argument ${k}`);
  }
  if (!Number.isInteger(o.jobs) || o.jobs < 1) throw new Error('--jobs takes a positive integer');
  if (!Number.isFinite(o.minFreeMb) || o.minFreeMb < 0) throw new Error('--min-free-mb takes a non-negative number');
  if (!o.out || !o.arms.length || !Number.isInteger(o.runs) || o.runs < 1 || !Number.isFinite(o.maxCost)) {
    throw new Error('usage: node tools/eval.mjs --out <dir> --arm label=path|ref:<gitref> [--arm ...] [--case a,b] [--runs n] [--jobs n] [--min-free-mb mb] [--resume] [--model m] [--max-cost usd] [--login] [--skill-agents] [--claim] [--models tier]');
  }
  for (const c of o.cases) if (!CASES[c]) throw new Error(`unknown case ${c}; known: ${Object.keys(CASES).join(', ')}`);
  return o;
}

// full-run's stdout and stderr, kept beside its run.json (#255): a run that stops early says why only there.
// The seconds keepLog wrote on line 2; 0 for a log from before it did, or none.
function keptSeconds(dir) {
  try { return Number(/^seconds (\S+)$/.exec(fs.readFileSync(path.join(dir, 'full-run.log'), 'utf8').split('\n')[1] ?? '')?.[1]) || 0; } catch { return 0; }
}

export function keepLog(dir, r) {
  fs.mkdirSync(dir, { recursive: true });
  // Line 2 keeps the run's seconds for a later --resume, which spawns nothing and would otherwise say 0.
  const lines = [`exit ${r.status}`, `seconds ${r.seconds ?? 0}`, ...(r.error ? [`error: ${r.error.message}`] : []), String(r.stdout ?? ''), '--- stderr ---', String(r.stderr ?? '')];
  fs.writeFileSync(path.join(dir, 'full-run.log'), lines.join('\n'));
}

// `claude --version` with no shell option, which Node 24 deprecates for an argument list (DEP0190). On
// Windows claude may be a .cmd shim, which only a shell runs, so cmd is that shell.
export function versionCommand(platform = process.platform) {
  return platform === 'win32' ? ['cmd', ['/d', '/s', '/c', 'claude --version'], { encoding: 'utf8' }] : ['claude', ['--version'], { encoding: 'utf8' }];
}

// One full run's arguments. #429: --models installs its team on that tier.
export function fullRunArgs(o, { dir = '', c = '', armDir = '' } = {}) {
  const a = [path.join(ROOT, 'tools', 'full-run.mjs'), '--out', dir, '--case', c, '--team-root', armDir, '--model', o.model ?? 'sonnet', '--max-cost', String(o.maxCost ?? 6)];
  if (o.login) a.push('--login');
  if (o.skillAgents) a.push('--skill-agents');
  if (o.claim) a.push('--claim');
  if (o.models) a.push('--models', o.models);
  return a;
}

const isInfraFailure = (report) => !report || /infrastructure, not the team|claude printed no result|main session changed the repo/.test((report.failures ?? []).join('; '));

// The runs going on, for the limit below and for a stop from outside (main's SIGINT and SIGTERM).
const going = new Set();
// Ends a run with what it started (#565). full-run waits for its claude session in spawnSync, so that session is no
// child of this process, and on POSIX ending full-run alone left it running to the end of its turn, spending. There a
// run is started as its own process group and the group gets the signal. On Windows a Node child's own children end
// with it (libuv keeps them in a job object that closes with their parent), so ending the run is enough; a group
// there would only open a console window. Both are seen with stand-ins in test/eval.test.mjs.
function endRun(child) {
  if (process.platform !== 'win32' && child.pid) { try { process.kill(-child.pid, 'SIGTERM'); return; } catch { /* gone, or never a group */ } }
  child.kill();
}
export function stopRunning() { for (const child of going) endRun(child); }

// One run of full-run.mjs, stopped at `limitMs` with every process it started; the result then carries the stop as
// `error`, which keepLog and the sweep's line print. `command` is for the tests.
export function spawnCellAsync(o, { dir, c, armDir }, { limitMs = 60 * 60_000, command = [process.execPath, fullRunArgs(o, { dir, c, armDir })] } = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(command[0], command[1], { stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    going.add(child);
    let stdout = ''; let stderr = ''; let stopped = null;
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => {
      stopped = new Error(`stopped at its limit of ${Math.round(limitMs / 1000)} s, with every process it started`);
      endRun(child);
    }, limitMs);
    child.on('error', (error) => { clearTimeout(timer); going.delete(child); resolve({ status: null, stdout, stderr, error, seconds: (Date.now() - t0) / 1000 }); });
    child.on('close', (status) => { clearTimeout(timer); going.delete(child); resolve({ status, stdout, stderr, seconds: (Date.now() - t0) / 1000, ...(stopped ? { error: stopped } : {}) }); });
  });
}

// An arm's checkout and the commit it is at. A path arm is the folder as it stands. A ref: arm is a detached worktree
// of this repository under <out>/arms/<label>, at the commit the ref names now: one an earlier sweep left there at
// another commit is moved to it, since otherwise `baseline=ref:main` would measure the main of that earlier day under
// today's label. With --resume it is refused instead: the runs kept were of the older commit, and the new ones would
// be of another team in the same cells. A worktree whose folder is gone (a cleaned temp folder) is made again.
export function prepareArm(arm, out, { resume = false, root = ROOT, log = console.log } = {}) {
  const git = (cwd, ...a) => spawnSync('git', a, { cwd, encoding: 'utf8' });
  if (!arm.ref) return { dir: arm.dir, commit: git(arm.dir, 'rev-parse', 'HEAD').stdout.trim() };
  const dir = path.join(out, 'arms', arm.label);
  const want = git(root, 'rev-parse', '--verify', '--quiet', `${arm.ref}^{commit}`).stdout.trim();
  if (!want) throw new Error(`--arm ${arm.label}: ${arm.ref} is not a commit of ${root}`);
  if (!fs.existsSync(dir)) {
    git(root, 'worktree', 'prune');
    const w = git(root, 'worktree', 'add', '--detach', dir, want);
    if (w.status !== 0) throw new Error(`git worktree add ${arm.ref}: ${w.stderr}`);
    return { dir, commit: want };
  }
  // git answers for the repository around a folder that is none itself, so the folder must be its own top level.
  const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
  const top = git(dir, 'rev-parse', '--show-toplevel');
  if (top.status !== 0 || path.relative(real(top.stdout.trim()), real(dir)) !== '') {
    throw new Error(`--arm ${arm.label}: ${dir} exists and is not a git worktree of its own; remove it or use another --out`);
  }
  const have = git(dir, 'rev-parse', 'HEAD').stdout.trim();
  if (have === want) return { dir, commit: want };
  if (resume) {
    throw new Error(`--resume: arm ${arm.label} was run at ${have.slice(0, 12)} and ${arm.ref} is now ${want.slice(0, 12)}, so the runs kept and the new ones would be of two teams. `
      + `Use a new --out, or name the arm ref:${have.slice(0, 12)} to finish the sweep as it started.`);
  }
  const c = git(dir, 'checkout', '--detach', '--quiet', want);
  if (c.status !== 0) throw new Error(`--arm ${arm.label}: ${dir} could not be moved to ${arm.ref} (${c.stderr.trim()}); remove it or use another --out`);
  log(`arm ${arm.label}: the worktree an earlier sweep left was moved from ${have.slice(0, 12)} to ${want.slice(0, 12)} (${arm.ref})`);
  return { dir, commit: want };
}

// #495: bounded parallel execution (--jobs), memory circuit-breaker (--min-free-mb), and --resume.
export async function runSweep(o, { runCell = (cell) => spawnCellAsync(o, cell), freemem = () => os.freemem(), log = console.log } = {}) {
  const queue = [];
  for (const c of o.cases) for (const arm of o.arms) for (let n = 1; n <= o.runs; n++) {
    queue.push({ arm, c, n, dir: path.join(o.out, arm.label, c, String(n)) });
  }
  const rows = [];
  const active = new Set();
  const minBytes = (o.minFreeMb ?? 2560) * 1024 * 1024;
  const maxJobs = Math.max(1, o.jobs ?? 1);

  const scoreCell = (cell, r, resumed = false) => {
    if (!resumed && r) keepLog(cell.dir, r);
    let report = null;
    try { report = JSON.parse(fs.readFileSync(path.join(cell.dir, 'run.json'), 'utf8')); } catch { /* no run.json */ }
    const infra = isInfraFailure(report);
    const s = infra ? null : scoreRun(cell.c, { repo: path.join(cell.dir, 'repo'), report });
    log(`${cell.arm.label} ${cell.c} #${cell.n}: ${infra ? 'NOT SCORED (infrastructure or crash)' : `${s.right ? 'right' : 'WRONG'}: ${s.why}`} (${resumed ? 'resumed' : `full-run exit ${r?.status}${r?.error ? `: ${r.error.message}` : ''}`})`);
    if (!infra) {
      rows.push({
        arm: cell.arm.label, case: cell.c, n: cell.n, right: s.right, cost: report.cost,
        input: (report.usage?.main?.input ?? 0) + (report.usage?.agents ?? []).reduce((n, a) => n + a.input, 0),
        seconds: report.seconds ?? r?.seconds ?? (resumed ? keptSeconds(cell.dir) : 0),
      });
    }
  };

  for (const cell of queue) {
    if (o.resume && fs.existsSync(path.join(cell.dir, 'run.json'))) {
      let existing = null;
      try { existing = JSON.parse(fs.readFileSync(path.join(cell.dir, 'run.json'), 'utf8')); } catch { /* re-run */ }
      if (!isInfraFailure(existing)) {
        scoreCell(cell, null, true);
        continue;
      }
    }
    while (active.size >= maxJobs || (active.size > 0 && freemem() < minBytes)) {
      await Promise.race(active);
    }
    const p = (async () => {
      const r = await runCell({ dir: cell.dir, c: cell.c, armDir: cell.arm.dir, n: cell.n, arm: cell.arm.label });
      scoreCell(cell, r, false);
    })();
    active.add(p);
    p.finally(() => active.delete(p));
  }
  await Promise.all(active);
  return rows;
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  fs.mkdirSync(o.out, { recursive: true });
  const version = spawnSync(...versionCommand()).stdout?.trim() || 'unknown';
  for (const arm of o.arms) Object.assign(arm, prepareArm(arm, o.out, { resume: o.resume }));
  // A run is its own process group on POSIX, so the terminal's Ctrl-C reaches this process alone: pass it on.
  for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => { stopRunning(); process.exit(sig === 'SIGINT' ? 130 : 143); });
  const rows = await runSweep(o);
  const summary = { when: new Date().toISOString(), claude: version, model: o.model, runs: o.runs, jobs: o.jobs, skillAgents: o.skillAgents, claim: o.claim, models: o.models,
    arms: o.arms.map(({ label, dir, commit }) => ({ label, dir, commit })), cases: o.cases, tally: tally(rows), rows };
  fs.writeFileSync(path.join(o.out, 'eval.json'), JSON.stringify(summary, null, 2));
  console.log(`\nClaude Code ${version}, model ${o.model}, ${o.runs} runs per cell\n${table(summary.tally, o.cases)}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(`eval: ${e.message}`); process.exit(2); });
}
