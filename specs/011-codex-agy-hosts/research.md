# Research: Codex and Antigravity as Hosts

What each host does, and where the fact comes from. **Measured** means observed on this machine;
**read** means taken from the vendor's source or docs and not reproduced. A row the design depends on
becomes a test or a live check (FR-018) and is listed with it in `docs/hosts.md`.

Sources: the probe sessions of 2026-11-03 (Codex CLI 0.166.0 against a local fake Responses API, $0;
Antigravity CLI 1.4.12, 3 small prompts); the Codex source at tag `rust-v0.166.0`
(`codex-rs/hooks/schema/generated/*.schema.json`, `codex-rs/hooks/src`, `codex-rs/agent-roles/src`), read
2026-11-29; Antigravity 1.5.19's bundled `agy-customizations` docs and
`antigravity.google/docs/subagents.md`, read 2026-11-29. Installed on 2026-11-29: Codex CLI 0.166.0,
Antigravity CLI 1.5.19.

## Codex CLI 0.166.0

| # | Fact | Source |
|---|---|---|
| R1 | A hook gets JSON on stdin with `hook_event_name`, `session_id`, `turn_id`, `cwd`, `transcript_path`, `permission_mode`, `model`, and inside a subagent `agent_id` and `agent_type`. Events seen: `SessionStart`, `UserPromptSubmit` (with `prompt`; in a subagent it is the launch message), `PreToolUse`, `PostToolUse`, `SubagentStart`, `SubagentStop` (with `last_assistant_message`, `agent_transcript_path`, `stop_hook_active`), `Stop` | measured; fields match the schemas, read |
| R2 | `tool_name` is `Bash` for a shell command (`tool_input.command`), `spawn_agent` for a launch, `multi_agent_v1wait_agent` for the wait | measured |
| R2b | An edit can arrive as the `apply_patch` tool, one call for several files | read (`pre_tool_use.rs`); not measured: the fake model of the probe was not given that tool, and with a known model name the request listed its tools in another shape |
| R2c | A patch sent through the shell tool (`apply_patch <<'EOF' ... EOF`) reaches the hook as `tool_name: "Bash"` with the whole heredoc in `tool_input.command`, and Codex applies it, on Windows too | measured 2026-11-29 |
| R2d | `write_stdin`, which polls or types into a command the shell tool started, sends no `PreToolUse` hook: "non-empty writes continue a command that already ran PreToolUse as Bash". Its text field is `chars`. In hook payloads an edit is named `apply_patch` and a launch `spawn_agent`; `Write`, `Edit` and `Agent` only select matchers | read 2026-11-29 (`core/src/tools/handlers/unified_exec/write_stdin.rs`, `core/src/tools/hook_names.rs` at the tag) |
| R3 | Hooks are declared in `<CODEX_HOME>/hooks.json` in Claude Code's shape (`hooks.<Event>[].matcher`, `.hooks[].command`), for every session. No per-agent hooks are documented | measured (file and format); read (no per-agent hooks) |
| R4 | A hook the user has not trusted never runs, and `codex exec` prints nothing about it. Trust is kept per entry in `config.toml` under `[hooks.state.'<file>:<event>:<i>:<j>']` as `trusted_hash`. `--dangerously-bypass-hook-trust` runs untrusted hooks for one invocation | measured; the state key read in the source and seen in the owner's config |
| R5 | A `PreToolUse` answer with `hookSpecificOutput.permissionDecision: "deny"` stops the call; no output and exit 0 lets it through; a crashed hook lets it through with no message; exit code 2 with a reason on stderr did not stop it; `updatedInput` was ignored and the original command ran, although the output schema has the field. A `SubagentStop` answer `{"decision":"block","reason":...}` gives the agent another turn. A `SubagentStart` answer's `additionalContext` reaches the agent's first request as a developer message. `UserPromptSubmit` and `PostToolUse` answers have the field too | measured (the start context on 2026-11-29); the last two read |
| R6 | `spawn_agent` takes `agent_type`, `message`, `task_name` and `fork_context`. `fork_context: true` forks the parent's history into the new agent; leaving `agent_type` out inherits the parent's type with a full-history fork. The report is the agent's final message | the tool's own schema as Codex sent it, recorded 2026-11-03; the report measured |
| R7 | A custom agent is `<CODEX_HOME>/agents/**/<name>.toml` with `name`, `description`, optional `nickname_candidates`, and any config key, such as `developer_instructions`. Unknown top-level shapes are rejected | read (`agent-roles`); a `name`, `description`, `developer_instructions` file measured |
| R8 | A skill is `<CODEX_HOME>/skills/<name>/SKILL.md` with `name` and `description` frontmatter. Its name is listed in every request, the main session's and a subagent's; a prompt that starts with `$<name>` puts its body in the main session's request, and `UserPromptSubmit` gets the prompt as typed | measured 2026-11-29 |
| R9 | On Windows a role's shell command runs as `pwsh.exe -Command '<command>'` | measured |
| R10 | A provider with `base_url`, `wire_api = "responses"` and `requires_openai_auth = false` in `config.toml` sends every model request to a local server; `codex exec --json --skip-git-repo-check -C <dir> "<prompt>"` runs one turn headless. `[features] hooks = true` and `multi_agent = true` were set in the probe's config | measured |

