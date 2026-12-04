/** Host session projection counting own-log committed tool starts per session. */

import { z } from 'zod'

/** Projected wire view delivered to the client for a session's committed tool count. */
export interface SubagentToolCountsProjection {
  /** Committed own-log `tool/call` + `tool/ptc-dispatch-start` count. */
  readonly total: number
  /** First own-log offset (`inheritedEventCount`); events below it belong to a fork seed. */
  readonly ownStartSeq: number
}

/** Fold state persisted in the Host projection cache. */
export interface ToolCountsState {
  readonly ownStartSeq: number
  readonly total: number
  readonly lastCountedSeq?: number | undefined
}

/** Minimal session event shape consumed by the projection fold. */
export interface SessionEventLike {
  readonly type: string
  readonly seq: number
}

/** Minimal projection definition contract accepted by `ctx.sessionProjections.register`. */
export interface SessionProjectionDefinitionLike<TState, TView> {
  readonly key: string
  readonly stateSchema: z.ZodType<TState>
  readonly init: (header: unknown, inheritedEventCount: number) => TState
  readonly apply: (state: TState, event: SessionEventLike) => TState
  readonly wire: {
    readonly viewSchema: z.ZodType<TView>
    readonly view: (state: TState) => TView
  }
  readonly stateVersion: number
}

const nonNegativeInt = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)

const toolCountsViewSchema: z.ZodType<SubagentToolCountsProjection> = z.object({
  total: nonNegativeInt,
  ownStartSeq: nonNegativeInt,
}).strict()

const toolCountsStateSchema: z.ZodType<ToolCountsState> = z.object({
  ownStartSeq: nonNegativeInt,
  total: nonNegativeInt,
  lastCountedSeq: nonNegativeInt.optional(),
}).strict().transform(({ ownStartSeq, total, lastCountedSeq }) => ({
  ownStartSeq,
  total,
  ...lastCountedSeq === undefined ? {} : { lastCountedSeq },
}))

const toolCountsViewCache = new WeakMap<ToolCountsState, SubagentToolCountsProjection>()

function toolCountsView(state: ToolCountsState): SubagentToolCountsProjection {
  const cached = toolCountsViewCache.get(state)
  if (cached !== undefined) return cached
  const view: SubagentToolCountsProjection = { total: state.total, ownStartSeq: state.ownStartSeq }
  toolCountsViewCache.set(state, view)
  return view
}

function isCommittedToolStart(event: SessionEventLike): boolean {
  return event.type === 'tool/call' || event.type === 'tool/ptc-dispatch-start'
}

/**
 * Projection unit counting committed own-log tool starts (`tool/call` and `tool/ptc-dispatch-start`),
 * excluding any fork-inherited prefix before `inheritedEventCount`.
 */
export const subagentToolCountsProjectionDefinition: SessionProjectionDefinitionLike<
  ToolCountsState,
  SubagentToolCountsProjection
> = {
  key: 'subagentToolCounts',
  stateSchema: toolCountsStateSchema,
  init: (_header: unknown, inheritedEventCount: number): ToolCountsState => ({
    ownStartSeq: inheritedEventCount,
    total: 0,
  }),
  apply: (state, event) => {
    if (!isCommittedToolStart(event) || event.seq < state.ownStartSeq) return state
    if (state.lastCountedSeq !== undefined && event.seq <= state.lastCountedSeq) return state
    return {
      ownStartSeq: state.ownStartSeq,
      total: state.total + 1,
      lastCountedSeq: event.seq,
    }
  },
  wire: {
    viewSchema: toolCountsViewSchema,
    view: toolCountsView,
  },
  stateVersion: 1,
}
