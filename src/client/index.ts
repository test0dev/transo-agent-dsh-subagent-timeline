/**
 * Client Cordis plugin registering:
 * 1. Collapsible inline subagent tool timeline in parent turns (Chat Flow -> TurnTail handoff).
 * 2. Default read-only subagent views (composer collapse at priority -20, full-page badge,
 *    right-sidebar read-only header shadow at priority -1, and `uiConversation.subagentReadOnly`).
 */

import type { ComponentType } from 'react'
import {
  subagentDelegationDefinition,
  subagentWaitAnchorDefinition,
} from './delegation-definition.ts'
import { de, en, es, fr, ja, NS, pt, ru, zh } from './locales.ts'
import {
  SubagentReadOnlyBadge,
  SubagentReadOnlyComposer,
  SubagentSidebarPanel,
} from './SubagentReadOnlyViews.tsx'
import {
  SubagentChildTimelineBody,
  SubagentDelegationNodeView,
  SubagentTimelinePanel,
  SubagentTurnTailView,
  SubagentWaitAnchorNodeView,
  subagentChatAddress,
} from './SubagentToolTimeline.tsx'
import timelineCss from './styles.css?inline'
import { createSubagentTimelineStore } from './timeline-store.ts'
import type { ClientContextLike, SessionId, SessionSnapshotLike, SubagentAddress } from './types.ts'

const PACKAGE_ID = '@transo/transo-subagent-timeline'
const STYLE_TAG_ID = 'transo-subagent-timeline-styles'

export const name = 'transo-subagent-timeline-client'
export const inject = ['sessions', 'uiWorkspace', 'slots', 'locale', 'sidebarRight']

function injectPluginStyles(): () => void {
  if (typeof document === 'undefined') return () => undefined
  const existing = document.getElementById(STYLE_TAG_ID)
  if (existing) existing.remove()
  const style = document.createElement('style')
  style.id = STYLE_TAG_ID
  style.dataset.plugin = PACKAGE_ID
  style.textContent = timelineCss
  document.head.appendChild(style)
  return () => {
    style.remove()
  }
}

interface ComposerChainOwnerLike {
  readonly session?: SessionSnapshotLike
  readonly pendingInteraction?: unknown
}

function selectReadOnlySubagent(owner: ComposerChainOwnerLike): { readonly reason: 'read-only' } | null {
  if (owner.pendingInteraction !== undefined) return null
  const subagent = owner.session?.subagent
  if (subagent === undefined || subagent === null) return null
  return { reason: 'read-only' }
}

/**
 * Mount the inline subagent tool timeline and read-only child views in DSH Web / Desktop.
 * @param ctx - Browser Cordis context.
 */
export function apply(ctx: ClientContextLike): void {
  ctx.effect(() => injectPluginStyles(), 'transo-subagent-timeline: styles')
  ctx.effect(
    () => ctx.locale.register(NS, { zh, en, ja, es, fr, de, ru, pt }),
    'transo-subagent-timeline: dictionaries',
  )

  const openChild = (address: SubagentAddress): void => {
    ctx.uiWorkspace.openSession(address)
  }
  const openChildAside = (address: SubagentAddress): void => {
    ctx.sidebarRight.openResource(subagentChatAddress(address), {
      kind: 'subagentchat',
      preferNewPane: true,
    })
  }
  const timelineStore = createSubagentTimelineStore()
  const timelineActions = () => ({
    openChild,
    openChildAside,
    loadOlderChild(childSessionId: SessionId) {
      void ctx.sessions.binding(childSessionId)?.session.loadOlder()
    },
    reloadChild(address: SubagentAddress) {
      void ctx.sessions.using(address, { source: 'sidebarChat' }, () => {}).catch(() => {})
    },
  })

  // 1. Full-page read-only badge beside subagent lineage header.
  ctx.slots.inject(
    'conversation.session.header.actions',
    () => ctx.slots.register({
      name: 'conversation.session.header.actions',
      id: 'transo-subagent-readonly-badge',
      order: 10,
      locale: NS,
    }, SubagentReadOnlyBadge as ComponentType<never>),
  )

  // 2. Shadow right-sidebar child panel (`priority: -1` beats ui-subagent's `priority: 0`).
  ctx.slots.inject(
    'sidebar.chat.conversation',
    () => ctx.slots.register({
      name: 'sidebar.chat.conversation',
      priority: -1,
      locale: NS,
    }, SubagentSidebarPanel as ComponentType<never>),
  )

  // 3. Collapse bottom composer on all read-only subagent views (`priority: -20` beats
  //    upstream ui-subagent's `-10`), yielding to pending approvals/questions/CUA.
  ctx.slots.inject(
    'conversation.composer',
    () => ctx.slots.register({
      name: 'conversation.composer',
      priority: -20,
      locale: NS,
      select: selectReadOnlySubagent,
    }, SubagentReadOnlyComposer as ComponentType<never>),
  )

  // 4. Inline tool timeline + strict ui-conversation read-only enforcement.
  ctx.inject(['uiConversation'], (scope) => {
    if (scope.uiConversation.subagentReadOnly !== undefined) {
      scope.effect(
        () => scope.uiConversation.subagentReadOnly!.enforce(),
        'transo-subagent-timeline: enforce read-only subagents',
      )
    }
    scope.effect(
      () => scope.uiConversation.events.register(subagentDelegationDefinition),
      'transo-subagent-timeline: delegation conversation definition',
    )
    scope.effect(
      () => scope.uiConversation.events.register(subagentWaitAnchorDefinition),
      'transo-subagent-timeline: wait-anchor conversation definition',
    )
    scope.effect(
      () => scope.slots.registerFactory({
        name: 'subagent.timeline',
        scope: 'session',
        locale: NS,
        inject: timelineActions,
        children: {
          'subagent.timeline.child': { kind: 'single', scope: 'session' },
        },
      }, SubagentTimelinePanel as ComponentType<never>),
      'transo-subagent-timeline: timeline factory',
    )
    scope.slots.inject(
      'subagent.timeline.child',
      () => scope.slots.register({
        name: 'subagent.timeline.child',
        locale: NS,
        store: timelineStore,
        inject: timelineActions,
      }, SubagentChildTimelineBody as ComponentType<never>),
    )
    scope.slots.inject(
      'conversation.chat.node',
      () => scope.slots.register({
        name: 'conversation.chat.node',
        key: 'subagent-delegation',
      }, SubagentDelegationNodeView as ComponentType<never>),
    )
    scope.slots.inject(
      'conversation.chat.node',
      () => scope.slots.register({
        name: 'conversation.chat.node',
        key: 'subagent-wait-anchor',
      }, SubagentWaitAnchorNodeView as ComponentType<never>),
    )
    scope.slots.inject(
      'conversation.chat.turnTail',
      () => scope.slots.register({
        name: 'conversation.chat.turnTail',
        id: 'subagent-delegation',
        inject: (sessionId: SessionId) => {
          const binding = scope.sessions.binding(sessionId)
          if (binding === undefined) throw new Error(`transo-subagent-timeline: unknown session "${sessionId}"`)
          const chat = scope.uiConversation.binding(binding).target('chat')
          return {
            keyedHooks: {
              delegations: (turn: string) => {
                const snapshot = chat.getSnapshot()
                if (snapshot === undefined) throw new Error('transo-subagent-timeline: Chat target is unavailable')
                return snapshot.nodes.turnDataSource(Number(turn), 'subagent-delegation')
              },
            },
          }
        },
      }, SubagentTurnTailView as ComponentType<never>),
    )
  })
}
