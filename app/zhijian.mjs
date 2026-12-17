/** macOS launcher. A private, per-process key identifies this checkout's own
 * server. No PID-based termination, shell startup edits, or login agents. */
import fs from 'node:fs'
import {instanceDirectory} from './instance.cjs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHmac, randomBytes} from 'node:crypto'
import {spawn, execFileSync} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dir = instanceDirectory(root)
const state = path.join(dir, 'instance.json')
const lock = path.join(dir, 'launch.lock')
const args = process.argv.slice(2)
const stop = args.includes('--stop')
const hash = args.find(a => /^#session=[\w-]+(&turn=[\w-]+)?$/.test(a)) ?? ''
process.umask(0o077)
fs.mkdirSync(dir, { recursive:true, mode:0o700 })

async function request(record, stopping = false) {
  const {port, secret} = record
  if (!Number.isInteger(port) || port < 3002 || port > 3032 || !/^[a-f0-9]{64}$/.test(secret)) return
  const nonce = randomBytes(16).toString('hex')
  const sign = label => createHmac('sha256',secret).update(label + '-' + nonce).digest('hex')
  const url = 'http://127.0.0.1:' + port
  const res = await fetch(url + '/_instance', {
    method:stopping ? 'POST' : 'GET', redirect:'error', signal:AbortSignal.timeout(2000),
    headers:{'x-challenge':nonce, ...(stopping ? {'x-stop':sign('stop')} : {})},
  })
  if (res.ok && (await res.text()) === (stopping ? 'stopping' : sign('proof'))) return url
}
async function identify() {
  try {
    const record = JSON.parse(fs.readFileSync(state, 'utf8'))
    const url = await request(record)
    if (url) return {record,url}
  } catch {}
}
async function run() {
  let current = await identify()
  if (stop) {
    if (!current) return console.log('枝间没有运行，未操作其他服务。')
    if (!await request(current.record,true)) throw Error('停止确认失败。')
    for (let i=0;i<80 && fs.existsSync(state);i++) await delay(50)
    if (fs.existsSync(state)) throw Error('尚未确认本地实例退出。')
    console.log('枝间 已停止。')
    return
  }
  if (!current) {
    const app = path.join(root,'app/dist/app.js')
    if (!fs.existsSync(app)) throw Error('请在源码目录运行 pnpm run build:app。')
    const child = spawn(process.execPath,[app,'--no-open','--auto-port'],{
      cwd:root, stdio:'ignore', detached:true, env:{...process.env,ZHIJIAN_TELEMETRY:'false'},
    })
    child.unref()
    for (let i=0;i<100 && !current;i++) {
      await delay(90)
      current = await identify()
      if (child.exitCode != null) break
    }
    if (!current) throw Error('服务未启动，请检查本地端口或重新构建。')
  }
  console.log('枝间  ' + current.url)
  if (!args.includes('--no-open')) execFileSync('/usr/bin/open',[current.url + '/' + hash])
}
async function main() {
  for (let i=0;;i++) {
    try { fs.mkdirSync(lock); break } catch (e) {
      if (e.code !== 'EEXIST' || i > 200) throw e
      try { if (Date.now()-fs.statSync(lock).mtimeMs > 30000) fs.rmdirSync(lock) } catch {}
      await delay(100)
    }
  }
  try { await run() } finally { fs.rmdirSync(lock) }
}
main().catch(err => {console.error(err.message); process.exitCode = 1})
