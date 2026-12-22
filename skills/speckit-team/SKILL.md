---
# speckit-agents: managed by install.mjs. Edit the source repo and reinstall, not this copy.
name: speckit-team
description: Run a feature through the Spec Kit agent team, product-owner to spec-gatekeeper, stopping where a human decides.
argument-hint: "[--team <role>,<role>...|?|noagents|skill-agents|hybrid] [--security] [--load-test] [--project <name>] [--module <name>[,<name>...]] [--yes] [--side-by-side] <feature idea>"
disable-model-invocation: true
---

Run the Spec Kit team on: $ARGUMENTS

The main session orchestrates: it holds the conversation with the user, launches each agent with
the inputs it needs and passes reports along. It does not do the agents' work itself. Team and
hooks: the README.md of the speckit-agents repo.

## Handoffs
With `--team skill-agents` or `--team hybrid`, a role that runs as a skill is a Skill call, never an agent: see those sections.
Launch every agent in the foreground (`run_in_background: false`). Its report is the tool's
result or, when the result says so, the agent's own message (its `SubagentHandback` call, as in
Claude Code 2.1.296). A background launch costs you an extra request that only waits, and each
request re-reads your whole context. Agents meant to run side by side go in one message as several Agent calls.

If your Agent tool has no `run_in_background` parameter, every agent runs in the background
whatever you pass. Then launch it and end your turn: its completion notification brings the
report. Do not poll it, sleep, or read its output file.

Launch a fresh agent for every phase and every fix round, and let it end when it reports. Never
send a running or finished agent a new task with SendMessage: it keeps everything it has read, and
its context grows with every round; a fresh one starts near 14k tokens.

Every report you receive stays in your context for the rest of the run and is re-read with each
later request, so each agent's Report section caps its length. Do not ask an agent for more
detail than that, and do not restate a report to the user in full. Before each launch, tell the
user in one line what the agent will do (for the architect's first pass, that it is the longest
step); after its report, one line with its last word, what it changed and
how long it took (`duration_ms` in the result). While an agent works, the user sees only the Agent
call's `description` and the agent's tool calls, never its text (Claude Code 2.1.296), so let the
description name the step and the task IDs (`Red: T001 to T007`).

A subagent starts with nothing but the prompt you write, so keep every prompt lossy: only what
that agent's Inputs section lists. Never paste this conversation, the product owner's questions
and answers, or another agent's full report.
- architect: the feature directory and, on a revision, the findings it owns or the user's answers
  by decision ID. Answers that all take the recommended option are no revision: you record them
  yourself (step 2). When the answers or findings fully determine every edit (a value, a list entry,
  a wording), start the prompt with `dictated:` and give each exact edit with where it goes (file
  and heading or line): the architect then greps and edits without re-reading the artifacts.
  Anything that needs design judgement is a full revision, and so
  is an edit a dictated architect reports as `needs revision`. An ID an answer drops or renames is
  one edit for every mention (`drop T013 everywhere under specs/004-x/`), which the architect
  greps for itself: a list of lines from your own grep can miss some.
- spec-auditor: the feature directory.
- security-reviewer: `phase: spec` on a line of its own, the feature directory and `spec.md`; when reviewing the result, `phase: result` on a line of its own, the feature directory and the command to inspect the diff (`git diff main...HEAD` or `master...HEAD`). The hook reads the phase: a PASS counts for the spec only with `phase: spec`.
- load-tester: the feature directory (`.specify/feature.json` names it) and the command to inspect the diff (`git diff main...HEAD` or `master...HEAD`).
- test-writer: the round's test task IDs. It ticks them in `tasks.md` itself once they are red:
  do not tell it otherwise. Left unticked, they hold up the gatekeeper and cost an extra
  implementer launch only to tick them. In a one-round run (step 4-5) the brief instead.
- implementer: the round's task IDs plus test-writer's report for them (test files and failing
  output, trimmed); on a relaunch, the failing output of the last attempt instead; `last round`
  when no round follows and spec-gatekeeper is not in the team (step 4-5). For a stub pass, `stub` and the task IDs.
- spec-gatekeeper: the feature directory and, when tasks are unbuilt (step 6), the `Unbuilt:` line.

When the request ends with `(patcher's draft: <path>)`, the diff `/speckit-patch` kept after an
ESCALATE: product-owner and architect get a `Draft: <path>` line on a first pass, to read for the
diagnosis and the files it touches and never apply; implementer gets the same line with each round's
task IDs, after test-writer's `RED`, and may start from the draft's production hunks, still owning
the tests' pass; never to test-writer, whose tests come from the spec and fail before any code.

