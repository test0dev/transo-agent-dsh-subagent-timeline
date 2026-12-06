import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  collectTurnDelegations,
  subagentDelegationDefinition,
  subagentWaitAnchorDefinition,
  turnHasWaitAnchor,
} from '../src/client/delegation-definition.ts'
import type {
  ChatNodeLike,
  ChatSnapshotLike,
  ConversationLocationLike,
  SubagentDelegationData,
  SubagentWaitAnchorData,
} from '../src/client/types.ts'

function stepLoc(turn: number, step: number, closed = false): ConversationLocationLike {
  return {
    kind: 'step',
    turn: {
      turn,
      status: closed ? 'closed' : 'open',
      ...closed ? { end: { type: 'turn/end' } } : {},
    },
    step: { step },
  }
}

function chatOf(nodes: readonly ChatNodeLike[]): ChatSnapshotLike {
  const byKey = new Map(nodes.map(node => [node.key, node]))
  return {
    order: nodes.map(node => node.key),
    nodes: {
      get: key => byKey.get(key),
      values: () => nodes,
      turnDataSource: () => ({ getSnapshot: () => [], subscribe: () => () => {} }),
    },
  }
}

describe('subagentWaitAnchorDefinition', () => {
  it('matches only wait_agent tool calls with a numeric turn coordinate', () => {
    assert.deepEqual(
      subagentWaitAnchorDefinition.match({
        type: 'tool/call',
        seq: 16,
        time: 1000,
        data: { turn: 1, name: 'wait_agent', arguments: '{}' },
      }),
      { id: 'wait:1', role: 'start' },
    )
    assert.equal(
      subagentWaitAnchorDefinition.match({
        type: 'tool/call',
        seq: 10,
        time: 1000,
        data: { turn: 1, name: 'subagent', arguments: '{}' },
      }),
      null,
    )
    assert.equal(
      subagentWaitAnchorDefinition.match({
        type: 'tool/call',
        seq: 16,
        time: 1000,
        data: { name: 'wait_agent', arguments: '{}' },
      }),
      null,
    )
    assert.equal(
      subagentWaitAnchorDefinition.match({
        type: 'tool/result',
        seq: 18,
        time: 2000,
        data: { turn: 1, name: 'wait_agent' },
      }),
      null,
    )
  })

  it('tracks single and repeated wait_agent calls and stays visible after turn/end', () => {
    const startMatch = {
      event: { type: 'tool/call', seq: 16, time: 1000, data: { turn: 1, name: 'wait_agent' } },
      location: stepLoc(1, 2, false),
    }
    const state1 = subagentWaitAnchorDefinition.start(undefined, startMatch)
    assert.deepEqual(state1, { turn: 1, firstWaitSeq: 16, latestWaitSeq: 16 })

    const openNode = subagentWaitAnchorDefinition.buildViewNode({
      key: 'subagent-wait-anchor:wait:1',
      id: 'wait:1',
      state: state1,
      start: startMatch,
    })
    assert.ok(openNode !== null)
    assert.equal(openNode.anchorSeq, 16.5)
    assert.equal(openNode.visibility, 'visible')
    assert.equal(openNode.groupTree, 'turn')

    const secondMatch = {
      event: { type: 'tool/call', seq: 22, time: 2000, data: { turn: 1, name: 'wait_agent' } },
      location: stepLoc(1, 3, false),
    }
    const state2 = subagentWaitAnchorDefinition.update({ state: state1 }, secondMatch)
    assert.deepEqual(state2, { turn: 1, firstWaitSeq: 16, latestWaitSeq: 22 })

    const closedNode = subagentWaitAnchorDefinition.buildViewNode({
      key: 'subagent-wait-anchor:wait:1',
      id: 'wait:1',
      state: state2,
      start: { ...startMatch, location: stepLoc(1, 2, true) },
    })
    assert.ok(closedNode !== null)
    assert.equal(closedNode.anchorSeq, 22.5)
    assert.equal(closedNode.visibility, 'visible')
    assert.equal(closedNode.groupTree, 'turn')
  })
})

describe('turnHasWaitAnchor and collectTurnDelegations', () => {
  it('detects wait anchors per turn and collects only that turn delegations in seq order', () => {
    const del1: SubagentDelegationData = { childId: 'c2', seq: 12, time: 200, kind: 'spawn', mode: 'continuable' }
    const del0: SubagentDelegationData = { childId: 'c1', seq: 10, time: 100, kind: 'spawn', mode: 'continuable' }
    const delTurn2: SubagentDelegationData = { childId: 'c3', seq: 30, time: 300, kind: 'spawn', mode: 'one-shot' }
    const waitData: SubagentWaitAnchorData = { turn: 1, firstWaitSeq: 16, latestWaitSeq: 16 }

    const chat = chatOf([
      { key: 'd2', kind: 'subagent-delegation', anchorSeq: 12, location: stepLoc(1, 1), data: del1 } as ChatNodeLike,
      { key: 'd1', kind: 'subagent-delegation', anchorSeq: 10, location: stepLoc(1, 1), data: del0 } as ChatNodeLike,
      { key: 'w1', kind: 'subagent-wait-anchor', anchorSeq: 16.5, location: stepLoc(1, 2), data: waitData } as ChatNodeLike,
      { key: 'd3', kind: 'subagent-delegation', anchorSeq: 30, location: stepLoc(2, 1), data: delTurn2 } as ChatNodeLike,
    ])

    assert.equal(turnHasWaitAnchor(chat, 1), true)
    assert.equal(turnHasWaitAnchor(chat, 2), false)
    assert.deepEqual(collectTurnDelegations(chat, 1), [del0, del1])
    assert.deepEqual(collectTurnDelegations(chat, 2), [delTurn2])
    assert.deepEqual(collectTurnDelegations(chat, 3), [])
  })
})

describe('subagentDelegationDefinition', () => {
  it('keeps legacy open-to-turnTail visibility transition intact', () => {
    const startMatch = {
      event: {
        type: 'subagent/catalog',
        seq: 11,
        time: 100,
        data: { childId: 'child-1', mode: 'continuable' as const, label: 'GLP-1R' },
      },
      location: stepLoc(1, 1, false),
    }
    const state = subagentDelegationDefinition.start(undefined, startMatch)
    const openNode = subagentDelegationDefinition.buildViewNode({
      key: 'subagent-delegation:spawn:child-1:11',
      id: 'spawn:child-1:11',
      state,
      start: startMatch,
    })
    assert.equal(openNode?.visibility, 'visible')

    const closedNode = subagentDelegationDefinition.buildViewNode({
      key: 'subagent-delegation:spawn:child-1:11',
      id: 'spawn:child-1:11',
      state,
      start: { ...startMatch, location: stepLoc(1, 1, true) },
    })
    assert.equal(closedNode?.visibility, 'hidden')
  })
})
