import { createHash } from 'node:crypto'
import type { FileHandle } from 'node:fs/promises'

const MAX_LINE_BYTES = 32 * 1024 * 1024
interface Progress { offset: number; skipped: boolean }

// A faster truncate-and-rewrite may grow past the original size between polls.
// Check the old read boundary before reusing the parser. Keep no raw file tail.
export async function fingerprint(handle: FileHandle, offset: number) {
  const length = Math.min(256, offset)
  const bytes = Buffer.alloc(length)
  const { bytesRead } = await handle.read(bytes, 0, length, offset - length)
  if (bytesRead !== length) throw new Error('会话记录正在变化，请稍后重试')
  return createHash('sha256').update(bytes).digest('hex')
}

/** Work in byte offsets. A split UTF-8 character must never become U+FFFD.
 * A partial final record stays on disk and is read again after the next write. */
export async function readLines(handle: FileHandle, size: number, state: Progress, push: (line: string) => void) {
  let pos = state.offset
  let parts: Buffer[] = []
  while (pos < size) {
    const buf = Buffer.allocUnsafe(Math.min(size - pos, 256 * 1024))
    const { bytesRead } = await handle.read(buf, 0, buf.length, pos)
    if (!bytesRead) throw new Error('会话记录正在变化，请稍后重试')
    const block = buf.subarray(0, bytesRead)
    for (let start = 0; start < bytesRead;) {
      const end = block.indexOf(10, start)
      const stop = end < 0 ? bytesRead : end
      if (pos + stop - state.offset > MAX_LINE_BYTES) {
        state.skipped = true
        parts = []
      } else {
        const part = block.subarray(start, stop)
        if (end < 0) { parts.push(part); break }
        const line = parts.length ? Buffer.concat([...parts, part]) : part
        if (line.length) push(line.toString('utf8'))
        parts = []
      }
      if (end < 0) break
      start = end + 1
      state.offset = pos + start
    }
    pos += bytesRead
  }
  if (parts.length) {
    const line = Buffer.concat(parts).toString('utf8')
    try { JSON.parse(line) } catch { return }
    push(line)
    state.offset = pos
  }
}
