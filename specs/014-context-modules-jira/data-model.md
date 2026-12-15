# Data Model: context modules

## Module (contracts/module.md C1)

| Field | From | Rule |
|---|---|---|
| name | file name | `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$` |
| source | where found | `repository` (`.specify/modules/`) or `shipped` (`<install dir>/speckit-modules/`); repository first |
| roles | frontmatter `roles:` | at least one; each in `TEAM_ROLES` |
| text | file after the frontmatter | line breaks normalised to LF |
| size | file bytes | at most 16,384 |

## Session module record (C6)

`<git common dir>/speckit-team/module/<session id>.json`: `{ "session_id": string, "names": string[], "at": ISO time }`.
Written at a team-role launch whose prompt has a `Module:` line with at least one module that renders; removed at
every team-role and patcher launch first. Pruned with the other per-session records after 30 days.

## Board breakdown (mods/speckit-board/types/index.d.ts)

```ts
export type SpeckitStory = { id: number; title: string; priority: string }   // from "### User Story <id> - <title> (Priority: <priority>)"
export type SpeckitBreakdown = { epic: string; stories: SpeckitStory[] }
// SpeckitBoard gains: breakdown?: SpeckitBreakdown | null   (null or absent: not shaped by the Jira module)
```

- `epic`: the text after `# Feature Specification: ` on the spec's first such line; the feature directory's name
  without its number when there is none.
- A task belongs to story `n` when its text holds `[US<n>]` and the spec has story `n`; to `Shared work` when it
  holds `[SHARED]`; else to `no story`.
- Sections, in this order: `Shared work` (when it has tasks), the stories by priority (`P1` first) then id, each
  titled `US<n> <title> · <priority>` even with no task, then `no story` (when it has tasks). Each section's done,
  total and fold state follow `taskSections`' rule (a finished section, or one not started past the next task, folds).
