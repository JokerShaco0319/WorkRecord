import { describe, expect, it } from 'vitest'
import {
  applySuggestion,
  detectSuggestion,
  isSlashTrigger,
  parseProjectMentions,
  suggestionCandidates
} from './mentions'

function detectAtEnd(value: string) {
  return detectSuggestion(value, value.length)
}

describe('detectSuggestion', () => {
  it('识别 [[、@ 与 #', () => {
    expect(detectAtEnd('联调 [[al')).toMatchObject({ kind: 'project', trigger: '[[', query: 'al' })
    expect(detectAtEnd('联调 @al')).toMatchObject({ kind: 'project', trigger: '@', query: 'al' })
    expect(detectAtEnd('完成\n#测')).toMatchObject({ kind: 'tag', query: '测', start: 3 })
  })

  it('不识别邮箱、C# 以及已被标点结束的标记', () => {
    expect(detectAtEnd('a@b')).toBeNull()
    expect(detectAtEnd('C#')).toBeNull()
    expect(detectAtEnd('@alpha，完成联调')).toBeNull()
    expect(detectAtEnd('#测试。')).toBeNull()
    expect(detectAtEnd('[[alpha]] ')).toBeNull()
  })
})

describe('suggestionCandidates', () => {
  it('精确匹配优先，不重复提供新建', () => {
    expect(suggestionCandidates('alpha', ['alpha-2', 'Alpha'])).toEqual([
      { name: 'Alpha', create: false },
      { name: 'alpha-2', create: false }
    ])
  })

  it('无精确匹配时追加新建项，空查询不追加', () => {
    expect(suggestionCandidates('al', ['alpha'])).toEqual([
      { name: 'alpha', create: false },
      { name: 'al', create: true }
    ])
    expect(suggestionCandidates('', ['alpha'])).toEqual([{ name: 'alpha', create: false }])
  })

  it('隐藏名称仅在精确匹配时列出', () => {
    expect(suggestionCandidates('ol', [], ['old'])).toEqual([{ name: 'ol', create: true }])
    expect(suggestionCandidates('OLD', [], ['old'])).toEqual([{ name: 'old', create: false }])
  })
})

describe('applySuggestion', () => {
  function apply(value: string, name: string, caret = value.length) {
    return applySuggestion(value, detectSuggestion(value, caret)!, name)
  }

  it('按触发方式插入并补一个空格', () => {
    expect(apply('@al', 'alpha')).toEqual({ value: '@alpha ', caret: 7 })
    expect(apply('[[al', 'alpha')).toEqual({ value: '[[alpha]] ', caret: 10 })
    expect(apply('#联', '联调')).toEqual({ value: '#联调 ', caret: 4 })
  })

  it('@ 无法表达的项目名改用 [[ ]]', () => {
    expect(apply('@my', 'my app').value).toBe('[[my app]] ')
  })

  it('复用已有的 ]] 与空格', () => {
    expect(apply('[[al]] 联调', 'alpha', 4)).toEqual({ value: '[[alpha]] 联调', caret: 10 })
  })

  it('换行前补全时插入空格，光标停在当前行', () => {
    expect(apply('@al\n第二行', 'alpha', 3)).toEqual({ value: '@alpha \n第二行', caret: 7 })
    expect(apply('#联\n第二行', '联调', 2)).toEqual({ value: '#联调 \n第二行', caret: 4 })
  })
})

describe('parseProjectMentions', () => {
  it('去掉项目标记，保留标签与换行', () => {
    expect(parseProjectMentions('@alpha 完成联调 #测试\n第二行')).toEqual({
      names: ['alpha'],
      content: '完成联调 #测试\n第二行'
    })
    expect(parseProjectMentions('完成 [[my app]] 联调')).toEqual({
      names: ['my app'],
      content: '完成 联调'
    })
  })

  it('同一项目多次提及只算一个，不同项目全部返回', () => {
    expect(parseProjectMentions('@alpha @Alpha [[ALPHA]] 对接').names).toEqual(['alpha'])
    expect(parseProjectMentions('@alpha 与 [[beta]] 对接').names).toEqual(['alpha', 'beta'])
  })

  it('邮箱地址与空标记不算项目', () => {
    expect(parseProjectMentions('发给 a@b.com [[ ]]')).toEqual({
      names: [],
      content: '发给 a@b.com [[ ]]'
    })
  })
})

describe('isSlashTrigger', () => {
  it('行首、空白与标点之后触发', () => {
    for (const value of ['/', '联调 /', '第一行\n/', '完成，/']) {
      expect(isSlashTrigger(value, value.length - 1)).toBe(true)
    }
  })

  it('词语与网址中间不触发', () => {
    for (const value of ['前端/', 'a/', '1/', 'http:/', '..//', '</']) {
      expect(isSlashTrigger(value, value.length - 1)).toBe(false)
    }
  })
})
