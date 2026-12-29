import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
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

// All input and storage are synthetic. Fail closed on any attempted model call.
const mock = `export function apply(ctx) {
  const original = globalThis.fetch
  globalThis.fetch = async () => { console.log('UNEXPECTED_FETCH'); throw new Error('unexpected fetch') }
  ctx.effect(() => () => { globalThis.fetch = original })
}`

async function host(home, counts) {
  const child = spawn(process.execPath, [join(root, 'apps/cli/lib/bin.js'), '--profile', 'web',
    '--patch', join(root, 'companion/korea.patch.yml'), '--patch', join(root, 'apps/web/tests/pin-browse-picker.overlay.yml'), '--patch', join(home, 'fixture.yml'),
    '--no-open', '--host', '127.0.0.1', '--port', '0'], { cwd: home, stdio: ['pipe', 'pipe', 'ignore'],
    env: { HOME: home, PATH: process.env.PATH, LANG: 'en_US.UTF-8', DSH_HOME: join(home, 'state'),
      DSH_TELEMETRY_DISABLED: '1', DSH_OMLX_MODEL: 'fixture', DSH_OMLX_API_KEY: 'fixture' } })
  const closed = once(child, 'close')
  const ready = Promise.withResolvers()
  const lines = createInterface({ input: child.stdout })
  lines.on('line', line => {
    if (line.startsWith('dsh web: http://127.0.0.1:')) ready.resolve(line.slice('dsh web: '.length).trim())
    if (line === 'UNEXPECTED_FETCH') counts.requests++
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

test('Add a folder alongside a file on desktop and touch without switching workspaces',
  { timeout: 110000, skip: !executablePath && 'Set DSH_PLAYWRIGHT_EXECUTABLE_PATH' }, async t => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-folder-picker-'))
    let server, browser
    t.after(async () => {
      try {
        await browser?.close()
      } finally {
        try {
          await server?.stop()
        } finally {
          await rm(home, { recursive: true, force: true, maxRetries: 3 })
        }
      }
    })
    const folder = '한글 자료'
    await mkdir(join(home, folder))
    await writeFile(join(home, folder, 'internal.txt'), 'Do not upload this file')
    await writeFile(join(home, 'fixture.mjs'), mock)
    await writeFile(join(home, 'fixture.yml'), '- id: cua-macos\n  disabled: true\n- insert:\n    - id: folder-fixture\n      name: ./fixture.mjs\n')
    const counts = { requests: 0 }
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

    for (const mobile of [false, true]) {
      const page = await client(mobile)
      const shot = async name => {
        if (process.env.DSH_COMPOSER_SCREENSHOTS) await page.screenshot({
          path: join(process.env.DSH_COMPOSER_SCREENSHOTS, name + (mobile ? '-phone.png' : '-desktop.png')),
        })
      }
      const editor = input(page)
      const text = '이 자료로 요약문을 작성해 줘.'
      const add = page.getByRole('button', { name: '파일이나 폴더 추가 또는 명령 실행' })
      await editor.click()
      await page.keyboard.insertText(text)
      await add.click()
      const row = page.getByText('폴더 추가', { exact: true }).first()
      await row.waitFor()
      await shot('menu')
      const file = page.getByText('파일', { exact: true }).last()
      const [pick] = await Promise.all([page.waitForEvent('filechooser'), file.click()])
      await pick.setFiles({ name: 'memo.txt', mimeType: 'text/plain', buffer: Buffer.from('Memo') })
      await page.getByText('memo.txt', { exact: true }).first().waitFor()
      const dialog = page.getByRole('dialog', { name: '폴더 추가' })
      const openFolder = async () => {
        await add.click()
        await row.click()
        await dialog.waitFor()
        assert.equal(await dialog.getByRole('button', { name: '새 폴더' }).count(), 0)
      }
      await openFolder()
      await dialog.getByRole('button', { name: '취소' }).click()
      await dialog.waitFor({ state: 'detached' })
      assert.equal(await editor.innerText(), text)
      await openFolder()
      await dialog.getByRole('button', { name: '경로 편집' }).click()
      const path = dialog.getByRole('textbox')
      await path.fill(home)
      await path.press('Enter')
      await dialog.getByRole('button', { name: folder, exact: true }).first().click()
      await shot('pick')
      await dialog.getByRole('button', { name: '추가', exact: true }).click()
      await dialog.waitFor({ state: 'detached' })
      const chip = editor.locator('[data-composer-chip="reference"]')
      await chip.waitFor()
      assert.equal(await chip.count(), 1)
      assert.ok((await chip.innerText()).includes(folder + '/'))
      assert.ok((await editor.innerText()).includes(text))
      assert.equal(await page.getByText('internal.txt', { exact: true }).count(), 0)
      assert.ok(await page.getByText('memo.txt', { exact: true }).first().isVisible())
      assert.equal(await page.locator('[data-slot-error]').count(), 0)
      await shot('attached')
      await editor.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
      await chip.waitFor({ state: 'detached' })
      assert.equal(await editor.innerText(), text)
      assert.ok(await page.getByText('memo.txt', { exact: true }).first().isVisible())
      await page.close()
    }
    assert.equal(counts.requests, 0)
  })