In a run whose team is not the full team, every launch prompt carries one `Team:` line with the
chosen roles in pipeline order, lower case, separated by a comma and a space, for example:

    Team: test-writer, implementer

A full-team run carries no `Team:` line, so its prompts are as above.

When a project is active (the `--project` flag was given), every launch prompt of every role and
every fix round carries one `Project:` line, after the `Team:` and `Unbuilt:` lines when present, for
example:

    Project: billing

Prompts carry only an agent's Inputs; the `Project:` line is the only exception. Without the flag,
no prompt carries a `Project:` line (prompts are worded as before). Never paste the block or the
project's instructions into any prompt: the hook injects them as `additionalContext` at
`SubagentStart`. Commit the approved files (spec, plan, tasks, the constitution) in the message of
the next launch, whichever role it is.

When modules are active (the `--module` flag was given), every launch prompt of every role and every fix
round carries one `Module:` line after the `Project:` line (after the `Team:` and `Unbuilt:` lines when no
project is active), naming the modules as typed, for example:

    Module: jira

Never paste a module's block or text into any prompt: the hook gives each module to the roles its
frontmatter names, at `SubagentStart`. Without the flag, no prompt carries a `Module:` line.

## Pace
Wait for the user only where a step says **Stop:**, or where it says to hand something to the
user. Everywhere else, launch the next agent as soon as the report you need is in: do not ask
whether to go on, and do not end your turn between steps, except to wait for an agent that runs in
the background (see Handoffs). AskUserQuestion takes at most 4 questions per call: at any stop, ask
in as many calls as it takes, all before the next launch.

