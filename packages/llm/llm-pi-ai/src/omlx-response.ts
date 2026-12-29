/** Preserve oMLX's structured error code before the SDK reduces SSE errors to display text. */
import type { StreamChunk } from '@deepseek-ai/dsh-llm'

function record(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === 'object' && !Array.isArray(x)
}

/**
 * Observe one local response in-line. Do not clone the response, retain arguments or
 * change any bytes. Only the single-data-line frames used by oMLX qualify.
 * @returns A request-local fetch and the matching terminal chunk translator.
 */
export function observeOmlxResponse(): {
  fetch: typeof globalThis.fetch
  translate: (chunk: StreamChunk) => StreamChunk
} {
  let failure: 'invalid_tool_call' | 'incomplete_tool_call' | undefined
  let partial = false
  let requests = 0
  const frame = (source: string): void => {
    if (!source || source.startsWith(':')) return
    if (!source.startsWith('data:')) { partial = true; return }
    const data = source.slice(5).trim()
    if (data === '[DONE]') return
    let value: unknown
    try { value = JSON.parse(data) } catch (_malformedFrame) {
      // The SDK owns malformed frames. They cannot establish eligibility for retry.
      partial = true
      return
    }
    if (!record(value)) { partial = true; return }
    if (record(value.error)) {
      const code = value.error.code
      if (failure || Object.keys(value).length !== 1) partial = true
      if (code === 'invalid_tool_call' || code === 'incomplete_tool_call') failure = code
      else partial = true
      return
    }
    const choices = value.choices
    if (failure || !Array.isArray(choices) || choices.length !== 1 || !record(choices[0])) { partial = true; return }
    const choice = choices[0]
    const delta = choice.delta
    if (choice.finish_reason != null || !record(delta)) { partial = true; return }
    for (const [key, field] of Object.entries(delta)) {
      if (field == null || field === '') continue
      if (key === 'role' && field === 'assistant') continue
      if ((key === 'reasoning_content' || key === 'reasoning') && typeof field === 'string') continue
      partial = true
    }
  }
  const observe: typeof globalThis.fetch = async (input, init) => {
    const result = await globalThis.fetch(input, init)
    if (++requests !== 1 || result.status !== 200 || !result.body || result.redirected
      || !/^text\/event-stream(?:;|$)/i.test(result.headers.get('content-type') ?? '')) return result
    const decoder = new TextDecoder()
    let pending = ''
    let oversized = false
    const body = result.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        const lines = decoder.decode(chunk, { stream: true }).split('\n')
        for (const [index, segment] of lines.entries()) {
          if (pending.length + segment.length > 65536) { oversized = true; partial = true }
          if (!oversized) pending += segment
          if (index === lines.length - 1) break
          if (!oversized) frame(pending.trimEnd())
          pending = ''
          oversized = false
        }
        controller.enqueue(chunk)
      },
    }))
    return new Response(body, { status: result.status, statusText: result.statusText, headers: result.headers })
  }
  return {
    fetch: observe,
    translate(chunk: StreamChunk): StreamChunk {
      if (chunk.type === 'tool-call-delta' || (chunk.type === 'block-start' && chunk.blockType !== 'reasoning')
        || (chunk.type === 'block-end' && chunk.block.type !== 'reasoning') || chunk.type === 'text-delta') partial = true
      if (chunk.type !== 'finish' || chunk.reason.kind !== 'error' || !failure || requests !== 1) return chunk
      const details = partial
        ? { code: 'OMLX_PARTIAL_TOOL_CALL', message: 'oMLX가 응답 일부를 전달한 뒤 도구 호출에 실패했어요. 중복 실행을 막기 위해 중단했어요.' }
        : {
          code: failure === 'invalid_tool_call' ? 'OMLX_INVALID_TOOL_CALL' : 'OMLX_INCOMPLETE_TOOL_CALL',
          message: failure === 'invalid_tool_call' ? 'oMLX가 도구 호출 JSON을 읽지 못했어요.' : 'oMLX 도구 호출 JSON이 끝나기 전에 응답이 끊겼어요.',
        }
      return { type: 'finish', reason: { kind: 'error', failure: { ...chunk.reason.failure, ...details } } }
    },
  }
}
