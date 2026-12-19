#!/usr/bin/env node
// The board mod's interactive checks, specs/004-board-clear/quickstart.md L3 to L6, in a real Claude
// Code TUI at no cost. vhs types the keys into an interactive session, 140 columns wide, that talks to
// a fake Anthropic API on localhost: a scripted model that launches spec-auditors, which report PASS
// at once. The session runs in a throwaway Spec Kit repo, with the team installed into a throwaway
// config dir and the mod loaded with --plugin-dir from this checkout. vhs writes its frames as text,
// no GIF, and the checks are read off them.
//
// Usage: node tools/live-board.mjs [band|pane|memory|breakdown] [work dir]
//   The work dir is removed whole first, so it must be new, empty or an earlier run's (tools/work-dir.mjs, #566).
//   band (the default): L4 presses the band's [ clear ]: ctrl+x tab gives the band the keyboard, Tab
//     twice moves its ring to [ clear ], Enter presses it.
//   pane: L4 presses the pane's [ clear ] by its hotkey c. ctrl+x tab gives an open pane the keyboard
//     only while the band has no buttons, so the band is hidden first (ctrl+x ctrl+a). Claude Code
//     ignores that chord while the cleared band draws nothing, so the band stays hidden and L5 is
//     not checked.
//   memory (013, M1 to M4): the memory pane and the resume row. setup keeps `.git/speckit-team/board-memory.json` with the history
//     on and more done prompts than the pane's body fits; the tape types a prompt, opens
//     `/speckit-board memory`, hides the band, gives the pane the keyboard (ctrl+x tab, as the pane variant does) and presses PageDown and Down. M1: the pane
//     lists the typed prompt as an open row; M2: the scroll key moved the list. The newest seeded prompt is open, so
//     M3 reads the resume row before the typed prompt is sent (its open count, that prompt and the feature's next
//     step, FR-008) and M4 reads its absence on the pane screens that still draw the band (FR-015, #545).
//   breakdown (014, B1 to B4, #604): the board on a feature the Jira module shaped. setup gives the spec the
//     `**Modules**: jira` line and two stories whose priorities run against their numbers, and labels every task
//     [SHARED] or [US<n>]; the tape opens `/speckit-board`, ticks a task from Claude Code's own `!` shell and refreshes.
//     B1: the pane lists the epic, Shared work and the stories by priority; B2: each group's count; B3: the next task,
//     and no phase heading of tasks.md; B4: the tick and a refresh raise the story's count.
// Needs vhs, git and claude on PATH, and ffmpeg (vhs 2 refuses to start without it); vhs runs pwsh on Windows. vhs
// 2.0.0 leaves stale cells on the screen there, so L4 fails on a status line the session drew: the tool refuses it on
// Windows, and 2.0.1 has the fix (#568, #592). Exits 1 if a check fails.
// Last run 2026-12-13 against Claude Code 2.1.346, with vhs 0.12.1 on Windows and 2.0.0 on Linux; CI's live-board job
// runs it on Linux and macOS with the versions .github/workflows/test.yml pins.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LIVE_BOARD_WRITES, workProblem } from './work-dir.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const COLUMNS = 140;
// The prompt L5 types 4 s after starting the third agent; the screen that shows it must show the band.
const MARK = 'fourseconds';
const BAND = /\[ board \] \[ clear \] \[ hide \]/;
const PANE_CLEAR = /\[ clear \] \[ close \]/;
const TOAST = /cleared 2 agent rows, pane and band\./;
// The cleared pane's one line: no phase, task or agent row is left (#150).
const CLEARED_PANE = /cleared; refresh or the next team agent brings it back/;
const ROW = /spec-auditor\s+(running|PASS)/;
const STATUS = /^\s*(⚠ speckit-board: .*?)\s*$/m;
// Every tape waits for the shell's prompt (vhs's default, a last line ending in >) before it types: on Windows pwsh
// can come up after a tape has typed, and the keys are lost (2026-12-08: all six width probes showed nothing).
const READY = 'Wait';

// vhs's text output: one screen after each command of the tape, between lines of 80 box rules (the
// TUI's own rules span the terminal, so they are longer).
export const screens = (text) => text.split(/^─{80}$/m);
// The terminal's width: Claude Code's rules span it, as does a wrapped line.
export const widest = (text) => Math.max(0, ...text.split(/\r?\n/).map((l) => [...l].length));
// A width probe's columns: its widest line that holds the typed x's, or null when no screen shows them. vhs's own
// 80-character screen rules are no reading (#408: on Windows a first probe typed before pwsh was ready showed only them).
export const probeColumns = (text) => {
  const typed = text.split(/\r?\n/).filter((l) => l.includes('xxxx'));
  return typed.length ? widest(typed.join('\n')) : null;
};

