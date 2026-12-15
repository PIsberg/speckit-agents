import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { SpeckitAgent, SpeckitBoard, SpeckitMemory, SpeckitMemoryView, SpeckitPhase, SpeckitPhaseState, SpeckitStats, SpeckitTask } from '../types'
import {
  COLOR, ENDED_UNREPORTED, GLYPH, MAX_RED, MISSING, TONE_COLOR, TONE_GLYPH, wordColor, bandLayout, bar, boardText, current,
  NO_STATS, addUsage, agentStats, costBar, COST_REFERENCE, dollars, readUsage, statsView,
  derivePhases, featureDir, fingerprint, fingerprintFiles, nextStep, nextTask, outcomeOf, parseTasks, redCount,
  ancestors, clearFailedText, clearText, noticeText, parseBreakdown, roleColor, since, spinnerAt, statusLine, storySections, taskSections, taskWindow, teamRole, toneOf,
} from './model'
import type { TaskSection } from './model'
import { NotKept, TIPS_LINE, addPrompt, configDirOf, forgetAll, forgetGoneFolders, isRecorded, keepAtVersion, memoryFileFor, memoryNoticeText, memoryRows, memoryText, parseMemory, pinNote, removeNote, resumeLine, setHistory, setStatus, statVersion } from './memory'
import type { Change } from './memory'

const PANE = 'speckit-board'
const POLL_MS = 4000
const CLEARED_PANE = 'cleared; refresh or the next team agent brings it back'
// The pane's team rows: running agents, then the latest to finish. The state keeps 12.
const TEAM_ROWS = 6

const board = atom({ plugin: 'speckit-board', key: 'board' } as const, null)
const notice = atom({ plugin: 'speckit-board', key: 'notice' } as const, '')
const agents = atom({ plugin: 'speckit-board', key: 'agents' } as const, [])
const isBandHidden = atom({ plugin: 'speckit-board', key: 'isBandHidden' } as const, false)
const isCleared = atom({ plugin: 'speckit-board', key: 'isCleared' } as const, false)
// Features a team agent started on in this session (D1-A); clear does not touch it.
const teamFeatures = atom({ plugin: 'speckit-board', key: 'teamFeatures' } as const, [])
const isAllTasksShown = atom({ plugin: 'speckit-board', key: 'isAllTasksShown' } as const, false)
// #346: the first task-list row the person paged or scrolled to; null follows the next task.
const taskOffset = atom({ plugin: 'speckit-board', key: 'taskOffset' } as const, null)
// The session's context, tokens and cost (010); session state, never stored.
const stats = atom({ plugin: 'speckit-board', key: 'stats' } as const, NO_STATS)
// 013: the board's memory between runs, as the file was last read; session state, the file is the store.
const NO_MEMORY: SpeckitMemoryView = { memory: null, notice: '', progress: {} }
const memory = atom({ plugin: 'speckit-board', key: 'memory' } as const, NO_MEMORY)
// The first row of the memory pane's list the person scrolled to; null shows the newest.
const isResumeShown = atom({ plugin: 'speckit-board', key: 'isResumeShown' } as const, false)
const memoryOffset = atom({ plugin: 'speckit-board', key: 'memoryOffset' } as const, null)
const MEMORY_PANE = 'speckit-memory'

// `stateDir` is the team hook's record folder, which only a git repository has.
type Repo = { root: string; stateDir?: string }

// Found again on every load: a reload starts module variables over.
let repo: Repo | null = null
let ticker: { cancel: () => void } | null = null
// The memory file: in the git common dir, so in a git repository with or without .specify/; outside git, a file
// per folder under the Claude Code config folder (#548), with a file beside it naming the folder for the
// cleanup, written after any change that finds it missing. None when no config folder can be found, or when
// the folder is inside a git repository whose git did not answer (`memoryMissing` says which).
let memoryFile: string | null = null
let memorySidecar: { path: string; folder: string } | null = null
let memoryMissing: 'no-place' | 'git-silent' = 'no-place'
const handbacks = new Map<string, string>()

// `undefined` missing, `null` exists but the read failed.
async function readText($: EngineInterface, path: string): Promise<string | null | undefined> {
  try { return await $.fs.read(path) } catch {
    return (await $.fs.exists(path).catch(() => false)) ? null : undefined
  }
}

async function readJson($: EngineInterface, path: string): Promise<unknown> {
  const text = await readText($, path)
  if (text === undefined || text === null) return text
  try { return JSON.parse(text) } catch { return null }
}

const gitOut = ($: EngineInterface, cwd: string, args: string[]) => $.process.run(['git', ...args], { cwd, timeoutMs: 5000 })
  .then(r => (r.exitCode === 0 ? r.stdout.trim() : ''))
  .catch(() => '')

// #548: the Claude Code config folder, from the variables Claude Code itself reads; null when none is set.
async function configDir($: EngineInterface): Promise<string | null> {
  const [claudeConfigDir, home, userProfile] = await Promise.all([
    $.env.get("CLAUDE_CONFIG_DIR").catch(() => undefined),
    $.env.get("HOME").catch(() => undefined),
    $.env.get("USERPROFILE").catch(() => undefined),
  ])
  return configDirOf({ claudeConfigDir, home, userProfile })
}

// #548: a .git (folder or file) here or above. A git repository whose git did not answer keeps no memory
// rather than a second one under the config folder.
async function isInsideGit($: EngineInterface, cwd: string): Promise<boolean> {
  for (const dir of ancestors(cwd)) {
    if (await $.fs.exists(`${dir}/.git`).catch(() => false)) return true
  }
  return false
}

// #548: forgets the memories of gone folders, starting at a place that moves with the clock. `$.fs.remove`
// exists from Claude Code 2.1.333; before it every removal fails and nothing is removed. Not in the types CI
// checks against, hence the cast.
function forgetGone($: EngineInterface, config: string, from: number): Promise<unknown> {
  return forgetGoneFolders(config, {
    list: dir => $.fs.list(dir),
    read: path => $.fs.read(path),
    exists: path => $.fs.exists(path),
    remove: path => ($.fs as unknown as { remove: (path: string) => Promise<void> }).remove(path),
  }, from).catch(() => undefined)
}

async function findRepo($: EngineInterface, cwd: string): Promise<Repo | null> {
  const git = (...args: string[]) => gitOut($, cwd, args)
  const root = await git('rev-parse', '--show-toplevel')
  if (!root) {
    // Not a git repository (or no git): the nearest folder above with a .specify/.
    for (const dir of ancestors(cwd)) {
      if (await $.fs.exists(`${dir}/.specify`).catch(() => false)) return { root: dir }
    }
    return null
  }
  if (!(await $.fs.exists(`${root}/.specify`).catch(() => false))) return null
  const common = await git('rev-parse', '--path-format=absolute', '--git-common-dir')
  return common ? { root, stateDir: `${common}/speckit-team` } : { root }
}

