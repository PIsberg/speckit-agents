import { expect, mock, test } from 'claude-code/testing'
import type { AgentInfo, CommandSpec, On, PaneOpenArgs } from 'claude-code'
import type { Engine, MockClock } from 'claude-code/testing'

import { memoryFileFor } from '../hooks/memory'
import { fingerprint, fingerprintFiles } from '../hooks/model'

// The runtime has it; the tsconfig Claude Code lays beside the mod loads no DOM or Node types.
declare function setTimeout(callback: (value?: unknown) => void, ms: number): unknown

const ROOT = '/repo'

// agent.list's answer. Claude Code after 2.1.293 (the pinned version CI type-checks against) made
// eight more AgentInfo fields required (#362). They come in through a spread, which TypeScript does
// not check for excess properties, so the mock fits the old types and the new; the board reads only
// id, description and status.
const NEWER_AGENT_FIELDS = { kind: 'local_agent', label: '', startTime: 0, cwd: ROOT, tokenCount: 0, hasRow: true } as const
const agentInfo = (id: string, type: string, description: string, status: AgentInfo['status']): AgentInfo => {
  const newer = { ...NEWER_AGENT_FIELDS, taskStatus: status === 'waiting' || status === 'idle' ? 'running' : status, tokenSamples: [] as number[] }
  return { ...newer, id, type, description, status }
}
// A second Spec Kit repo, with a feature of the same name.
const OTHER = '/other'
// A git repository with no .specify/ (013 D2). Not '/plain', which the #94 walk-up test and 005 US4-2 use
// as a Spec Kit folder that is not a git repository, where git must go on being refused.
const GIT_ONLY = '/gitonly'
const FEATURE = 'specs/001-x'
const TASKS = '## Phase 1: Setup\n- [x] T001 Create package.json\n## Phase 2: Story\n- [ ] T002 [P] Test greet\n- [ ] T003 Implement greet\n'
const DONE = TASKS.replace(/- \[ \]/g, '- [x]')
const SPEC_FILES: Record<string, string> = {
  '.specify/memory/constitution.md': '# Rules',
  [`${FEATURE}/spec.md`]: '**Status**: Approved',
  [`${FEATURE}/plan.md`]: '# Plan',
  [`${FEATURE}/tasks.md`]: TASKS,
}

const DENIED = Symbol('denied')
let lastWorld: { writer: { attempts: number } } = { writer: { attempts: 0 } }

async function world(on: On, extra: Record<string, string> = {}, opts: { hasRecords?: boolean, store?: Record<string, unknown> } = {}) {
  const fp = await fingerprint(fingerprintFiles(FEATURE).map(path => ({ path, text: SPEC_FILES[path] ?? '<missing>' })))
  const files: Record<string, string> = {
    [`${ROOT}/.specify/feature.json`]: JSON.stringify({ feature_directory: FEATURE }),
    ...Object.fromEntries(Object.entries(SPEC_FILES).map(([p, t]) => [`${ROOT}/${p}`, t])),
    ...(opts.hasRecords === false ? {} : {
      [`${ROOT}/.git/speckit-team/verdicts/001-x.json`]: JSON.stringify({ verdict: 'PASS', fingerprint: fp }),
      [`${ROOT}/.git/speckit-team/retries/001-x.json`]: JSON.stringify({ fingerprint: fp, red: ['a1'] }),
    }),
    ...extra,
  }
  const toasts: string[] = []
  const status: (string | undefined)[] = []
  const commands: CommandSpec[] = []
  const opens: PaneOpenArgs[] = []
  const clock = mock.clock(on, { now: 1_000_000 })
  // The plugin store, answered here rather than by mock.store, which owns the store events, so that a
  // test can count the writes: clear must make none (#85).
  const store = new Map<string, unknown>(Object.entries(opts.store ?? {}))
  const storeWrites = { set: 0, delete: 0 }
  on('store.get', (_$, e) => ({ value: store.get(e.key) }))
  on('store.set', (_$, e) => { storeWrites.set++; store.set(e.key, e.value); return { value: undefined } })
  on('store.delete', (_$, e) => { storeWrites.delete++; store.delete(e.key); return { value: undefined } })
  on('store.keys', () => ({ value: [...store.keys()] }))
  // git answers only inside a repo, as the real one does.
  const runs = { n: 0, reads: 0 }
  // Paths that exist but whose read is denied, as a file the user cannot open.
  const denied = new Set<string>()
  // fs.exists of the paths this names rejects, as a call the engine refuses (#94).
  const failures = { rejectsExists: (_path: string) => false }
  on('process.run', (_$, e) => {
    runs.n++
    const root = [ROOT, OTHER, GIT_ONLY].find(r => posix(e.init?.cwd ?? '').startsWith(r))
    return { value: root
      ? { exitCode: 0, stderr: '', isStdoutTruncated: false, isStderrTruncated: false,
          stdout: e.argv.includes('--show-toplevel') ? `${root}\n` : `${root}/.git\n` }
      : { exitCode: 128, stderr: 'fatal: not a git repository', isStdoutTruncated: false, isStderrTruncated: false, stdout: '' },
    }
  })
  // True for every path in `files` and every folder above one, as the real one answers.
  on('fs.exists', (_$, e) => {
    const path = posix(e.path)
    if (failures.rejectsExists(path)) return { deny: `EIO ${e.path}` }
    return { value: [ROOT, OTHER].some(r => path === `${r}/.specify`)
      || Object.keys(files).some(f => f === path || f.startsWith(`${path}/`)) }
  })
  // A real read takes time. Without it here, tests that let the poll run passed on Windows and
  // Linux and failed only on the slower macOS runner in CI; with it, they fail on any machine.
  // 013: reads and writes can be held unanswered (a promise to wait on), writes refused, each one logged.
  const hold: { read: Promise<void> | null, write: Promise<void> | null } = { read: null, write: null }
  const writer = { deny: null as string | null, attempts: 0 }
  const writes: { path: string, text: string }[] = []
  // #546: each file's version, as `$.fs.stat` answers it (0: absent); every write moves it. A write with
  // `ifVersion` lands only at that version, as the engine's conditional write does; `conditional` logs those.
  const versions: Record<string, number> = {}
  const versionOf = (path: string) => (files[path] === undefined ? 0 : versions[path] ?? 1)
  const conditional: { path: string, ifVersion: number, isSet: boolean }[] = []
  // Runs before a write's version check, as another session's write landing first would (#546).
  const race = { beforeWrite: null as null | ((path: string) => void) }
  on('fs.read', async (_$, e) => {
    runs.reads++
    readLog.push(posix(e.path))
    if (hold.read) await hold.read
    await new Promise(r => setTimeout(r, 5))
    if (denied.has(posix(e.path))) return { deny: `EACCES ${e.path}` }
    const text = files[posix(e.path)]
    return text === undefined ? { deny: `ENOENT ${e.path}` } : { value: text }
  })
  // What $.session.usage() answers, per test: a SessionUsage, DENIED, or a promise that settles later.
  const usage = { answer: (): unknown => DENIED, reads: 0 }
  on('session.usage', (async () => {
    usage.reads++
    const value = await usage.answer()
    return value === DENIED ? { deny: 'no usage' } : { value }
  }) as never)
  // The bottom of turn.complete, as Claude Code's core answers it.
  on('turn.complete', ((_$: unknown, e: { answer: string, usage?: unknown }) =>
    ({ text: e.answer, ...(e.usage ? { usage: e.usage } : {}) })) as never)
  on('fs.write', async (_$, e) => {
    writer.attempts++
    if (hold.write) await hold.write
    if (writer.deny) return { deny: writer.deny }
    const path = posix(e.path)
    // Absent from the pinned 2.1.293's types, which CI type-checks this file against.
    const ifVersion = (e as { ifVersion?: number }).ifVersion
    race.beforeWrite?.(path)
    const at = versionOf(path)
    if (ifVersion !== undefined && ifVersion !== at) {
      conditional.push({ path, ifVersion, isSet: false })
      // A result the pinned 2.1.293's types do not have (void there), hence the casts.
      return { value: { isSet: false, version: at } as never }
    }
    writes.push({ path, text: e.text })
    files[path] = e.text
    versions[path] = at + 1
    if (ifVersion === undefined) return { value: undefined }
    conditional.push({ path, ifVersion, isSet: true })
    return { value: { isSet: true, version: at + 1 } as never }
  })
  // Cast: `fs.stat` is not a hook key this repo used before, and CI type-checks against the pinned 2.1.293's types.
  ;(on as unknown as (event: string, hook: (_$: unknown, e: { path: string }) => unknown) => void)('fs.stat', (_$, e) => {
    const path = posix(e.path)
    const text = files[path]
    // The engine's shape: a missing path rejects with ` failed: ENOENT` last.
    if (text === undefined) return { deny: `fs.stat ${e.path} failed: ENOENT` }
    // `version` is absent from the pinned 2.1.293's FsStat, hence the cast.
    return { value: { kind: 'file', size: text.length, mtimeMs: 0, isLink: false, version: versionOf(path) } }
  })
  // The bottom of prompt.submit, as the engine's core answers it; what reached it is kept.
  const submits: unknown[] = []
  on('prompt.submit', ((_$: unknown, e: { text: string }) => { submits.push(e); return { text: String(e.text ?? '') } }) as never)
  on('command.register', (_$, e) => { commands.push(e); return { value: { command: 'speckit-board' } } })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  // Stands for the engine's own band: empty.
  on('ui.render', { component: 'AbovePrompt' }, ($, e) => {
    const { Box } = $.ui.resolve(e)
    return <Box key="engine-band" />
  })
  on('ui.toast', (_$, e) => { toasts.push(e.text); return { value: undefined } })
  on('ui.status', (_$, e) => { status.push(e.text); return { value: undefined } })
  on('ui.open', (_$, e) => { opens.push(e); return { value: { isPlaced: true } } })
  // fs.list: the names directly under a folder, from `files`; each call is logged (#548's cleanup reads the memory folder).
  const listed: string[] = []
  const readLog: string[] = []
  on('fs.list', (_$, e) => {
    const dir = posix(e.path ?? '').replace(/\/$/, '')
    listed.push(dir)
    const names = [...new Set(Object.keys(files).filter(f => f.startsWith(`${dir}/`)).map(f => f.slice(dir.length + 1).split('/')[0]!))]
    return { value: names.map(name => ({ name, isDirectory: !(`${dir}/${name}` in files) })) as never }
  })
  const built = { toasts, status, commands, opens, files, fp, clock, runs, denied, storeWrites, failures, usage, hold, writer, writes, submits, listed, readLog, versions, conditional, race }
  lastWorld = built
  return built
}

// The poll runs off the clock unawaited, and advance() resolves once the event loop settles: on a
// slow runner (macOS in CI) that came before the poll's file reads were back. Moves the clock, then
// waits, bounded, until the board shows what the test expects; the assertion after it says if not.
// A test that runs the clock for minutes fires the 4-second poll and the 1-second ticker every time
// on the way: about 1 s alone, but over the kit's 5000 ms default in a full npm test, where the e2e
// suites load the machine (5031 ms on 2026-10-25). The time is for a hang, not a speed check.
const CLOCK_HEAVY = { timeoutMs: 20_000 }
// The same room for a test that sends many events, each of which refreshes the board: 16 of them took
// 5292 ms in a full npm test on 2026-11-11, over the kit's 5000 ms, and passed alone.
const EVENT_HEAVY = CLOCK_HEAVY

async function poll(clock: MockClock, ms: number, isThere: () => boolean | Promise<boolean>) {
  await clock.advance(ms)
  for (let i = 0; i < 200 && !(await isThere()); i++) {
    await clock.settle()
    await new Promise(r => setTimeout(r, 10))
  }
}

// The engine hands fs hooks the platform's spelling (C:\repo\.specify on Windows).
const posix = (path: string) => path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')

const BAND = { component: 'AbovePrompt', requestId: 'band' } as const
const PANE = { component: 'Pane', requestId: 'speckit-board' } as const
const band = (bodyColumns = 135) => ({ viewport: { columns: 140, rows: 40 }, props: { hasSurvey: false, bodyColumns } })
const pane = { viewport: { columns: 140, rows: 40 }, props: { title: 'Spec Kit', isFocused: false, bodyColumns: 60, placement: 'dock' } }

type Drawn = { findAll: (query: { type?: string }) => Promise<{ text: string, props: Record<string, unknown> }[]> }

// The Texts drawn either side of the one that reads `text` exactly: a row's glyph before its name,
// its word or note after it, then the rest of the row.
async function around(ui: Drawn, text: string) {
  const texts = await ui.findAll({ type: 'Text' })
  const i = texts.findIndex(t => t.text === text)
  return { before: i > 0 ? texts[i - 1] : undefined, after: i < 0 ? undefined : texts[i + 1], then: i < 0 ? undefined : texts[i + 2] }
}

const stop = (id: string, type: string, report: string, isSecondStop = false) => ({
  agent_id: id, agent_type: type, stop_hook_active: isSecondStop, agent_transcript_path: '', last_assistant_message: report,
}) as never

test('the band shows the feature, every phase and the RED count', async ($, on) => {
  const seen = await world(on)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(seen.status.at(-1)).toBe('001-x · ◐ build (1/3) · RED 1/3')

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'speckit-board', surface, ...BAND, ...band() } as never)
    expect((await ui.find({ type: 'Text', text: '✓ audit' }))?.text).toBe('✓ audit')
    expect((await ui.find({ type: 'Text', text: '◐ build' }))?.props.color).toBe('claude')
    expect((await ui.find({ type: 'Text', text: 'RED 1/3' }))?.props.color).toBe('warning')
    await ui.press({ key: 'hide' })
    expect(await ui.find({ type: 'Text', text: 'RED 1/3' })).toBeUndefined()
    const shown = await $.command.run({ command: 'speckit-board', args: 'band' } as never)
    // Claude Code puts the plugin's name before a command's answer itself.
    expect(shown).toMatchObject({ text: 'band shown.' })
    expect(await ui.find({ type: 'Text', text: 'RED 1/3' })).toBeDefined()
    await ui.unmount()
  }
})

// Below 100 columns, which a pane docked beside the transcript leaves, the band drew every phase as a
// bare glyph, and it never said which agent was at work.
test('the band names the current phase at any width, and the team agent at work', async ($, on) => {
  await world(on)
  on('classic.SubagentStart', () => ({}))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.classic.SubagentStart({ agent_id: 'a1', agent_type: 'implementer' } as never)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'speckit-board', surface, ...BAND, ...band(70) } as never)
    expect(await ui.find({ type: 'Text', text: '◐ build' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: '✓ spec' })).toBeUndefined()
    expect(await ui.findAll({ type: 'Text', text: /^✓$/ })).toHaveLength(0)
    expect((await ui.find({ type: 'Text', text: /implementer/ }))?.text).toBe('◐ implementer 0s')
    await ui.unmount()
  }
})

test('a stale audit closes the gate and says so', async ($, on) => {
  const seen = await world(on, { [`${ROOT}/.git/speckit-team/verdicts/001-x.json`]: JSON.stringify({ verdict: 'PASS', fingerprint: 'stale' }) })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(seen.status.at(-1)).toBe('001-x · ↻ audit (edited since PASS) · 1/3 tasks · RED 1/3')
})

test('the pane lists the phases with their notes, the tasks by section, the retry meter and its controls', async ($, on) => {
  await world(on)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'speckit-board', surface, ...PANE, ...pane } as never)
    expect(await ui.find({ type: 'Text', text: 'SPEC KIT · 001-x' })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^next / }))?.text).toBe('next T002 Test greet')
    expect((await around(ui, 'audit')).after?.text).toBe('PASS')
    expect((await around(ui, 'build')).then?.text).toBe('1/3')
    expect(await ui.find({ type: 'Text', text: 'Phase 2: Story' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /T002 \[P\] Test greet/ })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: '●○○' }))?.props.color).toBe('warning')
    expect(await ui.findAll({ type: 'Button' })).toHaveLength(5)
    // 004-board-clear FR-001: a `clear` button after `band` and before `close`.
    const buttons = await ui.findAll({ type: 'Button' })
    const keys = buttons.map(b => b.key)
    expect(keys.indexOf('clear')).toBe(keys.indexOf('band') + 1)
    expect(keys.indexOf('close')).toBe(keys.indexOf('clear') + 1)
    expect(buttons[keys.indexOf('clear')]?.props).toMatchObject({ label: 'clear', hotkey: 'c' })
    await ui.unmount()
  }
})

// A real tasks.md has dozens of tasks: the pane listed every one, done or not, below the fold.
test('the pane folds finished task sections, marks the next task, and shows all on request', async ($, on) => {
  await world(on)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'speckit-board', surface, ...PANE, ...pane } as never)
    expect(await ui.find({ type: 'Text', text: 'Phase 1: Setup' })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /T001/ })).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /^\s*▶ T002 \[P\] Test greet$/ })).toBeDefined()
    await ui.press({ key: 'tasks' })
    expect(await ui.find({ type: 'Text', text: /✓ T001 Create package.json$/ })).toBeDefined()
    await ui.press({ key: 'tasks' })
    expect(await ui.find({ type: 'Text', text: /T001/ })).toBeUndefined()
    await ui.unmount()
  }
})

// #346: docked 25 rows tall, a 40-task section drew its title and nothing under it, and the arrows moved
// nothing. The pane fits the task list into the rows its body has, follows the next task, and pages.
test('#346 a task list taller than the pane shows a window over it, paged by its buttons and the wheel', async ($, on) => {
  const many = '## Phase 1: Setup\n- [x] T001 Create package.json\n## Phase 2: Story\n'
    + Array.from({ length: 40 }, (_, i) => `- [${i < 2 ? 'x' : ' '}] T${String(i + 2).padStart(3, '0')} Task ${i + 2}\n`).join('')
  await world(on, { [`${ROOT}/${FEATURE}/tasks.md`]: many })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  const roomy = { ...pane, props: { ...pane.props, scroll: { offset: 0, bodyRows: 30 } } }
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'speckit-board', surface, ...PANE, ...roomy } as never)
    const label = async (key: string) => (await ui.findAll({ type: 'Button' })).find(x => x.key === key)?.props.label
    // The next task is in view with the row before it; the end of the list is not.
    expect(await ui.find({ type: 'Text', text: /^\s*▶ T004 Task 4$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /T003 Task 3$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /T041/ })).toBeUndefined()
    expect(await label('tasks-up')).toBe('↑ 3 more')
    expect(await label('tasks-down')).toMatch(/^↓ \d+ more$/)
    expect((await ui.findAll({ type: 'Button' })).find(x => x.key === 'tasks-down')?.props.hotkey).toBe('d')
    // Paging down reaches the last task, and the down row goes.
    for (let i = 0; i < 10 && await label('tasks-down'); i++) await ui.press({ key: 'tasks-down' })
    expect(await label('tasks-down')).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /T041 Task 41$/ })).toBeDefined()
    // Paging up reaches the first section, and the up row goes.
    for (let i = 0; i < 10 && await label('tasks-up'); i++) await ui.press({ key: 'tasks-up' })
    expect(await label('tasks-up')).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: 'Phase 1: Setup' })).toBeDefined()
    // The wheel over the pane moves the window by its rows, and the engine's own window stays put.
    const wheel = await $.ui.scroll({ component: 'Pane', requestId: 'speckit-board', offset: 0, by: 5, bodyRows: 30, contentRows: 30, origin: { kind: 'person' } } as never)
    expect(wheel).toEqual({})
    expect(await label('tasks-up')).toBe('↑ 5 more')
    // Showing every task follows the next one again.
    await ui.press({ key: 'tasks' })
    await ui.press({ key: 'tasks' })
    expect(await label('tasks-up')).toBe('↑ 3 more')
    await ui.unmount()
  }
})

// 014 T012: a feature the Jira module shaped (`**Modules**: jira` before the spec's first ## heading) draws its
// breakdown in place of the phase sections: the epic, the stories with their priority and count, the tasks under them.
const JIRA_SPEC_FILE = '# Feature Specification: Invoice payments\n\n**Status**: Approved\n**Modules**: jira\n\n## User Scenarios\n\n'
  + '### User Story 1 - Pay an invoice (Priority: P1)\n\n### User Story 2 - Refund a payment (Priority: P2)\n'
const JIRA_TASK_FILE = '## Phase 1: Setup\n- [x] T001 [SHARED] Create the schema\n## Phase 2: US1\n- [x] T002 [US1] Test pay\n'
  + '- [ ] T003 [US1] Implement pay\n## Phase 3: US2\n- [ ] T004 [US2] Refund\n- [ ] T005 Unlabelled\n'
const US1 = 'US1 Pay an invoice · P1'
const US2 = 'US2 Refund a payment · P2'

test('014 FR-023 FR-025 FR-026 US5 scenarios 1 to 3 and 5: the breakdown draws the epic, each story and its tasks, counts a tick, and goes without the line', async ($, on) => {
  const specPath = `${ROOT}/${FEATURE}/spec.md`
  const tasksPath = `${ROOT}/${FEATURE}/tasks.md`
  const seen = await world(on, { [specPath]: JIRA_SPEC_FILE, [tasksPath]: JIRA_TASK_FILE })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'speckit-board', surface, ...PANE, ...pane } as never)
    expect(await ui.find({ type: 'Text', text: 'epic Invoice payments' })).toBeDefined()
    expect((await around(ui, 'Shared work')).after?.text).toBe('1/1')
    expect((await around(ui, US1)).after?.text).toBe('1/2')
    expect((await around(ui, US2)).after?.text).toBe('0/1')
    // US5 scenario 5: a task that names no story sits under a visible group.
    expect((await around(ui, 'no story')).after?.text).toBe('0/1')
    expect(await ui.find({ type: 'Text', text: /^\s*▶ T003 \[US1\] Implement pay$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: 'Phase 2: US1' })).toBeUndefined()
    await ui.unmount()
  }
  // US5 scenario 2: a tick, then a refresh, raises the story's count.
  seen.files[tasksPath] = JIRA_TASK_FILE.replace('- [ ] T003', '- [x] T003')
  await $.command.run({ command: 'speckit-board', args: 'refresh' } as never)
  const ticked = await $.ui.mount({ plugin: 'speckit-board', surface: 'terminal', ...PANE, ...pane } as never)
  expect((await around(ticked, US1)).after?.text).toBe('2/2')
  await ticked.unmount()
  // US5 scenario 3, FR-025: without the line the pane draws the phase sections, as before this feature.
  seen.files[specPath] = JIRA_SPEC_FILE.replace('**Modules**: jira\n', '')
  await $.command.run({ command: 'speckit-board', args: 'refresh' } as never)
  const plain = await $.ui.mount({ plugin: 'speckit-board', surface: 'terminal', ...PANE, ...pane } as never)
  expect(await plain.find({ type: 'Text', text: /^epic / })).toBeUndefined()
  expect(await plain.find({ type: 'Text', text: 'Phase 3: US2' })).toBeDefined()
  expect(await plain.find({ type: 'Text', text: US1 })).toBeUndefined()
  await plain.unmount()
  // 014 FR-026: a spec the board cannot read leaves no breakdown, and the pane still draws the task list.
  delete seen.files[specPath]
  await $.command.run({ command: 'speckit-board', args: 'refresh' } as never)
  const unread = await $.ui.mount({ plugin: 'speckit-board', surface: 'terminal', ...PANE, ...pane } as never)
  expect(await unread.find({ type: 'Text', text: /^epic / })).toBeUndefined()
  expect(await unread.find({ type: 'Text', text: 'Phase 3: US2' })).toBeDefined()
  await unread.unmount()
})

