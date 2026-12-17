// Modified for Zhijian: standalone local tree and read-only session support.
/**
 * Static file server for the pre-built webview assets.
 * Serves index.html, index.js, and index.css from app/dist/webview/.
 */
import * as http from 'http'
import * as fs from 'fs'
import * as path from 'path'

const WEBVIEW_DIR = path.join(__dirname, 'webview')

const HTML_SHELL = `<!DOCTYPE html>
<html lang="zh-CN" class="dark">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>枝间</title>
  <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Cpath d='M16 28V5M16 22Q16 16 5 9M16 22Q16 16 27 9' stroke='%23b65832' stroke-width='3' fill='none'/%3E%3C/svg%3E">
  <link rel="stylesheet" href="/index.css">
  <style>html, body { height: 100%; margin: 0; padding: 0; }</style>
</head>
<body class="font-sans antialiased" style="background: #f8f6f0;">
  <div id="root" style="height: 100%;"></div>
  <script src="/index.js"></script>
</body>
</html>`

export function serveStatic(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = req.url || '/'

  if (url === '/' || url === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end(HTML_SHELL)
    return
  }

  if (url !== '/index.js' && url !== '/index.css') {
    res.writeHead(404)
    res.end('Not found')
    return
  }

  const mime = url === '/index.js' ? 'application/javascript' : 'text/css'
  let fd: number | undefined
  try {
    fd = fs.openSync(path.join(WEBVIEW_DIR, url.slice(1)), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW)
    if (!fs.fstatSync(fd).isFile()) throw new Error('Not a file')
    const content = fs.readFileSync(fd)
    res.writeHead(200, { 'Content-Type': mime })
    res.end(content)
  } catch {
    res.writeHead(404)
    res.end('Not found')
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}
