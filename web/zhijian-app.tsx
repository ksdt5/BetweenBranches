import { useCallback, useEffect, useRef, useState } from 'react'
import type { SessionSummary, Snapshot, TreeProps } from '../shared/zhijian'
import { privateTree } from '../shared/zhijian-private'
import { language } from './components/zhijian/locale'
import ZhijianTree from './components/zhijian'
import { Catalog } from './components/zhijian/catalog'
import { Brand, Preferences } from './components/zhijian/chrome'
import { useDirectory } from './components/zhijian/directory-data'

type Route = { session?: string; turn?: string; claude?: boolean; offset?: number }
function routeFromHash(): Route {
  const params = new URLSearchParams(location.hash.slice(1))
  const offset = params.get('at')
  // Earlier bookmarks included a view hint. Keep the session and turn intact.
  return {
    session: params.get('session') || undefined, turn: params.get('turn') || undefined,
    offset: params.has('turn') && offset && /^\d{1,12}$/.test(offset) ? Number(offset) : undefined,
    claude: !params.get('session') && params.get('view') === 'claude',
  }
}
function navigate({session,turn}:Route) {
  const q = new URLSearchParams()
  if (session) q.set('session',session)
  if (turn) q.set('turn',turn)
  location.hash = q.toString()
}
const lastTurns = new Map<string,string>()
type Load = { key:string; data:Snapshot; hide:boolean }
type Status = TreeProps['status']

/** Only index revisions are polled. Download the chosen projection iff the
 * group changed. A fresh snapshot also repairs gaps after sleep or restart. */
function useHistory(route:Route, hide:boolean) {
  const [sessions,setSessions] = useState<SessionSummary[]>([])
  const [loaded,setLoaded] = useState<Load>()
  const [status,setStatus] = useState<Status>('connecting')
  const [error,setError] = useState('')
  const {session,turn} = route
  const key = JSON.stringify([session,turn])
  // Clear ordinary text synchronously on a privacy change. Keep stable
  // timeline data so the tree, focus and paused position need not remount.
  if (loaded && loaded.key !== key) setLoaded(undefined)
  else if (loaded && hide && !loaded.hide) setLoaded({key,hide,data:privateTree(loaded.data)})
  // Session-only links normally follow the newest turn. A review is pinned
  // until the user explicitly returns to live, including while offline.
  const held = useRef<{key:string; turn?:string}>({key})
  const holdTurn = useCallback((id?:string) => {
    if (turn || !session) return
    held.current = {key, turn:id}
    const hash = new URLSearchParams(location.hash.slice(1))
    if (hash.get('session') !== session) return
    if (id) hash.set('turn',id)
    else hash.delete('turn')
    history.replaceState(null,'','#' + hash.toString())
  }, [key,session,turn])
  useEffect(() => {
    if (held.current.key !== key) held.current = {key}
    const requested = () => turn || (held.current.key === key ? held.current.turn : undefined)
    let stopped = false, timer = 0, running = false, revision = '', failures = 0
    const abort = new AbortController()
    const tags = new Map<string,string>()
    let listing:SessionSummary[] = []
    async function read<T>(url:string):Promise<T | null> {
      const headers:Record<string,string> = {'X-Zhijian':'zhijian'}
      const tag = tags.get(url)
      if (tag) headers['If-None-Match'] = tag
      const response = await fetch(url, {
        headers, cache:'no-store', redirect:'error',
        signal:AbortSignal.any([abort.signal,AbortSignal.timeout(30000)]),
      })
      if (response.status === 304) return null
      if (response.status === 404) throw new RangeError()
      if (!response.ok) throw new Error()
      const body = await response.json()
      tags.set(url,response.headers.get('etag') ?? '')
      return body as T
    }
    async function tick() {
      if (stopped || running) return
      clearTimeout(timer)
      running = true
      try {
        const updates = await read<SessionSummary[]>('/api/sessions')
        if (stopped) return
        if (updates) {listing = updates; setSessions(listing)}
        const row = listing.find(s=>s.id === session)
        const target = requested()
        const version = row && row.updated + ':' + row.members + ':' + (target || '')
        if (session && (!version || revision !== version || failures)) {
          const url = (hide ? '/api/private-tree/' : '/api/tree/') + encodeURIComponent(session) + (target ? '/' + encodeURIComponent(target) : '')
          const data = await read<Snapshot>(url)
          if (stopped) return
          // The user can freeze or release a turn while its request is in
          // flight. Never reuse a validator for a discarded snapshot.
          if (target !== requested()) { tags.delete(url); return }
          if (data) {
            if (data.id !== session) {
              navigate({session:data.id,turn:data.turn})
              return
            }
            lastTurns.set(session, data.turn)
            try {localStorage.setItem('zhijian.last',JSON.stringify([session,data.turn]))} catch {}
            setLoaded({key,data,hide})
          }
          revision = version || ''
        }
        setStatus('online')
        setError('')
        failures = 0
      } catch (err) {
        if (stopped) return
        if (err instanceof RangeError) {
          setError('暂时找不到该会话或任务。记录补齐后会自动重试。')
          setStatus('online')
        } else {
          setStatus('offline')
          failures++
        }
      } finally {
        running = false
        if (!stopped) timer = window.setTimeout(tick, document.hidden ? 12000 : Math.min(8000, 1800 * 2 ** Math.min(failures,3)))
      }
    }
    setError('')
    setStatus('connecting')
    void tick()
    document.addEventListener('visibilitychange',tick)
    window.addEventListener('online',tick)
    return () => {
      stopped = true
      abort.abort()
      clearTimeout(timer)
      window.removeEventListener('online',tick)
      document.removeEventListener('visibilitychange',tick)
    }
  },[session,turn,key,hide])
  return { sessions, holdTurn, data:loaded?.key === key ? loaded.data : undefined, status, error }
}

