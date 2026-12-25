import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import ElectricalMonitorView from '@/views/ElectricalMonitorView.vue'
import { createTestI18n } from '@/test-utils/setup'
import type { ElectricalLatest, ElectricalSample, MESTEKUnitHealth } from '@/api/electrical'
import { useAuthStore } from '@/stores/auth'

vi.mock('@/api/electrical', () => ({
  getElectricalLatest: vi.fn(),
  getElectricalHistory: vi.fn(),
  singleShotElectrical: vi.fn(),
  setElectricalSourceEnabled: vi.fn()
}))

import { getElectricalHistory, getElectricalLatest, setElectricalSourceEnabled } from '@/api/electrical'

const NOW = '2026-11-17T08:00:00Z'
const definitions = [
  ['mestek', 'modbus_active'],
  ['keithley6485', 'passive'],
  ['rigol_dho814', 'scpi'],
  ['tek_mdo3034', 'scpi'],
  ['agilent_33512b', 'scpi'],
  ['agilent_33210a', 'scpi']
] as const

function sample(source: string, channel: string, metric: string, value: number | string, unit = ''): ElectricalSample {
  const result: ElectricalSample = {
    time: NOW,
    source,
    channel,
    metric,
    mapping: source === 'mestek' ? 'request_response' : 'direct',
    quality: 'good',
    seq: 1
  }
  if (typeof value === 'number') {
    result.value = value
    if (unit) result.unit = unit
  } else {
    result.text_value = value
  }
  return result
}

function makeSamples() {
  const samples: ElectricalSample[] = []
  for (let channel = 1; channel <= 13; channel++) {
    const name = `CH${channel}`
    const current = channel === 1 ? 0.101 : channel === 2 ? 0.1 : channel === 3 ? 0 : 0.02
    samples.push(
      sample('mestek', name, 'output_enabled', 1),
      sample('mestek', name, 'I_A', current, 'A'),
      sample('mestek', name, 'U_V', 10 + channel, 'V'),
      sample('mestek', name, 'setU_V', 10 + channel, 'V'),
      sample('mestek', name, 'setI_A', 3, 'A')
    )
  }
  samples.push(sample('keithley6485', 'CH1', 'current_A', 1.2e-9, 'A'))
  for (let channel = 1; channel <= 4; channel++) {
    samples.push(
      sample('rigol_dho814', `CH${channel}`, 'vpp_V', channel + 0.25, 'V'),
      sample('tek_mdo3034', `CH${channel}`, 'measurement_value', channel + 0.75, 'V'),
      sample('tek_mdo3034', `CH${channel}`, 'type', 'PK2PK')
    )
  }
  for (const [source, count] of [['agilent_33512b', 2], ['agilent_33210a', 1]] as const) {
    for (let channel = 1; channel <= count; channel++) {
      samples.push(
        sample(source, `CH${channel}`, 'output_enabled', 1),
        sample(source, `CH${channel}`, 'waveform', 'SINE'),
        sample(source, `CH${channel}`, 'frequency_Hz', 1000 * channel, 'Hz'),
        sample(source, `CH${channel}`, 'amplitude_V', 2, 'V'),
        sample(source, `CH${channel}`, 'offset_V', 0, 'V')
      )
    }
  }
  samples.push(sample('mestek', 'UNMAPPED', 'frame', '01 02 03'))
  return samples
}

function mestekUnits(connected: [boolean, boolean] = [true, true]): MESTEKUnitHealth[] {
  return [
    { unit: 20, mapped: connected[0] ? 3 : 0, total: 3, connected: connected[0], status: connected[0] ? 'ok' : 'degraded' },
    { unit: 21, mapped: connected[1] ? 10 : 0, total: 10, connected: connected[1], status: connected[1] ? 'ok' : 'degraded' }
  ]
}

function makeLatest(): ElectricalLatest {
  return {
    continuous_enabled: true,
    updated_at: NOW,
    write_backlog: 0,
    sources: definitions.map(([source, mode]) => ({
      source,
      mode,
      enabled: true,
      status: 'ok',
      connected: true,
      last_sample_at: NOW,
      sample_count: 1,
      error_count: 0,
      write_errors: 0,
      max_gap_ms: 0,
      crc_errors: 0,
      partial_bytes: 0,
      pairing_errors: 0,
      request_frames: 0,
      response_frames: 0,
      mapped_frames: 0,
      ...(source === 'mestek' ? { units: mestekUnits() } : {})
    })),
    samples: makeSamples()
  }
}

