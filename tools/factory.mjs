#!/usr/bin/env node
// Headless batch runner (#488): triages GitHub issues into /speckit-patch or /speckit-team (--team build,
// --team lite, or the full team), runs each as one headless Claude Code session in this checkout, and when the
// session's branch has a pull request with a failed check, sends the failed log back to the session, up to
// --max-ci-heal rounds.
//
//   node tools/factory.mjs --out <dir> (--issues 460,461 | --label P2) [--project <name>] [--model sonnet]
//                          [--max-cost 6] [--max-ci-heal 2] [--login]
//
// It costs money: every issue is a real session with --permission-mode bypassPermissions. ANTHROPIC_API_KEY must
// be set, unless --login: then the sessions run on your own Claude Code login. --max-cost is the ceiling in USD
// for one issue: its first call gets it as --max-budget-usd and each heal round what is left of it, since a
// resumed call counts its own cost from 0 (#564). Claude Code ends a call at the first response that takes it to
// its ceiling, so an issue can pass it by one response a call. Run it from a clean checkout on the branch the work should start from: before each issue the batch
// switches back to that branch, and it stops when the working tree is not as it was at the start.
// <dir>/factory.json has one entry per issue: track, session, cost, the turn's error if it had one, and what the
// checks said (green, red, pending, no-pr, no-checks, unread with ciError when gh failed otherwise, or skipped when the
// turn failed), with healError for a heal round that failed or pushed nothing, and healReply, what that round answered.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { turnError } from './full-run.mjs';

