import type { AppContext } from './context'
import { assertString, handle } from './helpers'

export function registerSearchIpc({ searchRepo, assetsRepo, securitySession }: AppContext): void {
  handle('search:query', (_event, keyword: string) => {
    // 资产字段是加密的，只有解锁时才参与搜索
    const assets = securitySession.status().unlocked ? assetsRepo.listAllUnlocked() : []
    return searchRepo.query(assertString(keyword, '关键词'), assets)
  })
}
