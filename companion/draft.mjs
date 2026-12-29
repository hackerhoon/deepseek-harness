/** Per-session recovery for isolated text previews and explicitly selected agent work. */
import { installToolRecovery, workDirectoryKey } from './tool-recovery.mjs'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { appendPluginRecord, pluginRecordOf } from '../packages/core/session-store/lib/index.js'

export const name = 'korea-draft'
export const inject = ['commands', 'sessionProjections']

const setting = 'plugin:korea-draft/recovery'
const recoveryState = z.object({ sessionId: z.string(), enabled: z.boolean() })
const recoveryProjection = {
  key: 'draftRecovery',
  stateVersion: 1,
  stateSchema: recoveryState,
  init: header => ({ sessionId: header.id, enabled: false }),
  apply(state, event) {
    if (event.type !== setting) return state
    const parsed = recoveryState.safeParse(pluginRecordOf(event)?.data)
    // A fork has its own opt-in. Never adopt a setting from its parent.
    if (!parsed.success || parsed.data.sessionId !== state.sessionId || parsed.data.enabled === state.enabled) return state
    return parsed.data
  },
  wire: { viewSchema: z.boolean(), view: state => state.enabled },
}

// One event switches both views atomically. Earlier preview-only clients see
// draftRecovery=false during ordinary work and keep their normal prompt path.
const workRecord = recoveryState.extend({ directory: z.string().regex(/^[a-f0-9]{64}$/u).optional() })
const workProjection = {
  key: 'workRecovery',
  stateVersion: 1,
  stateSchema: z.object({ sessionId: z.string(), directory: z.string().regex(/^[a-f0-9]{64}$/u).nullable() }),
  init: header => ({ sessionId: header.id, directory: null }),
  apply(state, event) {
    if (event.type !== setting) return state
    const parsed = workRecord.safeParse(pluginRecordOf(event)?.data)
    if (!parsed.success || parsed.data.sessionId !== state.sessionId) return state
    const directory = parsed.data.enabled ? null : parsed.data.directory ?? null
    return state.directory === directory ? state : { sessionId: state.sessionId, directory }
  },
  wire: { viewSchema: z.boolean(), view: state => state.directory !== null },
}

const retrySetting = 'plugin:korea-draft/retry-limit'
const retryCount = z.number().int().min(0).max(5)
const retryState = z.object({ sessionId: z.string(), limit: retryCount.nullable() })
function retryProjection(fallback) {
  return {
    key: 'draftRetryLimit',
    stateVersion: 1,
    stateSchema: retryState,
    init: header => ({ sessionId: header.id, limit: null }),
    apply(state, event) {
      if (event.type !== retrySetting) return state
      const record = retryState.safeParse(pluginRecordOf(event)?.data)
      if (!record.success || record.data.sessionId !== state.sessionId || record.data.limit === state.limit) return state
      return record.data
    },
    wire: { viewSchema: retryCount, view: state => state.limit ?? fallback },
  }
}

const hint = 'code 또는 doc 뒤에 작성할 내용을 입력하세요'
const usage = '/draft code 날짜를 정렬하는 함수 작성\n/draft doc 회의록 양식 작성'
const reasons = {
  invalid: '도구 인수 JSON 형식 오류',
  incomplete: '도구 인수 누락 또는 잘림',
  syntax: '응답 JSON 구문 오류',
  empty: '초안이 비어 있음',
  structure: '초안 형식 불일치',
  length: '출력 길이 한도',
  refused: '모델이 요청을 거절함',
  unexpected: '다른 도구 또는 복수 응답 감지',
  network: '로컬 모델과 연결 실패',
  size: '응답 크기 한도',
  timeout: '전체 처리 시간 초과',
  cancelled: '사용자 취소 또는 플러그인 종료',
}
const declaration = {
  type: 'function',
  function: {
    name: 'present_draft',
    description: 'Return the completed draft as display text. Nothing will be run or saved to a file.',
    parameters: {
      type: 'object',
      properties: { text: { type: 'string', description: 'The draft in plain text, including any code.' } },
      additionalProperties: false,
      required: ['text'],
    },
  },
}

