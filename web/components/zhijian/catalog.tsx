import { relativeStamp } from './locale'
import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { SessionSummary } from '../../../shared/zhijian'
import { Rename, useAliases } from '../rename'
import {
  type CatalogSource, highlightParts, indexCatalog, destination, queryTerms,
  roundCaption, searchCatalog,
} from './catalog-utils'
import { Icon } from './icons'
import './catalog.css'

interface Props {
  sessions: SessionSummary[]
  hide: boolean
  currentId?: string
  onSelect: (id: string, turn?: string) => void
  close?: () => void
  initialSource?: CatalogSource
  loading: boolean
  recent?: { session: string; turn?: string }
}

const sources = { all: '全部', codex: 'Codex', claude: 'Claude Code' }
const pageSize = 36
const visibleRounds = 12

function Stamp({ms, turn = false}: {ms: number; turn?: boolean}) {
  const stamp = relativeStamp(ms)
  return stamp ? <time dateTime={stamp.iso} title={(turn ? '任务开始于 ' : '最近更新于 ') + stamp.full}>
    {stamp.label}
  </time> : null
}

function Highlight({text, terms}: {text: string; terms: string[]}) {
  return <bdi>{highlightParts(text, terms).map(({text, marked}, i) =>
    marked ? <mark key={i}>{text}</mark> : text)}</bdi>
}

interface ItemProps {
  hit: ReturnType<typeof searchCatalog>[number]
  terms: string[]
  current: boolean
  hide: boolean
  select: Props['onSelect']
}

function Item({hit, terms, current, hide, select}: ItemProps) {
  const [expanded, expand] = useState(0)
  const {row, rounds} = hit
  const {caption, turn, secondary} = destination(hit, terms, current)
  const extra = rounds.length - 1
  const listId = useId()
  const name = <span className="ef-catalog-name">
    <strong title={row.title}><Highlight text={row.title} terms={terms}/></strong>
    {row.ordinal && <small>同名 {row.ordinal}</small>}
    {current && <small>当前</small>}
  </span>
  const note = caption && <span className="ef-catalog-note" data-jump={!!(turn || secondary)} title={caption}>
    <Highlight text={caption} terms={terms}/>
    {!!(turn || secondary) && <Icon name="down" size={14}/>}
  </span>
  const meta = <span className="ef-catalog-meta">
    <span>{sources[row.source]}</span>
    {row.members > 0 && <span title="整个会话中的成员，包含主代理">{row.members} 人</span>}
    {!!row.turns.length && <span>{row.turns.length} 轮</span>}
    {row.orphan && row.title !== '上级待确认' && <span>上级待确认</span>}
    <Stamp ms={row.updated}/>
  </span>
  return <li className="ef-catalog-row" data-current={current}>
    <div className="ef-catalog-group">
      {secondary ? <div className="ef-catalog-split">
        <button type="button" className="ef-catalog-open" aria-current="true" onClick={() => select(row.id)}>{name}</button>
        <button type="button" className="ef-catalog-jump" onClick={() => select(row.id, secondary)}>{note}</button>
        {meta}
      </div> : <button type="button" className="ef-catalog-open" aria-current={current && !turn || undefined}
        onClick={() => select(row.id, turn)}>
        {name}{note}{meta}
      </button>}
      {!hide && <Rename kind="session" id={row.id} fallback={row.auto}/>}
    </div>
    {extra > 0 && <>
      <button className="ef-catalog-more" type="button" aria-expanded={!!expanded}
        aria-controls={expanded ? listId : undefined} onClick={() => expand(expanded ? 0 : visibleRounds)}>
        {expanded ? '收起匹配轮次' : '另有 ' + extra + ' 轮匹配'}
        <Icon name={expanded ? 'up' : 'down'} size={14}/>
      </button>
      {!!expanded && <div id={listId} className="ef-catalog-rounds">
        {rounds.slice(1, expanded+1).map(turn => <button type="button" key={turn.id} className="ef-catalog-round"
          onClick={() => select(row.id, turn.id)}>
          <Highlight text={roundCaption(turn, terms)} terms={terms}/>
          <Stamp ms={turn.start} turn/><Icon name="down" size={14}/>
        </button>)}
        {expanded < extra && <button className="ef-catalog-more" type="button"
          onClick={() => expand(expanded + visibleRounds)}>查看更多轮次</button>}
      </div>}
    </>}
  </li>
}

export function Catalog(props: Props) {
  // Clear the input, focus and expanded rows when crossing a privacy boundary.
  return <Directory key={String(props.hide) + props.initialSource} {...props}/>
}

