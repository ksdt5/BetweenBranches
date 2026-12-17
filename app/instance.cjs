'use strict'
// The signed Mac app is read-only. The command-line fallback shares its
// per-user lock and challenge secret, but neither writes into the app bundle.
const { join } = require('node:path')
const { homedir } = require('node:os')

exports.instanceDirectory = function instanceDirectory(root) {
  return process.platform === 'darwin'
    ? join(homedir(), 'Library', 'Application Support', 'Zhijian')
    : join(root, '.zhijian')
}
