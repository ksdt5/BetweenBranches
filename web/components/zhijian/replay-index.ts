import type { Snapshot, TreeEvent } from '../../../shared/zhijian'

// Both readers order events by their timestamp. Normalize old out-of-order
// recordings once, keeping the recorded order of equal timestamps.
export function through<T>(rows: T[], at:number, time:(v:T)=>number) {
  let lo=0, hi=rows.length
  while (lo<hi) {
    const m = (lo+hi) >>> 1
    if (time(rows[m]) <= at) lo=m+1
    else hi=m
  }
  return lo
}

const byTime = (v: TreeEvent) => v.time
const moment = (time:number) => time
export function replayIndex(data:Snapshot) {
  let events = data.events
  if (events.some((e,i)=>i && e.time < events[i-1].time))
    events = events.slice().sort((a,b)=>a.time-b.time)
  const people = new Set([data.start])
  for (const member of data.members) {
    for (const r of member.runs) {
      people.add(r.start)
      if (r.end!=null) people.add(r.end)
    }
    for (const entry of member.titles || []) people.add(entry.time)
    for (const u of member.usage) people.add(u.time)
  }
  const times = [...people].sort((a,b)=>a-b)
  // A max-end tree permits skips even when a very early call runs for the
  // whole session. Pending calls stay visible in the live frame (Infinity).
  const tools = events.filter(e=>e.type==='tool' && (e.end!=null || e.status==='pending'))
  let size=1
  while (size<tools.length) size*=2
  const ends=new Float64Array(size*2).fill(-Infinity)
  tools.forEach((e,i)=>{ends[i+size]=e.end ?? Infinity})
  for(let i=size-1;i;i--) ends[i]=Math.max(ends[i*2],ends[i*2+1])
  return {
    events,
    count:(at:number)=>through(events,at,byTime),
    memberTime:(at:number)=>times[through(times,at,moment)-1] ?? -Infinity,
    toolsAt(at:number) {
      const out:TreeEvent[]=[]
      const limit=through(tools,at,byTime)
      function visit(i:number, low:number, high:number) {
        if(low>=limit || (ends[i]!==Infinity && ends[i]<=at)) return
        if (high-low===1) { out.push(tools[low]); return }
        const mid=(low+high)>>>1
        visit(i*2,low,mid)
        visit(i*2+1,mid,high)
      }
      visit(1,0,size)
      return out
    },
  }
}
