# Contract: the board's memory (commands, pane, resume line)

A public contract (constitution V): the arguments are added to `/speckit-board`, none is changed.
Claude Code names the plugin before an answer, so the texts do not repeat it. `<file>` below is the
memory file's absolute path (data-model.md). Where the memory cannot be used (M-1, M-2, M-6, M-8), each
command answers that notice line and changes nothing, except `forget` on M-1.

## Which prompts are kept

A `prompt.submit` with the history on, `text` a string, no `command` (a slash command, the board's own
included, US1-6), no `isMeta`, and `origin.kind` one of `composer`, `bridge` or `sdk` (the user's Enter,
Remote Control, `claude -p`). The hook returns `next(e)` with `e` as it came, whatever the memory does
(FR-014).

## Commands

| ID | Command | Answer |
|---|---|---|
| C-1 | `/speckit-board memory` | opens the memory pane, and answers the memory as text: P-2 to P-5's lines, one a line, buttons left out |
| C-2 | `/speckit-board history on` | `history on: the first line of each prompt is kept in <file>.` |
| C-3 | `/speckit-board history off` | `history off: no more prompts are kept; /speckit-board forget deletes the ones that are.` |
| C-4 | `/speckit-board mark <id> <status>` | `<id> <status>.`; an id not kept: `no entry <id>.`; a status the entry cannot take: `a prompt takes open, done or dropped; a note takes open or done.` |
| C-5 | `/speckit-board note <text>` | `pinned <id>.`, with M-7's toast beside it when the 51st note dropped an open one (plan D5); no text: `note what? /speckit-board note <text>`; over 200 characters: `a note is at most 200 characters; this one has <n>.` |
| C-6 | `/speckit-board unpin <id>` | `unpinned <id>.`; an id not kept: `no note <id>.` |
| C-7 | `/speckit-board forget` | `forgot <n> prompts and <m> notes.` |
| C-8 | `/speckit-board forget` on M-1 | writes the empty memory over the file: `forgot the unreadable memory.` |
| C-9 | any other argument | `unknown argument "<arg>": use status, refresh, band, clear, memory, history, mark, note, unpin or forget.` (the `argumentHint` lists the same) |

`status`, `refresh`, `band`, `clear` and the bare command are unchanged; `clear` does not touch the
memory. In a git repository without `.specify/` (plan D2), and outside git wherever a Claude Code config folder
is found (#548), C-1 to C-8 work and the others answer N-1; outside git with no config folder, C-1 to C-8 answer
M-6, and in a git repository whose git gave no `.git` folder M-8, with or without `.specify/`; the others N-1.

## The memory pane (`speckit-memory`, title `Memory`)

Rows top to bottom; every row is cut at the pane's width (`wrap="truncate-end"`), and the list rows
page as the task list does (`↑ <n> more`, `↓ <n> more`, the wheel), `hooks/model.ts: taskWindow`.

| ID | Row |
|---|---|
| P-1 | `MEMORY`, bold |
| P-2 | the notice line, when there is one (M-1, M-2, M-6, M-8); with M-1 or M-2 nothing else but P-6 |
| P-3 | `Notes`, then one row a note, newest first: its glyph, id, text, then `[ done ]` (open) or `[ reopen ]` (done), and `[ unpin ]`. With none, the title is left out |
| P-4 | `Prompts`, then one row a prompt, newest first: glyph, id, age (`hooks/model.ts: since`, then ` ago`), first line, and the progress of its feature's tasks now (`013-board-standalone-memory 6/10`; nothing when it had no feature or the folder has no tasks.md), then `[ done ]` `[ drop ]` (open) or `[ reopen ]`. With the history off, M-4 follows the title; with no prompt and the history on, `no prompt kept yet` |
| P-5 | M-5 |
| P-6 | `[ close ]` |

Glyphs: `○` open, `✓` done, `–` dropped. A button press makes the change C-4 or C-6 would.

## The resume line (R)

| ID | Rule |
|---|---|
| R-1 | One band row (`AbovePrompt`) from session start until the session's first prompt (any `prompt.submit`), cut at the band's width: `resume · <n> open · "<newest open prompt's first line>" · <feature> next <step> · /speckit-board memory` |
| R-2 | `<n> open` and the quoted line appear only with the history on; the quoted line only when `<n>` > 0. `<feature> next <step>` is the active feature's name and `hooks/model.ts: nextStep`'s task id and text, or its `text`; `no feature` without one |
| R-3 | Not drawn when there is nothing open: the history off or no open prompt, and no active feature (US3-2); nor while a survey holds the band, nor while the band is hidden or cleared |
| R-4 | With M-1 or M-2, the row is that notice line instead, for the same span |

With a board, the row is drawn above the band's own row, which is unchanged; without one (no
feature, or no `.specify/`), it is the band's only row.

## Notice lines (M)

| ID | Text |
|---|---|
| M-1 | `memory not read: <file> cannot be read; /speckit-board forget starts it over.` |
| M-2 | `memory not read: <file> is version <v>, this board reads version 1; it is left as it is.` |
| M-3 | a refused write, toasted once until a write succeeds: `board could not keep the memory: <error>` |
| M-4 | `history is off: /speckit-board history on keeps the first line of each prompt here.` |
| M-5 | `tips: Claude Code passes its tips to no plugin, so the board keeps none.` |
| M-6 | `no memory here: not a git repository, and none of CLAUDE_CONFIG_DIR, USERPROFILE or HOME is set to find the Claude Code config folder.` (#548: outside git the memory is under the config folder; M-6 only when none of the three is set) |
| M-8 | `no memory here: this folder is in a git repository, but git gave no .git folder for it (not installed, timed out, or refused the repository); the board asks again at the next session start.` (#548: a `.git` here or above, and git printed no common dir; no second memory under the config folder) |
| M-7 | the toast when the limit drops an open entry (plan D5): `memory full: dropped open <id> "<text>"` |
