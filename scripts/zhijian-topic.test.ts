import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import { topic } from './zhijian-topic'

test('task labels retain a meaningful operation and object past spoken fillers',()=>{
  for (const [request,title] of [
    ['语音：嗯，今天我想请你帮我整理一份项目会议纪要。','整理项目会议纪要'],
    ['请帮我编写用户指南。','撰写用户指南'],
    ['设计课程演示文稿','设计课程演示文稿'],
    ['整理课程讲义','整理课程讲义'],
    ['重构语音播放器的暂停按钮','重构语音播放器暂停按钮'],
    ['帮我把工作报告翻译成阿拉伯语','将工作报告译成阿拉伯语'],
    ['Can you help me debug the Python search API and add tests?','排查 Python 搜索接口'],
    ['أرجو أن تترجم هذا التقرير من العربية إلى اللغة الصينية.','将报告译成中文'],
  ]) assert.equal(topic(request)?.title,title,request)
})

test('different symptoms, constraints and follow-ups do not collapse to the same document',()=>{
  const clipped=topic('通知导出 PDF，第三页被裁切。')
  assert.match(clipped!.title,/通知.*第三页被裁切/)
  assert.equal(topic('格子都在，上午两节没课名')?.title,'核对上午两节课名缺失')
  assert.equal(topic('先看预览里有没有，别动模板')?.weak,true)
  assert.equal(topic('视频可以预览，点上传才失败。请检查访问权限')?.title,'排查视频上传失败')
  assert.equal(topic('视频可以预览，点上传才失败。请检查访问权限')?.detail,'检查访问权限')
  assert.equal(topic('给分享会做个签到表。')?.title,'制作分享会签到表')
  assert.equal(topic('现在只要一句取消提示，别提其他的。')?.title,'撰写取消提示')
})

test('do not invent tasks from greetings, credentials, command output or a negative instruction',()=>{
  for (const s of ['OK，继续。','在吗，帮我看个事。','谢谢，明白了。','先别改模板。',
    'WARN font missing × 71 … ERROR write denied','gAAAA1234567890123456789','api_key=SECRET_TEST']) {
    assert.equal(topic(s),undefined)
  }
  assert.equal(topic('一切正常，没有问题。'),undefined)
  assert.equal(topic('看看搜索框有没有问题。')?.title,'检查搜索框')
  assert.equal(topic('给张三写邀请函。')?.title,'撰写邀请函')
  assert.equal(topic('帮我捋下这堆报错。')?.weak,true)
})
