/** Pure projection from a child Session's ChatSnapshot into accumulated tool batches. */

import type {
  AssistantStepNodeLike,
  ChatNodeLike,
  ChatSnapshotLike,
  ToolArgsLike,
  ToolCallBlockLike,
  ToolResultBlockLike,
} from './types.ts'

export type SubagentToolCategory =
  | 'webSearch'
  | 'webFetch'
  | 'command'
  | 'read'
  | 'readImage'
  | 'glob'
  | 'write'
  | 'code'
  | 'other'

export type SubagentToolCallStatus = 'preparing' | 'running' | 'ok' | 'error' | 'interrupted'

export interface SubagentToolCallItem {
  readonly callId: string
  readonly parentCallId?: string
  readonly toolName: string
  readonly category: SubagentToolCategory
  readonly status: SubagentToolCallStatus
  readonly committed: boolean
  readonly startedAt: number
  readonly endedAt?: number
  readonly target: string
  readonly argsMissing: boolean
  readonly inputText: string
  readonly outputText: string
  readonly outputPreview: string
  readonly outputTruncated: boolean
  readonly shortResult: string
}

export interface SubagentToolBatch {
  readonly key: string
  readonly heading?: string
  readonly startedAt: number
  readonly calls: readonly SubagentToolCallItem[]
  readonly categoryCounts: readonly { readonly category: SubagentToolCategory; readonly count: number }[]
  readonly failedCount: number
  readonly activeCount: number
  readonly activeDetail: string
  readonly settledPreview: string
}

export interface SubagentTimelineModel {
  readonly batches: readonly SubagentToolBatch[]
  readonly loadedCommitted: number
  readonly succeeded: number
  readonly running: number
  readonly failed: number
}

const TARGET_KEYS = [
  'title', 'description', 'task', 'command', 'cmd', 'query', 'queries',
  'url', 'uri', 'file_path', 'path', 'pattern', 'target', 'name',
] as const

const MAX_HEADING_CHARS = 96
const MAX_PREVIEW_CHARS = 140
const MAX_OUTPUT_PREVIEW_CHARS = 2_000

const RESULT_FIELD_KEYS = [
  'summary', 'message', 'error', 'reason', 'title', 'path', 'file_path', 'stdout', 'status',
] as const

const STRUCTURAL_PUNCTUATION_LINE = /^[\s{}[\],:"`\-=_]+$/u
const XML_WRAPPER_TAG_LINE = /^<\/?[a-zA-Z_][\w:-]*(?:\s+[^>]*)?>$/u
const JSON_PROPERTY_LINE = /^"[^"]+"\s*:/u

export function classifyToolCategory(name: string): SubagentToolCategory {
  if (name === 'web_search') return 'webSearch'
  if (name === 'web_fetch') return 'webFetch'
  if (name === 'read') return 'read'
  if (name === 'read_image') return 'readImage'
  if (name === 'glob' || name === 'grep' || name.endsWith('_inspect')) return 'glob'
  if (name === 'write' || name === 'edit' || name === 'apply_patch') return 'write'
  if (name === 'run_code') return 'code'
  if (name === 'bash' || name === 'pwsh' || name === 'exec_command' || name === 'write_stdin' || name.startsWith('terminal_')) {
    return 'command'
  }
  return 'other'
}

export function formatClock(time: number): string {
  if (!Number.isFinite(time) || time <= 0) return ''
  const date = new Date(time)
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

function truncateLine(text: string, maxChars: number): string {
  const single = text.replace(/\s+/gu, ' ').trim()
  if (single.length <= maxChars) return single
  return `${single.slice(0, maxChars - 1).trimEnd()}…`
}

function firstNonEmptyLine(text: string, maxChars: number): string {
  for (const line of text.split(/\r?\n/u)) {
    const trimmed = line.trim()
    if (trimmed !== '') return truncateLine(trimmed, maxChars)
  }
  return ''
}

function isNoisePreviewLine(line: string): boolean {
  return STRUCTURAL_PUNCTUATION_LINE.test(line)
    || XML_WRAPPER_TAG_LINE.test(line)
    || JSON_PROPERTY_LINE.test(line)
}

function extractJsonShortResult(trimmed: string): string | undefined {
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return undefined
  }
  if (Array.isArray(parsed)) {
    const firstString = parsed.find((item): item is string => typeof item === 'string' && item.trim() !== '')
    return firstString === undefined ? '' : truncateLine(firstString, MAX_PREVIEW_CHARS)
  }
  const record = parsed as Record<string, unknown>
  for (const key of RESULT_FIELD_KEYS) {
    const value = record[key]
    if (typeof value === 'string' && value.trim() !== '') {
      return truncateLine(value, MAX_PREVIEW_CHARS)
    }
  }
  return ''
}

