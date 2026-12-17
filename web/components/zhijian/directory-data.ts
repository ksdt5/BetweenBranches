import { useEffect, useMemo, useRef, useState } from 'react'
import type { SessionSummary } from '../../../shared/zhijian'

interface Result {
  hide: boolean
  rows: SessionSummary[]
  error?: boolean
}

/** This is separate from the lightweight revision feed. A cold index can
 * finish in batches without delaying the initial tree. No query or alias
 * crosses the network. Discard the entire generation on privacy changes. */
export function useDirectory(feed: SessionSummary[], hide: boolean, expanded: boolean) {
  const [result, replace] = useState<Result>()
  const wake = useRef<() => void>(() => {})
  useEffect(() => {
    let stopped = false, timer = 0, running = false, queued = false
    let etag = '', updated = 0, incomplete = false, rows: SessionSummary[] = []
    const abort = new AbortController()
    const schedule = (delay:number) => {
      clearTimeout(timer)
      timer = window.setTimeout(poll, delay)
    }
    async function poll() {
      if (stopped) return
      if (running) { queued = true; return }
      running = true
      queued = false
      try {
        const headers:Record<string,string> = {'X-Zhijian':'zhijian'}
        if (etag) headers['If-None-Match'] = etag
        const response = await fetch(hide ? '/api/catalog' : '/api/catalog/visible', {
          headers, cache:'no-store', redirect:'error',
          signal:AbortSignal.any([abort.signal,AbortSignal.timeout(30000)]),
        })
        if (response.status !== 304) {
          if (!response.ok) throw new Error()
          const received = await response.json()
          if (stopped || !Array.isArray(received)) return
          rows = received
          etag = response.headers.get('etag') ?? ''
          incomplete = rows.some(s=>s.indexing)
          replace({hide, rows})
        }
        updated = Date.now()
      } catch {
        if (stopped) return
        etag = ''
        replace({hide,rows,error:true})
        incomplete = true
      } finally {
        running = false
        if (!stopped && (incomplete || queued)) schedule(etag && incomplete ? 850 : 3400)
      }
    }
    wake.current = () => {
      if (!running) schedule(Math.max(0,(incomplete ? 850 : 3000) - (Date.now()-updated)))
      else queued = true
    }
    replace(undefined)
    void poll()
    window.addEventListener('online',wake.current)
    document.addEventListener('visibilitychange',wake.current)
    return () => {
      stopped = true
      clearTimeout(timer)
      abort.abort()
      window.removeEventListener('online',wake.current)
      document.removeEventListener('visibilitychange',wake.current)
    }
  }, [hide])
  useEffect(() => { wake.current() }, [feed,expanded])
  const snapshot = result?.hide === hide ? result : undefined
  const sessions = useMemo(() => {
    if (!snapshot || !feed.length) return feed
    const rich = new Map(snapshot.rows.map(s=>[s.id,s]))
    return feed.map(s => {
      const meta = rich.get(s.id)
      return meta ? {...meta, ...s} : s
    })
  }, [feed,snapshot])
  return {sessions, loading: !snapshot || sessions.some(s=>s.indexing), error:!!snapshot?.error}
}
