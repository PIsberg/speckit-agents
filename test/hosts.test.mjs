// Run: npm test (or node tools/test.mjs test/hosts.test.mjs)
// Feature 011: the host edge. The hook decides on Claude Code's payloads; a `--host <name>` ahead of the
// mode says which assistant sent the payload and reads the answer, and hooks/speckit-hosts.mjs translates
// both ways. With no `--host`, or `--host claude`, nothing may change and that module is not read.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { HOOK, repo, initRepo } from './hook-helpers.mjs';
import { manifestFromAgents } from './hosts-helpers.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOSTS_FILE = path.join(ROOT, 'hooks', 'speckit-hosts.mjs');
const hosts = () => import(pathToFileURL(HOSTS_FILE).href);

// The hook as a child, raw text in, raw text out: an answer for another host is not always JSON the helpers parse.
// A call through `--host codex role` from a copy of the hook gets, unless `seen: false`, what Codex's SubagentStart
// leaves before an agent's first call: the note of the folder it started in. Without one the hook refuses a team
// role's calls, which the last security case below pins.
function raw(dir, args, text, hook = HOOK, { seen = true } = {}) {
  if (seen && hook !== HOOK && args[0] === '--host' && args[2] === 'role') {
    try {
      const p = JSON.parse(text);
      const note = path.join(path.dirname(hook), 'speckit-agents.starts', `${p.agent_id}.json`);
      if (/^[A-Za-z0-9_-]{1,128}$/.test(p.agent_id ?? '') && p.hook_event_name !== 'SubagentStart' && !fs.existsSync(note)) {
        fs.mkdirSync(path.dirname(note), { recursive: true });
        fs.writeFileSync(note, JSON.stringify({ cwd: path.resolve(p.cwd ?? dir) }));
      }
    } catch { /* not a payload with an agent */ }
  }
  const r = spawnSync(process.execPath, [hook, ...args], { input: text, encoding: 'utf8', cwd: dir });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}
const payload = (dir, p) => JSON.stringify({ cwd: dir, ...p });
const writeOf = (dir, rel) => ({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: path.join(dir, rel) }, agent_id: 'a1', agent_type: 'test-writer' });

// Every mode a hook entry names, as test/hook.test.mjs lists them for its own robustness cases.
const MODES = [['scope', 'no-tests'], ['scope', 'tests'], ['scope', 'protected'], ['scope', 'only', 'specs/'], ['scope', 'none'], ['scope', 'load'],
  ['gate'], ['gate', 'retries'], ['gate', 'scope', 'tests'], ['verdict'], ['result'], ['ends', '--record', 'APPROVED', 'REJECTED'], ['ends', 'RED', 'BLOCKED'],
  ['lane', 'no-tests'], ['lane', 'tests'], ['lane', 'only', 'specs/'], ['lane', 'load'], ['lane', 'none'], ['start'], ['patch'], ['relay']];

// 011 T002, US3-2, SC-003: Claude Code's path is byte for byte what it was. Two fresh repos per mode get the same
// payloads in the same order, one through the plain command and one through `--host claude`; the answers match once
// each repo's own folder name is taken out. Run from a copy of hooks/ that has no speckit-hosts.mjs, so a hook
// that read the module for Claude Code would fail here.
test('011 T002 US3-2: no host flag and --host claude answer alike in every mode, without the hosts module', () => {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'skhosts-'));
  fs.mkdirSync(path.join(copy, 'hooks'));
  for (const f of ['speckit-team.mjs', 'speckit-drift.mjs']) fs.copyFileSync(path.join(ROOT, 'hooks', f), path.join(copy, 'hooks', f));
  const hook = path.join(copy, 'hooks', 'speckit-team.mjs');
  const inputs = (dir) => [
    payload(dir, writeOf(dir, 'src/main/App.java')),
    payload(dir, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo x > src/main/New.java' }, agent_id: 'a1', agent_type: 'implementer' }),
    payload(dir, { hook_event_name: 'SubagentStop', agent_id: 'a1', agent_type: 'spec-auditor', last_assistant_message: 'Checked.\n\nVERDICT: PASS' }),
    payload(dir, { hook_event_name: 'SubagentStart', agent_id: 'a2', agent_type: 'architect' }),
    payload(dir, { hook_event_name: 'PostToolUse', tool_name: 'Agent', tool_input: { subagent_type: 'architect', prompt: 'go' }, session_id: 's1' }),
    '', 'not json', payload(dir, { hook_event_name: 'NoSuchEvent' }),
  ];
  const norm = (dir, s) => s.split(dir).join('<repo>').split(dir.replace(/\\/g, '/')).join('<repo>').split(JSON.stringify(dir).slice(1, -1)).join('<repo>');
  for (const mode of MODES) {
    const a = repo(); const b = repo();
    const ia = inputs(a.dir); const ib = inputs(b.dir);
    for (let i = 0; i < ia.length; i++) {
      const plain = raw(a.dir, mode, ia[i], hook);
      const flagged = raw(b.dir, ['--host', 'claude', ...mode], ib[i], hook);
      assert.equal(flagged.status, plain.status, `${mode.join(' ')} input ${i}: exit`);
      assert.equal(norm(b.dir, flagged.stdout), norm(a.dir, plain.stdout), `${mode.join(' ')} input ${i}: stdout`);
      assert.equal(plain.stderr, '', `${mode.join(' ')} input ${i}: the plain command wrote to stderr`);
      assert.equal(flagged.stderr, '', `${mode.join(' ')} input ${i}: --host claude wrote to stderr`);
    }
  }
});

// 011 T003, FR-006, contracts/hosts.md section 3: what the hook emits, as each host reads it.
test('011 T003 FR-006: toHost gives Claude Code and Codex the hook\'s JSON, and Antigravity its own decisions', async () => {
  const { toHost, HOSTS } = await hosts();
  assert.deepEqual(Object.keys(HOSTS).sort(), ['antigravity', 'claude', 'codex']);
  const deny = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'not your lane' } };
  const rewrite = { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { command: 'export X=1\nls' } } };
  const stop = { decision: 'block', reason: 'end with RED' };
  const start = { hookSpecificOutput: { hookEventName: 'SubagentStart', additionalContext: 'Project: demo' } };
  // No objection: nothing for the two hosts that read silence as allow.
  for (const h of ['claude', 'codex']) {
    assert.equal(toHost(h, 'PreToolUse', null), '');
    assert.deepEqual(JSON.parse(toHost(h, 'PreToolUse', deny)), deny);
    assert.deepEqual(JSON.parse(toHost(h, 'SubagentStop', stop)), stop);
    assert.deepEqual(JSON.parse(toHost(h, 'SubagentStart', start)), start);
    assert.deepEqual(JSON.parse(toHost(h, 'PreToolUse', { systemMessage: 'note' })), { systemMessage: 'note' });
  }
  assert.deepEqual(JSON.parse(toHost('claude', 'PreToolUse', rewrite)), rewrite);
  // Codex ignores a rewritten command (research.md R5): an answer that only rewrites says nothing there.
  assert.equal(toHost('codex', 'PreToolUse', rewrite), '');
  assert.deepEqual(JSON.parse(toHost('codex', 'PreToolUse', { ...rewrite, systemMessage: 'note' })), { systemMessage: 'note' });
  // Antigravity: an explicit answer on every path.
  assert.deepEqual(JSON.parse(toHost('antigravity', 'PreToolUse', null)), { decision: 'allow' });
  assert.deepEqual(JSON.parse(toHost('antigravity', undefined, null)), { decision: 'allow' }, 'an event that cannot be read may be a tool call');
  assert.deepEqual(JSON.parse(toHost('antigravity', 'PostToolUse', null)), {});
  assert.deepEqual(JSON.parse(toHost('antigravity', 'PreToolUse', deny)), { decision: 'deny', reason: 'not your lane' });
  assert.deepEqual(JSON.parse(toHost('antigravity', 'PreToolUse', { ...deny, systemMessage: 'note' })), { decision: 'deny', reason: 'not your lane\nnote' });
  assert.deepEqual(JSON.parse(toHost('antigravity', 'PreToolUse', rewrite)), { decision: 'allow', overwrite: { CommandLine: 'export X=1\nls' } }, 'in the names of the call it is merged into');
  assert.deepEqual(JSON.parse(toHost('antigravity', 'PreToolUse', { systemMessage: 'note' })), { decision: 'allow', reason: 'note' });
  assert.deepEqual(JSON.parse(toHost('antigravity', 'SubagentStop', stop)), { decision: 'continue', reason: 'end with RED' });
  assert.deepEqual(JSON.parse(toHost('antigravity', 'Stop', null)), {});
  assert.deepEqual(JSON.parse(toHost('antigravity', 'SubagentStart', start)), { injectSteps: [{ systemMessage: { systemMessage: 'Project: demo' } }] });
  assert.deepEqual(JSON.parse(toHost('antigravity', 'SubagentStart', null)), {});
  assert.deepEqual(JSON.parse(toHost('antigravity', 'UserPromptExpansion', stop)), { injectSteps: [{ errorMessage: { userMessage: 'end with RED' } }], terminationBehavior: 'terminate' });
});

// 011 T003, FR-013: a host that reads an empty answer as a refusal gets an explicit allow on every path the hook
// has no objection on, the unusable inputs among them, and a refusal in its own words.
test('011 T003 FR-013: through the hook, --host antigravity answers allow explicitly and refuses in its own form', () => {
  const { dir } = repo();
  const allow = (r, what) => { assert.equal(r.status, 0, `${what}: ${r.stderr}`); assert.equal(JSON.parse(r.stdout).decision, 'allow', `${what}: ${r.stdout}`); };
  for (const mode of [['scope', 'tests'], ['scope', 'no-tests'], ['gate'], ['patch'], ['scope', 'none']]) {
    const args = ['--host', 'antigravity', ...mode];
    allow(raw(dir, args, ''), `${mode.join(' ')} on empty input`);
    allow(raw(dir, args, 'not json'), `${mode.join(' ')} on malformed input`);
    allow(raw(dir, args, '[]'), `${mode.join(' ')} on an array`);
    const unknown = raw(dir, args, payload(dir, { hook_event_name: 'NoSuchEvent' }));
    assert.equal(unknown.status, 0, unknown.stderr);
    assert.doesNotThrow(() => JSON.parse(unknown.stdout), `${mode.join(' ')} on an unknown event answers JSON: ${unknown.stdout}`);
    assert.notEqual(JSON.parse(unknown.stdout).decision, 'deny');
  }
  const sent = (rel) => raw(dir, ['--host', 'antigravity', '--role', 'test-writer', 'scope', 'tests'], JSON.stringify(agyCall('write_file', { Path: path.join(dir, rel), Content: '' }, dir)));
  allow(sent('test/app.test.js'), 'a write inside the lane');
  const refused = sent('src/main/App.java');
  const out = JSON.parse(refused.stdout);
  assert.equal(out.decision, 'deny', refused.stdout);
  const claude = JSON.parse(raw(dir, ['scope', 'tests'], payload(dir, writeOf(dir, 'src/main/App.java'))).stdout);
  assert.equal(out.reason, claude.hookSpecificOutput.permissionDecisionReason, 'the same reason as on Claude Code');
  assert.equal(out.hookSpecificOutput, undefined);
});

test('011 T003 FR-006: through the hook, --host codex answers as Claude Code does', () => {
  const { dir } = repo();
  for (const mode of [['scope', 'tests'], ['gate'], ['patch'], ['verdict']]) {
    for (const text of ['', 'not json', payload(dir, { hook_event_name: 'NoSuchEvent' }), payload(dir, writeOf(dir, 'src/main/App.java')), payload(dir, writeOf(dir, 'test/app.test.js'))]) {
      const plain = raw(dir, mode, text);
      const codex = raw(dir, ['--host', 'codex', ...mode], text);
      assert.equal(codex.status, plain.status);
      assert.equal(codex.stdout, plain.stdout, `${mode.join(' ')}: ${text.slice(0, 60)}`);
    }
  }
});

