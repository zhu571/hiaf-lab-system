import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createPinia, setActivePinia, getActivePinia } from 'pinia'
import InstrumentMeasureView from '@/views/InstrumentMeasureView.vue'
import { createTestI18n } from '@/test-utils/setup'
import { useAuthStore } from '@/stores/auth'
import type { InstrumentSummary, WhitelistCommand } from '@/api/instruments'

// InstrumentMeasureView 页面测试（测试方案 §3.2 🟡）：executableCommands 过滤 red+去重、
// canOperate 权限显隐（控制台与白名单执行入口）、错误态与空态。

vi.mock('@/api/instruments', () => ({
  listInstruments: vi.fn(),
  getWhitelist: vi.fn(),
  getStatus: vi.fn(),
  executeCommand: vi.fn(),
  executeCommandWithMeta: vi.fn(),
  interpretCommand: vi.fn(),
  emergencyStop: vi.fn(),
  parseResult: vi.fn()
}))

vi.mock('@/api/testdata', () => ({
  createTestData: vi.fn()
}))

vi.mock('@/api/projects', () => ({
  listProjects: vi.fn()
}))

vi.mock('@/api/runs', () => ({
  listRuns: vi.fn()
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
      scales: { linear: {}, category: {} },
      plugins: { legend: { position: '', labels: {} }, tooltip: {} }
    }
  })
  return { Chart: ChartMock }
})

import { listInstruments, getWhitelist, getStatus, executeCommand, emergencyStop, parseResult } from '@/api/instruments'
import { ElMessageBox } from 'element-plus'
import { listProjects } from '@/api/projects'
import { listRuns } from '@/api/runs'
import { createTestData } from '@/api/testdata'
import InstrumentAiChat from '@/components/business/InstrumentAiChat.vue'
import FormDialog from '@/components/base/FormDialog.vue'

function makeInstrument(overrides: Partial<InstrumentSummary> = {}): InstrumentSummary {
  return { id: 'ins_01', name: '射频电源', state: 'running', ...overrides }
}

function makeCommand(overrides: Partial<WhitelistCommand> = {}): WhitelistCommand {
  return {
    name: 'SET_VOLTAGE',
    description: '设置电压',
    risk: 'yellow',
    scpi: ':VOLT 5',
    timeout_ms: 5000,
    ...overrides
  }
}

