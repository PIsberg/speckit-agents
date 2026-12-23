# Hosts

Which assistants the team installs for, what holds on each, and what was measured about them.

| Host | State | Install | Tested |
|---|---|---|---|
| Claude Code | the reference: every rule is designed here first | `node install.mjs` | `npm test`, the end-to-end tests with the real CLI, live results |
| Codex CLI | experimental (feature 011) | `node install.mjs --host codex` | `test/e2e-codex.test.mjs`: the real CLI against a fake API in CI, at the version `package.json` `config.codex` names. No run with a real model is recorded yet |
| Antigravity CLI | experimental (feature 011); the release `package.json` `config.antigravity` names is the oldest supported | `node install.mjs --host antigravity` | the payloads that release sent a hook, replayed in `test/hosts.test.mjs`, and the installed files in `test/install-hosts.test.mjs`. One whole run of the team with a real model, 2026-12-23 ([live results](live-results.md#the-whole-team-on-antigravity-side-by-side-011-t036-635-2026-12-23)) |

The plan, its decisions and what each host was measured to do are in
[specs/011-codex-agy-hosts/](../specs/011-codex-agy-hosts/plan.md).

## Codex: install and first run

```sh
node install.mjs --host codex        # into $CODEX_HOME or ~/.codex; --codex-dir <dir> for another folder
```

It writes the nine agents as `agents/<role>.toml`, the three skills, the hook scripts with
`speckit-roles.json`, and five entries in `hooks.json`; your own entries there keep their place, and
`config.toml` is never touched. `--uninstall` removes exactly that and puts your `hooks.json` back.

Then, once:

1. **Trust the hooks.** Start `codex`, type `/hooks`, and trust the speckit-agents entries. Codex runs no hook
   you have not trusted and says nothing when it skips one, so until you do, no guardrail is in force.
2. See that `codex features list` shows `hooks` and `multi_agent` as true.
3. Set the repository up with Spec Kit: `specify init --here --integration codex`, which lays Spec Kit's skills in
   `.agents/skills/`. A repository already set up for Claude Code works as it is: the roles take their phase text
   from the hook, which reads `.agents/skills/` first and `.claude/skills/` otherwise.
4. There, type `$speckit-team <feature idea>`, or `$speckit-patch <change>` for a
   small change.

The first step of both commands runs the hook's `check`. On Codex it stops the run with the trust step unless
the team's hook saw that very call, so an untrusted, outdated or switched-off hook cannot go unnoticed. It then
prints one `weaker:` line per rule below that is weaker on Codex, and `newer:` when your Codex is newer than
the version the team was last checked on.

### What is weaker on Codex

- **A shell write is not always read before it runs.** A patch is, whichever way it is sent, and so is a shell
  write, under PowerShell too, which Codex uses for a role's commands on Windows: `Set-Content`, `New-Item`, `Copy-Item`
  and the other write cmdlets, their aliases and redirections ([#541](https://github.com/PIsberg/speckit-agents/issues/541)).
  Codex's payload does not name the shell, so the edge reads every shell command on Windows as PowerShell's. Codex
  sends no hook for text typed into a running command. The lane check at the role's stop reads everything the
  role changed and sends it back.
- **git's network transports stay on for the fast track.** Codex ignores a command a hook rewrote. `git push`,
  `gh` and the other history commands are still refused, and a moved remote ref still stops the run.
- **A model that follows the implement skill by itself is not gated.** A typed `$speckit-implement` is.
- **Not available:** `--team skill-agents` and `--team hybrid` (their rules live in a skill's hooks, which Codex
  does not have; the hook stops a request typed with either, before the model is asked), and `--side-by-side`: a launch
  there takes no folder, and a shell call from another one is refused
  ([#635](https://github.com/PIsberg/speckit-agents/issues/635)).
- **One hook process per tool call in every Codex session.** Codex has one `hooks.json` for all sessions and no
  hooks of an agent's own, so the entries match every tool; outside a Spec Kit repository the process exits with
  nothing to say (46 ms on Windows for the hook's shortest path).

## Antigravity: install and first run

```sh
node install.mjs --host antigravity  # into ~/.gemini/config; --antigravity-dir <dir> for another folder
```

It writes the nine agents as `agents/<role>.md`, each with a hooks file of its own beside it
(`agents/<role>-hooks.json`), the three skills, the hook scripts with `speckit-roles.json`, and one group,
`speckit-agents`, in `hooks.json`. That group matches a launch and the call that answers a typed command, and no
other tool. Your own groups keep their place. `--uninstall` removes exactly that.

There is no trust step. Set the repository up with `specify init --here --integration agy` (one set up for Claude Code
works as it is), start `agy` there and type `/speckit-team <feature idea>`, or `/speckit-patch <change>` for a small change.

Antigravity cuts a typed skill after 24,000 bytes, so `speckit-team` is two files there: a `SKILL.md` of about 3 KB
that runs `check` and has the model read `FULL.md`, the whole text, in one read.

Two checks stand in for what the host does not tell. A hook that fails, or whose file is gone, lets the call through
and says nothing, so:

- `check`, the first step, exits 1 when an agent, its hooks file or the `speckit-agents` group is missing or not as
  installed, or when `agy` is older than the release the hooks were checked on.
- `check launch`, run straight after each launch, exits 1 unless that role's own hooks left a record since the launch.
  Two launched in one turn need a record each. A launch the host itself refused needs none: its return says so to the
  hook, which drops it (#641); after any other error the launch still needs its record. It waits up to 20 seconds for a record. A role that started without its hooks is running
  by then: the skill stops the run and takes none of its work. Two sessions that launch in one repository within 10 minutes cannot be told
  apart, so `check launch` refuses both.

### What is weaker on Antigravity

- **git's network transports stay on for the fast track**, since whether a command a hook rewrote passes your own
  permission rules there is not measured. `git push`, `gh` and the other history commands are still refused.
- **A model that follows the implement skill by itself is not gated.** A typed `/speckit-implement` is.
- **Not available:** `--team skill-agents` and `--team hybrid` (a skill there has no hooks of its own; the hook stops a
  request typed with either). `--side-by-side` is: each implementer gets a git worktree through the launch's
  `Workspace: "branch"`, and the test-writers go one after another, since `write_file` replaces a whole file ([#635](https://github.com/PIsberg/speckit-agents/issues/635)).
- **A file tool other than `write_file` was never recorded.** One is judged by the paths its arguments name, and refused
  for a role when it has an argument the hook does not know.
- **Every model call of every session starts one hook process**, since `PreInvocation` has no matcher; outside a Spec Kit
  repository it ends at once.

## One repository's own install

The folder options take a repository's own folder, so the team is there for that repository alone ([#636](https://github.com/PIsberg/speckit-agents/issues/636)):

```sh
node install.mjs --host codex --codex-dir <repo>/.codex
node install.mjs --host antigravity --antigravity-dir <repo>/.agents
```

- **Codex loads such a team only in a project it trusts**: accept its question when `codex` starts there (the question itself
  was not measured; `trust_level = "trusted"` for the project in `config.toml` was). In one it does not trust, the hooks do not
  run and the roles are unknown, but the typed skill is still there; its first step, `check`, then stops the run and says so. The hooks need their own trust as well, as after any install. In a project that is trusted while the
  hooks are not, a role starts and nothing holds it until `check` is run.
- **An install in `<repo>/.agents` shuts Codex out of that repository.** Codex reads the skills there too. With a team of its own as
  well it gives the model neither copy: the hook stops the typed command, `check` exits 1, and the installer that writes the second
  one says so. Without one it runs Antigravity's copy of the skill with no guardrail, and nothing stops that, since Codex then has
  no hook of the team; only the install into `.agents` warns of it. Where both assistants are used, install Antigravity's team for the user.
- **Keep one install.** With the team in the user's folder and in the repository's, Codex puts neither copy of a typed
  `$speckit-team` in the request. The hook stops the command at the prompt, wherever in it the name stands, and `check` exits 1, each naming both
  folders and the command that removes one. On Antigravity which copy wins is not measured: `check` stops the run when the two
  are of different builds and prints a `note:` when they are the same. The installer says so too when it writes the second.
- **The hook command holds the folder's absolute path**, so an install committed to git works only in a clone at the same path.
  Each of you runs the installer instead.
- **No role may write the installed files**, by a tool or in a shell command the hook can read: the hook's folder, the files that
  register it, and every agent and skill the installer wrote. Your own agents and skills beside them stay the implementer's to change,
  and `mkdir -p .agents/skills` or `git restore --staged` on such a folder passes.
- Files under `.codex/` and `.agents/` count as an assistant's setup, like `.claude/`: left uncommitted they do not refuse
  `APPROVED`, and a commit of them is no production code to the Test-First check.

## Models on Codex and Antigravity

An installed role names no model and runs on the session's. `--models` ([#634](https://github.com/PIsberg/speckit-agents/issues/634))
names one, in the host's own words, since the tiers of the Claude Code install (`sonnet`, `opus`, `fast`) mean nothing there:

```sh
node install.mjs --host codex --models <model>              # every role on <model>
node install.mjs --host codex --models <model>,<stronger>   # architect and spec-auditor on the second
node install.mjs --host antigravity --models flash,pro
node install.mjs --host codex --models default              # back to the session's model
```

Later reruns keep the choice. The two roles with the second model are the ones that run on opus in Claude Code. There is no
`fast`: it rewrites a launch, which Codex ignores and which is not measured on Antigravity.

- **Codex** takes any name its provider has. The installer cannot know that list, so a wrong name shows only when a role starts.
- **Antigravity** takes `inherit`, `flash` or `pro`, and any other name is refused. Each stands for a model **and** an effort: in a
  session on Gemini Hydrogen (Low), `flash` ran on Gemini Hydrogen (High) and `pro` on Gemini Helium (XHigh), 2026-12-23 on 1.6.1.
  So `flash` is not a cheaper choice than a session already set low.

What a choice saves, or does to a role's work, is not measured on either host.

## The host edge

[`hooks/speckit-team.mjs`](../hooks/speckit-team.mjs) decides on Claude Code's hook payloads and answers
in Claude Code's format. A hook command that starts with `--host <name>` names another assistant;
[`hooks/speckit-hosts.mjs`](../hooks/speckit-hosts.mjs) then translates the payload in and the answer
out, so no guardrail's logic differs by host. With no `--host`, or `--host claude`, that module is not
read: `test/hosts.test.mjs` runs every mode from a copy of `hooks/` without it and compares the answers
byte for byte.

| The hook's answer | Claude Code | Codex | Antigravity |
|---|---|---|---|
| no objection | no output | no output | `{"decision":"allow"}` for a tool call and for a payload whose event cannot be read, `{}` otherwise |
| a refused tool call | `permissionDecision: "deny"` with the reason | the same JSON | `{"decision":"deny","reason":...}` |
| a rewritten command (`updatedInput`) | as written | dropped: Codex ignores it | `{"decision":"allow","overwrite":{...}}` |
| a refused stop | `decision: "block"` with the reason | the same JSON | `{"decision":"continue","reason":...}` |
| context at a role's start | `additionalContext` | the same JSON | `injectSteps` with one system message |

On Antigravity a role's own hooks file names the role (`--role <role>`), since no payload does. `send_message` to the
conversation that launched it is the role's report, refused before the parent has it when its last line is missing; the
last text of the transcript is the report at a stop. A typed command is judged at the model call that answers it, once for
each time it is typed, and at any other model call the main session is told what the hooks said inside a role.

On Codex the payload is translated too: a launch (`spawn_agent`) becomes the launch the gate reads, a patch
becomes a write of every file it names, a typed `$speckit-implement` or `$speckit-team` the typed command.
What the edge cannot read with certainty it marks unreadable, and the hook refuses that call for a team role: a
shell command that names `apply_patch` in any form but one patch alone, a shell command run from another folder
than the one the role started in, text typed into a running command. Codex puts the folder a call names for itself
in the payload's `cwd`, which is where the hook finds its repository, so the hook notes where each team agent
started (`hooks/speckit-agents.starts/` beside the hook, removed by `--uninstall`) and judges every later call of
that agent from there: a role cannot pick the repository it is judged in. A team role the hook did not see
start (its hooks were not in force then, or the note is gone) has every tool call refused until it is launched
again. The notes are as safe as the hook script beside them, no safer: a role that can write into that folder
needs no other way round, on Codex as on Claude Code.
Codex has no hooks of an agent's own, so all its entries run `role`, which finds the acting role in the
payload and runs the commands of that role's Claude Code frontmatter, from `speckit-roles.json`. A host name
the hook does not know, or the module missing from beside the hook, gets one message and no decision.

## Guardrails by host

One row per row of [README.md's guardrail table](../README.md#guardrails), from `GUARDRAILS` in
`hooks/speckit-hosts.mjs`. A cell is `held` with the test behind it, or `weaker` or `not held` with the
reason. `test/hosts.test.mjs` fails when this table, the data, README's rows or a named test disagree.

| Guardrail | Claude Code | Codex | Antigravity |
|---|---|---|---|
| `scope only <prefixes>` | held: test/e2e.test.mjs: architect's and product-owner's scope hooks deny a Write outside their lanes | weaker: held for a patch, for a shell write before it runs (PowerShell's on Windows too, #541) and at the role's stop; text typed into a running command is not read before it takes effect, for which Codex sends no hook | held: test/hosts.test.mjs: 011 T029 FR-006 FR-011 US4-2: on Antigravity each role's own commands decide as they do on Claude Code, for write_file, a shell write, a message and a stop |
| `scope tests` | held: test/e2e.test.mjs: test-writer may not write production code, and its report must end in RED, BLOCKED or FIXED | weaker: held for a patch, for a shell write before it runs (PowerShell's on Windows too, #541) and at the role's stop; text typed into a running command is not read before it takes effect, for which Codex sends no hook | held: test/hosts.test.mjs: 011 T029 FR-006 FR-011 US4-2: on Antigravity each role's own commands decide as they do on Claude Code, for write_file, a shell write, a message and a stop |
| `scope no-tests` | held: test/e2e.test.mjs: implementer may not change tests, and its lane check catches a test written through Bash | weaker: held for a patch, for a shell write before it runs (PowerShell's on Windows too, #541) and at the role's stop; text typed into a running command is not read before it takes effect, for which Codex sends no hook | held: test/hosts.test.mjs: 011 T029 FR-006 FR-011 US4-2: on Antigravity each role's own commands decide as they do on Claude Code, for write_file, a shell write, a message and a stop |
| `scope protected` | held: test/hook.test.mjs: scope protected: Spec Kit, CI and agent-team paths are denied before the write (FR-007, FR-001, US3-1) | weaker: held for a patch, for a shell write before it runs (PowerShell's on Windows too, #541) and at the role's stop; text typed into a running command is not read before it takes effect, for which Codex sends no hook | held: test/hosts.test.mjs: 011 T029 FR-006 FR-011 US4-2: on Antigravity each role's own commands decide as they do on Claude Code, for write_file, a shell write, a message and a stop |
| `patch` | held: test/e2e.test.mjs: over budget, patcher's next tool call is denied and nothing is accepted (FR-007, US3-1) | weaker: the budget, the protected paths and the history commands hold; git's network transports stay on, since Codex ignores a command a hook rewrote; and a shell write is read as in the scope rows | weaker: the budget, the protected paths and the history commands hold; git's network transports stay on, since whether a command a hook rewrote passes the user's own permission rules on Antigravity is not measured |
| `ends DONE FAILED ESCALATE` | held: test/e2e.test.mjs: patcher's report must end in DONE, FAILED or ESCALATE (FR-002, US3-2) | held: test/hosts.test.mjs: 011 T026 FR-011: on Codex each role's own commands decide as they do on Claude Code, for a patch, a shell write and a stop | held: test/hosts.test.mjs: 011 T029 FR-006 FR-011 US4-2: on Antigravity each role's own commands decide as they do on Claude Code, for write_file, a shell write, a message and a stop |
| `scope none` | held: test/e2e.test.mjs: #209 #210: a Bash write outside the lane is denied before it runs, for a writing agent and a read-only one | weaker: held for a patch, for a shell write before it runs (PowerShell's on Windows too, #541) and at the role's stop; text typed into a running command is not read before it takes effect, for which Codex sends no hook | held: test/hosts.test.mjs: 011 T029 FR-006 FR-011 US4-2: on Antigravity each role's own commands decide as they do on Claude Code, for write_file, a shell write, a message and a stop |
| every `scope` rule | held: test/hook.test.mjs: no agent may write the guardrail state under .git/ | weaker: held for a patch, for a shell write before it runs (PowerShell's on Windows too, #541) and at the role's stop; text typed into a running command is not read before it takes effect, for which Codex sends no hook | held: test/hosts.test.mjs: 011 T029 FR-006 FR-011 US4-2: on Antigravity each role's own commands decide as they do on Claude Code, for write_file, a shell write, a message and a stop |
| `scope role` | held: test/e2e.test.mjs: 009 T011 FR-008 US3-6 contract 5 and 8: a role skill's lane holds in the session, and a resumed prompt ends the role afterwards | not held: --team skill-agents and --team hybrid are not available on Codex: their rules are declared in a skill's hooks, which Codex does not have, so the hook stops a request typed with either | not held: --team skill-agents and --team hybrid are not available on Antigravity: a skill there has no hooks of its own, so the hook stops a request typed with either |
| `lane role` | held: test/e2e.test.mjs: 009 T014 FR-008 US3-6 contract 6: a test written through Bash under the implementer skill blocks the Stop with the lane check | not held: --team skill-agents and --team hybrid are not available on Codex: their rules are declared in a skill's hooks, which Codex does not have, so the hook stops a request typed with either | not held: --team skill-agents and --team hybrid are not available on Antigravity: a skill there has no hooks of its own, so the hook stops a request typed with either |
| `gate` | held: test/e2e.test.mjs: test-writer's gate denies its first tool call until spec-auditor has passed | held: test/e2e-codex.test.mjs: 011 T022 US1-3: on Codex, every tool call of an implementer is refused until the audit has passed, and its report still comes back | held: test/hosts.test.mjs: 011 T029 US1-3: on Antigravity, before the audit passed, every tool call of an implementer is refused and its report still goes |
| `gate retries` | held: test/e2e.test.mjs: implementer's RED is counted at its Stop, and the third in a row stops the next implementer | held: test/hosts.test.mjs: 011 T026 FR-011: on Codex each role's own commands decide as they do on Claude Code, for a patch, a shell write and a stop | held: test/hosts.test.mjs: 011 T029 FR-006 FR-011 US4-2: on Antigravity each role's own commands decide as they do on Claude Code, for write_file, a shell write, a message and a stop |
| `result` | held: test/e2e.test.mjs: reports through SubagentHandback: implementer's is counted, spec-gatekeeper's must end in its word | held: test/hosts.test.mjs: 011 T026 FR-011: on Codex each role's own commands decide as they do on Claude Code, for a patch, a shell write and a stop | held: test/hosts.test.mjs: 011 T029 US4-5: on Antigravity a report without its last line is refused before the parent has it, sent back once at the stop, and recorded |
| `gate` | held: test/e2e.test.mjs: a typed /speckit-implement is stopped before any model call until spec-auditor has passed | weaker: a typed $speckit-implement is refused before the audit passed, and a launch is recorded; a model that follows the implement skill by itself makes no call a hook sees on Codex | weaker: a typed /speckit-implement is stopped before any model call until the audit passed, and a launch is recorded; a model that follows the implement skill by itself makes no call a hook sees on Antigravity |
| `verdict` | held: test/e2e.test.mjs: spec-auditor's Stop asks once for a missing VERDICT line, then records the verdict | held: test/e2e-codex.test.mjs: 011 T022 US1-4: on Codex, spec-auditor's verdict is recorded at its stop, and a later change to the spec shuts the gate again | held: test/hosts.test.mjs: 011 T029 US4-5: on Antigravity a report without its last line is refused before the parent has it, sent back once at the stop, and recorded |
| `lane tests` / `lane no-tests` | held: test/e2e.test.mjs: test-writer's Stop: the lane check catches production code written through Bash, and the report must end in RED, BLOCKED or FIXED | held: test/e2e-codex.test.mjs: 011 T022 FR-011: on Codex, a report without its last word is sent back once, and the lane check reads what the role wrote through the shell | held: test/hosts.test.mjs: 011 T029 FR-006 FR-011 US4-2: on Antigravity each role's own commands decide as they do on Claude Code, for write_file, a shell write, a message and a stop |
| `lane only <prefixes>` | held: test/e2e.test.mjs: product-owner's and architect's Stop: the lane check catches a file written through Bash (#88) | held: test/hosts.test.mjs: 011 T026 FR-011: on Codex each role's own commands decide as they do on Claude Code, for a patch, a shell write and a stop | held: test/hosts.test.mjs: 011 T029 FR-006 FR-011 US4-2: on Antigravity each role's own commands decide as they do on Claude Code, for write_file, a shell write, a message and a stop |
| `lane none` | held: test/e2e.test.mjs: #412: read-only agents' Stop: lane none sends spec-auditor back for a node -e write and warns about spec-gatekeeper's | held: test/hosts.test.mjs: 011 T026 FR-011: on Codex each role's own commands decide as they do on Claude Code, for a patch, a shell write and a stop | held: test/hosts.test.mjs: 011 T029 FR-006 FR-011 US4-2: on Antigravity each role's own commands decide as they do on Claude Code, for write_file, a shell write, a message and a stop |
| `start` | held: test/e2e.test.mjs: a Project line in test-writer's launch puts the project block in its first model request (007 US1, FR-003) | held: test/e2e-codex.test.mjs: 011 T022 FR-026: on Codex, what the start hook hands a role is in the role's first request | held: test/hosts.test.mjs: 011 T029 FR-026: on Antigravity what the start hook hands a role is injected before its first model call |
| `project <name> [--init]` | held: test/hook.test.mjs: project: prints the block, instructions indented, knowledge files sorted with sizes, dotfiles left out (007 FR-003, FR-004) | held: test/hosts.test.mjs: 011 T026: the hook's shell commands print the same with the host named | held: test/hosts.test.mjs: 011 T026: the hook's shell commands print the same with the host named |
| `module [<name>]` | held: test/modules.test.mjs: 014 FR-013 FR-002: module lists the repository's modules with their source, or none | held: test/hosts.test.mjs: 011 T026: the hook's shell commands print the same with the host named | held: test/hosts.test.mjs: 011 T026: the hook's shell commands print the same with the host named |
| `check` | held: test/e2e.test.mjs: #230: a personal install shadows a project one of another build, and the skill's check stops the run | held: test/install-hosts.test.mjs: 011 T018 FR-015 US2-1 SC-005: on Codex, check stops the run unless the team's hook saw the check's own call just now | held: test/install-hosts.test.mjs: 011 T033 FR-015: on Antigravity, check stops the run when an installed agent, its hooks file or the hook group is missing or changed |
| `decisions --recommended` | held: test/hook.test.mjs: decisions --recommended records each answer, renames the section and applies the recommended Spec: lines | held: test/hosts.test.mjs: 011 T026: the hook's shell commands print the same with the host named | held: test/hosts.test.mjs: 011 T026: the hook's shell commands print the same with the host named |
| `clarifications --recommended` | held: test/hook.test.mjs: #427: clarifications --recommended records each recommended answer under today's session and drops ## Open Questions | held: test/hosts.test.mjs: 011 T026: the hook's shell commands print the same with the host named | held: test/hosts.test.mjs: 011 T026: the hook's shell commands print the same with the host named |
| `phase specify [<short-name>]`, `phase plan`, `phase analyze` | held: test/hook-phase.test.mjs: phase plan runs Spec Kit's two setup scripts and writes what they answered into the skills, in one call | held: test/hosts.test.mjs: 011 T026: the hook's shell commands print the same with the host named | held: test/hosts.test.mjs: 011 T026: the hook's shell commands print the same with the host named |
| `relay` | held: test/e2e.test.mjs: #231: an out-of-lane file a subagent leaves behind is named in the main session's next request | held: test/hosts.test.mjs: 011 T012: what the team's hooks said inside a role reaches the main session when its wait returns | held: test/hosts.test.mjs: 011 T029: on Antigravity what the team's hooks said inside a role reaches the main session at its next model call |
| `ends --record APPROVED REJECTED` | held: test/e2e.test.mjs: spec-gatekeeper's report must end in APPROVED or REJECTED, and the word is recorded | held: test/hosts.test.mjs: 011 T026 FR-011: on Codex each role's own commands decide as they do on Claude Code, for a patch, a shell write and a stop | held: test/hosts.test.mjs: 011 T029 FR-006 FR-011 US4-2: on Antigravity each role's own commands decide as they do on Claude Code, for write_file, a shell write, a message and a stop |
| `ends RED BLOCKED FIXED` | held: test/e2e.test.mjs: test-writer may not write production code, and its report must end in RED, BLOCKED or FIXED | held: test/e2e-codex.test.mjs: 011 T022 FR-011: on Codex, a report without its last word is sent back once, and the lane check reads what the role wrote through the shell | held: test/hosts.test.mjs: 011 T029 US4-5: on Antigravity a report without its last line is refused before the parent has it, sent back once at the stop, and recorded |
| `gate scope load` | held: test/e2e.test.mjs: 012 T006 FR-004: load-tester may write a load test but not production code | weaker: held for a patch, for a shell write before it runs (PowerShell's on Windows too, #541) and at the role's stop; text typed into a running command is not read before it takes effect, for which Codex sends no hook | held: test/hosts.test.mjs: 011 T029 FR-006 FR-011 US4-2: on Antigravity each role's own commands decide as they do on Claude Code, for write_file, a shell write, a message and a stop |
| `lane load` | held: test/e2e.test.mjs: #421: load-tester's Stop: lane load sends it back for a file written outside its lane through node -e | held: test/hosts.test.mjs: 011 T026 FR-011: on Codex each role's own commands decide as they do on Claude Code, for a patch, a shell write and a stop | held: test/hosts.test.mjs: 011 T029 FR-006 FR-011 US4-2: on Antigravity each role's own commands decide as they do on Claude Code, for write_file, a shell write, a message and a stop |
| `ends PASS FAIL "NOT MEASURED"` | held: test/e2e.test.mjs: 012 T006 FR-006: load-tester's report without a verdict line is sent back once, naming the three lines, and NOT MEASURED goes through | held: test/hosts.test.mjs: 011 T026 FR-011: on Codex each role's own commands decide as they do on Claude Code, for a patch, a shell write and a stop | held: test/hosts.test.mjs: 011 T029 FR-006 FR-011 US4-2: on Antigravity each role's own commands decide as they do on Claude Code, for write_file, a shell write, a message and a stop |
| `probe [--since <busy>,<ms>]` | held: test/hook.test.mjs: 012 T014 FR-013 SC-006 contract 6: probe prints one reading line and exits 0 in any directory | held: test/hosts.test.mjs: 011 T026: the hook's shell commands print the same with the host named | held: test/hosts.test.mjs: 011 T026: the hook's shell commands print the same with the host named |
| `ends "VERDICT: PASS" "VERDICT: FAIL"` | held: test/e2e.test.mjs: security-reviewer's report must end in VERDICT: PASS or VERDICT: FAIL | held: test/hosts.test.mjs: 011 T026 FR-011: on Codex each role's own commands decide as they do on Claude Code, for a patch, a shell write and a stop | held: test/hosts.test.mjs: 011 T029 FR-006 FR-011 US4-2: on Antigravity each role's own commands decide as they do on Claude Code, for write_file, a shell write, a message and a stop |

## Antigravity live check

Antigravity has no fake API, so its facts come from real prompts. Last run 2026-12-20 on Antigravity CLI 1.6.1, Windows 11,
`gemini-4-hydrogen-low`, 13 prompts that reached the model, 11 with `agy -p` and 2 in the TUI (a third typed command was stopped before any model call), about 2% of a week's Gemini quota. It checks what the host does,
and in step 12 one role of the installed team: a whole run of the team there is still owed (T036 of feature 011). Run it again when `config.antigravity` in `package.json` moves.

In a scratch git repository, put a hook in `.agents/hooks.json` that writes its stdin to a file and answers as the step says,
and run `agy -p "<prompt>"` there:

1. Answer `allow`; ask for a shell command, a file written and the file read. The payloads are the `-main` fixtures in
   `test/fixtures/hosts/antigravity/`.
2. Answer `deny` with a reason to a write, and `allow` with `overwrite` to a command, through a quoted hook path.
3. An agent in `.agents/agents/` with a short `tools:` list and its own `hooks:`; its `Stop` hook answers `continue` once. Have
   the main session launch it and ask it for its tools. The payloads are the `-role` fixtures.
4. Exit 1 at `run_command` and before the model call, and answer nothing at `write_file`. Then the same prompt with no hook,
   and with a hook that answers `{}`: the two controls that tell a refusal by the hook from one by the host.
5. Type `/<skill>` for a skill of 53,000 bytes with numbered marker words, and ask which it sees.
6. Type a command that a `PreInvocation` hook answers with `terminate` and an `errorMessage`: exit 3, and no model call.
7. The agent of step 3 in `~/.gemini/config/agents/`, its hook script in a folder with a space. Remove it after.
8. Answer `allow` to a command an `ask` rule covers (`--settings '{"permissions":{"ask":["command(node --version)"]}}'`).
9. A hook group in the global `~/.gemini/config/hooks.json` that answers only for this folder, and a prompt that reads a file of
   46,000 bytes and one of 60,000. Copy the file first and put it back after.
10. Steps 5, 6 and 8 in the TUI, with vhs, in a folder already trusted: the probe copied its `.agents/` into this repository
    and removed it after. Cancel the question step 8 brings up.
11. Three agents, with `model: pro`, `model: flash` and no `model:`, launched from one session. Each one's record,
    `~/.gemini/antigravity-cli/conversations/<id>.db`, lists every model once and names the one it ran on once more. Last run
    2026-12-23, one prompt.
12. The team installed in a scratch repository's `.agents/`, a feature with a recorded `PASS`, and a prompt that runs `check team`,
    launches test-writer to write a production file, and runs `check launch`. Last run 2026-12-23 on 1.6.3, one prompt, with
    `check launch` run by hand after it.

Not covered: macOS and Linux.

## Measured behaviour

What the edge relies on. "Measured" was observed on the owner's machine on the date given; "read"
comes from the vendor's docs or source and was not reproduced. The full list, with what is still to
measure, is in [research.md](../specs/011-codex-agy-hosts/research.md).

| Host | Fact | Source | Held by |
|---|---|---|---|
| Codex CLI 0.166.0 | No output with exit 0 lets a tool call through, and a `permissionDecision: "deny"` answer stops it | measured 2026-11-03, fake API | test/e2e-codex.test.mjs: 011 T022 US1-2 FR-008: on Codex, test-writer's patch into production code is refused before it is written, and its test file goes through |
| Codex CLI 0.166.0 | A command rewritten by a hook answer is ignored: the original runs | measured 2026-11-03, fake API | test/hosts.test.mjs: 011 T003 FR-006: toHost gives Claude Code and Codex the hook's JSON, and Antigravity its own decisions |
| Codex CLI 0.166.0 | A hook the user has not trusted never runs, and Codex says nothing about it | measured 2026-11-03 and 2026-11-29, fake API | test/e2e-codex.test.mjs: 011 T022 R4: without trust, Codex runs none of the team's hooks and gives no sign of it |
| Codex CLI 0.166.0 | A patch sent through the shell tool reaches the hook as a `Bash` command, and Codex applies it | measured 2026-11-29, fake API | test/hosts.test.mjs: 011 T012 FR-008 US1-2: a Codex patch is checked path by path, as the apply_patch tool and through the shell tool |
| Codex CLI 0.166.0 | A launch is `spawn_agent` with `agent_type`, `message` and `fork_context`, and a refused one never starts the agent | measured 2026-11-29, fake API | test/e2e-codex.test.mjs: 011 T022 US1-6 FR-010: on Codex, a team role launched with the parent's conversation is refused and never starts |
| Codex CLI 0.166.0 | Context a start hook answers with is in the agent's first request | measured 2026-11-29, fake API | test/e2e-codex.test.mjs: 011 T022 FR-026: on Codex, what the start hook hands a role is in the role's first request |
| Codex CLI 0.166.0 | A refused stop gives the agent another turn | measured 2026-11-03 and 2026-11-29, fake API | test/e2e-codex.test.mjs: 011 T022 FR-011: on Codex, a report without its last word is sent back once, and the lane check reads what the role wrote through the shell |
| Codex CLI 0.166.0 | A skill under `skills/<name>/SKILL.md` is listed, and a prompt that starts with `$<name>` puts its body in the request | measured 2026-11-29, fake API | test/e2e-codex.test.mjs: 011 T022 FR-002: Codex finds the installed skills, and a typed $speckit-team puts the skill with its Codex section in the request |
| Codex CLI 0.166.0 | A `decision: "block"` answer to a typed prompt stops it before any request to the model | measured 2026-11-29, fake API | test/e2e-codex.test.mjs: 011 T026: on Codex, a typed $speckit-team --team hybrid is stopped at the prompt, before any request to the model |
| Codex CLI 0.166.0 | A `model` line in an agent's file is the model its requests ask for; without one they ask for the session's | measured 2026-12-23, fake API | test/e2e-codex.test.mjs: #634: on Codex, a role installed with --models sends its requests on the model named for it |
| Codex CLI 0.166.0 | A role's shell (PowerShell on Windows) runs `node "<hook>" --host codex phase analyze`, and its output is in the role's next request | measured 2026-11-29, fake API | test/e2e-codex.test.mjs: 011 T022 FR-025: on Codex, a role's shell runs the hook's phase command and gets Spec Kit's skill from .agents/skills |
| Codex CLI 0.166.0 | The folder a shell call names for itself (`workdir`) arrives as the hook payload's `cwd` | measured 2026-11-29, fake API | test/e2e-codex.test.mjs: 011 T038: on Codex, a role's shell command that names another folder to run in is refused before it runs |
| Codex CLI 0.166.0 | `spawn_agent` takes no folder: a `cwd` or `workdir` given to it is ignored, and the agent's shell starts in the session's folder | measured 2026-12-23, fake API | test/e2e-codex.test.mjs: #635: on Codex, a launch that names a folder starts the role in the session's folder all the same |
| Codex CLI 0.166.0 | Agents and hooks in a repository's `.codex/` load when `config.toml` marks the project trusted, and neither loads when it is marked untrusted; the skill there loads either way | measured 2026-12-23, fake API | test/e2e-codex.test.mjs: #636: on Codex, a team installed in the repository holds its roles when the project is trusted, and none of it runs when it is not |
| Codex CLI 0.166.0 | A skill in the repository's `.agents/skills/` is read as well: with one of the same name in `.codex/`, a typed `$<name>` puts neither in the request | measured 2026-12-23, fake API, in a review of this change | test/install-hosts.test.mjs: #636: Codex reads the skills in .agents too, so a team installed there for Antigravity is a second one on Codex |
| Codex CLI 0.166.0 | With a skill of one name in `CODEX_HOME` and in the repository's `.codex/`, a prompt that starts with `$<name>` puts neither in the request | measured 2026-12-23, fake API | test/e2e-codex.test.mjs: #636: on Codex, with the team in the home folder and in the repository, a typed command is stopped before any request to the model |
| Spec Kit 1.2.5 | `specify init --integration codex` lays the phase skills in `.agents/skills/<name>/SKILL.md`, the text of Claude Code's but for the `$` prefix and three frontmatter lines | measured 2026-11-29 | test/hook-phase.test.mjs: 011 FR-025: with --host codex, phase reads the skills Spec Kit laid for Codex, then Claude Code's, and names the Codex integration when neither is there |
| Antigravity CLI 1.6.1 | A hook that exits 1, or answers nothing or `{}`, lets the tool call through, and one before the model call lets the turn go on; only the log file says so. 1.4.12 refused the call (measured 2026-11-03) | measured 2026-12-20, real model | live: Antigravity live check |
| Antigravity CLI 1.6.1 | `decision: "deny"` stops a call and the model gets the reason; `overwrite` changes the command; `allow` does not lift an `ask` rule of the user's own, with `-p` or in the TUI | measured 2026-12-20, real model | live: Antigravity live check |
| Antigravity CLI 1.6.1 | An agent file's `hooks:` fire in that agent only; an entry in the workspace's `hooks.json` fired in the main session and in the agent it launched | measured 2026-12-20, real model | live: Antigravity live check |
| Antigravity CLI 1.6.1 | No payload names the acting agent; a role's `conversationId` differs from its `rootConversationId` | measured 2026-12-20, real model | test/hosts.test.mjs: 011 T028 FR-018: the payloads Antigravity sent carry each tool's path or command, tell a role from the main session, and name no role |
| Antigravity CLI 1.6.1 | `decision: "continue"` gives a stopping role another turn, and `injectSteps` at its start is in its conversation before its first model call | measured 2026-12-20, real model | live: Antigravity live check |
| Antigravity CLI 1.6.1 | A role's report reaches its parent as the `Message` of `send_message`, and its last text when it goes idle, the second also when a hook denied the first | measured 2026-12-20, real model | live: Antigravity live check |
| Antigravity CLI 1.6.1 | A role had no file tool its `tools:` list left out; it named `call_mcp_tool` among its tools, which the list did not hold | measured 2026-12-20, real model | live: Antigravity live check |
| Antigravity CLI 1.6.1 | A `model:` line in an agent's file is followed: `flash` and `pro` each ran on a model and effort of their own, and no line on the session's | measured 2026-12-23, real model | live: Antigravity live check |
| Antigravity CLI 1.6.3 | The team installed in a workspace's `.agents/` is in force there: `check` and `check launch` pass, and a role's `write_file` outside its lane is refused with the hook's reason | measured 2026-12-23, real model, one run | live: Antigravity live check |
| Antigravity CLI 1.6.3 | `invoke_subagent` with `Workspace: "branch"` or `"share"` starts the agent in a linked git worktree under `~/.gemini/antigravity-cli/worktrees/`, on a branch named after its `Role`; two launched in one turn ran at once, the role's hooks refused a write outside its lane in both, and the team's records stayed in the repository's git directory. Neither worktree was removed when the agent ended | measured 2026-12-23, real model, one run | live: Antigravity live check |
| Antigravity CLI 1.6.3 | A launch the host refuses (an agent it does not know, a worktree it cannot make) comes back as a `PostToolUse` with the reason in `error` and an empty `result`; an accepted one has an empty `error`. With the team installed, a `product-owner` launch refused for its worktree and then repeated without one passed `check launch` on one start | measured 2026-12-23, real model, one run each | test/install-hosts.test.mjs: #641: on Antigravity, a launch the host refused needs no start, and one it accepted needs its own |
| Antigravity CLI 1.6.1 | A quoted absolute hook path works on Windows, with a space in it too | measured 2026-12-20, real model | live: Antigravity live check |
| Antigravity CLI 1.6.1 | A typed `/<skill-name>` is inlined and cut after 24,000 bytes, with `-p` and in the TUI | measured 2026-12-20, real model | live: Antigravity live check |
| Antigravity CLI 1.6.1 | A `PreInvocation` answer of `terminate` with an `errorMessage` stops a typed command before any model call, with `-p` and in the TUI; the hook runs before every model call, not once a prompt | measured 2026-12-20, real model | live: Antigravity live check |
| Antigravity CLI 1.6.1 | One `read_file` gives 46,080 bytes of a file and says when it cut one | measured 2026-12-20, real model | live: Antigravity live check |
| Antigravity CLI 1.6.1 | Entries in the global `~/.gemini/config/hooks.json` fire | measured 2026-12-20, real model | live: Antigravity live check |
| Antigravity CLI 1.5.30 installed | A skill activated on demand (on its own or through `/<skill-name>`) is read at most 800 lines or 46,080 bytes a file read (held by the test; the byte limit measured since, see above); a body it inlines, as for a preloaded skill, is cut after 24,000 bytes, keeping the top, and plugin validation warns past 24,000 (read; the cut measured since, see above; plan D5) | read 2026-12-13, antigravity.google/docs/skills, unversioned | test/skills.test.mjs: skills: every installed skill is within the description, line, model-name and Antigravity read rules (#189, #576) |
| Claude Code 2.1.346 | A PreToolUse hook that outlives its timeout, or exits 1, lets the tool call through, and the agent sees the tool's own result; with `onFailure: block` on the entry the call is refused, with "hook error ... blocking because onFailure is \"block\"" | measured 2026-12-13, fake API | test/e2e.test.mjs: #571 #586: on Claude Code a hook past its timeout is refused by onFailure: block where the host knows it, and on time the same hook refuses it |
| Claude Code 2.1.293 | `onFailure` on a hook entry is ignored: the agent file still loads, its hooks still run, and a timed-out call goes through | measured 2026-12-13, fake API | test/e2e.test.mjs: #571 #586: on Claude Code a hook past its timeout is refused by onFailure: block where the host knows it, and on time the same hook refuses it |
| Codex CLI 0.166.0 | A hook that outlives its timeout lets the tool call through, and the agent sees Codex's own result | measured 2026-12-13, fake API | test/e2e-codex.test.mjs: #571: on Codex a hook past its timeout lets the patch through, and on time the same hook refuses it |
| Codex CLI 0.166.0 | A `SubagentStart` hook's context of 9,017 characters reaches the agent whole; of 12,000, 30,000 and 120,000 it gets about 10,100, the middle replaced by "…N tokens truncated…" | measured 2026-12-22, fake API | test/e2e-codex.test.mjs: #626: on Codex, a start context too long for Codex names the module's command instead of losing its middle |

Rechecked 2026-12-08 on Codex CLI 0.174.0, the version `config.codex` now names: the 14 tests
`test/e2e-codex.test.mjs` had then pass against the fake API on Windows 11 with `SPECKIT_REQUIRE_CODEX=1`, so every row above
that an e2e test holds held there too. The rows `test/hosts.test.mjs` holds rest on payloads recorded on 0.166.0.
The two rows of 2026-12-13 (#571) were measured on the versions they name; CI runs their tests on the versions
`config` in `package.json` pins.

One fact no test can hold, read in Codex's source at its 0.166.0 tag: Codex sends no hook for `write_stdin`, the
tool that types into a running command. That is why "text typed into a running command" is in the weaker rows.
