import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { ElMessageBox } from 'element-plus'
import AdminUsersView from '@/views/AdminUsersView.vue'
import FormDialog from '@/components/base/FormDialog.vue'
import { createTestI18n } from '@/test-utils/setup'
import { useAuthStore } from '@/stores/auth'
import type { UserInfo } from '@/api/auth'

// AdminUsersView 页面测试（测试方案 §3.2 🟡）：用户列表 + admin 专属操作按钮显隐（自身行隐藏）。

vi.mock('@/api/auth', () => ({
  listUsers: vi.fn(),
  createUser: vi.fn(),
  updateUser: vi.fn(),
  resetPassword: vi.fn(),
  listInvitationCodes: vi.fn().mockResolvedValue({ items: [], total: 0, page: 1, per_page: 20 }),
  createInvitationCode: vi.fn(),
  revokeInvitationCode: vi.fn(),
  login: vi.fn(),
  refresh: vi.fn(),
  me: vi.fn(),
  updateProfile: vi.fn(),
  logout: vi.fn()
}))

import { createInvitationCode, listInvitationCodes, listUsers, resetPassword, revokeInvitationCode, updateUser } from '@/api/auth'

function makeUser(overrides: Partial<UserInfo> = {}): UserInfo {
  return {
    id: 'user_01',
    username: 'haofan',
    display_name: '郝帆',
    role: 'admin',
    must_change_password: false,
    created_at: '2026-01-01T00:00:00+08:00',
    disabled: false,
    language: 'zh',
    ...overrides
  }
}

