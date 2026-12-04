declare module '*.css?inline' {
  const cssText: string
  export default cssText
}

declare module '@deepseek-ai/dsh-client-store' {
  export interface ObservableSnapshot<T> {
    getSnapshot(): T
    subscribe(listener: () => void): () => void
  }

  export interface EngineStoreHandle<TState, TActions> {
    create(): {
      getSnapshot(): TState
      subscribe(listener: () => void): () => void
      actions: {
        [K in keyof TActions]: TActions[K] extends (draft: TState, ...args: infer Args) => unknown
          ? (...args: Args) => void
          : never
      }
    }
  }

  export function defineStore<
    TState,
    TActions extends Record<string, (draft: TState, ...args: never[]) => void>,
  >(spec: {
    init: () => TState
    actions: TActions
  }): EngineStoreHandle<TState, TActions>
}

declare module '@deepseek-ai/dsh-client-ui-primitives' {
  import type { ComponentType, ReactNode } from 'react'

  export type StateDotState = 'idle' | 'ongoing' | 'done' | 'warning' | 'error'

  export interface IconProps {
    readonly size?: number
    readonly className?: string
    readonly 'aria-hidden'?: boolean | 'true' | 'false'
  }

  export const IconAgentPresetOutlineRegular: ComponentType<IconProps>
  export const IconChevronRightOutlineRegular: ComponentType<IconProps>
  export const IconCompareSplitOutlineRegular: ComponentType<IconProps>
  export const IconRefreshOutlineRegular: ComponentType<IconProps>
  export const IconShieldOutlineRegular: ComponentType<IconProps>
  export const IconSparkleRegular: ComponentType<IconProps>
  export const StateDot: ComponentType<{ readonly state: StateDotState }>
  export const Tag: ComponentType<{
    readonly tone?: 'neutral' | 'info' | 'warning' | 'error' | 'success'
    readonly className?: string
    readonly children?: ReactNode
  }>
  export const Tooltip: ComponentType<{
    readonly label: string
    readonly portal?: boolean
    readonly children?: ReactNode
  }>
}