function options(config) {
  const { retries = 2, deadlineMs = 180000, maxTokens = 4096 } = config
  for (const [key, value, min, max] of [
    ['retries', retries, 0, 5], ['deadlineMs', deadlineMs, 1000, 300000], ['maxTokens', maxTokens, 256, 8192],
  ]) {
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new RangeError('초안 설정 ' + key + '의 허용 범위는 ' + min + '–' + max + '입니다.')
    }
  }
  return { retries, deadlineMs, maxTokens }
}

function retry(reason, raw) {
  const fingerprint = raw == null ? undefined : createHash('sha256').update(raw).digest('hex')
  return { kind: 'retry', reason, fingerprint }
}

function stop(reason) {
  return { kind: 'stop', reason }
}

function classify(status, raw) {
  let data
  try {
    data = JSON.parse(raw)
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    return status === 200 ? retry('syntax', raw) : stop('HTTP ' + status)
  }
  if (data?.error || status !== 200) {
    if (data?.choices?.length || data?.tool_calls || ![200, 400, 500].includes(status)) return stop('HTTP ' + status)
    if (data?.error?.code === 'invalid_tool_call') return retry('invalid')
    if (data?.error?.code === 'incomplete_tool_call') return retry('incomplete')
    return stop('로컬 모델 오류 (HTTP ' + status + ')')
  }
  if (!Array.isArray(data?.choices) || data.choices.length !== 1) return stop('unexpected')
  const choice = data.choices[0]
  const message = choice?.message
  if (choice?.finish_reason === 'length') return stop('length')
  if (message?.refusal || choice?.finish_reason === 'content_filter') return stop('refused')
  const calls = message?.tool_calls
  if (message?.role !== 'assistant' || message.function_call) return stop('unexpected')
  if (calls == null || (Array.isArray(calls) && !calls.length)) {
    return retry('structure', typeof message.content === 'string' ? message.content : undefined)
  }
  if (!Array.isArray(calls) || calls.length !== 1 || calls[0]?.type !== 'function'
    || calls[0].function?.name !== 'present_draft' || choice.finish_reason !== 'tool_calls') return stop('unexpected')
  const value = calls[0].function.arguments
  if (typeof value !== 'string') return retry('structure')
  let args
  try {
    args = JSON.parse(value)
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    return retry('syntax', value)
  }
  if (typeof args?.text !== 'string' || Object.keys(args).length !== 1) return retry('structure', value)
  if (!args.text.trim()) return retry('empty', value)
  if (Buffer.byteLength(args.text) > 65536) return stop('size')
  return { kind: 'draft', text: args.text }
}

async function requestDraft({ model, key, subject, prompt, maxTokens, attempt, signal }) {
  // Every request is self-contained. No previous session, tool results, or malformed model text.
  const instruction = [
    'Prepare one ' + subject + ' for the user. Reply in the language of the request.',
    'Return only one present_draft call with a single text field. This is a text preview.',
    'No filesystem, shell, web, external tools, or prior conversation are available.',
    'Do not claim to have taken actions. Decline harmful instructions.',
  ]
  if (attempt > 1) instruction.push('Regenerate the complete draft with valid JSON string escaping, including newlines and quotes.')
  const response = await fetch('http://127.0.0.1:8000/v1/chat/completions', {
    method: 'POST', redirect: 'error', signal,
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model, stream: false, max_tokens: maxTokens, reasoning_effort: 'high',
      messages: [{ role: 'system', content: instruction.join('\n') }, { role: 'user', content: prompt }],
      tools: [declaration],
    }),
  })
  const chunks = []
  let bytes = 0
  if (!response.body) return stop('network')
  for await (const chunk of response.body) {
    bytes += chunk.length
    if (bytes > 512 * 1024) return stop('size')
    chunks.push(chunk)
  }
  return classify(response.status, Buffer.concat(chunks).toString('utf8'))
}

