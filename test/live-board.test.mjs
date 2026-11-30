// Run: npm test (or node tools/test.mjs test/live-board.test.mjs)
// tools/live-board.mjs runs the board's interactive checks through vhs, which CI does not have. These
// check how it reads L3 to L6 off the screens, on screens written by hand in vhs's text format: one
// screen after each command of the tape, between lines of 80 box rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { verdicts, widthFor } from '../tools/live-board.mjs';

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