// The active feature's folder (repo-relative), or why there is none.
async function featureOf($: EngineInterface, root: string): Promise<{ feature: string; notice?: 'no-feature' | 'feature-unreadable' }> {
  const meta = await readJson($, `${root}/.specify/feature.json`)
  if (meta === null) return { feature: '', notice: 'feature-unreadable' }
  const feature = featureDir(meta && typeof meta === 'object' ? (meta as { feature_directory?: unknown }).feature_directory : undefined, root)
  return feature ? { feature } : { feature: '', notice: 'no-feature' }
}

const activeFeature = async ($: EngineInterface, root: string): Promise<string> => (await featureOf($, root)).feature

// The plugin store is the user's, shared by every repo. Kept under the feature's path alone, a word
// given in one repo showed in every other with a feature of that name, and with no time a later audit
// could not void it. So it is kept as the hook keeps its own: per repo, with when it was given.
const gateKey = (at: Repo, feature: string) => `gate:${JSON.stringify([at.stateDir ?? at.root, feature])}`
// A session can switch repository, and two repositories can hold a feature of the same name: the
// features a team agent started on are kept per repository too (#97).
const teamKey = (at: Repo, feature: string) => JSON.stringify([at.stateDir ?? at.root, feature])

// Notes that a team agent started on the feature, so it gets the team view (D1-A). A refused write is
// toasted, and the event goes on (constitution II).
async function noteTeamFeature($: EngineInterface, at: Repo, feature: string) {
  const key = teamKey(at, feature)
  try {
    await update($, teamFeatures, list => (list.includes(key) ? list : [...list, key]))
  } catch (err) {
    $.ui.toast(`board could not note the team's feature: ${err instanceof Error ? err.message : String(err)}`)
  }
}

// The gatekeeper's word from the hook's `ends` record or the store, with its time when it has one.
function gateWord(record: unknown): { word: string; at: string | undefined } | undefined {
  if (!record || typeof record !== 'object') return undefined
  const { word, at } = record as { word?: unknown; at?: unknown }
  return word === 'APPROVED' || word === 'REJECTED' ? { word, at: typeof at === 'string' ? at : undefined } : undefined
}

// `isTeamStart`: a team agent is starting, so the feature this snapshot reads gets the team view. It is
// noted here, from this read of feature.json, so the start event reads that file once (#95).
async function snapshot($: EngineInterface, at: Repo, isTeamStart = false): Promise<{ board: SpeckitBoard | null; notice: string }> {
  const found = await featureOf($, at.root)
  const feature = found.feature
  if (!feature) return { board: null, notice: noticeText(found.notice ?? 'no-feature') }
  if (isTeamStart) await noteTeamFeature($, at, feature)
  const name = feature.split('/').pop() ?? feature

  const paths = fingerprintFiles(feature)
  const texts = await Promise.all(paths.map(path => readText($, `${at.root}/${path}`)))
  const fp = await fingerprint(paths.map((path, n) => ({ path, text: texts[n] ?? MISSING })))
  const [, spec, plan, tasksMd] = texts
  // Only a folder with no spec.md is asked about: the other files are in it if they exist.
  if (spec === undefined && !(await $.fs.exists(`${at.root}/${feature}`).catch(() => false))) {
    return { board: null, notice: noticeText('no-folder', feature) }
  }
  const tasks = tasksMd === undefined || tasksMd === null ? tasksMd : parseTasks(tasksMd)

  const state = at.stateDir
  const record = (dir: string) => (state ? readJson($, `${state}/${dir}/${name}.json`) : Promise.resolve(undefined))
  const verdict = await record('verdicts') as Parameters<typeof derivePhases>[0]['verdict']
  const retries = await record('retries') as Parameters<typeof redCount>[0]
  const red = redCount(retries, fp)
  const isRetryUnreadable = retries === null
  // The word the hook's `ends` check recorded, so verify updates whether or not this mod saw the
  // gatekeeper stop; the store holds what it saw, for a hook from before that record existed.
  const gate = state
    ? gateWord(await record('ends')) ?? gateWord(await $.store.get(gateKey(at, feature)).catch(() => undefined))
    : undefined
  const running = (await read($, agents)).filter(a => a.isRunning).map(a => a.type)
  // The team view if the team recorded anything for the feature (a file that exists counts, readable
  // or not), the store has its word, or a team agent started on it in this session.
  const hasRecord = state !== undefined && (await Promise.all(['verdicts', 'retries', 'ends'].map(dir =>
    $.fs.exists(`${state}/${dir}/${name}.json`).catch(() => false)))).some(Boolean)
  const isStandalone = !(hasRecord || gate || (await read($, teamFeatures)).includes(teamKey(at, feature)))
  const breakdown = parseBreakdown(spec, name)

  return {
    notice: '',
    board: {
      feature: name,
      phases: derivePhases({
        spec, plan, tasks, verdict, fingerprint: fp, red, isRetryUnreadable,
        gate: gate?.word, gateAt: gate?.at, running, isStandalone,
      }),
      tasks: tasks ?? [],
      red,
      maxRed: MAX_RED,
      isRetryUnreadable,
      fingerprint: fp,
      ...(isStandalone ? { isStandalone } : {}),
      // 014: the Jira module's breakdown; absent for any other feature, so the board is as before (FR-025).
      ...(breakdown ? { breakdown } : {}),
    },
  }
}

function announce($: EngineInterface, before: SpeckitBoard | null, after: SpeckitBoard) {
  if (!before) return
  // The board follows .specify/feature.json, which a new feature's spec rewrites.
  if (before.feature !== after.feature) {
    $.ui.toast(`${after.feature} is the active feature now`)
    return
  }
  const was = (id: SpeckitPhase['id']) => before.phases.find(p => p.id === id)
  for (const p of after.phases) {
    const old = was(p.id)
    if (!old || old.state === p.state) continue
    if (p.id === 'audit' && p.state === 'done') $.ui.toast('Audit PASS: the implementation gate is open')
    if (p.id === 'audit' && p.state === 'failed') $.ui.toast(`Audit ${p.note}: route CRITICAL/HIGH findings to their owners`)
    if (p.id === 'audit' && p.state === 'stale') $.ui.toast(`Spec, plan or tasks ${p.note.replace(/^edited/, 'changed')}: re-audit before building`)
    if (p.id === 'build' && p.state === 'failed') {
      $.ui.toast(after.isRetryUnreadable
        ? 'The retry record is unreadable: the gate blocks implementer until it is deleted'
        : `RED ${after.red} of ${after.maxRed}: retry limit reached`)
    }
    if (p.id === 'build' && p.state === 'done') $.ui.toast(`All ${after.tasks.length} tasks done`)
    if (p.id === 'verify' && p.state === 'done') $.ui.toast('spec-gatekeeper APPROVED: ready for the PR')
  }
}

// The poll, turn ends and agent events each refresh. A refresh in one event does not see the board
// another event's refresh stored, so each compared the files with the same old board and announced
// the same change. It compares with the board this module last wrote instead; with the stored one
// only after a reload, which starts module variables over.
let shown: SpeckitBoard | null | undefined

