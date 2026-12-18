import { useMemo, useState } from 'react'
import type { Snapshot, TreeEvent } from '../../../shared/zhijian'
import { Icon } from './icons'
import type { LiveMember } from './model'
import { clock, tabs, text, type Tab } from './locale'
import { recordIndex } from './search-index'
import './search.css'

interface Props {
  runtime: Snapshot['runtime']
  members: Map<string, LiveMember>
  names: Map<string,string>
  events: TreeEvent[]
  start: number
  at: number
  hide: boolean
  choose: (id: string, tab?: Tab, eventId?: string) => void
  close: () => void
}

export function Search({runtime, members, names, events, start, at, hide, choose, close}: Props) {
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(40)
  const index = useMemo(() => recordIndex(hide,start,runtime), [hide,start,runtime])
  const search = useMemo(() => index(events,members,names,at), [index,events,members,names,at])
  const { term, people, hits, more } = search(query,limit)
  return <aside className="ef-details ef-search" aria-label={text.search}>
    <header>
      <input type="search" dir="auto" autoFocus value={query} autoComplete="off" spellCheck={false} autoCorrect="off" autoCapitalize="off" aria-label="输入搜索内容"
        placeholder={hide ? '搜索职责、工具或消息方向' : '搜索职责、工具或消息内容'}
        onChange={event => {setQuery(event.target.value); setLimit(40)}} />
      <button title="关闭搜索" aria-label="关闭搜索" onClick={close}><Icon name="close" size={20}/></button>
    </header>
    <article key={term}>
      <small>仅查看当前时间之前的记录{hide && '，已隐藏原文'}。</small>
      {people.length > 0 && <div>{people.map(id =>
        <button key={id} onClick={() => choose(id)}><bdi dir="auto">{names.get(id)}</bdi></button>)}</div>}
      {!people.length && !hits.length && <p>没有找到匹配的记录。</p>}
      {hits.map(({id, from, time, tab, sender, target, detail, original}, i) => <button key={i}
        onClick={()=>choose(from, tab, id)}><small>{clock(time - start)} · {tabs[tab]}</small>
        <b dir="ltr"><bdi dir="auto">{sender}</bdi>{target && <> → <bdi dir="auto">{target}</bdi></>}</b>
        <span>{detail}{original && <> · <bdi dir="auto">{original}</bdi></>}</span></button>)}
      {more && <button onClick={() => setLimit(limit + 40)}>查看更多</button>}
    </article>
  </aside>
}
