// Run: npm test (or node tools/test.mjs test/board-mod.test.mjs)
// The speckit-board mod (mods/speckit-board) reads the hook's verdict and retry files and
// recomputes the hook's fingerprint to tell a fresh PASS from a stale one. These tests hold the
// two copies of that algorithm together, and run the mod's own gates where Claude Code is on PATH.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { initRepo } from './hook-helpers.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const HOOK = path.join(ROOT, 'hooks', 'speckit-team.mjs');
const MOD = path.join(ROOT, 'mods', 'speckit-board');
// mods/speckit-board/tests/model.test.ts pins the mod's fingerprint of the same files to this value.
const PINNED = '2cb0d7cc9eddc2be';

test('the hook records the fingerprint the board mod pins', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skboard-'));
  initRepo(dir);
  const write = (rel, text) => {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  };
  // CRLF, ticked boxes in both list styles and a missing plan.md: each is normalised or stood in for.
  write('.specify/feature.json', JSON.stringify({ feature_directory: 'specs/001-x' }));
  write('.specify/memory/constitution.md', '# C\r\nrule');
  write('specs/001-x/spec.md', '**Status**: Approved');
  write('specs/001-x/tasks.md', '- [x] T001 a\n- [ ] T002 b\n  * [X] T003 c');
  const r = spawnSync('node', [HOOK, 'verdict'], {
    input: JSON.stringify({ cwd: dir, hook_event_name: 'SubagentStop', last_assistant_message: 'VERDICT: PASS' }),
    encoding: 'utf8',
  });
  assert.equal(r.status, 0, r.stderr);
  const recorded = JSON.parse(fs.readFileSync(path.join(dir, '.git', 'speckit-team', 'verdicts', '001-x.json'), 'utf8'));
  assert.equal(recorded.fingerprint, PINNED);
});

// The board draws each team member's name in the color Claude Code draws that agent in, the
// `color:` line of its agent file. The mod cannot read the installed agent files, so ROLE_COLOR in
// mods/speckit-board/hooks/model.ts copies them; this holds the copy to agents/*.md.
test('the board mod draws each role in the color of its agent file', () => {
  const model = fs.readFileSync(path.join(MOD, 'hooks', 'model.ts'), 'utf8');
  const map = /export const ROLE_COLOR[^=]*=\s*\{([^}]*)\}/.exec(model);
  assert.ok(map, 'ROLE_COLOR not found in mods/speckit-board/hooks/model.ts');
  const board = Object.fromEntries([...map[1].matchAll(/'?([\w-]+)'?\s*:\s*'(\w+)'/g)].map((m) => [m[1], m[2]]));
  const agents = Object.fromEntries(fs.readdirSync(path.join(ROOT, 'agents')).filter((f) => f.endsWith('.md')).map((f) => {
    const text = fs.readFileSync(path.join(ROOT, 'agents', f), 'utf8');
    return [/^name:\s*(\S+)/m.exec(text)?.[1], /^color:\s*(\S+)/m.exec(text)?.[1]];
  }));
  // 012 T005 FR-003: load-tester is the ninth agent file, and its colour is held to ROLE_COLOR here.
  assert.equal(Object.keys(agents).length, 9);
  assert.deepEqual(board, agents);
});

