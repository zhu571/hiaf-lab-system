import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import AssistantView from '@/views/AssistantView.vue'
import { ElMessage } from 'element-plus'
import { createTestI18n } from '@/test-utils/setup'
import { ApiError } from '@/api/client'
import { useAuthStore } from '@/stores/auth'
import type {
  AssistantMessage,
  AssistantRunResult,
  AssistantSession,
  AssistantShare,
  AssistantStreamHandlers,
  AssistantToolCall
} from '@/api/assistant'

vi.mock('@/api/assistant', () => ({
  listAssistantSessions: vi.fn(),
  createAssistantSession: vi.fn(),
  updateAssistantSession: vi.fn(),
  archiveAssistantSession: vi.fn(),
  listAssistantMessages: vi.fn(),
  getAssistantUsage: vi.fn(),
  getAssistantStats: vi.fn(),
  listAssistantToolCalls: vi.fn(),
  listAdminAssistantToolCalls: vi.fn(),
  approveAssistantToolCall: vi.fn(),
  rejectAssistantToolCall: vi.fn(),
  cancelAssistantRun: vi.fn(),
  createAssistantShare: vi.fn(),
  listAssistantShares: vi.fn(),
  revokeAssistantShare: vi.fn(),
  createAssistantAttachment: vi.fn(),
  listAssistantAttachments: vi.fn(),
  deleteAssistantAttachment: vi.fn(),
  getAdminAssistantSession: vi.fn(),
  startAssistantRunStream: vi.fn(),
  summarizeAssistantSession: vi.fn(),
  exportAssistantSession: vi.fn()
}))

vi.mock('@/api/projects', () => ({
  listProjects: vi.fn().mockResolvedValue([])
}))

import {
  listAssistantSessions,
  listAssistantMessages,
  createAssistantSession,
  updateAssistantSession,
  archiveAssistantSession,
  getAssistantUsage,
  getAssistantStats,
  listAssistantToolCalls,
  approveAssistantToolCall,
  rejectAssistantToolCall,
  listAdminAssistantToolCalls,
  startAssistantRunStream,
  cancelAssistantRun,
  summarizeAssistantSession,
  createAssistantShare,
  listAssistantShares,
  revokeAssistantShare,
  createAssistantAttachment,
  listAssistantAttachments,
  deleteAssistantAttachment,
  getAdminAssistantSession,
  exportAssistantSession
} from '@/api/assistant'
import { listProjects } from '@/api/projects'
import { formatDateTime } from '@/utils/datetime'

function makeSession(overrides: Partial<AssistantSession> = {}): AssistantSession {
  return {
    id: 'sess_01',
    user_id: 'user_01',
    title: '真空异常排查',
    status: 'active',
    summary: '',
    created_at: '2026-12-01T10:00:00+08:00',
    updated_at: '2026-12-01T10:00:00+08:00',
    ...overrides
  }
}

function makeMessage(overrides: Partial<AssistantMessage> = {}): AssistantMessage {
  return {
    id: 'msg_01',
    session_id: 'sess_01',
    role: 'user',
    content: '泵的真空度上不去',
    created_at: '2026-12-01T10:00:00+08:00',
    ...overrides
  }
}

function makeAdminCall(id: string, toolName: string, sessionId = 'sess_01'): AssistantToolCall {
  return {
    id,
    run_id: `run_${id}`,
    session_id: sessionId,
    user_id: 'user_other',
    seq: 1,
    tool_name: toolName,
    params: '{}',
    status: 'pending_approval',
    duration_ms: 1,
    created_at: '2026-12-01T10:00:00+08:00'
  }
}

function makeShare(id: string, sessionId: string): AssistantShare {
  return {
    id,
    session_id: sessionId,
    created_by: 'user_01',
    expires_at: '2099-01-01T00:00:00+08:00',
    created_at: '2026-12-16T10:00:00+08:00'
  }
}

type AdminSessionDetail = Awaited<ReturnType<typeof getAdminAssistantSession>>

const mountedWrappers: VueWrapper<any>[] = []

async function mountView(role = 'member') {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore(pinia).user = {
    id: 'user_01',
    username: 'haofan',
    display_name: '郝帆',
    role,
    must_change_password: false,
    created_at: '2026-01-01T00:00:00+08:00',
    disabled: false,
    language: 'zh'
  }
  const wrapper = mount(AssistantView, {
    global: {
      plugins: [createTestI18n(), pinia],
      stubs: { teleport: true, ElSelect: true, ElOption: true }
    }
  })
  await flushPromises()
  mountedWrappers.push(wrapper)
  return wrapper
}

beforeEach(() => {
  vi.mocked(listAssistantSessions).mockReset()
  vi.mocked(listAssistantMessages).mockReset()
  vi.mocked(getAssistantUsage).mockReset()
  vi.mocked(startAssistantRunStream).mockReset()
  vi.mocked(listAssistantToolCalls).mockReset()
  vi.mocked(listAdminAssistantToolCalls).mockReset()
  vi.mocked(cancelAssistantRun).mockReset()
  vi.mocked(createAssistantShare).mockReset()
  vi.mocked(listAssistantShares).mockReset()
  vi.mocked(revokeAssistantShare).mockReset()
  vi.mocked(createAssistantAttachment).mockReset()
  vi.mocked(listAssistantAttachments).mockReset()
  vi.mocked(deleteAssistantAttachment).mockReset()
  vi.mocked(getAdminAssistantSession).mockReset()
  sessionStorage.clear()
})

afterEach(() => {
  for (const wrapper of mountedWrappers.splice(0)) {
    wrapper.unmount()
  }
  vi.restoreAllMocks()
})

