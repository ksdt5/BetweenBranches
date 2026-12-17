// Modified for Zhijian: standalone local tree and read-only session support.
const DEFAULT_RELAY_PORT = 3002

/** Parse CLI arguments. Keeps it simple — no dependencies. */
export function parseArgs(argv: string[]) {
  let port = DEFAULT_RELAY_PORT
  let open = true
  let verbose = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if ((arg === '--port' || arg === '-p') && argv[i + 1]) {
      const n = parseInt(argv[i + 1], 10)
      if (!isNaN(n) && n > 0 && n < 65536) port = n
      i++
    } else if (arg === '--no-open') {
      open = false
    } else if (arg === '--verbose' || arg === '-v') {
      verbose = true
    } else if (arg === '--help' || arg === '-h') {
      console.log(`
枝间 · 本机服务

  -p, --port <端口>     指定本机端口，默认 3002
  --no-open            不自动打开浏览器
  -h, --help           查看帮助
`)
      process.exit(0)
    }
  }

  return { port, open, verbose }
}
