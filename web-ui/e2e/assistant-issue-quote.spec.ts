import { expect, test } from '@playwright/test'
import { ADMIN, api, createProjectViaApi, login, unique } from './helpers'

// 用例：Issue 抽屉「问 AI」→ 助手页自动新建引用会话并预填引用文本（前端跨页引用，不触发 LLM）。
type IssueCreated = { id: string; title: string }
type AssistantSession = { id: string; title: string }

test.describe('Issue「问 AI」引用', () => {
  let sessionId = ''

  test.afterEach(async ({ page }) => {
    if (sessionId) {
      await api(page, 'DELETE', `/api/v1/assistant/sessions/${sessionId}`).catch(() => undefined)
      sessionId = ''
    }
  })

  test('Issue 抽屉点击「问 AI」→ 助手页预填引用文本', async ({ page }) => {
    await login(page, ADMIN.username, ADMIN.password)

    // project code 上限 32 字符：'e2e-iq' + unique 后缀约 25 字符（'e2e-issue-quote' 会到 34）。
    const project = await createProjectViaApi(page, unique('e2e-iq'))
    // Issue 只能在 active 项目创建：新建项目默认 draft，先 activate。
    await api(page, 'POST', `/api/v1/projects/${project.id}/transition`, { action: 'activate' })
    const title = unique('e2e 引用 Issue：真空度偏低')
    const description = unique('e2e Issue 描述：离子泵电流升高，需检查密封')
    const issue = await api<IssueCreated>(page, 'POST', `/api/v1/projects/${project.id}/issues`, {
      title,
      description,
      severity: 'high'
    })
    expect(issue.id).toBeTruthy()

    await page.goto(`/projects/${project.id}/issues`)
    await page.locator('.issue-card', { hasText: title }).click()
    // 页面里可能有多份 el-drawer（其它抽屉常驻 DOM）：按标题定位当前打开的 Issue 抽屉。
    const drawer = page.locator('.el-drawer', { hasText: title })
    await expect(drawer).toBeVisible()

    await drawer.getByRole('button', { name: '问 AI' }).click()
    await page.waitForURL((url) => url.pathname === '/assistant')

    await expect(page.locator('.assistant-main-head')).toContainText('引用：Issue')
    const textarea = page.locator('.assistant-compose textarea')
    await expect(textarea).toHaveValue(new RegExp(description.slice(0, 12)))
    await expect(textarea).toHaveValue(new RegExp(title.slice(0, 12)))

    const sessions = await api<{ items: AssistantSession[] }>(
      page,
      'GET',
      '/api/v1/assistant/sessions?limit=50'
    )
    sessionId = sessions.items.find((s) => s.title.startsWith('引用：Issue'))?.id ?? ''
  })
})
