// Only return fixed labels. Do not store interpolated commands, searches,
// filenames or the contents of an exec call in an event or the parser state.
const actions: Record<string,string> = {
  spawn_agent:'派出任务', send_message:'发送消息', send_input:'发送消息',
  followup_task:'追加任务', resume_agent:'恢复任务', wait_agent:'等待成员回复',
  interrupt_agent:'中断任务', close_agent:'结束任务', list_agents:'查看协作成员',
  list_agent_models:'查看可用模型', wait:'等待工具返回', write_stdin:'与进程交互',
  read_file:'阅读文件', list_files:'查看文件列表', search_files:'检索文件',
  view_image:'查看图片', apply_patch:'修改文件', read_thread:'阅读会话记录',
  search_threads:'检索会话', get_goal:'查看任务目标', create_goal:'设置任务目标',
  update_goal:'更新任务进展', get_current_time:'查看时间', curr_time:'查看时间',
  imagegen:'生成图片', search_query:'搜索网页', web_search:'搜索网页',
  websearch:'搜索网页', webfetch:'阅读网页', sleep:'等待', read:'阅读文件',
  edit:'编辑文件', write:'写入文件', grep:'检索文件', glob:'查找文件',
  list_mcp_resources:'查看可用资料', read_mcp_resource:'读取资料',
  request_user_input_async:'请求用户确认', send_message_to_user_async:'告知用户进展',
}

function command(value: unknown) {
  const cmd = typeof value === 'string' ? value.trim() : ''
  // A compound command is not reliably described by its first component.
  if (!cmd || /[;&|`$\n><]/.test(cmd)) return '运行命令'
  if (/^(?:cat|head|tail|less)\s/.test(cmd)) return '阅读文件'
  if (/^(?:rg|grep|find|fd)\s/.test(cmd)) return '检索文件'
  if (/^ls(?:\s|$)/.test(cmd)) return '查看目录'
  if (/^git\s+(?:diff|status|log)\b/.test(cmd)) return '查看项目变更'
  if (/^(?:(?:npm|pnpm|yarn)\s+(?:run\s+)?test|node\s+--test|pytest)\b/.test(cmd)) return '运行测试'
  return '运行命令'
}

// This is a lexer for a bounded subset of the exec wrapper, not a JS runtime.
// Groups hide nested keys. A string or regexp is always a single opaque token.
type Token = { key: string; items?: Token[]; literal?: string }
function lex(input: string) {
  let i = 0
  const word = /[a-zA-Z_$][\w$]*|=>|&&|\|\||\?\?|\.\.\./y
  function read(end = '', depth = 0): Token[] {
    if (depth > 24) throw Error()
    const tokens: Token[] = []
    while (i < input.length) {
      const c = input[i++]
      if (/\s/.test(c)) continue
      if (c === end) return tokens
      if (')]}'.includes(c)) throw Error()
      const pair = '([{'.indexOf(c)
      if (pair >= 0) { tokens.push({key:c,items:read(')]}'[pair], depth+1)}); continue }
      if (c === '/' && input[i] === '/') {
        while (i < input.length && input[i] !== '\n') i++
        continue
      }
      if (c === '/' && input[i] === '*') {
        const stop = input.indexOf('*/', i+1)
        if (stop < 0) throw Error()
        i = stop + 2
        continue
      }
      if (c === "'" || c === '"' || c === '`' || c === '/') {
        // Reject division and ambiguous slashes instead of inspecting regex text.
        if (c === '/' && tokens.length && !['=',',',':','=>',';','return'].includes(tokens.at(-1)!.key)) throw Error()
        const from = i
        let interpolated = false, range = false, closed = false
        while (i < input.length) {
          const ch = input[i++]
          if (ch === '\\') { i++; continue }
          if (c === '`' && ch === '$' && input[i] === '{') {
            i++; read('}',depth+1); interpolated = true
          }
          if (c === '/' && ch === '[') range = true
          if (c === '/' && ch === ']') range = false
          if (ch === c && !range) { closed = true; break }
        }
        if (!closed) throw Error()
        tokens.push({key:'literal', literal:c === '/' || interpolated ? undefined : input.slice(from,i-1)})
        continue
      }
      word.lastIndex = i-1
      const matched = word.exec(input)
      if (matched) i = word.lastIndex
      tokens.push({key:matched?.[0] || c})
    }
    if (end) throw Error()
    return tokens
  }
  return read()
}

