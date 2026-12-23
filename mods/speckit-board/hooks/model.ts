// Pure logic of the board: no `$`, so tests import it directly.
// The state files and their rules mirror hooks/speckit-team.mjs; test/board-mod.test.mjs checks
// the fingerprint below matches it byte for byte, or every audit would read stale.
import type { SpeckitBoard, SpeckitBreakdown, SpeckitPhase, SpeckitPhaseId, SpeckitPhaseState, SpeckitStats, SpeckitTask, SpeckitUsage } from '../types'

export const MAX_RED = 3
export const MISSING = '<missing>'

export const TEAM = ['product-owner', 'architect', 'spec-auditor', 'test-writer', 'implementer', 'spec-gatekeeper'] as const

// `speckit-agents:architect` and `architect` are the same team member.
export const teamRole = (agentType: string): string | undefined =>
  TEAM.find(role => agentType === role || agentType.endsWith(`:${role}`))

// The `color:` line of each agents/<role>.md, which Claude Code draws that agent's name in, through
// the theme key below. test/board-mod.test.mjs holds the two together.
export const ROLE_COLOR: Record<string, string> = {
  'product-owner': 'blue', architect: 'purple', 'spec-auditor': 'yellow',
  'test-writer': 'orange', implementer: 'green', 'spec-gatekeeper': 'red',
  'security-reviewer': 'magenta', 'load-tester': 'pink', patcher: 'cyan',
}

export const roleColor = (role: string): string | undefined =>
  ROLE_COLOR[role] === undefined ? undefined : `${ROLE_COLOR[role]}_FOR_SUBAGENTS_ONLY`

// Who works each phase: a running agent of the phase's role is its work under way.
export const PHASE_ROLES: Record<SpeckitPhaseId, readonly string[]> = {
  spec: ['product-owner'], plan: ['architect'], tasks: ['architect'], audit: ['spec-auditor'],
  build: ['test-writer', 'implementer'], verify: ['load-tester', 'spec-gatekeeper'],
}

// The words each role's report ends on, per its agent file, by whether its work came out as it should.
// A test-writer's RED is its job done; an implementer's is a failed attempt.
const WORDS: Record<string, { good: readonly string[]; bad: readonly string[] }> = {
  'product-owner': { good: ['READY FOR PLAN'], bad: [] },
  'spec-auditor': { good: ['PASS'], bad: ['FAIL'] },
  'test-writer': { good: ['RED', 'FIXED'], bad: ['BLOCKED'] },
  implementer: { good: ['GREEN'], bad: ['RED'] },
  'spec-gatekeeper': { good: ['APPROVED'], bad: ['REJECTED'] },
}

// Claude Code's own word for an agent that ended without a report: stopped, or an API error.
export const ENDED_UNREPORTED: readonly string[] = ['killed', 'failed']

export type Tone = 'good' | 'bad' | 'neutral'

export function toneOf(role: string, outcome: string): Tone {
  if (ENDED_UNREPORTED.includes(outcome)) return 'bad'
  const words = WORDS[role]
  return words?.good.includes(outcome) ? 'good' : words?.bad.includes(outcome) ? 'bad' : 'neutral'
}

export const TONE_GLYPH: Record<Tone, string> = { good: '✓', bad: '✗', neutral: '•' }
export const TONE_COLOR: Record<Tone, string> = { good: 'success', bad: 'error', neutral: 'subtle' }
// The glyph says whether the role's work came out as it should; the words RED and GREEN keep their own
// color, so a test-writer's RED (its job done) is not drawn green (#71).
export const wordColor = (outcome: string, tone: Tone): string =>
  outcome === 'RED' ? 'error' : outcome === 'GREEN' ? 'success' : TONE_COLOR[tone]

// The active feature as feature() in speckit-team.mjs reads it: repo-relative with forward slashes, or
// '' when it is not a path inside the repo. The fingerprint hashes the path with the text, so an
// absolute feature_directory left as given would disagree with the gate. Unlike the hook, this does
// not resolve symlinks.
export function featureDir(raw: unknown, root: string): string {
  if (typeof raw !== 'string' || !raw) return ''
  const slash = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')
  const top = slash(root)
  let rel = slash(raw)
  if (rel.startsWith('/') || /^[A-Za-z]:\//.test(rel)) {
    const fold = /^[A-Za-z]:\//.test(top) ? (p: string) => p.toLowerCase() : (p: string) => p
    if (!fold(rel).startsWith(`${fold(top)}/`)) return ''
    rel = rel.slice(top.length + 1)
  }
  const segs: string[] = []
  for (const s of rel.split('/')) {
    if (s === '' || s === '.') continue
    if (s !== '..') segs.push(s)
    else if (!segs.pop()) return ''
  }
  return segs.join('/')
}

export const fingerprintFiles = (feature: string): string[] => [
  '.specify/memory/constitution.md', `${feature}/spec.md`, `${feature}/plan.md`, `${feature}/tasks.md`,
]

