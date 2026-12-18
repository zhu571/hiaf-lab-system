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

  test.afterEach(async ({ page }) => {
    if (sessionId) {
      await api(page, 'DELETE', `/api/v1/assistant/sessions/${sessionId}`).catch(() => undefined)
      sessionId = ''
    }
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
})
