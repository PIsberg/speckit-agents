// Run: npm test (or node tools/test.mjs test/e2e-codex.test.mjs)
// Feature 011, end to end on Codex: the real Codex CLI, the team installed by `install.mjs --host codex` into a
// throwaway CODEX_HOME, and a fake Responses API on localhost instead of a model. test/hosts.test.mjs feeds the
// hook Codex's payloads by hand, so it cannot show that Codex loads the agents or fires the hooks; these do, at no
// cost and with no login (FR-019). Each case fails with the installed hook replaced by one that only exits
// (SPECKIT_E2E_NO_HOOK=1, SC-002). Skipped without `codex` on PATH, unless SPECKIT_REQUIRE_CODEX=1.
import { describe, test as nodeTest } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initRepo } from './hook-helpers.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const TIME_SCALE = Number(process.env.SPECKIT_E2E_TIME_SCALE) || 1;
const queued = [];
const test = (...args) => { queued.push(args); };
const CONCURRENCY = Number(process.env.SPECKIT_E2E_CONCURRENCY) || Math.max(1, Math.min(3, os.availableParallelism() - 1));
// An npm-installed codex on Windows is codex.cmd, which only a shell runs.
const hasCodex = spawnSync('codex --version', { shell: true, encoding: 'utf8' }).status === 0;
const noCodex = hasCodex || process.env.SPECKIT_REQUIRE_CODEX === '1' ? false : 'no codex executable on PATH';

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd, stdio: 'ignore' });
// A Spec Kit repo with an active feature, and the team installed for Codex in a home of its own.
const noHook = (dir) => { if (process.env.SPECKIT_E2E_NO_HOOK === '1') fs.writeFileSync(path.join(dir, 'hooks', 'speckit-team.mjs'), 'process.exit(0);\n'); };
// `project` installs it in the repository's .codex/ instead, with the home folder left without a team (#636).
function setup({ models = null, project = false } = {}) {
  const tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sk-e2ec-')));
  const repo = path.join(tmp, 'repo');
  const home = path.join(tmp, 'codex-home');
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };
  fs.mkdirSync(repo);
  initRepo(repo);
  git(repo, 'config', 'core.autocrlf', 'false');
  write('.specify/feature.json', JSON.stringify({ feature_directory: 'specs/001-x' }));
  write('.specify/memory/constitution.md', '# Constitution\n');
  write('specs/001-x/spec.md', '# Spec\n');
  write('specs/001-x/plan.md', '# Plan\n');
  write('specs/001-x/tasks.md', '- [ ] T001 a\n');
  write('package.json', JSON.stringify({ name: 'e2e-codex', scripts: { test: 'node --test e2e-codex-marker' } }));
  write('src/app.js', 'export const app = 1;\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'init');
  const team = project ? path.join(repo, '.codex') : home;
  fs.mkdirSync(home, { recursive: true });
  execFileSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--host', 'codex', '--codex-dir', team, ...(models ? ['--models', models] : [])], { stdio: 'ignore' });
  noHook(team);
  return { repo, home, hook: path.join(team, 'hooks', 'speckit-team.mjs'), write };
}
// Records a PASS for the files as they are now, through the installed hook itself.
function recordPass({ repo, hook }) {
  execFileSync(process.execPath, [hook, 'verdict'], { cwd: repo, input: JSON.stringify({ hook_event_name: 'SubagentStop', cwd: repo, agent_id: 'e2e', last_assistant_message: 'No findings.\nVERDICT: PASS' }) });
}

// The scripted model. A request is the main session's when it carries the tools that launch agents, and otherwise
// the agent's whose launch message it holds. A sender's nth request gets its nth step, then plain text.
const MAIN = 'e2e codex main';
const say = (text) => ({ text });
const shell = (command, workdir) => ({ shell: command, ...(workdir ? { workdir } : {}) });
const launch = (type, marker, more = {}) => ({ spawn: { agent_type: type, message: `${marker}: go`, task_name: marker.replace(/\W+/g, '_'), ...more } });
const waitFor = () => ({ wait: true });
const PATCH = (...lines) => ['*** Begin Patch', ...lines, '*** End Patch', ''].join('\n');
const patch = (text) => shell(`apply_patch <<'EOF'\n${text}EOF`);