async function refresh($: EngineInterface, isTeamStart = false) {
  if (!repo) return
  const { board: next, notice: why } = await snapshot($, repo, isTeamStart)
  const before = shown === undefined ? await read($, board) : shown
  if (why !== (await read($, notice))) await update($, notice, () => why)
  if (JSON.stringify(before) === JSON.stringify(next)) return
  shown = next
  await update($, board, () => next)
  if (next) announce($, before, next)
  $.ui.status(statusLine(next))
}

// What the Agent call said the agent's task was. SubagentStart does not carry it; the engine's list does.
async function descriptionOf($: EngineInterface, id: string): Promise<string> {
  const listed = await $.agent.list().catch(() => [])
  return listed.find(a => a.id === id)?.description ?? ''
}

// An agent that is stopped or fails ends with no SubagentStop to say so, and would show running for
// the rest of the session. The engine's own list settles it. A completed one is left to its
// SubagentStop, which the team's stop checks may still block. The list also gives a running agent the
// description it lacked when it started.
async function settleEnded($: EngineInterface) {
  const team = await read($, agents)
  if (!team.some(a => a.isRunning)) return
  const listed = new Map((await $.agent.list().catch(() => [])).map(a => [a.id, a]))
  const now = await $.clock.now()
  const settle = (a: SpeckitAgent): SpeckitAgent => {
    const info = a.isRunning ? listed.get(a.id) : undefined
    if (!info) return a
    const description = a.description || info.description
    if (ENDED_UNREPORTED.includes(info.status)) {
      return { ...a, description, isRunning: false, outcome: a.outcome || info.status, endedAt: now }
    }
    return description === a.description ? a : { ...a, description }
  }
  if (team.every(a => settle(a) === a)) return
  await update($, agents, list => list.map(settle))
  await keepTicking($)
}

// The memory file as it is now, into the memory atom; M-1 or M-2 as a notice with no memory.
async function readMemory($: EngineInterface): Promise<{ memory: SpeckitMemory } | { notice: string; isUnreadable: boolean }> {
  const file = memoryFile
  if (!file) return { notice: memoryNoticeText(memoryMissing, ''), isUnreadable: false }
  const text = await readText($, file)
  const parsed = text === null ? { notice: { kind: 'unreadable' } as const } : parseMemory(text)
  const result = 'memory' in parsed
    ? parsed
    : { notice: memoryNoticeText(parsed.notice, file), isUnreadable: parsed.notice.kind === 'unreadable' }
  const before = await read($, memory)
  const view: SpeckitMemoryView = {
    file, ...('memory' in result ? { memory: result.memory, notice: '' } : { memory: null, notice: result.notice }),
    progress: before.progress,
  }
  if (JSON.stringify(view) !== JSON.stringify(before)) await update($, memory, () => view)
  return result
}

// #546: the memory file's io for keepAtVersion. A write kept waiting by another session's (ELOCKED) is a miss.
// The types of the pinned 2.1.293, which CI type-checks against, have neither `FsStat.version` nor a write's
// `ifVersion`; that engine answers the first as absent and drops the second, its write answering undefined. The
// host wants every call spelled $.noun.event(...), so the results are cast rather than the calls.
function memoryIo($: EngineInterface, file: string) {
  return {
    version: () => statVersion(async () => (await $.fs.stat(file)) as { version?: number; isLink?: boolean }),
    write: async (text: string, ifVersion: number | undefined): Promise<boolean> => {
      try {
        if (ifVersion === undefined) { await $.fs.write(file, text); return true }
        // @ts-ignore: no third argument in the pinned 2.1.293's types (see above); the current ones have it.
        const answer = (await $.fs.write(file, text, { ifVersion })) as unknown as { isSet: boolean } | undefined
        return answer?.isSet ?? true
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        if (ifVersion !== undefined && /ELOCKED$/.test(message)) return false
        throw new NotKept(message)
      }
    },
  }
}

// A refused memory write is toasted once, until a write succeeds (FR-014, M-3).
let isMemoryRefusalToasted = false
// One change at a time per session, each on the file as it is when its turn comes (FR-013).
let memoryQueue: Promise<unknown> = Promise.resolve()

// Reads the file, applies `change`, writes the whole file once when it changed, and answers the change's
// text. Never writes over an unreadable or other-version file, except `onUnreadable` (forget on M-1).
// #546: the write lands only while the file did not change since the read (5 tries in all); on a Claude Code that gives no
// version or drops `ifVersion` (2.1.293) it writes plainly, and the later of two writes wins (keepAtVersion).
function changeMemory($: EngineInterface, change: (m: SpeckitMemory, now: number) => Change, onUnreadable?: (now: number) => Change): Promise<string> {
  const run = async (): Promise<string> => {
    const file = memoryFile
    try {
      const io = file ? memoryIo($, file) : { version: async () => undefined, write: async () => true }
      const kept = await keepAtVersion<Change | string>(io, async () => {
        const current = await readMemory($)
        const now = await $.clock.now()
        let changed: Change
        if ('memory' in current) changed = change(current.memory, now)
        else if (current.isUnreadable && onUnreadable) changed = onUnreadable(now)
        else return current.isUnreadable ? { unreadable: current.notice } : { done: current.notice }
        if (!file) return { done: changed.answer }
        if ('memory' in current && changed.memory === current.memory) return { done: changed }
        return { write: `${JSON.stringify(changed.memory, null, 2)}\n`, done: changed }
      })
      if (typeof kept.value === 'string') return kept.value
      const changed = kept.value
      if (kept.wrote) {
        isMemoryRefusalToasted = false
        const side = memorySidecar
        // Without it the cleanup never removes this memory; written again if another session's cleanup
        // removed it (the folder was gone and is back). The memory itself is kept either way.
        if (side && !(await $.fs.exists(side.path).catch(() => false))) {
          await $.fs.write(side.path, `${side.folder}\n`).catch(() => undefined)
        }
        await readMemory($)
      }
      // Only after the write: a refused one dropped nothing.
      if (changed.toast) $.ui.toast(changed.toast)
      return changed.answer.replace('<file>', file ?? '')
    } catch (err) {
      const text = `board could not keep the memory: ${err instanceof Error ? err.message : String(err)}`
      if (err instanceof NotKept && !isMemoryRefusalToasted) { isMemoryRefusalToasted = true; $.ui.toast(text) }
      return text
    }
  }
  const next = memoryQueue.then(run, run)
  memoryQueue = next
  return next
}

// When the read now pending started; null when none is. One read at a time (FR-010).
let pendingSince: number | null = null
// A refused stats write is toasted once, until a write succeeds (constitution III).
let isStatsRefusalToasted = false

async function writeStats($: EngineInterface, change: (s: SpeckitStats) => SpeckitStats) {
  try {
    await update($, stats, change)
    isStatsRefusalToasted = false
  } catch (err) {
    if (isStatsRefusalToasted) return
    isStatsRefusalToasted = true
    $.ui.toast(`board could not update the stats: ${err instanceof Error ? err.message : String(err)}`)
  }
}

