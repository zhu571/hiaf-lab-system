import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { createTestI18n } from '@/test-utils/setup'
import type { ScanItem } from '@/api/scans'

vi.mock('vue-router', () => ({
  useRoute: () => ({ params: { id: 'proj_01' } })
}))

vi.mock('@/api/scans', () => ({
  listScans: vi.fn(),
  getScan: vi.fn(),
  scanFileUrl: vi.fn(() => ''),
  updateScan: vi.fn(),
  uploadScan: vi.fn(),
  voidScan: vi.fn(),
  downloadScanFile: vi.fn()
}))

import ProjectScansView from '@/views/ProjectScansView.vue'
import { getScan, listScans, updateScan, uploadScan, voidScan } from '@/api/scans'

function makeScan(id: string, filename: string, overrides: Partial<ScanItem> = {}): ScanItem {
  return {
    id,
    project_id: 'proj_01',
    machine: 'GC-1',
    filename,
    source_tag: 'manual',
    tags: [],
    scan_at: '2026-12-23T04:00:00+08:00',
    scan_at_source: 'file',
    format: 'csv',
    columns: ['a'],
    row_count: 1,
    bad_rows: 0,
    txt_sha256: `sha-${id}`,
    txt_size: 10,
    txt_path: `txt/${id}.txt`,
    title: '',
    description: '',
    ingest_source: 'watcher',
    is_void: false,
    created_at: '2026-12-23T04:00:00+08:00',
    updated_at: '2026-12-23T04:00:00+08:00',
    ...overrides
  }
}

