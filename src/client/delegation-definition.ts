/** Parent-session Conversation Definitions anchoring child spawns, `send_message` follow-ups, and `wait_agent` pauses. */

import type {
  ChatSnapshotLike,
  ConversationLocationLike,
  SubagentCatalogEntry,
  SubagentDelegationData,
  SubagentWaitAnchorData,
} from './types.ts'

interface ParentEventLike {
  readonly type: string
  readonly seq: number
  readonly time: number
  readonly data?: {
    readonly turn?: number
    readonly childId?: string
    readonly mode?: SubagentCatalogEntry['mode']
    readonly label?: string
    readonly name?: string
    readonly arguments?: string
  }
}

interface StartMatchLike {
  readonly event: ParentEventLike
  readonly location: ConversationLocationLike
}

interface BuildContextLike<State = SubagentDelegationData> {
  readonly key: string
  readonly id: string
  readonly state: State | undefined
  readonly start: StartMatchLike | undefined
}

const MAX_FOLLOWUP_PREVIEW_CHARS = 72
/** Place the wait-anchored timeline card right after the latest `wait_agent` tool call, before any later step reply. */
const WAIT_ANCHOR_SEQ_OFFSET = 0.5

function isTurnTailMounted(loc: ConversationLocationLike): boolean {
  if (loc.kind !== 'turn' && loc.kind !== 'step') return false
  return loc.turn.status === 'closed' && loc.turn.end !== undefined
}

/** Extract the owning parent Turn number from a Chat node location, if any. */
export function locationTurnNumber(loc: ConversationLocationLike): number | undefined {
  if (loc.kind !== 'turn' && loc.kind !== 'step') return undefined
  return loc.turn.turn
}

/**
 * Whether the given parent Turn has a `wait_agent` anchor node in the Chat snapshot.
 * When true, inline rendering of that Turn's subagent timelines is owned by
 * `subagent-wait-anchor` (after `wait_agent` and before any final reply) instead
 * of the earlier spawn anchor or `conversation.chat.turnTail`.
 */
export function turnHasWaitAnchor(chat: ChatSnapshotLike, turn: number): boolean {
  for (const node of chat.nodes.values()) {
    if (node.kind !== 'subagent-wait-anchor') continue
    const nodeTurn = locationTurnNumber(node.location)
    if (nodeTurn === turn) return true
    if ('data' in node) {
      const data = node.data as Partial<SubagentWaitAnchorData> | undefined
      if (data?.turn === turn) return true
    }
  }
  return false
}

/** Collect all `subagent-delegation` payloads belonging to one parent Turn, ordered by seq. */
export function collectTurnDelegations(chat: ChatSnapshotLike, turn: number): SubagentDelegationData[] {
  const result: SubagentDelegationData[] = []
  for (const node of chat.nodes.values()) {
    if (node.kind !== 'subagent-delegation' || !('data' in node)) continue
    if (locationTurnNumber(node.location) !== turn) continue
    result.push(node.data as SubagentDelegationData)
  }
  result.sort((left, right) => left.seq - right.seq)
  return result
}

function parseSendMessageArgs(raw: string | undefined): { readonly agentId: string; readonly promptPreview?: string } | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const record = parsed as Record<string, unknown>
  const agentId = typeof record.agent_id === 'string' ? record.agent_id.trim() : ''
  if (agentId === '') return null
  const rawMessage = typeof record.message === 'string' ? record.message : ''
  const single = rawMessage.replace(/\s+/gu, ' ').trim()
  const promptPreview = single === ''
    ? undefined
    : single.length <= MAX_FOLLOWUP_PREVIEW_CHARS
      ? single
      : `${single.slice(0, MAX_FOLLOWUP_PREVIEW_CHARS - 1).trimEnd()}…`
  return {
    agentId,
    ...promptPreview === undefined ? {} : { promptPreview },
  }
}

/**
 * Fold parent `subagent/catalog` spawns and `send_message` follow-up calls into
 * per-turn delegation anchors.
 *
 * While the owning parent Turn is open, each anchor renders visibly in Chat Flow
 * at `groupTree: 'turn'`. Once `turn/end` arrives, visibility flips to `hidden`
 * so `conversation.chat.turnTail` renders the exact same turn's delegations
 * without duplication.
 */
