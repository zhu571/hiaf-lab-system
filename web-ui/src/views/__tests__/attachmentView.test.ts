import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { ElMessageBox } from 'element-plus'
import { createPinia, setActivePinia } from 'pinia'
import AttachmentView from '@/views/AttachmentView.vue'
import FormDialog from '@/components/base/FormDialog.vue'
import { createTestI18n } from '@/test-utils/setup'
import { useAuthStore } from '@/stores/auth'
import type { Attachment } from '@/api/attachments'

// AttachmentView 页面测试（测试方案 §3.2 🟡）：附件列表 + 权限显隐（viewer 无上传/绑定/删除）+ 空态。

vi.mock('@/api/attachments', () => ({
  ATTACHMENT_ENTITY_TYPES: [],
  listAttachments: vi.fn(),
  getAttachmentContent: vi.fn(),
  addAttachmentLink: vi.fn(),
  deleteAttachment: vi.fn(),
  uploadAttachment: vi.fn()
}))

import { addAttachmentLink, deleteAttachment, listAttachments, getAttachmentContent } from '@/api/attachments'

function makeAttachment(overrides: Partial<Attachment> = {}): Attachment {
  return {
    id: 'att_01',
    original_name: '数据表.xlsx',
    sha256: 'e2e-attachment-sha256',
    description: '',
    mime_type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    file_size: 2048,
    uploaded_by: 'user_01',
    created_at: '2026-01-05T10:00:00+08:00',
    updated_at: '2026-01-05T10:00:00+08:00',
    ...overrides
  }
}

