/** Parent-session Conversation Definition anchoring child spawns and `send_message` follow-ups. */

import type { ConversationLocationLike, SubagentCatalogEntry, SubagentDelegationData } from './types.ts'

interface ParentEventLike {
  readonly type: string
  readonly seq: number
  readonly time: number
  readonly data?: {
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

interface BuildContextLike {
  readonly key: string
  readonly id: string
  readonly state: SubagentDelegationData | undefined
  readonly start: StartMatchLike | undefined
}

const MAX_FOLLOWUP_PREVIEW_CHARS = 72

function isTurnTailMounted(loc: ConversationLocationLike): boolean {
  if (loc.kind !== 'turn' && loc.kind !== 'step') return false
  return loc.turn.status === 'closed' && loc.turn.end !== undefined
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