test('014 FR-024 US5 scenario 4: a breakdown taller than the pane pages as the task list does, and a finished story folds', async ($, on) => {
  const many = '## Phase 1\n' + Array.from({ length: 5 }, (_, i) => `- [x] T${String(i + 1).padStart(3, '0')} [US1] Done ${i + 1}\n`).join('')
    + '## Phase 2\n' + Array.from({ length: 40 }, (_, i) => `- [${i < 2 ? 'x' : ' '}] T${String(i + 6).padStart(3, '0')} [US2] Task ${i + 6}\n`).join('')
  await world(on, { [`${ROOT}/${FEATURE}/spec.md`]: JIRA_SPEC_FILE, [`${ROOT}/${FEATURE}/tasks.md`]: many })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  const roomy = { ...pane, props: { ...pane.props, scroll: { offset: 0, bodyRows: 30 } } }
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'speckit-board', surface, ...PANE, ...roomy } as never)
    const label = async (key: string) => (await ui.findAll({ type: 'Button' })).find(x => x.key === key)?.props.label
    expect(await ui.find({ type: 'Text', text: /^\s*▶ T008 \[US2\] Task 8$/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /T045/ })).toBeUndefined()
    expect(await label('tasks-down')).toMatch(/^↓ \d+ more$/)
    for (let i = 0; i < 12 && await label('tasks-down'); i++) await ui.press({ key: 'tasks-down' })
    expect(await label('tasks-down')).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: /T045 \[US2\] Task 45$/ })).toBeDefined()
    for (let i = 0; i < 12 && await label('tasks-up'); i++) await ui.press({ key: 'tasks-up' })
    expect(await label('tasks-up')).toBeUndefined()
    expect(await ui.find({ type: 'Text', text: 'epic Invoice payments' })).toBeDefined()
    // The finished story folds to its title and count (the next task's window starts below it, as #346 pins).
    expect((await around(ui, US1)).after?.text).toBe('5/5')
    expect(await ui.find({ type: 'Text', text: /T001 \[US1\]/ })).toBeUndefined()
    await ui.unmount()
  }
})

// #347: #346 fitted the task list into the body, but not the rows above it: the header, phases, stats,
// Team and buttons take 13 to 20 rows with the blank ones between them, so a shorter body still lost
// the paging row and the tasks. In a short body the pane drops, in turn, the blank rows, the context and
// cost rows, and the Team rows of finished agents, until one task row and the paging row fit.
test('#347 a short body drops the blank rows, then the stats, then the finished agents, and keeps a task in view', EVENT_HEAVY, async ($, on) => {
  await world(on)
  on('classic.SubagentStart', () => ({}))
  on('classic.SubagentStop', () => ({}))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  for (let n = 1; n <= 3; n++) {
    await $.classic.SubagentStart({ agent_id: `i${n}`, agent_type: 'implementer' } as never)
    await $.classic.SubagentStop(stop(`i${n}`, 'implementer', 'RESULT: GREEN'))
  }
  await $.classic.SubagentStart({ agent_id: 't1', agent_type: 'test-writer' } as never)
  // Header 2, phases 6, stats 2, Team 1 + 4, buttons 1, five blank rows: 21 above the 4 task rows.
  const at = async (bodyRows: number) => {
    const ui = await $.ui.mount({ plugin: 'speckit-board', surface: 'terminal', ...PANE, ...pane, props: { ...pane.props, scroll: { offset: 0, bodyRows } } } as never)
    const seen = {
      gap: (await ui.find({ type: 'Box' }))?.props.gap,
      stats: !!(await ui.find({ type: 'Text', text: 'context' })),
      implementers: (await ui.findAll({ type: 'Text', text: 'implementer' })).length,
      writer: !!(await ui.find({ type: 'Text', text: 'test-writer' })),
      earlier: (await ui.find({ type: 'Text', text: /^\+\d+ earlier$/ }))?.text,
      next: !!(await ui.find({ type: 'Text', text: /^\s*▶ T002 \[P\] Test greet$/ })),
    }
    await ui.unmount()
    return seen
  }
  expect(await at(30)).toEqual({ gap: 1, stats: true, implementers: 3, writer: true, earlier: undefined, next: true })
  expect(await at(22)).toEqual({ gap: 0, stats: true, implementers: 3, writer: true, earlier: undefined, next: true })
  expect(await at(16)).toEqual({ gap: 0, stats: false, implementers: 3, writer: true, earlier: undefined, next: true })
  expect(await at(14)).toEqual({ gap: 0, stats: false, implementers: 0, writer: true, earlier: '+3 earlier', next: true })
})

// #347, seen live inline at 100 columns (2.1.329, #348): the standalone pane got 8 rows. Header, four
// phases and the buttons took 7, so the paging row showed and no task did. Last, the pane keeps only
// the phase in progress, so the task list still gets its rows.
test('#347 a body too short for every phase keeps only the current one, and the next task in view', async ($, on) => {
  await world(on, {}, NO_RECORDS)
  await start($)
  const at = async (bodyRows: number) => {
    const ui = await $.ui.mount({ plugin: 'speckit-board', surface: 'terminal', ...PANE, ...pane, props: { ...pane.props, scroll: { offset: 0, bodyRows } } } as never)
    const seen = {
      spec: !!(await ui.find({ type: 'Text', text: 'spec' })),
      build: !!(await ui.find({ type: 'Text', text: 'build' })),
      next: !!(await ui.find({ type: 'Text', text: /^\s*▶ T002 \[P\] Test greet$/ })),
      // The kit does not cut the tree at the body, so whether the window fits shows in its paging row.
      paged: (await ui.findAll({ type: 'Button' })).some(x => x.key === 'tasks-down'),
    }
    await ui.unmount()
    return seen
  }
  expect(await at(9)).toEqual({ spec: true, build: true, next: true, paged: true })
  expect(await at(8)).toEqual({ spec: false, build: true, next: true, paged: false })
})

// Opened inline above the prompt, a pane is a third of the terminal tall unless it asks: live, the
// buttons and every task were below its fold.
test('the pane asks for the rows it draws, and for more when it shows every task', async ($, on) => {
  const seen = await world(on)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(await $.command.run({ command: 'speckit-board', args: '' } as never)).toMatchObject({ text: 'pane opened.' })
  // Header 2, the six phases, the team title and its empty row, the buttons, and the sections:
  // Phase 1 folded, Phase 2 with its two tasks; a blank row between the five parts.
  expect(seen.opens.at(-1)).toMatchObject({ id: 'speckit-board', rows: 2 + 6 + 3 + 2 + 1 + 4 + 4 })
  const ui = await $.ui.mount({ plugin: 'speckit-board', surface: 'terminal', ...PANE, ...pane } as never)
  await ui.press({ key: 'tasks' })
  expect(seen.opens.at(-1)).toMatchObject({ id: 'speckit-board', rows: 2 + 6 + 3 + 2 + 1 + 5 + 4 })
  await ui.unmount()
})

// tasks.md is Markdown: the pane printed its backticks, and the next step its story tag, as they stand.
test('the pane draws a task\'s code as code and its story tag dim', async ($, on) => {
  const tasks = TASKS.replace('T002 [P] Test greet', 'T002 [US1] Test `greet(name)` in `test/greet.test.mjs`')
  const seen = await world(on, { [`${ROOT}/${FEATURE}/tasks.md`]: tasks })
  // Other tasks than the audit passed: pass these.
  const fp = await fingerprint(fingerprintFiles(FEATURE).map(path => ({ path, text: path.endsWith('tasks.md') ? tasks : SPEC_FILES[path] ?? '<missing>' })))
  seen.files[`${ROOT}/.git/speckit-team/verdicts/001-x.json`] = JSON.stringify({ verdict: 'PASS', fingerprint: fp })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'speckit-board', surface, ...PANE, ...pane } as never)
    expect((await ui.find({ type: 'Text', text: /^next / }))?.text).toBe('next T002 [US1] Test greet(name) in test/greet.test.mjs')
    expect(await ui.find({ type: 'Text', text: /^\s*▶ T002 \[US1\] Test greet\(name\) in test\/greet\.test\.mjs$/ })).toBeDefined()
    // A string matches inside the lines too; the anchored pattern only the code itself.
    expect((await ui.findAll({ type: 'Text', text: /^greet\(name\)$/ })).map(t => t.props.color)).toEqual(['permission', 'permission'])
    expect((await ui.findAll({ type: 'Text', text: /^\[US1\] $/ })).map(t => t.props.dimColor)).toEqual([true, true])
    await ui.unmount()
  }
})

// A pane taller than the terminal is cut off at the bottom. In a live session the Team rows and the
// buttons, drawn after six tasks, were already out of view; a real feature has dozens of tasks.
// The live parts come first and the task list, the longest, last.
test('the pane puts the running team agent and its controls before the task list', async ($, on) => {
  await world(on)
  on('classic.SubagentStart', () => ({}))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.classic.SubagentStart({ agent_id: 'a1', agent_type: 'spec-auditor' } as never)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'speckit-board', surface, ...PANE, ...pane } as never)
    const drawn = await ui.findAll({})
    const at = (match: (el: { type: string, key: string | undefined, text?: string }) => boolean) => drawn.findIndex(match)
    const firstTask = at(el => el.type === 'Text' && el.text === 'Phase 1: Setup')
    expect(firstTask).toBeGreaterThan(-1)
    expect(at(el => el.type === 'Text' && el.text === 'spec-auditor')).toBeLessThan(firstTask)
    expect(at(el => el.type === 'Button' && el.key === 'close')).toBeLessThan(firstTask)
    await ui.unmount()
  }
})

// A test-writer's RED is its job done and an implementer's a failed attempt: the pane drew both, and
// a killed agent, with the same green tick, and never said what an agent had been asked to do.
test('the team rows say what each agent was asked and whether its word is good for its role', async ($, on) => {
  await world(on)
  on('agent.list', () => ({ value: [
    agentInfo('t1', 'test-writer', 'Red tests for T002', 'running'),
    agentInfo('i1', 'implementer', 'Green T003 greet', 'running'),
  ] }))
  on('classic.SubagentStart', () => ({}))
  on('classic.SubagentStop', () => ({}))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.classic.SubagentStart({ agent_id: 't1', agent_type: 'test-writer' } as never)
  await $.classic.SubagentStart({ agent_id: 'i1', agent_type: 'implementer' } as never)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'speckit-board', surface, ...PANE, ...pane } as never)
    const running = await around(ui, 'test-writer')
    expect(running.after?.text).toBe('running')
    expect(running.then?.text).toBe('0s · Red tests for T002')
    await ui.unmount()
  }
  await $.classic.SubagentStop(stop('t1', 'test-writer', 'T002 fails on the stub\n\nRED'))
  await $.classic.SubagentStop(stop('i1', 'implementer', 'greet still throws\nRESULT: RED'))
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'speckit-board', surface, ...PANE, ...pane } as never)
    const red = await around(ui, 'test-writer')
    // The tick says test-writer's job is done; the word RED itself is always drawn red (#71).
    expect([red.before?.text, red.before?.props.color, red.after?.text, red.after?.props.color]).toEqual(['✓', 'success', 'RED', 'error'])
    const failed = await around(ui, 'implementer')
    expect([failed.before?.text, failed.before?.props.color, failed.after?.text, failed.after?.props.color]).toEqual(['✗', 'error', 'RED', 'error'])
    expect(failed.then?.text).toBe('took 0s · 0s ago · Green T003 greet')
    await ui.unmount()
  }
})

// A pipeline launches a dozen agents or more, and the pane listed every one above the tasks.
test('the team rows show the latest six agents and count the rest', EVENT_HEAVY, async ($, on) => {
  await world(on)
  on('classic.SubagentStart', () => ({}))
  on('classic.SubagentStop', () => ({}))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  for (let n = 1; n <= 8; n++) {
    await $.classic.SubagentStart({ agent_id: `i${n}`, agent_type: 'implementer' } as never)
    await $.classic.SubagentStop(stop(`i${n}`, 'implementer', 'RESULT: GREEN'))
  }
  const ui = await $.ui.mount({ plugin: 'speckit-board', surface: 'terminal', ...PANE, ...pane } as never)
  expect(await ui.findAll({ type: 'Text', text: 'implementer' })).toHaveLength(6)
  expect(await ui.find({ type: 'Text', text: '+2 earlier' })).toBeDefined()
  await ui.unmount()
})

// A backgrounded agent (how an interactive session runs an @-mentioned one) reports through the
// SubagentHandback tool. Its last message is that call, so SubagentStop carries no report: live,
// the pane said "done" for a spec-auditor that had handed back VERDICT: PASS.
test('an agent that reports through SubagentHandback gets its outcome from the report', async ($, on) => {
  const seen = await world(on)
  on('classic.SubagentStart', () => ({}))
  on('classic.SubagentStop', () => ({}))
  on('tool.call', { tool: 'SubagentHandback' }, () => ({ result: 'delivered' }))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.classic.SubagentStart({ agent_id: 'a1', agent_type: 'spec-auditor' } as never)
  await $.tool.call({ tool: 'SubagentHandback', agentId: 'a1', message: 'Findings ...\n\nVERDICT: PASS' } as never)
  await $.classic.SubagentStop(stop('a1', 'spec-auditor', ''))
  expect(seen.toasts).toContain('spec-auditor finished: PASS')
})

// The team's stop checks are settings hooks, beneath every mod. One that blocks sends the agent back
// to work: the board said it had finished, stopped its spinner and set the audit back to todo while
// it still ran.
test('an agent whose stop the team hook blocks still shows running', async ($, on) => {
  const seen = await world(on)
  delete seen.files[`${ROOT}/.git/speckit-team/verdicts/001-x.json`]
  on('classic.SubagentStart', () => ({}))
  on('classic.SubagentStop', () => ({ block: 'End your report with a final line that is exactly `VERDICT: PASS` or `VERDICT: FAIL`.' }))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.classic.SubagentStart({ agent_id: 'a1', agent_type: 'spec-auditor' } as never)
  const blocked = await $.classic.SubagentStop(stop('a1', 'spec-auditor', 'findings, no verdict yet'))
  expect(blocked?.block).toMatch(/VERDICT/)
  expect(seen.toasts.filter(t => t.startsWith('spec-auditor finished'))).toEqual([])
  expect(seen.status.at(-1)).toBe('001-x · ◐ audit · 1/3 tasks · RED 1/3')
})

// The verdict hook records the audit as the agent stops, beneath the mod: read before it ran, the
// board showed the old audit until the next poll, after the agent's own "finished: PASS" toast.
test('the verdict recorded as the auditor stops shows at once', async ($, on) => {
  const seen = await world(on)
  const verdict = `${ROOT}/.git/speckit-team/verdicts/001-x.json`
  delete seen.files[verdict]
  on('classic.SubagentStart', () => ({}))
  on('classic.SubagentStop', () => {
    seen.files[verdict] = JSON.stringify({ verdict: 'PASS', fingerprint: seen.fp })
    return {}
  })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.classic.SubagentStart({ agent_id: 'a1', agent_type: 'spec-auditor' } as never)
  await $.classic.SubagentStop(stop('a1', 'spec-auditor', 'VERDICT: PASS'))
  expect(seen.toasts).toContain('spec-auditor finished: PASS')
  expect(seen.toasts).toContain('Audit PASS: the implementation gate is open')
  expect(seen.status.at(-1)).toBe('001-x · ◐ build (1/3) · RED 1/3')
})

// The poll, a turn's end and an agent's start or stop each refresh. A refresh in one event read the
// board as it was before the others wrote it, so a change was announced once per event.
test('a change seen by refreshes in several events is announced once', async ($, on) => {
  const seen = await world(on)
  const verdict = `${ROOT}/.git/speckit-team/verdicts/001-x.json`
  delete seen.files[verdict]
  on('classic.SubagentStart', () => ({}))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  seen.files[verdict] = JSON.stringify({ verdict: 'PASS', fingerprint: seen.fp })
  await Promise.all([
    $.command.run({ command: 'speckit-board', args: 'refresh' } as never),
    $.classic.SubagentStart({ agent_id: 'a1', agent_type: 'test-writer' } as never),
    $.classic.SubagentStart({ agent_id: 'a2', agent_type: 'implementer' } as never),
  ])
  expect(seen.toasts.filter(t => t.startsWith('Audit PASS'))).toHaveLength(1)
})

// The clock redrew the pane only while an agent ran, so the last agent to stop kept "0s ago" for good.
test('a finished agent\'s age keeps counting', CLOCK_HEAVY, async ($, on) => {
  const seen = await world(on)
  on('classic.SubagentStart', () => ({}))
  on('classic.SubagentStop', () => ({}))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.classic.SubagentStart({ agent_id: 'a1', agent_type: 'spec-auditor' } as never)
  await $.classic.SubagentStop(stop('a1', 'spec-auditor', 'VERDICT: PASS'))
  const ui = await $.ui.mount({ plugin: 'speckit-board', surface: 'terminal', ...PANE, ...pane } as never)
  const age = async () => (await ui.find({ type: 'Text', text: /ago$/ }))?.text
  expect(await age()).toBe('took 0s · 0s ago')
  await poll(seen.clock, 120_000, async () => (await age()) === 'took 0s · 2m 0s ago')
  expect(await age()).toBe('took 0s · 2m 0s ago')
  await ui.unmount()
})

// The board learned of an agent's end only from SubagentStop. One that is stopped or fails ends
// without a report, and its row and phase stayed running for the rest of the session.
for (const status of ['killed', 'failed'] as const) {
  test(`an agent the engine lists as ${status} stops running on the board`, CLOCK_HEAVY, async ($, on) => {
    const seen = await world(on)
    delete seen.files[`${ROOT}/.git/speckit-team/verdicts/001-x.json`]
    let listed: AgentInfo[] = []
    on('agent.list', () => ({ value: listed }))
    on('classic.SubagentStart', () => ({}))
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await $.classic.SubagentStart({ agent_id: 'a1', agent_type: 'spec-auditor' } as never)
    listed = [agentInfo('a1', 'spec-auditor', 'audit', 'running')]
    await poll(seen.clock, 4000, () => true)
    expect(seen.status.at(-1)).toBe('001-x · ◐ audit · 1/3 tasks · RED 1/3')
    listed = [agentInfo('a1', 'spec-auditor', 'audit', status)]
    const ended = '001-x · ○ audit · 1/3 tasks · RED 1/3'
    await poll(seen.clock, 4000, () => seen.status.at(-1) === ended)
    expect(seen.status.at(-1)).toBe(ended)
    const ui = await $.ui.mount({ plugin: 'speckit-board', surface: 'terminal', ...PANE, ...pane } as never)
    const row = await around(ui, 'spec-auditor')
    expect([row.before?.text, row.after?.text, row.after?.props.color]).toEqual(['✗', status, 'error'])
    expect(row.then?.text).toBe('took 8s · 0s ago · audit')
    await ui.unmount()
  })
}

// The ends check lets a second stop through without a word and records nothing. The board took
// "approved" from anywhere in that report, kept it as the gatekeeper's word and showed verify done.
test('a gatekeeper report without its word does not approve', async ($, on) => {
  const seen = await world(on, { [`${ROOT}/${FEATURE}/tasks.md`]: DONE })
  on('classic.SubagentStart', () => ({}))
  on('classic.SubagentStop', () => ({}))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.classic.SubagentStart({ agent_id: 'g1', agent_type: 'spec-gatekeeper' } as never)
  await $.classic.SubagentStop(stop('g1', 'spec-gatekeeper', 'Not approved: T004 has no test.\n\nNext: add the test', true))
  expect(seen.toasts).toContain('spec-gatekeeper finished')
  expect(seen.toasts).not.toContain('spec-gatekeeper APPROVED: ready for the PR')
  expect(seen.status.at(-1)).toBe('001-x · ○ verify · 3/3 tasks · RED 1/3')
})

const verifyOn = async ($: Engine) => {
  const ui = await $.ui.mount({ plugin: 'speckit-board', surface: 'terminal', ...BAND, ...band() } as never)
  const text = (await ui.find({ type: 'Text', text: /verify$/ }))?.text
  await ui.unmount()
  return text
}

// The plugin store is the user's, for every repo, and kept the gatekeeper's word under the feature's
// path alone: live, a scratch repo where no gatekeeper had run showed verify done, from an APPROVED
// given in another repo with a feature of the same name.
test('a gatekeeper word the board kept counts only in the repo it was given in', async ($, on) => {
  const seen = await world(on, { [`${ROOT}/${FEATURE}/tasks.md`]: DONE })
  Object.assign(seen.files, {
    [`${OTHER}/.specify/feature.json`]: JSON.stringify({ feature_directory: FEATURE }),
    ...Object.fromEntries(Object.entries(SPEC_FILES).map(([p, t]) => [`${OTHER}/${p}`, p.endsWith('tasks.md') ? DONE : t])),
    [`${OTHER}/.git/speckit-team/verdicts/001-x.json`]: JSON.stringify({ verdict: 'PASS', fingerprint: seen.fp }),
  })
  on('classic.SubagentStart', () => ({}))
  on('classic.SubagentStop', () => ({}))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.classic.SubagentStart({ agent_id: 'g1', agent_type: 'spec-gatekeeper' } as never)
  await $.classic.SubagentStop(stop('g1', 'spec-gatekeeper', 'Every requirement has a test.\n\nAPPROVED'))
  expect(await verifyOn($)).toBe('✓ verify')
  await $.session.start({ cwd: OTHER, surface: 'terminal', isInteractive: true })
  expect(await verifyOn($)).toBe('○ verify')
})

