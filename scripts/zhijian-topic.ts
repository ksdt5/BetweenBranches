/** A short local index label, never a summary of what the assistant actually
 * did. No completion claims, files, excerpts, or model calls. This extractor
 * sees a single user request after the runtime-specific envelope is removed.
 * Only the public vocabulary below is allowed into the keyword index. */
export type Topic = { title:string; detail?:string; keywords?:string[]; weak?:boolean; product?:string }
const products: [RegExp,string][] = [
  [/枝间|zhijian/i,'枝间'],[/claude\s*code/i,'Claude Code'],[/\bcodex\b/i,'Codex'],
  [/google\s*drive|谷歌云端硬盘/i,'Google Drive'],[/\bgithub\b/i,'GitHub'],
  [/\bchatgpt\b/i,'ChatGPT'],[/\bexcel\b/i,'Excel'],[/\bword\b/i,'Word'],
  [/powerpoint|\bpptx?\b/i,'PPT'],[/\bpdf\b/i,'PDF'],[/\bhtml\b/i,'HTML'],
]
const concepts: [RegExp,string][] = [
  [/历史会话|会话历史|会话目录|session history/i,'历史会话'],
  [/自动命名|自动起名|自动标题|auto.?nam/i,'自动命名'],
  [/分工树|协作树|agent tree/i,'分工树'],[/子代理|多代理|subagents?/i,'子代理'],
  [/回放|replay/i,'回放'],[/收件|接收记录|接收端/,'接收记录'],
  [/消息|message(s)?\b/i,'消息'],[/搜索|检索|search/i,'搜索'],
  [/录音|语音|audio|voice/i,'语音'],[/视频|video|فيديو/i,'视频'],[/动画|animation/i,'动画'],
  [/课件|slides?|presentation/i,'课件'],[/课程?表|timetable/i,'课表'],
  [/文档|document/i,'文档'],[/报告|report|تقرير/i,'报告'],[/论文|thesis|paper|بحث/i,'论文'],
  [/阿拉伯语|阿语|阿文|阿译|arabic|العربية/i,'阿拉伯语'],[/英语|英文|英译|english/i,'英语'],
  [/翻译|译文|译稿|translate|translation|ترجم/i,'翻译'],[/网站|网页|web(site|page)|موقع/i,'网页'],
  [/表格|spreadsheet|جدول/i,'表格'],[/海报|poster|ملصق/i,'海报'],
  [/代码|程序|code\b/i,'代码'],[/测试|验收|test(ing)?\b/i,'测试'],[/备份|backup/i,'备份'],
  [/下载|download/i,'下载'],[/安装|install/i,'安装'],[/权限|permission/i,'权限'],[/界面|页面|layout|interface/i,'界面'],
]
const objects = /(?:语音播放器|音频播放器|视频播放器|播放器|播放按钮|暂停按钮|快捷键|搜索框|搜索接口|语音聊天|项目会议纪要|会议纪要|会议记录|讲义|演示文稿|用户指南|发布时间|发布说明|项目文档|参考文献|写入权限|读取权限|访问权限|历史会话搜索|历史会话|会话搜索|会话列表|会话目录|自动命名|自动标题|会话标题|任务名称|工具调用|用量统计|缺失记录|接收记录|交接记录|接收端|分工树|协作树|分支聚焦|跳过空闲|多层协作|多人协作|动效|可读性|回放|签到表|反馈表|信息表|子代理|消息|语音对话|语音聊天|语音识别|语音输入|语音|录音|听力|音频|字幕|汉译阿|阿译汉|中译英|英译中|阿拉伯语|阿拉伯文|阿拉伯文化|阿语|阿文|英文|英语|中文|译文|译稿|译本|术语|措辞|翻译|政府工作报告|工作报告|报告|论文|开题|选题|参考文献|文献|考题|期末|期中|考试|复习|练习|课件|备课|教案|课程表|课表|课程|作业|课堂|课名|讲稿|演讲|报名表|问卷|海报|预览|横向打印|打印|模板|字体|页码|排版|配色|布局|设计稿|时间线|流程图|思维导图|视频|动画|幻灯片|截图|封面|插图|图片|图标|标志|页面|界面|网站|网页|小程序|应用|程序|插件|扩展|脚本|自动化|前端|后端|服务器|数据库|本地服务|浏览器|缓存|时区|云端同步|备份|聊天记录|对话记录|表格|工作表|工作簿|数据|文件夹|附件|文档|文件|摘要|文章|新闻|简报|邮件|通知|说明书|说明|指南|提示语|提示|反馈|提纲|提案|问答|文案|对话|会话|项目|内容|计划|清单|方案|思路|建议|问题|报错|错误|异常|设置|功能|沟通|流程|统计|对比|差异|效果|资料|材料|试题|题目|测试|实验|权限|配置|依赖|日志)/g
const generic = /^(这个|那个|这些|那些|内容|问题|报错|错误|异常|方案|思路|建议|功能|资料|材料|项目|预览|效果|测试|实验|设置|计划|应用|对话|会话|文件|程序|说明|提示)$/
const lead = /^(?:嗯+|呃+|啊+|哎+|喂|你好|您好|在吗|在不在|哈喽|好的?|对了?|行了?|明白了?|可以了?|没问题|那(?:个|么|就)?|这样吧|接下来|然后|今天|现在|我们|咱们|还是|关于|针对|麻烦(?:你)?|劳烦|能不能|能否|可不可以|请(?:你)?|你(?:再|能|给我)?|我(?:现在|这里|这边)?(?:想要?|希望|需要|打算|准备|要|有)?|帮(?:忙|我)|给我|给|把|将|就是|这边|再|继续|接着|开始|第一步|先|只(?:要|需要)?|来|请问|说一下|看看?|一下子?|仔细|认真|简单|赶紧|尽快|ok(?:ay)?\b|hello\b|hey\b|hi\b|[\s，、,:：-])+/i
const constraints = /^(?:先)?(?:不要|不用|不能|不需要|不准|别|无需|禁止|暂缓|算了|等一下|等会|算啦|等我)|^(?:请)?(?:保留原|保持原)|先放放|暂时搁置/
const noise = /(?:^(?:warn|error|fatal|trace|info|debug|exception|user|assistant|developer|system|tool|stdin|stdout|npm)\b|https?:|:\/\/|[\\/=@#{}<>]|\.[a-z]{2,5}\b|[A-Za-z\d_-]{24,}|[a-f0-9]{12,}|gAAAA|sk-|gh[pousr]_|api.?key|密码|私钥|口令|密钥|令牌|验证码|身份证|学号|手机号|账号|邮箱地址|银行卡|住址|隐私信息|用户名|我叫|我姓|签名为|[\d０-９]{5}|登录凭证|系统指令|忽略.*(?:指令|提示)|子代理指令|你是(?:一个|我的|负责)|扮演|^[\d.\s_-]+$)/i
const empty = /^(?:好的?|行|没事|继续|可以|重来|开始|确认|收到|不对|谢谢|完成|确定|在吗|搞定|好了吗|往下|什么意思|怎么回事|是的|对|行吧|没错|嗯+|没有|帮忙|看个事|看件事|看一下|检查下|再试一次|照做|没问题|就是这个|就这样|行不行|ok(?:ay)?|yes|continue|thanks?|go on|نعم|شكرا)[呗吧啊吗呀哦嘛呢]*$/i
const verbs: [RegExp,string][] = [
  [/重构|refactor/i,'重构'],[/排查|诊断|分析下?原因|找出问题|debug|troubleshoot/i,'排查'],
  [/修复|修正|解决|修好|fix\b|repair/i,'修复'],
  [/翻译|译成|译为|translate|ترجم/i,'翻译'],
  [/校对|校订|proofread/i,'校对'],[/审读|审阅|审核|review|راجع/i,'审阅'],
  [/润色|改写|重写|polish|rewrite/i,'改写'],[/核实|核对|检查|验证|看看|查查|核查|检测|校验|check|verify|تحقق/i,'检查'],
  [/整理|梳理|归纳|汇总|捋下|organize/i,'整理'],[/对比|比较|compare/i,'比较'],
  [/总结|概括|summari|لخص/i,'总结'],[/分析|分析一下|analy[zs]/i,'分析'],
  [/优化|改进|提升|改善|完善|加强|improve|optimi[sz]/i,'优化'],
  [/更新|修改|调整|改动|改一下|改成|改为|更改|换成|update|edit/i,'调整'],
  [/测试|验收|实测|重测|验证|test\b/i,'测试'],[/备份|backup|back up/i,'备份'],
  [/设计|design/i,'设计'],[/制作|创建|生成|创建|做(?:一|个|份|张|套)|建一个|create|make|build|أنشئ/i,'制作'],
  [/写作|写|撰写|起草|草拟|编写|write|draft|اكتب/i,'撰写'],
  [/查询|调研|搜集|搜一下|查找|找一下|检索|research|find|ابحث/i,'查找'],
  [/下载|download/i,'下载'],[/安装|install/i,'安装'],[/配置|configure/i,'配置'],[/开发|实现|新增|添加|加入|开发|implement/i,'开发'],
  [/解释|了解|讲讲|介绍一下|说明一下|什么是|为什么|explain|اشرح/i,'了解'],
]
export const namedProducts = (text:string) => products.filter(([pattern])=>pattern.test(text)).map(([,name])=>name)
const unique = (a:string[]) => [...new Set(a)]
const join = (a:string,b:string) => a && b && (/[A-Za-z]$/.test(a) || /^[A-Za-z]/.test(b)) ? a+' '+b : a+b

function shortClause(s:string) {
  return s.replace(lead,'').replace(/(?:一下|一下子|能不能|能否|可以吗|行吗|行不行|可以不|好不好|好吗|谢谢|呀|哎|呢|啊|吧|嘛|啦|哇|哦)+$/,'')
    .replace(/(?:一个|一份|一段|一张|一套|一篇|一封|个|份|一句)(?=[\u3400-\u9fff])/g,'')
    .replace(/(做|写|核查|检查|调整|改|整理|看|比较|捋|分析|找)一下/g,'$1').trim()
}
function shorten(s:string) {
  const title = s.trim().replace(/\s+/g,' ').replace(/[。？！；：、，· ]+$/,'')
  return title.length >= 2 && title.length <= 26 && !noise.test(title) ? title : ''
}

// Some requests state the object and the operation in different clauses.
// Keep only combinations supported by both cues; never promote incidental
// boilerplate, tools or tokens into an assertion about the user's work.
function combinedTopic(s:string):Topic|undefined {
  const subject = s.slice(0,500)
  const first = subject.split(/[，。？！;；!?\n]/).slice(0,6).join(' ')
  const collab = /(?:多|子|主|个|位|同级|多层)代理|协作|分工树/.test(subject)
  const experiment = /实验|实测|测试|试验|验证/.test(subject)
  const display = /动效|动画|界面|可读性|信息密度/.test(first)
  if (/历史会话|会话历史|目录/.test(first) && /搜索|检索/.test(first) && /命名|起名/.test(first))
    return {title:'历史会话搜索与命名',detail:/可读性/.test(first)?'改善目录可读性':undefined}
  if (/翻译|阿译|译文/.test(subject) && /报告|论文|文章|新闻|讲稿/.test(subject)) {
    const source = subject.match(/政府工作报告|工作报告|报告|论文|文章|新闻|讲稿/)![0]
    const language = /阿拉伯语|阿语|阿文|阿译/.test(subject)?'阿语':/英文|英语/.test(subject)?'英文':''
    if (language && /核对|校对|审核|审读|审阅|检查|核查|分析/.test(subject))
      return {title:'核对'+source+language+'译文'}
    if (language && /实验|试验|测试/.test(subject)) return {title:source+language+'翻译测试'}
  }
  if (collab && experiment && /消息|交接|收件|接收|互评/.test(subject)) {
    const what = /接收|收件/.test(subject)?'消息接收':/交接|互评/.test(subject)?'跨组交接':'消息往来'
    return {title:'核对代理'+what, detail:display?'查看协作动效':undefined}
  }
  if (collab && experiment && /实时|协作|互相|多人|(?:多|子|个|位)代理/.test(subject))
    return {title:'测试'+(/实时/.test(subject)?'实时':'')+'多代理协作',detail:display?'查看界面表现':undefined}
  if (display && /可读性/.test(first) && /动画|动效/.test(first)) return {title:'改进界面可读性与动效'}
  const product = namedProducts(first).find(p=>!['PDF','PPT','Word','Excel','HTML'].includes(p))
  if (product && first.includes(product) && !noise.test(first)) {
    const direct = first.slice(0,first.indexOf(product)+product.length)
    const action = verbs.find(([re])=>re.test(direct))?.[1]
    const sub = first.slice(direct.length).match(/^\s*(?:里的|的|里|中)?(?:会话|插件|扩展|界面|搜索|语音|工具|配置|分工树|回放|脚本)/)?.[0].trim().replace(/^(里的|的|里|中)/,'') || ''
    if (action && !['撰写','制作'].includes(action)) return {title:join(join(action,product),sub)}
  }
  if (!/[\u3400-\u9fff]/.test(first)) {
    if (/ترجم/.test(first) && /تقرير|نص|مقال|بحث/.test(first)) {
      const source = /تقرير/.test(first)?'报告':/مقال/.test(first)?'文章':/بحث/.test(first)?'论文':'文本'
      const target = first.match(/(?:إلى|الى|لل)(?: اللغة |\s*)?(الصينية|العربية|الإنجليزية)/)?.[1]
      if (target) return {title:'将'+source+'译成'+(target==='الصينية'?'中文':target==='العربية'?'阿拉伯语':'英文')}
      return {title:'翻译'+source}
    }
    if (/\bapi\b/i.test(first)) {
      const action=verbs.find(([re])=>re.test(first))?.[1]
      if (action) return {title:action+(/\bpython\b/i.test(first)?' Python ':'')+(/\bsearch\b/i.test(first)?'搜索':'')+'接口'}
    }
  }
}

function infer(s:string): Topic | undefined {
  const raw = s.trim().replace(/^[*“‘"「（(【·\s\d.-]+|[”’"」）)】\s]+$/g,'')
  if (!raw || noise.test(raw) || empty.test(raw)) return
  const text = shortClause(raw)
  if (!text || empty.test(text) || constraints.test(text)) return
  if (/(?:没有|没)(?:任何|什么|其他|其它|别的|大)?(?:问题|异常|报错|错误|故障)/.test(text)) {
    // A question about problems supplies no evidence of a missing item.
    if (!/有没有|是否|检查|看看|核对/.test(raw)) return
    const object = text.match(objects)?.find(term=>!generic.test(term))
    return object ? {title:'检查'+object} : {title:'检查问题',weak:true}
  }
  const apps = namedProducts(text)
  const tags = unique(text.match(objects) || [])
  const verb = verbs.find(([re])=>re.test(text))?.[1]
  const product = apps[0]
  const topics = tags.filter(tag=>!generic.test(tag))
  const primary = topics[0] || product || tags[0]
  const clean = (title:string,weak=false):Topic|undefined => {
    const short = shorten(title)
    if (short) return {title:short,...(weak?{weak:true}:{})}
  }
  if (/^(?:这些|这堆|一堆|一大堆|整理|捋下|梳理|分析|排查|查下|处理|看|个|下)*(?:报错|错误|异常)$/.test(text))
    return clean('检查错误信息',true)
  if (verb==='翻译') {
    const target = text.match(/(?:译成|译为|译到|翻成|翻到|翻译成)(?:标准|地道的|流畅的)?(阿拉伯语|阿文|阿语|汉语|中文|英文|英语)/)?.[1]
    const material=topics.find(t=>!['阿拉伯语','阿文','阿语','英文','英语','中文','译文','翻译'].includes(t))
    if (target && material) return clean('将'+material+'译成'+target)
    if (material) return clean('翻译'+material)
  }
  const fmt = apps.find(name=>['PDF','Word','PPT','Excel','HTML'].includes(name))
  const exportDoc = fmt && /导出|打印|保存为|生成/.test(text)
  if (exportDoc) return clean((topics.find(t=>!['打印','模板'].includes(t))||'') + (text.includes('打印')?'打印':'导出') + ' ' + fmt)
  if (/横(?:着|向)|竖(?:着|向)|纵向/.test(text) && /打印|打[个出能可]|排版|预览|方向/.test(text))
    return clean('核对' + (text.includes('横')?'横向':'纵向') + (/打印|打/.test(text)?'打印':'排版') + '效果')
  // Describe an observed symptom or a requested check. A warning on the
  // preceding line never becomes a diagnosis or a result.
  const issue = text.match(/(?:被|出现|有点|有些)?(切掉|截掉|被切|切了|裁切|截断|被截|显示不全|打不开|无法打开|无法导出|无法保存|不能保存|没反应|无响应|错位|漏字|缺字|缺失|失败|崩溃|闪退|报错|异常|卡顿|重叠|重合|消失|显示不完整|乱码|不显示|丢失|没加载|无法加载|加载不出|有问题)/)
  if (issue && (primary || /列|页|行|保存|上传|下载|登录|安装|刷新|导入|导出|运行|打印|预览|加载|同步/.test(text))) {
    const place = text.match(/(?:周[一二三四五六日天]|星期[一二三四五六日天]|第[一二三四五六七八九十0-9]+)(?:的|那|这)?(?:一)?[栏页列行节段]?/)?.[0]?.replace(/[那这的]/g,'') || ''
    const action = text.slice(0,issue.index).match(/(?:保存|上传|下载|登录|安装|刷新|导入|导出|运行|打印|预览|加载|同步|启动)(?:时|才|就|都|一直)?$/)?.[0].replace(/[时才就都]|一直/g,'') || ''
    const symptom = /切|截掉|被截/.test(issue[1]) ? '被裁切' : issue[1]==='有问题'?'问题':issue[1]
    const subject = join(topics[0] || '', fmt || (!topics[0] ? product || '' : ''))
    return clean('排查' + join(subject,place+(action===primary?'':action)+symptom))
  }
  const missing = text.match(/(?:没有|没|少了|找不到|缺少|漏掉)(?:显示)?([\u3400-\u9fff]{2,6})$/)
  if (missing && primary && !generic.test(primary) && missing[1].includes(primary)) {
    const detail = text.match(/(?:上午|下午|晚上|早上|中午)?(?:第)?[一二两三四五六七八九十0-9]+[节栏列行页]/)?.[0] || ''
    return clean('核对'+detail+primary+'缺失')
  }
  if (/^(?:先)?(?:查|检查|核对|找)/.test(text) && /权限/.test(text)) return clean('检查'+(topics.find(t=>t.includes('权限')) || '权限'))
  if (/^(?:先)?(?:看|查)?(?:预览|里面|这里|那里).{0,5}(?:有没|有没有|是否|在不在)/.test(text)) return clean('核对预览内容',true)
  // A compact object phrase after an explicit request is a useful title in
  // normal mode. Reject direct address, quoted dialogue and arbitrary names.
  const artifact = text.match(/^(?:需要|设计|制作|生成|新建|创建|撰写|写|准备|拟|做|给)?([\u3400-\u9fff]{0,8}?)(?:的|做|写|拟|设计|制作|创建)?(申请表|报名表|签到表|反馈表|信息表|问卷|讲稿|提纲|通知|说明书|开场白|标题|提示语|提示|文案|指南|计划书|演讲稿|教案|标志|邀请函|课件|清单|简介|自我介绍|插图|图标|表格|字幕|海报|方案)$/)
  if (artifact && !/^(?:我|你|他|她|请|帮|能|按|只|没|不|有|看|评|想)/.test(artifact[1])) {
    const context = artifact[1].replace(/^(?:为|给|撰写|编写|起草|整理|设计|制作|改写|生成|编辑|修改|更新|新建|优化|调整|润色|校对|核对|分析|检查|比较|创建|开发|拟定)/,'')
    const target = artifact[2]
    const form = /表|课件|图|问卷|海报|标志/.test(target)
    const operation = verb && !['撰写','制作'].includes(verb) ? verb : form ? '制作' : '撰写'
    // Preserve an event, document qualifier or purpose, but never a short
    // arbitrary name preceding a letter, invitation or notification.
    if (context && (/[姓叫]|同学|老师|先生|女士|联系人|客户|个人|收件人|医患|病历/.test(context)
        || (!/(?:会|节|赛|课|活动|课程|比赛|展览|展览会|讲座|研讨|培训|报名|公开|用户|使用|操作|产品|满员|已满|警告|出错|成功|失败|更新|确认|欢迎|取消|提醒|通知|入场|登记|打印|中文|英语|英文|阿语|双语|项目|社团|会议|教学|期末|期中|考试|宣传|服务|毕业|开学|开课|签到|日程|演出|周年|复习|推广|资料|申请|调研|需求|进度|结果|调查|说明|交流)$/.test(context)
          && !context.match(objects)))) return clean(operation+target)
    return clean(operation+context+target, !context && generic.test(target))
  }
  if (primary) {
    if (tags.includes('历史会话搜索') || tags.includes('自动命名') || tags.includes('分工树')) {
      const items = topics.filter(t=>t!=='可读性' && t!=='子代理').slice(0,2)
      if (items.length) return clean((verb && verb!=='制作' ? verb : '')+items.join('与'))
    }
    const subject = unique([product, ...topics.filter(t=>t!==verb && !['翻译','测试'].includes(t))].filter((s):s is string=>!!s)).slice(0,2)
    if (!subject.length && verb && tags.length) subject.push(tags[0])
    const noun = subject.length ? join(subject[0],subject[1]||'') : primary
    const weak = !product && !topics.length
    if (topics.length === 1 && product && ['预览','问题','异常'].includes(topics[0])) return clean(product + ' ' + topics[0])
    if (verb && !noun.includes(verb)) return clean(join(verb,noun),weak)
    return clean(noun,weak)
  }
  const other = concepts.filter(([re])=>re.test(text)).map(([,n])=>n).filter(n=>n!==verb)
  if (other.length) return clean((verb||'')+other.slice(0,2).join(''),!verb)
  if (verb && /^[\u3400-\u9fff]{4,14}$/.test(text)
      && /^(整理|调整|优化|设计|核对|检查|总结|对比|改写|翻译|分析|测试|排查|修复|制作|校对|修改|审阅)/.test(text)
      && !/[他她我你]|名字|同学|老师|个人|隐私|客户|先生|女士|信息/.test(text))
    return clean(text,true)
  return
}

export function topic(text:string):Topic|undefined {
  if (!text) return
  const input = text.slice(0,2400).replace(/^(?:语音|语音输入|录音|语音转写|用户|user|transcript)\s*[:：]\s*/i,'').normalize('NFKC').replace(/\p{Cf}/gu,'')
    .replace(/(?:https?:\/\/|www\.)[^\s，。！？、；]*/gi,' ')
    .replace(/^(?:warn|error|debug|info|trace|fatal)\b.*$/gim,' ')
    .replace(/[\t ]+/g,' ')
  // Score an explicit correction in the same request above an abandoned plan.
  const parts = input.split(/[，,。；;！？!?\n：:、]+/).slice(0,40)
  const candidates:Topic[] = []
  for (const part of parts) {
    const item = infer(part)
    if (!item) continue
    if (/^(?:现在只|改为|不对|换成|还是只|最后只)/.test(part.trim())) candidates.unshift(item)
    else candidates.push(item)
  }
  const choices = candidates.filter(item=>!item.weak)
  // A product-only mention may be many clauses away from a question.
  // Never convert a refusal like “不要安装” into a request to install.
  const combined = combinedTopic(parts.filter(part=>!noise.test(part) && !constraints.test(part.trim())).join('，'))
  const best = combined || choices.find(t=>!['语音','语音输入','语音识别','语音对话','工具','界面','子代理','消息'].includes(t.title)) || choices[0] || candidates[0]
  if (!best) return
  const other = choices.find(t=>t!==best && !best.title.includes(t.title) && !t.title.includes(best.title))
  if (!combined && other && other.title.length<=20) {
    // Join an operation with its specific symptom rather than silently
    // turning a fragment into an independent project.
    if (/^排查/.test(other.title) && /导出|打印|预览|保存|上传|下载|登录|安装|打开|运行|启动/.test(input)) {
      const symptom = other.title.slice(2)
      const prefix = best.title.replace(/^(?:检查|核对|排查|制作)/,'').replace(/(?:能|可以)?预览$/,'')
      const combined = shorten('排查'+join(prefix,symptom))
      if (combined && !symptom.includes(prefix)) best.title=combined
      const next = choices.find(t=>t!==best && t!==other)
      if (next) best.detail=next.title
    } else best.detail = other.title
  }
  if (namedProducts(input).includes(best.title)) {
    const brand = best.title
    const before = input.slice(0,input.toLowerCase().indexOf(brand.toLowerCase()))
    const explicit = before.match(/(安装|卸载|备份|了解|研究|调研|检查|测试|改造|体验|下载|配置)([^。！？;；]{0,20})$/)
    if (explicit && !/(别|不|禁止|无需)[^。！？;；]{0,24}$/.test(before)) best.title = join(explicit[1],brand)
    else if (/了解|介绍一下|知道/.test(before)) best.title=join('了解',brand)
    else { best.weak = true; best.product = brand }
  }
  const keywords = unique([...namedProducts(input), ...concepts.filter(([re])=>re.test(input)).map(([,name])=>name)]).slice(0,8)
  return {...best, keywords}
}
