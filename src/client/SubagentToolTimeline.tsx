/** Accumulated collapsible subagent tool-call timeline rendered inside the delegating parent turn. */

import { useMemo, type ComponentType, type ReactNode } from 'react'
import {
  IconAgentPresetOutlineRegular,
  IconChevronRightOutlineRegular,
  IconCompareSplitOutlineRegular,
  IconRefreshOutlineRegular,
  IconSparkleRegular,
  StateDot,
  Tooltip,
  type StateDotState,
} from '@deepseek-ai/dsh-client-ui-primitives'
import {
  collectTurnDelegations,
  locationTurnNumber,
  turnHasWaitAnchor,
} from './delegation-definition.ts'
import {
  buildSubagentTimelineModel,
  formatClock,
  type SubagentToolCallItem,
  type SubagentToolCallStatus,
  type SubagentToolCategory,
} from './timeline-model.ts'
import type { SubagentTimelineState } from './timeline-store.ts'
import { evaluateTurnContinuity } from './turn-continuity.ts'
import type {
  ChatSnapshotLike,
  ConversationLocationLike,
  ProjectionMapValues,
  SessionId,
  SessionListStateLike,
  SessionSnapshotLike,
  SessionStatusSnapshotLike,
  SubagentAddress,
  SubagentCatalogEntry,
  SubagentChatResourceValue,
  SubagentDelegationData,
  SubagentWaitAnchorData,
  TranslateFn,
} from './types.ts'

const SUBAGENT_CHAT_ADDRESS = 'dsh-resource://subagentchat/session/'

/** Canonical Sidebar chat resource address shared with `@deepseek-ai/dsh-client-ui-subagent`. */
export function subagentChatAddress(address: SubagentAddress): string {
  const query = new URLSearchParams({
    parent: address.parentSessionId,
    mode: address.mode,
  })
  return `${SUBAGENT_CHAT_ADDRESS}${encodeURIComponent(address.childSessionId)}?${query}`
}

const CATEGORY_KEY: Record<SubagentToolCategory, string> = {
  webSearch: 'timeline.cat.webSearch',
  webFetch: 'timeline.cat.webFetch',
  command: 'timeline.cat.command',
  read: 'timeline.cat.read',
  readImage: 'timeline.cat.readImage',
  glob: 'timeline.cat.glob',
  write: 'timeline.cat.write',
  code: 'timeline.cat.code',
  other: 'timeline.cat.other',
}

const CALL_STATUS_KEY: Record<SubagentToolCallStatus, string> = {
  preparing: 'timeline.call.preparing',
  running: 'timeline.call.running',
  ok: 'timeline.call.ok',
  error: 'timeline.call.error',
  interrupted: 'timeline.call.interrupted',
}

function callDotState(status: SubagentToolCallStatus): StateDotState {
  if (status === 'preparing' || status === 'running') return 'ongoing'
  if (status === 'error' || status === 'interrupted') return 'error'
  return 'done'
}

function formatCategorySummary(
  counts: readonly { readonly category: SubagentToolCategory; readonly count: number }[],
  t: TranslateFn,
): string {
  return counts
    .map(entry => t(CATEGORY_KEY[entry.category], { count: entry.count }))
    .join(t('timeline.cat.sep'))
}

