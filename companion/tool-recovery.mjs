import { homedir } from 'node:os'
import { isAbsolute, join, sep } from 'node:path'
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

const jsonFailures = new Set(['OMLX_INVALID_TOOL_CALL', 'OMLX_INCOMPLETE_TOOL_CALL'])

// Local exclusions stay outside the source tree and conversation history.
function excluded(path) {
  const file = join(homedir(), 'Library', 'Application Support', 'DSH Korea', 'recovery-exclusions.json')
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    // No local exclusions configured. All other read errors prevent recovery.
    return error.code !== 'ENOENT'
  }
  const roots = JSON.parse(raw)
  if (!Array.isArray(roots)) return true
  const within = (child, root) => child === root || child.startsWith(root + sep)
  return roots.some(entry => {
    if (typeof entry !== 'string' || !isAbsolute(entry)) return true
    let root
    try {
      root = realpathSync.native(entry)
    } catch (error) {
      if (error.code !== 'ENOENT') return true
      root = entry
    }
    return within(path, root) || within(root, path)
  })
}

/** Bind a local opt-in to a single project, including its filesystem identity. */
export function workDirectoryKey(ctx, session, legacy = false) {
  const files = ctx.get('workingDirectory')
  if (!files || files.host(session) || session.header.origin === 'subagent' || session.header.delegationDepth > 0) return null
  const current = files.get(session)
  if (!current || !session.header.cwd || !isAbsolute(current) || !isAbsolute(session.header.cwd)) return null
  try {
    const path = realpathSync.native(current)
    if (path === sep || path !== realpathSync.native(session.header.cwd) || excluded(path)) return null
    if (legacy && path !== realpathSync.native(join(homedir(), 'Documents', 'deepseek-harness', 'default-workspace'))) return null
    const stat = statSync(path, { bigint: true })
    if (!stat.isDirectory()) return null
    return createHash('sha256').update(JSON.stringify([path, String(stat.dev), String(stat.ino)])).digest('hex')
  } catch (_unavailable) {
    // Missing, inaccessible or ambiguous workspace state must not authorize a retry.
    return null
  }
}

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
export function installToolRecovery(ctx, selection, retryLimit) {
  const pending = new WeakMap()
  ctx.on('llm/stream', async function* (request, next) {
    const upstream = next()
    const session = request.provider === 'omlx' && request.sessionId && request.purpose === undefined
      ? ctx.get('sessions')?.get(request.sessionId) : undefined
    if (!session || !request.signal || !request.tools?.length) {
      yield* upstream
      return
    }
    const { preview, directory } = selection(session)
    const current = pending.get(session)
    if (!current && !preview && !directory) {
      yield* upstream
      return
    }
    const key = workDirectoryKey(ctx, session, preview)
    const eligible = key !== null && (preview || key === directory)
    let guard
    if (current) {
      pending.delete(session)
      const events = session.snapshotEvents()
      const step = events.findLast(e => e.type === 'step/start')
      if (step?.seq === current.step) {
        if (!eligible || current.key !== key || current.signal !== request.signal || current.model !== request.model) {
          yield errorFinish('OMLX_RETRY_CHANGED', '작업 공간이나 모델이 변경돼 복구를 중단했어요.')
          return
        }
        guard = current
      }
    }
    if (!preview && !directory) {
      yield* upstream
      return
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
      if (seen || !eligible || key !== workDirectoryKey(ctx, session, preview)) {
        yield errorFinish(code, message + (seen ? ' 이미 전달된 응답이 있어 중단했어요.' : ' 이 작업 공간에는 도구 복구가 적용되지 않았어요.'))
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
      pending.set(session, { key, signal: request.signal, step: step.seq, model: request.model, calls })
      // The installed normal retry policy owns delay, cancellation and llm/retry records.
      yield errorFinish('INVALID_TOOL_ARGUMENTS', message + ' 이 단계에서 도구 호출을 전달하지 않았어요.')
      return
    }
  })
}
