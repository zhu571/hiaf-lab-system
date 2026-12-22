import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../client', () => ({
  api: { get: vi.fn() },
  newIdempotencyKey: vi.fn(() => 'idem-scan-download'),
  request: vi.fn()
}))
vi.mock('@/utils/downloadBlob', () => ({
  downloadBlob: vi.fn()
}))

import { api } from '../client'
import { downloadScanFile } from '../scans'
import { downloadBlob } from '@/utils/downloadBlob'

describe('downloadScanFile', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('以 blob 下载扫描文件并复用统一 downloadBlob（响应文件名/kind 透传）', async () => {
    const blob = new Blob(['scan-export'], { type: 'text/plain' })
    vi.mocked(api.get).mockResolvedValue({ data: blob })
    await downloadScanFile('scan_01', 'txt', 'GC-2026-12-22.txt')
    expect(api.get).toHaveBeenCalledWith('/scans/scan_01/file/txt', {
      params: { download: '1' },
      responseType: 'blob',
      headers: { 'Idempotency-Key': 'idem-scan-download' }
    })
    expect(downloadBlob).toHaveBeenCalledWith(blob, 'GC-2026-12-22.txt')
  })

  it('接口失败时不调用 downloadBlob，异常向上抛出', async () => {
    vi.mocked(api.get).mockRejectedValue(new Error('scan file 404'))
    await expect(downloadScanFile('scan_02', 'png', 'scan.png')).rejects.toThrow('scan file 404')
    expect(downloadBlob).not.toHaveBeenCalled()
  })
})