// Ticking a checkbox must not invalidate the audit, so checkbox state is normalised away, and so is a last newline
// that a whole-file write dropped or doubled.
const normalise = (text: string): string =>
  text === MISSING ? text : `${text.replace(/\r\n/g, '\n').replace(/^(\s*[-*]\s+\[)[xX ](\])/gm, '$1 $2').replace(/\n+$/, '')}\n`

export async function fingerprint(files: readonly { path: string; text: string }[]): Promise<string> {
  const joined = files.map(f => `${f.path}\0${normalise(f.text)}\0`).join('')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(joined))
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16)
}

export function parseTasks(markdown: string): SpeckitTask[] {
  const tasks: SpeckitTask[] = []
  let section = ''
  for (const line of markdown.replace(/\r\n/g, '\n').split('\n')) {
    const heading = /^##\s+(.+?)\s*$/.exec(line)
    if (heading) { section = heading[1] ?? ''; continue }
    const task = /^\s*[-*]\s+\[([ xX])\]\s+(T\d+)\s*(.*)$/.exec(line)
    if (!task) continue
    const rest = task[3] ?? ''
    tasks.push({
      id: task[2] ?? '',
      text: rest.replace(/\[P\]\s*/g, '').trim(),
      section,
      isDone: task[1] !== ' ',
      isParallel: /\[P\]/.test(rest),
    })
  }
  return tasks
}

// What the team hook recorded, as read back: `undefined` missing, `null` unreadable.
export type Verdict = { verdict?: unknown; fingerprint?: unknown; at?: unknown } | null | undefined
export type Retries = { fingerprint?: unknown; red?: unknown } | null | undefined

export const redCount = (r: Retries, fp: string): number =>
  r && r.fingerprint === fp && Array.isArray(r.red) ? r.red.length : 0

export type BoardInputs = {
  // `undefined` missing, `null` exists but cannot be read.
  spec: string | null | undefined
  plan: string | null | undefined
  tasks: SpeckitTask[] | null | undefined
  verdict: Verdict
  fingerprint: string
  red: number
  // The retry record exists but is not JSON: the gate then denies implementer until it is deleted.
  isRetryUnreadable?: boolean
  gate: string | undefined
  // When the hook recorded the gate word (ISO time); absent for a word from the plugin store.
  gateAt?: string
  running: readonly string[]
  // Spec Kit alone: four phases, no gate, no agents; verdict, red, gate and running are ignored.
  isStandalone?: boolean
}

const phase = (id: SpeckitPhase['id'], state: SpeckitPhaseState, note = ''): SpeckitPhase => ({ id, state, note })

export function derivePhases(i: BoardInputs): SpeckitPhase[] {
  if (i.isStandalone) return standalonePhases(i)
  const runs = (role: string) => i.running.includes(role)
  const idle = (role: string): SpeckitPhaseState => (runs(role) ? 'active' : 'todo')

  // /speckit-team approves the spec in conversation and never edits its Status line, so a plan
  // (which the architect writes only after that approval) also counts as the spec being approved.
  const spec = i.spec === undefined
    ? phase('spec', idle('product-owner'))
    : i.spec === null
      ? phase('spec', 'failed', 'unreadable')
      : /\*\*Status\*\*:\s*Approved/i.test(i.spec)
      ? phase('spec', 'done', 'approved')
      : i.plan !== undefined
        ? phase('spec', 'done')
        : phase('spec', 'active', 'draft')
  const plan = i.plan === undefined ? phase('plan', idle('architect'))
    : i.plan === null ? phase('plan', 'failed', 'unreadable') : phase('plan', 'done')
  const tasks = i.tasks === undefined
    ? phase('tasks', idle('architect'))
    : i.tasks === null
      ? phase('tasks', 'failed', 'unreadable')
      : phase('tasks', 'done', `${i.tasks.length} tasks`)

  // A verdict on files since changed is about files nobody has audited, a FAIL as much as a PASS:
  // they want a new audit, not the FAIL's findings fixed again.
  const v = i.verdict
  const said = v && typeof v === 'object' ? String(v.verdict ?? '?') : ''
  const audit = v === undefined
    ? phase('audit', idle('spec-auditor'))
    : v === null || typeof v !== 'object'
      ? phase('audit', 'failed', 'unreadable')
      : v.fingerprint !== i.fingerprint
        ? phase('audit', runs('spec-auditor') ? 'active' : 'stale', `edited since ${said}`)
        : v.verdict !== 'PASS'
          ? phase('audit', runs('spec-auditor') ? 'active' : 'failed', said)
          : phase('audit', 'done', 'PASS')

  const list = i.tasks ?? []
  const done = list.filter(t => t.isDone).length
  const progress = `${done}/${list.length}`
  const build = list.length > 0 && done === list.length
    ? phase('build', 'done', progress)
    : audit.state !== 'done'
      ? phase('build', list.length ? 'blocked' : 'todo', list.length ? 'gate closed' : '')
      : i.red >= MAX_RED
        ? phase('build', 'failed', 'retry limit')
        : i.isRetryUnreadable
          ? phase('build', 'failed', 'retry record unreadable')
            : runs('test-writer') || runs('implementer') || done > 0
            ? phase('build', 'active', progress)
            : phase('build', 'todo', progress)

  // The gatekeeper judged the files the audit passed. Once those change, or a later audit passes
  // new ones, its word is about old files. ISO times compare as strings.
  const auditAt = v && typeof v === 'object' && typeof v.at === 'string' ? v.at : undefined
  const verify = runs('spec-gatekeeper')
    ? phase('verify', 'active')
    : i.gate !== 'APPROVED' && i.gate !== 'REJECTED'
      ? phase('verify', 'todo')
      : audit.state !== 'done' || (i.gateAt !== undefined && auditAt !== undefined && i.gateAt < auditAt)
        ? phase('verify', 'stale', 'audit changed')
        : i.gate === 'APPROVED'
          ? phase('verify', 'done', 'approved')
          : phase('verify', 'failed', 'rejected')

  return [spec, plan, tasks, audit, build, verify]
}

