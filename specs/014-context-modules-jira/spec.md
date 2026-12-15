# Feature Specification: Context Modules, with a Jira Epic Breakdown Module

**Feature Branch**: `014-context-modules-jira`

**Created**: 2026-12-15

**Status**: Draft

**Input**: User description: "Support for context modules (jira.md). A module is a Markdown file describing context or ways of working that can be loaded into the flow to guide behaviour and output. The first module, jira.md, defines the relationship between Epics, Stories and Tasks, says when it is loaded in the flow, makes the flow ask targeted clarifying questions first when Epic information is provided, and defines a thorough step-by-step breakdown of the Epic into Stories and of each Story into actionable Tasks. The resulting Epic, Story and Task breakdown is shown on the board so the hierarchy is clear at a glance."

## Clarifications

### Session 2026-12-15

- Q: How is a module activated for a run? → A: The user names it when starting the run, like a project
- Q: Where does the breakdown live? → A: In the existing documents: epic is the feature, stories are the spec's user stories, tasks are the task list's tasks grouped by story
- Q: When are the epic's clarifying questions asked? → A: At the existing spec stop, before the spec is approved and before any task exists, at most 5 questions
- Q: Which board view shows the breakdown? → A: A breakdown view in the board's pane, shown only for features the Jira module shaped

## Terms

- **Module**: a named Markdown document of context or ways of working that the user activates for one run of the team. It is guidance, like project instructions: it shapes what the roles ask and write, and it cannot loosen any guardrail.
- **Activation**: the user naming one or more modules when starting a run of the team pipeline.
- **Epic**: the large piece of work the user brings to the run. In a run with the Jira module, the epic is the feature: one epic per feature.
- **Story**: a user-facing slice of the epic that delivers value on its own and can be tested on its own. In a run with the Jira module, the stories are the feature's user stories.
- **Task**: one actionable unit of work that belongs to exactly one story and has a done criterion.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Activate a module for a run (Priority: P1)

A user starts a run of the team pipeline and names a module. Every role the module says it applies to works with the module's text as standing context from its start; roles the module does not name work as before. A module that does not exist, or is not a valid module, is refused before anything starts, and the refusal lists the modules that are available.

**Why this priority**: without loading there is no module at all. Every later story, the Jira module included, rests on it.

**Independent Test**: start a run naming a small test module that applies to one role, and check that this role receives the module's text at its start, that another role does not, and that a run naming an unknown module is refused before any role starts, with the available modules listed.

**Acceptance Scenarios**:

1. **Given** a module that applies to the product-owner and architect roles, **When** the user starts a run naming it, **Then** the product-owner and the architect each receive the module's full text at the start of their work, and the test-writer, implementer and the gates, wherever they are launched as agents, do not; in a mode that runs roles in the main session, the session holds the module and follows it only while acting as the product-owner or the architect.
2. **Given** no module of that name exists, **When** the user starts a run naming it, **Then** the run stops before any role starts, with a message naming the missing module and listing every available module.
3. **Given** a module whose name breaks the naming rule, or whose text exceeds the size limit, or that states no roles it applies to, **When** the user starts a run naming it, **Then** the run stops before any role starts, with a message that says which rule the module breaks.
4. **Given** a run that names no module, **When** it runs, **Then** no role receives module text, and every role's start is the same as before this feature.
5. **Given** a run that names a module and a project, **When** a role starts, **Then** it receives both, and where they conflict the project's instructions win, and the constitution, the guardrails and the request win over both.
6. **Given** a run with a module active, **When** a role tries to change the module's file, **Then** the change is refused, as it is for project instructions.
7. **Given** the run starts, **When** the module is accepted, **Then** the user is told in one line which modules are active and which roles each applies to.

---

### User Story 2 - Upfront clarification of an epic (Priority: P1)

A user brings an epic to a run with the Jira module active. Before any stories or tasks are written for the user to approve, the run asks the user targeted questions about the epic, chosen from the gaps in what the user gave, and writes the answers into the spec.

**Why this priority**: the user named asking the right questions at the start as a core part of the module. A breakdown built on a misunderstood epic is wasted work, and every later step inherits the error.