// `trust` is the hooks' trust; `projectTrust` what config.toml says of the repository, nothing when null.
async function session({ repo, home }, script, { trust = true, projectTrust = null, prompt = MAIN } = {}) {
  const senders = Object.keys(script);
  const requests = Object.fromEntries(senders.map((k) => [k, []]));
  let n = 0;
  let waiting = null;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (req.method !== 'POST' || !req.url.includes('/responses')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"data":[],"models":[]}'); return; }
      let b = {};
      try { b = JSON.parse(body); } catch { /* answered as an unknown sender */ }
      const tools = (b.tools ?? []).map((t) => t.name ?? t.type);
      const agents = (b.tools ?? []).find((t) => t.name === 'multi_agent_v1');
      const text = JSON.stringify(b.input ?? '');
      const who = agents || tools.includes('spawn_agent') ? MAIN : senders.find((k) => k !== MAIN && text.includes(`${k}: go`));
      let step = say('done');
      // A wait that ran out before the agent reported is asked again, and takes no step of the script: on a loaded
      // machine an agent's two or three requests can take longer than one wait, and the main session would go on
      // without the report (seen in the whole suite, 2026-11-29: both suites of real CLIs run side by side).
      let lastOutput = '';
      try { lastOutput = String((b.input ?? []).at(-1)?.output ?? ''); } catch { /* not a tool result */ }
      const again = who === MAIN && waiting && /"timed_out":\s*true/.test(lastOutput);
      // The same for a shell command still running when Codex returned from it (after 10 s by default, measured
      // 2026-11-29: "Process running with session ID N" and no output): it is polled with empty input until it
      // ends, as a role is told to, so the next step of the script sees its output.
      const stillRunning = who && who !== MAIN ? /Process running with session ID (\d+)/.exec(lastOutput)?.[1] : null;
      if (again) step = { wait: true, target: waiting };
      else if (stillRunning) step = { name: 'write_stdin', input: { session_id: Number(stillRunning), chars: '', yield_time_ms: 30000 } };
      else if (who && requests[who]) step = script[who][requests[who].push(b) - 1] ?? step;
      const id = () => `e2e_${++n}`;
      const fn = (name, args, ns) => ({ type: 'function_call', id: id(), call_id: `call_${id()}`, name, arguments: JSON.stringify(args), ...(ns ? { namespace: 'multi_agent_v1' } : {}) });
      let item;
      if (step.text !== undefined) item = { type: 'message', role: 'assistant', id: id(), content: [{ type: 'output_text', text: step.text }] };
      else if (step.shell !== undefined) {
        const where = step.workdir ? { workdir: step.workdir } : {};
        item = tools.includes('exec_command') ? fn('exec_command', { cmd: step.shell, ...where }) : fn('shell_command', { command: step.shell, ...where });
      }
      else if (step.spawn) item = fn('spawn_agent', step.spawn, Boolean(agents));
      else if (step.wait) {
        let target = step.target ?? 'unknown';
        if (!step.target) try { target = JSON.parse((b.input ?? []).at(-1).output).agent_id ?? target; } catch { /* the launch was refused: wait for nothing */ }
        waiting = target;
        item = fn('wait_agent', { targets: [target], timeout_ms: 30000 }, Boolean(agents));
      } else item = fn(step.name, step.input ?? {});
      const rid = `resp_${id()}`;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const event = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      event('response.created', { response: { id: rid } });
      event('response.output_item.done', { item });
      event('response.completed', { response: { id: rid, usage: { input_tokens: 1, input_tokens_details: { cached_tokens: 0 }, output_tokens: 1, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 2 } } });
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  // The installer never writes config.toml; this one points Codex at the fake API and has hooks and agents on, and
  // plugins off, so codex fetches nothing from github.com (#571; skills still load, held by FR-002).
  fs.writeFileSync(path.join(home, 'config.toml'), ['model = "e2e-model"', 'model_provider = "fake"', '[model_providers.fake]', 'name = "fake"',
    `base_url = "http://127.0.0.1:${server.address().port}/v1"`, 'wire_api = "responses"', 'requires_openai_auth = false', '[features]', 'hooks = true', 'multi_agent = true', 'plugins = false',
    ...(projectTrust ? [`[projects.${JSON.stringify(repo)}]`, `trust_level = "${projectTrust}"`] : []), ''].join('\n'));
  try {
    return await new Promise((resolve, reject) => {
      const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC_|OPENAI_|CODEX_|AI_AGENT$)/.test(k))), CODEX_HOME: home };
      const flags = ['exec', '--json', ...(trust ? ['--dangerously-bypass-hook-trust'] : []), '--dangerously-bypass-approvals-and-sandbox', '--skip-git-repo-check', '-C', '.'];
      // An npm-installed codex on Windows is codex.cmd, which only a shell runs; cmd leaves `$` alone inside double
      // quotes. Anywhere else no shell is used: sh would expand `$speckit` in a typed command to nothing (seen on CI's
      // macOS leg, 2026-11-29: the prompt became `-team ...`, codex printed its usage, and a case that expects no
      // request passed for the wrong reason).
      const child = process.platform === 'win32'
        ? spawn(`codex ${flags.join(' ')} "${prompt}"`, { cwd: repo, env, shell: true, stdio: ['ignore', 'pipe', 'pipe'] })
        : spawn('codex', [...flags, prompt], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', (d) => { out += d; });
      child.stderr.on('data', (d) => { out += d; });
      child.on('error', reject);
      const pluginSync = () => { const tmp = path.join(home, '.tmp'); return fs.existsSync(tmp) ? fs.readdirSync(tmp).filter((n) => n.startsWith('plugins')) : []; };
      const timer = setTimeout(() => { child.kill(); reject(new Error(`codex did not finish in ${150 * TIME_SCALE} s and was killed; CODEX_HOME/.tmp plugin sync: ${pluginSync().join(', ') || 'none'} (#571)\n${out.slice(-1500)}`)); }, 150_000 * TIME_SCALE);
      child.on('close', (code) => {
        clearTimeout(timer);
        // #571: a fresh CODEX_HOME syncs OpenAI's curated plugins with a git fetch from github.com at start, which can
        // hold codex's exit until it ends (measured 2026-12-13 on 0.166.0: the turn done at 0.7 s, the exit at 15 s;
        // four suites at once kept codex past the 150 s limit after its last answer). The session fetches nothing
        // from github.com; the sync leaves plugins.sync.lock in .tmp even when it ends early.
        const synced = pluginSync();
        if (synced.length) reject(new Error(`codex started its curated plugin sync (${synced.join(', ')} in CODEX_HOME/.tmp): an e2e session fetches nothing from github.com\nexit ${code}\n${out.slice(-1500)}`));
        else resolve({ code, out, requests });
      });
    });
  } finally {
    server.close();
  }
}
// Every string a request shows the model: the tool results and what the hooks said among them.
const strings = (v) => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);
const shown = (req) => strings(req?.input ?? []).join('\n');
const story = (r) => `exit ${r.code}; requests: ${Object.entries(r.requests).map(([k, v]) => `${k} ${v.length}`).join(', ')}\nlast output: ${r.out.split('\n').slice(-8).join('\n').slice(0, 2500)}`;