export function extractShortResult(outputText: string): string {
  const trimmed = outputText.trim()
  if (trimmed === '') return ''
  const jsonPreview = extractJsonShortResult(trimmed)
  if (jsonPreview !== undefined) return jsonPreview
  for (const line of outputText.split(/\r?\n/u)) {
    const candidate = line.trim()
    if (candidate === '' || isNoisePreviewLine(candidate)) continue
    return truncateLine(candidate, MAX_PREVIEW_CHARS)
  }
  return ''
}

function extractTarget(args: ToolArgsLike): string {
  for (const key of TARGET_KEYS) {
    if (!args.has(key)) continue
    const prefix = args.textPrefix(key, MAX_PREVIEW_CHARS)
    if (prefix !== undefined && prefix.trim() !== '') return truncateLine(prefix, MAX_PREVIEW_CHARS)
    const raw = args.value(key)
    if (Array.isArray(raw) && raw.every(item => typeof item === 'string')) {
      const joined = raw.join(', ')
      if (joined.trim() !== '') return truncateLine(joined, MAX_PREVIEW_CHARS)
    }
  }
  return ''
}

function formatInputText(argsRaw: string): string {
  const trimmed = argsRaw.trim()
  if (trimmed === '') return ''
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2)
  } catch {
    return trimmed
  }
}

function extractOutputText(block: ToolResultBlockLike): string {
  const parts: string[] = []
  for (const item of block.content) {
    if (item.type === 'text' && 'text' in item && typeof item.text === 'string' && item.text.trim() !== '') {
      parts.push(item.text)
    } else if (item.type === 'image' && 'attachment' in item) {
      parts.push(item.attachment.name ? `[image: ${item.attachment.name}]` : '[image]')
    }
  }
  if (parts.length > 0) return parts.join('\n')
  if (block.error !== undefined) {
    return block.error.reason ? `${block.error.name}: ${block.error.reason}` : block.error.name
  }
  return ''
}

function projectToolBlock(block: ToolCallBlockLike): SubagentToolCallItem {
  if (!('kind' in block)) {
    const status: SubagentToolCallStatus = block.phase === 'preparing' ? 'preparing' : 'running'
    const raw = block.phase === 'start' ? block.argsRaw : ''
    return {
      callId: block.callId,
      ...block.parentCallId === undefined ? {} : { parentCallId: block.parentCallId },
      toolName: block.name,
      category: classifyToolCategory(block.name),
      status,
      committed: status !== 'preparing',
      startedAt: block.time,
      target: extractTarget(block.args),
      argsMissing: false,
      inputText: formatInputText(raw),
      outputText: '',
      outputPreview: '',
      outputTruncated: false,
      shortResult: '',
    }
  }

  const status: SubagentToolCallStatus = block.error?.code === 'interrupted'
    ? 'interrupted'
    : block.isError
      ? 'error'
      : 'ok'
  const toolName = block.call?.name ?? block.name
  const outputText = extractOutputText(block)
  const outputTruncated = outputText.length > MAX_OUTPUT_PREVIEW_CHARS
  const outputPreview = outputTruncated ? `${outputText.slice(0, MAX_OUTPUT_PREVIEW_CHARS).trimEnd()}…` : outputText
  return {
    callId: block.callId,
    ...block.parentCallId === undefined ? {} : { parentCallId: block.parentCallId },
    toolName,
    category: classifyToolCategory(toolName),
    status,
    committed: true,
    startedAt: block.callTime ?? block.time,
    endedAt: block.time,
    target: extractTarget(block.args),
    argsMissing: block.call === null,
    inputText: block.call === null ? '' : formatInputText(block.call.argsRaw),
    outputText,
    outputPreview,
    outputTruncated,
    shortResult: extractShortResult(outputText),
  }
}

function batchGroupId(node: ChatNodeLike): string {
  const { location } = node
  if (location.kind === 'step') return `t${location.turn.turn}:s${location.step.step}`
  if (location.kind === 'turn') return `t${location.turn.turn}`
  return `seq:${node.anchorSeq}`
}

function extractPublicProgress(node: AssistantStepNodeLike): string {
  for (const block of node.data.blocks) {
    if (block.kind !== 'text' || !('text' in block)) continue
    const line = firstNonEmptyLine(block.text, MAX_HEADING_CHARS)
    if (line !== '') return line
  }
  return ''
}

