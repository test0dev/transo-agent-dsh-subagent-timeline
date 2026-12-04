import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { evaluateTurnContinuity } from '../src/client/turn-continuity.ts'
import type {
  ChatNodeLike,
  ChatSnapshotLike,
  SessionId,
  SessionStatusEntryLike,
  SubagentDelegationData,
} from '../src/client/types.ts'

function turnLoc(turn: number, endReasonKind?: string) {
  return {
    kind: 'turn' as const,
    turn: {
      turn,
      status: endReasonKind === undefined ? 'open' : 'closed',
      ...endReasonKind === undefined ? {} : { end: { data: { reason: { kind: endReasonKind } } } },
    },
  }
}

function stepLoc(turn: number, step: number, endReasonKind?: string) {
  return {
    kind: 'step' as const,
    turn: {
      turn,
      status: endReasonKind === undefined ? 'open' : 'closed',
      ...endReasonKind === undefined ? {} : { end: { data: { reason: { kind: endReasonKind } } } },
    },
    step: { step },
  }
}

function userNode(turn: number, seq: number): ChatNodeLike {
  return { key: `user:${seq}`, kind: 'user', anchorSeq: seq, location: stepLoc(turn, 1, 'complete') }
}

function triggerNode(
  turn: number,
  seq: number,
  source: Record<string, unknown>,
  endReasonKind = 'complete',
): ChatNodeLike {
  return {
    key: `trigger:${seq}`,
    kind: 'turn-trigger',
    anchorSeq: seq,
    location: stepLoc(turn, 1, endReasonKind),
    data: { source },
  } as ChatNodeLike
}

function delegationNode(
  turn: number,
  data: SubagentDelegationData,
  endReasonKind = 'complete',
): ChatNodeLike {
  return {
    key: `del:${data.seq}`,
    kind: 'subagent-delegation',
    anchorSeq: data.seq,
    location: turnLoc(turn, endReasonKind),
    data,
  } as ChatNodeLike
}

function chatOf(nodes: readonly ChatNodeLike[], turnOrder?: readonly number[]): ChatSnapshotLike {
  const byKey = new Map(nodes.map(node => [node.key, node]))
  return {
    order: nodes.map(node => node.key),
    ...turnOrder === undefined ? {} : { timeline: { turnOrder } },
    nodes: {
      get: key => byKey.get(key),
      values: () => nodes,
      turnDataSource: () => ({ getSnapshot: () => [], subscribe: () => () => {} }),
    },
  }
}

function statusesOf(entries: Readonly<Record<SessionId, SessionStatusEntryLike>>) {
  return new Map(Object.entries(entries))
}