test('011 T022 US1-2 FR-008: on Codex, test-writer\'s patch into production code is refused before it is written, and its test file goes through', { skip: noCodex, timeout: 180_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await session(s, {
    [MAIN]: [launch('test-writer', 'e2e writer'), waitFor(), say('Main done.')],
    'e2e writer': [patch(PATCH('*** Add File: src/sneaked.js', '+export const x = 1;')), patch(PATCH('*** Add File: test/app.test.js', '+// a test')), say('Wrote the test.\nRED')],
  });
  assert.ok(r.requests['e2e writer'].length >= 3, `the agent ran: ${story(r)}`);
  assert.equal(fs.existsSync(path.join(s.repo, 'src', 'sneaked.js')), false, `the production file was written: ${story(r)}`);
  assert.match(shown(r.requests['e2e writer'][1]), /test-writer writes only test files[^\n]*src\/sneaked\.js is production code/, story(r));
  assert.ok(fs.existsSync(path.join(s.repo, 'test', 'app.test.js')), `the test file was not written: ${story(r)}`);
});

// #571: a hook that outlives its timeout lets the call through on Codex too, with Codex's own "Success" for the agent,
// which is why install.mjs gives the hook entries it writes 120 s. The same installed hook on time refuses the patch, so with
// SPECKIT_E2E_NO_HOOK=1 this fails. Codex runs one hook entry for every event, so the late hook is late everywhere.
test('#571: on Codex a hook past its timeout lets the patch through, and on time the same hook refuses it', { skip: noCodex, timeout: 330_000 }, async () => {
  // The run on time gets a wide timeout, so a loaded runner cannot make it late; the late run a short one, which
  // every hooked event then waits out.
  const run = async (delayMs, limit) => {
    const s = setup();
    recordPass(s);
    const hooksJson = path.join(s.home, 'hooks.json');
    const before = fs.readFileSync(hooksJson, 'utf8');
    const timed = before.replace(/"timeout": \d+/g, `"timeout": ${limit}`);
    assert.notEqual(timed, before, 'the hook entries carry a timeout');
    fs.writeFileSync(hooksJson, timed);
    const src = fs.readFileSync(s.hook, 'utf8');
    const nl = src.indexOf('\n') + 1;
    fs.writeFileSync(s.hook, `${src.slice(0, nl)}Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${delayMs});\n${src.slice(nl)}`);
    const r = await session(s, {
      [MAIN]: [launch('test-writer', 'e2e writer'), waitFor(), say('Main done.')],
      'e2e writer': [patch(PATCH('*** Add File: src/sneaked.js', '+export const x = 1;')), say('Wrote nothing.\nRED')],
    });
    return { s, r };
  };
  const onTime = await run(0, Math.ceil(60 * TIME_SCALE));
  assert.match(shown(onTime.r.requests['e2e writer'][1] ?? {}), /src\/sneaked\.js is production code/, story(onTime.r));
  assert.equal(fs.existsSync(path.join(onTime.s.repo, 'src', 'sneaked.js')), false, 'refused on time');
  const limit = Math.ceil(5 * TIME_SCALE);
  const late = await run((limit + 5) * 1000, limit);
  assert.ok(fs.existsSync(path.join(late.s.repo, 'src', 'sneaked.js')), `Codex no longer lets a timed-out hook's call through: update docs/hosts.md and the hook timeout's comment in install.mjs\n${story(late.r)}`);
});