function webAction(code: string) {
  if (code.length > 48_000) return
  let budget = 64_000
  let search = false, open = false, find = false, other = false, web = false
  const vars = new Map<string,Token>()
  const helpers = new Map<string,string>()
  const searchKeys = ['search_query','literature_search_query','image_query']
  function keys(obj?: Token, depth = 0) {
    if (!obj || depth > 4) return
    if (obj.key !== '{') return keys(vars.get(obj.key),depth+1)
    const fields = obj.items!
    if ((budget -= fields.length) < 0) throw Error()
    for (let i=0; i<fields.length; i++) {
      if (i && fields[i-1].key !== ',') continue
      const name = fields[i].literal ?? fields[i].key
      if (name === '...') { keys(fields[i+1],depth+1); continue }
      if (fields[i+1]?.key !== ':' && fields[i+1]?.key !== ',' && fields[i+1]) continue
      const value = fields[i+1]?.key === ':' ? fields[i+2] : fields[i]
      const literal = value && (vars.get(value.key) ?? value)
      if (literal?.key === '[' && !literal.items?.length) continue
      if (value && ['null','undefined','false'].includes(value.key)) continue
      if (searchKeys.includes(name)) search = true
      if (name === 'open' || name === 'click') open = true
      if (name === 'find') find = true
    }
  }
  function scan(tokens: Token[], mode: 'normal'|'parallel'|'mapped'|'helper' = 'normal') {
    if ((budget -= tokens.length) < 0) throw Error()
    for (let i=0; i<tokens.length; i++) {
      const t = tokens[i], prev = tokens[i-1]?.key
      const one = tokens[i+1], two = tokens[i+2], three = tokens[i+3], four = tokens[i+4]
      if (['if','for','while','class','function','switch','try','throw','?','&&','||','??','=>'].includes(t.key)) break
      if (t.key === 'const' && one && two?.key === '=' && three && ['{','['].includes(three.key) && four?.key !== '.') {
        vars.set(one.key,three)
      }
      if (prev !== 'const' && one && ['.','[','='].includes(one.key)) vars.delete(t.key)
      if (prev === '.' && (t.key === 'tools' || t.key === 'store' || t.key === 'eval')) continue
      if (t.key === 'tools' && one?.key === '.' && three?.key === '(' &&
          (prev === 'await' || mode === 'parallel' || mode === 'mapped')) {
        if (two.key === 'web__run') {
          web = true
          const args = three.items!
          if (args.length === 1 || (args.length === 2 && args[1].key === ',')) keys(args[0])
        }
        else other = true
        i += 3
        continue
      }
      if (t.key === '(') {
        if (prev === 'all' && tokens[i-2]?.key === '.' && tokens[i-3]?.key === 'Promise') {
          const batch = t.items!
          if (batch[0]?.key !== '[' || !batch[0].items?.length) continue
          if (batch.length === 1) scan(batch[0].items,'parallel')
          // An immediately mapped non-empty array of requests.
          if (batch[1]?.key === '.' && batch[2]?.key === 'map' && batch[3]?.key === '(') {
            const callback = batch[3].items!
            const arrow = callback.findIndex(item=>item.key === '=>')
            if (arrow > 0) scan(callback.slice(arrow+1),'mapped')
          }
        } else if (!['load','eval','store'].includes(prev)) scan(t.items!,mode)
      }
      // A helper stored and invoked in this very cell can be examined as
      // syntax. No runtime eval, no cross-cell assumptions or stored queries.
      if (mode !== 'helper' && t.key === 'store' && one?.key === '(') {
        const args = one.items!, key = args[0]?.literal
        if (key) {
          helpers.delete(key)
          if (args.length === 3 && args[1].key === ',' && args[2].literal) helpers.set(key,args[2].literal)
        }
      }
      if (t.key === 'eval' && one?.key === '(' && two?.key === '(' && (prev === 'await' || mode === 'mapped')) {
        const load = one.items!
        const key = load.length === 2 && load[0].key === 'load' && load[1].key === '(' &&
          load[1].items?.length === 1 && load[1].items[0].literal
        const body = key && helpers.get(key)
        if (body && body.includes('web__run')) {
          const fn = lex(body)
          if (fn[0]?.key === 'async' && fn[1]?.key === '(' && fn[2]?.key === '=>' && fn[3]?.key === '{') {
            helpers.delete(key)
            scan(fn[3].items!,'helper')
          }
        }
      }
    }
  }
  try { scan(lex(code)) } catch { return }
  if (search && (open || find)) return '搜索并查看网页'
  if (search) return '搜索网页'
  if (open && find) return '查看网页并在页内查找'
  if (find) return '查找页内内容'
  if (open) return '阅读网页'
  if (web && !other) return '查阅网络资料'
}

function label(name: string, args: Record<string,unknown>, input: string): string {
  const tool = name.toLowerCase()
  if (tool === 'exec') {
    if (input.includes('web__run')) return webAction(input) || '运行工具'
    // A strict single, literal tools call can be classified. Do not inspect
    // code stored in strings, evaluate code, or assume all execs are shell I/O.
    const code = input.replace(/^\s*\/\/\s*@exec[^\n]*\n/, '').trim()
    const call = code.match(/^(?:(?:const|let|var)\s+\w+\s*=\s*|text\(\s*)?(?:\(\s*){0,2}await\s+tools\.(\w+)\s*\(/)
    if (!call || code.indexOf('tools.', call[0].length) !== -1) return '运行工具'
    const nested = call[1].split('__').at(-1) || ''
    if (nested === 'exec_command') return '运行命令'
    return Object.hasOwn(actions,nested) ? actions[nested] : '运行工具'
  }
  if (tool === 'exec_command' || tool === 'bash') return command(args.cmd || args.command)
  if (tool === 'websearch' && args.type === 'open_page') return '阅读网页'
  if (tool === 'websearch' && args.type === 'find_in_page') return '查找页内内容'
  return Object.hasOwn(actions,tool) ? actions[tool] : '使用工具'
}
export function activity(name: string, args: Record<string,unknown>, input: string) {
  return '正在' + label(name,args,input)
}
