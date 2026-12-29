import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { zstdDecompressSync } from 'node:zlib'

const run = promisify(execFile)
const root = resolve(import.meta.dirname, '../..')
const bin = join(root, 'apps/cli/lib/bin.js')
const overlay = join(root, 'companion/korea.patch.yml')

// An isolated CLI fixture records only the number of calls and returns one SSE answer.
const fixture = String.raw`
import { appendFileSync } from 'node:fs'
globalThis.fetch = async (url, init) => {
  if (String(url) !== 'http://127.0.0.1:8000/v1/chat/completions') throw Error('Unexpected request')
  const request = JSON.parse(init.body)
  appendFileSync(process.env.REQUESTS, request.tools?.length ? 'work\n' : 'auxiliary\n')
  const answer = {
    id: 'test', model: request.model, object: 'chat.completion.chunk',
    choices: [{ index: 0, delta: { role: 'assistant', content: '완료' }, finish_reason: 'stop' }],
  }
  return new Response('data: ' + JSON.stringify(answer) + '\n\ndata: [DONE]\n\n', {
    headers: { 'Content-Type': 'text/event-stream' },
  })
}
`

test('the Korean overlay uses the first user message once and sends no title request on resume', async t => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-first-message-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const state = join(home, 'state')
  const requests = join(home, 'requests')
  const preload = join(home, 'fixture.mjs')
  await writeFile(preload, fixture)
  const opts = {
    cwd: home, timeout: 30000,
    env: {
      HOME: home, PATH: process.env.PATH, LANG: 'en_US.UTF-8', DSH_HOME: state,
      DSH_TELEMETRY_DISABLED: '1', DSH_OMLX_MODEL: 'local-test', DSH_OMLX_API_KEY: 'fixture',
      DSH_STUDIO_DOCUMENTS: home, REQUESTS: requests,
    },
  }
  const web = await run(process.execPath, [bin, '--profile', 'web', '--patch', overlay, '--dump-config'], opts)
  assert.match(web.stdout, /^- id: session-title-llm\n(?: .+\n)*  disabled: true$/m)
  const turn = async (message, sessionId) => {
    const { stdout } = await run(process.execPath, [
      '--import', preload, bin, '--profile', 'headless', '--patch', overlay, '--json',
      '--permission-mode', 'read-only', '--approval-policy', 'never',
      ...(sessionId ? ['--session-id', sessionId] : []), message,
    ], opts)
    const last = JSON.parse(stdout.trim().split('\n').at(-1))
    assert.equal(last.type, 'final')
    assert.equal(last.text, '완료')
    return last.sessionId
  }
  const id = await turn('한글    문서\n저장 버튼 모양을 바꾸고 확인해 주세요')
  assert.equal(await turn('이제 다른 내용으로 넘어갈게요', id), id)
  assert.equal(await readFile(requests, 'utf8'), 'work\nwork\n')
  const dir = join(state, 'sessions')
  const files = (await readdir(dir, { recursive: true })).filter(file => file.endsWith('.jsonl.zstd'))
  assert.equal(files.length, 1)
  const events = zstdDecompressSync(await readFile(join(dir, files[0]))).toString().trim().split('\n').map(s => JSON.parse(s))
  assert.deepEqual(events.filter(e => e.type === 'session/title').map(e => [e.data.source.kind, e.data.title]),
    [['fallback', '한글 문서 저장 버튼 모양을 바꾸고 확인해']])
})
