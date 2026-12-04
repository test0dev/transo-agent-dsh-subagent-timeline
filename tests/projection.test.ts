import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { apply, subagentToolCountsProjectionDefinition, type SessionEventLike } from '../src/host/index.ts'

function ev(type: string, seq: number): SessionEventLike {
  return { type, seq }
}

describe('subagentToolCountsProjectionDefinition', () => {
  it('registers with ctx.sessionProjections on apply()', async () => {
    const registered: unknown[] = []
    await apply({
      sessionProjections: {
        register: async (def) => {
          registered.push(def)
        },
      },
    })
    assert.deepEqual(registered, [subagentToolCountsProjectionDefinition])
  })

  it('counts tool/call and tool/ptc-dispatch-start while ignoring results and unrelated events', () => {
    let state = subagentToolCountsProjectionDefinition.init({}, 0)
    assert.equal(subagentToolCountsProjectionDefinition.apply(state, ev('assistant/message', 0)), state)
    assert.equal(subagentToolCountsProjectionDefinition.apply(state, ev('tool/result', 1)), state)

    for (const event of [
      ev('tool/call', 0),
      ev('tool/result', 1),
      ev('tool/ptc-dispatch-start', 2),
      ev('tool/ptc-dispatch', 3),
      ev('tool/call', 4),
    ]) {
      state = subagentToolCountsProjectionDefinition.apply(state, event)
    }

    const view = subagentToolCountsProjectionDefinition.wire.view(state)
    assert.deepEqual(view, { total: 3, ownStartSeq: 0 })
    assert.equal(subagentToolCountsProjectionDefinition.wire.view(state), view)
  })

  it('excludes fork-inherited events and keeps seq replay idempotent', () => {
    let state = subagentToolCountsProjectionDefinition.init({}, 5)
    assert.equal(subagentToolCountsProjectionDefinition.apply(state, ev('tool/call', 4)), state)
    state = subagentToolCountsProjectionDefinition.apply(state, ev('tool/call', 5))
    assert.deepEqual(state, { ownStartSeq: 5, total: 1, lastCountedSeq: 5 })
    assert.equal(subagentToolCountsProjectionDefinition.apply(state, ev('tool/call', 5)), state)
    assert.equal(subagentToolCountsProjectionDefinition.apply(state, ev('tool/ptc-dispatch-start', 3)), state)
  })

  it('validates checkpoints and rejects malformed persisted payloads', () => {
    const parsed = subagentToolCountsProjectionDefinition.stateSchema.parse({ ownStartSeq: 2, total: 4, lastCountedSeq: 9 })
    assert.deepEqual(parsed, { ownStartSeq: 2, total: 4, lastCountedSeq: 9 })
    assert.deepEqual(
      subagentToolCountsProjectionDefinition.wire.viewSchema.parse({ total: 4, ownStartSeq: 2 }),
      { total: 4, ownStartSeq: 2 },
    )
    assert.throws(() => subagentToolCountsProjectionDefinition.stateSchema.parse({ ownStartSeq: -1, total: 0 }))
    assert.throws(() => subagentToolCountsProjectionDefinition.stateSchema.parse({ ownStartSeq: 0, total: 0, extra: 1 }))
  })
})