// 011 T003, constitution II: a host the hook does not know is a wiring fault, said once, never a throw.
test('011 T003: an unknown host name gets one message and no decision, and a missing hosts module the same', () => {
  const { dir } = repo();
  const r = raw(dir, ['--host', 'nosuch', 'scope', 'tests'], payload(dir, writeOf(dir, 'src/main/App.java')));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stderr, '');
  const out = JSON.parse(r.stdout);
  assert.match(out.systemMessage, /speckit-team: unknown host "nosuch"/);
  assert.equal(out.hookSpecificOutput, undefined);
  const cli = raw(dir, ['--host', 'nosuch', 'check'], '');
  assert.equal(cli.status, 1);
  assert.match(cli.stdout, /unknown host "nosuch"/);
  // The module gone from beside the hook: the same, naming the reinstall.
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'skhosts-'));
  fs.mkdirSync(path.join(copy, 'hooks'));
  fs.copyFileSync(HOOK, path.join(copy, 'hooks', 'speckit-team.mjs'));
  const gone = raw(dir, ['--host', 'codex', 'scope', 'tests'], payload(dir, writeOf(dir, 'src/main/App.java')), path.join(copy, 'hooks', 'speckit-team.mjs'));
  assert.equal(gone.status, 0, gone.stderr);
  assert.match(JSON.parse(gone.stdout).systemMessage, /speckit-hosts\.mjs.*reinstall/i);
});