// Reads the session's usage into the stats atom. Never throws and is not awaited by the events: a read
// that does not answer blocks neither the turn nor the prompt. A read pending for a poll or longer
// shows "context n/a" until it answers.
async function measure($: EngineInterface) {
  try {
    const now = await $.clock.now()
    if (pendingSince !== null) {
      if (now - pendingSince >= POLL_MS) await writeStats($, s => readUsage(undefined, s))
      return
    }
    pendingSince = now
    try {
      let raw: unknown
      try { raw = await $.session.usage() } catch { raw = undefined }
      await writeStats($, s => readUsage(raw, s))
    } finally { pendingSince = null }
  } catch { /* the engine refused a call while unloading; the next poll reads again */ }
}

// A finished agent's "2m ago" changes with no file or agent changing, so the poll redraws while
// there are agent rows; keepTicking's one-second ticker is for the spinners.
async function poll($: EngineInterface) {
  await settleEnded($)
  await refresh($)
  await readProgress($).catch(() => undefined)
  void measure($)
  if ((await read($, agents)).length) $.ui.invalidate('ui.render')
}

// The rows the pane's tree takes, so a pane seated inline above the prompt opens tall enough to show
// it whole rather than the third of the terminal it gets unasked (the dock ignores it). It follows
// the tree in the Pane hook row for row: the header, the phases, the team, the buttons and the task
// sections, a blank row between each two; in a short body, what `fit` keeps of them (#347).
function paneRows(b: SpeckitBoard | null, team: readonly SpeckitAgent[], isAll: boolean, isClearedNow: boolean, fit: PaneFit = FULL_FIT): number {
  if (!b) return 2
  // The cleared pane: its title, its line and the buttons.
  if (isClearedNow) return 5
  const taskCount = taskRows(b, isAll).rows.length
  const stats = fit.isStatsShown ? 2 + fit.gap : 0
  const phases = fit.isPhasesWhole ? b.phases.length : 1
  if (b.isStandalone) return 2 + phases + stats + 1 + taskCount + 3 * fit.gap
  const shown = teamShown(team, fit).length
  const teamRows = 1 + (team.length === 0 ? 1 : shown + (team.length > shown ? 1 : 0))
  return 2 + phases + stats + teamRows + 1 + taskCount + 4 * fit.gap
}

// #347: what the pane keeps in a body too short for all of it. #346 fits the task list into what the rest
// leaves, but the rest is 13 to 20 rows with its blank rows; in a shorter body the paging row and the
// tasks were cut off. So the pane drops, in turn, the blank rows between its parts, the context and cost
// rows, the Team rows of finished agents (the running ones and the count of the rest stay), and every
// phase row but the current one (inline at 100 columns the body was 8 rows, #348), taking the first that
// leaves the task list its paging row and one task. Header and buttons stay.
type PaneFit = { gap: 0 | 1; isStatsShown: boolean; isTeamWhole: boolean; isPhasesWhole: boolean }
const FULL_FIT: PaneFit = { gap: 1, isStatsShown: true, isTeamWhole: true, isPhasesWhole: true }
const FITS: readonly PaneFit[] = [FULL_FIT, { ...FULL_FIT, gap: 0 }, { ...FULL_FIT, gap: 0, isStatsShown: false },
  { gap: 0, isStatsShown: false, isTeamWhole: false, isPhasesWhole: true },
  { gap: 0, isStatsShown: false, isTeamWhole: false, isPhasesWhole: false }]
function paneFit(b: SpeckitBoard, team: readonly SpeckitAgent[], isAll: boolean, bodyRows: number | undefined): PaneFit {
  if (bodyRows === undefined) return FULL_FIT
  const tasks = taskRows(b, isAll).rows.length
  const needs = (fit: PaneFit) => paneRows(b, team, isAll, false, fit) - tasks + Math.min(tasks, 2)
  return FITS.find(fit => needs(fit) <= bodyRows) ?? FITS[FITS.length - 1]!
}
// The agents the Team rows draw: running first, then the latest started, at most TEAM_ROWS; in a short
// body only the running ones.
function teamShown(team: readonly SpeckitAgent[], fit: PaneFit): SpeckitAgent[] {
  const rows = [...team].reverse().sort((x, y) => Number(y.isRunning) - Number(x.isRunning))
  return (fit.isTeamWhole ? rows : rows.filter(a => a.isRunning)).slice(0, TEAM_ROWS)
}

// #346: the task list as the pane draws it, one entry a row: each section's title, then its tasks while
// it is open. `focus` is the next task's row, or 0.
type TaskRow = { epic: string } | { section: TaskSection } | { section: TaskSection; task: SpeckitTask }
function taskRows(b: SpeckitBoard, isAll: boolean): { rows: TaskRow[]; focus: number } {
  const next = nextTask(b.tasks)
  // 014: a feature the Jira module shaped lists its epic, then its tasks by story (FR-023).
  const sections = b.breakdown ? storySections(b.breakdown, b.tasks, isAll) : taskSections(b.tasks, isAll)
  const rows = [...(b.breakdown ? [{ epic: b.breakdown.epic }] : []),
    ...sections.flatMap((section): TaskRow[] => [{ section }, ...(section.isOpen ? section.tasks.map(task => ({ section, task })) : [])])]
  return { rows, focus: Math.max(0, rows.findIndex(r => 'task' in r && r.task === next)) }
}

// The window over the task list in a body of `bodyRows` rows: what the rest of the pane leaves it. A
// surface that gives no rows (a test, an older engine) gets the whole list, as before.
function taskView(b: SpeckitBoard, team: readonly SpeckitAgent[], isAll: boolean, bodyRows: number | undefined, offset: number | null) {
  const { rows, focus } = taskRows(b, isAll)
  const room = bodyRows === undefined ? rows.length : bodyRows - (paneRows(b, team, isAll, false, paneFit(b, team, isAll, bodyRows)) - rows.length)
  // Where a move to `target` lands, clamped to the list, so that a stored offset never runs past it.
  const clamp = (target: number) => taskWindow(rows.length, room, focus, target).start
  return { rows, clamp, ...taskWindow(rows.length, room, focus, offset) }
}

// A page up or down: the task rows the window shows, less one kept in view.
async function pageTasks($: EngineInterface, view: ReturnType<typeof taskView>, dir: -1 | 1) {
  const page = Math.max(1, view.end - view.start - 1)
  await update($, taskOffset, () => view.clamp(view.start + dir * page))
}

// Asked again for a pane already open, it takes the new rows (and keeps the person's own size).
async function openPane($: EngineInterface) {
  const rows = paneRows(await read($, board), await read($, agents), await read($, isAllTasksShown), await read($, isCleared))
  return $.ui.open({ id: PANE, title: 'Spec Kit', rows })
}

// Per feature folder the kept prompts name: its tasks.md now. Read-only; a missing file shows none.
async function readProgress($: EngineInterface) {
  const view = await read($, memory)
  if (!repo || !view.memory) return
  const features = [...new Set(view.memory.prompts.map(p => p.feature).filter((f): f is string => !!f))]
  const progress: SpeckitMemoryView['progress'] = {}
  for (const f of features) {
    const text = await readText($, `${repo.root}/${f}/tasks.md`)
    if (typeof text !== 'string') continue
    const tasks = parseTasks(text)
    if (tasks.length > 0) progress[f] = { done: tasks.filter(t => t.isDone).length, total: tasks.length }
  }
  if (JSON.stringify(progress) === JSON.stringify(view.progress)) return
  await update($, memory, v => ({ ...v, progress }))
  $.ui.invalidate('ui.render')
}

