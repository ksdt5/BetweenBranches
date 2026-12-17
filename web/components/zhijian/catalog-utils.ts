import { foldSearch } from './locale'
import type { SessionSummary } from '../../../shared/zhijian'

export type CatalogSource = 'all' | 'codex' | 'claude'
export type CatalogAlias = (kind: 'session' | 'turn', id: string, fallback: string) => string
type TurnName = { id: string; title: string; safeTitle?: string }

function suggested(row: { title?: string; safeTitle?: string }, hide: boolean) {
  const name = (hide ? row.safeTitle : row.title || row.safeTitle)?.trim()
  return name && !/^第\s*\d+\s*轮(任务)?$/.test(name) ? name : ''
}

export function sessionTitle(row: SessionSummary, hide: boolean, alias?: CatalogAlias) {
  let auto = suggested(row, hide)
  if (!auto) for (const turn of row.turns ?? []) {
    auto = suggested(turn, hide)
    if (auto) break
  }
  auto ||= (row.orphan ? '上级待确认' :
    row.members > 1 ? '多人协作' : row.members === 1 ? '单人会话' : '本机会话')
  return (!hide && alias?.('session', row.id, '')) || auto
}

export function turnTitle(turn: TurnName, index: number, hide: boolean, alias?: CatalogAlias) {
  return (!hide && alias?.('turn', turn.id, '')) || suggested(turn, hide) || '第 ' + (index + 1) + ' 轮任务'
}

const fold = (text: string) => foldSearch(text).replace(/[\s_‐‑–-]+/g, '')
const searchable = (...fields: string[]) => fields.map(fold).join('\0')
export function queryTerms(input: string) {
  // Keep a numbered turn intact. In particular, 第 2 轮 should not hit 第 20 轮.
  const words = foldSearch(input).replace(/第\s*(\d+)\s*轮/g, '第$1轮')
    .replace(/\0/g, ' ').trim().split(/\s+/).map(fold).filter(Boolean)
  return [...new Set(words)]
}

interface Round {
  id: string; index: number; title: string; auto: string; words: string; start: number
  custom: boolean; topics?: string[]
}
export interface CatalogEntry {
  id: string; source: 'codex' | 'claude'; updated: number; members: number; orphan?: boolean
  title: string; auto: string; project: string; recent: string; scope: string; words: string
  recentTurnId?: string; turns: Round[]; topics: string[]; indexing?: boolean; ordinal?: number
}
interface Hit { row: CatalogEntry; rounds: Round[] }

// Read aliases once per catalog/alias revision, never on each keystroke.
// Materialize only permitted fields. A private index never opens local labels,
// and never retains normal titles, project names, excerpts or original rows.
export function indexCatalog(sessions: SessionSummary[], hide: boolean, alias?: CatalogAlias) {
  const duplicates = new Map<string, CatalogEntry[]>()
  const rows = sessions.map((s): CatalogEntry => {
    const title = sessionTitle(s, hide, alias)
    const auto = sessionTitle(s, hide)
    const project = hide ? '' : s.project?.trim() || ''
    const recent = (hide ? s.safeRecent : s.recent)?.trim() || ''
    const recentTurnId = hide ? s.safeRecentTurnId : s.recentTurnId
    const source = s.runtime === 'claude' ? 'claude' : 'codex'
    const turns = s.turns?.map((t, index) => {
      const auto = suggested(t, hide)
      const title = turnTitle(t, index, hide, alias)
      return { id: t.id, index, start: t.start, title, auto, topics: t.keywords,
        custom: title !== (auto || '第 ' + (index+1) + ' 轮任务'),
        words: searchable(title, auto, t.id===recentTurnId ? recent : '', '第' + (index+1) + '轮', ...(t.keywords ?? [])) }
    }).reverse() || []
    const entry: CatalogEntry = {
      id: s.id, source, updated: s.updated, members: s.members, orphan: s.orphan,
      title, auto, project, recent, recentTurnId, turns, indexing: s.indexing,
      scope: searchable(title, auto, project),
      words: searchable(recent, ...(s.keywords ?? [])),
      topics: s.keywords ?? [],
    }
    // Only add a visible ordinal when even the source and minute coincide.
    const identity = [source, fold(title), Math.floor(s.updated / 60000)].join('\0')
    const group = duplicates.get(identity)
    if (group) group.push(entry)
    else duplicates.set(identity, [entry])
    return entry
  })
  for (const group of duplicates.values()) if (group.length > 1) {
    group.sort((a, b) => a.id.localeCompare(b.id)).forEach((row, i) => { row.ordinal = i + 1 })
  }
  return rows
}

