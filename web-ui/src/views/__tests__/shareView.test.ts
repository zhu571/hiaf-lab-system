import { describe, it, expect, vi, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import ShareView from '@/views/ShareView.vue'
import { createTestI18n } from '@/test-utils/setup'
import { ApiError } from '@/api/client'
import { formatDateTime } from '@/utils/datetime'

vi.mock('@/api/assistant', () => ({
  getAssistantShare: vi.fn()
}))

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { token: 'tok_1' } })
}))

import { getAssistantShare } from '@/api/assistant'

function mountView() {
  return mount(ShareView, { global: { plugins: [createTestI18n()] } })
}

describe('ShareView 公开只读分享页', () => {
  it('渲染标题/摘要/消息（只读，无用户与工具信息）', async () => {
    vi.mocked(getAssistantShare).mockResolvedValueOnce({
      title: '分享会话',
      summary: '这是摘要',
      created_at: '2026-12-16T10:00:00+08:00',
      expires_at: '2026-12-23T10:00:00+08:00',
      messages: [
        { role: 'user', content: '问题一', created_at: '2026-12-16T10:00:00+08:00' },
        { role: 'assistant', content: '回答一', created_at: '2026-12-16T10:00:01+08:00' }
      ]
    })
    const wrapper = mountView()
    await flushPromises()
    expect(getAssistantShare).toHaveBeenCalledWith('tok_1')
    expect(wrapper.text()).toContain('分享会话')
    expect(wrapper.text()).toContain('这是摘要')
    expect(wrapper.text()).toContain('问题一')
    expect(wrapper.text()).toContain('回答一')
    expect(wrapper.text()).toContain('只读分享内容')
    expect(wrapper.find('.share-time').text()).toContain(formatDateTime('2026-12-16T10:00:00+08:00'))
  })

  it('404 显示不可用空态', async () => {
    vi.mocked(getAssistantShare).mockRejectedValueOnce(
      new ApiError('not found', 'not_found', { status: 404 })
    )
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.find('.el-empty__description').text()).toContain('分享链接不存在')
  })

  it('网络错误显示错误态并可重试', async () => {
    vi.mocked(getAssistantShare)
      .mockRejectedValueOnce(new ApiError('网络异常', 'network'))
      .mockResolvedValueOnce({
        title: '重试成功',
        summary: '',
        created_at: '2026-12-16T10:00:00+08:00',
        expires_at: '2026-12-23T10:00:00+08:00',
        messages: []
      })
    const wrapper = mountView()
    await flushPromises()
    expect(wrapper.find('.el-alert').exists()).toBe(true)
    await wrapper.find('.state-block-retry').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('重试成功')
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})
