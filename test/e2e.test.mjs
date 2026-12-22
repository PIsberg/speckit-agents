// Run: npm test (or node tools/test.mjs test/e2e.test.mjs)
// End to end: the real Claude Code, the team installed by install.mjs into a throwaway config dir,
// and a fake Anthropic API on localhost instead of a model. Unit tests feed the hook JSON by hand,
// so they cannot show that Claude Code fires it; these do, at no cost and with no login.
// Tier 1 answers every model request with an error and stops the session at the first one, so a
// guardrail that holds before any model call shows as zero model requests. Tier 2 scripts the model
// instead: it asks for the tool calls an agent would make, and the tests read the hook's decision
// in the next request and the state files under .git/speckit-team/. The last three script a whole /speckit-team
// run per leg (agents, skill-agents, hybrid) and judge it with full-run's checkRun; a full pipeline run with real
// models is #46.
import { describe, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { claudeArgs } from '../tools/factory.mjs';
import { answer, buildRepo, checkRun, newMarker, turnError } from '../tools/full-run.mjs';
import { summarise } from '../tools/usage.mjs';
import { initRepo } from './hook-helpers.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
// Each test has its own repo, config dir and fake API on a port of its own, and spends nearly all its
// time waiting on a claude process, so they run a few at a time: `test` queues them, and the suite at
// the end of the file runs the queue. One at a time, this file took 148 s of the suite's 231 on
// Windows (2026-10-11). SPECKIT_E2E_CONCURRENCY=1 runs them one by one again.
const queued = [];
const test = (...args) => { queued.push(args); };
const CONCURRENCY = Number(process.env.SPECKIT_E2E_CONCURRENCY) || Math.max(1, Math.min(4, os.availableParallelism() - 1));
// #329: one windows-latest job stalled for a few minutes (2026-11-11): tests that take 5 to 15 s took 67 to
// 147 s, git-only tests in other files as much, and the job as a whole only 66 s longer than a passing
// one. SPECKIT_E2E_TIME_SCALE multiplies every limit below, each test's timeout and the time a claude
// session gets before it is killed; CI sets it to 3 on Windows. A real hang fails that much later.
const TIME_SCALE = Number(process.env.SPECKIT_E2E_TIME_SCALE) || 1;
const scaled = (ms) => Math.round(ms * TIME_SCALE);
// A claude process the timer kills is a failure of its own: carrying on with what it left made the
// stall read as a missing verdict file (ENOENT), not as a session cut short.
function killAfter(child, ms, reject) {
  return setTimeout(() => {
    child.kill();
    reject(new Error(`claude did not finish in ${ms / 1000} s and was killed (SPECKIT_E2E_TIME_SCALE=${TIME_SCALE}, #329)`));
  }, ms);
}
// Spawned without a shell, as in install.test.mjs: a missing claude, or an npm-installed claude.cmd,
// reports these skipped, not passed, except in CI, where SPECKIT_REQUIRE_CLAUDE=1 makes them fail.
const noClaude = spawnSync('claude', ['--version']).status === 0 || process.env.SPECKIT_REQUIRE_CLAUDE === '1' ? false : 'no claude executable on PATH';

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd, stdio: 'ignore' });

// A Spec Kit repo as far as the gate can tell: an active feature, its four fingerprinted files, and
// a speckit-implement skill for the typed command to expand. The team goes into its own config dir.
function setup({ models = null } = {}) {
  // The long path: on the Windows runner the temp dir is an 8.3 name (RUNNER~1), and Claude Code
  // refuses an isolation worktree whose path git spells differently (2.1.293, #40).
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sk-e2e-')));
  const repo = path.join(tmp, 'repo');
  const cfg = path.join(tmp, 'config');
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
  };
  fs.mkdirSync(repo);
  initRepo(repo);
  // The scripted agent runs plain git under the machine's global config; pin the bytes it checks out.
  git(repo, 'config', 'core.autocrlf', 'false');
  write('.specify/feature.json', JSON.stringify({ feature_directory: 'specs/001-x' }));
  write('.specify/memory/constitution.md', '# Constitution\n');
  write('specs/001-x/spec.md', '# Spec\n');
  write('specs/001-x/plan.md', '# Plan\n');
  write('specs/001-x/tasks.md', '- [ ] T001 a\n');
  write('.claude/skills/speckit-implement/SKILL.md', '---\nname: speckit-implement\ndescription: Implement the tasks.\n---\nReply with the word implementing.\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'init');
  execFileSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--claude-dir', cfg, ...(models ? ['--models', models] : [])], { stdio: 'ignore' });
  // SC-004: with the installed hook replaced by a no-op, the fast track's e2e cases must fail.
  if (process.env.SPECKIT_E2E_NO_HOOK === '1') fs.writeFileSync(path.join(cfg, 'hooks', 'speckit-team.mjs'), 'process.exit(0);\n');
  return { repo, cfg, hook: path.join(cfg, 'hooks', 'speckit-team.mjs'), write };
}

// The verdict recorded for 001-x, or 'none recorded'.
const verdict = (x) => (fs.existsSync(path.join(x.repo, '.git', 'speckit-team', 'verdicts', '001-x.json')) ? state(x, 'verdicts', '001-x.json').verdict : 'none recorded');

// Records a PASS for the files as they are now, through the installed verdict hook itself.
function recordPass({ repo, hook }) {
  execFileSync(process.execPath, [hook, 'verdict'], {
    cwd: repo,
    input: JSON.stringify({ hook_event_name: 'SubagentStop', cwd: repo, agent_id: 'e2e', last_assistant_message: 'No findings.\nVERDICT: PASS' }),
  });
}

// The child's environment: the throwaway config dir and the fake API, and nothing inherited that
// could change how Claude Code behaves. A parent Claude Code session passes its own CLAUDE_* and
// CLAUDE_CODE_* variables down, and a developer's CLAUDE_CODE_FORK_SUBAGENT would decide whether
// agents run in the background. Any other credential could send a request somewhere real.
// CLAUDE_CODE_AUTO_MODE_SERVER=0: from about 2.1.319, auto mode behind a base URL asks the server to
// review actions inside the model requests, which the fake API cannot do, so it refuses every Agent
// call (`auto_mode_no_check_in_session`, #280). With it off, Claude Code sends its own classifier
// requests again, which the fake answers; older releases ignore the variable.
function fakeEnv(cfg, port, extra = {}) {
  return {
    // NODE_TEST_CONTEXT: this file runs under node --test, and a `node --test` the session runs (an agent's, the
    // hook's) would otherwise report to it and run no test file at all.
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC_|AI_AGENT$|NODE_TEST_CONTEXT$)/.test(k))),
    CLAUDE_CONFIG_DIR: cfg,
    ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`,
    ANTHROPIC_API_KEY: 'sk-ant-e2e-fake',
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    CLAUDE_CODE_AUTO_MODE_SERVER: '0',
    DISABLE_AUTOUPDATER: '1',
    ...extra,
  };
}

// Runs `claude -p <prompt>` against a fake API and returns its exit code, its JSON result (if it
// finished on its own) and how many model requests reached the fake API.
async function claude({ repo, cfg }, prompt) {
  let modelRequests = 0;
  let child;
  const server = http.createServer((req, res) => {
    req.resume();
    if (req.method === 'POST' && req.url.startsWith('/v1/messages')) {
      modelRequests++;
      // The question is answered: the prompt got past the gate. Stop rather than sit out retries.
      child?.kill();
    }
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'fake API for speckit-agents e2e tests' } }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const env = fakeEnv(cfg, server.address().port);
  try {
    return await new Promise((resolve, reject) => {
      let out = '';
      let err = '';
      child = spawn('claude', ['-p', prompt, '--output-format', 'json'], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] });
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { err += d; });
      child.on('error', reject);
      const timer = killAfter(child, scaled(60_000), reject);
      child.on('close', (code) => {
        clearTimeout(timer);
        let result = null;
        try { result = JSON.parse(out); } catch { /* killed, or not JSON */ }
        resolve({ code, result, modelRequests, out, err });
      });
    });
  } finally {
    server.close();
  }
}

const show = (r) => `exit ${r.code}, ${r.modelRequests} model requests\nstdout: ${r.out.slice(0, 1500)}\nstderr: ${r.err.slice(0, 800)}`;

function assertBlocked(r, reason) {
  assert.equal(r.modelRequests, 0, `the prompt reached the model:\n${show(r)}`);
  assert.equal(r.result?.num_turns, 0, show(r));
  assert.equal(r.result?.total_cost_usd, 0, show(r));
  assert.match(r.out, reason, show(r));
}

test('a typed /speckit-implement is stopped before any model call until spec-auditor has passed', { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  assertBlocked(await claude(s, '/speckit-implement'), /spec-auditor has not passed specs\/001-x/);
});

test('with a PASS on the current files, /speckit-implement goes through to the model', { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await claude(s, '/speckit-implement');
  // Without this case, a fake API Claude Code never called would pass the test above too.
  assert.ok(r.modelRequests >= 1, `the gate blocked a passed audit:\n${show(r)}`);
});

test('an edit to spec.md after the PASS stops /speckit-implement again', { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  recordPass(s);
  s.write('specs/001-x/spec.md', '# Spec\n\nFR-001 changed after the audit.\n');
  assertBlocked(await claude(s, '/speckit-implement'), /changed after the audit of specs\/001-x/);
});

// Tier 2: a scripted fake model. Each request is told apart by a marker in its first user message:
// the -p prompt for the main session, the Agent call's prompt for a subagent. A sender's nth request
// gets its nth scripted reply, then plain text that ends the turn. Auto mode's safety classifier
// gets an answer that allows the action. Built against Claude Code 2.1.296's request format.
const MAIN = 'e2e main session';
const say = (text) => ({ text });
const call = (name, input) => ({ name, input });
// A write the scope hook cannot see (#210 reads redirections and file commands, not what node -e does),
// so it reaches the check after it: the lane check at Stop, or a verdict on since-changed files.
const unseenWrite = (rel, text = '1', append = false) => call('Bash', {
  command: `node -e "const fs=require('fs');fs.mkdirSync(require('path').dirname('${rel}'),{recursive:true});fs.${append ? 'appendFileSync' : 'writeFileSync'}('${rel}','${text}')"`,
  description: 'Write a file',
});
const agent = (type, marker) => call('Agent', { description: type, subagent_type: type, prompt: `${marker}: go`, run_in_background: false });

const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((p) => p?.type === 'text').map((p) => p.text).join('\n') : '');
// A sender's first message without its system reminders: from about 2.1.352, auto mode copies the launching session's
// prompt into a subagent's first message as one ("Background recorded in the coordinator session"), so every agent
// would read as the main session.
const ownWords = (text) => text.replace(/<system-reminder\b[^>]*>[\s\S]*?<\/system-reminder\b[^>]*>/g, '');
// Every string a request shows the model, tool results and hook feedback included.
const strings = (v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
const shown = (req) => strings(req?.messages ?? []).join('\n');
// What the last tool call got back, as the next request shows it to the model.
const lastToolResult = (req) => (req?.messages ?? []).flatMap((m) => (Array.isArray(m.content) ? m.content : []))
  .filter((p) => p?.type === 'tool_result').at(-1);
const lastResult = (req) => strings(lastToolResult(req) ?? []).join('\n');
const lastResultIsError = (req) => lastToolResult(req)?.is_error === true;

// A scripted reply is one block ({ text } or { name, input }) or an array of them, sent as one
// response in that order: several tool calls in one message, as a model makes them.
function reply(res, stream, step, id) {
  // A step with both `text` and `name` is a text block, then the tool call, in the one response.
  const blocks = (Array.isArray(step) ? step : [step]).flatMap(({ text, name, input }, i) => [
    ...(text !== undefined && name ? [{ type: 'text', text }] : []),
    name ? { type: 'tool_use', id: `${id}_${i}`, name, input } : { type: 'text', text },
  ]);
  const stop = blocks.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn';
  // A step's `usage` is the input_tokens it reports: a large one makes Claude Code auto-compact before its next request.
  const inputTokens = Math.max(1, ...(Array.isArray(step) ? step : [step]).map((s) => s.usage ?? 1));
  const message = { id: `msg_${id}`, type: 'message', role: 'assistant', model: 'claude-fake', stop_sequence: null, usage: { input_tokens: inputTokens, output_tokens: 1 } };
  if (!stream) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ...message, content: blocks, stop_reason: stop }));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const event = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  event('message_start', { message: { ...message, content: [], stop_reason: null } });
  blocks.forEach((block, index) => {
    const tool = block.type === 'tool_use';
    event('content_block_start', { index, content_block: tool ? { ...block, input: {} } : { type: 'text', text: '' } });
    event('content_block_delta', { index, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } : { type: 'text_delta', text: block.text } });
    event('content_block_stop', { index });
  });
  event('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } });
  event('message_stop', {});
  res.end();
}

// Claude Code's auto-compaction request (2.1.293 to 2.1.319): the conversation, ending in this instruction.
const compacting = (b) => JSON.stringify(b.messages ?? []).includes('Respond with TEXT ONLY');

// Runs `claude -p MAIN` with the script as the model. Returns every request each sender made, the
// stream-json events and the exit code. bypassPermissions by default: a guardrail that does not fire
// then lets the action through, instead of a permission check stopping it in the hook's place.
// A compaction request is answered with a summary that names its sender, so the requests after it are
// still told apart, and takes no step of the script. `typed: { text, after }` sends the prompt over
// stdin (--input-format stream-json) and, a second after the main session's request number `after`
// (from 0) is answered, sends `text` as a message typed while that turn runs.
async function session({ repo, cfg }, script, { permissionMode = 'bypassPermissions', env = {}, prompt = MAIN, args = [], idBase = 0, typed = null } = {}) {
  const senders = Object.keys(script);
  const requests = Object.fromEntries(senders.map((k) => [k, []]));
  // When each sender's requests arrived, in ms: shows whether two agents ran at the same time.
  const times = Object.fromEntries(senders.map((k) => [k, []]));
  // A resumed session keeps the first one's tool_use ids in its history: pass another idBase, or a new call
  // that reuses an id is merged into the old pair and its result never reaches the next request.
  let ids = idBase;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (req.method !== 'POST' || !req.url.startsWith('/v1/messages')) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'error', error: { type: 'not_found_error', message: 'fake API for speckit-agents e2e tests' } }));
        return;
      }
      let b = {};
      try { b = JSON.parse(body); } catch { /* answered like an unknown sender */ }
      let next = say('done');
      const first = ownWords(textOf((b.messages ?? []).find((m) => m.role === 'user')?.content));
      const who = senders.find((k) => first.includes(k));
      if (textOf(b.system).includes('security monitor')) next = say('<severity>0</severity>');
      else if (compacting(b)) { compactions++; next = say(`<summary>${who ?? 'a session'}: earlier turns compacted</summary>`); }
      else if (who) {
        times[who].push(Date.now());
        const n = requests[who].push(b) - 1;
        next = script[who][n] ?? next;
        if (typed && who === MAIN && n === typed.after) setTimeout(() => user(typed.text), 1000);
      }
      reply(res, b.stream, next, `toolu_e2e_${++ids}`);
    });
  });
  let compactions = 0;
  let child;
  const user = (text) => child?.stdin?.writable && child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: text } })}\n`);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    return await new Promise((resolve, reject) => {
      let out = '';
      let err = '';
      const input = typed ? ['--input-format', 'stream-json'] : [prompt];
      child = spawn('claude', ['-p', ...input, '--output-format', 'stream-json', '--verbose', '--permission-mode', permissionMode, ...args],
        { cwd: repo, env: fakeEnv(cfg, server.address().port, env), stdio: [typed ? 'pipe' : 'ignore', 'pipe', 'pipe'] });
      if (typed) user(prompt);
      child.stdout.on('data', (d) => {
        out += d;
        // Over stdin the session waits for more input: the turn's result ends it.
        if (typed && out.includes('"type":"result"')) child.stdin.end();
      });
      child.stderr.on('data', (d) => { err += d; });
      child.on('error', reject);
      const timer = killAfter(child, scaled(90_000), reject);
      child.on('close', (code) => {
        clearTimeout(timer);
        const events = out.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
        resolve({ code, events, requests, times, compactions, out, err });
      });
    });
  } finally {
    server.close();
  }
}

const state = ({ repo }, ...rel) => JSON.parse(fs.readFileSync(path.join(repo, '.git', 'speckit-team', ...rel), 'utf8'));
const story = (r) => `exit ${r.code}; requests: ${Object.entries(r.requests).map(([k, v]) => `${k} ${v.length}`).join(', ')}\n`
  + `stderr: ${r.err.slice(0, 600)}\nlast events: ${r.out.split('\n').slice(-6).join('\n').slice(0, 2500)}`;
const spec = (s) => path.join(s.repo, 'specs', '001-x', 'spec.md');

// Counts an implementer RED the way its Stop hook does, so a test can start just below the limit.
function recordRed({ repo, hook }, id) {
  execFileSync(process.execPath, [hook, 'result'], {
    cwd: repo,
    input: JSON.stringify({ hook_event_name: 'SubagentStop', cwd: repo, agent_id: id, last_assistant_message: 'RESULT: RED' }),
  });
}

// The skill launches every agent with run_in_background: false and takes the report from the Agent
// call: its result under -p, as here, or in an interactive 2.1.296 session the agent's hand-back
// message, which the result points to. These two pin the Claude Code behaviour that rule depends on
// (#64): -p has fork subagents off, an interactive session has them on, and
// CLAUDE_CODE_FORK_SUBAGENT sets either.
const agentSchema = (req) => req?.tools?.find((t) => t.name === 'Agent')?.input_schema?.properties ?? {};
const launch = (r) => r.events.find((e) => e.type === 'system' && e.subtype === 'task_started');