export interface SubagentTimelineSliceWindow {
  /** Inclusive lower bound (epoch ms) for tool call start times in this communication turn. */
  readonly startTime?: number
  /** Exclusive upper bound (epoch ms) for tool call start times before the next follow-up. */
  readonly endTime?: number
}

export function buildSubagentTimelineModel(
  chat: ChatSnapshotLike,
  ownStartSeq: number | undefined,
  slice?: SubagentTimelineSliceWindow,
): SubagentTimelineModel {
  interface MutableBatch {
    readonly key: string
    heading?: string
    readonly startedAt: number
    readonly calls: SubagentToolCallItem[]
  }

  const seenCalls = new Set<string>()
  const groupToBatch = new Map<string, MutableBatch>()
  const orderedBatches: MutableBatch[] = []
  const pendingHeadingByGroup = new Map<string, string>()

  const inSlice = (startedAt: number): boolean => {
    if (slice === undefined) return true
    if (slice.startTime !== undefined && startedAt < slice.startTime) return false
    if (slice.endTime !== undefined && startedAt >= slice.endTime) return false
    return true
  }

  const appendCall = (groupId: string, block: ToolCallBlockLike): void => {
    if (!seenCalls.has(block.callId)) {
      seenCalls.add(block.callId)
      const item = projectToolBlock(block)
      if (inSlice(item.startedAt)) {
        let batch = groupToBatch.get(groupId)
        if (batch === undefined) {
          const heading = pendingHeadingByGroup.get(groupId)
          batch = {
            key: groupId,
            ...heading === undefined || heading === '' ? {} : { heading },
            startedAt: item.startedAt,
            calls: [],
          }
          groupToBatch.set(groupId, batch)
          orderedBatches.push(batch)
        }
        batch.calls.push(item)
      }
    }
    for (const nested of block.subCalls) appendCall(groupId, nested)
  }

  for (const nodeKey of chat.order) {
    const node = chat.nodes.get(nodeKey)
    if (node === undefined) continue
    if (ownStartSeq !== undefined && node.anchorSeq < ownStartSeq) continue
    if (node.kind === 'assistant-step' && 'data' in node && 'blocks' in node.data) {
      const heading = extractPublicProgress(node as AssistantStepNodeLike)
      if (heading !== '') {
        const groupId = batchGroupId(node)
        const existing = groupToBatch.get(groupId)
        if (existing === undefined) pendingHeadingByGroup.set(groupId, heading)
        else if (existing.heading === undefined) existing.heading = heading
      }
      continue
    }
    if (node.kind === 'tool-call' && 'data' in node && 'root' in node.data) {
      appendCall(batchGroupId(node), node.data.root)
    }
  }

  let loadedCommitted = 0
  let succeeded = 0
  let running = 0
  let failed = 0

  const batches: SubagentToolBatch[] = orderedBatches.map((batch) => {
    const categoryOrder: SubagentToolCategory[] = []
    const categoryMap = new Map<SubagentToolCategory, number>()
    let failedCount = 0
    let activeCount = 0
    let activeDetail = ''
    let settledPreview = ''
    let latestEndedAt = -Infinity

    for (const call of batch.calls) {
      if (call.committed) {
        loadedCommitted++
        if (!categoryMap.has(call.category)) categoryOrder.push(call.category)
        categoryMap.set(call.category, (categoryMap.get(call.category) ?? 0) + 1)
      }
      if (call.status === 'running' || call.status === 'preparing') {
        activeCount++
        if (call.status === 'running') running++
        if (call.target !== '') activeDetail = call.target
        else if (activeDetail === '' && call.toolName !== '') activeDetail = call.toolName
      } else if (call.status === 'error' || call.status === 'interrupted') {
        failedCount++
        failed++
        const endTime = call.endedAt ?? 0
        if (endTime >= latestEndedAt && call.shortResult !== '') {
          latestEndedAt = endTime
          settledPreview = call.shortResult
        }
      } else {
        succeeded++
        const endTime = call.endedAt ?? 0
        if (endTime >= latestEndedAt && call.shortResult !== '') {
          latestEndedAt = endTime
          settledPreview = call.shortResult
        }
      }
    }

    return {
      key: batch.key,
      ...batch.heading === undefined ? {} : { heading: batch.heading },
      startedAt: batch.startedAt,
      calls: batch.calls,
      categoryCounts: categoryOrder.map(category => ({
        category,
        count: categoryMap.get(category) ?? 0,
      })),
      failedCount,
      activeCount,
      activeDetail,
      settledPreview,
    }
  })

  return { batches, loadedCommitted, succeeded, running, failed }
}
