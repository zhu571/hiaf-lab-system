import { expect, test } from '@playwright/test'
import { ADMIN, api, login, unique } from './helpers'

// 用例：助手会话文本附件 —— 经 API 上传后助手页显示文件名标签，点关闭删除后消失（无 LLM 依赖）。
type SessionCreated = { id: string; title: string }
type AttachmentCreated = { id: string; filename: string; size_bytes: number }

test.describe('助手会话文本附件', () => {
  let sessionId = ''

  test.afterEach(async ({ page }) => {
    if (sessionId) {
      await api(page, 'DELETE', `/api/v1/assistant/sessions/${sessionId}`).catch(() => undefined)
      sessionId = ''
    }
  })

  test('API 上传附件 → 助手页显示标签 → 删除后消失', async ({ page }) => {
    await login(page, ADMIN.username, ADMIN.password)

    const title = unique('e2e 附件会话')
    const session = await api<SessionCreated>(page, 'POST', '/api/v1/assistant/sessions', { title })
    sessionId = session.id

    const filename = `${unique('e2e-notes').replace(/[^a-zA-Z0-9-]/g, '-')}.txt`
    const attachment = await api<AttachmentCreated>(
      page,
      'POST',
      `/api/v1/assistant/sessions/${session.id}/attachments`,
      { filename, content: 'e2e 附件：样品编号 HIAF-99，测试温度 4.2 K' }
    )
    expect(attachment.id).toBeTruthy()

    await page.goto('/assistant')
    const sessionItem = page.locator('.assistant-session', { hasText: title })
    await expect(sessionItem).toBeVisible()
    await sessionItem.click()

    const tags = page.locator('.assistant-attachments .el-tag', { hasText: filename })
    // el-tag 增删带 zoom 过渡，过渡期间 DOM 会同时存在进出两个同文案节点；用 .first() 避开 strict mode。
    await expect(tags.first()).toBeVisible()

    await page.locator('.assistant-attachments .el-tag__close').first().click()
    await expect(tags).toHaveCount(0)
    const list = await api<{ items: { id: string }[] }>(
      page,
      'GET',
      `/api/v1/assistant/sessions/${session.id}/attachments`
    )
    expect(list.items).toHaveLength(0)
  })
})
