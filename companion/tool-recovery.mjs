import { isDeepStrictEqual } from 'node:util'

const jsonFailures = new Set(['OMLX_INVALID_TOOL_CALL', 'OMLX_INCOMPLETE_TOOL_CALL'])

function errorFinish(code, message) {
  return { type: 'finish', reason: { kind: 'error', failure: { code, message } } }
}

function replayed(block, previous) {
  if (!block.id || !block.name) return true
  try {
    const args = JSON.parse(block.arguments)
    return previous.some(call => call.callId === block.id ||
      (call.name === block.name && isDeepStrictEqual(JSON.parse(call.arguments), args)))
  } catch (_invalidArguments) {
    // When an operation cannot be compared, never dispatch it as a retry.
    return true
  }
}

// Only the agent loop can retry the outstanding request. This middleware never
// sends a prompt, dispatches a tool, or reconstructs a command from prior text.
export function installToolRecovery(ctx, retryLimit) {
  const pending = new WeakMap()
  ctx.on('llm/stream', async function* (request, next) {
    const upstream = next()
    const session = request.provider === 'omlx' && request.sessionId && request.purpose === undefined
      ? ctx.get('sessions')?.get(request.sessionId) : undefined
    if (!session || !request.signal || !request.tools?.length) {
      yield* upstream
      return
    }
    const current = pending.get(session)
    let guard
    if (current) {
      pending.delete(session)
      const events = session.snapshotEvents()
      const step = events.findLast(e => e.type === 'step/start')
      if (step?.seq === current.step) {
        if (current.signal !== request.signal || current.model !== request.model) {
          yield errorFinish('OMLX_RETRY_CHANGED', '모델이 변경돼 복구를 중단했어요.')
          return
        }
        guard = current
      }
    }
    let seen = false
    let duplicate = false
    for await (const chunk of upstream) {
      if (chunk.type === 'block-start' && chunk.blockType !== 'reasoning' || chunk.type === 'text-delta'
        || chunk.type === 'tool-call-delta' || chunk.type === 'block-end' && chunk.block.type !== 'reasoning') seen = true
      if (guard && chunk.type === 'block-end' && chunk.block.type === 'tool-call') {
        duplicate ||= replayed(chunk.block, guard.calls)
        guard.calls.push({ callId: chunk.block.id, name: chunk.block.name, arguments: chunk.block.arguments })
      }
      if (chunk.type !== 'finish' || request.signal.aborted || chunk.reason.kind === 'aborted') {
        yield chunk
        continue
      }
      if (duplicate) {
        yield errorFinish('OMLX_DUPLICATE_TOOL_CALL', '복구 응답이 이전 도구 요청과 중복돼 실행 전에 중단했어요.')
        return
      }
      if (chunk.reason.kind !== 'error') { yield chunk; return }
      const { code, message } = chunk.reason.failure
      if (!jsonFailures.has(code)) {
        // A transient network retry in the same step still needs the duplicate check.
        if (guard) pending.set(session, guard)
        yield chunk
        return
      }
      if (seen) {
        yield errorFinish(code, message + ' 이미 전달된 응답이 있어 중단했어요.')
        return
      }
      const events = session.snapshotEvents()
      const start = events.findLastIndex(e => e.type === 'step/start')
      const end = events.findLastIndex(e => e.type === 'step/end' || e.type === 'turn/end')
      const step = events[start]
      if (!step || start <= end || events.slice(start).some(e => ['tool/call','tool/result','tool/ptc-dispatch-start','assistant/message'].includes(e.type))) {
        yield errorFinish(code, message + ' 도구 실행 여부를 확인할 수 없어 중단했어요.')
        return
      }
      const retries = events.slice(start).filter(e => e.type === 'llm/retry').length
      if (retries >= retryLimit(session)) {
        yield errorFinish(code, message + ' 이 단계의 자동 복구 한도에 도달했어요.')
        return
      }
      const calls = events.filter(e => e.type === 'tool/call' && e.data.turn === step.data.turn).map(e => e.data)
      pending.set(session, { signal: request.signal, step: step.seq, model: request.model, calls })
      // The installed normal retry policy owns delay, cancellation and llm/retry records.
      yield errorFinish('INVALID_TOOL_ARGUMENTS', message + ' 이 단계에서 도구 호출을 전달하지 않았어요.')
      return
    }
  })
}