// The kept word had no time, so a later audit, which voids it as it voids the hook's own record, left
// verify showing done.
test('a gatekeeper word the board kept goes stale once a later audit passes', async ($, on) => {
  const seen = await world(on, { [`${ROOT}/${FEATURE}/tasks.md`]: DONE })
  on('classic.SubagentStart', () => ({}))
  on('classic.SubagentStop', () => ({}))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.classic.SubagentStart({ agent_id: 'g1', agent_type: 'spec-gatekeeper' } as never)
  await $.classic.SubagentStop(stop('g1', 'spec-gatekeeper', 'Every requirement has a test.\n\nAPPROVED'))
  expect(await verifyOn($)).toBe('✓ verify')
  seen.files[`${ROOT}/.git/speckit-team/verdicts/001-x.json`] = JSON.stringify({ verdict: 'PASS', fingerprint: seen.fp, at: '2026-10-08T12:00:00.000Z' })
  await $.command.run({ command: 'speckit-board', args: 'refresh' } as never)
  expect(await verifyOn($)).toBe('↻ verify')
})

// After a FAIL the architect revises the plan. The board kept showing the old FAIL as failed, on files
// nobody had audited yet; what they want is the next audit.
test('revising the files after a FAIL asks for a re-audit', async ($, on) => {
  const seen = await world(on)
  seen.files[`${ROOT}/.git/speckit-team/verdicts/001-x.json`] = JSON.stringify({ verdict: 'FAIL', fingerprint: seen.fp })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(seen.status.at(-1)).toBe('001-x · ✗ audit (FAIL) · 1/3 tasks · RED 1/3')
  seen.files[`${ROOT}/${FEATURE}/plan.md`] = '# Plan, revised'
  // The revision also starts the RED count over, as the hook's does.
  const stale = '001-x · ↻ audit (edited since FAIL) · 1/3 tasks'
  await poll(seen.clock, 4000, () => seen.status.at(-1) === stale)
  expect(seen.status.at(-1)).toBe(stale)
  expect(seen.toasts).toContain('Spec, plan or tasks changed since FAIL: re-audit before building')
})

// The gate denies implementer while the retry record cannot be read; the board said "no REDs".
test('an unreadable retry record shows the build stopped', async ($, on) => {
  const seen = await world(on, { [`${ROOT}/.git/speckit-team/retries/001-x.json`]: '{"red": [' })
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(seen.status.at(-1)).toBe('001-x · ✗ build (retry record unreadable) · 1/3 tasks')
  const ui = await $.ui.mount({ plugin: 'speckit-board', surface: 'terminal', ...PANE, ...pane } as never)
  expect(await ui.find({ type: 'Text', text: /^retry record unreadable/ })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /^next / }))?.text).toBe('next delete .git/speckit-team/retries/001-x.json')
  await ui.unmount()
})

// The board saw no agent stop here: the gatekeeper's word comes only from the file the hook wrote.
for (const [word, glyph, color] of [['APPROVED', '✓', 'success'], ['REJECTED', '✗', 'error']] as const) {
  test(`the verify step shows a recorded ${word} without seeing the agent stop`, async ($, on) => {
    await world(on, {
      [`${ROOT}/${FEATURE}/tasks.md`]: DONE,
      [`${ROOT}/.git/speckit-team/ends/001-x.json`]: JSON.stringify({ word, feature: FEATURE }),
    })
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    const ui = await $.ui.mount({ plugin: 'speckit-board', surface: 'terminal', ...BAND, ...band() } as never)
    expect((await ui.find({ type: 'Text', text: `${glyph} verify` }))?.props.color).toBe(color)
    await ui.unmount()
  })
}

// /speckit-team launches its agents in the foreground, so a whole pipeline is one turn, and a command
// typed during a turn waited for it to end: /speckit-board opened the board only once the run was over.
test('/speckit-board is registered to run at once, during a turn', async ($, on) => {
  const seen = await world(on)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(seen.commands.find(c => c.name === 'speckit-board')).toMatchObject({ immediate: true, argumentHint: '[status|refresh|band|clear|memory|history|mark|note|unpin|forget]' })
})

test('/speckit-board status answers with the board as text', async ($, on) => {
  await world(on)
  on('classic.SubagentStart', () => ({}))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.classic.SubagentStart({ agent_id: 'a1', agent_type: 'implementer' } as never)
  expect(await $.command.run({ command: 'speckit-board', args: 'status' } as never)).toMatchObject({
    text: '001-x · ◐ build (1/3) · RED 1/3\n✓ spec ✓ plan ✓ tasks ✓ audit ◐ build ○ verify\nnext: T002 Test greet\nrunning: implementer 0s\nstats: context n/a 0 in · 0 out cost n/a',
  })
})

// Any argument but refresh and band opened the pane, so a typo looked like it had worked.
// 013 C-9 (T009): the answer names the memory's arguments too, as the argumentHint does.
const C9 = (arg: string) => `unknown argument "${arg}": use status, refresh, band, clear, memory, history, mark, note, unpin or forget.`
test('an unknown argument says which ones there are', async ($, on) => {
  await world(on)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(await $.command.run({ command: 'speckit-board', args: 'stauts' } as never))
    .toMatchObject({ text: C9('stauts') })
})

// The board follows .specify/feature.json. When a new feature became the active one, the old board
// was replaced without a word.
test('a switch of the active feature says which one the board follows now', async ($, on) => {
  const seen = await world(on)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  seen.files[`${ROOT}/.specify/feature.json`] = JSON.stringify({ feature_directory: 'specs/002-y' })
  seen.files[`${ROOT}/specs/002-y/spec.md`] = '**Status**: Draft'
  await $.command.run({ command: 'speckit-board', args: 'refresh' } as never)
  expect(seen.toasts).toContain('002-y is the active feature now')
  expect(seen.status.at(-1)).toBe('002-y · ◐ spec (draft)')
})

// ---- 004-board-clear: the board's clear (slices 1 to 3) ----

// Registers pass-through agent handlers; the returned function runs n finished implementers (i1..in).
function finish($: Engine, on: On, n: number) {
  on('classic.SubagentStart', () => ({}))
  on('classic.SubagentStop', () => ({}))
  return async () => {
    for (let k = 1; k <= n; k++) {
      await $.classic.SubagentStart({ agent_id: `i${k}`, agent_type: 'implementer' } as never)
      await $.classic.SubagentStop(stop(`i${k}`, 'implementer', 'RESULT: GREEN'))
    }
  }
}

const clearCmd = ($: Engine) => $.command.run({ command: 'speckit-board', args: 'clear' } as never)
const mountBand = ($: Engine, surface: 'terminal' | 'desktop' = 'terminal', cols = 135) =>
  $.ui.mount({ plugin: 'speckit-board', surface, ...BAND, ...band(cols) } as never)
const mountPane = ($: Engine, surface: 'terminal' | 'desktop' = 'terminal') =>
  $.ui.mount({ plugin: 'speckit-board', surface, ...PANE, ...pane } as never)

// Counts fs.write events, which world() answers and counts (013): a clear must raise none. Kept as a
// function of the world built last, read when the count is, so the call may come before or after world().
function recorders(_on: On) {
  return { get 'fs.write'() { return lastWorld.writer.attempts } }
}

// Refuses writes to one of the mod's state keys once armed. Counts the writes it saw and the ones it let
// through, so a test can wait for a write that runs unawaited instead of for a time (#291).
function denyState(on: On, key: string) {
  const gate = { isArmed: false, tries: 0, passed: 0 }
  on('state.set', { plugin: 'speckit-board', key } as never, ((_$: unknown, e: unknown, next: (e: never) => unknown) => {
    gate.tries++
    if (gate.isArmed) return { deny: 'state is read-only' }
    gate.passed++
    return next(e as never)
  }) as never)
  return gate
}

// What a cleared pane says in place of the board (FR-002, amended for #150).
const CLEARED = 'cleared; refresh or the next team agent brings it back'

// The pane draws nothing of the board: no next step, phase, agent row or task, only the line and two buttons.
async function expectClearedPane(p: Awaited<ReturnType<typeof mountPane>>) {
  expect(await p.find({ type: 'Text', text: CLEARED })).toBeDefined()
  expect(await p.find({ type: 'Text', text: /^next / })).toBeUndefined()
  for (const phase of ['spec', 'plan', 'audit', 'build', 'verify']) expect(await p.find({ type: 'Text', text: phase })).toBeUndefined()
  expect(await p.find({ type: 'Text', text: 'implementer' })).toBeUndefined()
  expect(await p.find({ type: 'Text', text: /earlier/ })).toBeUndefined()
  expect(await p.find({ type: 'Text', text: 'T002' })).toBeUndefined()
  expect(await p.find({ type: 'Text', text: /Phase 1: Setup/ })).toBeUndefined()
  expect((await p.findAll({ type: 'Button' })).map(x => x.key)).toEqual(['refresh', 'close'])
}

// FR-011, FR-002, FR-003, FR-012, US1-1, SC-001; #150: the pane's phases and tasks go too
test('/speckit-board clear removes the finished rows, the pane and the band, and raises no toast or status', async ($, on) => {
  const seen = await world(on)
  const run = finish($, on, 3)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await run()
  const toasts = seen.toasts.length
  const status = seen.status.length
  expect(await clearCmd($)).toMatchObject({ text: 'cleared 3 agent rows, pane and band.' })
  expect(seen.toasts).toHaveLength(toasts)
  expect(seen.status).toHaveLength(status)
  for (const surface of ['terminal', 'desktop'] as const) {
    const b = await mountBand($, surface)
    expect(await b.find({ type: 'Text', text: '◐ build' })).toBeUndefined()
    expect(await b.find({ type: 'Text', text: /◆ 001-x/ })).toBeUndefined()
    await b.unmount()
    const p = await mountPane($, surface)
    await expectClearedPane(p)
    await p.unmount()
  }
})

// FR-007 (amended for #150), US2-2: opening the pane does not undo the clear; refresh does
test('/speckit-board after a clear opens the cleared pane, and its refresh brings the board and the band back', async ($, on) => {
  const seen = await world(on)
  const run = finish($, on, 3)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await run()
  expect(await clearCmd($)).toMatchObject({ text: 'cleared 3 agent rows, pane and band.' })
  expect(await $.command.run({ command: 'speckit-board', args: '' } as never)).toMatchObject({ text: 'pane opened.' })
  expect(seen.opens.length).toBeGreaterThan(0)
  const p = await mountPane($)
  await expectClearedPane(p)
  await p.press({ key: 'refresh' })
  expect((await p.find({ type: 'Text', text: /^next / }))?.text).toBe('next T002 Test greet')
  expect((await around(p, 'audit')).after?.text).toBe('PASS')
  expect(await p.find({ type: 'Text', text: 'implementer' })).toBeUndefined()
  expect(await p.find({ type: 'Text', text: 'no team agent has run this session' })).toBeDefined()
  await p.unmount()
  const b = await mountBand($)
  expect(await b.find({ type: 'Text', text: /◆ 001-x/ })).toBeDefined()
  await b.unmount()
})

// FR-006 (amended for #150): `/speckit-board refresh` ends the clear as the pane's button does
test('/speckit-board refresh after a clear brings the board and the band back', async ($, on) => {
  await world(on)
  const run = finish($, on, 2)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await run()
  await clearCmd($)
  expect(await $.command.run({ command: 'speckit-board', args: 'refresh' } as never)).toMatchObject({ text: 'refreshed.' })
  const p = await mountPane($)
  expect((await p.find({ type: 'Text', text: /^next / }))?.text).toBe('next T002 Test greet')
  expect(await p.find({ type: 'Text', text: CLEARED })).toBeUndefined()
  expect(await p.find({ type: 'Text', text: 'implementer' })).toBeUndefined()
  await p.unmount()
  const b = await mountBand($)
  expect(await b.find({ type: 'Text', text: /◆ 001-x/ })).toBeDefined()
  await b.unmount()
  expect(await clearCmd($)).toMatchObject({ text: 'cleared the pane and the band.' })
})

// constitution III: a refused isCleared write is toasted, and the refresh answers all the same
test('/speckit-board refresh after a clear toasts a refused isCleared write and still answers', async ($, on) => {
  const seen = await world(on)
  const run = finish($, on, 1)
  const deny = denyState(on, 'isCleared')
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await run()
  await clearCmd($)
  deny.isArmed = true
  const toasts = seen.toasts.length
  expect(await $.command.run({ command: 'speckit-board', args: 'refresh' } as never)).toMatchObject({ text: 'refreshed.' })
  expect(seen.toasts.slice(toasts).filter(t => /^board could not end the clear: /.test(t))).toHaveLength(1)
})

// The poll refreshes every 4 seconds; it must not end the clear the way the person's refresh does
test('the poll after a clear keeps the pane and the band cleared', async ($, on) => {
  const seen = await world(on)
  const run = finish($, on, 1)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await run()
  await clearCmd($)
  // Two polls' worth of file reads, so the poll has run before the pane is looked at.
  const reads = seen.runs.reads
  await poll(seen.clock, 8000, () => seen.runs.reads >= reads + 2 * fingerprintFiles(FEATURE).length)
  expect(seen.runs.reads).toBeGreaterThanOrEqual(reads + 2 * fingerprintFiles(FEATURE).length)
  const p = await mountPane($)
  await expectClearedPane(p)
  await p.unmount()
  const b = await mountBand($)
  expect(await b.find({ type: 'Text', text: /◆ 001-x/ })).toBeUndefined()
  await b.unmount()
})

// FR-005, D1 A
test('/speckit-board clear keeps a running agent, its row and the band', async ($, on) => {
  await world(on)
  on('classic.SubagentStart', () => ({}))
  on('classic.SubagentStop', () => ({}))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await $.classic.SubagentStart({ agent_id: 't1', agent_type: 'test-writer' } as never)
  for (const k of [1, 2]) {
    await $.classic.SubagentStart({ agent_id: `i${k}`, agent_type: 'implementer' } as never)
    await $.classic.SubagentStop(stop(`i${k}`, 'implementer', 'RESULT: GREEN'))
  }
  expect(await clearCmd($)).toMatchObject({ text: 'cleared 2 agent rows; 1 running agent kept.' })
  for (const surface of ['terminal', 'desktop'] as const) {
    const p = await mountPane($, surface)
    expect((await around(p, 'test-writer')).after?.text).toBe('running')
    expect(await p.find({ type: 'Text', text: 'implementer' })).toBeUndefined()
    // #150: the pane is cleared only with the band, so live work keeps its phases and tasks
    expect((await p.find({ type: 'Text', text: /^next / }))?.text).toBeDefined()
    expect((await around(p, 'audit')).after?.text).toBe('PASS')
    expect(await p.find({ type: 'Text', text: CLEARED })).toBeUndefined()
    await p.unmount()
    const b = await mountBand($, surface)
    expect(await b.find({ type: 'Text', text: '◐ build' })).toBeDefined()
    expect(await b.find({ type: 'Text', text: /test-writer/ })).toBeDefined()
    await b.unmount()
  }
})

// US1-4, FR-008, SC-005
test('/speckit-board clear with no feature and no agents says there is nothing to clear, twice', async ($, on) => {
  const seen = await world(on)
  delete seen.files[`${ROOT}/.specify/feature.json`]
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect(await clearCmd($)).toMatchObject({ text: 'nothing to clear.' })
  expect(await clearCmd($)).toMatchObject({ text: 'nothing to clear.' })
})

// US1-3 by command, SC-005
test('/speckit-board clear with the band already hidden clears the rows and the pane, then has nothing to clear', async ($, on) => {
  await world(on)
  const run = finish($, on, 2)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await run()
  expect(await $.command.run({ command: 'speckit-board', args: 'band' } as never)).toMatchObject({ text: 'band hidden.' })
  expect(await clearCmd($)).toMatchObject({ text: 'cleared 2 agent rows and the pane.' })
  for (const surface of ['terminal', 'desktop'] as const) {
    const b = await mountBand($, surface)
    expect(await b.find({ type: 'Text', text: '◐ build' })).toBeUndefined()
    expect(await b.find({ type: 'Button' })).toBeUndefined()
    await b.unmount()
  }
  expect(await clearCmd($)).toMatchObject({ text: 'nothing to clear.' })
})

// Edge Case "narrow": at 45 columns the band draws no button
test('/speckit-board clear clears a band too narrow to carry the button', async ($, on) => {
  await world(on)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  const b = await mountBand($, 'terminal', 45)
  expect(await b.find({ type: 'Button' })).toBeUndefined()
  expect(await b.find({ type: 'Text', text: '◐ build' })).toBeDefined()
  expect(await clearCmd($)).toMatchObject({ text: 'cleared the pane and the band.' })
  expect(await b.find({ type: 'Text', text: '◐ build' })).toBeUndefined()
  await b.unmount()
})

// FR-009
test('/speckit-board clear answers as text in a headless session', async ($, on) => {
  await world(on)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: false })
  expect(await clearCmd($)).toMatchObject({ text: 'cleared the pane and the band.' })
})

// constitution III, research R5
test('/speckit-board clear says so when the state refuses the write', async ($, on) => {
  await world(on)
  const run = finish($, on, 1)
  const deny = denyState(on, 'agents')
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await run()
  deny.isArmed = true
  const answer = (await clearCmd($)) as { text: string }
  expect(answer.text).toMatch(/^clear failed: .+\.$/)
})

// FR-004, US3-1, US3-2, SC-002, SC-003: clear is display-only, whatever state the gate is in
const RETRIES = (n: number) => (fp: string) => ({ retries: JSON.stringify({ fingerprint: fp, red: Array.from({ length: n }, (_, i) => `r${i}`) }) })
const CLEAR_STATES: [string, (fp: string) => { verdict?: string, retries?: string }][] = [
  ['PASS', fp => ({ verdict: JSON.stringify({ verdict: 'PASS', fingerprint: fp }) })],
  ['FAIL', fp => ({ verdict: JSON.stringify({ verdict: 'FAIL', fingerprint: fp }) })],
  ['stale PASS', () => ({ verdict: JSON.stringify({ verdict: 'PASS', fingerprint: 'stale' }) })],
  ...[0, 1, 2, 3].map(n => [`PASS with ${n} REDs`, RETRIES(n)] as [string, (fp: string) => { retries: string }]),
]
for (const [name, files] of CLEAR_STATES) {
  test(`clear changes no file or process, nor the status text: ${name}`, async ($, on) => {
    const seen = await world(on)
    const f = files(seen.fp)
    if (f.verdict) seen.files[`${ROOT}/.git/speckit-team/verdicts/001-x.json`] = f.verdict
    if (f.retries) seen.files[`${ROOT}/.git/speckit-team/retries/001-x.json`] = f.retries
    const run = finish($, on, 3)
    const counts = recorders(on)
    await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
    await run()
    const before = JSON.stringify(seen.files)
      const statusBefore = (await $.command.run({ command: 'speckit-board', args: 'status' } as never)) as { text: string }
    const runs = seen.runs.n
    const stores = { ...seen.storeWrites }
    expect(await clearCmd($)).toMatchObject({ text: 'cleared 3 agent rows, pane and band.' })
    expect(counts['fs.write']).toBe(0)
    expect(seen.runs.n).toBe(runs)
    // FR-004, #85: no store.set and no store.delete either
    expect(seen.storeWrites).toEqual(stores)
      expect(JSON.stringify(seen.files)).toBe(before)
    const statusAfter = (await $.command.run({ command: 'speckit-board', args: 'status' } as never)) as { text: string }
    expect(statusAfter.text).toBe(statusBefore.text)
  })
}

// ---- slice 2: the pane's button ----

// FR-001, FR-004, FR-012, US1-3, SC-005, D3 A
test('the pane\'s clear button clears with one toast and changes nothing else', async ($, on) => {
  const seen = await world(on)
  const run = finish($, on, 3)
  const counts = recorders(on)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await run()
  await $.command.run({ command: 'speckit-board', args: 'band' } as never)
  const p = await mountPane($)
  const before = JSON.stringify(seen.files)
  const toasts = seen.toasts.length
  const status = seen.status.length
  const runs = seen.runs.n
  const stores = { ...seen.storeWrites }
  await p.press({ key: 'clear' })
  expect(seen.toasts.slice(toasts)).toEqual(['cleared 3 agent rows and the pane.'])
  expect(seen.status).toHaveLength(status)
  await expectClearedPane(p)
  expect(counts['fs.write']).toBe(0)
  expect(seen.runs.n).toBe(runs)
  expect(seen.storeWrites).toEqual(stores)
  expect(JSON.stringify(seen.files)).toBe(before)
  const b = await mountBand($)
  expect(await b.find({ type: 'Text', text: '◐ build' })).toBeUndefined()
  await b.unmount()
  // The cleared pane has no clear button; the argument says there is nothing left to clear.
  await p.unmount()
  expect(await clearCmd($)).toMatchObject({ text: 'nothing to clear.' })
})

test('the pane\'s clear button toasts a refused write', async ($, on) => {
  const seen = await world(on)
  const run = finish($, on, 1)
  const deny = denyState(on, 'agents')
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await run()
  const p = await mountPane($)
  deny.isArmed = true
  const toasts = seen.toasts.length
  await p.press({ key: 'clear' })
  const added = seen.toasts.slice(toasts)
  expect(added).toHaveLength(1)
  expect(added[0]).toMatch(/^clear failed: .+\.$/)
  await p.unmount()
})

// ---- slice 3: the band's button ----

// FR-001, SC-006 band, D3 A
test('the band draws a dim clear button', async ($, on) => {
  await world(on)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  for (const surface of ['terminal', 'desktop'] as const) {
    const b = await mountBand($, surface)
    const button = (await b.findAll({ type: 'Button' })).find(x => x.key === 'clear')
    expect(button?.props).toMatchObject({ label: 'clear', dimColor: true })
    await b.unmount()
  }
})

// US1-2
test('the band\'s clear button clears the rows and the band with one toast', async ($, on) => {
  const seen = await world(on)
  const run = finish($, on, 2)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await run()
  const b = await mountBand($)
  const toasts = seen.toasts.length
  await b.press({ key: 'clear' })
  expect(seen.toasts.slice(toasts)).toEqual(['cleared 2 agent rows, pane and band.'])
  expect(await b.find({ type: 'Text', text: '◐ build' })).toBeUndefined()
  await b.unmount()
  const p = await mountPane($)
  expect(await p.find({ type: 'Text', text: 'implementer' })).toBeUndefined()
  await p.unmount()
})

