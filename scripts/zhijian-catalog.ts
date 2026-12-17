/**
 * In-memory history summaries for the Zhijian directory. Only callers which
 * already discovered an authorized main transcript can supply a file. No
 * transcript, request, directory path or extracted free text is ever used in
 * the private projection. The normal projection contains short task names.
 */
import { createHash } from 'node:crypto'
import { constants, type Stats } from 'node:fs'
import { open, type FileHandle } from 'node:fs/promises'
import type { CatalogTurn, SessionSummary } from '../shared/zhijian'
import { namedProducts, topic } from './zhijian-topic'

type Data = Record<string,unknown>
type Runtime = 'codex' | 'claude'
const obj = (v:unknown):Data => v && typeof v === 'object' ? v as Data : {}
const str = (v:unknown) => typeof v === 'string' ? v : ''
const idOf = (v:unknown) => /^[\w-]{1,128}$/.test(str(v)) ? str(v) : ''
function text(value:unknown, assistant = false) {
  if (!Array.isArray(value)) return str(value)
  // Tool outputs, pasted binary media and opaque encrypted blocks never count.
  return value.filter(v=>(assistant ? ['output_text','text'] : ['input_text','text']).includes(str(obj(v).type)))
    .map(v=>str(obj(v).text)).join('\n')
}

const credential = /(?:\b(?:sk-|pk_live_|AKIA|gh[pousr]_|github_pat_|xox[baprs]-|gAAAA|eyJ[A-Za-z0-9_-]{12,})[A-Za-z0-9_.=-]{3,}|(?:口令|密码|密钥|验证码|账号|学号|密码是|(?:api[_ -]?)?key|password|token|secret|bearer|auth(?:orization)?)\s*(?:[:=：]|是|为)\s*[^\s,，。;；]+)/gi

function withoutLogs(s:string) {
  return s.split(/\r?\n/).map(line=>{
    const log = /^\s*(?:\[?\d[\dT:./ Z+-]{5,35}\]?\s*)?\[?(?:WARN(?:ING)?|ERR(?:OR)?|INFO|TRACE|DEBUG|FATAL|npm ERR!)\b/
    if (!log.test(line) && !/^\s*(?:warn(?:ing)?|error|info|trace|fatal|exception)\s*[:：\]]/i.test(line)) return line
    // Do not convert an error line into an instruction. A request may follow
    // a pasted log, including on the same line after the user's punctuation.
    const split = line.search(/[。！？；;]\s*(?=[\u3400-\u9fff]|please\b|can you\b)/i)
    return split < 0 ? '' : line.slice(split+1)
  }).join('\n')
}

