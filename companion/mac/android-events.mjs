import { readFileSync, watch } from 'node:fs'
import { createServer } from 'node:https'
import { join } from 'node:path'

/** Advertise only the release number. The app still verifies the manifest and APK. */
export function releaseEvents(state, packageName = 'local.dsh.korea') {
  const listeners = new Set()
  let current = ''
  function refresh() {
    let next
    try {
      const text = readFileSync(join(state, 'release.properties'), 'utf8')
      const meta = Object.fromEntries(text.trim().split('\n').map(line => line.split('=')))
      if (meta.package !== packageName || !/^[1-9]\d{0,8}$/.test(meta.code)) return
      next = meta.code
    } catch { return }
    if (next === current) return
    current = next
    for (const response of listeners) response.write('data: ' + next + '\n\n')
  }
  // Watch the directory because publication replaces the manifest atomically.
  const watcher = watch(state, (_, file) => {
    if (!file || file === 'release.properties') refresh()
  })
  function close() {
    watcher.close()
    for (const response of listeners) response.end()
    listeners.clear()
  }
  watcher.on('error', close)
  refresh()
  function handle(req, res) {
    if (req.method !== 'GET' || req.url !== '/events') return res.writeHead(404).end()
    // A reconnect may arrive before macOS delivers its coalesced file event.
    refresh()
    if (listeners.size >= 32 || !current) return res.writeHead(503).end()
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    })
    res.socket?.setKeepAlive(true, 30000)
    res.write('data: ' + current + '\n\n')
    listeners.add(res)
    res.once('close', () => listeners.delete(res))
  }
  return { handle, close }
}

export function startReleaseEvents(state, address) {
  // Keep update notifications independent of the running conversation server.
  let feed
  try {
    feed = releaseEvents(state)
    const server = createServer({
      key: readFileSync(join(state, 'mac.key')),
      cert: readFileSync(join(state, 'mac.crt')),
    }, feed.handle)
    server.on('error', () => {
      feed.close()
      console.error('Android release notifications unavailable')
    })
    server.listen(18746, address)
    return () => { feed.close(); server.close() }
  } catch {
    feed?.close()
    console.error('Android release notifications unavailable')
    return () => {}
  }
}
