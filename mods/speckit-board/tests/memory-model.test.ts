import { expect, test } from 'claude-code/testing'

import {
  EMPTY_MEMORY, MEMORY_VERSION, addPrompt, configDirOf, firstLine, forgetAll, forgetGoneFolders, isRecorded, memoryFileFor,
  MEMORY_TRIES, NotKept, keepAtVersion, memoryNoticeText, parentFolder, parseMemory, pinNote, removeNote, setHistory, setStatus, statVersion,
} from '../hooks/memory'

// 013-board-standalone-memory: the memory's rules, as pure functions on the memory just read.
// The shapes are data-model.md's; the types in types/index.d.ts are a stub until T001 is finished, so
// the tests read the memory through their own loose shape.
type P = { id: string, at: number, text: string, status: string, feature?: string }
type N = { id: string, at: number, text: string, status: string }
type M = { version: number, history: boolean, next: number, prompts: P[], notes: N[] }

const raw = (m: Partial<M> = {}): M => ({ version: 1, history: true, next: 1, prompts: [], notes: [], ...m })
const memoryOf = (m: M) => {
  const r = parseMemory(JSON.stringify(m))
  if (!('memory' in r)) throw new Error(`the test's own memory does not parse: ${JSON.stringify(r)}`)
  return r.memory as unknown as M
}
const prompts = (n: number, status: (i: number) => string = () => 'open') =>
  Array.from({ length: n }, (_, i): P => ({ id: `p${i + 1}`, at: 1000 + i, text: `prompt ${i + 1}`, status: status(i) }))
const notes = (n: number, status: (i: number) => string = () => 'open') =>
  Array.from({ length: n }, (_, i): N => ({ id: `n${i + 1}`, at: 1000 + i, text: `note ${i + 1}`, status: status(i) }))
const as = (c: { memory: unknown, answer: string }) => ({ memory: c.memory as unknown as M, answer: c.answer })

test('013 FR-017 the memory carries version 1 and the empty memory is the one a missing file reads as', () => {
  expect(MEMORY_VERSION).toBe(1)
  expect(EMPTY_MEMORY as unknown).toEqual({ version: 1, history: false, next: 1, prompts: [], notes: [] })
})

test('013 FR-001 the first line: CRLF, leading blank lines, trimmed', () => {
  expect(firstLine('fix the band\r\nthen the pane')).toBe('fix the band')
  expect(firstLine('fix the band\nthen the pane')).toBe('fix the band')
  expect(firstLine('\n\r\n   \nfix the band\nmore')).toBe('fix the band')
  expect(firstLine('   spaced out  \n')).toBe('spaced out')
})

test('013 FR-001 the first line is cut at 120 characters: 120 stay, 121 lose the last', () => {
  expect(firstLine('a'.repeat(120))).toBe('a'.repeat(120))
  expect(firstLine('a'.repeat(121))).toBe('a'.repeat(120))
  expect(firstLine(`${'b'.repeat(300)}\nsecond`)).toBe('b'.repeat(120))
})

test('013 FR-001 a prompt is kept open, with its time, first line and feature, and takes the next id', () => {
  const m = memoryOf(raw({ next: 7 }))
  const { memory } = as(addPrompt(m as never, 'fix the band\r\nsecond line', 5000, 'specs/013-board-standalone-memory'))
  expect(memory.prompts).toEqual([{ id: 'p7', at: 5000, text: 'fix the band', status: 'open', feature: 'specs/013-board-standalone-memory' }])
  expect(memory.next).toBe(8)
  expect(memory.history).toBe(true)
  expect(JSON.stringify(memory)).not.toContain('second line')
})

test('013 FR-001 FR-003 a prompt with no active feature has no feature field, and ids are shared with notes and never reused', () => {
  let m = memoryOf(raw())
  m = as(addPrompt(m as never, 'one', 1)).memory
  expect('feature' in m.prompts[0]!).toBe(false)
  m = as(pinNote(m as never, 'a note', 2)).memory
  m = as(addPrompt(m as never, 'two', 3)).memory
  expect(m.prompts.map(p => p.id)).toEqual(['p1', 'p3'])
  expect(m.notes.map(n => n.id)).toEqual(['n2'])
  m = as(removeNote(m as never, 'n2')).memory
  m = as(addPrompt(m as never, 'three', 4)).memory
  expect(m.prompts.map(p => p.id)).toEqual(['p1', 'p3', 'p4'])
})

