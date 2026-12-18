import { lstatSync, watch } from 'node:fs'

// macOS provides one native recursive subscription per root. On platforms
// where this could consume a descriptor per directory, keep normal polling.
function subscribe(directory: string, change: () => void, unavailable: () => void) {
  if (process.platform !== 'darwin' || !lstatSync(directory, {throwIfNoEntry:false})?.isDirectory()) return
  const watcher = watch(directory, {recursive:true, persistent:false}, change)
  watcher.once('error', unavailable)
  return () => watcher.close()
}

// The reader's queue serializes refreshes. Notifications only invalidate the
// index; paths supplied by the OS are never opened or used for attribution.
export class DirectoryScan {
  private stop?: () => void
  private generation = 0
  private validUntil = 0
  constructor(private readonly directory: string, private readonly listen = subscribe,
    private readonly now = () => performance.now()) {}

  private invalidate = () => {
    this.generation++
    this.validUntil = 0
  }
  dispose = () => {
    this.invalidate()
    this.stop?.()
    this.stop = undefined
  }
  async refresh(scan: () => Promise<void>, conditional = false) {
    const start = this.now()
    if (conditional && this.stop && start < this.validUntil) return
    if (!this.stop) {
      try { this.stop = this.listen(this.directory, this.invalidate, this.dispose) }
      catch { /* Missing or unsupported roots use a real scan on every poll. */ }
    }
    const before = this.generation
    this.validUntil = 0
    await scan()
    // A change during the scan must survive it. Periodically reconcile even
    // on a quiet root, since native notifications may be lost or coalesced.
    if (this.stop && this.generation === before) this.validUntil = start + 8000
  }
}