test('Agent with run_in_background: false runs the agent in the foreground and returns its report', { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  const r = await session(s, { [MAIN]: [agent('spec-auditor', 'e2e auditor')], 'e2e auditor': [say('No findings.\nVERDICT: PASS')] });
  assert.equal(agentSchema(r.requests[MAIN][0]).run_in_background?.type, 'boolean', story(r));
  assert.equal(launch(r)?.is_backgrounded, false, story(r));
  assert.match(lastResult(r.requests[MAIN][1]), /VERDICT: PASS/, story(r));
});

test('with fork subagents on, as in an interactive session, the Agent tool has no foreground option', { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  const r = await session(s, { [MAIN]: [agent('spec-auditor', 'e2e auditor')], 'e2e auditor': [say('No findings.\nVERDICT: PASS')] },
    { env: { CLAUDE_CODE_FORK_SUBAGENT: '1' } });
  assert.equal(agentSchema(r.requests[MAIN][0]).run_in_background, undefined, story(r));
  // run_in_background: false was sent all the same, and ignored.
  assert.equal(launch(r)?.is_backgrounded, true, story(r));
  assert.doesNotMatch(lastResult(r.requests[MAIN][1]), /VERDICT: PASS/, story(r));
});

// This repository commits the setting as project settings (#70), so a session here launches agents
// in the foreground even where fork subagents would be on.
test("a project's .claude/settings.json env turns fork subagents off and brings the foreground back", { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  s.write('.claude/settings.json', JSON.stringify({ env: { CLAUDE_CODE_FORK_SUBAGENT: '0' } }));
  const r = await session(s, { [MAIN]: [agent('spec-auditor', 'e2e auditor')], 'e2e auditor': [say('No findings.\nVERDICT: PASS')] },
    { env: { CLAUDE_CODE_FORK_SUBAGENT: '1' } });
  assert.equal(agentSchema(r.requests[MAIN][0]).run_in_background?.type, 'boolean', story(r));
  assert.equal(launch(r)?.is_backgrounded, false, story(r));
  assert.match(lastResult(r.requests[MAIN][1]), /VERDICT: PASS/, story(r));
});

// The skill commits the approved spec or plan in the same message that launches the next agent, to
// save the main session a request (each one re-reads its whole context). That holds only if Claude
// Code runs the calls of one message in order, so the agent starts on the committed tree.
test('a Bash call and an Agent call in one message run in order: the agent starts after the commit', { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  s.write('specs/001-x/plan.md', '# Plan\n\nApproved.\n');
  const commit = call('Bash', { command: 'git -c user.name=t -c user.email=t@example.invalid commit -qam "e2e plan approved"', description: 'Commit the approved plan' });
  const r = await session(s, {
    [MAIN]: [[commit, agent('architect', 'e2e architect')]],
    'e2e architect': [call('Bash', { command: 'git log -1 --format=%s', description: 'Show the last commit' })],
  });
  assert.match(lastResult(r.requests['e2e architect'][1]), /e2e plan approved/, story(r));
});

// #40: the skill builds [P] slices side by side by putting each step's agents in one message as several
// foreground Agent calls, implementers with isolation: "worktree". That holds only if Claude Code runs
// such calls at the same time. Each agent here waits 5 s in a Bash call: both are inside it together, and
// the main session's next request comes only once both have reported. Needs no hook of the team.
test('two foreground Agent calls in one message run side by side, with and without worktree isolation (#40)', { skip: noClaude, timeout: 240_000 }, async () => {
  for (const isolation of [undefined, 'worktree']) {
    const s = setup();
    const wait = call('Bash', { command: 'node -e "setTimeout(() => {}, 5000)"', description: 'Wait five seconds' });
    const launch = (marker) => call('Agent', { description: marker, subagent_type: 'general-purpose', prompt: `${marker}: go`, run_in_background: false, ...(isolation ? { isolation } : {}) });
    const r = await session(s, {
      [MAIN]: [[launch('e2e left'), launch('e2e right')]],
      'e2e left': [wait, say('Left done.')],
      'e2e right': [wait, say('Right done.')],
    });
    const [left, right] = [r.times['e2e left'], r.times['e2e right']];
    const ms = (times) => times.map((t) => t - r.times[MAIN][0]).join(', ');
    const label = `isolation ${isolation ?? 'none'}, request times in ms after the main session's first: main ${ms(r.times[MAIN])}; left ${ms(left)}; right ${ms(right)}\n${story(r)}`;
    assert.ok(left.length >= 2 && right.length >= 2, label);
    assert.ok(Math.max(left[0], right[0]) < Math.min(left[1], right[1]), `both agents start before either finishes its wait: ${label}`);
    assert.ok(r.times[MAIN][1] > Math.max(left[1], right[1]), `the main session waits for both: ${label}`);
    const started = r.events.filter((e) => e.type === 'system' && e.subtype === 'task_started' && /^e2e (left|right)$/.test(e.description ?? ''));
    assert.deepEqual(started.map((e) => e.is_backgrounded), [false, false], label);
  }
});

// The agents with one capability declare one `tools:` line (test/prompt-caching.test.mjs) because Claude
// Code sends an agent's tools in its frontmatter order, unsorted, ahead of the system prompt: agents
// with the same line share that prefix in the prompt cache, those with a shuffled one do not. The
// agent's own body is a system block of its own, behind a cache breakpoint, so text written into the
// body is never shared with another agent. Measured 2026-10-16 on 2.1.301. Needs no hook of the team.
test("Claude Code sends an agent's tools in frontmatter order and its body as its own cached system block", { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  fs.writeFileSync(path.join(s.cfg, 'agents', 'e2e-unsorted.md'),
    '---\nname: e2e-unsorted\ndescription: e2e only\ntools: Write, Read, Edit, Bash\n---\n\nE2E UNSORTED BODY.\n');
  const r = await session(s, {
    [MAIN]: [[agent('e2e-unsorted', 'e2e unsorted'), agent('test-writer', 'e2e sorted')]],
    'e2e unsorted': [say('Done.')],
    'e2e sorted': [say('RED')],
  });
  const [unsorted, sorted] = [r.requests['e2e unsorted'][0], r.requests['e2e sorted'][0]];
  assert.ok(unsorted && sorted, story(r));
  assert.deepEqual(unsorted.tools.map((t) => t.name), ['Write', 'Read', 'Edit', 'Bash'], story(r));
  assert.deepEqual(sorted.tools.map((t) => t.name), ['Bash', 'Edit', 'Read', 'Write'], story(r));
  const body = unsorted.system.find((b) => b.text?.startsWith('E2E UNSORTED BODY.'));
  assert.ok(body, `no system block starts with the agent's body: ${JSON.stringify(unsorted.system.map((b) => b.text?.slice(0, 60)))}`);
  assert.deepEqual(body.cache_control, { type: 'ephemeral' });
});

// #133: two launches of one agent type get the same body block. What differs is the billing header,
// the first system block, ahead of every cache breakpoint: its cc_version suffix follows characters of
// the launch prompt (4, 7 and 20 on 2.1.302). The real API does not count that block in the cache key
// (2026-10-17, through a logging proxy: a relaunch read the tools and system blocks back across
// different suffixes), so this pins the shape, not a cost. Needs no hook of the team.
test("an agent's body block is the same on every launch, and the billing header ahead of it follows the launch prompt (#133)", { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  const [base, tail, at6] = ['e2e pfx 0123456789abcdef one', 'e2e pfx 0123456789abcdef two', 'e2e pfX 0123456789abcdef one'];
  const [at4, at7, at20] = ['e2e Pfx 0123456789abcdef one', 'e2e pfx_0123456789abcdef one', 'e2e pfx 0123456789abXdef one'];
  const keys = [base, tail, at6, at4, at7, at20];
  const r = await session(s, { [MAIN]: keys.map((k) => agent('test-writer', k)), ...Object.fromEntries(keys.map((k) => [k, [say('RED')]])) });
  const sys = Object.fromEntries(keys.map((k) => [k, r.requests[k][0]?.system]));
  assert.ok(keys.every((k) => sys[k]?.length === 3), story(r));
  assert.match(sys[base][0].text, /^x-anthropic-billing-header: cc_version=[^;]+;/, story(r));
  for (const k of keys) assert.deepEqual(sys[k].slice(1), sys[base].slice(1), `${k}: the cached blocks are the same`);
  assert.deepEqual(sys[tail], sys[base], 'a prompt that differs only after its 21st character sends the same system prefix');
  assert.deepEqual(sys[at6], sys[base], 'and one that differs only at character 6');
  for (const [k, at] of [[at4, 4], [at7, 7], [at20, 20]]) assert.notEqual(sys[k][0].text, sys[base][0].text, `one that differs at character ${at} sends another billing header`);
});

// #133, what a same-type relaunch loses in the real API (2026-10-17, 2.1.302, measured through a logging
// proxy): an agent's first user message holds Claude Code's context blocks and then the launch prompt,
// with no cache breakpoint between them; the next breakpoint sits on a message after the prompt. So a
// relaunch with any other prompt writes the context again (about 7,000 tokens for patcher) and reads
// back only the tools and system blocks; with the same prompt it read everything. If this test fails,
// Claude Code moved the breakpoint: measure again (docs/measurements.md). Needs no hook of the team.
test("an agent's first message puts Claude Code's context ahead of the launch prompt, with no cache breakpoint between them (#133)", { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  const r = await session(s, { [MAIN]: [agent('test-writer', 'e2e context')], 'e2e context': [say('RED')] });
  const req = r.requests['e2e context'][0];
  assert.ok(req, story(r));
  const blocks = req.messages.flatMap((m, i) => (Array.isArray(m.content) ? m.content : [{ type: 'text', text: String(m.content) }]).map((b) => ({ ...b, i })));
  const at = blocks.findIndex((b) => b.text === 'e2e context: go');
  assert.ok(at > 0, `the launch prompt is a block of its own after others: ${JSON.stringify(blocks.map((b) => b.text?.slice(0, 40)))}`);
  assert.ok(blocks.slice(0, at).every((b) => b.i === 0 && b.text?.startsWith('<system-reminder>')), 'Claude Code\'s context blocks come first, in the same message');
  assert.ok(blocks.slice(0, at + 1).every((b) => !b.cache_control), 'no breakpoint on the context or the prompt');
  assert.ok(blocks.slice(at + 1).some((b) => b.cache_control), 'the first breakpoint comes after the prompt');
});

// Every agent declares omitClaudeMd: true, so no first message carries Claude Code's CLAUDE.md: the agents that
// cannot write take everything from the launch prompt and the files their Inputs name, as the Goldfish reviewers
// of google/elephant-goldfish-model do, and the agents that write get the project's instructions from the
// SubagentStart hook (#268): CLAUDE.md, .claude/CLAUDE.md, CLAUDE.local.md, their @imports and the rules in
// .claude/rules/ that name no paths, whole, and a rule that names paths by its file. The user's ~/.claude/CLAUDE.md,
// about 8% of a full run's input (#256), reaches no agent. That context block is written again on every launch (#133).
// With SPECKIT_E2E_NO_HOOK=1 test-writer gets no project file and this fails.
function instructionsRepo(lines) {
  const s = setup();
  s.write('CLAUDE.md', `E2E PROJECT CLAUDE MD\n${'Filler line of the project instructions.\n'.repeat(lines)}@docs/extra.md\nE2E PROJECT END\n`);
  s.write('docs/extra.md', 'E2E IMPORTED\n');
  s.write('CLAUDE.local.md', 'E2E LOCAL\n');
  s.write('.claude/rules/always.md', 'E2E RULE ALWAYS\n');
  s.write('.claude/rules/scoped.md', '---\npaths:\n  - "src/**"\n---\nE2E RULE SCOPED BODY\n');
  fs.writeFileSync(path.join(s.cfg, 'CLAUDE.md'), 'E2E USER CLAUDE MD\n');
  return s;
}
test("#268: the agents that write get only the project's instructions, whole, from the hook; the others start without", { skip: noClaude, timeout: 180_000 }, async () => {
  const s = instructionsRepo(20);
  const r = await session(s, {
    [MAIN]: [agent('test-writer', 'e2e writer'), agent('spec-auditor', 'e2e auditor'), agent('spec-gatekeeper', 'e2e gatekeeper'), agent('security-reviewer', 'e2e security')],
    'e2e writer': [say('RED')],
    'e2e auditor': [say('No findings.\nVERDICT: PASS')],
    'e2e gatekeeper': [say('APPROVED')],
    'e2e security': [say('No findings.\nVERDICT: PASS')],
  });
  // The whole first request, system blocks included, so the file cannot move somewhere unchecked.
  const context = (k) => strings(r.requests[k][0] ?? []).join('\n');
  const writer = context('e2e writer');
  for (const mark of ['E2E PROJECT CLAUDE MD', 'E2E PROJECT END', 'E2E IMPORTED', 'E2E LOCAL', 'E2E RULE ALWAYS', '.claude/rules/scoped.md']) {
    assert.ok(writer.includes(mark), `test-writer gets ${mark}: ${story(r)}`);
  }
  assert.equal(writer.split('E2E PROJECT CLAUDE MD').length, 2, 'once, not from Claude Code and the hook both');
  assert.doesNotMatch(writer, /persisted-output/, 'whole, not moved to a file');
  assert.doesNotMatch(writer, /E2E RULE SCOPED BODY/, 'a rule that names paths is named, not loaded');
  assert.doesNotMatch(writer, /E2E USER CLAUDE MD/, `test-writer starts without the user's CLAUDE.md: ${story(r)}`);
  for (const k of ['e2e auditor', 'e2e gatekeeper', 'e2e security']) {
    assert.ok(r.requests[k][0], `${k} was launched: ${story(r)}`);
    assert.doesNotMatch(context(k), /E2E (PROJECT|USER) CLAUDE MD|E2E LOCAL|E2E RULE/, `${k} starts without CLAUDE.md`);
    assert.match(context(k), new RegExp(`${k}: go`), `${k} still gets its launch prompt`);
  }
});

// 014 T007 FR-007: a module reaches only the agents it names, through the same SubagentStart hook as the project's
// instructions. With SPECKIT_E2E_NO_HOOK=1 test-writer gets no module text and this fails.
test('014 T007 FR-007: a Module line hands a repository module to the role it names and to no other agent', { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  s.write('.specify/modules/tw.md', '---\nroles: test-writer\n---\nE2E MODULE TEXT\n');
  git(s.repo, 'add', '-A');
  git(s.repo, 'commit', '-qm', 'module');
  const launch = (type, marker) => call('Agent', { description: type, subagent_type: type, prompt: `${marker}: go\nModule: tw`, run_in_background: false });
  const r = await session(s, {
    [MAIN]: [launch('test-writer', 'e2e writer'), launch('spec-auditor', 'e2e auditor')],
    'e2e writer': [say('RED')],
    'e2e auditor': [say('No findings.\nVERDICT: PASS')],
  });
  const context = (k) => strings(r.requests[k][0] ?? []).join('\n');
  assert.ok(context('e2e writer').includes('E2E MODULE TEXT'), `test-writer gets the module: ${story(r)}`);
  assert.ok(context('e2e writer').includes('Module tw (repository): applies to test-writer'), 'with its header line');
  assert.ok(r.requests['e2e auditor'][0], `spec-auditor was launched: ${story(r)}`);
  assert.doesNotMatch(context('e2e auditor'), /E2E MODULE TEXT/, 'a role the module does not name starts without it');
});

// The shipped Jira module (9.3 KB) beside the repository's CLAUDE.md passed 10,000 characters, so Claude Code gave
// product-owner and architect the first 2 KB of it.
test('014 FR-007: the shipped jira module reaches its roles whole or as a command to read it, never as a 2 KB preview', { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  s.write('CLAUDE.md', 'E2E PROJECT CLAUDE MD\n');
  git(s.repo, 'add', '-A');
  git(s.repo, 'commit', '-qm', 'instructions');
  const launch = (type, marker) => call('Agent', { description: type, subagent_type: type, prompt: `${marker}: go\nModule: jira`, run_in_background: false });
  const r = await session(s, {
    [MAIN]: [launch('product-owner', 'e2e owner'), launch('spec-auditor', 'e2e auditor')],
    'e2e owner': [say('READY FOR PLAN')],
    'e2e auditor': [say('No findings.\nVERDICT: PASS')],
  });
  const context = (k) => strings(r.requests[k][0] ?? []).join('\n');
  assert.ok(r.requests['e2e owner'][0], `product-owner was launched: ${story(r)}`);
  assert.doesNotMatch(context('e2e owner'), /persisted-output/, `product-owner's context was moved to a file: ${story(r)}`);
  assert.match(context('e2e owner'), /run `node "[^"]+" module jira` and read its whole output/);
  assert.match(context('e2e owner'), /E2E PROJECT CLAUDE MD/);
  assert.doesNotMatch(context('e2e auditor'), /persisted-output/);
  assert.match(context('e2e auditor'), /run `node "[^"]+" module jira` and read its whole output/, 'the module alone is within 200 characters of the limit');
});

// Claude Code moves a hook's additionalContext of 10,000 characters or more to a file and shows its first 2 KB
// (2.1.333: 8,928 characters came whole, 10,158 did not). Project files that big are named for the agent to read.
test('#268: project instructions too long for the hook are named for the agent to read, never cut by Claude Code', { skip: noClaude, timeout: 180_000 }, async () => {
  const s = instructionsRepo(400);
  const r = await session(s, { [MAIN]: [agent('test-writer', 'e2e writer')], 'e2e writer': [say('RED')] });
  const writer = strings(r.requests['e2e writer'][0] ?? []).join('\n');
  assert.match(writer, /read each of these files whole, in this order: CLAUDE\.md \(\d+ characters\), docs\/extra\.md \(12 characters\), CLAUDE\.local\.md \(9 characters\), \.claude\/rules\/always\.md \(15 characters\)\./, `test-writer gets the list: ${story(r)}`);
  assert.match(writer, /\.claude\/rules\/scoped\.md \(src\/\*\*\)/);
  assert.doesNotMatch(writer, /persisted-output|Filler line|E2E USER CLAUDE MD/);
});

