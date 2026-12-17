import type { TreeEvent } from './zhijian'

// Stable codes are the contract. These strings decode historical Codex and
// Claude projections; editing a display translation must never change them.
export const legacyLabels = {
  spawn:'派出任务', spawnChild:'派出子代理', followup:'追加任务', send:'发送消息',
  resume:'恢复任务', waitAgent:'等待成员回复', interrupt:'中断任务', close:'结束任务',
  listAgents:'查看协作成员', models:'查看可用模型', waitTool:'等待工具返回', sleep:'等待',
  getGoal:'查看任务目标', setGoal:'设置任务目标', progress:'更新任务进展',
  askUser:'请求用户确认', notifyUser:'告知用户进展', taskResult:'读取任务结果', workflow:'执行工作流',
  searchWeb:'搜索网页', webSearch:'网页搜索', searchAndOpen:'搜索并查看网页',
  openAndFind:'查看网页并在页内查找', findInPage:'查找页内内容',
  webResearch:'查阅网络资料', openPage:'阅读网页', fetchPage:'读取网页',
  readFile:'阅读文件', loadFile:'读取文件', edit:'编辑文件', write:'写入文件',
  patch:'修改文件', searchFiles:'检索文件', findFiles:'查找文件', grep:'搜索文本',
  listFiles:'查看文件列表', listDirectory:'查看目录', changes:'查看项目变更', tests:'运行测试',
  viewImage:'查看图片', generateImage:'生成图片', readThread:'阅读会话记录', searchThreads:'检索会话',
  listResources:'查看可用资料', readResource:'阅读资料', loadResource:'读取资料',
  runCommand:'运行命令', execCommand:'执行命令', interact:'与进程交互', clock:'查看时间',
  runTool:'运行工具', useTool:'使用工具', callTool:'调用工具',
} as const
export type ActionCode = keyof typeof legacyLabels
const byLabel = new Map<string,ActionCode>(Object.entries(legacyLabels).map(([key,value])=>[value,key as ActionCode]))

function tool(e: TreeEvent) {
  return typeof e.tool === 'string' ? e.tool.toLowerCase().split('.').pop() || '' : ''
}

export function actionCode(e: TreeEvent): ActionCode | undefined {
  if (e.actionCode != null)
    return typeof e.actionCode === 'string' && Object.hasOwn(legacyLabels,e.actionCode) ? e.actionCode as ActionCode : undefined
  if (e.action) return typeof e.action === 'string' ? byLabel.get(e.action.replace(/^正在/,'')) : undefined
  // Legacy WebSearch included page opens, so explicit page actions above
  // take precedence over the historical name-only fallback.
  const name = tool(e)
  if (name === 'websearch' || name === 'web_search') return 'searchWeb'
}

export function legacyAction(e: TreeEvent) {
  const code = actionCode(e)
  return code && '正在' + legacyLabels[code]
}

// Only a real provider tool name establishes a duplicate of a separate
// collaboration event. An exec wrapper with a similar label is not a mirror.
const mirrored = new Set([
  'spawn_agent', 'followup_task', 'send_message', 'send_input',
  'agent', 'task', 'sendmessage', 'untrusted_input',
])
const coordination = new Set([
  'agent', 'task', 'workflow', 'taskoutput', 'taskstop', 'sendmessage', 'teammate',
  'teamcreate', 'teamdelete', 'taskcreate', 'taskupdate', 'taskget', 'tasklist',
  'spawn_agent', 'send_message', 'send_input', 'followup_task', 'wait', 'wait_agent',
  'interrupt_agent', 'close_agent', 'list_agents', 'list_agent_models', 'resume_agent',
  'create_goal', 'get_goal', 'update_goal', 'request_user_input_async', 'send_message_to_user_async',
])
const coordinationCodes = new Set<ActionCode>([
  'spawn','spawnChild','followup','send','resume','waitAgent','interrupt','close','listAgents',
  'models','waitTool','sleep','getGoal','setGoal','progress','askUser','notifyUser','taskResult','workflow',
])
export function isMirrored(e: TreeEvent) {
  return e.mirrored === true || mirrored.has(tool(e))
}
export function isCoordination(e: TreeEvent) {
  if (e.coordination === true || coordination.has(tool(e))) return true
  const code = actionCode(e)
  return code != null && coordinationCodes.has(code)
}
