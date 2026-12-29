import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'

// The CLI loads this fixture after the real Korean overlay in an isolated Web profile.
const probe = String.raw`export const inject = ['commands']
export const name = 'draft-test-observer'
export function apply(ctx) {
  const events = []
  const agent = { id: 'fixture', session: {
    header: { id: 'fixture' }, inheritedEventCount: 0,
    get seq() { return events.length },
    snapshotEvents() { return events.map(([type, data], seq) => ({ seq, type, data })) },
    append(type, data) {
      events.push([type, data])
      return { seq: events.length - 1 }
    }
  } }
  let started = false
  const inspect = async () => {
    if (started || !ctx.commands.find(agent, 'draft')) return
    started = true
    const original = globalThis.fetch
    let attempts = 0
    globalThis.fetch = async (endpoint, init) => {
      if (endpoint !== 'http://127.0.0.1:8000/v1/chat/completions') throw new TypeError('no external traffic')
      if (JSON.parse(init.body).tools[0].function.name !== 'present_draft') throw new TypeError('unexpected output')
      attempts++
      if (attempts === 1) return Response.json({ error: { code: 'invalid_tool_call' } }, { status: 500 })
      const fn = { name: 'present_draft', arguments: JSON.stringify({ text: '회의 안내' }) }
      return Response.json({ choices: [{ finish_reason: 'tool_calls',
        message: { role: 'assistant', tool_calls: [{ type: 'function', function: fn }] } }] })
    }
    try {
      await ctx.commands.execute(agent, '/draft doc 회의 공지', [], AbortSignal.timeout(5000))
      const records = events.map(([type, data]) => {
        const { commandId, ...rest } = data
        return [type, rest]
      })
      const paired = events[0][1].commandId === events[1][1].commandId
      console.log('DRAFT_TEST=' + JSON.stringify({ records, paired, attempts }))
    } finally {
      globalThis.fetch = original
    }
  }
  ctx.on('commands/change', inspect)
  return inspect()
}
`

test('built Web profile exposes /draft with one recorded result after recovery', { timeout: 45000 }, async t => {
  const root = resolve(import.meta.dirname, '../..')
  const home = await mkdtemp(join(tmpdir(), 'dsh-draft-test-'))
  t.after(() => rm(home, { recursive: true }))
  await writeFile(join(home, 'observer.mjs'), probe)
  const patch = join(home, 'observer.yml')
  await writeFile(patch, '- id: cua-macos\n  disabled: true\n- insert:\n    - id: draft-test-observer\n      name: ./observer.mjs\n')
  const child = spawn(process.execPath, [join(root, 'apps/cli/lib/bin.js'), '--profile', 'web',
    '--patch', join(root, 'companion/korea.patch.yml'), '--patch', join(root, 'apps/web/tests/pin-browse-picker.overlay.yml'), '--patch', patch, '--no-open', '--host', '127.0.0.1', '--port', '0'], {
    cwd: home,
    env: { HOME: home, PATH: process.env.PATH, LANG: 'en_US.UTF-8', DSH_HOME: join(home, 'state'),
      DSH_TELEMETRY_DISABLED: '1', DSH_OMLX_MODEL: 'fixture', DSH_OMLX_API_KEY: 'fixture' },
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const closed = once(child, 'close')
  const lines = createInterface({ input: child.stdout })
  const ready = Promise.withResolvers()
  let snapshot
  let listening = false
  lines.on('line', line => {
    if (line.startsWith('DRAFT_TEST=')) snapshot = line.slice('DRAFT_TEST='.length)
    if (line.startsWith('dsh web:')) listening = true
    if (listening && snapshot) ready.resolve()
  })
  try {
    await Promise.race([ready.promise, closed, delay(30000, null, { ref: false })])
    assert.ok(listening && snapshot, 'the web server and command observer must both start')
    assert.deepEqual(JSON.parse(snapshot), {
      paired: true, attempts: 2,
      records: [
        ['command/run', { name: 'draft', args: ' doc 회의 공지', source: { kind: 'user' } }],
        ['command/done', { kind: 'success', text: '회의 안내\n\n[초안 복구] 첫 요청 · 도구 인수 JSON 형식 오류 → 재시도 1 성공' }],
      ],
    })
  } finally {
    lines.close()
    if (child.exitCode === null && !child.signalCode) child.kill('SIGTERM')
    await Promise.race([closed, delay(5000, null, { ref: false })])
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
    await closed
  }
})
