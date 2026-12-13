# Feature Specification: Board Memory Between Runs

**Feature Branch**: `013-board-standalone-memory` (created as `544-board-standalone-memory`)

**Created**: 2026-11-29

**Status**: Draft

**Input**: User description: "Make the board mod useful even when no speckit-agents run is going on. It could keep track of previous prompts, progress, and perhaps the 'did you know' tips Claude shows, and whether each of those has been taken care of. Also propose other things that would be useful to have on the board while prompting."

## Clarifications

### Session 2026-11-29

- Q: Should prompt text be kept by default? → A: Off until the user turns it on
- Q: How is an entry marked taken care of? → A: By the user, from the pane or a command
- Q: Whose memory is it? → A: Per repository
- Q: Which extras join this feature? → A: Pinned notes and the resume line

## User Scenarios & Testing *(mandatory)*

### User Story 1 - See what I asked before and where it stands (Priority: P1)

A user works in a repository with the board installed, with or without the team. Between runs, the board keeps a list of the prompts the user sent in this repository, newest first. Each entry shows when it was sent, its first line, and a status: `open`, `done` or `dropped`. If the feature that was active when the prompt was sent has tasks, the entry also shows that feature's tasks ticked now (`6/10`). The user opens the list in the pane, marks entries done or dropped, and sees at a glance what is still hanging.

**Why this priority**: It is the core of "useful with no run": the board answers "what was I doing and what is left" for any session, not only a team run.

**Independent Test**: With the history turned on in a repo with no team record, send three prompts, mark one done, restart the session, and open the pane: three entries show, newest first, one `done`, two `open`.

**Acceptance Scenarios**:

1. **Given** the history is on, **When** the user sends a prompt, **Then** within one refresh (4 seconds) the pane lists it as `open` with its time and first line, cut at 120 characters.
2. **Given** an entry sent while a feature with 10 tasks, 4 ticked, was active, **When** the user ticks 2 more tasks, **Then** the entry shows `6/10` at the next refresh with no board command.
3. **Given** an entry, **When** the user marks it `done` or `dropped` and restarts the session, **Then** it keeps that status.
4. **Given** the history is off (the default), **When** the user sends a prompt, **Then** no prompt text is kept anywhere, and the pane says how to turn the history on.
5. **Given** 200 entries are kept, **When** another prompt is sent, **Then** the oldest `done` or `dropped` entry goes first; an `open` one goes only when all 200 are `open`, and a toast names it.
6. **Given** a slash command such as `/speckit-board`, **When** it is sent, **Then** it is not listed as a prompt.

---

### User Story 2 - Know where the "did you know" tips are (Priority: P2)

Claude Code shows tips while the user works, but its plugin API passes none to a plugin (plan D1). The board keeps no tips, and its memory pane says so in one line.

**Why this priority**: Tips scroll away and are lost; the owner asked for them. It is secondary to the prompt list because it needs the user to act on them by hand.

**Independent Test**: Open the memory pane: its tips line says the board keeps no tips and why, and every other part draws.

**Acceptance Scenarios**:

1. **Given** Claude Code shows a tip, **When** the board next refreshes, **Then** the board keeps nothing of it.
2. **Given** the memory pane is open, **When** it draws, **Then** it has one tips line and no tip rows.
3. **Given** a session restarts, **When** the resume line is drawn, **Then** it counts no tips.
4. **Given** the board cannot see a tip (the host does not expose them), **When** the pane is opened, **Then** the tips list says so in one line and nothing else breaks.

---

### User Story 3 - Pick up where I left off (Priority: P2)

When a session starts in a repository, the board shows one line: the latest `open` prompt and the active feature and its next step (or no feature). With nothing to say it shows nothing extra.

**Why this priority**: It turns the stored memory into value at the moment the user needs it, without opening a pane.

**Independent Test**: With one `open` prompt, start a session; the start line names its count and the prompt's first line. With none, no line.

**Acceptance Scenarios**:

1. **Given** 2 `open` prompts, **When** a session starts, **Then** the board shows one line with `2 open` and the newest open prompt's first line.
2. **Given** no open prompt and no active feature, **When** a session starts, **Then** no resume line is shown.
3. **Given** the history is off, **When** a session starts, **Then** the resume line shows only the feature's next step.

---

### User Story 4 - Pinned notes for the session (Priority: P3)

The user pins a short note from the pane or by a command (`remember to rerun the load test`). Notes show in the pane above the prompt list, with the same `open` and `done` states, per repository, until removed. This is the proposed extra: it covers what is worth keeping but was never a prompt or a tip.

**Why this priority**: Small, useful while prompting, and independent of the other stories.

**Independent Test**: Pin a note, restart, see it `open`; mark it `done`; remove it; it is gone.

**Acceptance Scenarios**:

1. **Given** a note of up to 200 characters, **When** the user pins it, **Then** it shows `open` at the top of the pane.
2. **Given** a note, **When** the user removes it, **Then** no trace of its text remains in what the board keeps.

---

### Edge Cases

