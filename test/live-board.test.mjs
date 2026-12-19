// Run: npm test (or node tools/test.mjs test/live-board.test.mjs)
// tools/live-board.mjs runs the board's interactive checks through vhs, which CI does not have. These
// check how it reads L3 to L6 off the screens, on screens written by hand in vhs's text format: one
// screen after each command of the tape, between lines of 80 box rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tape, verdicts, vhsProblem, widthFor } from '../tools/live-board.mjs';
import { LIVE_BOARD_WRITES, workProblem } from '../tools/work-dir.mjs';
import { windowsWithVhs } from './vhs-helpers.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const BAND = '◆ 001-greet ✓ ✓ ✓ ✓ ◐ build ○ │ 1/3 [ board ] [ clear ] [ hide ]';
const STATUS = '  ⚠ speckit-board: 001-greet · ◐ build (1/3)';
// The TUI's own rule spans the terminal, so the widest line gives its width.
const screen = (...lines) => [...lines, '─'.repeat(140)].join('\n');
const SCREENS = [
  screen('❯ /speckit-board', STATUS),
  screen('  ⎿  speckit-board: pane opened.        │[ clear ] [ close ]', BAND, STATUS),
  screen('│✓ spec-auditor    PASS took 0s · 12s ago', BAND, STATUS),
  screen(' │ cleared 2 agent rows, pane and band. │', '│cleared; refresh or the next team agent brings it back', STATUS),
  screen('│cleared; refresh or the next team agent brings it back', STATUS),
  screen('❯ board one more', '│cleared; refresh or the next team agent brings it back', STATUS),
  screen('│✓ spec-auditor    PASS took 0s · 2s ago', BAND, STATUS),
  screen('❯ fourseconds', '│✓ spec-auditor    PASS took 0s · 6s ago', BAND, STATUS),
];
const HASHES = 'a1\nb2\nc3\n';
const join = (screens) => screens.join(`\n${'─'.repeat(80)}\n`);
const failed = (results) => results.filter((r) => !r.ok).map((r) => r.id);

test('a run that shows every check passes L3 to L6', () => {
  const results = verdicts(join(SCREENS), { before: HASHES, after: HASHES });
  assert.deepEqual(failed(results), []);
  assert.equal(results.find((r) => r.id === 'L6').note, '3 files hashed');
});

test('each check fails on the screens that break it', () => {
  const cases = [
    ['L3', 'a narrower terminal', SCREENS.map((s) => s.replace('─'.repeat(140), '─'.repeat(114)))],
    ['L3', 'no [ clear ] in the pane', SCREENS.map((s) => s.replace('[ clear ] [ close ]', '[ close ]'))],
    ['L4', 'the pane not cleared (#150)', SCREENS.map((s, i) => (i === 3 ? s.replace(/cleared; refresh.*back/, 'no team agent has run this session') : s))],
    ['L4', 'the band still drawn after the clear', SCREENS.map((s, i) => (i === 4 ? `${s}\n${BAND}` : s))],
    ['L4', 'the status line changed by the clear', SCREENS.map((s, i) => (i >= 3 ? s.replace('build (1/3)', 'build (2/3)') : s))],
    ['L5', 'the band not back by the mark typed 4 s later', SCREENS.map((s, i) => (i >= 6 ? s.replace(BAND, '') : s))],
    ['L5', 'no row for the new agent', SCREENS.map((s, i) => (i >= 6 ? s.replace(/✓ spec-auditor .*/, '') : s))],
  ];
  for (const [id, what, screens] of cases) {
    assert.ok(failed(verdicts(join(screens), { before: HASHES, after: HASHES })).includes(id), `${id} passed with ${what}`);
  }
  const noToast = failed(verdicts(join(SCREENS.map((s) => s.replace('cleared 2 agent rows, pane and band.', ''))), { before: HASHES, after: HASHES }));
  assert.deepEqual(noToast, ['L4', 'L5'], 'without the toast there is no clear, and L5 counts from it');
  assert.deepEqual(failed(verdicts(join(SCREENS), { before: HASHES, after: 'a1\nb9\nc3\n' })), ['L6']);
  assert.deepEqual(failed(verdicts(join(SCREENS), { before: '', after: '' })), ['L6'], 'no file hashed is not a pass');
});