// ---- slice 4: the next team agent ends the cleared state ----

// FR-006, US2-1, SC-004: the start event itself ends the clear, not the 4-second poll
test('the next team agent after a clear brings its row and the band back at its start event', async ($, on) => {
  await world(on)
  const run = finish($, on, 3)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await run()
  expect(await clearCmd($)).toMatchObject({ text: 'cleared 3 agent rows, pane and band.' })
  await $.classic.SubagentStart({ agent_id: 'a9', agent_type: 'spec-auditor' } as never)
  for (const surface of ['terminal', 'desktop'] as const) {
    const b = await mountBand($, surface)
    expect(await b.find({ type: 'Text', text: /◆ 001-x/ })).toBeDefined()
    await b.unmount()
    const p = await mountPane($, surface)
    const r = await around(p, 'spec-auditor')
    expect(r.after?.text).toBe('running')
    expect(await p.find({ type: 'Text', text: 'implementer' })).toBeUndefined()
    await p.unmount()
  }
})

// D4 A: the band argument and the pane's band button after a clear
test('after a clear the band toggle first shows the band, then hides, then shows', async ($, on) => {
  await world(on)
  const run = finish($, on, 3)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await run()
  await clearCmd($)
  const band$ = () => $.command.run({ command: 'speckit-board', args: 'band' } as never)
  const drawn = async () => {
    const b = await mountBand($)
    const found = await b.find({ type: 'Text', text: /◆ 001-x/ })
    await b.unmount()
    return found !== undefined
  }
  expect(await band$()).toMatchObject({ text: 'band shown.' })
  expect(await drawn()).toBe(true)
  expect(await band$()).toMatchObject({ text: 'band hidden.' })
  expect(await drawn()).toBe(false)
  expect(await band$()).toMatchObject({ text: 'band shown.' })
  expect(await drawn()).toBe(true)
  await clearCmd($)
  expect(await drawn()).toBe(false)
  // The cleared pane has no band toggle (#150): its refresh ends the clear and shows the band.
  const p = await mountPane($)
  await p.press({ key: 'refresh' })
  await p.unmount()
  expect(await drawn()).toBe(true)
})

// constitution III budget: the clear-ending write adds no fs.read or process.run to the start event
test('SubagentStart after a clear costs the same fs.read and process.run events as without one', async ($, on) => {
  const seen = await world(on)
  on('classic.SubagentStart', () => ({}))
  on('classic.SubagentStop', () => ({}))
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  const measure = async (id: string) => {
    const r0 = seen.runs.reads, p0 = seen.runs.n
    const res = await $.classic.SubagentStart({ agent_id: id, agent_type: 'implementer' } as never)
    expect(res).toEqual({})
    return [seen.runs.reads - r0, seen.runs.n - p0]
  }
  const first = await measure('x1')
  await $.classic.SubagentStop(stop('x1', 'implementer', 'RESULT: GREEN'))
  await clearCmd($)
  const second = await measure('x2')
  expect(second).toEqual(first)
})

// constitution III: a refused isCleared write is toasted and does not stop the start
test('SubagentStart after a clear toasts a refused isCleared write and goes on', async ($, on) => {
  const seen = await world(on)
  const run = finish($, on, 1)
  const deny = denyState(on, 'isCleared')
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  await run()
  await clearCmd($)
  deny.isArmed = true
  const toasts = seen.toasts.length
  expect(await $.classic.SubagentStart({ agent_id: 'n1', agent_type: 'implementer' } as never)).toEqual({})
  const p = await mountPane($)
  expect((await around(p, 'implementer')).after?.text).toBe('running')
  await p.unmount()
  const added = seen.toasts.slice(toasts).filter(t => /^board could not end the clear: /.test(t))
  expect(added).toHaveLength(1)
})

// ---- 005-standalone-board: which view a feature gets (T005) ----

const STATUS = ($: Engine) => $.command.run({ command: 'speckit-board', args: 'status' } as never) as Promise<{ text: string }>
const STANDALONE_1_OF_3 = '001-x · ◐ build (1/3)\n✓ spec ✓ plan ✓ tasks ◐ build\nnext: T002 Test greet\nstats: context n/a 0 in · 0 out cost n/a'
const NO_RECORDS = { hasRecords: false }
// #546: whether the engine hands a write's `ifVersion` down to the hooks. The kit names no version and a test
// hook may not call `$.fs`, so this asks for `$.vcs`, measured with it on 2026-12-13: 2.1.293 (the pinned floor)
// has neither, 2.1.346 has both. An engine with `vcs` that drops `ifVersion` fails the #546 tests, not passes them.
const passesIfVersion = ($: Engine) => 'vcs' in $
const start = ($: Engine) => $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })

// FR-001, FR-004, US1-5: no team record, no team installed: four phases, no running line
test('005 FR-001 FR-004 a feature with no team record gets the standalone view', async ($, on) => {
  const seen = await world(on, {}, NO_RECORDS)
  await start($)
  expect(seen.status.at(-1)).toBe('001-x · ◐ build (1/3)')
  expect((await STATUS($)).text).toBe(STANDALONE_1_OF_3)
})

// FR-007: each kind of team record alone selects the team view
const RECORDS: [string, (fp: string) => Record<string, string>][] = [
  ['a verdict', fp => ({ [`${ROOT}/.git/speckit-team/verdicts/001-x.json`]: JSON.stringify({ verdict: 'PASS', fingerprint: fp }) })],
  ['a retry record', fp => ({ [`${ROOT}/.git/speckit-team/retries/001-x.json`]: JSON.stringify({ fingerprint: fp, red: [] }) })],
  ['an ends record', () => ({ [`${ROOT}/.git/speckit-team/ends/001-x.json`]: JSON.stringify({ word: 'APPROVED', feature: FEATURE }) })],
]
for (const [kind, record] of RECORDS) {
  test(`005 FR-007 ${kind} alone selects the team view`, async ($, on) => {
    const seen = await world(on, {}, NO_RECORDS)
    Object.assign(seen.files, record(seen.fp))
    await start($)
    expect((await STATUS($)).text).toMatch(/✓ tasks \S+ audit .* verify/)
  })
}

test('005 FR-007 a gatekeeper word in the plugin store alone selects the team view', async ($, on) => {
  const key = `gate:${JSON.stringify([`${ROOT}/.git/speckit-team`, FEATURE])}`
  // Seeded in mock.store's own entries, as the mod's own set would leave it.
  await world(on, {}, { ...NO_RECORDS, store: { [key]: { word: 'APPROVED', at: new Date(1_000_000).toISOString() } } })
  await start($)
  expect((await STATUS($)).text).toMatch(/audit .* verify/)
})

// FR-008, SC-003: a team record keeps the six-phase view
test('005 FR-008 a feature with team records keeps the team view', async ($, on) => {
  await world(on)
  await start($)
  expect((await STATUS($)).text).toBe('001-x · ◐ build (1/3) · RED 1/3\n✓ spec ✓ plan ✓ tasks ✓ audit ◐ build ○ verify\nnext: T002 Test greet\nstats: context n/a 0 in · 0 out cost n/a')
})

// US3-2, FR-007: per feature, not per repo
test('005 US3-2 a feature without records gets the standalone view though another has them', async ($, on) => {
  const seen = await world(on)
  await start($)
  expect((await STATUS($)).text).toMatch(/audit/)
  seen.files[`${ROOT}/.specify/feature.json`] = JSON.stringify({ feature_directory: 'specs/002-y' })
  seen.files[`${ROOT}/specs/002-y/spec.md`] = '**Status**: Approved'
  seen.files[`${ROOT}/specs/002-y/plan.md`] = '# Plan'
  await $.command.run({ command: 'speckit-board', args: 'refresh' } as never)
  expect((await STATUS($)).text).toBe('002-y · ○ tasks\n✓ spec ✓ plan ○ tasks ○ build\nnext: run /speckit-tasks\nstats: context n/a 0 in · 0 out cost n/a')
  seen.files[`${ROOT}/.specify/feature.json`] = JSON.stringify({ feature_directory: FEATURE })
  await $.command.run({ command: 'speckit-board', args: 'refresh' } as never)
  expect((await STATUS($)).text).toMatch(/audit/)
})

// D1-A, FR-007: a team agent started while the feature was active selects the team view, and a clear keeps it
test('005 D1-A FR-007 a team agent start turns a feature with no record to the team view, and clear does not turn it back', async ($, on) => {
  const seen = await world(on, {}, NO_RECORDS)
  on('classic.SubagentStart', () => ({}))
  await start($)
  expect((await STATUS($)).text).toBe(STANDALONE_1_OF_3)
  await $.classic.SubagentStart({ agent_id: 'a1', agent_type: 'product-owner' } as never)
  expect((await STATUS($)).text).toMatch(/✓ tasks \S+ audit .* verify/)
  await clearCmd($)
  expect((await STATUS($)).text).toMatch(/audit/)
  // Per feature: a second feature the agent did not start on stays standalone.
  seen.files[`${ROOT}/.specify/feature.json`] = JSON.stringify({ feature_directory: 'specs/002-y' })
  seen.files[`${ROOT}/specs/002-y/spec.md`] = '**Status**: Draft'
  await $.command.run({ command: 'speckit-board', args: 'refresh' } as never)
  expect((await STATUS($)).text).toBe('002-y · ◐ spec (draft)\n◐ spec ○ plan ○ tasks ○ build\nnext: review spec.md, then /speckit-plan\nstats: context n/a 0 in · 0 out cost n/a')
})

test('005 D1 the patcher of the fast track is not a team agent and does not select the team view', async ($, on) => {
  await world(on, {}, NO_RECORDS)
  on('classic.SubagentStart', () => ({}))
  await start($)
  await $.classic.SubagentStart({ agent_id: 'p1', agent_type: 'patcher' } as never)
  expect((await STATUS($)).text).toBe(STANDALONE_1_OF_3)
})

// FR-010, SC-002: a hand edit shows within one poll, with no board command
test('005 FR-010 SC-002 a change to a feature file shows after one poll', async ($, on) => {
  const seen = await world(on, {}, NO_RECORDS)
  delete seen.files[`${ROOT}/${FEATURE}/plan.md`]
  delete seen.files[`${ROOT}/${FEATURE}/tasks.md`]
  await start($)
  expect(seen.status.at(-1)).toBe('001-x · ○ plan')
  seen.files[`${ROOT}/${FEATURE}/plan.md`] = '# Plan'
  await poll(seen.clock, 4000, () => seen.status.at(-1) === '001-x · ○ tasks')
  expect(seen.status.at(-1)).toBe('001-x · ○ tasks')
  seen.files[`${ROOT}/${FEATURE}/tasks.md`] = TASKS
  await poll(seen.clock, 4000, () => seen.status.at(-1) === '001-x · ◐ build (1/3)')
  expect(seen.status.at(-1)).toBe('001-x · ◐ build (1/3)')
  seen.files[`${ROOT}/${FEATURE}/tasks.md`] = DONE
  await poll(seen.clock, 4000, () => seen.status.at(-1) === '001-x · ✓ ready for the PR · 3/3 tasks')
  expect(seen.status.at(-1)).toBe('001-x · ✓ ready for the PR · 3/3 tasks')
})

// Constitution II: a refused teamFeatures write is toasted and the event still goes on
test('005 constitution II a refused teamFeatures write toasts and the team SubagentStart still reaches next', async ($, on) => {
  const seen = await world(on, {}, NO_RECORDS)
  on('classic.SubagentStart', () => ({}))
  const deny = denyState(on, 'teamFeatures')
  await start($)
  deny.isArmed = true
  const toasts = seen.toasts.length
  expect(await $.classic.SubagentStart({ agent_id: 'n1', agent_type: 'implementer' } as never)).toEqual({})
  expect(seen.toasts.length).toBeGreaterThan(toasts)
})

test('005 constitution II a team SubagentStart with no repo reaches next and does not throw', async ($, on) => {
  await world(on, {}, NO_RECORDS)
  on('classic.SubagentStart', () => ({}))
  await $.session.start({ cwd: '/elsewhere', surface: 'terminal', isInteractive: true })
  expect(await $.classic.SubagentStart({ agent_id: 'n1', agent_type: 'implementer' } as never)).toEqual({})
})

// #94, constitution II: SubagentStart refreshes before next(e). The engine skips a handler that throws
// and runs next in its place, so next is reached either way; what each fs.exists' catch buys is that
// the refresh still finishes: the records check, the read-or-missing check and the feature-folder check.
test('#94 with every fs.exists rejecting, a team SubagentStart still refreshes the board and reaches next', async ($, on) => {
  const seen = await world(on, {}, NO_RECORDS)
  on('classic.SubagentStart', () => ({}))
  await start($)
  expect(seen.status.at(-1)).toBe('001-x · ◐ build (1/3)')
  seen.failures.rejectsExists = () => true
  expect(await $.classic.SubagentStart({ agent_id: 'e1', agent_type: 'implementer' } as never)).toEqual({})
  expect(seen.status.at(-1)).toBe('001-x · ○ audit · 1/3 tasks')
  // A read refused, and the fs.exists after it rejected too: counted as missing, not as a throw.
  seen.denied.add(`${ROOT}/${FEATURE}/tasks.md`)
  expect(await $.classic.SubagentStart({ agent_id: 'e2', agent_type: 'implementer' } as never)).toEqual({})
  expect(seen.status.at(-1)).toBe('001-x · ○ tasks')
  delete seen.files[`${ROOT}/${FEATURE}/spec.md`]
  expect(await $.classic.SubagentStart({ agent_id: 'e3', agent_type: 'implementer' } as never)).toEqual({})
  expect((await STATUS($)).text).toBe(`${FEATURE}, the active feature in .specify/feature.json, does not exist: /speckit-specify <idea> starts one.`)
})

// #94: the walk up from a folder that is not a git repository asks fs.exists of each ancestor; one
// refused does not end the walk before the .specify/ above it.
test('#94 a refused fs.exists on the way up does not hide the Spec Kit folder above it', async ($, on) => {
  const seen = await world(on, {
    '/plain/.specify/feature.json': JSON.stringify({ feature_directory: FEATURE }),
    [`/plain/${FEATURE}/spec.md`]: '**Status**: Approved',
    [`/plain/${FEATURE}/plan.md`]: '# Plan',
    [`/plain/${FEATURE}/tasks.md`]: UNTICKED,
  }, NO_RECORDS)
  seen.failures.rejectsExists = path => path === '/plain/sub/.specify'
  await $.session.start({ cwd: '/plain/sub', surface: 'terminal', isInteractive: true })
  expect(seen.status.at(-1)).toBe('001-x · ○ build (0/2)')
})

// #95, constitution III: the team's start event refreshes once and reads feature.json there, not
// once more before next(e) to note the team's feature.
test('#95 a team SubagentStart costs the fs.read events of one refresh, and no more', async ($, on) => {
  const seen = await world(on, {}, NO_RECORDS)
  on('classic.SubagentStart', () => ({}))
  await start($)
  const r0 = seen.runs.reads
  await $.command.run({ command: 'speckit-board', args: 'refresh' } as never)
  const oneRefresh = seen.runs.reads - r0
  expect(oneRefresh).toBeGreaterThan(0)
  const r1 = seen.runs.reads
  await $.classic.SubagentStart({ agent_id: 'a1', agent_type: 'product-owner' } as never)
  expect(seen.runs.reads - r1).toBe(oneRefresh)
  expect((await STATUS($)).text).toMatch(/✓ tasks \S+ audit .* verify/)
})

// #97: the features a team agent started on are kept per repository, as the gatekeeper's word is.
test('#97 a team agent start selects the team view only in the repository it ran in', async ($, on) => {
  const seen = await world(on, {}, NO_RECORDS)
  Object.assign(seen.files, {
    [`${OTHER}/.specify/feature.json`]: JSON.stringify({ feature_directory: FEATURE }),
    ...Object.fromEntries(Object.entries(SPEC_FILES).map(([p, t]) => [`${OTHER}/${p}`, t])),
  })
  on('classic.SubagentStart', () => ({}))
  await start($)
  await $.classic.SubagentStart({ agent_id: 'a1', agent_type: 'product-owner' } as never)
  expect((await STATUS($)).text).toMatch(/audit/)
  await $.session.start({ cwd: OTHER, surface: 'terminal', isInteractive: true })
  expect((await STATUS($)).text).toBe(STANDALONE_1_OF_3)
  await $.session.start({ cwd: ROOT, surface: 'terminal', isInteractive: true })
  expect((await STATUS($)).text).toMatch(/audit/)
})

// #96: a board-only user sees the command described for either view, not as the team's.
test('#96 /speckit-board is described as the Spec Kit board, without naming the team', async ($, on) => {
  const seen = await world(on, {}, NO_RECORDS)
  await start($)
  const description = seen.commands.find(c => c.name === 'speckit-board')?.description ?? ''
  expect(description).toMatch(/Spec Kit/)
  expect(description).not.toMatch(/team/i)
})

// ---- 005-standalone-board: the standalone pane (T007) ----

const UNTICKED = '## Phase 1: Setup\n- [ ] T001 Create package.json\n- [ ] T002 Test greet\n'

// FR-003, FR-004, contract pane paragraph
test('005 FR-003 FR-004 the standalone pane lists four phases and no Team section, retry meter or verdict', async ($, on) => {
  await world(on, {}, NO_RECORDS)
  await start($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await mountPane($, surface)
    expect(await ui.find({ type: 'Text', text: 'SPEC KIT · 001-x' })).toBeDefined()
    expect((await ui.find({ type: 'Text', text: /^next / }))?.text).toBe('next T002 Test greet')
    for (const id of ['spec', 'plan', 'tasks', 'build']) expect(await ui.find({ type: 'Text', text: id })).toBeDefined()
    for (const gone of ['audit', 'verify', 'Team', 'RED', /no team agent/, /^[●○]{3}$/]) {
      expect(await ui.find({ type: 'Text', text: gone as never })).toBeUndefined()
    }
    expect((await around(ui, 'build')).then?.text).toBe('1/3')
    expect(await ui.find({ type: 'Text', text: /T002 \[P\] Test greet/ })).toBeDefined()
    await ui.unmount()
  }
})

// Contract S-5: /speckit-implement: before the task
test('005 contract S-5 the pane draws /speckit-implement: before the first task when none is ticked', async ($, on) => {
  await world(on, { [`${ROOT}/${FEATURE}/tasks.md`]: UNTICKED }, NO_RECORDS)
  await start($)
  const ui = await mountPane($)
  expect((await ui.find({ type: 'Text', text: /^next / }))?.text).toBe('next /speckit-implement: T001 Create package.json')
  await ui.unmount()
})

// FR-003 (pane rows): header 2, four phases, buttons 1, the task sections, three blank rows
test('005 FR-003 the standalone pane asks for the rows it draws, with no Team block', async ($, on) => {
  const seen = await world(on, {}, NO_RECORDS)
  await start($)
  expect(await $.command.run({ command: 'speckit-board', args: '' } as never)).toMatchObject({ text: 'pane opened.' })
  expect(seen.opens.at(-1)).toMatchObject({ id: 'speckit-board', rows: 2 + 4 + 3 + 1 + 4 + 3 })
  const ui = await mountPane($)
  await ui.press({ key: 'tasks' })
  expect(seen.opens.at(-1)).toMatchObject({ id: 'speckit-board', rows: 2 + 4 + 3 + 1 + 5 + 3 })
  await ui.unmount()
})

// FR-015: clear in standalone
test('005 FR-015 clear in standalone clears the pane and the band, and band brings them back', async ($, on) => {
  await world(on, {}, NO_RECORDS)
  await start($)
  const drawn = async () => {
    const b = await mountBand($)
    const found = await b.find({ type: 'Text', text: /◆ 001-x/ })
    await b.unmount()
    return found !== undefined
  }
  expect(await drawn()).toBe(true)
  expect(await clearCmd($)).toMatchObject({ text: 'cleared the pane and the band.' })
  expect(await drawn()).toBe(false)
  expect(await $.command.run({ command: 'speckit-board', args: 'band' } as never)).toMatchObject({ text: 'band shown.' })
  expect(await drawn()).toBe(true)
})

// ---- 005-standalone-board: no git, no repo, no feature (T010, T012) and unreadable files (T015) ----

const N1 = 'Spec Kit is not set up here (no .specify/): specify init sets it up.'
const N2 = 'no active feature in .specify/feature.json: /speckit-specify <idea> starts one.'
const N3 = 'cannot read .specify/feature.json: /speckit-specify <idea> writes it again.'
const N4 = (dir: string) => `${dir}, the active feature in .specify/feature.json, does not exist: /speckit-specify <idea> starts one.`
const cmd = ($: Engine, args: string) => $.command.run({ command: 'speckit-board', args } as never) as Promise<{ text: string }>

// US4-2, FR-013, FR-014, D4-A: a Spec Kit repository that is not a git repository draws its phases
test('005 US4-2 FR-013 a Spec Kit folder that is not a git repo draws S-5 from the files', async ($, on) => {
  const seen = await world(on, {
    '/plain/.specify/feature.json': JSON.stringify({ feature_directory: FEATURE }),
    [`/plain/${FEATURE}/spec.md`]: '**Status**: Approved',
    [`/plain/${FEATURE}/plan.md`]: '# Plan',
    [`/plain/${FEATURE}/tasks.md`]: UNTICKED,
  }, NO_RECORDS)
  await $.session.start({ cwd: '/plain/sub', surface: 'terminal', isInteractive: true })
  expect(seen.status.at(-1)).toBe('001-x · ○ build (0/2)')
  expect((await cmd($, 'status')).text)
    .toBe('001-x · ○ build (0/2)\n✓ spec ✓ plan ✓ tasks ○ build\nnext: /speckit-implement: T001 Create package.json\nstats: context n/a 0 in · 0 out cost n/a')
  const ui = await mountPane($)
  expect(await ui.find({ type: 'Text', text: 'SPEC KIT · 001-x' })).toBeDefined()
  expect((await ui.find({ type: 'Text', text: /^next / }))?.text).toBe('next /speckit-implement: T001 Create package.json')
  await ui.unmount()
})

