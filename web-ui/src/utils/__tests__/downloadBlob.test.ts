import { afterEach, describe, expect, it, vi } from 'vitest'
import { BLOB_URL_REVOKE_DELAY_MS, downloadBlob } from '../downloadBlob'

describe('downloadBlob', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('临时链接挂载后点击、立即移除，并在 1 秒后才释放 object URL', () => {
    vi.useFakeTimers()
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:scan-file')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    let attachedAtClick = false
    let downloadAtClick = ''
    let hrefAtClick = ''
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      attachedAtClick = document.body.contains(this)
      downloadAtClick = this.download
      hrefAtClick = this.href
    })
    const blob = new Blob(['scan-data'], { type: 'text/plain' })

    downloadBlob(blob, '扫描-结果.txt')

    expect(createObjectURL).toHaveBeenCalledWith(blob)
    expect(clickSpy).toHaveBeenCalledTimes(1)
    expect(attachedAtClick).toBe(true)
    expect(downloadAtClick).toBe('扫描-结果.txt')
    expect(hrefAtClick).toBe('blob:scan-file')
    expect(document.querySelectorAll('a[download]')).toHaveLength(0)
    expect(revokeObjectURL).not.toHaveBeenCalled()
    vi.advanceTimersByTime(BLOB_URL_REVOKE_DELAY_MS - 1)
    expect(revokeObjectURL).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:scan-file')
  })

  it('click 抛错时仍移除临时节点并安排 URL 释放，再向上抛出错误', () => {
    vi.useFakeTimers()
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:broken-click')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {
      throw new Error('download blocked')
    })

    expect(() => downloadBlob(new Blob(['x']), 'x.bin')).toThrow('download blocked')
    expect(document.querySelectorAll('a[download]')).toHaveLength(0)
    vi.advanceTimersByTime(BLOB_URL_REVOKE_DELAY_MS)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:broken-click')
  })
})
