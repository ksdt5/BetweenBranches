/** Shared allowlist for the loopback response and the instant transition
 * from a visible tree. Unknown fields never flow through to the client.
 * Session, turn and participant keys remain join keys, never display text. */
import type { Member, Snapshot, TitleChange, TreeEvent, Usage } from './zhijian'
import { actionCode, isCoordination, isMirrored, legacyAction } from './zhijian-action'
import { applyStructuralNames } from '../extension/src/zhijian-labels'
import { controlledDuty } from '../extension/src/zhijian-titles'
import { privateWarnings } from '../extension/src/zhijian-warnings'

const failures = new Set([
  '达到并发上限','调用时未找到活跃的目标代理','发送时对方尚未启动','调用已中止',
  '工具调用失败','脚本执行失败','权限不足或请求被拒绝','调用超时','任务已取消','工具返回失败状态',
])
const kinds = new Set(['spawn','failed','message','return','tool','work','followup'])
const states = new Set(['ok','failed','pending','unknown'])
const sources = new Set(['task','assignment','role','work'])
const num = (n?:number) => Number.isFinite(n) ? n : undefined
const flag = (b?:boolean) => typeof b === 'boolean' ? b : undefined

// Machine identities are constrained by the local session readers. Recheck
// them at the exposure boundary, particularly legacy provider-generated IDs.
function identity(id?:string) {
  return typeof id === 'string' && /^[\w.-]{1,300}$/.test(id) ? id : undefined
}
function usage(u:Usage):Usage {
  return {time:num(u.time)!,input:num(u.input)!,output:num(u.output)!,cached:num(u.cached)!,
    cacheUnknown:flag(u.cacheUnknown),context:num(u.context),window:num(u.window)}
}
function safeMember(m:Member, root:string, codex:boolean):Member {
  const main = m.id===root && !m.missing
  const titles:TitleChange[] = []
  if (!main && codex) {
    // Claude labels may be literal free-text descriptions. Only the Codex
    // vocabulary has an explicit allowlist. Rebuild every structural name.
    for (const c of m.titles ?? []) {
      if (Number.isFinite(c.time) && sources.has(c.source) && controlledDuty(c.title))
        titles.push({time:c.time,source:c.source,title:c.title})
    }
    if (!m.titles?.length && m.titleSource && sources.has(m.titleSource) && controlledDuty(m.title)) {
      titles.push({time:num(m.runs[0]?.start) ?? 0,source:m.titleSource,title:m.title})
    }
  }
  return {
    id:identity(m.id)!,parentId:identity(m.parentId),depth:num(m.depth),
    missing:flag(m.missing),partial:flag(m.partial),title:main?'主代理':'',
    titles:titles.length ? titles : undefined,
    runs:m.runs.map(r=>({
      start:num(r.start)!,end:num(r.end),aborted:flag(r.aborted),
      finalAnswer:r.finalAnswer ? {start:num(r.finalAnswer.start)!,end:num(r.finalAnswer.end)!,
        recordedAt:num(r.finalAnswer.recordedAt)!} : undefined,
    })),
    usage:m.usage.map(usage),
  }
}

function safeEvent(e:TreeEvent):TreeEvent {
  const tool = e.type === 'tool'
  return {
    // Both adapters already derive these IDs from SHA-256. Never pass
    // through provider call IDs or use message text as a fallback identifier.
    id:typeof e.id === 'string' && /^[a-f0-9]{24}$/.test(e.id) ? e.id : undefined,
    type:e.type,from:identity(e.from)!,to:identity(e.to),time:num(e.time)!,end:num(e.end),
    receivedAt:num(e.receivedAt),error:flag(e.error),
    status:e.status && states.has(e.status) ? e.status : undefined,
    failure:e.failure ? (failures.has(e.failure) ? e.failure : '工具调用失败') : undefined,
    text:'',
    action:tool ? legacyAction(e) : undefined,
    actionCode:tool ? actionCode(e) : undefined,
    mirrored:tool && isMirrored(e) || undefined,
    coordination:tool && isCoordination(e) || undefined,
    unconfirmedDispatch:tool && e.unconfirmedDispatch === true || undefined,
  }
}

export function privateTree(data:Snapshot):Snapshot {
  const codex = data.runtime === 'codex'
  const id = identity(data.id)!
  const members = data.members.filter(m=>identity(m.id)).map(m=>safeMember(m,id,codex))
  applyStructuralNames(members,id)
  return {
    runtime:codex?'codex':'claude',id,turn:identity(data.turn)!,
    turns:data.turns.filter(t=>identity(t.id)).map(t=>({
      id:t.id,title:'',start:num(t.start)!,end:num(t.end),members:num(t.members)!,
    })),
    members,events:data.events.filter(e=>kinds.has(e.type) && identity(e.from)).map(safeEvent),
    start:num(data.start)!,end:num(data.end)!,
    warnings:privateWarnings(data.warnings),
  }
}