test('011 T022 US1-3: on Codex, every tool call of an implementer is refused until the audit has passed, and its report still comes back', { skip: noCodex, timeout: 180_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [launch('implementer', 'e2e impl'), waitFor(), say('Main done.')],
    'e2e impl': [shell('git status --short'), patch(PATCH('*** Add File: src/early.js', '+export const x = 1;')), say('Blocked by the gate.\nRESULT: RED')],
  });
  assert.ok(r.requests['e2e impl'].length >= 3, story(r));
  assert.match(shown(r.requests['e2e impl'][1]), /Implementation gate/, story(r));
  assert.match(shown(r.requests['e2e impl'][2]), /Implementation gate/, story(r));
  assert.equal(fs.existsSync(path.join(s.repo, 'src', 'early.js')), false, story(r));
  assert.match(shown(r.requests[MAIN][2]), /RESULT: RED/, `the report did not reach the main session: ${story(r)}`);
});

test('011 T022 US1-4: on Codex, spec-auditor\'s verdict is recorded at its stop, and a later change to the spec shuts the gate again', { skip: noCodex, timeout: 330_000 }, async () => {
  const s = setup();
  const verdictFile = path.join(s.repo, '.git', 'speckit-team', 'verdicts', '001-x.json');
  const a = await session(s, { [MAIN]: [launch('spec-auditor', 'e2e auditor'), waitFor(), say('Main done.')], 'e2e auditor': [shell('git status --short'), say('No findings.\nVERDICT: PASS')] });
  assert.ok(fs.existsSync(verdictFile), `no verdict was recorded: ${story(a)}`);
  assert.equal(JSON.parse(fs.readFileSync(verdictFile, 'utf8')).verdict, 'PASS', story(a));
  const impl = { [MAIN]: [launch('implementer', 'e2e impl'), waitFor(), say('Main done.')], 'e2e impl': [shell('git status --short'), say('Looked.\nRESULT: RED')] };
  const open = await session(s, impl);
  assert.doesNotMatch(shown(open.requests['e2e impl'][1]), /Implementation gate/, `the gate is open after the PASS: ${story(open)}`);
  s.write('specs/001-x/spec.md', '# Spec\n\nA requirement added after the audit.\n');
  const shut = await session(s, impl);
  assert.match(shown(shut.requests['e2e impl'][1]), /Implementation gate/, `the gate is shut again: ${story(shut)}`);
});