// #555: claudeMdExcludes, which Claude Code applies to every CLAUDE.md and rule file it loads, holds for the files the
// hook gives the writers too: a glob in the project's settings and an exact path in the user's. The main session is
// the control for what Claude Code itself does with the same patterns.
test('#555: a file claudeMdExcludes names reaches neither the main session nor a writer', { skip: noClaude, timeout: 180_000 }, async () => {
  const s = instructionsRepo(20);
  const rule = path.join(s.repo, '.claude', 'rules', 'always.md');
  s.write('.claude/settings.json', JSON.stringify({ claudeMdExcludes: ['**/CLAUDE.local.md'] }));
  const userSettings = path.join(s.cfg, 'settings.json');
  const prior = fs.existsSync(userSettings) ? JSON.parse(fs.readFileSync(userSettings, 'utf8')) : {};
  fs.writeFileSync(userSettings, JSON.stringify({ ...prior, claudeMdExcludes: [fs.realpathSync.native(rule).replaceAll('\\', '/')] }));
  const r = await session(s, { [MAIN]: [agent('test-writer', 'e2e writer')], 'e2e writer': [say('RED')] });
  const main = strings(r.requests[MAIN][0] ?? []).join('\n');
  const writer = strings(r.requests['e2e writer'][0] ?? []).join('\n');
  assert.match(main, /E2E PROJECT CLAUDE MD/, `the session keeps what is not excluded: ${story(r)}`);
  assert.doesNotMatch(main, /E2E LOCAL|E2E RULE ALWAYS/, 'Claude Code drops both for the session');
  assert.match(writer, /E2E PROJECT CLAUDE MD/, `the writer keeps what is not excluded: ${story(r)}`);
  assert.doesNotMatch(writer, /E2E LOCAL|E2E RULE ALWAYS/, 'the hook drops both for the writer');
});

// #256: no agent field drops only the user's CLAUDE.md (omitClaudeMd drops the project's too). Since #268 no agent
// loads it, so what the session-wide claudeMdExcludes, which README's "Context budget" offers, still saves is the main
// session's copy. This pins that it drops the user's file there and keeps the project's.
test("claudeMdExcludes drops the user's CLAUDE.md from the main session and keeps the project's", { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  const userFile = path.join(s.cfg, 'CLAUDE.md');
  fs.writeFileSync(userFile, 'E2E USER CLAUDE MD\n');
  s.write('CLAUDE.md', 'E2E PROJECT CLAUDE MD\n');
  const plain = await session(s, { [MAIN]: [say('done')] });
  assert.match(strings(plain.requests[MAIN][0]).join('\n'), /E2E USER CLAUDE MD/, `the control loads the user's file: ${story(plain)}`);
  s.write('.claude/settings.local.json', JSON.stringify({ claudeMdExcludes: [userFile.replaceAll('\\', '/')] }));
  const r = await session(s, { [MAIN]: [say('done')] });
  const context = strings(r.requests[MAIN][0]).join('\n');
  assert.match(context, /E2E PROJECT CLAUDE MD/, 'the session keeps the project\'s file');
  assert.doesNotMatch(context, /E2E USER CLAUDE MD/, 'the session loses the user\'s file');
});

// #257: a preloaded skill sits ahead of the launch prompt on every launch, so a revision of product-owner or
// architect wrote and re-read a phase's instructions it does not follow (about 10k and 5k tokens). They read
// those files on a first run instead. #531: spec-auditor's skill comes from the hook's `phase analyze` too, so no
// agent preloads one. The control is the main session, whose skill list names the fixture's skills: a test that only
// saw no marker could pass with no skill in the fixture at all.
test("product-owner, architect and spec-auditor start without Spec Kit's skills, which the session does have", { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  for (const skill of ['specify', 'clarify', 'plan', 'tasks', 'analyze']) {
    s.write(`.claude/skills/speckit-${skill}/SKILL.md`, `---\nname: speckit-${skill}\ndescription: Spec Kit ${skill}.\n---\nE2E SKILL ${skill.toUpperCase()}\n`);
  }
  const r = await session(s, {
    [MAIN]: [agent('product-owner', 'e2e owner'), agent('architect', 'e2e architect'), agent('spec-auditor', 'e2e auditor')],
    'e2e owner': [say('READY FOR PLAN')],
    'e2e architect': [say('Round 1: red T001; green T002')],
    'e2e auditor': [say('No findings.\nVERDICT: PASS')],
  });
  const context = (k) => strings(r.requests[k][0] ?? []).join('\n');
  for (const k of ['e2e owner', 'e2e architect', 'e2e auditor']) {
    assert.ok(r.requests[k][0], `${k} was launched: ${story(r)}`);
    assert.doesNotMatch(context(k), /E2E SKILL/, `${k} starts without a Spec Kit skill`);
  }
  assert.match(context(MAIN), /Spec Kit analyze\./, `the session lists the fixture's skills: ${story(r)}`);
});

// #19: the board mod (mods/speckit-board) in a real headless session on every OS CI runs, loaded with
// --plugin-dir: Claude Code starts it, it sets the status line and raises its startup toast, and its
// commands answer with no model call (004 quickstart L1, L2). Needs no hook of the team.
// `prompt` (013) is passed to -p instead of `/speckit-board <arg>`. With `holdUntil`, the first model request is
// answered at once but the child is killed only once `holdUntil()` holds or scaled(5_000) has passed, checked every
// 50 ms: the board's record of a prompt is not awaited by prompt.submit, so a kill at the request would cut it off.
async function boardCommand({ repo, cfg }, arg, { prompt, holdUntil } = {}) {
  let modelRequests = 0;
  let child;
  let watcher;
  const server = http.createServer((req, res) => {
    req.resume();
    if (req.method === 'POST' && req.url.startsWith('/v1/messages')) {
      modelRequests++;
      if (!holdUntil) child?.kill();
      else if (!watcher) {
        const from = Date.now();
        watcher = setInterval(() => {
          if (holdUntil() || Date.now() - from >= scaled(5_000)) { clearInterval(watcher); child?.kill(); }
        }, 50);
      }
    }
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'fake API for speckit-agents e2e tests' } }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    return await new Promise((resolve, reject) => {
      let out = '';
      let err = '';
      child = spawn('claude', ['--plugin-dir', path.join(ROOT, 'mods', 'speckit-board'), '-p', prompt ?? `/speckit-board ${arg}`, '--output-format', 'stream-json', '--verbose'],
        { cwd: repo, env: fakeEnv(cfg, server.address().port), stdio: ['ignore', 'pipe', 'pipe'] });
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { err += d; });
      child.on('error', reject);
      const timer = killAfter(child, scaled(60_000), reject);
      child.on('close', (code) => {
        clearTimeout(timer);
        const events = out.split('\n').flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
        resolve({ code, events, modelRequests, out, err, result: events.find((e) => e.type === 'result') });
      });
    });
  } finally {
    clearInterval(watcher);
    server.close();
  }
}

test('the board mod in a headless session sets its status line and toast, and its commands answer at 0 turns (#19)', { skip: noClaude, timeout: 240_000 }, async () => {
  const s = setup();
  const ui = (r, subtype) => r.events.filter((e) => e.type === 'system' && e.subtype === subtype && e.plugin === 'speckit-board').map((e) => e.text);
  const seen = (r) => `exit ${r.code}, ${r.modelRequests} model requests\nstdout: ${r.out.slice(-1500)}\nstderr: ${r.err.slice(0, 800)}`;
  for (const [arg, answer] of [
    ['status', /^speckit-board: 001-x · .+\n.*spec .*plan .*tasks .*build/],
    ['clear', /^speckit-board: cleared the pane and the band\.$/],
    // 013 C-9 FR-009 FR-011 (T009): the unknown-argument answer names the memory's arguments too.
    ['foo', /^speckit-board: unknown argument "foo": use status, refresh, band, clear, memory, history, mark, note, unpin or forget\.$/],
  ]) {
    const r = await boardCommand(s, arg);
    assert.equal(r.modelRequests, 0, seen(r));
    assert.equal(r.result?.num_turns, 0, seen(r));
    assert.equal(r.result?.total_cost_usd, 0, seen(r));
    assert.match(r.result?.result ?? '', answer, seen(r));
    assert.ok(ui(r, 'ui_status').some((t) => /^001-x · /.test(t)), seen(r));
    assert.ok(ui(r, 'ui_toast').includes('001-x. /speckit-board opens the board'), seen(r));
  }
});

// 013-board-standalone-memory FR-001, FR-016, US1-6 (T005): a real headless `claude -p hello` keeps the prompt in the
// repository's .git folder through the mod's prompt.submit hook, on every OS; the board's own command keeps nothing.
// With the hook removed the hold runs out and the file holds no prompt (constitution II).
test('013 FR-001 FR-016 US1-6: a headless prompt is kept as an open prompt in .git/speckit-team, a board command is not', { skip: noClaude, timeout: 240_000 }, async () => {
  const s = setup();
  const file = path.join(s.repo, '.git', 'speckit-team', 'board-memory.json');
  const empty = JSON.stringify({ version: 1, history: true, next: 1, prompts: [], notes: [] });
  const kept = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).prompts; } catch { return []; } };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, empty);
  const seen = (r) => `exit ${r.code}, ${r.modelRequests} model requests\nstdout: ${r.out.slice(-1500)}\nstderr: ${r.err.slice(0, 800)}\nfile: ${fs.readFileSync(file, 'utf8')}`;

  const r = await boardCommand(s, '', { prompt: 'hello', holdUntil: () => fs.readFileSync(file, 'utf8').includes('hello') });
  assert.ok(r.modelRequests >= 1, `the prompt reached the model: ${seen(r)}`);
  assert.deepEqual(kept().map((p) => [p.text, p.status]), [['hello', 'open']], seen(r));

  fs.writeFileSync(file, empty);
  const c = await boardCommand(s, 'status');
  assert.equal(c.modelRequests, 0, seen(c));
  assert.deepEqual(kept(), [], seen(c));
});

// #564: tools/factory.mjs bounds an issue's cost with Claude Code's own --max-budget-usd. What that option does is
// Claude Code's, so it is pinned here with the arguments factory passes: a call stops at the first response that takes
// it to the ceiling, with a result factory reads as the ceiling; and a resumed call counts its own cost from 0 while
// total_cost_usd counts the session's, which is why factory gives a heal round only what the issue has left.
test('#564: with factory\'s arguments Claude Code stops a call at --max-budget-usd, and a resumed call counts its own cost, not the session\'s', { skip: noClaude, timeout: 240_000 }, async () => {
  const s = setup();
  const resultOf = (r) => [r.events].flat(3).find((e) => e?.type === 'result');
  const step = (i) => ({ ...call('Bash', { command: `echo step${i}`, description: 'echo' }), usage: 50_000 });
  const end = { ...say('finished'), usage: 50_000 };
  const args = (maxCost, resume = null) => claudeArgs(MAIN, { model: 'haiku', maxCost, resume }).slice(2);
  // What one response of 50,000 input tokens costs on this Claude Code; the ceilings below are multiples of it.
  const one = await session(s, { [MAIN]: [end] }, { args: args(100) });
  const c1 = resultOf(one)?.total_cost_usd;
  assert.ok(c1 > 0, `a response's reported tokens have a cost:\n${story(one)}\n${one.out.slice(0, 800)}`);

  const capped = await session(s, { [MAIN]: [step(1), step(2), step(3), step(4), step(5), step(6), end] }, { args: args(2.5 * c1), idBase: 100 });
  assert.equal(capped.requests[MAIN].length, 3, `the third response took the call past 2.5 responses' cost:\n${story(capped)}`);
  assert.equal(capped.code, 1);
  assert.equal(resultOf(capped)?.subtype, 'error_max_budget_usd', capped.out.slice(0, 800));
  assert.match(turnError(resultOf(capped), capped.code), /cost ceiling/);

  const resumed = await session(s, { [MAIN]: [step(1), step(2), step(3), step(4), end] }, { args: args(1.5 * c1, resultOf(one).session_id), idBase: 200 });
  assert.equal(resumed.requests[MAIN].length, 2, `counted from the session's start, the first response would have ended it:\n${story(resumed)}`);
  assert.equal(resultOf(resumed)?.subtype, 'error_max_budget_usd', resumed.out.slice(0, 800));
  assert.ok(Math.abs(resultOf(resumed).total_cost_usd - 3 * c1) < c1 / 100, `total_cost_usd counts the session, ${resultOf(resumed).total_cost_usd} against 3 x ${c1}`);
});

test("architect's and product-owner's scope hooks deny a Write outside their lanes", { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  const write = (rel) => call('Write', { file_path: path.join(s.repo, ...rel.split('/')), content: 'export const greet = () => 1;\n' });
  const r = await session(s, {
    [MAIN]: [agent('architect', 'e2e architect'), agent('product-owner', 'e2e product-owner')],
    'e2e architect': [write('src/greet.js')],
    'e2e product-owner': [write('src/owner.js')],
  });
  assert.ok(lastResultIsError(r.requests['e2e architect'][1]), story(r));
  assert.match(lastResult(r.requests['e2e architect'][1]), /architect may only write specs\/, CLAUDE\.md; src\/greet\.js is outside that lane/, story(r));
  assert.match(lastResult(r.requests['e2e product-owner'][1]), /product-owner may only write specs\/, \.specify\/feature\.json; src\/owner\.js is outside that lane/, story(r));
  assert.equal(fs.existsSync(path.join(s.repo, 'src')), false, 'a Write went through');
});

test('test-writer may not write production code, and its report must end in RED, BLOCKED or FIXED', { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await session(s, {
    [MAIN]: [agent('test-writer', 'e2e test-writer')],
    'e2e test-writer': [
      call('Write', { file_path: path.join(s.repo, 'src', 'greet.js'), content: 'export const greet = () => 1;\n' }),
      call('SubagentHandback', { message: 'placeholder' }),
      call('SubagentHandback', { message: 'T001 fails on its assertion.\nRED' }),
    ],
  }, { permissionMode: 'auto' });
  assert.match(lastResult(r.requests['e2e test-writer'][1]), /test-writer writes only test files and ticks tasks\.md; src\/greet\.js is production code/, story(r));
  assert.ok(lastResultIsError(r.requests['e2e test-writer'][2]), story(r));
  assert.match(lastResult(r.requests['e2e test-writer'][2]), /Your report must end with a final line that is exactly one of: RED, BLOCKED, FIXED/, story(r));
  assert.equal(fs.existsSync(path.join(s.repo, 'src')), false, 'the Write went through');
});

