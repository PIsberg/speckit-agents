import type { SpeckitMemory, SpeckitNote, SpeckitPrompt } from '../types'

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

export function memoryNoticeText(n: MemoryNotice | 'no-git', file: string): string {
  if (n === 'no-git') return "no memory here: the board keeps it in a git repository's .git folder."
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
