import { afterEach, expect, it, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import { PiAiAdapter } from '../src/adapter.ts'
import { resolveProfiles } from '../src/config.ts'
import { memoryAuth } from './auth-double.ts'

afterEach(() => vi.unstubAllGlobals())

const url = 'http://127.0.0.1:8000/v1'
const invalid = (code: string) => ({ error: { type: 'server_error', code, param: null, message: 'Unclassified provider error' } })
const frame = (delta: object) => ({ choices: [{ index: 0, delta, finish_reason: null }] })

async function terminal(events: unknown[], provider = 'omlx', endpoint = url) {
  const adapter = new PiAiAdapter({
    profiles: () => resolveProfiles({ [provider]: { baseURL: endpoint, api: 'openai-completions', models: [{ id: 'local', name: 'Local' }] } }),
    resolveApiKey: () => Promise.resolve('fixture'),
    auth: memoryAuth(),
  })
  const bytes = new TextEncoder().encode(events.map(value => 'data: ' + JSON.stringify(value) + '\r\n\r\n').join('') + 'data: [DONE]\r\n\r\n')
  const request = vi.fn(async () => new Response(new ReadableStream({
    start(c) {
      for (let i = 0; i < bytes.length; i += 7) c.enqueue(bytes.slice(i, i + 7))
      c.close()
    },
  }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } }))
  vi.stubGlobal('fetch', request)
  const chunks: StreamChunk[] = []
  for await (const chunk of adapter.stream({
    provider, model: 'local', sessionId: brandString<SessionId>('test'), messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
    tools: [{ name: 'count', description: 'Count', parameters: { type: 'object', properties: {} } }],
  })) chunks.push(chunk)
  expect(request).toHaveBeenCalledTimes(1)
  const last = chunks.at(-1)
  if (last?.type !== 'finish' || last.reason.kind !== 'error') throw new Error('Expected an error finish')
  return last.reason.failure.code
}

it('retains the local SSE error code after a reasoning-only prefix', async () => {
  expect(await terminal([frame({ reasoning_content: '예시' }), invalid('invalid_tool_call')])).toBe('OMLX_INVALID_TOOL_CALL')
  expect(await terminal([invalid('incomplete_tool_call')])).toBe('OMLX_INCOMPLETE_TOOL_CALL')
})

it('keeps mixed results out of automatic recovery', async () => {
  const call = { index: 0, id: 'call_1', type: 'function', function: { name: 'count', arguments: '{}' } }
  expect(await terminal([frame({ tool_calls: [call] }), invalid('invalid_tool_call')])).toBe('OMLX_PARTIAL_TOOL_CALL')
  expect(await terminal([frame({ content: 'answer' }), invalid('invalid_tool_call')])).toBe('OMLX_PARTIAL_TOOL_CALL')
})

it('leaves other error codes, providers and endpoints alone', async () => {
  expect(await terminal([invalid('other_error')])).toBe('PI_AI_ERROR')
  expect(await terminal([invalid('invalid_tool_call')], 'elsewhere')).toBe('PI_AI_ERROR')
  expect(await terminal([invalid('invalid_tool_call')], 'omlx', 'https://example.invalid/v1')).toBe('PI_AI_ERROR')
})
