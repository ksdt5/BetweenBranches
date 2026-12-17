import { applyStructuralNames } from '../../../extension/src/zhijian-labels'
import type { Member, TitleSource } from '../../../shared/zhijian'

const sourceLabels: Record<TitleSource,string> = {
  assignment:'职责取自明确指派。',
  task:'职责根据任务代号推断。',
  role:'职责根据角色字段推断。',
  work:'根据工作说明推断。',
  structure:'职责依据不足，暂按分工位置称呼。',
}

// Claude task descriptions are free text. When the transcript is hidden
// they cannot be used as names, search hints or graph tooltips.
export function privateClaudeNames(people: Member[], root: string) {
  const copy = people.map(m => m.id === root ? m : {
    ...m, title: '', task: undefined, titles: undefined, titleSource: undefined,
  })
  applyStructuralNames(copy,root)
  return copy
}

/** One display vocabulary for the tree, journal, member picker and messages.
 * IDs and paths are for joining records only. An alias never changes identity. */
export function memberNames(people: Member[], root: string | undefined,
  aliases: Map<string,string>, at: number) {
  const names = new Map<string,string>()
  const reasons = new Map<string,string>()
  const used = new Set<string>()
  const count = new Map<string,number>()
  for (const m of people) {
    if (m.parentId && (m.runs[0]?.start ?? Infinity) <= at) {
      count.set(m.parentId,(count.get(m.parentId) || 0) + 1)
    }
  }
  for (const [index,m] of people.entries()) {
    if (m.id !== root && m.runs.length && m.runs[0].start > at) continue
    const alias = aliases.get(m.id)
    const label = m.titles?.findLast(t => t.time <= at)
    const base = label?.title ?? (m.titles?.length ? '' : m.title)
    const suggested = base && base !== '职责待确认' ? base : '成员 ' + (index + 1)
    const title = m.id === root ? '主代理' : alias || suggested
    let candidate = title, n = 1
    while (used.has(candidate)) candidate = title + ' ' + ++n
    used.add(candidate)
    names.set(m.id,candidate)
    if (m.id === root) continue
    const source = label?.source ?? m.titleSource
    const reason = alias ? '使用本机自定义短名。' : source && sourceLabels[source]
    const direct = count.get(m.id)
    const note = (reason || '') + (direct ? '本组负责人，带领 ' + direct + ' 人。' : '')
    if (note) reasons.set(m.id,note)
  }
  return { names,reasons }
}