// Each memory row costs at most 3 elements (its text and two buttons); the title, the tips line and the
// close button are 3 more, and the paging row up to 2.
function memoryView(view: SpeckitMemoryView, now: number, bodyRows: number | undefined, offset: number | null) {
  const rows = memoryRows(view, now)
  const room = bodyRows === undefined ? rows.length : Math.max(2, Math.floor((bodyRows - 5) / 3) + 1)
  const clamp = (target: number) => taskWindow(rows.length, room, 0, target).start
  return { rows, clamp, ...taskWindow(rows.length, room, 0, offset) }
}

// C-1: re-reads the file, opens the pane and answers its lines. With no memory file (M-6, M-8): the notice, no pane.
async function showMemory($: EngineInterface): Promise<string> {
  const result = await readMemory($)
  if (!memoryFile) return 'notice' in result ? result.notice : ''
  await readProgress($)
  const view = await read($, memory)
  const now = await $.clock.now()
  await update($, memoryOffset, () => null)
  await $.ui.open({ id: MEMORY_PANE, title: 'Memory', rows: memoryRows(view, now).length + 5 })
  return memoryText(view, now)
}

// A board, and neither hidden nor cleared.
async function isBandDrawn($: EngineInterface): Promise<boolean> {
  return !!(await read($, board)) && !(await read($, isBandHidden)) && !(await read($, isCleared))
}

// Display only: plugin state, no file, store, process, status line or refresh. Throws on a refused write.
// With no team agent running it also clears the pane's board and the band (#150); with one, they stay.
async function clear($: EngineInterface): Promise<string> {
  const team = await read($, agents)
  const running = team.filter(a => a.isRunning).length
  const rows = team.length - running
  const wasPaneShown = !!(await read($, board)) && !(await read($, isCleared))
  const wasDrawn = await isBandDrawn($)
  await update($, agents, list => list.filter(a => a.isRunning))
  if (running === 0) await update($, isCleared, () => true)
  return clearText(rows, wasPaneShown && running === 0, wasDrawn && running === 0, running)
}

// Without a clear this is the plain flip; with one, the band comes back (and `isCleared` ends).
async function toggleBand($: EngineInterface): Promise<boolean> {
  const hidden = !(await read($, isBandHidden)) && !(await read($, isCleared))
  await update($, isBandHidden, () => hidden)
  if (!hidden) await update($, isCleared, () => false)
  return hidden
}

