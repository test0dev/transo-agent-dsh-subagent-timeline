/** Structural browser-side interfaces for DSH client services and slot props. */

import type { ComponentType, ReactNode } from 'react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SubagentToolCountsProjection } from '../host/projection.ts'

export type SessionId = string
export type SubagentMode = 'one-shot' | 'continuable' | 'unknown'

export interface SubagentAddress {
  readonly parentSessionId: SessionId
  readonly childSessionId: SessionId
  readonly mode: SubagentMode
}

export interface SubagentCatalogEntry {
  readonly id: SessionId
  readonly createdAt: number
  readonly mode: SubagentMode | 'external'
  readonly label?: string
}

export interface SubagentTimingProjection {
  readonly settledMs: number
  readonly lastTurnCompleted?: boolean
}

export interface SubagentDelegationData {
  readonly childId: SessionId
  readonly seq: number
  readonly time: number
  readonly kind: 'spawn' | 'followup'
  readonly mode?: SubagentCatalogEntry['mode']
  readonly label?: string
  readonly promptPreview?: string
}

export interface SubagentWaitAnchorData {
  readonly turn: number
  readonly firstWaitSeq: number
  readonly latestWaitSeq: number
}

export interface ToolArgsLike {
  has(key: string): boolean
  textPrefix(key: string, maxChars: number): string | undefined
  value(key: string): unknown
}

export interface ToolResultContentText {
  readonly type: 'text'
  readonly text: string
}

export interface ToolResultContentImage {
  readonly type: 'image'
  readonly attachment: { readonly name?: string }
}

export type ToolResultContent = ToolResultContentText | ToolResultContentImage | { readonly type: string }

export interface ToolResultBlockLike {
  readonly kind: 'tool-result'
  readonly seq: number
  readonly time: number
  readonly callId: string
  readonly parentCallId?: string
  readonly name: string
  readonly args: ToolArgsLike
  readonly call: { readonly name: string; readonly argsRaw: string } | null
  readonly callTime: number | null
  readonly content: readonly ToolResultContent[]
  readonly isError: boolean
  readonly error?: { readonly name: string; readonly code?: string; readonly reason?: string }
  readonly subCalls: readonly ToolCallBlockLike[]
}

export interface ToolStartBlockLike {
  readonly phase: 'preparing' | 'start'
  readonly callId: string
  readonly parentCallId?: string
  readonly name: string
  readonly argsRaw: string
  readonly args: ToolArgsLike
  readonly turn: number
  readonly step: number
  readonly time: number
  readonly subCalls: readonly ToolCallBlockLike[]
}

export type ToolCallBlockLike = ToolResultBlockLike | ToolStartBlockLike

export type ConversationLocationLike =
  | { readonly kind: 'session' }
  | { readonly kind: 'turn'; readonly turn: { readonly turn: number; readonly status: string; readonly end?: unknown } }
  | {
    readonly kind: 'step'
    readonly turn: { readonly turn: number; readonly status: string; readonly end?: unknown }
    readonly step: { readonly step: number }
  }

export interface AssistantStepNodeLike {
  readonly key: string
  readonly kind: 'assistant-step'
  readonly anchorSeq: number
  readonly location: ConversationLocationLike
  readonly data: {
    readonly blocks: readonly ({ readonly kind: 'text'; readonly text: string } | { readonly kind: string })[]
  }
}

export interface ToolCallNodeLike {
  readonly key: string
  readonly kind: 'tool-call'
  readonly anchorSeq: number
  readonly location: ConversationLocationLike
  readonly data: { readonly root: ToolCallBlockLike }
}

export type ChatNodeLike =
  | AssistantStepNodeLike
  | ToolCallNodeLike
  | { readonly key: string; readonly kind: string; readonly anchorSeq: number; readonly location: ConversationLocationLike }

export interface ChatSnapshotLike {
  readonly order: readonly string[]
  readonly timeline?: {
    readonly turnOrder: readonly number[]
  }
  readonly nodes: {
    get(key: string): ChatNodeLike | undefined
    values(): readonly ChatNodeLike[]
    turnDataSource(turn: number, kind: string): ObservableSnapshot<readonly SubagentDelegationData[]>
  }
}

export interface SessionSnapshotLike {
  readonly running: boolean
  readonly blank: boolean
  readonly awaitingFirstTurn?: boolean
  readonly promptAttempted?: boolean
  readonly hasMore: boolean
  readonly loadingOlder: boolean
  readonly openState: string
  readonly subagent: {
    readonly address: SubagentAddress
    readonly parentAvailable?: boolean
  } | null
}

export interface SessionSummaryLike {
  readonly id: SessionId
  readonly displayTitle?: string
  readonly blank?: boolean
  readonly origin?: string
  readonly formatStatus?: string
  readonly projectionValues?: {
    readonly subagent?: { readonly label?: string }
  }
}

export interface SessionListStateLike {
  readonly byId: Readonly<Record<string, SessionSummaryLike | undefined>>
  readonly projectionsBySession: Readonly<Record<string, {
    readonly state: string
    readonly values: {
      readonly subagentCatalog?: readonly SubagentCatalogEntry[]
    }
  } | undefined>>
}

export interface SessionStatusEntryLike {
  readonly running: boolean
  readonly pendingInteraction?: unknown
}

export type SessionStatusSnapshotLike = ReadonlyMap<SessionId, SessionStatusEntryLike>

export interface SubagentChatResourceValue {
  readonly address: SubagentAddress
  readonly reference: unknown
}

export type TranslateFn = (key: string, params?: Record<string, string | number>) => string

export interface ClientSlotsLike {
  inject(slotName: string, factory: () => (() => void) | Generator<() => void>): () => void
  register(options: Record<string, unknown>, component: ComponentType<never>): () => void
  registerFactory(options: Record<string, unknown>, component: ComponentType<never>): () => void
}

export interface ClientUiConversationLike {
  readonly events: {
    register(definition: unknown): () => void
  }
  readonly subagentReadOnly?: {
    readonly enabled: ObservableSnapshot<boolean>
    enforce(): () => void
  }
  binding(binding: unknown): {
    target(name: 'chat'): ObservableSnapshot<ChatSnapshotLike | undefined>
  }
}

export interface ClientSessionsLike {
  binding(sessionId: SessionId): { readonly session: { loadOlder(): Promise<void> } } | undefined
  using(address: SubagentAddress, options: { readonly source: string }, fn: () => void): Promise<void>
}

export interface ClientContextLike {
  readonly sessions: ClientSessionsLike
  readonly uiWorkspace: { openSession(address: SubagentAddress): void }
  readonly slots: ClientSlotsLike
  readonly locale: { register(ns: string, dicts: Record<string, Record<string, string>>): () => void }
  readonly sidebarRight: {
    openResource(address: string, options: { readonly kind: string; readonly preferNewPane: boolean }): void
  }
  effect(fn: () => void | (() => void), label?: string): () => void
  inject(deps: readonly string[], callback: (scope: ClientContextLike & { readonly uiConversation: ClientUiConversationLike }) => void): () => void
}

export interface ProjectionMapValues {
  readonly subagentToolCounts: SubagentToolCountsProjection | undefined
  readonly subagentTiming: SubagentTimingProjection | undefined
}
