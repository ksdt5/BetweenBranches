#!/usr/bin/env node
// Modified for Zhijian: standalone local tree and read-only session support.
/**
 * Builds the standalone web app package:
 *   1. Builds the webview UI via Vite (into app/dist/webview/)
 *   2. Bundles the app entry via esbuild (into app/dist/app.js)
 */
'use strict'

const { execFileSync } = require('child_process')
const esbuild = require('esbuild')
const path = require('path')

const ROOT = path.join(__dirname, '..')
const APP_DIR = __dirname
const APP_PKG = require(path.join(APP_DIR, 'package.json'))

console.log('正在构建枝间…\n')

// 1. Build the webview UI
console.log('[1/2] Building webview...')
const viteDir = path.dirname(require.resolve('vite/package.json', { paths: [path.join(ROOT, 'web')] }))
execFileSync(process.execPath, [path.join(viteDir, 'bin/vite.js'), 'build', '--config', 'vite.config.app.ts'], {
  cwd: path.join(ROOT, 'web'),
  stdio: 'inherit',
})

// 2. Bundle the app
console.log('\n[2/2] Bundling app...')
esbuild.buildSync({
  entryPoints: [path.join(APP_DIR, 'src', 'app.ts')],
  bundle: true,
  platform: 'node',
  target: 'node24',
  outfile: path.join(APP_DIR, 'dist', 'app.js'),
  define: {
    ZHIJIAN_APP_VERSION: JSON.stringify(APP_PKG.version),
  },
  banner: {
    js: '#!/usr/bin/env node',
  },
  sourcemap: false,
  logLevel: 'warning',
})

console.log('\nDone! Package ready in app/dist/')