async function draft(invocation, limits, shutdown) {
  const input = invocation.rawInput.trim()
  const match = /^(auto|code|doc|코드|문서)\s+([\s\S]+)$/u.exec(input)
  if (!match) return { kind: 'error', text: usage }
  const prompt = match[2].trim()
  if (Buffer.byteLength(prompt) > 65536) return { kind: 'error', text: '입력을 64 KiB 이하로 나누어 주세요.' }
  const model = process.env.DSH_OMLX_MODEL
  const key = process.env.DSH_OMLX_API_KEY
  if (!model || !key) return { kind: 'error', text: 'DSH 한국어의 로컬 oMLX 연결을 확인해 주세요.' }
  const subject = match[1] === 'auto' ? 'programming example or document, as requested'
    : ['code', '코드'].includes(match[1]) ? 'programming example' : 'document'
  const deadline = AbortSignal.timeout(limits.deadlineMs)
  const signal = AbortSignal.any([invocation.signal, shutdown, deadline])
  const history = []
  const seen = new Set()
  for (let attempt = 1; attempt <= 1 + limits.retries; attempt++) {
    let result
    try {
      signal.throwIfAborted()
      result = await requestDraft({ model, key, subject, prompt, maxTokens: limits.maxTokens, attempt, signal })
      signal.throwIfAborted()
    } catch (error) {
      if (signal.aborted) result = stop(deadline.aborted ? 'timeout' : 'cancelled')
      else if (error instanceof TypeError || error?.name === 'AbortError') result = stop('network')
      else throw error
    }
    const label = attempt === 1 ? '첫 요청' : '재시도 ' + (attempt - 1)
    if (result.kind === 'draft') {
      if (!history.length) return { kind: 'success', text: result.text }
      history.push(label + ' 성공')
      return { kind: 'success', text: result.text + '\n\n[초안 복구] ' + history.join(' → ') }
    }
    history.push(label + ' · ' + (reasons[result.reason] ?? result.reason))
    if (result.kind === 'stop') break
    if (result.fingerprint && seen.has(result.fingerprint)) {
      history.push('동일한 오류 응답 반복으로 중지')
      break
    }
    if (result.fingerprint) seen.add(result.fingerprint)
    if (attempt === limits.retries + 1) history.push('재시도 한도 도달')
  }
  return {
    kind: 'error',
    text: '초안을 완성하지 못했습니다. 대화와 원본 파일은 유지됩니다.\n' +
      history.join(' → ') + '\n연결과 요청 내용을 확인한 뒤 다시 보내세요.',
  }
}

/** Both clients share a session setting. Only explicit user commands generate a text preview. */
export function apply(ctx, config = {}) {
  return registerCommands(ctx, options(config))
}