## Antigravity CLI

| # | Fact | Source |
|---|---|---|
| R11 | Customizations are found in the workspace's `.agents/` and in `~/.gemini/config/` for every project: `hooks.json`, `skills/<name>/SKILL.md`, `agents/<name>.md` | read, 1.5.19 |
| R12 | `hooks.json` is an object of named groups, each with event lists. `PreToolUse` and `PostToolUse` entries have a `matcher` on the tool name; `SessionStart`, `PreInvocation`, `PostInvocation` and `Stop` are flat lists. Payload keys are camelCase: `conversationId`, `hookEventName`, `cwd`, `workspacePaths`, `transcriptPath`, `lastUserInput`, `toolCall.name`, `toolCall.args`, `stepIdx`. A `PreToolUse` answer is `{"decision":"allow"|"deny"|"ask"|"force_ask","reason":...,"overwrite":{...}}`; a `Stop` answer `{"decision":"continue","reason":...}` keeps the agent going; `SessionStart` and `PreInvocation` answer with `injectSteps`. A command runs through `cmd /c` on Windows, in the folder of its `hooks.json`, with a 30 s default timeout | read, 1.5.19 |
| R13 | On 1.4.12: an empty answer refused the call; a hook that failed refused it; a quoted absolute hook path on Windows was mangled and the hook failed, an unquoted one worked; the payload has no field naming the acting agent; hooks named in an agent file's `hooks:` list fired only inside that agent; a launch is `invoke_subagent` with `TypeName`, `Prompt` and `Role`; a role reports through a message tool and the parent polled on a timer; once, a role's PowerShell did not find `node` although the hook's `node` ran | measured, 1.4.12 |
| R14 | An agent file's frontmatter: `name`, `description`, `tools` (a list; a misspelt tool name may hang the subagent), `mainAgent`, `subagent`, `model` (`inherit`, `flash`, `pro`), `commandExecutionPolicy`, `mcpServers`, `skills`. `hooks` is not in the documented list | read, 1.5.19; whether `tools` is enforced and whether `hooks:` still works are not measured on 1.5.19 |
| R15 | Spec Kit 1.2.5 lists both hosts as integrations and marks Antigravity unsafe to install beside another | measured 2026-11-03 (`specify integration list`) |
| R16 | Spec Kit 1.2.5's Codex integration (`specify init --here --integration codex`) lays its skills in `.agents/skills/<name>/SKILL.md`; against Claude Code's they differ in three frontmatter lines and the command prefix (`$speckit-plan` for `/speckit-plan`) | measured 2026-11-29 (both inits side by side, `diff` of five skills) |
| R17 | Codex 0.166.0 stops a typed prompt on a `decision: "block"` answer to `UserPromptSubmit`: no request reaches the model | measured 2026-11-29, fake API (`test/e2e-codex.test.mjs`) |
| R18 | Codex 0.166.0 puts the folder a shell call names for itself (`workdir`) in the hook payload's `cwd`: a command sent with `workdir: <repo>/src` was judged from `src` | measured 2026-11-29, fake API (`test/e2e-codex.test.mjs`, 011 T038) |
| R19 | `codex exec --json` prints no reason for a prompt a `UserPromptSubmit` hook stopped: the turn completes with 0 tokens. Whether the TUI shows the reason is not measured | measured 2026-11-29, fake API |
| R20 | Codex 0.166.0 returns from a shell command after 10 s by default while it still runs ("Process running with session ID N", no output); an empty `write_stdin` for that session waits for it and returns the output | measured 2026-11-29, fake API (a 14 s command, probed twice) |

### Antigravity CLI 1.6.1, measured 2026-12-20 (T028)

10 prompts with `agy -p` on `gemini-4-hydrogen-low`, Windows 11, hooks in a scratch workspace's `.agents/` (the owner's own
global `PreInvocation` hook ran in each, the control without hooks included) and, for R23's global agent, one agent in `~/.gemini/config/agents/` (removed after; the folder's checksum was the same before and
after). The Gemini weekly quota read 99% left before and 97% after. One run each, so a fact about what the model did is a
single observation. Where a row differs from R13, it replaces it: R13 is 1.4.12's.

