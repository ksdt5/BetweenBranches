import type { TreeEvent } from '../../../shared/zhijian'
import { actionCode, isCoordination, legacyLabels, type ActionCode } from '../../../shared/zhijian-action'
import { text } from './locale'

export { actionCode, isCoordination, isMirrored, type ActionCode } from '../../../shared/zhijian-action'

export const stateLabels = {
  unknown:'状态待确认', working:text.working, aborted:'已中止', done:text.done,
}
export type StateCode = keyof typeof stateLabels

// Rendering is one-way. The historical decoder has its own immutable vocabulary,
// so a change to a caption never changes classification or tool counts.
const labels: Record<ActionCode,string> = { ...legacyLabels }
const shortLabels: Partial<Record<ActionCode,string>> = {
  waitAgent:'等待回复', openAndFind:'页内查找', findInPage:'页内查找',
}
export function actionLabel(event: TreeEvent | ActionCode | undefined, form: 'base'|'active'|'short' = 'base') {
  const code = typeof event === 'string' ? event : event && actionCode(event)
  if (!code || !Object.hasOwn(labels,code)) return ''
  if (form === 'short') return shortLabels[code] ?? labels[code]
  return form === 'active' ? '正在' + labels[code] : labels[code]
}

export function nodeAction(code: ActionCode | undefined, collected: boolean, compact: boolean, mini: boolean) {
  if (!code || (collected && code === 'waitAgent')) return ''
  const full = code === 'openAndFind' || code === 'findInPage'
    ? '正在' + actionLabel(code,'short') : actionLabel(code,'active')
  return compact && (mini || full.length > 7) ? actionLabel(code,'short') : full
}

// undefined means coordination, null means work with no specific task label.
// Group equivalent provider variants before ranking; an open or a document
// lookup alone must never be counted as a search.
export function taskCode(e: TreeEvent) {
  if (isCoordination(e)) return
  const code = actionCode(e)
  switch (code) {
    case 'webSearch': case 'searchAndOpen': return 'searchWeb'
    case 'openAndFind': return 'findInPage'
    case 'execCommand': return 'runCommand'
    case 'runTool': case 'useTool': case 'callTool': case 'interact': case 'clock': return null
    default: return code ?? null
  }
}
export function taskLabel(code: ActionCode) {
  return code === 'findInPage' ? actionLabel(code,'short') : actionLabel(code)
}

export const milestoneLabels = {
  complete:'完成任务', message:labels.send, receive:'收到消息', followup:labels.followup,
  spawn:labels.spawn, return:'回传结果',
  messageFailed:'发送失败', followupFailed:'追问失败', returnFailed:'回传失败', spawnFailed:'派出失败',
}
