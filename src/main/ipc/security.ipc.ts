import { clipboard } from 'electron'
import type { AppContext } from './context'
import { assertString, handle } from './helpers'

export function registerSecurityIpc({ securitySession }: AppContext): void {
  handle('security:status', () => securitySession.status())

  handle('security:setup', (_event, password: string) =>
    securitySession.setup(assertString(password, '主密码'))
  )

  handle('security:unlock', (_event, password: string) =>
    securitySession.unlock(assertString(password, '主密码'))
  )

  handle('security:lock', () => securitySession.lock())

  handle('security:changePassword', (_event, currentPassword: string, nextPassword: string) =>
    securitySession.changePassword(
      assertString(currentPassword, '当前密码'),
      assertString(nextPassword, '新密码')
    )
  )

  handle('security:touchActivity', () => securitySession.touchActivity())

  handle('security:copySecret', async (_event, text: string) => {
    let written: Promise<void> | undefined
    const result = securitySession.copyWithExpiry(
      assertString(text, '复制内容'),
      (value) => (written = clipboard.writeText(value)),
      () => clipboard.readText()
    )
    await written
    return result
  })
}