// The person's refresh, the pane's button or the argument: it ends a clear, which the poll's does not.
async function refreshAsked($: EngineInterface) {
  if (await read($, isCleared)) {
    try { await update($, isCleared, () => false) } catch (err) {
      $.ui.toast(`board could not end the clear: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  await refresh($)
}

async function pressClear($: EngineInterface): Promise<void> {
  try { $.ui.toast(await clear($)) } catch (err) { $.ui.toast(clearFailedText(err)) }
}

// Spinners and running times move every second only while an agent of the team runs.
async function keepTicking($: EngineInterface) {
  const isBusy = (await read($, agents)).some(a => a.isRunning)
  if (isBusy && !ticker) ticker = $.clock.every(1000, () => $.ui.invalidate('ui.render'))
  if (!isBusy && ticker) { ticker.cancel(); ticker = null }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'speckit-board',
      description: "Show the Spec Kit board: the feature's phases, tasks and next step",
      argumentHint: '[status|refresh|band|clear|memory|history|mark|note|unpin|forget]',
      // /speckit-team runs its agents in the foreground, so a whole pipeline is one turn: without
      // this, the command waited for the turn to end, and opened the board once the run was over.
      immediate: true,
    })
    repo = await findRepo($, e.cwd)
    // 013 D2: a git repository keeps the memory with or without .specify/; the first read is quiet.
    const common = repo?.stateDir ? '' : await gitOut($, e.cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
    // #548: outside git, a file per folder under the config folder.
    const config = await configDir($)
    const isGitSilent = !repo?.stateDir && !common && await isInsideGit($, e.cwd)
    const placed = repo?.stateDir || common || isGitSilent || !config ? null : await memoryFileFor(config, repo?.root ?? e.cwd)
    memoryFile = repo?.stateDir ? `${repo.stateDir}/board-memory.json` : common ? `${common}/speckit-team/board-memory.json` : placed?.file ?? null
    memorySidecar = placed ? { path: placed.sidecar, folder: repo?.root ?? e.cwd } : null
    memoryMissing = isGitSilent ? 'git-silent' : 'no-place'
    isMemoryRefusalToasted = false
    if (config) void forgetGone($, config, Math.floor((await $.clock.now()) / 1000))
    await readMemory($)
    await update($, isResumeShown, () => true)
    // Without a Spec Kit folder it stays quiet; every command says why (N-1).
    if (!repo) return next(e)
    await refresh($)
    pendingSince = null
    void measure($)
    // Nothing awaits the poll: one still running when the mod reloads or unloads has its calls
    // refused, and the next poll, if there is one, reads everything again.
    $.clock.every(POLL_MS, () => { poll($).catch(() => undefined) })
    await keepTicking($)
    const b = await read($, board)
    $.ui.toast(b ? `${b.feature}. /speckit-board opens the board` : await read($, notice), { timeoutMs: 8000 })
    return next(e)
  })

  // Claude Code shows a command's answer after the plugin's name, so the texts do not repeat it.
  on('command.run', { command: 'speckit-board' }, async ($, e) => {
    const arg = e.args.trim()
    // D2: the memory commands work in any git repository, and outside git wherever a config folder is found
    // (#548); the others only where .specify/ is.
    if (arg === 'history on' || arg === 'history off') {
      return { text: await changeMemory($, m => setHistory(m, arg === 'history on')) }
    }
    const marked = /^mark\s+(\S+)\s+(\S+)$/.exec(arg)
    const unpinned = /^unpin\s+(\S+)$/.exec(arg)
    if (arg === 'memory' || arg === 'forget' || arg === 'note' || arg.startsWith('note ') || marked || unpinned) {
      if (arg === 'memory') return { text: await showMemory($) }
      if (marked) return { text: await changeMemory($, m => setStatus(m, marked[1]!, marked[2]!)) }
      if (unpinned) return { text: await changeMemory($, m => removeNote(m, unpinned[1]!)) }
      if (arg === 'forget') return { text: await changeMemory($, m => forgetAll(m), () => forgetAll(null)) }
      return { text: await changeMemory($, (m, now) => pinNote(m, arg.slice(4), now)) }
    }
    if (!repo) return { text: noticeText('not-set-up') }
    if (arg === 'band') {
      const hidden = await toggleBand($)
      return { text: `band ${hidden ? 'hidden' : 'shown'}.` }
    }
    if (arg === 'clear') {
      try { return { text: await clear($) } } catch (err) { return { text: clearFailedText(err) } }
    }
    // Any other argument opened the pane, so a typo looked as if it had worked.
    if (arg && arg !== 'refresh' && arg !== 'status') return { text: `unknown argument "${arg}": use status, refresh, band, clear, memory, history, mark, note, unpin or forget.` }
    if (arg === 'refresh') {
      await refreshAsked($)
      return { text: 'refreshed.' }
    }
    await refresh($)
    if (arg === 'status') {
      const b = await read($, board)
      const running = (await read($, agents)).filter(a => a.isRunning)
      return { text: b ? boardText(b, running, await $.clock.now(), statsView(await read($, stats))) : await read($, notice) }
    }
    const opened = await openPane($)
    return { text: opened.isPlaced ? 'pane opened.' : 'widen the terminal to see the pane.' }
  })

  // 013 FR-014: the prompt goes on as it came; keeping it is not awaited, so a memory that does not
  // answer delays nothing (SC-006).
  on('prompt.submit', async ($, e, next) => {
    // FR-015: any prompt ends the resume row, kept or not.
    if (await read($, isResumeShown)) {
      try { await update($, isResumeShown, () => false); $.ui.invalidate('ui.render') } catch { /* the row stays until the next prompt */ }
    }
    if (memoryFile && isRecorded(e)) {
      void (async () => {
        const feature = repo ? await activeFeature($, repo.root) : ''
        // The M-7 toast is shown whether or not the write lands, once, and names what the last try dropped:
        // the change is applied again after another session's write (#546).
        let full = ''
        await changeMemory($, (m, now) => {
          if (!m.history) return { memory: m, answer: '' }
          const added = addPrompt(m, e.text, now, feature || undefined)
          full = added.answer.startsWith('memory full') ? added.answer : ''
          return added
        })
        if (full) $.ui.toast(full)
      })().catch(() => undefined)
    }
    return next(e)
  })

  on('classic.SubagentStart', async ($, e, next) => {
    const role = teamRole(e.agent_type)
    if (role) {
      if (await read($, isCleared)) {
        try { await update($, isCleared, () => false) } catch (err) {
          $.ui.toast(`board could not end the clear: ${err instanceof Error ? err.message : String(err)}`)
        }
      }
      const now = await $.clock.now()
      const description = await descriptionOf($, e.agent_id)
      const agent: SpeckitAgent = { id: e.agent_id, type: role, description, isRunning: true, outcome: '', startedAt: now, endedAt: 0 }
      await update($, agents, list => [...list.filter(a => a.id !== agent.id), agent].slice(-12))
      await keepTicking($)
      await refresh($, true)
    }
    return next(e)
  })

  // A backgrounded agent (an @-mention in an interactive session) reports through the SubagentHandback
  // tool: its last message is that call, not the report, so SubagentStop has nothing to read. The
  // report is kept from the call, as hooks/speckit-team.mjs reads it, keyed by the agent's id.
  on('tool.call', { tool: 'SubagentHandback' }, async ($, e, next) => {
    const { agentId, message } = e
    if (agentId && typeof message === 'string') handbacks.set(agentId, message)
    return next(e)
  })

  // The team's stop checks are settings hooks, which run beneath every mod. So the agent's end is
  // read after them: one that blocks sends the agent back to work, and the verdict, RED or
  // gatekeeper word they record is on disk only once they have run.
  on('classic.SubagentStop', async ($, e, next) => {
    const result = await next(e)
    if (result?.block) return result
    const role = teamRole(e.agent_type)
    const report = handbacks.get(e.agent_id)
    handbacks.delete(e.agent_id)
    if (role) {
      const outcome = outcomeOf(role, report ?? '') || outcomeOf(role, e.last_assistant_message ?? '')
      const now = await $.clock.now()
      await update($, agents, list => list.map(a =>
        (a.id === e.agent_id ? { ...a, isRunning: false, outcome, endedAt: now } : a)))
      const at = repo
      if (role === 'spec-gatekeeper' && at && (outcome === 'APPROVED' || outcome === 'REJECTED')) {
        const feature = await activeFeature($, at.root)
        if (feature) await $.store.set(gateKey(at, feature), { word: outcome, at: new Date(now).toISOString() })
      }
      $.ui.toast(`${role} finished${outcome ? `: ${outcome}` : ''}`)
      await keepTicking($)
      await refresh($)
    }
    return result
  })

  on('turn.complete', async ($, e, next) => {
    if (repo) {
      const turnUsage = (e as { usage?: unknown }).usage
      const agentId = (e as { agentId?: string }).agentId
      void (async () => {
        await writeStats($, s => ({ ...s, usage: addUsage(s.usage, turnUsage) }))
        if (agentId) {
          try {
            await update($, agents, list => list.map(a => (a.id === agentId ? { ...a, usage: addUsage(a.usage ?? {}, turnUsage) } : a)))
          } catch { /* the row keeps its figures; the session total is kept */ }
        }
        await measure($)
      })().catch(() => undefined)
    }
    await refresh($)
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const b = await read($, board)
    if (e.props.hasSurvey || await read($, isBandHidden) || await read($, isCleared)) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    const running = (await read($, agents)).filter(a => a.isRunning)
    // 013 R-1 to R-4: one row above the band's own, or alone with no board.
    let resume: string | undefined
    if (await read($, isResumeShown)) {
      resume = resumeLine(await read($, memory), b?.feature, b ? nextStep(b, running.map(a => a.type)).text : undefined)
      const width = e.props.bodyColumns
      if (resume && [...resume].length > width) resume = `${[...resume].slice(0, Math.max(0, width - 1)).join('')}…`
    }
    if (!b) return resume ? <Text dimColor>{resume}</Text> : next(e)
    const items = bandLayout(b, running, await $.clock.now(), e.props.bodyColumns, statsView(await read($, stats)))

    // bandLayout leaves out what does not fit the row; the wrap is for a feature name wider than it counts.
    const band = (
      <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
        {items.map(item => {
          switch (item.kind) {
            case 'feature': return <Text color="claude" bold>{item.text}</Text>
            case 'phase': return <Text color={COLOR[item.state]} bold={item.isHead}>{item.text}</Text>
            case 'sep': return <Text dimColor>{item.text}</Text>
            case 'bar': return <Text color="success">{item.text}</Text>
            case 'count': return <Text>{item.text}</Text>
            case 'stat': return <Text color={item.mark === 'critical' ? 'error' : item.mark === 'high' ? 'warning' : 'claude'}>{item.text}</Text>
            case 'red': return <Text color={item.isLimit ? 'error' : 'warning'}>{item.text}</Text>
            case 'agent':
              return (
                <Text>
                  <Text color="claude">{item.spin} </Text>
                  <Text color={roleColor(item.role)}>{item.role}</Text>
                  <Text dimColor>{item.rest}</Text>
                </Text>
              )
            case 'button':
              return item.key === 'board'
                ? <Button key="board" label="board" hotkey="b" onPress={() => openPane($)} />
                : item.key === 'clear'
                ? <Button key="clear" label="clear" dimColor onPress={() => pressClear($)} />
                : <Button key="hide" label="hide" dimColor onPress={() => update($, isBandHidden, () => true)} />
          }
        })}
      </Box>
    )
    if (!resume) return band
    return (
      <Box flexDirection="column">
        <Text dimColor>{resume}</Text>
        {band}
      </Box>
    )
  })

  // #346: the wheel or a scroll key over the pane moves the task window while the list does not fit; the
  // pane's own window then fits its body and stays put. A list that fits leaves the move to the engine.
  on('ui.scroll', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    const b = await read($, board)
    if (!b || await read($, isCleared)) return next(e)
    const view = taskView(b, await read($, agents), await read($, isAllTasksShown), e.bodyRows, await read($, taskOffset))
    if (view.above + view.below === 0) return next(e)
    await update($, taskOffset, () => view.clamp(view.start + e.by))
    return {}
  })

  on('ui.scroll', { component: 'Pane', requestId: MEMORY_PANE }, async ($, e, next) => {
    const view = memoryView(await read($, memory), await $.clock.now(), e.bodyRows, await read($, memoryOffset))
    if (view.above + view.below === 0) return next(e)
    await update($, memoryOffset, () => view.clamp(view.start + e.by))
    return {}
  })

  on('ui.render', { component: 'Pane', requestId: MEMORY_PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const data = await read($, memory)
    const close = <Button key="close" label="close" role="dismiss" onPress={() => $.ui.close({ id: MEMORY_PANE })} />
    if (!data.memory) {
      return (
        <Box flexDirection="column">
          <Text bold color="claude">MEMORY</Text>
          <Text dimColor wrap="truncate-end">{data.notice}</Text>
          <Box flexDirection="row">{close}</Box>
        </Box>
      )
    }
    const view = memoryView(data, await $.clock.now(), e.props.scroll?.bodyRows, await read($, memoryOffset))
    const change = (fn: Parameters<typeof changeMemory>[1]) => async () => {
      await changeMemory($, fn)
      $.ui.invalidate('ui.render')
    }
    const buttons = (r: { id: string; kind: string; status: string }) => {
      const set = (label: string, status: string) =>
        <Button key={`${label}:${r.id}`} label={label} dimColor onPress={change(m => setStatus(m, r.id, status))} />
      const first = r.status === 'open' ? set('done', 'done') : set('reopen', 'open')
      return r.kind === 'note'
        ? [first, <Button key={`unpin:${r.id}`} label="unpin" dimColor onPress={change(m => removeNote(m, r.id))} />]
        : [first, ...(r.status === 'dropped' ? [] : [set('drop', 'dropped')])]
    }
    const page = Math.max(1, view.end - view.start - 1)
    return (
      <Box flexDirection="column">
        <Text bold color="claude">MEMORY</Text>
        {view.above + view.below > 0 && (
          <Box flexDirection="row" columnGap={1}>
            {view.above > 0 && <Button key="memory-up" label={`↑ ${view.above} more`} dimColor onPress={async () => { await update($, memoryOffset, () => view.clamp(view.start - page)) }} />}
            {view.below > 0 && <Button key="memory-down" label={`↓ ${view.below} more`} dimColor onPress={async () => { await update($, memoryOffset, () => view.clamp(view.start + page)) }} />}
          </Box>
        )}
        {view.rows.slice(view.start, view.end).map(r => {
          if (r.kind === 'section') return <Text key={`sec:${r.text}`} bold>{r.text}</Text>
          if (r.kind === 'line') return <Text key={`line:${r.text}`} dimColor wrap="truncate-end">{r.text}</Text>
          if (!('id' in r)) return null
          return (
            <Box key={`${r.kind}:${r.id}`} flexDirection="row" columnGap={1}>
              <Box flexShrink={1}><Text dimColor={r.status !== 'open'} wrap="truncate-end">{r.text}</Text></Box>
              {buttons(r)}
            </Box>
          )
        })}
        <Text dimColor wrap="truncate-end">{TIPS_LINE}</Text>
        <Box flexDirection="row">{close}</Box>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Text } = $.ui.resolve(e)
    const b = await read($, board)
    if (!b) {
      return (
        <Box flexDirection="column">
          <Text dimColor>{(await read($, notice)) || noticeText('no-feature')}</Text>
        </Box>
      )
    }

    // A clear leaves only this line and the buttons that bring the board back or close it (#150). A
    // running team agent is never hidden, even when the write that ends the clear was refused.
    const team = await read($, agents)
    if (await read($, isCleared) && !team.some(a => a.isRunning)) {
      return (
        <Box flexDirection="column" gap={1}>
          <Text bold color="claude">SPEC KIT</Text>
          <Text dimColor>{CLEARED_PANE}</Text>
          <Box flexDirection="row" columnGap={1}>
            {/* Asked again, the pane takes the board's rows: the cleared one opens 5 tall. */}
            <Button key="refresh" label="refresh" hotkey="r" onPress={async () => { await refreshAsked($); await openPane($) }} />
            <Button key="close" label="close" role="dismiss" onPress={() => $.ui.close({ id: PANE })} />
          </Box>
        </Box>
      )
    }

    const isAll = await read($, isAllTasksShown)
    const now = await $.clock.now()
    const head = current(b.phases)
    const done = b.tasks.filter(t => t.isDone).length
    const progress = `${done}/${b.tasks.length}`
    const next = nextTask(b.tasks)
    const step = nextStep(b, team.filter(a => a.isRunning).map(a => a.type))
    // Running agents first, then the latest started; the state keeps more than the pane draws, and a
    // short body less (#347).
    const fit = paneFit(b, team, isAll, e.props.scroll?.bodyRows)
    const shown = teamShown(team, fit)
    const barWidth = Math.max(6, Math.min(24, e.props.bodyColumns - 30))
    const tasksView = taskView(b, team, isAll, e.props.scroll?.bodyRows, await read($, taskOffset))
    const view = statsView(await read($, stats))
    const markColor = (m: string) => (m === 'critical' ? 'error' : m === 'high' ? 'warning' : 'claude')
    const word = (m: string) => (m ? ` ${m}` : '')
    // A note that says something is wrong is drawn in the color of its glyph, the rest dim.
    const noteColor = (state: SpeckitPhaseState) => (state === 'failed' || state === 'stale' || state === 'blocked' ? COLOR[state] : undefined)
    // tasks.md text: the story tag dim, `code` as Claude Code draws inline code.
    const taskText = (text: string) => {
      const story = /^(\[US\d+\])\s*/.exec(text)
      const rest = story ? text.slice(story[0].length) : text
      return [
        story ? <Text dimColor>{story[1]} </Text> : '',
        ...rest.split('`').map((part, i) => (i % 2 ? <Text color="permission">{part}</Text> : part)),
      ]
    }

    return (
      <Box flexDirection="column" gap={fit.gap}>
        <Box flexDirection="column">
          <Text bold color="claude" wrap="truncate-end">SPEC KIT · {b.feature}</Text>
          <Text wrap="truncate-end">
            <Text dimColor>next </Text>
            {step.task ? [step.command ? `${step.command} ` : '', <Text bold>{step.task.id}</Text>, ' ', taskText(step.task.text)] : step.text}
          </Text>
        </Box>

        {/* The pipeline, one phase a row with its note: the build row carries the tasks and the REDs. */}
        <Box flexDirection="column">
          {b.phases.filter(p => fit.isPhasesWhole || p === head).map(p => {
            const isBuilding = p.id === 'build' && b.tasks.length > 0
            const note = isBuilding && p.note === progress ? '' : p.note
            return (
              <Box key={`phase:${p.id}`} flexDirection="row" columnGap={1}>
                <Text color={COLOR[p.state]}>{GLYPH[p.state]}</Text>
                <Box width={6} flexShrink={0}>
                  <Text bold={p === head} color={p === head ? COLOR[p.state] : undefined}>{p.id}</Text>
                </Box>
                {isBuilding && <Text color="success">{bar(done, b.tasks.length, barWidth)}</Text>}
                {isBuilding && <Text bold>{progress}</Text>}
                {note !== '' && <Text color={noteColor(p.state)} dimColor={!noteColor(p.state)} wrap="truncate-end">{note}</Text>}
                {p.id === 'build' && b.red > 0 && <Text dimColor>RED</Text>}
                {p.id === 'build' && b.red > 0 && (
                  <Text color={b.red >= b.maxRed ? 'error' : 'warning'}>
                    {'●'.repeat(b.red) + '○'.repeat(Math.max(0, b.maxRed - b.red))}
                  </Text>
                )}
              </Box>
            )
          })}
        </Box>

        {/* The session's context and cost: one state, the band's and the status answer's figures. */}
        {fit.isStatsShown && <Box flexDirection="column">
          <Box flexDirection="row" columnGap={1}>
            <Box width={8} flexShrink={0}><Text>context</Text></Box>
            {view.context.fill !== undefined && <Text color={markColor(view.context.mark)}>{bar(view.context.fill, 1, barWidth)}</Text>}
            <Text color={view.context.fill !== undefined ? markColor(view.context.mark) : undefined}>{view.context.text}{word(view.context.mark)}</Text>
            {view.detail !== '' && <Text dimColor>· {view.detail}</Text>}
          </Box>
          <Box flexDirection="row" columnGap={1}>
            <Box width={8} flexShrink={0}><Text>cost</Text></Box>
            {view.cost.fill !== undefined && <Text color={markColor(view.cost.mark)}>{costBar(view.cost.fill)}{word(view.cost.mark)}</Text>}
            <Text>{view.cost.text}</Text>
            {view.cost.fill !== undefined && <Text dimColor>of {dollars(COST_REFERENCE)}</Text>}
            <Text dimColor>· {view.tokens}</Text>
          </Box>
        </Box>}

        {/* The live parts before the task list: a pane taller than the terminal loses its bottom. */}
        {!b.isStandalone && <Box flexDirection="column">
          <Text bold>Team</Text>
          {team.length === 0 && <Text dimColor>no team agent has run this session</Text>}
          {shown.map(a => {
            const tone = toneOf(a.type, a.outcome)
            const color = a.isRunning ? 'claude' : TONE_COLOR[tone]
            const asked = a.description ? ` · ${a.description}` : ''
            return (
              <Box key={`agent:${a.id}`} flexDirection="row" columnGap={1}>
                <Text color={color}>{a.isRunning ? spinnerAt(now) : TONE_GLYPH[tone]}</Text>
                <Box width={15} flexShrink={0}><Text color={roleColor(a.type)}>{a.type}</Text></Box>
                {/* The word keeps its width and the rest is cut: docked 60 columns wide, `running` wrapped. */}
                <Box flexShrink={0}>
                  <Text color={a.isRunning ? color : wordColor(a.outcome, tone)} bold={tone !== 'neutral'}>{a.isRunning ? 'running' : a.outcome || 'done'}</Text>
                </Box>
                <Box flexShrink={1}>
                  <Text dimColor wrap="truncate-end">
                    {a.isRunning
                      ? `${since(now - a.startedAt)}${asked}`
                      : `took ${since(a.endedAt - a.startedAt)} · ${since(now - a.endedAt)} ago${asked}`}
                  </Text>
                </Box>
                {!a.isRunning && <Box flexShrink={0}><Text>{agentStats(a.usage)}</Text></Box>}
              </Box>
            )
          })}
          {team.length > shown.length && <Text dimColor>+{team.length - shown.length} earlier</Text>}
        </Box>}

        <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
          <Button key="refresh" label="refresh" hotkey="r" onPress={() => refreshAsked($)} />
          <Button
            key="tasks" label={isAll ? 'fold tasks' : 'all tasks'} hotkey="a"
            onPress={async () => { await update($, isAllTasksShown, v => !v); await update($, taskOffset, () => null); await openPane($) }}
          />
          <Button key="band" label="toggle band" hotkey="t" onPress={() => toggleBand($)} />
          <Button key="clear" label="clear" hotkey="c" onPress={() => pressClear($)} />
          <Button key="close" label="close" role="dismiss" onPress={() => $.ui.close({ id: PANE })} />
        </Box>

        {/* Finished sections, and those not started past the next task, fold to their title and count. A
            list taller than the rows left shows a window over it, the next task in view (#346). */}
        <Box flexDirection="column">
          {/* One row of paging buttons, first, so that a body cut short never hides them. */}
          {tasksView.above + tasksView.below > 0 && (
            <Box flexDirection="row" columnGap={1}>
              {tasksView.above > 0 && <Button key="tasks-up" label={`↑ ${tasksView.above} more`} hotkey="u" dimColor onPress={() => pageTasks($, tasksView, -1)} />}
              {tasksView.below > 0 && <Button key="tasks-down" label={`↓ ${tasksView.below} more`} hotkey="d" dimColor onPress={() => pageTasks($, tasksView, 1)} />}
            </Box>
          )}
          {tasksView.rows.slice(tasksView.start, tasksView.end).map(r => {
            if ('epic' in r) return <Text key="epic" bold wrap="truncate-end">{`epic ${r.epic}`}</Text>
            const s = r.section
            if (!('task' in r)) {
              const state: SpeckitPhaseState = s.done === s.total ? 'done' : s.done > 0 ? 'active' : 'todo'
              return (
                <Box key={`sec:${s.title}`} flexDirection="row" columnGap={1}>
                  <Text color={COLOR[state]}>{GLYPH[state]}</Text>
                  <Box flexShrink={1}><Text bold={s.isOpen} dimColor={!s.isOpen} wrap="truncate-end">{s.title || 'Tasks'}</Text></Box>
                  <Box flexShrink={0}><Text dimColor>{s.done}/{s.total}</Text></Box>
                </Box>
              )
            }
            const t = r.task
            return (
              <Text key={`task:${s.title}:${t.id}`} wrap="truncate-end" dimColor={t.isDone}>
                <Text color={t.isDone ? 'success' : t === next ? 'claude' : 'subtle'}>
                  {t.isDone ? '  ✓ ' : t === next ? '  ▶ ' : '  ○ '}
                </Text>
                <Text bold={!t.isDone}>{t.id}</Text>
                {t.isParallel ? <Text color="suggestion"> [P]</Text> : ''}
                {' '}
                {taskText(t.text)}
              </Text>
            )
          })}
        </Box>
      </Box>
    )
  })
}
