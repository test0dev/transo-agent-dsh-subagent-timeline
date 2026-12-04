/**
 * Pure turn-continuity classifier for multi-turn parent/subagent user tasks.
 *
 * In DeepSeek Harness a single human request that delegates to one or more
 * subagents spans multiple parent Turns: the initial human-triggered Turn
 * delegates and closes, and each subagent reply or completion wakes the parent
 * in a follow-up `turn-trigger` Turn (`agent-message` / `subagent-settled`).
 *
 * Grouping consecutive subagent-woken Turns with their initiating human Turn
 * lets the UI keep intermediate Turn footers, wake-up notices, and settled
 * process headers hidden until the whole user task finishes.
 */

import type {
  ChatNodeLike,
  ChatSnapshotLike,
  SessionId,
  SessionStatusSnapshotLike,
  SubagentDelegationData,
} from './types.ts'

export interface TurnContinuityState {
  /** Hide this Turn's `[data-clock='end']` footer action bar. */
  readonly suppressTail: boolean
  /** Immediately followed by an automated subagent wake-up Turn in the same user task. */
  readonly continuedBySubagent: boolean
  /** Hide the immediately following subagent wake-up Turn's settled `turn-process` header. */
  readonly hideNextTurnProcess: boolean
}

interface TurnFacts {
  readonly turn: number
  hasHumanStart: boolean
  isSubagentWakeup: boolean
  endedAbnormally: boolean
  readonly childIds: Set<SessionId>
}

function nodeTurnInfo(node: ChatNodeLike): {
  readonly turn: number
  readonly step?: number
  readonly endReasonKind?: string
} | undefined {
  const location = node.location
  if (location.kind !== 'turn' && location.kind !== 'step') return undefined
  const end = location.turn.end as { readonly data?: { readonly reason?: { readonly kind?: unknown } } } | undefined
  const reasonKind = typeof end?.data?.reason?.kind === 'string' ? end.data.reason.kind : undefined
  return {
    turn: location.turn.turn,
    ...location.kind === 'step' ? { step: location.step.step } : {},
    ...reasonKind === undefined ? {} : { endReasonKind: reasonKind },
  }
}

function isSubagentWakeupSource(
  source: unknown,
  knownChildIds: ReadonlySet<SessionId> | undefined,
): boolean {
  if (typeof source !== 'object' || source === null || Array.isArray(source)) return false
  const record = source as Record<string, unknown>
  const kind = record.kind
  if (kind === 'subagent-settled') return true
  if (kind !== 'agent-message') return false
  const senderId = typeof record.senderSessionId === 'string' ? record.senderSessionId : undefined
  if (senderId === undefined || knownChildIds === undefined) return true
  return knownChildIds.has(senderId)
}

function isAbnormalEndReason(reasonKind: string | undefined): boolean {
  return reasonKind === 'aborted' || reasonKind === 'interrupted' || reasonKind === 'error'
}

/**
 * Derive footer suppression and wake-up continuation flags for one parent Turn.
 * @param chat - Current parent Chat snapshot.
 * @param currentTurn - Turn number being evaluated.
 * @param catalogChildIds - Confirmed direct child session IDs when catalog projection is ready.
 * @param statuses - Live session running / pending-interaction statuses.
 * @param parentRunning - Whether the parent session is currently executing.
 * @returns Continuity flags controlling intermediate Turn chrome visibility.
 */