test('013 FR-004 C-4 a prompt takes open, done and dropped, a note open and done', () => {
  const m = memoryOf(raw({ prompts: prompts(2), notes: notes(1), next: 4 }))
  let c = as(setStatus(m as never, 'p1', 'done'))
  expect(c.answer).toBe('p1 done.')
  expect(c.memory.prompts.map(p => p.status)).toEqual(['done', 'open'])
  c = as(setStatus(c.memory as never, 'p1', 'dropped'))
  expect(c.answer).toBe('p1 dropped.')
  expect(c.memory.prompts[0]?.status).toBe('dropped')
  c = as(setStatus(c.memory as never, 'p1', 'open'))
  expect(c.memory.prompts[0]?.status).toBe('open')
  c = as(setStatus(c.memory as never, 'n1', 'done'))
  expect(c.answer).toBe('n1 done.')
  expect(c.memory.notes[0]?.status).toBe('done')
  c = as(setStatus(c.memory as never, 'n1', 'open'))
  expect(c.memory.notes[0]?.status).toBe('open')
})

test('013 FR-004 C-4 a refused mark answers its reason and returns the memory it was given', () => {
  const m = memoryOf(raw({ prompts: prompts(1), notes: notes(1), next: 3 }))
  const take = 'a prompt takes open, done or dropped; a note takes open or done.'
  for (const [id, status, answer] of [
    ['p9', 'done', 'no entry p9.'],
    ['n9', 'done', 'no entry n9.'],
    ['p1', 'tried', take],
    ['n1', 'dropped', take],
  ] as const) {
    const c = setStatus(m as never, id, status)
    expect(c.answer).toBe(answer)
    expect(c.memory as unknown).toBe(m)
  }
})

test('013 FR-009 C-5 a note of 200 characters is pinned, 201 is refused with its length', () => {
  const m = memoryOf(raw({ next: 4 }))
  const ok = as(pinNote(m as never, 'n'.repeat(200), 9000))
  expect(ok.answer).toBe('pinned n4.')
  expect(ok.memory.notes).toEqual([{ id: 'n4', at: 9000, text: 'n'.repeat(200), status: 'open' }])
  expect(ok.memory.next).toBe(5)
  const long = pinNote(m as never, 'n'.repeat(201), 9000)
  expect(long.answer).toBe('a note is at most 200 characters; this one has 201.')
  expect(long.memory as unknown).toBe(m)
})

test('013 FR-009 C-5 a blank note is refused, a pinned one is trimmed', () => {
  const m = memoryOf(raw())
  for (const text of ['', '   ', '\n\t ']) {
    const c = pinNote(m as never, text, 1)
    expect(c.answer).toBe('note what? /speckit-board note <text>')
    expect(c.memory as unknown).toBe(m)
  }
  expect(as(pinNote(m as never, '  remember the load test \n', 1)).memory.notes[0]?.text).toBe('remember the load test')
})

test('013 FR-009 C-6 US4-2 an unpinned note is removed and its text is gone from the memory', () => {
  const m = memoryOf(raw({
    prompts: prompts(1),
    notes: [{ id: 'n2', at: 1, text: 'secret plan', status: 'open' }, { id: 'n3', at: 2, text: 'other', status: 'open' }],
    next: 4,
  }))
  const c = as(removeNote(m as never, 'n2'))
  expect(c.answer).toBe('unpinned n2.')
  expect(c.memory.notes.map(n => n.id)).toEqual(['n3'])
  expect(JSON.stringify(c.memory)).not.toContain('secret plan')
  for (const id of ['n9', 'p1']) {
    const r = removeNote(m as never, id)
    expect(r.answer).toBe(`no note ${id}.`)
    expect(r.memory as unknown).toBe(m)
  }
})

