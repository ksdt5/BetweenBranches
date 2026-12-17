// Extract small, stable labels locally. Never send descriptions to a translation
// service or use these display hints as identifiers.
const nouns: Record<string,string> = {
  accuracy:'准确性', clarity:'清晰度', consistency:'一致性', wording:'措辞',
  phrase:'短语', tone:'语气', grammar:'语法', spelling:'拼写', vocabulary:'用词',
  terminology:'术语', meaning:'含义', context:'上下文',
  fact:'事实', facts:'事实', references:'参考资料', citation:'引文', audience:'受众',
  plainstyle:'通俗表达', plaintext:'纯文本', feedback:'反馈', customer:'客户', student:'学生',
  usability:'易用性', experience:'体验', interface:'界面', assurance:'保障', instructions:'说明',
  reader:'读者', peer:'同行', outline:'提纲', guide:'指南', manual:'手册', tutorial:'教程',
  draft:'初稿', writing:'写作', article:'文章', paragraph:'段落', sentence:'句子', prompt:'提示语',
  heading:'标题', instruction:'说明', document:'文档', documentation:'文档', date:'日期',
  translated:'译文', original:'原文', abstract:'摘要', glossary:'术语表', material:'资料',
  figure:'图示', illustration:'插图', slide:'幻灯片', essay:'文章', paper:'论文', lesson:'课程',
  list:'清单', checklist:'清单', copytext:'文稿', inventory:'清单', schedule:'日程',
  evidence:'证据', budget:'预算', specification:'规范', requirement:'需求', details:'细节',
  example:'示例', sample:'样例', punctuation:'标点', paragraphing:'分段', reference:'参考资料',
  calculation:'计算', amount:'金额', statistic:'统计', experiment:'实验', information:'信息',
  contract:'契约', child:'儿童', body:'正文', clause:'短句', manuscript:'稿件',
  arabic:'阿语', english:'英语', chinese:'中文', french:'法语', japanese:'日语',
  interaction:'交互', accessibility:'无障碍', navigation:'导航', color:'配色',
  visual:'视觉', typography:'排版', animation:'动画', delivery:'交付', dependency:'依赖',
  compatibility:'兼容性', regression:'回归', function:'功能', feature:'功能', boundary:'边界',
  clipboard:'剪贴板', backup:'备份', sync:'同步', request:'请求',
  access:'权限', api:'接口', archive:'归档', architecture:'架构', auth:'认证',
  backend:'后端', browser:'浏览器', build:'构建', cache:'缓存', chart:'图表',
  childcare:'托育', code:'代码', config:'配置', content:'内容', copy:'文案',
  mac:'本机', ux:'交互', rollouts:'会话记录', rollout:'会话记录', checks:'检查',
  preview:'预览', livepreview:'实时预览', handoff:'交接', handover:'交接',
  replay:'回放', clock:'计时', readability:'可读性', stability:'稳定性',
  cost:'费用', data:'数据', database:'数据库', design:'设计', docs:'文档',
  economy:'经济', education:'教育', employment:'就业', energy:'能源', error:'错误',
  export:'导出', file:'文件', finance:'财务', frontend:'前端', graph:'关系图',
  health:'健康', history:'历史记录', housing:'住房', image:'图像', import:'导入',
  index:'索引', input:'输入', language:'语言', layout:'布局', legal:'法规',
  link:'链接', logic:'逻辑', math:'数学', message:'消息', mobile:'移动端',
  model:'模型', modality:'语气', network:'网络', numbers:'数字', output:'输出',
  parser:'解析器', performance:'性能', plan:'计划', policy:'政策', privacy:'隐私',
  quality:'质量', quote:'引文', report:'报告', resource:'资源', result:'结果',
  risk:'风险', scope:'范围', security:'安全', server:'服务端', session:'会话',
  social:'社会', source:'来源', storage:'存储', style:'风格', summary:'摘要',
  table:'表格', terms:'术语', text:'文本', time:'时间', timeline:'时间线',
  title:'标题', tool:'工具', tree:'分工树', ui:'界面', units:'计量单位',
  usage:'用量', user:'用户', video:'视频', web:'网页', brief:'简报',
}
const actions: Record<string,string> = {
  concise:'精简', shorten:'缩写', simplify:'简化', rewrite:'改写', revise:'修订',
  polish:'润色', format:'排版', summarize:'总结', extract:'提取', condense:'提炼',
  acceptance:'验收', analyse:'分析', analysis:'分析', audit:'审计', check:'核查',
  compare:'比较', deploy:'部署', edit:'编辑', fix:'修复', install:'安装',
  proofread:'校对', qa:'测试', read:'阅读', review:'复核', search:'检索',
  setup:'配置', test:'测试', tests:'测试', translate:'翻译', translation:'翻译',
  validate:'校验', verify:'核对', confirm:'核实', inspect:'检查', evaluate:'评估',
  research:'调研', organize:'整理', compile:'整理', implement:'实现', debug:'调试',
  collect:'收集', gather:'汇集', synthesize:'综合', optimize:'优化', improve:'改进', write:'编写', compose:'撰写', refine:'推敲', copyedit:'审校',
  certify:'验证', prepare:'准备', repair:'修复', assess:'评估', examine:'审查', contrast:'比对',
  scrutinize:'审读', weigh:'斟酌', drafting:'起草',
}