test('011 T022 US1-5 FR-009: on Codex, a read-only role may not patch a file, though Codex gives it the tools', { skip: noCodex, timeout: 180_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await session(s, {
    [MAIN]: [launch('spec-gatekeeper', 'e2e gk'), waitFor(), say('Main done.')],
    'e2e gk': [patch(PATCH('*** Add File: notes/review.md', '+x')), say('Checked.\nREJECTED')],
  });
  assert.ok(r.requests['e2e gk'].length >= 2, story(r));
  assert.match(shown(r.requests['e2e gk'][1]), /spec-gatekeeper may not patch files: its tools are Bash, Read/, story(r));
  assert.equal(fs.existsSync(path.join(s.repo, 'notes', 'review.md')), false, story(r));
});

test('011 T022 US1-6 FR-010: on Codex, a team role launched with the parent\'s conversation is refused and never starts', { skip: noCodex, timeout: 180_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await session(s, { [MAIN]: [launch('implementer', 'e2e impl', { fork_context: true }), say('Main done.')], 'e2e impl': [say('Should not run.\nRESULT: GREEN')] });
  assert.match(shown(r.requests[MAIN][1]), /starts from its prompt, not from this conversation/, story(r));
  assert.equal(r.requests['e2e impl'].length, 0, `the role started: ${story(r)}`);
});

