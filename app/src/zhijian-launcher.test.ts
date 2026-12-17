import { test } from 'node:test'
import assert from 'node:assert/strict'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { execFileSync } from 'node:child_process'

const app = resolve(__dirname, '..')

test('Mac launcher shares one verified instance across two read-only app copies', {
  skip: process.platform !== 'darwin' || !existsSync(join(app, 'dist/app.js')),
  timeout: 30000,
}, async () => {
  const home = mkdtempSync(join(tmpdir(), 'zhijian-launch-'))
  const env = { HOME:home, CODEX_HOME:join(home,'.codex'), ZHIJIAN_TELEMETRY:'false' }
  const state = join(home, 'Library/Application Support/Zhijian/instance.json')
  function prepare(name: string) {
    const root = join(home, name)
    const dir = join(root,'app')
    mkdirSync(join(dir, 'dist/webview'), { recursive:true })
    for (const file of ['zhijian.mjs', 'instance.cjs', 'dist/app.js', 'dist/webview/index.css', 'dist/webview/index.js']) {
      copyFileSync(join(app,file),join(dir,file))
    }
    return (...args:string[]) => execFileSync(process.execPath,[join(dir,'zhijian.mjs'),'--no-open',...args],{
      env, cwd:root, encoding:'utf8',timeout:10000,
    })
  }
  const first = prepare('installed')
  const second = prepare('fallback')
  try {
    const opened = first()
    const saved = readFileSync(state)
    const {port} = JSON.parse(saved.toString())
    assert.ok(port>=3002 && port<=3032)
    assert.equal(statSync(state).mode & 0o777, 0o600)
    assert.equal(second(),opened)
    assert.equal(existsSync(join(home,'installed/.zhijian')),false)
    assert.equal(existsSync(join(home,'fallback/.zhijian')),false)
    // Never trust a port alone, even when it actually serves the right app.
    try {
      writeFileSync(state,JSON.stringify({port,secret:'0'.repeat(64)}))
      assert.match(second('--stop'),/未操作其他服务/)
      const page = await fetch('http://127.0.0.1:'+port+'/',{redirect:'error',signal:AbortSignal.timeout(2000)})
      assert.ok(page.ok)
      assert.match(await page.text(),/<title>枝间<\/title>/)
    } finally {
      writeFileSync(state,saved)
    }
    assert.match(second('--stop'),/已停止/)
    assert.equal(existsSync(state),false)
  } finally {
    if (existsSync(state)) first('--stop')
    rmSync(home,{recursive:true,force:true})
  }
})
