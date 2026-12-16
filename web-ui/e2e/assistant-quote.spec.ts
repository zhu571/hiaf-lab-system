import { expect, test } from '@playwright/test'
import { ADMIN, api, createProjectViaApi, login, unique } from './helpers'

// 用例：日志详情「问 AI」→ 助手页自动新建引用会话并预填引用草稿（前端跨页引用，不触发 LLM）。
type LogCreated = { id: string; content: string }
type AssistantSession = { id: string; title: string; status: string }

test.describe('日志「问 AI」引用', () => {
  let sessionId = ''

  test.afterEach(async ({ page }) => {
    if (sessionId) {
      await api(page, 'DELETE', `/api/v1/assistant/sessions/${sessionId}`).catch(() => undefined)
      sessionId = ''
    }
  })

  test('日志详情点击「问 AI」→ 助手页预填引用文本', async ({ page }) => {
    await login(page, ADMIN.username, ADMIN.password)

    const project = await createProjectViaApi(page, unique('e2e-quote'))
    const content = unique('e2e 引用日志：真空烘烤 120 度')
    const log = await api<LogCreated>(page, 'POST', `/api/v1/projects/${project.id}/logs`, {
      category: 'general',
      content
    })

    await page.goto(`/logs/${log.id}`)
    await expect(page.locator('.page')).toContainText(content)

    await page.getByRole('button', { name: '问 AI' }).click()
    await page.waitForURL((url) => url.pathname === '/assistant')

    await expect(page.locator('.assistant-main-head')).toContainText('引用：日志')
    const textarea = page.locator('.assistant-compose textarea')
    await expect(textarea).toHaveValue(new RegExp(content.slice(0, 12)))

    // 记录自动新建的引用会话，teardown 归档（E2E DB 每次运行会重建，归档作为显式收尾）
    const sessions = await api<{ items: AssistantSession[] }>(
      page,
      'GET',
      '/api/v1/assistant/sessions?limit=50'
    )
    sessionId = sessions.items.find((s) => s.title.startsWith('引用：日志'))?.id ?? ''
  })
})