function Directory({sessions, hide, currentId, onSelect, close, initialSource, loading, recent}: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const title = useId(), hint = useId()
  const alias = useAliases()
  const [source, setSource] = useState<CatalogSource>(initialSource || 'all')
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(pageSize)
  const rows = useMemo(() => indexCatalog(sessions, hide, alias), [sessions, hide, alias])
  const terms = useMemo(() => queryTerms(query), [query])
  const hits = useMemo(() => searchCatalog(rows, source, terms), [rows, source, terms])
  const pending = loading || rows.some(row => row.indexing && (source === 'all' || row.source === source))
  const resume = recent && rows.find(r => r.id === recent.session && (source === 'all' || r.source === source))
  const modal = !!close
  useLayoutEffect(() => {
    const el = dialog.current
    if (!el) return
    el.showModal()
    if (!matchMedia('(pointer: coarse)').matches) input.current?.focus()
    return () => el.close()
  }, [modal])

  function select(id: string, turn?: string) {
    close?.()
    onSelect(id, turn)
  }
  function clear() {
    setQuery('')
    setLimit(pageSize)
    input.current?.focus()
  }
  function keyboard(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
    const fromInput = e.target === input.current
    if (e.key === 'Escape' && fromInput && query) {
      e.preventDefault()
      clear()
      return
    }
    if (e.key === 'Enter' && fromInput && terms.length && hits.length) {
      e.preventDefault()
      const hit = hits[0]
      select(hit.row.id, destination(hit, terms, hit.row.id === currentId).turn)
      return
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const actions = Array.from(list.current?.querySelectorAll<HTMLButtonElement>(
      '.ef-catalog-open,.ef-catalog-jump,.ef-catalog-round,.ef-catalog-more') || [])
    const index = actions.indexOf(e.target as HTMLButtonElement)
    if (!fromInput && index < 0) return
    if (fromInput && e.key === 'ArrowUp') return
    e.preventDefault()
    const next = index + (e.key === 'ArrowDown' ? 1 : -1)
    if (next < 0) input.current?.focus()
    else actions[next]?.focus()
  }
  const content = <section className="ef-catalog" aria-labelledby={title} onKeyDown={keyboard} data-modal={modal}>
    <header className="ef-catalog-heading">
      <h2 id={title}>历史会话</h2>
      {!modal && resume && recent && !terms.length &&
        <button type="button" className="ef-catalog-resume" onClick={() => select(recent.session, recent.turn)}
          title={resume.title}>继续上次的任务<Icon name="down" size={15}/></button>}
      {close && <button type="button" className="ef-catalog-close" aria-label="关闭会话目录" title="关闭会话目录" onClick={close}>
        <Icon name="close" size={20}/>
      </button>}
    </header>
    <div className="ef-catalog-search">
      <Icon name="find" size={19}/>
      <input ref={input} type="search" dir="auto" aria-label="搜索历史会话" aria-describedby={hint}
        autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
        placeholder={hide ? '搜索会话主题或轮次' : '搜索会话名、任务或项目'}
        maxLength={120} value={query} onChange={e => { setQuery(e.target.value); setLimit(pageSize) }}/>
      {query && <button type="button" aria-label="清空搜索" title="清空搜索" onClick={clear}>
        <Icon name="close" size={17}/>
      </button>}
    </div>
    <div className="ef-catalog-sources" role="group" aria-label="会话来源">
      {(Object.keys(sources) as CatalogSource[]).map(s =>
        <button type="button" key={s} aria-pressed={source === s}
          onClick={() => { setSource(s); setLimit(pageSize) }}>{sources[s]}</button>)}
      <span role="status" aria-live="polite">{pending ? '整理中' : hits.length + ' 个会话'}</span>
    </div>
    <ul ref={list} key={source + ':' + query} className="ef-catalog-results" aria-label="会话列表">
      {hits.slice(0, limit).map(hit => <Item key={hit.row.id} current={hit.row.id === currentId}
        hit={hit} terms={terms} hide={hide} select={select}/>)}
      {hits.length > limit && <li className="ef-catalog-next"><button type="button" className="ef-catalog-more"
        onClick={() => {
          setLimit(limit + pageSize)
          requestAnimationFrame(() => list.current?.querySelectorAll<HTMLButtonElement>('.ef-catalog-open')[limit]?.focus())
        }}>查看更多会话</button></li>}
      {!hits.length && <li className="ef-catalog-empty">
        <strong>{pending ? '正在整理本地会话…' : terms.length ? '没有匹配的会话' : '暂无' +
          (source === 'all' ? '本地' : ' ' + sources[source] + ' ') + '会话'}</strong>
        {!pending && !terms.length && source === 'all' &&
          <p>在 Codex 或 Claude Code 中开始一次会话。发现本地记录后，这里会自动更新。</p>}
        {!pending && !!terms.length && <p>换个主题词，或试试已知的轮次。</p>}
        {!pending && source !== 'all' && <button type="button" onClick={() => {setSource('all'); setLimit(pageSize)}}>查看全部来源</button>}
      </li>}
    </ul>
    <footer id={hint}>{hide ? '已隐藏原文与自定名，仅查主题和轮次。'
      : '仅查名称、主题、轮次和项目，不含正文。'}</footer>
  </section>
  if (!close) return content
  return <dialog ref={dialog} className="ef-catalog-modal" aria-labelledby={title}
    onCancel={e => { if (e.target === e.currentTarget) { e.preventDefault(); close() } }}
    onClick={e => { if (e.target === e.currentTarget) close() }}>
    {content}
  </dialog>
}