test('013 FR-011 C-7 forget deletes every prompt and note, keeps the history setting and the id counter', () => {
  const m = memoryOf(raw({
    history: true, next: 9,
    prompts: [{ id: 'p1', at: 1, text: 'my password is hunter2', status: 'done' }, ...prompts(2).map((p, i) => ({ ...p, id: `p${i + 2}` }))],
    notes: [{ id: 'n5', at: 1, text: 'pinned secret', status: 'open' }, { id: 'n6', at: 2, text: 'second', status: 'done' }],
  }))
  const c = as(forgetAll(m as never))
  expect(c.answer).toBe('forgot 3 prompts and 2 notes.')
  expect(c.memory).toEqual({ version: 1, history: true, next: 9, prompts: [], notes: [] })
  expect(JSON.stringify(c.memory)).not.toMatch(/hunter2|pinned secret/)
})

test('013 FR-011 FR-017 C-8 forget on an unreadable memory writes the empty one, with the history off', () => {
  const c = as(forgetAll(null))
  expect(c.answer).toBe('forgot the unreadable memory.')
  expect(c.memory).toEqual({ version: 1, history: false, next: 1, prompts: [], notes: [] })
})

test('013 FR-002 C-2 C-3 the history is switched and the entries stay', () => {
  const m = memoryOf(raw({ history: false, prompts: prompts(2), notes: notes(1), next: 4 }))
  const on = as(setHistory(m as never, true))
  expect(on.memory.history).toBe(true)
  expect(on.answer).toMatch(/^history on: the first line of each prompt is kept in /)
  expect(on.memory.prompts).toEqual(m.prompts)
  expect(on.memory.notes).toEqual(m.notes)
  const off = as(setHistory(on.memory as never, false))
  expect(off.memory.history).toBe(false)
  expect(off.answer).toBe('history off: no more prompts are kept; /speckit-board forget deletes the ones that are.')
  expect(off.memory.prompts).toEqual(m.prompts)
  expect(off.memory.notes).toEqual(m.notes)
})

test('013 FR-012 US1-5 at 200 prompts the oldest done or dropped one goes, not an open one', () => {
  const m = memoryOf(raw({ prompts: prompts(200, i => (i === 3 ? 'dropped' : i === 10 ? 'done' : 'open')), next: 201 }))
  const c = as(addPrompt(m as never, 'the 201st', 9000))
  expect(c.memory.prompts).toHaveLength(200)
  expect(c.memory.prompts.some(p => p.id === 'p4')).toBe(false)
  expect(c.memory.prompts.some(p => p.id === 'p11')).toBe(true)
  expect(c.memory.prompts.at(-1)?.text).toBe('the 201st')
  expect(c.answer).not.toMatch(/^memory full/)
})

test('013 FR-012 US1-5 D5 M-7 at 200 open prompts the oldest open one goes and the answer names it', () => {
  const m = memoryOf(raw({ prompts: prompts(200), next: 201 }))
  const c = as(addPrompt(m as never, 'the 201st', 9000))
  expect(c.memory.prompts).toHaveLength(200)
  expect(c.memory.prompts[0]?.id).toBe('p2')
  expect(c.memory.prompts.at(-1)?.text).toBe('the 201st')
  expect(c.answer).toBe('memory full: dropped open p1 "prompt 1"')
})

test('013 FR-012 US1-5 a prompt under the limit drops nothing', () => {
  const m = memoryOf(raw({ prompts: prompts(199), next: 200 }))
  const c = as(addPrompt(m as never, 'the 200th', 9000))
  expect(c.memory.prompts).toHaveLength(200)
  expect(c.memory.prompts[0]?.id).toBe('p1')
})

test('013 FR-012 at 50 notes the oldest done one goes, and with all open the oldest open one', () => {
  const withDone = memoryOf(raw({ notes: notes(50, i => (i === 7 ? 'done' : 'open')), next: 51 }))
  const a = as(pinNote(withDone as never, 'the 51st', 9000))
  expect(a.memory.notes).toHaveLength(50)
  expect(a.memory.notes.some(n => n.id === 'n8')).toBe(false)
  expect(a.memory.notes.some(n => n.id === 'n1')).toBe(true)
  expect(a.memory.notes.at(-1)?.text).toBe('the 51st')
  const allOpen = memoryOf(raw({ notes: notes(50), next: 51 }))
  const b = as(pinNote(allOpen as never, 'the 51st', 9000))
  expect(b.memory.notes).toHaveLength(50)
  expect(b.memory.notes[0]?.id).toBe('n2')
  expect(b.memory.notes.at(-1)?.text).toBe('the 51st')
})

