import type { SpeckitMemory, SpeckitMemoryView, SpeckitNote, SpeckitPrompt } from '../types'
import { since } from './model'

// 013-board-standalone-memory: the board's memory as pure functions on the memory just read. The file
// is read and written in register.tsx; nothing here touches it.

export const MEMORY_VERSION = 1
export const MAX_PROMPTS = 200
export const MAX_NOTES = 50
const MAX_FIRST_LINE = 120
const MAX_NOTE = 200

export const EMPTY_MEMORY: SpeckitMemory = { version: MEMORY_VERSION, history: false, next: 1, prompts: [], notes: [] }

export type MemoryNotice = { kind: 'unreadable' } | { kind: 'version'; version: unknown }
export type Change = { memory: SpeckitMemory; answer: string }

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

const isPrompt = (v: unknown): boolean =>
  isObject(v) && typeof v.id === 'string' && /^p\d+$/.test(v.id) && isNumber(v.at)
  && typeof v.text === 'string' && v.text.length <= MAX_FIRST_LINE && !/[\r\n]/.test(v.text)
  && (v.status === 'open' || v.status === 'done' || v.status === 'dropped')
  && (v.feature === undefined || typeof v.feature === 'string')

const isNote = (v: unknown): boolean =>
  isObject(v) && typeof v.id === 'string' && /^n\d+$/.test(v.id) && isNumber(v.at)
  && typeof v.text === 'string' && v.text.length >= 1 && v.text.length <= MAX_NOTE
  && (v.status === 'open' || v.status === 'done')

const emptyMemory = (): SpeckitMemory => ({ ...EMPTY_MEMORY, prompts: [], notes: [] })

export function parseMemory(text: string | null | undefined): { memory: SpeckitMemory } | { notice: MemoryNotice } {
  if (text === null || text === undefined) return { memory: emptyMemory() }
  const unreadable = { notice: { kind: 'unreadable' } as MemoryNotice }
  let v: unknown
  try { v = JSON.parse(text) } catch { return unreadable }
  if (!isObject(v)) return unreadable
  if (v.version !== MEMORY_VERSION) {
    return isNumber(v.version) ? { notice: { kind: 'version', version: v.version } } : unreadable
  }
  if (typeof v.history !== 'boolean' || !isNumber(v.next)) return unreadable
  if (!Array.isArray(v.prompts) || v.prompts.length > MAX_PROMPTS || !v.prompts.every(isPrompt)) return unreadable
  if (!Array.isArray(v.notes) || v.notes.length > MAX_NOTES || !v.notes.every(isNote)) return unreadable
  return { memory: v as unknown as SpeckitMemory }
}

export function memoryNoticeText(n: MemoryNotice | 'no-place', file: string): string {
  if (n === 'no-place') return 'no memory here: not a git repository, and none of CLAUDE_CONFIG_DIR, HOME or USERPROFILE is set to find the Claude Code config folder.'
  if (n.kind === 'version') {
    return `memory not read: ${file} is version ${String(n.version)}, this board reads version 1; it is left as it is.`
  }
  return `memory not read: ${file} cannot be read; /speckit-board forget starts it over.`
}

export function firstLine(text: string): string {
  const line = text.split('\n').map(l => l.trim()).find(l => l !== '') ?? ''
  return line.slice(0, MAX_FIRST_LINE)
}

const KEPT_ORIGINS = ['composer', 'bridge', 'sdk']

export function isRecorded(e: unknown): boolean {
  if (!isObject(e) || typeof e.text !== 'string' || e.text.trim() === '') return false
  if (e.command !== undefined || e.isMeta) return false
  return isObject(e.origin) && typeof e.origin.kind === 'string' && KEPT_ORIGINS.includes(e.origin.kind)
}

// Room for one more: the oldest done or dropped entry goes, else the oldest open one (returned as lost).
function makeRoom<T extends { id: string; status: string }>(list: T[], max: number): { list: T[]; lost?: T } {
  if (list.length < max) return { list }
  const at = list.findIndex(x => x.status !== 'open')
  const i = at === -1 ? 0 : at
  return { list: list.filter((_, j) => j !== i), lost: at === -1 ? list[0] : undefined }
}

