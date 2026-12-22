import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { ElMessageBox } from 'element-plus'
import InstrumentAiChat from '@/components/business/InstrumentAiChat.vue'
import { createTestI18n } from '@/test-utils/setup'
import type { FlowSession, InstrumentSummary } from '@/api/instruments'

vi.mock('@/api/instruments', () => ({
  executeCommandWithMeta: vi.fn(),
  createFlow: vi.fn(),
  createLease: vi.fn(),
  getFlow: vi.fn(),
  interpretCommand: vi.fn(),
  stopFlow: vi.fn()
}))

import {
  createFlow,
  createLease,
  executeCommandWithMeta,
  getFlow,
  interpretCommand,
  stopFlow
} from '@/api/instruments'

function makeFlow(overrides: Partial<FlowSession> = {}): FlowSession {
  return {
    id: 'flow_01',
    instrument_id: 'hioki_im3536',
    flow_kind: 'frequency_sweep',
    objective: 'sweep',
    object_type: 'battery',
    status: 'queued',
    limits: {
      allowed_commands: ['MEAS:FREQ'],
      frequency_min_hz: 1000,
      frequency_max_hz: 100000,
      max_points: 10,
      retry_budget: 1,
      max_commands: 10,
      deadline_at: '2026-12-22T12:00:00Z',
      restore_frequency: true
    },
    lease_id: 'lease_01',
    whitelist_version: 'v1',
    actor_id: 'user_01',
    acting_user_id: 'user_01',
    step_count: 0,
    point_count: 0,
    steps: [],
    ...overrides
  }
}

function mountBasicChat() {
  return mount(InstrumentAiChat, {
    props: {
      instruments: [{ id: 'hioki_im3536', name: 'HIOKI IM3536' } as InstrumentSummary],
      canOperate: true,
      isViewer: false,
      parseExecution: vi.fn()
    },
    global: {
      plugins: [createTestI18n()],
      stubs: {
        teleport: true,
        ElOption: true,
        ElSelect: {
          name: 'ElSelect',
          props: ['modelValue'],
          emits: ['update:modelValue', 'change'],
          template: '<div class="el-select-stub"><slot /></div>'
        }
      }
    }
  })
}

