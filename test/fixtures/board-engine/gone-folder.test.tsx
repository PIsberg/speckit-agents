import { expect, mock, test } from 'claude-code/testing'

import { memoryFileFor } from '../hooks/memory'

// #557: the board's cleanup of a gone folder's memory (#548), through the engine: at a session start its
// `$.fs.remove` removes exactly the two files of the folder that is gone. Not in mods/speckit-board/tests/: Claude
// Code before 2.1.333 refuses a test file that names `fs.remove`, and with it every test of the mod.
// test/board-mod.test.mjs runs this file in a copy of the mod.
declare function setTimeout(callback: (value?: unknown) => void, ms: number): unknown

const posix = (path: string) => path.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '')

test('#557 a session start removes a gone folder\'s memory and folder file, and leaves a live folder\'s', async ($, on) => {
  mock.env(on, { CLAUDE_CONFIG_DIR: '/cfg' })
  const clock = mock.clock(on, { now: 1_000_000 })
  const gone = await memoryFileFor('/cfg', '/work/gone')
  const live = await memoryFileFor('/cfg', '/work/live')
  const memory = JSON.stringify({ version: 1, history: true, next: 1, prompts: [], notes: [] })
  const files: Record<string, string> = {
    '/work/live/README.md': '# live',
    [gone.file]: memory, [gone.sidecar]: '/work/gone\n',
    [live.file]: memory, [live.sidecar]: '/work/live\n',
  }
  const removed: string[] = []
  const store = new Map<string, unknown>()
  on('store.get', (_$, e) => ({ value: store.get(e.key) }))
  on('store.set', (_$, e) => { store.set(e.key, e.value); return { value: undefined } })
  on('store.delete', (_$, e) => { store.delete(e.key); return { value: undefined } })
  on('store.keys', () => ({ value: [...store.keys()] }))
  on('process.run', () => ({ value: { exitCode: 128, stdout: '', stderr: 'fatal: not a git repository', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('fs.exists', (_$, e) => ({ value: Object.keys(files).some(f => f === posix(e.path) || f.startsWith(`${posix(e.path)}/`)) }))
  on('fs.read', (_$, e) => {
    const text = files[posix(e.path)]
    return text === undefined ? { deny: `ENOENT ${e.path}` } : { value: text }
  })
  on('fs.list', (_$, e) => {
    const dir = posix(e.path ?? '').replace(/\/$/, '')
    const names = [...new Set(Object.keys(files).filter(f => f.startsWith(`${dir}/`)).map(f => f.slice(dir.length + 1).split('/')[0]!))]
    return { value: names.map(name => ({ name, isDirectory: !(`${dir}/${name}` in files) })) as never }
  })
  on('fs.remove', (_$, e) => { removed.push(posix(e.path)); delete files[posix(e.path)]; return { value: undefined } })
  on('command.register', () => ({ value: { command: 'speckit-board' } }))
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))

  await $.session.start({ cwd: '/work/live', surface: 'terminal', isInteractive: true })
  for (let i = 0; i < 100 && removed.length < 2; i++) {
    await clock.settle()
    await new Promise(r => setTimeout(r, 10))
  }
  // Time for a third removal, which would be the fault.
  await new Promise(r => setTimeout(r, 60))
  await clock.settle()
  expect(removed).toEqual([gone.file, gone.sidecar])
  expect(Object.keys(files).sort()).toEqual(['/work/live/README.md', live.file, live.sidecar].sort())
})