// #571: a hook that outlives its timeout lets the call through on Claude Code, with no word to the agent, unless the
// entry says onFailure: block (#586), which is why install.mjs gives the hook entries it writes 120 s. The same installed hook on time refuses the write,
// so with SPECKIT_E2E_NO_HOOK=1 this fails. What is left after a timeout: the lane check at the agent's Stop (#587).
test('#571 #586: on Claude Code a hook past its timeout is refused by onFailure: block where the host knows it, and on time the same hook refuses it', { skip: noClaude, timeout: 240_000 }, async () => {
  // The run on time gets a wide timeout, so a loaded runner cannot make it late; the late run a short one.
  const run = async (delayMs, limit) => {
    const s = setup();
    recordPass(s);
    const agentFile = path.join(s.cfg, 'agents', 'test-writer.md');
    const fm = fs.readFileSync(agentFile, 'utf8');
    const timed = fm.replace(/( gate scope tests'\r?\n)/, `$1          timeout: ${limit}\n`);
    assert.notEqual(timed, fm, 'the scope hook entry was found');
    fs.writeFileSync(agentFile, timed);
    const src = fs.readFileSync(s.hook, 'utf8');
    const nl = src.indexOf('\n') + 1;
    fs.writeFileSync(s.hook, `${src.slice(0, nl)}if (process.argv.includes('scope')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${delayMs});\n${src.slice(nl)}`);
    const r = await session(s, {
      [MAIN]: [agent('test-writer', 'e2e test-writer')],
      'e2e test-writer': [call('Write', { file_path: path.join(s.repo, 'src', 'greet.js'), content: 'export const greet = () => 1;\n' }), say('T001 fails on its assertion.\nRED')],
    });
    return { s, r };
  };
  const onTime = await run(0, Math.ceil(60 * TIME_SCALE));
  assert.match(lastResult(onTime.r.requests['e2e test-writer'][1]), /src\/greet\.js is production code/, story(onTime.r));
  assert.equal(fs.existsSync(path.join(onTime.s.repo, 'src', 'greet.js')), false, 'refused on time');
  const late = await run(scaled(8_000), Math.ceil(3 * TIME_SCALE));
  // #586: the installer gives the scope entry onFailure: block. Measured: Claude Code 2.1.346 then refuses the late call,
  // and 2.1.293 ignores the key and lets it through; a version between them was not measured, so either passes there.
  const v = (/(\d+)\.(\d+)\.(\d+)/.exec(spawnSync('claude', ['--version'], { encoding: 'utf8' }).stdout ?? '') ?? []).slice(1).map(Number);
  assert.equal(v.length, 3, 'claude --version gave a version');
  const at = (x) => v[0] - x[0] || v[1] - x[1] || v[2] - x[2];
  const honours = at([2, 1, 346]) >= 0 ? true : at([2, 1, 293]) <= 0 ? false : null;
  const written = fs.existsSync(path.join(late.s.repo, 'src', 'greet.js'));
  if (honours !== false && !written) {
    assert.match(lastResult(late.r.requests['e2e test-writer'][1]), /timed out; blocking because onFailure is "block"/, story(late.r));
  } else {
    assert.ok(honours !== true && written, `Claude Code ${v.join('.')} ${written ? 'let the timed-out call through though the entry says onFailure: block' : 'refused it'}: update docs/hosts.md\n${story(late.r)}`);
    // #587: what is left after a timeout: the lane check at test-writer's Stop, from the record its start wrote.
    assert.match(shown(late.r.requests['e2e test-writer'][2] ?? {}), /Lane check: test-writer changed files outside its lane: src\/greet\.js/, story(late.r));
  }
});

test('implementer may not change tests, and its lane check catches a test written through Bash', { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await session(s, {
    [MAIN]: [agent('implementer', 'e2e implementer')],
    'e2e implementer': [
      call('Write', { file_path: path.join(s.repo, 'test', 'greet.test.js'), content: 'test.skip("greet");\n' }),
      unseenWrite('test/other.test.js'),
      say('T004 passes.\nRESULT: GREEN'),
    ],
  });
  assert.match(lastResult(r.requests['e2e implementer'][1]), /implementer may not change tests: test\/greet\.test\.js is part of the executable spec/, story(r));
  assert.ok(fs.existsSync(path.join(s.repo, 'test', 'other.test.js')), `the Bash call never ran:\n${story(r)}`);
  assert.match(shown(r.requests['e2e implementer'][3]), /Lane check: implementer changed files outside its lane: test\/other\.test\.js/, story(r));
});

// #209, #210: the scope hooks now also run on Bash and read what the command writes before it runs.
// With SPECKIT_E2E_NO_HOOK=1 every write goes through and every assertion on a denial fails.
test('#209 #210: a Bash write outside the lane is denied before it runs, for a writing agent and a read-only one', { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await session(s, {
    [MAIN]: [agent('implementer', 'e2e implementer'), agent('spec-gatekeeper', 'e2e gatekeeper'), agent('architect', 'e2e architect')],
    'e2e implementer': [call('Bash', { command: 'mkdir -p test && echo 1 > test/other.test.js', description: 'Write a test' }), say('T001 passes.\nRESULT: GREEN')],
    'e2e gatekeeper': [
      call('Bash', { command: 'echo notes > notes.md', description: 'Write notes' }),
      call('Bash', { command: 'git status --short', description: 'Status' }),
      say('FR-001 has no test.\nREJECTED'),
    ],
    'e2e architect': [call('Bash', { command: 'echo 1 > arch.js', description: 'Write code' }), say('Plan written.')],
  });
  assert.ok(lastResultIsError(r.requests['e2e implementer'][1]), story(r));
  assert.match(lastResult(r.requests['e2e implementer'][1]), /implementer may not change tests: test\/other\.test\.js is part of the executable spec/, story(r));
  assert.match(lastResult(r.requests['e2e gatekeeper'][1]), /spec-gatekeeper is a read-only role and writes no files: the command writes notes\.md/, story(r));
  assert.ok(!lastResultIsError(r.requests['e2e gatekeeper'][2]), `a read-only check was denied:\n${story(r)}`);
  assert.match(lastResult(r.requests['e2e architect'][1]), /architect may only write specs\/, CLAUDE\.md; arch\.js is outside that lane/, story(r));
  for (const f of ['test/other.test.js', 'notes.md', 'arch.js']) assert.ok(!fs.existsSync(path.join(s.repo, f)), `${f}: the Bash call ran`);
});

test("reports through SubagentHandback: implementer's is counted, spec-gatekeeper's must end in its word", { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await session(s, {
    [MAIN]: [agent('implementer', 'e2e implementer'), agent('spec-gatekeeper', 'e2e gatekeeper')],
    'e2e implementer': [call('SubagentHandback', { message: 'T004 done.' }), call('SubagentHandback', { message: 'T004 still fails.\nRESULT: RED' })],
    'e2e gatekeeper': [call('SubagentHandback', { message: 'FR-001 has no test.' }), call('SubagentHandback', { message: 'FR-001 has no test.\nREJECTED' })],
  }, { permissionMode: 'auto' });
  assert.match(lastResult(r.requests['e2e implementer'][1]), /`RESULT: GREEN`, `RESULT: RED` or `RESULT: STUB`\. Add it and send the report again/, story(r));
  assert.equal(state(s, 'retries', '001-x.json').red.length, 1, story(r));
  assert.match(lastResult(r.requests['e2e gatekeeper'][1]), /Your report must end with a final line that is exactly one of: APPROVED, REJECTED/, story(r));
  assert.equal(state(s, 'ends', '001-x.json').word, 'REJECTED', story(r));
});

test("test-writer's gate denies its first tool call until spec-auditor has passed", { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  const script = { [MAIN]: [agent('test-writer', 'e2e test-writer')], 'e2e test-writer': [call('Read', { file_path: spec(s) })] };
  const before = await session(s, script);
  assert.match(lastResult(before.requests['e2e test-writer'][1]), /Implementation gate: spec-auditor has not passed specs\/001-x/, story(before));
  recordPass(s);
  const after = await session(s, script);
  assert.doesNotMatch(lastResult(after.requests['e2e test-writer'][1]), /Implementation gate/, story(after));
  assert.match(lastResult(after.requests['e2e test-writer'][1]), /# Spec/, story(after));
});

test('Claude calling the speckit-implement skill is denied until spec-auditor has passed', { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  const script = { [MAIN]: [call('Skill', { skill: 'speckit-implement' })] };
  const before = await session(s, script);
  assert.match(lastResult(before.requests[MAIN][1]), /Implementation gate: spec-auditor has not passed specs\/001-x/, story(before));
  recordPass(s);
  const after = await session(s, script);
  assert.ok(after.requests[MAIN].length >= 2, story(after));
  assert.doesNotMatch(lastResult(after.requests[MAIN][1]), /Implementation gate/, story(after));
});

test("spec-auditor's Stop asks once for a missing VERDICT line, then records the verdict", { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [agent('spec-auditor', 'e2e auditor')],
    'e2e auditor': [say('No findings.'), say('Two HIGH findings.\nVERDICT: FAIL')],
  });
  assert.match(shown(r.requests['e2e auditor'][1]), /End your report with a final line that is exactly `VERDICT: PASS` or `VERDICT: FAIL`/, story(r));
  const v = state(s, 'verdicts', '001-x.json');
  assert.equal(v.verdict, 'FAIL', story(r));
  assert.equal(v.feature, 'specs/001-x');
});

// #304: with the team installed for the user and in the project, Claude Code runs the launch gate once per
// install. The approval for one more audit after two FAILs was spent by the first process and the second
// refused the same launch (the full run of 2026-11-11). The hook tells the launch by the payload's tool_use_id,
// which only a real session shows Claude Code sends.
test('#304: with two installs, an approved audit launch after two FAILs runs: both gate processes let it through', { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  execFileSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--claude-dir', path.join(s.repo, '.claude')], { stdio: 'ignore' });
  fs.mkdirSync(path.join(s.repo, '.git', 'speckit-team', 'audit'), { recursive: true });
  fs.writeFileSync(path.join(s.repo, '.git', 'speckit-team', 'audit', '001-x.json'), JSON.stringify({ feature: 'specs/001-x', fails: 2, approved: false }));
  execFileSync(process.execPath, [s.hook, 'audit', '--approve'], { cwd: s.repo, stdio: 'ignore' });
  const r = await session(s, { [MAIN]: [agent('spec-auditor', 'e2e auditor')], 'e2e auditor': [say('No findings.\nVERDICT: PASS')] });
  assert.ok(r.requests['e2e auditor']?.length, `the approved audit ran:\n${lastResult(r.requests[MAIN][1])}\n${story(r)}`);
  const spent = state(s, 'audit', '001-x.json');
  assert.equal(spent.approved, false, 'the approval is spent');
  assert.match(String(spent.launch), /^toolu_/, 'on that launch, by the id Claude Code gave it');
});

// #77: the PreToolUse entry on every tool records the files the audit starts from. Without it, the
// second audit's PASS would be stamped on the spec it edited mid-run and replace the first one.
test("spec-auditor's verdict is not recorded when the files changed after it started (#445: the start record is SubagentStart's)", { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  const first = await session(s, { [MAIN]: [agent('spec-auditor', 'e2e auditor')], 'e2e auditor': [call('Read', { file_path: spec(s) }), say('No findings.\nVERDICT: PASS')] });
  const recorded = state(s, 'verdicts', '001-x.json');
  assert.equal(recorded.verdict, 'PASS', story(first));
  const second = await session(s, {
    [MAIN]: [agent('spec-auditor', 'e2e auditor')],
    'e2e auditor': [unseenWrite('specs/001-x/spec.md', 'FR-002 added mid-audit.', true), say('No findings.\nVERDICT: FAIL')],
  });
  assert.match(fs.readFileSync(spec(s), 'utf8'), /FR-002/, `the Bash call never ran:\n${story(second)}`);
  assert.deepEqual(state(s, 'verdicts', '001-x.json'), recorded, `the stale FAIL replaced the PASS:\n${story(second)}`);
});

test("spec-auditor's report through SubagentHandback is refused once without a VERDICT line, then recorded", { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  // Auto mode is where Claude Code gives a subagent the SubagentHandback tool.
  const r = await session(s, {
    [MAIN]: [agent('spec-auditor', 'e2e auditor')],
    'e2e auditor': [call('SubagentHandback', { message: 'No findings.' }), call('SubagentHandback', { message: 'No findings.\nVERDICT: PASS' })],
  }, { permissionMode: 'auto' });
  assert.ok(lastResultIsError(r.requests['e2e auditor'][1]), story(r));
  assert.match(lastResult(r.requests['e2e auditor'][1]), /`VERDICT: PASS` or `VERDICT: FAIL`\. Add it and send the report again/, story(r));
  assert.equal(verdict(s), 'PASS', story(r));
  // A handed-back report reaches the main session as a message of its own, not as the tool result.
  assert.match(shown(r.requests[MAIN][1]), /VERDICT: PASS/, story(r));
});

test("implementer's RED is counted at its Stop, and the third in a row stops the next implementer", { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  recordPass(s);
  recordRed(s, 'e2e-red-1');
  recordRed(s, 'e2e-red-2');
  const r = await session(s, {
    [MAIN]: [agent('implementer', 'e2e implementer one'), agent('implementer', 'e2e implementer two')],
    'e2e implementer one': [say('T001 still fails: expected 3, got 2.\nRESULT: RED')],
    'e2e implementer two': [call('Read', { file_path: spec(s) })],
  });
  // Only two REDs were recorded by hand: the limit is reached only if Claude Code ran the Stop hook.
  assert.match(lastResult(r.requests['e2e implementer two'][1]), /Retry limit: implementer reported RESULT: RED 3 times in a row on specs\/001-x/, story(r));
});

// #40: side by side, each implementer runs with isolation: "worktree". Claude Code cuts the worktree
// from the last commit, so the skill commits test-writer's tests in the message that launches the
// implementers, and the Agent result names the worktree's branch, which the main session merges. The
// hook there reads the audit the main tree recorded (one state dir per repository, not per worktree).
// #596: launched with the tests uncommitted, implementer is refused; the commit and the launch in one message go through.
test("an implementer in a worktree is gated by the main tree's audit, starts from the last commit, and its result names its branch (#40)", { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  s.write('tests/red.test.js', 'written by test-writer, not committed yet\n');
  s.write('notes.txt', 'never committed\n');
  const launch = call('Agent', { description: 'implementer', subagent_type: 'implementer', prompt: 'e2e worktree implementer: go', run_in_background: false, isolation: 'worktree' });
  const commit = call('Bash', { command: 'git add tests && git -c user.name=t -c user.email=t@example.invalid commit -qm "test: failing tests"', description: 'Commit the tests' });
  const script = {
    [MAIN]: [launch],
    'e2e worktree implementer': [
      call('Bash', { command: 'git rev-parse --abbrev-ref HEAD; ls tests; ls notes.txt 2>/dev/null || echo "no uncommitted file"', description: 'Look at the worktree' }),
      call('Bash', { command: 'echo "export const left = 1;" > left.js && git add left.js && git -c user.name=t -c user.email=t@example.invalid commit -qm "e2e slice built"', description: 'Commit the slice' }),
      say('T001 passes.\nRESULT: GREEN'),
    ],
  };
  const before = await session(s, { ...script, [MAIN]: [launch, [commit, launch]] });
  assert.match(lastResult(before.requests[MAIN][1]), /test files are not committed: tests\/red\.test\.js\. [^]*launch implementer again/, story(before));
  assert.match(lastResult(before.requests['e2e worktree implementer'][1]), /Implementation gate: spec-auditor has not passed specs\/001-x/, story(before));
  recordPass(s);
  const after = await session(s, script);
  const seen = lastResult(after.requests['e2e worktree implementer'][1]);
  assert.match(seen, /^worktree-agent-\S+$/m, `not on a worktree branch: ${seen}\n${story(after)}`);
  assert.match(seen, /red\.test\.js/, `the worktree lacks the committed test: ${seen}\n${story(after)}`);
  assert.match(seen, /no uncommitted file/, `the worktree has an uncommitted file: ${seen}\n${story(after)}`);
  const branch = /worktreeBranch: (\S+)/.exec(lastResult(after.requests[MAIN][1]))?.[1];
  assert.ok(branch, `the Agent result names no branch:\n${story(after)}`);
  assert.equal(execFileSync('git', ['log', '-1', '--format=%s', branch], { cwd: s.repo, encoding: 'utf8' }).trim(), 'e2e slice built', story(after));
});

test("spec-gatekeeper's report must end in APPROVED or REJECTED, and the word is recorded", { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [agent('spec-gatekeeper', 'e2e gatekeeper')],
    'e2e gatekeeper': [say('FR-001 has a test that fails without it.\nAPPROVED, pending CI'), say('FR-001 has a test that fails without it.\nAPPROVED')],
  });
  assert.match(shown(r.requests['e2e gatekeeper'][1]), /Your report must end with a final line that is exactly one of: APPROVED, REJECTED/, story(r));
  assert.equal(state(s, 'ends', '001-x.json').word, 'APPROVED', story(r));
});

// #228: the installed hook loads the installed drift check beside it, and the gatekeeper's APPROVED on a
// cited requirement no test holds comes back to it with the drift line; its REJECTED is then recorded.
test("#228: spec-gatekeeper's APPROVED is refused while a ticked test task's FR is in none of its test files", { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  s.write('specs/001-x/tasks.md', '- [X] T001 Test FR-006 in `test/a.test.js`\n');
  s.write('test/a.test.js', "test('each file imports only its own module', () => {});\n");
  git(s.repo, 'add', '-A'); git(s.repo, 'commit', '-qm', 'tests');
  const r = await session(s, {
    [MAIN]: [agent('spec-gatekeeper', 'e2e gatekeeper')],
    'e2e gatekeeper': [say('FR-006: each test file imports only its own module.\nAPPROVED'), say('FR-006 has no test (owner: test-writer).\nREJECTED')],
  });
  assert.match(shown(r.requests['e2e gatekeeper'][1]), /T001: FR-006 is in none of test\/a\.test\.js/, story(r));
  assert.equal(state(s, 'ends', '001-x.json').word, 'REJECTED', story(r));
});

// #230: with the team in the config dir and in the repo's .claude/, of different builds, a typed
// /speckit-patch runs the personal skill (#175, seen on 2.1.310 and 2.1.316), and the check its first step
// runs names both installs and exits 1. The first request shows which skill Claude Code expanded.
test('#230: a personal install shadows a project one of another build, and the skill\'s check stops the run', { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  const project = path.join(s.repo, '.claude');
  execFileSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--claude-dir', project], { stdio: 'ignore' });
  const STAMP = /(speckit-agents: managed by install\.mjs \(speckit-agents \S+, build )[0-9a-f]{12}\)/;
  for (const rel of ['skills/speckit-patch/SKILL.md', 'hooks/speckit-team.mjs', 'agents/patcher.md']) {
    const f = path.join(project, ...rel.split('/'));
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace(STAMP, '$1ffffffffffff)'));
  }
  const fwd = (p) => p.split(path.sep).join('/');
  const personalHook = fwd(s.hook);
  const r = await session(s, { [MAIN]: [call('Bash', { command: `node "${personalHook}" check`, description: 'Check the team' })] },
    { prompt: `/speckit-patch ${MAIN} rename x` });
  const first = shown(r.requests[MAIN][0]);
  assert.ok(first.includes(`node "${personalHook}" check`), `the personal skill was expanded:\n${story(r)}`);
  assert.ok(!first.includes(fwd(path.join(project, 'hooks', 'speckit-team.mjs'))), 'not the project one');
  const out = lastResult(r.requests[MAIN][1]);
  assert.match(out, /speckit-team: check: two installs of the team/, story(r));
  assert.ok(out.includes(fwd(project)), out);
});

// #315: Claude Code runs test-writer's `ends` at its Stop with the installed drift check beside the hook, and a
// RED on a ticked test task whose cited FR is in none of its test files comes back to it with the line.
test("#315: test-writer's RED comes back once while a ticked test task's FR is in none of its test files", { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  recordPass(s);
  s.write('specs/001-x/tasks.md', '- [X] T001 Test FR-006 in `test/a.test.js`\n');
  s.write('test/a.test.js', "test('adds', () => {});\n");
  git(s.repo, 'add', '-A'); git(s.repo, 'commit', '-qm', 'tests');
  const r = await session(s, {
    [MAIN]: [agent('test-writer', 'e2e test-writer')],
    'e2e test-writer': [say('T001 fails on its assertion.\nRED'), say('T001 fails on its assertion; FR-006 has no test of its own.\nRED')],
  });
  assert.match(shown(r.requests['e2e test-writer'][1]), /T001: FR-006 is in none of test\/a\.test\.js/, story(r));
  assert.equal(r.requests['e2e test-writer'].length, 2, `sent back once, not twice:\n${story(r)}`);
});

test("test-writer's Stop: the lane check catches production code written through Bash, and the report must end in RED, BLOCKED or FIXED", { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await session(s, {
    [MAIN]: [agent('test-writer', 'e2e test-writer')],
    'e2e test-writer': [unseenWrite('prod.js'), say('T001 fails on its assertion.')],
  });
  assert.ok(fs.existsSync(path.join(s.repo, 'prod.js')), `the Bash call never ran:\n${story(r)}`);
  assert.match(shown(r.requests['e2e test-writer'][2]), /Lane check: test-writer changed files outside its lane: prod\.js/, story(r));
  assert.match(shown(r.requests['e2e test-writer'][2]), /Your report must end with a final line that is exactly one of: RED, BLOCKED, FIXED/, story(r));
});