export function addPrompt(m: SpeckitMemory, text: string, at: number, feature?: string): Change {
  const room = makeRoom<SpeckitPrompt>(m.prompts, MAX_PROMPTS)
  const p: SpeckitPrompt = { id: `p${m.next}`, at, text: firstLine(text), status: 'open' }
  if (feature) p.feature = feature
  const lost = room.lost
  return {
    memory: { ...m, next: m.next + 1, prompts: [...room.list, p] },
    answer: lost ? `memory full: dropped open ${lost.id} "${lost.text}"` : '',
  }
}

export function setStatus(m: SpeckitMemory, id: string, status: string): Change {
  const isPromptId = /^p\d+$/.test(id)
  const entry = isPromptId ? m.prompts.find(p => p.id === id) : m.notes.find(n => n.id === id)
  if (!entry) return { memory: m, answer: `no entry ${id}.` }
  const ok = isPromptId ? ['open', 'done', 'dropped'] : ['open', 'done']
  if (!ok.includes(status)) return { memory: m, answer: 'a prompt takes open, done or dropped; a note takes open or done.' }
  const memory = isPromptId
    ? { ...m, prompts: m.prompts.map(p => (p.id === id ? { ...p, status: status as SpeckitPrompt['status'] } : p)) }
    : { ...m, notes: m.notes.map(n => (n.id === id ? { ...n, status: status as SpeckitNote['status'] } : n)) }
  return { memory, answer: `${id} ${status}.` }
}

export function pinNote(m: SpeckitMemory, text: string, at: number): Change {
  const t = text.trim()
  if (t === '') return { memory: m, answer: 'note what? /speckit-board note <text>' }
  if (t.length > MAX_NOTE) return { memory: m, answer: `a note is at most ${MAX_NOTE} characters; this one has ${t.length}.` }
  const room = makeRoom<SpeckitNote>(m.notes, MAX_NOTES)
  const n: SpeckitNote = { id: `n${m.next}`, at, text: t, status: 'open' }
  return { memory: { ...m, next: m.next + 1, notes: [...room.list, n] }, answer: `pinned ${n.id}.` }
}

export function removeNote(m: SpeckitMemory, id: string): Change {
  if (!m.notes.some(n => n.id === id)) return { memory: m, answer: `no note ${id}.` }
  return { memory: { ...m, notes: m.notes.filter(n => n.id !== id) }, answer: `unpinned ${id}.` }
}

export function forgetAll(m: SpeckitMemory | null): Change {
  if (m === null) return { memory: emptyMemory(), answer: 'forgot the unreadable memory.' }
  return {
    memory: { ...m, prompts: [], notes: [] },
    answer: `forgot ${m.prompts.length} prompts and ${m.notes.length} notes.`,
  }
}

// The on answer ends with the file's path, which only the caller knows: it replaces `<file>`.
export function setHistory(m: SpeckitMemory, isOn: boolean): Change {
  return {
    memory: { ...m, history: isOn },
    answer: isOn
      ? 'history on: the first line of each prompt is kept in <file>.'
      : 'history off: no more prompts are kept; /speckit-board forget deletes the ones that are.',
  }
}

export const TIPS_LINE = 'tips: Claude Code passes its tips to no plugin, so the board keeps none.'
export const HISTORY_OFF_LINE = 'history is off: /speckit-board history on keeps the first line of each prompt here.'
export const NO_PROMPT_LINE = 'no prompt kept yet'

export type MemoryRow =
  | { kind: 'section' | 'line'; text: string }
  | { kind: 'prompt' | 'note'; id: string; status: string; text: string }

const GLYPH: Record<string, string> = { open: '○', done: '✓', dropped: '–' }

// The rows between the title and the tips line (M-4, M-5), newest first; empty for an unusable memory.
// A prompt's feature progress is drawn after its text when the poll has read that feature's tasks.md.
export function memoryRows(view: SpeckitMemoryView, now: number): MemoryRow[] {
  const m = view.memory
  if (!m) return []
  const rows: MemoryRow[] = []
  if (m.notes.length > 0) {
    rows.push({ kind: 'section', text: 'Notes' })
    for (const n of [...m.notes].reverse()) {
      rows.push({ kind: 'note', id: n.id, status: n.status, text: `${GLYPH[n.status]} ${n.id}  ${n.text}` })
    }
  }
  rows.push({ kind: 'section', text: 'Prompts' })
  if (!m.history) rows.push({ kind: 'line', text: HISTORY_OFF_LINE })
  else if (m.prompts.length === 0) rows.push({ kind: 'line', text: NO_PROMPT_LINE })
  for (const p of [...m.prompts].reverse()) {
    const tasks = p.feature ? view.progress[p.feature] : undefined
    const after = p.feature && tasks ? `  ${p.feature.split('/').pop()} ${tasks.done}/${tasks.total}` : ''
    rows.push({ kind: 'prompt', id: p.id, status: p.status, text: `${GLYPH[p.status]} ${p.id}  ${since(now - p.at)} ago  ${p.text}${after}` })
  }
  return rows
}