// What the memory variant types, so the pane has an open prompt to list.
const TYPED = 'remember the milk';
const SEEDED = 60;
// Only the pane's rows count: its edge is the │ before them, and the command's answer in the transcript lists the same prompts.
// [^\S\r\n] and not \s: a blank pane row is a bare │, and \s would read on into the transcript's row on the next line (#592).
const MEMORY_ID = /│[^\S\r\n]*[○✓–][^\S\r\n]+(p\d+)\b/g;
const idsOf = (screen) => new Set([...screen.matchAll(MEMORY_ID)].map((m) => m[1]));

// The resume row (013 FR-008): open count, newest open prompt, feature and its next step.
const RESUME_ROW = /resume · (\d+) open · "([^"]*)" · (\S+) next (T\d+)/;
const RESUMED = `seeded prompt ${SEEDED}`;

// M1: after the typed prompt, a MEMORY pane lists it as an open row. M2: the last MEMORY pane shows a prompt id the first did not.
// M3: up to the screen with the typed prompt in the box, the band draws the resume row of the seeded memory. M4: no pane
// screen that still draws the band draws the row, since a prompt was sent (#545).
function memoryVerdicts(all) {
  const typed = all.findIndex((s) => s.includes(`❯ ${TYPED}`));
  const panes = all.map((s, i) => [s, i]).filter(([s, i]) => typed >= 0 && i > typed && /│[^\S\r\n]*MEMORY/.test(s));
  const open = new RegExp(`│[^\\S\\r\\n]*○[^\\S\\r\\n]+p\\d+\\b.*${TYPED}`);
  const first = panes[0]?.[0];
  const last = panes.at(-1)?.[0];
  const rows = typed >= 0 ? all.slice(0, typed + 1).map((s) => RESUME_ROW.exec(s)).filter(Boolean) : [];
  const banded = panes.filter(([s]) => s.includes('◆ 001-greet'));
  return [
    {
      id: 'M1', name: 'the memory pane lists the prompt typed in the session as an open row',
      ok: typed >= 0 && panes.length > 0 && panes.some(([s]) => open.test(s)),
      note: typed < 0 ? 'the typed prompt never showed' : `${panes.length} pane screens`,
    },
    {
      id: 'M2', name: 'a scroll key moves the pane: its last screen shows a prompt the first did not',
      ok: panes.length > 1 && [...idsOf(last)].some((id) => !idsOf(first).has(id)),
      note: panes.length < 2 ? 'no pane after the scroll key' : '',
    },
    {
      id: 'M3', name: 'before the first prompt the band draws the resume row: 1 open, the newest open prompt, the next step',
      ok: rows.some(([, n, text, feature, step]) => n === '1' && text === RESUMED && feature === '001-greet' && step === 'T002'),
      note: rows.length ? rows[0][0] : 'no resume row before the prompt',
    },
    {
      id: 'M4', name: 'once a prompt is sent the resume row is gone: no pane screen with the band draws it',
      ok: banded.length > 0 && banded.every(([s]) => !/resume · /.test(s)),
      note: `${banded.length} pane screens with the band`,
    },
  ];
}

// The pane's rows on one screen: what follows the last │ of each line that has one (the pane docks right of the
// transcript). A group row is a story, Shared work or no story with its done/total count.
const paneRows = (screen) => screen.split(/\r?\n/).filter((l) => l.includes('│')).map((l) => l.slice(l.lastIndexOf('│') + 1).trimEnd());
const GROUP = /^\S (Shared work|no story|US\d+ .+? · \S+) (\d+\/\d+)$/;
const groupsOf = (rows) => rows.map((r, i) => [GROUP.exec(r), i]).filter(([m]) => m).map(([m, i]) => ({ title: m[1], count: m[2], i }));
const BD_ORDER = [['Shared work', '1/1'], ['US2 Receive a receipt · P1', '0/2'], ['US1 Pay an invoice by card · P2', '1/2']];