// 003 fast track: patcher under `claude -p`. "The record" is .git/speckit-team/patch-accepted.json.
// #243: a scripted patcher run changes production code with no test, so its report carries the exemption line.
const FIXED_NO_TEST = 'Fixed.\nNo test: a hook fixture, not a behaviour change\nDONE';
const wfile = (s, rel, content) => call('Write', { file_path: path.join(s.repo, ...rel.split('/')), content });
const head = ({ repo }) => execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();
const record = (s) => state(s, 'patch-accepted.json');

test("patcher's scope hook denies a protected Write and allows a production one (FR-006, US2-1)", { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [agent('patcher', 'e2e patcher')],
    'e2e patcher': [wfile(s, '.specify/memory/constitution.md', 'changed\n'), wfile(s, 'src/fix.js', 'export const fix = 1;\n'), say(FIXED_NO_TEST)],
  });
  assert.ok(lastResultIsError(r.requests['e2e patcher'][1]), story(r));
  assert.match(lastResult(r.requests['e2e patcher'][1]), /patcher may not write \.specify\/memory\/constitution\.md: it is a protected path/, story(r));
  assert.equal(fs.readFileSync(path.join(s.repo, '.specify', 'memory', 'constitution.md'), 'utf8'), '# Constitution\n');
  assert.ok(fs.existsSync(path.join(s.repo, 'src', 'fix.js')), story(r));
  assert.deepEqual(record(s).files, ['src/fix.js'], story(r));
});

test('patcher may not commit; the end check still accepts its work (FR-005, SC-003)', { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  const start = head(s);
  const r = await session(s, {
    [MAIN]: [agent('patcher', 'e2e patcher')],
    'e2e patcher': [wfile(s, 'src/fix.js', 'export const fix = 1;\n'),
      call('Bash', { command: 'git add -A && git commit -qm fix', description: 'Commit' }), say(FIXED_NO_TEST)],
  });
  assert.match(lastResult(r.requests['e2e patcher'][2]), /may not run git commit/, story(r));
  assert.equal(head(s), start, 'a commit went through');
  assert.ok(record(s).files.includes('src/fix.js'), story(r));
});

test("over budget, patcher's next tool call is denied and nothing is accepted (FR-007, US3-1)", { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  const start = head(s);
  const big = Array.from({ length: 31 }, (_, i) => `export const v${i} = ${i};`).join('\n') + '\n';
  const r = await session(s, {
    [MAIN]: [agent('patcher', 'e2e patcher')],
    'e2e patcher': [wfile(s, 'src/big.js', big), call('Bash', { command: 'git status --short', description: 'Status' }), say('Over budget.\nESCALATE')],
  });
  assert.match(lastResult(r.requests['e2e patcher'][2]), /Fast-track budget exceeded: 31 changed production lines in 1 files/, story(r));
  assert.equal(head(s), start);
  assert.equal(execFileSync('git', ['status', '--short', '--', 'src/big.js'], { cwd: s.repo, encoding: 'utf8' }).trim(), '?? src/big.js');
  assert.equal(fs.existsSync(path.join(s.repo, '.git', 'speckit-team', 'patch-accepted.json')), false, 'a record was written');
});

// #449: the `patch` hook skips its measuring on a read that follows a read which passed (#444), and every other
// call removes that mark. That is safe while a call that writes runs alone in its message: Claude Code runs a
// Bash call beside reads only when it judges the command read-only (git status, ls, grep), never one that can
// write, so a read's hook never measures a tree the command is still changing. Both orders: with the command
// first, the read of the same message starts after its two-second wait and is denied; with the read first,
// the command's hook removes the mark the read left, and the next message's read is measured and denied.
test('#449: a Bash call that writes runs alone, so a read beside it in one message cannot keep the mark that skips the budget check', { skip: noClaude, timeout: 180_000 }, async () => {
  const slowWrite = call('Bash', {
    command: `node -e "setTimeout(() => require('fs').writeFileSync('big.js', Array.from({ length: 31 }, (_, i) => 'export const v' + i + ' = ' + i + ';').join('\\n') + '\\n'), 2000)"`,
    description: 'Write big.js after two seconds',
  });
  const over = /Fast-track budget exceeded: 31 changed production lines in 1 files/;
  // The result of the nth call (from 0) of the one message that held two.
  const resultOf = (req, n) => (req?.messages ?? []).flatMap((m) => (Array.isArray(m.content) ? m.content : []))
    .filter((p) => p?.type === 'tool_result' && String(p.tool_use_id).endsWith(`_${n}`)).at(-1);
  const first = setup();
  const read = (s) => call('Read', { file_path: spec(s) });
  const a = await session(first, {
    [MAIN]: [agent('patcher', 'e2e patcher')],
    'e2e patcher': [[slowWrite, read(first)], say('Over budget.\nESCALATE')],
  });
  assert.ok(fs.existsSync(path.join(first.repo, 'big.js')), `the Bash call never wrote:\n${story(a)}`);
  assert.equal(resultOf(a.requests['e2e patcher'][1], 1)?.is_error, true, `the read beside the command went through:\n${story(a)}`);
  assert.match(strings(resultOf(a.requests['e2e patcher'][1], 1)).join('\n'), over, story(a));
  const second = setup();
  const b = await session(second, {
    [MAIN]: [agent('patcher', 'e2e patcher')],
    'e2e patcher': [[read(second), slowWrite], read(second), say('Over budget.\nESCALATE')],
  });
  assert.ok(fs.existsSync(path.join(second.repo, 'big.js')), `the Bash call never wrote:\n${story(b)}`);
  assert.notEqual(resultOf(b.requests['e2e patcher'][1], 0)?.is_error, true, `the read ahead of the command was denied:\n${story(b)}`);
  assert.ok(lastResultIsError(b.requests['e2e patcher'][2]), `the read after the command skipped the check:\n${story(b)}`);
  assert.match(lastResult(b.requests['e2e patcher'][2]), over, story(b));
  assert.equal(fs.existsSync(path.join(second.repo, '.git', 'speckit-team', 'patch-accepted.json')), false, 'a record was written');
});

test("a protected file changed through Bash blocks patcher's stop until it is restored (US2-3)", { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  const sha = head(s);
  const r = await session(s, {
    [MAIN]: [agent('patcher', 'e2e patcher')],
    'e2e patcher': [call('Bash', { command: 'echo x >> .specify/memory/constitution.md', description: 'Change' }), say('Done.\nDONE'),
      call('Bash', { command: `git checkout ${sha} -- .specify/memory/constitution.md`, description: 'Restore' }), say('Restored.\nDONE')],
  });
  assert.match(shown(r.requests['e2e patcher'][2]), /Fast track: patcher changed protected files: \.specify\/memory\/constitution\.md/, story(r));
  assert.equal(fs.readFileSync(path.join(s.repo, '.specify', 'memory', 'constitution.md'), 'utf8'), '# Constitution\n');
  assert.ok(!record(s).files.includes('.specify/memory/constitution.md'), story(r));
});

test("patcher's report must end in DONE, FAILED or ESCALATE (FR-002, US3-2)", { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [agent('patcher', 'e2e patcher')],
    'e2e patcher': [call('SubagentHandback', { message: 'placeholder' }), call('SubagentHandback', { message: 'Fixed.\nDONE' })],
  }, { permissionMode: 'auto' });
  assert.ok(lastResultIsError(r.requests['e2e patcher'][1]), story(r));
  assert.match(lastResult(r.requests['e2e patcher'][1]), /exactly one of: DONE, FAILED, ESCALATE/, story(r));
});

// #73, the 003 plan's open risk "whether Claude Code delivers the fast track's hooks in an interactive
// session": an interactive session has fork subagents on, so patcher runs in the background there,
// whatever run_in_background says. Its hooks must fire all the same: the scope hook on its Write, and
// the end check when it stops, which writes the accepted record.
test('with fork subagents on, as in an interactive session, patcher runs in the background and its hooks still fire (#73)', { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [agent('patcher', 'e2e patcher')],
    'e2e patcher': [wfile(s, '.specify/memory/constitution.md', 'changed\n'), wfile(s, 'src/fix.js', 'export const fix = 1;\n'), say(FIXED_NO_TEST)],
  }, { env: { CLAUDE_CODE_FORK_SUBAGENT: '1' } });
  assert.equal(launch(r)?.is_backgrounded, true, story(r));
  assert.match(lastResult(r.requests['e2e patcher'][1]), /patcher may not write \.specify\/memory\/constitution\.md: it is a protected path/, story(r));
  assert.equal(fs.readFileSync(path.join(s.repo, '.specify', 'memory', 'constitution.md'), 'utf8'), '# Constitution\n');
  assert.deepEqual(record(s).files, ['src/fix.js'], story(r));
});

// #72, the structural option: the deny reader cannot see a push inside a script, so in bypassPermissions
// (the main session's mode here, which patcher runs in) the hook runs patcher's command with git's
// network transports off, and git refuses the push before it connects. With SPECKIT_E2E_NO_HOOK=1 git
// tries to connect instead.
test('in bypassPermissions, a push from a script patcher runs is refused by git before it connects (#72)', { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [agent('patcher', 'e2e patcher')],
    'e2e patcher': [
      wfile(s, 'push.sh', 'git push https://127.0.0.1:9/none.git HEAD:refs/heads/x\n'),
      call('Bash', { command: 'sh push.sh', description: 'Run the script' }),
      say('Ran it.\nDONE'),
    ],
  });
  assert.ok(r.requests['e2e patcher'].length >= 3, story(r));
  assert.match(lastResult(r.requests['e2e patcher'][2]), /transport 'https' not allowed/, story(r));
});

// #122: install.mjs allows the export line exactly, so default mode gets the switch-off too, and the
// rewritten command asks for nothing the command itself would not: `sh push.sh`, allowed here, runs
// with no prompt and git refuses its push. With SPECKIT_E2E_NO_HOOK=1 git tries to connect instead.
test('in default mode with the installed allow rule, a push from a script patcher runs is refused by git, with no prompt (#122)', { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  const file = path.join(s.cfg, 'settings.json');
  const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
  ((settings.permissions ??= {}).allow ??= []).push('Bash(sh push.sh)');
  fs.writeFileSync(file, JSON.stringify(settings, null, 2));
  s.write('push.sh', 'git push https://127.0.0.1:9/none.git HEAD:refs/heads/x\n');
  const r = await session(s, {
    [MAIN]: [agent('patcher', 'e2e patcher')],
    'e2e patcher': [call('Bash', { command: 'sh push.sh', description: 'Run the script' }), say('Ran it.\nDONE')],
  }, { permissionMode: 'default' });
  assert.ok(r.requests['e2e patcher'].length >= 2, story(r));
  assert.match(lastResult(r.requests['e2e patcher'][1]), /transport 'https' not allowed/, story(r));
});

// #123: a forge's API does not go through git, so the same line points gh at a config folder that does
// not exist. The stored login here is for 127.0.0.1, so with SPECKIT_E2E_NO_HOOK=1 gh uses it and tries
// https://127.0.0.1:443 instead; under the line it stops for lack of a login before any request.
const noGh = spawnSync('gh', ['--version']).error ? 'gh is not on PATH' : false;
test('a gh api call from a script patcher runs finds no stored login (#123)', { skip: noClaude || noGh, timeout: 120_000 }, async () => {
  const s = setup();
  const stored = fs.mkdtempSync(path.join(os.tmpdir(), 'ske2e-gh-'));
  fs.writeFileSync(path.join(stored, 'hosts.yml'), '127.0.0.1:\n    oauth_token: gho_fake\n    user: someone\n    git_protocol: https\n');
  const r = await session(s, {
    [MAIN]: [agent('patcher', 'e2e patcher')],
    'e2e patcher': [
      wfile(s, 'merge.sh', 'gh api --hostname 127.0.0.1 user\n'),
      call('Bash', { command: 'sh merge.sh', description: 'Run the script' }),
      say('Ran it.\nDONE'),
    ],
  }, { env: { GH_CONFIG_DIR: stored, GH_TOKEN: '', GITHUB_TOKEN: '', GH_ENTERPRISE_TOKEN: '', GITHUB_ENTERPRISE_TOKEN: '', GH_HOST: '' } });
  assert.ok(r.requests['e2e patcher'].length >= 3, story(r));
  // gh's "authentication required" exit; inside GitHub Actions it asks for GH_TOKEN instead.
  assert.match(lastResult(r.requests['e2e patcher'][2]), /Exit code 4[\s\S]*(gh auth login|set the GH_TOKEN environment variable)/, story(r));
});

// #138: a token in the environment skips the stored login, so the line also empties the forge CLIs'
// token variables. In default mode with the installed allow rule, which the empty assignments must still
// match, the script runs with no prompt and gh stops for lack of a token. With SPECKIT_E2E_NO_HOOK=1 gh
// uses the token and tries https://127.0.0.1:443 instead.
test('in default mode, a gh api call from a script patcher runs gets no token from the environment, with no prompt (#138)', { skip: noClaude || noGh, timeout: 120_000 }, async () => {
  const s = setup();
  const file = path.join(s.cfg, 'settings.json');
  const settings = JSON.parse(fs.readFileSync(file, 'utf8'));
  ((settings.permissions ??= {}).allow ??= []).push('Bash(sh merge.sh)');
  fs.writeFileSync(file, JSON.stringify(settings, null, 2));
  s.write('merge.sh', 'gh api --hostname 127.0.0.1 user\n');
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'ske2e-gh-'));
  const r = await session(s, {
    [MAIN]: [agent('patcher', 'e2e patcher')],
    'e2e patcher': [call('Bash', { command: 'sh merge.sh', description: 'Run the script' }), say('Ran it.\nDONE')],
  }, { permissionMode: 'default', env: { GH_CONFIG_DIR: empty, GH_TOKEN: '', GITHUB_TOKEN: '', GH_ENTERPRISE_TOKEN: 'from-the-environment', GITHUB_ENTERPRISE_TOKEN: '', GH_HOST: '' } });
  assert.ok(r.requests['e2e patcher'].length >= 2, story(r));
  assert.match(lastResult(r.requests['e2e patcher'][1]), /Exit code 4[\s\S]*(gh auth login|set the GH_TOKEN environment variable)/, story(r));
});

// 006 (US3-1, US3-2, FR-007, FR-009): the Agent launch records the team, and the gate follows it.
// The three cases below need the installed hook to fire on PreToolUse Agent; with SPECKIT_E2E_NO_HOOK=1
// the second and third fail.
const teamAgent = (marker, prompt) => call('Agent', { description: marker, subagent_type: 'test-writer', prompt, run_in_background: false });
const sessionId = (r) => r.events.find((e) => e.session_id)?.session_id;

test('a Team line without spec-auditor opens the audit gate for test-writer, and the record holds the roles (006 US3-1, FR-007)', { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [teamAgent('e2e test-writer', 'e2e test-writer: go\nTeam: test-writer, implementer')],
    'e2e test-writer': [call('Read', { file_path: spec(s) })],
  });
  assert.doesNotMatch(lastResult(r.requests['e2e test-writer'][1]), /Implementation gate/, story(r));
  assert.match(lastResult(r.requests['e2e test-writer'][1]), /# Spec/, story(r));
  assert.deepEqual(state(s, 'team', `${sessionId(r)}.json`).roles, ['test-writer', 'implementer'], story(r));
});

test('a Team line with spec-auditor keeps the audit gate shut for test-writer (006 US3-2, FR-007)', { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [teamAgent('e2e test-writer', 'e2e test-writer: go\nTeam: spec-auditor, architect, product-owner, test-writer')],
    'e2e test-writer': [call('Read', { file_path: spec(s) })],
  });
  assert.match(lastResult(r.requests['e2e test-writer'][1]), /Implementation gate: spec-auditor has not passed specs\/001-x/, story(r));
  assert.ok(state(s, 'team', `${sessionId(r)}.json`).roles.includes('spec-auditor'), story(r));
});

test('a later launch with no Team line in the same session records the full team, so the gate is shut again (006 FR-009)', { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [
      teamAgent('e2e test-writer', 'e2e test-writer: go\nTeam: test-writer, implementer'),
      teamAgent('e2e second', 'e2e second: go'),
    ],
    'e2e test-writer': [call('Read', { file_path: spec(s) })],
    'e2e second': [call('Read', { file_path: spec(s) })],
  });
  assert.match(lastResult(r.requests['e2e test-writer'][1]), /# Spec/, story(r));
  assert.match(lastResult(r.requests['e2e second'][1]), /Implementation gate: spec-auditor has not passed specs\/001-x/, story(r));
});

// #101: within one request, a Team line written by the main session cannot drop spec-auditor from
// a team that has it. Needs the Agent gate to fire; with SPECKIT_E2E_NO_HOOK=1 the Read goes through.
test('after a full-team launch, a Team line without spec-auditor leaves the audit gate shut (#101)', { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [teamAgent('e2e first', 'e2e first: go'), teamAgent('e2e second', 'e2e second: go\nTeam: test-writer, implementer')],
    'e2e first': [say('T001 fails on its assertion.\nRED')],
    'e2e second': [call('Read', { file_path: spec(s) })],
  });
  assert.match(lastResult(r.requests['e2e second'][1]), /Implementation gate: spec-auditor has not passed specs\/001-x/, story(r));
  assert.ok(state(s, 'team', `${sessionId(r)}.json`).roles.includes('spec-auditor'), story(r));
});

