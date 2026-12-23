# Glossary

Words this repository uses in a sense of its own. Where a README section explains one in full, the entry links it.

- **arm**: one configuration (a git ref, a team) that `tools/eval.mjs` runs each scored case under, counting right
  answers per arm ([Scored cases and arms](../README.md#scored-cases-and-arms)).
- **audit gate**: nothing is built (test-writer, implementer, load-tester, `/speckit-implement`) until
  spec-auditor's `VERDICT: PASS` on the current spec, plan, tasks and constitution. After two FAILs in a row, a third
  audit waits for the user's `audit --approve` ([The audit gate](../README.md#the-audit-gate)).
- **build stamp**: the version and build the installer writes after the managed marker in every file; `check`
  compares them, so a run on mixed installs stops (#230).
- **contested**: an audit finding the architect disputes, with the file:line that shows the auditor misread; the
  user decides it ([Routing findings](../README.md#routing-findings)).
- **dictated revision**: an architect launch whose prompt starts `dictated:` and gives each exact edit and where it
  goes; the architect makes only those edits. `--models fast` runs it on haiku.
- **drift**: a finished feature's ticked test task citing a requirement ID that none of its tests cite any more
  ([Checking old features for drift](../README.md#checking-old-features-for-drift)).
- **epic**, **story**, **task**: under the Jira module, a feature is an epic of 1 to 8 stories, each a user story of
  `spec.md` with 1 to 10 tasks labelled `[US<n>]` in `tasks.md` ([Modules](../README.md#modules)).
- **fast track**: `/speckit-patch`: one `patcher` pass for a small change, at most 30 production lines and 2 files,
  protected paths denied, the working tree only ([The fast track](../README.md#the-fast-track)).
- **full flow**: an end-to-end case that runs `/speckit-team` from the request to `APPROVED` against the fake API,
  once per leg ([TESTING.md](TESTING.md#end-to-end-cases)).
- **full run**: `tools/full-run.mjs`, a whole run with real models on a fixture repo, checked on its records; paid.
- **gate**: the hook mode that holds implementation back until the audit passed; also a role that judges rather than
  writes (spec-auditor, spec-gatekeeper, security-reviewer, load-tester), which `--team hybrid` keeps as agents.
- **guardrail**: a rule a hook enforces, as opposed to one only the prompt asks for; each is a row of README's
  [Guardrails](../README.md#guardrails) table.
- **hand-on**: a role's turn that ends on a report the pipeline goes on from (`VERDICT: PASS`, `RESULT: STUB`,
  `RED`, `RESULT: GREEN`) where the skill has no Stop of its own: the hook sends that Stop back once, so the run goes
  on without the user (#261). Claude Code shows it as a "Stop hook blocking error"; the message starts "not an error,
  the hand-on" (#606).
- **host**, **host edge**: the assistant the team is installed for (Claude Code; Codex and Antigravity, experimental); the edge,
  `hooks/speckit-hosts.mjs`, turns another host's payloads into Claude Code's ([architecture/host-edge.md](architecture/host-edge.md)).
- **lane**: the paths a role may change. `scope` holds it at each write, `lane` checks the whole diff at the role's
  Stop; `ROLE_LANES` in the hook ([The lane check](../README.md#the-lane-check)).
- **last round**: the final build round of a run, which the skill names in the launch prompt; implementer runs the
  whole suite there.
- **leg**, **team mode**: how the roles run: as agents (the default), `--team skill-agents`, `--team hybrid` or
  `--team noagents` ([architecture/team-modes.md](architecture/team-modes.md)).
- **managed marker**: the line `speckit-agents: managed by install.mjs` in every file the installer writes; install
  and uninstall tell their files from the user's by it.
- **module**: a Markdown file of a way of working, `.specify/modules/<name>.md` or shipped in `speckit-modules/`, named
  for a run with `--module <name>` and given only to the roles its `roles:` line names (feature 014,
  [Modules](../README.md#modules)).
- **NO_HOOK**: `SPECKIT_E2E_NO_HOOK=1`, which installs `process.exit(0)` as the hook, so a case that proves a hook
  fires fails.
- **Open Questions**, **Open Decisions**: `spec.md`'s questions for the user and `plan.md`'s decisions, each with
  its recommended option first, settled at the spec stop and the plan stop ([Settling decisions](../README.md#settling-decisions)).
- **parent-only marker**: a string only the main session's answers carry in a full run; found in an agent's
  transcript, it shows the agent was handed the conversation.
- **project knowledge**: `.specify/projects/<name>/` (feature 007), handed to every agent of a run started with
  `--project <name>` ([Project knowledge](../README.md#project-knowledge)).
- **report word**: the last line a role's report must end on (`VERDICT: PASS`, `RESULT: GREEN`, `RED`, `APPROVED`
  and the rest); `ends`, `result` and `verdict` send a report without one back, once.
- **retry limit**: after 3 `RESULT: RED` reports in a row on the same plan and tasks, implementer is denied every
  tool but reporting back ([The retry limit](../README.md#the-retry-limit)).
- **role**, **role skill**: one of the nine agents' jobs (`TEAM_ROLES` is the eight without patcher). A role skill,
  `speckit-role-<role>`, is the same role generated by the installer to run in the main session.
- **send back**: a hook blocking a role's Stop or handback once, with the reason; a second one goes through.
- **settings gates**: `SETTINGS_GATES` in `install.mjs`, the hook entries installed in `settings.json` rather than in
  an agent's frontmatter.
- **shared work**: a task that serves more than one story, labelled `[SHARED]` in `tasks.md`; the board draws it
  first, under `Shared work`.
- **slice**: the tasks of a round marked `[P]`, which touch disjoint files; built one loop per slice, one at a time
  or side by side in worktrees ([Building in slices](../README.md#building-in-slices), [Parallel slices](../README.md#parallel-slices)).
- **`Spec:` line**: in an option of an open decision, a line of `spec.md` as it is and its new wording, applied when
  the option is chosen.
- **spec stop**, **plan stop**: the two points a run waits for the user: the answers to the spec's questions with its
  approval, then the plan's approval. `--yes` answers both in advance.
- **stub commit**: implementer's commit of signature stubs, subject `stub: <task IDs>`, every added line a
  not-implemented signal, made before the tests; the test-first check does not count it as production code. In a
  TypeScript file, declaration lines (a type, an interface, a `declare` line, a property or method signature) need no
  signal: they have no body to throw from (#581). Nor does any line of a type alias, an interface or a `declare`
  statement that takes several, an overload, a class member with no body and no value, or the names an import or an
  export lists (#615). In any language, so are imports, package and `mod` lines, annotations,
  a type's or a function's header, a signature with no body and a field or property with a type and no value (#606),
  and, inside the type around them, the fields of a Go or Rust struct, a Python class or a Java or C#
  class, a Go interface's methods, an enum's constants and a Python class's `pass` (#608), whether the commit adds the
  type or the type was there (#610). So are an enum member set to a literal, `iota` or `auto()`, or given literal
  arguments, a Go constant in a `const` block set to a literal of a type the package names, a line of a Go import block,
  a Python docstring, and the `...` body of a `Protocol`'s method or one under `@abstractmethod` (#610). Runtime code
  still counts as production code, and so do a field with a value, an enum member whose value is computed, and a Python
  function that holds its docstring alone. In a file whose brackets do not add up (C code under an `#if`), that has a
  string inside another's interpolation (a template in a template) or
  past 64 MB, the added lines are read alone, and a member added to a type that was there is code. A line of a
  TypeScript object literal that is assigned, returned, yielded, exported, or opened right after a `(`, a `[` or an
  argument is code too, unless the call or array holds the not-implemented signal or the literal is a decorator's (#611).
  So is one after `||`, `&&` or `??`, in a branch of a conditional, or given to a JSX attribute (#614).
  The names CommonJS exports, a Swift enum's `case`, a type alias, and a type on one line whose fields have no value or
  whose enum members have literal ones are declarations too (#637).
  In any language a type on one line is code when a function, a static or an init block, a Swift property or a Kotlin
  delegate in it has a filled body, or code follows it, and so is an `if`, a loop or a `try` that calls something on its first line; in JavaScript and TypeScript, so is a call
  given an empty object or function over two lines (#617).
- **`Team:`**, **`Unbuilt:`**, **`Project:` lines**: lines of a launch prompt the skill writes and the hook reads
  ([INVARIANTS.md](INVARIANTS.md)).
- **test-first check**: part of spec-gatekeeper's `APPROVED`, in `hooks/speckit-drift.mjs`: among the feature's
  commits, from the one that added its `spec.md` (#580), production code must come in a commit after the tests that
  cover it. Only commits descending from the spec's commit count: a branch merged in that does not hold it (`main`,
  for a fix) is left out (#582). When the history it reads stops at a shallow clone's boundary (#578), or no commit adds the spec (#580), it
  reports itself unchecked rather than passing or failing.
- **twin**: a fact kept in two places, held equal by a test ([INVARIANTS.md](INVARIANTS.md)).