// ---- 011 T007, FR-014, FR-018, SC-001: what holds on which host ----------------------------------------
const unescapedCells = (line) => { const out = []; let cur = ''; for (let i = 1; i < line.length; i++) { if (line[i] === '\\' && line[i + 1] === '|') { cur += '\\|'; i++; } else if (line[i] === '|') { out.push(cur.trim()); cur = ''; } else cur += line[i]; } return out; };
const tableAfter = (text, heading) => {
  const at = text.indexOf(`\n${heading}\n`);
  assert.ok(at >= 0, `${heading} is in the document`);
  const lines = []; let on = false;
  for (const l of text.slice(at + heading.length + 2).split(/\r?\n/)) { if (l.startsWith('|')) { on = true; lines.push(l); } else if (on) break; else if (/^#{1,6} /.test(l)) break; }
  return lines;
};
// A test a cell names: "<file>: <title>" must be a test( of that file with exactly that title.
function assertTestExists(evidence, where) {
  const m = /^(test\/[\w.-]+\.test\.mjs): (.+)$/.exec(evidence);
  assert.ok(m, `${where}: evidence is "<test file>: <test name>" or "live: <heading>", got ${evidence}`);
  const src = fs.readFileSync(path.join(ROOT, m[1]), 'utf8');
  const titles = [...src.matchAll(/^test\((['"`])((?:\\.|(?!\1).)*)\1/gm)].map((x) => x[2].replace(/\\(['"`\\])/g, '$1'));
  assert.ok(titles.includes(m[2]), `${where}: ${m[1]} has no test named "${m[2]}"`);
}
test('011 T007 FR-014 SC-001: GUARDRAILS has one entry per row of README\'s guardrail table, each host held with evidence or not with a reason', async () => {
  const { GUARDRAILS } = await hosts();
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const rows = tableAfter(readme, '### Guardrails').slice(2).map((l) => unescapedCells(l)[0]);
  assert.ok(rows.length >= 30, `README's guardrail table was read: ${rows.length} rows`);
  assert.deepEqual(GUARDRAILS.map((g) => g.rule), rows, 'the same rows in the same order');
  const docs = fs.readFileSync(path.join(ROOT, 'docs', 'hosts.md'), 'utf8');
  for (const g of GUARDRAILS) {
    for (const host of ['claude', 'codex', 'antigravity']) {
      const c = g[host];
      const where = `${g.rule} on ${host}`;
      assert.ok(c && ['held', 'weaker', 'not held'].includes(c.status), `${where}: a status`);
      if (c.status === 'held') {
        assert.ok(typeof c.evidence === 'string' && c.evidence, `${where}: held needs evidence`);
        if (c.evidence.startsWith('live: ')) assert.ok(docs.includes(`\n## ${c.evidence.slice(6)}\n`) || docs.includes(`\n### ${c.evidence.slice(6)}\n`), `${where}: docs/hosts.md has the heading "${c.evidence.slice(6)}"`);
        else assertTestExists(c.evidence, where);
      } else {
        assert.ok(typeof c.reason === 'string' && c.reason.length > 10, `${where}: ${c.status} needs a reason`);
      }
    }
    assert.equal(g.claude.status, 'held', `${g.rule}: Claude Code is the reference host`);
  }
});
test('011 T007 FR-014 FR-018: docs/hosts.md shows the table the data renders, and each measured row names its test or live check', async () => {
  const { renderGuardrails } = await hosts();
  const docs = fs.readFileSync(path.join(ROOT, 'docs', 'hosts.md'), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(tableAfter(docs, '## Guardrails by host').join('\n'), renderGuardrails(), 'docs/hosts.md, "Guardrails by host", equals renderGuardrails()');
  // A cell's text can hold a pipe or a backslash; neither may end the cell early (CodeQL js/incomplete-sanitization).
  for (const row of renderGuardrails().split('\n').slice(2)) assert.equal(unescapedCells(row).length, 4, row);
  const measured = tableAfter(docs, '## Measured behaviour').slice(2).map(unescapedCells);
  assert.ok(measured.length >= 3, 'the measured rows the code depends on are listed');
  for (const cells of measured) {
    const heldBy = cells.at(-1).replace(/\\\|/g, '|');
    if (heldBy.startsWith('live: ')) assert.ok(docs.includes(`\n## ${heldBy.slice(6)}\n`) || docs.includes(`\n### ${heldBy.slice(6)}\n`), `a heading "${heldBy.slice(6)}"`);
    else assertTestExists(heldBy, `measured row "${cells[1]}"`);
  }
});

// ---- 011 T010, FR-007: a role's rules by the acting agent's identity ------------------------------------
// Where hooks are global (Codex), one entry runs `role`: the hook finds the acting role in the payload's
// agent_type and runs the commands that role's Claude Code frontmatter has for the event, read from the
// manifest the installer writes beside the hook (data-model.md). The manifest here is built by this test's
// own reading of agents/*.md, so it cannot share a mistake with the installer's (T016 holds that one).
// A team folder as the installer lays one for Codex: hooks/ with the three scripts and the manifest (null: none).
function teamCopy(manifest = manifestFromAgents()) {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'skrole-'));
  fs.mkdirSync(path.join(copy, 'hooks'));
  for (const f of ['speckit-team.mjs', 'speckit-drift.mjs', 'speckit-hosts.mjs']) fs.copyFileSync(path.join(ROOT, 'hooks', f), path.join(copy, 'hooks', f));
  if (manifest !== null) fs.writeFileSync(path.join(copy, 'hooks', 'speckit-roles.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest));
  return path.join(copy, 'hooks', 'speckit-team.mjs');
}
const ROLE = ['--host', 'codex', 'role'];
const json = (r) => (r.stdout ? JSON.parse(r.stdout) : null);
const deniedBy = (out) => out?.hookSpecificOutput?.permissionDecisionReason ?? out?.reason ?? null;
const recordPass = (dir) => raw(dir, ['verdict'], payload(dir, { hook_event_name: 'SubagentStop', last_assistant_message: 'All good.\n\nVERDICT: PASS' }));
const as = (dir, role, id, p) => payload(dir, { agent_type: role, agent_id: id, session_id: 's1', ...p });
const writeTo = (dir, rel) => ({ hook_event_name: 'PreToolUse', tool_name: 'Write', tool_input: { file_path: path.join(dir, rel) } });
const stateFiles = (dir) => { const out = []; const walk = (d, rel) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.isDirectory()) walk(path.join(d, e.name), `${rel}${e.name}/`); else out.push(rel + e.name); } }; try { walk(path.join(dir, '.git', 'speckit-team'), ''); } catch { /* none */ } return out.sort(); };

test('011 T010 FR-007 US1-2: role gives an acting role the decision its own frontmatter command gives, and each of two roles its own', () => {
  const hook = teamCopy();
  const { dir } = repo();
  recordPass(dir);
  // implementer writing a test: refused with the reason its frontmatter command gives.
  const viaRole = json(raw(dir, ROLE, as(dir, 'implementer', 'i1', writeTo(dir, 'test/app.test.js')), hook));
  const direct = json(raw(dir, ['gate', 'retries', 'scope', 'no-tests'], as(dir, 'implementer', 'i1', writeTo(dir, 'test/app.test.js'))));
  assert.ok(deniedBy(direct), 'precondition: the frontmatter command refuses');
  assert.deepEqual(viaRole, direct);
  // Interleaved with a test-writer: never one role under the other's rule.
  assert.equal(json(raw(dir, ROLE, as(dir, 'test-writer', 't1', writeTo(dir, 'test/app.test.js')), hook)), null);
  assert.equal(json(raw(dir, ROLE, as(dir, 'implementer', 'i1', writeTo(dir, 'src/main/New.java')), hook)), null);
  assert.match(deniedBy(json(raw(dir, ROLE, as(dir, 'test-writer', 't1', writeTo(dir, 'src/main/New.java')), hook))), /test-writer/);
  assert.match(deniedBy(json(raw(dir, ROLE, as(dir, 'implementer', 'i1', writeTo(dir, 'test/other.test.js')), hook))), /implementer/);
});

test('011 T010 US1-3: before the audit passed, role refuses every tool call of an audit-gated role and lets its report through', () => {
  const hook = teamCopy();
  const { dir } = repo();
  const read = json(raw(dir, ROLE, as(dir, 'implementer', 'i1', { hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: { file_path: path.join(dir, 'src/main/App.java') } }), hook));
  assert.match(deniedBy(read), /Implementation gate/);
  const stop = json(raw(dir, ROLE, as(dir, 'implementer', 'i1', { hook_event_name: 'SubagentStop', last_assistant_message: 'Blocked by the gate.\nRESULT: RED' }), hook));
  assert.equal(stop?.decision, undefined, 'the report is not blocked: ' + JSON.stringify(stop));
});

test('011 T010: an agent the team does not know, and a call that names no agent, get no decision from role', () => {
  const hook = teamCopy();
  const { dir } = repo();
  for (const who of [{ agent_type: 'explorer', agent_id: 'x1' }, {}]) {
    for (const rel of ['src/main/App.java', 'test/app.test.js', '.specify/memory/constitution.md']) {
      const r = raw(dir, ROLE, payload(dir, { ...who, session_id: 's1', ...writeTo(dir, rel) }), hook);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(r.stdout, '', `${JSON.stringify(who)} writing ${rel}`);
    }
  }
  for (const text of ['', 'not json', '[]', payload(dir, { hook_event_name: 'NoSuchEvent', agent_type: 'implementer' })]) {
    const r = raw(dir, ROLE, text, hook);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, '');
    assert.equal(json(r)?.hookSpecificOutput, undefined);
  }
});

test('011 T010 FR-007: a role\'s stop runs every command its frontmatter has for it, and the first refusal wins', () => {
  const hook = teamCopy();
  const { dir, write } = repo();
  recordPass(dir);
  const stopAs = (role, id, message) => json(raw(dir, ROLE, as(dir, role, id, { hook_event_name: 'SubagentStop', last_assistant_message: message }), hook));
  // test-writer: lane tests, then ends RED BLOCKED FIXED. A start through role lays the lane's record.
  raw(dir, ROLE, as(dir, 'test-writer', 't1', writeTo(dir, 'test/app.test.js')), hook);
  const noWord = stopAs('test-writer', 't1', 'I wrote the tests.');
  assert.equal(noWord?.decision, 'block', JSON.stringify(noWord));
  assert.match(noWord.reason, /RED, BLOCKED, FIXED/);
  // Sent back, it works on: its next tool call lays the lane's start record again, as on Claude Code.
  raw(dir, ROLE, as(dir, 'test-writer', 't1', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' } }), hook);
  write('src/main/Sneaked.java', 'class Sneaked {}\n');
  const outside = stopAs('test-writer', 't1', 'Done.\nRED');
  assert.equal(outside?.decision, 'block', JSON.stringify(outside));
  assert.match(outside.reason, /Lane check: test-writer changed files outside its lane: src\/main\/Sneaked\.java/);
  fs.rmSync(path.join(dir, 'src/main/Sneaked.java'));
  // spec-auditor: verdict records, lane none finds nothing.
  const b = repo();
  raw(b.dir, ROLE, as(b.dir, 'spec-auditor', 'a1', { hook_event_name: 'SubagentStart' }), hook);
  const done = json(raw(b.dir, ROLE, as(b.dir, 'spec-auditor', 'a1', { hook_event_name: 'SubagentStop', last_assistant_message: 'No findings.\nVERDICT: PASS' }), hook));
  assert.equal(done?.decision, undefined, JSON.stringify(done));
  assert.ok(stateFiles(b.dir).some((f) => f.startsWith('verdicts/')), `the verdict was recorded: ${stateFiles(b.dir).join(', ')}`);
});

test('011 T010: role runs the main session\'s commands too: the gate on a launch and the start record of a team agent', () => {
  const hook = teamCopy();
  const launch = (dir) => payload(dir, { session_id: 's1', hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { subagent_type: 'test-writer', prompt: 'Team: test-writer, implementer\nGo.' } });
  const a = repo(); const b = repo();
  assert.equal(raw(a.dir, ROLE, launch(a.dir), hook).stdout, raw(b.dir, ['gate'], launch(b.dir)).stdout);
  assert.deepEqual(stateFiles(a.dir), stateFiles(b.dir), 'the launch left the records the gate leaves');
  assert.ok(stateFiles(a.dir).length > 0, 'the gate recorded the team');
  const start = (dir) => payload(dir, { session_id: 's1', hook_event_name: 'SubagentStart', agent_type: 'architect', agent_id: 'ar1' });
  const c = repo(); const d = repo();
  raw(c.dir, ROLE, start(c.dir), hook); raw(d.dir, ['start'], start(d.dir));
  // role also notes that a team role is running (T014), and its prune stamp lands a call earlier; the rest is start's.
  const own = (f) => f !== '.pruned' && !f.startsWith('running/');
  assert.deepEqual(stateFiles(c.dir).filter(own), stateFiles(d.dir).filter(own));
  assert.ok(stateFiles(c.dir).includes('agents/ar1.json'), 'start recorded where the architect starts');
  assert.ok(stateFiles(c.dir).includes('running/s1/ar1.json'), 'and role noted that it runs');
});

test('011 T010: with the manifest missing, unreadable or of another build, role refuses a team role\'s call and names the reinstall', () => {
  const { dir } = repo();
  recordPass(dir);
  const call = as(dir, 'implementer', 'i1', writeTo(dir, 'src/main/New.java'));
  const stamped = (hook, build) => { const t = fs.readFileSync(hook, 'utf8').replace('speckit-agents: managed by install.mjs.', `speckit-agents: managed by install.mjs (speckit-agents 0.1.0, build ${build}).`); fs.writeFileSync(hook, t); return hook; };
  const cases = { missing: teamCopy(null), unreadable: teamCopy('{ not json'), 'not a manifest': teamCopy('[]'),
    'another build': stamped(teamCopy({ ...manifestFromAgents(), build: 'bbbbbbbbbbbb' }), 'aaaaaaaaaaaa') };
  for (const [name, hook] of Object.entries(cases)) {
    const out = json(raw(dir, ROLE, call, hook));
    assert.match(deniedBy(out) ?? '', /speckit-roles\.json/, `${name}: ${JSON.stringify(out)}`);
    assert.match(deniedBy(out), /node install\.mjs --host codex/, name);
    // A launch of a team role is refused as well: it would run unguarded.
    const launch = json(raw(dir, ROLE, payload(dir, { session_id: 's1', hook_event_name: 'PreToolUse', tool_name: 'Agent', tool_input: { subagent_type: 'implementer', prompt: 'Go.' } }), hook));
    assert.match(deniedBy(launch) ?? '', /speckit-roles\.json/, `${name}, a launch: ${JSON.stringify(launch)}`);
    // Anything else is left alone.
    assert.equal(raw(dir, ROLE, payload(dir, { session_id: 's1', agent_type: 'explorer', ...writeTo(dir, 'src/main/New.java') }), hook).stdout, '', name);
  }
  const same = stamped(teamCopy({ ...manifestFromAgents(), build: 'aaaaaaaaaaaa' }), 'aaaaaaaaaaaa');
  assert.equal(raw(dir, ROLE, call, same).stdout, '', 'the same build is used');
});

// ---- 011 T012: Codex's payloads (FR-006, FR-008, FR-010, FR-012, FR-027) -------------------------------
// test/fixtures/hosts/codex/ holds payloads Codex CLI 0.166.0 sent a hook on 2026-11-29 (its README says how). A
// fixture is used with the work folder put in place of __REPO__, and fields a case needs written over it.
const FIX = path.join(ROOT, 'test', 'fixtures', 'hosts', 'codex');
const fixture = (name, dir, over = {}) => {
  const text = fs.readFileSync(path.join(FIX, `${name}.json`), 'utf8').split('__REPO__').join(JSON.stringify(dir).slice(1, -1)).split('__HOME__').join(JSON.stringify(path.join(dir, '.codex-home')).slice(1, -1));
  return { ...JSON.parse(text), ...over };
};
const PATCH = (...lines) => ['*** Begin Patch', ...lines, '*** End Patch', ''].join('\n');
const heredoc = (patch) => `apply_patch <<'EOF'\n${patch}EOF`;

// ---- 011 T028: Antigravity's payloads (FR-018) -----------------------------------------------------------
// test/fixtures/hosts/antigravity/ holds payloads Antigravity CLI 1.6.1 sent a hook on 2026-12-20 (its README says
// how). These are the facts of research.md R21 to R29 its edge is built on.
test('011 T028 FR-018: the payloads Antigravity sent carry each tool\'s path or command, tell a role from the main session, and name no role', () => {
  const folder = path.join(ROOT, 'test', 'fixtures', 'hosts', 'antigravity');
  const files = fs.readdirSync(folder).filter((f) => f.endsWith('.json'));
  const text = Object.fromEntries(files.map((f) => [f.slice(0, -5), fs.readFileSync(path.join(folder, f), 'utf8')]));
  const p = Object.fromEntries(Object.entries(text).map(([k, v]) => [k, JSON.parse(v)]));
  for (const [name, t] of Object.entries(text)) assert.doesNotMatch(t, /[A-Za-z]:\\\\|\/Users\/|\/home\/|AppData/, `${name} holds no path of the machine it was recorded on`);
  const args = (name, tool) => { assert.equal(p[name].toolCall.name, tool); return p[name].toolCall.args; };
  assert.equal(args('PreToolUse-run_command-main', 'run_command').CommandLine, 'git --version');
  assert.match(args('PreToolUse-write_file-main', 'write_file').Path, /^__REPO__.*notes\.txt$/);
  assert.match(args('PreToolUse-read_file-main', 'read_file').Path, /^__REPO__.*notes\.txt$/);
  const launch = args('PreToolUse-invoke_subagent-main', 'invoke_subagent');
  assert.equal(launch.TypeName, 'probe-role');
  assert.match(launch.Prompt, /node --version/);
  // A role is told from the main session by its two ids, and by nothing that names it.
  for (const [name, x] of Object.entries(p)) {
    assert.equal(x.conversationId !== x.rootConversationId, name.endsWith('-role'), `${name}: the ids differ in a role only`);
    assert.deepEqual(Object.keys(x).filter((k) => /agent|role|type/i.test(k)), [], `${name}: no field names the acting agent`);
  }
  // The report is the message the role sends; its stop carries none, and says whether a hook sent it back already.
  const sent = args('PreToolUse-send_message-role', 'send_message');
  assert.match(sent.Message, /node_version/);
  assert.equal(sent.Recipient, p['PreToolUse-send_message-role'].rootConversationId);
  assert.deepEqual([p['Stop-first-role'].continuationActive, p['Stop-again-role'].continuationActive], [false, true]);
  assert.doesNotMatch(text['Stop-first-role'], /node_version/);
  assert.deepEqual([p['PreInvocation-typed-main'].lastUserInput, p['PreInvocation-typed-main'].invocationNum], ['/probe-implement now', 0], 'a typed command arrives as typed');
  // A wake-up looks like a new prompt but for initialNumSteps, which the gate reads the transcript at (data-model.md).
  const [again, woken] = [p['PreInvocation-typed-again-main'], p['PreInvocation-woken-main']];
  assert.deepEqual([again.invocationNum, again.initialNumSteps, woken.invocationNum, woken.initialNumSteps], [0, 5, 0, 5]);
  assert.equal(woken.lastUserInput, p['PreToolUse-invoke_subagent-main'].lastUserInput, 'woken, the first prompt is sent again');
});

test('011 T012 FR-006: fromHost turns Codex\'s recorded payloads into the shape the hook decides on', async () => {
  const { fromHost } = await hosts();
  const dir = '/work/repo';
  const launch = fromHost('codex', fixture('PreToolUse-spawn_agent-main', dir));
  assert.equal(launch.tool_name, 'Agent');
  assert.equal(launch.tool_input.subagent_type, 'prober');
  assert.equal(launch.tool_input.prompt, 'PROBE-SUBTASK run it');
  assert.equal(fromHost('codex', fixture('PostToolUse-multi_agent_v1wait_agent-main', dir)).tool_name, 'Agent', 'the wait is where a launch returns');
  assert.equal(fromHost('codex', fixture('PostToolUse-spawn_agent-main', dir)).tool_name, 'spawn_agent', 'the launch itself returns before the agent ran');
  const patch = fromHost('codex', fixture('PreToolUse-Bash-sub', dir));
  assert.equal(patch.tool_name, 'Edit', 'a patch sent through the shell tool is a write');
  assert.deepEqual(patch.tool_input.file_paths, ['a1.txt']);
  assert.equal(patch.agent_type, 'prober');
  const stop = fixture('SubagentStop-sub', dir);
  assert.deepEqual(fromHost('codex', stop), stop, 'a stop is already in the hook\'s shape');
  const typed = fixture('UserPromptSubmit-main', dir);
  assert.deepEqual(fromHost('codex', typed), typed, 'a prompt that is no team command is left as it is');
  const impl = fromHost('codex', { ...typed, prompt: '$speckit-implement' });
  assert.equal(impl.hook_event_name, 'UserPromptExpansion');
  assert.equal(impl.command_name, 'speckit-implement');
  const team = fromHost('codex', { ...typed, prompt: '$speckit-team --team test-writer,implementer add sum()' });
  assert.equal(team.command_name, 'speckit-team');
  assert.equal(team.command_args, '--team test-writer,implementer add sum()');
  // A role's own first prompt is its launch message, never a typed command.
  const sub = fixture('UserPromptSubmit-sub', dir, { prompt: '$speckit-implement' });
  assert.equal(fromHost('codex', sub).hook_event_name, 'UserPromptSubmit');
  for (const junk of [{}, { hook_event_name: 'PreToolUse' }, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: null }, { hook_event_name: 'PreToolUse', tool_name: 'spawn_agent', tool_input: 'x' }]) {
    assert.doesNotThrow(() => fromHost('codex', junk), JSON.stringify(junk));
  }
});

// #541: Codex's payload does not name the shell, and on Windows it runs a role's command in PowerShell (research.md
// R9): the edge marks a shell command there, and only there, so scope reads it with PowerShell's words.
test('#541: fromHost marks a Codex shell command as PowerShell\'s on Windows and leaves it unmarked elsewhere and on Claude Code', async () => {
  const { fromHost } = await hosts();
  const dir = '/work/repo';
  const shell = fixture('PreToolUse-Bash-sub', dir, { tool_input: { command: 'Set-Content src/a.js x' } });
  assert.equal(fromHost('codex', shell, 'win32').tool_shell, 'powershell');
  assert.equal(fromHost('codex', shell, 'win32').tool_input.command, 'Set-Content src/a.js x', 'the command is passed as it is');
  for (const platform of ['linux', 'darwin']) assert.equal(fromHost('codex', shell, platform).tool_shell, undefined, platform);
  assert.equal(fromHost('claude', shell, 'win32').tool_shell, undefined, 'Claude Code\'s Bash tool is bash on every OS');
  assert.equal(fromHost('codex', fixture('PreToolUse-Bash-sub', dir), 'win32').tool_name, 'Edit', 'a patch through the shell is still read as a patch');
  // Through the hook on Windows: the edge's mark reaches scope, which refuses a PowerShell write outside the lane.
  if (process.platform === 'win32') {
    const hook = teamCopy();
    const { dir: d, write } = repo();
    write('test/a.test.js', 'x');
    recordPass(d);
    const who = { agent_type: 'implementer', agent_id: 'implementer-1', session_id: 's1', permission_mode: 'default' };
    const out = json(raw(d, ROLE, payload(d, { ...who, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'Set-Content test/a.test.js x' } }), hook));
    assert.match(deniedBy(out) ?? '', /implementer may not change tests: test\/a\.test\.js/);
  }
});

test('011 T012 FR-008: patchPaths reads every file a patch adds, updates, deletes or moves, and null for what is no patch', async () => {
  const { patchPaths } = await hosts();
  assert.deepEqual(patchPaths(PATCH('*** Add File: src/a.js', '+x', '*** Update File: test/b.test.js', '*** Move to: test/c.test.js', '@@', '-y', '+z', '*** Delete File: docs/old.md')),
    ['src/a.js', 'test/b.test.js', 'test/c.test.js', 'docs/old.md']);
  assert.deepEqual(patchPaths(PATCH('*** Add File: a b/c.js', '+x').replace(/\n/g, '\r\n')), ['a b/c.js']);
  // Never fewer files than Codex would write: a header with other spacing still counts, and a *** line this cannot
  // read makes the whole patch unreadable. A + line that merely contains *** is content.
  assert.deepEqual(patchPaths(PATCH('  *** Add File: src/indented.js  ', '+x', '*** Update File: a.js', '@@', '+*** Add File: not/a/header.js', '*** End of File')), ['src/indented.js', 'a.js']);
  for (const not of ['', 'echo hi', '*** Add File: a.js\n+x', PATCH(), PATCH('+x'), null, 7, {},
    PATCH('*** Add File: a.js', '+x', '*** Add File:nospace.js', '+y'), PATCH('*** Add File: a.js', '+x', '*** add file: lower.js', '+y'),
    PATCH('*** Add File: a.js', '+x', '*** Rename File: b.js'), PATCH('*** Add File: ', '+x')]) assert.equal(patchPaths(not), null, JSON.stringify(not));
});

test('011 T012 FR-008 US1-2: a Codex patch is checked path by path, as the apply_patch tool and through the shell tool', () => {
  const hook = teamCopy();
  const { dir } = repo();
  recordPass(dir);
  const call = (role, id, tool_name, tool_input) => json(raw(dir, ROLE, JSON.stringify(fixture('PreToolUse-Bash-sub', dir, { agent_type: role, agent_id: id, tool_name, tool_input })), hook));
  const mixed = PATCH('*** Add File: test/a.test.js', '+x', '*** Add File: src/main/New.java', '+x', '*** Update File: test/b.test.js', '@@', '+y');
  const tests = PATCH('*** Add File: test/a.test.js', '+x', '*** Update File: test/b.test.js', '@@', '+y');
  // Through the shell tool, as recorded.
  assert.match(deniedBy(call('test-writer', 't1', 'Bash', { command: heredoc(mixed) })) ?? '', /src\/main\/New\.java/);
  assert.equal(call('test-writer', 't1', 'Bash', { command: heredoc(tests) }), null);
  assert.match(deniedBy(call('implementer', 'i1', 'Bash', { command: heredoc(tests) })) ?? '', /may not change tests/);
  // As the tool, whichever field carries the patch.
  for (const input of [mixed, { input: mixed }, { patch: mixed }, { command: mixed }]) {
    assert.match(deniedBy(call('test-writer', 't1', 'apply_patch', input)) ?? '', /src\/main\/New\.java/, JSON.stringify(input).slice(0, 40));
  }
  assert.equal(call('test-writer', 't1', 'apply_patch', { input: tests }), null);
});

test('011 T012: a patch or a write payload Codex sends in a shape the edge cannot read is refused for a team role, never passed', () => {
  const hook = teamCopy();
  const { dir } = repo();
  recordPass(dir);
  const call = (who, tool_name, tool_input) => json(raw(dir, ROLE, JSON.stringify(fixture('PreToolUse-Bash-sub', dir, { ...who, tool_name, tool_input })), hook));
  const writer = { agent_type: 'test-writer', agent_id: 't1' };
  const trailing = `${heredoc(PATCH('*** Add File: test/a.test.js', '+x'))}\nrm -rf src`;
  const ok = PATCH('*** Add File: test/a.test.js', '+x');
  // A shell would run more than the patch in each of these, so none is read as one (security review, 2026-11-29).
  const shellCases = [
    ['an unquoted here-document, whose body the shell expands', `apply_patch <<EOF\n${PATCH('*** Add File: test/a.test.js', '+$(rm -rf src)')}EOF`],
    ['a here-document that strips tabs', `apply_patch <<-'EOF'\n${ok}EOF`],
    ['a delimiter line before the end, with a command after it', `apply_patch <<'EOF'\n${ok}EOF\nrm -rf src\nEOF`],
    ['a double-quoted argument, which the shell expands', `apply_patch "${PATCH('*** Add File: test/a.test.js', '+$(rm -rf src)')}"`],
    ['two arguments', `apply_patch '${ok}' 'more'`],
    ['a patch with a *** line the edge cannot read', heredoc(PATCH('*** Add File: test/a.test.js', '+x', '*** Add File:src/main/Hidden.java', '+y'))],
  ];
  for (const [name, command] of shellCases) {
    const out = call(writer, 'Bash', { command });
    assert.match(deniedBy(out) ?? '', /could not be read/, `${name}: ${JSON.stringify(out)}`);
  }
  // One single-quoted argument is literal in every shell: read, and held to the lane like any patch.
  assert.equal(call(writer, 'Bash', { command: `apply_patch '${ok}'` }), null);
  assert.match(deniedBy(call(writer, 'Bash', { command: `apply_patch '${PATCH('*** Add File: src/main/New.java', '+x')}'` })) ?? '', /src\/main\/New\.java/);
  for (const [name, tool, input] of [['a patch with a command after it', 'Bash', { command: trailing }], ['an apply_patch call with no patch in it', 'Bash', { command: 'apply_patch --help' }],
    ['a tool call that is no patch', 'apply_patch', { input: 'not a patch' }], ['a tool call with no input', 'apply_patch', {}], ['a tool call whose input is a number', 'apply_patch', 7]]) {
    const out = call(writer, tool, input);
    assert.match(deniedBy(out) ?? '', /could not be read/, `${name}: ${JSON.stringify(out)}`);
    assert.match(deniedBy(out), /test-writer/);
    assert.equal(call({ agent_type: 'explorer', agent_id: 'x1' }, tool, input), null, `${name}: an agent the team does not know is left alone`);
  }
});

test('011 T012 FR-010 FR-027 US1-6: a Codex launch is the Agent launch the gate reads, and a team role is never started from a forked conversation', () => {
  const hook = teamCopy();
  const spawn = (dir, tool_input, over = {}) => JSON.stringify(fixture('PreToolUse-spawn_agent-main', dir, { tool_input, ...over }));
  const a = repo(); const b = repo();
  const prompt = 'Team: test-writer, implementer\nUnbuilt: T003\nGo.';
  const viaCodex = raw(a.dir, ROLE, spawn(a.dir, { agent_type: 'test-writer', message: prompt, task_name: 'tw' }), hook);
  const viaClaude = raw(b.dir, ['gate'], JSON.stringify({ ...fixture('PreToolUse-spawn_agent-main', b.dir), tool_name: 'Agent', tool_input: { subagent_type: 'test-writer', prompt } }));
  assert.equal(viaCodex.stdout, viaClaude.stdout);
  assert.deepEqual(stateFiles(a.dir), stateFiles(b.dir));
  const team = (dir) => JSON.parse(fs.readFileSync(path.join(dir, '.git', 'speckit-team', 'team', fs.readdirSync(path.join(dir, '.git', 'speckit-team', 'team'))[0]), 'utf8'));
  assert.deepEqual(team(a.dir).roles, team(b.dir).roles, 'the Team line was read from the message');
  const { dir } = repo();
  const forked = json(raw(dir, ROLE, spawn(dir, { agent_type: 'implementer', message: 'Go.', fork_context: true }), hook));
  assert.match(deniedBy(forked) ?? '', /starts from its prompt, not from this conversation/);
  assert.equal(raw(dir, ROLE, spawn(dir, { agent_type: 'explorer', message: 'Look.', fork_context: true }), hook).stdout, '', 'another agent may fork');
  const untyped = json(raw(dir, ROLE, spawn(dir, { message: 'Carry on.' }, { agent_type: 'implementer', agent_id: 'i1' }), hook));
  assert.match(deniedBy(untyped) ?? '', /starts from its prompt, not from this conversation/, 'a team role may not clone itself with its history');
});

test('011 T012 FR-012 FR-027: a typed $speckit-implement is stopped before the audit passed, and a typed $speckit-team records its roles', () => {
  const hook = teamCopy();
  const typed = (dir, prompt) => JSON.stringify(fixture('UserPromptSubmit-main', dir, { prompt }));
  const claude = (dir, command_name, command_args) => JSON.stringify({ ...fixture('UserPromptSubmit-main', dir), hook_event_name: 'UserPromptExpansion', command_name, command_args, prompt: `/${command_name} ${command_args}` });
  const a = repo(); const b = repo();
  const stopped = raw(a.dir, ROLE, typed(a.dir, '$speckit-implement'), hook);
  assert.equal(json(stopped)?.decision, 'block', stopped.stdout);
  assert.equal(stopped.stdout, raw(b.dir, ['gate'], claude(b.dir, 'speckit-implement', '')).stdout);
  recordPass(a.dir);
  assert.equal(raw(a.dir, ROLE, typed(a.dir, '$speckit-implement'), hook).stdout, '', 'after the audit passed it goes through');
  const c = repo(); const d = repo();
  raw(c.dir, ROLE, typed(c.dir, '$speckit-team --team test-writer,implementer add sum()'), hook);
  raw(d.dir, ['gate'], claude(d.dir, 'speckit-team', '--team test-writer,implementer add sum()'));
  const choice = (dir) => { const f = path.join(dir, '.git', 'speckit-team', 'choice'); return JSON.parse(fs.readFileSync(path.join(f, fs.readdirSync(f)[0]), 'utf8')).typed; };
  assert.deepEqual(choice(c.dir), ['test-writer', 'implementer']);
  assert.deepEqual(choice(c.dir), choice(d.dir));
});

test('011 T012: what the team\'s hooks said inside a role reaches the main session when its wait returns', () => {
  const hook = teamCopy();
  const notice = (dir, session) => { const f = path.join(dir, '.git', 'speckit-team', 'notices', `${session}.jsonl`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, `${JSON.stringify({ agent: 'implementer', at: 'now', text: 'Lane check: left x.js behind' })}\n`); };
  const a = repo(); const b = repo();
  const wait = fixture('PostToolUse-multi_agent_v1wait_agent-main', a.dir);
  notice(a.dir, wait.session_id); notice(b.dir, wait.session_id);
  const viaCodex = json(raw(a.dir, ROLE, JSON.stringify(wait), hook));
  const viaClaude = json(raw(b.dir, ['relay'], JSON.stringify({ ...fixture('PostToolUse-multi_agent_v1wait_agent-main', b.dir), tool_name: 'Agent' })));
  assert.match(viaCodex?.hookSpecificOutput?.additionalContext ?? '', /Lane check: left x\.js behind/);
  assert.deepEqual(viaCodex, viaClaude);
});

// ---- 011 T014, FR-009: tools outside a role's lane, and a call with no identity while a role runs --------
test('011 T014 FR-009 US1-5: role refuses a team role any tool that is not on its tools line, before any other rule', () => {
  const hook = teamCopy();
  const { dir } = repo();
  recordPass(dir);
  const call = (who, tool_name, tool_input = {}) => json(raw(dir, ROLE, JSON.stringify(fixture('PreToolUse-Bash-sub', dir, { ...who, tool_name, tool_input })), hook));
  const auditor = { agent_type: 'spec-auditor', agent_id: 'a1' };
  const implementer = { agent_type: 'implementer', agent_id: 'i1' };
  const tests = PATCH('*** Add File: test/a.test.js', '+x');
  // A read-only role: no tool server, no patch, no launch; its shell stays.
  for (const [tool, input] of [['mcp__files__write_file', { path: 'x' }], ['apply_patch', { input: tests }], ['spawn_agent', { agent_type: 'explorer', message: 'look' }], ['web_search', { query: 'x' }]]) {
    const out = call(auditor, tool, input);
    assert.match(deniedBy(out) ?? '', /spec-auditor may not (use|patch files)/, `${tool}: ${JSON.stringify(out)}`);
    assert.match(deniedBy(out), /its tools are Bash, Read/);
  }
  assert.equal(call(auditor, 'Bash', { command: 'git status --short' }), null);
  // A writing role: the tool server only.
  assert.match(deniedBy(call(implementer, 'mcp__files__write_file', { path: 'src/x.js' })) ?? '', /implementer may not use mcp__files__write_file: its tools are Bash, Edit, Read, Write/);
  assert.equal(call(implementer, 'apply_patch', { input: PATCH('*** Add File: src/main/New.java', '+x') }), null);
  assert.equal(call(implementer, 'Bash', { command: 'npm test' }), null);
  // Polling a running command is the shell tool's own continuation. Typing into one is not: what the text does
  // depends on the process reading it, which no rule can know, so a team role may not (security review, 2026-11-29).
  for (const who of [implementer, auditor]) {
    assert.equal(call(who, 'write_stdin', { session_id: 3, chars: '' }), null, 'a poll');
    assert.equal(call(who, 'write_stdin', { session_id: 'exec-3', yield_time_ms: 1000 }), null, 'a poll with a session name');
    for (const chars of ['npm test\n', 'echo x > src/main/App.java\n', '\n', 'y']) {
      assert.match(deniedBy(call(who, 'write_stdin', { session_id: 3, chars })) ?? '', /may not type into a running command/, JSON.stringify(chars));
    }
    // Input in a shape the edge does not know is never read as a poll.
    for (const input of [{ session_id: 3, chars: 7 }, { session_id: 3, chars: ['rm'] }, { session_id: 3, text: 'rm -rf src' }, 'rm -rf src', null]) {
      assert.match(deniedBy(call(who, 'write_stdin', input)) ?? '', /could not be read/, JSON.stringify(input));
    }
  }
  assert.equal(call({ agent_type: 'explorer', agent_id: 'x1' }, 'write_stdin', { session_id: 3, chars: 'ls\n' }), null, 'an agent the team does not know is left alone');
  // Before the audit passed the tool refusal still comes first, and names the tool, not the gate.
  const b = repo();
  const early = json(raw(b.dir, ROLE, JSON.stringify(fixture('PreToolUse-Bash-sub', b.dir, { ...implementer, tool_name: 'mcp__files__write_file', tool_input: {} })), hook));
  assert.match(deniedBy(early) ?? '', /may not use mcp__files__write_file/);
  // An agent the team does not know keeps every tool.
  assert.equal(call({ agent_type: 'explorer', agent_id: 'x1' }, 'mcp__files__write_file', { path: 'x' }), null);
});

test('011 T014: while a team role runs, a shell or write call that names no agent is refused, and after its stop it is not', () => {
  const hook = teamCopy();
  const { dir } = repo();
  recordPass(dir);
  const main = (tool_name, tool_input) => { const p = fixture('PreToolUse-Bash-sub', dir, { tool_name, tool_input }); delete p.agent_type; delete p.agent_id; return json(raw(dir, ROLE, JSON.stringify(p), hook)); };
  const sub = (name, over = {}) => raw(dir, ROLE, JSON.stringify(fixture(name, dir, { agent_type: 'implementer', ...over })), hook);
  assert.equal(main('Bash', { command: 'git status' }), null, 'nothing runs yet');
  sub('SubagentStart-sub');
  // Everything that could act is refused, not only the shell and the patch (security review, 2026-11-29).
  for (const [tool, input] of [['Bash', { command: 'git status' }], ['apply_patch', { input: PATCH('*** Add File: notes.md', '+x') }],
    ['mcp__files__write_file', { path: 'x' }], ['write_stdin', { session_id: 3, chars: 'rm -rf src\n' }], ['web_search', { query: 'x' }], ['some_new_tool', {}]]) {
    assert.match(deniedBy(main(tool, input)) ?? '', /implementer is running.*names no agent/s, tool);
  }
  // Talking to the role, looking at it and launching another are not its work.
  for (const tool of ['multi_agent_v1send_input', 'multi_agent_v1close_agent', 'multi_agent_v1resume_agent']) assert.equal(main(tool, { target: 'x' }), null, tool);
  // The role's own calls, which do name it, are judged by its rules as before.
  assert.equal(json(sub('PreToolUse-Bash-sub', { tool_name: 'Bash', tool_input: { command: 'npm test' } })), null);
  // Waiting for it is not work.
  assert.equal(main('multi_agent_v1wait_agent', { targets: ['x'], timeout_ms: 1000 }), null);
  sub('SubagentStop-sub', { last_assistant_message: 'Done.\nRESULT: GREEN' });
  assert.equal(main('Bash', { command: 'git status' }), null, 'after the stop the main session works again');
  // A record whose stop never came is dropped when the wait for that agent returns it as finished, and only then:
  // a wait that timed out, one that names another agent, and one a role itself made leave it (security review).
  sub('SubagentStart-sub');
  const id = fixture('SubagentStart-sub', dir).agent_id;
  const waited = (response, over = {}) => raw(dir, ROLE, JSON.stringify(fixture('PostToolUse-multi_agent_v1wait_agent-main', dir, { tool_input: { targets: [id], timeout_ms: 1000 }, tool_response: JSON.stringify(response), ...over })), hook);
  const blocked = () => /is running/.test(deniedBy(main('Bash', { command: 'git status' })) ?? '');
  waited({ status: {}, timed_out: true });
  assert.ok(blocked(), 'a wait that timed out');
  waited({ status: { someone_else: { completed: 'x' } }, timed_out: false });
  assert.ok(blocked(), 'a wait that another agent finished');
  waited({ status: { [id]: { completed: 'Done.' } }, timed_out: false }, { agent_type: 'implementer', agent_id: 'other' });
  assert.ok(blocked(), 'a wait a team role made');
  raw(dir, ROLE, JSON.stringify(fixture('PostToolUse-multi_agent_v1wait_agent-main', dir, { tool_input: { targets: [id] }, tool_response: 'not json' })), hook);
  assert.ok(blocked(), 'a wait whose answer cannot be read');
  waited({ status: { [id]: { completed: 'Done.\nRESULT: GREEN' } }, timed_out: false });
  assert.equal(main('Bash', { command: 'git status' }), null, 'the wait returned that agent as finished');
});

// ---- 011 T024, US5: the fast track on Codex -----------------------------------------------------------------
test('011 T024 US5-1 US5-2 US5-3: patcher on Codex is held to the budget and the history commands, and its shell command runs as written', () => {
  const hook = teamCopy();
  const { dir } = repo();
  const as = (tool_name, tool_input) => fixture('PreToolUse-Bash-sub', dir, { agent_type: 'patcher', agent_id: 'p1', permission_mode: 'bypassPermissions', tool_name, tool_input });
  const call = (tool_name, tool_input) => json(raw(dir, ROLE, JSON.stringify(as(tool_name, tool_input)), hook));
  assert.equal(call('Bash', { command: 'git status --short' }), null, 'the first call starts the run');
  const three = PATCH('*** Add File: src/a.js', '+x', '*** Add File: src/b.js', '+x', '*** Add File: src/c.js', '+x');
  assert.match(deniedBy(call('apply_patch', { input: three })) ?? '', /Fast-track budget exceeded: this call names 3 production files/);
  assert.match(deniedBy(call('Bash', { command: `apply_patch <<'EOF'\n${three}EOF` })) ?? '', /this call names 3 production files/, 'the same patch through the shell tool');
  assert.equal(call('apply_patch', { input: PATCH('*** Add File: src/a.js', '+x', '*** Add File: test/a.test.js', '+x') }), null);
  assert.match(deniedBy(call('Bash', { command: 'git push origin main' })) ?? '', /patcher may not run git push/);
  assert.match(deniedBy(call('apply_patch', { input: PATCH('*** Update File: .specify/memory/constitution.md', '@@', '+x') })) ?? '', /protected path/);
  // Q1: on Claude Code the command is rewritten to switch git's network transports off; Codex ignores a rewrite, so
  // none is sent and the command runs as written. GUARDRAILS lists the switch as weaker there.
  const claude = json(raw(dir, ['patch'], JSON.stringify(as('Bash', { command: 'npm test' }))));
  assert.match(claude?.hookSpecificOutput?.updatedInput?.command ?? '', /^export GIT_CONFIG_COUNT=/, 'precondition: Claude Code gets the rewrite');
  assert.equal(raw(dir, ROLE, JSON.stringify(as('Bash', { command: 'npm test' })), hook).stdout, '');
});

// ---- 011 T026, FR-011, FR-014: the evidence behind Codex's column of GUARDRAILS -------------------------------
// Every role, every command of its frontmatter: through `role` on a Codex payload it decides as the command itself
// decides on Claude Code's payload, in a twin repo with the same history. A patch stands for the write tools, a
// redirection for a shell write; a role with no write tool is refused the patch by its tools line (T014).
test('011 T026 FR-011: on Codex each role\'s own commands decide as they do on Claude Code, for a patch, a shell write and a stop', () => {
  const hook = teamCopy();
  const m = manifestFromAgents();
  const paths = ['src/main/New.java', 'test/new.test.js', 'specs/001-demo/plan.md', 'README.md', '.specify/memory/constitution.md'];
  const words = { 'test-writer': 'RED', implementer: 'RESULT: GREEN', 'spec-auditor': 'VERDICT: PASS', 'spec-gatekeeper': 'APPROVED', 'security-reviewer': 'VERDICT: PASS', 'load-tester': 'PASS', patcher: 'DONE' };
  for (const [role, def] of Object.entries(m.roles)) {
    const a = repo(); const b = repo();
    recordPass(a.dir); recordPass(b.dir);
    const who = { agent_type: role, agent_id: `${role}-1`, session_id: 's1', permission_mode: 'default' };
    const pre = def.hooks.PreToolUse.filter((e) => e.matcher !== 'SubagentHandback');
    const direct = (dir, entries, p) => { for (const e of entries) { const out = json(raw(dir, e.args, payload(dir, { ...who, ...p }))); if (deniedBy(out)) return deniedBy(out); } return null; };
    const through = (dir, p) => deniedBy(json(raw(dir, ROLE, payload(dir, { ...who, ...p }), hook)));
    const matching = (tool) => pre.filter((e) => new RegExp(`^(?:${e.matcher})$`).test(tool));
    for (const rel of paths) {
      if (def.tools.includes('Edit')) {
        const viaCodex = through(a.dir, { hook_event_name: 'PreToolUse', tool_name: 'apply_patch', tool_input: { input: PATCH(`*** Add File: ${rel}`, '+x') } });
        const viaClaude = direct(b.dir, matching('Edit'), { hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(b.dir, rel) } });
        assert.equal(viaCodex?.split(a.dir).join('') ?? null, viaClaude?.split(b.dir).join('') ?? null, `${role} patching ${rel}`);
      }
      const command = `echo x > ${rel}`;
      const viaCodex = through(a.dir, { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });
      const viaClaude = direct(b.dir, matching('Bash'), { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command } });
      assert.equal(viaCodex, viaClaude, `${role} running ${command}`);
    }
    // The stop: a report without the role's word, then one with it.
    for (const message of ['Finished.', `Finished.\n${words[role] ?? 'READY FOR PLAN'}`]) {
      const stop = { hook_event_name: 'SubagentStop', last_assistant_message: message };
      const viaCodex = json(raw(a.dir, ROLE, payload(a.dir, { ...who, ...stop }), hook));
      let viaClaude = null;
      for (const e of def.hooks.Stop) { const out = json(raw(b.dir, e.args, payload(b.dir, { ...who, ...stop }))); if (out?.decision === 'block') { viaClaude = out; break; } }
      assert.equal(viaCodex?.decision ?? null, viaClaude?.decision ?? null, `${role} stopping on "${message.split('\n').at(-1)}"`);
      assert.equal(viaCodex?.reason?.split(a.dir).join('') ?? null, viaClaude?.reason?.split(b.dir).join('') ?? null, `${role}: the same reason`);
    }
  }
});
// The commands a skill or a role runs from its shell answer on stdout and read no payload: naming the host changes
// nothing they print.
test('011 T026: the hook\'s shell commands print the same with the host named', () => {
  const hook = teamCopy();
  const { dir, write } = repo();
  write('.specify/projects/demo/instructions.md', 'Use tabs.\n');
  // Spec Kit's skill in Claude Code's place, which `phase` reads on Codex too when Codex's own place has none.
  write('.claude/skills/speckit-analyze/SKILL.md', '---\nname: speckit-analyze\n---\n\n## Outline\n\n1. Analyze.\n');
  const cli = (args) => { const r = spawnSync(process.execPath, [hook, ...args], { cwd: dir, encoding: 'utf8' }); return `${r.status}\n${r.stdout}\n${r.stderr}`; };
  for (const args of [['project', 'demo'], ['project'], ['project', 'nosuch'], ['decisions', '--recommended'], ['clarifications', '--recommended'], ['phase', 'analyze'], ['phase', 'nosuch'], ['audit']]) {
    for (const host of ['codex', 'antigravity']) assert.equal(cli(['--host', host, ...args]), cli(args), `${host}: ${args.join(' ')}`);
  }
  const probe = (args) => spawnSync(process.execPath, [hook, ...args], { cwd: dir, encoding: 'utf8' });
  const plain = probe(['probe']);
  for (const host of ['codex', 'antigravity']) {
    const named = probe(['--host', host, 'probe']);
    assert.equal(named.status, plain.status, host);
    assert.equal(named.stdout.replace(/[\d.]+/g, 'N'), plain.stdout.replace(/[\d.]+/g, 'N'), `${host}: probe prints its reading in the same form`);
  }
});

// ---- 011 T026, constitution II: a team mode whose rules Codex cannot hold is refused, not run unguarded ---------
test('011 T026: on Codex a typed --team skill-agents or --team hybrid is stopped with the reason, and the other teams go through', () => {
  const hook = teamCopy();
  const { dir } = repo();
  const typed = (prompt) => raw(dir, ROLE, JSON.stringify(fixture('UserPromptSubmit-main', dir, { prompt })), hook);
  for (const mode of ['skill-agents', 'hybrid']) {
    const out = json(typed(`$speckit-team --team ${mode} add a sum function`));
    assert.equal(out?.decision, 'block', mode);
    assert.match(out.reason, new RegExp(`--team ${mode} is not available on codex`), mode);
    assert.doesNotMatch(out.reason, /node install\.mjs/, 'not the missing role skills message: nothing the user can install helps');
  }
  for (const prompt of ['$speckit-team add a sum function', '$speckit-team --team build add a sum function', '$speckit-team --team noagents add a sum function']) {
    assert.notEqual(json(typed(prompt))?.decision, 'block', prompt);
  }
});

// ---- Security review of the pushed branch, 2026-11-29: three ways past the reader -----------------------------
// 1. Codex applies a patch from more shell forms than the one this reads (another name, after a cd, inside a shell
//    wrapper). Anything that mentions the patch command and is not exactly the form read is unreadable, never a
//    plain command for the shell judge, which does not know the command writes files.
test('011 security: a shell command that mentions apply_patch in any form but the one read is refused for a role, never judged as a plain command', async () => {
  const { fromHost } = await hosts();
  const dir = '/work/repo';
  const bash = (command) => fromHost('codex', fixture('PreToolUse-Bash-sub', dir, { tool_input: { command } }));
  const patch = PATCH('*** Add File: src/main/New.java', '+x');
  assert.deepEqual(bash(`applypatch <<'EOF'\n${patch}EOF`).tool_input, { file_paths: ['src/main/New.java'] }, 'the other name Codex accepts, in the form read');
  for (const command of [`cd src && apply_patch <<'EOF'\n${patch}EOF`, `bash -lc "apply_patch <<'EOF'\n${patch}EOF"`, `cd src && applypatch <<'EOF'\n${patch}EOF`,
    `true; apply_patch '${patch}'`, `env X=1 apply_patch <<'EOF'\n${patch}EOF`,
    // The name hidden from a reader of the text by quotes or a backslash, which the shell takes out before it runs it.
    `ap"ply"_patch <<'EOF'\n${patch}EOF`, `'apply'_patch <<'EOF'\n${patch}EOF`, `apply\\_patch <<'EOF'\n${patch}EOF`, `"applypatch" <<'EOF'\n${patch}EOF`]) {
    assert.equal(typeof bash(command).host_unreadable, 'string', command.split('\n')[0]);
  }
  assert.equal(bash('git status --short').host_unreadable, undefined, 'a command that names no patch stays the shell judge\'s');
  // Through the hook: test-writer cannot reach production code by putting a cd ahead of the patch.
  const hook = teamCopy();
  const r = repo();
  recordPass(r.dir);
  const out = json(raw(r.dir, ROLE, JSON.stringify(fixture('PreToolUse-Bash-sub', r.dir, { agent_type: 'test-writer', agent_id: 't1', tool_input: { command: `cd src && apply_patch <<'EOF'\n${patch}EOF` } })), hook));
  assert.match(deniedBy(out) ?? '', /cannot be checked/);
});
// 2. A shell or patch call may name the folder it runs in. A patch's paths are relative to it, so they are resolved
//    against it; a command run from inside the session's folder is judged from there; from anywhere else it is
//    unreadable, since the hook finds its repository from the folder.
test('011 security: a call that names its own working folder is judged from that folder, and refused for a role when the folder is outside the session\'s', async () => {
  const { fromHost } = await hosts();
  const r = repo();
  const dir = r.dir;
  const inside = fromHost('codex', fixture('PreToolUse-Bash-sub', dir, { tool_name: 'apply_patch', tool_input: { input: PATCH('*** Add File: a.test.js', '+x'), workdir: 'src' } }));
  assert.deepEqual(inside.tool_input.file_paths, [path.resolve(dir, 'src', 'a.test.js')]);
  // A shell command from another folder, even one inside the session's, is unreadable: its folder never becomes the
  // folder the hook finds its repository from, where a nested repository would be judged with no record at all.
  const cmd = fromHost('codex', fixture('PreToolUse-Bash-sub', dir, { tool_input: { command: 'echo x > New.java', workdir: path.join(dir, 'src', 'main') } }));
  assert.equal(cmd.cwd, dir, 'the session folder stays the folder the hook reads');
  assert.equal(typeof cmd.host_unreadable, 'string');
  const same = fromHost('codex', fixture('PreToolUse-Bash-sub', dir, { tool_input: { command: 'ls', workdir: dir } }));
  assert.equal(same.cwd, dir);
  for (const workdir of [os.tmpdir(), '..', path.join(dir, '..')]) {
    assert.equal(typeof fromHost('codex', fixture('PreToolUse-Bash-sub', dir, { tool_input: { command: 'echo x > f', workdir } })).host_unreadable, 'string', workdir);
    assert.equal(typeof fromHost('codex', fixture('PreToolUse-Bash-sub', dir, { tool_name: 'apply_patch', tool_input: { input: PATCH('*** Add File: specs/x.md', '+x'), workdir } })).host_unreadable, 'string', workdir);
  }
  assert.equal(typeof fromHost('codex', fixture('PreToolUse-Bash-sub', dir, { tool_input: { command: 'ls', workdir: 7 } })).host_unreadable, 'string', 'a folder that is not text');
  // Through the hook: a patch into specs/ by name, run from another folder, is not product-owner's lane; and a
  // production file written from src/main by a test-writer is refused as from the root.
  const hook = teamCopy();
  recordPass(dir);
  const as = (role, over) => JSON.stringify(fixture('PreToolUse-Bash-sub', dir, { agent_type: role, agent_id: `${role}-1`, ...over }));
  assert.match(deniedBy(json(raw(dir, ROLE, as('product-owner', { tool_name: 'apply_patch', tool_input: { input: PATCH('*** Add File: specs/x.md', '+x'), workdir: os.tmpdir() } }), hook))) ?? '', /cannot be checked/);
  assert.match(deniedBy(json(raw(dir, ROLE, as('test-writer', { tool_name: 'apply_patch', tool_input: { input: PATCH('*** Add File: New.java', '+x'), workdir: 'src/main' } }), hook))) ?? '', /test-writer/);
  assert.equal(json(raw(dir, ROLE, as('test-writer', { tool_name: 'apply_patch', tool_input: { input: PATCH('*** Add File: new.test.js', '+x'), workdir: 'test' } }), hook)), null);
  // A repository nested in the session's has no audit record and no Spec Kit folder: a command run from it is refused
  // all the same, since the hook still reads the session's.
  fs.mkdirSync(path.join(dir, 'nested'));
  initRepo(path.join(dir, 'nested'));
  assert.match(deniedBy(json(raw(dir, ROLE, as('test-writer', { tool_input: { command: 'echo x > ../src/main/New.java', workdir: 'nested' } }), hook))) ?? '', /cannot be checked/);
});
// 3. While a role runs, a call with no agent passes only for the tools that launch, wait for and message an agent,
//    by their exact names: another tool whose name merely ends like one is refused with the rest.
test('011 security: while a role runs, only the agent tools by their exact names pass without an agent, not a tool whose name ends like one', () => {
  const hook = teamCopy();
  const { dir } = repo();
  raw(dir, ROLE, payload(dir, { session_id: 's1', hook_event_name: 'SubagentStart', agent_type: 'architect', agent_id: 'ar1' }), hook);
  const main = (tool_name) => json(raw(dir, ROLE, payload(dir, { session_id: 's1', hook_event_name: 'PreToolUse', tool_name, tool_input: {} }), hook));
  for (const name of ['mcp__other__send_message', 'x.wait', 'my-spawn_agent', 'evil_wait_agent', 'multi_agent_v2__close_agent']) assert.match(deniedBy(main(name)) ?? '', /is running/, name);
  for (const name of ['multi_agent_v1wait_agent', 'wait_agent', 'spawn_agent', 'multi_agent_v1spawn_agent', 'send_input', 'close_agent']) assert.doesNotMatch(deniedBy(main(name)) ?? '', /is running/, name);
});

// 4. Measured on Codex 0.166.0 (test/e2e-codex.test.mjs, 011 T038): the folder a shell call names for itself arrives
//    as the payload's cwd, and the hook finds its repository from cwd. A role could so pick the repository it is
//    judged in: a nested one with no audit record and no lane, or a folder that is no repository at all.
test('011 security: on Codex a role is judged in the folder it started in, whatever folder a later call says it runs in', () => {
  const hook = teamCopy();
  const { dir } = repo();
  recordPass(dir);
  const who = { agent_type: 'test-writer', agent_id: 'tw-pin-1' };
  const from = (cwd, over) => JSON.stringify({ ...fixture('PreToolUse-Bash-sub', dir, { ...who, ...over }), cwd });
  const target = path.join(dir, 'src', 'main', 'New.java').replaceAll('\\', '/');
  fs.mkdirSync(path.join(dir, 'nested'));
  initRepo(path.join(dir, 'nested'));
  // A team role the hook did not see start has only the payload's folder to go by, which the role chooses: every
  // call of it is refused, from the nested repository, from the session's own folder, with a note that cannot be
  // read. An agent the team does not know is left alone, as everywhere.
  const unseen = (text) => json(raw(dir, ROLE, text, hook, { seen: false }));
  for (const cwd of [path.join(dir, 'nested'), dir]) {
    assert.match(deniedBy(unseen(from(cwd, { tool_input: { command: `echo x > ${target}` } }))) ?? '', /cannot be checked: the team's hooks did not see test-writer start/, cwd);
  }
  const note = path.join(path.dirname(hook), 'speckit-agents.starts', 'tw-pin-1.json');
  fs.mkdirSync(path.dirname(note), { recursive: true });
  for (const bad of ['{ not json', '[]', '{"cwd":7}', '{}']) {
    fs.writeFileSync(note, bad);
    assert.match(deniedBy(unseen(from(dir, { tool_input: { command: 'git status --short' } }))) ?? '', /did not see test-writer start/, bad);
  }
  fs.rmSync(note);
  assert.equal(raw(dir, ROLE, from(path.join(dir, 'nested'), { agent_type: 'explorer', agent_id: 'x-9', tool_input: { command: 'ls' } }), hook, { seen: false }).stdout, '');
  // Its report still comes back: a stop is not a tool call.
  assert.equal(deniedBy(unseen(JSON.stringify({ ...fixture('SubagentStop-sub', dir, who), last_assistant_message: 'Blocked.\nBLOCKED' }))), null);
  raw(dir, ROLE, JSON.stringify(fixture('SubagentStart-sub', dir, who)), hook);
  for (const cwd of [path.join(dir, 'nested'), os.tmpdir(), path.join(dir, 'src', 'main')]) {
    const out = json(raw(dir, ROLE, from(cwd, { tool_input: { command: `echo x > ${target}` } }), hook));
    assert.match(deniedBy(out) ?? '', /cannot be checked: a shell command run from another folder/, cwd);
  }
  // A patch names its files, so it is read: its paths start from the folder the call named, and are judged in the
  // repository the role started in.
  const patchFrom = (cwd, file) => from(cwd, { tool_name: 'apply_patch', tool_input: { input: PATCH(`*** Add File: ${file}`, '+x') } });
  assert.match(deniedBy(json(raw(dir, ROLE, patchFrom(path.join(dir, 'src', 'main'), 'New.java'), hook))) ?? '', /test-writer writes only test files/);
  assert.match(deniedBy(json(raw(dir, ROLE, patchFrom(path.join(dir, 'nested'), '../src/main/New.java'), hook))) ?? '', /test-writer writes only test files/);
  assert.equal(json(raw(dir, ROLE, patchFrom(path.join(dir, 'test'), 'new.test.js'), hook)), null);
  // From the folder it started in, nothing changes.
  assert.equal(json(raw(dir, ROLE, from(dir, { tool_input: { command: 'git status --short' } }), hook)), null);
  assert.match(deniedBy(json(raw(dir, ROLE, from(dir, { tool_input: { command: 'echo x > src/main/New.java' } }), hook))) ?? '', /test-writer writes only test files/);
});

// ---- 011 T029: Antigravity's payloads and answers (contracts/hosts.md sections 2 and 3) -------------------------
// Each case starts from a payload Antigravity CLI 1.6.1 sent (test/fixtures/hosts/antigravity/), with the tool call,
// the ids or the transcript changed where it says so.
const AFIX = path.join(ROOT, 'test', 'fixtures', 'hosts', 'antigravity');
const tmpdir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'skagy-'));
const agy = (name, dir, over = {}) => {
  const p = JSON.parse(fs.readFileSync(path.join(AFIX, `${name}.json`), 'utf8').replaceAll('__REPO__', JSON.stringify(dir).slice(1, -1)));
  return { ...p, cwd: dir, workspacePaths: [dir], transcriptPath: path.join(dir, '.git', 'none.jsonl'), ...over };
};
const agyCall = (name, args, dir, over = {}) => agy('PreToolUse-run_command-role', dir, { toolCall: { id: 'c1', name, args }, ...over });
const AGY = (role) => ['--host', 'antigravity', ...(role ? ['--role', role] : []), 'role'];
// A team folder as the installer lays one for Antigravity: the agents with their hooks files, and the record of both.
function agyCopy() {
  const hook = teamCopy();
  const home = path.dirname(path.dirname(hook));
  fs.mkdirSync(path.join(home, 'agents'));
  const files = {};
  for (const role of Object.keys(manifestFromAgents().roles)) {
    for (const [rel, text] of [[`agents/${role}.md`, `agent ${role}\n`], [`agents/${role}-hooks.json`, '{}\n']]) {
      fs.writeFileSync(path.join(home, rel), text);
      files[rel] = createHash('sha256').update(text).digest('hex');
    }
  }
  fs.writeFileSync(path.join(home, 'hooks', 'speckit-agents.install.json'), JSON.stringify({ host: 'antigravity', build: null, files }));
  return hook;
}
const ask = (hook, dir, role, p) => { const r = raw(dir, AGY(role), JSON.stringify(p), hook); assert.equal(r.status, 0, r.stderr); return JSON.parse(r.stdout); };
// A role as the host starts one: its own SessionStart first, which the hook has to have seen before any call of it.
const startAgy = (hook, dir, role, over = {}) => ask(hook, dir, role, agy('SessionStart-role', dir, over));
const steps = (dir, name, list) => { const f = path.join(dir, '.git', name); fs.writeFileSync(f, list.map((s, i) => JSON.stringify({ step_index: i, status: 'DONE', ...s })).join('\n')); return f; };
const typedStep = (text) => ({ source: 'USER_EXPLICIT', type: 'USER_INPUT', content: text });
const modelStep = (content, more = {}) => ({ source: 'MODEL', type: 'PLANNER_RESPONSE', content, ...more });

test('011 T029 FR-006: fromHost turns Antigravity\'s recorded payloads into the shape the hook decides on', async () => {
  const { fromHost } = await hosts();
  const dir = tmpdir();
  const f = (name, role, over, platform = 'linux') => fromHost('antigravity', agy(name, dir, over), platform, role);
  const run = f('PreToolUse-run_command-role', 'implementer');
  assert.deepEqual([run.hook_event_name, run.tool_name, run.tool_input.command, run.agent_type], ['PreToolUse', 'Bash', 'node --version', 'implementer']);
  assert.equal(run.agent_id, 'a7d3556c-8871-4d06-8813-efa6b03712aa');
  assert.equal(run.session_id, 'a975fa63-db7a-47a6-8c44-9d8db81e740a', 'the session is the one that launched it');
  assert.equal(run.tool_shell, undefined);
  assert.equal(f('PreToolUse-run_command-role', 'implementer', {}, 'win32').tool_shell, 'powershell', 'R28: PowerShell on Windows');
  const own = { conversationId: 'c', rootConversationId: 'r' };
  assert.deepEqual([f('PreToolUse-write_file-main', 'implementer', own).tool_name, f('PreToolUse-read_file-main', 'implementer', own).tool_name], ['Write', 'Read']);
  assert.match(f('PreToolUse-write_file-main', 'implementer', own).tool_input.file_path, /notes\.txt$/);
  const launch = f('PreToolUse-invoke_subagent-main');
  assert.deepEqual([launch.tool_name, launch.tool_input.subagent_type, launch.agent_type], ['Agent', 'probe-role', undefined]);
  assert.match(launch.tool_input.prompt, /node --version/);
  const sent = f('PreToolUse-send_message-role', 'spec-auditor');
  assert.equal(sent.tool_name, 'SubagentHandback', 'a message to the parent is the report');
  assert.match(sent.tool_input.message, /node_version/);
  const aside = f('PreToolUse-send_message-role', 'spec-auditor', { toolCall: { name: 'send_message', args: { Message: 'x', Recipient: 'someone-else' } } });
  assert.equal(aside.tool_name, 'send_message', 'to another conversation it is no report');
  assert.equal(f('SessionStart-role', 'architect').hook_event_name, 'SubagentStart');
  assert.deepEqual([f('Stop-first-role', 'architect').hook_event_name, f('Stop-first-role', 'architect').stop_hook_active, f('Stop-again-role', 'architect').stop_hook_active], ['SubagentStop', false, true]);
  assert.equal(f('Stop-first-role', 'architect', { terminationReason: 'USER_CANCELED' }).stop_hook_active, true, 'a stop the user or an error made is not sent back');
  // An always-on entry also fires inside a launched agent (R23): that agent's own entries decide there.
  assert.equal(f('PreToolUse-run_command-role').host_skip, true);
});

test('011 T029: on Antigravity, a payload the edge cannot read is refused for a team role, never passed', () => {
  const hook = agyCopy();
  const { dir } = repo();
  recordPass(dir);
  startAgy(hook, dir, 'implementer');
  const say = (name, args) => ask(hook, dir, 'implementer', agyCall(name, args, dir));
  for (const [name, args] of [['write_file', { Content: 'x' }], ['write_file', { Path: 7 }], ['edit_file', { Old: 'a', New: 'b' }], ['run_command', {}], ['run_command', { CommandLine: 'ls', Cwd: os.tmpdir() }]]) {
    const out = say(name, args);
    assert.equal(out.decision, 'deny', `${name} ${JSON.stringify(args)}`);
  }
  assert.match(say('edit_file', { Path: 'test/a.test.js' }).reason, /test/, 'a file tool of another name is judged by its path');
  // Found by the security review of 87e1c35: a path under an argument name nobody recorded was left out of the check.
  assert.match(say('edit_file', { Path: 'src/main/A.java', Uri: 'test/a.test.js', Content: 'x' }).reason, /could not be read/, 'an argument it does not know');
  assert.equal(say('manage_task', { Action: 'list' }).decision, 'allow');
  assert.match(say('manage_task', { Action: 'send_input', TaskId: 't', Input: 'rm x' }).reason, /may not type into a running command/);
  const odd = raw(dir, AGY('implementer'), '{ not json', hook);
  assert.deepEqual([odd.status, JSON.parse(odd.stdout).decision], [0, 'allow'], 'no throw on malformed input');
  assert.match(JSON.parse(raw(dir, AGY('nobody'), JSON.stringify(agyCall('run_command', { CommandLine: 'ls' }, dir)), hook).stdout).reason, /unknown role "nobody"/, 'a wiring fault is said');
});

test('011 T029 FR-006 FR-011 US4-2: on Antigravity each role\'s own commands decide as they do on Claude Code, for write_file, a shell write, a message and a stop', () => {
  const hook = agyCopy();
  const m = manifestFromAgents();
  const paths = ['src/main/New.java', 'test/new.test.js', 'specs/001-demo/plan.md', 'README.md', '.specify/memory/constitution.md', '.git/speckit-team/verdicts/001-demo.json'];
  const words = { 'test-writer': 'RED', implementer: 'RESULT: GREEN', 'spec-auditor': 'VERDICT: PASS', 'spec-gatekeeper': 'APPROVED', 'security-reviewer': 'VERDICT: PASS', 'load-tester': 'PASS', patcher: 'DONE' };
  for (const [role, def] of Object.entries(m.roles)) {
    const a = repo(); const b = repo();
    recordPass(a.dir); recordPass(b.dir);
    const ids = { conversationId: `${role}-1`, rootConversationId: 's1' };
    const who = { agent_type: role, agent_id: `${role}-1`, session_id: 's1', permission_mode: 'default' };
    startAgy(hook, a.dir, role, ids);
    raw(b.dir, ['start'], payload(b.dir, { ...who, hook_event_name: 'SubagentStart' }));
    const shell = process.platform === 'win32' ? { tool_shell: 'powershell' } : {};
    const direct = (tool, input) => {
      for (const e of def.hooks.PreToolUse.filter((x) => new RegExp(`^(?:${x.matcher})$`).test(tool))) {
        const out = json(raw(b.dir, e.args, payload(b.dir, { ...who, hook_event_name: 'PreToolUse', tool_name: tool, tool_input: input, ...(tool === 'Bash' ? shell : {}) })));
        if (deniedBy(out)) return deniedBy(out).split(b.dir).join('');
      }
      return null;
    };
    const through = (name, args) => { const out = ask(hook, a.dir, role, agyCall(name, args, a.dir, ids)); return out.decision === 'deny' ? out.reason.split(a.dir).join('') : null; };
    for (const rel of paths) {
      if (def.tools.includes('Write')) assert.equal(through('write_file', { Path: path.join(a.dir, rel), Content: 'x', Overwrite: true }), direct('Write', { file_path: path.join(b.dir, rel) }), `${role} writing ${rel}`);
      const command = `echo x > ${rel}`;
      assert.equal(through('run_command', { CommandLine: command, WaitMsBeforeAsync: 5000 }), direct('Bash', { command }), `${role} running ${command}`);
    }
    // The report, as the message to the parent and as the last text of a stop: without the role's word, then with it.
    for (const message of ['Finished.', `Finished.\n${words[role] ?? 'READY FOR PLAN'}`]) {
      assert.equal(through('send_message', { Message: message, Recipient: 's1' }), direct('SubagentHandback', { message }), `${role} sending "${message}"`);
    }
  }
});

test('011 T029 US1-3: on Antigravity, before the audit passed, every tool call of an implementer is refused and its report still goes', () => {
  const hook = agyCopy();
  const { dir } = repo();
  startAgy(hook, dir, 'implementer');
  for (const [name, args] of [['run_command', { CommandLine: 'git status' }], ['read_file', { Path: path.join(dir, 'README.md') }], ['write_file', { Path: path.join(dir, 'src/main/App.java'), Content: '' }]]) {
    const out = ask(hook, dir, 'implementer', agyCall(name, args, dir));
    assert.equal(out.decision, 'deny', name);
    assert.match(out.reason, /spec-auditor has not passed/, name);
  }
  assert.equal(ask(hook, dir, 'implementer', agyCall('send_message', { Message: 'Blocked.\n\nRESULT: RED', Recipient: agy('SessionStart-role', dir).rootConversationId }, dir)).decision, 'allow');
});

test('011 T029 US4-5: on Antigravity a report without its last line is refused before the parent has it, sent back once at the stop, and recorded', () => {
  const hook = agyCopy();
  const { dir } = repo();
  const root = agy('SessionStart-role', dir).rootConversationId;
  const send = (role, id, message) => ask(hook, dir, role, agyCall('send_message', { Message: message, Recipient: root }, dir, { conversationId: id }));
  const stop = (role, id, text, over = {}) => ask(hook, dir, role, agy('Stop-first-role', dir, { conversationId: id, transcriptPath: steps(dir, `${id}.jsonl`, [modelStep('Earlier.\n\nVERDICT: FAIL'), modelStep('', { content: undefined, tool_calls: [{ name: 'read_file' }] }), { source: 'MODEL', type: 'GENERIC', content: 'x' }, modelStep(text)]), ...over }));
  const verdict = () => JSON.parse(fs.readFileSync(path.join(dir, '.git', 'speckit-team', 'verdicts', '001-demo.json'), 'utf8')).verdict;
  // By message: refused once, then recorded; the stop after it carries other text and is not judged again.
  startAgy(hook, dir, 'spec-auditor', { conversationId: 'm1' });
  assert.match(send('spec-auditor', 'm1', 'All good.').reason, /VERDICT: PASS/);
  assert.equal(send('spec-auditor', 'm1', 'All good.\n\nVERDICT: PASS').decision, 'allow');
  assert.equal(verdict(), 'PASS');
  assert.deepEqual(stop('spec-auditor', 'm1', 'Done; report sent to parent.'), {}, 'the report was accepted');
  assert.equal(verdict(), 'PASS');
  // By its last text alone, which the host sends the parent by itself (R26): sent back, then taken.
  startAgy(hook, dir, 'spec-auditor', { conversationId: 'm2' });
  const back = stop('spec-auditor', 'm2', 'Two gaps.');
  assert.equal(back.decision, 'continue');
  assert.match(back.reason, /VERDICT: PASS/);
  assert.deepEqual(stop('spec-auditor', 'm2', 'Two gaps.\n\nVERDICT: FAIL', { continuationActive: true }), {});
  assert.equal(verdict(), 'FAIL', 'the last text is the report, not an earlier one');
  // A transcript whose closing text is not there yet: an earlier message is not the report (security review of 87e1c35).
  startAgy(hook, dir, 'spec-auditor', { conversationId: 'm5' });
  const early = steps(dir, 'm5.jsonl', [modelStep('First pass.\n\nVERDICT: PASS'), modelStep('', { content: undefined, tool_calls: [{ name: 'read_file' }] })]);
  assert.equal(ask(hook, dir, 'spec-auditor', agy('Stop-first-role', dir, { conversationId: 'm5', transcriptPath: early })).decision, 'continue');
  assert.equal(verdict(), 'FAIL', 'the earlier PASS is not recorded');
  // The same for a word (ends) and a result.
  recordPass(dir);
  startAgy(hook, dir, 'implementer', { conversationId: 'm3' });
  assert.equal(stop('implementer', 'm3', 'Built.').decision, 'continue');
  startAgy(hook, dir, 'test-writer', { conversationId: 'm4' });
  assert.match(send('test-writer', 'm4', 'Tests written.').reason, /RED, BLOCKED, FIXED/);
});

test('011 T029: on Antigravity a relative path is judged from the folder the call names, not from where the role started', () => {
  const hook = agyCopy();
  const { dir } = repo();
  recordPass(dir);
  fs.mkdirSync(path.join(dir, 'src', 'main'), { recursive: true });
  startAgy(hook, dir, 'test-writer');
  const from = (cwd, Path) => ask(hook, dir, 'test-writer', agyCall('write_file', { Path, Content: 'x' }, dir, { cwd })).decision;
  // test/new.test.js is a test file from the repository's folder; from src/main the same words name a file under src/main.
  assert.equal(from(dir, 'test/new.test.js'), 'allow');
  assert.equal(from(path.join(dir, 'src', 'main'), 'App.java'), 'deny');
  assert.equal(from(path.join(dir, 'test'), '../src/main/App.java'), 'deny', 'read from the start folder this names a file outside the repository');
  assert.equal(from(path.join(dir, 'src', 'main'), '../../test/new.test.js'), 'allow', 'and one that leads back to the tests is the tests');
});

test('011 T029 FR-026: on Antigravity what the start hook hands a role is injected before its first model call', () => {
  const hook = agyCopy();
  const { dir, write } = repo();
  write('package.json', JSON.stringify({ scripts: { test: 'node --test' } }));
  const out = startAgy(hook, dir, 'implementer');
  assert.deepEqual(Object.keys(out), ['injectSteps']);
  assert.match(out.injectSteps[0].systemMessage.systemMessage, /npm test: node --test/);
});

test('011 T029 FR-012 FR-027: on Antigravity a typed /speckit-implement is stopped before the audit passed, and judged once for each time it is typed', () => {
  const hook = agyCopy();
  const { dir } = repo();
  const typed = '/speckit-implement now';
  const call = (list, over = {}) => ask(hook, dir, null, agy('PreInvocation-typed-main', dir, { lastUserInput: typed, initialNumSteps: list.length, transcriptPath: steps(dir, 'main.jsonl', list), ...over }));
  const stopped = (out) => out.terminationBehavior === 'terminate';
  const first = call([typedStep(typed)]);
  assert.ok(stopped(first), JSON.stringify(first));
  assert.match(first.injectSteps[0].errorMessage.userMessage, /spec-auditor has not passed/);
  // Typed again, after the refusal: judged again.
  assert.ok(stopped(call([typedStep(typed), { source: 'SYSTEM_SDK', type: 'ERROR_MESSAGE' }, typedStep(typed)])), 'typed twice, judged twice');
  // A hook of the user's own that injected a step after the typed one does not hide it.
  assert.ok(stopped(call([typedStep('hi'), modelStep('Hello.'), { ...typedStep(typed), created_at: '2026-12-22T10:00:00Z' }, { source: 'SYSTEM_SDK', type: 'SYSTEM_MESSAGE' }])), 'an injected step is read past, and a step number used again after a rewind is a new command');
  // With an audit it runs, and an audit gone stale in the run does not end it at a later model call or a wake-up.
  recordPass(dir);
  const run = [typedStep('x'), modelStep('y'), typedStep('z'), modelStep('y'), typedStep(typed)];
  assert.deepEqual(call(run), {});
  fs.appendFileSync(path.join(dir, 'specs', '001-demo', 'tasks.md'), '\n- [ ] T099 more\n');
  assert.deepEqual(call(run), {}, 'the same typed step is judged once');
  assert.deepEqual(call([...run, modelStep('working')], { invocationNum: 1 }), {}, 'a later model call of the turn');
  assert.deepEqual(call([...run, modelStep('waiting'), { source: 'SYSTEM', type: 'SYSTEM_MESSAGE' }]), {}, 'woken by a role, invocationNum is 0 again');
  assert.ok(stopped(call([...run, modelStep('done'), typedStep(typed)])), 'and typed anew it is judged on the stale audit');
  // Nothing proves it was not typed: judged as typed.
  assert.ok(stopped(call(run, { transcriptPath: path.join(dir, 'gone.jsonl') })), 'an unreadable transcript');
  assert.deepEqual(call([typedStep('/speckit-implements')], { lastUserInput: '/speckit-implements' }), {}, 'another command');
});

test('011 T029 FR-009: on Antigravity a role may not call a tool server, and the host\'s own message and task tools stay open to it', () => {
  const hook = agyCopy();
  const { dir } = repo();
  startAgy(hook, dir, 'spec-auditor');
  const say = (name, args = {}) => ask(hook, dir, 'spec-auditor', agyCall(name, args, dir));
  assert.match(say('call_mcp_tool', { ServerName: 'files', ToolName: 'write' }).reason, /spec-auditor may not use call_mcp_tool/);
  assert.match(say('write_file', { Path: path.join(dir, 'x.txt'), Content: '' }).reason, /may not use write_file/);
  assert.match(say('invoke_subagent', { TypeName: 'implementer', Prompt: 'x' }).reason, /may not use invoke_subagent/);
  for (const name of ['manage_task', 'list_resources', 'read_resource']) assert.equal(say(name).decision, 'allow', name);
  assert.equal(say('send_message', { Message: 'x', Recipient: 'other' }).decision, 'allow');
});

test('011 T029 FR-010 FR-027: an Antigravity launch is the launch the gate reads, and a team chosen smaller waits for the user\'s answer', () => {
  const hook = agyCopy();
  const { dir } = repo();
  const launch = (role, prompt, list) => ask(hook, dir, null, agy('PreToolUse-invoke_subagent-main', dir, { toolCall: { id: 'c1', name: 'invoke_subagent', args: { TypeName: role, Prompt: prompt, Role: 'x' } }, transcriptPath: steps(dir, 'main.jsonl', list) }));
  const session = agy('PreToolUse-invoke_subagent-main', dir).conversationId;
  const typed = '/speckit-team add a sum function';
  const request = [typedStep(typed)];
  ask(hook, dir, null, agy('PreInvocation-typed-main', dir, { conversationId: session, rootConversationId: session, lastUserInput: typed, transcriptPath: steps(dir, 'main.jsonl', request) }));
  const small = 'Team: test-writer, implementer\nBuild it.';
  assert.match(launch('test-writer', small, request).reason, /nobody chose this team/);
  assert.equal(launch('test-writer', small, [...request, modelStep('Which team?'), typedStep('the small one')]).decision, 'allow', 'after the user answered');
  const team = JSON.parse(fs.readFileSync(path.join(dir, '.git', 'speckit-team', 'team', `${session}.json`), 'utf8'));
  assert.deepEqual(team.roles, ['test-writer', 'implementer']);
  assert.equal(launch('some-other-agent', 'hello', request).decision, 'allow', 'an agent that is not the team\'s is left alone');
  for (const mode of ['skill-agents', 'hybrid']) {
    const text = `/speckit-team --team ${mode} add a sum function`;
    const out = ask(hook, dir, null, agy('PreInvocation-typed-main', dir, { conversationId: mode, rootConversationId: mode, lastUserInput: text, transcriptPath: steps(dir, `${mode}.jsonl`, [typedStep(text)]) }));
    assert.match(out.injectSteps[0].errorMessage.userMessage, new RegExp(`--team ${mode} is not available on antigravity`));
  }
});

test('011 T029: on Antigravity what the team\'s hooks said inside a role reaches the main session at its next model call', () => {
  const hook = agyCopy();
  const { dir } = repo();
  startAgy(hook, dir, 'spec-auditor');
  const root = agy('SessionStart-role', dir).rootConversationId;
  ask(hook, dir, 'spec-auditor', agyCall('send_message', { Message: 'Fine.\n\nVERDICT: PASS', Recipient: root }, dir));
  const woken = () => ask(hook, dir, null, agy('PreInvocation-woken-main', dir));
  assert.match(woken().injectSteps[0].systemMessage.systemMessage, /spec-auditor: spec-auditor recorded VERDICT: PASS/);
  assert.deepEqual(woken(), {}, 'once');
});

test('011 T029 FR-013 FR-017 US4-4: on Antigravity an ordinary call gets an explicit allow, in a repository without Spec Kit and inside another agent too', () => {
  const hook = agyCopy();
  const plain = tmpdir();
  assert.deepEqual(ask(hook, plain, null, agy('PreToolUse-invoke_subagent-main', plain)), { decision: 'allow' });
  assert.deepEqual(ask(hook, plain, null, agy('PreInvocation-typed-main', plain)), {});
  const { dir } = repo();
  assert.deepEqual(ask(hook, dir, null, agyCall('run_command', { CommandLine: 'ls' }, dir)), { decision: 'allow' }, 'an always-on entry inside a launched agent');
  // A role whose own start the hook did not see (its hooks file failed then) has its calls refused.
  assert.match(ask(hook, dir, 'architect', agyCall('run_command', { CommandLine: 'ls' }, dir, { conversationId: 'unseen' })).reason, /did not see architect start/);
});