test('013 FR-012 D5 M-7 at 50 open notes the change carries the toast that names the one dropped; a done one goes unsaid', () => {
  const allOpen = memoryOf(raw({ notes: notes(50), next: 51 }))
  const b = pinNote(allOpen as never, 'the 51st', 9000)
  expect(b.answer).toBe('pinned n51.')
  expect(b.toast).toBe('memory full: dropped open n1 "note 1"')
  const withDone = memoryOf(raw({ notes: notes(50, i => (i === 7 ? 'done' : 'open')), next: 51 }))
  expect(pinNote(withDone as never, 'the 51st', 9000).toast).toBeUndefined()
  expect(pinNote(memoryOf(raw({ notes: notes(49), next: 50 })) as never, 'the 50th', 9000).toast).toBeUndefined()
})

test('013 FR-017 a missing file reads as the empty memory, with no notice', () => {
  for (const text of [null, undefined]) expect(parseMemory(text)).toEqual({ memory: { version: 1, history: false, next: 1, prompts: [], notes: [] } })
})

test('013 FR-017 a file that is empty, not JSON or not an object is M-1', () => {
  for (const text of ['', '  \n', '{not json', '[]', 'null', '42', '"x"']) {
    expect(parseMemory(text)).toEqual({ notice: { kind: 'unreadable' } })
  }
})

test('013 FR-017 a version other than 1 is M-2 and names the version', () => {
  expect(parseMemory(JSON.stringify(raw({ version: 2 })))).toEqual({ notice: { kind: 'version', version: 2 } })
  expect(parseMemory(JSON.stringify(raw({ version: 0 })))).toEqual({ notice: { kind: 'version', version: 0 } })
})

test('013 FR-017 a version 1 file in the rules is read back as it is written', () => {
  const m = raw({
    history: true, next: 14,
    prompts: [{ id: 'p12', at: 1764400000000, text: 'fix the band width', status: 'open', feature: 'specs/013-board-standalone-memory' }, { id: 'p13', at: 2, text: 'x'.repeat(120), status: 'dropped' }],
    notes: [{ id: 'n3', at: 3, text: 'y'.repeat(200), status: 'done' }],
  })
  expect(parseMemory(JSON.stringify(m))).toEqual({ memory: m })
})

test('013 FR-017 a field outside the rules makes the whole file M-1', () => {
  const good = prompts(1)[0]!
  const goodNote = notes(1)[0]!
  const bad: [string, Partial<M>][] = [
    ['prompt status', { prompts: [{ ...good, status: 'tried' }] }],
    ['prompt id', { prompts: [{ ...good, id: 'x1' }] }],
    ['prompt id of a note', { prompts: [{ ...good, id: 'n1' }] }],
    ['prompt text over 120', { prompts: [{ ...good, text: 'a'.repeat(121) }] }],
    ['prompt text of two lines', { prompts: [{ ...good, text: 'a\nb' }] }],
    ['prompt at', { prompts: [{ ...good, at: 'now' as never }] }],
    ['prompt feature', { prompts: [{ ...good, feature: 7 as never }] }],
    ['one bad prompt among good ones', { prompts: [...prompts(3), { ...good, id: 'p9', status: 'nope' }] }],
    ['201 prompts', { prompts: prompts(201), next: 202 }],
    ['note status', { notes: [{ ...goodNote, status: 'dropped' }] }],
    ['note id', { notes: [{ ...goodNote, id: 'p1' }] }],
    ['note text over 200', { notes: [{ ...goodNote, text: 'a'.repeat(201) }] }],
    ['note text empty', { notes: [{ ...goodNote, text: '' }] }],
    ['51 notes', { notes: notes(51), next: 52 }],
    ['history', { history: 'yes' as never }],
    ['next', { next: '3' as never }],
    ['prompts', { prompts: {} as never }],
    ['notes', { notes: 'none' as never }],
  ]
  for (const [what, change] of bad) {
    expect(parseMemory(JSON.stringify(raw(change))), what).toEqual({ notice: { kind: 'unreadable' } })
  }
})

