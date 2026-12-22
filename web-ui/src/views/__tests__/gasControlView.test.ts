import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { ElMessageBox } from 'element-plus'
import { createPinia, setActivePinia } from 'pinia'
import GasControlView from '@/views/GasControlView.vue'
import { createTestI18n } from '@/test-utils/setup'
import { useAuthStore } from '@/stores/auth'

// GasControlView 页面测试（测试方案 §3.2 🟢 smoke）：挂载 + 状态卡片渲染 +
// 权限区显隐（stub EventSource 与 chart.js，§5.2）。

vi.mock('@/api/instruments', () => ({
  gasCellStatus: vi.fn(),
  gasCellParams: vi.fn(),
  gasCellStart: vi.fn(),
  gasCellStop: vi.fn(),
  gasCellValve: vi.fn(),
  gasCellA5Max: vi.fn(),
  gasCellA5Clear: vi.fn()
}))

vi.mock('chart.js', () => {
  function ChartImpl(this: unknown, ..._args: unknown[]) {
    return { data: { datasets: [] }, options: {}, destroy: vi.fn(), update: vi.fn() }
  }
  const ChartMock = vi.fn(ChartImpl)
  Object.assign(ChartMock, {
    defaults: {
      color: '',
      borderColor: '',
      font: { family: '', size: 12 },
      elements: { line: {} },
      scales: { linear: {}, category: {} },
      plugins: { legend: { position: '', labels: {} }, tooltip: {} }
    }
  })
  return { Chart: ChartMock }
})

import { gasCellA5Max, gasCellStart, gasCellStatus } from '@/api/instruments'

const ElInputNumberStub = {
  name: 'ElInputNumber',
  props: ['modelValue'],
  emits: ['update:modelValue', 'change'],
  template: '<input class="el-input-number-stub" :value="modelValue" />'
}

class EventSourceStub {
  static instances: EventSourceStub[] = []
  onopen: (() => void) | null = null
  onerror: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  close = vi.fn()
  constructor(_url: string) {
    EventSourceStub.instances.push(this)
  }
}

describe('GasControlView 挂载冒烟', () => {
  it('状态卡片渲染 + admin 显示控制区；EventSource 连接建立', async () => {
    vi.stubGlobal('EventSource', EventSourceStub)
    vi.mocked(gasCellStatus).mockResolvedValue({
      data: {
        'GasCell:A1:Pressure': { q: 'good', v: 101325 },
        'GasCell:Valve:Opening': { q: 'good', v: 50 }
      }
    })
    const pinia = createPinia()
    setActivePinia(pinia)
    useAuthStore(pinia).user = {
      id: 'user_01',
      username: 'admin',
      display_name: 'Admin',
      role: 'admin',
      must_change_password: false,
      created_at: '2026-01-01T00:00:00+08:00',
      disabled: false,
      language: 'zh'
    }
    const wrapper = mount(GasControlView, {
      global: { plugins: [createTestI18n(), pinia], stubs: { teleport: true, ElInputNumber: ElInputNumberStub } }
    })
    await flushPromises()
    expect(wrapper.text()).toContain('气压控制')
    expect(wrapper.find('.status-card').exists()).toBe(true)
    expect(wrapper.find('.control-card').exists()).toBe(true)
    expect(EventSourceStub.instances.length).toBe(1)
    wrapper.unmount()
  })

  it('数据加载失败时错误态以 role=alert 暴露给读屏器', async () => {
    vi.stubGlobal('EventSource', EventSourceStub)
    vi.mocked(gasCellStatus).mockRejectedValue(new Error('设备离线'))
    const pinia = createPinia()
    setActivePinia(pinia)
    useAuthStore(pinia).user = {
      id: 'user_01',
      username: 'member',
      display_name: 'Member',
      role: 'member',
      must_change_password: false,
      created_at: '2026-01-01T00:00:00+08:00',
      disabled: false,
      language: 'zh'
    }
    const wrapper = mount(GasControlView, {
      global: { plugins: [createTestI18n(), pinia], stubs: { teleport: true, ElInputNumber: ElInputNumberStub } }
    })
    await flushPromises()
    const alert = wrapper.find('[role="alert"]')
    expect(alert.exists()).toBe(true)
    expect(alert.text()).toContain('数据加载失败')
    wrapper.unmount()
  })

  it('启动与修改 A5Max 在途/确认期间忽略重复点击，各只写入一次', async () => {
    vi.stubGlobal('EventSource', EventSourceStub)
    vi.mocked(gasCellStatus).mockReset().mockResolvedValue({
      data: { 'GasCell:Piezo:Running': { q: 'good', v: 0 } }
    })
    let resolveStart!: (value: unknown) => void
    const pendingStart = new Promise<unknown>((resolve) => {
      resolveStart = resolve
    })
    vi.mocked(gasCellStart).mockReset().mockReturnValueOnce(pendingStart as never)
    vi.mocked(gasCellA5Max).mockReset().mockResolvedValue({ q: 'good', v: 50 } as never)
    let resolveConfirm!: (value: string) => void
    const pendingConfirm = new Promise<string>((resolve) => {
      resolveConfirm = resolve
    })
    vi.mocked(ElMessageBox.confirm).mockReset().mockReturnValueOnce(pendingConfirm as never)
    const pinia = createPinia()
    setActivePinia(pinia)
    useAuthStore(pinia).user = {
      id: 'user_01',
      username: 'admin',
      display_name: 'Admin',
      role: 'admin',
      must_change_password: false,
      created_at: '2026-01-01T00:00:00+08:00',
      disabled: false,
      language: 'zh'
    }
    const wrapper = mount(GasControlView, {
      global: { plugins: [createTestI18n(), pinia], stubs: { teleport: true, ElInputNumber: ElInputNumberStub } }
    })
    await flushPromises()

    const startButton = () => wrapper.findAll('button').find((b) => b.text().trim() === '启动')!
    await startButton().trigger('click')
    await startButton().trigger('click')
    expect(gasCellStart).toHaveBeenCalledTimes(1)
    resolveStart({ q: 'good', v: 1 })
    await flushPromises()

    const numberInputs = wrapper.findAllComponents({ name: 'ElInputNumber' })
    numberInputs[numberInputs.length - 1].vm.$emit('update:modelValue', 50)
    await nextTick()
    const setMaxButton = () => wrapper.findAll('button').find((b) => b.text().trim() === '修改 A5Max')!
    await setMaxButton().trigger('click')
    await nextTick()
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    expect(setMaxButton().attributes('disabled')).toBeDefined()
    await setMaxButton().trigger('click')
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    expect(gasCellA5Max).not.toHaveBeenCalled()
    resolveConfirm('confirm')
    await flushPromises()
    expect(gasCellA5Max).toHaveBeenCalledTimes(1)
    expect(gasCellA5Max).toHaveBeenCalledWith(50)
    wrapper.unmount()
  })
})

beforeEach(() => {
  EventSourceStub.instances = []
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