- The kept memory is empty or not readable as intended: the board draws as it does today, shows one notice line saying the memory was not read, does not write over it (only `forget` does), and never throws or blocks a prompt. A memory never written is empty, with no notice.
- Two sessions in the same repository at once: neither loses the other's entries or statuses, unless both change the memory within the same millisecond or so (plan D4), when the later change wins; on a Claude Code whose writes take a version, only beside a session on an older one or with another config folder (#546, plan D4).
- A repository with no Spec Kit: the history, tips and notes still work; the feature progress part shows `no feature`.
- The user clears the board with `/speckit-board clear`: it does not erase the memory (clear stays about finished agents); a separate `forget` empties it.
- Prompts containing secrets: only the first line, cut at 120 characters, is kept, and `forget` removes all of it.
- Narrow terminal: the lists page as the task list does today; no row is drawn wider than the pane.
- A team run is going on: its view is unchanged; the memory lists are extra and may be shown beside it.
- A folder that is not a git repository: the board keeps its memory in a file for that folder under the Claude Code config folder (#548, plan D3 reopened); with no config folder to find, it keeps none, and the memory pane and its commands say so in one line.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: With the history on, the board MUST record each user prompt of the repository with its time and first line (at most 120 characters), status `open`, and the active feature's name if any, and list them newest first.
- **FR-002**: With the history off, which MUST be the default, the board MUST keep no prompt text, and the pane MUST say how to turn it on. Turning it off MUST NOT delete what was kept; `forget` does.
- **FR-003**: Each prompt entry MUST show the tasks ticked now of the feature that was active when it was sent, refreshed without a user command, or no progress when it had no feature.
- **FR-004**: The user MUST be able to set a prompt entry to `open`, `done` or `dropped` from the pane and by a command, and the status MUST survive a session restart.
- **FR-005**: The board MUST NOT keep tips, nor read Claude Code's own files for them: its plugin API passes no tip to a plugin (plan D1), so FR-006 applies.
- **FR-006**: When tips cannot be seen, the board MUST say so in one line and MUST NOT fail.
- **FR-007**: At session start the board MUST show one resume line (FR-008 content) when anything is open, and none otherwise.
- **FR-008**: The resume line MUST state the number of `open` prompts, the newest open prompt's first line, and the active feature's next step.
- **FR-009**: The user MUST be able to pin notes (up to 200 characters), set their status, and remove them.
- **FR-010**: Memory MUST be kept per repository (outside a git repository, per folder, under the Claude Code config folder, #548), on the user's machine only, and MUST NOT be written into the repository's tracked files or sent anywhere.
- **FR-011**: The user MUST be able to run `forget` to delete all kept prompts, tips and notes of the repository, and afterwards no kept file MUST hold any of their text.
- **FR-012**: The memory MUST hold at most 200 prompts, 200 tips and 50 notes per repository; at the limit the oldest `done`, `dropped`, `tried` or `skipped` entry goes first, and an open one goes only when nothing else can.
- **FR-013**: Concurrent sessions in one repository MUST NOT lose each other's entries or status changes: each change re-reads the kept memory and writes it at once, so only two changes within the same millisecond or so can collide, the later one winning (plan D4), and on a Claude Code whose writes take a version only a session on an older one or with another config folder can (#546).
- **FR-014**: The board MUST NOT delay, deny or change any prompt, tool call or agent action because of the memory, including when the memory is unreadable, full or locked, and the failure MUST show as one notice line.
- **FR-015**: With a team run in progress, the team view MUST draw as it does without this feature.
- **FR-016**: The feature MUST work on Windows, macOS and Linux.
- **FR-017**: The memory's stored form MUST carry a version, and a version this board does not know MUST be left untouched and reported in the notice line.

### Key Entities

- **Prompt entry**: when sent, first line, status (`open`, `done`, `dropped`), the feature active then, the repository.
- **Tip**: not kept (FR-005).
- **Note**: its text, when pinned, status (`open`, `done`).
- **Memory**: one repository's prompt entries and notes, plus the history on or off setting.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: After a restart, 100% of entries and statuses set before it are present (checked on 3 prompts and 1 note).
- **SC-002**: A prompt sent with the history on shows in the pane within 4 seconds.
- **SC-003**: With the history off, a search of everything the board keeps finds 0 characters of a sent prompt.
- **SC-004**: After `forget`, a search of everything the board keeps finds 0 characters of a prior prompt, tip or note.
- **SC-005**: With an unreadable memory, 100% of prompts still go through and the board draws its normal view plus one notice line.
- **SC-006**: The memory adds no more than 50 ms to a prompt on a repository with the 200-entry limit reached (the plan states the measured budget).
- **SC-007**: A user opening a session with 2 open prompts finds the resume line without opening the pane, in 1 line of at most the band's width.

## Assumptions

- The board stays the experimental prototype the README describes; this adds to it and builds nothing of features 001 or 002 on it.
- The owner's "progress" means the active feature's tasks ticked (as the board already reads them) plus the manual status; the board does not judge whether a prompt's goal was met.
- "Taken care of" for a prompt or tip is the user's own mark; a prompt is not marked `done` automatically, even when every task of its feature is ticked, though the progress count shows it.
- A repository is identified as the board already identifies it for its per-repository records.
- Slash commands and the board's own commands are not prompts.
- Other proposals, not in this feature and each its own later idea: a per-day cost and token summary, a quick re-send of an earlier prompt, a reminder when a long run ends while the user is away, and a list of files changed since the last open prompt.