test('the pane variant leaves L5 unchecked, reported as such', () => {
  const l5 = verdicts(join(SCREENS), { before: HASHES, after: HASHES, variant: 'pane' }).find((r) => r.id === 'L5');
  assert.equal(l5.skipped, true);
  assert.match(l5.name, /not checked/);
});

// 013 T013 (constitution II, plan D6): the memory variant reads M1 and M2 (M3 and M4, the resume row, #545) off the screens of a tape that types a
// prompt, opens the memory pane, gives it the keyboard and presses a scroll key. Screens written by hand.
const TYPED = 'remember the milk';
const memRow = (n, status = 'done') => `│${status === 'open' ? '○' : '✓'} p${n} ${status === 'open' ? '3s' : `${n}m`} ago ${status === 'open' ? TYPED : `seeded prompt ${n}`}   ${status === 'open' ? '[ done ] [ drop ]' : '[ reopen ]'}`;
// The pane lists newest first; `top` is the first id drawn, eight rows fit.
const memPane = (top) => [
  '│MEMORY', '│Prompts', ...(top < 21 ? [`│↑ ${21 - top} more`] : []),
  ...Array.from({ length: 8 }, (_, i) => memRow(top - i, top - i === 21 ? 'open' : 'done')),
  `│↓ ${top - 8} more`, '│[ close ]',
];
// #545: the band and the resume row as Claude Code 2.1.332 drew them in this tape, with the newest seeded prompt open.
const MEM_BAND = '◆ 001-greet ✓ spec ✓ plan ✓ tasks ◐ build │ ███░░░░░░░ 1/3 │ [ board ] [ clear ] [ hide ]';
const RESUME = 'resume · 1 open · "seeded prompt 60" · 001-greet next T002 [US1] Test greet in test/greet.test.js · /speckit-board memory';
const MEM_SCREENS = [
  screen(RESUME, MEM_BAND, '❯', STATUS),
  screen(RESUME, MEM_BAND, `❯ ${TYPED}`, STATUS),
  screen('❯ /speckit-board memory', ...memPane(21), MEM_BAND, STATUS),
  screen(...memPane(21), MEM_BAND, STATUS),
  screen(...memPane(13), STATUS),
];

test('the memory variant returns only M1 to M4 and passes them on screens that show each', () => {
  const results = verdicts(join(MEM_SCREENS), { variant: 'memory' });
  assert.deepEqual(results.map((r) => r.id), ['M1', 'M2', 'M3', 'M4']);
  assert.deepEqual(failed(results), []);
});

