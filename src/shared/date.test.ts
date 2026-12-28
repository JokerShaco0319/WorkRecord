import { describe, expect, it } from 'vitest'
import { buildMonthGrid, monthEndKey, monthStartKey } from './date'

describe('shared/date 月历辅助函数', () => {
  it('正确计算平年与闰年的月末日期', () => {
    expect(monthStartKey('2026-02')).toBe('2026-02-01')
    expect(monthEndKey('2026-02')).toBe('2026-02-28')
    expect(monthEndKey('2024-02')).toBe('2024-02-29')
    expect(monthEndKey('2026-12')).toBe('2026-12-31')
  })

  it('按周一到周日生成覆盖整月的周网格', () => {
    const weeks = buildMonthGrid('2026-12')
    expect(weeks.length).toBeGreaterThanOrEqual(4)
    expect(weeks.every((row) => row.length === 7)).toBe(true)
    expect(weeks[0][0].date).toBe('2026-11-30')
    expect(weeks[0][0].inMonth).toBe(false)
    expect(weeks[0][1].date).toBe('2026-12-01')
    expect(weeks[0][1].inMonth).toBe(true)
    expect(weeks[0][0].weekStart).toBe('2026-11-30')
  })
})