function lastSelection(sessions:SessionSummary[]): {session:string;turn?:string} | undefined {
  try {
    const [session,turn] = JSON.parse(localStorage.getItem('zhijian.last') || '[]')
    if (sessions.some(s=>s.id === session)) return {session,turn}
  } catch {}
}
function preference(key: string, fallback: boolean) {
  try { return (localStorage.getItem('zhijian.' + key) ?? String(fallback)) === 'true' }
  catch { return fallback }
}

function usePreference(key:'night'|'hide', fallback:boolean) {
  const [value, set] = useState(() => preference(key,fallback))
  useEffect(() => {
    function sync(e: StorageEvent) {
      if (e.key == null || e.key === 'zhijian.' + key) set(preference(key,fallback))
    }
    window.addEventListener('storage',sync)
    return () => window.removeEventListener('storage',sync)
  }, [key, fallback])
  return [value, () => {
    try { localStorage.setItem('zhijian.' + key, String(!value)) } catch {}
    set(!value)
  }] as const
}

export default function ZhijianApp() {
  const [route,setRoute] = useState(routeFromHash)
  const [open,setOpen] = useState(false)
  const [night,toggleNight] = usePreference('night', matchMedia('(prefers-color-scheme: dark)').matches)
  // A fresh browser receives only the reduced projection until the user
  // chooses to show text. Existing explicit preferences still win.
  const [hide,toggleHide] = usePreference('hide',true)
  const settings = {hide,night,toggleHide,toggleNight}
  useEffect(()=>{
    const change = () => { setOpen(false); setRoute(routeFromHash()) }
    window.addEventListener('hashchange',change)
    return () => window.removeEventListener('hashchange',change)
  },[])
  const {data,status,sessions:feed,error,holdTurn} = useHistory(route,hide)
  const catalog = useDirectory(feed, hide, open || !route.session)
  const {sessions} = catalog
  const onSession = (session:string, turn?:string) => {
    setOpen(false)
    // Selecting the visible item also dismisses the dialog, without
    // replacing a millisecond bookmark or a paused branch review.
    if (data?.id === session && (!turn || turn === data.turn)) return
    navigate({session,turn:turn ?? lastTurns.get(session)})
  }
  const loading = catalog.loading || (!feed.length && status === 'connecting')
  const directory = {open,loading,setOpen}
  if (route.session && !error && data) {
    return <ZhijianTree key={JSON.stringify([data.id,data.turn,route.offset])} offset={route.offset}
      {...{data,status,sessions,onSession,holdTurn,directory,settings}}
      onTurn={turn=>navigate({session:data.id,turn})}/>
  }
  const note = status === 'offline' ? '本机服务已断开，正在重连…' : error ||
    (route.session ? '正在读取本地记录…' : catalog.error ? '目录暂时无法更新，正在重试…' : '')
  return <main className="ef ef-landing" data-private={hide} data-night={night} lang={language}>
    <header className="ef-top"><Brand/><Preferences {...settings}/></header>
    {note && <p className="ef-landing-info" role="status">{note}</p>}
    {(!route.session || error) && <Catalog key={String(hide) + String(route.claude)} {...{sessions,hide,loading}}
      initialSource={route.claude ? 'claude' : 'all'} recent={error ? undefined : lastSelection(sessions)}
      onSelect={onSession}/>}
    {route.session && error && <button className="ef-landing-back" onClick={()=>navigate({})}>返回会话列表</button>}
  </main>
}