describe('evaluateTurnContinuity', () => {
  it('suppresses Turn 1 footer while delegated subagent is active', () => {
    const chat = chatOf([
      userNode(1, 1),
      delegationNode(1, { childId: 'child-1', seq: 2, time: 100, kind: 'spawn', mode: 'continuable' }),
    ], [1])
    const res = evaluateTurnContinuity(chat, 1, new Set(['child-1']), statusesOf({ 'child-1': { running: true } }), false)
    assert.deepEqual(res, { suppressTail: true, continuedBySubagent: false, hideNextTurnProcess: false })
  })

  it('keeps Turn 1 permanently suppressed and hides Turn 2 wake-up chrome once subagent wakes Turn 2', () => {
    const chat = chatOf([
      userNode(1, 1),
      delegationNode(1, { childId: 'child-1', seq: 2, time: 100, kind: 'spawn', mode: 'continuable' }),
      triggerNode(2, 5, { kind: 'agent-message', senderSessionId: 'child-1' }),
    ], [1, 2])
    const catalog = new Set(['child-1'])
    const idle = statusesOf({ 'child-1': { running: false } })

    assert.deepEqual(evaluateTurnContinuity(chat, 1, catalog, idle, false), {
      suppressTail: true,
      continuedBySubagent: true,
      hideNextTurnProcess: true,
    })
    assert.deepEqual(evaluateTurnContinuity(chat, 2, catalog, idle, false), {
      suppressTail: false,
      continuedBySubagent: false,
      hideNextTurnProcess: false,
    })
  })

  it('handles multi-round parent/subagent back-and-forth across 3 turns', () => {
    const chat = chatOf([
      userNode(1, 1),
      delegationNode(1, { childId: 'child-1', seq: 2, time: 100, kind: 'spawn', mode: 'continuable' }),
      triggerNode(2, 5, { kind: 'agent-message', senderSessionId: 'child-1' }),
      delegationNode(2, { childId: 'child-1', seq: 6, time: 200, kind: 'followup' }),
      triggerNode(3, 9, { kind: 'subagent-settled', senderSessionId: 'child-1' }),
    ], [1, 2, 3])
    const catalog = new Set(['child-1'])
    const idle = statusesOf({ 'child-1': { running: false } })

    assert.deepEqual(evaluateTurnContinuity(chat, 1, catalog, idle, false), {
      suppressTail: true,
      continuedBySubagent: true,
      hideNextTurnProcess: true,
    })
    assert.deepEqual(evaluateTurnContinuity(chat, 2, catalog, idle, false), {
      suppressTail: true,
      continuedBySubagent: true,
      hideNextTurnProcess: true,
    })
    assert.deepEqual(evaluateTurnContinuity(chat, 3, catalog, idle, false), {
      suppressTail: false,
      continuedBySubagent: false,
      hideNextTurnProcess: false,
    })
  })

  it('suppresses intermediate non-delegation Turn 2 while a parallel subagent from Turn 1 is still running', () => {
    const chat = chatOf([
      userNode(1, 1),
      delegationNode(1, { childId: 'child-a', seq: 2, time: 100, kind: 'spawn', mode: 'one-shot' }),
      delegationNode(1, { childId: 'child-b', seq: 3, time: 101, kind: 'spawn', mode: 'one-shot' }),
      triggerNode(2, 6, { kind: 'subagent-settled', senderSessionId: 'child-a' }),
    ], [1, 2])
    const catalog = new Set(['child-a', 'child-b'])
    const partialStatuses = statusesOf({ 'child-a': { running: false }, 'child-b': { running: true } })

    assert.deepEqual(evaluateTurnContinuity(chat, 1, catalog, partialStatuses, false), {
      suppressTail: true,
      continuedBySubagent: true,
      hideNextTurnProcess: true,
    })
    assert.deepEqual(evaluateTurnContinuity(chat, 2, catalog, partialStatuses, false), {
      suppressTail: true,
      continuedBySubagent: false,
      hideNextTurnProcess: false,
    })
  })

  it('does not suppress non-subagent wake-up triggers such as schedules or webhooks', () => {
    const chat = chatOf([
      userNode(1, 1),
      delegationNode(1, { childId: 'child-1', seq: 2, time: 100, kind: 'spawn', mode: 'one-shot' }),
      triggerNode(2, 5, { kind: 'schedule' }),
    ], [1, 2])
    const res = evaluateTurnContinuity(chat, 1, new Set(['child-1']), statusesOf({ 'child-1': { running: false } }), false)
    assert.deepEqual(res, { suppressTail: false, continuedBySubagent: false, hideNextTurnProcess: false })
  })

  it('leaves earlier independent human turns untouched', () => {
    const chat = chatOf([
      userNode(1, 1),
      userNode(2, 4),
      delegationNode(2, { childId: 'child-1', seq: 5, time: 100, kind: 'spawn', mode: 'continuable' }),
      triggerNode(3, 8, { kind: 'agent-message', senderSessionId: 'child-1' }),
    ], [1, 2, 3])
    const catalog = new Set(['child-1'])
    const idle = statusesOf({ 'child-1': { running: false } })

    assert.deepEqual(evaluateTurnContinuity(chat, 1, catalog, idle, false), {
      suppressTail: false,
      continuedBySubagent: false,
      hideNextTurnProcess: false,
    })
    assert.deepEqual(evaluateTurnContinuity(chat, 2, catalog, idle, false), {
      suppressTail: true,
      continuedBySubagent: true,
      hideNextTurnProcess: true,
    })
  })

  it('keeps next turn-process visible when continuation turn ended abnormally', () => {
    const chat = chatOf([
      userNode(1, 1),
      delegationNode(1, { childId: 'child-1', seq: 2, time: 100, kind: 'spawn', mode: 'continuable' }),
      triggerNode(2, 5, { kind: 'agent-message', senderSessionId: 'child-1' }, 'error'),
    ], [1, 2])
    const res = evaluateTurnContinuity(chat, 1, new Set(['child-1']), statusesOf({ 'child-1': { running: false } }), false)
    assert.deepEqual(res, { suppressTail: true, continuedBySubagent: true, hideNextTurnProcess: false })
  })

  it('prevents footer flicker while parent session is waking up right after subagent finishes', () => {
    const chat = chatOf([
      userNode(1, 1),
      delegationNode(1, { childId: 'child-1', seq: 2, time: 100, kind: 'spawn', mode: 'continuable' }),
    ], [1])
    const res = evaluateTurnContinuity(chat, 1, new Set(['child-1']), statusesOf({ 'child-1': { running: false } }), true)
    assert.deepEqual(res, { suppressTail: true, continuedBySubagent: false, hideNextTurnProcess: false })
  })

  it('restores Turn 1 footer if subagent finishes and a new human message starts Turn 2', () => {
    const chat = chatOf([
      userNode(1, 1),
      delegationNode(1, { childId: 'child-1', seq: 2, time: 100, kind: 'spawn', mode: 'continuable' }),
      userNode(2, 5),
    ], [1, 2])
    const res = evaluateTurnContinuity(chat, 1, new Set(['child-1']), statusesOf({ 'child-1': { running: false } }), false)
    assert.deepEqual(res, { suppressTail: false, continuedBySubagent: false, hideNextTurnProcess: false })
  })
})
