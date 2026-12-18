import type { Member, Snapshot, TreeEvent } from '../../../shared/zhijian'
import { foldSearch, tabs, type Tab } from './locale'
import { describe, outcome, recipientEvidence } from './records'

type Person = Pick<Member,'runs'>
interface Hit {
  id?: string
  time: number
  from: string
  tab: Tab
  sender: string
  target: string
  detail: string
  original?: string
}
interface Entry {
  hit: Hit
  text: string
  runs?: Person['runs']
  since: number
  until: number
}

// A search panel owns its index. Changing privacy mode or the playback
// origin drops it. Replacing a server snapshot gives us new event identities,
// so late evidence and even corrections to an existing ID are re-evaluated.
export function recordIndex(hide: boolean, start: number, runtime?: Snapshot['runtime']) {
  const cache = new WeakMap<TreeEvent, Entry>()

  function entry(e: TreeEvent, sender: string, target: string, person: Person | undefined, at: number) {
    const old = cache.get(e)
    const runs = person?.runs
    if (old && old.runs === runs && old.hit.sender === sender && old.hit.target === target &&
        at >= old.since && (at < old.until || old.until === Infinity)) return old

    // During playback a result, an independently recorded receipt or a
    // recipient changing state can all alter the searchable evidence.
    let since = e.time, until = Infinity
    function boundary(t?: number) {
      if (t == null) return
      if (t <= at) since = Math.max(since, t)
      else until = Math.min(until, t)
    }
    boundary(e.end)
    if (e.type === 'message') {
      boundary(e.receivedAt)
      if (runs) for (const run of runs) {
        boundary(run.start)
        boundary(run.end)
        boundary(run.finalAnswer?.recordedAt)
      }
    }
    const tab: Tab = e.type === 'message' ? 'messages' : e.type === 'tool' ? 'tools' : 'records'
    const evidence = e.type === 'message' ? recipientEvidence(e,person,at,start,runtime) : {}
    const detail = [describe(e,at), outcome(e,at) === 'failed' && e.failure, ...Object.values(evidence)]
      .filter(Boolean).join(' · ')
    const original = hide ? undefined : e.type === 'tool' ? e.tool : e.text
    const hit = { id:e.id, time:e.time, from:e.from, tab, sender, target, detail, original }
    const who = target ? sender + ' → ' + target : sender
    const text = foldSearch([tabs[tab], who, detail, original].filter(Boolean).join(' · '))
    const row = { hit, text, runs, since, until }
    cache.set(e,row)
    return row
  }

  return function forFrame(events: TreeEvent[], members: ReadonlyMap<string,Person>,
    names: ReadonlyMap<string,string>, at: number) {
    const people = Array.from(members.keys(), id => ({id, text:foldSearch(names.get(id) ?? '')}))
    // Materialize newest first, stopping at one page plus the next result.
    // Even a query that scans the whole history formats each eligible row
    // just once. Later queries operate on the folded strings.
    const rows: Entry[] = []
    let next = events.length
    return function search(query: string, limit: number) {
      const term = foldSearch(query.trim())
      const hits: Hit[] = []
      for (let i = 0; hits.length <= limit; i++) {
        while (i === rows.length && next > 0) {
          const e = events[--next]
          if (e.time > at || !members.has(e.from)) continue
          const target = (e.to && names.get(e.to)) || (e.type === 'message' ? '收件人待确认' : '')
          rows.push(entry(e, names.get(e.from) ?? '成员', target, e.to ? members.get(e.to) : undefined, at))
        }
        const row = rows[i]
        if (!row) break
        if (!term || row.text.includes(term)) hits.push(row.hit)
      }
      const matched = people.filter(p => p.text.includes(term)).map(p => p.id)
      return { term, people:matched, hits:hits.slice(0,limit), more:hits.length > limit }
    }
  }
}
