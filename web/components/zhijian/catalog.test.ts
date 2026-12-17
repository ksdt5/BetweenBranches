import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import type { SessionSummary } from '../../../shared/zhijian'
import {
  type CatalogAlias, type CatalogSource, highlightParts, indexCatalog, destination, queryTerms,
  roundCaption, searchCatalog, sessionTitle, turnTitle,
} from './catalog-utils'

const example: SessionSummary = {
  id:'first', updated:1_800_000_000_000, members:4,
  title:'改进导航搜索', safeTitle:'开发工具', project:'Map-Editor', recent:'核对按键顺序',
  keywords:['网页','Web'],
  turns:[
    {id:'keys', start:50, title:'核对按键顺序', safeTitle:'检查界面', keywords:['Keyboard']},
    {id:'first-search', start:60, title:'检查搜索结果', safeTitle:'检查界面'},
    {id:'latest', start:80, title:'优化搜索界面', safeTitle:'优化工具', keywords:['UI']},
    {id:'weak', start:90, title:''},
  ],
}
const solo: SessionSummary = {
  id:'second', runtime:'claude', updated:400, members:1, title:'整理读书笔记', safeTitle:'整理资料',
  keywords:['阅读','Reader'],
}
const alias: CatalogAlias = (kind, id, fallback) => kind === 'session' && id === 'first' ? '手工名称' :
  kind === 'turn' && id === 'latest' ? '最新短名' : fallback

function find(input: string, source: CatalogSource = 'all', hide = false) {
  return searchCatalog(indexCatalog([example, solo], hide, alias),source,queryTerms(input))
}
function matchCaption(hit: ReturnType<typeof find>[number], terms: string[]) {
  return destination(hit, terms).caption
}
function hint(input: string) {
  return matchCaption(find(input)[0], queryTerms(input))
}

test('a hidden index never reads aliases or holds visible titles, project, recent words or legacy labels', () => {
  const row = {...example, label:'旧标签'}
  const hidden = indexCatalog([row], true, () => { throw new Error('unexpected alias request') })
  const text = JSON.stringify(hidden)
  assert.doesNotMatch(text,/手工名称|Map-Editor|mapeditor|核对按键|旧标签|搜索|最新短名|按键/)
  for (const term of ['手工名称','map','搜索','按键','最新短名','旧标签','first-search'])
    assert.equal(searchCatalog(hidden,'all',queryTerms(term)).length,0)
  assert.equal(hidden[0].title,'开发工具')
  assert.equal(find('界面','all',true)[0].rounds.length,2)
  assert.equal(find('KEYBOARD','codex',true)[0].rounds[0].id,'keys')
  assert.equal(sessionTitle(row,false,alias),'手工名称')
  assert.equal(sessionTitle(row,true,alias),'开发工具')
  assert.equal(turnTitle(row.turns![2],2,false,alias),'最新短名')
  assert.equal(turnTitle(row.turns![2],2,true,alias),'优化工具')
})

test('heading, aliases and original topics all remain searchable with a specific destination', () => {
  assert.equal(find('手工名称')[0].rounds.length,0)
  assert.match(hint('导航'),/自动名称 · 改进导航搜索/)
  assert.equal(hint('MAP editor'),'项目 · Map-Editor')
  assert.equal(hint('阅读'),'相关主题 · 阅读')
  assert.deepEqual(find('搜索')[0].rounds.map(t=>t.id), ['latest','first-search'])
  assert.equal(find('最新短名')[0].rounds[0].id,'latest')
  assert.equal(find('优化搜索')[0].rounds[0].id,'latest')
  assert.equal(hint('优化搜索'),'第 3 轮 · 最新短名（自动名称为优化搜索界面）')
  assert.equal(find('Map-Editor   按键')[0].rounds[0].id,'keys')
  assert.equal(find('核对 结果').length,0)
  assert.equal(find('搜索 结果')[0].rounds[0].id,'first-search')
  assert.match(hint('第 4 轮'),/第 4 轮 · 暂无任务名称/)
})

test('an unavailable title uses structure, not IDs, and query normalization keeps turn boundaries', () => {
  const missing = {...example, title:undefined, safeTitle:undefined, turns:Array.from({length:21},
    (_,i) => ({id:'t'+i, start:i, title:'第 '+(i+1)+' 轮'}))}
  assert.equal(sessionTitle(missing,true),'多人协作')
  assert.equal(sessionTitle({...missing,orphan:true},true),'上级待确认')
  assert.equal(sessionTitle({...solo, safeTitle:undefined},true),'单人会话')
  assert.equal(turnTitle(missing.turns[1],1,true),'第 2 轮任务')
  const index = indexCatalog([missing],true)
  assert.deepEqual(searchCatalog(index,'codex',queryTerms('第 ２ 轮'))[0].rounds.map(t=>t.id),['t1'])
  assert.deepEqual(queryTerms('  读书 读书  ＭＡＰ-Ｅditor  '),['读书','mapeditor'])
  assert.deepEqual(queryTerms('\u0000\u3000'),[])
})

