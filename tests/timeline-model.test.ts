import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { subagentDelegationDefinition } from '../src/client/delegation-definition.ts'
import {
  buildSubagentTimelineModel,
  classifyToolCategory,
  extractShortResult,
  formatClock,
} from '../src/client/timeline-model.ts'
import type { ChatNodeLike, ChatSnapshotLike, ToolArgsLike } from '../src/client/types.ts'

const EMPTY_ARGS: ToolArgsLike = {
  has: () => false,
  textPrefix: () => undefined,
  value: () => undefined,
}

function argsFrom(obj: Record<string, unknown>): ToolArgsLike {
  return {
    has: key => key in obj,
    textPrefix: (key, max) => typeof obj[key] === 'string' ? (obj[key] as string).slice(0, max) : undefined,
    value: key => obj[key],
  }
}

function makeSnapshot(nodes: readonly ChatNodeLike[]): ChatSnapshotLike {
  const map = new Map(nodes.map(n => [n.key, n]))
  return {
    order: nodes.map(n => n.key),
    nodes: {
      get: key => map.get(key),
      values: () => nodes,
      turnDataSource: () => ({ getSnapshot: () => [], subscribe: () => () => {} }),
    },
  }
}

describe('timeline-model & delegation-definition', () => {
  it('classifies tool categories and formats clocks safely', () => {
    assert.equal(classifyToolCategory('web_search'), 'webSearch')
    assert.equal(classifyToolCategory('exec_command'), 'command')
    assert.equal(classifyToolCategory('read'), 'read')
    assert.equal(classifyToolCategory('apply_patch'), 'write')
    assert.equal(classifyToolCategory('custom'), 'other')
    assert.equal(formatClock(0), '')
    assert.equal(formatClock(new Date(2026, 0, 1, 9, 5).getTime()), '09:05')
  })

  it('filters bare JSON braces, truncated JSON, and XML wrapper tags out of shortResult previews', () => {
    assert.equal(extractShortResult('{\n  "ok": true,\n  "rows": 4\n}'), '')
    assert.equal(extractShortResult('{\n  "summary": "   ",\n  "path": "out/abstracts_digest.md"\n}'), 'out/abstracts_digest.md')
    assert.equal(extractShortResult('["  ", "Found 3 entries"]'), 'Found 3 entries')
    assert.equal(extractShortResult('[{"id": 1}]'), '')
    assert.equal(extractShortResult('{\n  "items": [\n    {\n      "id": 1'), '')
    assert.equal(
      extractShortResult('<skill_content name="literature-review">\n---\nLoaded literature workflow\n</skill_content>'),
      'Loaded literature workflow',
    )
    assert.equal(extractShortResult('<skill_content name="empty">\n</skill_content>'), '')
    assert.equal(extractShortResult('   \n  '), '')
  })

  it('projects batches, excludes fork prefixes, and flips delegation visibility on turn close', () => {
    const step1 = { kind: 'step' as const, turn: { turn: 1, status: 'open' }, step: { step: 1 } }
    const snapshot = makeSnapshot([
      {
        key: 'old',
        kind: 'tool-call',
        anchorSeq: 2,
        location: step1,
        data: {
          root: {
            kind: 'tool-result', seq: 2, time: 1_000, callId: 'old', name: 'read',
            args: EMPTY_ARGS, call: { name: 'read', argsRaw: '{}' }, callTime: 900,
            content: [{ type: 'text', text: 'inherited' }], isError: false, subCalls: [],
          },
        },
      },
      {
        key: 'a1',
        kind: 'assistant-step',
        anchorSeq: 10,
        location: step1,
        data: { blocks: [{ kind: 'text', text: 'Rendering GLP-1R figure' }] },
      },
      {
        key: 'c1',
        kind: 'tool-call',
        anchorSeq: 11,
        location: step1,
        data: {
          root: {
            kind: 'tool-result', seq: 11, time: 2_000, callId: 'c1', name: 'exec_command',
            args: argsFrom({ cmd: 'python render.py' }),
            call: { name: 'exec_command', argsRaw: '{"cmd":"python render.py"}' }, callTime: 1_500,
            content: [{ type: 'text', text: 'Saved figure.png' }], isError: false, subCalls: [],
          },
        },
      },
    ])

    const model = buildSubagentTimelineModel(snapshot, 10)
    assert.equal(model.loadedCommitted, 1)
    assert.equal(model.succeeded, 1)
    assert.equal(model.batches.length, 1)
    assert.equal(model.batches[0]?.heading, 'Rendering GLP-1R figure')
    assert.equal(model.batches[0]?.settledPreview, 'Saved figure.png')

    const event = {
      type: 'subagent/catalog',
      seq: 15,
      time: 100,
      data: { childId: 'child-1', mode: 'continuable' as const, label: 'Researcher' },
    }
    const matched = subagentDelegationDefinition.match(event)
    assert.deepEqual(matched, { id: 'spawn:child-1:15', role: 'start' })
    const startMatch = { event, location: step1 }
    const state = subagentDelegationDefinition.start({}, startMatch)
    assert.equal(state.kind, 'spawn')
    assert.equal(subagentDelegationDefinition.buildViewNode({ key: 'k', id: 'spawn:child-1:15', state, start: startMatch })?.visibility, 'visible')
    const closedStart = { event, location: { kind: 'step' as const, turn: { turn: 1, status: 'closed', end: {} }, step: { step: 1 } } }
    assert.equal(subagentDelegationDefinition.buildViewNode({ key: 'k', id: 'spawn:child-1:15', state, start: closedStart })?.visibility, 'hidden')

    // Follow-up via send_message tool/call creates a separate turn anchor.
    const followupEvent = {
      type: 'tool/call',
      seq: 28,
      time: 5_000,
      data: {
        name: 'send_message',
        arguments: JSON.stringify({ agent_id: 'child-1', message: 'Please verify orforglipron FDA status' }),
      },
    }
    const matchedFollowup = subagentDelegationDefinition.match(followupEvent)
    assert.deepEqual(matchedFollowup, { id: 'followup:child-1:28', role: 'start' })
    const followupState = subagentDelegationDefinition.start({}, { event: followupEvent, location: step1 })
    assert.equal(followupState.kind, 'followup')
    assert.equal(followupState.childId, 'child-1')
    assert.equal(followupState.promptPreview, 'Please verify orforglipron FDA status')

    // Multi-turn slicing partitions child tool batches cleanly by parent communication window.
    const step2 = { kind: 'step' as const, turn: { turn: 2, status: 'open' }, step: { step: 1 } }
    const multiTurnChat = makeSnapshot([
      {
        key: 'turn1-call',
        kind: 'tool-call',
        anchorSeq: 1,
        location: step1,
        data: {
          root: {
            kind: 'tool-result', seq: 1, time: 1_500, callId: 'c-t1', name: 'web_search',
            args: argsFrom({ query: 'GLP-1R' }), call: { name: 'web_search', argsRaw: '{}' }, callTime: 1_200,
            content: [{ type: 'text', text: 'round 1 result' }], isError: false, subCalls: [],
          },
        },
      },
      {
        key: 'turn2-call',
        kind: 'tool-call',
        anchorSeq: 2,
        location: step2,
        data: {
          root: {
            kind: 'tool-result', seq: 2, time: 6_500, callId: 'c-t2', name: 'web_fetch',
            args: argsFrom({ url: 'https://fda.gov' }), call: { name: 'web_fetch', argsRaw: '{}' }, callTime: 5_200,
            content: [{ type: 'text', text: 'round 2 result' }], isError: false, subCalls: [],
          },
        },
      },
    ])
    const slice1 = buildSubagentTimelineModel(multiTurnChat, 0, { endTime: 5_000 })
    const slice2 = buildSubagentTimelineModel(multiTurnChat, 0, { startTime: 5_000 })
    assert.equal(slice1.loadedCommitted, 1)
    assert.equal(slice1.batches[0]?.calls[0]?.callId, 'c-t1')
    assert.equal(slice2.loadedCommitted, 1)
    assert.equal(slice2.batches[0]?.calls[0]?.callId, 'c-t2')
  })
})