// US4-3, FR-012, FR-013, D5-A, N-1
test('005 US4-3 FR-013 FR-012 N-1 no .specify/ in any ancestor: no toast at start, N-1 to every command, no absolute path', async ($, on) => {
  const seen = await world(on)
  await $.session.start({ cwd: '/nowhere/sub', surface: 'terminal', isInteractive: true })
  expect(seen.toasts).toEqual([])
  for (const args of ['status', '', 'band']) {
    const text = (await cmd($, args)).text
    expect(text, `args "${args}"`).toBe(N1)
    expect(text).not.toContain('/nowhere')
  }
  expect(seen.toasts).toEqual([])
})

// N-2 to N-4: the status answer, the pane's line and the start toast, with the status line cleared
const NOTICES: { name: string, files: (r: Record<string, string>) => void, text: string }[] = [
  { name: 'N-2 feature.json missing', files: r => { delete r[`${ROOT}/.specify/feature.json`] }, text: N2 },
  { name: 'N-2 feature.json without feature_directory', files: r => { r[`${ROOT}/.specify/feature.json`] = '{}' }, text: N2 },
  { name: 'N-2 feature_directory outside the repo',
    files: r => { r[`${ROOT}/.specify/feature.json`] = JSON.stringify({ feature_directory: '/elsewhere/specs/001-x' }) }, text: N2 },
  { name: 'N-3 feature.json is not JSON', files: r => { r[`${ROOT}/.specify/feature.json`] = '{"feature_directory": ' }, text: N3 },
  { name: 'N-4 the folder does not exist',
    files: r => { r[`${ROOT}/.specify/feature.json`] = JSON.stringify({ feature_directory: 'specs/009-gone' }) }, text: N4('specs/009-gone') },
]
for (const n of NOTICES) {
  test(`005 FR-013 ${n.name}: status answer, pane line and start toast say it`, async ($, on) => {
    const seen = await world(on, {}, NO_RECORDS)
    n.files(seen.files)
    await start($)
    expect(seen.toasts.at(-1)).toBe(n.text)
    expect(seen.status.at(-1)).toBeUndefined()
    expect((await cmd($, 'status')).text).toBe(n.text)
    const ui = await mountPane($)
    expect(await ui.find({ type: 'Text', text: n.text })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /^SPEC KIT/ })).toBeUndefined()
    await ui.unmount()
  })
}

test('005 FR-013 N-3 feature.json that exists but cannot be read says N-3', async ($, on) => {
  const seen = await world(on, {}, NO_RECORDS)
  seen.denied.add(`${ROOT}/.specify/feature.json`)
  await start($)
  expect(seen.toasts.at(-1)).toBe(N3)
  expect(seen.status.at(-1)).toBeUndefined()
  expect((await cmd($, 'status')).text).toBe(N3)
})

// FR-011, D3-A: a file that exists and cannot be read is shown as unreadable, not missing
test('005 FR-011 D3-A a tasks.md that exists but cannot be read shows ✗ tasks (unreadable)', async ($, on) => {
  const seen = await world(on, {}, NO_RECORDS)
  seen.denied.add(`${ROOT}/${FEATURE}/tasks.md`)
  await start($)
  expect(seen.status.at(-1)).toBe('001-x · ✗ tasks (unreadable)')
  expect((await cmd($, 'status')).text).toBe('001-x · ✗ tasks (unreadable)\n✓ spec ✓ plan ✗ tasks ○ build\nnext: cannot read tasks.md\nstats: context n/a 0 in · 0 out cost n/a')
  const ui = await mountPane($)
  const row = await around(ui, 'tasks')
  expect(row.before?.text).toBe('✗')
  expect(row.after?.text).toBe('unreadable')
  await ui.unmount()
  // Missing is not unreadable: once the file is gone, the phase is todo again.
  seen.denied.delete(`${ROOT}/${FEATURE}/tasks.md`)
  delete seen.files[`${ROOT}/${FEATURE}/tasks.md`]
  await cmd($, 'refresh')
  expect((await cmd($, 'status')).text).toBe('001-x · ○ tasks\n✓ spec ✓ plan ○ tasks ○ build\nnext: run /speckit-tasks\nstats: context n/a 0 in · 0 out cost n/a')
})

test('005 FR-011 D3-A a verdict file that exists but cannot be read selects the team view and shows ✗ audit (unreadable)', async ($, on) => {
  const verdict = `${ROOT}/.git/speckit-team/verdicts/001-x.json`
  const seen = await world(on, { [verdict]: '{}' }, NO_RECORDS)
  seen.denied.add(verdict)
  await start($)
  const text = (await cmd($, 'status')).text
  expect(text.split('\n')[0]).toContain('✗ audit (unreadable)')
  expect(text.split('\n')[1]).toBe('✓ spec ✓ plan ✓ tasks ✗ audit ⊘ build ○ verify')
  const ui = await mountPane($)
  const row = await around(ui, 'audit')
  expect(row.before?.text).toBe('✗')
  expect(row.after?.text).toBe('unreadable')
  await ui.unmount()
  // Missing is not unreadable: the record is a team record only while it exists, so with the
  // retry record beside it the team view stays and the audit is todo.
  seen.denied.delete(verdict)
  delete seen.files[verdict]
  seen.files[`${ROOT}/.git/speckit-team/retries/001-x.json`] = JSON.stringify({ fingerprint: seen.fp, red: [] })
  await cmd($, 'refresh')
  expect((await cmd($, 'status')).text.split('\n')[1]).toBe('✓ spec ✓ plan ✓ tasks ○ audit ⊘ build ○ verify')
})

// ---- 010-context-cost-stats: the band, the status answer and the pane read $.session.usage() (T010, T012) ----

type UsageOpts = { percent?: number, tokens?: number, usd?: number, isSub?: boolean }
// A SessionUsage as Claude Code's core answers it: a cost only where the host keeps a ledger.
const sessionUsage = (o: UsageOpts = {}) => ({
  startedAt: 0,
  context: { window: 200_000, ...(o.tokens === undefined ? {} : { tokens: o.tokens }), ...(o.percent === undefined ? {} : { percent: o.percent }) },
  rateLimits: o.isSub ? [{ kind: 'five_hour' }] : [],
  ...(o.usd === undefined ? {} : { cost: { usd: o.usd } }),
})
const turnUsage = (model: string, input: number, output: number, cacheRead = 0, cacheWrite = 0) => ({
  model, input_tokens: input, output_tokens: output, cache_read_input_tokens: cacheRead, cache_creation_input_tokens: cacheWrite,
})
const turn = ($: Engine, usage?: unknown, agentId?: string) => $.turn.complete({
  turnId: 't1', answer: 'ok', durationMs: 1, isAborted: false, reason: 'answer',
  ...(usage ? { usage } : {}), ...(agentId ? { agentId } : {}),
} as never)

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
// The reads and writes run unawaited off a hook or the clock: wait, bounded, for what the test expects.
async function until(clock: MockClock, isThere: () => Promise<boolean>) {
  for (let i = 0; i < 60 && !(await isThere()); i++) {
    await clock.settle()
    await sleep(10)
  }
}
// Waits for a band text, and says so when it never comes.
async function shows(clock: MockClock, $: Engine, text: string) {
  await until(clock, () => hasBand($, text))
  expect(await hasBand($, text), `the band shows "${text}"`).toBe(true)
}
async function showsAfterPoll(clock: MockClock, $: Engine, text: string) {
  await clock.advance(POLL)
  await shows(clock, $, text)
}
async function drawnTexts(ui: Awaited<ReturnType<typeof mountBand>>) {
  const found = await ui.findAll({ type: 'Text' })
  await ui.unmount()
  return found
}
// 220 columns: the contract ladder (D5) drops the tokens at 135, so the stats tests mount where all four parts fit.
const STATS_COLS = 220
const bandTexts = async ($: Engine) => drawnTexts(await mountBand($, 'terminal', STATS_COLS))
const paneTexts = async ($: Engine, surface: 'terminal' | 'desktop' = 'terminal') => drawnTexts(await mountPane($, surface))
const hasBand = async ($: Engine, text: string) => (await bandTexts($)).some(t => t.text === text)
const squash = (texts: { text: string }[]) => texts.map(t => t.text).join('').replace(/\s+/g, '')
const POLL = 4000

// US1-1, US2-1, US2-4, FR-001, FR-003, FR-011: the band's four parts after the task count and RED
test('010 US1-1 US2-1 US2-4 FR-001 FR-003 FR-011 the band shows the session context, tokens and reported cost, and the status answer the same', CLOCK_HEAVY, async ($, on) => {
  const seen = await world(on)
  seen.usage.answer = () => sessionUsage({ percent: 50, tokens: 100_000, usd: 2.5 })
  await start($)
  await shows(seen.clock, $, '████░░░░ 50%')
  const texts = await bandTexts($)
  const at = (text: string) => texts.findIndex(t => t.text === text)
  expect(texts[at('████░░░░ 50%')]?.props.color).toBe('claude')
  const order = ['RED 1/3', '████░░░░ 50%', '0 in · 0 out', '$2.50', '█████░░░░░'].map(at)
  expect(order.every(i => i >= 0)).toBe(true)
  expect(order).toEqual([...order].sort((a, b) => a - b))

  // Tokens count what the turns report, uncached, cache-read and cache-written together as in.
  await turn($, turnUsage('claude-sonnet-5-5', 1_000_000, 45_000, 150_000, 50_000))
  await shows(seen.clock, $, '1.2M in · 45k out')
  expect(await hasBand($, '1.2M in · 45k out')).toBe(true)
  const text = (await cmd($, 'status')).text
  expect(text.split('\n').slice(0, 3).join('\n'))
    .toBe('001-x · ◐ build (1/3) · RED 1/3\n✓ spec ✓ plan ✓ tasks ✓ audit ◐ build ○ verify\nnext: T002 Test greet')
  expect(text.split('\n').at(-1)).toBe('stats: ████░░░░ 50% 1.2M in · 45k out $2.50 █████░░░░░')
  // FR-011: read-only. No retry, gate or phase change; no store write.
  expect(seen.status.at(-1)).toBe('001-x · ◐ build (1/3) · RED 1/3')
  expect(seen.storeWrites).toEqual({ set: 0, delete: 0 })
})

// US1-2, US2-2, US2-7, US2-8, FR-002, FR-006, FR-013: marks as words, and a figure that follows the poll and the turn
test('010 US1-2 US2-2 US2-7 US2-8 FR-002 FR-006 the band marks high and critical in words and takes a new figure after a turn and after the poll', CLOCK_HEAVY, async ($, on) => {
  const seen = await world(on)
  seen.usage.answer = () => sessionUsage({ percent: 20, tokens: 40_000, usd: 1 })
  await start($)
  await shows(seen.clock, $, '██░░░░░░ 20%')
  // After a turn, with the clock still.
  seen.usage.answer = () => sessionUsage({ percent: 85, tokens: 170_000, usd: 4 })
  await turn($)
  await shows(seen.clock, $, '███████░ 85% high')
  let texts = await bandTexts($)
  expect(texts.find(t => t.text === '███████░ 85% high')?.props.color).toBe('warning')
  expect(texts.find(t => t.text === '████████░░ high')?.props.color).toBe('warning')
  expect(texts.find(t => t.text === '$4.00')).toBeDefined()
  // After the 4 s poll, with no turn.
  seen.usage.answer = () => sessionUsage({ percent: 96, tokens: 192_000, usd: 4.75 })
  await showsAfterPoll(seen.clock, $, '████████ 96% critical')
  texts = await bandTexts($)
  expect(texts.find(t => t.text === '████████ 96% critical')?.props.color).toBe('error')
  expect(texts.find(t => t.text === '█████████░ critical')?.props.color).toBe('error')
  // Over the reference: the bar full, the real amount, critical; context over 100 reads >100%.
  seen.usage.answer = () => sessionUsage({ percent: 103, tokens: 206_000, usd: 7.25 })
  await showsAfterPoll(seen.clock, $, '$7.25')
  texts = await bandTexts($)
  expect(texts.find(t => t.text === '██████████ critical')).toBeDefined()
  expect(texts.find(t => t.text === '████████ >100% critical')).toBeDefined()
})

// US1-3, US1-4: a fresh session is 0%, an unknown context is n/a and the rest of the band is unchanged
test('010 US1-3 US1-4 the band shows an empty bar at 0% for a fresh session and context n/a for an unknown one', CLOCK_HEAVY, async ($, on) => {
  const seen = await world(on)
  seen.usage.answer = () => sessionUsage({ usd: 0 })
  await start($)
  await shows(seen.clock, $, '░░░░░░░░ 0%')
  expect(await hasBand($, '░░░░░░░░ 0%')).toBe(true)
  seen.usage.answer = () => sessionUsage({ usd: 1.2 })
  await showsAfterPoll(seen.clock, $, 'context n/a')
  const texts = await bandTexts($)
  expect(texts.find(t => t.text === 'context n/a')).toBeDefined()
  expect(texts.filter(t => /^[█░]{8} /.test(t.text))).toEqual([])
  for (const text of ['◐ build', 'RED 1/3', '$1.20']) expect(texts.find(t => t.text === text), text).toBeDefined()
})

// US2-3, US2-4, US2-5, US2-9, FR-004: est. where the cost is priced, n/a with no bar where it cannot be
test('010 US2-3 US2-5 US2-9 FR-004 the band marks an estimated cost est. and shows n/a with no cost bar for an unpriced model', CLOCK_HEAVY, async ($, on) => {
  const seen = await world(on)
  // A subscription reports a cost that is priced, not billed.
  seen.usage.answer = () => sessionUsage({ percent: 10, usd: 0.78, isSub: true })
  await start($)
  await shows(seen.clock, $, '$0.78 est.')
  expect(await hasBand($, '$0.78 est.')).toBe(true)
  // No cost reported, a priced model: 100k in at $2 per million and 10k out at $10 is $0.30.
  seen.usage.answer = () => sessionUsage({ percent: 10 })
  await turn($, turnUsage('claude-sonnet-5-5', 100_000, 10_000))
  await showsAfterPoll(seen.clock, $, '$0.30 est.')
  let texts = await bandTexts($)
  expect(texts.find(t => t.text === '$0.30 est.')).toBeDefined()
  // The task progress bar is also 10 cells, in success; the cost bar is claude below the high mark.
  expect(texts.find(t => /^[█░]{10}$/.test(t.text) && t.props.color === 'claude')).toBeDefined()
  // An unpriced model among the turns: no estimate from a guessed price, no cost bar.
  await turn($, turnUsage('claude-mystery-9', 1000, 1000))
  await shows(seen.clock, $, 'cost n/a')
  texts = await bandTexts($)
  expect(texts.find(t => t.text === 'cost n/a')).toBeDefined()
  expect(texts.find(t => /^[█░]{10}/.test(t.text) && t.props.color !== 'success')).toBeUndefined()
  expect(texts.find(t => /^[█░]{8} 10%/.test(t.text))).toBeDefined()
})

// SC-004, FR-010: unknown, missing and malformed figures change nothing but the figure
test('010 SC-004 FR-010 a refused, empty or malformed read shows n/a and a malformed turn usage changes no count', CLOCK_HEAVY, async ($, on) => {
  const seen = await world(on)
  const good = () => sessionUsage({ percent: 50, tokens: 100_000, usd: 2.5 })
  seen.usage.answer = good
  await start($)
  await shows(seen.clock, $, '████░░░░ 50%')
  const bads: unknown[] = [DENIED, undefined, null, 'x', 7, {}, { context: 'x', cost: 3, rateLimits: 'y' }, { context: { percent: '50', window: 'a' } }]
  for (const bad of bads) {
    seen.usage.answer = good
    await showsAfterPoll(seen.clock, $, '████░░░░ 50%')
    seen.usage.answer = () => bad
    await showsAfterPoll(seen.clock, $, 'context n/a')
    const texts = await bandTexts($)
    expect(texts.find(t => t.text === 'context n/a'), String(bad)).toBeDefined()
    expect(texts.find(t => t.text === 'RED 1/3'), String(bad)).toBeDefined()
    expect((await cmd($, 'status')).text.split('\n').at(-1)).toMatch(/^stats: context n\/a /)
  }
  // Tokens: 1,000 + 150 + 50 in, 450 out. Malformed usage after it adds nothing.
  seen.usage.answer = good
  await turn($, turnUsage('claude-sonnet-5-5', 1000, 450, 150, 50))
  await showsAfterPoll(seen.clock, $, '1.2k in · 450 out')
  for (const bad of [{ model: 'm', input_tokens: -1, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    { model: 'm', input_tokens: 'x' }, { model: 3 }, 'x', {}]) await turn($, bad)
  await seen.clock.settle()
  await sleep(30)
  expect(await hasBand($, '1.2k in · 450 out')).toBe(true)
})

// FR-010, constitution III: a read that does not answer blocks neither the turn nor the prompt
test('010 FR-010 a session.usage read that never answers leaves turn.complete the bottom\'s, and a late answer is drawn after n/a', CLOCK_HEAVY, async ($, on) => {
  const seen = await world(on)
  seen.usage.answer = () => sessionUsage({ percent: 50, tokens: 100_000, usd: 2.5 })
  await start($)
  await shows(seen.clock, $, '████░░░░ 50%')
  let release: (v: unknown) => void = () => undefined
  seen.usage.answer = () => new Promise(r => { release = r })
  const before = seen.usage.reads
  await seen.clock.advance(POLL)
  await until(seen.clock, async () => seen.usage.reads === before + 1)
  const sent = turnUsage('claude-sonnet-5-5', 10, 5)
  // With the read pending, the turn resolves with the bottom's answer and starts no second read.
  expect(await turn($, sent)).toMatchObject({ text: 'ok', usage: sent })
  expect(seen.usage.reads).toBe(before + 1)
  // A read still pending a poll later shows context n/a, not the figure it held before.
  await seen.clock.advance(POLL)
  await shows(seen.clock, $, 'context n/a')
  expect(await hasBand($, 'context n/a')).toBe(true)
  expect(await hasBand($, '████░░░░ 50%')).toBe(false)
  expect((await cmd($, 'status')).text.split('\n').at(-1)).toMatch(/^stats: context n\/a /)
  expect(seen.usage.reads).toBe(before + 1)
  // Its late answer is then drawn.
  release(sessionUsage({ percent: 60, tokens: 120_000, usd: 3 }))
  await shows(seen.clock, $, '█████░░░ 60%')
  expect(await hasBand($, '█████░░░ 60%')).toBe(true)
})

// A read that never answers at session start must not hold the start either
test('010 FR-010 session.start resolves with a read that never answers, and the band reads context n/a', CLOCK_HEAVY, async ($, on) => {
  const seen = await world(on)
  seen.usage.answer = () => new Promise(() => undefined)
  await start($)
  expect(seen.status.at(-1)).toBe('001-x · ◐ build (1/3) · RED 1/3')
  expect(await hasBand($, 'context n/a')).toBe(true)
  expect(await turn($, turnUsage('claude-sonnet-5-5', 10, 5))).toMatchObject({ text: 'ok' })
})

// Constitution III: a refused write is toasted once until a write succeeds
test('010 constitution III a refused stats write, from the poll and from turn.complete, is toasted once until a write succeeds', CLOCK_HEAVY, async ($, on) => {
  const seen = await world(on)
  const gate = denyState(on, 'stats')
  gate.isArmed = true
  let percent = 10
  seen.usage.answer = () => sessionUsage({ percent: percent += 1, usd: 1 })
  const refused = () => seen.toasts.filter(t => /^board could not update the stats: /.test(t))
  // The writes run unawaited: wait for the next one (or the next one let through) to reach the gate, not
  // for a time. A fixed 40 ms let the write that succeeds land after the gate was armed again on a slow
  // runner, so the toast was never re-armed (#291).
  const next = async (count: 'tries' | 'passed', step: () => Promise<unknown>) => {
    const before = gate[count]
    await step()
    await until(seen.clock, async () => gate[count] > before)
    expect(gate[count], `a stats write reached the gate (${count})`).toBeGreaterThan(before)
  }
  const tick = () => seen.clock.advance(POLL)
  await next('tries', () => start($))
  await until(seen.clock, async () => refused().length > 0)
  expect(refused()).toHaveLength(1)
  for (let i = 0; i < 3; i++) await next('tries', tick)
  await next('tries', () => turn($, turnUsage('claude-sonnet-5-5', 10, 5)))
  expect(refused()).toHaveLength(1)
  // A write that succeeds re-arms the toast.
  gate.isArmed = false
  await next('passed', tick)
  expect(refused()).toHaveLength(1)
  gate.isArmed = true
  await next('tries', tick)
  await until(seen.clock, async () => refused().length > 1)
  await next('tries', tick)
  expect(refused()).toHaveLength(2)
})

// FR-010, FR-011: no store write, no file write from the stats
test('010 FR-010 FR-011 reading and drawing the stats writes no store entry and no file', CLOCK_HEAVY, async ($, on) => {
  const writes = recorders(on)
  const seen = await world(on)
  seen.usage.answer = () => sessionUsage({ percent: 50, usd: 2.5 })
  await start($)
  await turn($, turnUsage('claude-sonnet-5-5', 10, 5))
  await showsAfterPoll(seen.clock, $, '████░░░░ 50%')
  await cmd($, 'status')
  await paneTexts($)
  expect(seen.storeWrites).toEqual({ set: 0, delete: 0 })
  expect(writes['fs.write']).toBe(0)
  expect(seen.status.at(-1)).toBe('001-x · ◐ build (1/3) · RED 1/3')
})

// US3-3, FR-009: where the board is not shown, the stats are not
test('010 US3-3 FR-009 without .specify/ no stats are read, drawn or answered', CLOCK_HEAVY, async ($, on) => {
  const seen = await world(on)
  seen.usage.answer = () => sessionUsage({ percent: 50, usd: 2.5 })
  await $.session.start({ cwd: '/nowhere/sub', surface: 'terminal', isInteractive: true })
  await turn($, turnUsage('claude-sonnet-5-5', 10, 5))
  await seen.clock.advance(POLL)
  await seen.clock.settle()
  expect(seen.usage.reads).toBe(0)
  const text = (await cmd($, 'status')).text
  expect(text).toBe(N1)
  expect(text).not.toContain('stats:')
  expect((await bandTexts($)).find(t => /in · .*out|%$/.test(t.text))).toBeUndefined()
})

// US3-4, FR-009: standalone, no team
test('010 US3-4 FR-009 the stats show in the standalone band, pane and status answer', CLOCK_HEAVY, async ($, on) => {
  const seen = await world(on, {}, NO_RECORDS)
  seen.usage.answer = () => sessionUsage({ percent: 50, tokens: 100_000, usd: 2.5 })
  await start($)
  await shows(seen.clock, $, '████░░░░ 50%')
  expect(await hasBand($, '████░░░░ 50%')).toBe(true)
  expect((await cmd($, 'status')).text.split('\n').at(-1)).toBe('stats: ████░░░░ 50% 0 in · 0 out $2.50 █████░░░░░')
  expect(squash(await paneTexts($))).toMatch(/context[█░]+50%·100kof200k/)
})

// US3-1, FR-005, SC-002: one state, three places, the same figures; and the pane's two rows
test('010 US3-1 FR-005 SC-002 the pane draws the context and cost rows with the band\'s and the status answer\'s figures', CLOCK_HEAVY, async ($, on) => {
  const seen = await world(on)
  seen.usage.answer = () => sessionUsage({ percent: 50, tokens: 100_000, usd: 2.5, isSub: true })
  await start($)
  await turn($, turnUsage('claude-sonnet-5-5', 1_000_000, 45_000, 150_000, 50_000))
  await shows(seen.clock, $, '$2.50 est.')
  await shows(seen.clock, $, '1.2M in · 45k out')
  const status = (await cmd($, 'status')).text.split('\n').at(-1)
  expect(status).toBe('stats: ████░░░░ 50% 1.2M in · 45k out $2.50 est. █████░░░░░')
  const band = (await bandTexts($)).map(t => t.text)
  for (const part of ['████░░░░ 50%', '1.2M in · 45k out', '$2.50 est.', '█████░░░░░']) expect(band, part).toContain(part)
  for (const surface of ['terminal', 'desktop'] as const) {
    const flat = squash(await paneTexts($, surface))
    const row = /context([█░]+)50%·100kof200k/.exec(flat)
    expect(row, surface).not.toBeNull()
    const cells = row![1]!
    expect(Math.abs([...cells].filter(c => c === '█').length / cells.length - 0.5)).toBeLessThanOrEqual(0.5 / cells.length)
    expect(flat).toContain('cost█████░░░░░$2.50est.of$5.00·1.2Min·45kout')
  }
  // The rows sit after the phases.
  const all = (await paneTexts($)).map(t => t.text)
  expect(all.findIndex(t => /^context/.test(t))).toBeGreaterThan(all.indexOf('verify'))
})

test('010 US3-1 SC-004 the pane reads n/a for an unknown figure, with no bar, and the cleared pane has no stats', CLOCK_HEAVY, async ($, on) => {
  const seen = await world(on)
  await start($)
  // The read is refused: the context is n/a. The cost is estimated at list price: 1M x $2 + 45k x $10 = $2.45.
  await turn($, turnUsage('claude-sonnet-5-5', 1_000_000, 45_000))
  await shows(seen.clock, $, '1.0M in · 45k out')
  let flat = squash(await paneTexts($))
  expect(flat).toContain('contextn/a')
  expect(flat).toContain('cost████░░░░░░$2.45est.of$5.00·1.0Min·45kout')
  // A turn on an unpriced model: no estimate, no cost bar, the counts as they were.
  await turn($, turnUsage('claude-mystery-9', 0, 0))
  await shows(seen.clock, $, 'cost n/a')
  flat = squash(await paneTexts($))
  expect(flat).toContain('costn/a·1.0Min·45kout')
  expect(flat).not.toMatch(/costn\/a[█░]/)
  await clearCmd($)
  expect(squash(await paneTexts($))).not.toMatch(/context|cost/)
})

// US4-1, US4-2, US4-3, FR-007: an ended agent row gains its tokens and estimated cost; a running one nothing
test('010 US4-1 US4-2 US4-3 FR-007 an ended team row ends with its own tokens and est. cost, a running row has none, and no usage reads n/a', CLOCK_HEAVY, async ($, on) => {
  const seen = await world(on)
  seen.usage.answer = () => sessionUsage({ percent: 50, usd: 2.5 })
  on('agent.list', () => ({ value: [
    agentInfo('t1', 'test-writer', 'Red tests for T002', 'running'),
    agentInfo('i1', 'implementer', 'Green T003 greet', 'running'),
  ] }))
  on('classic.SubagentStart', () => ({}))
  on('classic.SubagentStop', () => ({}))
  await start($)
  await $.classic.SubagentStart({ agent_id: 't1', agent_type: 'test-writer' } as never)
  await $.classic.SubagentStart({ agent_id: 'i1', agent_type: 'implementer' } as never)
  // 100k in at $2 per million and 20k out at $10 is $0.40; the agent's usage reaches its row by its id.
  await turn($, turnUsage('claude-sonnet-5-5', 100_000, 20_000), 't1')
  await shows(seen.clock, $, '100k in · 20k out')
  // Running: the session reports its cost, so no figure of the pane carries an estimate yet.
  expect((await paneTexts($)).find(t => /est\./.test(t.text))).toBeUndefined()
  await $.classic.SubagentStop(stop('t1', 'test-writer', 'T002 fails on the stub\n\nRED'))
  await $.classic.SubagentStop(stop('i1', 'implementer', 'greet still throws\nRESULT: RED'))
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ plugin: 'speckit-board', surface, ...PANE, ...pane } as never)
    expect((await around(ui, 'test-writer')).then?.text).toBe('took 0s · 0s ago · Red tests for T002')
    const texts = (await ui.findAll({ type: 'Text' })).map(x => x.text)
    expect(texts[texts.indexOf('took 0s · 0s ago · Red tests for T002') + 1]).toBe('$0.40 est. · 100k in · 20k out')
    // No usage: n/a, and the other row is unaffected.
    expect(texts[texts.indexOf('took 0s · 0s ago · Green T003 greet') + 1]).toBe('n/a')
    await ui.unmount()
  }
  // A turn that arrives after the agent has ended still reaches its row.
  await turn($, turnUsage('claude-sonnet-5-5', 50_000, 0), 'i1')
  await until(seen.clock, async () => (await paneTexts($)).some(t => t.text === '$0.10 est. · 50k in · 0 out'))
  expect((await paneTexts($)).some(t => t.text === '$0.10 est. · 50k in · 0 out')).toBe(true)
  // The session total is not less than the agents' sum.
  expect(await hasBand($, '150k in · 20k out')).toBe(true)
})