test('the latest manual topic takes precedence over weak follow-ups and older recent material', () => {
  assert.equal(hint(''),'第 1 轮 · 核对按键顺序')
  const rows = indexCatalog([example], false, (_, id, fallback) => id==='weak' ? '检查移动端' : fallback)
  assert.equal(matchCaption(searchCatalog(rows,'all',[])[0],[]),'第 4 轮 · 检查移动端')
  const noRecent = indexCatalog([{...example, recent:undefined, turns:example.turns!.slice(0,3)}],false,alias)
  assert.equal(matchCaption(searchCatalog(noRecent,'all',[])[0],[]),'第 3 轮 · 最新短名')
  assert.match(roundCaption(noRecent[0].turns[0],[]),/最新短名/)
})

test('private summaries and matches use only controlled topics and meaningful distinct rounds', () => {
  const rows = indexCatalog([{...example,safeRecent:'界面设计'}],true)
  assert.equal(matchCaption(searchCatalog(rows,'all',[])[0],[]),'最近 · 界面设计')
  assert.equal(searchCatalog(rows,'all',queryTerms('界面设计')).length,1)
  assert.equal(searchCatalog(rows,'all',queryTerms('核对按键')).length,0)
  const same = indexCatalog([{...example,safeTitle:'优化工具'}],true)
  assert.equal(matchCaption(searchCatalog(same,'all',[])[0],[]),'第 2 轮 · 检查界面')
  const fields = queryTerms('keyboard')
  assert.equal(matchCaption(searchCatalog(same,'all',fields)[0],fields),'第 1 轮 · 检查界面 · Keyboard')
})

test('numbered turn queries target their actual index, not a later mention in a title', () => {
  const rows = indexCatalog([{
    ...example, title:'核对第 1 轮',
    turns:[...example.turns!,{id:'mention', start:190, title:'继续第 1 轮'}],
  }],false)
  assert.deepEqual(searchCatalog(rows,'all',queryTerms('第 1 轮'))[0].rounds.map(t => t.id),['keys'])
})

test('a displayed earlier round opens that round, keeping the current session heading non-destructive', () => {
  const data = {...example, recent:'检查搜索结果', turns:example.turns!.slice(0,3)}
  const rows = indexCatalog([data], false)
  const hit = searchCatalog(rows, 'all', [])[0]
  assert.deepEqual(destination(hit, []), {caption:'第 2 轮 · 检查搜索结果',turn:'first-search'})
  assert.deepEqual(destination(hit, [], true), {caption:'第 2 轮 · 检查搜索结果',secondary:'first-search'})
  const words = queryTerms('第 2 轮')
  const explicit = searchCatalog(rows, 'all', words)[0]
  assert.deepEqual(destination(explicit, words, true),{caption:'第 2 轮 · 检查搜索结果',turn:'first-search'})
  const noTurn = searchCatalog(rows, 'all', queryTerms('Map'))[0]
  assert.deepEqual(destination(noTurn,queryTerms('Map')),{caption:'项目 · Map-Editor'})
})

test('runtime filters, single-agent rows and same-minute duplicate names keep their identity and order', () => {
  assert.equal(find('','claude').length,1)
  assert.equal(find('读书','codex').length,0)
  assert.equal(find('rEaDer','claude')[0].row.id,'second')
  const a = {...solo, id:'a'}, b = {...solo, id:'b'}
  const rows = indexCatalog([b,a,{...solo, id:'c', updated:65_000}],false)
  assert.deepEqual(rows.map(r => [r.id,r.ordinal]),[['b',2],['a',1],['c',undefined]])
  assert.equal(indexCatalog([a,b],false)[0].ordinal,1)
  assert.equal(searchCatalog(rows,'all',queryTerms('笔记')).length,3)
  assert.equal(searchCatalog([],'all',[]).length,0)
})

test('literal highlights are slices of display text even for punctuation, wide letters and emoji', () => {
  const label='🌿 使用 ＭＡＰ–Editor 搜索'
  const parts=highlightParts(label,queryTerms('mapeditor 搜索'))
  assert.equal(parts.map(p=>p.text).join(''),label)
  assert.deepEqual(parts.filter(p=>p.marked).map(p=>p.text),['ＭＡＰ–Editor','搜索'])
  assert.deepEqual(highlightParts('项目',queryTerms('(.*) [X]')), [{text:'项目',marked:false}])
  assert.deepEqual(highlightParts('aaa',queryTerms('aa')), [{text:'aaa',marked:true}])
})

test('keystrokes search the prepared index without opening storage again', () => {
  let reads = 0
  const rows = indexCatalog(Array.from({length:500}, (_,i)=>({...example,id:'s'+i})), false,
    (_, _id, none) => { reads++; return none })
  const initial = reads
  for (const query of ['M','Ma','Map','Map   KEYBOARD',''])
    assert.equal(searchCatalog(rows,'all',queryTerms(query)).length,500)
  assert.equal(reads,initial)
})

test('a recent action remains attached to its own turn despite an earlier identical title',()=>{
  const source = {...example, title:'页面检查', recent:'检查保存权限', recentTurnId:'last',
    turns:[{id:'early',title:'检查保存权限',start:1}, {id:'last',title:'排查保存失败',start:2}]}
  const rows = indexCatalog([source],false)
  for (const q of ['','保存权限']) {
    const terms = queryTerms(q)
    const hit = searchCatalog(rows,'all',terms)[0]
    assert.deepEqual(destination(hit,terms),{caption:'第 2 轮 · 检查保存权限',turn:'last'})
  }
  assert.equal(indexCatalog([source],true)[0].recentTurnId,undefined)
})