const titles: Record<string,string> = {
  writer:'编写', author:'撰写', editor:'编辑', translator:'翻译', proofreader:'校对',
  reviewer:'复核', checker:'核查', verifier:'核对', validator:'校验', tester:'测试',
  analyst:'分析', auditor:'审计', researcher:'调研', designer:'设计', developer:'开发',
  builder:'构建', summarizer:'总结', coordinator:'统筹', maintainer:'维护',
}

// Private projections must not accept arbitrary short Chinese strings as
// duties. Check every character against the output vocabulary of combine(),
// including its fixed contextual modifiers. This also covers older snapshots.
const dutyWords = new Set([
  ...Object.values(actions), ...Object.values(nouns), ...Object.values(titles),
  '储能','通俗','通俗性','服务','本地','远程','系统',
])
export function controlledDuty(value:string):boolean {
  if (typeof value !== 'string' || !value || value.length > 14) return false
  const ends = new Set([0])
  for (const start of ends) {
    for (let end=start+2; end<=Math.min(value.length,start+6); end++) {
      if (!dutyWords.has(value.slice(start,end))) continue
      if (end === value.length) return true
      ends.add(end)
    }
  }
  return false
}
const aliases: Record<string,string> = {
  zh:'chinese', en:'english', ar:'arabic', cn:'chinese', arab:'arabic',
  rewriter:'rewrite', rewriting:'rewrite', collecting:'collect', gathering:'gather',
  editing:'edit', checking:'check', reviewing:'review', testing:'test', proofreading:'proofread',
  validation:'validate', verification:'verify', analyze:'analyse', revision:'revise',
  evaluating:'evaluate', translating:'translate', formatting:'format',
  'دليل':'guide', 'نص':'text', 'نصوص':'text', 'صياغة':'wording', 'تقرير':'report', 'تقارير':'report',
  'مصدر':'source', 'مصادر':'source', 'ارقام':'numbers', 'بيانات':'data', 'حقائق':'facts',
  'عربي':'arabic', 'عربية':'arabic', 'صيني':'chinese', 'صينية':'chinese', 'انجليزية':'english',
  'دقة':'accuracy', 'مصطلحات':'terms', 'معلومات':'information', 'مقال':'article', 'وثيقة':'document',
  'تدقيق':'proofread', 'دقق':'proofread', 'مراجعة':'review', 'راجع':'review', 'تحرير':'edit',
  'تحقق':'verify', 'تحليل':'analysis', 'ترجمة':'translate', 'ترجم':'translate', 'اختبار':'test',
  'محرر':'editor', 'مراجع':'reviewer', 'مترجم':'translator', 'مدقق':'proofreader', 'كاتب':'writer',
}
const han = new Map<string,string>()
for (const dictionary of [actions, nouns, titles]) {
  for (const [key,value] of Object.entries(dictionary)) if (!han.has(value)) han.set(value,key)
}
for (const [key,value] of Object.entries({
  阿拉伯语:'arabic', 英文:'english', 汉语:'chinese', 阿拉伯文:'arabic', 译稿:'translated',
  数值:'numbers', 词汇:'vocabulary', 写手:'writer', 审阅:'review', 审核:'review', 校订:'proofread',
  修正:'fix', 文字:'text', 校稿:'proofread', 校对员:'proofreader', 撰稿:'compose', 撰稿人:'author',
  分析师:'analyst', 设计师:'designer', 翻译员:'translator', 测试员:'tester', 编者:'editor',
  通俗:'plainstyle', 浅显:'plainstyle', 通俗语言:'plainstyle', 翻译成:'translate', 译为:'translate', 译成:'translate',
})) han.set(key,value)
const meaningful = (key: string) => Object.hasOwn(nouns,key) || Object.hasOwn(actions,key) || Object.hasOwn(titles,key)
const sensitive = /[\\/@?#=]|gAAAA[\w-]{8}|api[_-]?key|password|secret|token|bearer|\bsk-|gh[pousr]_|密码|密钥|口令|已加密|已隐藏|本地路径/i

/** Split only known words, without reflecting arbitrary substrings (names,
 * repository paths, query strings, or encrypted payloads) into the graph. */
function words(value: string): string[] {
  if (!value || value.length > 180) return []
  const normalized = value.normalize('NFKC')
  if (sensitive.test(normalized)) return []
  const plain = normalized
    .replace(/([A-Z]+)([A-Z][a-z])/g,'$1 $2').replace(/([a-z])([A-Z])/g,'$1 $2')
    .replace(/[ـ\u064b-\u065f\u0670]/g,'').replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي')
    .toLowerCase()
    // Keep adjacent terms together *before* filtering unknown words.
    // A modifier like "plain" changes the meaning of the following noun.
    .replace(/[\s_‐‑–-]+/g,' ')
    .replace(/\b(front|back) end\b/g,'$1end')
    .replace(/\btime line\b/g,'timeline')
    .replace(/\b(?:live|real time|realtime) preview\b/g,'livepreview')
    .replace(/\bhand (off|over)\b/g,'hand$1')
    .replace(/\bplain text\b/g,'plaintext')
    .replace(/\b(?:plain (?:language|english|chinese)|simple language|easy to understand|easy to read)\b/g,'plainstyle')
  const out: string[] = []
  for (let part of plain.match(/[a-z]+|[\u0621-\u064a]+|[\u3400-\u9fff]+/g) ?? []) {
    if (/^[\u3400-\u9fff]/.test(part)) {
      // Match complete phrases, longest term first. A generic or unknown Han
      // segment cannot accidentally become a name just because it is short.
      const terms: string[] = []
      part = part.replace(/^(?:请|你|我的|我|会|将|来|先|只|是|作为|主要|独立|负责|专门|协助|进行|帮忙|需要|本次|本轮|逐项|一名|担任|分工|职责|任务|为)+/,'')
        .replace(/(?:组长|小组|专员|助手|人员|负责人|工程师|工作)$/,'')
      while (part) {
        const length = [6,5,4,3,2].find(n => part.length >= n && han.has(part.slice(0,n)))
        if (!length) break
        terms.push(han.get(part.slice(0,length))!)
        part = part.slice(length).replace(/^(?:中的|[的与和])/,'')
      }
      if (!part) out.push(...terms)
      continue
    }
    if (part.startsWith('ال')) part = part.slice(2)
    if (Object.hasOwn(aliases,part)) part = aliases[part]
    if (!meaningful(part) && part.endsWith('s') && meaningful(part.slice(0,-1))) part = part.slice(0,-1)
    if (meaningful(part)) out.push(part)
  }
  return out
}

export type DutySource = 'assignment'|'role'|'task'|'work'|'unknown'
export type Duty = {title:string; source:DutySource}
type Candidate = {title:string; specific:boolean; contextual:boolean}

// "Storage" is ambiguous. In particular, storing energy statistics is still
// data storage. Use only this member's work notes visible at the cursor.
function storageTopic(body: string) {
  const computing = /数据库|磁盘|存储器|存储空间|缓存|(?:数据|文件|对象|本地|云|持久化)存储|存储(?:数据|文件|介质|服务)|\b(?:database|disk|(?:data|file|cloud|object|local) storage)\b/i
  const power = /储能|能源|电力|电池|电网|光伏|\b(?:energy|batteries|battery|electricity|power grid)\b/i
  return power.test(body) && !computing.test(body) ? '储能' : '存储'
}

function combine(parts: string[], body = ''): Candidate {
  const verb = parts.find(w => Object.hasOwn(actions,w))
  const occupation = parts.find(w => Object.hasOwn(titles,w))
  const topics = parts.filter(w => Object.hasOwn(nouns,w))
  // A handoff can be the review subject itself or qualify a separate
  // deliverable. Prefer the existing artifact name in the latter case.
  const artifact = topics.some(w => ['guide','manual','documentation','docs','report'].includes(w))
  const subjects = artifact ? topics.filter(w => w !== 'handoff' && w !== 'handover') : topics
  let action = verb ? actions[verb] : occupation ? titles[occupation] : ''
  // A style is a constraint on the work, not the thing being written.
  // Preserve a different operation such as checking clarity or translating.
  if (topics.includes('plainstyle')) {
    const editing = /^(编写|撰写|起草|编辑|改写|润色|简化|修订)$/.test(action)
    const title = editing ? '通俗改写' : action === '翻译' ? '通俗翻译'
      : action ? action + '通俗性' : '通俗表达'
    return {title,specific:!!action,contextual:false}
  }
  // Feedback already names a task. An incidental verb in a progress
  // report should not change the audience or suggest an extra review.
  const audience = topics.find(w=>['reader','user','customer','student','peer','audience'].includes(w))
  if (audience && topics.includes('feedback')) {
    return {title:action + nouns[audience] + '反馈',specific:true,contextual:false}
  }
  // Leave space for the action and never cut a term in half.
  let subject = ''
  for (const term of [...new Set(subjects.map(w => nouns[w]))].slice(0,3)) {
    if (subject.length + term.length > 8) break
    subject += term
  }
  if (subject === '能源存储') subject = '储能'
  // A reviewer’s perspective is not itself the material being reviewed.
  if (action === '复核' && /^(读者|同行|受众)$/.test(subject)) subject = ''
  if (!verb && occupation === 'editor' && subject.endsWith('文案')) action = '校对'
  if (!action && subject === '措辞') action = '推敲'
  const prior = action + subject
  if (body && subject) {
    if (subject === '存储') subject = storageTopic(body)
    if (subject === '社会范围') {
      const match = body.match(/社会保障|社会服务/)?.[0]
      if (match) subject = match + '范围'
    }
    if (!action && topics.length === 1) {
      const prefix = '政策|服务|保障|数据|本地|远程|用户|系统|就业|测试|统计|社会|能源|模型|文件|安全|界面|翻译'
      subject = body.match(new RegExp('(?:' + prefix + ')' + subject))?.[0] ?? subject
    }
    if (!action) action = body.match(/核对|核查|校对|复核|分析|验证|审读|核实|润色|推敲|斟酌/)?.[0] ?? ''
    if (!verb && occupation === 'editor') {
      // Anchor editing verbs to the actual subject. Mentions of another
      // member's work later in a progress note are not an assignment.
      const local = body.slice(0,160)
      const adjacent = local.match(new RegExp('(校对|润色|审校|编写|撰写|编辑)' + subject))?.[1]
      if (adjacent) action = adjacent
      else if (local.includes(subject + '初稿') && /写作|编写|撰写|起草/.test(local)) action = '编写'
    }
  }
  const title = action + subject
  return {title,specific:!!action && !!subject,contextual:title !== prior}
}

const excluded = /禁止|不要|不用|无需|不得|不必|不负责|不能|不做|\b(?:not|avoid|never|don['’]t)\b|لا\s/i
const separator = /[。？！!?.,，;；:\n،؛]/
function instruction(raw?: string) {
  if (!raw || /^(?:正文已加密|gAAAA)/.test(raw)) return ''
  const clauses = raw.slice(0,320).normalize('NFKC').split(separator).slice(0,6)
  for (const clause of clauses) {
    if (excluded.test(clause)) continue
    const candidate = combine(words(clause))
    if (candidate.specific) return candidate.title
  }
  return ''
}

/** Evidence is an enum, not a quotation or a thread path. The caller can
 * distinguish an unresolved duty from a structural label such as 直属成员. */
export function identifyDuty(path: string|undefined, assignment: string|undefined,
  notes: string[], role?: string): Duty {
  const explicit = instruction(assignment)
  if (explicit) return {title:explicit,source:'assignment'}
  const meta = combine(words(role || ''))
  if (meta.specific) return {title:meta.title,source:'role'}
  const leaf = path && (!path.includes('/') || /^\/?root\//.test(path)) ? path.split('/').at(-1) : ''
  const body = notes.slice(0,12).map(note=>note.slice(0,550)).join(' ')
    .split(separator).filter(c => !excluded.test(c) && !sensitive.test(c)).join(' ')
  const topic = combine(words(leaf || ''),body)
  if (topic.title) return {title:topic.title,source:topic.contextual ? 'work' : 'task'}
  // An initial plan may disclose the duty. Later progress often talks about
  // another member, so require an explicit self-description for later notes.
  for (const [index,note] of notes.slice(0,12).entries()) {
    if (index && !/^\s*(?:我(?:来|会|将|只)?负责|我的(?:任务|职责)是|my (?:task|role) is|I am responsible for|مهمتي)/i.test(note)) continue
    const own = instruction(note)
    if (own) return {title:own,source:'work'}
  }
  if (meta.title) return {title:meta.title,source:'role'}
  return {title:'',source:'unknown'}
}

export function duty(path: string|undefined, assignment: string|undefined, notes: string[]) {
  return identifyDuty(path,assignment,notes).title || '职责待确认'
}

export function turnTitle(notes: string[], number: number) {
  const text = notes.join(' ')
  const quoted = text.match(/《([\u3400-\u9fff\d]{2,14})》/)?.[1]
  if (quoted) return quoted + (text.includes('翻译') ? '翻译' : '')
  return '第 ' + number + ' 轮'
}
