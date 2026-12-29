// The native app owns this child. The web profile owns user login, sessions and pairing.
import { spawn } from 'node:child_process'
import { chatModels } from './omlx-catalog.mjs'
import { readFileSync, existsSync } from 'node:fs'
import { homedir, networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { createServer } from 'node:http'
import { createServer as secureServer } from 'node:https'
import { startReleaseEvents } from './android-events.mjs'
import { androidDownloads } from './android-releases.mjs'
import { fileURLToPath } from 'node:url'

process.umask(0o077)
const home = homedir()
const state = join(home, 'Library/Application Support/DSH Korea')
const source = fileURLToPath(new URL('../../', import.meta.url))
const selected = join(state, 'updates', 'selected.json')
const revision = existsSync(selected) ? JSON.parse(readFileSync(selected,'utf8')).active : ''
const staged = /^[a-f0-9]{40}$/.test(revision) ? join(state, 'updates', 'versions', revision) : ''
const project = staged && existsSync(join(staged, '.verified')) ? staged : source
const tail = readFileSync(join(state, 'host'), 'utf8').trim()
const online = /^100\.(?:6[4-9]|[78]\d|9\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/.test(tail)
  && Object.values(networkInterfaces()).flat().some(iface => iface.address === tail)
const bind = online ? tail : '127.0.0.1'
const options = join(state, 'local.json')
const local = existsSync(options) ? JSON.parse(readFileSync(options, 'utf8')) : {}
const env = { ...process.env, DSH_HOME: join(home, '.dsh') }
if (local.model) env.DSH_OMLX_MODEL = local.model
if (local.modelName) env.DSH_OMLX_LABEL = local.modelName
if (local.googleDirectory && existsSync(join(local.googleDirectory, 'server.py'))) {
  env.DSH_GOOGLE_DIR = local.googleDirectory
}
const engine = join(home, '.omlx/settings.json')
if (existsSync(engine)) {
  const settings = JSON.parse(readFileSync(engine, 'utf8'))
  if (settings.server.port === 8000) env.DSH_OMLX_API_KEY = settings.auth.api_key || 'local'
}
env.DSH_CHAT_MODELS = JSON.stringify(await chatModels(env))
const child = spawn(process.execPath, [join(project, 'apps/cli/lib/bin.js'), '--profile', 'web',
  '--patch', join(project, 'companion/korea.patch.yml'), '--no-open', '--port', '18743', '--host', bind,
  '--tls-key', join(state, 'mac.key'), '--tls-cert', join(state, 'mac.crt')], {
  env, cwd: join(home, 'DSH Workspace'), stdio: ['ignore','pipe','pipe'],
})
const downloads = createServer(androidDownloads(state, false))
const releases = secureServer({
  key: readFileSync(join(state, 'mac.key')),
  cert: readFileSync(join(state, 'mac.crt')),
}, androidDownloads(state, true))
releases.on('error', () => console.error('Android updates unavailable'))
let stopEvents
let ready = false
downloads.on('error', () => console.error('APK download unavailable'))
createInterface({input:child.stdout}).on('line', line => {
  if (!ready && line.startsWith('dsh web: ')) {
    const u = new URL(line.slice('dsh web: '.length))
    if (u.origin !== 'https://' + bind + ':18743' || !u.searchParams.has('token')) return
    ready = true
    if (online) {
      downloads.listen(18744, tail)
      releases.listen(18745, tail)
      stopEvents = startReleaseEvents(state, tail)
    }
    process.stdout.write(u.href + '\n')
  }
})
// Do not echo command output or secrets into macOS logs.
child.stderr.resume()
let stopping = false
function stop(){
  if (stopping) return
  stopping = true
  stopEvents?.()
  downloads.close()
  releases.close()
  child.kill('SIGTERM')
}
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
process.stdin.resume()
process.stdin.on('end', stop)
child.on('exit', code => process.exit(code ?? 0))