// ---- 013-board-standalone-memory: keeping prompts (T004) ----
const MEM = `${ROOT}/.git/speckit-team/board-memory.json`
const GIT_MEM = `${GIT_ONLY}/.git/speckit-team/board-memory.json`
const memFile = (m: Record<string, unknown> = {}) => JSON.stringify({ version: 1, history: true, next: 1, prompts: [], notes: [], ...m })
const keptIn = (seen: { files: Record<string, string> }, file = MEM) => JSON.parse(seen.files[file] ?? 'null') as {
  version: number, history: boolean, next: number, prompts: { id: string, at: number, text: string, status: string, feature?: string }[], notes: unknown[],
}
// What the engine raises for the user's Enter: `$.prompt.submit` on the engine's `$` takes the event whole.
const send = ($: Engine, text: unknown, extra: Record<string, unknown> = {}) =>
  $.prompt.submit({ text, wait: false, origin: { kind: 'composer' }, ...extra } as never) as Promise<{ text: string }>
const some = (n: number, status = (_i: number) => 'open') =>
  Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, at: 100 + i, text: `prompt ${i + 1}`, status: status(i) }))
// Nothing is awaited by the prompt, so "no write" is a short wait that finds none.
const quiet = async (seen: { clock: MockClock }) => { await seen.clock.settle(); await sleep(60); await seen.clock.settle() }
const M1 = `memory not read: ${MEM} cannot be read; /speckit-board forget starts it over.`
const M2 = `memory not read: ${MEM} is version 2, this board reads version 1; it is left as it is.`
const M6 = 'no memory here: not a git repository, and none of CLAUDE_CONFIG_DIR, USERPROFILE or HOME is set to find the Claude Code config folder.'
const M8 = 'no memory here: this folder is in a git repository, but git gave no .git folder for it (not installed, timed out, or refused the repository); the board asks again at the next session start.'
// #548: outside git the memory is a file per folder under the config folder, named by a hash of the folder's path.
const CFG_MEM = '/cfg/speckit-board/memory'
const PLAIN_MEM = `${CFG_MEM}/9131cfbdac9dd607.json`
const PLAIN_SIDE = `${CFG_MEM}/9131cfbdac9dd607.folder`
const bandHas = async ($: Engine, pattern: RegExp) => (await bandTexts($)).some(t => pattern.test(t.text))

test('013 FR-001 US1-1 FR-010 a prompt sent with the history on is kept: first line, time, open, feature, in the repository .git folder', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile() }, NO_RECORDS)
  await start($)
  const out = await send($, 'fix the band\r\nsecond line with a secret')
  expect(out.text).toBe('fix the band\r\nsecond line with a secret')
  await until(seen.clock, async () => seen.writes.length > 0)
  expect(seen.writes.map(w => w.path)).toEqual([MEM])
  expect(keptIn(seen)).toEqual({
    version: 1, history: true, next: 2, notes: [],
    prompts: [{ id: 'p1', at: 1_000_000, text: 'fix the band', status: 'open', feature: FEATURE }],
  })
  expect(seen.files[MEM]).not.toContain('second line')
})

test('013 FR-001 a first line over 120 characters is kept cut at 120', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile() }, NO_RECORDS)
  await start($)
  await send($, `${'a'.repeat(130)}\nmore`)
  await until(seen.clock, async () => seen.writes.length > 0)
  expect(keptIn(seen).prompts[0]?.text).toBe('a'.repeat(120))
})

test('013 FR-002 US1-4 SC-003 with the history off no prompt text is kept; turning it off keeps the entries', async ($, on) => {
  const seen = await world(on, {}, NO_RECORDS)
  await start($)
  await send($, 'topsecret one')
  await quiet(seen)
  expect(seen.writes).toEqual([])
  expect((await cmd($, 'history on')).text).toBe(`history on: the first line of each prompt is kept in ${MEM}.`)
  expect(keptIn(seen).history).toBe(true)
  await send($, 'topsecret two')
  await until(seen.clock, async () => seen.writes.length > 1)
  expect(keptIn(seen).prompts.map(p => p.text)).toEqual(['topsecret two'])
  expect((await cmd($, 'history off')).text).toBe('history off: no more prompts are kept; /speckit-board forget deletes the ones that are.')
  const n = seen.writes.length
  await send($, 'topsecret three')
  await quiet(seen)
  expect(seen.writes).toHaveLength(n)
  expect(keptIn(seen)).toMatchObject({ history: false, prompts: [{ text: 'topsecret two' }] })
  // Everything the board wrote, searched.
  const everything = seen.writes.map(w => w.text).join('\n')
  expect(everything).not.toContain('topsecret one')
  expect(everything).not.toContain('topsecret three')
})

test('013 FR-010 D2 a git repository with no .specify/: no toast, band row or write at start; history on works there, nothing else does', async ($, on) => {
  // #548: the config folder is known, and a git repository still keeps its memory in .git.
  mock.env(on, { CLAUDE_CONFIG_DIR: '/cfg', HOME: '/home/me' })
  const seen = await world(on, {}, NO_RECORDS)
  await $.session.start({ cwd: GIT_ONLY, surface: 'terminal', isInteractive: true })
  expect(seen.toasts).toEqual([])
  expect(seen.writes).toEqual([])
  expect(await bandHas($, /resume|memory/)).toBe(false)
  expect((await cmd($, 'status')).text).toBe(N1)
  expect((await cmd($, 'band')).text).toBe(N1)
  expect((await cmd($, 'history on')).text).toBe(`history on: the first line of each prompt is kept in ${GIT_MEM}.`)
  expect(seen.writes.map(w => w.path)).toEqual([GIT_MEM])
  await send($, 'kept without a feature')
  await until(seen.clock, async () => seen.writes.length > 1)
  const kept = keptIn(seen, GIT_MEM)
  expect(kept.prompts).toEqual([{ id: 'p1', at: 1_000_000, text: 'kept without a feature', status: 'open' }])
  expect(seen.toasts).toEqual([])
  expect((await cmd($, 'status')).text).toBe(N1)
})

test('#548 FR-010 a Spec Kit folder that is not a git repository keeps its memory under the Claude Code config folder, with a file naming the folder', async ($, on) => {
  mock.env(on, { CLAUDE_CONFIG_DIR: '/cfg', HOME: '/home/me' })
  const seen = await plainWorld(on)
  await $.session.start({ cwd: '/plain/sub', surface: 'terminal', isInteractive: true })
  expect((await cmd($, 'history on')).text).toBe(`history on: the first line of each prompt is kept in ${PLAIN_MEM}.`)
  await send($, 'kept outside git')
  await until(seen.clock, async () => seen.writes.length > 2)
  expect(seen.writes.map(w => w.path)).toEqual([PLAIN_MEM, PLAIN_SIDE, PLAIN_MEM])
  expect(seen.files[PLAIN_SIDE]).toBe('/plain\n')
  expect(keptIn(seen, PLAIN_MEM).prompts).toEqual([{ id: 'p1', at: 1_000_000, text: 'kept outside git', status: 'open', feature: FEATURE }])
})

test('#548 M-6 outside git with no config folder to find: history on says so and nothing is written', async ($, on) => {
  mock.env(on, {})
  const seen = await plainWorld(on)
  await $.session.start({ cwd: '/plain/sub', surface: 'terminal', isInteractive: true })
  expect((await cmd($, 'history on')).text).toBe(M6)
  await send($, 'not kept anywhere')
  await quiet(seen)
  expect(seen.writes).toEqual([])
})

test('#548 a folder with neither git nor .specify/ keeps a memory under HOME/.claude; the board commands still say Spec Kit is not set up', async ($, on) => {
  mock.env(on, { HOME: '/home/me' })
  const seen = await world(on, {}, NO_RECORDS)
  await $.session.start({ cwd: '/loose', surface: 'terminal', isInteractive: true })
  const file = '/home/me/.claude/speckit-board/memory/2b7f6ca98790d27e.json'
  expect((await cmd($, 'note look here first')).text).toMatch(/^pinned n1/)
  expect(seen.writes.map(w => w.path)).toEqual([file, file.replace(/json$/, 'folder')])
  expect((keptIn(seen, file).notes as { text: string }[]).map(n => n.text)).toEqual(['look here first'])
  expect((await cmd($, 'status')).text).toBe(N1)
})

test('#548 a session start checks a gone folder\'s memory, and keeps both files where the engine cannot remove one', async ($, on) => {
  mock.env(on, { CLAUDE_CONFIG_DIR: '/cfg' })
  const gone = await memoryFileFor('/cfg', `${ROOT}/gone`)
  const seen = await world(on, { [gone.file]: memFile(), [gone.sidecar]: `${ROOT}/gone\n` }, NO_RECORDS)
  await start($)
  // Listing the folder above means the folder file matched its memory and the folder was found gone.
  await until(seen.clock, async () => seen.listed.includes(ROOT))
  expect(seen.listed).toEqual(expect.arrayContaining([CFG_MEM, ROOT]))
  expect(seen.toasts).toEqual(['001-x. /speckit-board opens the board'])
  expect((await cmd($, 'status')).text).toMatch(/^001-x/)
  // No hook here answers fs.remove, as on an engine before 2.1.333, so the removal fails and both files stay. That an
  // engine with it removes them: test/fixtures/board-engine/gone-folder.test.tsx, which test/board-mod.test.mjs runs (#557).
  await quiet(seen)
  expect(seen.files[gone.file]).toBeDefined()
  expect(seen.files[gone.sidecar]).toBeDefined()
})

test('#548 the check of gone folders starts at the clock\'s second, modulo the folder files', async ($, on) => {
  mock.env(on, { CLAUDE_CONFIG_DIR: '/cfg' })
  const placed = await Promise.all([0, 1, 2].map(i => memoryFileFor('/cfg', `${ROOT}/gone${i}`)))
  const files = Object.fromEntries(placed.flatMap((p, i) => [[p.file, memFile()], [p.sidecar, `${ROOT}/gone${i}\n`]]))
  const seen = await world(on, files, NO_RECORDS)
  await start($)
  await until(seen.clock, async () => seen.readLog.some(p => p.endsWith('.folder')))
  // The world's clock starts at 1_000_000 ms: second 1000, and 1000 % 3 = 1.
  const sorted = placed.map(p => p.sidecar).sort()
  expect(seen.readLog.find(p => p.endsWith('.folder'))).toBe(sorted[1])
})

test('#548 M-8 and M-6 reach every memory command in a folder without .specify/ too', async ($, on) => {
  mock.env(on, { CLAUDE_CONFIG_DIR: '/cfg' })
  const seen = await world(on, { '/loose/.git/HEAD': 'ref: refs/heads/main' }, NO_RECORDS)
  await $.session.start({ cwd: '/loose/sub', surface: 'terminal', isInteractive: true })
  for (const arg of ['history on', 'note x', 'memory', 'forget', 'mark p1 done', 'unpin n1']) expect((await cmd($, arg)).text, arg).toBe(M8)
  expect((await cmd($, 'status')).text).toBe(N1)
  expect(seen.writes).toEqual([])
})

test('#548 M-6 reaches every memory command in a plain folder with no config folder to find', async ($, on) => {
  mock.env(on, {})
  const seen = await world(on, {}, NO_RECORDS)
  await $.session.start({ cwd: '/loose', surface: 'terminal', isInteractive: true })
  for (const arg of ['history on', 'note x', 'memory', 'forget', 'mark p1 done', 'unpin n1']) expect((await cmd($, arg)).text, arg).toBe(M6)
  expect(seen.writes).toEqual([])
})

test('#548 the folder file is written when the existence check rejects', async ($, on) => {
  mock.env(on, { CLAUDE_CONFIG_DIR: '/cfg' })
  const seen = await plainWorld(on)
  seen.failures.rejectsExists = path => path === PLAIN_SIDE
  await $.session.start({ cwd: '/plain/sub', surface: 'terminal', isInteractive: true })
  await cmd($, 'note one')
  expect(seen.writes.map(w => w.path)).toEqual([PLAIN_MEM, PLAIN_SIDE])
})

test('#548 on Windows with USERPROFILE and a Git Bash HOME, the memory goes under USERPROFILE', async ($, on) => {
  mock.env(on, { USERPROFILE: 'C:\\Users\\me', HOME: 'H:\\' })
  const seen = await plainWorld(on)
  await $.session.start({ cwd: '/plain/sub', surface: 'terminal', isInteractive: true })
  expect((await cmd($, 'note here')).text).toBe('pinned n1.')
  // On Windows the kit's posix() drops the drive letter; elsewhere the engine reads C:/... as a relative path.
  // Either way the path ends in USERPROFILE's folder, and H: is nowhere.
  const tails = seen.writes.map(w => w.path.slice(w.path.indexOf('/Users/me/')))
  expect(tails).toEqual(['/Users/me/.claude/speckit-board/memory/9131cfbdac9dd607.json', '/Users/me/.claude/speckit-board/memory/9131cfbdac9dd607.folder'])
  expect(seen.writes.some(w => w.path.includes('H:'))).toBe(false)
})

test('#548 M-8 inside a git repository whose git does not answer, no second memory is kept under the config folder', async ($, on) => {
  mock.env(on, { CLAUDE_CONFIG_DIR: '/cfg' })
  const seen = await world(on, {
    '/plain/.git/HEAD': 'ref: refs/heads/main',
    '/plain/.specify/feature.json': JSON.stringify({ feature_directory: FEATURE }),
    [`/plain/${FEATURE}/tasks.md`]: UNTICKED,
  }, NO_RECORDS)
  await $.session.start({ cwd: '/plain/sub', surface: 'terminal', isInteractive: true })
  for (const arg of ['history on', 'note x', 'memory']) expect((await cmd($, arg)).text, arg).toBe(M8)
  await send($, 'not kept')
  await quiet(seen)
  expect(seen.writes).toEqual([])
})

test('#548 the folder file is written again by the next change when another session removed it', async ($, on) => {
  mock.env(on, { CLAUDE_CONFIG_DIR: '/cfg' })
  const seen = await plainWorld(on)
  await $.session.start({ cwd: '/plain/sub', surface: 'terminal', isInteractive: true })
  await cmd($, 'note one')
  expect(seen.files[PLAIN_SIDE]).toBe('/plain\n')
  delete seen.files[PLAIN_SIDE]
  await cmd($, 'note two')
  expect(seen.writes.map(w => w.path)).toEqual([PLAIN_MEM, PLAIN_SIDE, PLAIN_MEM, PLAIN_SIDE])
  await cmd($, 'note three')
  expect(seen.writes.filter(w => w.path === PLAIN_SIDE)).toHaveLength(2)
})

test("013 FR-013 D4 a file changed by another session between two prompts keeps both sessions' entries", async ($, on) => {
  const seen = await world(on, { [MEM]: memFile() }, NO_RECORDS)
  await start($)
  await send($, 'first')
  await until(seen.clock, async () => seen.writes.length === 1)
  const mine = keptIn(seen)
  seen.files[MEM] = JSON.stringify({ ...mine, next: 4, prompts: [...mine.prompts, { id: 'p3', at: 5, text: 'other session', status: 'done' }] })
  await send($, 'second')
  await until(seen.clock, async () => seen.writes.length === 2)
  const kept = keptIn(seen)
  expect(kept.prompts.map(p => [p.id, p.text, p.status])).toEqual([['p1', 'first', 'open'], ['p3', 'other session', 'done'], ['p4', 'second', 'open']])
  expect(kept.next).toBe(5)
})

// #546: another session's change that lands between this session's read and its write was lost (the later
// write won). With the engine's conditional write the board writes only at the version it read, and on a miss
// reads again and applies its change to what is there. An engine that drops `ifVersion` (2.1.293, the pinned
// floor) writes plainly, as before: there the earlier change is still lost, the limit README names for it.
test("#546 a change another session writes between this session's read and its write keeps both", async ($, on) => {
  const seen = await world(on, { [MEM]: memFile() }, NO_RECORDS)
  await start($)
  let other = false
  seen.race.beforeWrite = path => {
    if (path !== MEM || other) return
    other = true
    const theirs = keptIn(seen)
    seen.files[MEM] = JSON.stringify({ ...theirs, next: theirs.next + 1, prompts: [...theirs.prompts, { id: `p${theirs.next}`, at: 5, text: 'other session', status: 'done' }] })
    seen.versions[MEM] = (seen.versions[MEM] ?? 1) + 1
  }
  await send($, 'mine')
  await until(seen.clock, async () => seen.writes.some(w => w.path === MEM))
  const texts = keptIn(seen).prompts.map(p => p.text)
  if (!passesIfVersion($)) {
    expect(texts).toEqual(['mine'])
  } else {
    expect(texts).toEqual(['other session', 'mine'])
    expect(seen.conditional.filter(c => c.path === MEM).map(c => c.isSet)).toEqual([false, true])
  }
})

