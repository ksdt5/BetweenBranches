// Modified for Zhijian: standalone local tree and read-only session support.
/** Local, read-only standalone server. Nothing in this entry creates a hook,
 *  a discovery file, an installation ID, or a telemetry client. */
import * as http from 'node:http'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { ZhijianHistory } from '../../scripts/zhijian-history'
import { ZhijianClaude } from '../../scripts/zhijian-claude'
import { serveStatic } from './static'
import { instanceDirectory } from '../instance.cjs'
import type { SessionSummary } from '../../shared/zhijian'
import { privateTree } from '../../shared/zhijian-private'
import { actionCode } from '../../shared/zhijian-action'
import { isLoopbackHost } from '../../extension/src/request-guard'

interface ServerOptions {
  port: number
  openBrowser: boolean
  autoPort?: boolean
}

// Explicit allowlist for private history. Never fall back to a visible
// name, source project, excerpt or a field added by a future adapter.
function privateSummary(row: SessionSummary): SessionSummary {
  const { id, runtime, updated, members, orphan, safeTitle, keywords, indexing } = row
  return { id, runtime, updated, members, orphan, safeTitle, keywords, indexing,
    title: safeTitle, safeRecent:row.safeRecent, safeRecentTurnId:row.safeRecentTurnId,
    turns: row.turns?.map(t => ({id:t.id, start:t.start, title:t.safeTitle ?? '',
      safeTitle:t.safeTitle, keywords:t.keywords})),
  }
}

export async function startServer(options: ServerOptions) {
  const history = new ZhijianHistory()
  const claude = new ZhijianClaude()
  const secret = crypto.randomBytes(32).toString('hex')
  const sign = (value: string) => crypto.createHmac('sha256', secret).update(value).digest('hex')
  // Only the local launcher creates a managed instance. A manually started
  // build or a test server cannot replace its record.
  const state = options.autoPort ? path.join(instanceDirectory(path.resolve(__dirname, '../..')), 'instance.json') : null
  let port = options.port
  const server = http.createServer(async (req, res) => {
    const { headers, method, url = '/' } = req
    res.setHeader('Cache-Control','no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('Cross-Origin-Resource-Policy','same-origin')
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'")
    function reject(status: number) { res.writeHead(status); res.end() }
    if (!isLoopbackHost(headers.host) || ![host(), 'localhost:' + port].includes(headers.host!)
        || (headers.origin && headers.origin !== 'http://' + headers.host)) return reject(403)
    // A fresh challenge proves ownership before the launcher reuses a port.
    // Neither the secret nor a reusable stop credential appears in any URL.
    if (url === '/_instance' && !headers.origin && !headers['sec-fetch-site'] && state) {
      const nonce = String(headers['x-challenge'])
      if (!/^[a-f0-9]{32}$/.test(nonce)) return reject(400)
      if (method === 'GET') return res.end(sign('proof-' + nonce))
      if (method === 'POST' && headers['x-stop'] === sign('stop-' + nonce)) {
        res.end('stopping', cleanup)
        return
      }
      return reject(403)
    }
    if (method !== 'GET') return reject(405)
    if (url === '/events') return reject(404)
    if (url.startsWith('/api/')) {
      if (headers['sec-fetch-site'] && headers['sec-fetch-site'] !== 'same-origin') return reject(403)
      if (headers['x-zhijian'] !== 'zhijian') return reject(403)
      try {
        let payload: unknown
        const conditional = !!headers['if-none-match']
        if (url === '/api/sessions') {
          const [codexRows, claudeRows] = await Promise.all([history.list(conditional), claude.list(conditional)])
          payload = [...codexRows.map(s => ({ ...s, runtime: 'codex' })),
            ...claudeRows.map(s => ({ ...s, runtime: 'claude' }))].sort((a,b) => b.updated - a.updated)
        } else if (url === '/api/catalog' || url === '/api/catalog/visible') {
          const [codex, claudeCode] = await Promise.all([history.catalogList(conditional), claude.catalogList(conditional)])
          const entries: SessionSummary[] = [
            ...codex.map(s => ({ ...s, runtime: 'codex' as const })),
            ...claudeCode.map(s => ({ ...s, runtime: 'claude' as const })),
          ]
          entries.sort((a,b) => b.updated - a.updated || a.id.localeCompare(b.id))
          payload = url === '/api/catalog' ? entries.map(privateSummary) : entries
        } else {
          const match = /^\/api\/(private-tree|tree)\/([\w-]{1,128})(?:\/([\w-]{1,128}))?$/.exec(url)
          if (!match) return reject(404)
          const [,projection,id,turn] = match
          const isClaude = id.startsWith('claude-')
          const tree = await (isClaude ? claude : history).snapshot(id, turn)
          tree.runtime = isClaude ? 'claude' : 'codex'
          payload = projection === 'private-tree' ? privateTree(tree) : {
            ...tree, events:tree.events.map(e=>e.type==='tool' ? {...e,actionCode:actionCode(e)} : e),
          }
        }
        const body = JSON.stringify(payload)
        const etag = '"' + crypto.createHash('sha256').update(body).digest('base64url') + '"'
        res.setHeader('ETag', etag)
        if (headers['if-none-match'] === etag) return reject(304)
        res.writeHead(200, {'Content-Type': 'application/json; charset=utf-8'})
        res.end(body)
      } catch (e) { reject(e instanceof RangeError ? 404 : 503) }
      return
    }
    return serveStatic(req, res)
  })
  function host() { return '127.0.0.1:' + port }
  for (;;) {
    try {
      server.listen(port, '127.0.0.1')
      await once(server, 'listening')
      break
    } catch (e) {
      if (!options.autoPort || (e as NodeJS.ErrnoException).code !== 'EADDRINUSE' || port >= options.port + 30) throw e
      port++
    }
  }
  if (state) {
    const tmp = state + '.' + process.pid
    fs.writeFileSync(tmp, JSON.stringify({port,secret}), {mode: 0o600, flag: 'wx'})
    fs.renameSync(tmp, state)
  }
  const url = 'http://' + host()
  console.log('枝间  ' + url)
  if (options.openBrowser) execFile('open', [url])
  let closing = false
  function cleanup() {
    if (closing) return
    closing = true
    server.close()
    server.closeAllConnections()
    history.dispose()
    claude.dispose()
    if (state) {
      try { if (JSON.parse(fs.readFileSync(state,'utf8')).secret === secret) fs.unlinkSync(state) } catch {}
    }
    process.exit(0)
  }
  process.on('SIGTERM', cleanup)
  process.on('SIGINT', cleanup)
  process.on('SIGHUP', cleanup)
  return server
}
