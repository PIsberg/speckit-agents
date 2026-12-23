# Data Model: Codex and Antigravity as Hosts

New or changed state only. Hook state stays under `.git/speckit-team/` in the repository on every host.

## Roles manifest: `<config dir>/hooks/speckit-roles.json`

Written by `install.mjs: rolesManifest` for Codex, whose hooks are global, and for Antigravity, whose agents' own hooks
files run `role` with `--role <role>` (plan D6). Read by the hook's
`role` mode. Two sources, the ones Claude Code's install is written from: each `agents/<role>.md`
frontmatter, and `install.mjs: SETTINGS_GATES` for the main session.

```json
{
  "managedBy": "speckit-agents: managed by install.mjs",
  "build": "<build>",
  "roles": {
    "implementer": {
      "tools": ["Bash", "Edit", "Read", "Write"],
      "hooks": {
        "PreToolUse": [{ "matcher": ".*", "args": ["gate", "retries", "scope", "no-tests"] },
                       { "matcher": "SubagentHandback", "args": ["result"] }],
        "Stop": [{ "args": ["lane", "no-tests"] }, { "args": ["result"] }]
      }
    }
  },
  "session": {
    "PreToolUse": [{ "matcher": "Skill|Agent", "args": ["gate"] }],
    "UserPromptExpansion": [{ "matcher": "speckit-implement|speckit\\.implement|speckit-team", "args": ["gate"] }],
    "SubagentStart": [{ "matcher": "<the nine agents>", "args": ["start"] }],
    "PostToolUse": [{ "matcher": "Agent", "args": ["relay"] }]
  }
}
```

- `tools`: the agent's `tools:` line, in Claude Code's names; the edge maps a host's tool name to one of
  them before the comparison (contracts/hosts.md section 2).
- `hooks.<Event>[].args`: the frontmatter command after the hook path, split on spaces outside double
  quotes (`ends PASS FAIL "NOT MEASURED"` is four arguments). `Stop` here is the agent's own stop, which
  Codex delivers as `SubagentStop`. Matchers are tested against the tool name after the edge has mapped it
  to Claude Code's.
- `session`: what Claude Code's `settings.json` gets from `SETTINGS_GATES`, for a call with no team role.
- Unreadable, missing, or of another build than the hook: a team role's call is refused and the reason
  names the reinstall (never a silent allow).

## Armed record: `.git/speckit-team/armed/<session id>.json`

`{ "build": "<build>", "host": "codex", "at": "<ISO time>" }`. Written by the always-on `PreToolUse` entry
when the command about to run is the hook's own `check`. `check` on Codex passes only with a record of
its own build written in the last 60 seconds. Pruned with the other session records.

## Running record: `.git/speckit-team/running/<session id>/<agent id>.json`

`{ "role": "<role>", "at": "<ISO time>" }`. Written at a team role's `SubagentStart`, removed at its
`SubagentStop`. While one exists for the session, a write or shell call whose payload names no agent is
refused (spec, Edge Cases: a role's call that arrives with no identity).

## Typed-prompt record (Antigravity): `.git/speckit-team/typed/<conversation id>.json`

`{ "step": "step-<index> <created_at>", "at": "<ISO time>" }`: the transcript step of the last typed prompt the gate judged, with its
time, since a conversation taken back a few steps uses an index again. `PreInvocation` fires
before every model call, with `invocationNum` 0 and the first prompt's `lastUserInput` again when a role wakes the session
(R29). So the gate judges a call only when the transcript's step at `initialNumSteps` - 1 is `USER_EXPLICIT` `USER_INPUT`
and is not the recorded step: measured in the TUI, where typed prompts sat at steps 0, 2 and 4 with `initialNumSteps` 1, 3
and 5, and in a wake-up, where it was 5 with no typed step after 0. A command typed twice is judged twice. A transcript that
cannot be read is judged as typed. Steps a hook injected (`SYSTEM_SDK`) after the typed one are read past.

## Launch records (Antigravity): `.git/speckit-team/launched/<root conversation id>/`

`asked-<role>.json`, written by the always-on `invoke_subagent` entry, and `<conversation id>.json`, written by that role's own
`SessionStart` hook; both `{ "role": "<role>", "build": "<build>", "at": "<ISO time>" }`. `check launch` passes only when every
role asked for has a record of its own hooks, of this build and not older than the asking: a hook that fails there fails
without a sign (R21), so the always-on entry's record alone proves nothing about the role's. The asking also has `ask`, a hash of
the launch's prompt and workspace: of the same one asked for again within 15 s only the last needs a record (#641).
The asking is written only for a launch no gate refused, and one older than 2 minutes, or of another build, is no launch.
`check launch` is a shell command with no payload: it reads the folder with the newest `asked-*` record, and when two folders
have one from the last 10 minutes (two sessions in one repository) it exits 1 and says why, the safe reading. The skill
runs it straight after each launch, in the same turn, and it waits up to 20 s for the role's record. A role whose hooks
failed has started by then and runs on unguarded until it ends; the run stops and its work is not taken (a known limit).

## Install record: `<config dir>/hooks/speckit-agents.install.json`

One per host's config folder, as today. New field `host` (`"claude"`, `"codex"`, `"antigravity"`); a record
without it reads as `"claude"` (constitution V). For Codex and Antigravity it also lists `hookEntries`: the
exact entries the installer merged into the host's hooks file, so uninstall removes those and nothing
else; `checkedOn`, the pin at install; and for Antigravity `files`, the sha256 of each `agents/<role>.md` and
`agents/<role>-hooks.json`, which `check` and every launch compare with what is there.

## Pinned host versions: `package.json` `config`

`"codex"` and `"antigravity"`, each an exact version, beside `"claudeCode"`. CI installs Codex from the first;
`check` warns when the installed host is newer than its pin (FR-016), and on Antigravity refuses one older
(FR-015).