test('#546 a memory another session changes before every write gives up after five tries, with a toast', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile() }, NO_RECORDS)
  await start($)
  seen.race.beforeWrite = path => { if (path === MEM) seen.versions[MEM] = (seen.versions[MEM] ?? 1) + 1 }
  await send($, 'mine')
  await until(seen.clock, async () => seen.writer.attempts >= 5 || seen.writes.some(w => w.path === MEM))
  if (!passesIfVersion($)) {
    expect(seen.writes.filter(w => w.path === MEM)).toHaveLength(1)
  } else {
    await until(seen.clock, async () => seen.toasts.some(t => t.startsWith('board could not keep the memory')))
    expect(seen.conditional.filter(c => c.path === MEM).map(c => c.isSet)).toEqual([false, false, false, false, false])
    expect(seen.writes.filter(w => w.path === MEM)).toEqual([])
    expect(seen.toasts.filter(t => t.startsWith('board could not keep the memory'))).toEqual(['board could not keep the memory: another session held or changed it 5 times in a row'])
  }
})

test('#546 M-7 a prompt that drops the oldest one toasts memory full once, though another session wrote in between', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile({ prompts: some(200), next: 201 }) }, NO_RECORDS)
  await start($)
  let other = false
  seen.race.beforeWrite = path => { if (path === MEM && !other) { other = true; seen.versions[MEM] = (seen.versions[MEM] ?? 1) + 1 } }
  await send($, 'the 201st')
  await until(seen.clock, async () => seen.writes.some(w => w.path === MEM) && seen.toasts.some(t => t.startsWith('memory full')))
  expect(seen.toasts.filter(t => t.startsWith('memory full'))).toEqual(['memory full: dropped open p1 "prompt 1"'])
  expect(seen.conditional.filter(c => c.path === MEM).map(c => c.isSet)).toEqual(passesIfVersion($) ? [false, true] : [])
})

test('#546 a write kept waiting by another session (ELOCKED) is tried again, 5 tries in all, then toasted', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile() }, NO_RECORDS)
  await start($)
  seen.writer.deny = `fs.write ${MEM} failed: ELOCKED`
  await send($, 'mine')
  await until(seen.clock, async () => seen.toasts.some(t => t.startsWith('board could not keep the memory')))
  expect(seen.writer.attempts).toBe(5)
  expect(seen.toasts.filter(t => t.startsWith('board could not keep the memory'))).toEqual(['board could not keep the memory: another session held or changed it 5 times in a row'])
})

test('013 FR-012 US1-5 M-7 at 200 open prompts one more drops the oldest open one and a toast names it', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile({ prompts: some(200), next: 201 }) }, NO_RECORDS)
  await start($)
  await send($, 'the 201st')
  // The toast comes once the change is done (#546).
  await until(seen.clock, async () => seen.writes.length > 0 && seen.toasts.some(t => t.startsWith('memory full')))
  const kept = keptIn(seen)
  expect(kept.prompts).toHaveLength(200)
  expect(kept.prompts[0]?.id).toBe('p2')
  expect(kept.prompts.at(-1)?.text).toBe('the 201st')
  expect(seen.toasts.filter(t => t.startsWith('memory full'))).toEqual(['memory full: dropped open p1 "prompt 1"'])
})

test('013 FR-012 US1-5 at 200 prompts one more drops the oldest done one, with no toast', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile({ prompts: some(200, i => (i === 6 ? 'done' : 'open')), next: 201 }) }, NO_RECORDS)
  await start($)
  await send($, 'the 201st')
  await until(seen.clock, async () => seen.writes.length > 0)
  const kept = keptIn(seen)
  expect(kept.prompts).toHaveLength(200)
  expect(kept.prompts.some(p => p.id === 'p7')).toBe(false)
  expect(kept.prompts[0]?.id).toBe('p1')
  expect(seen.toasts.filter(t => t.startsWith('memory full'))).toEqual([])
})

test('013 FR-014 M-3 a refused write is toasted once until a write succeeds, and every prompt goes through', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile() }, NO_RECORDS)
  await start($)
  const failed = () => seen.toasts.filter(t => t.startsWith('board could not keep the memory: '))
  seen.writer.deny = 'EROFS read-only'
  expect((await send($, 'one')).text).toBe('one')
  await until(seen.clock, async () => seen.writer.attempts >= 1)
  expect((await send($, 'two')).text).toBe('two')
  await until(seen.clock, async () => seen.writer.attempts >= 2)
  await quiet(seen)
  expect(failed()).toHaveLength(1)
  expect(failed()[0]).toContain('EROFS')
  seen.writer.deny = null
  await send($, 'three')
  await until(seen.clock, async () => seen.writes.length === 1)
  expect(failed()).toHaveLength(1)
  seen.writer.deny = 'EROFS again'
  await send($, 'four')
  await until(seen.clock, async () => failed().length > 1)
  expect(failed()).toHaveLength(2)
  expect(seen.submits.map(e => (e as { text: string }).text)).toEqual(['one', 'two', 'three', 'four'])
})

test('013 FR-014 SC-006 constitution III with 200 prompts kept and the memory file held unanswered, the prompt is back in under 50 ms, unchanged', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile({ prompts: some(200, i => (i === 0 ? 'done' : 'open')), next: 201 }) }, NO_RECORDS)
  await start($)
  let release = () => {}
  const gate = new Promise<void>(r => { release = r })
  seen.hold.read = gate
  seen.hold.write = gate
  const sent = { text: 'hello', wait: false, origin: { kind: 'composer' } }
  try {
    const t0 = Date.now()
    const out = await $.prompt.submit(sent as never) as { text: string }
    expect(Date.now() - t0).toBeLessThan(50)
    expect(out.text).toBe('hello')
    expect(seen.submits.at(-1)).toEqual(sent)
    expect(seen.writes).toEqual([])
  } finally {
    release()
  }
  // The record the prompt did not wait for lands once the file answers.
  await until(seen.clock, async () => seen.writes.length > 0)
  expect(keptIn(seen).prompts.at(-1)?.text).toBe('hello')
})

test('013 constitution II a prompt with no text, a text that is not a string or no origin reaches next and breaks nothing', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile() }, NO_RECORDS)
  await start($)
  const odd: Record<string, unknown>[] = [{ text: undefined }, { text: null }, { text: 42 }, { text: ['x'] }, { text: { a: 1 } }, { text: '' }, { origin: undefined }, { origin: null }, { origin: 'composer' }]
  for (const extra of odd) await send($, 'kept?', extra).catch(() => undefined)
  await send($, 'a real one')
  await until(seen.clock, async () => seen.writes.length > 0)
  await quiet(seen)
  expect(keptIn(seen).prompts.map(p => p.text)).toEqual(['a real one'])
})

test("013 US1-6 FR-001 the board's own command, a meta prompt and a prompt from another source are not kept; the user, the bridge and the SDK are", async ($, on) => {
  const seen = await world(on, { [MEM]: memFile() }, NO_RECORDS)
  await start($)
  await send($, '/speckit-board status', { command: { name: 'speckit-board', args: 'status' } })
  await send($, 'meta', { isMeta: true })
  await send($, 'from a plugin', { origin: { kind: 'plugin', name: 'other' } })
  await send($, 'from a task', { origin: { kind: 'task-notification' } })
  await send($, 'typed')
  await send($, 'from the phone', { origin: { kind: 'bridge' } })
  await send($, 'from the sdk', { origin: { kind: 'sdk' } })
  await until(seen.clock, async () => (keptIn(seen)?.prompts.length ?? 0) >= 3)
  await quiet(seen)
  expect(keptIn(seen).prompts.map(p => p.text).sort()).toEqual(['from the phone', 'from the sdk', 'typed'])
})

// SC-005, FR-014, FR-017: a memory that cannot be used is never written over, never delays a prompt, and
// shows as one notice line in the band (R-4).
const UNUSABLE: [string, string, string, ((seen: Awaited<ReturnType<typeof world>>) => void) | undefined][] = [
  ['M-1 not JSON', '{not json', M1, undefined],
  ['M-1 a field outside the rules', memFile({ prompts: [{ id: 'p1', at: 1, text: 'x', status: 'tried' }] }), M1, undefined],
  ['M-1 a read the system refuses', memFile(), M1, seen => { seen.denied.add(MEM) }],
  ['M-2 version 2', JSON.stringify({ version: 2, history: true, next: 1, prompts: [], notes: [], extra: 'kept as it is' }), M2, undefined],
]
for (const [name, text, notice, setup] of UNUSABLE) {
  test(`013 FR-014 FR-017 SC-005 ${name}: prompts go through, nothing is written, history on says why`, async ($, on) => {
    const seen = await world(on, { [MEM]: text }, NO_RECORDS)
    setup?.(seen)
    await start($)
    expect((await send($, 'still goes through')).text).toBe('still goes through')
    expect(seen.submits.at(-1)).toMatchObject({ text: 'still goes through' })
    expect((await cmd($, 'history on')).text).toBe(notice)
    await quiet(seen)
    expect(seen.writes).toEqual([])
    expect(seen.files[MEM]).toBe(text)
    expect((await STATUS($)).text).toMatch(/^001-x · /)
    // The band's one notice line (R-4) is T011's.
  })
}


// ---- 013-board-standalone-memory: the memory pane, marks, notes and forget (T007, T009) ----
const MEMPANE = { component: 'Pane', requestId: 'speckit-memory' } as const
const mountMem = ($: Engine, props: Record<string, unknown> = {}) =>
  $.ui.mount({ plugin: 'speckit-board', surface: 'terminal', ...MEMPANE, ...pane, props: { ...pane.props, ...props } } as never)
const memTexts = async ($: Engine, props: Record<string, unknown> = {}) => drawnTexts(await mountMem($, props))
const memJoined = async ($: Engine) => (await memTexts($)).map(t => t.text).join('\n')
const rowOf = async ($: Engine, id: string) => (await memTexts($)).find(t => new RegExp(`(^|\\s)${id}(\\s|$)`).test(t.text))?.text
const labelsOf = async ($: Engine) => {
  const ui = await mountMem($)
  const labels = (await ui.findAll({ type: 'Button' })).map(b => b.props.label as string)
  await ui.unmount()
  return labels
}
// Presses the one button of the pane with this label (the tests keep one entry of a kind, so it is unambiguous).
async function pressLabel($: Engine, label: string) {
  const ui = await mountMem($)
  const found = (await ui.findAll({ type: 'Button' })).filter(b => b.props.label === label)
  expect(found.length, `one "${label}" button`).toBe(1)
  await ui.press({ key: found[0]!.key as string })
  await ui.unmount()
}
const memOpened = (seen: { opens: PaneOpenArgs[] }) => seen.opens.filter(o => o.id === 'speckit-memory')
const FEATURE_13 = 'specs/013-board-standalone-memory'
const tasksOf = (done: number, total: number) =>
  '## Phase 1\n' + Array.from({ length: total }, (_, i) => `- [${i < done ? 'x' : ' '}] T${String(i + 1).padStart(3, '0')} Task ${i + 1}\n`).join('')
const plainWorld = (on: On) => world(on, {
  '/plain/.specify/feature.json': JSON.stringify({ feature_directory: FEATURE }),
  [`/plain/${FEATURE}/spec.md`]: '**Status**: Approved',
  [`/plain/${FEATURE}/plan.md`]: '# Plan',
  [`/plain/${FEATURE}/tasks.md`]: UNTICKED,
}, NO_RECORDS)

test('013 C-1 P-1 P-4 US1-2 SC-001 /speckit-board memory opens the Memory pane with 3 prompts newest first and answers the same as text', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile({ next: 4, prompts: [
    { id: 'p1', at: 1_000_000 - 300_000, text: 'oldest prompt', status: 'open' },
    { id: 'p2', at: 1_000_000 - 125_000, text: 'middle prompt', status: 'done' },
    { id: 'p3', at: 1_000_000 - 5_000, text: 'newest prompt', status: 'dropped' },
  ] }) }, NO_RECORDS)
  await start($)
  const out = await cmd($, 'memory')
  expect(memOpened(seen).at(-1)).toMatchObject({ id: 'speckit-memory', title: 'Memory' })
  const texts = await memTexts($)
  const all = texts.map(t => t.text).join('\n')
  expect(texts[0]).toMatchObject({ text: 'MEMORY', props: { bold: true } })
  expect(all).toContain('Prompts')
  expect(all.indexOf('newest prompt')).toBeLessThan(all.indexOf('middle prompt'))
  expect(all.indexOf('middle prompt')).toBeLessThan(all.indexOf('oldest prompt'))
  expect(await rowOf($, 'p3')).toMatch(/^\s*– p3\s+5s ago\s+newest prompt\s*$/)
  expect(await rowOf($, 'p2')).toMatch(/^\s*✓ p2\s+2m 5s ago\s+middle prompt\s*$/)
  expect(await rowOf($, 'p1')).toMatch(/^\s*○ p1\s+5m 0s ago\s+oldest prompt\s*$/)
  // The text answer holds the pane's lines, one a line, with no buttons.
  const lines = out.text.split('\n')
  expect(lines.findIndex(l => /p3.*newest prompt/.test(l))).toBeGreaterThan(-1)
  expect(lines.findIndex(l => /p3.*newest prompt/.test(l))).toBeLessThan(lines.findIndex(l => /p1.*oldest prompt/.test(l)))
  expect(out.text).toContain('Prompts')
  expect(out.text).not.toMatch(/\[ ?(done|drop|reopen|close) ?\]/)
  expect(out.text).toContain('tips: Claude Code passes its tips to no plugin, so the board keeps none.')
})

test('013 P-5 P-6 M-5 FR-005 the pane says the board keeps no tips and ends with close; no file written holds a tip', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile() }, NO_RECORDS)
  await start($)
  await cmd($, 'memory')
  expect(memOpened(seen).length).toBeGreaterThan(0)
  const texts = (await memTexts($)).map(t => t.text)
  expect(texts).toContain('tips: Claude Code passes its tips to no plugin, so the board keeps none.')
  expect((await labelsOf($)).at(-1)).toBe('close')
  await send($, 'a prompt')
  await quiet(seen)
  expect(seen.writes.every(w => !/tip/i.test(w.text))).toBe(true)
})

test('013 P-4 M-4 FR-002 US1-4 with the history off the title is followed by the history-is-off line; with it on and none kept, no prompt kept yet', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile({ history: false, next: 2, prompts: [{ id: 'p1', at: 1, text: 'kept before', status: 'open' }] }) }, NO_RECORDS)
  await start($)
  await cmd($, 'memory')
  const off = (await memTexts($)).map(t => t.text)
  const m4 = 'history is off: /speckit-board history on keeps the first line of each prompt here.'
  expect(off.indexOf('Prompts') + 1).toBe(off.indexOf(m4))
  expect(off.some(t => t.includes('kept before'))).toBe(true)
  seen.files[MEM] = memFile({ history: true })
  await cmd($, 'memory')
  const on2 = (await memTexts($)).map(t => t.text)
  expect(on2).toContain('no prompt kept yet')
  expect(on2).not.toContain(m4)
})

test("013 FR-003 P-4 a prompt shows its feature's tasks now: ticking 2 tasks shows 6/10 after one poll; no feature or no tasks.md shows none", async ($, on) => {
  const seen = await world(on, {
    [MEM]: memFile({ next: 4, prompts: [
      { id: 'p1', at: 1, text: 'with progress', status: 'open', feature: FEATURE_13 },
      { id: 'p2', at: 2, text: 'no feature at all', status: 'open' },
      { id: 'p3', at: 3, text: 'folder lost its tasks', status: 'open', feature: 'specs/099-gone' },
    ] }),
    [`${ROOT}/${FEATURE_13}/tasks.md`]: tasksOf(4, 10),
  }, NO_RECORDS)
  await start($)
  await cmd($, 'memory')
  const has = async (re: RegExp) => re.test((await rowOf($, 'p1')) ?? '')
  await poll(seen.clock, POLL, () => has(/013-board-standalone-memory 4\/10/))
  expect(await rowOf($, 'p1')).toMatch(/with progress\s+013-board-standalone-memory 4\/10\s*$/)
  seen.files[`${ROOT}/${FEATURE_13}/tasks.md`] = tasksOf(6, 10)
  await poll(seen.clock, POLL, () => has(/6\/10/))
  expect(await rowOf($, 'p1')).toMatch(/013-board-standalone-memory 6\/10\s*$/)
  expect(await rowOf($, 'p2')).toMatch(/no feature at all\s*$/)
  expect(await rowOf($, 'p3')).toMatch(/folder lost its tasks\s*$/)
  expect(seen.writes).toEqual([])
})

test('013 C-4 FR-004 US2-1 US2-2 mark answers per C-4 and keeps the status in the file across a new session', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile({ next: 3, prompts: [{ id: 'p1', at: 1, text: 'one', status: 'open' }], notes: [{ id: 'n2', at: 2, text: 'a note', status: 'open' }] }) }, NO_RECORDS)
  await start($)
  expect((await cmd($, 'mark p1 done')).text).toBe('p1 done.')
  expect(keptIn(seen).prompts[0]?.status).toBe('done')
  expect((await cmd($, 'mark p1 dropped')).text).toBe('p1 dropped.')
  expect((await cmd($, 'mark n2 done')).text).toBe('n2 done.')
  expect(keptIn(seen).notes).toMatchObject([{ id: 'n2', status: 'done' }])
  expect((await cmd($, 'mark p9 done')).text).toBe('no entry p9.')
  const before = seen.files[MEM]
  expect((await cmd($, 'mark p1 finished')).text).toBe('a prompt takes open, done or dropped; a note takes open or done.')
  expect((await cmd($, 'mark n2 dropped')).text).toBe('a prompt takes open, done or dropped; a note takes open or done.')
  expect(seen.files[MEM]).toBe(before)
  await start($)
  await cmd($, 'memory')
  expect(await rowOf($, 'p1')).toMatch(/^\s*– p1/)
  expect(await rowOf($, 'n2')).toMatch(/^\s*✓ n2/)
})

test('013 P-4 US2-1 US2-2 US2-3 the pane buttons done, drop and reopen make the change mark would', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile({ next: 2, prompts: [{ id: 'p1', at: 1, text: 'one', status: 'open' }] }) }, NO_RECORDS)
  await start($)
  await cmd($, 'memory')
  expect(await labelsOf($)).toEqual(expect.arrayContaining(['done', 'drop', 'close']))
  expect(await labelsOf($)).not.toContain('reopen')
  await pressLabel($, 'done')
  await until(seen.clock, async () => keptIn(seen).prompts[0]?.status === 'done')
  await until(seen.clock, async () => (await labelsOf($)).includes('reopen'))
  expect(await rowOf($, 'p1')).toMatch(/^\s*✓ p1/)
  expect(await labelsOf($)).not.toContain('done')
  await pressLabel($, 'reopen')
  await until(seen.clock, async () => keptIn(seen).prompts[0]?.status === 'open')
  await until(seen.clock, async () => (await labelsOf($)).includes('drop'))
  await pressLabel($, 'drop')
  await until(seen.clock, async () => keptIn(seen).prompts[0]?.status === 'dropped')
  await until(seen.clock, async () => (await labelsOf($)).includes('reopen'))
  expect(await rowOf($, 'p1')).toMatch(/^\s*– p1/)
})

test('013 US2-4 FR-006 an open prompt stays listed and open across a new session until it is marked, with no write', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile({ next: 2, prompts: [{ id: 'p1', at: 1_000_000 - 7_200_000, text: 'still open', status: 'open' }] }) }, NO_RECORDS)
  await start($)
  await start($)
  await cmd($, 'memory')
  expect(await rowOf($, 'p1')).toMatch(/^\s*○ p1\s+2h 0m ago\s+still open\s*$/)
  expect(seen.writes).toEqual([])
})

test('013 C-1 M-1 P-2 FR-017 SC-005 an unusable memory (not JSON): the pane shows MEMORY, the notice and close only; memory and mark answer the notice and write nothing', async ($, on) => {
  const text = '{not json'
  const seen = await world(on, { [MEM]: text }, NO_RECORDS)
  await start($)
  expect((await cmd($, 'memory')).text).toBe(M1)
  expect((await cmd($, 'mark p1 done')).text).toBe(M1)
  expect((await memTexts($)).map(t => t.text)).toEqual(['MEMORY', M1])
  expect(await labelsOf($)).toEqual(['close'])
  await quiet(seen)
  expect(seen.writes).toEqual([])
  expect(seen.files[MEM]).toBe(text)
})

test('013 C-1 M-2 P-2 FR-017 SC-005 an unusable memory (unknown version): the pane shows MEMORY, the notice and close only; memory and mark answer the notice and write nothing', async ($, on) => {
  const text = JSON.stringify({ version: 2, history: true, next: 1, prompts: [], notes: [] })
  const seen = await world(on, { [MEM]: text }, NO_RECORDS)
  await start($)
  expect((await cmd($, 'memory')).text).toBe(M2)
  expect((await cmd($, 'mark p1 done')).text).toBe(M2)
  expect((await memTexts($)).map(t => t.text)).toEqual(['MEMORY', M2])
  expect(await labelsOf($)).toEqual(['close'])
  await quiet(seen)
  expect(seen.writes).toEqual([])
  expect(seen.files[MEM]).toBe(text)
})

test('013 C-1 C-4 plan D2 in a git repository without .specify/ memory shows the prompt kept, with no progress, and mark changes it', async ($, on) => {
  const seen = await world(on, {}, NO_RECORDS)
  await $.session.start({ cwd: GIT_ONLY, surface: 'terminal', isInteractive: true })
  await cmd($, 'history on')
  await send($, 'kept without a feature')
  await until(seen.clock, async () => seen.writes.length > 1)
  const out = await cmd($, 'memory')
  expect(out.text).toContain('kept without a feature')
  expect(memOpened(seen).at(-1)).toMatchObject({ id: 'speckit-memory', title: 'Memory' })
  expect(await rowOf($, 'p1')).toMatch(/^\s*○ p1\s+\S+ ago\s+kept without a feature\s*$/)
  expect((await cmd($, 'mark p1 done')).text).toBe('p1 done.')
  expect(keptIn(seen, GIT_MEM).prompts[0]?.status).toBe('done')
})

