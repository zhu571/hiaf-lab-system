import { describe, it, expect, vi } from 'vitest'
import {
  CHUNK_RELOAD_GUARD_MS,
  isChunkLoadError,
  recoverFromChunkLoadError
} from '../chunkError'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    }
  }
}

describe('route lazy chunk load recovery', () => {
  it('识别浏览器动态 import / CSS 预加载失败，忽略普通业务错误', () => {
    expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: http://x/assets/a.js'))).toBe(true)
    expect(isChunkLoadError(new Error('Importing a module script failed.'))).toBe(true)
    expect(isChunkLoadError(new Error('Loading chunk 42 failed.'))).toBe(true)
    expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/a.css'))).toBe(true)
    expect(isChunkLoadError(new Error('Request failed with status 500'))).toBe(false)
    expect(isChunkLoadError(null)).toBe(false)
  })

  it('首次 chunk 失败导航到目标完整路径，同目标 10 秒内重复失败不再次刷新', () => {
    const storage = memoryStorage()
    const navigate = vi.fn()
    expect(
      recoverFromChunkLoadError(new TypeError('Failed to fetch dynamically imported module'), '/todos?q=1', {
        now: 1000,
        storage,
        navigate
      })
    ).toBe('navigated')
    expect(navigate).toHaveBeenCalledWith('/todos?q=1')
    expect(
      recoverFromChunkLoadError(new Error('Importing a module script failed.'), '/todos?q=1', {
        now: 1000 + CHUNK_RELOAD_GUARD_MS - 1,
        storage,
        navigate
      })
    ).toBe('suppressed')
    expect(navigate).toHaveBeenCalledTimes(1)
  })

  it('超过守卫窗口或目标不同可再次导航；普通错误不触发导航', () => {
    const storage = memoryStorage()
    const navigate = vi.fn()
    recoverFromChunkLoadError(new Error('Loading chunk 7 failed.'), '/assistant', { now: 5000, storage, navigate })
    expect(
      recoverFromChunkLoadError(new Error('Loading chunk 7 failed.'), '/todos', { now: 5001, storage, navigate })
    ).toBe('navigated')
    expect(
      recoverFromChunkLoadError(new Error('Loading chunk 7 failed.'), '/assistant', {
        now: 5000 + CHUNK_RELOAD_GUARD_MS,
        storage,
        navigate
      })
    ).toBe('navigated')
    expect(
      recoverFromChunkLoadError(new Error('socket closed'), '/settings', { now: 99999, storage, navigate })
    ).toBe('ignored')
    expect(navigate).toHaveBeenCalledTimes(3)
  })

  it('空目标回退到根路径，storage 抛错时仍尝试导航一次', () => {
    const navigate = vi.fn()
    const brokenStorage = {
      getItem: () => {
        throw new Error('storage unavailable')
      },
      setItem: () => {
        throw new Error('storage unavailable')
      }
    }
    expect(
      recoverFromChunkLoadError(new Error('Loading chunk 9 failed.'), '', {
        now: 100,
        storage: brokenStorage,
        navigate
      })
    ).toBe('navigated')
    expect(navigate).toHaveBeenCalledWith('/')
  })

  it('storage 为 null 时跳过防抖记录仍导航一次', () => {
    const navigate = vi.fn()
    expect(
      recoverFromChunkLoadError(new Error('Failed to fetch dynamically imported module'), '/todos', {
        now: 123,
        storage: null,
        navigate
      })
    ).toBe('navigated')
    expect(navigate).toHaveBeenCalledWith('/todos')
  })

  it('默认 sessionStorage getter 抛 SecurityError 时仍尝试导航一次', () => {
    const getter = vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new Error('SecurityError: storage is blocked')
    })
    try {
      const navigate = vi.fn()
      expect(
        recoverFromChunkLoadError(new Error('Failed to fetch dynamically imported module'), '/todos', {
          now: 456,
          navigate
        })
      ).toBe('navigated')
      expect(navigate).toHaveBeenCalledWith('/todos')
    } finally {
      getter.mockRestore()
    }
  })
})