async function mountView() {
  const pinia = createPinia()
  setActivePinia(pinia)
  useAuthStore(pinia).user = makeUser({ id: 'admin_self', role: 'admin' })
  const wrapper = mount(AdminUsersView, {
    global: {
      plugins: [createTestI18n(), pinia],
      stubs: {
        teleport: true,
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
  vi.mocked(listUsers).mockReset()
  vi.mocked(updateUser).mockReset()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('AdminUsersView 用户列表', () => {
  it('用户列表渲染（用户名/角色/状态），非本人行显示角色变更/重置密码/停用入口', async () => {
    vi.mocked(listUsers).mockResolvedValue([
      makeUser({ id: 'admin_self', username: 'haofan' }),
      makeUser({ id: 'user_02', username: 'zhangsan', role: 'viewer' }),
      makeUser({ id: 'user_03', username: 'lisi', role: 'member', disabled: true })
    ])
    const wrapper = await mountView()
    expect(listUsers).toHaveBeenCalled()
    expect(wrapper.text()).toContain('haofan')
    expect(wrapper.text()).toContain('zhangsan')
    // 自身行（admin_self）显示「当前账户」无操作按钮
    expect(wrapper.text()).toContain('当前账户')
    const actionButtons = wrapper.findAll('button').map((b) => b.text().trim())
    expect(actionButtons).toEqual(expect.arrayContaining(['角色变更', '重置密码', '停用']))
  })

  it('admin 专属操作：确认后调 updateUser（停用/启用），加载失败 StateBlock 错误 + 重试', async () => {
    vi.mocked(listUsers)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce([makeUser({ id: 'user_02', username: 'zhangsan', role: 'viewer' })])
    vi.mocked(updateUser).mockResolvedValue({ data: makeUser({ id: 'user_02', disabled: true }), requestId: 'req-1' })
    const wrapper = await mountView()
    await flushPromises()
    expect(wrapper.find('.state-block-error').exists()).toBe(true)
    await wrapper.findAll('button').find((b) => b.text().trim() === '重试')!.trigger('click')
    await flushPromises()
    expect(listUsers).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.state-block-error').exists()).toBe(false)
    // 停用按钮（ElMessageBox.confirm 默认 resolve）→ updateUser({disabled:true})
    const stops = wrapper.findAll('button').filter((b) => b.text().trim() === '停用')

    // el-table 存在隐藏测量副本按钮，限定 tbody 内真实行按钮
    const disableBtn = wrapper.findAll('button').find((b) => b.text().trim() === '停用' && b.element.closest('tbody'))!
    await disableBtn.trigger('click')
    await flushPromises()
    expect(updateUser).toHaveBeenCalledWith('user_02', { disabled: true })
  })

  it('切换邀请码状态筛选立即重新加载，旧状态迟到响应不覆盖新筛选结果', async () => {
    vi.mocked(listUsers).mockResolvedValue([])
    const makeInvitation = (id: string, prefix: string, status: 'active' | 'used') => ({
      id,
      code_prefix: prefix,
      status,
      created_by: 'admin_self',
      used_by: null,
      expires_at: '2026-12-30T00:00:00+08:00',
      used_at: null,
      revoked_at: null,
      created_at: '2026-12-23T00:00:00+08:00'
    })
    let resolveActive!: (value: { items: ReturnType<typeof makeInvitation>[] }) => void
    const activeResponse = new Promise<{ items: ReturnType<typeof makeInvitation>[] }>((resolve) => {
      resolveActive = resolve
    })
    vi.mocked(listInvitationCodes)
      .mockReset()
      .mockResolvedValueOnce({ items: [makeInvitation('inv_init', 'INIT01', 'active')] } as never)
      .mockReturnValueOnce(activeResponse as never)
      .mockResolvedValueOnce({ items: [makeInvitation('inv_used', 'USED01', 'used')] } as never)
    const wrapper = await mountView()
    const statusSelect = wrapper.findAllComponents({ name: 'ElSelect' }).find((c) => c.classes().includes('invitation-status-select'))!
    statusSelect.vm.$emit('update:modelValue', 'active')
    statusSelect.vm.$emit('change', 'active')
    await flushPromises()
    expect(listInvitationCodes).toHaveBeenNthCalledWith(2, { status: 'active' })
    statusSelect.vm.$emit('update:modelValue', 'used')
    statusSelect.vm.$emit('change', 'used')
    await flushPromises()
    expect(listInvitationCodes).toHaveBeenNthCalledWith(3, { status: 'used' })
    expect(wrapper.text()).toContain('USED01')

    resolveActive({ items: [makeInvitation('inv_active', 'ACTIVE_OLD', 'active')] })
    await flushPromises()
    expect(wrapper.text()).toContain('USED01')
    expect(wrapper.text()).not.toContain('ACTIVE_OLD')
  })

  it('生成邀请码请求在途时重复提交只创建一次', async () => {
    vi.mocked(listUsers).mockResolvedValue([])
    vi.mocked(listInvitationCodes).mockReset().mockResolvedValue({ items: [] } as never)
    let resolveCreate!: (value: unknown) => void
    const pendingCreate = new Promise<unknown>((resolve) => {
      resolveCreate = resolve
    })
    vi.mocked(createInvitationCode).mockReset().mockReturnValueOnce(pendingCreate as never)
    const wrapper = await mountView()
    await wrapper.findAll('button').find((b) => b.text().trim() === '生成邀请码')!.trigger('click')
    await flushPromises()
    const dialog = wrapper.findComponent(FormDialog)
    dialog.vm.$emit('submit')
    await Promise.resolve()
    dialog.vm.$emit('submit')
    await flushPromises()
    expect(createInvitationCode).toHaveBeenCalledTimes(1)
    expect(createInvitationCode).toHaveBeenCalledWith({})
    resolveCreate({ data: { invitation: { id: 'inv_new' }, code: 'ONE-TIME-CODE' }, requestId: 'req-gen' })
    await flushPromises()
    expect(listInvitationCodes).toHaveBeenCalledTimes(2)
  })

  it('撤销邀请码确认/请求在途时忽略重复点击，只撤销一次', async () => {
    vi.mocked(listUsers).mockResolvedValue([])
    const activeInvitation = {
      id: 'inv_01',
      code_prefix: 'ACT001',
      status: 'active' as const,
      created_by: 'admin_self',
      used_by: null,
      expires_at: '2026-12-30T00:00:00+08:00',
      used_at: null,
      revoked_at: null,
      created_at: '2026-12-23T00:00:00+08:00'
    }
    vi.mocked(listInvitationCodes)
      .mockReset()
      .mockResolvedValueOnce({ items: [activeInvitation] } as never)
      .mockResolvedValueOnce({ items: [] } as never)
    let resolveConfirm!: (value: string) => void
    const pendingConfirm = new Promise<string>((resolve) => {
      resolveConfirm = resolve
    })
    vi.mocked(ElMessageBox.confirm).mockReset().mockReturnValueOnce(pendingConfirm as never)
    vi.mocked(revokeInvitationCode).mockReset().mockResolvedValueOnce({ data: activeInvitation, requestId: 'req-revoke' } as never)
    const wrapper = await mountView()
    const revokeButton = () => wrapper.findAll('button').find((b) => b.text().trim() === '撤销')!
    await revokeButton().trigger('click')
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    await nextTick()
    expect(revokeButton().attributes('disabled')).toBeDefined()
    await revokeButton().trigger('click')
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    expect(revokeInvitationCode).not.toHaveBeenCalled()

    resolveConfirm('confirm')
    await flushPromises()
    expect(revokeInvitationCode).toHaveBeenCalledTimes(1)
    expect(revokeInvitationCode).toHaveBeenCalledWith('inv_01')
    expect(wrapper.text()).not.toContain('ACT001')
  })

  it('停用用户确认在途时忽略重复点击，只停用一次', async () => {
    vi.mocked(listUsers).mockReset().mockResolvedValue([
      makeUser({ id: 'admin_self', username: 'haofan', role: 'admin' }),
      makeUser({ id: 'user_02', username: 'zhangsan', role: 'viewer' })
    ])
    let resolveConfirm!: (value: string) => void
    const pendingConfirm = new Promise<string>((resolve) => {
      resolveConfirm = resolve
    })
    vi.mocked(ElMessageBox.confirm).mockReset().mockReturnValueOnce(pendingConfirm as never)
    vi.mocked(updateUser).mockReset().mockResolvedValue({ data: makeUser({ id: 'user_02', disabled: true }), requestId: 'req-toggle' })
    const wrapper = await mountView()
    await flushPromises()
    const toggleButton = () => wrapper.findAll('button').find((b) => b.text().trim() === '停用' && b.element.closest('tbody'))!
    await toggleButton().trigger('click')
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    await nextTick()
    expect(toggleButton().attributes('disabled')).toBeDefined()
    await toggleButton().trigger('click')
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    expect(updateUser).not.toHaveBeenCalled()
    resolveConfirm('confirm')
    await flushPromises()
    expect(updateUser).toHaveBeenCalledTimes(1)
    expect(updateUser).toHaveBeenCalledWith('user_02', { disabled: true })
  })

  it('重置密码确认在途时忽略重复点击，只重置一次', async () => {
    vi.mocked(listUsers).mockReset().mockResolvedValue([
      makeUser({ id: 'admin_self', username: 'haofan', role: 'admin' }),
      makeUser({ id: 'user_02', username: 'zhangsan', role: 'viewer' })
    ])
    let resolveConfirm!: (value: string) => void
    const pendingConfirm = new Promise<string>((resolve) => {
      resolveConfirm = resolve
    })
    vi.mocked(ElMessageBox.confirm).mockReset().mockReturnValueOnce(pendingConfirm as never)
    vi.mocked(resetPassword).mockReset().mockResolvedValue({ data: { temporary_password: 'Temp-1234' }, requestId: 'req-reset' })
    const wrapper = await mountView()
    await flushPromises()
    const resetButton = () => wrapper.findAll('button').find((b) => b.text().trim() === '重置密码' && b.element.closest('tbody'))!
    await resetButton().trigger('click')
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    await nextTick()
    expect(resetButton().attributes('disabled')).toBeDefined()
    await resetButton().trigger('click')
    expect(ElMessageBox.confirm).toHaveBeenCalledTimes(1)
    expect(resetPassword).not.toHaveBeenCalled()
    resolveConfirm('confirm')
    await flushPromises()
    expect(resetPassword).toHaveBeenCalledTimes(1)
    expect(resetPassword).toHaveBeenCalledWith('user_02')
  })
})