async function mountView(role = 'member') {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore(pinia).user = {
    id: 'user_01',
    username: 'testuser',
    display_name: 'Test User',
    role,
    must_change_password: false,
    created_at: '2026-01-01T00:00:00+08:00',
    disabled: false,
    language: 'zh'
  }
  const wrapper = mount(AttachmentView, {
    global: {
      plugins: [createTestI18n(), pinia],
      stubs: {
        teleport: true,
        ElUpload: true,
        ElSelect: {
          name: 'ElSelect',
          props: ['modelValue'],
          emits: ['update:modelValue', 'change'],
          template: '<div class="el-select-stub"><slot /></div>'
        },
        ElOption: true
      }
    }
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  vi.mocked(listAttachments).mockReset().mockResolvedValue({ items: [], total: 0, page: 1 })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('AttachmentView 附件列表', () => {
  it('member：附件卡片渲染（名称/大小/下载）与绑定/删除入口；空态 el-empty', async () => {
    vi.mocked(listAttachments).mockResolvedValue({ items: [makeAttachment()], total: 1, page: 1 })
    const wrapper = await mountView('member')
    expect(wrapper.find('.att-card').exists()).toBe(true)
    expect(wrapper.text()).toContain('数据表.xlsx')
    expect(wrapper.text()).toContain('下载')
    const actionButtons = wrapper.findAll('button').map((b) => b.text().trim())
    expect(actionButtons).toEqual(expect.arrayContaining(['绑定', '删除']))
    vi.mocked(listAttachments).mockResolvedValue({ items: [], total: 0, page: 1 })
    const emptyWrapper = await mountView('member')
    expect(emptyWrapper.find('.el-empty__description').text()).toBe('暂无附件')
  })

  it('viewer：无上传区，卡片仅下载入口；加载失败 StateBlock 错误 + 重试', async () => {
    vi.mocked(listAttachments)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ items: [makeAttachment()], total: 1, page: 1 })
    const wrapper = await mountView('viewer')
    await flushPromises()
    expect(wrapper.find('.state-block-error').exists()).toBe(true)
    expect(wrapper.text()).toContain('附件加载失败')
    await wrapper.find('.state-block-retry').trigger('click')
    await flushPromises()
    expect(listAttachments).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.upload-panel').exists()).toBe(false)
    expect(wrapper.text()).toContain('下载')
    // viewer 无绑定/删除按钮（筛选提示文案含「绑定」字样，按按钮集断言）
    const actionButtons = wrapper.findAll('button').map((b) => b.text().trim())
    expect(actionButtons).not.toContain('绑定')
    expect(actionButtons).not.toContain('删除')
  })

  it('图片缩略图请求在途时卸载页面，不再创建 object URL', async () => {
    vi.mocked(listAttachments).mockResolvedValue({
      items: [makeAttachment({ mime_type: 'image/png', original_name: '装置图.png' })],
      total: 1,
      page: 1
    })
    let resolveBlob!: (blob: Blob) => void
    const pendingBlob = new Promise<Blob>((resolve) => {
      resolveBlob = resolve
    })
    vi.mocked(getAttachmentContent).mockReset().mockReturnValueOnce(pendingBlob)
    const createObjectURL = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:late-view-thumb')
    const revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const wrapper = await mountView('member')
    expect(getAttachmentContent).toHaveBeenCalledWith('att_01')
    wrapper.unmount()
    resolveBlob(new Blob(['image-bytes'], { type: 'image/png' }))
    await flushPromises()
    expect(createObjectURL).not.toHaveBeenCalled()
    expect(revokeObjectURL).not.toHaveBeenCalled()
  })

  it('绑定附件请求在途时重复提交只绑定一次', async () => {
    vi.mocked(listAttachments)
      .mockReset()
      .mockResolvedValueOnce({ items: [makeAttachment()], total: 1, page: 1 })
      .mockResolvedValueOnce({ items: [makeAttachment()], total: 1, page: 1 })
    let resolveBind!: (value: unknown) => void
    const pendingBind = new Promise<unknown>((resolve) => {
      resolveBind = resolve
    })
    vi.mocked(addAttachmentLink).mockReset().mockReturnValueOnce(pendingBind as never)
    const wrapper = await mountView('member')
    await wrapper.findAll('button').find((b) => b.text().trim() === '绑定')!.trigger('click')
    await flushPromises()
    const dialog = wrapper.findComponent(FormDialog)
    dialog.findComponent({ name: 'ElSelect' }).vm.$emit('update:modelValue', 'project')
    await dialog.find('input').setValue('uuid_01')
    dialog.vm.$emit('submit')
    await Promise.resolve()
    dialog.vm.$emit('submit')
    await flushPromises()
    expect(addAttachmentLink).toHaveBeenCalledTimes(1)
    expect(addAttachmentLink).toHaveBeenCalledWith('att_01', {
      entity_type: 'project',
      entity_id: 'uuid_01',
      description: undefined
    })
    resolveBind({ data: {}, requestId: 'req_bind' })
    await flushPromises()
    expect(listAttachments).toHaveBeenCalledTimes(2)
  })

  it('删除附件确认/请求在途时忽略重复点击，只删除一次', async () => {
    vi.mocked(listAttachments)
      .mockReset()
      .mockResolvedValueOnce({ items: [makeAttachment()], total: 1, page: 1 })
      .mockResolvedValueOnce({ items: [], total: 0, page: 1 })
    let resolveConfirm!: (value: string) => void
    const pendingConfirm = new Promise<string>((resolve) => {
      resolveConfirm = resolve
    })
    vi.mocked(ElMessageBox.confirm).mockReset().mockReturnValueOnce(pendingConfirm as never)
    vi.mocked(deleteAttachment).mockReset().mockResolvedValueOnce(undefined as never)
    const wrapper = await mountView('member')
    const deleteButton = () => wrapper.findAll('button').find((b) => b.text().trim() === '删除')!
    await deleteButton().trigger('click')
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    await nextTick()
    expect(deleteButton().attributes('disabled')).toBeDefined()
    await deleteButton().trigger('click')
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    expect(deleteAttachment).not.toHaveBeenCalled()
    resolveConfirm('confirm')
    await flushPromises()
    expect(deleteAttachment).toHaveBeenCalledTimes(1)
    expect(deleteAttachment).toHaveBeenCalledWith('att_01')
    expect(wrapper.text()).not.toContain('数据表.xlsx')
  })
})
