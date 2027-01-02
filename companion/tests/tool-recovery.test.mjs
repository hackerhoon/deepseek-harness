import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { mkdir, mkdtemp, rm, rename, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import * as Draft from '../draft.mjs'
import * as Pi from '../../packages/llm/llm-pi-ai/lib/index.js'
import * as Retry from '../../packages/llm/llm-retry/lib/index.js'
import { createUserMessage } from '../../packages/llm/llm/lib/index.js'
import Commands from '../../packages/interaction/commands/lib/index.js'
import AgentLoop from '../../packages/core/agent-loop/lib/index.js'
import { mountAgentLoopTestDependencies } from '../../packages/test-support/agent-loop-testkit/lib/index.js'
import { defineContentToolFixture } from '../../packages/test-support/tool-testkit/lib/index.js'

const require = createRequire(new URL('../../packages/interaction/commands/package.json', import.meta.url))
const { Context } = await import(pathToFileURL(require.resolve('@deepseek-ai/cordis')))
const frame = (delta, finish_reason = null) => ({ choices: [{ index: 0, delta, finish_reason }] })
const error = code => ({ error: { message: 'Unclassified provider error', type: 'server_error', param: null, code } })
const invalid = error('invalid_tool_call')
const calls = (...ids) => frame({ tool_calls: ids.map((id, index) => ({
  index, id, type: 'function', function: { name: 'count', arguments: JSON.stringify({ id }) },
})) })
const prefix = frame({ reasoning_content: 'sample' })
const done = frame({ content: 'done' }, 'stop')
const four = [calls('a', 'b', 'c', 'd'), frame({}, 'tool_calls')]

async function exercise(t, responses, { external = false, restricted = false, retries = 2, selected } = {}) {
  const temp = await mkdtemp(join(tmpdir(), 'dsh-omlx-retry-'))
  const previous = process.env.HOME
  const oldKey = process.env.DSH_RETRY_FIXTURE
  process.env.HOME = temp
  process.env.DSH_RETRY_FIXTURE = 'fixture'
  const ctx = new Context()
  t.after(async () => {
    await ctx.fiber.dispose()
    if (previous === undefined) delete process.env.HOME
    else process.env.HOME = previous
    if (oldKey === undefined) delete process.env.DSH_RETRY_FIXTURE
    else process.env.DSH_RETRY_FIXTURE = oldKey
    await rm(temp, { recursive: true, force: true })
  })
  const project = join(temp, 'Projects', 'Notes')
  const cwd = external ? project : join(temp, 'Documents', 'deepseek-harness', 'default-workspace')
  await mkdir(cwd, { recursive: true })
  if (restricted) {
    const settings = join(temp, 'Library', 'Application Support', 'DSH Korea')
    await mkdir(settings, { recursive: true })
    const link = join(temp, 'alias')
    await symlink(join(temp, 'Projects'), link)
    await writeFile(join(settings, 'recovery-exclusions.json'), JSON.stringify([link]))
  }
  const requests = []
  const executions = []
  t.mock.method(globalThis, 'fetch', async (input, init) => {
    assert.equal(String(input), 'http://127.0.0.1:8000/v1/chat/completions')
    const records = responses[requests.length] ?? [done]
    requests.push(JSON.parse(init.body))
    const output = records.map(record => 'data: ' + JSON.stringify(record) + '\n\n').join('') + 'data: [DONE]\n\n'
    return new Response(output, { headers: { 'content-type': 'text/event-stream' } })
  })
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(Commands)
  await ctx.plugin(Pi, { providers: { omlx: {
    apiKeyEnv: 'DSH_RETRY_FIXTURE', api: 'openai-completions', baseURL: 'http://127.0.0.1:8000/v1',
    models: [{ id: 'demo', name: 'Demo', contextWindow: 8192 }],
    retryPolicy: { mode: 'normal', backoff: { initialDelayMs: 1, maxDelayMs: 1, jitterRatio: 0 } },
  } } })
  await ctx.plugin(Retry)
  await ctx.plugin(Draft, { retries })
  await ctx.plugin(AgentLoop, {})
  ctx.effect(() => ctx.tools.register(defineContentToolFixture({
    name: 'count', description: 'Count row', parameters: { id: { type: 'string' } },
    async execute() { executions.push(1); return [{ type: 'text', text: 'row counted' }] },
  })))
  const agent = await ctx.agentLoop.create('test-document', { provider: 'omlx', model: 'demo' }, { cwd })
  if (selected !== undefined) {
    const saved = await (await ctx.commands.execute(agent, '/recovery retries ' + selected, [], AbortSignal.timeout(5000))).result
    assert.equal(saved.kind, 'success')
  }
  agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Count four rows' }] }))
  await agent.whenIdle()
  const events = agent.session.snapshotEvents()
  assert.doesNotMatch(JSON.stringify(events), /Automatic recovery/)
  const end = events.findLast(e => e.type === 'turn/end')?.data.reason
  const attempts = events.filter(e => e.type === 'llm/retry').map(e => e.data.step)
  return { requests, executions: executions.length, end, attempts, calls: events.filter(e => e.type === 'tool/call').length }
}

const messageText = message => typeof message.content === 'string'
  ? message.content : message.content.map(part => part.text ?? '').join('')

test('four completed rows stay in history while only the next generation is repeated with a transient hint', async t => {
  const r = await exercise(t, [four, [prefix, invalid], [done]])
  assert.equal(r.end.kind, 'completed', JSON.stringify(r.end))
  assert.equal(r.executions, 4)
  assert.equal(r.calls, 4)
  assert.equal(r.requests.length, 3)
  assert.deepEqual(r.requests[2].messages.slice(0, -1), r.requests[1].messages)
  assert.match(messageText(r.requests[2].messages.at(-1)), /Automatic recovery.*valid JSON/)
  assert.deepEqual(r.attempts, [2])
})

test('repeated JSON failures escalate retry guidance to avoid large run_code blocks', async t => {
  const r = await exercise(t, [[invalid], [invalid], [done]])
  assert.equal(r.end.kind, 'completed', JSON.stringify(r.end))
  assert.equal(r.requests.length, 3)
  assert.deepEqual(r.requests[1].messages.slice(0, -1), r.requests[0].messages)
  assert.deepEqual(r.requests[2].messages.slice(0, -1), r.requests[0].messages)
  assert.match(messageText(r.requests[1].messages.at(-1)), /single quotes/)
  assert.match(messageText(r.requests[2].messages.at(-1)), /failed repeatedly.*direct tools/)
  assert.deepEqual(r.attempts, [1, 1])
})

test('a local external project recovers automatically without any opt-in toggle', async t => {
  const r = await exercise(t, [four, [prefix, invalid], [done]], { external: true })
  assert.equal(r.end.kind, 'completed', JSON.stringify(r.end))
  assert.equal(r.executions, 4)
  assert.equal(r.calls, 4)
  assert.equal(r.requests.length, 3)
  assert.deepEqual(r.requests[2].messages.slice(0, -1), r.requests[1].messages)
  assert.match(messageText(r.requests[2].messages.at(-1)), /Automatic recovery/)
  assert.deepEqual(r.attempts, [2])
})

test('a local external project recovers even if a legacy recovery-exclusions file exists', async t => {
  const r = await exercise(t, [four, [prefix, invalid], [done]], { external: true, restricted: true })
  assert.equal(r.end.kind, 'completed', JSON.stringify(r.end))
  assert.equal(r.executions, 4)
  assert.equal(r.calls, 4)
  assert.equal(r.requests.length, 3)
  assert.deepEqual(r.requests[2].messages.slice(0, -1), r.requests[1].messages)
  assert.match(messageText(r.requests[2].messages.at(-1)), /Automatic recovery/)
  assert.deepEqual(r.attempts, [2])
})

test('a local external project stops when a retry asks for a previous operation', async t => {
  const repeated = calls('a')
  repeated.choices[0].delta.tool_calls[0].id = 'new-id'
  const r = await exercise(t, [four, [invalid], [repeated, frame({}, 'tool_calls')]], { external: true })
  assert.equal(r.end.error?.code, 'OMLX_DUPLICATE_TOOL_CALL')
  assert.equal(r.executions, 4)
  assert.equal(r.calls, 4)
})

test('a retry that repeats a completed operation is rejected before dispatch', async t => {
  const r = await exercise(t, [four, [invalid], [calls('a'), frame({}, 'tool_calls')], [done]])
  assert.equal(r.end.error?.code, 'OMLX_DUPLICATE_TOOL_CALL')
  assert.equal(r.executions, 4)
  assert.equal(r.calls, 4)
})

test('preamble assistant text before a failed tool call still recovers automatically', async t => {
  const r = await exercise(t, [[frame({ content: '진행하겠습니다.' }), invalid], [done]])
  assert.equal(r.end.kind, 'completed', JSON.stringify(r.end))
  assert.equal(r.executions, 0)
  assert.equal(r.requests.length, 2)
  assert.deepEqual(r.attempts, [1])
})

for (const [label, sequence, settings, expected, count] of [
  ['external partial delivery', [[calls('a'), invalid]], { external: true }, 'OMLX_PARTIAL_TOOL_CALL', 1],
  ['external one retry', [[invalid], [invalid]], { external: true, selected: 1 }, 'OMLX_INVALID_TOOL_CALL', 2],
  ['external retries disabled', [[invalid]], { external: true, selected: 0 }, 'OMLX_INVALID_TOOL_CALL', 1],
  ['partial delivery', [[calls('a'), invalid]], {}, 'OMLX_PARTIAL_TOOL_CALL', 1],
  ['unknown error', [[error('different')]], {}, 'PI_AI_ERROR', 1],
  ['exhausted', [[invalid], [error('incomplete_tool_call')], [invalid]], {}, 'OMLX_INVALID_TOOL_CALL', 3],
  ['session disables extras', [[invalid]], { selected: 0 }, 'OMLX_INVALID_TOOL_CALL', 1],
  ['session limits extras to one', [[invalid], [invalid]], { selected: 1 }, 'OMLX_INVALID_TOOL_CALL', 2],
  ['session allows five extras', Array.from({ length: 6 }, () => [invalid]), { selected: 5 }, 'OMLX_INVALID_TOOL_CALL', 6],
  ['zero budget', [[invalid]], { retries: 0 }, 'OMLX_INVALID_TOOL_CALL', 1],
]) {
  test(label, async t => {
    const r = await exercise(t, sequence, settings)
    assert.equal(r.end.error?.code, expected, JSON.stringify(r.end))
    assert.equal(r.executions, 0)
    assert.equal(r.requests.length, count)
    assert.equal(r.attempts.length, count - 1)
  })
}
