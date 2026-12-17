import type { Member, TitleChange } from '../../shared/zhijian'

// Number siblings by the projection's dispatch order, never by a thread slug,
// display name, active status, or traversal order of the filesystem. A late
// role/assignment can replace a label without changing the member's identity.
export function applyStructuralNames(members: Member[], root: string) {
  const ids = new Set(members.map(m => m.id))
  const parents = new Map<string,string>()
  const ordinal = new Map<string,number>()
  const counts = new Map<string,number>()
  const firstChild = new Map<string,number>()
  for (const m of members) {
    if (m.id === root && m.title === '主代理') continue
    const parent = m.parentId && ids.has(m.parentId) ? m.parentId : root
    const n = (counts.get(parent) || 0) + 1
    counts.set(parent,n)
    parents.set(m.id,parent)
    ordinal.set(m.id,n)
    if (m.parentId && m.runs.length && !m.missing) {
      firstChild.set(parent,Math.min(firstChild.get(parent) ?? Infinity, m.runs[0].start))
    }
  }
  for (const m of members) {
    if (m.title === '主代理' || (m.titleSource && !m.titles?.length)) continue
    if (m.title && m.title !== '职责待确认' && !m.titles?.length) continue
    const parts = [ordinal.get(m.id)]
    let id = parents.get(m.id)
    while (id && id !== root && parts.length <= members.length) {
      parts.unshift(ordinal.get(id))
      id = parents.get(id)
    }
    const index = parts.join('.')
    const changes: TitleChange[] = [{ time:0, title:'成员 ' + index, source:'structure' }]
    const lead = firstChild.get(m.id)
    if (lead != null && lead < (m.titles?.[0]?.time ?? Infinity)) {
      changes.push({ time:lead, title:'第 ' + index + ' 组负责人', source:'structure' })
    }
    for (const label of m.titles || []) {
      if (label.time <= changes.at(-1)!.time) changes.pop()
      changes.push(label)
    }
    const last = changes.at(-1)!
    m.titles = changes
    m.title = last.title
    m.titleSource = last.source
  }
}
