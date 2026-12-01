import { describe, expect, it } from 'vitest'
import {
  categoriesForPreset,
  DEFAULT_CATEGORIES,
  PROJECT_PRESETS,
  parseProject,
  projectTemplate,
  setStatusInRaw
} from './project'

describe('项目分类预设', () => {
  it('默认模板使用程序员分类', () => {
    expect(parseProject(projectTemplate('项目A', '2026-12-02')).meta.categories).toEqual(
      DEFAULT_CATEGORIES
    )
  })

  it('自定义分类写入模板并可解析', () => {
    const raw = projectTemplate('项目A', '2026-12-02', ['计划', '会议纪要', '交付物'])
    expect(parseProject(raw).meta.categories).toEqual(['计划', '会议纪要', '交付物'])
  })

  it('空分类保持为空，不回落默认分类', () => {
    expect(parseProject(projectTemplate('项目A', '2026-12-02', [])).meta.categories).toEqual([])
  })

  it('预设分类按角色返回，未知预设返回 null', () => {
    expect(PROJECT_PRESETS.map((preset) => preset.key)).toEqual([
      'developer',
      'manager',
      'product'
    ])
    expect(categoriesForPreset('manager')).toContain('会议纪要')
    expect(categoriesForPreset('product')).toContain('原型')
    expect(categoriesForPreset('custom')).toEqual([])
    expect(categoriesForPreset('unknown' as 'developer')).toBeNull()
  })
})

describe('项目状态', () => {
  it('新建模板默认为进行中', () => {
    expect(parseProject(projectTemplate('项目A', '2026-11-16')).meta.status).toBe('active')
  })

  it('读取状态，非法值回落为进行中', () => {
    const raw = [
      '---',
      'created: 2026-11-01',
      'status: archived',
      'categories:',
      '  - 需求',
      '---',
      '',
      '# 项目A'
    ].join('\n')

    expect(parseProject(raw).meta.status).toBe('archived')
    expect(parseProject(raw.replace('archived', 'weird')).meta.status).toBe('active')
  })

  it('修改状态时保留其它字段', () => {
    const next = setStatusInRaw(projectTemplate('项目A', '2026-11-16'), 'paused')

    expect(next).toContain('status: paused')
    expect(next).toContain('created: 2026-11-16')
    expect(next).toContain('  - 需求')
  })

  it('缺少 status 时补上', () => {
    const raw = ['---', 'created: 2026-11-01', '---', '', '# 项目A'].join('\n')
    expect(setStatusInRaw(raw, 'archived')).toContain('status: archived')
  })
})