// B1 to B4, read off the first pane screen that draws the epic before the tick, and the screens after the tick.
function breakdownVerdicts(all) {
  const opened = all.findIndex((s) => /pane opened/.test(s));
  const ticked = all.findIndex((s) => s.includes('! cp .git/ticked-tasks.md'));
  const before = all.slice(opened < 0 ? all.length : opened, ticked < 0 ? all.length : ticked).map(paneRows)
    .find((rows) => rows.some((r) => r.startsWith('epic ')));
  const groups = before ? groupsOf(before) : [];
  const epicAt = before ? before.findIndex((r) => r.startsWith('epic ')) : -1;
  const us2 = groups.find((g) => g.title.startsWith('US2 '));
  const phases = all.slice(Math.max(0, opened)).flatMap(paneRows).filter((r) => /^Phase \d+\b/.test(r));
  const after = ticked < 0 ? [] : all.slice(ticked).flatMap((s) => groupsOf(paneRows(s)));
  return [
    {
      id: 'B1', name: `the pane lists "epic ${EPIC}", then Shared work, then the stories by priority (US2 P1 before US1 P2)`,
      ok: Boolean(before) && before[epicAt] === `epic ${EPIC}` && epicAt < (groups[0]?.i ?? -1)
        && groups.map((g) => g.title).join('|') === BD_ORDER.map(([t]) => t).join('|'),
      note: before ? groups.map((g) => g.title).join(', ') || 'no group rows' : 'no pane screen with an epic row',
    },
    {
      id: 'B2', name: 'each group shows its done/total count: Shared work 1/1, US2 0/2, US1 1/2',
      ok: groups.length === BD_ORDER.length && groups.every((g, k) => g.count === BD_ORDER[k][1]),
      note: groups.map((g) => g.count).join(', '),
    },
    {
      id: 'B3', name: "the next task, T002, is the row under its story, and no phase heading of tasks.md is drawn",
      ok: Boolean(us2) && /^\s*▶ T002 \[US2\]/.test(before[us2.i + 1] ?? '') && phases.length === 0,
      note: phases.length ? `drawn: ${phases[0]}` : '',
    },
    {
      id: 'B4', name: "ticking T005 from Claude Code's ! shell, then a refresh, shows US1 at 2/2",
      ok: ticked >= 0 && after.some((g) => g.title === 'US1 Pay an invoice by card · P2' && g.count === '2/2'),
      note: ticked < 0 ? 'the tick was never typed' : '',
    },
  ];
}

// The checks, read off the screens and the two hash files L6 writes from Claude Code's own shell.
export function verdicts(text, { before, after, variant = 'band' }) {
  const all = screens(text);
  if (variant === 'memory') return memoryVerdicts(all);
  if (variant === 'breakdown') return breakdownVerdicts(all);
  const width = widest(text);
  const opened = all.findIndex((s) => /pane opened/.test(s));
  const cleared = all.findIndex((s) => TOAST.test(s));
  const asked = all.findIndex((s, i) => i > cleared && cleared >= 0 && /❯ board one more/.test(s));
  const marked = all.findIndex((s, i) => i > asked && asked >= 0 && s.includes(MARK));
  const between = cleared >= 0 && asked > cleared ? all.slice(cleared, asked) : [];
  const status = (s) => STATUS.exec(s ?? '')?.[1];
  const results = [
    {
      id: 'L3', name: `at ${COLUMNS} columns the pane shows [ clear ] and the band [ board ] [ clear ] [ hide ]`,
      ok: width === COLUMNS && opened >= 0 && all.slice(opened).some((s) => BAND.test(s) && PANE_CLEAR.test(s)),
      note: `${width} columns`,
    },
    {
      id: 'L4', name: variant === 'band'
        ? "pressing the band's [ clear ] toasts, empties the pane, removes the band, keeps the status line"
        : "pressing the pane's [ clear ] toasts, empties the pane, keeps the status line (the band was hidden first)",
      ok: cleared >= 0 && CLEARED_PANE.test(all[cleared]) && between.length > 0 && between.every((s) => !BAND.test(s))
        && Boolean(status(all[cleared - 1])) && status(all[cleared - 1]) === status(all[cleared]),
      note: cleared < 0 ? 'no clear toast' : `status line: ${status(all[cleared]) ?? 'none'}`,
    },
    variant === 'band'
      ? {
        id: 'L5', name: 'one more team agent brings its row and the band back within 4 s',
        ok: asked >= 0 && marked > asked && all.slice(asked, marked + 1).some((s) => BAND.test(s) && ROW.test(s)),
        note: marked < 0 ? 'the third agent never got its turn' : '',
      }
      : { id: 'L5', name: 'not checked: the band stays hidden in the pane variant', ok: true, skipped: true, note: '' },
    {
      id: 'L6', name: 'the state files, spec, plan, tasks and feature.json are byte for byte the same before and after',
      ok: Boolean(before?.trim()) && before === after,
      note: `${before?.trim() ? before.trim().split('\n').length : 0} files hashed`,
    },
  ];
  return results;
}

