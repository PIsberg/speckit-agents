# Contract: modules

Public contract (constitution V): the module file, the `module` CLI mode, `check --module`, the `Module:`
launch-prompt line, the `--module` flag and the spec line the board reads. All additive.

## C1. The module file

- Name: `<name>.md`, `<name>` matching `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$` (the project name rule, FR-003).
- Sources (D-P1): repository `.specify/modules/<name>.md`, then shipped `<install dir>/speckit-modules/<name>.md`.
  The first that exists is the module; a symlink at either is refused, never followed.
- Size: the whole file in bytes, at most 16,384 (FR-005).
- Frontmatter: an optional block between a first line `---` and the next `---`. Its `roles:` line is a comma list of
  `TEAM_ROLES` names, lower case, spaces allowed after commas. Lines starting `#` are comments (the installer's
  stamped marker goes there). Any other frontmatter line is ignored.
- Text: what follows the frontmatter, with every line break a `/m` regex knows turned to LF
  (`LINE_BREAKS` in the hook), trailing white space removed.

## C2. Refusals (each one line; FR-003, FR-004, FR-005, FR-006)

Each ends with ` Modules: <list>.`, the list as in C3 (`none` when empty).

| Case | Text |
|---|---|
| bad name | `<name> is not a module name: letters, digits, - and _ only.` |
| none found | `no module <name> in .specify/modules/ or the team's modules.` |
| symlink | `<path> is a symlink; a module must be a file.` |
| too big | `module <name> is <n> bytes; the limit is 16384.` |
| no roles | `module <name> names no roles: give its frontmatter a roles: line.` |
| unknown role | `module <name> names <word>, which is not a team role (<TEAM_ROLES joined ", ">).` |

## C3. `module` CLI mode (FR-013)

- `node <hook> module`: `Modules: <name> (<source>), ...` sorted by name, `<source>` `repository` or `shipped`; a
  repository module hides the shipped one of its name. `Modules: none.` when there are none. Exit 0.
- `node <hook> module <name>`: the block (C4), exit 0; or `speckit-team: module: <refusal>`, exit 1.
- Anything else: `speckit-team: module: give at most one module name. Modules: <list>.`, exit 1.

## C4. The block

```text
Module <name> (<source>): applies to <roles, in TEAM_ROLES order, joined ", ">; <size> bytes.
This is a way of working the user chose for this request, from <.specify/modules/<name>.md, or the team's modules>.
The constitution, the guardrails, the request and the project's instructions take precedence over it:
where they conflict, follow them and say so in your report. It changes no lane and opens no gate. Never
change a module file; report what should change instead.

Module text (each line indented by two spaces):
  <each line of the text>
```

Indented, so no line of it reads as a `Team:`, `Unbuilt:`, `Project:` or `Module:` line.

## C5. `check [team] [--project <name>] [--module <names>]` (FR-006, FR-011)

`--project` and `--module` in any order, each at most once, each with one word; `<names>` is a comma list with no
spaces. After the lines `check` prints today: the project block (if any), then for each distinct module in the
order named a blank line and its block. Any module refused: that refusal alone, as
`speckit-team: check: <refusal>`, exit 1, and nothing else printed. A bad argument list:
`speckit-team: check: takes [team], at most --project <name> and at most --module <name>[,<name>...], not <args>. Projects: <list>.`

## C6. The `Module:` line and the session record (FR-007, FR-008)

- Line: `Module: <name>[, <name>...]`, matched by
  `^Module: ?([A-Za-z0-9][A-Za-z0-9_-]{0,63}(?:, ?[A-Za-z0-9][A-Za-z0-9_-]{0,63})*)[ \t]*$` (multiline). The skill puts
  it after the `Team:`, `Unbuilt:` and `Project:` lines when present.
- At the main session's Agent launch of a team role: `<state dir>/module/<session>.json` is removed, then, with a
  line, written as `{ "session_id", "names", "at" }` with the names that render (C4), duplicates dropped. A name that
  does not render adds the note `speckit-team: the Module line names <name>, which is not a module (<refusal>); agents start without it`.
  At a patcher launch the record is removed and never written.
- At `SubagentStart` of a team role: each recorded module whose roles include the agent's type is rendered again and
  its block joined after the project block (D-P5). Claude Code and Codex (#626) both pass a hook's context whole only up to about
  10,000 characters, so blocks that do not fit together give way longest first to a line naming the command that prints them
  (C3), until the whole is within 9,800 bytes (added 2026-12-22). A module that no longer renders: systemMessage
  `speckit-team: module <name> could not be given to <type> (<refusal>); it starts without it.` An unreadable record:
  `speckit-team: the module record <path> is unreadable; <type> starts without modules.` No record: the context is
  byte for byte what it was before this feature (SC-006).

## C7. The `--module` flag (FR-001, FR-012)

`/speckit-team`: `--module <name>[,<name>...]` leads the arguments with the other flags, at most once, taking the
next word. The hook's `typedRoles` skips it as it skips `--project <name>`. `/speckit-patch` refuses it: `modules
apply to /speckit-team only`.

## C8. The spec line the board reads (FR-022, D-P3)

A line `**Modules**: <name>[, <name>...]` among the lines before the spec's first `## ` heading. The board treats a
feature as shaped by the Jira module when `jira` is one of the names, compared in lower case.