describe('AssistantView', () => {
  it('挂载后加载会话、消息与用量', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [makeMessage()] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 3,
      input_tokens: 10,
      output_tokens: 20,
      tool_calls: 0,
      run_limit: 100
    })
    const wrapper = await mountView()
    expect(listAssistantSessions).toHaveBeenCalled()
    expect(wrapper.text()).toContain('真空异常排查')
    expect(wrapper.text()).toContain('泵的真空度上不去')
    expect(wrapper.text()).toContain('3')
    expect(wrapper.text()).toContain('100')
    expect(wrapper.text()).toContain('Token 入 10 / 出 20')
  })

  it('空会话 messages/tool-calls/attachments 的 items 为 null 时不崩溃并显示空态', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: null as never })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: null as never })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: null as never })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const wrapper = await mountView()
    expect(wrapper.find('textarea').exists()).toBe(true)
    expect(wrapper.text()).toContain('真空异常排查')
    expect(wrapper.find('.el-empty__description').text()).toBeTruthy()
  })

  it('发送消息：SSE result 追加消息并清空输入', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const reply: AssistantRunResult = {
      run: {
        id: 'run_01',
        session_id: 'sess_01',
        user_id: 'user_01',
        status: 'done',
        model: 'py-agent',
        prompt_version: 'v1',
        input_tokens: 0,
        output_tokens: 0,
        started_at: '2026-12-01T10:00:00+08:00'
      },
      messages: [
        makeMessage({ id: 'msg_02', content: '先检查前级泵' }),
        makeMessage({ id: 'msg_03', role: 'assistant', content: '建议检查前级泵与密封' })
      ]
    }
    vi.mocked(startAssistantRunStream).mockImplementation(async (_id, _content, handlers) => {
      handlers.onResult(reply)
    })
    const wrapper = await mountView()
    const textarea = wrapper.find('textarea')
    await textarea.setValue('怎么排查')
    const sendBtn = wrapper.findAll('button').find((b) => b.text().includes('发送'))!
    await sendBtn.trigger('click')
    await flushPromises()
    expect(startAssistantRunStream).toHaveBeenCalledWith('sess_01', '怎么排查', expect.any(Object))
    expect(wrapper.text()).toContain('建议检查前级泵与密封')
    expect((textarea.element as HTMLTextAreaElement).value).toBe('')
  })

  it('run 成功后刷新会话列表：首条消息自动命名立即显示', async () => {
    vi.mocked(listAssistantSessions)
      .mockResolvedValueOnce({ items: [makeSession({ title: '新会话' })] })
      .mockResolvedValue({ items: [makeSession({ title: '怎么排查真空异常' })] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const reply: AssistantRunResult = {
      run: {
        id: 'run_01',
        session_id: 'sess_01',
        user_id: 'user_01',
        status: 'done',
        model: 'py-agent',
        prompt_version: 'v1',
        input_tokens: 0,
        output_tokens: 0,
        started_at: '2026-12-01T10:00:00+08:00'
      },
      messages: [
        makeMessage({ id: 'msg_02', content: '怎么排查真空异常' }),
        makeMessage({ id: 'msg_03', role: 'assistant', content: '建议检查前级泵与密封' })
      ]
    }
    vi.mocked(startAssistantRunStream).mockImplementation(async (_id, _content, handlers) => {
      handlers.onResult(reply)
    })
    const wrapper = await mountView()
    expect(wrapper.text()).toContain('新会话')
    await wrapper.find('textarea').setValue('怎么排查真空异常')
    const sendBtn = wrapper.findAll('button').find((b) => b.text().includes('发送'))!
    await sendBtn.trigger('click')
    await flushPromises()
    expect(listAssistantSessions).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('怎么排查真空异常')
    expect(wrapper.text()).not.toContain('新会话')
  })

  it('admin 展示近 7 天健康度，member 不请求', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(getAssistantStats).mockResolvedValue({
      window_days: 7,
      sessions: 5,
      active_sessions: 2,
      project_sessions: 1,
      runs: 9,
      failed_runs: 1,
      avg_run_duration_ms: 6400,
      pending_tool_calls: 3,
      approved_tool_calls: 2,
      rejected_tool_calls: 1,
      failed_tool_calls: 0,
      expired_tool_calls: 4,
      input_tokens: 1200,
      output_tokens: 3400
    })

    const memberWrapper = await mountView('member')
    expect(getAssistantStats).not.toHaveBeenCalled()
    expect(memberWrapper.text()).not.toContain('健康度')

    const adminWrapper = await mountView('admin')
    expect(getAssistantStats).toHaveBeenCalledWith(7)
    expect(adminWrapper.text()).toContain('近 7 天健康度（管理员）')
    expect(adminWrapper.text()).toContain('待审批 3')
    expect(adminWrapper.text()).toContain('已过期 4')
    expect(adminWrapper.text()).toContain('6400ms')
    expect(adminWrapper.text()).toContain('Token 入/出 1200/3400')
    expect(adminWrapper.find('.assistant-stats-warn').exists()).toBe(true)
  })

  it('member 能看到工具调用状态但没有批准按钮，admin 有批准按钮', async () => {
    const toolCall: AssistantToolCall = {
      id: 'tc_01',
      run_id: 'run_01',
      seq: 1,
      tool_name: 'propose_log_entry',
      params: JSON.stringify({ content: '记录烘烤温度 120 度', project_id: 'p1' }),
      status: 'pending_approval',
      duration_ms: 0,
      created_at: '2026-12-01T10:00:00+08:00'
    }
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [toolCall] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })

    const memberWrapper = await mountView('member')
    expect(listAssistantToolCalls).toHaveBeenCalledWith('sess_01')
    expect(memberWrapper.text()).toContain('工具调用')
    expect(memberWrapper.text()).toContain('记录烘烤温度 120 度')
    expect(memberWrapper.text()).toContain('待审批')
    expect(memberWrapper.text()).not.toContain('批准')

    const adminWrapper = await mountView('admin')
    expect(adminWrapper.text()).toContain('批准')
  })

  it('展示已保存摘要', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({
      items: [makeSession({ summary: '已定位为前级泵密封问题' })]
    })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const wrapper = await mountView()
    expect(wrapper.text()).toContain('已定位为前级泵密封问题')
  })

  it('admin 可打开跨用户工具调用列表，member 没有入口', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(getAssistantStats).mockResolvedValue({
      window_days: 7,
      sessions: 0,
      active_sessions: 0,
      project_sessions: 0,
      runs: 0,
      failed_runs: 0,
      avg_run_duration_ms: 0,
      pending_tool_calls: 0,
      approved_tool_calls: 0,
      rejected_tool_calls: 0,
      failed_tool_calls: 0,
      expired_tool_calls: 0,
      input_tokens: 0,
      output_tokens: 0
    })
    vi.mocked(listAdminAssistantToolCalls).mockResolvedValue({
      items: [
        {
          id: 'tc_x',
          run_id: 'run_1',
          session_id: 'sess_01',
          user_id: 'user_01',
          seq: 1,
          tool_name: 'propose_log_entry',
          params: JSON.stringify({ content: '跨用户提议内容', project_id: 'p1' }),
          result_digest: 'digest123',
          audit_request_id: 'req_abc123',
          status: 'pending_approval',
          duration_ms: 7,
          created_at: '2026-12-01T10:00:00+08:00'
        }
      ]
    })

    const memberWrapper = await mountView('member')
    expect(memberWrapper.text()).not.toContain('跨用户工具调用')

    const adminWrapper = await mountView('admin')
    const btn = adminWrapper.findAll('button').find((b) => b.text().includes('跨用户工具调用'))
    expect(btn).toBeTruthy()
    await btn!.trigger('click')
    await flushPromises()
    expect(listAdminAssistantToolCalls).toHaveBeenCalledWith({ days: 7, status: '', limit: 50, offset: 0 })
    expect(adminWrapper.text()).toContain('跨用户提议内容')
    expect(adminWrapper.text()).toContain('propose_log_entry')
    const expandIcon = adminWrapper.find('.el-table__expand-icon')
    expect(expandIcon.exists()).toBe(true)
    await expandIcon.trigger('click')
    await flushPromises()
    expect(adminWrapper.text()).toContain('digest123')
    expect(adminWrapper.text()).toContain('req_abc123')
    expect(adminWrapper.text()).toContain('"content": "跨用户提议内容"')

    // 展开行内可只读查看他人会话内容（管理员专属接口）
    vi.mocked(getAdminAssistantSession).mockResolvedValue({
      session: makeSession({ id: 'sess_01', title: '他人的会话', user_id: 'user_other' }),
      messages: [
        makeMessage({ id: 'm_other_1', content: '他人的问题' }),
        makeMessage({ id: 'm_other_2', role: 'assistant', content: '他人的回答' })
      ],
      attachments: [
        {
          id: 'att_1',
          session_id: 'sess_01',
          user_id: 'user_other',
          filename: 'notes.txt',
          content_type: 'text/plain',
          size_bytes: 10,
          created_at: '2026-12-01T10:00:00+08:00'
        }
      ]
    })
    const viewBtn = adminWrapper.findAll('button').find((b) => b.text().includes('查看会话内容'))
    expect(viewBtn).toBeTruthy()
    await viewBtn!.trigger('click')
    await flushPromises()
    expect(getAdminAssistantSession).toHaveBeenCalledWith('sess_01')
    expect(adminWrapper.text()).toContain('他人的会话')
    expect(adminWrapper.text()).toContain('他人的回答')
    expect(adminWrapper.text()).toContain('user_other')
    expect(adminWrapper.text()).toContain('notes.txt')
    expect(adminWrapper.text()).toContain('本次访问已写入审计')
  })

  it('停止生成：点击停止调用取消接口，服务端结果回来保留部分回答', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(cancelAssistantRun).mockResolvedValue({ cancelled: true })
    let finish!: () => void
    vi.mocked(startAssistantRunStream).mockImplementation((_id, _content, handlers) => {
      handlers.onRun?.('run_01')
      handlers.onDelta?.('部分回答')
      return new Promise<void>((resolve) => {
        finish = () => {
          handlers.onResult({
            run: {
              id: 'run_01',
              session_id: 'sess_01',
              user_id: 'user_01',
              status: 'cancelled',
              model: 'py-agent',
              prompt_version: 'assistant-chat-v1',
              input_tokens: 0,
              output_tokens: 0,
              started_at: '2026-12-01T10:00:00+08:00'
            },
            messages: [
              makeMessage({ id: 'msg_01' }),
              makeMessage({
                id: 'msg_02',
                role: 'assistant',
                content: '部分回答',
                content_json: { cancelled: true }
              })
            ]
          })
          resolve()
        }
      })
    })

    const wrapper = await mountView()
    const textarea = wrapper.find('textarea')
    await textarea.setValue('长问题')
    const sendBtn = wrapper.findAll('button').find((b) => b.text().includes('发送'))!
    await sendBtn.trigger('click')
    await flushPromises()

    const stopBtn = wrapper.findAll('button').find((b) => b.text().includes('停止'))
    expect(stopBtn).toBeTruthy()
    await stopBtn!.trigger('click')
    await flushPromises()
    expect(cancelAssistantRun).toHaveBeenCalledWith('sess_01', 'run_01')

    finish()
    await flushPromises()
    expect(wrapper.text()).toContain('部分回答')
    expect(wrapper.findAll('button').find((b) => b.text().includes('停止'))).toBeFalsy()
  })

  it('消费引用草稿：自动新建会话并预填输入框', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(createAssistantSession).mockResolvedValue(
      makeSession({ id: 'sess_quote', title: '引用：日志 abc123' })
    )
    sessionStorage.setItem(
      'assistant_quote',
      JSON.stringify({
        title: '日志 abc123',
        text: '请基于下面的日志内容回答：\n---\n内容\n---\n\n我的问题：'
      })
    )
    const wrapper = await mountView()
    await flushPromises()
    expect(createAssistantSession).toHaveBeenCalledWith('引用：日志 abc123')
    const ta = wrapper.find('textarea').element as HTMLTextAreaElement
    expect(ta.value).toContain('请基于下面的日志内容回答')
    expect(wrapper.text()).toContain('引用：日志 abc123')
    expect(sessionStorage.getItem('assistant_quote')).toBeNull()
  })

  it('引用自动新建会话请求在途时禁用发送，不把草稿发到旧会话，完成后预填引用草稿', async () => {
    const oldSession = makeSession({ id: 'sess_old', title: '旧会话' })
    const quoteSession = makeSession({ id: 'sess_quote_new', title: '引用：日志 xyz' })
    let resolveCreate!: (session: ReturnType<typeof makeSession>) => void
    const pendingCreate = new Promise<ReturnType<typeof makeSession>>((resolve) => {
      resolveCreate = resolve
    })
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [oldSession] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [makeMessage({ content: '旧消息' })], has_more: false })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(createAssistantSession).mockReset().mockReturnValueOnce(pendingCreate)
    sessionStorage.setItem(
      'assistant_quote',
      JSON.stringify({ title: '日志 xyz', text: '请基于下面的日志内容回答：\n---\n内容\n---\n\n我的问题：' })
    )
    const wrapper = await mountView()
    expect(createAssistantSession).toHaveBeenCalledWith('引用：日志 xyz')
    expect(wrapper.find('.assistant-main-head').text()).toContain('旧会话')
    await wrapper.find('textarea').setValue('不能发到旧会话')
    const sendButton = () => wrapper.findAll('button').find((b) => b.text().trim() === '发送')!
    expect(sendButton().attributes('disabled')).toBeDefined()
    await sendButton().trigger('click')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(startAssistantRunStream).not.toHaveBeenCalled()

    resolveCreate(quoteSession)
    await flushPromises()
    expect(wrapper.find('.assistant-main-head').text()).toContain('引用：日志 xyz')
    expect(sendButton().attributes('disabled')).toBeUndefined()
    expect((wrapper.find('textarea').element as HTMLTextAreaElement).value).toContain('请基于下面的日志内容回答')
  })

  it('分享弹窗：创建只读链接并显示 URL，撤销调用接口', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const share = {
      id: 'sh_01',
      session_id: 'sess_01',
      created_by: 'user_01',
      expires_at: '2099-01-01T00:00:00+08:00',
      created_at: '2026-12-16T10:00:00+08:00'
    }
    vi.mocked(listAssistantShares).mockResolvedValue({ items: [share] })
    vi.mocked(createAssistantShare).mockResolvedValue({ ...share, token: 'tok_abc' })
    vi.mocked(revokeAssistantShare).mockResolvedValue({ revoked: true })

    const wrapper = await mountView()
    const shareBtn = wrapper.findAll('button').find((b) => b.text().trim() === '分享')!
    await shareBtn.trigger('click')
    await flushPromises()
    expect(listAssistantShares).toHaveBeenCalledWith('sess_01')

    const createBtn = wrapper.findAll('button').find((b) => b.text().includes('创建链接'))!
    await createBtn.trigger('click')
    await flushPromises()
    expect(createAssistantShare).toHaveBeenCalledWith('sess_01', 7)
    const urlInput = wrapper.find('.assistant-share-link input').element as HTMLInputElement
    expect(urlInput.value).toContain('/share/tok_abc')

    const revokeBtn = wrapper.findAll('button').find((b) => b.text().trim() === '撤销')!
    await revokeBtn.trigger('click')
    await flushPromises()
    expect(revokeAssistantShare).toHaveBeenCalledWith('sess_01', 'sh_01')
  })

  it('附件：列出标签、上传文本文件并删除', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(listAssistantAttachments).mockResolvedValue({
      items: [
        {
          id: 'att_01',
          session_id: 'sess_01',
          user_id: 'user_01',
          filename: 'notes.txt',
          content_type: 'text/plain',
          size_bytes: 12,
          created_at: '2026-12-16T10:00:00+08:00'
        }
      ]
    })
    vi.mocked(createAssistantAttachment).mockResolvedValue({
      id: 'att_02',
      session_id: 'sess_01',
      user_id: 'user_01',
      filename: 'data.csv',
      content_type: 'text/csv',
      size_bytes: 7,
      created_at: '2026-12-16T10:00:00+08:00'
    })
    vi.mocked(deleteAssistantAttachment).mockResolvedValue({ deleted: true })

    const wrapper = await mountView()
    await flushPromises()
    expect(listAssistantAttachments).toHaveBeenCalledWith('sess_01')
    expect(wrapper.text()).toContain('notes.txt')

    const file = new File(['a,b\n1,2'], 'data.csv', { type: 'text/csv' })
    Object.defineProperty(file, 'text', { value: () => Promise.resolve('a,b\n1,2') })
    const input = wrapper.find('input.assistant-attachment-input')
    Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
    await input.trigger('change')
    await flushPromises()
    expect(createAssistantAttachment).toHaveBeenCalledWith('sess_01', 'data.csv', 'a,b\n1,2')

    const closeIcon = wrapper.find('.assistant-attachments .el-tag__close')
    expect(closeIcon.exists()).toBe(true)
    await closeIcon.trigger('click')
    await flushPromises()
    expect(deleteAssistantAttachment).toHaveBeenCalledWith('sess_01', 'att_01')
  })

  it('附件：一次选择多个文件依次上传，跳过非法文件', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(createAssistantAttachment).mockResolvedValue({
      id: 'att_x',
      session_id: 'sess_01',
      user_id: 'user_01',
      filename: 'a.txt',
      content_type: 'text/plain',
      size_bytes: 1,
      created_at: '2026-12-16T10:00:00+08:00'
    })
    const makeFile = (name: string, content: string) => {
      const f = new File([content], name, { type: 'text/plain' })
      Object.defineProperty(f, 'text', { value: () => Promise.resolve(content) })
      return f
    }
    const wrapper = await mountView()
    await flushPromises()
    const input = wrapper.find('input.assistant-attachment-input')
    Object.defineProperty(input.element, 'files', {
      value: [makeFile('a.txt', 'a'), makeFile('bad.exe', 'x'), makeFile('b.md', 'b')],
      configurable: true
    })
    await input.trigger('change')
    await flushPromises()
    expect(createAssistantAttachment).toHaveBeenCalledTimes(2)
    expect(createAssistantAttachment).toHaveBeenNthCalledWith(1, 'sess_01', 'a.txt', 'a')
    expect(createAssistantAttachment).toHaveBeenNthCalledWith(2, 'sess_01', 'b.md', 'b')
  })

  it('附件：剩余额度不足时只上传前面的文件', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(listAssistantAttachments).mockResolvedValue({
      items: ['att_1', 'att_2', 'att_3', 'att_4'].map((id) => ({
        id,
        session_id: 'sess_01',
        user_id: 'user_01',
        filename: `${id}.txt`,
        content_type: 'text/plain',
        size_bytes: 1,
        created_at: '2026-12-16T10:00:00+08:00'
      }))
    })
    vi.mocked(createAssistantAttachment).mockResolvedValue({
      id: 'att_5',
      session_id: 'sess_01',
      user_id: 'user_01',
      filename: 'first.txt',
      content_type: 'text/plain',
      size_bytes: 1,
      created_at: '2026-12-16T10:00:00+08:00'
    })
    const makeFile = (name: string, content: string) => {
      const f = new File([content], name, { type: 'text/plain' })
      Object.defineProperty(f, 'text', { value: () => Promise.resolve(content) })
      return f
    }
    const wrapper = await mountView()
    await flushPromises()
    const input = wrapper.find('input.assistant-attachment-input')
    Object.defineProperty(input.element, 'files', {
      value: [makeFile('first.txt', '1'), makeFile('second.txt', '2')],
      configurable: true
    })
    await input.trigger('change')
    await flushPromises()
    expect(createAssistantAttachment).toHaveBeenCalledTimes(1)
    expect(createAssistantAttachment).toHaveBeenCalledWith('sess_01', 'first.txt', '1')
  })

  it('会话列表分页：第一页满 50 条显示加载更多，点击后追加下一页', async () => {
    const first = Array.from({ length: 50 }, (_, i) => makeSession({ id: `s_${i}`, title: `会话-${i}` }))
    const more = [makeSession({ id: 's_50', title: '会话-50' })]
    vi.mocked(listAssistantSessions)
      .mockResolvedValueOnce({ items: first })
      .mockResolvedValueOnce({ items: more })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const wrapper = await mountView()
    await flushPromises()
    expect(listAssistantSessions).toHaveBeenCalledWith({
      status: 'active',
      q: '',
      limit: 50,
      offset: 0
    })
    const loadMore = wrapper.findAll('button').find((b) => b.text().includes('加载更多会话'))
    expect(loadMore).toBeTruthy()
    expect(wrapper.findAll('.assistant-session')).toHaveLength(50)

    await loadMore!.trigger('click')
    await flushPromises()
    expect(listAssistantSessions).toHaveBeenCalledWith({
      status: 'active',
      q: '',
      limit: 50,
      offset: 50
    })
    expect(wrapper.findAll('.assistant-session')).toHaveLength(51)
    expect(wrapper.text()).toContain('会话-50')
    expect(wrapper.findAll('button').some((b) => b.text().includes('加载更多会话'))).toBe(false)
  })

  it('admin 工具调用分页：满 50 条显示加载更多，点击按 offset=50 追加', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(getAssistantStats).mockResolvedValue({
      window_days: 7,
      sessions: 0,
      active_sessions: 0,
      project_sessions: 0,
      runs: 0,
      failed_runs: 0,
      avg_run_duration_ms: 0,
      pending_tool_calls: 0,
      approved_tool_calls: 0,
      rejected_tool_calls: 0,
      failed_tool_calls: 0,
      expired_tool_calls: 0,
      input_tokens: 0,
      output_tokens: 0
    })
    const makeCall = (i: number) => ({
      id: `tc_${i}`,
      run_id: 'run_1',
      session_id: 'sess_01',
      user_id: 'user_01',
      seq: i,
      tool_name: `tool_${i}`,
      params: '{}',
      result_digest: '',
      audit_request_id: '',
      status: 'approved',
      duration_ms: 1,
      created_at: '2026-12-01T10:00:00+08:00'
    })
    const first = Array.from({ length: 50 }, (_, i) => makeCall(i))
    const more = [makeCall(50)]
    vi.mocked(listAdminAssistantToolCalls)
      .mockResolvedValueOnce({ items: first })
      .mockResolvedValueOnce({ items: more })
    const wrapper = await mountView('admin')
    const openBtn = wrapper.findAll('button').find((b) => b.text().includes('跨用户工具调用'))!
    await openBtn.trigger('click')
    await flushPromises()
    expect(listAdminAssistantToolCalls).toHaveBeenCalledWith({ days: 7, status: '', limit: 50, offset: 0 })
    const loadMore = wrapper.findAll('button').find((b) => b.text().includes('加载更多调用记录'))
    expect(loadMore).toBeTruthy()
    await loadMore!.trigger('click')
    await flushPromises()
    expect(listAdminAssistantToolCalls).toHaveBeenLastCalledWith({
      days: 7,
      status: '',
      limit: 50,
      offset: 50
    })
    expect(wrapper.text()).toContain('tool_50')
    expect(wrapper.findAll('button').some((b) => b.text().includes('加载更多调用记录'))).toBe(false)
  })

  it('配额用完：显示提示且发送按钮禁用，Ctrl+Enter 也不发送', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 100,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const wrapper = await mountView()
    const textarea = wrapper.find('textarea')
    await textarea.setValue('还能问吗')
    const sendBtn = wrapper.findAll('button').find((b) => b.text().includes('发送'))!
    expect(sendBtn.attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('今日提问次数已用完')
    await textarea.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(startAssistantRunStream).not.toHaveBeenCalled()
  })

  it('助手回答可一键复制', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({
      items: [makeMessage({ id: 'm_ans', role: 'assistant', content: '检查密封圈并复测' })]
    })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const wrapper = await mountView()
    const copyBtn = wrapper.findAll('button').find((b) => b.text().includes('复制回答'))
    expect(copyBtn).toBeTruthy()
    await copyBtn!.trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith('检查密封圈并复测')
  })

  it('用户/其他成员消息也提供复制按钮', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({
      items: [
        makeMessage({ id: 'm_other', role: 'user', user_id: 'user_02', content: '其他成员提出的问题' }),
        makeMessage({ id: 'm_ans', role: 'assistant', content: '助手回答' })
      ]
    })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const wrapper = await mountView()
    expect(wrapper.findAll('button').map((b) => b.text().trim())).toEqual(
      expect.arrayContaining(['复制', '复制回答'])
    )
    const userCopy = wrapper.findAll('button').find((b) => b.text().trim() === '复制')!
    await userCopy.trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith('其他成员提出的问题')
  })

  it('生成中 Ctrl+Enter 不会重复发送', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    let finish!: () => void
    vi.mocked(startAssistantRunStream).mockImplementation(
      (_id, _content, handlers) =>
        new Promise<void>((resolve) => {
          finish = () => {
            handlers.onResult({
              run: {
                id: 'run_01',
                session_id: 'sess_01',
                user_id: 'user_01',
                status: 'done',
                model: 'py-agent',
                prompt_version: 'v1',
                input_tokens: 0,
                output_tokens: 0,
                started_at: '2026-12-01T10:00:00+08:00'
              },
              messages: [makeMessage({ id: 'msg_02', content: '第一个问题' })]
            })
            resolve()
          }
        })
    )
    const wrapper = await mountView()
    const textarea = wrapper.find('textarea')
    await textarea.setValue('第一个问题')
    const sendBtn = wrapper.findAll('button').find((b) => b.text().includes('发送'))!
    await sendBtn.trigger('click')
    await flushPromises()
    expect(startAssistantRunStream).toHaveBeenCalledTimes(1)

    await textarea.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(startAssistantRunStream).toHaveBeenCalledTimes(1)

    finish()
    await flushPromises()
  })

  it('流式增量在 result 返回前实时显示', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    let handlers!: AssistantStreamHandlers
    let finish!: () => void
    vi.mocked(startAssistantRunStream).mockImplementation(
      (_id, _content, h) =>
        new Promise<void>((resolve) => {
          handlers = h
          finish = () => {
            h.onResult({
              run: {
                id: 'run_01',
                session_id: 'sess_01',
                user_id: 'user_01',
                status: 'done',
                model: 'py-agent',
                prompt_version: 'v1',
                input_tokens: 0,
                output_tokens: 0,
                started_at: '2026-12-01T10:00:00+08:00'
              },
              messages: [makeMessage({ id: 'msg_02', role: 'assistant', content: '第一段第二段' })]
            })
            resolve()
          }
        })
    )
    const wrapper = await mountView()
    await wrapper.find('textarea').setValue('长问题')
    await wrapper.findAll('button').find((b) => b.text().includes('发送'))!.trigger('click')
    await flushPromises()

    handlers.onRun?.('run_01')
    handlers.onDelta?.('第一段')
    await flushPromises()
    expect(wrapper.text()).toContain('第一段')
    expect(wrapper.text()).not.toContain('复制回答')
    handlers.onDelta?.('第二段')
    await flushPromises()
    expect(wrapper.text()).toContain('第一段第二段')

    finish()
    await flushPromises()
    expect(wrapper.text()).not.toContain('第一段第二段第一段')
  })

  it('生成中切换会话：增量与结果不串台，停止仍取消原会话并恢复未落库增量', async () => {
    const sessionA = makeSession({ id: 'sess_a', title: '会话A' })
    const sessionB = makeSession({ id: 'sess_b', title: '会话B' })
    const msgA = makeMessage({ id: 'msg_a', session_id: 'sess_a', content: 'A 的问题' })
    const msgB = makeMessage({ id: 'msg_b', session_id: 'sess_b', content: 'B 的问题' })
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [sessionA, sessionB] })
    vi.mocked(listAssistantMessages).mockImplementation(async (id) => ({
      items: id === 'sess_a' ? [msgA] : [msgB]
    }))
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(cancelAssistantRun).mockResolvedValue({ cancelled: true })
    let handlers!: AssistantStreamHandlers
    let finish!: () => void
    vi.mocked(startAssistantRunStream).mockImplementation(
      (_id, _content, h) =>
        new Promise<void>((resolve) => {
          handlers = h
          finish = () => {
            h.onResult({
              run: {
                id: 'run_a',
                session_id: 'sess_a',
                user_id: 'user_01',
                status: 'done',
                model: 'py-agent',
                prompt_version: 'v1',
                input_tokens: 0,
                output_tokens: 0,
                started_at: '2026-12-01T10:00:00+08:00'
              },
              messages: [
                msgA,
                makeMessage({ id: 'msg_a2', session_id: 'sess_a', role: 'assistant', content: 'A 的最终回答' })
              ]
            })
            resolve()
          }
        })
    )
    const wrapper = await mountView()
    const textarea = wrapper.find('textarea')
    await textarea.setValue('A 新问题')
    await wrapper.findAll('button').find((b) => b.text().includes('发送'))!.trigger('click')
    await flushPromises()
    expect(startAssistantRunStream).toHaveBeenCalledWith('sess_a', 'A 新问题', expect.any(Object))
    handlers.onRun?.('run_a')
    handlers.onDelta?.('第一段')
    await flushPromises()
    expect(wrapper.text()).toContain('第一段')

    await wrapper.findAll('.assistant-session').find((n) => n.text().includes('会话B'))!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('B 的问题')
    expect(wrapper.text()).not.toContain('A 的问题')
    expect(wrapper.text()).not.toContain('第一段')
    expect(wrapper.findAll('button').find((b) => b.text().includes('停止'))).toBeFalsy()

    await textarea.setValue('B 的草稿')
    handlers.onDelta?.('第二段')
    await flushPromises()
    expect(wrapper.text()).not.toContain('第二段')
    expect((textarea.element as HTMLTextAreaElement).value).toBe('B 的草稿')

    await wrapper.findAll('.assistant-session').find((n) => n.text().includes('会话A'))!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('A 的问题')
    expect(wrapper.text()).toContain('第一段第二段')
    const stopBtn = wrapper.findAll('button').find((b) => b.text().includes('停止'))
    expect(stopBtn).toBeTruthy()
    await stopBtn!.trigger('click')
    await flushPromises()
    expect(cancelAssistantRun).toHaveBeenCalledWith('sess_a', 'run_a')

    finish()
    await flushPromises()
    expect(wrapper.text()).toContain('A 的最终回答')
    expect(wrapper.text()).not.toContain('第一段第二段')
    expect(wrapper.findAll('button').find((b) => b.text().includes('停止'))).toBeFalsy()
  })

  it('快速切换会话时旧的消息响应不会覆盖当前会话', async () => {
    const sessionA = makeSession({ id: 'sess_a', title: '会话A' })
    const sessionB = makeSession({ id: 'sess_b', title: '会话B' })
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [sessionA, sessionB] })
    let resolveA!: (value: { items: AssistantMessage[] }) => void
    vi.mocked(listAssistantMessages).mockImplementation((id) => {
      if (id === 'sess_a') {
        return new Promise((resolve) => {
          resolveA = resolve
        })
      }
      return Promise.resolve({ items: [makeMessage({ id: 'msg_b', session_id: 'sess_b', content: 'B 的消息' })] })
    })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const wrapper = await mountView()
    await wrapper.findAll('.assistant-session').find((n) => n.text().includes('会话B'))!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('B 的消息')

    resolveA({ items: [makeMessage({ id: 'msg_a', session_id: 'sess_a', content: 'A 的消息' })] })
    await flushPromises()
    expect(wrapper.text()).toContain('B 的消息')
    expect(wrapper.text()).not.toContain('A 的消息')
    expect(wrapper.find('.assistant-messages-loading').exists()).toBe(false)
  })

  it('run 结束后刷新保留已加载的多页会话并更新标题', async () => {
    const originals = Array.from({ length: 60 }, (_, i) =>
      makeSession({ id: `s_${i}`, title: `会话-${i}` })
    )
    const renamed = originals.map((s, i) => (i === 0 ? { ...s, title: '会话-0 改名' } : s))
    let afterRun = false
    vi.mocked(listAssistantSessions).mockImplementation(async (params = {}) => {
      const list = afterRun ? renamed : originals
      const offset = params.offset ?? 0
      const limit = params.limit ?? 50
      return { items: list.slice(offset, offset + limit) }
    })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    let finish!: () => void
    vi.mocked(startAssistantRunStream).mockImplementation(
      (_id, _content, h) =>
        new Promise<void>((resolve) => {
          finish = () => {
            afterRun = true
            h.onResult({
              run: {
                id: 'run_01',
                session_id: 's_0',
                user_id: 'user_01',
                status: 'done',
                model: 'py-agent',
                prompt_version: 'v1',
                input_tokens: 0,
                output_tokens: 0,
                started_at: '2026-12-01T10:00:00+08:00'
              },
              messages: []
            })
            resolve()
          }
        })
    )
    const wrapper = await mountView()
    const loadMore = wrapper.findAll('button').find((b) => b.text().includes('加载更多会话'))
    await loadMore!.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.assistant-session')).toHaveLength(60)
    expect(wrapper.text()).toContain('会话-59')

    await wrapper.find('textarea').setValue('触发自动命名')
    await wrapper.findAll('button').find((b) => b.text().includes('发送'))!.trigger('click')
    await flushPromises()
    finish()
    await flushPromises()
    await flushPromises()

    expect(listAssistantSessions).toHaveBeenLastCalledWith({
      status: 'active',
      q: '',
      limit: 60,
      offset: 0
    })
    expect(wrapper.findAll('.assistant-session')).toHaveLength(60)
    expect(wrapper.text()).toContain('会话-0 改名')
    expect(wrapper.text()).toContain('会话-59')
  })

  it('连续搜索时先发出的旧列表响应不会覆盖新搜索的结果', async () => {
    const initial = makeSession({ id: 'sess_initial', title: '初始会话' })
    const hitA = makeSession({ id: 'sess_a', title: '命中甲' })
    const hitB = makeSession({ id: 'sess_b', title: '命中乙' })
    let resolveA!: (value: { items: AssistantSession[] }) => void
    let resolveB!: (value: { items: AssistantSession[] }) => void
    vi.mocked(listAssistantSessions).mockImplementation((params = {}) => {
      if (params.q === '甲') {
        return new Promise((resolve) => {
          resolveA = resolve
        })
      }
      if (params.q === '乙') {
        return new Promise((resolve) => {
          resolveB = resolve
        })
      }
      return Promise.resolve({ items: [initial] })
    })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const wrapper = await mountView()
    const input = wrapper.find('.assistant-search input')
    await input.setValue('甲')
    await input.trigger('keyup.enter')
    await flushPromises()
    expect(listAssistantSessions).toHaveBeenLastCalledWith({
      status: 'active',
      q: '甲',
      limit: 50,
      offset: 0
    })
    await input.setValue('乙')
    await input.trigger('keyup.enter')
    await flushPromises()
    expect(listAssistantSessions).toHaveBeenLastCalledWith({
      status: 'active',
      q: '乙',
      limit: 50,
      offset: 0
    })

    resolveB({ items: [hitB] })
    await flushPromises()
    expect(wrapper.text()).toContain('命中乙')
    expect(wrapper.text()).not.toContain('命中甲')

    resolveA({ items: [hitA] })
    await flushPromises()
    expect(wrapper.text()).toContain('命中乙')
    expect(wrapper.text()).not.toContain('命中甲')
  })

  it('新搜索开始后不再追加之前未返回的加载更多结果', async () => {
    const first = Array.from({ length: 50 }, (_, i) => makeSession({ id: `s_${i}`, title: `旧会话-${i}` }))
    const oldMore = [makeSession({ id: 's_50', title: '旧会话-50' })]
    const hit = makeSession({ id: 's_hit', title: '新的命中' })
    let resolveMore!: (value: { items: AssistantSession[] }) => void
    vi.mocked(listAssistantSessions).mockImplementation((params = {}) => {
      if (params.q === '新') return Promise.resolve({ items: [hit] })
      if ((params.offset ?? 0) > 0) {
        return new Promise((resolve) => {
          resolveMore = resolve
        })
      }
      return Promise.resolve({ items: first })
    })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const wrapper = await mountView()
    await wrapper.findAll('button').find((b) => b.text().includes('加载更多会话'))!.trigger('click')
    await flushPromises()

    const input = wrapper.find('.assistant-search input')
    await input.setValue('新')
    await input.trigger('keyup.enter')
    await flushPromises()
    expect(wrapper.text()).toContain('新的命中')

    resolveMore({ items: oldMore })
    await flushPromises()
    expect(wrapper.text()).toContain('新的命中')
    expect(wrapper.text()).not.toContain('旧会话-50')
    expect(wrapper.findAll('.assistant-session')).toHaveLength(1)
  })

  it('归档当前会话成功后移除该项并切到剩余首个会话', async () => {
    const a = makeSession({ id: 'sess_a', title: '会话A' })
    const b = makeSession({ id: 'sess_b', title: '会话B' })
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [a, b] })
    vi.mocked(listAssistantMessages).mockImplementation(async (id) => ({
      items: [makeMessage({ id: `msg_${id}`, session_id: id, content: `${id} 的消息` })]
    }))
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(archiveAssistantSession).mockReset()
    vi.mocked(archiveAssistantSession).mockResolvedValue({ archived: true })
    const wrapper = await mountView()
    expect(wrapper.text()).toContain('sess_a 的消息')

    await wrapper.findAll('button').find((b2) => b2.text().includes('归档'))!.trigger('click')
    await flushPromises()
    expect(archiveAssistantSession).toHaveBeenCalledWith('sess_a')
    expect(wrapper.findAll('.assistant-session')).toHaveLength(1)
    expect(wrapper.text()).not.toContain('会话A')
    expect(wrapper.find('.assistant-main-head strong').text()).toContain('会话B')
    expect(wrapper.text()).toContain('sess_b 的消息')
  })

  it('归档等待期间切换会话：只移除被归档项，不误删也不打断新选中的会话', async () => {
    const a = makeSession({ id: 'sess_a', title: '会话A' })
    const b = makeSession({ id: 'sess_b', title: '会话B' })
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [a, b] })
    vi.mocked(listAssistantMessages).mockImplementation(async (id) => ({
      items: [makeMessage({ id: `msg_${id}`, session_id: id, content: `${id} 的消息` })]
    }))
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    let resolveArchive!: (value: { archived: boolean }) => void
    vi.mocked(archiveAssistantSession).mockReset()
    vi.mocked(archiveAssistantSession).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveArchive = resolve
        })
    )
    const wrapper = await mountView()
    await wrapper.findAll('button').find((b2) => b2.text().includes('归档'))!.trigger('click')
    await flushPromises()
    expect(archiveAssistantSession).toHaveBeenCalledWith('sess_a')

    await wrapper.findAll('.assistant-session').find((n) => n.text().includes('会话B'))!.trigger('click')
    await flushPromises()
    expect(wrapper.find('.assistant-main-head strong').text()).toContain('会话B')
    expect(wrapper.text()).toContain('sess_b 的消息')
    const archiveBtnB = wrapper.findAll('button').find((b2) => b2.text().trim() === '归档')!
    expect(archiveBtnB.classes()).not.toContain('is-loading')
    expect(archiveBtnB.attributes('disabled')).toBeDefined()

    resolveArchive({ archived: true })
    await flushPromises()
    const titles = wrapper.findAll('.assistant-session').map((n) => n.text())
    expect(titles.some((text) => text.includes('会话A'))).toBe(false)
    expect(titles.some((text) => text.includes('会话B'))).toBe(true)
    expect(wrapper.find('.assistant-main-head strong').text()).toContain('会话B')
    expect(wrapper.text()).toContain('sess_b 的消息')
    expect(wrapper.text()).not.toContain('sess_a 的消息')
  })

  it('恢复等待期间切换会话：只移除已恢复项，不误删也不打断新选中的会话', async () => {
    const a = makeSession({ id: 'sess_a', title: '归档A', status: 'archived' })
    const b = makeSession({ id: 'sess_b', title: '归档B', status: 'archived' })
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [a, b] })
    vi.mocked(listAssistantMessages).mockImplementation(async (id) => ({
      items: [makeMessage({ id: `msg_${id}`, session_id: id, content: `${id} 的消息` })]
    }))
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    let resolveRestore!: (value: AssistantSession) => void
    vi.mocked(updateAssistantSession).mockReset()
    vi.mocked(updateAssistantSession).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRestore = resolve
        })
    )
    const wrapper = await mountView()
    await wrapper.findAll('button').find((b2) => b2.text().includes('恢复'))!.trigger('click')
    await flushPromises()
    expect(updateAssistantSession).toHaveBeenCalledWith('sess_a', { status: 'active' })

    await wrapper.findAll('.assistant-session').find((n) => n.text().includes('归档B'))!.trigger('click')
    await flushPromises()
    expect(wrapper.find('.assistant-main-head strong').text()).toContain('归档B')
    expect(wrapper.text()).toContain('sess_b 的消息')
    const restoreBtnB = wrapper.findAll('button').find((b2) => b2.text().trim() === '恢复')!
    expect(restoreBtnB.classes()).not.toContain('is-loading')
    expect(restoreBtnB.attributes('disabled')).toBeDefined()

    resolveRestore({ ...a, status: 'active' })
    await flushPromises()
    const titles = wrapper.findAll('.assistant-session').map((n) => n.text())
    expect(titles.some((text) => text.includes('归档A'))).toBe(false)
    expect(titles.some((text) => text.includes('归档B'))).toBe(true)
    expect(wrapper.find('.assistant-main-head strong').text()).toContain('归档B')
    expect(wrapper.text()).toContain('sess_b 的消息')
    expect(wrapper.text()).not.toContain('sess_a 的消息')
  })

  it('跨用户工具调用：筛选切换后先前发出的首屏响应不会覆盖新结果', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const initial = makeAdminCall('tc_initial', 'tool_initial')
    const oldApproved = makeAdminCall('tc_approved', 'tool_approved_old')
    const rejected = makeAdminCall('tc_rejected', 'tool_rejected_new')
    let resolveApproved!: (value: { items: AssistantToolCall[] }) => void
    let resolveRejected!: (value: { items: AssistantToolCall[] }) => void
    vi.mocked(listAdminAssistantToolCalls).mockReset()
    vi.mocked(listAdminAssistantToolCalls).mockImplementation((params = {}) => {
      if (params.status === 'approved') {
        return new Promise((resolve) => {
          resolveApproved = resolve
        })
      }
      if (params.status === 'rejected') {
        return new Promise((resolve) => {
          resolveRejected = resolve
        })
      }
      return Promise.resolve({ items: [initial] })
    })
    const wrapper = await mountView('admin')
    await wrapper.findAll('button').find((b) => b.text().includes('跨用户工具调用'))!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('tool_initial')
    const statusSelect = wrapper.find('.assistant-calls-filters').findAllComponents({ name: 'ElSelect' })[0]
    expect(statusSelect).toBeTruthy()
    expect(statusSelect.props('modelValue')).toBe('')

    statusSelect.vm.$emit('update:modelValue', 'approved')
    statusSelect.vm.$emit('change', 'approved')
    await flushPromises()
    expect(listAdminAssistantToolCalls).toHaveBeenLastCalledWith({
      days: 7,
      status: 'approved',
      limit: 50,
      offset: 0
    })
    statusSelect.vm.$emit('update:modelValue', 'rejected')
    statusSelect.vm.$emit('change', 'rejected')
    await flushPromises()
    expect(listAdminAssistantToolCalls).toHaveBeenLastCalledWith({
      days: 7,
      status: 'rejected',
      limit: 50,
      offset: 0
    })

    resolveRejected({ items: [rejected] })
    await flushPromises()
    expect(wrapper.text()).toContain('tool_rejected_new')
    expect(wrapper.text()).not.toContain('tool_approved_old')
    resolveApproved({ items: [oldApproved] })
    await flushPromises()
    expect(wrapper.text()).toContain('tool_rejected_new')
    expect(wrapper.text()).not.toContain('tool_approved_old')
  })

  it('跨用户工具调用：切换筛选后旧的加载更多结果不再追加', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const firstPage = Array.from({ length: 50 }, (_, i) => makeAdminCall(`tc_${i}`, `tool_page_${i}`))
    const oldMore = [makeAdminCall('tc_old_more', 'tool_old_more')]
    const filtered = [makeAdminCall('tc_filtered', 'tool_filtered_new')]
    let resolveMore!: (value: { items: AssistantToolCall[] }) => void
    vi.mocked(listAdminAssistantToolCalls).mockReset()
    vi.mocked(listAdminAssistantToolCalls).mockImplementation((params = {}) => {
      if (params.status === 'failed') return Promise.resolve({ items: filtered })
      if ((params.offset ?? 0) > 0) {
        return new Promise((resolve) => {
          resolveMore = resolve
        })
      }
      return Promise.resolve({ items: firstPage })
    })
    const wrapper = await mountView('admin')
    await wrapper.findAll('button').find((b) => b.text().includes('跨用户工具调用'))!.trigger('click')
    await flushPromises()
    const loadMore = wrapper.findAll('button').find((b) => b.text().includes('加载更多调用记录'))
    expect(loadMore).toBeTruthy()
    await loadMore!.trigger('click')
    await flushPromises()
    expect(listAdminAssistantToolCalls).toHaveBeenLastCalledWith({
      days: 7,
      status: '',
      limit: 50,
      offset: 50
    })

    const statusSelect = wrapper.find('.assistant-calls-filters').findAllComponents({ name: 'ElSelect' })[0]
    statusSelect.vm.$emit('update:modelValue', 'failed')
    statusSelect.vm.$emit('change', 'failed')
    await flushPromises()
    expect(wrapper.text()).toContain('tool_filtered_new')

    resolveMore({ items: oldMore })
    await flushPromises()
    expect(wrapper.text()).toContain('tool_filtered_new')
    expect(wrapper.text()).not.toContain('tool_old_more')
  })

  it('管理员只读查看会话：后打开的会话详情不会被先前慢响应覆盖', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(listAdminAssistantToolCalls).mockReset()
    vi.mocked(listAdminAssistantToolCalls).mockResolvedValue({
      items: [
        makeAdminCall('tc_admin_a', 'tool_admin_a', 'sess_admin_a'),
        makeAdminCall('tc_admin_b', 'tool_admin_b', 'sess_admin_b')
      ]
    })
    let resolveA!: (value: AdminSessionDetail) => void
    let resolveB!: (value: AdminSessionDetail) => void
    vi.mocked(getAdminAssistantSession).mockReset()
    vi.mocked(getAdminAssistantSession).mockImplementation((id) => {
      if (id === 'sess_admin_a') {
        return new Promise((resolve) => {
          resolveA = resolve
        })
      }
      return new Promise((resolve) => {
        resolveB = resolve
      })
    })
    const detail = (id: string, title: string): AdminSessionDetail => ({
      session: makeSession({ id, title, user_id: 'user_other' }),
      messages: [makeMessage({ id: `msg_${id}`, session_id: id, content: `${title} 的内容` })],
      attachments: []
    })
    const wrapper = await mountView('admin')
    await wrapper.findAll('button').find((b) => b.text().includes('跨用户工具调用'))!.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.el-table__expand-icon')).toHaveLength(2)
    await wrapper.findAll('.el-table__expand-icon')[0].trigger('click')
    await flushPromises()
    await wrapper.findAll('.el-table__expand-icon')[1].trigger('click')
    await flushPromises()
    const viewButtons = wrapper.findAll('button').filter((b) => b.text().includes('查看会话内容'))
    expect(viewButtons).toHaveLength(2)
    await viewButtons[0].trigger('click')
    await flushPromises()
    expect(getAdminAssistantSession).toHaveBeenCalledWith('sess_admin_a')
    await viewButtons[1].trigger('click')
    await flushPromises()
    expect(getAdminAssistantSession).toHaveBeenCalledWith('sess_admin_b')

    resolveB(detail('sess_admin_b', '管理员查看B'))
    await flushPromises()
    expect(wrapper.text()).toContain('管理员查看B 的内容')
    resolveA(detail('sess_admin_a', '管理员查看A'))
    await flushPromises()
    expect(wrapper.text()).toContain('管理员查看B 的内容')
    expect(wrapper.find('.assistant-admin-session-role').text()).toContain(
      formatDateTime('2026-12-01T10:00:00+08:00')
    )
    expect(wrapper.text()).not.toContain('管理员查看A 的内容')
  })

  it('分享弹窗：切换会话后旧会话的分享列表响应不覆盖当前列表', async () => {
    const sessionA = makeSession({ id: 'sess_a', title: '会话A' })
    const sessionB = makeSession({ id: 'sess_b', title: '会话B' })
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [sessionA, sessionB] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const shareA = makeShare('sh_a', 'sess_a')
    const shareB = makeShare('sh_b', 'sess_b')
    let resolveA!: (value: { items: AssistantShare[] }) => void
    vi.mocked(listAssistantShares).mockReset()
    vi.mocked(listAssistantShares).mockImplementation((sessionId) => {
      if (sessionId === 'sess_a') {
        return new Promise((resolve) => {
          resolveA = resolve
        })
      }
      return Promise.resolve({ items: [shareB] })
    })
    vi.mocked(revokeAssistantShare).mockReset()
    vi.mocked(revokeAssistantShare).mockResolvedValue({ revoked: true })
    const wrapper = await mountView()
    const shareBtn = () => wrapper.findAll('button').find((b) => b.text().trim() === '分享')!
    await shareBtn().trigger('click')
    await flushPromises()
    expect(listAssistantShares).toHaveBeenCalledWith('sess_a')

    await wrapper.findAll('.assistant-session').find((n) => n.text().includes('会话B'))!.trigger('click')
    await flushPromises()
    await shareBtn().trigger('click')
    await flushPromises()
    expect(listAssistantShares).toHaveBeenLastCalledWith('sess_b')

    resolveA({ items: [shareA] })
    await flushPromises()
    const revokeBtn = wrapper.findAll('button').find((b) => b.text().trim() === '撤销')
    expect(revokeBtn).toBeTruthy()
    await revokeBtn!.trigger('click')
    await flushPromises()
    expect(revokeAssistantShare).toHaveBeenCalledWith('sess_b', 'sh_b')
    expect(revokeAssistantShare).not.toHaveBeenCalledWith('sess_b', 'sh_a')
  })

  it('分享列表加载失败显示错误态与重试按钮，重试成功后显示链接', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(listAssistantShares).mockReset()
    vi.mocked(listAssistantShares)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ items: [makeShare('sh_retry', 'sess_01')] })
    const wrapper = await mountView()
    await wrapper.findAll('button').find((b) => b.text().trim() === '分享')!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('加载分享链接失败')
    expect(wrapper.text()).not.toContain('暂无分享链接')
    const retry = wrapper.findAll('button').find((b) => b.text().trim() === '重试')!
    expect(retry).toBeTruthy()
    await retry.trigger('click')
    await flushPromises()
    expect(listAssistantShares).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('button').some((b) => b.text().trim() === '撤销')).toBe(true)
    expect(wrapper.text()).not.toContain('加载分享链接失败')
  })

  it('分享列表刷新失败时保留旧行并显示行内错误与重试，重试成功后清除错误', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(listAssistantShares).mockReset()
    let failRefresh = false
    vi.mocked(listAssistantShares).mockImplementation(() =>
      failRefresh ? Promise.reject(new Error('boom')) : Promise.resolve({ items: [makeShare('sh_old', 'sess_01')] })
    )
    const wrapper = await mountView()
    await wrapper.findAll('button').find((b) => b.text().trim() === '分享')!.trigger('click')
    await flushPromises()
    expect(wrapper.findAll('button').some((b) => b.text().trim() === '撤销')).toBe(true)
    failRefresh = true
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(wrapper.findAll('button').some((b) => b.text().trim() === '撤销')).toBe(true)
    expect(wrapper.text()).toContain('加载分享链接失败')
    failRefresh = false
    const retry = wrapper.findAll('button').find((b) => b.text().trim() === '重试')!
    await retry.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('加载分享链接失败')
    expect(wrapper.findAll('button').some((b) => b.text().trim() === '撤销')).toBe(true)
  })

  it('分享弹窗：切换会话后旧会话创建链接的响应不再显示到当前弹窗', async () => {
    const sessionA = makeSession({ id: 'sess_a', title: '会话A' })
    const sessionB = makeSession({ id: 'sess_b', title: '会话B' })
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [sessionA, sessionB] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(listAssistantShares).mockReset()
    vi.mocked(listAssistantShares).mockResolvedValue({ items: [] })
    let resolveCreate!: (value: AssistantShare & { token: string }) => void
    vi.mocked(createAssistantShare).mockReset()
    vi.mocked(createAssistantShare).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve
        })
    )
    const wrapper = await mountView()
    const shareBtn = () => wrapper.findAll('button').find((b) => b.text().trim() === '分享')!
    await shareBtn().trigger('click')
    await flushPromises()
    expect(listAssistantShares).toHaveBeenCalledWith('sess_a')
    await wrapper.findAll('button').find((b) => b.text().includes('创建链接'))!.trigger('click')
    await flushPromises()
    expect(createAssistantShare).toHaveBeenCalledWith('sess_a', 7)

    await wrapper.findAll('.assistant-session').find((n) => n.text().includes('会话B'))!.trigger('click')
    await flushPromises()
    await shareBtn().trigger('click')
    await flushPromises()
    expect(listAssistantShares).toHaveBeenLastCalledWith('sess_b')

    resolveCreate({ ...makeShare('sh_a', 'sess_a'), token: 'tok_old' })
    await flushPromises()
    expect(wrapper.find('.assistant-share-link').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('tok_old')
  })

  it('发送新消息后保留会话已加载的历史消息', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({
      items: [
        makeMessage({ id: 'msg_old_u', content: '旧问题' }),
        makeMessage({ id: 'msg_old_a', role: 'assistant', content: '旧回答' })
      ]
    })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    let handlers!: AssistantStreamHandlers
    let finish!: () => void
    vi.mocked(startAssistantRunStream).mockImplementation(
      (_id, _content, h) =>
        new Promise<void>((resolve) => {
          handlers = h
          finish = () => {
            h.onResult({
              run: {
                id: 'run_new',
                session_id: 'sess_01',
                user_id: 'user_01',
                status: 'done',
                model: 'py-agent',
                prompt_version: 'v1',
                input_tokens: 0,
                output_tokens: 0,
                started_at: '2026-12-01T10:01:00+08:00'
              },
              messages: [
                makeMessage({ id: 'msg_new_u', content: '新问题' }),
                makeMessage({ id: 'msg_new_a', role: 'assistant', content: '新回答' })
              ]
            })
            resolve()
          }
        })
    )
    const wrapper = await mountView()
    expect(wrapper.text()).toContain('旧回答')
    await wrapper.find('textarea').setValue('新问题')
    await wrapper.findAll('button').find((b) => b.text().includes('发送'))!.trigger('click')
    await flushPromises()
    handlers.onDelta?.('新')
    await flushPromises()
    expect(wrapper.text()).toContain('旧回答')
    finish()
    await flushPromises()

    expect(wrapper.findAll('.assistant-message-content').map((n) => n.text())).toEqual([
      '旧问题',
      '旧回答',
      '新问题',
      '新回答'
    ])
  })

  it('长会话消息分页：首屏取最近 100 条，点击加载更早消息按 before 游标向前合并', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    const latest = Array.from({ length: 3 }, (_, i) =>
      makeMessage({ id: `m_latest_${i}`, content: `最新${i}` })
    )
    const older = [makeMessage({ id: 'm_older_0', content: '更早0' }), makeMessage({ id: 'm_older_1', content: '更早1' })]
    const calls: Array<{ limit?: number; before?: string }> = []
    vi.mocked(listAssistantMessages).mockReset()
    vi.mocked(listAssistantMessages).mockImplementation(async (_id, params = {}) => {
      calls.push(params)
      if (params.before) return { items: older, has_more: false }
      return { items: latest, has_more: true }
    })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const wrapper = await mountView()
    expect(calls[0]).toEqual({ limit: 100 })
    expect(wrapper.text()).toContain('最新2')
    expect(wrapper.text()).not.toContain('更早0')
    const loadEarlier = wrapper.findAll('button').find((b) => b.text().includes('加载更早消息'))
    expect(loadEarlier).toBeTruthy()
    await loadEarlier!.trigger('click')
    await flushPromises()
    expect(calls[1]).toEqual({ limit: 100, before: 'm_latest_0' })
    expect(wrapper.findAll('.assistant-message-content').map((n) => n.text())).toEqual([
      '更早0',
      '更早1',
      '最新0',
      '最新1',
      '最新2'
    ])
    expect(wrapper.findAll('button').some((b) => b.text().includes('加载更早消息'))).toBe(false)
  })

  it('长会话消息分页：切换会话后旧会话的加载更早响应不会拼进当前会话', async () => {
    const sessionA = makeSession({ id: 'sess_a', title: '会话A' })
    const sessionB = makeSession({ id: 'sess_b', title: '会话B' })
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [sessionA, sessionB] })
    let resolveOlder!: (value: { items: AssistantMessage[]; has_more: boolean }) => void
    vi.mocked(listAssistantMessages).mockReset()
    vi.mocked(listAssistantMessages).mockImplementation((id, params = {}) => {
      if (id === 'sess_a' && params.before) {
        return new Promise((resolve) => {
          resolveOlder = resolve
        })
      }
      if (id === 'sess_a') {
        return Promise.resolve({
          items: [makeMessage({ id: 'msg_a', session_id: 'sess_a', content: 'A 的最新消息' })],
          has_more: true
        })
      }
      return Promise.resolve({
        items: [makeMessage({ id: 'msg_b', session_id: 'sess_b', content: 'B 的消息' })],
        has_more: false
      })
    })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const wrapper = await mountView()
    await wrapper.findAll('button').find((b) => b.text().includes('加载更早消息'))!.trigger('click')
    await flushPromises()
    await wrapper.findAll('.assistant-session').find((n) => n.text().includes('会话B'))!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('B 的消息')

    resolveOlder({
      items: [makeMessage({ id: 'msg_a_old', session_id: 'sess_a', content: 'A 的更早消息' })],
      has_more: false
    })
    await flushPromises()
    expect(wrapper.findAll('.assistant-message-content').map((n) => n.text())).toEqual(['B 的消息'])
    expect(wrapper.text()).not.toContain('A 的更早消息')
    expect(wrapper.findAll('button').some((b) => b.text().includes('加载更早消息'))).toBe(false)
  })

  it('加载更早消息后保持当前阅读锚点（补偿前置新增高度）', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    const latest = [
      makeMessage({ id: 'm_latest_0', content: '最新1' }),
      makeMessage({ id: 'm_latest_1', content: '最新2' })
    ]
    let resolveOlder!: (value: { items: AssistantMessage[]; has_more: boolean }) => void
    vi.mocked(listAssistantMessages).mockReset()
    vi.mocked(listAssistantMessages).mockImplementation((_id, params = {}) => {
      if (params.before) {
        return new Promise((resolve) => {
          resolveOlder = resolve
        })
      }
      return Promise.resolve({ items: latest, has_more: true })
    })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const wrapper = await mountView()
    const box = wrapper.find('.assistant-messages').element as HTMLElement
    let scrollHeight = 500
    Object.defineProperty(box, 'scrollHeight', { configurable: true, get: () => scrollHeight })
    box.scrollTop = 40
    await wrapper.findAll('button').find((b) => b.text().includes('加载更早消息'))!.trigger('click')
    await flushPromises()
    expect(listAssistantMessages).toHaveBeenLastCalledWith('sess_01', { limit: 100, before: 'm_latest_0' })

    scrollHeight = 760
    resolveOlder({
      items: [makeMessage({ id: 'm_old_0', content: '更早1' }), makeMessage({ id: 'm_old_1', content: '更早2' })],
      has_more: false
    })
    await flushPromises()
    expect(box.scrollTop).toBe(760 - 500 + 40)
    expect(wrapper.findAll('.assistant-message-content').map((n) => n.text())).toEqual([
      '更早1',
      '更早2',
      '最新1',
      '最新2'
    ])
    expect(wrapper.findAll('button').some((b) => b.text().includes('加载更早消息'))).toBe(false)
  })

  it('进入会话并加载消息后自动定位到最新消息底部', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [makeMessage({ id: 'm1', content: '最新消息' })] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const scrollSpy = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(640)
    const wrapper = await mountView()
    const box = wrapper.find('.assistant-messages').element as HTMLElement
    expect(box.scrollTop).toBe(640)
    scrollSpy.mockRestore()
  })

  it('流式增量仅在接近底部时跟随滚动，用户上翻阅读历史后不强制拉到底', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({
      items: [makeMessage({ id: 'msg_old', content: '旧消息' })]
    })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    let handlers!: AssistantStreamHandlers
    let finish!: () => void
    vi.mocked(startAssistantRunStream).mockImplementation(
      (_id, _content, h) =>
        new Promise<void>((resolve) => {
          handlers = h
          finish = () => {
            h.onResult({
              run: {
                id: 'run_scroll',
                session_id: 'sess_01',
                user_id: 'user_01',
                status: 'done',
                model: 'py-agent',
                prompt_version: 'v1',
                input_tokens: 0,
                output_tokens: 0,
                started_at: '2026-12-01T10:00:00+08:00'
              },
              messages: [
                makeMessage({ id: 'msg_new_u', content: '长问题' }),
                makeMessage({ id: 'msg_new_a', role: 'assistant', content: '最终回答' })
              ]
            })
            resolve()
          }
        })
    )
    const wrapper = await mountView()
    const box = wrapper.find('.assistant-messages').element as HTMLElement
    let scrollHeight = 500
    Object.defineProperty(box, 'scrollHeight', { configurable: true, get: () => scrollHeight })
    box.scrollTop = 500
    expect(box.clientHeight).toBe(0)

    await wrapper.find('textarea').setValue('长问题')
    await wrapper.findAll('button').find((b) => b.text().includes('发送'))!.trigger('click')
    await flushPromises()
    expect(box.scrollTop).toBe(500)

    handlers.onDelta?.('第一段')
    await flushPromises()
    expect(wrapper.text()).toContain('第一段')
    expect(box.scrollTop).toBe(500)

    // 内容变高且用户上翻：新增量不应改变滚动位置
    scrollHeight = 700
    box.scrollTop = 100
    handlers.onDelta?.('第二段')
    await flushPromises()
    expect(wrapper.text()).toContain('第一段第二段')
    expect(box.scrollTop).toBe(100)

    // 用户回到底部后 result 到达：若高度继续增长则继续贴底
    box.scrollTop = 700
    finish()
    scrollHeight = 900
    await flushPromises()
    expect(wrapper.text()).toContain('最终回答')
    expect(box.scrollTop).toBe(900)
  })

  it('批准工具调用期间禁用重复操作，成功后刷新工具状态', async () => {
    const pendingTool = makeAdminCall('tc_01', 'propose_log_entry')
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    let approved = false
    vi.mocked(listAssistantToolCalls).mockReset()
    vi.mocked(listAssistantToolCalls).mockImplementation(async () => ({
      items: [{ ...pendingTool, status: approved ? 'approved' : 'pending_approval' }]
    }))
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    let resolveApprove!: (value: AssistantToolCall) => void
    vi.mocked(approveAssistantToolCall).mockReset()
    vi.mocked(approveAssistantToolCall).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveApprove = resolve
        })
    )
    vi.mocked(rejectAssistantToolCall).mockReset()
    const wrapper = await mountView('admin')
    const approveBtn = wrapper.findAll('button').find((b) => b.text().trim() === '批准')!
    expect(approveBtn).toBeTruthy()
    await approveBtn.trigger('click')
    await flushPromises()
    expect(approveAssistantToolCall).toHaveBeenCalledTimes(1)
    expect(approveAssistantToolCall).toHaveBeenCalledWith('sess_01', 'tc_01')
    expect(approveBtn.attributes('disabled')).toBeDefined()

    await approveBtn.trigger('click')
    const rejectBtn = wrapper.findAll('button').find((b) => b.text().trim() === '拒绝')!
    await rejectBtn.trigger('click')
    await flushPromises()
    expect(approveAssistantToolCall).toHaveBeenCalledTimes(1)
    expect(rejectAssistantToolCall).not.toHaveBeenCalled()

    approved = true
    resolveApprove({ ...pendingTool, status: 'approved' })
    await flushPromises()
    expect(listAssistantToolCalls).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('button').some((b) => b.text().trim() === '批准')).toBe(false)
    expect(wrapper.text()).toContain('已批准')
  })

  it('拒绝等待期间切换会话不刷新新会话的工具列表，返回原会话可见最新状态', async () => {
    const sessionA = makeSession({ id: 'sess_a', title: '会话A' })
    const sessionB = makeSession({ id: 'sess_b', title: '会话B' })
    const pendingTool = makeAdminCall('tc_a', 'propose_log_entry', 'sess_a')
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [sessionA, sessionB] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    let rejected = false
    vi.mocked(listAssistantToolCalls).mockReset()
    vi.mocked(listAssistantToolCalls).mockImplementation(async (id) => ({
      items:
        id === 'sess_a'
          ? [{ ...pendingTool, status: rejected ? 'rejected' : 'pending_approval' }]
          : []
    }))
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    let resolveReject!: (value: { rejected: boolean }) => void
    vi.mocked(rejectAssistantToolCall).mockReset()
    vi.mocked(rejectAssistantToolCall).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveReject = resolve
        })
    )
    vi.mocked(approveAssistantToolCall).mockReset()
    const wrapper = await mountView('admin')
    await wrapper.findAll('button').find((b) => b.text().trim() === '拒绝')!.trigger('click')
    await flushPromises()
    expect(rejectAssistantToolCall).toHaveBeenCalledWith('sess_a', 'tc_a')

    await wrapper.findAll('.assistant-session').find((n) => n.text().includes('会话B'))!.trigger('click')
    await flushPromises()
    const bCallsBefore = vi.mocked(listAssistantToolCalls).mock.calls.filter((call) => call[0] === 'sess_b').length
    expect(bCallsBefore).toBe(1)
    rejected = true
    resolveReject({ rejected: true })
    await flushPromises()
    expect(vi.mocked(listAssistantToolCalls).mock.calls.filter((call) => call[0] === 'sess_b').length).toBe(bCallsBefore)

    await wrapper.findAll('.assistant-session').find((n) => n.text().includes('会话A'))!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('已拒绝')
  })

  it('附件上传期间忽略重复选择，loading 仅显示在上传会话', async () => {
    const sessionA = makeSession({ id: 'sess_a', title: '会话A' })
    const sessionB = makeSession({ id: 'sess_b', title: '会话B' })
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [sessionA, sessionB] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const createdAttachment = {
      id: 'att_new',
      session_id: 'sess_a',
      user_id: 'user_01',
      filename: 'new.txt',
      content_type: 'text/plain',
      size_bytes: 1,
      created_at: '2026-12-20T10:00:00+08:00'
    }
    let uploaded = false
    vi.mocked(listAssistantAttachments).mockReset()
    vi.mocked(listAssistantAttachments).mockImplementation(async (id) => ({
      items: id === 'sess_a' && uploaded ? [createdAttachment] : []
    }))
    let resolveCreate!: (value: typeof createdAttachment) => void
    vi.mocked(createAssistantAttachment).mockReset()
    vi.mocked(createAssistantAttachment).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve
        })
    )
    const wrapper = await mountView()
    const file = new File(['a'], 'new.txt', { type: 'text/plain' })
    Object.defineProperty(file, 'text', { value: () => Promise.resolve('a') })
    const input = wrapper.find('input.assistant-attachment-input')
    Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
    await input.trigger('change')
    await flushPromises()
    expect(createAssistantAttachment).toHaveBeenCalledTimes(1)
    expect(createAssistantAttachment).toHaveBeenCalledWith('sess_a', 'new.txt', 'a')
    const attachBtn = wrapper.findAll('button').find((b) => b.text().trim() === '附件')!
    expect(attachBtn.classes()).toContain('is-loading')
    expect(attachBtn.attributes('disabled')).toBeDefined()

    await wrapper.findAll('.assistant-session').find((n) => n.text().includes('会话B'))!.trigger('click')
    await flushPromises()
    const attachBtnB = wrapper.findAll('button').find((b) => b.text().trim() === '附件')!
    expect(attachBtnB.classes()).not.toContain('is-loading')
    expect(attachBtnB.attributes('disabled')).toBeDefined()
    Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
    await input.trigger('change')
    await flushPromises()
    expect(createAssistantAttachment).toHaveBeenCalledTimes(1)

    uploaded = true
    resolveCreate(createdAttachment)
    await flushPromises()
    await wrapper.findAll('.assistant-session').find((n) => n.text().includes('会话A'))!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('new.txt')
  })

  it('删除附件期间锁定关闭按钮，切换会话后不刷新新会话附件列表', async () => {
    const sessionA = makeSession({ id: 'sess_a', title: '会话A' })
    const sessionB = makeSession({ id: 'sess_b', title: '会话B' })
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [sessionA, sessionB] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const attA = {
      id: 'att_a',
      session_id: 'sess_a',
      user_id: 'user_01',
      filename: 'a.txt',
      content_type: 'text/plain',
      size_bytes: 1,
      created_at: '2026-12-20T10:00:00+08:00'
    }
    const attB = { ...attA, id: 'att_b', session_id: 'sess_b', filename: 'b.txt' }
    let deletedA = false
    let bCalls = 0
    vi.mocked(listAssistantAttachments).mockReset()
    vi.mocked(listAssistantAttachments).mockImplementation(async (id) => {
      if (id === 'sess_b') {
        bCalls++
        return { items: [attB] }
      }
      return { items: deletedA ? [] : [attA] }
    })
    let resolveDelete!: (value: { deleted: boolean }) => void
    vi.mocked(deleteAssistantAttachment).mockReset()
    vi.mocked(deleteAssistantAttachment).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDelete = resolve
        })
    )
    const wrapper = await mountView()
    expect(wrapper.text()).toContain('a.txt')
    await wrapper.find('.assistant-attachments .el-tag__close').trigger('click')
    await flushPromises()
    expect(deleteAssistantAttachment).toHaveBeenCalledWith('sess_a', 'att_a')
    expect(wrapper.findAll('.assistant-attachments .el-tag__close')).toHaveLength(0)

    await wrapper.findAll('.assistant-session').find((n) => n.text().includes('会话B'))!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('b.txt')
    const bCallsBefore = bCalls
    expect(wrapper.findAll('.assistant-attachments .el-tag__close')).toHaveLength(0)
    deletedA = true
    resolveDelete({ deleted: true })
    await flushPromises()
    expect(bCalls).toBe(bCallsBefore)
    expect(wrapper.findAll('.assistant-attachments .el-tag__close')).toHaveLength(1)

    await wrapper.findAll('.assistant-session').find((n) => n.text().includes('会话A'))!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('a.txt')
  })

  it('生成摘要 loading 只属发起会话，切走后禁用摘要且不重复请求，结果写回原会话', async () => {
    const sessionA = makeSession({ id: 'sess_a', title: '会话A' })
    const sessionB = makeSession({ id: 'sess_b', title: '会话B' })
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [sessionA, sessionB] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    let resolveSummary!: (value: AssistantSession) => void
    vi.mocked(summarizeAssistantSession).mockReset()
    vi.mocked(summarizeAssistantSession).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSummary = resolve
        })
    )
    const wrapper = await mountView()
    const summarizeA = wrapper.findAll('button').find((b) => b.text().trim() === '生成摘要')!
    await summarizeA.trigger('click')
    await flushPromises()
    expect(summarizeAssistantSession).toHaveBeenCalledWith('sess_a')
    expect(summarizeA.classes()).toContain('is-loading')

    await wrapper.findAll('.assistant-session').find((n) => n.text().includes('会话B'))!.trigger('click')
    await flushPromises()
    const summarizeB = wrapper.findAll('button').find((b) => b.text().trim() === '生成摘要')!
    expect(summarizeB.classes()).not.toContain('is-loading')
    expect(summarizeB.attributes('disabled')).toBeDefined()
    await summarizeB.trigger('click')
    await flushPromises()
    expect(summarizeAssistantSession).toHaveBeenCalledTimes(1)

    resolveSummary({ ...sessionA, summary: '已生成摘要内容' })
    await flushPromises()
    expect(wrapper.text()).not.toContain('已生成摘要内容')
    await wrapper.findAll('.assistant-session').find((n) => n.text().includes('会话A'))!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('已生成摘要内容')
    expect(wrapper.findAll('button').find((b) => b.text().trim() === '生成摘要')!.classes()).not.toContain('is-loading')
  })

  it('从有更早消息的会话新建会话后不继承旧分页状态，也不显示加载更早按钮', async () => {
    const oldSession = makeSession({ id: 'sess_old', title: '旧会话' })
    const newSession = makeSession({ id: 'sess_new', title: '新会话' })
    let created = false
    vi.mocked(listAssistantSessions).mockImplementation(async () => ({
      items: created ? [newSession, oldSession] : [oldSession]
    }))
    vi.mocked(listAssistantMessages).mockResolvedValue({
      items: [makeMessage({ id: 'm_old', content: '旧消息' })],
      has_more: true
    })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(createAssistantSession).mockReset()
    vi.mocked(createAssistantSession).mockImplementation(async () => {
      created = true
      return newSession
    })
    let handlers!: AssistantStreamHandlers
    let finish!: () => void
    vi.mocked(startAssistantRunStream).mockImplementation(
      (_id, _content, h) =>
        new Promise<void>((resolve) => {
          handlers = h
          finish = () => {
            h.onResult({
              run: {
                id: 'run_new_session',
                session_id: 'sess_new',
                user_id: 'user_01',
                status: 'done',
                model: 'py-agent',
                prompt_version: 'v1',
                input_tokens: 0,
                output_tokens: 0,
                started_at: '2026-12-01T10:00:00+08:00'
              },
              messages: [
                makeMessage({ id: 'msg_new_u', session_id: 'sess_new', content: '新问题' }),
                makeMessage({
                  id: 'msg_new_a',
                  session_id: 'sess_new',
                  role: 'assistant',
                  content: '新回答'
                })
              ]
            })
            resolve()
          }
        })
    )
    const wrapper = await mountView()
    expect(wrapper.findAll('button').some((b) => b.text().includes('加载更早消息'))).toBe(true)
    await wrapper.findAll('button').find((b) => b.text().trim() === '新建会话')!.trigger('click')
    await flushPromises()
    expect(wrapper.find('.assistant-main-head strong').text()).toContain('新会话')
    expect(wrapper.findAll('button').some((b) => b.text().includes('加载更早消息'))).toBe(false)

    await wrapper.find('textarea').setValue('新问题')
    await wrapper.findAll('button').find((b) => b.text().includes('发送'))!.trigger('click')
    await flushPromises()
    handlers.onDelta?.('新回答')
    await flushPromises()
    expect(wrapper.text()).toContain('新回答')
    expect(wrapper.findAll('button').some((b) => b.text().includes('加载更早消息'))).toBe(false)
    finish()
    await flushPromises()
    expect(wrapper.text()).toContain('新回答')
    expect(wrapper.findAll('button').some((b) => b.text().includes('加载更早消息'))).toBe(false)
  })

  it('新建会话请求在途时禁用发送且点击/回车不把草稿发到旧会话，创建完成后才可发送到新会话', async () => {
    const oldSession = makeSession({ id: 'sess_old', title: '旧会话' })
    const newSession = makeSession({ id: 'sess_new', title: '新会话' })
    let resolveCreate!: (session: ReturnType<typeof makeSession>) => void
    const pendingCreate = new Promise<ReturnType<typeof makeSession>>((resolve) => {
      resolveCreate = resolve
    })
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [oldSession] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [makeMessage({ content: '旧消息' })], has_more: false })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(createAssistantSession).mockReset().mockReturnValueOnce(pendingCreate)
    vi.mocked(startAssistantRunStream).mockResolvedValue(undefined)
    const wrapper = await mountView()
    expect(wrapper.find('.assistant-main-head').text()).toContain('旧会话')
    const sendButton = () => wrapper.findAll('button').find((b) => b.text().trim() === '发送')!
    void wrapper.findAll('button').find((b) => b.text().trim() === '新建会话')!.trigger('click')
    await flushPromises()
    await wrapper.find('textarea').setValue('不能发到旧会话')
    expect(sendButton().attributes('disabled')).toBeDefined()
    await sendButton().trigger('click')
    await wrapper.find('textarea').trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(startAssistantRunStream).not.toHaveBeenCalled()

    resolveCreate(newSession)
    await flushPromises()
    expect(wrapper.find('.assistant-main-head').text()).toContain('新会话')
    expect(sendButton().attributes('disabled')).toBeUndefined()
    await sendButton().trigger('click')
    await flushPromises()
    expect(startAssistantRunStream).toHaveBeenCalledWith('sess_new', '不能发到旧会话', expect.any(Object))
  })

  it('流式期间输入的下一个问题草稿在 result 到达时不被清空', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    let handlers!: AssistantStreamHandlers
    let finish!: () => void
    vi.mocked(startAssistantRunStream).mockImplementation(
      (_id, _content, h) =>
        new Promise<void>((resolve) => {
          handlers = h
          finish = () => {
            h.onResult({
              run: {
                id: 'run_draft',
                session_id: 'sess_01',
                user_id: 'user_01',
                status: 'done',
                model: 'py-agent',
                prompt_version: 'v1',
                input_tokens: 0,
                output_tokens: 0,
                started_at: '2026-12-01T10:00:00+08:00'
              },
              messages: [
                makeMessage({ id: 'msg_u', content: '第一问' }),
                makeMessage({ id: 'msg_a', role: 'assistant', content: '第一问的回答' })
              ]
            })
            resolve()
          }
        })
    )
    const wrapper = await mountView()
    const textarea = wrapper.find('textarea')
    await textarea.setValue('第一问')
    await wrapper.findAll('button').find((b) => b.text().includes('发送'))!.trigger('click')
    await flushPromises()
    await textarea.setValue('下一个问题的草稿')
    handlers.onDelta?.('第一问的回')
    await flushPromises()
    finish()
    await flushPromises()

    expect((wrapper.find('textarea').element as HTMLTextAreaElement).value).toBe('下一个问题的草稿')
    expect(wrapper.text()).toContain('第一问的回答')
  })

  it('SSE error 后重拉已持久化的本轮用户消息并移除流式占位', async () => {
    let errored = false
    vi.mocked(listAssistantSessions).mockReset()
    vi.mocked(listAssistantSessions).mockImplementation(async () => ({
      items: [makeSession({ title: errored ? '这次的问题' : '新会话' })]
    }))
    vi.mocked(listAssistantMessages).mockReset()
    vi.mocked(listAssistantMessages).mockImplementation(async () => ({
      items: errored
        ? [makeMessage({ id: 'm_old', content: '旧消息' }), makeMessage({ id: 'm_new', content: '这次的问题' })]
        : [makeMessage({ id: 'm_old', content: '旧消息' })],
      has_more: false
    }))
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockReset()
    vi.mocked(getAssistantUsage).mockImplementation(async () => ({
      date: '2026-12-01',
      runs: errored ? 1 : 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    }))
    let handlers!: AssistantStreamHandlers
    let resolveStream!: () => void
    vi.mocked(startAssistantRunStream).mockImplementation(
      (_id, _content, h) =>
        new Promise<void>((resolve) => {
          handlers = h
          resolveStream = resolve
        })
    )
    const wrapper = await mountView()
    await wrapper.find('textarea').setValue('这次的问题')
    await wrapper.findAll('button').find((b) => b.text().includes('发送'))!.trigger('click')
    await flushPromises()
    handlers.onDelta?.('部分回答')
    await flushPromises()
    expect(wrapper.text()).toContain('部分回答')

    errored = true
    handlers.onError?.('AI 服务暂时不可用')
    await flushPromises()
    expect(wrapper.text()).not.toContain('部分回答')
    expect(wrapper.text()).toContain('旧消息')
    expect(wrapper.text()).toContain('这次的问题')
    expect(wrapper.find('.assistant-session').text()).toContain('这次的问题')
    expect(wrapper.text()).toContain('今日用量 1/100')
    expect(getAssistantUsage).toHaveBeenCalledTimes(2)
    expect(vi.mocked(listAssistantSessions).mock.calls.length).toBeGreaterThanOrEqual(2)
    resolveStream()
    await flushPromises()
  })

  it('创建分享链接等待期间切到新会话：新会话创建按钮不显示 loading 且禁用', async () => {
    const sessionA = makeSession({ id: 'sess_a', title: '会话A' })
    const sessionB = makeSession({ id: 'sess_b', title: '会话B' })
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [sessionA, sessionB] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(listAssistantShares).mockReset()
    vi.mocked(listAssistantShares).mockResolvedValue({ items: [] })
    let resolveCreate!: (value: AssistantShare & { token: string }) => void
    vi.mocked(createAssistantShare).mockReset()
    vi.mocked(createAssistantShare).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve
        })
    )
    const wrapper = await mountView()
    const shareBtn = () => wrapper.findAll('button').find((b) => b.text().trim() === '分享')!
    await shareBtn().trigger('click')
    await flushPromises()
    await wrapper.findAll('button').find((b) => b.text().includes('创建链接'))!.trigger('click')
    await flushPromises()
    expect(createAssistantShare).toHaveBeenCalledWith('sess_a', 7)
    expect(wrapper.findAll('button').find((b) => b.text().includes('创建链接'))!.classes()).toContain('is-loading')

    await wrapper.findAll('.assistant-session').find((n) => n.text().includes('会话B'))!.trigger('click')
    await flushPromises()
    await shareBtn().trigger('click')
    await flushPromises()
    expect(listAssistantShares).toHaveBeenLastCalledWith('sess_b')
    const createBtnB = wrapper.findAll('button').find((b) => b.text().includes('创建链接'))!
    expect(createBtnB.classes()).not.toContain('is-loading')
    expect(createBtnB.attributes('disabled')).toBeDefined()
    await createBtnB.trigger('click')
    await flushPromises()
    expect(createAssistantShare).toHaveBeenCalledTimes(1)

    resolveCreate({ ...makeShare('sh_a', 'sess_a'), token: 'tok_old' })
    await flushPromises()
    expect(wrapper.find('.assistant-share-link').exists()).toBe(false)
  })

  it('撤销分享链接期间按钮 loading/disabled，重复点击不再发请求', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const share = makeShare('sh_01', 'sess_01')
    vi.mocked(listAssistantShares).mockReset()
    vi.mocked(listAssistantShares).mockResolvedValue({ items: [share] })
    let resolveRevoke!: (value: { revoked: boolean }) => void
    vi.mocked(revokeAssistantShare).mockReset()
    vi.mocked(revokeAssistantShare).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRevoke = resolve
        })
    )
    const wrapper = await mountView()
    await wrapper.findAll('button').find((b) => b.text().trim() === '分享')!.trigger('click')
    await flushPromises()
    const revokeBtn = wrapper.findAll('button').find((b) => b.text().trim() === '撤销')!
    await revokeBtn.trigger('click')
    await flushPromises()
    expect(revokeAssistantShare).toHaveBeenCalledTimes(1)
    expect(revokeBtn.classes()).toContain('is-loading')
    expect(revokeBtn.attributes('disabled')).toBeDefined()
    await revokeBtn.trigger('click')
    await flushPromises()
    expect(revokeAssistantShare).toHaveBeenCalledTimes(1)
    resolveRevoke({ revoked: true })
    await flushPromises()
    const revokeBtnAfter = wrapper.findAll('button').find((b) => b.text().trim() === '撤销')!
    expect(revokeBtnAfter.classes()).not.toContain('is-loading')
  })

  it('管理员批准工具调用后刷新健康度统计', async () => {
    const pendingTool = makeAdminCall('tc_stats', 'propose_log_entry')
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    let approved = false
    vi.mocked(listAssistantToolCalls).mockReset()
    vi.mocked(listAssistantToolCalls).mockImplementation(async () => ({
      items: [{ ...pendingTool, status: approved ? 'approved' : 'pending_approval' }]
    }))
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(getAssistantStats).mockReset()
    vi.mocked(getAssistantStats).mockImplementation(async () => ({
      window_days: 7,
      sessions: 1,
      active_sessions: 1,
      project_sessions: 0,
      runs: 0,
      failed_runs: 0,
      avg_run_duration_ms: 0,
      pending_tool_calls: approved ? 0 : 1,
      approved_tool_calls: approved ? 1 : 0,
      rejected_tool_calls: 0,
      failed_tool_calls: 0,
      expired_tool_calls: 0,
      input_tokens: 0,
      output_tokens: 0
    }))
    let resolveApprove!: (value: AssistantToolCall) => void
    vi.mocked(approveAssistantToolCall).mockReset()
    vi.mocked(approveAssistantToolCall).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveApprove = resolve
        })
    )
    const wrapper = await mountView('admin')
    expect(wrapper.text()).toContain('待审批 1')
    expect(getAssistantStats).toHaveBeenCalledTimes(1)
    await wrapper.findAll('button').find((b) => b.text().trim() === '批准')!.trigger('click')
    await flushPromises()
    approved = true
    resolveApprove({ ...pendingTool, status: 'approved' })
    await flushPromises()
    expect(getAssistantStats).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('待审批 0')
    expect(wrapper.text()).toContain('已批准')
  })

  it('run 结束后刷新工具调用，新建的待审批工具立即可见', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    let runFinished = false
    vi.mocked(listAssistantToolCalls).mockReset()
    vi.mocked(listAssistantToolCalls).mockImplementation(async () => ({
      items: runFinished ? [makeAdminCall('tc_run', 'propose_log_entry')] : []
    }))
    let finish!: () => void
    vi.mocked(startAssistantRunStream).mockImplementation(
      (_id, _content, h) =>
        new Promise<void>((resolve) => {
          finish = () => {
            runFinished = true
            h.onResult({
              run: {
                id: 'run_tools',
                session_id: 'sess_01',
                user_id: 'user_01',
                status: 'done',
                model: 'py-agent',
                prompt_version: 'v1',
                input_tokens: 0,
                output_tokens: 0,
                started_at: '2026-12-01T10:00:00+08:00'
              },
              messages: [
                makeMessage({ id: 'msg_u', content: '帮我提一条日志' }),
                makeMessage({ id: 'msg_a', role: 'assistant', content: '已提交审批' })
              ]
            })
            resolve()
          }
        })
    )
    const wrapper = await mountView('admin')
    expect(wrapper.find('.assistant-toolcalls').exists()).toBe(false)
    await wrapper.find('textarea').setValue('帮我提一条日志')
    await wrapper.findAll('button').find((b) => b.text().includes('发送'))!.trigger('click')
    await flushPromises()
    finish()
    await flushPromises()

    expect(listAssistantToolCalls).toHaveBeenCalledTimes(2)
    const panel = wrapper.find('.assistant-toolcalls')
    expect(panel.exists()).toBe(true)
    expect(panel.text()).toContain('propose_log_entry')
    expect(panel.text()).toContain('待审批')
    expect(panel.findAll('button').some((b) => b.text().trim() === '批准')).toBe(true)
  })

  it('SSE 在 result/error 之前提前关闭时清理流式占位并重拉持久化消息', async () => {
    let ended = false
    vi.mocked(listAssistantSessions).mockReset()
    vi.mocked(listAssistantSessions).mockImplementation(async () => ({
      items: [makeSession({ title: ended ? '这次的问题' : '新会话' })]
    }))
    vi.mocked(listAssistantMessages).mockReset()
    vi.mocked(listAssistantMessages).mockImplementation(async () => ({
      items: ended
        ? [makeMessage({ id: 'm_old', content: '旧消息' }), makeMessage({ id: 'm_new', content: '这次的问题' })]
        : [makeMessage({ id: 'm_old', content: '旧消息' })]
    }))
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockReset()
    vi.mocked(getAssistantUsage).mockImplementation(async () => ({
      date: '2026-12-01',
      runs: ended ? 1 : 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    }))
    vi.mocked(startAssistantRunStream).mockImplementation(async (_id, _content, handlers) => {
      handlers.onDelta?.('半截回答')
      ended = true
      // 连接正常返回但从未发送 result / error（等价于对端提前关闭 SSE）
    })
    const wrapper = await mountView()
    await wrapper.find('textarea').setValue('这次的问题')
    await wrapper.findAll('button').find((b) => b.text().includes('发送'))!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).not.toContain('半截回答')
    expect(wrapper.text()).toContain('旧消息')
    expect(wrapper.text()).toContain('这次的问题')
    expect(listAssistantMessages).toHaveBeenCalledTimes(2)
    expect((wrapper.find('textarea').element as HTMLTextAreaElement).value).toBe('这次的问题')
    expect(wrapper.find('.assistant-session').text()).toContain('这次的问题')
    expect(wrapper.text()).toContain('今日用量 1/100')
    expect(getAssistantUsage).toHaveBeenCalledTimes(2)
  })

  it('流式请求网络异常时清理占位并重拉消息、刷新用量与标题', async () => {
    let failed = false
    vi.mocked(listAssistantSessions).mockReset()
    vi.mocked(listAssistantSessions).mockImplementation(async () => ({
      items: [makeSession({ title: failed ? '网络失败的问题' : '新会话' })]
    }))
    vi.mocked(listAssistantMessages).mockReset()
    vi.mocked(listAssistantMessages).mockImplementation(async () => ({
      items: failed
        ? [makeMessage({ id: 'm_old', content: '旧消息' }), makeMessage({ id: 'm_new', content: '网络失败的问题' })]
        : [makeMessage({ id: 'm_old', content: '旧消息' })]
    }))
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockReset()
    vi.mocked(getAssistantUsage).mockImplementation(async () => ({
      date: '2026-12-01',
      runs: failed ? 1 : 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    }))
    vi.mocked(startAssistantRunStream).mockImplementation(async (_id, _content, handlers) => {
      handlers.onDelta?.('半截回答')
      failed = true
      throw new Error('network down')
    })
    const wrapper = await mountView()
    await wrapper.find('textarea').setValue('网络失败的问题')
    await wrapper.findAll('button').find((b) => b.text().includes('发送'))!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).not.toContain('半截回答')
    expect(wrapper.text()).toContain('旧消息')
    expect(wrapper.text()).toContain('网络失败的问题')
    expect(listAssistantMessages).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.assistant-session').text()).toContain('网络失败的问题')
    expect(wrapper.text()).toContain('今日用量 1/100')
    expect(getAssistantUsage).toHaveBeenCalledTimes(2)
    expect((wrapper.find('textarea').element as HTMLTextAreaElement).value).toBe('网络失败的问题')
  })

  it('附件上传期间禁止发送：按钮 disabled 且 Ctrl+Enter 不启动 run；上传完成后恢复', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const createdAttachment = {
      id: 'att_01',
      session_id: 'sess_01',
      user_id: 'user_01',
      filename: 'ref.txt',
      content_type: 'text/plain',
      size_bytes: 1,
      created_at: '2026-12-21T10:00:00+08:00'
    }
    let uploaded = false
    vi.mocked(listAssistantAttachments).mockReset()
    vi.mocked(listAssistantAttachments).mockImplementation(async () => ({
      items: uploaded ? [createdAttachment] : []
    }))
    let resolveCreate!: (value: typeof createdAttachment) => void
    vi.mocked(createAssistantAttachment).mockReset()
    vi.mocked(createAssistantAttachment).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve
        })
    )
    vi.mocked(startAssistantRunStream).mockImplementation(() => new Promise<void>(() => {}))
    const wrapper = await mountView()
    const textarea = wrapper.find('textarea')
    await textarea.setValue('请结合附件回答')
    const file = new File(['a'], 'ref.txt', { type: 'text/plain' })
    Object.defineProperty(file, 'text', { value: () => Promise.resolve('a') })
    const input = wrapper.find('input.assistant-attachment-input')
    Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
    await input.trigger('change')
    await flushPromises()

    const sendBtn = wrapper.findAll('button').find((b) => b.text().trim() === '发送')!
    expect(sendBtn.attributes('disabled')).toBeDefined()
    await textarea.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(startAssistantRunStream).not.toHaveBeenCalled()

    uploaded = true
    resolveCreate(createdAttachment)
    await flushPromises()
    const sendBtnAfter = wrapper.findAll('button').find((b) => b.text().trim() === '发送')!
    expect(sendBtnAfter.attributes('disabled')).toBeUndefined()
    await sendBtnAfter.trigger('click')
    await flushPromises()
    expect(startAssistantRunStream).toHaveBeenCalledTimes(1)
  })

  it('搜索命中且当前会话不在结果中时自动选中首个命中并加载其消息', async () => {
    const initial = makeSession({ id: 'sess_initial', title: '初始会话' })
    const hit = makeSession({ id: 'sess_hit', title: '命中会话' })
    vi.mocked(listAssistantSessions).mockImplementation(async (params = {}) => ({
      items: params.q === '命中' ? [hit] : [initial, hit]
    }))
    vi.mocked(listAssistantMessages).mockImplementation(async (id) => ({
      items: [makeMessage({ id: `m_${id}`, session_id: id, content: `${id} 的消息` })]
    }))
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const wrapper = await mountView()
    expect(wrapper.find('.assistant-main-head').text()).toContain('初始会话')
    expect(wrapper.text()).toContain('sess_initial 的消息')

    const input = wrapper.find('.assistant-search input')
    await input.setValue('命中')
    await input.trigger('keyup.enter')
    await flushPromises()
    expect(listAssistantSessions).toHaveBeenLastCalledWith({
      status: 'active',
      q: '命中',
      limit: 50,
      offset: 0
    })
    expect(wrapper.find('.assistant-main-head').text()).toContain('命中会话')
    expect(wrapper.text()).toContain('sess_hit 的消息')
    expect(listAssistantMessages).toHaveBeenLastCalledWith('sess_hit', { limit: 100 })
    expect(wrapper.find('.assistant-placeholder').exists()).toBe(false)

    await input.setValue('')
    await input.trigger('keyup.enter')
    await flushPromises()
    expect(wrapper.find('.assistant-main-head').text()).toContain('命中会话')
    expect(wrapper.text()).toContain('sess_hit 的消息')
  })

  it('显示已归档时新建会话会切回活跃列表并保持新会话选中', async () => {
    const activeExisting = makeSession({ id: 'sess_active', title: '活跃会话' })
    const archived = makeSession({ id: 'sess_archived', title: '已归档会话', status: 'archived' })
    const created = makeSession({ id: 'sess_created', title: '新会话', status: 'active' })
    let createdFlag = false
    vi.mocked(listAssistantSessions).mockImplementation(async (params = {}) => ({
      items:
        params.status === 'archived'
          ? [archived]
          : createdFlag
            ? [created, activeExisting]
            : [activeExisting]
    }))
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(createAssistantSession).mockReset()
    vi.mocked(createAssistantSession).mockImplementation(async () => {
      createdFlag = true
      return created
    })
    const wrapper = await mountView()
    expect(wrapper.find('.assistant-main-head').text()).toContain('活跃会话')

    const archivedToggle = wrapper.find('.assistant-archived-toggle input')
    await archivedToggle.setValue(true)
    await flushPromises()
    expect(listAssistantSessions).toHaveBeenLastCalledWith({
      status: 'archived',
      q: '',
      limit: 50,
      offset: 0
    })
    expect(wrapper.find('.assistant-session').text()).toContain('已归档会话')

    await wrapper.findAll('button').find((b) => b.text().trim() === '新建会话')!.trigger('click')
    await flushPromises()
    expect(createAssistantSession).toHaveBeenCalledWith('', '')
    expect((wrapper.find('.assistant-archived-toggle input').element as HTMLInputElement).checked).toBe(false)
    expect(listAssistantSessions).toHaveBeenLastCalledWith({
      status: 'active',
      q: '',
      limit: 50,
      offset: 0
    })
    expect(wrapper.find('.assistant-main-head').text()).toContain('新会话')
    expect(wrapper.find('.assistant-placeholder').exists()).toBe(false)
    const items = wrapper.findAll('.assistant-session')
    expect(items).toHaveLength(2)
    expect(items[0].classes()).toContain('active')
    expect(items[0].text()).toContain('新会话')
  })

  it('搜索过滤下新建会话会清空搜索并拉回包含新会话的完整活跃列表', async () => {
    const activeExisting = makeSession({ id: 'sess_active', title: '活跃会话' })
    const created = makeSession({ id: 'sess_created', title: '新会话', status: 'active' })
    let createdFlag = false
    vi.mocked(listAssistantSessions).mockImplementation(async (params = {}) => ({
      items:
        params.q === '筛选'
          ? [activeExisting]
          : createdFlag
            ? [created, activeExisting]
            : [activeExisting]
    }))
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(createAssistantSession).mockReset()
    vi.mocked(createAssistantSession).mockImplementation(async () => {
      createdFlag = true
      return created
    })
    const wrapper = await mountView()
    const searchInput = wrapper.find('.assistant-search input')
    await searchInput.setValue('筛选')
    await searchInput.trigger('keyup.enter')
    await flushPromises()
    expect(listAssistantSessions).toHaveBeenLastCalledWith({
      status: 'active',
      q: '筛选',
      limit: 50,
      offset: 0
    })

    await wrapper.findAll('button').find((b) => b.text().trim() === '新建会话')!.trigger('click')
    await flushPromises()
    expect((wrapper.find('.assistant-search input').element as HTMLInputElement).value).toBe('')
    expect(listAssistantSessions).toHaveBeenLastCalledWith({
      status: 'active',
      q: '',
      limit: 50,
      offset: 0
    })
    expect(wrapper.find('.assistant-main-head').text()).toContain('新会话')
    expect(wrapper.find('.assistant-placeholder').exists()).toBe(false)
    const items = wrapper.findAll('.assistant-session')
    expect(items).toHaveLength(2)
    expect(items[0].classes()).toContain('active')
    expect(items[0].text()).toContain('新会话')
  })

  it('配额用尽但服务端已跨日重置时，Ctrl+Enter 先重拉用量再发送', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    const baseUsage = {
      date: '2026-12-21',
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    }
    vi.mocked(getAssistantUsage).mockReset()
    vi.mocked(getAssistantUsage)
      .mockResolvedValueOnce({ ...baseUsage, date: '2026-12-20', runs: 100 })
      .mockResolvedValue({ ...baseUsage, date: '2026-12-21', runs: 0 })
    vi.mocked(startAssistantRunStream).mockImplementation(() => new Promise<void>(() => {}))
    const wrapper = await mountView()
    const textarea = wrapper.find('textarea')
    await textarea.setValue('新的一天还能问吗')
    expect(wrapper.findAll('button').find((b) => b.text().includes('发送'))!.attributes('disabled')).toBeDefined()

    await textarea.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(getAssistantUsage).toHaveBeenCalledTimes(2)
    expect(startAssistantRunStream).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('今日用量 0/100')
  })

  it('窗口重新获得焦点时刷新用量，跨日解除发送按钮禁用', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    const baseUsage = {
      date: '2026-12-21',
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    }
    vi.mocked(getAssistantUsage).mockReset()
    vi.mocked(getAssistantUsage)
      .mockResolvedValueOnce({ ...baseUsage, date: '2026-12-20', runs: 100 })
      .mockResolvedValue({ ...baseUsage, date: '2026-12-21', runs: 0 })
    const wrapper = await mountView()
    await wrapper.find('textarea').setValue('新的一天还能问吗')
    const sendBtn = () => wrapper.findAll('button').find((b) => b.text().includes('发送'))!
    expect(sendBtn().attributes('disabled')).toBeDefined()

    // 同一测试进程里先前挂载的 wrapper 未卸载，focus 也会触发它们注册的监听；这里只验证本次刷新生效
    vi.mocked(getAssistantUsage).mockClear()
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(getAssistantUsage).toHaveBeenCalled()
    expect(wrapper.text()).toContain('今日用量 0/100')
    expect(sendBtn().attributes('disabled')).toBeUndefined()
  })

  it('配额重校验期间切换会话：旧会话的待发内容不会继续发送', async () => {
    const sessionA = makeSession({ id: 'sess_a', title: '会话A' })
    const sessionB = makeSession({ id: 'sess_b', title: '会话B' })
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [sessionA, sessionB] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    const baseUsage = {
      date: '2026-12-21',
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    }
    let resolveUsage!: (value: Awaited<ReturnType<typeof getAssistantUsage>>) => void
    vi.mocked(getAssistantUsage).mockReset()
    vi.mocked(getAssistantUsage)
      .mockResolvedValueOnce({ ...baseUsage, date: '2026-12-20', runs: 100 })
      .mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveUsage = resolve
          })
      )
    vi.mocked(startAssistantRunStream).mockImplementation(() => new Promise<void>(() => {}))
    const wrapper = await mountView()
    const textarea = wrapper.find('textarea')
    await textarea.setValue('A会话的问题')
    await textarea.trigger('keydown', { key: 'Enter', ctrlKey: true })
    await flushPromises()
    expect(getAssistantUsage).toHaveBeenCalledTimes(2)

    await wrapper.findAll('.assistant-session').find((n) => n.text().includes('会话B'))!.trigger('click')
    await flushPromises()
    resolveUsage({ ...baseUsage, runs: 0 })
    await flushPromises()
    expect(startAssistantRunStream).not.toHaveBeenCalled()
    expect(wrapper.find('.assistant-main-head').text()).toContain('会话B')
  })

  it('输入搜索词但未回车时加载更多仍使用已应用的搜索条件', async () => {
    const first = Array.from({ length: 50 }, (_, i) => makeSession({ id: `s_${i}`, title: `旧会话-${i}` }))
    const more = makeSession({ id: 's_50', title: '旧会话-50' })
    vi.mocked(listAssistantSessions).mockImplementation(async (params = {}) => {
      if (params.q === '未提交') return { items: [] }
      if ((params.offset ?? 0) > 0) return { items: [more] }
      return { items: first }
    })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const wrapper = await mountView()
    const input = wrapper.find('.assistant-search input')
    await input.setValue('未提交')
    await wrapper.findAll('button').find((b) => b.text().includes('加载更多会话'))!.trigger('click')
    await flushPromises()

    expect(listAssistantSessions).toHaveBeenLastCalledWith({
      status: 'active',
      q: '',
      limit: 50,
      offset: 50
    })
    expect(wrapper.findAll('.assistant-session')).toHaveLength(51)
    expect(wrapper.text()).toContain('旧会话-50')
  })

  it('非安全上下文无 navigator.clipboard 时复制回答退回 execCommand 并清理临时节点', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({
      items: [makeMessage({ id: 'm_fallback', role: 'assistant', content: '局域网也能复制这段回答' })]
    })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    const execCommand = vi.fn().mockReturnValue(true)
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true })
    const wrapper = await mountView()
    const copyBtn = wrapper.findAll('button').find((b) => b.text().includes('复制回答'))!
    await copyBtn.trigger('click')
    await flushPromises()
    expect(execCommand).toHaveBeenCalledWith('copy')
    // 复制用的临时 textarea 已从 document.body 移除
    expect(document.querySelectorAll('body > textarea')).toHaveLength(0)
  })

  it('消息角色行显示持久化发送时间', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({
      items: [makeMessage({ id: 'm_time', role: 'assistant', content: '带时间的回答', created_at: '2026-12-01T10:00:00+08:00' })]
    })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const wrapper = await mountView()
    const expected = formatDateTime('2026-12-01T10:00:00+08:00')
    expect(wrapper.find('.assistant-message-role').text()).toContain(expected)
    expect(wrapper.find('.assistant-message-time').text()).toContain(expected)
  })

  it('onResult 之后连接再抛错不会误报失败或覆盖已合并的消息', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(startAssistantRunStream).mockImplementation(async (_id, _content, handlers) => {
      handlers.onResult({
        run: {
          id: 'run_result_then_reset',
          session_id: 'sess_01',
          user_id: 'user_01',
          status: 'done',
          model: 'py-agent',
          prompt_version: 'v1',
          input_tokens: 0,
          output_tokens: 0,
          started_at: '2026-12-01T10:00:00+08:00'
        },
        messages: [
          makeMessage({ id: 'm_u', content: '收到的最终问题' }),
          makeMessage({ id: 'm_a', role: 'assistant', content: '已成功保存的最终回答' })
        ]
      })
      throw new Error('connection reset after result')
    })
    const wrapper = await mountView()
    await wrapper.find('textarea').setValue('收到的最终问题')
    await wrapper.findAll('button').find((b) => b.text().includes('发送'))!.trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('已成功保存的最终回答')
    expect(listAssistantMessages).toHaveBeenCalledTimes(1)
  })

  it('导出会话：临时下载链接挂载后点击并清理，object URL 延后释放', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(exportAssistantSession).mockReset()
    vi.mocked(exportAssistantSession).mockResolvedValue('# 导出内容')
    const originalCreate = URL.createObjectURL
    const originalRevoke = URL.revokeObjectURL
    const createObjectURL = vi.fn().mockReturnValue('blob:assistant-export')
    const revokeObjectURL = vi.fn()
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true })
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true })
    let anchorAttached = false
    let anchorHref = ''
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      anchorAttached = document.querySelector('a[download="assistant-sess_01.md"]') === this
      anchorHref = this.href
    })
    try {
      const wrapper = await mountView()
      vi.useFakeTimers()
      const exportBtn = wrapper.findAll('button').find((b) => b.text().trim() === '导出')!
      void exportBtn.trigger('click')
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
      expect(exportAssistantSession).toHaveBeenCalledWith('sess_01')
      expect(createObjectURL).toHaveBeenCalledTimes(1)
      expect(clickSpy).toHaveBeenCalledTimes(1)
      expect(anchorAttached).toBe(true)
      expect(anchorHref).toBe('blob:assistant-export')
      expect(document.querySelectorAll('a[download]')).toHaveLength(0)
      expect(revokeObjectURL).not.toHaveBeenCalled()
      vi.advanceTimersByTime(999)
      expect(revokeObjectURL).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:assistant-export')
    } finally {
      vi.useRealTimers()
      if (originalCreate) Object.defineProperty(URL, 'createObjectURL', { value: originalCreate, configurable: true })
      else delete (URL as unknown as Record<string, unknown>).createObjectURL
      if (originalRevoke) Object.defineProperty(URL, 'revokeObjectURL', { value: originalRevoke, configurable: true })
      else delete (URL as unknown as Record<string, unknown>).revokeObjectURL
    }
  })

  it('停止请求失败但 run 已先自然结束时，不再误报停止生成失败', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    let handlers!: AssistantStreamHandlers
    let resolveStream!: () => void
    vi.mocked(startAssistantRunStream).mockImplementation(
      (_id, _content, h) =>
        new Promise<void>((resolve) => {
          handlers = h
          resolveStream = resolve
        })
    )
    let rejectCancel!: (err: Error) => void
    vi.mocked(cancelAssistantRun).mockReset()
    vi.mocked(cancelAssistantRun).mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectCancel = reject
        })
    )
    const errorSpy = vi.spyOn(ElMessage, 'error').mockImplementation(() => ({ close: () => {} }) as never)
    const wrapper = await mountView()
    await wrapper.find('textarea').setValue('问题')
    await wrapper.findAll('button').find((b) => b.text().includes('发送'))!.trigger('click')
    await flushPromises()
    handlers.onRun?.('run_race')
    await flushPromises()
    const stopBtn = wrapper.findAll('button').find((b) => b.text().includes('停止'))!
    await stopBtn.trigger('click')
    await flushPromises()
    expect(cancelAssistantRun).toHaveBeenCalledWith('sess_01', 'run_race')

    handlers.onResult({
      run: {
        id: 'run_race',
        session_id: 'sess_01',
        user_id: 'user_01',
        status: 'done',
        model: 'py-agent',
        prompt_version: 'v1',
        input_tokens: 0,
        output_tokens: 0,
        started_at: '2026-12-01T10:00:00+08:00'
      },
      messages: [
        makeMessage({ id: 'm_done', role: 'assistant', content: '自然完成的回答' }),
      ]
    })
    await flushPromises()
    errorSpy.mockClear()
    rejectCancel(new Error('run already finished'))
    await flushPromises()
    resolveStream()
    await flushPromises()
    expect(errorSpy).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('自然完成的回答')
  })

  it('停止接口返回 400（run 已不在运行）时不误报停止失败，等待 result 正常收尾', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    let handlers!: AssistantStreamHandlers
    let resolveStream!: () => void
    vi.mocked(startAssistantRunStream).mockImplementation(
      (_id, _content, h) =>
        new Promise<void>((resolve) => {
          handlers = h
          resolveStream = resolve
        })
    )
    vi.mocked(cancelAssistantRun).mockReset()
    vi.mocked(cancelAssistantRun).mockRejectedValue(
      new ApiError('参数不合法', 'unknown', { status: 400 })
    )
    const errorSpy = vi.spyOn(ElMessage, 'error').mockImplementation(() => ({ close: () => {} }) as never)
    const wrapper = await mountView()
    await wrapper.find('textarea').setValue('问题')
    await wrapper.findAll('button').find((b) => b.text().includes('发送'))!.trigger('click')
    await flushPromises()
    handlers.onRun?.('run_ending')
    await flushPromises()
    const stopBtn = wrapper.findAll('button').find((b) => b.text().includes('停止'))!
    errorSpy.mockClear()
    await stopBtn.trigger('click')
    await flushPromises()
    expect(cancelAssistantRun).toHaveBeenCalledWith('sess_01', 'run_ending')
    expect(errorSpy).not.toHaveBeenCalled()

    handlers.onResult({
      run: {
        id: 'run_ending',
        session_id: 'sess_01',
        user_id: 'user_01',
        status: 'done',
        model: 'py-agent',
        prompt_version: 'v1',
        input_tokens: 0,
        output_tokens: 0,
        started_at: '2026-12-01T10:00:00+08:00'
      },
      messages: [makeMessage({ id: 'm_ending', role: 'assistant', content: '自然完成收尾' })]
    })
    await flushPromises()
    resolveStream()
    await flushPromises()
    expect(wrapper.text()).toContain('自然完成收尾')
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('输入区提示反映 AI 运行时已接入（不再显示尚未接入的旧文案）', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const wrapper = await mountView()
    expect(wrapper.text()).toContain('AI 回复由模型生成，请核对重要信息；写操作需人工审批。')
    expect(wrapper.text()).not.toContain('AI 回复运行时尚未接入')
  })

  it('消息首屏加载失败显示错误态与重试按钮，重试成功后渲染消息', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockReset()
    vi.mocked(listAssistantMessages)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ items: [makeMessage({ id: 'm_retry', content: '重试后加载的消息' })] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const wrapper = await mountView()
    await flushPromises()
    expect(wrapper.find('.el-empty__description').text()).toContain('消息加载失败')
    expect(wrapper.text()).not.toContain('还没有消息')
    const retry = wrapper.findAll('button').find((b) => b.text().trim() === '重试')!
    expect(retry).toBeTruthy()
    await retry.trigger('click')
    await flushPromises()
    expect(listAssistantMessages).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('重试后加载的消息')
    expect(wrapper.find('.el-empty__description').exists()).toBe(false)
  })

  it('已有消息时重载失败保留旧消息并显示行内错误与重试，重试成功后清除错误', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    let messageCalls = 0
    vi.mocked(listAssistantMessages).mockReset()
    vi.mocked(listAssistantMessages).mockImplementation(async () => {
      messageCalls++
      if (messageCalls === 1) return { items: [makeMessage({ id: 'm_old', content: '旧消息仍在' })] }
      if (messageCalls === 2) throw new Error('boom')
      return {
        items: [
          makeMessage({ id: 'm_old', content: '旧消息仍在' }),
          makeMessage({ id: 'm_recovered', content: '重试恢复的消息' })
        ]
      }
    })
    let handlers!: AssistantStreamHandlers
    let resolveStream!: () => void
    vi.mocked(startAssistantRunStream).mockImplementation(
      (_id, _content, h) =>
        new Promise<void>((resolve) => {
          handlers = h
          resolveStream = resolve
        })
    )
    const wrapper = await mountView()
    await flushPromises()
    expect(wrapper.text()).toContain('旧消息仍在')
    await wrapper.find('textarea').setValue('再次提问')
    await wrapper.findAll('button').find((b) => b.text().includes('发送'))!.trigger('click')
    await flushPromises()
    handlers.onRun?.('run_reload')
    handlers.onError?.('AI 服务暂时不可用')
    await flushPromises()
    expect(messageCalls).toBe(2)
    expect(wrapper.text()).toContain('旧消息仍在')
    expect(wrapper.text()).toContain('消息加载失败')
    expect(wrapper.find('.assistant-messages-error').exists()).toBe(true)
    expect(wrapper.find('.assistant-messages-error').attributes('role')).toBe('alert')
    expect(wrapper.find('.assistant-messages .assistant-inline-error').exists()).toBe(false)
    const retry = wrapper.findAll('button').find((b) => b.text().trim() === '重试')!
    expect(retry).toBeTruthy()
    await retry.trigger('click')
    await flushPromises()
    expect(messageCalls).toBe(3)
    expect(wrapper.text()).toContain('重试恢复的消息')
    expect(wrapper.text()).not.toContain('消息加载失败')
    resolveStream()
    await flushPromises()
  })

  it('工具调用加载失败显示行内错误与重试，重试成功后显示工具并清除错误', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(listAssistantToolCalls).mockReset()
    vi.mocked(listAssistantToolCalls)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ items: [makeAdminCall('tc_retry', 'search_my_sessions')] })
    const wrapper = await mountView()
    await flushPromises()
    expect(wrapper.text()).toContain('加载工具调用失败')
    const retry = wrapper.findAll('button').find((b) => b.text().trim() === '重试')!
    await retry.trigger('click')
    await flushPromises()
    expect(listAssistantToolCalls).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.assistant-toolcalls').text()).toContain('search_my_sessions')
    expect(wrapper.text()).not.toContain('加载工具调用失败')
  })

  it('附件列表加载失败显示行内错误与重试，重试成功后显示附件并清除错误', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const attachment = {
      id: 'att_retry',
      session_id: 'sess_01',
      user_id: 'user_01',
      filename: 'notes-retry.txt',
      content_type: 'text/plain',
      size_bytes: 5,
      created_at: '2026-12-01T10:00:00+08:00'
    }
    vi.mocked(listAssistantAttachments).mockReset()
    vi.mocked(listAssistantAttachments)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ items: [attachment] })
    const wrapper = await mountView()
    await flushPromises()
    expect(wrapper.text()).toContain('加载附件失败')
    const retry = wrapper.findAll('button').find((b) => b.text().trim() === '重试')!
    await retry.trigger('click')
    await flushPromises()
    expect(listAssistantAttachments).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('notes-retry.txt')
    expect(wrapper.text()).not.toContain('加载附件失败')
  })

  it('管理员跨用户调用列表加载失败显示错误态与重试，重试成功后恢复表格', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(listAdminAssistantToolCalls).mockReset()
    vi.mocked(listAdminAssistantToolCalls)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ items: [makeAdminCall('tc_admin_retry', 'search_my_sessions', 'sess_01')] })
    const wrapper = await mountView('admin')
    await wrapper.findAll('button').find((b) => b.text().includes('跨用户工具调用'))!.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('加载工具调用失败')
    expect(wrapper.text()).not.toContain('暂无调用记录')
    const retry = wrapper.findAll('button').find((b) => b.text().trim() === '重试')!
    expect(retry).toBeTruthy()
    await retry.trigger('click')
    await flushPromises()
    expect(listAdminAssistantToolCalls).toHaveBeenCalledTimes(2)
    expect(wrapper.findAll('.el-table__row').length).toBeGreaterThan(0)
    expect(wrapper.text()).not.toContain('加载工具调用失败')
  })

  it('管理员健康度加载失败显示行内错误与重试，重试成功后恢复面板', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(getAssistantStats).mockReset()
    vi.mocked(getAssistantStats)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({
        window_days: 7,
        sessions: 5,
        active_sessions: 2,
        project_sessions: 1,
        runs: 9,
        failed_runs: 1,
        avg_run_duration_ms: 6400,
        pending_tool_calls: 3,
        approved_tool_calls: 2,
        rejected_tool_calls: 1,
        failed_tool_calls: 0,
        expired_tool_calls: 4,
        input_tokens: 1200,
        output_tokens: 3400
      })
    const wrapper = await mountView('admin')
    await flushPromises()
    expect(wrapper.text()).toContain('加载健康度失败')
    expect(wrapper.text()).not.toContain('近 7 天健康度（管理员）')
    const retry = wrapper.findAll('button').find((b) => b.text().trim() === '重试')!
    expect(retry).toBeTruthy()
    await retry.trigger('click')
    await flushPromises()
    expect(getAssistantStats).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('近 7 天健康度（管理员）')
    expect(wrapper.text()).toContain('待审批 3')
    expect(wrapper.text()).not.toContain('加载健康度失败')
  })

  it('今日用量加载失败显示行内错误与重试，重试成功后恢复用量显示', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockReset()
    vi.mocked(getAssistantUsage)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({
        date: '2026-12-01',
        runs: 3,
        input_tokens: 500,
        output_tokens: 1200,
        tool_calls: 2,
        run_limit: 100
      })
    const wrapper = await mountView()
    await flushPromises()
    expect(wrapper.text()).toContain('加载今日用量失败')
    expect(wrapper.text()).not.toContain('今日用量 3/100')
    const retry = wrapper.findAll('button').find((b) => b.text().trim() === '重试')!
    expect(retry).toBeTruthy()
    await retry.trigger('click')
    await flushPromises()
    expect(getAssistantUsage).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('今日用量 3/100')
    expect(wrapper.text()).toContain('Token 入 500 / 出 1200')
    expect(wrapper.text()).not.toContain('加载今日用量失败')
  })

  it('项目列表加载失败显示行内错误与重试，重试成功后清除错误', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(listProjects).mockReset()
    vi.mocked(listProjects)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce([{ id: 'p_retry', name: '重试后的项目', short_name: '重试后的项目' } as never])
    const wrapper = await mountView()
    await flushPromises()
    expect(wrapper.text()).toContain('加载项目列表失败')
    const retry = wrapper.findAll('button').find((b) => b.text().trim() === '重试')!
    expect(retry).toBeTruthy()
    await retry.trigger('click')
    await flushPromises()
    expect(listProjects).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).not.toContain('加载项目列表失败')
  })

  it('分享弹窗保持打开跨过过期时间后自动显示已过期并隐藏撤销按钮', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    try {
      vi.setSystemTime(new Date('2026-12-22T10:00:00+08:00'))
      vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
      vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
      vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
      vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
      vi.mocked(getAssistantUsage).mockResolvedValue({
        date: '2026-12-22',
        runs: 0,
        input_tokens: 0,
        output_tokens: 0,
        tool_calls: 0,
        run_limit: 100
      })
      vi.mocked(listAssistantShares).mockResolvedValue({
        items: [{ ...makeShare('sh_expiring', 'sess_01'), expires_at: '2026-12-22T10:00:20+08:00' }]
      })
      const wrapper = await mountView()
      await wrapper.findAll('button').find((b) => b.text().trim() === '分享')!.trigger('click')
      await flushPromises()
      expect(wrapper.text()).toContain('有效')
      expect(wrapper.findAll('button').some((b) => b.text().trim() === '撤销')).toBe(true)
      vi.advanceTimersByTime(20_000)
      await flushPromises()
      expect(wrapper.text()).toContain('已过期')
      expect(wrapper.findAll('button').some((b) => b.text().trim() === '撤销')).toBe(false)
      const timersBeforeUnmount = vi.getTimerCount()
      expect(timersBeforeUnmount).toBeGreaterThan(0)
      wrapper.unmount()
      expect(vi.getTimerCount()).toBeLessThan(timersBeforeUnmount)
    } finally {
      vi.useRealTimers()
    }
  })

  it('窗口重新获得焦点时若分享弹窗打开则刷新分享列表（更新过期状态）', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(listAssistantShares).mockReset()
    vi.mocked(listAssistantShares).mockResolvedValue({ items: [makeShare('sh_focus', 'sess_01')] })
    const wrapper = await mountView()
    await wrapper.findAll('button').find((b) => b.text().trim() === '分享')!.trigger('click')
    await flushPromises()
    const callsBefore = vi.mocked(listAssistantShares).mock.calls.length
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    const calls = vi.mocked(listAssistantShares).mock.calls
    expect(calls.length).toBeGreaterThan(callsBefore)
    expect(calls[calls.length - 1]).toEqual(['sess_01'])
  })

  it('关闭分享弹窗即清理 shareClock 定时器，不再后台每秒 tick', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
    try {
      vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
      vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
      vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
      vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
      vi.mocked(getAssistantUsage).mockResolvedValue({
        date: '2026-12-22',
        runs: 0,
        input_tokens: 0,
        output_tokens: 0,
        tool_calls: 0,
        run_limit: 100
      })
      vi.mocked(listAssistantShares).mockResolvedValue({ items: [makeShare('sh_close', 'sess_01')] })
      const wrapper = await mountView()
      await wrapper.findAll('button').find((b) => b.text().trim() === '分享')!.trigger('click')
      await flushPromises()
      const timersBeforeClose = vi.getTimerCount()
      expect(timersBeforeClose).toBeGreaterThan(0)
      const openDialog = wrapper
        .findAllComponents({ name: 'ElDialog' })
        .find((dialog) => dialog.props('modelValue') === true)
      expect(openDialog).toBeTruthy()
      openDialog!.vm.$emit('update:modelValue', false)
      await flushPromises()
      expect(vi.getTimerCount()).toBeLessThan(timersBeforeClose)
    } finally {
      vi.useRealTimers()
    }
  })

  it('管理员调用记录弹窗打开时窗口重新获得焦点会刷新调用列表', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(listAdminAssistantToolCalls).mockReset()
    vi.mocked(listAdminAssistantToolCalls).mockResolvedValue({ items: [] })
    const wrapper = await mountView('admin')
    await wrapper.findAll('button').find((b) => b.text().includes('跨用户工具调用'))!.trigger('click')
    await flushPromises()
    const calls = vi.mocked(listAdminAssistantToolCalls).mock.calls
    const before = calls.length
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(calls.length).toBeGreaterThan(before)
    expect(
      calls.slice(before).some((args) => args[0]?.days === 7 && args[0]?.status === '' && args[0]?.offset === 0)
    ).toBe(true)
  })

  it('窗口重新获得焦点时刷新项目选项，让其它标签页新建的项目可见', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(listProjects).mockReset()
    vi.mocked(listProjects).mockResolvedValue([
      { id: 'p_focus', name: '其它标签页新建的项目', short_name: '新项目' } as never
    ])
    const wrapper = await mountView()
    await flushPromises()
    expect(listProjects).toHaveBeenCalledTimes(1)
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(listProjects).toHaveBeenCalledTimes(2)
  })

  it('focus 与 visibilitychange 紧邻触发时 500ms 内只刷新一次，避免重复请求', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(listProjects).mockReset()
    vi.mocked(listProjects).mockResolvedValue([])
    const wrapper = await mountView()
    const before = vi.mocked(listProjects).mock.calls.length
    window.dispatchEvent(new Event('focus'))
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(vi.mocked(listProjects).mock.calls.length - before).toBe(1)
  })

  it('刷新项目选项后发现已选项目不再可用时清空选择回退私有会话', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(listProjects).mockReset()
    vi.mocked(listProjects).mockResolvedValueOnce([
      { id: 'p_old', name: '将被归档的项目', short_name: '旧项目' } as never
    ])
    const wrapper = await mountView()
    await flushPromises()
    const projectSelect = () => wrapper.findComponent('.assistant-project-select') as VueWrapper<any>
    projectSelect().vm.$emit('update:modelValue', 'p_old')
    await flushPromises()
    expect(projectSelect().props('modelValue')).toBe('p_old')
    vi.mocked(listProjects).mockResolvedValue([])
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    expect(projectSelect().props('modelValue')).toBe('')
  })

  it('项目选项并发加载时丢弃较早请求的结果与错误', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    let rejectOld!: (reason?: unknown) => void
    const oldRequest = new Promise((_, reject) => {
      rejectOld = reject
    })
    vi.mocked(listProjects).mockReset()
    vi.mocked(listProjects)
      .mockImplementationOnce(() => oldRequest as never)
      .mockResolvedValueOnce([{ id: 'p_new', name: '最新项目', short_name: '新项目' } as never])
    const wrapper = await mountView()
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    rejectOld(new Error('old failed'))
    await flushPromises()
    expect(wrapper.text()).not.toContain('加载项目列表失败')
  })

  it('项目列表较旧成功响应晚到时不覆盖较新列表与已选项目', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    let resolveOld!: (value: unknown) => void
    const oldRequest = new Promise((resolve) => {
      resolveOld = resolve
    })
    vi.mocked(listProjects).mockReset()
    vi.mocked(listProjects)
      .mockImplementationOnce(() => oldRequest as never)
      .mockResolvedValueOnce([{ id: 'p_new', name: '最新项目', short_name: '新项目' } as never])
    const wrapper = await mountView()
    window.dispatchEvent(new Event('focus'))
    await flushPromises()
    const projectSelect = () => wrapper.findComponent('.assistant-project-select') as VueWrapper<any>
    projectSelect().vm.$emit('update:modelValue', 'p_new')
    await flushPromises()
    expect(projectSelect().props('modelValue')).toBe('p_new')
    resolveOld([{ id: 'p_old', name: '旧项目', short_name: '旧项目' }])
    await flushPromises()
    expect(projectSelect().props('modelValue')).toBe('p_new')
  })

  it('管理员只读查看会话详情加载失败时保留弹窗显示错误与重试，重试成功后渲染详情', async () => {
    vi.mocked(listAssistantSessions).mockResolvedValue({ items: [makeSession()] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    vi.mocked(listAdminAssistantToolCalls).mockReset()
    vi.mocked(listAdminAssistantToolCalls).mockResolvedValue({
      items: [makeAdminCall('tc_admin_retry', 'search_my_sessions', 'sess_admin_retry')]
    })
    vi.mocked(getAdminAssistantSession).mockReset()
    vi.mocked(getAdminAssistantSession)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({
        session: makeSession({ id: 'sess_admin_retry', title: '管理员重试会话', user_id: 'user_other' }),
        messages: [
          makeMessage({
            id: 'msg_admin_retry',
            session_id: 'sess_admin_retry',
            content: '重试后看到的管理员内容'
          })
        ],
        attachments: []
      })
    const wrapper = await mountView('admin')
    await wrapper.findAll('button').find((b) => b.text().includes('跨用户工具调用'))!.trigger('click')
    await flushPromises()
    await wrapper.find('.el-table__expand-icon').trigger('click')
    await flushPromises()
    const viewBtn = wrapper.findAll('button').find((b) => b.text().includes('查看会话内容'))!
    await viewBtn.trigger('click')
    await flushPromises()
    expect(getAdminAssistantSession).toHaveBeenCalledWith('sess_admin_retry')
    expect(wrapper.text()).toContain('加载会话内容失败')
    expect(wrapper.text()).not.toContain('重试后看到的管理员内容')
    const retry = wrapper.findAll('button').find((b) => b.text().trim() === '重试')!
    await retry.trigger('click')
    await flushPromises()
    expect(getAdminAssistantSession).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('重试后看到的管理员内容')
    expect(wrapper.text()).not.toContain('加载会话内容失败')
  })

  it('会话列表刷新失败时保留旧列表并显示行内错误与重试，重试成功后清除错误', async () => {
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    let failRefresh = false
    vi.mocked(listAssistantSessions).mockReset()
    vi.mocked(listAssistantSessions).mockImplementation(() =>
      failRefresh
        ? Promise.reject(new Error('boom'))
        : Promise.resolve({
            items: Array.from({ length: 50 }, (_, i) =>
              makeSession({ id: `sess_bulk_${i}`, title: i === 0 ? '刷新前的会话' : `会话 ${i}` })
            )
          })
    )
    const wrapper = await mountView()
    await flushPromises()
    expect(wrapper.text()).toContain('刷新前的会话')
    const sessionLoadMore = () => wrapper.findAll('button').find((b) => b.text().includes('加载更多会话'))
    expect(sessionLoadMore()).toBeTruthy()
    failRefresh = true
    const searchInput = wrapper.find('.assistant-search input')
    await searchInput.setValue('keyword')
    await searchInput.trigger('keyup.enter')
    await flushPromises()
    expect(wrapper.find('.assistant-session').text()).toContain('刷新前的会话')
    expect(wrapper.text()).toContain('会话加载失败')
    expect(sessionLoadMore()).toBeFalsy()
    failRefresh = false
    const retry = wrapper.findAll('button').find((b) => b.text().trim() === '重试')!
    expect(retry).toBeTruthy()
    await retry.trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('刷新前的会话')
    expect(wrapper.text()).not.toContain('会话加载失败')
    expect(sessionLoadMore()).toBeTruthy()
  })

  it('会话列表首屏加载失败显示错误态与重试按钮，重试成功后显示会话', async () => {
    vi.mocked(listAssistantSessions).mockReset()
    vi.mocked(listAssistantSessions)
      .mockRejectedValueOnce(new Error('network down'))
      .mockResolvedValueOnce({ items: [makeSession({ title: '重试后的会话' })] })
    vi.mocked(listAssistantMessages).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantToolCalls).mockResolvedValue({ items: [] })
    vi.mocked(listAssistantAttachments).mockResolvedValue({ items: [] })
    vi.mocked(getAssistantUsage).mockResolvedValue({
      date: '2026-12-01',
      runs: 0,
      input_tokens: 0,
      output_tokens: 0,
      tool_calls: 0,
      run_limit: 100
    })
    const wrapper = await mountView()
    await flushPromises()
    expect(wrapper.find('.el-empty__description').text()).toContain('会话加载失败')
    expect(wrapper.text()).not.toContain('暂无会话')
    const retry = wrapper.findAll('button').find((b) => b.text().trim() === '重试')!
    expect(retry).toBeTruthy()
    await retry.trigger('click')
    await flushPromises()
    expect(listAssistantSessions).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.assistant-session').text()).toContain('重试后的会话')
    expect(wrapper.text()).not.toContain('会话加载失败')
  })
})