/** Accept an actual user text record, never a transcript printed by a tool. */
export function cleanRequest(raw:string) {
  let s = raw.slice(0,64*1024).trim()
  if (!s || /^(?:gAAAA|Message Type:|# AGENTS\.md|You are (?:an? |the )?(?:Codex|agent)|(?:assistant|system|developer|tool):|---\s*\n(?:name|description):|This session is being continued)/i.test(s)) return ''
  // Ignore browser snapshots, attachment context and configuration preceding
  // a real user request. Never use their attributes, page titles or paths.
  s = s.replace(/<(in-app-browser-context|image|environment_context|system-reminder|ide_selection|ide_opened_file|attachment|permissions|skill|external_codex_apps_open_page)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').trim()
  if (/^<realtime_delegation\b/.test(s)) {
    const transcript = /<transcript_delta\b[^>]*>([\s\S]*?)<\/transcript_delta>/.exec(s)?.[1] || ''
    // The delegation itself may include a generated instruction and previous
    // assistant output. A speaker-attributed user utterance takes precedence.
    s = [...transcript.matchAll(/(?:^|\n)\s*user\s*:\s*(.*)/gi)].map(m=>m[1]).join(' ') ||
      /<input\b[^>]*>([\s\S]*?)<\/input>/.exec(s)?.[1] || ''
  } else if (/^<wake\b/.test(s)) {
    s = /<message\b[^>]*>([\s\S]*?)<\/message>/.exec(s)?.[1] || ''
  } else if (/^<(?:voice_input|voice_transcript|user_query)\b/.test(s)) {
    s = /^<(voice_input|voice_transcript|user_query)\b[^>]*>([\s\S]*?)<\/\1>/.exec(s)?.[2] || ''
  }
  if (/^\s*(?:<|Message Type:|# AGENTS\.md|(?:assistant|system|developer|tool):|gAAAA)/i.test(s)) return ''
  s = withoutLogs(s).replace(/<(?:task-notification|note|project|relay|system|command-name|codex_delegation|environment_context|tool_result)\b[\s\S]*$/gi,' ')
    .replace(/^(?:(?:语音(?:转(?:写|录|文字))?|录音(?:转写)?|转写文本|transcript|audio|user|用户)\s*[:：]\s*)+/i,'')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g,' ')
    .replace(/\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$)/g,' ')
    .replace(/["“'‘](?:[a-z]:[\\/]|\\\\|~?\/|\.\.?\/)[^"”'’\n]{0,600}["”'’]/gi,' ')
    .replace(/\x60[^\x60\n]*\x60/g,' ')
    .replace(/(?:[a-zA-Z][\w+.-]{0,25}:\/\/|www\.)[^\s<>'"，。；、）)]+/gi,' ')
    .replace(/[\w.+-]{1,100}@[\w.-]+|@[A-Za-z0-9_-]+/g,' ')
    .replace(/(?:[a-z]:[\\/]|\\\\|~?\/|\.\.?\/)[^\s，。；、）"'<>\n]+/gi,' ')
    .replace(credential,' ')
    .replace(/[a-zA-Z0-9_-]{25,}|\+?\d[\d ()-]{6,}\d/g,' ')
    .replace(/\s+/g,' ').trim()
  return s.length > 1920 ? s.slice(0,1600) + ' … ' + s.slice(-320) : s
}

function projectLabel(raw:unknown) {
  const path = str(raw).replace(/\\/g,'/').replace(/\/+$/,'')
  if (!/^(?:[a-z]:)?\/[^/]/i.test(path) || /^(?:[a-z]:)?\/(?:users|home|private|var|tmp)\/[^/]+$/i.test(path)) return
  const last = path.split('/').at(-1)!
  if (!/^[\p{L}][\p{L}\p{N} _.·-]{1,39}$/u.test(last)) return
  if (/^(?:codex|home|users|desktop|documents|downloads|applications|library|projects?|workspace|untitled|tmp|public|default|root|dev|src|work|claude|test|工作区|未命名|桌面|文稿|下载)$/i.test(last)) return
  if (/(?:private|secret|password|token|gAAAA|sk-|gh[pousr]_|github_pat_|bearer|AKIA|auth|apikey|\.env|sensitive|[a-f\d]{12,}|\d{6,}|密钥|密码|隐私|账号|机密|学号|身份证)/i.test(last)) return
  return last
}

// Each match yields only constants. These are search facets, not snippets or
// predictions. Keep the hidden title general even for a very specific query.
type Rule = [RegExp,string,string?]
const themes:Rule[] = [
  [/历史会话|历史对话|会话.{0,8}搜索|会话目录|目录搜索|查找会话|历史记录|会话名|会话标题|自动命名|session history/i,'会话管理','会话 历史'],
  [/分工树|协作树|枝间|zhijian|agent tree/i,'代理协作','分工 协作'],
  [/进度条|播放器|播放控制|播放按钮|暂停按钮|media player/i,'播放控制','播放'],
  [/\b(?:REST|API)\b|编程接口|接口测试/i,'程序接口','API 接口'],
  [/课表|课程表|课程安排|(?:class|course) schedule/i, '课程安排','课表'],
  [/导出|打印|装订|页边距|export|print\b/i, '打印与导出','打印 导出'],
  [/预览|preview/i,'检查预览','预览 preview'],
  [/缺失|丢失|少了|缺少|不显示|没有显示|缺漏|没(?:有)?(?:名字|课名|标题|文字|内容)|漏字|缺字/i,'内容缺失','内容检查'],
  [/海报|宣传单|poster\b/i, '海报处理','海报 poster'],
  [/报名表|登记表|报名|候补|名额|满员|registration/i, '活动报名','报名 表单'],
  [/读书会|读书笔记|阅读笔记|book club/i,'阅读活动','读书'],
  [/提示语|提示文案|满员提示|一句提示|通知文案/i,'提示文案','文案'],
  [/写入权限|权限不足|访问权限|permission|access denied|write denied/i,'访问权限','权限 permission'],
  [/章节|论文|摘要|学术|研究报告|参考文献|期刊|thesis|bibliography/i,'学术写作','论文 文献'],
  [/翻译|阿译|译文|译成|译稿|中译|汉译|口译|翻成|translate|translation|ترجم/i,'翻译与校对','翻译 translation'],
  [/课件|幻灯|演示文稿|pptx?\b|powerpoint|slides?\b|presentation/i,'演示文稿','课件 幻灯片 PPT PowerPoint'],
  [/教案|备课|讲义|课堂|教材|课程|教学|讲课|lesson plan/i,'课程准备','备课 教学'],
  [/听力|录音题|听写|listening/i,'听力练习','听力'],
  [/作业|习题|解题|答题|练习题|homework/i,'作业练习','作业'],
  [/复习|备考|考试|期末|期中|考点|测验|exam\b/i,'考试复习','复习 考试'],
  [/发音|语法|词汇|单词|语种|阿拉伯语|阿语|英语|法语|标符|音标|语言学习|vocabulary|grammar/i,'语言学习','词汇 语法'],
  [/求职|简历|面试|résumé|resume\b|career/i,'求职准备','简历 面试'],
  [/旅行|旅游|订票|出行|行程|itinerary|travel/i,'行程安排','旅行 行程'],
  [/邮件|邮箱|email|gmail/i,'邮件处理','邮件 email'],
  [/会议|日程|日历|备忘录|会议纪要|calendar|meeting/i,'日程与会议','日程 会议'],
  [/新闻|报道|时事|资讯|news\b/i,'新闻整理','新闻'],
  [/问卷|调查表|调查结果|survey|questionnaire/i,'问卷整理','问卷'],
  [/发票|记账|预算表|收支|budget|invoice\b/i,'账务整理','预算 账单'],
  [/配音|音频|语音|通话|录音|声音|voice|audio/i,'语音处理','语音 音频 voice audio'],
  [/短片|视频|影片|剪辑|字幕|录屏|video|mp4|mov\b/i,'视频制作','视频 录屏 video'],
  [/动画|动效|转场|animation|animate/i,'动画效果','动效 动画 animation'],
  [/图片|绘图|图像|照片|截图|插图|生图|画图|image|photo/i,'图像处理','图片 图像 image'],
  [/标志|徽标|图标|logo|icon\b/i,'标志与图标','标志 图标 logo'],
  [/配色|深浅色|暗黑|夜间模式|深色模式|主题色|dark mode/i,'界面配色','配色 深色'],
  [/版式|排版|布局|字号|可读性|字体|印刷|font|layout|typography/i,'版式与字体','排版 布局 字体'],
  [/写作|文案|改写|润色|校对|措辞|(?:^|[^示])文稿|写一篇|copywriting|proofread/i,'文案编辑','写作 文案 校对'],
  [/表格|数据表|工作簿|excel|xlsx|spreadsheet|csv\b/i,'电子表格','表格 Excel xlsx'],
  [/数据分析|统计|数据可视化|图表|报表|chart|analytics|visualization/i,'数据分析','图表 统计'],
  [/回放|逐条|时间轴|事件跳转|时间线|播放速度|timeline|replay/i,'回放与时间轴','回放 时间线 replay'],
  [/层级|多代理|多人协作|分支聚焦|子代理|主代理|派出|subagent/i,'代理协作','分工 子代理'],
  [/收件|收端|收据|接收记录|消息交接|传信|交回|handoff/i,'消息交接','消息 回传 交接'],
  [/备份|还原|恢复数据|迁移|backup|restore/i,'数据备份','备份 迁移 backup'],
  [/同步|云盘|网盘|云端|sync\b|cloud storage/i,'云端同步','同步 云盘 sync'],
  [/插件|扩展程序|扩展功能|浏览器扩展|plugin|extension\b/i,'扩展工具','插件 扩展 plugin'],
  [/脚本|命令行|终端|自动化|定时任务|workflow|automation|script\b|shell\b/i,'脚本与自动化','脚本 自动化'],
  [/数据库|数据表|sql\b|supabase/i,'数据库','数据库 SQL'],
  [/部署|域名|上线|发布|服务器|主机|后端|deploy|server\b|hosting/i,'应用部署','部署 服务'],
  [/代码|函数|编程|源码|仓库|代码库|git\b|github|repo\b|code review|programming/i,'代码维护','代码 仓库'],
  [/网页|网站|前端|站点|页面|site\b|webpage|website|html\b|css\b/i,'网站与页面','网站 网页 web'],
  [/浏览器|标签页|书签|chrome|safari|browser/i,'浏览器','浏览器 browser'],
  [/文档|文书|文献|报告|说明书|材料|指南|手册|word\b|\.docx|pdf\b|document/i,'文档处理','文档 document'],
  [/技能|提示词|模型|人工智能|skill\b|GPT|\bAI\b/i,'智能工具','模型 技能 AI'],
  [/网络|连接|路由|网速|延迟|network|wifi|wi-fi/i,'网络连接','网络 连接'],
  [/手机(?!号)|平板|笔记本|电脑|桌面端|移动端|macOS|Mac\b|iPhone|Android/i,'设备使用','设备'],
  [/安装|卸载|版本|更新软件|下载软件|配置|设置|依赖|install|setup|configure/i,'软件配置','安装 配置'],
  [/文件夹|目录|文件|路径|磁盘|压缩包|附件|folders?|files?\b/i,'文件管理','文件 目录'],
  [/软件|应用|客户端|app\b/i,'软件使用','软件 应用'],
  [/登录|账号|账户|注册|订阅|login|sign in|account\b/i,'账户设置','账号 登录'],
  [/报错|异常|错误|故障|无法|失败|不显示|问题|错误码|bug\b|error\b|failed|troubleshoot/i,'问题排查','报错 故障'],
  [/测试|验证|验收|调试|排查|修复|检查一下|debug|test\b|fix\b/i,'测试与检查','测试 检查'],
  [/总结|梳理|概括|提炼|摘要|总结一下|归纳|summarize/i,'内容总结','总结 归纳'],
  [/对比|比较|分析|调研|研究|检索|查找|查询|资料|research|compare/i,'资料查阅','资料 查询'],
]
const tools:Rule[] = [
  [/枝间|\bzhijian\b/i,'枝间'], [/\bclaude(?: code)?\b/i,'Claude'], [/\bcodex\b/i,'Codex'],
  [/\bchatgpt\b/i,'ChatGPT'], [/\bgithub\b/i,'GitHub'], [/\bgoogle drive\b/i,'Google Drive'],
  [/\bpdf\b/i,'PDF'], [/\bhtml\b/i,'HTML'], [/\bmac(?:os)?\b/i,'Mac'], [/\bpython\b/i,'Python'],
  [/\bchrome\b/i,'Chrome'], [/\bword\b/i,'Word'], [/\bnotion\b/i,'Notion'],
]

// The index is allowed to describe a category plus a requested action, never
// a literal symptom, name, file, identifier, location or outcome. Specific
// two-part categories take precedence over incidental words in a long prompt.
const refinements:Rule[] = [
  [/会话.{0,8}(?:搜|检索|查找)|(?:搜|查找|检索).{0,6}(?:会话|对话)|目录搜索|session search/i,'历史会话搜索'],
  [/自动(?:命名|起名|标题)|命名规则|名字识别|任务名推导/,'自动命名'],
  [/(?:横|竖|纵)(?:向|版|着).{0,6}(?:打|排版|预览)|landscape print/i,'打印版式'],
  [/页边距|裁切|被切|切了|截断|被截|裁剪|显示不全|超出页面/,'导出排版'],
  [/缺失|丢失|少了|缺少|不显示|没有显示|缺漏|没(?:有)?(?:名字|课名|标题|文字|内容)|漏字|缺字/,'核对内容缺失'],
  [/写入权限|write denied|permission denied/i,'检查写入权限'],
  [/保存.{0,4}(?:失败|报错|异常)|无法保存|不能保存|保存不了|保存不下|save failed/i,'排查保存失败'],
  [/提示语|提示文案|满员提示|一句.{0,4}提示|通知文案/,'撰写提示文案'],
  [/消息.{0,12}(?:收件|接收|确认|核对|交接)|(?:核对|检查|验证|确认).{0,8}(?:消息|收件|接收)|接收端|接收记录|收件证据/,'核对消息记录'],
  [/分支聚焦|跳过空闲|逐条回放|事件跳转|回放.{0,4}事件/,'事件回放'],
  [/交接|互评|彼此发|互发|传信|收发|交换消息/,'协作交接'],
  [/分工树|协作树|agent tree/i,'分工树'],
  [/多层协作|多级协作|孙级|层级关系|嵌套|跨层/,'多级协作'],
  [/子代理.{0,8}(?:实验|试验|测试)|(?:实验|测试|试验).{0,8}子代理/,'代理协作测试'],
  [/音频播放|语音播放|播放器|音量调节|播放按钮/,'播放控制'],
  [/会议纪要|会议记录|发言要点/,'整理会议纪要'],
  [/安装工具|配置工具|工具配置|工具安装|插件安装|安装插件/,'工具配置'],
]

// Public nouns and operations can be combined across domains. Never copy
// the regex match from a request, even when it looks like a useful label.
const materials:Rule[] = [
  [/课表|课程表|timetable/i,'课表'], [/海报|宣传单|poster\b/i,'海报'],
  [/图片|照片|插图|图像|photo|image/i,'图片'], [/图表|图形|chart/i,'图表'],
  [/课件|演示文稿|幻灯片|pptx?\b|slides\b/i,'课件'], [/视频|短片|video/i,'视频'],
  [/问卷|survey\b/i,'问卷'], [/报名表|登记表|表单|form\b/i,'表单'],
  [/表格|工作簿|工作表|spreadsheet|excel/i,'表格'], [/讲义|教材|handout/i,'讲义'],
  [/报告|report\b/i,'报告'], [/网页|webpage/i,'网页'], [/文档|文件|document/i,'文档'],
]
function operation(s:string, extra:string[], products:string[]) {
  const part = s.slice(0,100)
  const item = materials.find(([re])=>re.test(part))?.[1]
  if (!item) return
  if (extra.includes('排查保存失败')) return '排查'+item+'保存'
  if (/打印|导出|export\b|print\b/i.test(part)) return item + (/打印|print\b/i.test(part) ? '打印' : '导出')
  if (/字体|排版|版式|布局|layout\b/i.test(part)) return item+'排版'
  if (/预览|preview\b/i.test(part)) return item+'预览'
  if (products.includes('PDF') && item!=='文档') return item+'文档'
}

function facets(s:string) {
  const hits = themes.flatMap(([pattern,name,terms],position) => {
    const i = s.search(pattern)
    return i < 0 ? [] : [{name,terms,position,i}]
  })
  hits.sort((a,b)=>Math.floor(a.i/65)-Math.floor(b.i/65) || a.position-b.position || a.i-b.i)
  const labels = hits.slice(0,4).flatMap(hit=>[hit.name,...(hit.terms?.split(' ')||[])])
  const products = tools.filter(([re])=>re.test(s)).map(([,name])=>name)
  const extra = refinements.flatMap(([re,label])=>re.test(s.slice(0,200)) ? [label] : [])
  const primary = hits[0]?.name
  const category = products.includes('Zhijian') ? '代理协作' :
    products.includes('Codex') || products.includes('Claude') ? '编程工具' : undefined
  const fallback = category && (!primary || ['智能工具','问题排查','软件使用','资料查阅'].includes(primary))
  const kinds = new Set(hits.slice(0,4).map(h=>h.name))
  let safeTitle = fallback ? category : primary
  let detail:string|undefined
  const action = operation(s,extra,products)
  if (action) {
    safeTitle = action
    detail = extra.find(label=>label.includes('权限'))
  } else if (kinds.has('回放与时间轴') && kinds.has('代理协作')) safeTitle = '协作回放'
  else if (extra.length && (!primary || !['翻译与校对','演示文稿','学术写作','考试复习'].includes(primary))) {
    safeTitle = extra[0]
  }
  if (!detail) detail = extra.find(label=>label!==safeTitle && !safeTitle?.includes(label))
  return {safeTitle, safeDetail:detail, keywords:[...new Set([...labels,...products,...extra])]}
}

interface Tag {
  title?:string
  detail?:string
  weak?:boolean
  product?:string
  changes?:string[]
  interfaceTopics?:string[]
  safeTitle?:string
  safeDetail?:string
  keywords:string[]
}

function describe(raw:string):Tag|undefined {
  const s = cleanRequest(raw)
  if (!s || /^(?:继续|对|是|好的?|ok|明白|行|嗯+|接着|你好|在吗|麻烦你|帮我|没问题)[，。！!?？、\s]*$/i.test(s)) return
  const {safeTitle,safeDetail,keywords} = facets(s)
  const named = topic(s)
  if (!named && !safeTitle && !keywords.length) return
  // A private index does not inherit even the normal title generator's
  // keywords. Its entire vocabulary comes from the literal facets above.
  // Remember corroborating cues, never the clause itself. Repeated copies
  // of one user message count once at the turn level.
  const changes:string[] = [], interfaceTopics:string[] = []
  for (const product of namedProducts(s)) {
    const at = s.toLowerCase().indexOf(product.toLowerCase())
    if (at < 0) continue
    const near = s.slice(Math.max(0,at-180),at+product.length+180).replace(/(?:不要|不必|禁止|别|不需要)[^，,。！？;；\n]*/g,'')
    if (/(?:改造|定制|重构|改进|优化|开发|制作|实现|修改|调整)/.test(near)) changes.push(product)
    if (/(?:界面|页面布局|动效|交互设计|界面设计)/.test(near)) interfaceTopics.push(product)
  }
  return {changes,interfaceTopics,title:named?.title,detail:named?.detail,weak:named?.weak || !named,product:named?.product,safeTitle,safeDetail,keywords}
}
class Focus {
  first?:Tag
  delegatedWork?:string
  safe?:string
  safeRecent?:string
  recent?:string
  readonly words = new Set<string>()
  readonly changes = new Set<string>()
  readonly interfaceTopics = new Set<string>()

  add(tag:Tag) {
    const {title,detail,weak,safeTitle,keywords} = tag
    // A bare product can become a named operation on that same product.
    // A later unrelated request cannot take over that session's identity.
    const upgrade = !this.first?.product || title?.includes(this.first.product)
    if (!this.first || (this.first.weak && upgrade && (!weak || (!this.first.title && title)))) {
      this.first = tag
      this.recent = undefined
      this.safeRecent = undefined
    }
    this.safe ||= safeTitle
    const detailTag = tag.safeDetail || safeTitle
    if (detailTag && detailTag !== this.safeTitle && (!weak || !this.safeRecent)) this.safeRecent = detailTag
    if (!weak) {
      const current = detail || title
      if (current && current !== this.first.title) this.recent = current
    }
    for (const word of keywords) this.words.add(word)
    for (const product of tag.changes || []) this.changes.add(product)
    for (const product of tag.interfaceTopics || []) this.interfaceTopics.add(product)
  }
  get title() { return this.first?.title || this.safeTitle }
  get safeTitle() { return this.first?.safeTitle || this.safe || (!this.first ? this.delegatedWork : undefined) }
}

class Extractor {
  private readonly turns = new Map<string,{id:string; start:number; focus:Focus}>()
  private current?:Focus
  private readonly summary = new Focus()
  private readonly labels = new Focus()
  private project?:string
  private delegated = false
  constructor(private runtime:Runtime, private id:string) {}

  /** Limit decoding to the handful of root record types useful for titles. */
  line(bytes:Buffer) {
    const header = bytes.toString('latin1',0,640)
    if (this.runtime === 'codex') {
      if (!/"(?:session_meta|turn_context|task_started|user|user_message|token_usage_record)"/.test(header) &&
          !(this.delegated && /"assistant"/.test(header))) return
    } else if (!/"(?:user|custom-title|ai-title)"/.test(header)) return
    let record:Data
    try { record = obj(JSON.parse(bytes.toString('utf8'))) } catch { return }
    if (this.runtime === 'claude') {
      if (record.type === 'custom-title' || record.type === 'ai-title') {
        const label = describe(str(record.customTitle ?? record.aiTitle))
        if (label) this.labels.add(label)
        return
      }
      if (record.type !== 'user' || record.isMeta || record.isSidechain || record.toolUseResult ||
          record.isCompactSummary || record.isVisibleInTranscriptOnly || record.agentId) return
      this.project ||= projectLabel(record.cwd)
      const content = obj(record.message).content
      if (Array.isArray(content) && content.some(c=>obj(c).type === 'tool_result')) return
      const hint = describe(text(content))
      if (hint) this.summary.add(hint)
      return
    }
    const p = obj(record.payload)
    if (record.type === 'session_meta') {
      if (p.id === this.id || p.session_id === this.id) {
        this.project ||= projectLabel(p.cwd)
        this.delegated = p.thread_source === 'agent_created_thread'
      }
      return
    }
    const start = Date.parse(str(record.timestamp))
    const task = record.type === 'event_msg' && p.type === 'task_started'
    const bill = record.type === 'token_usage_record'
    if (p.thread_id && this.id !== p.thread_id) return
    if (task || record.type === 'turn_context' || bill) {
      if (!Number.isFinite(start)) return
      if (bill) {
        const usage = obj(p.usage)
        const valid = (v:unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0
        if (!valid(usage.input_tokens) || !valid(usage.output_tokens)) return
      }
      const identity = bill ? p.turn_id : p.turn_id || obj(p.turn_attribution).turn_id
      const id = idOf(identity) || (!identity && task ? 'turn-' + start : '')
      if (!id) return
      let item = this.turns.get(id)
      if (item && bill) return // Late billing can belong to a previous task.
      if (!item) {
        item = {id,start,focus:new Focus()}
        this.turns.set(id,item)
      } else if (task) item.start = start
      if (!bill || !this.current) this.current = item.focus
      return
    }
    // A separately delegated thread may have no user record. In that case
    // use a category of its own work, never an instruction, answer or excerpt.
    if (this.delegated && this.current && !this.current.first && !this.current.delegatedWork &&
        record.type === 'response_item' && p.type === 'message' && p.role === 'assistant' && p.phase === 'commentary') {
      const subject = facets(cleanRequest(text(p.content,true))).safeTitle
      this.current.delegatedWork = subject
      this.summary.delegatedWork ||= subject
      return
    }
    let message:string
    if (record.type === 'event_msg' && p.type === 'user_message') message = str(p.message)
    else if (record.type === 'response_item' && p.type === 'message' && p.role === 'user') message = text(p.content)
    else return
    const hint = describe(message)
    if (!hint) return
    this.summary.add(hint)
    const target = this.turns.get(idOf(p.turn_id))?.focus ?? this.current
    target?.add(hint)
  }

  result():Partial<SessionSummary> {
    const main = this.summary.first || this.summary.delegatedWork ? this.summary : this.labels
    const sorted = [...this.turns.values()].sort((a,b)=>a.start-b.start)
    // Keep the first actionable request of a turn. Later steering frequently
    // adds procedural constraints unrelated to its actual subject.
    let title = main.title
    if (title && /^(?:了解|看看|初识|介绍|认识|研究|调研)\s*/.test(title)) {
      const product = namedProducts(title).find(p=>title!.endsWith(p))
      if (product) {
        let changes=0, interfaces=0
        // Lock onto the first sustained subject, not the latest utterance.
        for (const {focus} of sorted.slice(1)) {
          if (focus.changes.has(product)) changes++
          if (focus.interfaceTopics.has(product)) interfaces++
          if (changes>=2) { title='改造 '+product; break }
          if (interfaces>=2) { title=product+' 界面与交互'; break }
        }
      }
    }
    let recent = main.recent, safeRecent = main.safeRecent
    let recentTurnId:string|undefined, safeRecentTurnId:string|undefined
    if (sorted.length) {
      recent = safeRecent = undefined
      for (const {id,focus} of sorted) {
        const tag = focus.first
        if (!tag) continue
        const task = tag.detail || tag.title
        if (!tag.weak && task && task !== main.title) {
          recent = task
          recentTurnId = id
        }
        const safeTask = tag.safeDetail || tag.safeTitle
        if (safeTask && safeTask !== main.safeTitle && (!tag.weak || !safeRecent)) {
          safeRecent = safeTask
          safeRecentTurnId = id
        }
      }
    }
    const turns:CatalogTurn[] = sorted.map(({id,start,focus})=>({id,start,title:focus.title ?? '',safeTitle:focus.safeTitle,
        keywords:focus.words.size ? [...focus.words] : undefined}))
    return {
      title, safeTitle:main.safeTitle, safeRecent, recent, recentTurnId, safeRecentTurnId, project:this.project,
      keywords:main.words.size ? [...main.words] : undefined,
      turns:this.runtime === 'codex' ? turns : undefined,
    }
  }
}

type Source = {path:string; stat:Stats}
export interface CatalogInput {summary:SessionSummary; file?:Source}
interface Entry {
  file:Source
  facts:Extractor
  offset:number
  boundary:string
  summary:Partial<SessionSummary>
}
const mode = constants.O_RDONLY | constants.O_NOFOLLOW
const maxRecord = 512*1024
const still = (a:Stats,b:Stats) => a.ino===b.ino && a.dev===b.dev && a.birthtimeMs===b.birthtimeMs
const same = (a:Source,b:Source) => a.path===b.path && still(a.stat,b.stat) && a.stat.size===b.stat.size &&
  a.stat.mtimeMs===b.stat.mtimeMs && a.stat.ctimeMs===b.stat.ctimeMs

async function fingerprint(file:FileHandle,offset:number) {
  const n = Math.min(offset,256)
  const bytes = Buffer.alloc(n)
  const {bytesRead} = await file.read(bytes,0,n,offset-n)
  if (bytesRead !== n) throw new Error('会话正在更新')
  return createHash('sha256').update(bytes).digest('hex')
}

/** A bounded line scanner with explicit UTF-8 boundaries. No input fragments
 * retained between reads. Oversized attachments and split writes are skipped
 * without dropping the first complete user record that follows. */
async function extract(runtime:Runtime,id:string,file:Source,old:Entry|undefined,closed:()=>boolean) {
  const handle = await open(file.path,mode)
  try {
    const stat = await handle.stat()
    if (!stat.isFile() || !still(stat,file.stat) || stat.size < file.stat.size) throw new Error('会话正在更新')
    const resume = old && old.file.path===file.path && still(old.file.stat,stat) &&
      old.file.stat.size < file.stat.size && old.boundary===await fingerprint(handle,old.offset)
    const facts = resume ? old.facts : new Extractor(runtime,id)
    let offset = resume ? old.offset : 0
    let pos = offset
    let pieces:Buffer[] = []
    let length = 0
    let userRow = false
    while (pos < file.stat.size) {
      if (closed()) throw new Error('索引已关闭')
      const chunk = Buffer.allocUnsafe(Math.min(256*1024,file.stat.size-pos))
      const {bytesRead} = await handle.read(chunk,0,chunk.length,pos)
      if (!bytesRead) throw new Error('会话正在更新')
      const block = chunk.subarray(0,bytesRead)
      for (let start=0; start<bytesRead;) {
        const next = block.indexOf(10,start)
        const end = next < 0 ? bytesRead : next
        if (length <= maxRecord) {
          let part:Buffer = block.subarray(start,end)
          if (next < 0 || pieces.length) {
            // An image attachment can be many MB before the actual request.
            // Compact long base64 runs per block, without decoding the binary
            // or ever buffering an unbounded JSON string. latin1 is a reversible
            // byte mapping, including UTF-8 code units split across blocks.
            if (!userRow && length < 640) userRow = /"user"/.test(part.toString('latin1',0,640))
            if (userRow && part.length > 2048) {
              const slim = part.toString('latin1').replace(/[A-Za-z0-9+/=_-]+/g,run=>run.length>2048?'':run)
              part = Buffer.from(slim,'latin1')
            }
          }
          length += part.length
          if (length <= maxRecord) {
            if (next < 0) pieces.push(part)
            else if (pieces.length || part.length) facts.line(pieces.length ? Buffer.concat([...pieces,part]) : part)
          }
        }
        if (next < 0) break
        pieces = []
        length = 0
        userRow = false
        start = next+1
        offset = pos+start
      }
      pos += bytesRead
    }
    if (pieces.length && length<=maxRecord) {
      const pending = Buffer.concat(pieces)
      try {
        JSON.parse(pending.toString('utf8'))
        facts.line(pending)
        offset = pos
      } catch { /* Read this incomplete final record again on the next append. */ }
    }
    return {file,facts,offset,boundary:await fingerprint(handle,offset),summary:facts.result()}
  } finally { await handle.close() }
}

/** One cold scan per runtime, newest first, shared across simultaneous tabs.
 * Hydration is separate from the main snapshot queue. Search and result
 * navigation run entirely on projected metadata, never on this file stream. */
export class ZhijianCatalog {
  private readonly cache = new Map<string,Entry>()
  private readonly pending = new Map<string,Source>()
  private active?:{id:string;file:Source}
  private worker?:Promise<void>
  private closed = false

  constructor(private readonly runtime:Runtime) {}

  private async drain() {
    while (!this.closed && this.pending.size) {
      const [id,file] = this.pending.entries().next().value!
      this.pending.delete(id)
      const current = this.active = {id,file}
      try {
        const item = await extract(this.runtime,id,file,this.cache.get(id),()=>this.closed || this.active!==current)
        if (!this.closed && this.active===current) this.cache.set(id,item)
      } catch {
        if (this.active===current) this.cache.delete(id)
      } finally { this.active = undefined }
    }
    this.worker = undefined
  }

  async list(rows:CatalogInput[]):Promise<SessionSummary[]> {
    if (this.closed) throw new Error('索引已关闭')
    const keep = new Set<string>()
    for (const {summary:{id,orphan},file} of rows) {
      if (!file || orphan) continue // A partial subagent file may contain a copied parent transcript.
      keep.add(id)
      const old = this.cache.get(id)
      if (old && same(old.file,file)) continue
      if (this.active?.id===id && same(this.active.file,file)) continue
      this.pending.set(id,file)
    }
    for (const id of this.cache.keys()) if (!keep.has(id)) this.cache.delete(id)
    for (const id of this.pending.keys()) if (!keep.has(id)) this.pending.delete(id)
    if (this.active && !keep.has(this.active.id)) this.active = undefined
    if (this.pending.size && !this.worker) this.worker = this.drain()
    const busy = this.worker
    if (busy) await Promise.race([busy,new Promise<void>(resolve=>setTimeout(resolve,80))])
    if (this.closed) throw new Error('索引已关闭')
    return rows.map(({summary,file})=>{
      if (summary.orphan || !file) return {...summary}
      const stored = this.cache.get(summary.id)
      const indexing = this.pending.has(summary.id) || this.active?.id===summary.id
      if (!stored || !same(stored.file,file)) return {...summary,indexing:indexing || undefined}
      return {...summary,...stored.summary}
    })
  }
  dispose() {
    this.closed = true
    this.pending.clear()
    this.cache.clear()
    this.active = undefined
  }
}