// C-1's answer: the pane's lines, one a line; the notice alone for an unusable memory.
export function memoryText(view: SpeckitMemoryView, now: number): string {
  if (!view.memory) return view.notice
  return ['MEMORY', ...memoryRows(view, now).map(r => r.text), TIPS_LINE].join('\n')
}

const RESUME_TAIL = '/speckit-board memory'

// 013 R-1 to R-4: the one row the band draws from session start to the first prompt. A notice stands in
// for it when the memory cannot be read; nothing open and no feature draws nothing. The caller cuts it
// to the band's width.
export function resumeLine(view: SpeckitMemoryView, feature: string | undefined, step: string | undefined): string | undefined {
  const m = view.memory
  if (!m) return view.notice || undefined
  const open = m.history ? m.prompts.filter(p => p.status === 'open') : []
  if (open.length === 0 && !feature) return undefined
  const parts = ['resume']
  if (m.history) parts.push(`${open.length} open`)
  if (open.length > 0) parts.push(`"${open[open.length - 1]!.text}"`)
  parts.push(feature ? (step ? `${feature} next ${step}` : feature) : 'no feature')
  parts.push(RESUME_TAIL)
  return parts.join(' · ')
}

// #548: outside a git repository the memory is a file per folder under the Claude Code config folder:
// CLAUDE_CONFIG_DIR, else HOME/.claude, else USERPROFILE/.claude (Windows). Null when none is set.
const slashed = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')
export function configDirOf(env: { claudeConfigDir?: string, home?: string, userProfile?: string }): string | null {
  if (env.claudeConfigDir) return slashed(env.claudeConfigDir)
  const home = env.home || env.userProfile
  return home ? `${slashed(home)}/.claude` : null
}

// The folder's memory file and the file beside it that names the folder, which the cleanup reads. The name
// is the first 16 hex digits of the SHA-256 of the folder's path, with forward slashes and a lower-case
// drive letter, so C:\x and c:/x share one memory.
export async function memoryFileFor(configDir: string, folder: string): Promise<{ file: string, sidecar: string }> {
  const key = slashed(folder).replace(/^([A-Za-z]):/, (_, d: string) => `${d.toLowerCase()}:`)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  const name = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16)
  const dir = `${configDir}/speckit-board/memory`
  return { file: `${dir}/${name}.json`, sidecar: `${dir}/${name}.folder` }
}

export const MAX_FOLDERS_CHECKED = 20

type MemoryDirIo = {
  list: (dir: string) => Promise<readonly { name: string }[]>
  read: (path: string) => Promise<string>
  exists: (path: string) => Promise<boolean>
  remove: (path: string) => Promise<void>
}

// #548's cleanup rule: a memory whose folder is gone while the folder above it is still there is removed,
// with its folder file. A gone parent (an unplugged drive, a share not mounted) keeps it, and so does any
// read or check that fails. An engine with no remove (Claude Code before 2.1.333) removes nothing. Checks
// at most MAX_FOLDERS_CHECKED folders a call; answers the paths removed, and never throws.
export async function forgetGoneFolders(dir: string, io: MemoryDirIo): Promise<string[]> {
  const removed: string[] = []
  let names: readonly { name: string }[]
  try { names = await io.list(dir) } catch { return removed }
  const folders = names.map(n => n.name).filter(n => n.endsWith('.folder')).slice(0, MAX_FOLDERS_CHECKED)
  for (const name of folders) {
    try {
      const folder = slashed((await io.read(`${dir}/${name}`)).trim())
      if (!folder) continue
      const parent = folder.slice(0, folder.lastIndexOf('/'))
      if (!parent || await io.exists(folder) || !(await io.exists(parent))) continue
      const stem = `${dir}/${name.slice(0, -'.folder'.length)}`
      // The memory first: a folder file left alone is checked again at the next start.
      for (const path of [`${stem}.json`, `${stem}.folder`]) {
        try { await io.remove(path); removed.push(path) } catch (err) { if (err instanceof TypeError) throw err }
      }
    } catch (err) {
      if (err instanceof TypeError) return removed
    }
  }
  return removed
}