test('013 FR-017 M-1 M-2 M-6 the notice lines', () => {
  const file = '/repo/.git/speckit-team/board-memory.json'
  expect(memoryNoticeText({ kind: 'unreadable' }, file))
    .toBe(`memory not read: ${file} cannot be read; /speckit-board forget starts it over.`)
  expect(memoryNoticeText({ kind: 'version', version: 3 }, file))
    .toBe(`memory not read: ${file} is version 3, this board reads version 1; it is left as it is.`)
  expect(memoryNoticeText('no-place', file))
    .toBe('no memory here: not a git repository, and none of CLAUDE_CONFIG_DIR, USERPROFILE or HOME is set to find the Claude Code config folder.')
  expect(memoryNoticeText('git-silent', file))
    .toBe('no memory here: this folder is in a git repository, but git gave no .git folder for it (not installed, timed out, or refused the repository); the board asks again at the next session start.')
})

test('013 FR-001 FR-002 FR-014 which prompts are kept: the real user, typed, bridged or from the SDK', () => {
  for (const kind of ['composer', 'bridge', 'sdk']) expect(isRecorded({ text: 'fix it', origin: { kind } }), kind).toBe(true)
})

test('013 US1-6 which prompts are kept: no slash command, no meta prompt, no other origin, no other text', () => {
  const ok = { text: 'fix it', origin: { kind: 'composer' } }
  expect(isRecorded({ ...ok, command: 'speckit-board' })).toBe(false)
  expect(isRecorded({ ...ok, command: '' })).toBe(false)
  expect(isRecorded({ ...ok, isMeta: true })).toBe(false)
  for (const kind of ['task-notification', 'scheduled-trigger', 'peer', 'channel', 'plugin', 'unclassified', '']) expect(isRecorded({ ...ok, origin: { kind } }), kind).toBe(false)
  expect(isRecorded({ text: 'fix it' })).toBe(false)
  expect(isRecorded({ text: 'fix it', origin: 'composer' })).toBe(false)
  expect(isRecorded({ text: 'fix it', origin: null })).toBe(false)
  for (const text of [undefined, null, 42, ['x'], { a: 1 }]) expect(isRecorded({ text, origin: { kind: 'composer' } })).toBe(false)
  for (const e of [null, undefined, 'x', 7, {}]) expect(isRecorded(e)).toBe(false)
})

// #548: outside a git repository the memory is a file per folder under the Claude Code config folder.
test('#548 the config folder: CLAUDE_CONFIG_DIR, else USERPROFILE/.claude, else HOME/.claude, with forward slashes', () => {
  expect(configDirOf({ claudeConfigDir: '/cfg/', home: '/home/me', userProfile: 'C:\\Users\\me' })).toBe('/cfg')
  // Windows: Claude Code's home is USERPROFILE even where a Git Bash HOME says otherwise.
  expect(configDirOf({ home: 'H:\\', userProfile: 'C:\\Users\\me' })).toBe('C:/Users/me/.claude')
  expect(configDirOf({ home: '/home/me' })).toBe('/home/me/.claude')
  expect(configDirOf({ home: '/' })).toBe('/.claude')
  expect(configDirOf({ userProfile: 'C:\\Users\\me' })).toBe('C:/Users/me/.claude')
  expect(configDirOf({ claudeConfigDir: '', home: '', userProfile: '' })).toBeNull()
  expect(configDirOf({})).toBeNull()
})

