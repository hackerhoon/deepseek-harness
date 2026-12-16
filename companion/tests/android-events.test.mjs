import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import test from 'node:test'
import { createHash } from 'node:crypto'
import { releaseEvents } from '../mac/android-events.mjs'
import { androidDownloads } from '../mac/android-releases.mjs'

test('only the current and newly published versions reach an open client', { timeout: 5000 }, async t => {
  const state = mkdtempSync(join(tmpdir(), 'dsh-test-'))
  const publish = (code, pkg = 'local.dsh.korea') => {
    const data = Buffer.from('example')
    writeFileSync(join(state, 'dsh-ko.apk'), data)
    const sum = createHash('sha256').update(data).digest('hex')
    writeFileSync(join(state, 'next'), [
      'code=' + code, 'version=1.2.3', 'package=' + pkg, 'size=' + data.length, 'sha256=' + sum,
    ].join('\n'))
    renameSync(join(state, 'next'), join(state, 'release.properties'))
  }
  publish(4)
  const feed = releaseEvents(state)
  const releases = androidDownloads(state, true)
  const web = androidDownloads(state, false)
  const server = createServer((req, res) => {
    if (req.url === '/events') feed.handle(req, res)
    else if (req.url === '/secure') { req.url = '/release.properties'; releases(req, res) }
    else web(req, res)
  })
  t.after(() => {
    feed.close()
    server.closeAllConnections()
    server.close()
    rmSync(state, { recursive: true, force: true })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const open = async () => {
    const res = await fetch(base + '/events')
    assert.equal(res.headers.get('content-type'), 'text/event-stream')
    return res.body.pipeThrough(new TextDecoderStream()).getReader()
  }
  const reader = await open()
  assert.equal((await reader.read()).value, 'data: 4\n\n')
  publish(4)
  assert.equal((await fetch(base + '/release.properties')).status, 404)
  publish(5, 'another.app')
  assert.equal((await fetch(base + '/secure')).status, 503)
  publish(6)
  assert.equal((await reader.read()).value, 'data: 6\n\n')
  await reader.cancel()
  publish(7)
  assert.equal((await fetch(base + '/DSH-Korea.apk')).status, 200)
  assert.equal((await fetch(base + '/secure')).status, 200)
  const again = await open()
  assert.equal((await again.read()).value, 'data: 7\n\n')
  await again.cancel()
  writeFileSync(join(state, 'dsh-ko.apk'), 'changed')
  assert.equal((await fetch(base + '/DSH-Korea.apk')).status, 503)
  assert.equal((await fetch(base + '/secure')).status, 503)
})