describe('InstrumentAiChat flow polling', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.clearAllMocks()
  })

  it('扫频流程创建后立即轮询，状态完成并显示点数后停止轮询', async () => {
    vi.mocked(createLease).mockResolvedValue({ data: { id: 'lease_01' } } as never)
    vi.mocked(createFlow).mockResolvedValue({ data: makeFlow(), requestId: 'req_flow' } as never)
    vi.mocked(getFlow).mockResolvedValue(
      makeFlow({ status: 'completed', step_count: 2, point_count: 3, steps: [] })
    )
    const wrapper = mount(InstrumentAiChat, {
      props: {
        instruments: [{ id: 'hioki_im3536', name: 'HIOKI IM3536' } as InstrumentSummary],
        canOperate: true,
        isViewer: false,
        parseExecution: vi.fn()
      },
      global: {
        plugins: [createTestI18n()],
        stubs: {
          teleport: true,
          ElOption: true,
          ElSelect: {
            name: 'ElSelect',
            props: ['modelValue'],
            emits: ['update:modelValue', 'change'],
            template: '<div class="el-select-stub"><slot /></div>'
          }
        }
      }
    })
    try {
      ;(wrapper.vm as unknown as { openAiFor: (ins: InstrumentSummary) => void }).openAiFor({
        id: 'hioki_im3536',
        name: 'HIOKI IM3536'
      } as InstrumentSummary)
      await nextTick()
      await wrapper.find('textarea').setValue('sweep 1kHz to 100kHz')
      vi.useFakeTimers()
      const sendButton = wrapper.findAll('button').find((b) => b.text().trim() === '发送')!
      await sendButton.trigger('click')
      await flushPromises()

      expect(createLease).toHaveBeenCalledWith('hioki_im3536', 'sweep 1kHz to 100kHz')
      expect(createFlow).toHaveBeenCalledWith('hioki_im3536', 'sweep 1kHz to 100kHz', 'lease_01')
      expect(wrapper.text()).toContain('queued')
      expect(getFlow).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1000)
      await flushPromises()
      await nextTick()
      expect(getFlow).toHaveBeenCalledWith('hioki_im3536', 'flow_01')
      expect(wrapper.text()).toContain('completed')
      expect(wrapper.text()).toContain('3/10')

      await vi.advanceTimersByTimeAsync(3000)
      expect(getFlow).toHaveBeenCalledTimes(1)
    } finally {
      wrapper.unmount()
    }
  })

  it('组件卸载时清理进行中的流程轮询，不再请求 getFlow', async () => {
    vi.mocked(createLease).mockResolvedValue({ data: { id: 'lease_02' } } as never)
    vi.mocked(createFlow).mockResolvedValue({ data: makeFlow({ id: 'flow_02' }), requestId: 'req_flow_2' } as never)
    vi.mocked(getFlow).mockResolvedValue(makeFlow({ id: 'flow_02', status: 'running', step_count: 1, point_count: 2 }))
    const wrapper = mount(InstrumentAiChat, {
      props: {
        instruments: [{ id: 'hioki_im3536', name: 'HIOKI IM3536' } as InstrumentSummary],
        canOperate: true,
        isViewer: false,
        parseExecution: vi.fn()
      },
      global: {
        plugins: [createTestI18n()],
        stubs: {
          teleport: true,
          ElOption: true,
          ElSelect: {
            name: 'ElSelect',
            props: ['modelValue'],
            emits: ['update:modelValue', 'change'],
            template: '<div class="el-select-stub"><slot /></div>'
          }
        }
      }
    })
    ;(wrapper.vm as unknown as { openAiFor: (ins: InstrumentSummary) => void }).openAiFor({
      id: 'hioki_im3536',
      name: 'HIOKI IM3536'
    } as InstrumentSummary)
    await nextTick()
    await wrapper.find('textarea').setValue('sweep')
    vi.useFakeTimers()
    const sendButton = wrapper.findAll('button').find((b) => b.text().trim() === '发送')!
    await sendButton.trigger('click')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()
    expect(getFlow).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('running')
    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(5000)
    expect(getFlow).toHaveBeenCalledTimes(1)
  })

  it('停止流程期间按钮禁用并忽略重复点击，成功后继续轮询运行状态', async () => {
    vi.mocked(createLease).mockResolvedValue({ data: { id: 'lease_03' } } as never)
    vi.mocked(createFlow).mockResolvedValue({ data: makeFlow({ id: 'flow_03' }), requestId: 'req_flow_3' } as never)
    vi.mocked(getFlow).mockResolvedValue(makeFlow({ id: 'flow_03', status: 'running', point_count: 1 }))
    let resolveStop!: (value: { data: { status: string } }) => void
    const pendingStop = new Promise<{ data: { status: string } }>((resolve) => {
      resolveStop = resolve
    })
    vi.mocked(stopFlow).mockReset().mockReturnValueOnce(pendingStop as never)
    const wrapper = mount(InstrumentAiChat, {
      props: {
        instruments: [{ id: 'hioki_im3536', name: 'HIOKI IM3536' } as InstrumentSummary],
        canOperate: true,
        isViewer: false,
        parseExecution: vi.fn()
      },
      global: {
        plugins: [createTestI18n()],
        stubs: {
          teleport: true,
          ElOption: true,
          ElSelect: {
            name: 'ElSelect',
            props: ['modelValue'],
            emits: ['update:modelValue', 'change'],
            template: '<div class="el-select-stub"><slot /></div>'
          }
        }
      }
    })
    ;(wrapper.vm as unknown as { openAiFor: (ins: InstrumentSummary) => void }).openAiFor({
      id: 'hioki_im3536',
      name: 'HIOKI IM3536'
    } as InstrumentSummary)
    await nextTick()
    await wrapper.find('textarea').setValue('sweep')
    vi.useFakeTimers()
    await wrapper.findAll('button').find((b) => b.text().trim() === '发送')!.trigger('click')
    await flushPromises()
    const stopButton = wrapper.findAll('button').find((b) => b.text().trim() === '停止流程')!
    await stopButton.trigger('click')
    expect(stopFlow).toHaveBeenCalledWith('hioki_im3536', 'flow_03')
    await nextTick()
    expect(stopButton.attributes('disabled')).toBeDefined()
    await stopButton.trigger('click')
    expect(stopFlow).toHaveBeenCalledTimes(1)

    resolveStop({ data: { status: 'stopping' } })
    await flushPromises()
    await nextTick()
    expect(stopButton.attributes('disabled')).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()
    expect(getFlow).toHaveBeenCalledWith('hioki_im3536', 'flow_03')
    expect(wrapper.text()).toContain('running')
    wrapper.unmount()
  })

  it('停止流程失败显示错误并恢复可重试状态，不触发新的轮询', async () => {
    vi.mocked(createLease).mockResolvedValue({ data: { id: 'lease_04' } } as never)
    vi.mocked(createFlow).mockResolvedValue({ data: makeFlow({ id: 'flow_04' }), requestId: 'req_flow_4' } as never)
    vi.mocked(stopFlow).mockReset().mockRejectedValueOnce('stop endpoint down')
    const wrapper = mount(InstrumentAiChat, {
      props: {
        instruments: [{ id: 'hioki_im3536', name: 'HIOKI IM3536' } as InstrumentSummary],
        canOperate: true,
        isViewer: false,
        parseExecution: vi.fn()
      },
      global: {
        plugins: [createTestI18n()],
        stubs: {
          teleport: true,
          ElOption: true,
          ElSelect: {
            name: 'ElSelect',
            props: ['modelValue'],
            emits: ['update:modelValue', 'change'],
            template: '<div class="el-select-stub"><slot /></div>'
          }
        }
      }
    })
    try {
      ;(wrapper.vm as unknown as { openAiFor: (ins: InstrumentSummary) => void }).openAiFor({
        id: 'hioki_im3536',
        name: 'HIOKI IM3536'
      } as InstrumentSummary)
      await nextTick()
      await wrapper.find('textarea').setValue('sweep')
      vi.useFakeTimers()
      await wrapper.findAll('button').find((b) => b.text().trim() === '发送')!.trigger('click')
      await flushPromises()
      const stopButton = wrapper.findAll('button').find((b) => b.text().trim() === '停止流程')!
      await stopButton.trigger('click')
      await flushPromises()
      await nextTick()
      expect(stopFlow).toHaveBeenCalledWith('hioki_im3536', 'flow_04')
      expect(wrapper.text()).toContain('停止流程失败')
      expect(stopButton.attributes('disabled')).toBeUndefined()
      expect(getFlow).not.toHaveBeenCalled()
    } finally {
      wrapper.unmount()
    }
  })

  it('停止请求在途时卸载组件，成功返回后不再启动新的轮询', async () => {
    vi.mocked(createLease).mockResolvedValue({ data: { id: 'lease_05' } } as never)
    vi.mocked(createFlow).mockResolvedValue({ data: makeFlow({ id: 'flow_05' }), requestId: 'req_flow_5' } as never)
    let resolveStop!: (value: { data: { status: string } }) => void
    const pendingStop = new Promise<{ data: { status: string } }>((resolve) => {
      resolveStop = resolve
    })
    vi.mocked(stopFlow).mockReset().mockReturnValueOnce(pendingStop as never)
    const wrapper = mountBasicChat()
    ;(wrapper.vm as unknown as { openAiFor: (ins: InstrumentSummary) => void }).openAiFor({
      id: 'hioki_im3536',
      name: 'HIOKI IM3536'
    } as InstrumentSummary)
    await nextTick()
    await wrapper.find('textarea').setValue('sweep')
    vi.useFakeTimers()
    await wrapper.findAll('button').find((b) => b.text().trim() === '发送')!.trigger('click')
    await flushPromises()
    await wrapper.findAll('button').find((b) => b.text().trim() === '停止流程')!.trigger('click')
    expect(stopFlow).toHaveBeenCalledWith('hioki_im3536', 'flow_05')
    wrapper.unmount()
    resolveStop({ data: { status: 'stopping' } })
    await flushPromises()
    await vi.advanceTimersByTimeAsync(3000)
    await flushPromises()
    expect(getFlow).not.toHaveBeenCalled()
  })

  it('黄色候选命令确认弹窗挂起时忽略重复点击，确认后只执行一次', async () => {
    vi.mocked(interpretCommand).mockResolvedValue({
      data: {
        status: 'ok',
        command: 'CONF:VOLT 10',
        risk: 'yellow',
        params: { volt: 10 },
        explanation: '设置电压',
        validation: { ok: true }
      },
      requestId: 'req_ai'
    } as never)
    let resolveConfirm!: (value: string) => void
    const pendingConfirm = new Promise<string>((resolve) => {
      resolveConfirm = resolve
    })
    vi.mocked(ElMessageBox.confirm).mockReset().mockReturnValueOnce(pendingConfirm as never)
    vi.mocked(executeCommandWithMeta).mockReset().mockResolvedValue({
      data: { response: 'OK' },
      requestId: 'req_exec'
    } as never)
    const wrapper = mountBasicChat()
    ;(wrapper.vm as unknown as { openAiFor: (ins: InstrumentSummary) => void }).openAiFor({
      id: 'hioki_im3536',
      name: 'HIOKI IM3536'
    } as InstrumentSummary)
    await nextTick()
    await wrapper.find('textarea').setValue('设置电压 10V')
    await wrapper.findAll('button').find((b) => b.text().trim() === '发送')!.trigger('click')
    await flushPromises()
    const executeButton = wrapper.findAll('button').find((b) => b.text().trim() === '执行')!
    await executeButton.trigger('click')
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    expect(executeCommandWithMeta).not.toHaveBeenCalled()
    await executeButton.trigger('click')
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    expect(executeCommandWithMeta).not.toHaveBeenCalled()

    resolveConfirm('confirm')
    await flushPromises()
    expect(executeCommandWithMeta).toHaveBeenCalledTimes(1)
    expect(executeCommandWithMeta).toHaveBeenCalledWith('hioki_im3536', 'CONF:VOLT 10', { volt: 10 })
    expect(wrapper.text()).toContain('OK')
    expect(wrapper.text()).toContain('req_exec')
    wrapper.unmount()
  })

  it('黄色候选命令取消确认后释放 running 且不报错，可再次点击确认执行', async () => {
    vi.mocked(interpretCommand).mockResolvedValue({
      data: {
        status: 'ok',
        command: 'CONF:VOLT 10',
        risk: 'yellow',
        params: { volt: 10 },
        explanation: '设置电压',
        validation: { ok: true }
      },
      requestId: 'req_ai_cancel'
    } as never)
    vi.mocked(ElMessageBox.confirm)
      .mockReset()
      .mockRejectedValueOnce(new Error('cancel'))
      .mockResolvedValueOnce('confirm' as never)
    vi.mocked(executeCommandWithMeta).mockReset().mockResolvedValue({
      data: { response: 'OK' },
      requestId: 'req_exec_retry'
    } as never)
    const wrapper = mountBasicChat()
    ;(wrapper.vm as unknown as { openAiFor: (ins: InstrumentSummary) => void }).openAiFor({
      id: 'hioki_im3536',
      name: 'HIOKI IM3536'
    } as InstrumentSummary)
    await nextTick()
    await wrapper.find('textarea').setValue('设置电压 10V')
    await wrapper.findAll('button').find((b) => b.text().trim() === '发送')!.trigger('click')
    await flushPromises()
    const executeButton = () => wrapper.findAll('button').find((b) => b.text().trim() === '执行')!
    await executeButton().trigger('click')
    await flushPromises()
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    expect(executeCommandWithMeta).not.toHaveBeenCalled()
    expect(executeButton().attributes('disabled')).toBeUndefined()
    expect(wrapper.text()).not.toContain('命令执行失败')

    await executeButton().trigger('click')
    await flushPromises()
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(2)
    expect(executeCommandWithMeta).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('req_exec_retry')
    wrapper.unmount()
  })
})