async function registerCommands(ctx, limits) {
  const ready = Promise.all([
    ctx.sessionProjections.register(recoveryProjection),
    ctx.sessionProjections.register(retryProjection(limits.retries)),
    ctx.sessionProjections.register(workProjection),
  ])
  const retryLimit = (session, retryMode) => retryMode.stateOf(session).limit ?? limits.retries
  const active = new Map()
  const shutdown = new AbortController()
  ctx.effect(() => ctx.commands.register({
    definitionId: 'local.dsh.korea.recovery',
    name: 'recovery',
    description: '이 대화의 초안 또는 일반 작업 자동 복구 설정',
    input: { hint: 'on 초안 · work 일반 작업 · off 끄기 · retries 0~5 · status 확인' },
    async handler({ agent, rawInput, signal }) {
      const [mode, retryMode, work] = await ready
      const session = agent.session
      const action = rawInput.trim().toLowerCase()
      const state = mode.stateOf(session)
      const pick = /^retries\s+([0-5]|default)$/u.exec(action)
      if (pick) {
        const limit = pick[1] === 'default' ? null : Number(pick[1])
        if (active.has(session) || agent.status === 'running') return { kind: 'error', text: '작업이 끝난 후 설정을 변경하세요.' }
        if (retryMode.stateOf(session).limit !== limit) {
          signal.throwIfAborted()
          appendPluginRecord(session, retrySetting, { sessionId: session.id, limit })
        }
        return { kind: 'success', text: '이 대화의 재시도 한도 ' + retryLimit(session, retryMode) + '회 · 최초 요청 제외' }
      }
      if (!['', 'status', 'on', 'off', 'work'].includes(action)) {
        return { kind: 'error', text: '/recovery on · work · off · status · retries 0~5 · retries default' }
      }
      const prior = work.stateOf(session).directory
      const read = !action || action === 'status'
      const enabled = read ? state.enabled : action === 'on'
      let directory = read ? prior : null
      if (action === 'work') {
        directory = workDirectoryKey(ctx, session)
        if (!directory) return { kind: 'error', text: '현재 작업 공간에서 일반 작업 자동 복구를 사용할 수 없어요. 기존 설정을 유지했어요.' }
      }
      if (state.enabled !== enabled || prior !== directory) {
        if (active.has(session) || agent.status === 'running') {
          return { kind: 'error', text: '작업이 끝난 후 설정을 변경하세요.' }
        }
        signal.throwIfAborted()
        const data = { sessionId: session.id, enabled }
        if (directory) data.directory = directory
        appendPluginRecord(session, setting, data)
      }
      let status = '자동 복구 꺼짐 · 일반 에이전트 대화입니다.'
      if (enabled) status = '자동 복구 켜짐 · 초안만 · 일반 입력은 현재 메시지로 초안을 만들며 도구를 실행하지 않습니다.'
      if (directory) status = directory === workDirectoryKey(ctx, session)
        ? '자동 복구 켜짐 · 일반 작업 · 기존 권한과 승인 설정을 유지하며 도구 실행 전 JSON 오류만 재시도합니다.'
        : '일반 작업 자동 복구 보류 · 작업 공간을 확인할 수 없어요.'
      return { kind: 'success', text: status + ' 재시도 한도 ' + retryLimit(session, retryMode) + '회.' }
    },
  }), 'korea-draft: session recovery')
  ctx.effect(() => ctx.commands.register({
    definitionId: 'local.dsh.korea.draft',
    name: 'draft',
    description: '로컬 코드·문서 초안 작성 및 JSON 오류 자동 복구',
    input: { hint },
    async handler(invocation) {
      const [mode, retryMode] = await ready
      const session = invocation.agent.session
      if (/^auto(?:\s|$)/u.test(invocation.rawInput.trimStart())) {
        if (!mode.stateOf(session).enabled) return { kind: 'error', text: '이 대화의 자동 복구 설정을 확인하세요.' }
        if (invocation.agent.status === 'running') return { kind: 'error', text: '진행 중인 작업이 끝난 후 다시 보내세요.' }
      }
      if (active.has(session)) return { kind: 'error', text: '이 대화에서 이미 초안을 작성 중입니다.' }
      const pending = draft(invocation, { ...limits, retries: retryLimit(session, retryMode) }, shutdown.signal).finally(() => active.delete(session))
      active.set(session, pending)
      return pending
    },
  }), 'korea-draft: command')
  ctx.effect(() => async () => {
    shutdown.abort()
    await Promise.allSettled(active.values())
  }, 'korea-draft: stop pending previews')
  const [mode, retryMode, work] = await ready
  installToolRecovery(ctx, session => ({
    preview: mode.stateOf(session).enabled,
    directory: work.stateOf(session).directory,
  }), session => retryLimit(session, retryMode))
}
