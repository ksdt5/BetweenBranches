import { test } from 'node:test'
import { strict as assert } from 'node:assert'
import type { Member } from '../../../shared/zhijian'
import { memberNames, privateClaudeNames } from './names'
const member=(id:string,title:string,start=1,parentId?:string):Member=>({id,parentId,title,runs:[{start}],usage:[]})

test('same-name siblings and aliases never merge, and aliases can be suppressed without changing identity',()=>{
  const data=[member('root','主代理'),member('a','复核'),member('b','复核'),member('c','复核')]
  const labels=memberNames(data,'root',new Map([['a','个人短名'],['b','个人短名']]),100)
  assert.deepEqual([...labels.names.values()],['主代理','个人短名','个人短名 2','复核'])
  assert.ok(labels.reasons.get('a')?.includes('本机'))
  const hidden=memberNames(data,'root',new Map(),100)
  assert.deepEqual([...hidden.names.values()],['主代理','复核','复核 2','复核 3'])
  assert.equal(hidden.reasons.get('a'),undefined)
})

test('title and leadership evidence follow playback, without future children or future duties',()=>{
  const group=member('a','核对报告',1,'r')
  group.titles=[
    {time:0,title:'成员 1',source:'structure'},
    {time:11,title:'第 1 组负责人',source:'structure'},
    {time:19,title:'核对报告',source:'work'},
  ]
  const data=[member('r','主代理'),group,member('b','核查数据',11,'a')]
  const at=(t:number)=>memberNames(data,'r',new Map(),t)
  assert.equal(at(10).names.get('a'),'成员 1')
  assert.equal(at(10).names.has('b'),false)
  assert.doesNotMatch(at(10).reasons.get('a')!,/带领/)
  assert.equal(at(11).names.get('a'),'第 1 组负责人')
  assert.match(at(11).reasons.get('a')!,/暂按.*带领 1 人/)
  assert.equal(at(19).names.get('a'),'核对报告')
  assert.match(at(19).reasons.get('a')!,/工作说明/)
})

test('private Claude mode falls back to structure without changing the original descriptions',()=>{
  const data=[member('r','主代理'),member('a','临时专案',1,'r'),member('b','专案名称',3,'a')]
  const copy=privateClaudeNames(data,'r')
  assert.deepEqual([...memberNames(copy,'r',new Map(),4).names.values()],['主代理','第 1 组负责人','成员 1.1'])
  assert.equal(data[1].title,'临时专案')
  assert.equal(data[2].title,'专案名称')
})