const PROTECTED_RE = /(?:^|[\s`'"])(\.specify\/|specs\/|\.claude\/|\.github\/|hooks\/speckit-(?:team|drift)\.mjs|agents\/[\w-]+\.md|skills\/[\w-]+\/SKILL\.md|install\.mjs)\b/i;
const MULTI_SLICE_RE = /\[P0\]|\[P1\]|\b(multi-module|architecture|public contract|schema migration|\d+ modules)\b/i;
const CAPABILITY_RE = /\b(add(?:s|ing)? (?:a )?(?:new )?(?:--\w+|flag|command|capability|option|output)|new CLI flag)\b/i;

export function triageIssue(issue, { project = null } = {}) {
  const text = (issue?.title ?? '') + '\n' + (issue?.body ?? '');
  const proj = project ? '--project ' + project + ' ' : '';
  if (MULTI_SLICE_RE.test(text)) {
    return { track: 'full', command: '/speckit-team ' + proj + '--yes ', reason: 'multi-slice capability or public contract' };
  }
  if (CAPABILITY_RE.test(text)) {
    return { track: 'lite', command: '/speckit-team ' + proj + '--team lite --yes ', reason: 'new flag, command or capability in one slice' };
  }
  if (PROTECTED_RE.test(text)) {
    return { track: 'build', command: '/speckit-team ' + proj + '--team build --yes ', reason: 'touches a protected path' };
  }
  return { track: 'patch', command: '/speckit-patch ' + proj, reason: 'small change outside protected paths' };
}

// What a list of checks says: a check as gh pr checks --json gives it (bucket: pass, fail, pending, skipping or
// cancel, beside its state) or as the API does (state or conclusion). A failed or cancelled check asks for a heal
// round while rounds are left; with none failed, one still running is pending, never green.
const FAILED = /^(fail|failure|error|timed_out|cancel|cancelled|action_required|startup_failure)$/i;
const RUNNING = /^(pending|queued|in_progress|waiting|requested|expected)$/i;
const saysOf = (c, re) => [c?.bucket, c?.state, c?.conclusion].some((v) => re.test(String(v ?? '')));
// #597: what a failed check may change on a team track. In the heal prompt, and in every call's system prompt, since a
// session may watch its pull request and fix a check before any heal round is sent (2026-12-22, a real run).
const SPEC_STANDS = 'The failure does not reopen the spec: when the check contradicts spec.md (the request, where there is none), an answer --yes took included, revise no spec, plan or task file and push nothing, and name the line and the check that disagree, for the user to decide';
const TEAM_RULE = "This session runs unattended on one issue. When you fix a failed check of its pull request yourself, re-run spec-gatekeeper and push only on spec-gatekeeper's APPROVED. "
  + SPEC_STANDS + '. This holds also when other instructions say to work until the checks are green.';

// On the patch track the prompt is the fix round /speckit-patch does not start on its own (its step 4 reports red and
// stops): a patch session has no feature, so implementer and test-writer would be refused by the gate (#564, 2026-12-14).
export function ciHealPrompt(checks = [], failedLogs = '', { round = 1, maxRounds = 2, track = null } = {}) {
  const failed = checks.filter((c) => saysOf(c, FAILED));
  if (!failed.length) return { status: checks.some((c) => saysOf(c, RUNNING)) ? 'pending' : 'green', prompt: null, failed: [] };
  const names = failed.map((c) => c.name || 'CI').join(', ');
  if (round > maxRounds) return { status: 'exhausted', prompt: null, failed: names };
  const trimmed = String(failedLogs ?? '').trim().slice(-4000);
  const head = 'CI check(s) failed (' + names + ', heal round ' + round + ' of ' + maxRounds + '). ';
  const ask = track === 'patch'
    ? 'This is your go for one fix round of this /speckit-patch run, on the branch already checked out: take step 2\'s notes again (the start is the commit checked out now) and create no branch; launch patcher once, in the foreground, as step 3 does, with the failure below as the change, a test that fails for this reason first and then the fix; then make step 4\'s checks against the new notes, commit, and push to the same branch. The pull request exists: open none. On ESCALATE or FAILED, push nothing and say why:\n\n'
    : 'Route the failure below to implementer or test-writer as a REJECTED reason is routed: when it needs a test, test-writer\'s failing test first, committed before implementer starts. Then re-run spec-gatekeeper and handle its REJECTED as the skill says; push only on its APPROVED. If it ends REJECTED, push nothing and say why. ' + SPEC_STANDS + ':\n\n';
  return { status: 'heal', failed: names, prompt: head + ask + trimmed };
}

const USAGE = 'usage: node tools/factory.mjs --out <dir> (--issues n,n | --label l) [--project p] [--model m] [--max-cost usd] [--max-ci-heal n] [--login]';
export function parseFactoryArgs(argv) {
  const o = { issues: [], label: null, project: null, model: 'sonnet', maxCost: 6, maxCiHeal: 2, login: false, out: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--login') { o.login = true; continue; }
    if (!['--out', '--issues', '--label', '--project', '--model', '--max-cost', '--max-ci-heal'].includes(k)) throw new Error('unknown argument ' + k + '; ' + USAGE);
    const v = argv[++i];
    if (v === undefined || v.startsWith('--')) throw new Error(k + ' takes a value; ' + USAGE);
    if (k === '--out') o.out = path.resolve(v);
    else if (k === '--issues') {
      o.issues = v.split(',').map((n) => n.trim()).filter(Boolean).map((n) => (/^\d+$/.test(n) ? Number(n) : NaN));
      if (!o.issues.length || o.issues.some(Number.isNaN)) throw new Error('--issues takes issue numbers separated by commas, not ' + v);
    } else if (k === '--label') o.label = v;
    else if (k === '--project') o.project = v;
    else if (k === '--model') o.model = v;
    else if (k === '--max-cost') {
      o.maxCost = Number(v);
      if (!Number.isFinite(o.maxCost) || o.maxCost <= 0) throw new Error('--max-cost takes a number of USD above 0, not ' + v);
    } else {
      o.maxCiHeal = Number(v);
      if (!Number.isInteger(o.maxCiHeal) || o.maxCiHeal < 0) throw new Error('--max-ci-heal takes a whole number of rounds, 0 or more, not ' + v);
    }
  }
  if (!o.out) throw new Error(USAGE);
  // Every issue is a paid session, so a batch is one somebody named: never every open issue by default.
  if (!o.issues.length && !o.label) throw new Error('name the batch with --issues or --label; ' + USAGE);
  return o;
}

// The issues of the batch as { number, title, body }. Each number given is asked for by itself, open or closed: a
// list of the open issues holds only the newest 30, and one that is not in it would be left out without a word.
// `gh` takes gh's arguments and returns a spawnSync result.
const LABEL_LIMIT = 100;
export function fetchIssues({ issues = [], label = null }, gh) {
  if (issues.length) {
    return issues.map((n) => {
      const r = gh(['issue', 'view', String(n), '--json', 'number,title,body']);
      let issue = null;
      try { issue = r.status === 0 ? JSON.parse(r.stdout) : null; } catch { /* not an issue */ }
      if (!issue || issue.number !== n) throw new Error('issue #' + n + ' could not be read: ' + (String(r.stderr ?? '').trim() || r.error?.message || 'gh exited ' + r.status));
      return issue;
    });
  }
  const r = gh(['issue', 'list', '--label', label, '--state', 'open', '--limit', String(LABEL_LIMIT), '--json', 'number,title,body']);
  let list = null;
  try { list = r.status === 0 ? JSON.parse(r.stdout) : null; } catch { /* not a list */ }
  if (!Array.isArray(list)) throw new Error('gh issue list --label ' + label + ' failed: ' + (String(r.stderr ?? '').trim() || r.error?.message || 'gh exited ' + r.status));
  return list;
}

// One headless turn's arguments. --max-budget-usd is Claude Code's own ceiling for the call, counted from the call's
// start also when it resumes a session (#564: 2.1.293 and 2.1.339, pinned in test/e2e.test.mjs), so maxCost here is
// what the issue has left.
export const claudeArgs = (prompt, { model, maxCost, resume = null, track = null }) => ['-p', prompt, '--model', model, '--permission-mode', 'bypassPermissions',
  '--output-format', 'json', '--max-budget-usd', String(maxCost), ...(track && track !== 'patch' ? ['--append-system-prompt', TEAM_RULE] : []), ...(resume ? ['--resume', resume] : [])];

// The checks of the pull request of the branch checked out, once they have finished, with the failed log of each
// run that has a failed job and the pull request's head; { noPr: true } when the branch has no pull request, null when
// the pull request has no checks, and { error } when gh failed for another reason (a rate limit, a lost login). Right after a push GitHub
// has not registered the new run yet and gh says "no checks reported", or the pull request still shows the head
// before the push (`expect`, the commit pushed): either is asked about `tries` times in all, `gap` ms apart (#564).
const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export function prChecks(gh, { wait = sleepSync, tries = 6, gap = 15_000, expect = null } = {}) {
  let checks;
  let head;
  for (let n = 1; ; n++) {
    gh(['pr', 'checks', '--watch', '--interval', '30']);
    // The head first: one that moves between the two reads then makes the checks look behind, never ahead.
    try { head = JSON.parse(gh(['pr', 'view', '--json', 'headRefOid']).stdout).headRefOid ?? null; } catch { head = null; }
    const r = gh(['pr', 'checks', '--json', 'name,state,bucket,link']);
    try { checks = JSON.parse(r.stdout); } catch { checks = null; /* no pull request, or no checks: gh says so on stderr */ }
    const found = Array.isArray(checks) && checks.length > 0;
    const behind = Boolean(expect && head && head !== expect);
    if (found && !behind) break;
    const said = String(r.stderr ?? '') + String(r.stdout ?? '');
    if (!found && !/no checks reported|no pull requests? found/i.test(said)) return { error: 'gh pr checks: ' + (said.trim().split('\n').pop() || 'exit ' + r.status) };
    if (n >= tries || !(behind || /no checks reported/i.test(said))) {
      if (found) break;
      return /no pull requests? found/i.test(said) ? { noPr: true } : null;
    }
    wait(gap);
  }
  const runs = [...new Set(checks.filter((c) => saysOf(c, FAILED)).map((c) => /\/actions\/runs\/(\d+)/.exec(String(c.link ?? ''))?.[1]).filter(Boolean))];
  const logs = runs.map((id) => String(gh(['run', 'view', id, '--log-failed']).stdout ?? '').trim()).filter(Boolean).join('\n');
  return { checks, logs, head };
}

// The commit the session pushed, from the remote-tracking ref its push moved, so a pull request still showing the
// head before the push is waited for; null unless the branch's upstream is the same branch on a remote (one cut from
// origin/main tracks that, and would never move).
export function pushedHead(git) {
  const branch = git('branch', '--show-current').stdout?.trim();
  const up = git('rev-parse', '--abbrev-ref', '@{u}').stdout?.trim();
  if (!branch || !up || !up.endsWith('/' + branch)) return null;
  return git('rev-parse', '--verify', '-q', '@{u}').stdout?.trim() || null;
}

// `invoke(prompt, session, budget, track)` runs one turn with `budget` USD as its ceiling and returns a spawnSync result;
// `checkCi(issue, round)` returns { checks, logs, head }, { error }, { noPr: true } or null; `prepare(issue)` returns why the issue cannot start, or
// null. A turn's cost is the session's so far (a resumed session counts the turns before it), so the largest seen is
// the issue's, and a heal round's budget is the ceiling less that. Under a cent left is no round.
// A batch fails when it stopped early or an issue was not delivered: an error, a failed turn, over its ceiling, red,
// unread, or no pull request at all (a session that stopped for the user, or one that changed nothing, #594).
export const batchFailed = (summary) => Boolean(summary.stopped) || summary.results.some((r) => r.error || r.status !== 0 || r.overCost
  || ['red', 'unread', 'no-pr'].includes(r.ciStatus));

export function runBatch({ out, issues = [], invoke, checkCi = null, prepare = null, project = null, maxCiHeal = 2, maxCost = Infinity, log = () => {} }) {
  fs.mkdirSync(out, { recursive: true });
  const results = [];
  let stopped = null;
  for (const issue of issues) {
    const cannot = prepare ? prepare(issue) : null;
    if (cannot) { stopped = 'issue #' + issue.number + ': ' + cannot; log('stopped at ' + stopped); break; }
    const tri = triageIssue(issue, { project });
    const initialPrompt = (tri.command + 'Fix issue #' + issue.number + ': ' + issue.title + '\n\n' + (issue.body ?? '')).trim();
    const r0 = invoke(initialPrompt, null, maxCost, tri.track);
    // Without claude no issue of the batch can run: say so once instead of once per issue.
    if (r0.error?.code === 'ENOENT') throw new Error('claude did not start (' + r0.error.message + '). Is Claude Code on PATH?');
    let res = null;
    try { res = JSON.parse(r0.stdout); } catch { /* claude printed no result */ }
    const error = r0.error?.message ?? turnError(res, r0.status);
    let session = res?.session_id ?? null;
    let cost = Number(res?.total_cost_usd) || 0;
    let ciStatus = 'skipped';
    let ciHealRounds = 0;
    let healError = null;
    let healReply = null;
    let lastHead = null;
    let ciError = null;
    const left = () => Math.round((maxCost - cost) * 1e4) / 1e4;
    if (checkCi && r0.status === 0 && !error) {
      for (let round = 1; ; round++) {
        const ci = checkCi(issue, round);
        if (ci?.error) { ciStatus = 'unread'; ciError = ci.error; break; }
        if (ci?.noPr) { ciStatus = 'no-pr'; break; }
        if (!ci?.checks?.length) { ciStatus = 'no-checks'; break; }
        const heal = ciHealPrompt(ci.checks, ci.logs ?? '', { round, maxRounds: maxCiHeal, track: tri.track });
        // A head that moved is a push, and the round's answer is in the pull request; one gh did not give says nothing.
        if (ci.head && lastHead && ci.head !== lastHead) healReply = null;
        if (heal.status === 'green' || heal.status === 'pending') { ciStatus = heal.status; break; }
        // Still failing on the same head after a heal round: it pushed nothing, and the next would get the same failure.
        if (round > 1 && ci.head && ci.head === lastHead) { ciStatus = 'red'; healError = 'pushed nothing'; break; }
        lastHead = ci.head ?? lastHead;
        if (heal.status === 'exhausted' || left() < 0.01) { ciStatus = 'red'; break; }
        ciHealRounds++;
        healReply = null;
        const rh = invoke(heal.prompt, session, left(), tri.track);
        let hres = null;
        try { hres = JSON.parse(rh.stdout); } catch { /* keep previous session/cost */ }
        if (hres?.session_id) session = hres.session_id;
        if (Number(hres?.total_cost_usd) > cost) cost = Number(hres.total_cost_usd);
        // A round that failed (the ceiling, an API error, no result) pushed nothing to wait for: the checks stay red.
        healError = rh.error?.message ?? turnError(hres, rh.status);
        if (healError) { ciStatus = 'red'; break; }
        if (typeof hres?.result === 'string') healReply = hres.result.trim().slice(-2000);
      }
    }
    if (ciStatus === 'green') healReply = null;
    results.push({ number: issue.number, title: issue.title, track: tri.track, command: tri.command.trim(), reason: tri.reason, session, cost, overCost: cost > maxCost, error, ciStatus, ciHealRounds, ...(healError ? { healError } : {}), ...(healReply ? { healReply } : {}), ...(ciError ? { ciError } : {}), status: r0.status });
    log('#' + issue.number + ' (' + tri.track + '): exit ' + r0.status + ', $' + cost.toFixed(2) + (cost > maxCost ? ' (over the ceiling of $' + maxCost + ')' : '') + ', checks ' + ciStatus + (ciError ? ' (' + ciError + ')' : '') + (error ? ', ' + error : '') + (healError ? ', heal round ' + ciHealRounds + ': ' + healError : '') + (healReply ? '\nheal round ' + ciHealRounds + ' answered: ' + healReply : ''));
  }
  const summary = { when: new Date().toISOString(), count: results.length, ...(stopped ? { stopped } : {}), results };
  fs.writeFileSync(path.join(out, 'factory.json'), JSON.stringify(summary, null, 2));
  return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const o = parseFactoryArgs(process.argv.slice(2));
    if (!o.login && !process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY is not set (or pass --login to use your own Claude Code login)');
    const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 << 20, ...opts });
    const gh = (args) => run('gh', args);
    const git = (...args) => run('git', args);
    const issues = fetchIssues(o, gh);
    // A session started from a parent Claude Code session would inherit its variables; and Git Bash would turn a
    // prompt that starts with / into a path (tools/full-run.mjs does the same for both).
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDECODE|CLAUDE_CODE_|CLAUDE_PID$|CLAUDE_EFFORT$|AI_AGENT$)/.test(k)));
    env.MSYS_NO_PATHCONV = '1';
    const start = git('rev-parse', '--abbrev-ref', 'HEAD').stdout.trim();
    const tree = git('status', '--porcelain').stdout;
    if (!start || start === 'HEAD') throw new Error('run it on a branch in a git checkout: every issue starts from that branch');
    const summary = runBatch({
      out: o.out,
      issues,
      project: o.project,
      maxCiHeal: o.maxCiHeal,
      maxCost: o.maxCost,
      log: console.log,
      // The session of the issue before may have left its own branch checked out: the next starts where the batch did.
      prepare: () => {
        if (git('rev-parse', '--abbrev-ref', 'HEAD').stdout.trim() !== start && git('switch', start).status !== 0) return 'git switch ' + start + ' failed, so the issue would be built on the one before it';
        return git('status', '--porcelain').stdout === tree ? null : 'the working tree is not as it was when the batch started (git status --short), so the issue would be built on what is left there';
      },
      invoke: (prompt, resume, budget, track) => run('claude', claudeArgs(prompt, { model: o.model, maxCost: budget, resume, track }), { env, timeout: 60 * 60_000 }),
      checkCi: () => prChecks(gh, { expect: pushedHead(git) }),
    });
    console.log('factory: ' + summary.count + ' of ' + issues.length + ' issues run' + (summary.stopped ? ', stopped at ' + summary.stopped : '') + '; ' + path.join(o.out, 'factory.json'));
    if (batchFailed(summary)) process.exit(1);
  } catch (e) {
    console.error('factory: ' + e.message);
    process.exit(2);
  }
}
