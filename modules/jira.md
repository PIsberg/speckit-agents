---
# speckit-agents: managed by install.mjs
roles: product-owner, architect, spec-auditor
---
# Jira module: epics, stories and tasks

This module is a way of working for a run whose request is an epic: a large piece of work that is broken
down into stories and tasks, the way a Jira project tracks it. It shapes what you ask and what you write.
It changes no lane and opens no gate. Nothing here is sent to a Jira server: the breakdown lives in the
feature's own documents.

## Hierarchy

Three levels, each inside the one above it:

- **Epic**: the whole request, a goal too large for one change. In a Spec Kit run the epic is the feature:
  one epic per feature, its title is the spec's title, and its goal, scope and success measure are the
  spec's overview, assumptions and success criteria. An epic has 1 to 8 stories.
- **Story**: one user-facing slice of the epic that delivers value on its own and can be tested on its own.
  The stories are the spec's user stories (`### User Story <n> - <title> (Priority: P<k>)`). A story
  belongs to exactly one epic, holds a goal statement, a priority and its acceptance criteria, and has
  1 to 10 tasks.
- **Task**: one actionable unit of work with a done criterion a reviewer can check. The tasks are the lines
  of `tasks.md`. A task belongs to exactly one story, which its label names.

The relations are strict: no story outside the epic, no task outside a story, no task in two stories.
Work that serves several stories (setup, shared foundations, polish) is one more group, shared work,
labelled `[SHARED]`, so that no task is left without a parent.

## When this module acts

- **product-owner, at the spec**: before the spec is approved, it chooses the clarifying questions about the
  epic (see Clarifying the epic) and writes the stories (see Epic to stories).
  The product-owner writes the line `**Modules**: jira` under the spec's `**Status**` line, so the board and
  later runs know this module shaped the feature.
- **architect, at planning**: when it writes `tasks.md`, it breaks each story into tasks (see Story to tasks).
- **spec-auditor, at the audit**: it checks the hierarchy rules (see Checks for spec-auditor) beside its own
  checks, before any test or code is written.
- **The board**: for a feature whose spec has the `**Modules**: jira` line, the board draws the task list as
  the epic, its stories and their tasks.

Roles this module does not name work as they always do.

## Clarifying the epic

When the user hands over an epic, ask before you break it down. Read the request and mark each area below as
stated or open. While this module is active its checklist decides what you ask first: one question for each open
area, highest impact first (scope and success before priority and wording), before any other question. Never
settle an open area yourself as an assumption or a success criterion of your own: the user's answer is what fills
it. Questions about the product's own behaviour (a formula, an edge case, an input it refuses) take only what is
left of the 5, so with 5 or more open areas there are none: ask at most 5 questions in all. Ask them the way the spec
stop asks every question: under the spec's `## Open Questions`, each with 2 to 4 options and your recommended one
first, and write the spec as if the user took each recommendation. An area the request already states gets no
question.

Mark the seven areas by number on one line of your report, before you write the first question:
`Areas: 1 stated "refunds take staff two days", 2 Q1, 3 stated "web only for now", 4 Q2, 5 Q3, 6 stated "needs the new ledger", 7 Q4`.
A stated mark quotes the words it rests on, copied from the request, the constitution or an answer of the user's. They have
to answer the area's own question: what is built says nothing of its business value, while a user it names is a user stated.
With no such words the area is open. One you would only assume, "none" and "no deadline" included, is open and gets its
question. With more than 5 open areas, mark those left without a question `open`, never `stated`, and say in your report
what the spec takes for each.

The checklist, with an example question for each area:

1. Goal and business value: what changes for the business or the user when this epic is done, and why now?
2. Target users: who uses the result, and is there more than one kind of user with different needs?
3. Scope in and out: what is part of this epic, and what is explicitly left for later?
4. Success measure and definition of done: how will we know the epic succeeded, by which number or check?
5. Constraints: which platforms, standards, budgets or rules must the result respect?
6. Dependencies and risks: what does this epic depend on (other teams, services, data), and what could stop it?
7. Priority and deadlines: which part must ship first, and is there a date the epic or one story must meet?