// 014 (#604): a feature the Jira module shaped. US2 is P1 and US1 P2, so the board's order by priority shows; T002 is the
// next open task. The tape copies TICKED over tasks.md to tick T005, the last open task of US1.
const EPIC = 'Invoice payments';
const JIRA_SPEC = ['# Feature Specification: Invoice payments', '', '**Feature Branch**: `001-greet`', '**Status**: Approved', '**Modules**: jira', '',
  '## User Scenarios & Testing', '', '### User Story 1 - Pay an invoice by card (Priority: P2)', '', '### User Story 2 - Receive a receipt (Priority: P1)', '',
  '## Requirements', '', '- **FR-001**: a customer can pay an open invoice by card.', ''].join('\n');
const JIRA_TASKS = ['# Tasks: Invoice payments', '', '## Phase 1: Setup', '', "- [X] T001 [SHARED] Add the payment provider's test keys", '',
  '## Phase 2: User Story 2', '', '- [ ] T002 [US2] Test that a paid invoice sends a receipt', '- [ ] T003 [US2] Send the receipt', '',
  '## Phase 3: User Story 1', '', '- [X] T004 [US1] Test that paying by card marks the invoice paid', '- [ ] T005 [US1] Card payment form', ''].join('\n');
const TICKED = '.git/ticked-tasks.md';

