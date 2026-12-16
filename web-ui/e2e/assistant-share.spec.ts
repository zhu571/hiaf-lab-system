import { expect, test } from '@playwright/test'
import { ADMIN, api, login, unique } from './helpers'

// 用例：助手会话只读分享链接 —— 创建分享 → 公开页只读展示 → 撤销后不可用（无 LLM 依赖）。
type SessionCreated = { id: string; title: string }
type ShareCreated = { id: string; token: string }

test.describe('助手只读分享链接', () => {
  let sessionId = ''

  test.afterEach(async ({ page }) => {
    if (sessionId) {
      await api(page, 'DELETE', `/api/v1/assistant/sessions/${sessionId}`).catch(() => undefined)
      sessionId = ''
    }
  })

  test('创建分享 → 公开页只读展示 → 撤销后不可用', async ({ page }) => {
    await login(page, ADMIN.username, ADMIN.password)

    const title = unique('e2e 分享会话')
    const session = await api<SessionCreated>(page, 'POST', '/api/v1/assistant/sessions', { title })
    sessionId = session.id

    const content = unique('e2e 分享消息：真空检漏合格')
    await api(page, 'POST', `/api/v1/assistant/sessions/${session.id}/messages`, { content })

    const share = await api<ShareCreated>(
      page,
      'POST',
      `/api/v1/assistant/sessions/${session.id}/shares`,
      { expires_in_days: 1 }
    )

    await page.goto(`/share/${share.token}`)
    const pageBody = page.locator('.share-page')
    await expect(pageBody).toContainText(title)
    await expect(pageBody).toContainText(content)
    await expect(pageBody).toContainText('只读分享')
    // 只读：没有输入框/撤销入口
    await expect(pageBody.locator('textarea')).toHaveCount(0)
    await expect(pageBody.getByRole('button', { name: '撤销' })).toHaveCount(0)

    await api(page, 'POST', `/api/v1/assistant/sessions/${session.id}/shares/${share.id}/revoke`, {})
    await page.reload()
    await expect(page.locator('.share-page')).toContainText('分享链接不存在')
  })
})