| # | Fact | Against 1.4.12 |
|---|---|---|
| R21 | **A hook that fails lets the action through.** A `PreToolUse` hook that exited 1, one that answered nothing and one that answered `{}` each let the call run, as with no hook at all; a `PreInvocation` hook that exited 1 let the turn go on. Only the log file says so. The bundled docs say the same of a timeout, a missing program and invalid JSON (read) | reversed: both refused the call |
| R22 | `{"decision":"deny","reason":...}` stops the call and the model gets the reason; `overwrite` changed the command that ran, and the model is told which keys changed; `allow` does not lift an `ask` rule of the user's own permissions: the command was still refused, as `-p` cannot ask | not measured then |
| R23 | Hooks named in an agent file's `hooks:` list fire in that agent only, from the workspace and from `~/.gemini/config/agents/`. An entry in the workspace's `hooks.json` fired in the main session **and in the agent it launched**. An entry in the global `hooks.json`, where the installer writes, was not recorded | the second half was not seen |
| R24 | No payload field names the acting agent. A role's `conversationId` differs from its `rootConversationId`; in the main session they are equal | new field |
| R25 | `tools:` is enforced for the file tools: a role without `write_file` had none. Asked for its tools, that role also named `send_message`, `call_mcp_tool`, `list_resources`, `read_resource` and `manage_task`, which its list did not hold. It called only the first, on a machine with tool servers set up; so a tool server may be a route to a write the list does not close | enforcement not measured then |
| R26 | **A report reaches the parent by two routes.** A role sends it with `send_message` (`Message`, `Recipient`: the parent's conversation), which the parent gets at once; and when the role goes idle the host sends the parent its last text ("This was the subagent's most recent response"), also when a hook had denied the message. `Stop` carries no text. `{"decision":"continue","reason":...}` gave the role another turn, with `continuationActive: true` at its next stop, but the parent had the message 3 s before that stop was refused. The parent made no model call while it waited | the parent polled then |
| R27 | `injectSteps` at a role's `SessionStart` is in its conversation before its first model call | not measured then |
| R28 | A quoted absolute hook path works on Windows, one with a space in it too. A role's PowerShell ran `node` | reversed on both |
| R29 | A typed `/<skill>` with `-p` is **inlined** and cut after 24,000 bytes ("<truncated 28946 bytes>"), with the skill file's path above it. `PreInvocation` gets what was typed in `lastUserInput`; `terminationBehavior: "terminate"` with an `errorMessage` stopped the turn before any model call, printed the reason and exited 3. `PreInvocation` runs before **every** model call, in launched agents too; when a role's message or its end wakes the main session, `invocationNum` is 0 again and `lastUserInput` is still the first prompt | not measured then |

The tools' names and arguments: `run_command` (`CommandLine`), `write_file` (`Path`, `Content`, `Overwrite`), `read_file`
(`Path`), `invoke_subagent` (`TypeName`, `Prompt`, `Role`), `send_message`. R12's `view_file` was not seen.

Three more prompts the same day (T040), one with `-p` and two in the TUI, driven with vhs 2.0.1 in this repository, a folder the
owner had trusted before. A folder that is not trusted gets a question at the TUI's start, which the probe did not answer.

| # | Fact |
|---|---|
| R30 | One `read_file` with no range gave a file of 46,000 bytes whole, and one of 60,000 bytes up to byte 46,080, with a note saying so |
| R31 | `SessionStart`, `PreInvocation` and `PreToolUse` entries in the global `~/.gemini/config/hooks.json` fire, through a quoted path |
| R32 | In the TUI as with `-p`: a typed `/<skill>` is cut at the same byte (markers 1,000 and 23,000 seen, 25,000 not), and `terminate` with an `errorMessage` stops a typed command before any model call, the reason on screen and the session open |
| R33 | In the TUI an `allow` does not lift an `ask` rule either: the user is asked as without a hook |
| R34 | A launch's return fires `PostToolUse` on `invoke_subagent` with the call's `id`; one the host refused has the reason in `error` and an empty `result`, an accepted one the reverse (1.6.3, 2026-12-23, `-p`; the refusals: an unknown agent, and `Workspace: "branch"` in a repository with no commit; the hook knows those two texts only, since what a timeout or a cancel sends is not measured) |

Not measured: an edit tool that changes part of a file, what
a `call_mcp_tool` payload holds, macOS and Linux.

## Choices

- **The edge is its own module, not code in the hook.** Rationale: Claude Code's path stays byte for byte
  what it is (US3), and the hook loads the module only for a host that needs it, as it loads the drift
  check. Alternative: host branches inside each mode, rejected because FR-006 asks for one decision logic.
- **A role's rules on Codex come from a manifest the installer writes from the agents' frontmatter.**
  Rationale: FR-007 asks for the same source as Claude Code's frontmatter. Alternative: a second table in
  the hook, rejected as a twin that drifts.
- **Hooks in force are proved by a record the hook writes when the check's own call passes it.**
  Rationale: R4 shows Codex says nothing when it skips an untrusted hook, and its trust hash is its own
  format; a record written by the hook is true whatever Codex's reason for not running it. Alternative:
  read `config.toml`'s `[hooks.state]`, rejected: it needs a TOML reader and Codex's hash rule.
- **No TOML parser.** The installer writes agent files whole and reads none; it never edits
  `config.toml`. What the user must switch on there (`[features] hooks`) the first step names.
