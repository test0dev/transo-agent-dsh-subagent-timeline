/** Read-only composer takeover, full-page header badge, and right-sidebar header shadow. */

import type { ReactNode } from 'react'
import {
  IconAgentPresetOutlineRegular,
  IconShieldOutlineRegular,
  Tag,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { SessionId, SessionListStateLike, SessionSnapshotLike, TranslateFn } from './types.ts'

/** Null composer returning zero height so read-only subagent views hide the bottom input bar. */
export function SubagentReadOnlyComposer(): null {
  return null
}

interface HeaderBadgeProps {
  readonly sessionId: SessionId
  readonly useSession: <T>(sel: (s: SessionSnapshotLike) => T) => T
  readonly useSessions: <T>(sel: (s: SessionListStateLike) => T) => T
  readonly t: TranslateFn
}

/** Full-page session header read-only badge rendered on subagent sessions. */
export function SubagentReadOnlyBadge({ sessionId, useSession, useSessions, t }: HeaderBadgeProps) {
  const boundSubagent = useSession(session => session.subagent !== null)
  const isChild = useSessions(state => state.byId[sessionId]?.origin === 'subagent') || boundSubagent
  if (!isChild) return null
  return (
    <Tag tone="neutral" className="tst-readonly-tag">
      <IconShieldOutlineRegular size={12} />
      <span>{t('readonly.badge')}</span>
    </Tag>
  )
}

interface ConversationViewsProps {
  readonly renderSlot: (name: string, props: Record<string, unknown>) => ReactNode
}

function FixedChatConversationView(props: ConversationViewsProps) {
  return <>{props.renderSlot('conversation.session', { view: 'chat' })}</>
}

interface SidebarConversationProps {
  readonly sessionId: SessionId
  readonly useSession: <T>(sel: (s: SessionSnapshotLike) => T) => T
  readonly useConversation: <T>(sel: (c: { readonly activeTargets: ReadonlySet<string> }) => T) => T
  readonly useSessions: <T>(sel: (s: SessionListStateLike) => T) => T
  readonly renderFactorySlot: (
    name: string,
    props: Record<string, unknown>,
    options?: Record<string, unknown>,
  ) => ReactNode
  readonly t: TranslateFn
}

/** Right-sidebar child conversation panel with compact read-only header bar. */
export function SubagentSidebarPanel({
  sessionId, useSession, useConversation, useSessions, renderFactorySlot, t,
}: SidebarConversationProps) {
  const session = useSession(value => value)
  const conversation = useConversation(value => value)
  const active = conversation.activeTargets.size > 0
    || (!session.blank && !session.awaitingFirstTurn)
    || session.running
  const shellPhase = active ? 'active' : session.promptAttempted ? 'engaging' : 'blank'
  const summary = useSessions(state => state.byId[sessionId])
  const summaryBlank = summary?.blank
  const settling = shellPhase === 'blank' && session.openState === 'loading' && summaryBlank !== true
  const hero = shellPhase === 'blank' && (session.openState === 'open' || summaryBlank === true)
  const phase = settling ? 'settling' : hero ? 'hero' : 'active'
  const title = summary?.projectionValues?.subagent?.label ?? summary?.displayTitle ?? sessionId

  return (
    <div className="tst-sidebar-panel">
      {session.subagent !== null && (
        <div className="tst-sidebar-header" data-sidebar-subagent-readonly="">
          <span className="tst-sidebar-icon" aria-hidden="true">
            <IconAgentPresetOutlineRegular size={14} />
          </span>
          <span className="tst-sidebar-title">{title}</span>
          <Tag tone="neutral" className="tst-readonly-tag">
            <IconShieldOutlineRegular size={12} />
            <span>{t('readonly.badge')}</span>
          </Tag>
        </div>
      )}
      <div className="tst-sidebar-content">
        {renderFactorySlot('conversation.content', { variant: 'embedded', phase, hero }, {
          slots: { views: FixedChatConversationView },
        })}
      </div>
    </div>
  )
}
