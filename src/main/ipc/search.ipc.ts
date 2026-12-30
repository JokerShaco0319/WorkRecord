import { parseSearch } from '@shared/searchSyntax'
import type { SearchLimits } from '@shared/api'
import type { AppContext } from './context'
import { assertString, handle } from './helpers'

export function registerSearchIpc({ searchRepo, assetsRepo, securitySession }: AppContext): void {
  handle('search:query', (_event, keyword: string, limits?: SearchLimits) => {
    const term = assertString(keyword, '关键词').trim()
    if (!term) return []
    // 资产字段是加密的，只有解锁时才参与搜索
    const { scope } = parseSearch(term)
    const assets = (scope === 'all' || scope === 'asset') && securitySession.status().unlocked ? assetsRepo.listAllUnlocked() : []
    const hits = searchRepo.query(term, assets, limits)
    // 解密及长查询期间会话也可能到期。
    return securitySession.status().unlocked ? hits : hits.filter(hit => hit.kind !== 'asset')
  })
}
