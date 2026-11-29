// Shared by test/hosts.test.mjs and test/install-hosts.test.mjs (feature 011): the tests' own reading of the hook
// commands in agents/*.md, kept apart from install.mjs's so the two cannot share a mistake. Not a test file.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const splitArgs = (s) => [...s.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
export function manifestFromAgents() {
  const roles = {};
  for (const f of fs.readdirSync(path.join(ROOT, 'agents')).filter((n) => n.endsWith('.md'))) {
    const fm = fs.readFileSync(path.join(ROOT, 'agents', f), 'utf8').replace(/\r\n/g, '\n').split('\n---\n')[0];
    const hooks = {}; let event = null; let matcher = null;
    for (const line of fm.split('\n')) {
      const ev = /^ {2}(PreToolUse|Stop):\s*$/.exec(line);
      if (ev) { event = ev[1]; hooks[event] = []; matcher = null; continue; }
      const m = /^ {4}- matcher: "(.*)"\s*$/.exec(line);
      if (m) { matcher = m[1]; continue; }
      if (/^ {4}- hooks:\s*$/.test(line)) { matcher = null; continue; }
      const c = /command: 'node "\{\{HOOK\}\}" (.*)'\s*$/.exec(line);
      if (c && event) hooks[event].push({ ...(matcher !== null ? { matcher } : {}), args: splitArgs(c[1]) });
    }
    roles[f.replace(/\.md$/, '')] = { tools: (/^tools: (.*)$/m.exec(fm)?.[1] ?? '').split(',').map((s) => s.trim()).filter(Boolean), hooks };
  }
  const nine = Object.keys(roles).join('|');
  return { managedBy: 'speckit-agents: managed by install.mjs', build: null, roles, session: {
    PreToolUse: [{ matcher: 'Skill|Agent', args: ['gate'] }],
    UserPromptExpansion: [{ matcher: 'speckit-implement|speckit\\.implement|speckit-team', args: ['gate'] }],
    SubagentStart: [{ matcher: nine, args: ['start'] }],
    PostToolUse: [{ matcher: 'Agent', args: ['relay'] }],
  } };
}
