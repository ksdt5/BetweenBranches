import type { Filter } from './events'

// One default locale. Keep action codes, filter values and persisted keys stable.
export const language = 'zh-CN'
const counts = new Intl.NumberFormat(language)
const shortDate = new Intl.DateTimeFormat(language, {
  month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:false,
})
const absolute = new Intl.DateTimeFormat(language, {dateStyle:'short',timeStyle:'medium',hour12:false})
const two = (n:number) => String(n).padStart(2,'0')
export const number = (n:number) => counts.format(n)
export const date = (ms:number) => Number.isFinite(ms) ? shortDate.format(ms) : '时间未知'
export const dateTime = (ms:number) => Number.isFinite(ms) ? absolute.format(ms) : '时间未知'
export function clock(ms:number) {
  const s = Math.floor(Math.abs(ms)/1000)
  return (ms < 0 && s > 0 ? '−' : '') + (s >= 3600 ? two(Math.floor(s/3600)) + ':' : '') +
    two(Math.floor(s/60)%60) + ':' + two(s%60)
}
export function relativeStamp(ms:number, now=new Date()) {
  const when = new Date(ms)
  if (!ms || !Number.isFinite(when.getTime())) return
  const year = when.getFullYear()
  const day = (when.getMonth()+1) + '/' + when.getDate()
  const time = two(when.getHours()) + ':' + two(when.getMinutes())
  const prefix = year !== now.getFullYear() ? year + '/' + day :
    when.toDateString() === now.toDateString() ? '今天' : day
  return {iso:when.toISOString(), full:year+'/'+day+' '+time, label:prefix+' '+time}
}

export const tabs = {overview:'概况', messages:'消息', tools:'工具', records:'记录'} as const
export type Tab = keyof typeof tabs
export const categories: Record<Filter, [string,string]> = {
  all:['全部事件','全部'], tasks:['任务派发','派发'], messages:['消息交接','消息'],
  returns:['成果交回','交回'], issues:['异常/待核对','待核对'], missing:['缺接收记录','缺收端'],
}
export const eventNames = {
  spawn:'派出', failed:'派出失败', message:'消息', return:'回传',
  tool:'工具调用', work:'工作说明', followup:'追问',
}
export const text = {
  history:'历史会话', search:'搜索记录', findTask:'搜索当前任务记录', current:'查看当前事件',
  previous:'上一事件', next:'下一事件', skip:'跳过空闲', latest:'回到最新',
  play:'播放', pause:'暂停', speed:'回放速度', filter:'事件分类',
  working:'工作中', done:'已完成', returned:'已交回', tokens:'子代理累计 Token',
  show:'显示原文', hide:'隐藏原文', night:'切换到夜间模式', day:'切换到日间模式',
  online:'本机已连接', connecting:'连接中', offline:'连接中断，正在重试',
}

// Search keys only. Do not alter displayed text or hash event identities.
export function foldSearch(value:string) {
  return value.normalize('NFKC').toLowerCase()
    .replace(/[\u0610-\u061a\u0640\u064b-\u065f\u0670\u06d6-\u06ed\u200c-\u200f\u202a-\u202e\u2066-\u2069]/g,'')
    .replace(/[أإآٱ]/g,'ا')
    .replace(/[٠-٩۰-۹]/g,d=>String(d.charCodeAt(0)&15))
}
