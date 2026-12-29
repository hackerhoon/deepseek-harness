import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

const root = resolve(import.meta.dirname, '../..')
const { chromium } = createRequire(join(root, 'apps/web/package.json'))('playwright')
const executablePath = [process.env.DSH_PLAYWRIGHT_EXECUTABLE_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', chromium.executablePath()].find(p => p && existsSync(p))

// This isolated profile never contacts the user's model, and deliberately breaks the first JSON reply.
const mock = `export const name = 'recovery-fixture'
export function apply(ctx) {
  const original = globalThis.fetch
  let count = 0, workRequests = 0
  globalThis.fetch = async (url, init) => {
    if (String(url) !== 'http://127.0.0.1:8000/v1/chat/completions') throw new Error('unexpected request')
    const body = JSON.parse(init.body)
    if (body.tools?.length !== 1 || body.tools[0].function?.name !== 'present_draft') {
      console.log('AGENT_REQUEST')
      if (!body.tools?.length || !body.stream) return Response.json({}, { status: 400 })
      if (!body.response_format && !body.structured_outputs && !body.guided_grammar) console.log('ORDINARY_TOOL_SCHEMA')
      const records = ++workRequests === 1
        ? [{ error: { message: 'Synthetic tool JSON failure', type: 'server_error', code: 'invalid_tool_call' } }]
        : [{ choices: [{ index: 0, delta: { role: 'assistant', content: 'Recovered work OK' }, finish_reason: null }] },
          { choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }]
      const newline = String.fromCharCode(10, 10)
      const data = records.map(value => 'data: ' + JSON.stringify(value) + newline).join('') + 'data: [DONE]' + newline
      return new Response(data, { headers: { 'content-type': 'text/event-stream' } })
    }
    console.log('DRAFT_REQUEST')
    const args = ++count === 1 ? '{' : JSON.stringify({ text: 'Recovered preview OK' })
    const fn = { name: 'present_draft', arguments: args }
    return Response.json({ choices: [{ finish_reason: 'tool_calls',
      message: { role: 'assistant', tool_calls: [{ type: 'function', function: fn }] } }] })
  }
  ctx.effect(() => () => { globalThis.fetch = original })
}`

async function host(home, counts) {
  const child = spawn(process.execPath, [join(root, 'apps/cli/lib/bin.js'), '--profile', 'web',
    '--patch', join(root, 'companion/korea.patch.yml'), '--patch', join(root,'apps/web/tests/pin-browse-picker.overlay.yml'), '--patch', join(home, 'fixture.yml'),
    '--no-open', '--host', '127.0.0.1', '--port', '0'], { cwd: home, stdio: ['pipe', 'pipe', 'ignore'],
    env: { HOME: home, PATH: process.env.PATH, LANG: 'en_US.UTF-8', DSH_HOME: join(home, 'state'),
      DSH_TELEMETRY_DISABLED: '1', DSH_OMLX_MODEL: 'fixture', DSH_OMLX_API_KEY: 'fixture' } })
  const closed = once(child, 'close')
  const ready = Promise.withResolvers()
  const lines = createInterface({ input: child.stdout })
  lines.on('line', line => {
    if (line.startsWith('dsh web: http://127.0.0.1:')) ready.resolve(line.slice('dsh web: '.length).trim())
    if (line === 'DRAFT_REQUEST') counts.drafts++
    if (line === 'AGENT_REQUEST') counts.agents++
    if (line === 'ORDINARY_TOOL_SCHEMA') counts.toolSchemas = (counts.toolSchemas ?? 0) + 1
  })
  const stop = async () => {
    lines.close()
    if (child.exitCode === null && !child.signalCode) child.kill('SIGTERM')
    await Promise.race([closed, delay(6000, null, { ref: false })])
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
    await closed
  }
  const url = await Promise.race([ready.promise, closed.then(() => null), delay(35000, null, { ref: false })])
  if (!url) { await stop(); throw new Error('isolated Web server did not start') }
  return { url, stop }
}

test('built-in tool JSON recovery works automatically without a composer toggle',
  { timeout: 150000, skip: !executablePath && 'Set DSH_PLAYWRIGHT_EXECUTABLE_PATH' }, async t => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-recovery-ui-'))
    await writeFile(join(home, 'fixture.mjs'), mock)
    await writeFile(join(home, 'fixture.yml'), '- id: cua-macos\n  disabled: true\n- insert:\n    - id: recovery-fixture\n      name: ./fixture.mjs\n')
    const counts = { drafts: 0, agents: 0 }
    let server, browser
    t.after(async () => {
      for (const page of browser?.contexts().flatMap(context => context.pages()) ?? []) {
        if (t.failed) console.log((await page.locator('body').innerText()).slice(-300))
      }
      await server?.stop()
      await rm(home, { recursive: true, force: true })
      if (browser) await Promise.race([browser.close(), delay(5000, null, { ref: false })])
    })
    server = await host(home, counts)
    browser = await chromium.launch({ executablePath })
    const client = async (mobile = false) => {
      const page = await browser.newPage({ locale: 'ko-KR', isMobile: mobile, hasTouch: mobile,
        viewport: mobile ? { width: 375, height: 786 } : { width: 1250, height: 810 } })
      page.setDefaultTimeout(12000)
      await page.goto(server.url, { waitUntil: 'domcontentloaded' })
      const welcome = page.getByRole('button', { name: '계속', exact: true }).first()
      await page.locator('[data-composer-input]').first().waitFor()
      await welcome.waitFor({ timeout: 3500 }).catch(error => {
        if (error.name !== 'TimeoutError') throw error
      })
      if (await welcome.isVisible()) await welcome.click()
      return page
    }
    const input = page => page.locator('[data-composer-input][contenteditable=true]').first()
    const desktop = await client()
    assert.equal(await desktop.getByRole('switch', { name: '자동 복구' }).count(), 0)
    assert.equal(await desktop.getByRole('combobox', { name: '복구 방식' }).count(), 0)
    await input(desktop).click()
    await desktop.keyboard.insertText('문서 목차를 정리해 줘.')
    await input(desktop).press('Enter')
    await desktop.getByText('Recovered work OK', { exact: true }).first().waitFor()
    assert.deepEqual(counts, { drafts: 0, agents: 2, toolSchemas: 2 })
    await desktop.close()
  })