// Spec Kit alone: no agents and no gate, so a phase is what its file says and nothing else.
function standalonePhases(i: BoardInputs): SpeckitPhase[] {
  const spec = i.spec === undefined
    ? phase('spec', 'todo')
    : i.spec === null
      ? phase('spec', 'failed', 'unreadable')
      : /\*\*Status\*\*:\s*Approved/i.test(i.spec)
      ? phase('spec', 'done', 'approved')
      : i.plan !== undefined ? phase('spec', 'done') : phase('spec', 'active', 'draft')
  const plan = i.plan === undefined ? phase('plan', 'todo')
    : i.plan === null ? phase('plan', 'failed', 'unreadable') : phase('plan', 'done')
  const tasks = i.tasks === undefined ? phase('tasks', 'todo')
    : i.tasks === null ? phase('tasks', 'failed', 'unreadable') : phase('tasks', 'done', `${i.tasks.length} tasks`)
  const list = i.tasks ?? []
  const done = list.filter(t => t.isDone).length
  const progress = `${done}/${list.length}`
  const build = list.length > 0 && done === list.length
    ? phase('build', 'done', progress)
    : done > 0 ? phase('build', 'active', progress) : phase('build', 'todo', list.length ? progress : '')
  return [spec, plan, tasks, build]
}