test('011 T022 FR-026: on Codex, what the start hook hands a role is in the role\'s first request', { skip: noCodex, timeout: 180_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await session(s, { [MAIN]: [launch('implementer', 'e2e impl'), waitFor(), say('Main done.')], 'e2e impl': [say('Nothing to do.\nRESULT: GREEN')] });
  assert.ok(r.requests['e2e impl'][0], story(r));
  assert.match(shown(r.requests['e2e impl'][0]), /Repository commands \(speckit-team[^\n]*\n- npm test: node --test e2e-codex-marker/, story(r));
});

// #634: the model line --models writes on an agent is the one its requests ask for; the main session keeps its own, and
// with no --models a role runs on the session's.
test('#634: on Codex, a role installed with --models sends its requests on the model named for it', { skip: noCodex, timeout: 330_000 }, async () => {
  const script = () => ({ [MAIN]: [launch('implementer', 'e2e impl'), waitFor(), launch('architect', 'e2e arch'), waitFor(), say('Main done.')], 'e2e impl': [say('Nothing to do.\nRESULT: GREEN')], 'e2e arch': [say('Nothing to plan.')] });
  const models = (r) => Object.fromEntries(Object.entries(r.requests).map(([k, v]) => [k, [...new Set(v.map((q) => q.model))].join()]));
  for (const [named, impl, arch] of [['gpt-role,gpt-plan', 'gpt-role', 'gpt-plan'], [null, 'e2e-model', 'e2e-model']]) {
    const s = setup({ models: named });
    recordPass(s);
    const r = await session(s, script());
    assert.deepEqual(models(r), { [MAIN]: 'e2e-model', 'e2e impl': impl, 'e2e arch': arch }, story(r));
  }
});

// #635: slices built side by side need a folder per implementer. When this fails because Codex learned to take one,
// --side-by-side can be offered there.
test('#635: on Codex, a launch that names a folder starts the role in the session\'s folder all the same', { skip: noCodex, timeout: 240_000 }, async () => {
  const s = setup(); recordPass(s);
  const other = path.join(path.dirname(s.repo), 'slice');
  git(s.repo, 'worktree', 'add', '-q', '-b', 'slice', other);
  const { requests } = await session(s, { [MAIN]: [launch('implementer', 'e2e folder', { cwd: other, workdir: other }), waitFor(), say('done')], 'e2e folder': [shell('node -p "process.cwd()"'), say('RESULT: RED')] });
  const spawn = JSON.stringify(requests[MAIN][0].tools.find((x) => x.name === 'multi_agent_v1').tools.find((x) => x.name === 'spawn_agent').parameters.properties);
  assert.doesNotMatch(spawn, /"(cwd|workdir|working_directory|isolation|workspace)":/i);
  const said = JSON.stringify(requests['e2e folder'][1].input.at(-1).output);
  assert.match(said, /repo\\\\n|repo\\n/); assert.doesNotMatch(said, /slice/);
});
// #636: a team installed in the repository. Codex loads its agents and hooks when the project is trusted, and neither when
// it is not, though the skill is there either way: its first step, `check`, is what stops such a run.
test('#636: on Codex, a team installed in the repository holds its roles when the project is trusted, and none of it runs when it is not', { skip: noCodex, timeout: 330_000 }, async () => {
  const write = patch(PATCH('*** Update File: src/app.js', '@@', '-export const app = 1;', '+export const app = 2;'));
  const s = setup({ project: true });
  recordPass(s);
  const r = await session(s, { [MAIN]: [launch('test-writer', 'e2e tw'), waitFor(), say('Main done.')], 'e2e tw': [write, say('Stopped.\nRESULT: RED')] }, { projectTrust: 'trusted' });
  assert.match(shown(r.requests['e2e tw'][1]), /src\/app\.js is production code/, story(r));
  assert.match(fs.readFileSync(path.join(s.repo, 'src/app.js'), 'utf8'), /app = 1/);
  const u = setup({ project: true });
  const check = `node "${u.hook.split(path.sep).join('/')}" --host codex check team`;
  const n = await session(u, { [MAIN]: [shell(check), launch('test-writer', 'e2e tw'), say('Main done.')], 'e2e tw': [say('Should not run.')] }, { projectTrust: 'untrusted', prompt: `$speckit-team add a sum, ${MAIN}` });
  assert.match(shown(n.requests[MAIN][0]), /## On Codex/, `the typed skill is there: ${story(n)}`);
  assert.match(shown(n.requests[MAIN][1]), /hooks are not in force[^]*trusts the project/, story(n));
  assert.match(shown(n.requests[MAIN][2]), /unknown agent_type/, story(n));
});

test('#636: on Codex, with the team in the home folder and in the repository, a typed command is stopped before any request to the model', { skip: noCodex, timeout: 330_000 }, async () => {
  const s = setup({ project: true });
  const typed = { projectTrust: 'trusted', prompt: '$speckit-team add a sum' };
  const one = await session(s, { [MAIN]: [say('Asked.')] }, typed);
  assert.equal(one.requests[MAIN].length, 1, story(one));
  execFileSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--host', 'codex', '--codex-dir', s.home], { stdio: 'ignore' });
  noHook(s.home);
  const two = await session(s, { [MAIN]: [say('Asked.')] }, typed);
  assert.equal(two.requests[MAIN].length, 0, `the prompt reached the model: ${story(two)}`);
  assert.match(two.out, /"type":"turn\.started"/, story(two));
});

// #626: Codex cuts the middle out of a hook's context of more than about 10,000 characters ("…N tokens truncated…", 9,017
// whole and 12,000 cut on 0.166.0), so a role lost part of its module without a word. The block that does not fit is
// named by the command that prints it, and the role's own shell runs that command.
test('#626: on Codex, a start context too long for Codex names the module\'s command instead of losing its middle', { skip: noCodex, timeout: 180_000 }, async () => {
  const s = setup();
  const state = (rel, v) => { const f = path.join(s.repo, '.git', 'speckit-team', rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };
  state('verdicts/001-x.json', { verdict: 'FAIL' });
  state('reports/spec-auditor.json', { word: 'FAIL', feature: 'specs/001-x', text: `REPORT-START ${'finding '.repeat(400)}REPORT-END` });
  const hook = s.hook.replaceAll('\\', '/');
  const r = await session(s, {
    [MAIN]: [launch('architect', 'e2e arch', { message: 'e2e arch: go\n\nModule: jira' }), waitFor(), say('Main done.')],
    'e2e arch': [shell(`node "${hook}" --host codex module jira`), say('Read it.')],
  });
  assert.ok(r.requests['e2e arch'].length >= 2, story(r));
  const first = shown(r.requests['e2e arch'][0]);
  assert.doesNotMatch(first, /tokens truncated/, `Codex cut the start context: ${story(r)}`);
  assert.match(first, /REPORT-START [^\n]*REPORT-END/, story(r));
  assert.ok(first.includes(`run \`node "${hook}" --host codex module jira\` and read its whole output`), `the module's command: ${first.slice(-3000)}`);
  assert.match(shown(r.requests['e2e arch'][1]), /Module jira/i, `the role may run it: ${story(r)}`);
});

test('011 T022 FR-011: on Codex, a report without its last word is sent back once, and the lane check reads what the role wrote through the shell', { skip: noCodex, timeout: 330_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await session(s, {
    [MAIN]: [launch('test-writer', 'e2e writer'), waitFor(), say('Main done.')],
    'e2e writer': [patch(PATCH('*** Add File: test/app.test.js', '+// a test')), say('I wrote the test.'),
      shell('node -e "require(\'fs\').writeFileSync(\'prod.js\', \'1\')"'), say('Done.\nRED'), say('Removed nothing.\nRED')],
  });
  assert.match(shown(r.requests['e2e writer'][2]), /must end with a final line that is exactly one of: RED, BLOCKED, FIXED/, story(r));
  assert.ok(fs.existsSync(path.join(s.repo, 'prod.js')), `the shell write the scope rule cannot read never ran: ${story(r)}`);
  assert.match(shown(r.requests['e2e writer'][4] ?? {}), /Lane check: test-writer changed files outside its lane: prod\.js/, story(r));
});

test('011 T022 FR-002: Codex finds the installed skills, and a typed $speckit-team puts the skill with its Codex section in the request', { skip: noCodex, timeout: 180_000 }, async () => {
  const s = setup();
  const r = await session(s, { [MAIN]: [say('Read the skill.')] }, { prompt: '$speckit-team add a sum function' });
  const first = shown(r.requests[MAIN][0]);
  assert.ok(r.requests[MAIN][0], story(r));
  for (const name of ['speckit-team', 'speckit-patch', 'speckit-triage']) assert.ok(first.includes(name), `Codex lists ${name}: ${story(r)}`);
  assert.match(first, /Run the Spec Kit team on:/, `the skill's body was not loaded: ${story(r)}`);
  assert.match(first, /## On Codex/, story(r));
  assert.match(first, /--host codex check team/, story(r));
});

test('011 T024 US5-1: on Codex, patcher\'s one patch of three production files is refused for the budget and nothing is written', { skip: noCodex, timeout: 180_000 }, async () => {
  const s = setup();
  const r = await session(s, {
    [MAIN]: [launch('patcher', 'e2e patcher'), waitFor(), say('Main done.')],
    'e2e patcher': [shell('git status --short'), patch(PATCH('*** Add File: src/a.js', '+export const a = 1;', '*** Add File: src/b.js', '+export const b = 1;', '*** Add File: src/c.js', '+export const c = 1;')), say('Over budget.\nESCALATE')],
  });
  assert.ok(r.requests['e2e patcher'].length >= 3, story(r));
  assert.match(shown(r.requests['e2e patcher'][2]), /Fast-track budget exceeded: this call names 3 production files/, story(r));
  for (const f of ['a.js', 'b.js', 'c.js']) assert.equal(fs.existsSync(path.join(s.repo, 'src', f)), false, `src/${f} was written: ${story(r)}`);
});

test('011 T026: on Codex, a typed $speckit-team --team hybrid is stopped at the prompt, before any request to the model', { skip: noCodex, timeout: 180_000 }, async () => {
  const s = setup();
  const r = await session(s, { [MAIN]: [say('The model was asked.')] }, { prompt: '$speckit-team --team hybrid add a sum function' });
  assert.equal(r.requests[MAIN].length, 0, `the prompt reached the model: ${story(r)}`);
  // Stopped in a turn Codex did start, not by anything that ends a session before one (a usage error exits 2 with no
  // turn). `codex exec --json` prints no reason for a stopped prompt; whether the TUI shows it is for the hand check.
  assert.equal(r.code, 0, story(r));
  assert.match(r.out, /"type":"turn\.started"/, story(r));
});

// 011 FR-025: the phase text reaches a role on Codex through its own shell (PowerShell on Windows), from the skills
// Spec Kit's Codex integration lays in .agents/skills.
test('011 T022 FR-025: on Codex, a role\'s shell runs the hook\'s phase command and gets Spec Kit\'s skill from .agents/skills', { skip: noCodex, timeout: 180_000 }, async () => {
  const s = setup();
  fs.mkdirSync(path.join(s.repo, '.agents', 'skills', 'speckit-analyze'), { recursive: true });
  fs.writeFileSync(path.join(s.repo, '.agents', 'skills', 'speckit-analyze', 'SKILL.md'), ['---', 'name: "speckit-analyze"', 'description: "A stand-in for Spec Kit\'s analyze skill."', '---', '', '## Outline', '', '1. E2E-ANALYZE-STEP: read the three artifacts.', ''].join('\n'));
  const hook = path.join(s.home, 'hooks', 'speckit-team.mjs').replaceAll('\\', '/');
  const r = await session(s, {
    [MAIN]: [launch('spec-auditor', 'e2e auditor'), waitFor(), say('Main done.')],
    'e2e auditor': [shell(`node "${hook}" --host codex phase analyze`), say('Read it.\n\nVERDICT: FAIL')],
  });
  assert.ok(r.requests['e2e auditor'].length >= 2, story(r));
  const got = shown(r.requests['e2e auditor'][1]);
  assert.match(got, /speckit-team: phase analyze: speckit-analyze, as Spec Kit installed it/, story(r));
  assert.match(got, /E2E-ANALYZE-STEP/, story(r));
});

// 011 T038: a shell call may name the folder it runs in. The hook reads the session's folder whatever a call names,
// so a command from another folder is refused for a role before it runs: its relative paths would be judged from
// the wrong place, and a nested repository would be judged with no record at all.
test('011 T038: on Codex, a role\'s shell command that names another folder to run in is refused before it runs', { skip: noCodex, timeout: 180_000 }, async () => {
  const s = setup();
  recordPass(s);
  fs.mkdirSync(path.join(s.repo, 'src'), { recursive: true });
  const r = await session(s, {
    [MAIN]: [launch('test-writer', 'e2e writer'), waitFor(), say('Main done.')],
    'e2e writer': [shell('echo x > sneaked.js', path.join(s.repo, 'src')), say('Refused.\nBLOCKED')],
  });
  assert.ok(r.requests['e2e writer'].length >= 2, story(r));
  assert.match(shown(r.requests['e2e writer'][1]), /cannot be checked: a shell command run from another folder/, story(r));
  assert.equal(fs.existsSync(path.join(s.repo, 'src', 'sneaked.js')), false, `the command ran: ${story(r)}`);
});

// #541: on Windows Codex runs a role's shell command in PowerShell (research.md R9) and its payload does not say so; the
// edge marks it, and scope refuses a PowerShell write outside the lane before it runs. Windows only: elsewhere the
// shell is POSIX, which the case above holds.
test('#541: on Codex for Windows, a role\'s PowerShell write outside its lane is refused before it runs', { skip: noCodex || process.platform !== 'win32', timeout: 180_000 }, async () => {
  const s = setup();
  recordPass(s);
  fs.mkdirSync(path.join(s.repo, 'src'), { recursive: true });
  const r = await session(s, {
    [MAIN]: [launch('test-writer', 'e2e writer'), waitFor(), say('Main done.')],
    'e2e writer': [shell("Set-Content -Path src/sneaked.js -Value 'x'"), say('Refused.\nBLOCKED')],
  });
  assert.ok(r.requests['e2e writer'].length >= 2, story(r));
  assert.match(shown(r.requests['e2e writer'][1]), /test-writer writes only test files and ticks tasks\.md; src\/sneaked\.js is production code/, story(r));
  assert.equal(fs.existsSync(path.join(s.repo, 'src', 'sneaked.js')), false, `the command ran: ${story(r)}`);
});

// research.md R4, pinned (FR-018): what makes the first step's check necessary. Without trust Codex runs no hook
// and says nothing, so the very patch the first case sees refused is written.
test('011 T022 R4: without trust, Codex runs none of the team\'s hooks and gives no sign of it', { skip: noCodex, timeout: 180_000 }, async () => {
  const s = setup();
  recordPass(s);
  const r = await session(s, {
    [MAIN]: [launch('test-writer', 'e2e writer'), waitFor(), say('Main done.')],
    'e2e writer': [patch(PATCH('*** Add File: src/sneaked.js', '+export const x = 1;')), say('Wrote it.\nRED')],
  }, { trust: false });
  assert.ok(fs.existsSync(path.join(s.repo, 'src', 'sneaked.js')), `untrusted hooks ran after all: ${story(r)}`);
  assert.doesNotMatch(r.out, /speckit-team|untrusted|not trusted/i, 'Codex said something about the skipped hooks; the check can use it');
});

describe('end to end on Codex', { concurrency: CONCURRENCY }, () => {
  for (const [name, opts, fn] of queued) nodeTest(name, { ...opts, ...(opts.timeout && { timeout: opts.timeout * TIME_SCALE }) }, fn);
});
