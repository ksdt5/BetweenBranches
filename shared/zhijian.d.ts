// All times are Unix milliseconds. Intervals represent distinct task runs.
export interface CatalogTurn {
  id: string; start: number; title: string; safeTitle?: string; keywords?: string[]
}
export interface SessionSummary {
  // The lightweight session revision feed omits the directory fields.
  // safeTitle and keywords are controlled terms, never excerpts.
  title?: string; safeTitle?: string; keywords?: string[]; project?: string
  recentTurnId?: string; safeRecentTurnId?: string
  turns?: CatalogTurn[]; recent?: string; safeRecent?: string; indexing?: boolean
  runtime?: 'codex'|'claude'
  id: string; updated: number; members: number; label?: string; orphan?: boolean
}
export interface Turn {
  id: string; title: string; start: number; end?: number; members: number
}
export interface Usage {
  time: number; input: number; cached: number; cacheUnknown?: boolean; output: number; context?: number; window?: number
}
export type TitleSource = 'assignment'|'role'|'work'|'task'|'structure'
export interface TitleChange { time: number; title: string; source: TitleSource }
export interface Member {
  id: string; parentId?: string; path?: string; depth?: number; title: string; task?: string
  titleSource?: TitleSource
  titles?: TitleChange[] // sanitized changes to the suggested label, never original prompts
  runs: {start: number; end?: number; aborted?: boolean; finalAnswer?: {start:number;end:number;recordedAt:number}}[]
  usage: Usage[] // cumulative within selected scope, context absolute
  partial?: boolean; model?: string; missing?: boolean
}
export interface TreeEvent {
  actionCode?: string; mirrored?: boolean; coordination?: boolean
  unconfirmedDispatch?: boolean // no attributable child, pending until any failure becomes visible
  id?: string; receivedAt?: number; action?: string; failure?: string; status?: 'ok'|'failed'|'pending'|'unknown'
  type: 'spawn'|'failed'|'message'|'return'|'tool'|'work'|'followup'
  time: number; from: string; to?: string; text: string
  tool?: string; end?: number; error?: boolean; targetPath?: string
}
export interface Snapshot {
  runtime?: 'codex'|'claude'
  id: string; turn: string; turns: Turn[]; members: Member[]; events: TreeEvent[]
  start: number; end: number; warnings: string[]
}
export interface TreeProps {
  sessions: SessionSummary[]; data: Snapshot; status: 'online'|'connecting'|'offline'
  onSession: (id: string, turn?: string) => void; onTurn: (turn: string) => void
  offset?: number
  holdTurn?: (turn?: string) => void
  settings: {hide: boolean; night: boolean; toggleHide: () => void; toggleNight: () => void}
  directory: { open: boolean; loading: boolean; setOpen: (open: boolean) => void }
}
