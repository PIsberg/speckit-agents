export type SpeckitPhaseId = 'spec' | 'plan' | 'tasks' | 'audit' | 'build' | 'verify'

export type SpeckitPhaseState = 'done' | 'active' | 'todo' | 'blocked' | 'failed' | 'stale'

export type SpeckitPhase = { id: SpeckitPhaseId; state: SpeckitPhaseState; note: string }

export type SpeckitTask = {
  id: string
  text: string
  section: string
  isDone: boolean
  isParallel: boolean
}

export type SpeckitBoard = {
  feature: string
  phases: SpeckitPhase[]
  tasks: SpeckitTask[]
  red: number
  maxRed: number
  // The retry record cannot be read, so the gate blocks implementer whatever `red` says.
  isRetryUnreadable: boolean
  fingerprint: string
  // Spec Kit alone: four phases (spec, plan, tasks, build), no gate, no agents drawn.
  isStandalone?: boolean
  breakdown?: SpeckitBreakdown | null
}

export type SpeckitStory = { id: number; title: string; priority: string }
export type SpeckitBreakdown = { epic: string; stories: SpeckitStory[] }

// Token counts summed per model id, as `turn.complete`'s `usage` reports them.
export type SpeckitModelUsage = {
  input_tokens: number
  output_tokens: number
  cache_creation_input_tokens: number
  cache_read_input_tokens: number
}

export type SpeckitUsage = Record<string, SpeckitModelUsage>

export type SpeckitStats = {
  isRead: boolean
  percent?: number
  contextTokens?: number
  window?: number
  usd?: number
  isSubscription: boolean
  usage: SpeckitUsage
}

export type SpeckitAgent = {
  usage?: SpeckitUsage
  id: string
  type: string
  // What the Agent call said the task was, from Claude Code's agent list; absent on an agent recorded
  // before a reload of an older version of the mod.
  description?: string
  isRunning: boolean
  outcome: string
  startedAt: number
  endedAt: number
}

// 013: the board's memory between runs (hooks/memory.ts), as the file keeps it.
export type SpeckitPrompt = {
  id: string
  at: number
  text: string
  status: 'open' | 'done' | 'dropped'
  // The repo-relative active feature folder when it was sent; absent with none.
  feature?: string
}

export type SpeckitNote = { id: string; at: number; text: string; status: 'open' | 'done' }

export type SpeckitMemory = {
  version: number
  history: boolean
  next: number
  prompts: SpeckitPrompt[]
  notes: SpeckitNote[]
}

export type SpeckitMemoryView = {
  // The memory file's absolute path; absent where there is no memory (M-6, M-8, #548).
  file?: string
  // Null with a notice (the file cannot be read, or is another version).
  memory: SpeckitMemory | null
  notice: string
  // Per feature folder a kept prompt names, from its tasks.md now.
  progress: Record<string, { done: number; total: number }>
}

declare module 'claude-code' {
  // SubagentHandback is the internal tool a backgrounded agent reports through. The tool list Claude
  // Code lays beside the mod (claude-code-tools) leaves it out, so a matcher naming it did not
  // type-check (#33). Only `message`, the report, is read; hooks/speckit-team.mjs reads the same field.
  interface BuiltinToolInputs {
    SubagentHandback: { message: string }
  }

  interface PluginState {
    'speckit-board': {
      board: SpeckitBoard | null
      // Why there is no board: one of noticeText's lines; '' while there is one.
      notice: string
      agents: SpeckitAgent[]
      isBandHidden: boolean
      // The band is held off until the next team agent starts; session state, not stored.
      isCleared: boolean
      // The pane lists every task, not only the sections under way.
      isAllTasksShown: boolean
      // #346: the first task-list row the pane shows after the person paged or scrolled; null follows
      // the next task. Session state, not stored.
      taskOffset: number | null
      // Features a team agent started on in this session, each as `teamKey` of its repository and
      // folder (#97); they get the team view (D1-A).
      teamFeatures: string[]
      // The session's context, tokens and cost, as the band, the pane and the status answer show them.
      stats: SpeckitStats
      memory: SpeckitMemoryView
      isResumeShown: boolean
      memoryOffset: number | null
    }
  }
}
