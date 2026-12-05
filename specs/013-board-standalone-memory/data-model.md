# Data Model: Board Memory Between Runs

## The memory file

**Where**: `<git common dir>/speckit-team/board-memory.json` (plan D3), the common dir as
`git rev-parse --path-format=absolute --git-common-dir` prints it. In a Spec Kit git repository that
is `${repo.stateDir}/board-memory.json` (`hooks/register.tsx: findRepo`). One per repository; never in
the work tree, never sent anywhere (FR-010).

Outside git (#548): `<config>/speckit-board/memory/<hash>.json`, where `<config>` is `CLAUDE_CONFIG_DIR`, else
`USERPROFILE/.claude`, else `HOME/.claude` (`memory.ts: configDirOf`), and `<hash>` the first 16 hex digits of the
SHA-256 of the folder's path (a Windows path lower-cased with forward slashes; `memoryFileFor`). Beside it,
`<hash>.folder` holds the folder's path and a newline, for the cleanup of gone folders (`forgetGoneFolders`). The
memory file's form is the same.

**Form** (version 1):

```json
{
  "version": 1,
  "history": false,
  "next": 14,
  "prompts": [
    { "id": "p12", "at": 1764400000000, "text": "fix the band width", "status": "open", "feature": "specs/013-board-standalone-memory" }
  ],
  "notes": [
    { "id": "n13", "at": 1764400100000, "text": "remember to rerun the load test", "status": "open" }
  ]
}
```

| Field | Rule |
|---|---|
| `version` | `1`. Any other value: the file is left untouched (no write, not even `forget`) and notice M-2 shows (FR-017) |
| `history` | `false` until `history on` (FR-002). Off records nothing; turning it off deletes nothing |
| `next` | the next id number, shared by prompts and notes; ids are never reused within a file |
| `prompts[]` | oldest first in the file, listed newest first (FR-001). At most 200 (FR-012) |
| `prompts[].id` | `p<n>` |
| `prompts[].at` | ms since the epoch, when sent (`$.clock.now()`) |
| `prompts[].text` | the prompt's first line (up to the first `\n`, a trailing `\r` dropped, trimmed), cut at 120 characters (FR-001) |
| `prompts[].status` | `open`, `done` or `dropped` (FR-004) |
| `prompts[].feature` | the repo-relative active feature folder when sent (`hooks/register.tsx: activeFeature`); absent with none (FR-003) |
| `notes[]` | oldest first in the file, listed newest first. At most 50 (FR-012) |
| `notes[].id` | `n<n>` |
| `notes[].text` | 1 to 200 characters, as given, trimmed (FR-009) |
| `notes[].status` | `open` or `done` |

**Read as**:

| File | Memory | Notice |
|---|---|---|
| does not exist | empty: `{ version: 1, history: false, next: 1, prompts: [], notes: [] }` | none |
| exists, read refused, empty, not JSON, or a field outside the rules above | none; never written over except by `forget` | M-1 |
| `version` other than 1 | none; never written | M-2 |

No tips are kept (plan D1).

## Changes

Each change is one pure function of `hooks/memory.ts` on the memory just read (plan D4), and the
whole file is written once after it. A function that refuses (an unknown id, a note too long) leaves
the memory as it was, and nothing is written.

| Change | From | To |
|---|---|---|
| prompt sent, history on | none | a new `open` prompt; at 201, the oldest `done` or `dropped` prompt goes, else the oldest `open` one, named in a toast (plan D5) |
| `mark p<n> done\|dropped\|open` | any prompt status | that status |
| `mark n<n> done\|open` | any note status | that status |
| `note <text>` | none | a new `open` note; at 51, the oldest `done` note goes, else the oldest `open` one (plan D5) |
| `unpin n<n>` | a note | removed, its text gone from the file (US4-2) |
| `history on\|off` | either | that setting; entries untouched |
| `forget` | anything, or an unreadable file | `prompts` and `notes` empty; `history` and `next` kept (an unreadable file: empty memory, `history` off) |

## Plugin state (`types/index.d.ts`, `PluginState['speckit-board']`)

| Key | Type | Meaning |
|---|---|---|
| `memory` | `SpeckitMemoryView` | `{ file?: string; memory: SpeckitMemory \| null; notice: string; progress: Record<string, { done: number; total: number }> }`: `file` absent where there is no memory: outside git with no Claude Code config folder to find (M-6), or in a git repository whose git gave no `.git` folder (M-8) (#548); `memory` null with a notice (M-1, M-2); `progress` per feature folder a kept prompt names, from its `tasks.md` now |
| `isResumeShown` | `boolean` | true from session start until the session's first prompt; session state |
| `memoryOffset` | `number \| null` | the memory pane's first row after the person paged, as `taskOffset`; session state |

Types added beside them: `SpeckitPrompt`, `SpeckitNote`, `SpeckitMemory`, `SpeckitMemoryView`, with
the fields above.