Highest impact first means: a question whose answer changes which stories exist outranks one that changes a
story's wording. Write no answer under `## Clarifications` yourself: the spec stop records the answers there. An
answer that differs from your recommendation comes back in a relaunch; write it into every story it affects,
before the spec is approved and before any task exists.

## Epic to stories

1. Write the epic in one paragraph: its goal, its users and its success measure, from the request and the
   answers. If you cannot, a checklist area is still open: ask about it.
2. List the outcomes a user gets from the epic. Slice by user-facing outcome, never by technical layer: "the
   user can export an invoice" is a story, "the database schema" is not.
3. Make each slice a story that is independently testable: it delivers value and can be demonstrated even
   if no other story ships. Merge a slice that is only useful together with another; split one that holds
   two outcomes a user could get separately.
4. Give each story a priority, P1 for the slice the epic cannot do without, then P2, P3 in the order the user
   needs them. P1 stories together are the smallest useful release.
5. Give each story a goal statement in the form "As a <user>, I want <capability>, so that <benefit>",
   and at least 2 acceptance criteria as Given/When/Then scenarios, one for the main path and one for an edge or a
   failure.
6. Count the stories. An epic has 1 to 8. If it needs more than 8, it is two epics: do not write a ninth
   story; say so in the spec and ask at the spec stop where to split it.
7. Check the set before the spec stop: every story names one user and one outcome, no two stories overlap,
   and every requirement of the spec is served by at least one story.

A request that is a small change, not an epic, gets one story, and the spec says so rather than inventing more.

## Story to tasks

1. Take the stories in priority order. For each, list the work that makes its acceptance criteria true.
2. Label every task with its story: `[US<n>]` after the task ID, the number of the spec's
   `User Story <n>`. Setup, foundational and polish work that serves several stories is labelled
   `[SHARED]` instead, in its own phase; never leave a task without a label.
3. Give every task a done criterion a reviewer can check: a test that passes, a file that exists, a document
   section that states something. "Improve" or "handle" with no check is not a task yet.
4. Put the test tasks of a story before the work they cover, so each test is seen failing first.
5. Order the tasks so each one can start once the tasks before it are done; note a task that waits on another
   story's task by that task's ID.
6. Count the tasks of each story. A story has 1 to 10. A story that needs more than 10 tasks is too large:
   split it into two stories with their own acceptance criteria, in the spec, before `tasks.md` is approved.
7. Check the list: every task has exactly one label, every story of the spec has at least one task, and no
   task restates another.

## Checks for spec-auditor

With this module active, report each of these as a HIGH finding, owned by product-owner for the spec and by
the architect for `tasks.md`:

- a task without a story: no `[US<n>]` or `[SHARED]` label, or a label naming a story the spec does not have;
- a story without acceptance criteria, or with fewer than 2 Given/When/Then scenarios, or without a goal statement;
- an epic with more than 8 stories;
- a story with more than 10 tasks;
- a spec without the `**Modules**: jira` line.

## Worked example

The epic, as the user gave it: "Let customers pay invoices online."

After the questions (users: small-business customers; out of scope: refunds; success: 60% of invoices paid
online within 3 months), the spec holds 3 stories:

- US1 Pay an invoice by card (P1): As a customer, I want to pay an open invoice by card, so that I do not have
  to send a bank transfer. Given an open invoice, When I pay it by card, Then it shows as paid. Given a
  declined card, When I pay, Then the invoice stays open and I see why.
- US2 Receive a receipt (P2): As a customer, I want a receipt by email, so that I can file it. Given a paid
  invoice, When the payment clears, Then I get a receipt. Given no email on file, When it clears, Then the
  receipt waits in my account.
- US3 See payment status (P3): As an accountant, I want to see which invoices were paid online, so that I can
  reconcile. Given paid invoices, When I open the list, Then each shows how it was paid. Given none, When I
  open it, Then the list says so.

And `tasks.md` breaks US1 into:

```text
- [ ] T001 [SHARED] Add the payment provider's test keys to the configuration
- [ ] T002 [US1] Test: paying an open invoice by card marks it paid
- [ ] T003 [US1] Test: a declined card leaves the invoice open with the reason shown
- [ ] T004 [US1] Card payment form and its call to the provider
- [ ] T005 [US1] Mark the invoice paid on the provider's confirmation
```

Each task names one story, each has a check, and the tests come first.