test('#548 M-6 FR-010 outside git with no config folder to find, memory, mark, note, unpin and forget answer M-6 and write nothing', async ($, on) => {
  mock.env(on, {})
  const seen = await plainWorld(on)
  await $.session.start({ cwd: '/plain/sub', surface: 'terminal', isInteractive: true })
  for (const arg of ['memory', 'mark p1 done', 'note remember this', 'unpin n1', 'forget']) {
    expect((await cmd($, arg)).text, arg).toBe(M6)
  }
  await quiet(seen)
  expect(seen.writes).toEqual([])
})

test('013 FR-014 FR-015 the speckit-board pane draws the same rows with and without a memory', async ($, on) => {
  const seen = await world(on, {}, NO_RECORDS)
  await start($)
  const bare = (await paneTexts($)).map(t => t.text)
  expect(bare.length).toBeGreaterThan(0)
  seen.files[MEM] = memFile({ next: 3, prompts: [{ id: 'p1', at: 1, text: 'secret prompt', status: 'open' }], notes: [{ id: 'n2', at: 2, text: 'secret note', status: 'open' }] })
  await start($)
  const kept = (await paneTexts($)).map(t => t.text)
  expect(kept).toEqual(bare)
  expect(kept.join('\n')).not.toContain('secret')
})

test('013 P-4 edge case a narrow terminal: more rows than the body pages by the task list rules, no row wider than the body', async ($, on) => {
  const many = Array.from({ length: 30 }, (_, i) => ({ id: `p${i + 1}`, at: 100 + i, text: `prompt number ${i + 1} ${'long '.repeat(20)}`, status: 'open' }))
  const seen = await world(on, { [MEM]: memFile({ next: 31, prompts: many }) }, NO_RECORDS)
  await start($)
  await cmd($, 'memory')
  const props = { bodyColumns: 30, scroll: { offset: 0, bodyRows: 12 } }
  const ui = await mountMem($, props)
  const texts = await ui.findAll({ type: 'Text' })
  const buttons = await ui.findAll({ type: 'Button' })
  await ui.unmount()
  expect(texts.length + buttons.length).toBeLessThanOrEqual(12)
  expect(texts.find(t => /prompt number 30 /.test(t.text))).toBeDefined()
  expect(texts.find(t => /prompt number 1 /.test(t.text))).toBeUndefined()
  expect(texts.filter(t => /prompt number/.test(t.text)).every(t => t.props.wrap === 'truncate-end')).toBe(true)
  expect(buttons.some(b => /^↓ \d+ more$/.test(b.props.label as string))).toBe(true)
  expect(buttons.some(b => b.props.label === 'close')).toBe(true)
  const wheel = await $.ui.scroll({ component: 'Pane', requestId: 'speckit-memory', offset: 0, by: 5, bodyRows: 12, contentRows: 40, origin: { kind: 'person' } } as never)
  expect(wheel).toEqual({})
  const after = await mountMem($, props)
  expect((await after.findAll({ type: 'Button' })).some(b => /^↑ \d+ more$/.test(b.props.label as string))).toBe(true)
  await after.unmount()
  expect(seen.writes).toEqual([])
})

// ---- T009: notes, unpin, forget ----
test('013 FR-012 D5 M-7 the 51st note among 50 open ones drops the oldest and a toast names it; a done one goes with no toast', async ($, on) => {
  const fifty = (status = (_i: number) => 'open') => Array.from({ length: 50 }, (_, i) => ({ id: `n${i + 1}`, at: 100 + i, text: `note ${i + 1}`, status: status(i) }))
  const seen = await world(on, { [MEM]: memFile({ history: false, notes: fifty(), next: 51 }) }, NO_RECORDS)
  await start($)
  expect((await cmd($, 'note the 51st')).text).toBe('pinned n51.')
  const kept = keptIn(seen).notes as { id: string }[]
  expect([kept.length, kept[0]?.id, kept.at(-1)?.id]).toEqual([50, 'n2', 'n51'])
  expect(seen.toasts.filter(t => t.startsWith('memory full'))).toEqual(['memory full: dropped open n1 "note 1"'])
  seen.files[MEM] = memFile({ history: false, notes: fifty(i => (i === 7 ? 'done' : 'open')), next: 51 })
  expect((await cmd($, 'note another')).text).toBe('pinned n51.')
  expect((keptIn(seen).notes as { id: string }[]).some(n => n.id === 'n8')).toBe(false)
  expect(seen.toasts.filter(t => t.startsWith('memory full'))).toHaveLength(1)
})

test('013 C-5 FR-009 US4-1 SC-001 note pins a note with the next id; no text or over 200 characters it refuses; the pane lists notes newest first', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile({ history: false, next: 4 }) }, NO_RECORDS)
  await start($)
  expect((await cmd($, 'note remember to rerun the load test')).text).toBe('pinned n4.')
  expect(keptIn(seen).notes).toMatchObject([{ id: 'n4', text: 'remember to rerun the load test', status: 'open' }])
  expect(keptIn(seen).next).toBe(5)
  expect((await cmd($, 'note second note')).text).toBe('pinned n5.')
  expect((await cmd($, 'note')).text).toBe('note what? /speckit-board note <text>')
  const before = seen.files[MEM]
  expect((await cmd($, `note ${'x'.repeat(201)}`)).text).toBe('a note is at most 200 characters; this one has 201.')
  expect(seen.files[MEM]).toBe(before)
  expect((await cmd($, `note ${'y'.repeat(200)}`)).text).toBe('pinned n6.')
  await cmd($, 'unpin n6')
  await cmd($, 'memory')
  const texts = (await memTexts($)).map(t => t.text)
  expect(texts).toContain('Notes')
  expect(texts.indexOf('Notes')).toBeLessThan(texts.findIndex(t => t.includes('second note')))
  expect(texts.findIndex(t => t.includes('second note'))).toBeLessThan(texts.findIndex(t => t.includes('rerun the load test')))
  expect(await rowOf($, 'n4')).toMatch(/^\s*○ n4\s+remember to rerun the load test\s*$/)
})

test("013 P-3 with no note the Notes title is left out; a note's buttons are done or reopen, and unpin", async ($, on) => {
  const seen = await world(on, { [MEM]: memFile({ next: 2 }) }, NO_RECORDS)
  await start($)
  await cmd($, 'memory')
  expect((await memTexts($)).map(t => t.text)).not.toContain('Notes')
  await cmd($, 'note pinned one')
  await cmd($, 'memory')
  expect(await labelsOf($)).toEqual(expect.arrayContaining(['done', 'unpin']))
  await pressLabel($, 'done')
  await until(seen.clock, async () => (keptIn(seen).notes as { status: string }[])[0]?.status === 'done')
  await until(seen.clock, async () => (await labelsOf($)).includes('reopen'))
  expect(await rowOf($, 'n2')).toMatch(/^\s*✓ n2/)
  await pressLabel($, 'unpin')
  await until(seen.clock, async () => keptIn(seen).notes.length === 0)
  expect(seen.files[MEM]).not.toContain('pinned one')
})

test('013 C-6 FR-009 US4-2 unpin removes the note and its text from the file; an id not kept says so', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile({ next: 3, notes: [{ id: 'n1', at: 1, text: 'gone soon', status: 'open' }, { id: 'n2', at: 2, text: 'stays', status: 'open' }] }) }, NO_RECORDS)
  await start($)
  expect((await cmd($, 'unpin n1')).text).toBe('unpinned n1.')
  expect(seen.files[MEM]).not.toContain('gone soon')
  expect(keptIn(seen).notes).toMatchObject([{ id: 'n2' }])
  expect((await cmd($, 'unpin n9')).text).toBe('no note n9.')
  expect((await cmd($, 'unpin p1')).text).toBe('no note p1.')
})

test('013 C-7 FR-011 SC-004 forget deletes every prompt and note: the file holds none of their text, and keeps the history setting', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile({ next: 5, prompts: [
    { id: 'p1', at: 1, text: 'alpha prompt text', status: 'open' },
    { id: 'p2', at: 2, text: 'bravo prompt text', status: 'done' },
    { id: 'p3', at: 3, text: 'charlie prompt text', status: 'dropped' },
  ], notes: [{ id: 'n4', at: 4, text: 'delta note text', status: 'open' }] }) }, NO_RECORDS)
  await start($)
  expect((await cmd($, 'forget')).text).toBe('forgot 3 prompts and 1 notes.')
  for (const word of ['alpha', 'bravo', 'charlie', 'delta']) expect(seen.files[MEM]).not.toContain(word)
  expect(keptIn(seen)).toMatchObject({ version: 1, history: true, prompts: [], notes: [] })
  expect((await cmd($, 'forget')).text).toBe('forgot 0 prompts and 0 notes.')
})

test('013 C-8 FR-017 forget on an unreadable memory writes the empty memory over it; on a newer version it leaves the file as it is', async ($, on) => {
  const seen = await world(on, { [MEM]: '{not json' }, NO_RECORDS)
  await start($)
  expect((await cmd($, 'forget')).text).toBe('forgot the unreadable memory.')
  expect(keptIn(seen)).toEqual({ version: 1, history: false, next: 1, prompts: [], notes: [] })
})

test('013 C-8 M-2 forget on a memory of another version answers the notice and leaves the file as it is', async ($, on) => {
  const v2 = JSON.stringify({ version: 2, history: true, next: 1, prompts: [], notes: [] })
  const seen = await world(on, { [MEM]: v2 }, NO_RECORDS)
  await start($)
  expect((await cmd($, 'forget')).text).toBe(M2)
  await quiet(seen)
  expect(seen.files[MEM]).toBe(v2)
  expect(seen.writes).toEqual([])
})

test('013 FR-009 FR-011 M-1 note and unpin on an unusable memory answer the notice and write nothing', async ($, on) => {
  const seen = await world(on, { [MEM]: '{not json' }, NO_RECORDS)
  await start($)
  expect((await cmd($, 'note hello')).text).toBe(M1)
  expect((await cmd($, 'unpin n1')).text).toBe(M1)
  await quiet(seen)
  expect(seen.writes).toEqual([])
})

test('013 plan D2 FR-011 in a git repository without .specify/ note, unpin and forget work, and forget leaves no text in the file', async ($, on) => {
  const seen = await world(on, {}, NO_RECORDS)
  await $.session.start({ cwd: GIT_ONLY, surface: 'terminal', isInteractive: true })
  await cmd($, 'history on')
  await send($, 'a git only prompt')
  await until(seen.clock, async () => seen.writes.length > 1)
  expect((await cmd($, 'note a git only note')).text).toBe('pinned n2.')
  expect((await cmd($, 'unpin n2')).text).toBe('unpinned n2.')
  await cmd($, 'note another git only note')
  expect((await cmd($, 'forget')).text).toBe('forgot 1 prompts and 1 notes.')
  expect(seen.files[GIT_MEM] ?? '').not.toContain('git only')
})

test('013 FR-012 clear does not erase the memory: nothing is written and the pane still lists the entries', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile({ next: 3, prompts: [{ id: 'p1', at: 1, text: 'survives clear', status: 'open' }], notes: [{ id: 'n2', at: 2, text: 'note survives', status: 'open' }] }) })
  await start($)
  const before = seen.files[MEM]
  await clearCmd($)
  await quiet(seen)
  expect(seen.writes).toEqual([])
  expect(seen.files[MEM]).toBe(before)
  await cmd($, 'memory')
  expect(await memJoined($)).toContain('survives clear')
  expect(await memJoined($)).toContain('note survives')
})

test('013 C-9 any other argument answers the list of arguments, and changes nothing', async ($, on) => {
  const seen = await world(on, { [MEM]: memFile() }, NO_RECORDS)
  await start($)
  expect((await cmd($, 'foo')).text).toBe(C9('foo'))
  expect((await cmd($, 'memry')).text).toBe(C9('memry'))
  expect(seen.writes).toEqual([])
  expect(seen.commands.find(c => c.name === 'speckit-board')?.argumentHint).toBe('[status|refresh|band|clear|memory|history|mark|note|unpin|forget]')
})


// ---- 013-board-standalone-memory: the resume line (T011) ----
// R-1 to R-4, FR-007, FR-008, FR-015, US3-1 to US3-3 (plan D1), SC-007. The row is one Text of the band's
// AbovePrompt, above the band's own row; it is there from session start until the first prompt.
const RESUME_TAIL = '/speckit-board memory'
const resumeAt = async ($: Engine, cols: number) =>
  (await drawnTexts(await mountBand($, 'terminal', cols))).map(t => t.text)
const rowIn = (texts: string[]) => texts.filter(t => /^(resume · |memory not read:|no memory here:)/.test(t))
const TWO_OPEN = memFile({ next: 4, prompts: [
  { id: 'p1', at: 10, text: 'older open prompt', status: 'open' },
  { id: 'p2', at: 20, text: 'newest open prompt', status: 'open' },
  { id: 'p3', at: 30, text: 'a newer one already done', status: 'done' },
] })

test('013 R-1 R-2 FR-007 FR-008 US3-1 the resume line counts the open prompts, quotes the newest open one and names the next step, above the band row', async ($, on) => {
  await world(on, { [MEM]: TWO_OPEN }, NO_RECORDS)
  await start($)
  const texts = await resumeAt($, 400)
  expect(rowIn(texts)).toEqual([`resume · 2 open · "newest open prompt" · 001-x next T002 Test greet · ${RESUME_TAIL}`])
  expect(texts.indexOf('◐ build')).toBeGreaterThan(texts.findIndex(t => t.startsWith('resume · ')))
  expect(texts[0]).toMatch(/^resume · /)
})

test('013 R-1 SC-007 the resume line is one row, never wider than the band, at every width', async ($, on) => {
  await world(on, { [MEM]: TWO_OPEN }, NO_RECORDS)
  await start($)
  const full = `resume · 2 open · "newest open prompt" · 001-x next T002 Test greet · ${RESUME_TAIL}`
  for (const cols of [30, 40, 60, 80, 100, 135, 220]) {
    const rows = rowIn(await resumeAt($, cols))
    expect(rows, `one row at ${cols}`).toHaveLength(1)
    expect([...rows[0]!].length, `at ${cols}`).toBeLessThanOrEqual(cols)
    expect(full.startsWith(rows[0]!.replace(/…$/, '')), `a cut of the line at ${cols}`).toBe(true)
    expect(rows[0]).toMatch(/^resume · /)
  }
})

test('013 R-2 US3-3 with the history off the resume line shows only the feature and its next step', async ($, on) => {
  await world(on, { [MEM]: memFile({ history: false, prompts: [{ id: 'p1', at: 10, text: 'kept before', status: 'open' }], next: 2 }) }, NO_RECORDS)
  await start($)
  expect(rowIn(await resumeAt($, 400))).toEqual([`resume · 001-x next T002 Test greet · ${RESUME_TAIL}`])
})

test('013 R-2 with the history on and nothing open the line has the count, no quoted line, and the next step', async ($, on) => {
  await world(on, { [MEM]: memFile({ next: 2, prompts: [{ id: 'p1', at: 10, text: 'finished', status: 'done' }] }) }, NO_RECORDS)
  await start($)
  expect(rowIn(await resumeAt($, 400))).toEqual([`resume · 0 open · 001-x next T002 Test greet · ${RESUME_TAIL}`])
})

test('013 R-3 US3-2 no open prompt and no active feature: no resume line, with the history on or off or no memory file', async ($, on) => {
  const seen = await world(on, { [GIT_MEM]: memFile({ next: 2, prompts: [{ id: 'p1', at: 10, text: 'still open', status: 'open' }] }) }, NO_RECORDS)
  // The control: the same place with one open prompt does draw the row, so the empty answers below are not a row never drawn.
  await $.session.start({ cwd: GIT_ONLY, surface: 'terminal', isInteractive: true })
  expect(rowIn(await resumeAt($, 400))).toHaveLength(1)
  seen.files[GIT_MEM] = memFile({ next: 2, prompts: [{ id: 'p1', at: 10, text: 'finished', status: 'done' }] })
  await $.session.start({ cwd: GIT_ONLY, surface: 'terminal', isInteractive: true })
  expect(rowIn(await resumeAt($, 400))).toEqual([])
  seen.files[GIT_MEM] = memFile({ history: false, next: 2, prompts: [{ id: 'p1', at: 10, text: 'open but unseen', status: 'open' }] })
  await $.session.start({ cwd: GIT_ONLY, surface: 'terminal', isInteractive: true })
  expect(rowIn(await resumeAt($, 400))).toEqual([])
  delete seen.files[GIT_MEM]
  await $.session.start({ cwd: GIT_ONLY, surface: 'terminal', isInteractive: true })
  expect(rowIn(await resumeAt($, 400))).toEqual([])
})

test('013 R-1 R-2 with no board (a git repository with no .specify/) the row is the only one and says no feature', async ($, on) => {
  await world(on, { [GIT_MEM]: memFile({ next: 2, prompts: [{ id: 'p1', at: 10, text: 'kept without a feature', status: 'open' }] }) }, NO_RECORDS)
  await $.session.start({ cwd: GIT_ONLY, surface: 'terminal', isInteractive: true })
  const texts = await resumeAt($, 400)
  expect(texts).toEqual([`resume · 1 open · "kept without a feature" · no feature · ${RESUME_TAIL}`])
})

test('013 R-1 R-2 with no board, narrow: still one row of at most the band width', async ($, on) => {
  await world(on, { [GIT_MEM]: memFile({ next: 2, prompts: [{ id: 'p1', at: 10, text: 'kept without a feature', status: 'open' }] }) }, NO_RECORDS)
  await $.session.start({ cwd: GIT_ONLY, surface: 'terminal', isInteractive: true })
  const texts = await resumeAt($, 50)
  expect(texts).toHaveLength(1)
  expect([...texts[0]!].length).toBeLessThanOrEqual(50)
  expect(texts[0]).toMatch(/^resume · 1 open/)
})

test('013 R-2 a Spec Kit folder with no active feature says no feature, as the only row', async ($, on) => {
  const seen = await world(on, { [MEM]: TWO_OPEN }, NO_RECORDS)
  delete seen.files[`${ROOT}/.specify/feature.json`]
  await start($)
  const texts = await resumeAt($, 400)
  expect(rowIn(texts)).toEqual([`resume · 2 open · "newest open prompt" · no feature · ${RESUME_TAIL}`])
  expect(texts).not.toContain('◐ build')
})

test('013 R-3 no resume line while a survey holds the band, while the band is hidden or after clear', async ($, on) => {
  await world(on, { [MEM]: TWO_OPEN }, NO_RECORDS)
  await start($)
  const survey = await $.ui.mount({ plugin: 'speckit-board', surface: 'terminal', ...BAND, viewport: { columns: 140, rows: 40 }, props: { hasSurvey: true, bodyColumns: 400 } } as never)
  const held = (await survey.findAll({ type: 'Text' })).map(t => t.text)
  await survey.unmount()
  expect(rowIn(held)).toEqual([])
  expect(rowIn(await resumeAt($, 400))).toHaveLength(1)
  await cmd($, 'band')
  expect(rowIn(await resumeAt($, 400))).toEqual([])
  await cmd($, 'band')
  expect(rowIn(await resumeAt($, 400))).toHaveLength(1)
  await clearCmd($)
  expect(rowIn(await resumeAt($, 400))).toEqual([])
})

test('013 FR-015 US3-1 the first prompt of the session removes the resume line and the band draws what it draws without the feature', async ($, on) => {
  await world(on, { [MEM]: TWO_OPEN }, NO_RECORDS)
  await start($)
  const before = await resumeAt($, 400)
  expect(rowIn(before)).toHaveLength(1)
  await send($, 'the first prompt')
  const after = await resumeAt($, 400)
  expect(rowIn(after)).toEqual([])
  expect(after).toEqual(before.slice(1))
  await send($, 'and a second')
  expect(await resumeAt($, 400)).toEqual(after)
})

for (const [name, extra] of [
  ['a slash command', { command: { name: 'speckit-board', args: 'status' } }],
  ['a meta prompt', { isMeta: true }],
  ['a prompt from another source', { origin: { kind: 'plugin', name: 'other' } }],
] as const) {
  test(`013 R-1 any prompt.submit ends the resume line, even ${name}, which is not kept`, async ($, on) => {
    await world(on, { [MEM]: TWO_OPEN }, NO_RECORDS)
    await start($)
    expect(rowIn(await resumeAt($, 400))).toHaveLength(1)
    await send($, 'x', extra)
    expect(rowIn(await resumeAt($, 400))).toEqual([])
  })
}

test('013 FR-015 with the history off the first prompt also removes the line, and a new session brings it back', async ($, on) => {
  await world(on, { [MEM]: memFile({ history: false }) }, NO_RECORDS)
  await start($)
  expect(rowIn(await resumeAt($, 400))).toEqual([`resume · 001-x next T002 Test greet · ${RESUME_TAIL}`])
  await send($, 'anything')
  expect(rowIn(await resumeAt($, 400))).toEqual([])
  await start($)
  expect(rowIn(await resumeAt($, 400))).toHaveLength(1)
})

// R-4, taken out of T004's unusable-memory tests in commit 0610b7e: with M-1 or M-2 the row is that notice line.
for (const [name, text, notice] of [
  ['M-1 not JSON', '{not json', M1],
  ['M-2 version 2', JSON.stringify({ version: 2, history: true, next: 1, prompts: [], notes: [] }), M2],
] as const) {
  test(`013 R-4 FR-015 SC-007 ${name}: the resume row is the notice line, cut at the band width, until the first prompt`, async ($, on) => {
    await world(on, { [MEM]: text }, NO_RECORDS)
    await start($)
    const wide = await resumeAt($, 400)
    expect(rowIn(wide)).toEqual([notice])
    expect(wide.some(t => t.startsWith('resume · '))).toBe(false)
    expect(wide.indexOf('◐ build')).toBeGreaterThan(wide.indexOf(notice))
    for (const cols of [40, 80]) {
      const rows = rowIn(await resumeAt($, cols))
      expect(rows, `one row at ${cols}`).toHaveLength(1)
      expect([...rows[0]!].length, `at ${cols}`).toBeLessThanOrEqual(cols)
      expect(notice.startsWith(rows[0]!.replace(/…$/, '')), `a cut of the notice at ${cols}`).toBe(true)
    }
    await send($, 'first prompt')
    expect(rowIn(await resumeAt($, 400))).toEqual([])
  })
}
