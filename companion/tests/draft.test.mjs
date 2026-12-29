import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import * as Draft from '../draft.mjs'

const require = createRequire(new URL('../../packages/interaction/commands/package.json', import.meta.url))
const dependency = name => import(pathToFileURL(require.resolve('@deepseek-ai/' + name)))
const { Context } = await dependency('cordis')
const { default: Store } = await dependency('dsh-session-store')
const { default: Commands } = await import('../../packages/interaction/commands/lib/index.js')
const { default: Projections } = await import('../../packages/session/session-projection/lib/index.js')
const { provideWorkingDirectoryFixture, createLiveSession, MemorySessionDataService, checkpointRowsOf, restoreCheckpoint } = await dependency('dsh-agent-loop-testkit')
const { createScope } = await dependency('dsh-scope')

const json = (value, status = 200) => new Response(JSON.stringify(value), { status })
const call = (args, name = 'present_draft') => ({ type: 'function', function: { name, arguments: args } })
const result = (...calls) => json({ choices: [{ finish_reason: 'tool_calls', message: { role: 'assistant', tool_calls: calls } }] })
const valid = () => result(call(JSON.stringify({ text: '첫 줄\n"둘째" 줄' })))

async function mount(t, config = {}, cwd) {
  const ctx = new Context()
  t.after(() => ctx.fiber.dispose())
  await ctx.plugin(Store)
  await ctx.plugin(MemorySessionDataService)
  await ctx.plugin(Projections)
  await ctx.plugin(Commands)
  const plugin = await ctx.plugin(Draft, config)
  await plugin.await()
  if (cwd) provideWorkingDirectoryFixture(ctx, cwd)
  const session = await createLiveSession(ctx, { id: 'draft-session', meta: { cwd } })
  const agent = { id: session.id, session }
  await ctx.plugin(Object.assign(inner => { createScope(inner, agent) }, { inject: ['commands'] }))
  const history = () => session.snapshotEvents().filter(e => e.type.startsWith('command/')).map(e => [e.type, e.data])
  const run = async (line = '/draft doc 봄 행사 안내', controller = new AbortController()) =>
    (await ctx.commands.execute(agent, line, [], controller.signal)).result
  assert.equal(ctx.commands.list(agent).filter(x => x.name === 'draft').length, 1)
  return { ctx, agent, plugin, run, history }
}

function fixture(t, ...responses) {
  const requests = []
  const old = { ...process.env }
  process.env.DSH_OMLX_MODEL = 'local-test-model'
  process.env.DSH_OMLX_API_KEY = 'test-only'
  t.after(() => {
    for (const k of ['DSH_OMLX_MODEL', 'DSH_OMLX_API_KEY']) {
      if (old[k] == null) delete process.env[k]
      else process.env[k] = old[k]
    }
  })
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'http://127.0.0.1:8000/v1/chat/completions')
    assert.equal(init.redirect, 'error')
    const req = JSON.parse(init.body)
    assert.equal(req.stream, false)
    assert.equal(req.model, 'local-test-model')
    assert.equal(req.reasoning_effort, 'high')
    assert.deepEqual(req.tools.map(t => t.function.name), ['present_draft'])
    assert.equal(req.messages.length, 2)
    requests.push(req)
    return responses.shift()(init)
  })
  return requests
}

test('a malformed argument retries only generation and persists one outcome', async t => {
  const calls = fixture(t, () => result(call('{"text" "private broken reply"}')), valid)
  const { run, history } = await mount(t)
  const res = await run()
  assert.equal(res.kind, 'success')
  assert.equal(calls.length, 2)
  assert.equal(calls[1].messages[1].content, '봄 행사 안내')
  assert.doesNotMatch(JSON.stringify(calls[1]), /private broken reply/)
  assert.match(res.text, /첫 줄\n"둘째" 줄/)
  assert.match(res.text, /JSON 구문 오류 → 재시도 1 성공/)
  const events = history()
  assert.deepEqual(events.map(e => e[0]), ['command/run', 'command/done'])
  assert.equal(events[0][1].commandId, events[1][1].commandId)
  assert.equal(events[0][1].args, ' doc 봄 행사 안내')
  assert.equal(events[1][1].text, res.text)
  assert.doesNotMatch(JSON.stringify(events), /private broken reply|test-only/)
})