async function mountView(role = 'admin') {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore(pinia).user = {
    id: 'admin_01',
    username: 'admin',
    display_name: '管理员',
    role,
    must_change_password: false,
    created_at: '2026-01-01T00:00:00+08:00',
    disabled: false,
    language: 'zh'
  }
  const wrapper = mount(ElectricalMonitorView, { global: { plugins: [createTestI18n(), pinia] } })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  vi.mocked(getElectricalLatest).mockReset().mockResolvedValue(makeLatest())
  vi.mocked(getElectricalHistory).mockReset().mockResolvedValue({ points: [] })
  vi.mocked(setElectricalSourceEnabled).mockReset().mockResolvedValue({ data: {} as never, requestId: 'req-source' })
})

describe('ElectricalMonitorView 四卡片与重点读数', () => {
  it('显示 MESTEK 13×5、三路信号源、六个示波器读数，皮安计及其滑动平均有独立卡片', async () => {
    const wrapper = await mountView()
    expect(wrapper.findAll('.source-card')).toHaveLength(5)
    expect(wrapper.findAll('.connection-dot')).toHaveLength(7)
    for (const source of ['keithley6485', 'rigol_dho814', 'tek_mdo3034', 'agilent_33512b', 'agilent_33210a']) {
      const dot = wrapper.find(`.connection-dot[data-connection-source="${source}"]`)
      expect(dot.exists()).toBe(true)
      expect(dot.classes()).toContain('online')
      expect(dot.attributes('aria-label')).toBe('在线')
    }
    for (const [source, label] of [['mestek-0x14', '单元 0x14（CH1–CH3）'], ['mestek-0x15', '单元 0x15（CH4–CH13）']] as const) {
      const dot = wrapper.find(`.connection-dot[data-connection-source="${source}"]`)
      expect(dot.exists()).toBe(true)
      expect(dot.classes()).toContain('online')
      expect(dot.attributes('aria-label')).toBe(`${label} · 在线`)
    }
    expect(wrapper.findAll('.mestek-card .mestek-row')).toHaveLength(13)
    expect(wrapper.findAll('.mestek-card .mestek-row td')).toHaveLength(65)
    expect(wrapper.find('.mestek-card [data-channel="CH1"] [data-metric="setI_A"]').text()).toBe('3')
    expect(wrapper.findAll('.generator-card .generator-row')).toHaveLength(3)
    expect(wrapper.findAll('.generator-card [data-metric="amplitude_V"]')).toHaveLength(3)
    expect(wrapper.findAll('.generator-card [data-metric="frequency_Hz"]')).toHaveLength(3)
    expect(wrapper.findAll('.scopes-card .scope-reading')).toHaveLength(6)
    expect(wrapper.findAll('.scopes-card [data-source="rigol_dho814"]')).toHaveLength(4)
    expect(wrapper.findAll('.scopes-card [data-source="tek_mdo3034"]')).toHaveLength(2)
    expect(wrapper.find('.primary-grid svg').exists()).toBe(false)
    expect(wrapper.find('.keithley6485-card .metric-panel').exists()).toBe(true)
    expect(wrapper.findAll('.keithley6485-card .axis-y span')).toHaveLength(3)
    expect(wrapper.findAll('.keithley6485-card .axis-line')).toHaveLength(2)
    expect(wrapper.find('.keithley6485-ma-card .metric-panel').exists()).toBe(true)
    const cards = wrapper.findAll('.source-card')
    const picoIndex = cards.findIndex((card) => card.classes().includes('keithley6485-card'))
    const maIndex = cards.findIndex((card) => card.classes().includes('keithley6485-ma-card'))
    expect(maIndex).toBe(picoIndex + 1)
    expect(wrapper.find('.mestek-card').text()).toContain('13/13 通道有读数')
    expect(wrapper.find('.mestek-card .source-title').text()).toContain('主动 FC03 只读')
    expect(wrapper.find('.mestek-card').text()).toContain('待现场标定')
    expect(wrapper.find('.mestek-card').text()).not.toContain('01 02 03')
    expect(getElectricalHistory).toHaveBeenCalledTimes(1)
    expect(getElectricalHistory).toHaveBeenCalledWith({
      source: 'keithley6485', channel: 'CH1', metric: 'current_A', from: '-30m', limit: 1000
    })
    wrapper.unmount()
  })

  it('设备断开时指示灯显示红色离线状态', async () => {
    const latest = makeLatest()
    latest.sources = latest.sources.map((item) =>
      item.source === 'agilent_33512b' ? { ...item, connected: false, status: 'degraded' } : item
    )
    vi.mocked(getElectricalLatest).mockResolvedValue(latest)
    const wrapper = await mountView()
    const offline = wrapper.find('.connection-dot[data-connection-source="agilent_33512b"]')
    expect(offline.classes()).not.toContain('online')
    expect(offline.attributes('aria-label')).toBe('离线')
    expect(wrapper.find('.connection-dot[data-connection-source="agilent_33210a"]').classes()).toContain('online')
    wrapper.unmount()
  })

  it('MESTEK 两个单元指示灯分别跟随 units 的 connected 状态', async () => {
    const latest = makeLatest()
    latest.sources = latest.sources.map((item) =>
      item.source === 'mestek' ? { ...item, units: mestekUnits([true, false]) } : item
    )
    vi.mocked(getElectricalLatest).mockResolvedValue(latest)
    const wrapper = await mountView()
    const unit14 = wrapper.find('.connection-dot[data-connection-source="mestek-0x14"]')
    const unit15 = wrapper.find('.connection-dot[data-connection-source="mestek-0x15"]')
    expect(unit14.classes()).toContain('online')
    expect(unit14.attributes('aria-label')).toBe('单元 0x14（CH1–CH3） · 在线')
    expect(unit15.classes()).not.toContain('online')
    expect(unit15.attributes('aria-label')).toBe('单元 0x15（CH4–CH13） · 离线')
    wrapper.unmount()
  })

  it('打火灯严格按阈值显示红色、绿色和无电流，缺数据为未知', async () => {
    const latest = makeLatest()
    latest.samples = latest.samples.filter((item) => !(item.source === 'mestek' && item.channel === 'CH4' && item.metric === 'I_A'))
    vi.mocked(getElectricalLatest).mockResolvedValue(latest)
    const wrapper = await mountView()
    const channel = (number: number) => wrapper.find(`.mestek-card [data-channel="CH${number}"] .arc-status`)
    expect(channel(1).attributes('data-state')).toBe('danger')
    expect(channel(1).text()).toBe('打火')
    expect(channel(2).attributes('data-state')).toBe('safe')
    expect(channel(2).text()).toBe('正常')
    expect(channel(3).attributes('data-state')).toBe('safe')
    expect(channel(3).text()).toBe('无电流')
    expect(channel(4).attributes('data-state')).toBe('unknown')
    expect(channel(4).text()).toBe('未知')
    wrapper.unmount()
  })

  it('只将皮安计历史样本生成趋势，未映射数据不会进入读数或图', async () => {
    const latest = makeLatest()
    latest.samples = []
    vi.mocked(getElectricalLatest).mockResolvedValue(latest)
    vi.mocked(getElectricalHistory).mockResolvedValue({
      points: [
        { ...sample('keithley6485', 'CH1', 'current_A', 1.2e-9, 'A'), time: '2026-11-17T07:59:00Z' },
        { ...sample('mestek', 'UNMAPPED', 'I_A', 9, 'A'), time: '2026-11-17T07:59:00Z' }
      ]
    })
    const wrapper = await mountView()
    expect(wrapper.find('.keithley6485-card svg').exists()).toBe(true)
    expect(wrapper.find('.primary-grid svg').exists()).toBe(false)
    expect(wrapper.find('.mestek-card').text()).not.toContain('01 02 03')
    wrapper.unmount()
  })

  it('6485 原始卡片下方绘制 10 点滑动平均图及当前均值', async () => {
    const latest = makeLatest()
    latest.samples = []
    vi.mocked(getElectricalLatest).mockResolvedValue(latest)
    vi.mocked(getElectricalHistory).mockResolvedValue({
      points: Array.from({ length: 12 }, (_, index) => ({
        ...sample('keithley6485', 'CH1', 'current_A', index + 1, 'nA'),
        time: `2026-11-17T07:59:${String(index).padStart(2, '0')}Z`
      }))
    })
    const wrapper = await mountView()
    expect(wrapper.find('.keithley6485-card svg').exists()).toBe(true)
    const movingCard = wrapper.find('.keithley6485-ma-card')
    expect(movingCard.exists()).toBe(true)
    expect(movingCard.text()).toContain('6485 滑动平均')
    expect(movingCard.text()).toContain('窗口 10 点')
    expect(movingCard.find('svg').exists()).toBe(true)
    expect(movingCard.find('.metric-reading strong').text()).toBe('7.5')
    expect(wrapper.findAll('.keithley6485-card .axis-x span')).toHaveLength(3)
    expect(movingCard.findAll('.axis-y span').map((label) => label.text())).toEqual(['7.5', '6.5', '5.5'])
    expect(movingCard.findAll('.axis-x span')).toHaveLength(3)
    expect(movingCard.findAll('.axis-x span').every((label) => /^\d{2}:\d{2}:\d{2}$/.test(label.text()))).toBe(true)
    wrapper.unmount()
  })

  it('四张原始卡片都提供主动连接/断开控制，滑动平均派生卡不重复提供', async () => {
    const wrapper = await mountView()
    const cards = wrapper.findAll('.source-card')
    const controlled = cards.filter((card) => card.find('.source-connection-actions').exists())
    expect(controlled).toHaveLength(4)
    for (const card of controlled) {
      const buttons = card.findAll('.source-connection-actions button').map((button) => button.text().trim())
      expect(buttons).toEqual(['主动连接', '主动断开连接'])
      expect(card.findAll('.source-connection-actions button')[0].attributes('disabled')).toBeDefined()
      expect(card.findAll('.source-connection-actions button')[1].attributes('disabled')).toBeUndefined()
    }
    expect(wrapper.find('.keithley6485-ma-card .source-connection-actions').exists()).toBe(false)
    wrapper.unmount()
  })

  it('管理员可对信号源组主动断开再连接，请求期间防重复且按源逐个调用接口', async () => {
    const enabledLatest = makeLatest()
    const disabledGenerators = {
      ...enabledLatest,
      sources: enabledLatest.sources.map((source) =>
        ['agilent_33512b', 'agilent_33210a'].includes(source.source)
          ? { ...source, enabled: false, status: 'disabled' as const, connected: false }
          : source
      )
    }
    let generatorsEnabled = true
    vi.mocked(getElectricalLatest).mockReset().mockImplementation(async () => generatorsEnabled ? enabledLatest : disabledGenerators)
    let resolveToggle!: (value: { data: unknown; requestId: string }) => void
    const pendingToggle = new Promise<{ data: unknown; requestId: string }>((resolve) => {
      resolveToggle = resolve
    })
    vi.mocked(setElectricalSourceEnabled).mockReset().mockImplementation((() => pendingToggle.then((value) => {
      generatorsEnabled = false
      return value
    })) as never)
    const wrapper = await mountView()
    const generatorCard = wrapper.find('.generator-card')
    const actionButtons = () => generatorCard.findAll('.source-connection-actions button')
    expect(actionButtons()[1].text().trim()).toBe('主动断开连接')
    const disconnectButton = () => actionButtons()[1]
    await disconnectButton().trigger('click')
    expect(setElectricalSourceEnabled).toHaveBeenCalledTimes(2)
    expect(setElectricalSourceEnabled).toHaveBeenNthCalledWith(1, 'agilent_33512b', false)
    expect(setElectricalSourceEnabled).toHaveBeenNthCalledWith(2, 'agilent_33210a', false)
    await nextTick()
    expect(disconnectButton().attributes('disabled')).toBeDefined()
    await disconnectButton().trigger('click')
    expect(setElectricalSourceEnabled).toHaveBeenCalledTimes(2)
    resolveToggle({ data: {}, requestId: 'req-disconnect' })
    await flushPromises()
    expect(generatorCard.text()).toContain('已停用')
    expect(generatorCard.findAll('.source-connection-actions button')[0].attributes('disabled')).toBeUndefined()
    expect(generatorCard.findAll('.source-connection-actions button')[1].attributes('disabled')).toBeDefined()

    vi.mocked(setElectricalSourceEnabled).mockReset().mockImplementation((async () => {
      generatorsEnabled = true
      return { data: {} as never, requestId: 'req-connect' }
    }) as never)
    await generatorCard.findAll('.source-connection-actions button')[0].trigger('click')
    await flushPromises()
    expect(setElectricalSourceEnabled).toHaveBeenCalledTimes(2)
    expect(setElectricalSourceEnabled).toHaveBeenNthCalledWith(1, 'agilent_33512b', true)
    expect(setElectricalSourceEnabled).toHaveBeenNthCalledWith(2, 'agilent_33210a', true)
    wrapper.unmount()
  })

  it('非管理员不显示采集源主动连接/断开控制', async () => {
    const wrapper = await mountView('maintainer')
    expect(wrapper.findAll('.source-connection-actions')).toHaveLength(0)
    wrapper.unmount()
  })
})