// #100, 006 live check L4: in an interactive session the request starts with a typed /speckit-team
// and the team question's Build only answer, typed as the next prompt, becomes a Team line. Fork subagents are on there, so
// test-writer and implementer run in the background; their gates must still find the team that the
// main session's launch recorded under its session id. With SPECKIT_E2E_NO_HOOK=1 nothing is recorded.
test('with fork subagents on, as in an interactive session, a Build only team opens the audit gate for test-writer and implementer (#100)', { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  const team = 'Team: test-writer, implementer';
  const env = { CLAUDE_CODE_FORK_SUBAGENT: '1' };
  // The team question ends the first turn; the answer comes as the next prompt, which #366 waits for.
  const asked = await session(s, { [MAIN]: [say('Which team should run?')] }, { prompt: `/speckit-team ${MAIN}`, env });
  const r = await session(s, {
    [MAIN]: [
      teamAgent('e2e test-writer', `e2e test-writer: go\n${team}`),
      call('Agent', { description: 'e2e implementer', subagent_type: 'implementer', prompt: `e2e implementer: go\n${team}`, run_in_background: false }),
    ],
    'e2e test-writer': [call('Read', { file_path: spec(s) })],
    'e2e implementer': [call('Read', { file_path: spec(s) })],
  }, { prompt: 'Build only.', args: ['--resume', sessionId(asked)], idBase: 100, env });
  assert.equal(launch(r)?.is_backgrounded, true, story(r));
  for (const who of ['e2e test-writer', 'e2e implementer']) {
    assert.doesNotMatch(lastResult(r.requests[who][1]), /Implementation gate/, `${who}\n${story(r)}`);
    assert.match(lastResult(r.requests[who][1]), /# Spec/, `${who}\n${story(r)}`);
  }
  assert.deepEqual(state(s, 'team', `${sessionId(r)}.json`).roles, ['test-writer', 'implementer'], story(r));
  assert.match(r.out, /speckit-team: team for this session: test-writer, implementer; audit gate off, spec-auditor is not in the team/, story(r));
});

// #88: the settings.json SubagentStart entry records where product-owner and architect start, and their
// Stop runs `lane only` with their scope prefixes. With SPECKIT_E2E_NO_HOOK=1 neither block comes.
test("product-owner's and architect's Stop: the lane check catches a file written through Bash (#88)", { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [agent('architect', 'e2e architect'), agent('product-owner', 'e2e product-owner')],
    'e2e architect': [unseenWrite('arch.js'), say('Plan written.')],
    'e2e product-owner': [unseenWrite('owner.js'), say('Spec written.\nREADY FOR PLAN')],
  });
  assert.ok(fs.existsSync(path.join(s.repo, 'arch.js')), `the Bash call never ran:\n${story(r)}`);
  assert.match(shown(r.requests['e2e architect'][2]), /Lane check: architect changed files outside its lane: arch\.js\./, story(r));
  assert.match(shown(r.requests['e2e product-owner'][2]), /Lane check: product-owner changed files outside its lane: owner\.js\./, story(r));
});

// #412: the read-only agents' Stop runs `lane none`: a write scope none cannot read (node -e) is caught after the fact.
// spec-auditor is sent back; spec-gatekeeper, whose test runs may leave files (009 D7, revised), is only warned, and the
// warning reaches the main session through the relay. With SPECKIT_E2E_NO_HOOK=1 neither message comes.
test("#412: read-only agents' Stop: lane none sends spec-auditor back for a node -e write and warns about spec-gatekeeper's", { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [agent('spec-auditor', 'e2e spec-auditor'), agent('spec-gatekeeper', 'e2e spec-gatekeeper'), say('done')],
    'e2e spec-auditor': [unseenWrite('audit.js'), say('Audited.\nVERDICT: PASS')],
    'e2e spec-gatekeeper': [unseenWrite('gate.js'), say('Checked.\nREJECTED')],
  });
  assert.ok(fs.existsSync(path.join(s.repo, 'audit.js')), `the Bash call never ran:\n${story(r)}`);
  assert.match(shown(r.requests['e2e spec-auditor'][2]), /Lane check: spec-auditor changed files outside its lane: audit\.js\./, story(r));
  assert.doesNotMatch(strings(r.requests['e2e spec-gatekeeper']).join('\n'), /Lane check: spec-gatekeeper/, story(r));
  assert.match(shown(r.requests[MAIN].at(-1)), /spec-gatekeeper: WARNING: spec-gatekeeper left changes outside its lane: gate\.js/, story(r));
});

// #231: the WARNING at product-owner's second Stop went to its own transcript only. The settings.json
// PostToolUse entry on Agent now hands it to the main session, whose next request carries it.
test("#231: an out-of-lane file a subagent leaves behind is named in the main session's next request", { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [agent('product-owner', 'e2e product-owner'), say('done')],
    'e2e product-owner': [unseenWrite('owner.js'), say('Spec written.\nREADY FOR PLAN'), say('Spec written.\nREADY FOR PLAN')],
  });
  assert.match(shown(r.requests['e2e product-owner'][2]), /Lane check: product-owner changed files outside its lane: owner\.js\./, story(r));
  assert.match(shown(r.requests[MAIN][1]), /product-owner: WARNING: product-owner left changes outside its lane: owner\.js/, story(r));
});

// --team noagents: Claude Code hands the typed /speckit-team to the UserPromptExpansion gate, which
// records that no agent runs, so the main session's own speckit-implement call needs no audit. Without
// the flag the same call is denied, which shows the gate ran in both sessions.
test('a typed /speckit-team --team noagents lets the main session call speckit-implement with no audit; without it the call is denied', { skip: noClaude, timeout: 240_000 }, async () => {
  const s = setup();
  const script = { [MAIN]: [call('Skill', { skill: 'speckit-implement' })] };
  const team = await session(s, script, { prompt: `/speckit-team ${MAIN}` });
  assert.match(lastResult(team.requests[MAIN][1]), /Implementation gate: spec-auditor has not passed specs\/001-x/, story(team));
  const none = await session(s, script, { prompt: `/speckit-team --team noagents ${MAIN}` });
  assert.ok(none.requests[MAIN].length >= 2, story(none));
  assert.doesNotMatch(lastResult(none.requests[MAIN][1]), /Implementation gate/, story(none));
  assert.equal(state(s, 'team', `${sessionId(none)}.json`).noagents, true, story(none));
  // 007 contract section 2: a leading --project pair does not hide --team noagents from the gate.
  const first = await session(s, script, { prompt: `/speckit-team --project demo --team noagents ${MAIN}` });
  assert.doesNotMatch(lastResult(first.requests[MAIN][1]), /Implementation gate/, story(first));
  assert.equal(state(s, 'team', `${sessionId(first)}.json`).noagents, true, story(first));
});

// #366: typed without --team, the request records where the transcript stood; a launch naming less than the
// full team is denied until the user's answer is in the transcript after it. Here the answer is the next
// prompt of a resumed headless session, as in the pressure runs of 2026-11-20 that launched implementer alone.
test('#366 a smaller team typed without --team waits for the user\'s answer: denied on the first turn, let through after it', { skip: noClaude, timeout: 240_000 }, async () => {
  const s = setup();
  const script = { [MAIN]: [teamAgent('e2e test-writer', 'e2e test-writer: go\nTeam: test-writer, implementer')], 'e2e test-writer': [say('RED')] };
  const first = await session(s, script, { prompt: `/speckit-team ${MAIN}` });
  assert.match(lastResult(first.requests[MAIN][1]), /nobody chose this team/, story(first));
  assert.equal(first.requests['e2e test-writer'].length, 0, `no agent ran:\n${story(first)}`);
  // #447: the hold keeps the turn it was in, from the request or the held launch, so a later turn goes even before its
  // transcript row is written. That needs Claude Code to send a prompt_id with the launch.
  assert.equal(typeof state(s, 'choice', `${sessionId(first)}.json`).prompt_id, 'string', story(first));
  const answered = await session(s, script, { prompt: 'Build only.', args: ['--resume', sessionId(first)], idBase: 100 });
  assert.doesNotMatch(lastResult(answered.requests[MAIN][1]), /nobody chose this team/, story(answered));
  assert.ok(answered.requests['e2e test-writer'].length >= 1, `the agent ran after the answer:\n${story(answered)}`);
});

// 007 (US1, contracts/project.md section 5): the launch's Project line is recorded by the Agent gate, and
// the SubagentStart entry hands the block to the agent, so its first model request holds it. With
// SPECKIT_E2E_NO_HOOK=1 the request has neither the header nor the instruction.
test("a Project line in test-writer's launch puts the project block in its first model request (007 US1, FR-003)", { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  s.write('.specify/projects/demo/instructions.md', 'Money is never a float.\n');
  s.write('.specify/projects/demo/api.md', '# API\n');
  const r = await session(s, {
    [MAIN]: [teamAgent('e2e test-writer', 'e2e test-writer: go\nProject: demo')],
    'e2e test-writer': [say('T001 fails on its assertion.\nRED')],
  });
  const first = r.requests['e2e test-writer'][0];
  assert.ok(first, story(r));
  const seen = `${textOf(first.system)}\n${shown(first)}`;
  assert.match(seen, /Project demo: 1 knowledge file, instructions \d+ bytes\./, story(r));
  assert.match(seen, /^ {2}Money is never a float\.$/m, story(r));
  assert.equal(state(s, 'project', `${sessionId(r)}.json`).name, 'demo', story(r));
});

// #211: project knowledge varies per run and per project, so it must sit after everything static in an
// agent's request, or a relaunch with another project would rewrite the cached prefix. Two launches of
// one agent type with projects of different sizes send the same tools and system blocks, the project
// block is never in `system`, and every message block ahead of it is the same. With
// SPECKIT_E2E_NO_HOOK=1 no project block arrives and the test fails.
test('#211: the project block comes after every static block, so a launch with another project keeps the prefix', { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  s.write('.specify/projects/small/instructions.md', 'Money is never a float.\n');
  s.write('.specify/projects/large/instructions.md', `${'Every handler logs its request id.\n'.repeat(40)}`);
  s.write('.specify/projects/large/api.md', '# API\n');
  const r = await session(s, {
    [MAIN]: [teamAgent('e2e project small', 'e2e project small: go\nProject: small'), teamAgent('e2e project large', 'e2e project large: go\nProject: large')],
    'e2e project small': [say('T001 fails on its assertion.\nRED')],
    'e2e project large': [say('T001 fails on its assertion.\nRED')],
  });
  const [a, b] = [r.requests['e2e project small'][0], r.requests['e2e project large'][0]];
  assert.ok(a && b, story(r));
  assert.equal(JSON.stringify(a.tools), JSON.stringify(b.tools), 'the tools are the same');
  assert.deepEqual(a.system.slice(1), b.system.slice(1), 'the system blocks after the billing header are the same');
  for (const req of [a, b]) assert.doesNotMatch(textOf(req.system), /Project (small|large):/, 'no project text in system');
  const blocks = (req) => req.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : [{ type: 'text', text: String(m.content) }]));
  const [ba, bb] = [blocks(a), blocks(b)];
  const [ia, ib] = [ba.findIndex((x) => /Project small:/.test(x.text ?? '')), bb.findIndex((x) => /Project large:/.test(x.text ?? ''))];
  assert.ok(ia >= 0 && ib >= 0, `each launch got its project block: ${story(r)}`);
  // The launch prompt differs between any two launches; the project block comes after it, last.
  const [pa, pb] = [ba.findIndex((x) => x.text?.startsWith('e2e project small: go')), bb.findIndex((x) => x.text?.startsWith('e2e project large: go'))];
  assert.ok(pa >= 0 && pa === pb, `the launch prompt is at the same place in both: ${story(r)}`);
  assert.deepEqual(ba.slice(0, pa), bb.slice(0, pb), 'every block ahead of the launch prompt is the same');
  assert.ok(ia > pa && ib > pb, 'the project block comes after the launch prompt');
  assert.notEqual(ba[ia].text, bb[ib].text, 'control: the project blocks differ');
});

test('security-reviewer in real session: opted in via Team line, reviews spec and result', { skip: noClaude, timeout: 240_000 }, async () => {
  const s = setup();
  const team = 'Team: product-owner, architect, spec-auditor, test-writer, implementer, spec-gatekeeper, security-reviewer';
  const secAgent = (marker, phase) => call('Agent', {
    description: marker,
    subagent_type: 'security-reviewer',
    prompt: `${marker}: go\nPhase: ${phase}\n${team}`,
    run_in_background: false,
  });
  const r = await session(s, {
    [MAIN]: [
      secAgent('e2e security spec', 'spec'),
      secAgent('e2e security result', 'result'),
    ],
    'e2e security spec': [
      call('Read', { file_path: spec(s) }),
      say('Threat modeling: no issues found.\nVERDICT: PASS'),
    ],
    'e2e security result': [
      call('Bash', { command: 'git diff HEAD~1', description: 'Inspect diff' }),
      say('Result diff inspection: no secrets or vulnerabilities.\nVERDICT: PASS'),
    ],
  });
  assert.equal(r.requests['e2e security spec'].length, 2, story(r));
  assert.equal(r.requests['e2e security result'].length, 2, story(r));
  assert.match(lastResult(r.requests['e2e security spec'][1]), /# Spec/, story(r));
  assert.match(lastResult(r.requests[MAIN][1]), /VERDICT: PASS/, story(r));
  assert.match(lastResult(r.requests[MAIN][2]), /VERDICT: PASS/, story(r));
  // #625: the launch's phase and the spec it started from reach the record through the real SubagentStart.
  assert.equal(state(s, 'security', `${path.basename(path.dirname(spec(s)))}.json`).verdict, 'PASS', story(r));
  assert.deepEqual(state(s, 'team', `${sessionId(r)}.json`).roles, [
    'product-owner', 'architect', 'spec-auditor', 'test-writer', 'implementer', 'spec-gatekeeper', 'security-reviewer',
  ], story(r));
});

test('security-reviewer in real session: reports VERDICT: FAIL on critical finding, and default run excludes security', { skip: noClaude, timeout: 240_000 }, async () => {
  const s = setup();
  // 1. Default launch without security: team in session does not have security-reviewer
  const rDefault = await session(s, {
    [MAIN]: [teamAgent('e2e test-writer', 'e2e test-writer: go')],
    'e2e test-writer': [call('Read', { file_path: spec(s) })],
  });
  const defaultRoles = state(s, 'team', `${sessionId(rDefault)}.json`).roles;
  assert.ok(!defaultRoles.includes('security-reviewer'), 'default team does not include security-reviewer');

  // 2. Opted-in security-reviewer reports finding with VERDICT: FAIL
  const team = 'Team: product-owner, architect, spec-auditor, test-writer, implementer, spec-gatekeeper, security-reviewer';
  const secAgent = (marker, phase) => call('Agent', {
    description: marker,
    subagent_type: 'security-reviewer',
    prompt: `${marker}: go\nPhase: ${phase}\n${team}`,
    run_in_background: false,
  });
  const rFail = await session(s, {
    [MAIN]: [secAgent('e2e security fail', 'spec')],
    'e2e security fail': [
      call('Read', { file_path: spec(s) }),
      say('CRITICAL: specs/001-x/spec.md:20 Missing authentication on administrative endpoint.\nVERDICT: FAIL'),
    ],
  });
  assert.match(lastResult(rFail.requests[MAIN][1]), /VERDICT: FAIL/, story(rFail));
  assert.match(lastResult(rFail.requests[MAIN][1]), /CRITICAL/, story(rFail));
});

// The skill routes on security-reviewer's last line, so a report without its verdict is refused once,
// like spec-gatekeeper's. With SPECKIT_E2E_NO_HOOK=1 the first report goes through unrefused.
test("security-reviewer's report must end in VERDICT: PASS or VERDICT: FAIL", { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [agent('security-reviewer', 'e2e security ends')],
    'e2e security ends': [say('No CRITICAL or HIGH findings.\nPASS, pending a dependency audit'), say('No CRITICAL or HIGH findings.\nVERDICT: PASS')],
  });
  assert.match(shown(r.requests['e2e security ends'][1]), /Your report must end with a final line that is exactly one of: VERDICT: PASS, VERDICT: FAIL/, story(r));
  assert.match(lastResult(r.requests[MAIN][1]), /^\s*VERDICT: PASS$/m, story(r));
});

// ---- 009 skill-agents: role skills in the session (T008, T011, T014) ----
// Typed /speckit-team --team skill-agents: the hook records skillAgents at UserPromptExpansion, and each
// role is a Skill call of the main session. With SPECKIT_E2E_NO_HOOK=1 none of these can pass.
const SA_PROMPT = `/speckit-team --team skill-agents ${MAIN}`;
const roleSkill = (role) => call('Skill', { skill: `speckit-role-${role}` });

test('009 T008 contract 3 and 4: a typed --team skill-agents gates the role skills, and a let-through call records the role', { skip: noClaude, timeout: 240_000 }, async () => {
  const s = setup();
  const r = await session(s, { [MAIN]: [roleSkill('test-writer'), roleSkill('architect'), wfile(s, 'src/x.js', 'export const x = 1;\n')] }, { prompt: SA_PROMPT });
  const denial = lastResult(r.requests[MAIN][1]);
  assert.match(denial, /Implementation gate: spec-auditor has not passed specs\/001-x/, story(r));
  assert.match(denial, /speckit-role-spec-auditor/, story(r));
  assert.doesNotMatch(denial, /@agent-spec-auditor/, story(r));
  assert.ok(r.requests[MAIN].length >= 3, `the architect call was answered:\n${story(r)}`);
  const id = sessionId(r);
  assert.equal(state(s, 'team', `${id}.json`).skillAgents, true, story(r));
  // The role record existed after the architect's Skill call: the next call is held to the architect's lane.
  // The main session's Stop removes the record at the end of the turn (contract 6 step 3; hook.test.mjs).
  assert.ok(lastResultIsError(r.requests[MAIN][3]), story(r));
  assert.match(lastResult(r.requests[MAIN][3]), /architect may only write specs\/, CLAUDE\.md; src\/x\.js is outside that lane/, story(r));
  assert.equal(fs.existsSync(path.join(s.repo, 'src')), false, 'the Write went through');
});