## 0. Preconditions
- Run `node "{{HOOK}}" check team` in one Bash call with nothing else in it; with `--module <names>`, add `--module '<names>'`
  to that call (`## Module`); with `--project <name>`, after
  `## Project` step 1, run `node "{{HOOK}}" check team --project '<name>'` instead, which also prints the
  project block. On exit 1, show its lines and
  stop with nothing launched: the team that would run is not this install alone (#230), the repository
  has no `.specify/` (the user runs `specify init --here --integration claude`), or the project was
  refused (`## Project` step 3 first). On exit 0, show any
  `note:` line, then go on. Its `state:` lines answer the two bullets that quote one: run no other
  command for this step.
- The conversation holds nothing but this run. If it already holds other work, tell the user once,
  in one line, that every response of the run re-reads it and that `/clear` before `/speckit-team`
  avoids that. Then go on.
- `state: working tree clean`. On any other working tree line, ask before going on.
- `state: constitution holds rules`. When it is missing or still the template (placeholder tokens
  such as `[PROJECT_NAME]` or `[PRINCIPLE_1_NAME]` remain), run step 0b first.
- Your Agent tool has a `run_in_background` parameter. If not, Claude Code has fork subagents on
  (the default in an interactive session) and runs every agent in the background, which costs an
  extra waiting request per agent. Tell the user once, in one line, that `CLAUDE_CODE_FORK_SUBAGENT=0`
  in the shell or under `env` in settings.json (`node install.mjs --no-fork` in the speckit-agents
  checkout writes it for every project), then a restart, brings foreground launches back.
  Then go on.

## Team
`--team`, `--security`, `--load-test`, `--project`, `--yes` and `--side-by-side` lead the arguments before the request text, in any order (`--team <roles> --project <name>`, `--security <request>`, etc.), each at most once. One of them after the request text has started is request text. `--module` leads with them, under the same rules.

`--team` counts only as the first word of the arguments (or the first word after the other leading flags): `--team <role>[,<role>...] <request>`. The
role list is the words after it up to and including the first word that does not end in a comma
(`test-writer, implementer` and `test-writer,implementer` both name two roles). Names are
case-insensitive, a name given twice counts once, and order does not matter. The team roles, in
pipeline order, are `product-owner`, `architect`, `spec-auditor`, `test-writer`, `implementer`,
`load-tester`, `spec-gatekeeper` and `security-reviewer`; `patcher` is not a team role (it is the fast track's).
The `security-reviewer` is opt-in: it is included when requested via `--security` or named in `--team`
(`--team ...,security-reviewer` or alias `security`). The `load-tester` is opt-in too, never in the default team: it is included only when requested via `--load-test` or named in `--team` (no alias). All six core roles named is the full
team, the same run as without `--team`.
`--team build` is test-writer, implementer and spec-gatekeeper; `--team lite` is product-owner, test-writer, implementer and spec-gatekeeper. A preset combines with role names (`--team build,security`), and the `Team:` line names its roles.

`--team noagents` (the list is the one word `noagents`, in any case) runs no agent at all: you run
Spec Kit's own skills in this session by `## No agents`, which replaces steps 0b to 6. It is chosen
only by typing it, because the hook reads the typed command to let this session's
`speckit-implement` past the audit gate. So it is not one of the question's options, and a
free-text answer of `noagents` is not that choice: say in one line that it is typed as
`/speckit-team --team noagents <request>`, and stop.

`--team skill-agents` (the list is the one word `skill-agents`, in any case) runs every role as a skill
in this session by `## Skill agents`. It is chosen only by typing it, so it is not one of the
question's options and the question does not offer it; a free-text answer of `skill-agents` is not
that choice: say in one line that it is typed as `/speckit-team --team skill-agents <request>`, and
stop. `--security` and `--project` combine with it.

`--team hybrid` (the list is the one word `hybrid`, in any case) runs product-owner, architect, test-writer and
implementer as skills in this session and the gates as agents, by `## Hybrid`. It is chosen only by typing it,
as `skill-agents` is: a free-text answer of `hybrid` is not that choice; say in one line that it is typed as
`/speckit-team --team hybrid <request>`, and stop. `--security`, `--load-test` and `--project` combine with it.

With no roles named (no `--team`), the full team runs: ask nothing, and the team notice below says so.
`--team ?` (the list is the one word `?`) asks instead, once, before any launch, with one AskUserQuestion call, a single-select question. **Stop:** wait for the answer. The options:
1. Full team (Recommended): all six roles.
2. Build and verify: test-writer, implementer, spec-gatekeeper.
3. Implement only: implementer.
4. Spec and build, no audit or verification: product-owner, architect, test-writer, implementer.

A free-text answer ("Other") is a role list read as above and checked by the same refusals below. A request whose `--team` names roles is not asked. When `--security` was given with no `--team` or with `--team ?`, security-reviewer is added to the chosen team.

`--yes` answers the spec stop and the plan stop in advance with every recommended option and approves `spec.md`, `plan.md` and `tasks.md` as written, in every mode: do not ask, take the steps' all-recommended paths (`clarifications --recommended`, `decisions --recommended`), and tell the user in one line at each what was taken. It answers nothing else: step 0b's constitution approval, and every stop a FAIL, a REJECTED or a limit brings, still wait for the user, and nothing is merged.

Before anything is launched, refuse in one message that says why and lists the valid names:
- a name that is not a team role (also `--team` followed straight by the request: its first word
  is the unknown name): that name is not a team role;
- an empty team: no roles named;
- `?` with a role name: `?` asks for the team and takes none;
- `noagents` with a role: no agents means no roles;
- `skill-agents` with a role name or with `noagents`: skill-agents runs every role as a skill and takes no role names;
- `hybrid` with a role name, or followed by `noagents` or `skill-agents`: hybrid fixes which roles are skills and takes no role names;
- neither `test-writer` nor `implementer`: one of them is required;
- `architect` without `product-owner`: architect plans from product-owner's spec;
- `spec-auditor` without `architect`: spec-auditor audits architect's plan and tasks.

Then tell the user in one line the team and what is skipped: every step of an absent role is
skipped, as is step 0b unless architect, spec-auditor or spec-gatekeeper is chosen. Without
product-owner nothing creates a feature branch: if the tree is on main or master, run
`git switch -c team/<the request in kebab case, at most 40 characters>` before the first launch.
Skipped rows, per absent role:
- product-owner: the spec, its questions and the spec review stop.
- architect: plan and tasks, the plan stop and its open decisions, rounds by phase (one round
  instead), spec-gatekeeper's open-task check; at the retry limit the user decides.
- spec-auditor: the audit and its FAIL routing, the audit gate on test-writer and implementer.
- test-writer: the red step and the test tasks, which stay unticked.
- implementer: the stub and green steps; its tasks stay unticked.
- spec-gatekeeper: verification and REJECTED routing, the recorded last word.
- security-reviewer: the security review of the spec and the security review of the result.

## No agents
Only when the arguments start `--team noagents`. You run Spec Kit's own skills in this session: no
Agent call at all, and no `Team:` line. Tell the user in one line that no agent runs, so the audit,
the verification and every agent hook are skipped, and step 0b with them. Step 0 holds, except its
Agent tool check. Wait only at the two stops below.
1. **Spec.** If a project is active, read the block first from the `project` CLI output and follow the block (the project's instructions and knowledge files). The project block applies to this request only: a later request in the same conversation without the flag disregards it. With `--module`, follow each module's block from the `check` output, a module only while acting as a role it names (product-owner while you write the spec, architect while you plan). Invoke the `speckit-specify` skill with the request text. Ask each open question (a
   `[NEEDS CLARIFICATION]` marker; at most 5, the most impactful first) with AskUserQuestion,
   recommended answer first, and write each answer into the requirement it settles and under
   `## Clarifications` as `- Q: <question> → A: <answer>`. The work goes on a feature branch, as in
   step 1. **Stop:** the user reviews `spec.md`; on approval, commit it.
2. **Plan and tasks.** Invoke `speckit-plan`, then `speckit-tasks`. **Stop:** ask about every choice
   the plan leaves open, recommended option first, then the user approves `plan.md` and `tasks.md`;
   on approval, commit them.
3. **Build.** Invoke `speckit-implement`. The hook lets it past the audit gate because the user typed
   `--team noagents`. If it is denied anyway, the hook did not see the typed command (an older
   Claude Code, or a request not typed that way): stop, and tell the user to run
   `@agent-spec-auditor` or to start again by typing the command. Run the tests that cover each
   task, and the full suite once at the end. After 3 failed runs of the same tests in a row, stop
   fixing and hand the failing output to the user.
4. **Hand over** by step 7; the report names the active project (when one was active) and the skipped audit, verification and agent hooks
   instead of roles.

## Skill agents
Only after `--team skill-agents` was typed; the hook's start message says what is and is not enforced, so do not repeat it: add the one-line team notice of `## Team`. Steps 0 to 7 run as written, with no Agent call: each step's launch of a role is one Skill call to `speckit-role-<role>`, with `args` the role's Inputs from `## Handoffs`; never an agent, which the hook denies. Say in one line naming the role what you call, then call it. Run one role at a time, one role per response, never two in one message: the side by side launches of step 4-5 run one after the other, each after the previous role's report, and `--side-by-side` does not apply. The architect revision after product-owner's `Spec:` lines is the same Skill call. A role the user answered a question for, or that goes on in a later turn, is called again: its lane runs from that call. Read the report as the agent's report, the message before your next call; after any role's report, the next Skill call starts its `args` with that report's last line (`VERDICT: PASS`, `RED`, `RESULT: STUB`, `RESULT: GREEN`, `APPROVED`), never an earlier role's; steps 1 to 6 stop where they stop and hold for the user as written. A Stop the hook sends back with `not an error, the hand-on` is the run going on: take the next step, and tell the user nothing failed. `--project <name>`: the block is already in this session from `## Project` step 2; every role follows it as `## No agents` step 1 does, so never paste it into a Skill call's `args`. `--module <names>`: each module's block is in this session from `## Module`; follow a module only while acting as a role it names, and never paste it into a Skill call's `args`. With `--security`, security-reviewer runs at both points, the spec and the result. With `--load-test`, load-tester runs as `speckit-role-load-tester` at step 5b. Count RED yourself: 3 rounds ending `RESULT: RED` in a row go to the user. Run the audit and its verdict before test-writer, implementer and spec-gatekeeper; the hook denies a call until VERDICT: PASS. The hook stops writes outside each role's lane and records spec-auditor's verdict, the security review's when it runs, and spec-gatekeeper's word. Nothing runs before it writes: a role calls the Skill before it writes.

## Hybrid
Only after `--team hybrid` was typed; the hook's start message says what is and is not enforced, so do not repeat it: add the one-line team notice of `## Team`. product-owner, architect, test-writer and implementer run as `## Skill agents` says: each launch of one is one Skill call to `speckit-role-<role>`, one role per response, and you count its RED. Never launch one of them as an agent: the hook denies it. spec-auditor, spec-gatekeeper, security-reviewer (with `--security`) and load-tester (with `--load-test`) are Agent launches in the foreground, as steps 1 to 6 say without `--team`, with no `Team:` line; the hook denies their role skills. Read a gate's report as the agent's report; its launch closes the writer role before it. A gate's launch prompt starts with the writer role's report's last line (`RESULT: GREEN`, `RED`) on a line of its own, as the next Skill call's `args` would: the hook reads the word there and takes the line out, so the gate never sees it. Side-by-side slices are not built: `--side-by-side` does not apply. `--project <name>`: the writer roles follow the block in this session as in `## Skill agents`; every Agent launch carries the `Project:` line. `--module <names>`: the writer roles follow each module in this session only while acting as a role it names; every Agent launch carries the `Module:` line.

## Project
`--project` takes exactly the next word: `--project <name>`. If given without `<name>` (or with a missing name) or twice, refuse before any launch: say why and list available projects by running `node "{{HOOK}}" project`.

Before anything is launched:
1. Check `<name>` against the project name pattern (`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`, letters,
   digits, `-` and `_` only, at most 64 characters). If invalid, tell the user in one line that `<name>`
   is not a valid project name: letters, digits, - and _ only, and stop with nothing launched.
2. Step 0's call, `check team --project '<name>'` (with `'<name>'` single-quoted, so no untrusted name
   reaches the shell unchecked), prints the block too: no separate call.
3. If it exits with a non-zero status:
   - If the output contains `no project <name> in .specify/projects/; create it with --init.`: ask the
     user once with AskUserQuestion whether to create it (`Create project <name>?`). On yes, run
     `node "{{HOOK}}" project '<name>' --init`, show its output line, and stop with nothing launched so
     the user can write the project's rules first. On no, stop with nothing launched.
   - Otherwise, show what it printed and stop before any launch.
4. If it exits 0 with a line that starts `Project <name>:`, tell the user in one line the start notice
   from that header line (for example, `Project billing: 2 knowledge files, instructions 812 bytes.`).

## Module
`--module` takes exactly the next word: `--module <name>[,<name>...]`, a comma list with no spaces. Given
twice or with no name, refuse before any launch: say why and list the modules by running `node "{{HOOK}}" module`.
A module is a way of working, `.specify/modules/<name>.md` or one the team ships (`jira`), that the hook gives
to the roles its frontmatter names.

Before anything is launched, step 0's call is `check team --module '<names>'` (with `--project '<name>'` in the
same call when both flags were given), which prints each module's block after the project's. On exit 1, show
the line it printed and stop with nothing launched. On exit 0, tell the user in one line the header line of
each module's block (`Module <name> (<source>): applies to <roles>; <n> bytes.`).

## 0b. Constitution (only while it is the template)
Run this step only when the team has architect, spec-auditor or spec-gatekeeper, the roles that
read the constitution; otherwise skip it, the template stays and the start notice names it as
skipped.
The constitution is the user's rules: draft them, never decide them.
1. Read only what the repo already states as rules: `CLAUDE.md` or `AGENTS.md`, the README's
   contributing or development section, the build file, the CI workflow. Draft 3 to 6 principles,
   each one testable rule (MUST or SHOULD) with the file it comes from. Mark a rule you inferred
   rather than read as inferred.
2. Show the draft and ask with AskUserQuestion: use it as drafted (recommended), or change it
   (the user's answer is the change).
3. Invoke the `speckit-constitution` skill with the approved principles as its arguments. Do not
   commit it here: step 1 creates the feature branch, and it is committed there. Without
   product-owner, commit it on the `team/` branch in the message of the first launch.
**Stop:** the approval in 2. Then go on to step 1 without asking again.

## 1. Spec: product-owner
Only when product-owner is in the team; without it, do only the security review that ends this step, and only when security-reviewer and architect are in the team.
Launch with the idea. It writes `spec.md` as if each of its questions took the recommended answer, and
lists them under `## Open Questions`, the spec's last section; relaunch it only on a report that does not
end `READY FOR PLAN`.
Then make sure the work is on a feature branch. Spec Kit's git extension creates one during
speckit-specify; Spec Kit 1.x installs that extension only with `specify init --extension git`.
If you are still on main or master, create the branch yourself, named after the feature directory
(`git switch -c <its basename>`); uncommitted work moves with it.
**Stop:** one stop for the questions and the spec. With `--yes` (## Team), this stop takes every recommended answer and the approval without asking. Relay the questions with AskUserQuestion,
product-owner's options as it listed them, recommended first, and ask in the same call whether the
user approves `spec.md` as written; with no question, the stop is the spec review alone. When every
answer is the recommended one (also when the user gave it in advance) and the spec is approved, launch
no product-owner: run `node "{{HOOK}}" clarifications --recommended` chained with `&&` to the commit
below, in one Bash call. It writes each answer under `## Clarifications` and drops `## Open Questions`.
On exit 1 it changed nothing, and the hook refuses the architect while a question is open: relaunch product-owner with the answers. Any other answer,
or a change to the spec, goes to one product-owner relaunch, and the stop repeats on its revision.
Only an explicit approval of `spec.md` ends the stop. Then commit it, and the constitution if step 0b
wrote it, on that branch, in the message that launches the architect: Claude Code runs the calls of
one message in order, so the commit lands before the architect starts and needs no request of its
own, which would re-read your whole context.
If security-reviewer is in the team: after that approval (without product-owner, before the architect), launch security-reviewer in the foreground (`run_in_background: false`) with `phase: spec` and the feature directory, so it reviews `spec.md` with the answers in it; the commit then goes in the message that launches it. On FAIL, route CRITICAL and HIGH findings to product-owner (or to the user if product-owner is absent), a contested finding as in step 3, repeat the stop on the revision, saying what the findings changed (with `--yes`, take it as the first), then relaunch security-reviewer. After two FAILs, hand the findings to the user. On PASS, launch the architect.
The hook refuses the architect while `spec.md` differs from the text that passed: after a later change to it (a decision's `Spec:` line, an audit fix), relaunch security-reviewer before you relaunch the architect.

## 2. Plan and tasks: architect
Only when architect is in the team; without it, skip this step.
**Stop:** the user settles every open decision and approves `plan.md`, `tasks.md` and the spec
lines the decisions reword. With `--yes` (## Team), this stop takes every recommended answer and the approval without asking.
The architect's report lists each open decision by ID; its options, and what follows from each,
are in `## Open Decisions`, the last section of `plan.md`. Read only that section, in one command
(`sed -n '/^## Open Decisions/,$p'` on the file), and ask about every open decision at this one
stop with AskUserQuestion, recommended option first, each option's description saying what
follows from it. With more than 4, ask first one question that lists every decision with its
options: take every recommended option (recommended), or decide one by one. The user can also
answer with exceptions (`D5: B`).
When every answer is the option the architect recommended, also when the user gave it in advance,
its plan and tasks already follow it, so launch no one: no architect, no product-owner, never a
dictated revision. Record the answers yourself, in the message that commits them and launches the
audit, with one Bash call: `node "{{HOOK}}" decisions --recommended`, chained with `&&` to the commit.
It makes the whole record and reads nothing into your context: under each decision's `###` heading in
`plan.md` the line `Answer (<date>): <option>, as recommended`, then it will rename `## Open Decisions` to `## Decisions`
(entries move under a `## Decisions` section that is already there), and it puts each chosen
`Spec:` line's wording into `spec.md`: a changed line in place of the text it quotes, a line it adds
under the heading where the `Spec:` line puts it. On exit 1 it changed nothing and names the line it
could not place, and the hook refuses the audit while a decision is open: make that record by hand
(replace it without reading `spec.md` first when the quote is right), commit, and launch the audit again.
Otherwise send all the answers to one architect revision (dictated where they fully determine the
edits, see Handoffs) and, in the same message, the chosen options' `Spec:` lines to product-owner:
the two write different files, and the first audit then reads a spec that agrees with the plan.
If `tasks.md` has two or more slices whose tasks are all `[P]` and touch disjoint files, build them one at a time unless the request has `--side-by-side`; do not ask. In two real runs of one two-slice feature side by side took 140 s and 7 build launches against 95 s and 3: each `[P]` slice gets its own agents instead of sharing its round's and the merges take main-session responses, so it can pay off only for slices that each take minutes to build, and it runs several agents against the user's usage limits at once. `--side-by-side` holds for every `[P]` group of the run.

## 3. Audit: spec-auditor
Only when spec-auditor is in the team; without it, skip this step.
Commit the approved spec, plan and tasks in the message that launches it (see step 1). On FAIL,
send each CRITICAL and HIGH finding to its owner (product-owner or architect), then re-audit.
An owner not in the team (absent, unchosen) cannot take a finding: hand it to the user.
An owner may report a finding `contested` with the file:line that shows it wrong, and edits nothing
for it. Before the re-audit, hand each contested finding to the user with AskUserQuestion: the
finding, the owner's evidence, and two options, fix it or uphold the contest. Do not judge it
yourself. A fix goes back to the owner as above. An upheld contest goes to the owner as a `dictated:`
revision that records the ruling (architect under `## Decisions`, product-owner under
`## Clarifications`), so the next audit does not raise it again; send it in the message that carries
the other fixes.
MEDIUM and LOW findings are accepted: do not route them, and list them once at hand-over.
After two FAILs, hand the findings to the user. The hook refuses a third spec-auditor launch until the user
says to go on: ask with AskUserQuestion (audit again, or stop and fix the spec), and only on a yes run the
`audit --approve` command the refusal names, then launch the audit again.
A PASS is voided by any later edit to spec, plan, tasks
or constitution, but not by ticking task checkboxes: the hook ignores checkbox state, so ticks made
while building never call for a re-audit.

## 4-5. Red and green, one round at a time
Skip a step whose role is absent from the team, and never launch anyone for the tasks of an absent
role. Without architect there is no `tasks.md`: run one round on a brief, the request text or, with
product-owner, the approved `spec.md`. One test-writer then one implementer get the brief in their
prompt in place of task IDs and tick nothing; with product-owner's `spec.md` as the brief, test-writer covers every FR of it, a docs or process one too (a test that reads the file the FR names): without `tasks.md` no `No test:` can excuse one, and spec-gatekeeper and the hook refuse an FR no test names; implementer gets `last round` unless spec-gatekeeper is in the team. A stub pass runs first
when the request names a new function or type in a file that exists (#460's case), and otherwise only
when test-writer reports a missing production symbol; after one test-writer reported, test-writer runs again on the stubs to see its tests fail. Without test-writer, nobody writes tests: never
ask implementer for a test file, since its lane check makes it delete one at its Stop; leave them out
of its brief, and the hand-over lists the tests the request named as not written.

A slice is one implementation task (or a few that change the same behaviour) plus the test tasks
that cover it, as the architect wrote them. A round is at most 4 slices, in task order: phases of
`tasks.md` (Setup, Foundational, one user story) that fit in 4 slices together share a round, and a
longer phase is split into rounds. Build one round at a time, with at most one stub pass, one
test-writer and one implementer per round, and finish it before starting the next. Every launch starts from
nothing (11k to 14k tokens before it reads a file) and reads the code again. Never hand the whole feature to one
test-writer or one implementer.

Take the rounds from the `Round <n>:` lines of the architect's last report that gave them, and
launch the first round's first agent in the response that reads the audit's PASS; read `tasks.md`
only when no report gave them.

For each round:
1. **Stubs** (implementer, only for the round's `stub` IDs: a new function or type in a file that
   exists, or code the tests must compile against, a new file too where the tests compile as one unit:
   Java, Kotlin, C#, Go, Rust): launch with `stub` and those IDs. It creates the
   signatures the architect listed, with bodies that only signal "not implemented", and reports `RESULT: STUB`.
2. **Red** (test-writer, the round's test task IDs): check the report before moving on. It ends
   `RED` or `BLOCKED`, and on `RED` the round's test tasks are ticked; on `BLOCKED`, act on the
   entries it lists. A test-writer sent only to correct an existing test ends `FIXED`. Every
   test must fail on an assertion, on the stub's not-implemented signal, or on a file a task of the
   round creates being missing (where the tests compile as one unit, that file is a stub instead). A syntax error, a missing test-side import or module, an undefined
   name or a compile error is a broken test, not a red one: send it back. If test-writer reports a missing production symbol, run step 1 for it. When
   implementer is absent there is no stub step: a failure on a missing production symbol or module
   that test-writer lists is red, and the skill still sends back a syntax error or a missing
   test-side name. If
   it reports a task number that cannot hold, send a test-writer the number the code allows when
   the task's intent is plain, and list the task at hand-over; otherwise the architect rewrites it.
3. **Green** (implementer, the round's implementation task IDs, and `last round` when no round
   follows and spec-gatekeeper is not in the team). An implementer runs the tests that cover its
   change, and the full suite only with `last round`: with spec-gatekeeper in the team the suite runs
   once, at spec-gatekeeper, on the implementer's commit (#430). Every report ends with `RESULT: GREEN` or `RESULT: RED`. On RED,
   relaunch it with the failing output. After 3 REDs in a row the hook blocks implementer: do not
   retry, and never delete the retry record yourself.
   With no active feature (no `.specify/feature.json`, or one naming no directory) the hook counts
   under the run's branch (#506); only on main or master it counts nothing, so count yourself there:
   after 3 implementer `RESULT: RED` in a row, relaunch none and hand the failing output to the user.
   Either send the failing task and its output to the architect to rethink (a new audit then
   resets the count), or hand the decision to the user.

Only with `--side-by-side` (step 2), the slices of a round whose tasks are all `[P]` and
touch disjoint files run side by side instead. The round's stub pass stays one implementer, without a
worktree: stubs take seconds, and two in worktrees cost a launch and a merge more. Then one loop per slice, each step's agents
launched together in one message, each implementer with `isolation: "worktree"` and `worktree` in its
prompt and never `last round`, so that it ticks nothing (ticks on adjacent lines of `tasks.md` conflict when the branches merge).
A worktree starts from the last commit, without uncommitted work: commit the round's tests and
ticks in the message that launches the implementers. After each implementer step, in one Bash
call chained with `&&`: merge the branches the results name (`worktreeBranch`) into the feature
branch in task order, `git worktree remove` each `worktreePath` and `git branch -d` its branch, and
only then tick the tasks each report names as done and commit. A worktree lacks the other slices'
code, so an implementer there runs its own tasks' tests, never the full suite: run it yourself at the
end of that call after the last round's merge, unless spec-gatekeeper is in the team and runs it next, and on a failure relaunch one implementer without a
worktree, with the output and `last round`. The worktrees sit inside the repository
(`.claude/worktrees/`), so a `git add -A` while one is in place commits it as an embedded repository.

## 5b. Load test: load-tester
Only when load-tester is in the team (`--load-test` or named in `--team`); otherwise skip this step. Start it once the last
round reports `RESULT: GREEN` and before spec-gatekeeper, in the foreground (`run_in_background: false`). With no implementer
in the team it measures the build as it stands. Read its report: the last line must be exactly `PASS`, `FAIL` or `NOT MEASURED`;
an absent or any other last line is refused, so relaunch it once and then hand it to the user. Its files (load tests and
`specs/<feature>/load-test.md`) are committed together with the message that launches spec-gatekeeper.
- `PASS`: go on to step 6.
- `NOT MEASURED`: go on, and list it as reported in step 7.
- `FAIL`: **Stop:** show the report and ask the user to fix or accept. On accept, commit only `load-test.md` and stash the load tests with
  `git stash push --include-untracked -- <the load test files>`, then go on to step 6.

## 6. Verify: spec-gatekeeper
Only when spec-gatekeeper is in the team; without it, skip this step. Start it as soon as the last
round reports `RESULT: GREEN` and every task in `tasks.md` is ticked; when implementer is absent,
as soon as the last round's test-writer reports `RED`. When test-writer or implementer is absent,
launch no one for its tasks and put one line after the `Team:` line, the `Unbuilt:` line, with exactly those task IDs in
task order, for example:

    Unbuilt: T001, T003, T005

and start once every other task is ticked.
A task still unticked then (a final test run, a docs task no round took), limited to the chosen
roles' tasks, is one more round: launch
implementer for it, never `last round` (spec-gatekeeper runs the suite again), and verify after its GREEN. Hand to the user only a task no
agent can do. A test-first reason (code committed before its tests) is history no role can change: hand it to the user.
A gate the report gives as `not run, CI only` is no REJECTED reason: step 7 settles it.
On REJECTED, route each other reason to test-writer or implementer, whichever is chosen (a reason for a
role not chosen goes to the user) (an implementer then
without `last round`), then re-run spec-gatekeeper. A reason owned by the main session, gates run on
uncommitted files, is yours: ask the user whether those files belong to the change, commit them if
they do, stash them if not, then re-run spec-gatekeeper.
A reason that asks for a test of behaviour the code already has goes to test-writer, which shows it
passing, names the production line to break and ends `FIXED`. Never ask test-writer to change
production code: its scope denies it. Show the test
failing yourself, in one Bash call that makes the break, runs the test, restores with
`git checkout -- <file>` and ends on `git status --short`, and put that call's output in
spec-gatekeeper's prompt.
If security-reviewer is in the team: after spec-gatekeeper verification (or after the last round when spec-gatekeeper is absent), launch security-reviewer in the foreground (`run_in_background: false`) with `phase: result` to inspect the code diff and dependencies. On FAIL, route CRITICAL and HIGH findings to implementer (or test-writer, or to the user if neither is chosen), an implementer then with `last round` only when spec-gatekeeper is not in the team; the fix changes code spec-gatekeeper approved, so re-run spec-gatekeeper (when chosen) before you relaunch security-reviewer. After two FAILs, hand the findings to the user. On PASS, proceed to handover.

## 7. Hand over
Open the PR per the git rules in CLAUDE.md (do not merge), and watch CI until it is green.
A failed check does not reopen the spec: when it contradicts `spec.md` (the request, where there is none), an answer `--yes` took
included, revise no spec, plan or task file, push nothing, and name the line and the check that disagree, for the user to decide.
A gate spec-gatekeeper gave as `not run, CI only` is settled here: supply what it waited for (a changelog line with the
pull request's number, in a commit of its own), and the run is not done until that check is green. Its failure is routed as a REJECTED reason is in step 6.
Report the active project and modules (when one was active), the roles that ran with each one's verdict (including security-reviewer and load-tester when opted in; load-tester not asked for gets no skipped row), a row for each other absent role as skipped, the stash of an accepted load-test FAIL (the load tests it holds and how to restore them), the
unticked tasks and anything still open. In a run with implementer, no active feature and on main or
master, say the retry limit was the skill's count, not the hook's.