async function mountView() {
  return mount(ProjectScansView, {
    global: {
      plugins: [createTestI18n()],
      stubs: {
        teleport: true,
        ElDatePicker: true,
        ElPagination: true,
        ScanCurveChart: true,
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
}

describe('ProjectScansView filter loading', () => {
  beforeEach(() => {
    vi.mocked(listScans).mockReset()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('连续查询时旧 listScans 响应迟到不覆盖新筛选结果', async () => {
    let resolveOld!: (value: { items: ScanItem[]; total: number; page: number; per_page: number }) => void
    const oldResponse = new Promise<{ items: ScanItem[]; total: number; page: number; per_page: number }>((resolve) => {
      resolveOld = resolve
    })
    vi.mocked(listScans)
      .mockResolvedValueOnce({ items: [makeScan('initial', '初始扫描.csv')], total: 1, page: 1, per_page: 20 })
      .mockReturnValueOnce(oldResponse as never)
      .mockResolvedValueOnce({ items: [makeScan('new', '新扫描.csv', { tags: ['fresh'] })], total: 1, page: 1, per_page: 20 })
    const wrapper = await mountView()
    await flushPromises()
    expect(listScans).toHaveBeenCalledTimes(1)
    expect(wrapper.text()).toContain('初始扫描.csv')
    const annotatedSelect = wrapper.findComponent({ name: 'ElSelect' })
    const searchButton = () => wrapper.findAll('button').find((b) => b.text().trim() === '查询')!

    annotatedSelect.vm.$emit('update:modelValue', 'true')
    await searchButton().trigger('click')
    await flushPromises()
    expect(listScans).toHaveBeenNthCalledWith(2, 'proj_01', { page: 1, per_page: 20, annotated: 'true' })

    annotatedSelect.vm.$emit('update:modelValue', 'false')
    await searchButton().trigger('click')
    await flushPromises()
    expect(listScans).toHaveBeenNthCalledWith(3, 'proj_01', { page: 1, per_page: 20, annotated: 'false' })
    expect(wrapper.text()).toContain('新扫描.csv')
    expect(wrapper.text()).toContain('fresh')
    expect(listScans).toHaveBeenCalledTimes(3)
    resolveOld({ items: [makeScan('old', '旧扫描.csv')], total: 1, page: 1, per_page: 20 })
    await flushPromises()
    expect(wrapper.text()).toContain('新扫描.csv')
    expect(wrapper.text()).not.toContain('旧扫描.csv')
  })

  it('上传扫描请求在途时重复点击只上传一次', async () => {
    vi.mocked(listScans)
      .mockReset()
      .mockResolvedValueOnce({ items: [], total: 0, page: 1, per_page: 20 })
      .mockResolvedValueOnce({ items: [makeScan('uploaded', '上传扫描.csv')], total: 1, page: 1, per_page: 20 })
    let resolveUpload!: (value: ScanItem) => void
    const pendingUpload = new Promise<ScanItem>((resolve) => {
      resolveUpload = resolve
    })
    vi.mocked(uploadScan).mockReset().mockReturnValueOnce(pendingUpload as never)
    const wrapper = await mountView()
    await flushPromises()
    await wrapper.findAll('button').find((b) => b.text().trim() === '上传扫描')!.trigger('click')
    await flushPromises()
    const fileInput = wrapper.find('input[type="file"]')
    Object.defineProperty(fileInput.element, 'files', {
      value: [new File(['data'], 'upload.txt', { type: 'text/plain' })],
      configurable: true
    })
    await fileInput.trigger('change')
    const uploadButton = () => {
      const buttons = wrapper.findAll('button').filter((b) => b.text().trim() === '上传扫描')
      return buttons[buttons.length - 1]
    }
    await uploadButton().trigger('click')
    expect(uploadScan).toHaveBeenCalledTimes(1)
    await uploadButton().trigger('click')
    expect(uploadScan).toHaveBeenCalledTimes(1)
    resolveUpload(makeScan('uploaded', '上传扫描.csv'))
    await flushPromises()
    expect(listScans).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('上传扫描.csv')
  })

  it('作废扫描取消确认不发请求不报错；API 失败显示作废失败提示', async () => {
    const scan = makeScan('scan_void', '待作废.csv')
    vi.mocked(listScans).mockReset().mockResolvedValue({ items: [scan], total: 1, page: 1, per_page: 20 })
    vi.mocked(getScan).mockReset().mockResolvedValue(scan)
    vi.mocked(voidScan).mockReset().mockRejectedValueOnce(new Error('void api down'))
    vi.mocked(ElMessage.error).mockClear()
    const wrapper = await mountView()
    await flushPromises()
    await wrapper.findAll('button').find((b) => b.text().trim() === '详情')!.trigger('click')
    await flushPromises()
    const voidButton = () => wrapper.findAll('button').find((b) => b.text().trim() === '作废')!
    vi.mocked(ElMessageBox.prompt).mockRejectedValueOnce('cancel').mockResolvedValueOnce({ value: '数据异常' } as never)
    await voidButton().trigger('click')
    await flushPromises()
    expect(voidScan).not.toHaveBeenCalled()
    expect(ElMessage.error).not.toHaveBeenCalled()

    await voidButton().trigger('click')
    await flushPromises()
    expect(voidScan).toHaveBeenCalledWith('scan_void', '数据异常')
    expect(ElMessage.error).toHaveBeenCalledWith('作废扫描失败')
    expect(voidButton().attributes('disabled')).toBeUndefined()
  })

  it('快速打开两条扫描详情时，旧 getScan 迟到响应不覆盖新选中扫描', async () => {
    const scanA = makeScan('scan_a', 'A.csv', { machine: 'MACHINE_A', title: 'A 标题' })
    const scanB = makeScan('scan_b', 'B.csv', { machine: 'MACHINE_B', title: 'B 标题' })
    vi.mocked(listScans).mockReset().mockResolvedValue({ items: [scanA, scanB], total: 2, page: 1, per_page: 20 })
    let resolveA!: (value: ScanItem) => void
    const pendingA = new Promise<ScanItem>((resolve) => {
      resolveA = resolve
    })
    vi.mocked(getScan).mockReset().mockReturnValueOnce(pendingA).mockResolvedValueOnce(scanB)
    const wrapper = await mountView()
    await flushPromises()
    const details = wrapper.findAll('button').filter((b) => b.text().trim() === '详情')
    await details[0].trigger('click')
    await details[1].trigger('click')
    await flushPromises()
    expect(getScan).toHaveBeenNthCalledWith(1, 'scan_a')
    expect(getScan).toHaveBeenNthCalledWith(2, 'scan_b')
    expect(wrapper.text()).toContain('MACHINE_B')
    expect((wrapper.find('.detail input').element as HTMLInputElement).value).toBe('B 标题')

    resolveA(scanA)
    await flushPromises()
    expect(wrapper.text()).toContain('MACHINE_B')
    expect(wrapper.text()).not.toContain('MACHINE_A')
    expect((wrapper.find('.detail input').element as HTMLInputElement).value).toBe('B 标题')
  })

  it('保存扫描说明请求在途时重复点击只更新一次', async () => {
    const scan = makeScan('scan_save', '保存测试.csv')
    vi.mocked(listScans).mockReset().mockResolvedValue({ items: [scan], total: 1, page: 1, per_page: 20 })
    vi.mocked(getScan).mockReset().mockResolvedValue(scan)
    let resolveUpdate!: (value: ScanItem) => void
    const pendingUpdate = new Promise<ScanItem>((resolve) => {
      resolveUpdate = resolve
    })
    vi.mocked(updateScan).mockReset().mockReturnValueOnce(pendingUpdate as never)
    const wrapper = await mountView()
    await flushPromises()
    await wrapper.findAll('button').find((b) => b.text().trim() === '详情')!.trigger('click')
    await flushPromises()
    await wrapper.find('.detail input').setValue('新标题')
    const saveButton = () => wrapper.findAll('button').find((b) => b.text().trim() === '保存')!
    await saveButton().trigger('click')
    expect(updateScan).toHaveBeenCalledTimes(1)
    await nextTick()
    expect(saveButton().attributes('disabled')).toBeDefined()
    await saveButton().trigger('click')
    expect(updateScan).toHaveBeenCalledTimes(1)
    expect(updateScan).toHaveBeenCalledWith('scan_save', { title: '新标题', description: '', tags: [] })
    resolveUpdate(makeScan('scan_save', '保存测试.csv', { title: '新标题' }))
    await flushPromises()
    expect(saveButton().attributes('disabled')).toBeUndefined()
  })
})