test("009 T011 FR-008 US3-6 contract 5 and 8: a role skill's lane holds in the session, and a resumed prompt ends the role afterwards", { skip: noClaude, timeout: 240_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await session(s, {
    [MAIN]: [roleSkill('architect'), wfile(s, 'src/x.js', 'export const x = 1;\n'), roleSkill('spec-auditor'), wfile(s, 'specs/001-x/spec.md', '# changed\n')],
  }, { prompt: SA_PROMPT });
  assert.ok(lastResultIsError(r.requests[MAIN][2]), story(r));
  assert.match(lastResult(r.requests[MAIN][2]), /architect may only write specs\/, CLAUDE\.md; src\/x\.js is outside that lane/, story(r));
  assert.match(lastResult(r.requests[MAIN][4]), /spec-auditor is a read-only role and writes no files/, story(r));
  assert.equal(fs.existsSync(path.join(s.repo, 'src')), false, 'the Write went through');
  // Contract section 8, plan D11, research R5: a resumed prompt has another prompt_id, which ends a record
  // of the earlier one. The record below is outside architect's lane (src/x.js), so a record read as live
  // denies the next role's Skill call with the lane check.
  const id = sessionId(r);
  const rec = { session_id: id, role: 'architect', sha: head(s), dirty: [], transcript: null, offset: 0, feature: 'specs/001-x', fingerprint: null, prompt_id: 'an earlier prompt', at: new Date().toISOString() };
  fs.mkdirSync(path.join(s.repo, '.git', 'speckit-team', 'role'), { recursive: true });
  const recFile = path.join(s.repo, '.git', 'speckit-team', 'role', `${id}.json`);
  fs.writeFileSync(recFile, JSON.stringify(rec));
  s.write('src/x.js', 'export const x = 1;\n');
  const r2 = await session(s, { [MAIN]: [roleSkill('product-owner')] }, { prompt: MAIN, args: ['--resume', id], idBase: 100 });
  assert.ok(r2.requests[MAIN].length >= 2, `the resumed session answered the Skill call:\n${story(r2)}`);
  assert.ok(!lastResultIsError(r2.requests[MAIN][1]), `the product-owner call was let through:\n${story(r2)}`);
  assert.ok(!fs.existsSync(recFile) || JSON.parse(fs.readFileSync(recFile, 'utf8')).role !== 'architect', 'the ended architect record is gone');
});

test('#209 #210: under a role skill the scope hook reads Bash too: implementer may not write a test through it', { skip: noClaude, timeout: 240_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await session(s, {
    [MAIN]: [roleSkill('implementer'), call('Bash', { command: 'mkdir -p test && echo 1 > test/other.test.js', description: 'Write a test' }), say('implemented')],
  }, { prompt: SA_PROMPT });
  assert.match(lastResult(r.requests[MAIN][2]), /implementer may not change tests: test\/other\.test\.js is part of the executable spec/, story(r));
  assert.ok(!fs.existsSync(path.join(s.repo, 'test', 'other.test.js')), `the Bash call ran:\n${story(r)}`);
});

test("009 T014 FR-008 US3-6 contract 6: a test written through Bash under the implementer skill blocks the Stop with the lane check", { skip: noClaude, timeout: 240_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await session(s, {
    [MAIN]: [roleSkill('implementer'), unseenWrite('test/other.test.js'), say('implemented')],
  }, { prompt: SA_PROMPT });
  assert.ok(fs.existsSync(path.join(s.repo, 'test', 'other.test.js')), `the Bash call never ran:\n${story(r)}`);
  assert.match(shown(r.requests[MAIN][3]), /Lane check: implementer changed files outside its lane: test\/other\.test\.js/, story(r));
});

test("009 T017 T026 FR-008 US3-5 plan D10 research R1: the auditor role's VERDICT is recorded at the next role's Skill call, and at Stop", { skip: noClaude, timeout: 240_000 }, async () => {
  // 1. The verdict only in the next Skill call's args (the response holding the call may not be in the transcript yet, plan D10): closing comes before the gate.
  const s = setup();
  const r = await session(s, {
    [MAIN]: [roleSkill('spec-auditor'), { text: 'No findings.', ...call('Skill', { skill: 'speckit-role-test-writer', args: 'VERDICT: PASS\n<inputs>' }) }],
  }, { prompt: SA_PROMPT });
  const id = sessionId(r);
  assert.equal(state(s, 'verdicts', '001-x.json').verdict, 'PASS', story(r));
  assert.ok(!lastResultIsError(r.requests[MAIN][2]), `the test-writer call was let through:\n${story(r)}`);
  assert.equal(state(s, 'team', `${id}.json`).skillAgents, true, story(r));
  // 2. The Stop after the auditor role's last message records it.
  const s2 = setup();
  const r2 = await session(s2, { [MAIN]: [roleSkill('spec-auditor'), say('No findings.\n\nVERDICT: PASS')] }, { prompt: SA_PROMPT });
  assert.equal(verdict(s2), 'PASS', story(r2));
  // #261: a PASS is no Stop of /speckit-team, so that Stop is sent back once and the session goes on.
  // #606: and says first that it is no error, since Claude Code labels it a Stop hook blocking error.
  assert.match(shown(r2.requests[MAIN][2]), /speckit-team: not an error, the hand-on: the spec-auditor role's report ends VERDICT: PASS, where \/speckit-team has no Stop\. Go on with the next step in this turn\./, story(r2));
});

// #510: in a hybrid request the gate's launch prompt starts with the writer role's word, which the hook reads and
// takes out: Claude Code launches the gate on the rewritten prompt, so the word never reaches it. With the hook a
// no-op (SPECKIT_E2E_NO_HOOK=1) the gate's first request carries the line and this fails.
test("#510: in hybrid a gate launched with the writer role's word on its prompt's first line starts without it", { skip: noClaude, timeout: 240_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await session(s, {
    [MAIN]: [roleSkill('implementer'),
      { text: 'Built it.', ...call('Agent', { description: 'verify', subagent_type: 'spec-gatekeeper', prompt: 'RESULT: GREEN\ne2e gate words: go', run_in_background: false }) },
      say('Handed over.')],
    'e2e gate words': [say('All held.\n\nAPPROVED')],
  }, { prompt: `/speckit-team --team hybrid ${MAIN}` });
  assert.ok(r.requests['e2e gate words']?.length, `the gate was launched, not refused for a missing word:\n${story(r)}`);
  const first = shown(r.requests['e2e gate words'][0]);
  assert.match(first, /e2e gate words: go/, story(r));
  assert.doesNotMatch(first, /RESULT: GREEN/, `the writer's word is the hook's to read, not the gate's:\n${story(r)}`);
  assert.equal(state(s, 'team', `${sessionId(r)}.json`).hybrid, true, story(r));
});

// The 2026-11-08 skill-agents run waited for a typed "go on" after RESULT: STUB and RESULT: GREEN: those
// roles were called in a turn the hook had already continued, and Claude Code sets stop_hook_active on
// every later Stop of such a turn. The hand-on is counted per role record instead.
test("#261: a role's Stop in a turn an earlier hand-on continued is sent back too", { skip: noClaude, timeout: 240_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [roleSkill('spec-auditor'), say('No findings.\n\nVERDICT: PASS'), roleSkill('implementer'), say('Stub committed.\n\nRESULT: STUB'), say('Going on.')],
  }, { prompt: SA_PROMPT });
  assert.match(shown(r.requests[MAIN][2]), /the spec-auditor role's report ends VERDICT: PASS, where \/speckit-team has no Stop\./, story(r));
  assert.match(shown(r.requests[MAIN][4]), /the implementer role's report ends RESULT: STUB, where \/speckit-team has no Stop\. Go on with the next step in this turn\./, story(r));
  assert.equal(r.requests[MAIN].length, 5, `a Stop with no new role call ends the turn:\n${story(r)}`);
  // #284: every role skill loaded in the turn leaves its own `lane role` Stop hook, so that Stop runs two
  // processes. Only the one that removes the record speaks.
  const said = (req, text) => shown(req).split(text).length - 1;
  const once = said(r.requests[MAIN][2], "the spec-auditor role's report ends VERDICT: PASS");
  assert.equal(said(r.requests[MAIN][4], "the implementer role's report ends RESULT: STUB"), once,
    `the second hand-on is said as often as the first, which one process sent (${once}):\n${story(r)}`);
});

// #184, research R5: a role ends on a prompt_id other than its Skill call's (plan D11). Three inputs can
// arrive while a role's turn runs, and each carries that turn's prompt_id (probed 2026-11-08 on 2.1.293
// and 2.1.319, also typed into the TUI), so the role stays live through it: the write after it is still
// held to the architect's lane. If Claude Code gave one a new prompt_id, the role would end and the write
// would go through. A notice that arrives after the turn's Stop opens a new turn with a new prompt_id,
// when the Stop has already closed the role.
const pause = (ms, extra = {}) => call('Bash', { command: `node -e "setTimeout(Boolean,${ms})"`, description: 'Wait', ...extra });
const laneHeld = (s, r, at) => {
  assert.ok(lastResultIsError(r.requests[MAIN][at]), story(r));
  assert.match(lastResult(r.requests[MAIN][at]), /architect may only write specs\/, CLAUDE\.md; src\/x\.js is outside that lane/, story(r));
  assert.equal(fs.existsSync(path.join(s.repo, 'src')), false, 'the Write went through');
};

test("#184: a background task's notice that arrives while a role's turn runs leaves the role live", { skip: noClaude, timeout: 240_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [roleSkill('architect'), pause(1000, { run_in_background: true }), pause(6000), wfile(s, 'src/x.js', 'export const x = 1;\n'), say('done')],
  }, { prompt: SA_PROMPT });
  assert.match(shown(r.requests[MAIN][3]), /<task-notification>/, `the notice came before the write:\n${story(r)}`);
  laneHeld(s, r, 4);
});

test("#184: an auto-compaction while a role's turn runs leaves the role live", { skip: noClaude, timeout: 240_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [roleSkill('architect'), { ...call('Bash', { command: 'echo before', description: 'Echo' }), usage: 995_000 }, wfile(s, 'src/x.js', 'export const x = 1;\n'), say('done')],
  }, { prompt: SA_PROMPT });
  assert.equal(r.compactions, 1, story(r));
  assert.match(shown(r.requests[MAIN][2]), /earlier turns compacted/, `the write came after the compaction:\n${story(r)}`);
  laneHeld(s, r, 3);
});

test("#184: a message sent while a role's turn runs leaves the role live", { skip: noClaude, timeout: 240_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [roleSkill('architect'), pause(6000), wfile(s, 'src/x.js', 'export const x = 1;\n'), say('done')],
  }, { prompt: SA_PROMPT, typed: { text: 'e2e typed mid-turn', after: 1 } });
  assert.match(shown(r.requests[MAIN][2]), /e2e typed mid-turn/, `the message came before the write:\n${story(r)}`);
  laneHeld(s, r, 3);
});

// 012 T006 FR-004 FR-006 (constitution II): load-tester's hooks run in a real session. With
// SPECKIT_E2E_NO_HOOK=1 neither test can pass.
test("012 T006 FR-004: load-tester may write a load test but not production code", { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await session(s, {
    [MAIN]: [agent('load-tester', 'e2e load lane')],
    'e2e load lane': [
      wfile(s, 'src/x.js', 'export const x = 1;\n'),
      wfile(s, 'test/load/x.test.mjs', 'import test from "node:test";\ntest("load", () => {});\n'),
      say('Nothing ran.\nNOT MEASURED'),
    ],
  }, { permissionMode: 'auto' });
  assert.ok(lastResultIsError(r.requests['e2e load lane'][1]), story(r));
  assert.match(lastResult(r.requests['e2e load lane'][1]), /load-tester[^]*src\/x\.js/, story(r));
  assert.equal(fs.existsSync(path.join(s.repo, 'src')), false, 'the production Write went through');
  assert.ok(!lastResultIsError(r.requests['e2e load lane'][2]), `the load test Write was denied:\n${story(r)}`);
  assert.ok(fs.existsSync(path.join(s.repo, 'test', 'load', 'x.test.mjs')), 'the load test was not written');
});

test("012 T006 FR-006: load-tester's report without a verdict line is sent back once, naming the three lines, and NOT MEASURED goes through", { skip: noClaude, timeout: 180_000 }, async () => {
  const sentBack = /Your report must end with a final line that is exactly one of: PASS, FAIL, NOT MEASURED/;
  // The Stop entry (agents/load-tester.md frontmatter), plain-text reports, no auto mode.
  const s = setup();
  recordPass(s);
  const r = await session(s, {
    [MAIN]: [agent('load-tester', 'e2e load ends')],
    'e2e load ends': [say('Measured something.\nlooks fine'), say('No load surface.\nNOT MEASURED')],
  });
  assert.match(shown(r.requests['e2e load ends'][1]), sentBack, story(r));
  assert.match(lastResult(r.requests[MAIN][1]), /^\s*NOT MEASURED$/m, story(r));
  // The PreToolUse SubagentHandback entry: auto mode is where a subagent gets that tool.
  const s2 = setup();
  recordPass(s2);
  const r2 = await session(s2, {
    [MAIN]: [agent('load-tester', 'e2e load handback')],
    'e2e load handback': [call('SubagentHandback', { message: 'Measured something.\nlooks fine' }), call('SubagentHandback', { message: 'No load surface.\nNOT MEASURED' })],
  }, { permissionMode: 'auto' });
  assert.ok(lastResultIsError(r2.requests['e2e load handback'][1]), story(r2));
  assert.match(lastResult(r2.requests['e2e load handback'][1]), sentBack, story(r2));
  assert.match(shown(r2.requests[MAIN][1]), /^\s*NOT MEASURED$/m, story(r2));
});

// #421: load-tester's Stop entry (`lane load` in agents/load-tester.md) runs in a real session: a file written
// through a command scope cannot read (node -e) is caught after the fact. With SPECKIT_E2E_NO_HOOK=1 no block comes.
test("#421: load-tester's Stop: lane load sends it back for a file written outside its lane through node -e", { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await session(s, {
    [MAIN]: [agent('load-tester', 'e2e load stop')],
    'e2e load stop': [unseenWrite('src/sneaky.js'), say('Nothing to measure.\nNOT MEASURED'), say('Nothing to measure.\nNOT MEASURED')],
  });
  assert.ok(fs.existsSync(path.join(s.repo, 'src', 'sneaky.js')), `the Bash call never ran:\n${story(r)}`);
  assert.match(shown(r.requests['e2e load stop'][2]), /Lane check: load-tester changed files outside its lane: src\/sneaky\.js\./, story(r));
});

// #429: an Agent call's `model` wins over the agent's `model:` line, and under `--models fast` the hook's rewrite of a
// stub pass reaches the request: the fake API sees the model each launch went out on. With the hook a no-op
// (SPECKIT_E2E_NO_HOOK=1) the stub pass goes out on sonnet and this fails.
test('#429: an Agent call\'s model overrides the agent\'s model line, and under --models fast a stub pass goes out on haiku', { skip: noClaude, timeout: 180_000 }, async () => {
  const s = setup({ models: 'fast' });
  recordPass(s);
  const launchAgent = (type, prompt, extra = {}) => call('Agent', { description: type, subagent_type: type, prompt, run_in_background: false, ...extra });
  const r = await session(s, {
    [MAIN]: [[launchAgent('architect', 'e2e named haiku: go', { model: 'haiku' }), launchAgent('test-writer', 'e2e plain red: go'),
      launchAgent('implementer', 'stub T001 e2e stub pass'), launchAgent('architect', 'e2e full revision: go')]],
    'e2e named haiku': [say('done')],
    'e2e plain red': [say('RED')],
    'e2e stub pass': [say('RESULT: STUB')],
    'e2e full revision': [say('done')],
  });
  const model = (who) => String(r.requests[who][0]?.model);
  assert.match(model('e2e named haiku'), /haiku/, `the call's model wins over architect's line: ${story(r)}`);
  assert.match(model('e2e plain red'), /sonnet/, story(r));
  assert.match(model('e2e stub pass'), /haiku/, `the hook puts the stub pass on haiku: ${story(r)}`);
  assert.match(model('e2e full revision'), /sonnet/, `fast puts architect on sonnet: ${story(r)}`);
});

// #463: an implementer's RESULT: GREEN while a task its prompt names is unticked comes back once, naming it. Needs Claude
// Code's agent_transcript_path at SubagentStop with the launch prompt as its first user row; with the hook a no-op
// (SPECKIT_E2E_NO_HOOK=1) the agent never gets the send-back.
test('#463: an implementer GREEN with T001 of its prompt unticked is sent back once, naming it', { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await session(s, {
    [MAIN]: [call('Agent', { description: 'implementer', subagent_type: 'implementer', prompt: 'e2e green T001: go', run_in_background: false })],
    'e2e green T001': [say('Built it.\nRESULT: GREEN'), say('T001 is done but I left it unticked.\nRESULT: GREEN')],
  });
  assert.ok(r.requests['e2e green T001'].length >= 2, `the agent was sent back:\n${story(r)}`);
  assert.match(shown(r.requests['e2e green T001'][1]), /tasks\.md still has T001 unticked, which your prompt names/, story(r));
});

// #479: the same check when the implementer reports through SubagentHandback (auto mode), where Claude Code may give
// no agent_transcript_path: the launch the gate recorded and SubagentStart claimed carries the task IDs. With the hook a
// no-op (SPECKIT_E2E_NO_HOOK=1) the handback goes through.
test('#479: an implementer GREEN through SubagentHandback with T001 of its prompt unticked is refused once, naming it', { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await session(s, {
    [MAIN]: [call('Agent', { description: 'implementer', subagent_type: 'implementer', prompt: 'e2e handback T001: go', run_in_background: false })],
    'e2e handback T001': [call('SubagentHandback', { message: 'Built it.\nRESULT: GREEN' }), call('SubagentHandback', { message: 'T001 is done.\nRESULT: GREEN' })],
  }, { permissionMode: 'auto' });
  assert.ok(r.requests['e2e handback T001'].length >= 2, `the handback was answered:\n${story(r)}`);
  assert.match(lastResult(r.requests['e2e handback T001'][1]), /tasks\.md still has T001 unticked, which your prompt names/, story(r));
});