test('#548 a folder\'s memory file is named by a hash of its path; a Windows path is compared in lower case with either slash', async () => {
  expect(await memoryFileFor('/cfg', '/plain')).toEqual({
    file: '/cfg/speckit-board/memory/9131cfbdac9dd607.json', sidecar: '/cfg/speckit-board/memory/9131cfbdac9dd607.folder',
  })
  expect(await memoryFileFor('/cfg', '/plain/')).toEqual(await memoryFileFor('/cfg', '/plain'))
  const win = await memoryFileFor('/cfg', 'C:\\Users\\Me\\Proj')
  expect(win.file).toBe('/cfg/speckit-board/memory/80e537bce8d64b25.json')
  expect(await memoryFileFor('/cfg', 'c:/users/me/proj')).toEqual(win)
  // On POSIX a backslash is part of a name, and case matters.
  expect((await memoryFileFor('/cfg', '/home/me/a\\b')).file).toBe('/cfg/speckit-board/memory/551aab681eef562a.json')
  expect((await memoryFileFor('/cfg', '/home/me/a/b')).file).toBe('/cfg/speckit-board/memory/8f9176ddad13dbd0.json')
  expect((await memoryFileFor('/cfg', '/Plain')).file).not.toBe((await memoryFileFor('/cfg', '/plain')).file)
  // A UNC folder, with either slash: one memory (ancestors() gives the forward-slash form).
  expect(await memoryFileFor('/cfg', '//Server/Share/X')).toEqual(await memoryFileFor('/cfg', '\\\\server\\share\\x'))
})

test('#548 the folder above: a drive\'s top folder has the drive root; a drive root, a child of / and a bare name have none', () => {
  expect(parentFolder('/work/proj')).toBe('/work')
  expect(parentFolder('C:/proj')).toBe('C:/')
  expect(parentFolder('C:/Users/me')).toBe('C:/Users')
  for (const f of ['E:', 'E:/', '/proj', 'proj', '/']) expect(parentFolder(f), f).toBeNull()
})

// The config folder on disk, for forgetGoneFolders: files with their text, folders that exist (each one also
// listing as non-empty unless named in `empty`), and what was removed.
const CFG = '/cfg'
const DIR = `${CFG}/speckit-board/memory`
type Opts = { noRemove?: boolean, existsFails?: string, empty?: string[], locked?: string, listed?: string[] }
const disk = (files: Record<string, string>, folders: string[], opts: Opts = {}) => {
  const removed: string[] = []
  const io = {
    list: async (dir: string) => {
      if (dir !== DIR) return opts.empty?.includes(dir) ? [] : [{ name: 'something' }]
      return [...Object.keys(files).filter(f => f.startsWith(`${dir}/`)).map(f => f.slice(dir.length + 1)), ...(opts.listed ?? [])].map(name => ({ name }))
    },
    read: async (path: string) => { if (!(path in files)) throw new Error(`ENOENT ${path}`); return files[path]! },
    exists: async (path: string) => { if (path === opts.existsFails) throw new Error('EIO'); return folders.includes(path) || path in files },
    remove: async (path: string) => {
      if (opts.noRemove) throw new TypeError('$.fs.remove is not a function')
      if (path === opts.locked) throw new Error('EBUSY')
      removed.push(path); delete files[path]
    },
  }
  return { io, removed, files }
}
// A memory and its folder file, as the board writes them for `folder`.
const kept = async (folder: string, text = `${folder}\n`) => {
  const at = await memoryFileFor(CFG, folder)
  return { at, files: { [at.file]: '{}', [at.sidecar]: text } }
}

test('#548 a memory whose folder is gone, in a parent that is still there, is removed with its folder file', async () => {
  const gone = await kept('/work/gone'), here = await kept('/work/here')
  const d = disk({ ...gone.files, ...here.files }, ['/work', '/work/here'])
  expect(await forgetGoneFolders(CFG, d.io)).toEqual([gone.at.file, gone.at.sidecar])
  expect(Object.keys(d.files).sort()).toEqual(Object.keys(here.files).sort())
})

test('#548 a Windows folder file with backslashes and CRLF still matches its memory', async () => {
  const gone = await kept('C:\\work\\gone', 'C:\\work\\gone\r\n')
  const d = disk(gone.files, ['C:/work'])
  expect(await forgetGoneFolders(CFG, d.io)).toEqual([gone.at.file, gone.at.sidecar])
})