// The word an agent's report ends on, per the team's report rules; '' for a report without one, and
// for architect, whose report has no word.
export function outcomeOf(role: string | undefined, report: string): string {
  const last = (re: RegExp) => [...report.matchAll(re)].pop()?.[1]?.toUpperCase()
  if (role === 'spec-auditor') return last(/^[\s*>#]*VERDICT:?[\s*]*(PASS|FAIL)\b/gim) ?? ''
  if (role === 'implementer') return last(/^[\s*>#]*RESULT:?[\s*]*(GREEN|RED|STUB)\b/gim) ?? ''
  const line = (report.trim().split('\n').pop() ?? '').replace(/^[\s*>#`]+|[\s*`.]+$/g, '').toUpperCase()
  // Only a last line that is the word itself, as the hook's `ends` check accepts it: anywhere in the
  // text, "not approved" read as an approval. Any other last line (a question, a decision to confirm)
  // was shown as the word, cut at 40 characters.
  const words = WORDS[role ?? '']
  return words && [...words.good, ...words.bad].includes(line) ? line : ''
}

export const GLYPH: Record<SpeckitPhaseState, string> = {
  done: '✓', active: '◐', todo: '○', blocked: '⊘', failed: '✗', stale: '↻',
}

export const COLOR: Record<SpeckitPhaseState, string> = {
  done: 'success', active: 'claude', todo: 'subtle', blocked: 'warning', failed: 'error', stale: 'warning',
}

export const SPINNER = ['◐', '◓', '◑', '◒'] as const

export function bar(done: number, total: number, width: number): string {
  const cells = Math.max(1, width)
  const filled = total === 0 ? 0 : Math.round((done / total) * cells)
  return '█'.repeat(filled) + '░'.repeat(cells - filled)
}

export function since(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`
}

// The phase the team is on: the first one not done.
export const current = (phases: readonly SpeckitPhase[]): SpeckitPhase | undefined =>
  phases.find(p => p.state !== 'done')

export const spinnerAt = (now: number): string => SPINNER[Math.floor(now / 250) % SPINNER.length] ?? SPINNER[0]

export const nextTask = (tasks: readonly SpeckitTask[]): SpeckitTask | undefined => tasks.find(t => !t.isDone)

// Claude Code names the plugin before a status, so the text starts at the feature; the build count
// shows once, in build's note while it is the current phase.
export function statusLine(b: SpeckitBoard | null): string | undefined {
  if (!b) return undefined
  const now = current(b.phases)
  const progress = `${b.tasks.filter(t => t.isDone).length}/${b.tasks.length}`
  const where = now ? `${GLYPH[now.state]} ${now.id}${now.note ? ` (${now.note})` : ''}` : b.isStandalone ? '✓ ready for the PR' : '✓ verified'
  const count = b.tasks.length && now?.note !== progress ? ` · ${progress} tasks` : ''
  return `${b.feature} · ${where}${count}${b.red ? ` · RED ${b.red}/${b.maxRed}` : ''}`
}

// What the pipeline needs next, as skills/speckit-team/SKILL.md runs it: while building, the next
// open task in tasks.md order, whoever runs; otherwise who is at work, or what to start.
export function nextStep(b: SpeckitBoard, running: readonly string[]): { text: string; task?: SpeckitTask; command?: string } {
  const head = current(b.phases)
  if (!head) return { text: 'ready for the PR' }
  if (head.state === 'failed' && head.note === 'unreadable' && head.id !== 'audit') return { text: `cannot read ${head.id}.md` }
  if (b.isStandalone) return standaloneStep(b, head)
  if (head.id === 'build' && head.state === 'failed') {
    return {
      text: b.isRetryUnreadable
        ? `delete .git/speckit-team/retries/${b.feature}.json`
        : 'retry limit: architect rethinks the task, then re-audit',
    }
  }
  const task = head.id === 'build' ? nextTask(b.tasks) : undefined
  if (task) return { text: `${task.id} ${task.text}`, task }
  const busy = PHASE_ROLES[head.id].find(role => running.includes(role))
  return { text: busy ? `waiting for ${busy}` : idleStep(head) }
}

function standaloneStep(b: SpeckitBoard, head: SpeckitPhase): { text: string; task?: SpeckitTask; command?: string } {
  if (head.id === 'build') {
    const task = nextTask(b.tasks)
    if (!task) return { text: 'tasks.md lists no tasks' }
    if (!b.tasks.some(t => t.isDone)) {
      const command = '/speckit-implement:'
      return { text: `${command} ${task.id} ${task.text}`, task, command }
    }
    return { text: `${task.id} ${task.text}`, task }
  }
  switch (head.id) {
    case 'spec': return { text: head.state === 'todo' ? 'start with /speckit-specify <idea>' : 'review spec.md, then /speckit-plan' }
    case 'plan': return { text: 'run /speckit-plan' }
    default: return { text: 'run /speckit-tasks' }
  }
}

function idleStep(head: SpeckitPhase): string {
  switch (head.id) {
    case 'spec': return head.state === 'todo' ? 'start with /speckit-team <idea>' : 'review spec.md, then plan'
    case 'plan':
    case 'tasks': return 'architect: write plan.md and tasks.md'
    case 'audit':
      return head.state === 'stale' ? 're-audit: spec, plan or tasks changed'
        : head.note === 'unreadable' ? 'verdict unreadable: run spec-auditor again'
          : head.state === 'failed' ? 'route CRITICAL/HIGH findings, then re-audit'
            : 'spec-auditor: audit spec, plan and tasks'
    case 'build': return 'tasks.md lists no tasks'
    case 'verify':
      return head.state === 'stale' ? 're-run spec-gatekeeper: the audit changed'
        : head.state === 'failed' ? 'route the REJECTED reasons, then re-run spec-gatekeeper'
          : 'spec-gatekeeper: check every requirement has a test'
  }
}

// `/speckit-board status`: the board as text, for a session without the pane (a headless run) and for
// the model, which reads a command's answer as well.
export function boardText(b: SpeckitBoard, running: readonly { type: string; startedAt: number }[], now: number, stats?: StatsView): string {
  const lines = [
    statusLine(b) ?? '',
    b.phases.map(p => `${GLYPH[p.state]} ${p.id}`).join(' '),
    `next: ${nextStep(b, running.map(a => a.type)).text}`,
  ]
  if (running.length && !b.isStandalone) lines.push(`running: ${running.map(a => `${a.type} ${since(now - a.startedAt)}`).join(', ')}`)
  if (stats) lines.push(`stats: ${statItems(stats).map(x => x.text).join(' ')}`)
  return lines.join('\n')
}

export type TaskSection = { title: string; done: number; total: number; isOpen: boolean; tasks: SpeckitTask[] }

// A finished section, and one not started past the next task, fold to their title and count.
function section(title: string, list: SpeckitTask[], next: SpeckitTask | undefined, isAllShown: boolean): TaskSection {
  const done = list.filter(t => t.isDone).length
  const isStarted = done > 0 || (next !== undefined && list.includes(next))
  return { title, done, total: list.length, isOpen: isAllShown || (done < list.length && isStarted), tasks: list }
}
export function taskSections(tasks: readonly SpeckitTask[], isAllShown: boolean): TaskSection[] {
  const next = nextTask(tasks)
  return [...new Set(tasks.map(t => t.section))].map(title => section(title, tasks.filter(t => t.section === title), next, isAllShown))
}

// #346: the rows of a task list of `total` rows that a pane with `room` rows left for it shows, as
// [start, end). A list that fits shows whole. A longer one spends one row on the paging buttons, which
// say how many rows are above and below, and shows at least one task row. `offset` is the first row
// the person paged or scrolled to; null follows `focus` (the next task's row), with the row before it
// when there is room for three.
// 014: a feature the Jira module shaped names it on a `**Modules**:` line before the spec's first `## ` heading
// (contracts/module.md C8). Its epic is the spec's title, else the feature's name without its number; its stories
// are the spec's user stories. Anything else, or no spec, is null: the board draws as before (FR-025, FR-026).
export function parseBreakdown(spec: string | null | undefined, feature: string): SpeckitBreakdown | null {
  if (typeof spec !== 'string') return null
  const text = spec.replace(/\r\n/g, '\n')
  const lines = text.split('\n')
  const end = lines.findIndex(l => l.startsWith('## '))
  const line = (end < 0 ? lines : lines.slice(0, end)).map(l => /^\*\*Modules\*\*:(.*)$/.exec(l)?.[1]).find(m => m !== undefined)
  if (!line?.split(',').some(n => n.trim().toLowerCase() === 'jira')) return null
  const title = /^# Feature Specification:[ \t]*(.+?)[ \t]*$/m.exec(text)?.[1]
  const name = feature.split('/').pop() ?? feature
  const stories = [...text.matchAll(/^###[ \t]+User Story[ \t]+(\d+)[ \t]*-[ \t]*(.+?)[ \t]*\(Priority:[ \t]*([^)]+?)[ \t]*\)[ \t]*$/gm)]
    .map(m => ({ id: Number(m[1]), title: m[2] ?? '', priority: m[3] ?? '' }))
  return { epic: title ?? name.replace(/^\d+-/, ''), stories }
}

const rank = (p: string): number => { const n = /^P(\d+)$/i.exec(p.trim()); return n ? Number(n[1]) : Number.MAX_SAFE_INTEGER }
// The task list by story: `Shared work` ([SHARED]) first when it has tasks, then every story by priority and id, then
// `no story` when it has tasks (a task naming no story of the spec, or none). Each folds as taskSections folds.
export function storySections(b: SpeckitBreakdown, tasks: readonly SpeckitTask[], isAllShown: boolean): TaskSection[] {
  const next = nextTask(tasks)
  const ids = new Set(b.stories.map(s => s.id))
  const storyOf = (t: SpeckitTask): number | 'shared' | null => {
    const us = [...t.text.matchAll(/\[US(\d+)\]/g)].map(m => Number(m[1])).find(n => ids.has(n))
    return us ?? (/\[SHARED\]/.test(t.text) ? 'shared' : null)
  }
  const shared = tasks.filter(t => storyOf(t) === 'shared')
  const none = tasks.filter(t => storyOf(t) === null)
  const stories = [...b.stories].sort((x, y) => rank(x.priority) - rank(y.priority) || x.id - y.id)
  return [
    ...(shared.length ? [section('Shared work', shared, next, isAllShown)] : []),
    ...stories.map(s => section(`US${s.id} ${s.title} · ${s.priority}`, tasks.filter(t => storyOf(t) === s.id), next, isAllShown)),
    ...(none.length ? [section('no story', none, next, isAllShown)] : []),
  ]
}

export type TaskWindow = { start: number; end: number; above: number; below: number }
export function taskWindow(total: number, room: number, focus: number, offset: number | null): TaskWindow {
  if (total <= room) return { start: 0, end: total, above: 0, below: 0 }
  const shown = Math.max(1, room - 1)
  const start = Math.max(0, Math.min(total - shown, offset ?? focus - (shown >= 3 ? 1 : 0)))
  return { start, end: start + shown, above: start, below: total - start - shown }
}

export type BandItem =
  | { kind: 'feature' | 'sep' | 'bar' | 'count'; text: string }
  | { kind: 'phase'; text: string; state: SpeckitPhaseState; isHead: boolean }
  | { kind: 'red'; text: string; isLimit: boolean }
  // `room`: the columns it is laid out in, its running time counted as wide as `59m 59s`.
  | { kind: 'agent'; text: string; spin: string; role: string; rest: string; room: number }
  | { kind: 'stat'; part: 'context' | 'tokens' | 'cost' | 'costbar'; text: string; mark: Mark }
  | { kind: 'button'; text: string; key: 'board' | 'clear' | 'hide'; label: string }

type BandVariant = { names: 'all' | 'head' | 'only-head'; bar: number; isHideShown: boolean; isClearShown: boolean; isBoardShown: boolean }

// Richest first; the band draws the first that fits its columns, so it never wraps. The current
// phase stays named in every one: bare glyphs said nothing below 100 columns. The buttons go before
// the other phases' glyphs, `hide` first, then `clear`, then `board`: /speckit-board does what
// `board` does, and beside a docked pane, the band at its narrowest there, the pane is open already.
const VARIANTS: readonly BandVariant[] = [
  { names: 'all', bar: 10, isHideShown: true, isClearShown: true, isBoardShown: true },
  { names: 'head', bar: 10, isHideShown: true, isClearShown: true, isBoardShown: true },
  { names: 'head', bar: 5, isHideShown: true, isClearShown: true, isBoardShown: true },
  { names: 'head', bar: 0, isHideShown: true, isClearShown: true, isBoardShown: true },
  { names: 'head', bar: 0, isHideShown: false, isClearShown: true, isBoardShown: true },
  { names: 'head', bar: 0, isHideShown: false, isClearShown: false, isBoardShown: true },
  { names: 'head', bar: 0, isHideShown: false, isClearShown: false, isBoardShown: false },
  { names: 'only-head', bar: 0, isHideShown: false, isClearShown: false, isBoardShown: false },
]

const TIME_ROOM = '59m 59s'.length

// One gap between items, as the band's Box lays them out; a Button is drawn `[ label ]`. A running
// time counts at its widest, so the band keeps its shape as the seconds grow.
const widthOf = (items: readonly BandItem[]): number =>
  items.reduce((n, item) => n + (item.kind === 'agent' ? item.room : item.text.length), 0) + items.length - 1

export function bandLayout(
  b: SpeckitBoard, running: readonly { type: string; startedAt: number }[], now: number, cols: number,
  stats?: StatsView,
): BandItem[] {
  const head = current(b.phases)
  const named = head ?? b.phases.at(-1)
  const done = b.tasks.filter(t => t.isDone).length
  const all = stats ? statItems(stats) : []
  const layout = (v: BandVariant, parts: readonly StatPart[] = []): BandItem[] => {
    const items: BandItem[] = [{ kind: 'feature', text: `◆ ${b.feature}` }]
    for (const p of b.phases) {
      if (v.names === 'only-head' && p !== named) continue
      const text = v.names === 'all' || p === named ? `${GLYPH[p.state]} ${p.id}` : GLYPH[p.state]
      items.push({ kind: 'phase', text, state: p.state, isHead: p === head })
    }
    if (b.tasks.length) {
      if (v.names !== 'only-head') items.push({ kind: 'sep', text: '│' })
      if (v.bar) items.push({ kind: 'bar', text: bar(done, b.tasks.length, v.bar) })
      items.push({ kind: 'count', text: `${done}/${b.tasks.length}` })
    }
    if (b.red > 0 && !b.isStandalone) items.push({ kind: 'red', text: `RED ${b.red}/${b.maxRed}`, isLimit: b.red >= b.maxRed })
    const shown = all.filter(x => parts.includes(x.part))
    if (shown.length) items.push({ kind: 'sep', text: '│' }, ...shown)
    const [first, ...others] = b.isStandalone ? [] : running
    if (first) {
      const spin = spinnerAt(now)
      const more = others.length ? ` +${others.length}` : ''
      const rest = `${more} ${since(now - first.startedAt)}`
      const room = `${spin} ${first.type}${more} `.length + TIME_ROOM
      items.push({ kind: 'agent', text: `${spin} ${first.type}${rest}`, spin, role: first.type, rest, room })
    }
    if (v.isBoardShown) items.push({ kind: 'button', text: '[ board ]', key: 'board', label: 'board' })
    if (v.isClearShown) items.push({ kind: 'button', text: '[ clear ]', key: 'clear', label: 'clear' })
    if (v.isHideShown) items.push({ kind: 'button', text: '[ hide ]', key: 'hide', label: 'hide' })
    return items
  }
  // contracts/stats-text.md "Band", D5: the stats shed (tokens, cost bar, cost) on the richest variant
  // first. Then, for each set of buttons, its variants with the context alone, then the same variants
  // bare: the context goes before a button does (004's L3 beside a docked pane, #265). Without a view,
  // as before.
  const buttons = (v: BandVariant) => `${v.isBoardShown}${v.isClearShown}${v.isHideShown}`
  const sets = [...new Set(VARIANTS.map(buttons))].map(k => VARIANTS.filter(v => buttons(v) === k))
  const [richest] = VARIANTS
  const layouts = !stats || !richest ? VARIANTS.map(v => layout(v)) : [
    layout(richest, ['context', 'tokens', 'cost', 'costbar']), layout(richest, ['context', 'cost', 'costbar']),
    layout(richest, ['context', 'cost']),
    ...sets.flatMap(set => [...set.map(v => layout(v, ['context'])), ...set.map(v => layout(v))]),
  ]
  return layouts.find(items => widthOf(items) <= cols) ?? layouts.at(-1) ?? []
}

const plural = (n: number, one: string): string => `${n} ${one}${n === 1 ? '' : 's'}`

// The line a clear answers with, and a button toasts.
export function clearText(rows: number, isPaneCleared: boolean, isBandCleared: boolean, running: number): string {
  const what = [rows ? plural(rows, 'agent row') : '', isPaneCleared ? 'the pane' : '', isBandCleared ? 'the band' : ''].filter(Boolean)
  // A toast wraps past about 39 columns: all three drop their `the` (#150).
  const list = what.length === 3 ? `${what[0]}, pane and band` : what.join(' and ')
  const head = list ? `cleared ${list}` : 'nothing to clear'
  return `${head}${running ? `; ${plural(running, 'running agent')} kept` : ''}.`
}

export function clearFailedText(err: unknown): string {
  return `clear failed: ${err instanceof Error ? err.message : String(err)}.`
}

export type Notice = 'not-set-up' | 'no-feature' | 'feature-unreadable' | 'no-folder'

// The folder and each parent, nearest first, with forward slashes and no trailing one; the root is ''
// (POSIX) or the drive (Windows), so `${dir}/.specify` is the path to test.
export function ancestors(cwd: string): string[] {
  let dir = cwd.replace(/\\/g, '/').replace(/\/+$/, '')
  const out: string[] = []
  for (;;) {
    out.push(dir)
    const i = dir.lastIndexOf('/')
    if (i < 0) return out
    dir = dir.slice(0, i)
  }
}

// One line each, contracts/board-text.md N-1 to N-4. `dir` is the repo-relative feature folder.
export function noticeText(n: Notice, dir = ''): string {
  switch (n) {
    case 'not-set-up': return 'Spec Kit is not set up here (no .specify/): specify init sets it up.'
    case 'no-feature': return 'no active feature in .specify/feature.json: /speckit-specify <idea> starts one.'
    case 'feature-unreadable': return 'cannot read .specify/feature.json: /speckit-specify <idea> writes it again.'
    case 'no-folder': return `${dir}, the active feature in .specify/feature.json, does not exist: /speckit-specify <idea> starts one.`
  }
}

// USD per million tokens, https://platform.claude.com/docs/en/about-claude/pricing, 2026-12-22.
// `cacheWrite` is the 5-minute write rate. specs/010-context-cost-stats/data-model.md "Price table".
export type Price = { input: number; cacheWrite: number; cacheRead: number; output: number }
const price = (input: number, cacheWrite: number, cacheRead: number, output: number): Price =>
  ({ input, cacheWrite, cacheRead, output })
export const PRICES: Readonly<Record<string, Price>> = {
  'claude-fable-5-2': price(8, 10, 0.2, 40),
  'claude-mythos-5-2': price(8, 10, 0.2, 40),
  'claude-fable-5-1': price(10, 12.5, 0.25, 50),
  'claude-mythos-5-1': price(10, 12.5, 0.25, 50),
  'claude-fable-5': price(10, 12.5, 1, 50),
  'claude-mythos-5': price(10, 12.5, 1, 50),
  'claude-opus-5-6': price(4, 5, 0.2, 20),
  'claude-opus-5-5': price(4, 5, 0.2, 20),
  'claude-opus-5': price(5, 6.25, 0.5, 25),
  'claude-opus-4-8': price(5, 6.25, 0.5, 25),
  'claude-opus-4-7': price(5, 6.25, 0.5, 25),
  'claude-opus-4-6': price(5, 6.25, 0.5, 25),
  'claude-opus-4-5': price(5, 6.25, 0.5, 25),
  'claude-opus-4-1': price(15, 18.75, 1.5, 75),
  'claude-opus-4': price(15, 18.75, 1.5, 75),
  'claude-sonnet-5-6': price(2, 2.5, 0.1, 10),
  'claude-sonnet-5-5': price(2, 2.5, 0.1, 10),
  'claude-sonnet-5': price(2, 2.5, 0.2, 10),
  'claude-sonnet-4-6': price(3, 3.75, 0.3, 15),
  'claude-sonnet-4-5': price(3, 3.75, 0.3, 15),
  'claude-sonnet-4': price(3, 3.75, 0.3, 15),
  'claude-haiku-5-5': price(0.5, 0.625, 0.05, 2.5),
  'claude-haiku-4-5': price(1, 1.25, 0.1, 5),
  'claude-haiku-3-5': price(0.8, 1, 0.08, 4),
}

// Bedrock's `anthropic.` prefix and `-v1:0` suffix, Vertex's `@20251101` and a dated `-20251101` come
// off; what is left must equal a key, so an unlisted sibling is unpriced, not given a shorter key's rate.
export function priceOf(model: string): Price | undefined {
  const key = model.replace(/^.*?anthropic\./, '').replace(/-v\d+(:\d+)?$/, '').replace(/(@|-)\d{8}$/, '')
  return Object.hasOwn(PRICES, key) ? PRICES[key] : undefined
}

export function estimateUsd(usage: SpeckitUsage): number | undefined {
  const models = Object.entries(usage)
  if (!models.length) return undefined
  let total = 0
  for (const [model, u] of models) {
    const p = priceOf(model)
    if (!p) return undefined
    total += (u.input_tokens * p.input + u.cache_creation_input_tokens * p.cacheWrite
      + u.cache_read_input_tokens * p.cacheRead + u.output_tokens * p.output) / 1_000_000
  }
  return total
}

const COUNTS = ['input_tokens', 'output_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'] as const
const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0

export function addUsage(sum: SpeckitUsage, turn: unknown): SpeckitUsage {
  if (!turn || typeof turn !== 'object') return sum
  const t = turn as Record<string, unknown>
  const model = t['model']
  if (typeof model !== 'string' || !COUNTS.every(k => isCount(t[k]))) return sum
  const before = Object.hasOwn(sum, model) ? sum[model] : undefined
  const next: Record<string, number> = { ...before }
  for (const k of COUNTS) next[k] = (before?.[k] ?? 0) + (t[k] as number)
  return { ...sum, [model]: next as unknown as SpeckitUsage[string] }
}

export const COST_REFERENCE = 5
export const HIGH = 0.8
export const CRITICAL = 0.95
export const NO_STATS: SpeckitStats = { isRead: false, isSubscription: false, usage: {} }
export type Mark = '' | 'high' | 'critical'
export type Meter = { text: string; fill?: number; mark: Mark }
export type StatsView = { context: Meter; detail: string; tokens: string; cost: Meter }

const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const rec = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : undefined

export function readUsage(raw: unknown, before: SpeckitStats): SpeckitStats {
  const r = rec(raw)
  const context = rec(r?.['context'])
  if (!r || !context) return { isRead: false, isSubscription: before.isSubscription, usage: before.usage }
  const limits = Array.isArray(r['rateLimits']) ? r['rateLimits'] as unknown[] : []
  const isSubscription = before.isSubscription
    || limits.some(l => { const k = rec(l)?.['kind']; return k === 'five_hour' || k === 'seven_day' })
  const percent = num(context['percent']), tokens = num(context['tokens']), window = num(context['window'])
  // A context that states none of its figures is not a reading (SC-004).
  if (percent === undefined && tokens === undefined && window === undefined) return { isRead: false, isSubscription, usage: before.usage }
  const out: SpeckitStats = { isRead: true, isSubscription, usage: before.usage }
  const usd = num(rec(r['cost'])?.['usd'])
  if (percent !== undefined) out.percent = percent
  if (tokens !== undefined) out.contextTokens = tokens
  if (window !== undefined) out.window = window
  if (usd !== undefined) out.usd = usd
  return out
}

const markOf = (ratio: number): Mark => (ratio >= CRITICAL ? 'critical' : ratio >= HIGH ? 'high' : '')

export function shortCount(n: number): string {
  if (n < 1000) return String(Math.round(n))
  const tenths = (div: number) => Math.round(n / div)
  if (tenths(100) < 100) return `${(tenths(100) / 10).toFixed(1)}k`
  if (n < 999_950) return `${Math.min(999, tenths(1e3))}k`
  if (tenths(1e5) < 1000) return `${(tenths(1e5) / 10).toFixed(1)}M`
  if (n < 999_950_000) return `${Math.min(999, tenths(1e6))}M`
  return `${(tenths(1e8) / 10).toFixed(1)}B`
}

export function dollars(usd: number): string {
  return usd < 9999.995 ? `$${usd.toFixed(2)}` : `$${shortCount(Math.round(usd))}`
}

// 10 cells, one per whole tenth reached; rounding to 3 decimals first absorbs float error (D10).
export function costBar(fill: number): string {
  const cells = Math.max(0, Math.min(10, Math.floor(Math.round(fill * 1000) / 100)))
  return '█'.repeat(cells) + '░'.repeat(10 - cells)
}

function tokenText(usage: SpeckitUsage): string {
  let input = 0, output = 0
  for (const u of Object.values(usage)) {
    input += u.input_tokens + u.cache_creation_input_tokens + u.cache_read_input_tokens
    output += u.output_tokens
  }
  return `${shortCount(input)} in · ${shortCount(output)} out`
}

export function statsView(s: SpeckitStats): StatsView {
  const spentNothing = s.usd === 0 || (s.usd === undefined && Object.keys(s.usage).length === 0)
  let context: Meter = { text: 'n/a', mark: '' }
  if (s.isRead && s.percent !== undefined) {
    const ratio = s.percent / 100
    context = {
      text: s.percent > 100 ? '>100%' : `${Math.round(s.percent)}%`,
      fill: Math.min(1, Math.max(0, ratio)), mark: markOf(ratio),
    }
  } else if (s.isRead && spentNothing) context = { text: '0%', fill: 0, mark: '' }
  const usd = s.usd ?? estimateUsd(s.usage)
  const cost: Meter = usd === undefined
    ? { text: 'n/a', mark: '' }
    : {
        text: `${dollars(usd)}${s.usd === undefined || s.isSubscription ? ' est.' : ''}`,
        fill: Math.min(1, Math.max(0, usd / COST_REFERENCE)), mark: markOf(usd / COST_REFERENCE),
      }
  const detail = context.fill !== undefined && s.contextTokens !== undefined && s.window !== undefined
    ? `${shortCount(s.contextTokens)} of ${shortCount(s.window)}` : ''
  return { context, detail, tokens: tokenText(s.usage), cost }
}

export function agentStats(usage: SpeckitUsage | undefined): string {
  const usd = usage ? estimateUsd(usage) : undefined
  return usage && usd !== undefined ? `${dollars(usd)} est. · ${tokenText(usage)}` : 'n/a'
}

type StatItem = Extract<BandItem, { kind: 'stat' }>
type StatPart = StatItem['part']

// The four parts of contracts/stats-text.md "Band", shared by the band and the status answer.
function statItems(v: StatsView): StatItem[] {
  const word = (m: Mark) => (m ? ` ${m}` : '')
  const c = v.context
  const items: StatItem[] = [{
    kind: 'stat', part: 'context', mark: c.mark,
    text: c.fill === undefined ? 'context n/a' : `${bar(c.fill, 1, 8)} ${c.text}${word(c.mark)}`,
  }]
  items.push({ kind: 'stat', part: 'tokens', text: v.tokens, mark: '' })
  items.push({ kind: 'stat', part: 'cost', text: v.cost.fill === undefined ? 'cost n/a' : v.cost.text, mark: '' })
  if (v.cost.fill !== undefined) {
    items.push({ kind: 'stat', part: 'costbar', text: `${costBar(v.cost.fill)}${word(v.cost.mark)}`, mark: v.cost.mark })
  }
  return items
}