export function searchCatalog(rows: CatalogEntry[], source: CatalogSource, terms: string[]): Hit[] {
  const hits: Hit[] = []
  const numbered = terms.find(t => /^第\d+轮$/.test(t))
  for (const row of rows) {
    if (source !== 'all' && row.source !== source) continue
    if (!terms.length) { hits.push({ row, rounds: [] }); continue }
    // A project or session name may qualify a particular turn. Never stitch
    // separate turns together to invent a more specific destination.
    const missing = terms.filter(t => !row.scope.includes(t))
    const rounds = row.turns.filter(turn => {
      if (numbered && numbered !== '第' + (turn.index + 1) + '轮') return false
      return missing.length ? missing.every(t => turn.words.includes(t)) : terms.some(t => turn.words.includes(t))
    })
    if (rounds.length || (!numbered && missing.every(t => row.words.includes(t)))) hits.push({row, rounds})
  }
  return hits
}

export function roundCaption(turn: Round, terms: string[]) {
  const prefix = '第 ' + (turn.index + 1) + ' 轮'
  const unseen = terms.filter(t => !fold(turn.title).includes(t) && !fold(prefix).includes(t))
  const origin = turn.auto && unseen.some(t => fold(turn.auto).includes(t))
  const topic = unseen.length && turn.topics?.find(t => unseen.some(word => fold(t).includes(word)))
  if (!turn.auto && !turn.custom) return prefix + ' · ' + (topic || '暂无任务名称')
  return prefix + ' · ' + turn.title + (origin ? '（自动名称为' + turn.auto + '）' : topic ? ' · ' + topic : '')
}

// Keep the destination and its caption inseparable. For the open session
// a suggested (not queried) round is a separate link: selecting the heading
// simply returns to the current playhead, even if it belongs to another turn.
export function destination({row, rounds}: Hit, terms: string[], current = false):
  {caption: string; turn?: string; secondary?: string} {
  function jump(round: Round, summary = false) {
    const byDetail = row.recentTurnId === round.id && row.recent && terms.some(t =>
      fold(row.recent).includes(t) && !fold(round.title).includes(t))
    const caption = (summary || byDetail) && !round.custom && row.recent
      ? '第 ' + (round.index + 1) + ' 轮 · ' + row.recent : roundCaption(round, terms)
    return current && !rounds.length ? {caption, secondary:round.id} : {caption, turn:round.id}
  }
  if (rounds.length) return jump(rounds[0])
  const unseen = terms.filter(t => !fold(row.title).includes(t))
  if (unseen.some(t => fold(row.auto).includes(t))) return {caption:'自动名称 · ' + row.auto}
  if (unseen.some(t => fold(row.project).includes(t))) return {caption:'项目 · ' + row.project}
  if (unseen.some(t => fold(row.recent).includes(t))) return {caption:'最近 · ' + row.recent}
  if (unseen.length) {
    const topic = row.topics.find(t => unseen.some(word => fold(t).includes(word)))
    return {caption:topic ? '相关主题 · ' + topic : '相关主题匹配'}
  }
  const latest = row.turns[0]
  if (latest?.custom && latest.title !== row.title) return jump(latest)
  if (row.recent && row.recent !== row.title) {
    // A recent action may differ from the title of its source turn and
    // coincide with an older title. Prefer the recorded source identity.
    const turn = row.recentTurnId ? row.turns.find(t=>t.id===row.recentTurnId)
      : row.turns.find(t => t.title === row.recent)
    return turn ? jump(turn, true) : {caption:'最近 · ' + row.recent}
  }
  const distinct = row.turns.find(t => (t.auto || t.custom) && t.title !== row.title)
  if (distinct) return jump(distinct)
  if (row.project && row.project !== row.title) return {caption:'项目 · ' + row.project}
  return {caption:row.indexing ? '正在整理本地任务…' : ''}
}

// Highlight slices from the display string, never from the user's input.
// NFKC, punctuation folding and case conversion may change UTF-16 offsets.
export function highlightParts(text: string, terms: string[]) {
  const parts: { text: string; marked: boolean }[] = []
  if (!terms.length) return [{ text, marked: false }]
  const offsets: number[] = [], ends: number[] = []
  let key = '', offset = 0
  for (const char of text) {
    const word = fold(char)
    for (let i=0; i<word.length; i++) {
      offsets.push(offset)
      ends.push(offset + char.length)
    }
    key += word
    offset += char.length
  }
  const matched = new Uint8Array(text.length)
  for (const term of terms) if (term) {
    for (let i = key.indexOf(term); i >= 0; i = key.indexOf(term, i+1))
      matched.fill(1, offsets[i], ends[i + term.length - 1])
  }
  let from = 0
  for (let i = 1; i <= text.length; i++) if (matched[i] !== matched[from]) {
    parts.push({ text:text.slice(from, i), marked: !!matched[from] })
    from = i
  }
  return parts
}