test('oMLX structured errors may recover on the final attempt', async t => {
  const errors = ['invalid_tool_call', 'incomplete_tool_call'].map(code => () => json({ error: { code } }, 500))
  const calls = fixture(t, ...errors, valid)
  const { run } = await mount(t)
  const res = await run('/draft code 날짜 정렬 함수')
  assert.equal(res.kind, 'success')
  assert.equal(calls.length, 3)
  assert.match(res.text, /도구 인수 JSON 형식 오류.*인수 누락.*재시도 2 성공/)
})

test('unchanged invalid output stops early and the next draft is independent', async t => {
  const broken = () => result(call('{"text"'))
  const calls = fixture(t, broken, broken, valid)
  const { run, history } = await mount(t)
  const res = await run()
  assert.equal(res.kind, 'error')
  assert.match(res.text, /동일한 오류/)
  assert.equal(calls.length, 2)
  assert.equal((await run('/draft 문서 다른 요청')).kind, 'success')
  assert.equal(calls[2].messages[1].content, '다른 요청')
  assert.equal(history().length, 4)
})

test('different malformed responses stop at the hard limit and keep the input', async t => {
  const calls = fixture(t, () => new Response('{'), () => result(call('{}')), () => result(call('{"text":" "}')), valid)
  const { run, history } = await mount(t)
  const res = await run('/draft 코드 예시')
  assert.equal(calls.length, 3)
  assert.equal(res.kind, 'error')
  assert.match(res.text, /구문 오류.*형식 불일치.*비어 있음.*한도 도달/)
  assert.equal(history()[0][1].args, ' 코드 예시')
  assert.equal(history()[1][1].kind, 'error')
})

for (const [label, response] of [
  ['unauthorized', () => json({ error: { code: 'invalid_tool_call' } }, 401)],
  ['rate limit', () => new Response('slow down', { status: 429 })],
  ['connection lost', () => { throw new TypeError('private detail') }],
  ['another tool', () => result(call('{}', 'other'))],
  ['multiple deliveries', () => result(call('{}'), call('{}'))],
  ['ambiguous delivery', () => json({ error: { code: 'invalid_tool_call' }, choices: [{}] }, 500)],
  ['output limit', () => json({ choices: [{ finish_reason: 'length' }] })],
  ['refusal', () => json({ choices: [{ finish_reason: 'stop', message: { role: 'assistant', refusal: 'no' } }] })],
  ['oversize envelope', () => new Response('x'.repeat(512 * 1024 + 1))],
]) {
  test(label + ' never triggers a second request', async t => {
    const calls = fixture(t, response, valid)
    const { run } = await mount(t)
    const res = await run()
    assert.equal(res.kind, 'error')
    assert.equal(calls.length, 1)
    assert.doesNotMatch(res.text, /private detail|test-only/)
  })
}

test('a second command cannot duplicate an in-flight draft', async t => {
  const pending = Promise.withResolvers()
  const started = Promise.withResolvers()
  const calls = fixture(t, () => { started.resolve(); return pending.promise })
  const { run } = await mount(t)
  const first = run()
  await started.promise
  assert.match((await run()).text, /이미/)
  pending.resolve(valid())
  assert.equal((await first).kind, 'success')
  assert.equal(calls.length, 1)
})

test('user cancellation stops generation without retry', async t => {
  const started = Promise.withResolvers()
  const calls = fixture(t, ({ signal }) => new Promise((resolve, reject) => {
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    started.resolve()
  }))
  const { run, history } = await mount(t)
  const cancel = new AbortController()
  const first = run('/draft doc 요약', cancel)
  await started.promise
  cancel.abort()
  await assert.rejects(first)
  assert.equal(calls.length, 1)
  assert.equal(history().at(-1)[1].kind, 'error')
})

test('bad input and missing configuration never contact a provider', async t => {
  const calls = fixture(t, valid)
  const { run } = await mount(t)
  for (const line of ['/draft', '/draft run_code abc', '/draft doc ' + 'x'.repeat(65537)]) {
    assert.equal((await run(line)).kind, 'error')
  }
  delete process.env.DSH_OMLX_MODEL
  assert.equal((await run()).kind, 'error')
  assert.equal(calls.length, 0)
})

test('removing and reloading the plugin releases its command', async t => {
  fixture(t, valid)
  const { ctx, agent, plugin, run } = await mount(t)
  await plugin.dispose()
  assert.equal(ctx.commands.find(agent, 'draft'), undefined)
  const replacement = await ctx.plugin(Draft)
  await replacement.await()
  assert.equal((await run()).kind, 'success')
})