test('the memory variant: each check fails on the screens that break it', () => {
  const same = MEM_SCREENS[3];
  const cases = [
    ['M1', 'no MEMORY title', MEM_SCREENS.map((s) => s.replaceAll('MEMORY', 'MEMOIR'))],
    ['M1', 'the typed prompt not an open row (shown done)', MEM_SCREENS.map((s) => s.replace(/○ p21/g, '✓ p21'))],
    ['M1', 'the typed prompt not listed', MEM_SCREENS.map((s) => s.split('\n').filter((l) => !l.includes(`${TYPED}   `)).join('\n'))],
    ['M1', 'no prompt typed in the session', MEM_SCREENS.map((s) => s.replace(`❯ ${TYPED}`, '❯ something else'))],
    ['M2', 'the scroll key changed nothing', MEM_SCREENS.map((s, i) => (i === 4 ? same : s))],
    ['M2', 'no pane after the scroll key', MEM_SCREENS.map((s, i) => (i === 4 ? screen(STATUS) : s))],
    // #545: the resume row (FR-008) before the first prompt, and gone once a prompt is sent (FR-015).
    ['M3', 'no resume row before the prompt', MEM_SCREENS.map((s) => s.replace(`${RESUME}\n`, ''))],
    ['M3', 'the resume row only after the prompt', MEM_SCREENS.map((s, i) => (i < 2 ? s.replace(`${RESUME}\n`, '') : i === 2 ? `${RESUME}\n${s}` : s))],
    ['M3', 'the wrong open count', MEM_SCREENS.map((s) => s.replace('1 open', '0 open'))],
    ['M3', 'no newest open prompt', MEM_SCREENS.map((s) => s.replace(' · "seeded prompt 60"', ''))],
    ['M3', "no feature's next step", MEM_SCREENS.map((s) => s.replace(' next T002 [US1] Test greet in test/greet.test.js', ''))],
    ['M4', 'the resume row still drawn after the prompt', MEM_SCREENS.map((s, i) => (i === 3 ? `${RESUME}\n${s}` : s))],
    ['M4', 'no pane screen with the band, so nothing to read it on', MEM_SCREENS.map((s, i) => (i >= 2 ? s.replace(MEM_BAND, '') : s))],
  ];
  for (const [id, what, screens] of cases) {
    assert.ok(failed(verdicts(join(screens), { variant: 'memory' })).includes(id), `${id} passed with ${what}`);
  }
  assert.deepEqual(failed(verdicts(join(MEM_SCREENS.map((s, i) => (i === 4 ? same : s))), { variant: 'memory' })), ['M2']);
});

// #592: on a hosted Windows runner (2026-12-19) the pane's list ended above the transcript's, so a blank pane row, a bare
// │, came right before a transcript row that lists the same prompts. Those rows are not the pane's.
test('the memory variant (#592): a transcript row after a blank pane row is not read as the pane\'s', () => {
  const beside = (from, mark = '✓', text = null) => ['│', ...Array.from({ length: 8 }, (_, i) => `     ${mark} p${from - i}  22m ago  ${text ?? `seeded prompt ${from - i}`}   │`)];
  const scrolled = MEM_SCREENS.map((s, i) => (i >= 2 ? [s, ...beside(13)].join('\n') : s));
  assert.deepEqual(failed(verdicts(join(scrolled), { variant: 'memory' })), [], 'the pane moved from p21..p14 to p13..p6, which the transcript listed all along');
  const onlyInTranscript = MEM_SCREENS.map((s, i) => (i >= 2 ? [s.replace(/○ p21/g, '✓ p21'), ...beside(21, '○', TYPED)].join('\n') : s));
  assert.deepEqual(failed(verdicts(join(onlyInTranscript), { variant: 'memory' })), ['M1'], 'an open row in the transcript alone does not pass M1');
});

// 014 (#604): the breakdown variant opens the board on a feature the Jira module shaped, ticks T005 from Claude Code's
// own `!` shell and refreshes. The screens are cut from a run on Claude Code 2.1.347 (2026-12-15): the pane docks right
// of the transcript, each of its rows after a │.
const P = (...rows) => rows.map((r) => `${' '.repeat(77)}│${r}`);
const BD_HEAD = ['SPEC KIT · 001-greet', 'next T002 [US2] Test that a paid invoice sends a receipt', '', '✓ spec   approved', '✓ plan', '✓ tasks  5 tasks'];
const BD_BEFORE = ['epic Invoice payments', '✓ Shared work 1/1', '○ US2 Receive a receipt · P1 0/2', '  ▶ T002 [US2] Test that a paid invoice sends a receipt',
  '  ○ T003 [US2] Send the receipt', '◐ US1 Pay an invoice by card · P2 1/2', '  ✓ T004 [US1] Test that paying by card marks the invoice paid', '  ○ T005 [US1] Card payment form'];
const BD_AFTER = ['epic Invoice payments', '✓ Shared work 1/1', '○ US2 Receive a receipt · P1 0/2', '  ▶ T002 [US2] Test that a paid invoice sends a receipt',
  '  ○ T003 [US2] Send the receipt', '✓ US1 Pay an invoice by card · P2 2/2'];