**Independent Test**: start a run with the Jira module and an epic description that leaves out its success measure and its scope boundary, and check that the spec stop asks about both before the spec is approved, and that the answers appear in the approved spec.

**Acceptance Scenarios**:

1. **Given** the Jira module is active and the user gives an epic description, **When** the spec stop is reached, **Then** the questions asked come from the module's clarification checklist, cover the checklist's areas the description leaves open, highest impact first, and number at most 5.
2. **Given** the epic description already states an area of the checklist (for example its target users), **When** the questions are chosen, **Then** no question is asked about that area.
3. **Given** the user answers the questions, **When** the spec is revised, **Then** each answer is recorded in the spec and reflected in the stories it affects, before the spec is approved and before any task exists.
4. **Given** the epic description covers every area of the checklist, **When** the spec stop is reached, **Then** no question is asked and the stop is the spec review alone.

---

### User Story 3 - Breaking the epic into stories and the stories into tasks (Priority: P1)

With the Jira module active, the spec breaks the epic into stories, and the task list breaks each story into actionable tasks, following the module's step-by-step process. Every task belongs to exactly one story, every story to the epic, and the user can read the hierarchy from the documents alone.

**Why this priority**: the breakdown is the module's main output and what the user asked to be "described really good".

**Independent Test**: run the specify, plan and tasks phases with the Jira module on a sample epic, then check the resulting spec and task list against the module's rules: story count, story shape, each task's story, each task's done criterion.

**Acceptance Scenarios**:

1. **Given** the Jira module is active, **When** the spec is written, **Then** every story has a title, a priority, a user-facing goal statement ("As a <user>, I want <capability>, so that <benefit>"), and at least 2 acceptance criteria in Given/When/Then form.
2. **Given** the Jira module is active, **When** the epic would need more than 8 stories, **Then** the spec says so and the user is asked at the spec stop whether to split the epic, rather than receiving a spec with more than 8 stories.
3. **Given** the Jira module is active, **When** the task list is written, **Then** every task names the one story it belongs to, and tasks that serve several stories (shared setup, shared foundations) are grouped under one story for the shared work, so no task is left without a story.
4. **Given** the Jira module is active, **When** a story would need more than 10 tasks, **Then** that story is split into smaller stories before the task list is approved.
5. **Given** the Jira module is active, **When** the task list is written, **Then** every task has a done criterion a reviewer can check (a test that passes, a file that exists, a document section that states something), and tasks within a story are in an order in which each one can start once the tasks before it are done.

---

### User Story 4 - The Jira module itself (Priority: P1)

The repository ships the Jira module as its first module. A reader of the module, human or agent, learns from it alone what an epic, a story and a task are, how they relate, when in the flow the module acts, what to ask about an epic and how, and how to break an epic into stories and stories into tasks, step by step.

**Why this priority**: the module's text is what the roles follow. A thin module produces a thin breakdown, whatever the loading does.

**Independent Test**: read the shipped module and check that each required part is present, and that a run with it active passes the scenarios of stories 2 and 3.

**Acceptance Scenarios**:

1. **Given** the shipped Jira module, **When** it is read, **Then** it defines epic, story and task, each with what it holds, and states the relationships: an epic has 1 to 8 stories, a story belongs to exactly one epic and has 1 to 10 tasks, a task belongs to exactly one story.
2. **Given** the shipped Jira module, **When** it is read, **Then** it states which roles it applies to and at which phase of the flow each one uses it (clarification and stories at the spec, tasks at planning, the hierarchy at the audit and the board).
3. **Given** the shipped Jira module, **When** it is read, **Then** it holds a clarification checklist of at least 7 areas (goal and business value, target users, scope in and out, success measure and definition of done, constraints, dependencies and risks, priority and deadlines), with an example question for each.
4. **Given** the shipped Jira module, **When** it is read, **Then** it holds a numbered step-by-step process for epic to stories and a numbered step-by-step process for story to tasks, each step saying what to do and what to check before the next.
5. **Given** the shipped Jira module, **When** it is read, **Then** it holds one worked example: a short epic, its stories and the tasks of at least one story.

---

### User Story 5 - The breakdown on the board (Priority: P2)

While a feature built with the Jira module is active, the board shows its breakdown as a tree: the epic, its stories in priority order, and under each story its tasks, so the user sees at a glance where each task sits and how far each story has come.

