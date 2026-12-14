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
// `toast` is said beside the answer once the change is written (M-7 for a note; a prompt's answer is its toast).
export type Change = { memory: SpeckitMemory; answer: string; toast?: string }

// #546: how many times in all one change is tried while another session keeps writing the memory in between.
export const MEMORY_TRIES = 5

// A memory change that could not be kept: refused by the engine, or missed MEMORY_TRIES times in a row.
export class NotKept extends Error {}

// What `apply` made of the memory just read: text to write and the answer once it lands, an answer with
// nothing to write, or an answer for a file that read as unreadable (maybe caught mid-write).
export type Attempt<T> = { write: string; done: T } | { done: T } | { unreadable: T }

type VersionedIo = {
  // The file's version, 0 when it is absent; undefined when the engine gives none.
  version: () => Promise<number | undefined>
  // True when the write landed; false when the file no longer stood at `ifVersion` (a miss). Rejects with
  // NotKept when refused. With `ifVersion` undefined it writes plainly.
  write: (text: string, ifVersion: number | undefined) => Promise<boolean>
}

// #546's write. The version is read before the file, so a write landing between the two is a miss too. On a
// miss the file is read and the change applied again, at most MEMORY_TRIES times in all, then NotKept. A file
// that reads as unreadable while its version moved is read again within the same tries, since the types say a
// reader can find a file part written. Answers the answer, and whether a write landed.
export async function keepAtVersion<T>(io: VersionedIo, apply: () => Promise<Attempt<T>>): Promise<{ value: T; wrote: boolean }> {
  for (let attempt = 1; ; attempt++) {
    const version = await io.version()
    const made = await apply()
    if ('unreadable' in made) {
      if (attempt < MEMORY_TRIES && version !== undefined && (await io.version()) !== version) continue
      return { value: made.unreadable, wrote: false }
    }
    if (!('write' in made)) return { value: made.done, wrote: false }
    if (await io.write(made.write, version)) return { value: made.done, wrote: true }
    if (attempt >= MEMORY_TRIES) throw new NotKept(`another session held or changed it ${MEMORY_TRIES} times in a row`)
  }
}

// The version a `$.fs.stat` gives, for keepAtVersion: 0 when it rejects for a missing file (its message ends
// ` failed: ENOENT`), undefined when it gives none, rejects otherwise, or the path is a link (a conditional
// write refuses a link, a plain one follows it).
export async function statVersion(stat: () => Promise<{ version?: number; isLink?: boolean }>): Promise<number | undefined> {
  try {
    const found = await stat()
    return found.isLink ? undefined : found.version
  } catch (err) {
    return /ENOENT$/.test(err instanceof Error ? err.message : String(err)) ? 0 : undefined
  }
}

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