export function evaluateTurnContinuity(
  chat: ChatSnapshotLike,
  currentTurn: number,
  catalogChildIds: ReadonlySet<SessionId> | undefined,
  statuses: SessionStatusSnapshotLike,
  parentRunning: boolean,
): TurnContinuityState {
  const nodes = chat.nodes.values()

  // Build known child IDs from both ready catalog and durable spawn delegations.
  const spawnedIds = new Set<SessionId>()
  for (const node of nodes) {
    if (node.kind !== 'subagent-delegation' || !('data' in node)) continue
    const data = node.data as SubagentDelegationData
    if (data.kind === 'spawn') spawnedIds.add(data.childId)
  }
  let knownChildIds: Set<SessionId> | undefined
  if (catalogChildIds !== undefined) {
    knownChildIds = new Set(catalogChildIds)
    for (const id of spawnedIds) knownChildIds.add(id)
  } else if (spawnedIds.size > 0) {
    knownChildIds = spawnedIds
  }

  const factsByTurn = new Map<number, TurnFacts>()
  const ensureTurn = (turn: number): TurnFacts => {
    let facts = factsByTurn.get(turn)
    if (facts === undefined) {
      facts = {
        turn,
        hasHumanStart: false,
        isSubagentWakeup: false,
        endedAbnormally: false,
        childIds: new Set(),
      }
      factsByTurn.set(turn, facts)
    }
    return facts
  }

  for (const node of nodes) {
    const info = nodeTurnInfo(node)
    if (info === undefined) continue
    const facts = ensureTurn(info.turn)
    if (isAbnormalEndReason(info.endReasonKind)) {
      facts.endedAbnormally = true
    }
    if (node.kind === 'user' || (node.kind === 'steering' && info.step === 1)) {
      facts.hasHumanStart = true
    } else if (node.kind === 'turn-trigger' && 'data' in node) {
      const data = node.data as { readonly source?: unknown }
      if (isSubagentWakeupSource(data.source, knownChildIds)) {
        facts.isSubagentWakeup = true
      }
    } else if (node.kind === 'subagent-delegation' && 'data' in node) {
      const data = node.data as SubagentDelegationData
      if (data.kind === 'spawn' || knownChildIds === undefined || knownChildIds.has(data.childId)) {
        facts.childIds.add(data.childId)
      }
    }
  }

  const turnOrder = chat.timeline?.turnOrder !== undefined && chat.timeline.turnOrder.length > 0
    ? chat.timeline.turnOrder
    : [...factsByTurn.keys()].sort((left, right) => left - right)

  const currentIdx = turnOrder.indexOf(currentTurn)
  if (currentIdx === -1) {
    return { suppressTail: false, continuedBySubagent: false, hideNextTurnProcess: false }
  }

  // Locate the enclosing user-task group: walk back to the initiating human Turn
  // and forward across consecutive subagent-woken continuation Turns.
  let groupStart = currentIdx
  while (groupStart > 0) {
    const facts = factsByTurn.get(turnOrder[groupStart]!)
    if (facts === undefined || facts.hasHumanStart || !facts.isSubagentWakeup) break
    groupStart -= 1
  }
  let groupEnd = currentIdx
  while (groupEnd + 1 < turnOrder.length) {
    const nextFacts = factsByTurn.get(turnOrder[groupEnd + 1]!)
    if (nextFacts === undefined || nextFacts.hasHumanStart || !nextFacts.isSubagentWakeup) break
    groupEnd += 1
  }

  const groupChildIds = new Set<SessionId>()
  for (let i = groupStart; i <= groupEnd; i += 1) {
    const facts = factsByTurn.get(turnOrder[i]!)
    if (facts === undefined) continue
    for (const childId of facts.childIds) groupChildIds.add(childId)
  }

  const nextFacts = currentIdx < groupEnd ? factsByTurn.get(turnOrder[currentIdx + 1]!) : undefined
  const continuedBySubagent = nextFacts !== undefined
  const hideNextTurnProcess = continuedBySubagent && !nextFacts.endedAbnormally

  let hasActiveGroupSubagent = false
  for (const childId of groupChildIds) {
    const status = statuses.get(childId)
    if (status?.running === true || status?.pendingInteraction !== undefined) {
      hasActiveGroupSubagent = true
      break
    }
  }

  const isLatestTurn = currentIdx === turnOrder.length - 1
  const parentContinuingTask = isLatestTurn && groupChildIds.size > 0 && parentRunning
  const suppressTail = continuedBySubagent || hasActiveGroupSubagent || parentContinuingTask

  return {
    suppressTail,
    continuedBySubagent,
    hideNextTurnProcess,
  }
}
