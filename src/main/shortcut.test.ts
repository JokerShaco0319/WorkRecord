import { describe, expect, it, vi } from 'vitest'
import { toAccelerator } from './shortcut'

vi.mock('electron', () => ({ app: {}, globalShortcut: {} }))

describe('toAccelerator', () => {
  it.each([
    ['Ctrl+Shift+Space', 'CommandOrControl+Shift+Space'],
    ['ctrl + alt + r', 'CommandOrControl+Alt+R'],
    ['Win+J', 'Super+J'],
    ['Ctrl++', 'CommandOrControl+Plus'],
    ['Alt+ArrowUp', 'Alt+Up'],
    ['F9', 'F9']
  ])('%s → %s', (input, expected) => {
    expect(toAccelerator(input)).toBe(expected)
  })

  it.each(['', 'Ctrl', 'R', 'Shift+R', 'Ctrl+A+B', 'Ctrl+'])('拒绝 "%s"', (input) => {
    expect(() => toAccelerator(input)).toThrow('格式无效')
  })
})
