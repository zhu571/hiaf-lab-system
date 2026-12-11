import { expect, test } from '@playwright/test'
import { ADMIN, VIEWER, api, login, unique } from './helpers'

// 用例：助手页管理员健康度面板（B）与角色隔离。
// 只走真实后端 + 真实登录，不触发 LLM 请求（避免依赖 DEEPSEEK_API_KEY 与耗时）。
type Session = { id: string; title: string; status: string }

test.describe('助手页管理员健康度', () => {
  let sessionId = ''

  test.afterEach(async ({ page }) => {
    if (sessionId) {
      await api(page, 'DELETE', `/api/v1/assistant/sessions/${sessionId}`).catch(() => undefined)
    }
    sessionId = ''
  })

  test('admin 看到近 7 天健康度并能看到自己的会话', async ({ page }) => {
    await login(page, ADMIN.username, ADMIN.password)

    const title = unique('e2e-ai-admin')
    const session = await api<Session>(page, 'POST', '/api/v1/assistant/sessions', { title })
    sessionId = session.id

    await page.goto('/assistant')
    await expect(page.locator('.assistant-side h2')).toHaveText('AI 助手')
    await expect(page.locator('.assistant-stats')).toContainText('健康度')
    await expect(page.locator('.assistant-stats')).toContainText('待审批')
    // 会话列表在消息加载完成前仍可能是 spinner，断言主区标题（选中会话名）更稳
    await expect(page.locator('.assistant-main-head')).toContainText(title)
  })

  test('member 不显示健康度面板', async ({ page }) => {
    await login(page, VIEWER.username, VIEWER.password)

    await page.goto('/assistant')
    await expect(page.locator('.assistant-side')).toBeVisible()
    await expect(page.locator('.assistant-stats')).toHaveCount(0)
  })
})