// A throwaway Spec Kit repo as far as the board can tell, the team installed beside it.
function setup(work, variant = 'band') {
  const repo = path.join(work, 'repo');
  const cfg = path.join(work, 'config');
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(cfg, { recursive: true });
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', ...a], { cwd: repo, stdio: 'ignore' });
  const write = (rel, text) => { fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true }); fs.writeFileSync(path.join(repo, rel), text); };
  git('init', '-q', '-b', '001-greet');
  git('config', 'core.hooksPath', process.platform === 'win32' ? 'NUL' : '/dev/null'); // #574: none of the user's git hooks
  write('.specify/feature.json', JSON.stringify({ feature_directory: 'specs/001-greet' }));
  write('.specify/memory/constitution.md', '# Constitution\n');
  write('specs/001-greet/spec.md', '# Feature: greet\n\n- FR-001: greet(name) returns "Hello, name".\n');
  write('specs/001-greet/plan.md', '# Plan: greet\n');
  write('specs/001-greet/tasks.md', '# Tasks: greet\n\n## Phase 1: Setup\n\n- [X] T001 Create src/greet.js\n\n## Phase 2: User Story 1\n\n- [ ] T002 [US1] Test greet in test/greet.test.js\n- [ ] T003 [US1] Implement greet in src/greet.js\n');
  if (variant === 'breakdown') {
    write('specs/001-greet/spec.md', JIRA_SPEC);
    write('specs/001-greet/tasks.md', JIRA_TASKS);
  }
  git('add', '-A');
  git('commit', '-qm', 'spec, plan and tasks');
  if (variant === 'breakdown') write(TICKED, JIRA_TASKS.replace('- [ ] T005', '- [X] T005'));
  // 013: the memory the pane reads, with the history on and every seeded prompt done but the newest, which the resume row names (M3).
  const now = Date.now();
  const prompts = Array.from({ length: SEEDED }, (_, i) => ({ id: `p${i + 1}`, at: now - (SEEDED - i + 1) * 60000, text: `seeded prompt ${i + 1}`, status: i + 1 === SEEDED ? 'open' : 'done' }));
  fs.mkdirSync(path.join(repo, '.git', 'speckit-team'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.git', 'speckit-team', 'board-memory.json'), JSON.stringify({ version: 1, history: true, next: SEEDED + 1, prompts, notes: [] }));
  execFileSync(process.execPath, [path.join(ROOT, 'install.mjs'), '--claude-dir', cfg], { stdio: 'ignore' });
  return { repo, cfg };
}

// Built at run time so that no tool mistakes the fake key for a real one.
const KEY = ['sk', 'ant', 'fake', 'live', 'board', '0123456789abcdef'].join('-');

// No onboarding, the fake key approved and the repo trusted, so nothing waits for a person.
function seed(cfg, repo) {
  const project = { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true };
  fs.writeFileSync(path.join(cfg, '.claude.json'), JSON.stringify({
    hasCompletedOnboarding: true,
    customApiKeyResponses: { approved: [KEY.slice(-20)], rejected: [] },
    projects: { [repo]: project, [repo.replaceAll('\\', '/')]: project },
  }, null, 2));
}

const textOf = (c) => (typeof c === 'string' ? c : Array.isArray(c) ? c.filter((p) => p?.type === 'text').map((p) => p.text).join('\n') : '');
const auditor = (marker) => ({ name: 'Agent', input: { description: `Audit ${marker.split(' ').at(-1)}`, subagent_type: 'spec-auditor', prompt: `${marker}: go`, run_in_background: false } });

// The scripted model. An agent is told apart by the marker in its first message, the main session by
// its last user message: an interactive request ends with a system-role message after it, and a typed
// prompt can share its message with a `!` command's result, so the prompt is looked for first.
function answer(b) {
  if (!Array.isArray(b.tools) || b.tools.length === 0) return { text: 'ok' };
  const msgs = b.messages ?? [];
  if (/board auditor (one|two|three)/.test(textOf(msgs.find((m) => m.role === 'user')?.content))) return { text: 'No findings.\nVERDICT: PASS' };
  const said = textOf(msgs.findLast((m) => m.role === 'user')?.content);
  if (said.includes('board run two auditors')) return [auditor('board auditor one'), auditor('board auditor two')];
  if (said.includes('board one more')) return [auditor('board auditor three')];
  return { text: 'ok' };
}

function fakeApi() {
  let ids = 0;
  return http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (req.method !== 'POST' || !req.url.startsWith('/v1/messages')) { res.writeHead(404); res.end('{}'); return; }
      let b = {};
      try { b = JSON.parse(body); } catch { /* answered as a side request */ }
      const step = answer(b);
      const blocks = (Array.isArray(step) ? step : [step]).map((s, i) => (s.name ? { type: 'tool_use', id: `toolu_live_${++ids}_${i}`, name: s.name, input: s.input } : { type: 'text', text: s.text }));
      const stop = blocks.some((x) => x.type === 'tool_use') ? 'tool_use' : 'end_turn';
      const message = { id: `msg_live_${ids}`, type: 'message', role: 'assistant', model: 'claude-fake', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
      if (!b.stream) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ...message, content: blocks, stop_reason: stop })); return; }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const event = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      event('message_start', { message: { ...message, content: [], stop_reason: null } });
      blocks.forEach((x, index) => {
        const tool = x.type === 'tool_use';
        event('content_block_start', { index, content_block: tool ? { ...x, input: {} } : { type: 'text', text: '' } });
        event('content_block_delta', { index, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(x.input) } : { type: 'text_delta', text: x.text } });
        event('content_block_stop', { index });
      });
      event('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } });
      event('message_stop', {});
      res.end();
    });
  });
}

// vhs on Windows resolves `bash` to WSL, which has neither the environment nor claude; pwsh has both.
const SHELL = process.platform === 'win32' ? 'pwsh' : 'bash';