const BD_BAND = '◆ 001-greet ✓ ✓ ✓ ◐ build │ ████░░░░░░ 2/5 [ board ] [ clear ] [ hide ]      │';
const BD_SCREENS = [
  screen('❯ /speckit-board', STATUS),
  screen('❯ /speckit-board', '  ⎿  speckit-board: pane opened.', ...P(...BD_HEAD, '◐ build  ██████████░░░░░░░░░░░░░░ 2/5', '', ...BD_BEFORE), BD_BAND, STATUS),
  screen('! cp .git/ticked-tasks.md specs/001-greet/tasks.md', '  ⎿  (Bash completed with no output)', ...P(...BD_HEAD, '◐ build  ███████████████░░░░░░░░░ 3/5', '', ...BD_AFTER), BD_BAND, STATUS),
  screen('❯ /speckit-board refresh', '  ⎿  speckit-board: refreshed.', ...P(...BD_HEAD, '◐ build  ███████████████░░░░░░░░░ 3/5', '', ...BD_AFTER), BD_BAND, STATUS),
];

test('the breakdown variant returns only B1 to B4 and passes them on screens that show each', () => {
  const results = verdicts(join(BD_SCREENS), { variant: 'breakdown' });
  assert.deepEqual(results.map((r) => r.id), ['B1', 'B2', 'B3', 'B4']);
  assert.deepEqual(failed(results), []);
});

test('the breakdown variant: each check fails on the screens that break it', () => {
  const each = (f) => BD_SCREENS.map((s, i) => f(s, i));
  const cases = [
    ['B1', 'no pane opened', each((s) => s.replace('pane opened', 'pane failed'))],
    ['B1', 'no epic row (the phase sections drawn, FR-025)', each((s) => s.replace('│epic Invoice payments', '│Phase 1: Setup'))],
    ['B1', 'the stories by number, not priority', each((s, i) => (i === 1 ? s.replace('○ US2 Receive a receipt · P1 0/2', '◐ US1 Pay an invoice by card · P2 1/2 ').replace(/◐ US1 Pay an invoice by card · P2 1\/2$/m, '○ US2 Receive a receipt · P1 0/2') : s))],
    ['B1', 'no Shared work group', each((s) => s.replace('│✓ Shared work 1/1', '│'))],
    ['B2', "a story's count wrong", each((s) => s.replace('P1 0/2', 'P1 0/3'))],
    ['B2', 'the shared count wrong', each((s) => s.replace('Shared work 1/1', 'Shared work 0/1'))],
    ['B3', 'the next task not under its story', each((s) => s.replace('│  ▶ T002 [US2] Test that a paid invoice sends a receipt', '│  ○ T002 [US2] Test that a paid invoice sends a receipt'))],
    ['B3', "a phase heading of tasks.md drawn", each((s, i) => (i === 1 ? s.replace('│  ○ T003 [US2] Send the receipt', '│Phase 2: User Story 2') : s))],
    ['B4', 'the tick never reached the count', each((s) => s.replace('P2 2/2', 'P2 1/2'))],
    ['B4', 'the count rose before the tick was typed', each((s, i) => (i >= 2 ? s.replace('! cp .git/ticked-tasks.md', '! true') : s))],
  ];
  for (const [id, what, screens] of cases) {
    assert.ok(failed(verdicts(join(screens), { variant: 'breakdown' })).includes(id), `${id} passed with ${what}`);
  }
});

test('the breakdown tape opens the board, ticks a task from Claude Code\'s own shell, then refreshes', () => {
  const t = tape({ work: 'w', repo: 'repo', variant: 'breakdown', width: 1692 }).split('\n');
  const typed = t.filter((l) => l.startsWith('Type ')).map((l) => l.slice(6, -1));
  assert.deepEqual(typed.slice(1), ['/speckit-board', '!cp .git/ticked-tasks.md specs/001-greet/tasks.md', '/speckit-board refresh']);
});