test('#548 kept: a parent gone too, a parent left empty (an unmounted volume), a drive root, a child of /', async () => {
  const drive = await kept('E:/proj'), mount = await kept('/mnt/data/proj'), root = await kept('E:\\'), top = await kept('/proj')
  const d = disk({ ...drive.files, ...mount.files, ...root.files, ...top.files }, ['/mnt/data', '/'], { empty: ['/mnt/data'] })
  expect(await forgetGoneFolders(CFG, d.io)).toEqual([])
})

test('#548 kept: a folder file that names another memory\'s folder, one with a trailing space, or a blank one', async () => {
  const gone = await kept('/work/gone')
  // A trailing space is part of the name: the live folder "/work/proj " is not "/work/proj".
  const spaced = await kept('/work/proj ')
  const blank = await kept('/work/blank', '  \n')
  const d = disk({ [gone.at.file]: '{}', [gone.at.sidecar]: '/work/other\n', ...spaced.files, ...blank.files }, ['/work', '/work/proj '])
  expect(await forgetGoneFolders(CFG, d.io)).toEqual([])
})

test('#548 kept: a folder file that cannot be read, an existence check that fails', async () => {
  const c = await kept('/work/c')
  const d = disk(c.files, ['/work'], { existsFails: '/work/c', listed: ['unreadable.folder'] })
  expect(await forgetGoneFolders(CFG, d.io)).toEqual([])
})

test('#548 a memory that cannot be removed (locked) keeps its folder file, so the next start tries again', async () => {
  const gone = await kept('/work/gone')
  const d = disk(gone.files, ['/work'], { locked: gone.at.file })
  expect(await forgetGoneFolders(CFG, d.io)).toEqual([])
  expect(Object.keys(d.files).sort()).toEqual([gone.at.file, gone.at.sidecar].sort())
})

test('#548 an engine with no remove (before Claude Code 2.1.333) keeps every file and does not throw', async () => {
  const gone = await kept('/work/gone')
  const d = disk(gone.files, ['/work'], { noRemove: true })
  expect(await forgetGoneFolders(CFG, d.io)).toEqual([])
  expect(Object.keys(d.files)).toHaveLength(2)
  const broken = { ...d.io, list: async () => { throw new Error('ENOENT') } }
  expect(await forgetGoneFolders(CFG, broken)).toEqual([])
})

test('#548 one call checks at most 20 folder files, from a moving start, so the ones sorted last are reached too', async () => {
  const files: Record<string, string> = {}
  for (let i = 0; i < 21; i++) Object.assign(files, (await kept(`/work/gone${i}`)).files)
  const last = Object.keys(files).filter(f => f.endsWith('.folder')).sort()[20]!
  const fromStart = await forgetGoneFolders(CFG, disk({ ...files }, ['/work']).io, 0)
  expect(fromStart).toHaveLength(40)
  expect(fromStart).not.toContain(last)
  const moved = await forgetGoneFolders(CFG, disk({ ...files }, ['/work']).io, 20)
  expect(moved).toHaveLength(40)
  expect(moved).toContain(last)
  expect(await forgetGoneFolders(CFG, disk({ ...files }, ['/work']).io, 41)).toEqual(moved)
})

// #546: a change is written only while the memory stands at the version it had before the read. A fake io
// logs each call; `versions` are what successive stats answer (the last repeats), `lands` each write's answer.
function versionedIo(versions: (number | undefined)[], lands: boolean[] = [true]) {
  const log: string[] = []
  let stats = 0
  let writes = 0
  return {
    log,
    version: async () => { const v = versions[Math.min(stats++, versions.length - 1)]; log.push(`version ${v}`); return v },
    write: async (text: string, ifVersion: number | undefined) => {
      log.push(`write ${text} at ${ifVersion}`)
      return lands[Math.min(writes++, lands.length - 1)]!
    },
  }
}
const reads = (log: string[], made: () => Promise<unknown> | unknown) => async () => { log.push('read'); return made() as never }