export const subagentDelegationDefinition = {
  kind: 'subagent-delegation',
  target: 'chat',
  match: (event: ParentEventLike) => {
    if (event.type === 'subagent/catalog' && event.data?.childId !== undefined) {
      return { id: `spawn:${String(event.data.childId)}:${String(event.seq)}`, role: 'start' as const }
    }
    if (event.type === 'tool/call' && event.data?.name === 'send_message') {
      const parsed = parseSendMessageArgs(event.data.arguments)
      if (parsed === null) return null
      return { id: `followup:${parsed.agentId}:${String(event.seq)}`, role: 'start' as const }
    }
    return null
  },
  start: (_context: unknown, match: StartMatchLike): SubagentDelegationData => {
    if (match.event.type === 'subagent/catalog' && match.event.data?.childId !== undefined && match.event.data.mode !== undefined) {
      const { childId, mode, label } = match.event.data
      return {
        childId,
        seq: match.event.seq,
        time: match.event.time,
        kind: 'spawn',
        mode,
        ...label === undefined ? {} : { label },
      }
    }
    if (match.event.type === 'tool/call' && match.event.data?.name === 'send_message') {
      const parsed = parseSendMessageArgs(match.event.data.arguments)
      if (parsed !== null) {
        return {
          childId: parsed.agentId,
          seq: match.event.seq,
          time: match.event.time,
          kind: 'followup',
          ...parsed.promptPreview === undefined ? {} : { promptPreview: parsed.promptPreview },
        }
      }
    }
    throw new Error('subagent-delegation start requires subagent/catalog or send_message tool/call')
  },
  update: (context: { readonly state: SubagentDelegationData }) => context.state,
  buildViewNode: (context: BuildContextLike) => {
    if (context.start === undefined || context.state === undefined) return null
    const visibility = isTurnTailMounted(context.start.location) ? 'hidden' : 'visible'
    return {
      key: context.key,
      kind: 'subagent-delegation',
      id: context.id,
      target: 'chat',
      anchorSeq: context.start.event.seq,
      location: context.start.location,
      visibility,
      groupTree: 'turn',
      data: context.state,
    }
  },
}

/**
 * Anchor a single-turn `wait_agent` pause inside Chat Flow at `latestWaitSeq + 0.5`.
 *
 * When a parent Turn spawns a subagent and blocks on `wait_agent` within the same
 * Turn, this anchor takes over inline timeline rendering so cards appear below the
 * model's handoff prose and `wait_agent` row — and remain above the final answer
 * after `turn/end` instead of jumping to `conversation.chat.turnTail`.
 */
export const subagentWaitAnchorDefinition = {
  kind: 'subagent-wait-anchor',
  target: 'chat',
  match: (event: ParentEventLike) => {
    if (event.type === 'tool/call' && event.data?.name === 'wait_agent' && typeof event.data.turn === 'number') {
      return { id: `wait:${String(event.data.turn)}`, role: 'start' as const }
    }
    return null
  },
  start: (_context: unknown, match: StartMatchLike): SubagentWaitAnchorData => {
    const turn = match.event.data?.turn ?? locationTurnNumber(match.location)
    if (turn === undefined) {
      throw new Error('subagent-wait-anchor start requires a turn coordinate')
    }
    return {
      turn,
      firstWaitSeq: match.event.seq,
      latestWaitSeq: match.event.seq,
    }
  },
  update: (
    context: { readonly state: SubagentWaitAnchorData },
    match: StartMatchLike,
  ): SubagentWaitAnchorData => {
    const nextSeq = match.event.seq
    if (nextSeq <= context.state.latestWaitSeq && nextSeq >= context.state.firstWaitSeq) {
      return context.state
    }
    return {
      turn: context.state.turn,
      firstWaitSeq: Math.min(context.state.firstWaitSeq, nextSeq),
      latestWaitSeq: Math.max(context.state.latestWaitSeq, nextSeq),
    }
  },
  buildViewNode: (context: BuildContextLike<SubagentWaitAnchorData>) => {
    if (context.start === undefined || context.state === undefined) return null
    return {
      key: context.key,
      kind: 'subagent-wait-anchor',
      id: context.id,
      target: 'chat',
      anchorSeq: context.state.latestWaitSeq + WAIT_ANCHOR_SEQ_OFFSET,
      location: context.start.location,
      visibility: 'visible' as const,
      groupTree: 'turn' as const,
      data: context.state,
    }
  },
}