**Why this priority**: it makes the breakdown visible during the build, but the breakdown is useful in the documents without it, and the board is an optional, experimental install.

**Independent Test**: open the board for a feature whose spec and task list follow the Jira module, and check that it draws the epic, every story with its priority and progress, and every task under its story with its done state.

**Acceptance Scenarios**:

1. **Given** the active feature was built with the Jira module, **When** the user opens the board's breakdown view, **Then** it shows the epic's title, then each story with its priority and its tasks done out of total, then under each story its tasks with ticked or open state.
2. **Given** a task is ticked in the task list, **When** the board refreshes, **Then** the task shows as done and its story's count goes up by one.
3. **Given** the active feature was built without the Jira module, **When** the board is open, **Then** it draws exactly as before this feature.
4. **Given** the breakdown is taller than the rows the board has, **When** it is drawn, **Then** it pages as the board's task list does, and finished stories fold to their title and count.
5. **Given** the task list cannot be read or a task names no story, **When** the board draws the breakdown, **Then** the agent's work goes on unchanged, and the board shows tasks without a story under a visible "no story" group and an unreadable list as a notice, never an error that stops a role.

---

### Edge Cases

- The user names the same module twice in one run: it is loaded once.
- The user names two modules that both apply to one role: that role receives both, in the order the user named them.
- A module is edited while a run is in progress: roles that start after the edit receive the new text; the change is not refused, since the user owns the file.
- The Jira module is active on a request that is a small change, not an epic: the module tells the roles to produce one story and say so, rather than invent stories.
- The fast track (a single small change) is started with a module named: it is refused with a message that modules apply to the team pipeline only.
- Every run mode of the team pipeline (roles as agents, as skills in the session, mixed, and no agents) honours the module; in the no-agents mode the session follows the module itself, as it does a project.

## Requirements *(mandatory)*

### Functional Requirements

**Modules in general**

- **FR-001**: The user MUST be able to activate one or more modules by name when starting a run of the team pipeline, in every run mode it has.
- **FR-002**: Modules MUST be available from two sources: modules shipped with the team, and modules the user keeps in their own repository. A repository module with the same name as a shipped one MUST replace it for that repository.
- **FR-003**: A module name MUST follow the same rule as a project name: letters, digits, `-` and `_` only, starting with a letter or digit, at most 64 characters. Any other name MUST be refused before any role starts.
- **FR-004**: A module MUST state the roles it applies to. A module that states none, or names a role the team does not have, MUST be refused before any role starts, with the rule it breaks.
- **FR-005**: A module's text MUST NOT exceed 16,384 bytes. A larger module MUST be refused before any role starts, with its size and the limit.
- **FR-006**: An unknown module name MUST be refused before any role starts, with a message that lists every available module and its source.
- **FR-007**: Each role a module applies to MUST receive the module's full text at the start of its work, in every run and fix round. A role launched as an agent that the module does not apply to MUST NOT receive it; in the modes that run roles in the main session, the session holds every active module and follows each only while acting as a role it names.
- **FR-008**: A run that names no module MUST give every role the same start it gives today.
- **FR-009**: Module text MUST rank below the constitution, the guardrails, the request and the active project's instructions: where they conflict, the role follows the higher one and says so in its report. A module MUST NOT widen any role's write access or pass any gate.
- **FR-010**: Roles MUST NOT be able to create, change or delete a module file during a run.
- **FR-011**: At the start of a run with modules, the user MUST be told in one line which modules are active, from which source, and which roles each applies to.
- **FR-012**: The fast track MUST refuse a module with a message that modules apply to the team pipeline only.
- **FR-013**: The list of available modules MUST be available to the user without starting a run.

**The Jira module**