// #408: on Windows the first probe showed no typed line, only vhs's 80-character screen rules, and the search read
// that as 80 columns: it went to 2972 px, never came back to 1692 within four probes, and returned an unprobed width,
// so L3 failed at 141 columns. A fake vhs gives widthFor the readings: a probe that shows nothing typed is no reading.
const RULE = '─'.repeat(80);
const fakeVhs = (columnsAt) => {
  const calls = [];
  const run = async (tapeFile) => {
    const tape = fs.readFileSync(tapeFile, 'utf8');
    const width = Number(/Set Width (\d+)/.exec(tape)[1]);
    const out = /Output "([^"]+)"/.exec(tape)[1];
    calls.push(width);
    const cols = columnsAt(width, calls.length);
    const typed = cols === null ? [] : [`PS C:\\r> ${'x'.repeat(cols - 10)}`, 'x'.repeat(cols), 'x'.repeat(20)];
    fs.writeFileSync(out, ['', RULE, ...typed, '', RULE, ''].join('\n'));
    return { code: 0, err: '' };
  };
  return { run, calls };
};
const at = (width) => Math.floor(width / 12.08);

test('widthFor (#408): a probe that shows nothing typed is probed again, not read as 80 columns', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'speckit-408-'));
  const { run, calls } = fakeVhs((width, n) => (n === 1 ? null : at(width)));
  assert.equal(await widthFor(work, {}, 1692, run), 1692);
  assert.deepEqual(calls, [1692, 1692]);
});

test('widthFor (#408): probes that never give 140 columns fail with what they read, not with a width nobody probed', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'speckit-408-'));
  const { run } = fakeVhs(() => null);
  await assert.rejects(widthFor(work, {}, 1692, run), /no width gave 140 columns.*1692 px: nothing typed/s);
});

// 2026-12-08 on Windows: pwsh came up after every probe had typed its line, so all six showed nothing and the run
// stopped before the session started. A tape waits for the shell's prompt before it types; a fake vhs that drops
// what is typed before a Wait shows the difference.
const slowShell = (tapeFile) => {
  const lines = fs.readFileSync(tapeFile, 'utf8').split('\n');
  const firstType = lines.findIndex((l) => l.startsWith('Type '));
  return lines.slice(0, firstType).some((l) => /^Wait\b/.test(l));
};

test('widthFor: a probe waits for the shell\'s prompt before it types, so a slow pwsh still gives a reading', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'speckit-408-'));
  const { run: fake } = fakeVhs((width) => at(width));
  const run = async (tapeFile, ...rest) => {
    if (slowShell(tapeFile)) return fake(tapeFile, ...rest);
    const out = /Output "([^"]+)"/.exec(fs.readFileSync(tapeFile, 'utf8'))[1];
    fs.writeFileSync(out, ['', RULE, '', RULE, ''].join('\n'));
    return { code: 0, err: '' };
  };
  assert.equal(await widthFor(work, {}, 1692, run), 1692);
});

test('every variant\'s tape waits for the shell\'s prompt before it types the claude command', () => {
  for (const variant of ['band', 'pane', 'memory', 'breakdown']) {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'speckit-tape-')), 'live.tape');
    fs.writeFileSync(file, tape({ work: path.dirname(file), repo: 'repo', variant, width: 1692 }));
    assert.ok(slowShell(file), `the ${variant} tape types before a Wait`);
  }
});

