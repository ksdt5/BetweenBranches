import assert from 'node:assert/strict'
import { test } from 'node:test'
import { duty, identifyDuty } from '../extension/src/zhijian-titles'

const task = (name: string, notes: string[] = []) =>
  identifyDuty('/root/group/'+name, undefined, notes)

test('a clear assignment wins over a role, task and progress, without copying the whole instruction', () => {
  for (const text of [
    '请只负责校对文案。注意标点。',
    '职责：文案校对。交付前汇总。',
    'Proofread the copy. Then send a summary.',
    '不要修改代码，请校对文案。',
  ]) {
    const found = identifyDuty('/root/guideEditor',text,['编写指南。'],'data_analyst')
    assert.deepEqual(found,{title:'校对文案',source:'assignment'})
    // A receiver can retain a safe label without retaining the message.
    assert.deepEqual(identifyDuty(undefined,found.title,[]),found)
  }
  assert.deepEqual(identifyDuty(undefined,'核查报告中的数字。',[]),{title:'核查报告数字',source:'assignment'})
})

test('specific metadata roles win, generic agent types defer to meaningful task names', () => {
  for (const role of ['worker','default','explorer','reviewer','assistant','']) {
    assert.deepEqual(identifyDuty('/root/API_DocsReviewer',undefined,[],role),{title:'复核接口文档',source:'task'})
  }
  for (const role of ['数据分析师','dataAnalyst','data_analyst_02']) {
    assert.deepEqual(identifyDuty('/root/text',undefined,[],role),{title:'分析数据',source:'role'})
  }
  assert.deepEqual(identifyDuty(undefined,undefined,[],'translator'),{title:'翻译',source:'role'})
})

test('occupations compose with different topics, separators, numbered versions and acronyms', () => {
  for (const name of ['guide_editor','GuideEditorV2','GUIDE-EDITOR-03','guide_editor_02','guide-编辑']) {
    assert.deepEqual(task(name),{title:'编辑指南',source:'task'})
  }
  for (const [code,title] of [
    ['guideWriter','编写指南'], ['manualEditor','编辑手册'], ['outline_writer','编写提纲'],
    ['frontEndReviewer','复核前端'], ['UI_layout_tester_v3','测试界面布局'],
    ['rollout_readability_layout_review','复核会话记录可读性'],
    ['policyAnalyst','分析政策'], ['reportProofreader','校对报告'], ['代码审查','审查代码'],
    ['文本_校对_２','校对文本'], ['محرر_الدليل','编辑指南'], ['مُرَاجَعَةُ التَّقْرِيرِ','复核报告'],
  ]) assert.deepEqual(task(code),{title,source:'task'})
})

test('plain-language writing and editing are recognized as a single duty across naming styles', () => {
  for (const name of [
    'plain language writer', 'plain_language_writer', 'plainLanguageWriter',
    'plain-language-writer', 'PLAIN_LANGUAGE_WRITER', 'plain language editor',
    'plain_language_editor', 'plainLanguageEditor', 'plain-language-editor',
  ]) assert.deepEqual(task(name),{title:'通俗改写',source:'task'},name)
})

test('feedback labels retain the audience without changing guide editing or message review', () => {
  for (const [name,title] of [
    ['reader feedback','读者反馈'], ['reader_feedback','读者反馈'], ['readerFeedback','读者反馈'],
    ['user feedback','用户反馈'], ['user_feedback','用户反馈'], ['userFeedback','用户反馈'],
    ['handoff_guide_editor','编辑指南'], ['message_reviewer','复核消息'],
  ]) assert.deepEqual(task(name),{title,source:'task'},name)
})

test('explicit assignments override multiword tasks, encrypted content never supplies a phrase', () => {
  const path = '/root/plain_language_writer'
  assert.deepEqual(identifyDuty(path,'请核查日期。',[]),{title:'核查日期',source:'assignment'})
  for (const hidden of ['正文已加密','gAAAA0123456789_reader_feedback']) {
    assert.deepEqual(identifyDuty(path,hidden,[]),{title:'通俗改写',source:'task'})
    assert.deepEqual(identifyDuty(undefined,hidden,[]),{title:'',source:'unknown'})
  }
  assert.deepEqual(task('gAAAA0123456789_plain_language_writer'),{title:'',source:'unknown'})
})

test('encrypted assignments never supply a duty, local work can refine it as notes arrive', () => {
  const name = '/root/guide_editor'
  assert.deepEqual(identifyDuty(name,'正文已加密',[]),{title:'编辑指南',source:'task'})
  const notes = ['我会处理写作部分，准备指南初稿。']
  assert.deepEqual(identifyDuty(name,'正文已加密',notes),{title:'编写指南',source:'work'})
  assert.deepEqual(identifyDuty(name,'校验表格。',notes),{title:'校验表格',source:'assignment'})
  assert.deepEqual(task('unknown_02',['我先核实来源。']),{title:'核实来源',source:'work'})
  assert.deepEqual(task('unknown_02',['收到。','我的职责是分析数据。']),{title:'分析数据',source:'work'})
  assert.deepEqual(task('unknown_02',['收到。','审校报告。']),{title:'',source:'unknown'})
  assert.deepEqual(task('manual_editor',['不用校对手册。']),{title:'编辑手册',source:'task'})
})