test('a single deadline cancels the HTTP request and leaves a visible failure', async t => {
  const calls = fixture(t, ({ signal }) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(valid()), 5000)
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(signal.reason) }, { once: true })
  }), valid)
  const { run, history } = await mount(t, { deadlineMs: 1000 })
  const res = await run()
  assert.equal(res.kind, 'error')
  assert.match(res.text, /시간 초과/)
  assert.equal(calls.length, 1)
  assert.equal(history().length, 2)
  assert.equal((await run()).kind, 'success')
})

test('zero retries is respected and out-of-range settings fail at registration', async t => {
  const calls = fixture(t, () => result(call('not JSON')), valid)
  const { run } = await mount(t, { retries: 0 })
  assert.equal((await run()).kind, 'error')
  assert.equal(calls.length, 1)
  assert.throws(() => Draft.apply({}, { retries: 6 }), RangeError)
  assert.throws(() => Draft.apply({}, { retries: -1 }), RangeError)
  assert.throws(() => Draft.apply({}, { deadlineMs: 0 }), RangeError)
})

test('plugin shutdown cancels a pending request and prevents late publication', async t => {
  const started = Promise.withResolvers()
  const calls = fixture(t, ({ signal }) => new Promise(resolve => {
    signal.addEventListener('abort', () => resolve(valid()), { once: true })
    started.resolve()
  }))
  const { plugin, run, history } = await mount(t)
  const request = run()
  await started.promise
  await plugin.dispose()
  const res = await request
  assert.equal(res.kind, 'error')
  assert.match(res.text, /취소/)
  assert.equal(calls.length, 1)
  assert.equal(history().at(-1)[1].kind, 'error')
})

test('automatic preview is opt-in, durable, scoped and idempotent across clients', async t => {
  const requests = fixture(t, () => result(call('{')), valid)
  const { ctx, agent, run } = await mount(t)
  const other = await createLiveSession(ctx, { id: 'second-session' })
  const enabled = session => ctx.sessionProjections.getProjections(session).values.draftRecovery
  const changes = () => agent.session.snapshotEvents().filter(e => e.type === 'plugin:korea-draft/recovery')
  assert.equal(enabled(agent.session), false)
  assert.equal((await run('/draft auto 첫 메시지')).kind, 'error')
  assert.equal((await run('/recovery maybe')).kind, 'error')
  assert.equal(changes().length, 0)
  assert.equal((await run('/recovery on')).kind, 'success')
  assert.equal((await run('/recovery on')).kind, 'success')
  assert.match((await run('/recovery status')).text, /켜짐/)
  assert.equal(enabled(agent.session), true)
  assert.equal(enabled(other), false)
  assert.equal(changes().length, 1)
  const response = await run('/draft auto 한 줄 요약\n오늘도 좋은 날')
  assert.equal(response.kind, 'success')
  assert.match(response.text, /재시도 1 성공/)
  assert.equal((await run('/recovery off')).kind, 'success')
  assert.equal(enabled(agent.session), false)
  assert.equal(changes().length, 2)
  assert.equal((await run('/draft auto 다른 기기의 이전 요청')).kind, 'error')
  assert.deepEqual(requests.map(req => req.messages[1].content), ['한 줄 요약\n오늘도 좋은 날', '한 줄 요약\n오늘도 좋은 날'])
  assert.equal(agent.session.snapshotEvents().filter(e => e.type === 'turn/start').length, 0)
})

test('checkpoint, replay, fork and suffix restore the last explicit choice without generation', async t => {
  const requests = fixture(t)
  const { agent: { session }, ctx, run } = await mount(t)
  const replay = (rows, id = session.id) => restoreCheckpoint(ctx, rows, {
    header: { ...session.header, id }, events: session.snapshotEvents(),
    inheritedEventCount: 0, eventState: 'detached',
  }).snapshot.values.draftRecovery
  await run('/recovery on')
  const rows = checkpointRowsOf(ctx, session)
  assert.equal(replay(rows), true)
  assert.equal(replay({}), true)
  assert.equal(replay({ draftRecovery: { ...rows.draftRecovery, ver: 0 } }), true)
  assert.equal(replay({}, 'fresh-fork'), false)
  await run('/recovery off')
  assert.equal(replay(rows), false)
  assert.equal(replay({}), false)
  assert.equal(requests.length, 0)
})

