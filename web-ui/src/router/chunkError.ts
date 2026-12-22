// 懒加载路由 chunk 获取失败（典型场景：部署替换 static 后，旧标签页仍按旧哈希请求已不存在的 chunk）时，
// 通过整页导航到目标地址拉取最新 index.html + 当前 chunk。同一目标 10 秒内只自动恢复一次，避免断网/
// 产物损坏时无限刷新。纯函数便于单测。

export const CHUNK_RELOAD_GUARD_MS = 10_000

const CHUNK_ERROR_PATTERN =
  /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Loading chunk [\w-]+ failed|Unable to preload CSS/i

type ReloadStorage = Pick<Storage, 'getItem' | 'setItem'>

export function isChunkLoadError(error: unknown): boolean {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error ?? '')
  return CHUNK_ERROR_PATTERN.test(text)
}

export function recoverFromChunkLoadError(
  error: unknown,
  target: string,
  options: {
    now?: number
    storage?: ReloadStorage | null
    navigate?: (target: string) => void
  } = {}
): 'navigated' | 'suppressed' | 'ignored' {
  if (!isChunkLoadError(error)) return 'ignored'
  const now = options.now ?? Date.now()
  // 某些隐私模式/受限 iframe 下访问 window.sessionStorage getter 本身就会抛 SecurityError，必须包在 try 内。
  const storage =
    options.storage !== undefined
      ? options.storage
      : (() => {
          try {
            return window.sessionStorage
          } catch {
            return null
          }
        })()
  const navigate = options.navigate ?? ((path: string) => window.location.assign(path))
  const safeTarget = target || '/'
  const key = `lab:route-chunk-reload:${safeTarget}`
  if (storage) {
    try {
      const last = Number(storage.getItem(key) || 0)
      if (Number.isFinite(last) && last > 0 && now - last < CHUNK_RELOAD_GUARD_MS) {
        return 'suppressed'
      }
      storage.setItem(key, String(now))
    } catch {
      // sessionStorage 不可用（隐私模式等）时无法记住恢复次数：仍执行一次导航，避免旧 chunk 卡死页面。
    }
  }
  navigate(safeTarget)
  return 'navigated'
}