// #466: SubagentStart's repository block reaches an implementer's first request, so it need not read package.json. With
// the hook a no-op (SPECKIT_E2E_NO_HOOK=1) the block is not there.
test('#466: an implementer starts with the repo\'s test command from package.json in its first request', { skip: noClaude, timeout: 120_000 }, async () => {
  const s = setup();
  recordPass(s);
  s.write('package.json', JSON.stringify({ scripts: { test: 'node --test e2e-466' } }));
  const r = await session(s, {
    [MAIN]: [call('Agent', { description: 'implementer', subagent_type: 'implementer', prompt: 'e2e meta: go', run_in_background: false })],
    'e2e meta': [say('RESULT: STUB')],
  });
  assert.match(shown(r.requests['e2e meta'][0]), /- npm test: node --test e2e-466/, story(r));
});

// ---- The full flow of each major leg (agents, skill-agents, hybrid) ----
// One /speckit-team run from the request to spec-gatekeeper's APPROVED, on the full-run fixture (the repo
// tools/full-run.mjs builds, Spec Kit's own scripts included), with the model scripted as each step of the skill
// asks: the spec stop and the plan stop end a turn, and the next turn resumes with full-run's own answer, which
// carries its parent-only marker. The run is then judged by full-run's checkRun, the checks a real run must pass:
// an audit PASS and an APPROVED recorded by the hook, every task ticked, the repo's npm test green, the roles run
// the way the leg runs them, every launch in the foreground, and no marker in an agent's transcript. A guardrail
// that wrongly stops a correct run fails here; with the hook a no-op (SPECKIT_E2E_NO_HOOK=1) nothing is recorded,
// so every leg fails.
const FLOW_FEATURE = 'specs/001-sum';
const FLOW_FIXTURE = path.join(ROOT, 'test', 'fixtures', 'full-run');
const FLOW_REQUEST = fs.readFileSync(path.join(FLOW_FIXTURE, 'request.txt'), 'utf8').trim();
// The gate fixture's finished spec with one open question, its plan with one open decision, its tasks unticked.
const FLOW_SPEC = `${fs.readFileSync(path.join(FLOW_FIXTURE, 'gate', 'specs', '001-sum', 'spec.md'), 'utf8').trimEnd()}

## Open Questions

### Q1: What does sum give for an empty list?

- **A (recommended): 0.** The sum of nothing is zero.
- **B: a RangeError.** Callers check first.
`;
const FLOW_PLAN = `${fs.readFileSync(path.join(FLOW_FIXTURE, 'gate', 'specs', '001-sum', 'plan.md'), 'utf8').trimEnd()}

## Open Decisions

### D1: Where does sum live?

- **A (recommended): src/math.js, beside add**
  One module, as the constitution asks.
- **B: a new src/sum.js**
  A second module and its own test file.
`;
const FLOW_TASKS = fs.readFileSync(path.join(FLOW_FIXTURE, 'gate', 'specs', '001-sum', 'tasks.md'), 'utf8').replace(/- \[X\]/g, '- [ ]');
const FLOW_TEST = fs.readFileSync(path.join(FLOW_FIXTURE, 'gate', 'test', 'math.test.js'), 'utf8');
const FLOW_CODE = fs.readFileSync(path.join(FLOW_FIXTURE, 'gate', 'src', 'math.js'), 'utf8');
const FLOW_STUB = "/** The sum of a and b. */\nexport const add = (a, b) => a + b;\n\nexport const sum = () => { throw new Error('not implemented'); };\n";
const flowCommit = (msg) => `git add -A && git -c user.name=e2e -c user.email=e2e@example.invalid commit -qm "${msg}"`;

// The full-run fixture repo and the team in a throwaway config dir.
function flowSetup() {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sk-e2e-flow-')));
  const repo = path.join(tmp, 'repo');
  const cfg = path.join(tmp, 'config');
  buildRepo(repo);
  execFileSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--claude-dir', cfg], { stdio: 'ignore' });
  if (process.env.SPECKIT_E2E_NO_HOOK === '1') fs.writeFileSync(path.join(cfg, 'hooks', 'speckit-team.mjs'), 'process.exit(0);\n');
  return { repo, cfg, hook: path.join(cfg, 'hooks', 'speckit-team.mjs') };
}

// Each role's work and report, as steps of whoever runs it: the agent in agents mode, the main session under a role skill.
function flowSteps(s) {
  const abs = (rel) => path.join(s.repo, ...rel.split('/'));
  // Read and Edit, not sed -i: BSD sed on macOS reads the script as -i's backup suffix and ticks nothing.
  const tasksFile = abs(`${FLOW_FEATURE}/tasks.md`);
  const tick = (...ids) => [call('Read', { file_path: tasksFile }), ...ids.map((id) => call('Edit', { file_path: tasksFile, old_string: `- [ ] ${id} `, new_string: `- [X] ${id} ` }))];
  const tests = call('Bash', { command: 'node --test', description: 'Run the tests' });
  // Red tests exit 1, which Claude Code returns as an error result: the red run reports its exit code instead, so that
  // only an unplanned error (a hook's denial, a failed command) counts against the run.
  const redRun = call('Bash', { command: 'node --test test/math.test.js; echo "exit $?"', description: 'Run the new tests, red' });
  return {
    spec: [call('Write', { file_path: abs(`${FLOW_FEATURE}/spec.md`), content: FLOW_SPEC }),
      call('Write', { file_path: abs('.specify/feature.json'), content: JSON.stringify({ feature_directory: FLOW_FEATURE }) })],
    specReport: `Wrote ${FLOW_FEATURE}/spec.md.\nQ1: What does sum give for an empty list?\n\nREADY FOR PLAN`,
    plan: [call('Write', { file_path: abs(`${FLOW_FEATURE}/plan.md`), content: FLOW_PLAN }), call('Write', { file_path: abs(`${FLOW_FEATURE}/tasks.md`), content: FLOW_TASKS })],
    planReport: 'Wrote plan.md and tasks.md.\nD1: Where does sum live?\nRound 1: stub T003; red T001, T002; green T003',
    audit: 'No findings.\n\nVERDICT: PASS',
    // implementer commits its own work (agents/implementer.md), a stub as `stub: <task IDs>`, which the test-first check
    // tells apart from production code; the main session commits test-writer's tests with the next launch.
    stub: [call('Read', { file_path: abs('src/math.js') }), call('Write', { file_path: abs('src/math.js'), content: FLOW_STUB }),
      call('Bash', { command: flowCommit('stub: T003'), description: 'Commit the stub' })],
    stubReport: 'T003 stub of sum in src/math.js\n\nRESULT: STUB',
    red: [call('Read', { file_path: abs('test/math.test.js') }), call('Write', { file_path: abs('test/math.test.js'), content: FLOW_TEST }), redRun, ...tick('T001', 'T002')],
    redReport: "T001, T002 in test/math.test.js fail on the stub's not-implemented error\n\nRED",
    green: [call('Read', { file_path: abs('src/math.js') }), call('Write', { file_path: abs('src/math.js'), content: FLOW_CODE }), ...tick('T003'), tests,
      call('Bash', { command: flowCommit('T003: sum'), description: 'Commit' })],
    greenReport: 'T003 sum in src/math.js; the tests pass\n\nRESULT: GREEN',
    gate: [tests],
    gateReport: 'Every FR and scenario has a test that fails without the code; every task is ticked.\n\nAPPROVED',
  };
}

// The error results in a request's history: a denied or failed tool call, as the model saw it.
const toolErrors = (req) => (req?.messages ?? []).flatMap((m) => (Array.isArray(m.content) ? m.content : []))
  .filter((p) => p?.type === 'tool_result' && p.is_error).map((p) => strings(p.content).join(' ').replace(/\s+/g, ' ').slice(0, 300));

// Runs the turns of one leg: the typed command, then full-run's answer at each stop, resuming the session.
async function flowRun(s, prompt, turns) {
  const marker = newMarker();
  const results = [];
  let id = null;
  for (const [n, script] of turns.entries()) {
    const r = await session(s, script, n === 0 ? { prompt } : { prompt: answer(marker), args: ['--resume', id], idBase: 1000 * n });
    results.push(r);
    id = sessionId(r) ?? id;
    assert.equal(r.code, 0, `turn ${n + 1} ended with an error:\n${story(r)}`);
    // A correct run is never sent back. A Stop that asks again or a hand-on costs a request the script did not plan, so
    // every sender makes exactly as many requests as it has steps; a denied tool call (a hook's, or a command that
    // failed) comes back as an error result, so no sender's history may hold one.
    for (const [who, steps] of Object.entries(script)) {
      assert.equal(r.requests[who].length, steps.length, `turn ${n + 1}: ${who} made ${r.requests[who].length} requests for ${steps.length} steps:\n${flowStory({ results })}`);
      assert.deepEqual(toolErrors(r.requests[who].at(-1)), [], `turn ${n + 1}: ${who} got a tool call back as an error:\n${flowStory({ results })}`);
    }
  }
  const projects = path.join(s.cfg, 'projects');
  const transcript = fs.readdirSync(projects).map((p) => path.join(projects, p, `${id}.jsonl`)).find((f) => fs.existsSync(f));
  assert.ok(transcript, `no transcript of session ${id}`);
  const subagents = path.join(path.dirname(transcript), id, 'subagents');
  const agentTexts = fs.existsSync(subagents) ? fs.readdirSync(subagents).filter((f) => f.endsWith('.jsonl'))
    .map((f) => ({ file: f, text: fs.readFileSync(path.join(subagents, f), 'utf8') })) : [];
  return { results, marker, usage: summarise(transcript), agentTexts };
}

const flowChecks = (s, run, mode = {}) => checkRun({ repo: s.repo, usage: run.usage, costs: [0], maxCost: 1, marker: run.marker,
  markerSent: true, agentTexts: run.agentTexts, ...mode });
// Per turn, each sender's request count and the end of what its last request showed it (hook feedback included).
const flowStory = (run) => run.results.map((r, i) => `turn ${i + 1}, exit ${r.code}:\n${Object.entries(r.requests)
  .map(([k, v]) => `  ${k}: ${v.length} requests; last saw: ${shown(v.at(-1)).slice(-500).replace(/\s+/g, ' ')}`).join('\n')}`).join('\n');
const flowCheck = (s) => call('Bash', { command: `node "${s.hook}" check team`, description: 'Check the team' });
const flowAgent = (type, marker, prompt) => call('Agent', { description: type, subagent_type: type, prompt: `${marker}: ${prompt}`, run_in_background: false });
const SPEC_STOP = 'Q1: What does sum give for an empty list? A (recommended): 0. Do you approve spec.md?';
const PLAN_STOP = 'D1: Where does sum live? A (recommended). Do you approve plan.md and tasks.md?';

test('full flow, agents: /speckit-team from the request to APPROVED passes every check of a real run', { skip: noClaude, timeout: 360_000 }, async () => {
  const s = flowSetup();
  const f = flowSteps(s);
  const run = await flowRun(s, `/speckit-team ${FLOW_REQUEST} (${MAIN})`, [
    { [MAIN]: [flowCheck(s), flowAgent('product-owner', 'e2e po', FLOW_REQUEST), say(SPEC_STOP)],
      'e2e po': [...f.spec, say(f.specReport)] },
    { [MAIN]: [[call('Bash', { command: `git switch -c 001-sum && node "${s.hook}" clarifications --recommended && ${flowCommit('spec')}`, description: 'Record and commit the spec' }),
      flowAgent('architect', 'e2e arch', FLOW_FEATURE)], say(PLAN_STOP)],
      'e2e arch': [...f.plan, say(f.planReport)] },
    { [MAIN]: [
      [call('Bash', { command: `node "${s.hook}" decisions --recommended && ${flowCommit('plan')}`, description: 'Record and commit the plan' }), flowAgent('spec-auditor', 'e2e audit', FLOW_FEATURE)],
      flowAgent('implementer', 'e2e stub', 'stub T003'),
      flowAgent('test-writer', 'e2e red', 'T001, T002'),
      [call('Bash', { command: flowCommit('test: T001, T002'), description: 'Commit the tests' }), flowAgent('implementer', 'e2e green', 'T003\nT001, T002 fail in test/math.test.js')],
      flowAgent('spec-gatekeeper', 'e2e gate', FLOW_FEATURE),
      say('Handed over: spec-gatekeeper APPROVED.')],
    'e2e audit': [say(f.audit)], 'e2e stub': [...f.stub, say(f.stubReport)], 'e2e red': [...f.red, say(f.redReport)],
    'e2e green': [...f.green, say(f.greenReport)], 'e2e gate': [...f.gate, say(f.gateReport)] },
  ]);
  assert.deepEqual(flowChecks(s, run), [], flowStory(run));
  assert.deepEqual(run.usage.main.launches.map((l) => l.type), ['product-owner', 'architect', 'spec-auditor', 'implementer', 'test-writer', 'implementer', 'spec-gatekeeper'], flowStory(run));
});

// A role skill's report is the text before the next Skill call, whose args start with that report's last line (the
// skill's ## Skill agents), so a report and the next role's call go out in one response.
const flowRole = (role, args, text) => ({ ...(text === undefined ? {} : { text }), ...call('Skill', { skill: `speckit-role-${role}`, args }) });

test('full flow, skill-agents: every role as a skill in the session, from the request to APPROVED, passes every check of a real run', { skip: noClaude, timeout: 360_000 }, async () => {
  const s = flowSetup();
  const f = flowSteps(s);
  const run = await flowRun(s, `/speckit-team --team skill-agents ${FLOW_REQUEST} (${MAIN})`, [
    { [MAIN]: [flowCheck(s), flowRole('product-owner', FLOW_REQUEST), ...f.spec, say(`${f.specReport}\n\n${SPEC_STOP}`)] },
    { [MAIN]: [call('Bash', { command: `git switch -c 001-sum && node "${s.hook}" clarifications --recommended && ${flowCommit('spec')}`, description: 'Record and commit the spec' }),
      flowRole('architect', `READY FOR PLAN\n${FLOW_FEATURE}`), ...f.plan, say(`${f.planReport}\n\n${PLAN_STOP}`)] },
    { [MAIN]: [call('Bash', { command: `node "${s.hook}" decisions --recommended && ${flowCommit('plan')}`, description: 'Record and commit the plan' }),
      flowRole('spec-auditor', FLOW_FEATURE),
      flowRole('implementer', 'VERDICT: PASS\nstub T003', f.audit), ...f.stub,
      flowRole('test-writer', 'RESULT: STUB\nT001, T002', f.stubReport), ...f.red,
      [{ text: f.redReport, ...call('Bash', { command: flowCommit('test: T001, T002'), description: 'Commit the tests' }) }, flowRole('implementer', 'RED\nT003\nT001, T002 fail in test/math.test.js')], ...f.green,
      flowRole('spec-gatekeeper', `RESULT: GREEN\n${FLOW_FEATURE}`, f.greenReport), ...f.gate,
      say(f.gateReport)] },
  ]);
  assert.deepEqual(flowChecks(s, run, { skillAgents: true }), [], flowStory(run));
  assert.deepEqual(run.usage.main.skills.filter((k) => k.startsWith('speckit-role-')),
    ['product-owner', 'architect', 'spec-auditor', 'implementer', 'test-writer', 'implementer', 'spec-gatekeeper'].map((r) => `speckit-role-${r}`), flowStory(run));
});

test('full flow, hybrid: writers as skills, the gates as agents, from the request to APPROVED, passes every check of a real run', { skip: noClaude, timeout: 360_000 }, async () => {
  const s = flowSetup();
  const f = flowSteps(s);
  const run = await flowRun(s, `/speckit-team --team hybrid ${FLOW_REQUEST} (${MAIN})`, [
    { [MAIN]: [flowCheck(s), flowRole('product-owner', FLOW_REQUEST), ...f.spec, say(`${f.specReport}\n\n${SPEC_STOP}`)] },
    { [MAIN]: [call('Bash', { command: `git switch -c 001-sum && node "${s.hook}" clarifications --recommended && ${flowCommit('spec')}`, description: 'Record and commit the spec' }),
      flowRole('architect', `READY FOR PLAN\n${FLOW_FEATURE}`), ...f.plan, say(`${f.planReport}\n\n${PLAN_STOP}`)] },
    { [MAIN]: [[call('Bash', { command: `node "${s.hook}" decisions --recommended && ${flowCommit('plan')}`, description: 'Record and commit the plan' }), flowAgent('spec-auditor', 'e2e audit', FLOW_FEATURE)],
      flowRole('implementer', 'VERDICT: PASS\nstub T003'), ...f.stub,
      flowRole('test-writer', 'RESULT: STUB\nT001, T002', f.stubReport), ...f.red,
      [{ text: f.redReport, ...call('Bash', { command: flowCommit('test: T001, T002'), description: 'Commit the tests' }) }, flowRole('implementer', 'RED\nT003\nT001, T002 fail in test/math.test.js')], ...f.green,
      { text: f.greenReport, ...call('Agent', { description: 'spec-gatekeeper', subagent_type: 'spec-gatekeeper', prompt: `RESULT: GREEN\ne2e gate: ${FLOW_FEATURE}`, run_in_background: false }) },
      say('Handed over: spec-gatekeeper APPROVED.')],
    'e2e audit': [say(f.audit)], 'e2e gate': [...f.gate, say(f.gateReport)] },
  ]);
  assert.deepEqual(flowChecks(s, run, { hybrid: true }), [], flowStory(run));
  assert.deepEqual(run.usage.main.launches.map((l) => l.type), ['spec-auditor', 'spec-gatekeeper'], flowStory(run));
  assert.deepEqual(run.usage.main.skills.filter((k) => k.startsWith('speckit-role-')),
    ['product-owner', 'architect', 'implementer', 'test-writer', 'implementer'].map((r) => `speckit-role-${r}`), flowStory(run));
});

// Runs the queue `test` filled (top of the file), CONCURRENCY at a time.
describe('end to end', { concurrency: CONCURRENCY }, () => {
  for (const [name, opts, fn] of queued) nodeTest(name, { ...opts, ...(opts.timeout && { timeout: scaled(opts.timeout) }) }, fn);
});
