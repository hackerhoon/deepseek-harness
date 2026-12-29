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

const { chatModels } = await import(join(root,'companion/mac/omlx-catalog.mjs'))
const targets = await chatModels({DSH_OMLX_MODEL:'fixture', DSH_OMLX_LABEL:'NemoChonk Nano 95B · oQ4e MTP'},async () => Response.json({data:[
  {id:'fixture',model_type:'vlm', max_model_len:262144},
  {id:'Qwen3.8-Flash-Next-Uncensored-AD-4.85bpw-Q5_K_M',model_type:'llm',max_model_len:262144},
  {id:'Qwen3.8-Flash-Next-DFlash2',model_type:'llm'},
]}))
assert.equal(targets.length,2)
// Record only the properties under test and return a local reply. Block all other traffic.
const mock = `export const name = 'session-settings-fixture'
export function apply(ctx) {
  const original = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    if(String(url)!=='http://127.0.0.1:8000/v1/chat/completions')throw Error('Test traffic only')
    const req=JSON.parse(init.body)
    console.log('TRACE: '+JSON.stringify({model:req.model,effort:req.reasoning_effort,n:req.messages.length,old:JSON.stringify(req.messages).includes('버튼 색상 고르기'),tools:req.tools?.map(t=>t.function.name)}))
    await new Promise(r=>setTimeout(r,600))
    const answer = { id:'test', model:req.model, object: 'chat.completion.chunk', choices:[{ index:0,delta:{role:'assistant',content:'작업이 완료됐어요'},finish_reason:'stop' }] }
    return new Response('data: '+JSON.stringify(answer)+'\\n\\ndata: [DONE]\\n\\n',{headers:{'Content-Type':'text/event-stream'}})
  }
  ctx.effect(() => () => { globalThis.fetch = original })
}`

