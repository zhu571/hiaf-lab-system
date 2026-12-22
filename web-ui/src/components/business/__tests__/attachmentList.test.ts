import { describe, it, expect, vi, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import AttachmentList from '@/components/business/AttachmentList.vue'
import { createTestI18n } from '@/test-utils/setup'

// AttachmentList 组件测试（log-view-optimization 批）：按实体查询已上传附件 + 名称/大小/下载渲染 + 空态。

vi.mock('@/api/attachments', () => ({
  listAttachments: vi.fn(),
  getAttachmentContent: vi.fn()
}))
vi.mock('@/utils/downloadBlob', () => ({
  downloadBlob: vi.fn()
}))

import { listAttachments, getAttachmentContent } from '@/api/attachments'
import { downloadBlob } from '@/utils/downloadBlob'

describe('AttachmentList', () => {
  it('按 entity_type/entity_id 查询并渲染附件行', async () => {
    vi.mocked(listAttachments).mockResolvedValueOnce({
      items: [
        {
          id: 'att_01',
          original_name: '真空照片.png',
          sha256: 'x',
          description: '',
          mime_type: 'image/png',
          file_size: 2048,
          created_at: '2026-08-14T09:00:00+08:00',
          updated_at: '2026-08-14T09:00:00+08:00'
        }
      ],
      total: 1,
      page: 1
    })
    const wrapper = mount(AttachmentList, {
      props: { entityType: 'daily_report', entityId: 'report_01' },
      global: { plugins: [createTestI18n()], stubs: { teleport: true } }
    })
    await flushPromises()
    expect(listAttachments).toHaveBeenCalledWith({ entity_type: 'daily_report', entity_id: 'report_01', per_page: 100 })
    expect(wrapper.text()).toContain('真空照片.png')
    expect(wrapper.text()).toContain('2.0KB')
    expect(wrapper.text()).toContain('下载')
  })

  it('无附件时空态', async () => {
    vi.mocked(listAttachments).mockResolvedValueOnce({ items: [], total: 0, page: 1 })
    const wrapper = mount(AttachmentList, {
      props: { entityType: 'log', entityId: 'log_01' },
      global: { plugins: [createTestI18n()], stubs: { teleport: true } }
    })
    await flushPromises()
    expect(wrapper.text()).toContain('暂无附件')
  })

  it('点击下载先取附件内容，再统一交给 downloadBlob（保留原名）', async () => {
    vi.mocked(listAttachments).mockResolvedValueOnce({
      items: [
        {
          id: 'att_01',
          original_name: '真空数据.txt',
          sha256: 'x',
          description: '',
          mime_type: 'text/plain',
          file_size: 2048,
          created_at: '2026-08-14T09:00:00+08:00',
          updated_at: '2026-08-14T09:00:00+08:00'
        }
      ],
      total: 1,
      page: 1
    })
    const blob = new Blob(['attachment-bytes'], { type: 'text/plain' })
    vi.mocked(getAttachmentContent).mockReset().mockResolvedValueOnce(blob)
    vi.mocked(downloadBlob).mockClear()
    const wrapper = mount(AttachmentList, {
      props: { entityType: 'daily_report', entityId: 'report_01' },
      global: { plugins: [createTestI18n()], stubs: { teleport: true } }
    })
    await flushPromises()
    const downloadButton = wrapper.findAll('button').find((b) => b.text().trim() === '下载')!
    await downloadButton.trigger('click')
    await flushPromises()
    expect(getAttachmentContent).toHaveBeenCalledWith('att_01')
    expect(downloadBlob).toHaveBeenCalledWith(blob, '真空数据.txt')
  })

  it('缩略图请求在途时卸载组件，不再创建 object URL（避免卸载后泄漏）', async () => {
    vi.mocked(listAttachments).mockResolvedValueOnce({
      items: [
        {
          id: 'att_img',
          original_name: '真空照片.png',
          sha256: 'x',
          description: '',
          mime_type: 'image/png',
          file_size: 2048,
          created_at: '2026-08-14T09:00:00+08:00',
          updated_at: '2026-08-14T09:00:00+08:00'
        }
      ],
      total: 1,
      page: 1
    })
    let resolveBlob!: (blob: Blob) => void
    const pendingBlob = new Promise<Blob>((resolve) => {
      resolveBlob = resolve
    })
    vi.mocked(getAttachmentContent).mockReset().mockReturnValueOnce(pendingBlob)
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:late-thumb')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const wrapper = mount(AttachmentList, {
      props: { entityType: 'daily_report', entityId: 'report_01' },
      global: { plugins: [createTestI18n()], stubs: { teleport: true } }
    })
    await flushPromises()
    expect(getAttachmentContent).toHaveBeenCalledWith('att_img')
    wrapper.unmount()
    resolveBlob(new Blob(['image-bytes'], { type: 'image/png' }))
    await flushPromises()
    expect(createObjectURL).not.toHaveBeenCalled()
    expect(revokeObjectURL).not.toHaveBeenCalled()
  })

  it('列表刷新后旧缩略图请求迟到，不创建 URL 也不覆盖新列表缩略图', async () => {
    vi.mocked(listAttachments)
      .mockResolvedValueOnce({
        items: [
          {
            id: 'att_old',
            original_name: '旧图.png',
            sha256: 'x',
            description: '',
            mime_type: 'image/png',
            file_size: 1024,
            created_at: '2026-08-14T09:00:00+08:00',
            updated_at: '2026-08-14T09:00:00+08:00'
          }
        ],
        total: 1,
        page: 1
      })
      .mockResolvedValueOnce({
        items: [
          {
            id: 'att_new',
            original_name: '新图.png',
            sha256: 'y',
            description: '',
            mime_type: 'image/png',
            file_size: 2048,
            created_at: '2026-08-15T09:00:00+08:00',
            updated_at: '2026-08-15T09:00:00+08:00'
          }
        ],
        total: 1,
        page: 1
      })
    let resolveOld!: (blob: Blob) => void
    const oldBlob = new Promise<Blob>((resolve) => {
      resolveOld = resolve
    })
    const newBlob = new Blob(['new-image'], { type: 'image/png' })
    vi.mocked(getAttachmentContent)
      .mockReset()
      .mockReturnValueOnce(oldBlob)
      .mockResolvedValueOnce(newBlob)
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:new-thumb')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const wrapper = mount(AttachmentList, {
      props: { entityType: 'daily_report', entityId: 'report_01' },
      global: { plugins: [createTestI18n()], stubs: { teleport: true } }
    })
    await flushPromises()
    expect(getAttachmentContent).toHaveBeenCalledWith('att_old')
    await wrapper.setProps({ entityId: 'report_02' })
    await flushPromises()
    expect(getAttachmentContent).toHaveBeenCalledWith('att_new')
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(createObjectURL).toHaveBeenCalledWith(newBlob)

    resolveOld(new Blob(['old-image'], { type: 'image/png' }))
    await flushPromises()
    expect(createObjectURL).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.att-thumb img').attributes('src')).toBe('blob:new-thumb')

    wrapper.unmount()
    expect(revokeObjectURL).toHaveBeenCalledTimes(1)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:new-thumb')
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})
