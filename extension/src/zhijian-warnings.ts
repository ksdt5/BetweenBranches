// Fixed descriptions only. Neither the path nor any fragment of a log belongs
// in a warning, even when a reader cannot parse a record.
export const warning = {
  parent: '部分成员的上级待确认',
  parentConflict: '上级记录存在冲突',
  dispatch: '部分派出记录还没有对应的成员文件',
  pending: '部分派出尚待确认',
  turn: '部分成员的所属轮次待确认，可切换到整个会话查看',
  recipient: '有消息的接收方待确认',
  timing: '部分成员的起止时间不明，工作状态待确认',
  usage: '部分用量记录不完整，仅统计可核实的部分',
  baseline: '部分用量缺少起始基准，仅统计可核实的增量',
  oversized: '部分超大记录已跳过，统计可能不完整',
  incomplete: '部分记录不完整',
} as const

const known = new Set<string>(Object.values(warning))
export function privateWarnings(messages: string[]) {
  return [...new Set(messages.map(message => known.has(message) ? message : warning.incomplete))]
}
