import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

/** The public-facing download page contains no login URL, device token or application credentials. */
export function androidDownloads(state, secure) {
  return (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'")
    const path = (req.url ?? '').split('?')[0]
    if (!['HEAD', 'GET'].includes(req.method) ||
        !['/', '/DSH-Korea.apk', '/release.properties'].includes(path) ||
        (!secure && path === '/release.properties')) {
      res.writeHead(404).end()
      return
    }
    try {
      const manifest = readFileSync(join(state, 'release.properties'), 'utf8')
      const props = Object.fromEntries(manifest.trim().split('\n').map(line => line.split('=')))
      const file = readFileSync(join(state, 'dsh-ko.apk'))
      const version = props.version
      if (!/^\d+\.\d+\.\d+$/.test(version) || props.package !== 'local.dsh.korea' ||
          !/^[1-9]\d*$/.test(props.code) || file.length > 16 * 1024 * 1024 ||
          Number(props.size) !== file.length || createHash('sha256').update(file).digest('hex') !== props.sha256) {
        res.writeHead(503).end()
        return
      }
      let content = file
      if (path === '/') {
        res.setHeader('Content-Type', 'text/html; charset=utf-8')
        content = Buffer.from(`<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>DSH 한국어 · Android 설치</title><style>
body{background:#f2f4fa;color:#14213d;font:16px/1.65 system-ui,sans-serif;margin:0}main{max-width:27rem;margin:9vh auto;padding:28px}
small{color:#354fc4;font-weight:650;letter-spacing:.02em}h1{line-height:1.2;margin:.55em 0}
a{display:block;background:#2549d1;text-align:center;text-decoration:none;color:white;font-weight:bold;padding:15px;border-radius:14px;margin:24px 0}
ol{padding-left:1.3em}li{margin:12px 0}p{color:#475575}
</style><main><small>ANDROID · ${version}</small><h1>DSH 한국어</h1>
<p>기존 앱이 있으면 그대로 두고 새 파일을 열어 업데이트하세요.</p>
<a href="/DSH-Korea.apk" download="DSH-Korea.apk">APK 다운로드 · ${Math.ceil(file.length / 1024)} KB</a>
<ol><li>내려받은 파일을 열어 설치 또는 업데이트를 누르세요.</li>
<li>처음 연결할 때는 앱을 열고 Mac에서 같은 페어링 코드를 확인하세요.</li>
<li>더보기 → 설정 → 일반 → Android 앱 업데이트에서 자동 업데이트와 설치 권한을 관리하세요.</li></ol>
<p>로그인 QR은 웹 브라우저에서만 사용합니다. 설치 링크는 Mac 앱에서 ⌘P로 다시 열 수 있습니다.</p></main></html>`)
      } else if (path === '/release.properties') {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        content = Buffer.from(manifest)
      } else {
        res.setHeader('Content-Type', 'application/vnd.android.package-archive')
        res.setHeader('Content-Disposition', 'attachment; filename="DSH-Korea.apk"')
      }
      res.setHeader('Content-Length', content.length)
      res.end(req.method === 'HEAD' ? undefined : content)
    } catch {
      res.writeHead(503).end()
    }
  }
}