async function mountView(role = 'maintainer') {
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
  const wrapper = mount(InstrumentMeasureView, {
    global: {
      plugins: [createTestI18n(), pinia],
      // ElSelect 真实渲染在 jsdom 触发递归更新；透传插槽 stub 使 option 文本仍可断言
      stubs: {
        teleport: true,
        ElInputNumber: true,
        ElSelect: {
          name: 'ElSelect',
          props: ['modelValue'],
          emits: ['update:modelValue', 'change'],
          template: '<div class="el-select-stub"><slot /></div>'
        },
        ElOption: { template: '<span class="el-option-stub">{{ $attrs.label }}</span>' }
      }
    }
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  vi.mocked(listInstruments).mockReset().mockResolvedValue([])
  vi.mocked(getWhitelist).mockReset().mockResolvedValue([])
  vi.mocked(getStatus).mockReset().mockResolvedValue({ instrument_id: 'ins_01', state: 'running', rate_limited: false })
  vi.mocked(executeCommand).mockReset()
  vi.mocked(parseResult).mockReset().mockResolvedValue(null)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('InstrumentMeasureView 仪器列表', () => {
  it('挂载加载仪器卡片：名称/ID/状态徽标渲染；错误态 el-alert + 重试', async () => {
    vi.mocked(listInstruments)
      .mockRejectedValueOnce(new Error('gateway down'))
      .mockResolvedValueOnce([makeInstrument()])
    const wrapper = await mountView('maintainer')
    await flushPromises()
    expect(wrapper.find('.el-alert').exists()).toBe(true)
    await wrapper.findAll('button').find((b) => b.text().trim() === '重试')!.trigger('click')
    await flushPromises()
    expect(listInstruments).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.ins-card').exists()).toBe(true)
    expect(wrapper.text()).toContain('射频电源')
    expect(wrapper.text()).toContain('运行中')

    // 空态：无仪器时 el-empty 提示
    vi.mocked(listInstruments).mockResolvedValue([])
    const emptyWrapper = await mountView('maintainer')
    expect(emptyWrapper.find('.el-empty__description').text()).toBe('暂无仪器')
  })

  it('展开详情：getStatus 加载 worker 状态；canOperate（maintainer）显示命令执行区', async () => {
    vi.mocked(listInstruments).mockResolvedValue([makeInstrument()])
    const wrapper = await mountView('maintainer')
    const detailBtn = wrapper.findAll('button').find((b) => b.text().trim() === '详情')!
    await detailBtn.trigger('click')
    await flushPromises()
    expect(getStatus).toHaveBeenCalledWith('ins_01')
    expect(wrapper.text()).toContain('执行命令')
  })

  it('保存到测试数据时连续切换项目，旧 listRuns 响应迟到不覆盖新项目 run 选项', async () => {
    vi.mocked(listInstruments).mockResolvedValue([])
    vi.mocked(listProjects).mockReset().mockResolvedValue([
      { id: 'proj_old', code: 'OLD', name: '旧项目', short_name: '', description: '', status: 'active', created_by: 'u', created_at: '', updated_at: '' } as never,
      { id: 'proj_new', code: 'NEW', name: '新项目', short_name: '', description: '', status: 'active', created_by: 'u', created_at: '', updated_at: '' } as never
    ])
    let resolveOld!: (value: never) => void
    let resolveNew!: (value: never) => void
    const oldRuns = new Promise<never>((resolve) => {
      resolveOld = resolve
    })
    const newRuns = new Promise<never>((resolve) => {
      resolveNew = resolve
    })
    vi.mocked(listRuns)
      .mockReset()
      .mockReturnValueOnce(oldRuns)
      .mockReturnValueOnce(newRuns)
    const wrapper = await mountView('maintainer')
    wrapper.findComponent(InstrumentAiChat).vm.$emit('save', {
      instrumentId: 'ins_01',
      command: 'MEAS:VOLT?',
      parsed: { type: 'single_value', value: 5, unit: 'V', raw: '5V' }
    })
    await flushPromises()
    const saveDialog = wrapper.findComponent(FormDialog)
    expect(saveDialog.props('modelValue')).toBe(true)
    const selects = saveDialog.findAllComponents({ name: 'ElSelect' })
    expect(selects.length).toBe(3)
    const projectSelect = selects[0]
    projectSelect.vm.$emit('update:modelValue', 'proj_old')
    projectSelect.vm.$emit('change', 'proj_old')
    await flushPromises()
    projectSelect.vm.$emit('update:modelValue', 'proj_new')
    projectSelect.vm.$emit('change', 'proj_new')
    await flushPromises()
    expect(listRuns).toHaveBeenNthCalledWith(1, 'proj_old', { per_page: 100 })
    expect(listRuns).toHaveBeenNthCalledWith(2, 'proj_new', { per_page: 100 })

    resolveNew({ items: [{ id: 'run_new', name: '新项目批次' }], total: 1, page: 1 } as never)
    await flushPromises()
    expect(wrapper.text()).toContain('新项目批次')
    resolveOld({ items: [{ id: 'run_old', name: '旧项目批次' }], total: 1, page: 1 } as never)
    await flushPromises()
    expect(wrapper.text()).toContain('新项目批次')
    expect(wrapper.text()).not.toContain('旧项目批次')
  })

  it('保存测试数据请求在途时重复提交只创建一次', async () => {
    vi.mocked(listInstruments).mockResolvedValue([])
    vi.mocked(listProjects).mockReset().mockResolvedValue([
      { id: 'proj_old', code: 'OLD', name: '旧项目', short_name: '', description: '', status: 'active', created_by: 'u', created_at: '', updated_at: '' } as never
    ])
    vi.mocked(listRuns).mockReset().mockResolvedValue({ items: [], total: 0, page: 1 })
    let resolveCreate!: (value: unknown) => void
    const pendingCreate = new Promise<unknown>((resolve) => {
      resolveCreate = resolve
    })
    vi.mocked(createTestData).mockReset().mockReturnValueOnce(pendingCreate as never)
    const wrapper = await mountView('maintainer')
    wrapper.findComponent(InstrumentAiChat).vm.$emit('save', {
      instrumentId: 'ins_01',
      command: 'MEAS:VOLT?',
      parsed: { type: 'single_value', value: 5, unit: 'V', raw: '5V' }
    })
    await flushPromises()
    const saveDialog = wrapper.findComponent(FormDialog)
    const selects = saveDialog.findAllComponents({ name: 'ElSelect' })
    selects[0].vm.$emit('update:modelValue', 'proj_old')
    selects[0].vm.$emit('change', 'proj_old')
    selects[2].vm.$emit('update:modelValue', 'voltage')
    await flushPromises()

    saveDialog.vm.$emit('submit')
    await Promise.resolve()
    saveDialog.vm.$emit('submit')
    await flushPromises()
    expect(createTestData).toHaveBeenCalledTimes(1)
    expect(createTestData).toHaveBeenCalledWith('proj_old', {
      data_type: 'voltage',
      measurement: 'MEAS:VOLT?',
      value: 5,
      measured_at: expect.any(String),
      notes: 'instrument=ins_01 command=MEAS:VOLT?'
    })
    resolveCreate({ id: 'td_01' })
    await flushPromises()
    expect(saveDialog.props('modelValue')).toBe(false)
  })

  it('紧急停机确认弹窗挂起时按钮不可重复点击，确认后只下发一次', async () => {
    vi.mocked(listInstruments).mockResolvedValue([makeInstrument()])
    vi.mocked(emergencyStop).mockReset().mockResolvedValue({} as never)
    let resolveConfirm!: (value: string) => void
    const pendingConfirm = new Promise<string>((resolve) => {
      resolveConfirm = resolve
    })
    vi.mocked(ElMessageBox.confirm).mockReset().mockReturnValueOnce(pendingConfirm as never)
    const wrapper = await mountView('maintainer')
    const emergencyButton = () => wrapper.findAll('button').find((b) => b.text().trim() === '紧急停机')!
    await emergencyButton().trigger('click')
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    await nextTick()
    expect(emergencyButton().attributes('disabled')).toBeDefined()
    await emergencyButton().trigger('click')
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    expect(emergencyStop).not.toHaveBeenCalled()

    resolveConfirm('confirm')
    await flushPromises()
    expect(emergencyStop).toHaveBeenCalledTimes(1)
    expect(emergencyStop).toHaveBeenCalledWith('ins_01')
    expect(emergencyButton().attributes('disabled')).toBeUndefined()
  })

  it('黄色命令确认弹窗挂起时忽略重复点击，确认后只执行一次', async () => {
    vi.mocked(listInstruments).mockResolvedValue([makeInstrument()])
    vi.mocked(getWhitelist).mockResolvedValue([makeCommand()])
    vi.mocked(executeCommand).mockReset().mockResolvedValue({ command: 'SET_VOLTAGE', response: 'OK' } as never)
    let resolveConfirm!: (value: string) => void
    const pendingConfirm = new Promise<string>((resolve) => {
      resolveConfirm = resolve
    })
    vi.mocked(ElMessageBox.confirm).mockReset().mockReturnValueOnce(pendingConfirm as never)
    const wrapper = await mountView('maintainer')
    await wrapper.findAll('button').find((b) => b.text().trim() === '详情')!.trigger('click')
    await flushPromises()
    const cmdSelect = wrapper.findAllComponents({ name: 'ElSelect' }).find((c) => c.classes().includes('cmd-select'))!
    cmdSelect.vm.$emit('update:modelValue', 'SET_VOLTAGE')
    cmdSelect.vm.$emit('change', 'SET_VOLTAGE')
    await nextTick()
    const runButton = () => wrapper.findAll('button').find((b) => b.text().trim() === '执行')!
    await runButton().trigger('click')
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    await nextTick()
    expect(runButton().attributes('disabled')).toBeDefined()
    await runButton().trigger('click')
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    expect(executeCommand).not.toHaveBeenCalled()

    resolveConfirm('confirm')
    await flushPromises()
    expect(executeCommand).toHaveBeenCalledTimes(1)
    expect(executeCommand).toHaveBeenCalledWith('ins_01', 'SET_VOLTAGE', {})
    expect(runButton().attributes('disabled')).toBeUndefined()
  })

  it('快速切换到另一台仪器后，旧仪器的 getStatus 迟到响应不覆盖新仪器状态', async () => {
    vi.mocked(listInstruments).mockResolvedValue([
      makeInstrument({ id: 'ins_a', name: '仪器 A' }),
      makeInstrument({ id: 'ins_b', name: '仪器 B' })
    ])
    let resolveOld!: (value: never) => void
    const oldStatus = new Promise<never>((resolve) => {
      resolveOld = resolve
    })
    vi.mocked(getStatus)
      .mockReset()
      .mockReturnValueOnce(oldStatus)
      .mockResolvedValueOnce({
        instrument_id: 'ins_b',
        state: 'error',
        rate_limited: true
      } as never)
    const wrapper = await mountView('maintainer')
    await wrapper.findAll('button').filter((b) => b.text().trim() === '详情')[0].trigger('click')
    expect(getStatus).toHaveBeenNthCalledWith(1, 'ins_a')
    await wrapper.findAll('button').filter((b) => b.text().trim() === '详情')[0].trigger('click')
    await flushPromises()
    expect(getStatus).toHaveBeenNthCalledWith(2, 'ins_b')
    const detail = () => wrapper.find('.ins-detail')
    expect(detail().text()).toContain('是')

    resolveOld({ instrument_id: 'ins_a', state: 'running', rate_limited: false } as never)
    await flushPromises()
    expect(wrapper.find('.ins-detail').text()).toContain('是')
    expect(wrapper.find('.ins-detail').text()).not.toContain('否')
  })

  it('刷新仪器列表时旧 listInstruments 响应迟到不覆盖新列表', async () => {
    let resolveOld!: (value: never) => void
    const oldList = new Promise<never>((resolve) => {
      resolveOld = resolve
    })
    vi.mocked(listInstruments)
      .mockReset()
      .mockReturnValueOnce(oldList)
      .mockResolvedValueOnce([makeInstrument({ id: 'ins_new', name: '新仪器' })])
    const wrapper = await mountView('maintainer')
    expect(listInstruments).toHaveBeenCalledTimes(1)
    await wrapper.find('button[title="刷新"]').trigger('click')
    await flushPromises()
    expect(listInstruments).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('新仪器')

    resolveOld([makeInstrument({ id: 'ins_old', name: '旧仪器' })] as never)
    await flushPromises()
    expect(wrapper.text()).toContain('新仪器')
    expect(wrapper.text()).not.toContain('旧仪器')
  })

  it('黄色命令取消确认后释放 cmdRunning，可再次点击确认执行', async () => {
    vi.mocked(listInstruments).mockResolvedValue([makeInstrument()])
    vi.mocked(getWhitelist).mockResolvedValue([makeCommand()])
    vi.mocked(executeCommand).mockReset().mockResolvedValue({ command: 'SET_VOLTAGE', response: 'OK' } as never)
    vi.mocked(ElMessageBox.confirm)
      .mockReset()
      .mockRejectedValueOnce(new Error('cancel'))
      .mockResolvedValueOnce('confirm' as never)
    const wrapper = await mountView('maintainer')
    await wrapper.findAll('button').find((b) => b.text().trim() === '详情')!.trigger('click')
    await flushPromises()
    const cmdSelect = wrapper.findAllComponents({ name: 'ElSelect' }).find((c) => c.classes().includes('cmd-select'))!
    cmdSelect.vm.$emit('update:modelValue', 'SET_VOLTAGE')
    cmdSelect.vm.$emit('change', 'SET_VOLTAGE')
    await nextTick()
    const runButton = () => wrapper.findAll('button').find((b) => b.text().trim() === '执行')!
    await runButton().trigger('click')
    await flushPromises()
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    expect(executeCommand).not.toHaveBeenCalled()
    expect(runButton().attributes('disabled')).toBeUndefined()

    await runButton().trigger('click')
    await flushPromises()
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(2)
    expect(executeCommand).toHaveBeenCalledTimes(1)
    expect(executeCommand).toHaveBeenCalledWith('ins_01', 'SET_VOLTAGE', {})
  })
})

describe('InstrumentMeasureView 权限与白名单', () => {
  it('executableCommands：过滤 red 命令 + 同名去重，仅可操作角色可见执行区', async () => {
    vi.mocked(listInstruments).mockResolvedValue([makeInstrument()])
    vi.mocked(getWhitelist).mockResolvedValue([
      makeCommand({ name: 'SET_VOLTAGE', risk: 'yellow' }),
      makeCommand({ name: 'SET_VOLTAGE', risk: 'green' }), // 同名去重（后者重复）
      makeCommand({ name: 'EMERGENCY_HIGH', risk: 'red' }), // red 被过滤
      makeCommand({ name: 'READ_STATUS', risk: 'green' })
    ])
    const wrapper = await mountView('maintainer')
    const detailBtn = wrapper.findAll('button').find((b) => b.text().trim() === '详情')!
    await detailBtn.trigger('click')
    await flushPromises()
    const optionTexts = wrapper.findAll('.el-option-stub').map((c) => c.text())
    expect(optionTexts.join()).toContain('SET_VOLTAGE')
    expect(optionTexts.join()).toContain('READ_STATUS')
    // red 命令不进入可执行清单
    expect(optionTexts.join()).not.toContain('EMERGENCY_HIGH')
    // 展开时拉取白名单
    expect(getWhitelist).toHaveBeenCalled()
  })

  it('viewer：展开详情不渲染执行区，显示无权限提示', async () => {
    vi.mocked(listInstruments).mockResolvedValue([makeInstrument()])
    vi.mocked(getWhitelist).mockResolvedValue([makeCommand()])
    const wrapper = await mountView('viewer')
    const detailBtn = wrapper.findAll('button').find((b) => b.text().trim() === '详情')!
    await detailBtn.trigger('click')
    await flushPromises()
    expect(wrapper.text()).not.toContain('执行命令')
    expect(wrapper.text()).toContain('命令执行需要 maintainer 或 admin 权限')
  })
})
