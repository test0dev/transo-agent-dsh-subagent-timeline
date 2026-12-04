/**
 * Host Cordis plugin registering the `subagentToolCounts` session projection.
 * The registration is owned by this plugin's fiber effect, so unloading removes the key.
 */

import {
  subagentToolCountsProjectionDefinition,
  type SessionProjectionDefinitionLike,
} from './projection.ts'

export {
  subagentToolCountsProjectionDefinition,
  type SessionEventLike,
  type SubagentToolCountsProjection,
  type ToolCountsState,
} from './projection.ts'

interface SessionProjectionsLike {
  register<TState, TView>(definition: SessionProjectionDefinitionLike<TState, TView>): Promise<unknown> | unknown
}

interface HostContextLike {
  readonly sessionProjections: SessionProjectionsLike
}

/** Cordis plugin name. */
export const name = 'transo-subagent-timeline'

/** Host services required to register the session projection. */
export const inject = ['sessionProjections']

/**
 * Register the `subagentToolCounts` projection on the Host registry.
 * @param ctx - Host Cordis context providing `sessionProjections`.
 */
export async function apply(ctx: HostContextLike): Promise<void> {
  await ctx.sessionProjections.register(subagentToolCountsProjectionDefinition)
}
