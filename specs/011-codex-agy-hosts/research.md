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

To measure on 1.5.19 before pull request C relies on them (D3, T028): R13's rows, R14's two open points,
an explicit `deny`, `overwrite`, a refused stop, `injectSteps` at a role's start, and what a failed
`PreInvocation` hook does to the turn (plan D4).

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