async function host(home, counts) {
  const child = spawn(process.execPath, [join(root, 'apps/cli/lib/bin.js'), '--profile', 'web',
    '--patch', join(root, 'companion/korea.patch.yml'), '--patch',join(root,'apps/web/tests/pin-browse-picker.overlay.yml'),'--patch', join(home, 'fixture.yml'),
    '--no-open', '--host', '127.0.0.1', '--port', '0'], { cwd: home, stdio: ['pipe', 'pipe', 'inherit'],
    env: { HOME: home, PATH: process.env.PATH, LANG: 'en_US.UTF-8', DSH_HOME: join(home, 'state'),
      DSH_TELEMETRY_DISABLED: '1', DSH_OMLX_MODEL: 'fixture', DSH_CHAT_MODELS: JSON.stringify(targets), DSH_OMLX_API_KEY: 'fixture' } })
  const closed = once(child, 'close')
  const ready = Promise.withResolvers()
  const lines = createInterface({ input: child.stdout })
  lines.on('line', line => {
    if (line.startsWith('dsh web: http://127.0.0.1:')) ready.resolve(line.slice('dsh web: '.length).trim())
    if (line.startsWith('TRACE:')) {(counts.trace??=[]).push(JSON.parse(line.slice(6)))}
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

test('composer settings stay in the conversation across turns, devices and reloads',
  { timeout: 150000, skip: !executablePath && 'Set DSH_PLAYWRIGHT_EXECUTABLE_PATH' }, async t => {
    const home = await mkdtemp(join(tmpdir(), 'dsh-session-ui-'))
    await writeFile(join(home, 'fixture.mjs'), mock)
    await writeFile(join(home, 'fixture.yml'), '- id: cua-macos\n  disabled: true\n- insert:\n    - id: session-settings-fixture\n      name: ./fixture.mjs\n')
    const counts = { trace: [] }
    let server, browser
    t.after(async () => {
      // The throwaway server must exit even when Chromium teardown stalls on macOS.
      try {
        await server?.stop()
      } finally {
        await rm(home, { recursive: true, force: true })
        if (browser) await Promise.race([browser.close(), delay(8000, null, { ref: false })])
      }
    })
    server = await host(home, counts)
    browser = await chromium.launch({ executablePath })
    const client = async (mobile = false) => {
      const page = await browser.newPage({ locale: 'ko-KR', isMobile: mobile, hasTouch: mobile,
        viewport: mobile ? { width: 375, height: 786 } : { width: 1250, height: 810 } })
      page.setDefaultTimeout(20000)
      await page.goto(server.url, { waitUntil: 'domcontentloaded' })
      const welcome = page.getByRole('button', { name: '계속', exact: true }).first()
      await page.locator('[data-composer-input]').first().waitFor()
      // The host publishes its one-time preview notice after the first render.
      await welcome.waitFor({ timeout: 3500 }).catch(error => {
        if (error.name !== 'TimeoutError') throw error
      })
      if (await welcome.isVisible()) await welcome.click()
      await page.getByRole('button',{name:/모델 선택, 현재/}).last().waitFor()
      await delay(600)
      return page
    }
    const input = page => page.locator('[data-composer-input][contenteditable=true]').first()

    const main=await client()
    const model=p=>p.getByRole('button',{name:/모델 선택, 현재/}).last()
    const mode=p=>p.getByRole('button',{name:/대화 모드, 현재/}).last()
    const access=p=>p.getByRole('button',{name:/접근 권한, 현재/}).last()
    const snap=async(p,tag)=>{
      await delay(300)
      if (process.env.DSH_COMPOSER_SCREENSHOTS) {
        await p.screenshot({ path: join(process.env.DSH_COMPOSER_SCREENSHOTS, tag + '.png') })
      }
    }
    const send=async(p,msg)=>{
      if((await input(p).innerText()).trim()!==msg) {await input(p).click();await p.keyboard.insertText(msg)}
      await p.getByRole('button',{name:'메시지 보내기', exact:true}).last().click()
      await p.getByRole('button',{name:/모델 선택, 현재/,disabled:true}).last().waitFor()
      await p.getByRole('button',{name:/모델 선택, 현재/,disabled:false}).last().waitFor()
      await mode(p).waitFor()
    }
    await main.getByRole('button',{name:/모델 선택, 현재 NemoChonk/}).waitFor()
    await snap(main,'hero')
    await delay(1100)
    await send(main,'버튼 색상 고르기')
    await snap(main,'initial')
    await model(main).click()
    await snap(main,'desktop-menu')
    await main.keyboard.press('Escape')
    const phone=await client(true)
    const opener = phone.getByRole('button', {name:'사이드바 열기',exact:true}).first()
    if(await opener.isVisible()) await opener.click()
    else await phone.touchscreen.tap(25,25)
    await phone.getByText('버튼 색상 고르기',{exact:true}).first().click()
    await mode(phone).waitFor()
    await input(phone).click();await phone.keyboard.insertText('앞서 말한 작업을 이어서 해 줘')
    await snap(phone,'mobile')
    await mode(phone).click()
    await snap(phone,'modes')
    await phone.getByText('채팅 모드',{exact:true}).last().click()
    await main.getByRole('button',{name:/대화 모드, 현재 채팅/}).waitFor()
    await model(phone).click()
    await snap(phone,'models')
    await phone.locator('[data-model-menu] [role=menuitem]').first().click()
    await snap(phone,'choices')
    await phone.locator('[data-model-menu] [role=menuitemradio]').filter({hasText:'Qwen3.8'}).click()
    await main.getByRole('button',{name:/모델 선택, 현재 Qwen/}).waitFor()
    await model(phone).click()
    await phone.locator('[data-model-menu] [role=menuitem]').nth(1).click()
    await snap(phone,'efforts')
    await phone.locator('[data-model-menu] [role=menuitemradio]').filter({hasText:/High|높음/}).click()
    await main.getByRole('button',{name:/모델 선택, 현재 Qwen.*High/}).waitFor()
    await access(phone).click()
    await snap(phone,'permissions')
    await phone.getByText('읽기 전용',{exact:true}).last().click()
    await main.getByRole('button',{name:/접근 권한, 현재 읽기/}).waitFor()
    await snap(phone,'ready')
    for (const width of [320,390,430,375]) {
      await phone.setViewportSize({width,height:720})
      await snap(phone,'width'+width)
      const labels=await phone.locator('[data-session-controls] [data-short-label]:visible').evaluateAll(nodes=>nodes.map(n=>[n.dataset.shortLabel,n.scrollWidth<=n.clientWidth+1]))
      assert.deepEqual(labels,[['모드',true],['권한',true],['모델',true]])
      const boxes = await phone.locator('[data-session-controls] button:visible').evaluateAll(
        buttons => buttons.map(b => b.getBoundingClientRect().toJSON()),
      )
      assert.equal(boxes.length, 5)
      for (const [i, box] of boxes.entries()) {
        assert(Math.abs(box.y - boxes[0].y) <= 1 && box.right <= width)
        if (i) assert(box.x >= boxes[i - 1].right)
      }
    }
    assert.equal((await input(phone).innerText()).trim(),'앞서 말한 작업을 이어서 해 줘')
    await phone.setViewportSize({width:375,height:410})
    await model(phone).click()
    await snap(phone,'keyboard')
    const popup=await phone.locator('[data-model-menu]').boundingBox()
    assert(popup && popup.x>=0 && popup.x+popup.width<=375 && popup.y>=0 && popup.y+popup.height<=410)
    await phone.keyboard.press('Escape')
    await phone.setViewportSize({width:375,height:720})
    await send(phone,'앞서 말한 작업을 이어서 해 줘')
    await snap(main,'after')
    assert.equal(counts.trace.length,2)
    assert.equal(counts.trace[1].model,targets[1].id)
    assert.equal(counts.trace[1].effort,'high')
    assert.equal(counts.trace[1].old,true)
    assert(counts.trace[0].tools.includes('edit'))
    assert(!counts.trace[1].tools?.includes('edit'))
    await main.close()
    await phone.close()
    await server.stop()
    server=await host(home,counts)
    const reopened=await client()
    await reopened.getByText('버튼 색상 고르기',{exact:true}).first().click()
    await reopened.getByRole('button',{name:/대화 모드, 현재 채팅/}).waitFor()
    await reopened.getByRole('button',{name:/모델 선택, 현재 Qwen.*High/}).waitFor()
    await reopened.getByRole('button',{name:/접근 권한, 현재 읽기/}).waitFor()
    await mode(reopened).click()
    await reopened.getByText('표준 모드',{exact:true}).last().click()
    await reopened.getByRole('button',{name:/대화 모드, 현재 표준/}).waitFor()
    await send(reopened,'세 번째 메시지')
    assert(counts.trace[2].tools.includes('edit'))
    await reopened.getByText('새 세션', {exact:true}).first().click()
    await reopened.getByRole('button',{name:/모델 선택, 현재 NemoChonk/}).waitFor()
    await reopened.getByRole('button',{name:/접근 권한, 현재 작업 공간/}).waitFor()
    await snap(reopened,'other')
    await reopened.close()
  })