// Spawned, not spawnSync: the fake API answers from this process while vhs runs.
function vhs(tapeFile, work, env) {
  return new Promise((resolve) => {
    const child = spawn('vhs', [tapeFile], { cwd: work, env, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => resolve({ code: 1, err: e.message }));
    child.on('close', (code) => resolve({ code, err }));
  });
}

// The font vhs finds differs by OS, and with it the pixels a column takes. A probe types a line longer
// than the terminal, so its first row is as wide as the terminal; a few probes find the width in
// pixels that gives COLUMNS columns. 1692 pixels gave 140 on Windows 11. A probe that shows no typed line is
// run again; when none gives COLUMNS the run fails with the readings, never with a width it did not probe (#408).
// #568: vhs 2.0.0 on Windows drew stale cells over the status line (L4 "status line: none") where 0.12.1, and 2.0.0
// on Linux, passed L3 to L6 on the same Claude Code (2.1.346, 2026-12-13). It misread the window title `✳ Claude Code`;
// 2.0.1 reads it and passes L4 and B4 on Windows, where 2.0.0 failed both beside it (2.1.353, 2026-12-19, #592). An
// unreadable version is let through. docs/media/record.mjs refuses it too, so the message names no check of this tool's.
export function vhsProblem(versionText, platform) {
  const m = /v(\d+)\.(\d+)\.(\d+)/.exec(versionText ?? '');
  if (platform !== 'win32' || m?.[0] !== 'v2.0.0') return null;
  return 'vhs 2.0.0 on Windows leaves stale cells on the screen (drawn over the status line, among others); use vhs 2.0.1 or later there (#568)';
}

export async function widthFor(work, env, start = 1692, run = vhs) {
  let width = start;
  const seen = [];
  for (let probe = 1; probe <= 6; probe++) {
    const out = path.join(work, `probe-${probe}.txt`);
    const file = path.join(work, `probe-${probe}.tape`);
    fs.writeFileSync(file, [`Output "${out}"`, `Set Shell ${SHELL}`, 'Set FontSize 16', `Set Width ${width}`, 'Set Height 300',
      'Set TypingSpeed 1ms', READY, `Type "${'x'.repeat(COLUMNS * 2)}"`, 'Sleep 1s'].join('\n'));
    const { code, err } = await run(file, work, env);
    if (code !== 0) throw new Error(`the width probe failed: vhs exited ${code}\n${err.slice(-1500)}`);
    const columns = probeColumns(fs.readFileSync(out, 'utf8'));
    seen.push(`${width} px: ${columns ?? 'nothing typed'}`);
    if (columns === COLUMNS) return width;
    // Nothing typed on screen: the same width again.
    if (columns !== null) width = Math.round(width * (COLUMNS + 0.5) / columns);
  }
  throw new Error(`no width gave ${COLUMNS} columns in ${seen.length} probes (${seen.join('; ')}); the probes' screens are in ${work}`);
}

// The keys. L6 hashes the same files before and after the clear from Claude Code's own `!` shell.
export function tape({ work, repo, variant, width }) {
  if (variant === 'breakdown') {
    return [
      `Output "${path.join(work, 'frames.txt')}"`, `Set Shell ${SHELL}`,
      'Set FontSize 16', `Set Width ${width}`, 'Set Height 900', 'Set TypingSpeed 10ms', READY,
      `Type "cd '${repo}'; claude --plugin-dir '${path.join(ROOT, 'mods', 'speckit-board')}' --permission-mode default"`,
      'Enter', 'Sleep 12s',
      'Type "/speckit-board"', 'Sleep 500ms', 'Enter', 'Sleep 4s',
      `Type "!cp ${TICKED} specs/001-greet/tasks.md"`, 'Sleep 300ms', 'Enter', 'Sleep 3s',
      'Type "/speckit-board refresh"', 'Sleep 500ms', 'Enter', 'Sleep 4s',
    ].join('\n');
  }
  if (variant === 'memory') {
    return [
      `Output "${path.join(work, 'frames.txt')}"`, `Set Shell ${SHELL}`,
      'Set FontSize 16', `Set Width ${width}`, 'Set Height 900', 'Set TypingSpeed 10ms', READY,
      `Type "cd '${repo}'; claude --plugin-dir '${path.join(ROOT, 'mods', 'speckit-board')}' --permission-mode default"`,
      'Enter', 'Sleep 12s',
      `Type "${TYPED}"`, 'Sleep 300ms', 'Enter', 'Sleep 4s',
      'Type "/speckit-board memory"', 'Sleep 500ms', 'Enter', 'Sleep 4s',
      // As in the pane variant: with the band's buttons drawn ctrl+x tab goes to the band, so hide it first.
      'Ctrl+X', 'Sleep 400ms', 'Ctrl+A', 'Sleep 1500ms', 'Ctrl+X', 'Sleep 400ms', 'Tab', 'Sleep 1s',
      'PageDown', 'Sleep 1500ms', 'Down', 'Sleep 1s', 'Down', 'Sleep 1s',
    ].join('\n');
  }
  const hashes = (file) => `!git hash-object .git/speckit-team/*/*.json specs/*/spec.md specs/*/plan.md specs/*/tasks.md .specify/feature.json > '${path.join(work, file).replaceAll('\\', '/')}'`;
  const press = variant === 'band'
    ? ['Ctrl+X', 'Sleep 400ms', 'Tab', 'Sleep 800ms', 'Tab', 'Sleep 800ms', 'Enter', 'Sleep 3s', 'Escape', 'Sleep 1s']
    : ['Ctrl+X', 'Sleep 400ms', 'Ctrl+A', 'Sleep 1500ms', 'Ctrl+X', 'Sleep 400ms', 'Tab', 'Sleep 1s', 'Type "c"', 'Sleep 3s',
      'Escape', 'Sleep 1s', 'Ctrl+X', 'Sleep 400ms', 'Ctrl+A', 'Sleep 2s'];
  return [
    `Output "${path.join(work, 'frames.txt')}"`,
    `Set Shell ${SHELL}`,
    // The width widthFor found for 140 columns; L3 checks the width the screens show.
    'Set FontSize 16', `Set Width ${width}`, 'Set Height 900', 'Set TypingSpeed 10ms', READY,
    `Type "cd '${repo}'; claude --plugin-dir '${path.join(ROOT, 'mods', 'speckit-board')}' --permission-mode default"`,
    'Enter', 'Sleep 12s',
    'Type "/speckit-board"', 'Sleep 500ms', 'Enter', 'Sleep 4s',
    'Type "board run two auditors"', 'Sleep 300ms', 'Enter', 'Sleep 15s',
    `Type "${hashes('before.sha')}"`, 'Sleep 300ms', 'Enter', 'Sleep 4s',
    ...press,
    `Type "${hashes('after.sha')}"`, 'Sleep 300ms', 'Enter', 'Sleep 4s',
    'Type "board one more"', 'Sleep 300ms', 'Enter', 'Sleep 4s', `Type "${MARK}"`, 'Sleep 300ms', 'Ctrl+U',
    'Sleep 4s',
  ].join('\n');
}

async function main() {
  const variant = process.argv[2] ?? 'band';
  if (!['band', 'pane', 'memory', 'breakdown'].includes(variant)) { console.error('usage: node tools/live-board.mjs [band|pane|memory|breakdown] [work dir]'); process.exit(2); }
  const named = process.argv[3] ? path.resolve(process.argv[3]) : null;
  // #566: the folder is removed whole next, so a mistyped path or `.` is refused first.
  const problem = named && workProblem(named, LIVE_BOARD_WRITES, 'live-board');
  if (problem) { console.error(`live-board: ${problem}`); process.exit(2); }
  let vhsVersion = '';
  try { vhsVersion = execFileSync('vhs', ['--version'], { encoding: 'utf8' }); } catch { /* not on PATH: the width probe says so */ }
  const vhsRefused = vhsProblem(vhsVersion, process.platform);
  if (vhsRefused) { console.error(`live-board: ${vhsRefused}`); process.exit(2); }
  const work = named ?? fs.mkdtempSync(path.join(os.tmpdir(), 'speckit-live-board-'));
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  const { repo, cfg } = setup(work, variant);
  seed(cfg, repo);
  const server = fakeApi();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE|ANTHROPIC_|AI_AGENT$)/.test(k))),
    CLAUDE_CONFIG_DIR: cfg, ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`, ANTHROPIC_API_KEY: KEY,
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1',
    // Foreground agents, and fullscreen, where the pane docks beside the transcript.
    CLAUDE_CODE_FORK_SUBAGENT: '0', CLAUDE_CODE_NO_FLICKER: '1',
  };
  const width = await widthFor(work, env);
  fs.writeFileSync(path.join(work, 'live.tape'), `${tape({ work, repo, variant, width })}\n`);
  const { code, err } = await vhs(path.join(work, 'live.tape'), work, env);
  server.close();
  if (code !== 0) { console.error(`${err.slice(-2000)}\nvhs exited ${code}; the files are in ${work}`); process.exit(1); }
  const read = (f) => (fs.existsSync(path.join(work, f)) ? fs.readFileSync(path.join(work, f), 'utf8') : '');
  const results = verdicts(read('frames.txt'), { before: read('before.sha'), after: read('after.sha'), variant });
  const version = /Claude Code v([\d.]+)/.exec(read('frames.txt'))?.[1] ?? 'unknown';
  console.log(`Claude Code ${version}, ${variant} variant, ${width} pixels wide, screens and hashes in ${work}`);
  for (const r of results) console.log(`${r.skipped ? '-' : r.ok ? '✓' : '✗'} ${r.id} ${r.name}${r.note ? ` (${r.note})` : ''}`);
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) await main();