- **FR-014**: The team MUST ship a module named `jira`.
- **FR-015**: The Jira module MUST define epic, story and task, and state their relationships: an epic has 1 to 8 stories, a story belongs to exactly one epic and has 1 to 10 tasks, a task belongs to exactly one story.
- **FR-016**: The Jira module MUST state the roles it applies to and the phase at which each uses it: the product-owner for clarification and the stories, the architect for the tasks, the spec-auditor for checking the hierarchy rules.
- **FR-017**: The Jira module MUST hold a clarification checklist of at least 7 areas (goal and business value, target users, scope in and out, success measure and definition of done, constraints, dependencies and risks, priority and deadlines), with an example question for each, and MUST tell the product-owner to ask, at the spec stop, at most 5 questions on the areas the epic description leaves open, highest impact first.
- **FR-018**: The Jira module MUST hold a numbered step-by-step process for breaking an epic into stories, including: slicing by user-facing outcome rather than by technical layer, each story independently testable, a priority for each, a goal statement and at least 2 Given/When/Then acceptance criteria per story, and splitting the epic when it would exceed 8 stories.
- **FR-019**: The Jira module MUST hold a numbered step-by-step process for breaking each story into tasks, including: every task names its story, every task has a checkable done criterion, test tasks before the work they cover, an order in which each task can start once those before it are done, shared work grouped under one story for it, and splitting a story that would exceed 10 tasks.
- **FR-020**: The Jira module MUST hold one worked example: a short epic, its stories, and the tasks of at least one story.
- **FR-021**: With the Jira module active, the spec-auditor MUST report as a finding any task without a story, any story without acceptance criteria, any epic with more than 8 stories and any story with more than 10 tasks.
- **FR-022**: The run MUST record, with the feature, that the Jira module shaped it, so the board and later runs can tell.

**The board**

- **FR-023**: While the active feature was shaped by the Jira module, the board MUST offer a breakdown view drawing the epic's title, each story with its priority and its tasks done out of total, and under each story its tasks with their done state.
- **FR-024**: The breakdown view MUST page and fold as the board's task list does, and MUST group tasks without a story under a visible "no story" group.
- **FR-025**: For a feature not shaped by the Jira module, the board MUST draw exactly as before this feature.
- **FR-026**: A failure to read or draw the breakdown MUST NOT block, delay or change any role's action, and MUST show as a notice on the board.

**Platforms and docs**

- **FR-027**: Modules and the breakdown view MUST work on Windows, macOS and Linux.
- **FR-028**: The user documentation MUST describe what a module is, how to activate one, where modules live, the limits and precedence, how to write one, the Jira module, and the board's breakdown view, and MUST state what was verified live and what only by test.

### Key Entities

- **Module**: name, source (shipped or repository), the roles it applies to, its text, its size.
- **Module activation**: the modules named for a run, in the order named, and the roles each reaches.
- **Epic**: title, goal, scope, success measure; one per feature; has 1 to 8 stories.
- **Story**: title, priority, goal statement, acceptance criteria; belongs to one epic; has 1 to 10 tasks.
- **Task**: identifier, description, done criterion, done state; belongs to one story.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: In a run naming a module, 100% of the roles it applies to receive its text at their start, checked across every run mode, and 0 of the other roles launched as agents do; in the modes that run roles in the main session, the session holds the module and follows it only while acting as a role it names.
- **SC-002**: 100% of invalid module requests (unknown name, bad name, oversize, no roles) are refused before any role starts.
- **SC-003**: For a sample epic run with the Jira module, 100% of tasks name exactly one story, 100% of stories have at least 2 acceptance criteria, no story has more than 10 tasks and the epic has at most 8 stories.
- **SC-004**: For a sample epic description that leaves 3 checklist areas open, the spec stop asks about all 3, and no question about an area the description states.
- **SC-005**: A user can tell from the board's breakdown view, without opening any document, which story a given task belongs to and how many tasks of each story are done.
- **SC-006**: A run with no module costs no more at a role's start than before this feature: the role's starting context is byte-identical.

## Assumptions

- The epic maps onto the feature, the stories onto the spec's user stories and the tasks onto the task list's tasks, grouped by story; there is no separate breakdown document (see Q2).
- Nothing is sent to a Jira server or any other outside service: the module shapes local documents only, as the constitution requires. Exporting to Jira is out of scope.
- The board here is the experimental board mod, which stays a prototype; the breakdown view is added to it, as feature 013 added its memory pane, and does not touch features 001 and 002.
- Clarification happens at the existing spec stop, within its limit of 5 questions (see Q3).
- Other modules beyond Jira are out of scope for this feature; the loading works for any module that meets the rules.