// The board reads an agent's word as the hook's `ends` check accepts it, and WORDS in model.ts copies
// the words each agent file passes to `ends`. A word added to one alone (#74's FIXED) was accepted by
// the hook and shown as no word on the board, or the other way round.
test('the board mod knows the report words each agent file passes to ends', () => {
  const model = fs.readFileSync(path.join(MOD, 'hooks', 'model.ts'), 'utf8');
  const table = /^const WORDS[^=]*=\s*\{\n([^]*?)\n\}/m.exec(model);
  assert.ok(table, 'WORDS not found in mods/speckit-board/hooks/model.ts');
  const board = Object.fromEntries([...table[1].matchAll(/'?([\w-]+)'?:\s*\{([^}]*)\}/g)]
    .map((m) => [m[1], [...m[2].matchAll(/'([^']+)'/g)].map((w) => w[1]).sort()]));
  let checked = 0;
  for (const f of fs.readdirSync(path.join(ROOT, 'agents')).filter((n) => n.endsWith('.md'))) {
    const text = fs.readFileSync(path.join(ROOT, 'agents', f), 'utf8');
    const role = /^name:\s*(\S+)/m.exec(text)[1];
    const ends = [...new Set([...text.matchAll(/" ends (?:--record )?([A-Z ]+)'/g)].map((m) => m[1].trim()))];
    if (!ends.length || !(role in board)) continue;
    assert.equal(ends.length, 1, `${f}: its ends commands disagree`);
    assert.deepEqual(board[role], ends[0].split(' ').sort(), `${role}: WORDS and ${f}`);
    checked++;
  }
  assert.equal(checked, 2, 'test-writer and spec-gatekeeper');
});

// The board draws the retry meter and the build's `retry limit` from its own MAX_RED; with the hook's
// changed alone, it would show the limit reached where the gate still lets implementer run, or not.
test('the board mod counts REDs to the hook\'s retry limit', () => {
  const limit = (file, re) => Number(re.exec(fs.readFileSync(file, 'utf8'))?.[1]);
  const hook = limit(HOOK, /^const MAX_RED = (\d+);/m);
  assert.ok(hook > 0, 'MAX_RED not found in hooks/speckit-team.mjs');
  assert.equal(limit(path.join(MOD, 'hooks', 'model.ts'), /^export const MAX_RED = (\d+)$/m), hook);
});

// Spawned without a shell, so a checkout path with spaces stays one argument. An npm-installed
// claude.cmd cannot be spawned that way: the tests then report skipped, not passed. CI sets
// SPECKIT_REQUIRE_CLAUDE=1, so there a missing claude fails them instead.
const claude = (...args) => spawnSync('claude', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const noClaude = spawnSync('claude', ['--version'], { stdio: ['ignore', 'pipe', 'pipe'] }).status === 0 || process.env.SPECKIT_REQUIRE_CLAUDE === '1' ? false : 'no claude executable on PATH';

test('claude plugin validate accepts the board mod', { skip: noClaude }, () => {
  const r = claude('plugin', 'validate', MOD);
  assert.equal(r.status, 0, r.stdout + r.stderr);
});

// install.mjs --board installs speckit-board@speckit-agents from this marketplace file.
// `claude plugin validate` checks its schema, not that an entry's source exists.
test('the repo\'s marketplace lists the board mod under its own name and folder', () => {
  const market = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'));
  const plugin = JSON.parse(fs.readFileSync(path.join(MOD, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.equal(market.name, 'speckit-agents');
  const entry = market.plugins.find((p) => p.name === plugin.name);
  assert.equal(plugin.name, 'speckit-board');
  assert.equal(path.resolve(ROOT, entry.source), MOD);
});

// #96: since 005 the board runs with Spec Kit alone, and `/plugin` shows these two descriptions to
// a user who installed only the board.
test('the plugin and its marketplace describe the board for Spec Kit, with or without the team', () => {
  const market = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8'));
  const plugin = JSON.parse(fs.readFileSync(path.join(MOD, '.claude-plugin', 'plugin.json'), 'utf8'));
  for (const [name, d] of [['plugin.json', plugin.description], ['marketplace.json', market.description]]) {
    assert.match(d, /Spec Kit/, name);
    assert.doesNotMatch(d, /team board|for the Spec Kit agent team|go with the speckit-agents team/i, name);
  }
  assert.match(plugin.description, /without the team|with or without|Spec Kit alone/i, 'plugin.json says it works without the team');
});

test('claude plugin validate accepts the repo\'s marketplace', { skip: noClaude }, () => {
  const r = claude('plugin', 'validate', ROOT);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /marketplace\.json/);
});

test('the board mod\'s own tests pass under claude plugin test', { skip: noClaude }, () => {
  const r = claude('plugin', 'test', MOD);
  const out = r.stdout + r.stderr;
  assert.equal(r.status, 0, out);
  assert.match(out, /\b0 fail\b/, out);
});

// #557: a plugin can remove a file from Claude Code 2.1.333 on. An older one refuses a test file that names the event,
// and every other test of the mod with it, so this case runs in a copy of the mod that holds no other test. There the
// refusal itself is what is checked: once config.claudeCode is 2.1.333 or later, the case belongs in the mod's tests.
test('the board removes a gone folder\'s memory through the engine, where the engine can remove a file (#557)', { skip: noClaude }, () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'board-557-'));
  try {
    const mod = path.join(tmp, 'mod');
    for (const part of ['hooks', 'types', path.join('.claude-plugin', 'plugin.json')]) fs.cpSync(path.join(MOD, part), path.join(mod, part), { recursive: true });
    fs.mkdirSync(path.join(mod, 'tests'));
    fs.copyFileSync(path.join(ROOT, 'test', 'fixtures', 'board-engine', 'gone-folder.test.tsx'), path.join(mod, 'tests', 'gone-folder.test.tsx'));
    const version = /(\d+)\.(\d+)\.(\d+)/.exec(claude('--version').stdout).slice(1).map(Number);
    const removes = version[0] - 2 || version[1] - 1 || version[2] - 333;
    const r = claude('plugin', 'test', mod);
    const out = r.stdout + r.stderr;
    if (removes >= 0) {
      assert.equal(r.status, 0, out);
      assert.match(out, /\b1 pass\b/, out);
      assert.match(out, /\b0 fail\b/, out);
    } else {
      assert.notEqual(r.status, 0, out);
      assert.match(out, /fs\.remove.{0,3} is not an event/, out);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

// FR-010: every command the README lists must match what the mod registers.
test('the README\'s board commands are the arguments the mod registers', () => {
  const reg = fs.readFileSync(path.join(MOD, 'hooks', 'register.tsx'), 'utf8');
  const hint = /argumentHint:\s*'\[([^\]]*)\]'/.exec(reg);
  assert.ok(hint, 'register.tsx has no argumentHint');
  const registered = hint[1].split('|').map((s) => s.trim()).sort();
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8').replace(/\r\n/g, '\n');
  const board = readme.slice(readme.indexOf('## Board mod (experimental)'));
  const from = board.indexOf('### Commands');
  assert.ok(from >= 0, 'README has no Commands section under Board mod');
  const rest = board.slice(from + '### Commands'.length);
  const next = rest.indexOf('\n### ');
  const section = next < 0 ? rest : rest.slice(0, next);
  const documented = [...section.matchAll(/^\| `\/speckit-board ([^`\s]+)`/gm)].map((m) => m[1]).sort();
  assert.deepEqual(documented, registered);
});

// 005 FR-009, FR-016, SC-004, D2-A: the README documents exactly two board-only commands, and the
// install names the plugin and marketplace the repo defines.
test('the README\'s board-only install is two commands naming the plugin and marketplace', () => {
  const plugin = JSON.parse(fs.readFileSync(path.join(MOD, '.claude-plugin', 'plugin.json'), 'utf8')).name;
  const market = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'marketplace.json'), 'utf8')).name;
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8').replace(/\r\n/g, '\n');
  const board = readme.slice(readme.indexOf('## Board mod (experimental)'));
  const from = board.indexOf('### Installing the board');
  assert.ok(from >= 0, 'README has no Installing the board section');
  const rest = board.slice(from + 1);
  const next = rest.search(/\n##+ /);
  const section = next < 0 ? rest : rest.slice(0, next);
  const blocks = [...section.matchAll(/```(?:sh|bash)?\n([\s\S]*?)```/g)].map((m) => m[1]);
  const lines = blocks.flatMap((b) => b.split('\n').map((l) => l.replace(/\s+#.*$/, '').trim()))
    .filter((l) => /^claude plugin /.test(l));
  assert.equal(lines.length, 2, `board-only commands: ${JSON.stringify(lines)}`);
  assert.match(lines[0], /^claude plugin marketplace add \S+/);
  assert.equal(lines[1].replace(/\s+--scope\s+\S+/, ''), `claude plugin install ${plugin}@${market}`);
});
