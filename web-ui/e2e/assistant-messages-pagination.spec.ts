import { expect, test, type Page } from '@playwright/test'
import { ADMIN, api, login, unique } from './helpers'

// 用例：长会话消息分页 —— 101 条消息时机首屏只取最近 100 条并贴底，「加载更早消息」以 before
// 游标补回最旧一条，同时补偿 scrollTop 保持点击前的阅读位置（无 LLM 依赖）。
type SessionCreated = { id: string; title: string }

async function seedMessages(page: Page, sessionId: string, total: number): Promise<void> {
  const csrf = await page.evaluate(() => {
    const m = document.cookie.match(/(?:^|;\s*)csrf_token=([^;]+)/)
    return m ? decodeURIComponent(m[1]) : ''
  })
  for (let i = 0; i < total; i++) {
    const res = await page.request.post(`/api/v1/assistant/sessions/${sessionId}/messages`, {
      headers: { 'X-CSRF-Token': csrf, 'Idempotency-Key': crypto.randomUUID() },
      data: { content: `分页历史消息 ${String(i).padStart(3, '0')}` }
    })
    if (!res.ok()) {
      throw new Error(`seed message ${i} failed: ${res.status()} ${await res.text()}`)
    }
  }
}

test.describe('助手长会话消息分页', () => {
  let sessionId = ''
  let newSessionId = ''

  test.afterEach(async ({ page }) => {
    for (const id of [sessionId, newSessionId]) {
      if (id) await api(page, 'DELETE', `/api/v1/assistant/sessions/${id}`).catch(() => undefined)
    }
    sessionId = ''
    newSessionId = ''
  })

  test('101 条消息首屏贴底显示最近 100 条，加载更早消息保留阅读锚点', async ({ page }) => {
    await login(page, ADMIN.username, ADMIN.password)

    const title = unique('e2e 分页会话')
    const session = await api<SessionCreated>(page, 'POST', '/api/v1/assistant/sessions', { title })
    sessionId = session.id
    await seedMessages(page, session.id, 101)

    await page.goto('/assistant')
    const sessionItem = page.locator('.assistant-session', { hasText: title })
    await expect(sessionItem).toBeVisible()
    await sessionItem.click()

    const box = page.locator('.assistant-messages')
    const messages = box.locator('.assistant-message')
    await expect(messages).toHaveCount(100)
    await expect(box).toContainText('分页历史消息 100')
    await expect(box).not.toContainText('分页历史消息 000')
    const loadEarlier = page.getByRole('button', { name: '加载更早消息' })
    await expect(loadEarlier).toBeVisible()

    // 进入会话后自动定位到最新消息底部
    await expect
      .poll(async () => box.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight))
      .toBeLessThanOrEqual(2)
    // Playwright 点击会自动把按钮滚入视口；真实用户也是先滚到顶部按钮再点。先滚动到位，
    // 再记录点击前的 scrollTop / scrollHeight，才能准确断言锚点补偿。
    await loadEarlier.scrollIntoViewIfNeeded()
    await expect.poll(async () => box.evaluate((el) => el.scrollTop)).toBeLessThanOrEqual(2)
    const before = await box.evaluate((el) => ({ top: el.scrollTop, height: el.scrollHeight }))

    await loadEarlier.click()
    await expect(messages).toHaveCount(101)
    await expect(loadEarlier).toHaveCount(0)
    await expect(box).toContainText('分页历史消息 000')

    // 前置插入后 scrollTop 应随新增的 scrollHeight 等量补偿（允许 2px 舍入误差）
    await expect
      .poll(async () =>
        box.evaluate(
          (el, prev) => Math.abs(el.scrollTop - (prev.top + el.scrollHeight - prev.height)),
          before
        )
      )
      .toBeLessThanOrEqual(2)
  })

  test('从长会话新建会话后流式输出保留下一问草稿且不出现加载更早按钮', async ({ page }) => {
    await login(page, ADMIN.username, ADMIN.password)
    const title = unique('e2e 新会话分页')
    const session = await api<SessionCreated>(page, 'POST', '/api/v1/assistant/sessions', { title })
    sessionId = session.id
    await seedMessages(page, session.id, 101)

    // 用路由截获模拟 SSE 流（不依赖 LLM），并延迟响应以模拟生成中用户继续输入
    let markStreamStarted!: () => void
    const streamStarted = new Promise<void>((resolve) => {
      markStreamStarted = resolve
    })
    await page.route('**/api/v1/assistant/sessions/*/runs/stream', async (route) => {
      markStreamStarted()
      await new Promise((resolve) => setTimeout(resolve, 1500))
      const now = new Date().toISOString()
      const newId = newSessionId || 'e2e-new-session'
      const result = {
        run: {
          id: 'e2e-run',
          session_id: newId,
          user_id: 'e2e-user',
          status: 'done',
          model: 'e2e-mock',
          prompt_version: 'v1',
          input_tokens: 0,
          output_tokens: 0,
          started_at: now
        },
        messages: [
          { id: 'e2e-msg-user', session_id: newId, role: 'user', content: '第一问', created_at: now },
          { id: 'e2e-msg-assistant', session_id: newId, role: 'assistant', content: '模拟流式回答', created_at: now }
        ]
      }
      const body = [
        'event: start',
        'data: {"status":"running"}',
        '',
        'event: run',
        'data: {"run_id":"e2e-run"}',
        '',
        'event: delta',
        'data: {"delta":"模拟流式回答"}',
        '',
        'event: result',
        `data: ${JSON.stringify(result)}`,
        '',
        'event: done',
        'data: {}',
        '',
        ''
      ].join('\n')
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
        body
      })
    })

    await page.goto('/assistant')
    const beforeIds = new Set(
      (await api<{ items: { id: string }[] }>(page, 'GET', '/api/v1/assistant/sessions?limit=50')).items.map(
        (s) => s.id
      )
    )
    const sessionItem = page.locator('.assistant-session', { hasText: title })
    await expect(sessionItem).toBeVisible()
    await sessionItem.click()
    const box = page.locator('.assistant-messages')
    await expect(box.locator('.assistant-message')).toHaveCount(100)
    const loadEarlier = page.getByRole('button', { name: '加载更早消息' })
    await expect(loadEarlier).toBeVisible()

    await page.getByRole('button', { name: '新建会话' }).click()
    // 旧会话标题也含「新会话」子串，必须等 active 真正切到新建会话并清空旧消息后再输入/发送，
    // 否则新建请求尚未返回时会话仍指向旧会话（发送按钮在 creating 期间应禁用）。
    const activeSession = page.locator('.assistant-session.active')
    await expect(activeSession).toHaveCount(1)
    await expect(activeSession).not.toContainText(title)
    await expect(box.locator('.assistant-message')).toHaveCount(0)
    const after = await api<{ items: { id: string }[] }>(
      page,
      'GET',
      '/api/v1/assistant/sessions?limit=50'
    )
    newSessionId = after.items.find((s) => !beforeIds.has(s.id))?.id ?? ''
    expect(newSessionId).toBeTruthy()

    const textarea = page.locator('.assistant-compose textarea')
    await textarea.fill('第一问')
    await page.getByRole('button', { name: '发送' }).click()
    await streamStarted
    await textarea.fill('下一个问题的草稿')

    await expect(page.locator('.assistant-messages')).toContainText('模拟流式回答', { timeout: 15000 })
    await expect(textarea).toHaveValue('下一个问题的草稿')
    await expect(page.getByRole('button', { name: '加载更早消息' })).toHaveCount(0)
    await expect(page.locator('.assistant-messages .assistant-message')).toHaveCount(2)
  })
})