export function memoryNoticeText(n: MemoryNotice | 'no-place' | 'git-silent', file: string): string {
  if (n === 'no-place') return 'no memory here: not a git repository, and none of CLAUDE_CONFIG_DIR, USERPROFILE or HOME is set to find the Claude Code config folder.'
  if (n === 'git-silent') return 'no memory here: this folder is in a git repository, but git gave no .git folder for it (not installed, timed out, or refused the repository); the board asks again at the next session start.'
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
  const lost = room.lost
  return {
    memory: { ...m, next: m.next + 1, notes: [...room.list, n] },
    answer: `pinned ${n.id}.`,
    ...(lost ? { toast: `memory full: dropped open ${lost.id} "${lost.text}"` } : {}),
  }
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
// CLAUDE_CONFIG_DIR, else USERPROFILE/.claude, else HOME/.claude. USERPROFILE before HOME because on Windows
// Claude Code's home is USERPROFILE (Node's os.homedir() ignores HOME there), and a Git Bash HOME may differ;
// elsewhere USERPROFILE is unset. Null when none is set.
// A drive letter, or a UNC path with either slash (`ancestors()` in model.ts gives `//server/share`).
const isWindowsPath = (p: string) => /^[A-Za-z]:|^\\\\|^\/\/[^/]/.test(p)
// Forward slashes for a Windows path only (a backslash is an ordinary character in a POSIX name), no trailing slash.
const slashed = (p: string) => (isWindowsPath(p) ? p.replace(/\\/g, '/') : p).replace(/(?<=.)\/+$/, '')
export function configDirOf(env: { claudeConfigDir?: string, home?: string, userProfile?: string }): string | null {
  if (env.claudeConfigDir) return slashed(env.claudeConfigDir)
  const home = env.userProfile || env.home
  return home ? `${slashed(home).replace(/\/$/, '')}/.claude` : null
}

// The folder's memory file and the file beside it that names the folder, which the cleanup reads. The name
// is the first 16 hex digits of the SHA-256 of the folder's path; a Windows path is compared with forward
// slashes and in lower case, as Windows compares names, so C:\Users\Me and c:/users/me share one memory.
export async function memoryFileFor(configDir: string, folder: string): Promise<{ file: string, sidecar: string }> {
  const key = isWindowsPath(folder) ? slashed(folder).toLowerCase() : slashed(folder)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  const name = [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 16)
  const dir = `${configDir}/speckit-board/memory`
  return { file: `${dir}/${name}.json`, sidecar: `${dir}/${name}.folder` }
}

// The folder above, for the cleanup's check; null for a drive root, a child of / and a relative name, which
// the cleanup never removes. A drive's top folder has the drive root as parent (`C:/x` gives `C:/`, not the
// drive-relative `C:`).
export function parentFolder(folder: string): string | null {
  const cut = folder.lastIndexOf('/')
  if (cut <= 0 || cut === folder.length - 1) return null
  const parent = folder.slice(0, cut)
  return /^[A-Za-z]:$/.test(parent) ? `${parent}/` : parent
}

export const MAX_FOLDERS_CHECKED = 20

type MemoryDirIo = {
  list: (dir: string) => Promise<readonly { name: string }[]>
  read: (path: string) => Promise<string>
  exists: (path: string) => Promise<boolean>
  remove: (path: string) => Promise<void>
}

// #548's cleanup rule. A memory is removed, with its folder file, only when all of these hold: the folder file
// names a folder whose memory is this very file (a truncated or edited folder file never matches); that
// folder is gone; the folder above it exists and is not empty (an unplugged drive, or a mount point left
// empty by an unmounted volume, keeps it). Any read, check or removal that fails keeps it; a memory that
// could not be removed keeps its folder file, so the next start tries again. An engine with no remove
// (Claude Code before 2.1.333) therefore removes nothing. Checks at most MAX_FOLDERS_CHECKED folder files a
// call, starting at `from` (mod the count) so that live folders listed first do not hide gone ones for
// ever. Answers the paths removed; never throws.
export async function forgetGoneFolders(configDir: string, io: MemoryDirIo, from = 0): Promise<string[]> {
  const dir = `${configDir}/speckit-board/memory`
  const removed: string[] = []
  let names: string[]
  try { names = (await io.list(dir)).map(n => n.name).filter(n => n.endsWith('.folder')).sort() } catch { return removed }
  const first = names.length ? ((from % names.length) + names.length) % names.length : 0
  const turn = [...names.slice(first), ...names.slice(0, first)].slice(0, MAX_FOLDERS_CHECKED)
  for (const name of turn) {
    try {
      const sidecar = `${dir}/${name}`
      const folder = (await io.read(sidecar)).replace(/\r?\n$/, '')
      if (!folder || (await memoryFileFor(configDir, folder)).sidecar !== sidecar) continue
      const parent = parentFolder(slashed(folder))
      if (!parent || await io.exists(folder) || !(await io.exists(parent)) || (await io.list(parent)).length === 0) continue
      const memory = sidecar.replace(/\.folder$/, '.json')
      try { await io.remove(memory); removed.push(memory) } catch {
        if (await io.exists(memory)) continue
      }
      await io.remove(sidecar)
      removed.push(sidecar)
    } catch { /* kept; checked again at the next start */ }
  }
  return removed
}