test('a concurrent operation or running turn cannot change the mode or start a second draft', async t => {
  const started = Promise.withResolvers()
  const finish = Promise.withResolvers()
  const calls = fixture(t, async () => { started.resolve(); await finish.promise; return valid() })
  const { agent, run } = await mount(t)
  agent.status = 'running'
  assert.equal((await run('/recovery on')).kind, 'error')
  agent.status = 'idle'
  assert.equal((await run('/recovery on')).kind, 'success')
  const inFlight = run('/draft auto 코드 예제')
  await started.promise
  try {
    assert.equal((await run('/recovery off')).kind, 'error')
    assert.equal((await run('/draft auto 두 번째')).kind, 'error')
  } finally { finish.resolve() }
  assert.equal((await inFlight).kind, 'success')
  assert.equal(calls.length, 1)
  assert.equal((await run('/recovery off')).kind, 'success')
})

test('the retry count persists per conversation, including zero and reset, without enabling recovery', async t => {
  const calls = fixture(t, () => result(call('{')), valid)
  const { agent, ctx, run } = await mount(t)
  const other = await createLiveSession(ctx, { id: 'limit-other' })
  const view = session => ctx.sessionProjections.getProjections(session).values
  assert.equal(view(agent.session).draftRetryLimit, 2)
  assert.equal((await run('/recovery retries 5')).kind, 'success')
  assert.equal(view(agent.session).draftRecovery, false)
  assert.equal(view(agent.session).draftRetryLimit, 5)
  assert.equal(view(other).draftRetryLimit, 2)
  for (const bad of ['6', '-1', '2.5', '2x', '01']) {
    assert.equal((await run('/recovery retries ' + bad)).kind, 'error')
  }
  const rows = checkpointRowsOf(ctx, agent.session)
  const restore = (id, data) => restoreCheckpoint(ctx, data, { header: { ...agent.session.header, id },
    events: agent.session.snapshotEvents(), inheritedEventCount: 0, eventState: 'detached' }).snapshot.values.draftRetryLimit
  assert.equal(restore(agent.session.id, rows), 5)
  assert.equal(restore(agent.session.id, {}), 5)
  assert.equal(restore('fork', {}), 2)
  await run('/recovery on')
  agent.status = 'running'
  assert.equal((await run('/recovery retries 0')).kind, 'error')
  agent.status = 'idle'
  await run('/recovery retries 0')
  await run('/recovery retries 0')
  assert.equal(view(agent.session).draftRetryLimit, 0)
  assert.equal(agent.session.snapshotEvents().filter(e => e.type === 'plugin:korea-draft/retry-limit').length, 2)
  assert.equal((await run('/draft auto 행사를 소개해 줘')).kind, 'error')
  assert.equal(calls.length, 1)
  await run('/recovery retries default')
  assert.equal(view(agent.session).draftRetryLimit, 2)
})

test('work settings survive checkpoint and suffix replay, stay separate from previews and do not cross forks', async t => {
  const requests = fixture(t)
  const { ctx, agent, run } = await mount(t, {}, process.cwd())
  agent.status = 'running'
  assert.equal((await run('/recovery work')).kind, 'error')
  agent.status = 'idle'
  assert.equal((await run('/recovery work')).kind, 'success')
  const session = agent.session
  const rows = checkpointRowsOf(ctx, session)
  const replay = (data, id = session.id) => restoreCheckpoint(ctx, data, {
    header: { ...session.header, id }, events: session.snapshotEvents(), inheritedEventCount: 0, eventState: 'detached',
  }).snapshot.values.workRecovery
  assert.equal(replay(rows), true)
  assert.equal(replay({}), true)
  assert.equal(replay({ workRecovery: { ...rows.workRecovery, ver: 0 } }), true)
  assert.equal(replay({}, 'fresh-fork'), false)
  const command = action => run('/recovery ' + action)
  await command('off')
  assert.equal(replay(rows), false)
  assert.equal(replay({}), false)
  assert.equal((await command('work')).kind, 'success')
  assert.equal(replay(rows), true)
  assert.equal(requests.length, 0)
  await command('on')
  assert.equal(replay(rows), false)
  assert.equal(ctx.sessionProjections.getProjections(session).values.draftRecovery, true)
  assert.equal(requests.length, 0)
})
