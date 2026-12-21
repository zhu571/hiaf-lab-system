import { describe, it, expect, vi, afterEach } from 'vitest'
import { copyTextToClipboard } from '@/utils/clipboard'

const originalClipboard = navigator.clipboard

afterEach(() => {
  vi.restoreAllMocks()
  Object.defineProperty(navigator, 'clipboard', { value: originalClipboard, configurable: true })
  delete (document as Partial<Document>).execCommand
})

describe('copyTextToClipboard', () => {
  it('Clipboard API 可用时直接写入，不创建临时节点', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    await copyTextToClipboard('hello')
    expect(writeText).toHaveBeenCalledWith('hello')
    expect(document.querySelectorAll('body > textarea')).toHaveLength(0)
  })

  it('Clipboard API writeText 被拒绝时退回 execCommand', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('NotAllowedError'))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const execCommand = vi.fn().mockReturnValue(true)
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true })
    await copyTextToClipboard('fallback-text')
    expect(writeText).toHaveBeenCalledWith('fallback-text')
    expect(execCommand).toHaveBeenCalledWith('copy')
    expect(document.querySelectorAll('body > textarea')).toHaveLength(0)
  })

  it('无 Clipboard API 时用临时 textarea 调用 execCommand 并清理节点', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    let captured = ''
    const execCommand = vi.fn(() => {
      const helper = document.querySelector('body > textarea') as HTMLTextAreaElement | null
      captured = helper?.value ?? ''
      expect(helper?.readOnly).toBe(true)
      return true
    })
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true })
    await copyTextToClipboard('secret-code')
    expect(execCommand).toHaveBeenCalledWith('copy')
    expect(captured).toBe('secret-code')
    expect(document.querySelectorAll('body > textarea')).toHaveLength(0)
  })

  it('execCommand 返回 false 时抛错且仍清理临时节点', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    const execCommand = vi.fn().mockReturnValue(false)
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true })
    await expect(copyTextToClipboard('x')).rejects.toThrow('clipboard unavailable')
    expect(document.querySelectorAll('body > textarea')).toHaveLength(0)
  })
})