test('storage disambiguation depends on visible evidence, with data-storage exceptions', () => {
  assert.deepEqual(task('storage_check'),{title:'核查存储',source:'task'})
  for (const cue of ['能源','电力','电池','光伏','energy','power grid']) {
    assert.deepEqual(task('storage_check',['先阅读'+cue+'资料。']),{title:'核查储能',source:'work'})
  }
  for (const cue of ['能源数据存储','电池文件存储','能源行业云存储','电力数据库','energy data storage']) {
    assert.deepEqual(task('storage_check',[cue]),{title:'核查存储',source:'task'})
  }
  assert.deepEqual(task('energyStorageCheck'),{title:'核查储能',source:'task'})
})

test('editing, review and measurement labels remain recognizable', () => {
  for (const [name,title,note] of [
    ['copy_editor','校对文案'], ['reader_review','复核'], ['wording','推敲措辞'],
    ['concise_copy','精简文案'], ['accuracy_check','核查准确性'], ['readability_review','复核可读性'],
    ['units','计量单位'], ['preview_reviewer','复核预览'],
    ['replay_clock','回放计时'],
  ]) assert.equal(task(name,note ? [note] : []).title,title)
})

test('opaque names, hidden material, identifiers and arbitrary short text stay unknown', () => {
  for (const path of [
    '/root/opaque_123', '/root/helper', '/root/某人资料', '/root/abcdef0123456789',
    '/root/gAAAA0123456789_guide_editor', '/fixtures/sample/guide_editor',
    'sample@example.invalid', 'api_key=report_review', 'constructor', '__proto__',
  ]) {
    const found = identifyDuty(path,'正文已加密',['我先看一下。'],'worker')
    assert.deepEqual(found,{title:'',source:'unknown'})
    assert.equal(duty(path,undefined,[]),'职责待确认')
  }
  for (const assignment of [
    '这是我的名字', '不要校对文案', 'Do not edit the guide.', '不要改动报告。',
    'gAAAA123456789_review_text', 'https://example.invalid/edit_guide',
    '请先看 /fixtures/sample/report_review', 'unknown'.repeat(2000),
  ]) assert.deepEqual(identifyDuty(undefined,assignment,[]),{title:'',source:'unknown'})
})

test('common work lists, writing and editing tasks survive an opaque agent code', () => {
  for (const phrase of ['核对清单','核对金额','检查标点','核查日期','核对文稿','复核预算','检查需求']) {
    assert.deepEqual(identifyDuty('/root/alpha',phrase,[]),{title:phrase,source:'assignment'})
  }
})

test('phrase modifiers retain the operation and do not absorb unrelated words',()=>{
  for (const [code,title] of [
    ['easy_to_read_editor','通俗改写'], ['plainEnglishTranslator','通俗翻译'],
    ['plain-language-checker','核查通俗性'], ['plain_text_editor','编辑纯文本'],
    ['plainGuideWriter','编写指南'], ['reader-feedback-analyst','分析读者反馈'],
    ['collectUserFeedback','收集用户反馈'], ['studentFeedback','学生反馈'],
    ['timeLineChecker','核查时间线'], ['userExperienceTester','测试用户体验'],
  ]) assert.deepEqual(task(code),{title,source:'task'},code)
  assert.equal(task('reader_feedback',['我已核对文字，下一步继续。']).title,'读者反馈')
  assert.equal(identifyDuty(undefined,'通俗改写。',[]).title,'通俗改写')
  assert.equal(identifyDuty(undefined,'收集用户反馈。',[]).title,'收集用户反馈')
  assert.equal(identifyDuty(undefined,'请只校对文案。',[],'plain_language_writer').source,'assignment')
})

test('preview and handoff roles remain separate from guide editing and generic review', () => {
  for (const [code,title] of [
    ['live_preview','实时预览'],['LivePreviewV2','实时预览'],['real-time-preview','实时预览'],
    ['preview_reviewer','复核预览'],['browser-preview','浏览器预览'],['handoverReviewer','复核交接'],
    ['hand_off_reviewer','复核交接'],['handoff_check','核查交接'],
    ['handoffGuideEditor','编辑指南'],['reader_review','复核'],
  ]) assert.deepEqual(task(code),{title,source:'task'},code)
  assert.equal(identifyDuty('live_preview','请核查日期。',[]).title,'核查日期')
  assert.equal(identifyDuty('gAAAA0123456789_live_preview',undefined,[]).source,'unknown')
})
