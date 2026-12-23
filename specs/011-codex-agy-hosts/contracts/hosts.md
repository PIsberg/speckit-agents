# Contract: hosts

What the feature exposes: the installer's host option, the files each host gets, the edge between a
host's hook format and the hook's decisions, the first step's output, and the guardrail table. Facts
about the hosts are cited from [research.md](../research.md) by number.

## 1. Installer

```text
node install.mjs [--host claude|codex|antigravity] [--codex-dir <dir>] [--antigravity-dir <dir>]
                 [--uninstall] [--dry-run] [--force] [the existing Claude Code options]
```

- No `--host`: Claude Code, with exactly the files, bytes and settings entries of today (US3-1).
- An unknown host exits 1 before anything is written, naming the three (FR-001).
- `--board`, `--no-board`, `--fork` and `--no-fork` with another host than `claude` exit 1
  before anything is written, each with its reason (spec, Scope and Edge Cases). `--models` takes the host's own model
  names there (#634, FR-005); a Claude Code tier exits 1 the same way.
- Default folders: `CODEX_HOME` or `~/.codex`; `~/.gemini/config` (R11). `--codex-dir` and
  `--antigravity-dir` override them, for tests.
- Every file written carries the marker line, but for Antigravity's `agents/<role>-hooks.json`, JSON in the host's own shape,
  which is the installer's when `speckit-agents` is its only group and every command in it runs the team's hook;
  a file there that is not the installer's is left alone unless `--force`;
  the host's hooks file is parsed before anything is written and an unparseable one stops the install
  (FR-003). Uninstall removes the files of the host's install record and the hook entries it lists, and
  leaves the user's entries with their bytes and order (FR-004, SC-006).
- The last lines printed name the host's next steps; for Codex the first is the trust step, marked
  required (US2-4).

### Files per host

| | Claude Code | Codex | Antigravity |
|---|---|---|---|
| Agents | `agents/<role>.md` | `agents/<role>.toml`: marker comment, `name`, `description`, `developer_instructions` (the body), no `model` (R7, FR-005) | `agents/<role>.md`: `name`, `description`, `tools`, `mainAgent: false`, `hooks: [./<role>-hooks.json]`, no `model`; and `agents/<role>-hooks.json` (R13, R14) |
| Skills | `skills/<name>/SKILL.md` | the same path under the Codex folder (R8) | the same path under `~/.gemini/config` (R11); one over 24,000 bytes is written as `skills/<name>/FULL.md` with a short `SKILL.md` that runs `check` and reads it (plan D5) |
| Hook scripts | `hooks/speckit-team.mjs`, `speckit-drift.mjs` | those and `speckit-hosts.mjs`, `speckit-roles.json` | those and `speckit-hosts.mjs`, `speckit-roles.json` |
| Always-on entries | `settings.json`, from `SETTINGS_GATES` | `hooks.json`: `PreToolUse` (`.*`, D1), `UserPromptSubmit`, `SubagentStart`, `SubagentStop`, `PostToolUse` on the wait tool, each `node "<hook>" --host codex role` | `hooks.json`, one group `speckit-agents`: `PreToolUse` and `PostToolUse` on `invoke_subagent`, and `PreInvocation`, each `node "<hook>" --host antigravity role` (plan D4, FR-017) |
| Hook path | quoted | quoted (R5) | quoted (R28, US4-3) |
| Install record | `hooks/speckit-agents.install.json` | the same name in the Codex folder | the same name in `~/.gemini/config/hooks/` |

## 2. Tool names

The hook decides on Claude Code's tool names. The edge maps a host's name before any rule reads it.

| Claude Code | Codex (R2, R2b, R6) | Antigravity (R12, R13) |
|---|---|---|
| `Bash` (`command`) | `Bash` (`command`) | `run_command` (`CommandLine`) |
| `Write`, `Edit` (`file_path`) | the `apply_patch` tool, or a `Bash` command that starts with `apply_patch` (R2b, R2c): every path of the patch, as `file_paths`; a patch that cannot be read is refused for a team role | `write_file` (`Path`), and any other file tool by its path argument; one with no path this knows is refused for a team role |
| `Read` | the read tools T012 records | `read_file` (`Path`) |
| `Agent` (`subagent_type`, `prompt`) | `spawn_agent` (`agent_type`, `message`) | `invoke_subagent` (`TypeName`, `Prompt`) |

A tool the map does not know keeps its own name, so a role's `tools:` line never contains it and
`role` refuses it (FR-009), and a matcher written for Claude Code never matches it. Antigravity's own `send_message`,
`manage_task`, `list_resources` and `read_resource`, which no `tools:` list names, stay allowed to a role; `call_mcp_tool`
does not (R25).

## 3. The edge

`fromHost(host, raw)` returns the payload in Claude Code's shape; `toHost(host, event, out)` returns the
text the host reads. `out` is what the hook emits today.

| The hook's answer | Claude Code | Codex (R5) | Antigravity (R12) |
|---|---|---|---|
| no objection (no output) | no output | no output | `{"decision":"allow"}` for `PreToolUse`, `{}` otherwise (FR-013) |
| `PreToolUse` deny with a reason | as today | the same JSON | `{"decision":"deny","reason":...}` |
| `PreToolUse` `updatedInput` | as today | dropped: Codex ignores it, and `GUARDRAILS` lists what depended on it as weaker (Q1) | `{"decision":"allow","overwrite":{...}}` |
| a refused stop (`decision: "block"`) | as today | the same JSON at `SubagentStop` | `{"decision":"continue","reason":...}` |
| `additionalContext` at a role's start | as today | the same JSON at `SubagentStart` | `injectSteps` with one `systemMessage` |
| a refused typed command (`decision: "block"` at the prompt) | as today | the same JSON | `injectSteps` with one `errorMessage`, and `terminationBehavior: "terminate"` (R29) |
| `systemMessage` | as today | the same JSON | folded into `reason`, or dropped where the event has none |
| malformed or empty input, an unknown event | no decision, exit 0 | no decision, exit 0 | the no-objection answer above |

Identity: Codex's `agent_type` and `agent_id` pass through. Antigravity's payload names no agent (R13);
the edge sets `agent_type` from the `--role <role>` argument the installer writes into each per-agent command, and
`agent_id` from `conversationId`. A per-agent command is `node "<hook>" --host antigravity --role <role> role`, one for each
event, and reads the role's rules from the manifest as on Codex. An always-on entry that fires inside a launched agent
(the two ids differ) makes no decision: that agent's own entries do.

Events: Codex's `SubagentStop` reaches a role's `Stop` commands; its `UserPromptSubmit` whose `prompt`
starts with `$speckit-implement` or `$speckit-team` becomes the `UserPromptExpansion` the gate reads
(FR-012, FR-027). Antigravity's `PreInvocation` does the same from `lastUserInput`, once per typed prompt
(plan D4). A role's report is judged twice: as the `Message` of a `send_message` to its parent, refused before the parent has
it, and at its `Stop`, on the last text of its transcript, which the host sends the parent by itself (R26).

A Codex `spawn_agent` for a team role with `fork_context: true`, or with no `agent_type` while a team
role is the caller, is refused: "a team role starts from its prompt, not from this conversation" (FR-010).

## 4. The first step: `check`

`node "<hook>" --host <host> check [team] [--project <name>]`, as today's first step, then:

- **Codex**: exit 1 unless an armed record of this build was written in the last 60 seconds
  (data-model.md). The message names the fix: open `codex`, run `/hooks`, trust the speckit-agents
  entries; and `[features] hooks = true` when `codex features list` shows it off.
- **Antigravity**: exit 1 when the entries or agent files of the install record are missing or changed, or the
  installed release is older than the pinned one. `check launch`, run by the skill after the first launch of a run, exits 1
  when the launched role's own hooks left no launch record.
- Both: one `weaker: <guardrail>: <reason>` line per guardrail that is weaker or not held on this host
  (FR-016), and `newer: <host> <installed> is newer than <pinned>, the last version checked` when it is.
- Claude Code prints none of these lines.

## 5. The guardrail table

`GUARDRAILS` in `hooks/speckit-hosts.mjs`: one entry per row of README.md's guardrail table, each
`{ id, rule, claude, codex, antigravity }`, a host's value being `{ status: 'held' | 'weaker' | 'not held',
reason?, evidence? }`. `evidence` is `<test file>: <test name>` or `live: <heading in docs/hosts.md>`, and
is required for `held`. `reason` is required otherwise. `docs/hosts.md` prints the table;
`test/hosts.test.mjs` holds the doc, the data, README's rows and the named tests together (FR-014, SC-001).