// #566: the work folder is removed whole before a run, so only a new or empty folder, or an earlier run's, is taken.
test('workProblem (#566): a new, empty or earlier run\'s work folder is taken; one holding anything else is refused', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'speckit-566-'));
  assert.equal(workProblem(path.join(tmp, 'new'), LIVE_BOARD_WRITES, 'live-board'), null, 'no such folder yet');
  const former = path.join(tmp, 'former');
  for (const d of ['repo', 'config']) fs.mkdirSync(path.join(former, d), { recursive: true });
  for (const f of ['probe-1.txt', 'probe-1.tape', 'probe-12.txt', 'live.tape', 'frames.txt', 'before.sha', 'after.sha']) fs.writeFileSync(path.join(former, f), '');
  assert.equal(workProblem(former, LIVE_BOARD_WRITES, 'live-board'), null, 'every name a run writes');
  const mine = path.join(tmp, 'mine');
  fs.mkdirSync(mine);
  assert.equal(workProblem(mine, LIVE_BOARD_WRITES, 'live-board'), null, 'an empty folder');
  fs.writeFileSync(path.join(mine, 'notes.md'), 'keep me');
  fs.writeFileSync(path.join(mine, 'frames.txt'), '');
  assert.match(workProblem(mine, LIVE_BOARD_WRITES, 'live-board'), /mine holds notes\.md, which no run of live-board wrote, and a run starts by removing the folder/);
  fs.writeFileSync(path.join(mine, 'probe-x.txt'), '');
  assert.match(workProblem(mine, LIVE_BOARD_WRITES, 'live-board'), /holds notes\.md, probe-x\.txt, which no run/, 'a probe name needs its number');
  assert.match(workProblem(path.join(mine, 'notes.md'), LIVE_BOARD_WRITES, 'live-board'), /notes\.md is a file, not a folder/);
});

test('live-board (#566): a work folder holding another file is refused before anything is removed', () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'speckit-566-'));
  fs.writeFileSync(path.join(work, 'notes.md'), 'keep me');
  const r = spawnSync(process.execPath, [path.join(ROOT, 'tools', 'live-board.mjs'), 'band', work], { encoding: 'utf8' });
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /holds notes\.md, which no run of live-board wrote/);
  assert.deepEqual(fs.readdirSync(work), ['notes.md']);
  assert.equal(fs.readFileSync(path.join(work, 'notes.md'), 'utf8'), 'keep me');
});

// #568: on Windows vhs 2.0.0 leaves stale cells on the screen (an old band, the banner's "Claude Code" over the
// status line), so L4 read "status line: none" while the session drew it; 0.12.1 there, and 2.0.0 on Linux, pass.
// 2.0.1 reads the window title that left them (charmbracelet/vhs#854) and passes there (#592). The tool refuses 2.0.0
// on Windows before it removes or starts anything, rather than reporting a check it cannot see.
test('vhsProblem (#568, #592): vhs 2.0.0 alone is refused, on Windows only, naming the release that works there', () => {
  const refused = vhsProblem('vhs version v2.0.0 (dda4e9d)', 'win32');
  assert.match(refused ?? '', /vhs 2\.0\.0 on Windows/);
  assert.match(refused ?? '', /use vhs 2\.0\.1 or later/, 'says what to use instead');
  assert.match(refused ?? '', /#568/);
  for (const v of ['v2.0.1 (7952ba1)', 'v2.0.10 (abc)', 'v2.1.0 (abc)', 'v3.0.0 (abc)', 'v12.0.0 (abc)']) {
    assert.equal(vhsProblem(`vhs version ${v}`, 'win32'), null, `${v} has the fix`);
  }
  assert.equal(vhsProblem('vhs version v0.12.1 (24fa225)', 'win32'), null);
  assert.equal(vhsProblem('vhs version v2.0.0 (dda4e9d)', 'linux'), null, 'passes L3 to L6 on Linux');
  assert.equal(vhsProblem('vhs version v2.0.0 (dda4e9d)', 'darwin'), null, "CI's macOS job runs it");
  assert.equal(vhsProblem('something else', 'win32'), null, 'an unreadable version is no reason to refuse');
});

test('live-board (#568): with vhs 2.0.0 on PATH on Windows the run is refused before any folder is made', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'live-board-568-'));
  try {
    const work = path.join(tmp, 'work');
    const r = spawnSync(process.execPath, [...windowsWithVhs('v2.0.0 (dda4e9d)'), path.join(ROOT, 'tools', 'live-board.mjs'), 'band', work], { encoding: 'utf8' });
    assert.equal(r.status, 2, r.stderr);
    assert.match(r.stderr, /on Windows leaves stale cells.*#568/);
    assert.equal(fs.existsSync(work), false, 'no work folder made');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
