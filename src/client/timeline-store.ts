/** Shared disclosure state for subagent tool timelines across node and turn-tail transitions. */

import { defineStore, type EngineStoreHandle } from '@deepseek-ai/dsh-client-store'

export interface SubagentTimelineState {
  expandedSections: Partial<Record<string, boolean>>
  expandedBatches: Partial<Record<string, boolean>>
  expandedCalls: Partial<Record<string, boolean>>
  expandedOutputs: Partial<Record<string, boolean>>
}

export type SubagentTimelineActions = {
  toggleSection: (draft: SubagentTimelineState, key: string, open: boolean) => void
  toggleBatch: (draft: SubagentTimelineState, key: string, open: boolean) => void
  toggleCall: (draft: SubagentTimelineState, key: string, open: boolean) => void
  toggleOutput: (draft: SubagentTimelineState, key: string, open: boolean) => void
}

export function createSubagentTimelineStore(): EngineStoreHandle<SubagentTimelineState, SubagentTimelineActions> {
  return defineStore({
    init: (): SubagentTimelineState => ({
      expandedSections: {},
      expandedBatches: {},
      expandedCalls: {},
      expandedOutputs: {},
    }),
    actions: {
      toggleSection: (draft, key, open) => { draft.expandedSections[key] = open },
      toggleBatch: (draft, key, open) => { draft.expandedBatches[key] = open },
      toggleCall: (draft, key, open) => { draft.expandedCalls[key] = open },
      toggleOutput: (draft, key, open) => { draft.expandedOutputs[key] = open },
    },
  })
}