test('#546 keepAtVersion reads the version before the file and writes at that version', async () => {
  const io = versionedIo([3])
  expect(await keepAtVersion(io, reads(io.log, () => ({ write: 'x', done: 'kept' })))).toEqual({ value: 'kept', wrote: true })
  expect(io.log).toEqual(['version 3', 'read', 'write x at 3'])
})

test('#546 on a miss it reads the version and the file again and applies the change to what is there', async () => {
  const io = versionedIo([3, 4], [false, true])
  let n = 0
  const kept = await keepAtVersion(io, reads(io.log, () => ({ write: `x${++n}`, done: n })))
  expect(kept).toEqual({ value: 2, wrote: true })
  expect(io.log).toEqual(['version 3', 'read', 'write x1 at 3', 'version 4', 'read', 'write x2 at 4'])
})

test('#546 after MEMORY_TRIES misses in a row it gives up with NotKept, having tried that many times', async () => {
  const io = versionedIo([1], [false])
  let thrown: unknown = null
  try { await keepAtVersion(io, reads(io.log, () => ({ write: 'x', done: 'kept' }))) } catch (err) { thrown = err }
  expect(MEMORY_TRIES).toBe(5)
  expect(thrown instanceof NotKept).toBe(true)
  expect((thrown as Error).message).toBe('another session held or changed it 5 times in a row')
  expect(io.log.filter(l => l === 'read')).toHaveLength(5)
  expect(io.log.filter(l => l.startsWith('write'))).toHaveLength(5)
})

test('#546 an absent file is written only while still absent (version 0); with no version it writes plainly', async () => {
  const absent = versionedIo([0])
  await keepAtVersion(absent, reads(absent.log, () => ({ write: 'x', done: 1 })))
  expect(absent.log).toEqual(['version 0', 'read', 'write x at 0'])
  const plain = versionedIo([undefined])
  expect(await keepAtVersion(plain, reads(plain.log, () => ({ write: 'x', done: 1 })))).toEqual({ value: 1, wrote: true })
  expect(plain.log).toEqual(['version undefined', 'read', 'write x at undefined'])
})

test('#546 a change with nothing to write writes nothing', async () => {
  const io = versionedIo([2])
  expect(await keepAtVersion(io, reads(io.log, () => ({ done: 'same' })))).toEqual({ value: 'same', wrote: false })
  expect(io.log).toEqual(['version 2', 'read'])
})

test('#546 a file read as unreadable while its version moved is read again; one that stood still is answered', async () => {
  const moving = versionedIo([2, 3, 3, 3])
  let n = 0
  const kept = await keepAtVersion(moving, reads(moving.log, () => (++n === 1 ? { unreadable: 'M-1' } : { write: 'x', done: 'kept' })))
  expect(kept).toEqual({ value: 'kept', wrote: true })
  expect(moving.log).toEqual(['version 2', 'read', 'version 3', 'version 3', 'read', 'write x at 3'])
  const still = versionedIo([2])
  expect(await keepAtVersion(still, reads(still.log, () => ({ unreadable: 'M-1' })))).toEqual({ value: 'M-1', wrote: false })
  expect(still.log).toEqual(['version 2', 'read', 'version 2'])
  const unversioned = versionedIo([undefined])
  expect(await keepAtVersion(unversioned, reads(unversioned.log, () => ({ unreadable: 'M-1' })))).toEqual({ value: 'M-1', wrote: false })
  expect(unversioned.log).toEqual(['version undefined', 'read'])
})

test('#546 statVersion: the version; 0 only for a stat that ends failed: ENOENT; none for a link or another refusal', async () => {
  expect(await statVersion(async () => ({ version: 7 }))).toBe(7)
  expect(await statVersion(async () => ({}))).toBeUndefined()
  expect(await statVersion(async () => ({ version: 7, isLink: true }))).toBeUndefined()
  expect(await statVersion(async () => { throw new Error('fs.stat C:\\x\\m.json failed: ENOENT') })).toBe(0)
  expect(await statVersion(async () => { throw new Error('refused: /ENOENT-notes/m.json is outside the sandbox') })).toBeUndefined()
  expect(await statVersion(async () => { throw new Error('fs.stat /m.json failed: EACCES') })).toBeUndefined()
})
