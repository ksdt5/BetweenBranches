// Modified for Zhijian: standalone local tree and read-only session support.
// Zhijian is a read-only standalone build. Do not run setup or register hooks here.
import { parseArgs } from './args'
import { startServer } from './server'

process.env.ZHIJIAN_TELEMETRY = 'false'
const args = parseArgs(process.argv.slice(2))
void startServer({
  port: args.port,
  openBrowser: args.open,
  autoPort: process.argv.includes('--auto-port'),
})