function renderCallRow(
  call: SubagentToolCallItem,
  scopeKey: string,
  expandedCalls: Partial<Record<string, boolean>>,
  expandedOutputs: Partial<Record<string, boolean>>,
  toggleCall: (key: string, open: boolean) => void,
  toggleOutput: (key: string, open: boolean) => void,
  t: TranslateFn,
) {
  const callKey = `${scopeKey}:call:${call.callId}`
  const isOpen = expandedCalls[callKey] === true
  const statusLabel = t(CALL_STATUS_KEY[call.status])
  const failed = call.status === 'error' || call.status === 'interrupted'
  const active = call.status === 'running' || call.status === 'preparing'
  const preview = active
    ? statusLabel
    : call.shortResult !== ''
      ? failed ? `${statusLabel} · ${call.shortResult}` : call.shortResult
      : statusLabel
  const endClock = call.endedAt === undefined ? '' : formatClock(call.endedAt)
  const resultHeading = active || endClock === ''
    ? t('timeline.call.resultLabel')
    : t('timeline.call.resultWithMeta', { status: statusLabel, time: endClock })
  const outputExpanded = expandedOutputs[callKey] === true
  const visibleOutput = outputExpanded ? call.outputText : call.outputPreview

  return (
    <div key={call.callId} className="tst-call-item" data-subagent-call={call.callId} data-call-status={call.status}>
      <button
        type="button"
        className="tst-call-row"
        aria-expanded={isOpen}
        onClick={() => { toggleCall(callKey, !isOpen) }}
      >
        <span className="tst-call-dot" aria-hidden="true">
          <StateDot state={callDotState(call.status)} />
        </span>
        {call.toolName !== '' && <code className="tst-call-name">{call.toolName}</code>}
        {call.target !== '' && <span className="tst-call-target">{call.target}</span>}
        <span className={failed ? 'tst-call-preview tst-call-preview-error' : 'tst-call-preview'}>{preview}</span>
        <span className={isOpen ? 'tst-chevron tst-chevron-open' : 'tst-chevron'} aria-hidden="true">
          <IconChevronRightOutlineRegular size={12} />
        </span>
      </button>
      {isOpen && (
        <div className="tst-io-panel">
          <span className="tst-io-label">{t('timeline.call.argsLabel')}</span>
          <pre className="tst-io-code">
            {call.argsMissing
              ? t('timeline.call.argsMissing')
              : call.inputText !== ''
                ? call.inputText
                : t('timeline.call.argsEmpty')}
          </pre>
          <span className="tst-io-label">{resultHeading}</span>
          <pre className="tst-io-code">
            {active
              ? t('timeline.call.waitingResult')
              : visibleOutput !== ''
                ? visibleOutput
                : t('timeline.call.emptyResult')}
          </pre>
          {!active && call.outputTruncated && (
            <button
              type="button"
              className="tst-text-button"
              onClick={() => { toggleOutput(callKey, !outputExpanded) }}
            >
              {t(outputExpanded ? 'timeline.call.collapseOutput' : 'timeline.call.expandOutput')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export interface SubagentChildTimelineBodyProps {
  readonly parentSessionId: SessionId
  readonly address: SubagentAddress
  readonly label: string
  readonly anchorSeq: number
  readonly interactionKind: 'spawn' | 'followup'
  readonly isMultiTurn: boolean
  readonly isLatest: boolean
  readonly sliceStartTime?: number
  readonly sliceEndTime?: number
  readonly useSession: <T>(sel: (s: SessionSnapshotLike) => T) => T
  readonly useChat: <T>(sel: (c: ChatSnapshotLike) => T) => T
  readonly useProjection: <K extends keyof ProjectionMapValues>(key: K) => ProjectionMapValues[K]
  readonly useSessionStatus: <T>(sel: (s: SessionStatusSnapshotLike) => T) => T
  readonly useStore: <T>(sel: (s: SubagentTimelineState) => T) => T
  readonly actions: {
    readonly toggleSection: (key: string, open: boolean) => void
    readonly toggleBatch: (key: string, open: boolean) => void
    readonly toggleCall: (key: string, open: boolean) => void
    readonly toggleOutput: (key: string, open: boolean) => void
  }
  readonly openChild: (address: SubagentAddress) => void
  readonly openChildAside: (address: SubagentAddress) => void
  readonly loadOlderChild: (childSessionId: SessionId) => void
  readonly reloadChild: (address: SubagentAddress) => void
  readonly t: TranslateFn
}

export function SubagentChildTimelineBody({
  parentSessionId, address, label, anchorSeq, interactionKind, isMultiTurn, isLatest, sliceStartTime, sliceEndTime,
  useSession, useChat, useProjection, useSessionStatus,
  useStore, actions, openChild, openChildAside, loadOlderChild, reloadChild, t,
}: SubagentChildTimelineBodyProps) {
  const childId = address.childSessionId
  const session = useSession(snapshot => snapshot)
  const chat = useChat(snapshot => snapshot)
  const toolCounts = useProjection('subagentToolCounts')
  const timing = useProjection('subagentTiming')
  const statusSnapshot = useSessionStatus(snapshot => snapshot.get(childId))
  const expandedSections = useStore(state => state.expandedSections)
  const expandedBatches = useStore(state => state.expandedBatches)
  const expandedCalls = useStore(state => state.expandedCalls)
  const expandedOutputs = useStore(state => state.expandedOutputs)

  const sliceWindow = useMemo(
    () => (isMultiTurn ? { startTime: sliceStartTime, endTime: sliceEndTime } : undefined),
    [isMultiTurn, sliceStartTime, sliceEndTime],
  )
  const model = useMemo(
    () => buildSubagentTimelineModel(chat, toolCounts?.ownStartSeq, sliceWindow),
    [chat, toolCounts?.ownStartSeq, sliceWindow],
  )

  const pendingInteraction = isLatest ? statusSnapshot?.pendingInteraction : undefined
  const running = isLatest && (statusSnapshot?.running ?? session.running)
  const loadFailed = session.openState === 'error'
  const totalCount = toolCounts === undefined
    ? model.loadedCommitted
    : Math.max(toolCounts.total, model.loadedCommitted)
  const countLabel = isMultiTurn
    ? t('timeline.count.slice', { count: model.loadedCommitted })
    : toolCounts === undefined
      ? t('timeline.count.loaded', { count: totalCount })
      : t('timeline.count.total', { count: totalCount })
  const countBreakdown = t('timeline.count.breakdown', {
    succeeded: model.succeeded,
    running: model.running,
    failed: model.failed,
  })

  const statusState: StateDotState = !isLatest
    ? loadFailed ? 'error' : 'done'
    : pendingInteraction !== undefined
      ? 'warning'
      : running
        ? 'ongoing'
        : loadFailed
          ? 'error'
          : timing?.lastTurnCompleted === true
            ? 'done'
            : 'idle'

  const statusText = !isLatest
    ? loadFailed ? t('timeline.status.error') : t('timeline.status.returned')
    : pendingInteraction !== undefined
      ? t('timeline.status.pending')
      : running
        ? t('timeline.status.running')
        : loadFailed
          ? t('timeline.status.error')
          : timing?.lastTurnCompleted === true
            ? t('timeline.status.completed')
            : t('timeline.status.ended')

  const scopeKey = `${parentSessionId}:${childId}:${String(anchorSeq)}`
  const newestBatchKey = model.batches.at(-1)?.key
  const hasFeedContent = loadFailed || (isLatest && session.hasMore) || model.batches.length > 0 || running
  const defaultSectionOpen = running || pendingInteraction !== undefined || loadFailed
  const sectionOpen = hasFeedContent && (expandedSections[scopeKey] ?? defaultSectionOpen)
  const subagentActive = running || pendingInteraction !== undefined

  const statusClass = [
    'tst-status',
    pendingInteraction !== undefined ? 'tst-status-pending' : '',
    loadFailed && !running && pendingInteraction === undefined ? 'tst-status-error' : '',
  ].filter(Boolean).join(' ')

  const headerMeta = (
    <>
      <span className="tst-agent-mark" aria-hidden="true">
        <IconAgentPresetOutlineRegular size={13} />
      </span>
      <span className="tst-agent-title">{label}</span>
      {interactionKind === 'followup' && (
        <span className="tst-followup-badge">{t('timeline.followupBadge')}</span>
      )}
      <span className={statusClass}>
        <StateDot state={statusState} />
        <span>{statusText}</span>
      </span>
      <span className="tst-counts" title={countBreakdown}>
        {countLabel}
      </span>
    </>
  )

  return (
    <section
      className="tst-section"
      aria-label={t('timeline.region', { label })}
      data-subagent-timeline={childId}
      data-subagent-interaction={interactionKind}
      data-subagent-latest={isLatest ? 'true' : 'false'}
      data-subagent-active={subagentActive ? 'true' : 'false'}
    >
      <div className="tst-header">
        {hasFeedContent ? (
          <button
            type="button"
            className="tst-header-toggle"
            aria-expanded={sectionOpen}
            data-subagent-section-toggle=""
            onClick={() => { actions.toggleSection(scopeKey, !sectionOpen) }}
          >
            <span className={sectionOpen ? 'tst-chevron tst-chevron-open' : 'tst-chevron'} aria-hidden="true">
              <IconChevronRightOutlineRegular size={12} />
            </span>
            {headerMeta}
          </button>
        ) : (
          <div className="tst-header-info">
            {headerMeta}
          </div>
        )}
        <span className="tst-actions">
          {pendingInteraction !== undefined && (
            <button
              type="button"
              className="tst-inline-action"
              onClick={() => { openChildAside(address) }}
            >
              <span>{t('timeline.handlePending')}</span>
              <IconChevronRightOutlineRegular size={12} />
            </button>
          )}
          <button
            type="button"
            className="tst-inline-action"
            onClick={() => { openChild(address) }}
          >
            <span>{t('timeline.openChild')}</span>
            <IconChevronRightOutlineRegular size={12} />
          </button>
          <Tooltip label={t('timeline.openAside')} portal>
            <button
              type="button"
              className="tst-icon-action"
              aria-label={t('timeline.openAside.aria', { label })}
              onClick={() => { openChildAside(address) }}
            >
              <IconCompareSplitOutlineRegular size={14} />
            </button>
          </Tooltip>
        </span>
      </div>

      {sectionOpen && (
        <div className="tst-feed">
          {loadFailed && (
            <div className="tst-error-row" role="alert">
              <span>{t('timeline.status.error')}</span>
              <button
                type="button"
                className="tst-text-button"
                onClick={() => { reloadChild(address) }}
              >
                <IconRefreshOutlineRegular size={12} />
                <span>{t('timeline.reload')}</span>
              </button>
            </div>
          )}

          {isLatest && session.hasMore && (
            <button
              type="button"
              className="tst-text-button"
              disabled={session.loadingOlder}
              onClick={() => { loadOlderChild(childId) }}
            >
              {t(session.loadingOlder ? 'timeline.loadingOlder' : 'timeline.loadOlder')}
            </button>
          )}

          {!loadFailed && running && model.batches.length === 0 && (
            <p className="tst-notice">{t('timeline.empty')}</p>
          )}

          {model.batches.map((batch) => {
            const batchStoreKey = `${scopeKey}:${batch.key}`
            const explicit = expandedBatches[batchStoreKey]
            const isOpen = explicit ?? (batch.key === newestBatchKey)
            const clock = formatClock(batch.startedAt)
            const summaryText = formatCategorySummary(batch.categoryCounts, t)
            const headingText = batch.heading
              ?? (batch.calls[0]?.target || t('timeline.batch.fallbackTitle'))
            const outcomeText = batch.activeCount > 1
              ? t('timeline.batch.activeMany', { count: batch.activeCount })
              : batch.activeCount === 1
                ? t('timeline.batch.activeOne', { detail: batch.activeDetail || t('timeline.batch.fallbackTitle') })
                : batch.settledPreview

            return (
              <div key={batch.key} className="tst-batch" data-subagent-batch={batch.key}>
                <button
                  type="button"
                  className="tst-batch-heading"
                  aria-expanded={isOpen}
                  onClick={() => { actions.toggleBatch(batchStoreKey, !isOpen) }}
                >
                  <span className="tst-batch-icon" aria-hidden="true">
                    <IconSparkleRegular size={13} />
                  </span>
                  <span className="tst-batch-title">{headingText}</span>
                  {clock !== '' && <span className="tst-clock">{clock}</span>}
                </button>

                {summaryText !== '' && (
                  <button
                    type="button"
                    className="tst-batch-summary"
                    aria-expanded={isOpen}
                    onClick={() => { actions.toggleBatch(batchStoreKey, !isOpen) }}
                  >
                    <span>{summaryText}</span>
                    {batch.failedCount > 0 && (
                      <span className="tst-failed-note">
                        {t('timeline.batch.failedCount', { count: batch.failedCount })}
                      </span>
                    )}
                    <span className={isOpen ? 'tst-chevron tst-chevron-open' : 'tst-chevron'} aria-hidden="true">
                      <IconChevronRightOutlineRegular size={12} />
                    </span>
                  </button>
                )}

                {!isOpen && outcomeText !== '' && (
                  <p className="tst-outcome">{outcomeText}</p>
                )}

                {isOpen && (
                  <div className="tst-call-list">
                    {batch.calls.map(call => renderCallRow(
                      call,
                      scopeKey,
                      expandedCalls,
                      expandedOutputs,
                      actions.toggleCall,
                      actions.toggleOutput,
                      t,
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}

export interface SubagentTimelinePanelProps {
  readonly sessionId: SessionId
  readonly delegations: readonly SubagentDelegationData[]
  readonly suppressTail?: boolean
  readonly continuedBySubagent?: boolean
  readonly hideNextTurnProcess?: boolean
  readonly openChild: (address: SubagentAddress) => void
  readonly openChildAside: (address: SubagentAddress) => void
  readonly useChat: <T>(sel: (c: ChatSnapshotLike) => T) => T
  readonly useSessions: <T>(sel: (s: SessionListStateLike) => T) => T
  readonly useSessionStatus: <T>(sel: (s: SessionStatusSnapshotLike) => T) => T
  readonly useResource: (address: string) => { readonly value: SubagentChatResourceValue | undefined }
  readonly SessionProvider: ComponentType<{ readonly session: unknown; readonly children?: ReactNode }>
  readonly renderSlot: (name: string, props: Record<string, unknown>) => ReactNode
  readonly t: TranslateFn
}

interface ChildAnchorInfo {
  readonly seq: number
  readonly time: number
  readonly kind: 'spawn' | 'followup'
  readonly turnKey: string
}

function nodeTurnKey(node: { readonly anchorSeq: number; readonly location: { readonly kind: string; readonly turn?: { readonly turn: number } } }): string {
  if ((node.location.kind === 'step' || node.location.kind === 'turn') && node.location.turn !== undefined) {
    return `t:${String(node.location.turn.turn)}`
  }
  return `s:${String(node.anchorSeq)}`
}

function SubagentTimelineLocalItem({
  parentSessionId, address, displayLabel, anchorSeq, interactionKind, isMultiTurn, isLatest,
  loadingActive, sliceStartTime, sliceEndTime,
  useResource, SessionProvider, renderSlot, t,
}: {
  readonly parentSessionId: SessionId
  readonly address: SubagentAddress
  readonly displayLabel: string
  readonly anchorSeq: number
  readonly interactionKind: 'spawn' | 'followup'
  readonly isMultiTurn: boolean
  readonly isLatest: boolean
  readonly loadingActive: boolean
  readonly sliceStartTime?: number
  readonly sliceEndTime?: number
  readonly useResource: SubagentTimelinePanelProps['useResource']
  readonly SessionProvider: SubagentTimelinePanelProps['SessionProvider']
  readonly renderSlot: SubagentTimelinePanelProps['renderSlot']
  readonly t: TranslateFn
}) {
  const resource = useResource(subagentChatAddress(address))
  if (resource.value === undefined) {
    return (
      <section
        className="tst-section"
        aria-label={t('timeline.region', { label: displayLabel })}
        data-subagent-active={loadingActive ? 'true' : 'false'}
      >
        <div className="tst-header">
          <div className="tst-header-info">
            <span className="tst-agent-mark" aria-hidden="true">
              <IconAgentPresetOutlineRegular size={13} />
            </span>
            <span className="tst-agent-title">{displayLabel}</span>
            <span className="tst-status">
              <StateDot state="ongoing" />
              <span>{t('loading.label')}</span>
            </span>
          </div>
        </div>
      </section>
    )
  }
  return (
    <SessionProvider session={resource.value.reference}>
      {renderSlot('subagent.timeline.child', {
        parentSessionId,
        address,
        label: displayLabel,
        anchorSeq,
        interactionKind,
        isMultiTurn,
        isLatest,
        ...sliceStartTime === undefined ? {} : { sliceStartTime },
        ...sliceEndTime === undefined ? {} : { sliceEndTime },
      })}
    </SessionProvider>
  )
}

function SubagentTimelineItem({
  parentSessionId, entry, displayLabel, requiresOpening, anchorSeq, interactionKind,
  isMultiTurn, isLatest, loadingActive, sliceStartTime, sliceEndTime, openChild, openChildAside,
  useResource, SessionProvider, renderSlot, t,
}: {
  readonly parentSessionId: SessionId
  readonly entry: SubagentCatalogEntry
  readonly displayLabel: string
  readonly requiresOpening: boolean
  readonly anchorSeq: number
  readonly interactionKind: 'spawn' | 'followup'
  readonly isMultiTurn: boolean
  readonly isLatest: boolean
  readonly loadingActive: boolean
  readonly sliceStartTime?: number
  readonly sliceEndTime?: number
  readonly openChild: (address: SubagentAddress) => void
  readonly openChildAside: (address: SubagentAddress) => void
  readonly useResource: SubagentTimelinePanelProps['useResource']
  readonly SessionProvider: SubagentTimelinePanelProps['SessionProvider']
  readonly renderSlot: SubagentTimelinePanelProps['renderSlot']
  readonly t: TranslateFn
}) {
  if (entry.mode === 'external') {
    return (
      <section
        className="tst-section"
        aria-label={t('timeline.region', { label: displayLabel })}
        data-subagent-timeline={entry.id}
        data-subagent-external=""
        data-subagent-latest={isLatest ? 'true' : 'false'}
      >
        <div className="tst-header">
          <div className="tst-header-info">
            <span className="tst-agent-mark" aria-hidden="true">
              <IconAgentPresetOutlineRegular size={13} />
            </span>
            <span className="tst-agent-title">{displayLabel}</span>
          </div>
        </div>
        <div className="tst-external-body">
          <p className="tst-notice">{t('timeline.external')}</p>
        </div>
      </section>
    )
  }
  const address: SubagentAddress = {
    parentSessionId,
    childSessionId: entry.id,
    mode: entry.mode,
  }
  if (requiresOpening) {
    return (
      <section
        className="tst-section"
        aria-label={t('timeline.region', { label: displayLabel })}
        data-subagent-timeline={entry.id}
        data-subagent-migration-required=""
        data-subagent-latest={isLatest ? 'true' : 'false'}
      >
        <div className="tst-header">
          <div className="tst-header-info">
            <span className="tst-agent-mark" aria-hidden="true">
              <IconAgentPresetOutlineRegular size={13} />
            </span>
            <span className="tst-agent-title">{displayLabel}</span>
            <span className="tst-status">{t('catalog.migrationRequired')}</span>
          </div>
          <div className="tst-actions">
            <button
              type="button"
              className="tst-inline-action"
              onClick={() => { openChild(address) }}
            >
              <span>{t('timeline.openChild')}</span>
              <IconChevronRightOutlineRegular size={12} aria-hidden="true" />
            </button>
            <Tooltip label={t('timeline.openAside')} portal>
              <button
                type="button"
                className="tst-icon-action"
                aria-label={t('timeline.openAside.aria', { label: displayLabel })}
                onClick={() => { openChildAside(address) }}
              >
                <IconCompareSplitOutlineRegular size={14} aria-hidden="true" />
              </button>
            </Tooltip>
          </div>
        </div>
      </section>
    )
  }
  return (
    <SubagentTimelineLocalItem
      parentSessionId={parentSessionId}
      address={address}
      displayLabel={displayLabel}
      anchorSeq={anchorSeq}
      interactionKind={interactionKind}
      isMultiTurn={isMultiTurn}
      isLatest={isLatest}
      loadingActive={loadingActive}
      sliceStartTime={sliceStartTime}
      sliceEndTime={sliceEndTime}
      useResource={useResource}
      SessionProvider={SessionProvider}
      renderSlot={renderSlot}
      t={t}
    />
  )
}

export function SubagentTimelinePanel({
  sessionId, delegations, suppressTail, continuedBySubagent, hideNextTurnProcess,
  openChild, openChildAside, useChat, useSessions, useSessionStatus, useResource, SessionProvider, renderSlot, t,
}: SubagentTimelinePanelProps) {
  const parentChat = useChat(snapshot => snapshot)
  const catalogSnapshot = useSessions(state => state.projectionsBySession[sessionId])
  const summaries = useSessions(state => state.byId)
  const statuses = useSessionStatus(snapshot => snapshot)

  const resolved = useMemo(() => {
    const catalogEntries = catalogSnapshot?.values.subagentCatalog
    const catalogById = catalogEntries === undefined
      ? undefined
      : new Map(catalogEntries.map(entry => [entry.id, entry]))

    // Collect all per-turn delegation anchors across this parent session so multi-turn
    // conversations slice each child's tool batches cleanly by communication turn.
    const anchorsByChild = new Map<SessionId, ChildAnchorInfo[]>()
    for (const node of parentChat.nodes.values()) {
      if (node.kind !== 'subagent-delegation' || !('data' in node)) continue
      const data = node.data as SubagentDelegationData
      if (data.kind === 'followup' && catalogById?.get(data.childId) === undefined) continue
      if (data.kind === 'spawn' && catalogSnapshot?.state === 'ready' && catalogById !== undefined && catalogById.get(data.childId) === undefined) {
        continue
      }
      const turnKey = nodeTurnKey(node)
      const list = anchorsByChild.get(data.childId) ?? []
      const sameTurnIdx = list.findIndex(item => item.turnKey === turnKey)
      if (sameTurnIdx === -1) {
        list.push({ seq: data.seq, time: data.time, kind: data.kind, turnKey })
      } else {
        const prev = list[sameTurnIdx]!
        if ((prev.kind === 'followup' && data.kind === 'spawn') || (prev.kind === data.kind && data.seq < prev.seq)) {
          list[sameTurnIdx] = { seq: data.seq, time: data.time, kind: data.kind, turnKey }
        }
      }
      anchorsByChild.set(data.childId, list)
    }
    for (const list of anchorsByChild.values()) {
      list.sort((left, right) => left.seq - right.seq)
    }

    // Deduplicate delegations within this turn (preferring `spawn` over a same-turn `followup`).
    const byChild = new Map<SessionId, SubagentDelegationData>()
    const order: SessionId[] = []
    for (const delegation of delegations) {
      const existing = byChild.get(delegation.childId)
      if (existing === undefined) {
        byChild.set(delegation.childId, delegation)
        order.push(delegation.childId)
      } else if ((existing.kind === 'followup' && delegation.kind === 'spawn')
        || (existing.kind === delegation.kind && delegation.seq < existing.seq)) {
        byChild.set(delegation.childId, delegation)
      }
    }

    const items: {
      readonly entry: SubagentCatalogEntry
      readonly label: string
      readonly requiresOpening: boolean
      readonly anchorSeq: number
      readonly interactionKind: 'spawn' | 'followup'
      readonly isMultiTurn: boolean
      readonly isLatest: boolean
      readonly sliceStartTime?: number
      readonly sliceEndTime?: number
    }[] = []

    for (const childId of order) {
      const delegation = byChild.get(childId)!
      const projected = catalogById?.get(childId)
      if (delegation.kind === 'followup') {
        // Only render follow-up cards for confirmed direct children of this parent.
        if (projected === undefined) continue
      } else if (catalogSnapshot?.state === 'ready' && catalogById !== undefined && projected === undefined) {
        continue
      }
      const mode = delegation.mode ?? 'unknown'
      const entry: SubagentCatalogEntry = projected ?? (
        mode === 'continuable'
          ? { id: childId, createdAt: delegation.time, mode: 'continuable', label: delegation.label ?? childId }
          : {
            id: childId,
            createdAt: delegation.time,
            mode,
            ...delegation.label === undefined ? {} : { label: delegation.label },
          }
      )
      const summary = summaries[entry.id]
      const label = entry.label ?? summary?.projectionValues?.subagent?.label ?? summary?.displayTitle ?? entry.id

      const anchors = anchorsByChild.get(childId) ?? [{ seq: delegation.seq, time: delegation.time, kind: delegation.kind, turnKey: '' }]
      let idx = anchors.findIndex(item => item.seq === delegation.seq)
      if (idx === -1) idx = anchors.length - 1
      const isMultiTurn = anchors.length > 1
      const isLatest = idx === anchors.length - 1
      const sliceStartTime = idx > 0 ? anchors[idx]!.time : undefined
      const sliceEndTime = idx + 1 < anchors.length ? anchors[idx + 1]!.time : undefined

      items.push({
        entry,
        label,
        requiresOpening: summary?.formatStatus === 'migration-required',
        anchorSeq: anchors[idx]!.seq,
        interactionKind: delegation.kind,
        isMultiTurn,
        isLatest,
        ...sliceStartTime === undefined ? {} : { sliceStartTime },
        ...sliceEndTime === undefined ? {} : { sliceEndTime },
      })
    }
    return items
  }, [catalogSnapshot, delegations, parentChat, summaries])

  if (resolved.length === 0) {
    if (suppressTail !== true && continuedBySubagent !== true && hideNextTurnProcess !== true) return null
    return (
      <span
        hidden
        data-subagent-suppress-tail={suppressTail === true ? 'true' : undefined}
        data-subagent-continued={continuedBySubagent === true ? 'true' : undefined}
        data-subagent-hide-next-process={hideNextTurnProcess === true ? 'true' : undefined}
      />
    )
  }
  return (
    <div
      className="tst-stack"
      data-subagent-timelines=""
      data-subagent-suppress-tail={suppressTail === true ? 'true' : undefined}
      data-subagent-continued={continuedBySubagent === true ? 'true' : undefined}
      data-subagent-hide-next-process={hideNextTurnProcess === true ? 'true' : undefined}
    >
      {resolved.map(({ entry, label, requiresOpening, anchorSeq, interactionKind, isMultiTurn, isLatest, sliceStartTime, sliceEndTime }) => {
        const st = statuses.get(entry.id)
        const loadingActive = isLatest && (st?.running === true || st?.pendingInteraction !== undefined)
        return (
          <SubagentTimelineItem
            key={`${entry.id}:${String(anchorSeq)}`}
            parentSessionId={sessionId}
            entry={entry}
            displayLabel={label}
            requiresOpening={requiresOpening}
            anchorSeq={anchorSeq}
            interactionKind={interactionKind}
            isMultiTurn={isMultiTurn}
            isLatest={isLatest}
            loadingActive={loadingActive}
            sliceStartTime={sliceStartTime}
            sliceEndTime={sliceEndTime}
            openChild={openChild}
            openChildAside={openChildAside}
            useResource={useResource}
            SessionProvider={SessionProvider}
            renderSlot={renderSlot}
            t={t}
          />
        )
      })}
    </div>
  )
}

export function SubagentDelegationNodeView({
  node, useChat, renderFactorySlot,
}: {
  readonly node: { readonly data: SubagentDelegationData; readonly location: ConversationLocationLike }
  readonly useChat: <T>(sel: (c: ChatSnapshotLike) => T) => T
  readonly renderFactorySlot: (name: string, props: Record<string, unknown>) => ReactNode
}) {
  const turn = locationTurnNumber(node.location)
  const delegatedToWaitAnchor = useChat(snapshot => (turn !== undefined ? turnHasWaitAnchor(snapshot, turn) : false))
  const delegations = useMemo(() => [node.data], [node.data])
  if (delegatedToWaitAnchor) return null
  return <>{renderFactorySlot('subagent.timeline', { delegations })}</>
}

export function SubagentWaitAnchorNodeView({
  node, useChat, renderFactorySlot,
}: {
  readonly node: { readonly data: SubagentWaitAnchorData; readonly location: ConversationLocationLike }
  readonly useChat: <T>(sel: (c: ChatSnapshotLike) => T) => T
  readonly renderFactorySlot: (name: string, props: Record<string, unknown>) => ReactNode
}) {
  const turn = node.data.turn ?? locationTurnNumber(node.location)
  const parentChat = useChat(snapshot => snapshot)
  const delegations = useMemo(
    () => (turn === undefined ? [] : collectTurnDelegations(parentChat, turn)),
    [parentChat, turn],
  )
  if (delegations.length === 0) return null
  return <>{renderFactorySlot('subagent.timeline', { delegations })}</>
}

interface SubagentTurnTailProps {
  readonly sessionId: SessionId
  readonly turn: { readonly turn: number }
  readonly useDelegations: (turn: string) => readonly SubagentDelegationData[] | undefined
  readonly useChat: <T>(sel: (c: ChatSnapshotLike) => T) => T
  readonly useSession: <T>(sel: (s: SessionSnapshotLike) => T) => T
  readonly useSessions: <T>(sel: (s: SessionListStateLike) => T) => T
  readonly useSessionStatus: <T>(sel: (s: SessionStatusSnapshotLike) => T) => T
  readonly renderFactorySlot: (name: string, props: Record<string, unknown>) => ReactNode
}

function SubagentTurnTailActive({
  sessionId, turn, delegations, useChat, useSession, useSessions, useSessionStatus, renderFactorySlot,
}: Omit<SubagentTurnTailProps, 'useDelegations'> & {
  readonly delegations: readonly SubagentDelegationData[]
}) {
  const parentChat = useChat(snapshot => snapshot)
  const parentRunning = useSession(snapshot => snapshot.running)
  const catalogSnapshot = useSessions(state => state.projectionsBySession[sessionId])
  const statuses = useSessionStatus(snapshot => snapshot)

  const continuity = useMemo(() => {
    const catalogChildIds = catalogSnapshot?.state === 'ready' && catalogSnapshot.values.subagentCatalog !== undefined
      ? new Set(catalogSnapshot.values.subagentCatalog.map(entry => entry.id))
      : undefined
    return evaluateTurnContinuity(parentChat, turn.turn, catalogChildIds, statuses, parentRunning)
  }, [catalogSnapshot, parentChat, parentRunning, statuses, turn.turn])

  const renderedByWaitAnchor = useMemo(
    () => turnHasWaitAnchor(parentChat, turn.turn),
    [parentChat, turn.turn],
  )

  if (delegations.length > 0 && !renderedByWaitAnchor) {
    return (
      <>
        {renderFactorySlot('subagent.timeline', {
          delegations,
          suppressTail: continuity.suppressTail,
          continuedBySubagent: continuity.continuedBySubagent,
          hideNextTurnProcess: continuity.hideNextTurnProcess,
        })}
      </>
    )
  }

  if (!continuity.suppressTail && !continuity.continuedBySubagent && !continuity.hideNextTurnProcess) {
    return null
  }

  return (
    <span
      hidden
      data-subagent-suppress-tail={continuity.suppressTail ? 'true' : undefined}
      data-subagent-continued={continuity.continuedBySubagent ? 'true' : undefined}
      data-subagent-hide-next-process={continuity.hideNextTurnProcess ? 'true' : undefined}
    />
  )
}

export function SubagentTurnTailView({
  sessionId, turn, useDelegations, useChat, useSession, useSessions, useSessionStatus, renderFactorySlot,
}: SubagentTurnTailProps) {
  const delegations = useDelegations(String(turn.turn))
  const hasSubagentCatalog = useSessions(
    state => (state.projectionsBySession[sessionId]?.values.subagentCatalog?.length ?? 0) > 0,
  )
  const hasDelegations = delegations !== undefined && delegations.length > 0
  if (!hasDelegations && !hasSubagentCatalog) return null
  return (
    <SubagentTurnTailActive
      sessionId={sessionId}
      turn={turn}
      delegations={delegations ?? []}
      useChat={useChat}
      useSession={useSession}
      useSessions={useSessions}
      useSessionStatus={useSessionStatus}
      renderFactorySlot={renderFactorySlot}
    />
  )
}
