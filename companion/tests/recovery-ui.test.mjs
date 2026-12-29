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

test('desktop and touch clients share recovery on one session and reopen without replay',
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
      // The host publishes its one-time preview notice after the first render.
      await welcome.waitFor({ timeout: 3500 }).catch(error => {
        if (error.name !== 'TimeoutError') throw error
      })
      if (await welcome.isVisible()) await welcome.click()
      return page
    }
    const input = page => page.locator('[data-composer-input][contenteditable=true]').first()
    const toggle = (page, checked) => page.getByRole('switch', { name: '자동 복구', checked }).first()
    const mode = p => p.getByRole('combobox', { name: '복구 방식' }).first()
    const waitMode = async (p, option) => {
      await p.waitForFunction(value => [...document.querySelectorAll('select')].some(el => el.getAttribute('aria-label') === '복구 방식' && el.value === value && !el.disabled), option)
    }
    const limit = p => p.getByRole('combobox', { name: '재시도' }).first()
    const waitValue = async (p, n) => {
      await limit(p).waitFor()
      await p.waitForFunction(value => [...document.querySelectorAll('select')].some(el => el.getAttribute('aria-label') === '재시도' && el.value === value && !el.disabled), String(n))
    }
    const desktop = await client()
    const text = '도서관 독서 모임 공지를 써 줘.'
    await input(desktop).click()
    await desktop.keyboard.insertText(text)
    await toggle(desktop, false).click()
    await toggle(desktop, true).waitFor()
    await waitValue(desktop, 2)
    await limit(desktop).selectOption('4')
    await waitValue(desktop, 4)
    assert.equal(await input(desktop).innerText(), text)
    await input(desktop).press('Enter')
    await desktop.getByText(/재시도 1 성공/).first().waitFor()
    assert.deepEqual(counts, { drafts: 2, agents: 0 })
    const phone = await client(true)
    await toggle(phone, false).waitFor()
    await phone.touchscreen.tap(25, 25)
    await phone.getByText('제목 없음', { exact: true }).first().click()
    await toggle(phone, true).waitFor()
    await waitValue(phone, 4)
    await limit(phone).selectOption('1')
    await waitValue(desktop, 1)
    if (process.env.DSH_COMPOSER_SCREENSHOTS) {
      await phone.screenshot({ path: join(process.env.DSH_COMPOSER_SCREENSHOTS, 'limit-phone.png') })
      await desktop.screenshot({ path: join(process.env.DSH_COMPOSER_SCREENSHOTS, 'limit-desktop.png') })
    }
    await input(phone).click()
    await phone.keyboard.insertText('두 수를 더하는 코드 예제')
    await phone.getByRole('button', { name: '메시지 보내기', exact: true }).last().click()
    await desktop.getByText(/Recovered preview OK/).nth(1).waitFor()
    await toggle(phone, true).click()
    await toggle(desktop, false).waitFor()
    await toggle(phone, false).waitFor()
    // A fresh profile may show the one-time standard-mode guide when switching back.
    const guide = phone.getByRole('button', { name: '닫기', exact: true }).last()
    await guide.waitFor({ timeout: 2500 }).catch(error => {
      if (error.name !== 'TimeoutError') throw error
    })
    if (await guide.isVisible()) await guide.click()
    await toggle(phone, false).click()
    await toggle(desktop, true).waitFor()
    await waitMode(phone, 'preview')
    await mode(phone).selectOption('work')
    await waitMode(desktop, 'work')
    await waitMode(phone, 'work')
    await waitValue(desktop, 1)
    if (process.env.DSH_COMPOSER_SCREENSHOTS) {
      await phone.screenshot({ path: join(process.env.DSH_COMPOSER_SCREENSHOTS, 'work-phone.png') })
    }
    assert.deepEqual(counts, { drafts: 3, agents: 0 })
    await desktop.close()
    await phone.close()
    await server.stop()
    server = await host(home, counts)
    const restored = await client()
    await restored.getByText('제목 없음', { exact: true }).first().click()
    await toggle(restored, true).waitFor()
    await waitValue(restored, 1)
    await restored.getByText(/Recovered preview OK/).nth(1).waitFor()
    await waitMode(restored, 'work')
    assert.deepEqual(counts, { drafts: 3, agents: 0 })
    await input(restored).click()
    await restored.keyboard.insertText('문서 목차를 정리해 줘.')
    await input(restored).press('Enter')
    await restored.getByText('Recovered work OK', { exact: true }).first().waitFor()
    assert.deepEqual(counts, { drafts: 3, agents: 2, toolSchemas: 2 })
    await mode(restored).selectOption('preview')
    await waitMode(restored, 'preview')
    assert.deepEqual(counts, { drafts: 3, agents: 2, toolSchemas: 2 })
  })
