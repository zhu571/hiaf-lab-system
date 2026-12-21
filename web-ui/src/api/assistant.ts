import { api, getCSRFToken, request } from './client'

export type AssistantSession = {
  id: string
  user_id: string
  project_id?: string
  title: string
  status: 'active' | 'archived' | string
  summary: string
  last_message_at?: string
  created_at: string
  updated_at: string
}

export type AssistantMessage = {
  id: string
  session_id: string
  run_id?: string
  user_id?: string
  role: 'user' | 'assistant' | 'tool' | string
  content: string
  content_json?: Record<string, unknown>
  created_at: string
}

export type AssistantRun = {
  id: string
  session_id: string
  user_id: string
  status: string
  model: string
  prompt_version: string
  input_tokens: number
  output_tokens: number
  error?: string
  started_at: string
  finished_at?: string
}

export type AssistantRunResult = {
  run: AssistantRun
  messages: AssistantMessage[]
}

export type AssistantToolCall = {
  id: string
  run_id: string
  session_id?: string
  user_id?: string
  seq: number
  tool_name: string
  params: string
  result_digest?: string
  audit_request_id?: string
  status: string
  duration_ms: number
  created_at: string
}

export type AssistantUsage = {
  date: string
  runs: number
  input_tokens: number
  output_tokens: number
  tool_calls: number
  run_limit: number
}

export type AssistantStats = {
  window_days: number
  sessions: number
  active_sessions: number
  project_sessions: number
  runs: number
  failed_runs: number
  avg_run_duration_ms: number
  pending_tool_calls: number
  approved_tool_calls: number
  rejected_tool_calls: number
  failed_tool_calls: number
  expired_tool_calls: number
  input_tokens: number
  output_tokens: number
}

export function listAssistantSessions(params: { status?: string; limit?: number; q?: string; offset?: number } = {}) {
  return request<{ items: AssistantSession[] }>({ url: '/assistant/sessions', params })
}

export function createAssistantSession(title = '', projectId = '') {
  return request<AssistantSession>({
    url: '/assistant/sessions',
    method: 'POST',
    data: { title, project_id: projectId }
  })
}

export function updateAssistantSession(id: string, data: { title?: string; status?: string }) {
  return request<AssistantSession>({ url: `/assistant/sessions/${id}`, method: 'PATCH', data })
}

export function archiveAssistantSession(id: string) {
  return request<{ archived: boolean }>({ url: `/assistant/sessions/${id}`, method: 'DELETE' })
}

export function listAssistantMessages(id: string, params: { limit?: number; before?: string } = {}) {
  return request<{ items: AssistantMessage[]; has_more?: boolean }>({
    url: `/assistant/sessions/${id}/messages`,
    params
  })
}

export function addAssistantMessage(id: string, content: string) {
  return request<AssistantMessage>({ url: `/assistant/sessions/${id}/messages`, method: 'POST', data: { content } })
}

export function startAssistantRun(id: string, content: string) {
  return request<AssistantRunResult>({ url: `/assistant/sessions/${id}/runs`, method: 'POST', data: { content } })
}

export function getAssistantUsage() {
  return request<AssistantUsage>({ url: '/assistant/usage' })
}

// getAssistantStats 仅 admin 可用；非 admin 会收到 403。
export function getAssistantStats(days = 7) {
  return request<AssistantStats>({ url: '/admin/assistant/stats', params: { days } })
}

export function summarizeAssistantSession(id: string) {
  return request<AssistantSession>({ url: `/assistant/sessions/${id}/summary`, method: 'POST', data: {} })
}

export async function exportAssistantSession(id: string) {
  const response = await api.get(`/assistant/sessions/${id}/export`, { responseType: 'text' })
  return String(response.data)
}

export function listAssistantToolCalls(id: string) {
  return request<{ items: AssistantToolCall[] }>({ url: `/assistant/sessions/${id}/tool-calls` })
}

export function approveAssistantToolCall(sessionId: string, toolCallId: string) {
  return request<AssistantToolCall>({
    url: `/assistant/sessions/${sessionId}/tool-calls/${toolCallId}/approve`,
    method: 'POST',
    data: {}
  })
}

export function rejectAssistantToolCall(sessionId: string, toolCallId: string) {
  return request<{ rejected: boolean }>({
    url: `/assistant/sessions/${sessionId}/tool-calls/${toolCallId}/reject`,
    method: 'POST',
    data: {}
  })
}

// listAdminAssistantToolCalls 管理员跨用户工具调用列表（仅 admin；status 留空=全部）。
export function listAdminAssistantToolCalls(params: { days?: number; status?: string; limit?: number; offset?: number } = {}) {
  return request<{ items: AssistantToolCall[] }>({ url: '/admin/assistant/tool-calls', params })
}

// cancelAssistantRun 取消正在运行的 run（服务端会停止模型流并落 cancelled 状态）。
export function cancelAssistantRun(sessionId: string, runId: string) {
  return request<{ cancelled: boolean }>({
    url: `/assistant/sessions/${sessionId}/runs/${runId}/cancel`,
    method: 'POST',
    data: {}
  })
}

export type AssistantStreamHandlers = {
  onStart?: () => void
  onRun?: (runId: string) => void
  onDelta?: (delta: string) => void
  onResult: (result: AssistantRunResult) => void
  onError?: (message: string) => void
}

// startAssistantRunStream 通过 fetch 读取 SSE（POST，带 CSRF/HttpOnly Cookie）。
export async function startAssistantRunStream(
  id: string,
  content: string,
  handlers: AssistantStreamHandlers
) {
  const response = await fetch(`/api/v1/assistant/sessions/${id}/runs/stream`, {
    method: 'POST',
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': getCSRFToken()
    },
    body: JSON.stringify({ content })
  })
  if (!response.ok || !response.body) {
    let message = `HTTP ${response.status}`
    try {
      const body = await response.json()
      message = body?.error?.message || message
    } catch {
      // ignore
    }
    throw new Error(message)
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let idx = buffer.indexOf('\n\n')
    while (idx >= 0) {
      const block = buffer.slice(0, idx)
      buffer = buffer.slice(idx + 2)
      const eventLine = block.split('\n').find((line) => line.startsWith('event: '))
      const dataLine = block
        .split('\n')
        .filter((line) => line.startsWith('data: '))
        .map((line) => line.slice(6))
        .join('\n')
      const event = eventLine?.slice(7) || 'message'
      if (event === 'start') handlers.onStart?.()
      if (event === 'run' && dataLine) {
        try {
          const runId = JSON.parse(dataLine)?.run_id
          if (typeof runId === 'string' && runId) handlers.onRun?.(runId)
        } catch {
          // ignore malformed run event
        }
      }
      if ((event === 'delta' || event === 'message') && dataLine) {
        try {
          const delta = JSON.parse(dataLine)?.delta
          if (typeof delta === 'string' && delta) handlers.onDelta?.(delta)
        } catch {
          // ignore malformed delta
        }
      }
      if (event === 'result' && dataLine) handlers.onResult(JSON.parse(dataLine) as AssistantRunResult)
      if (event === 'done') {
        // done 是服务端本轮终止事件；主动取消读取，避免代理保持 SSE 连接时 sending 一直为 true
        void reader.cancel().catch(() => {})
        return
      }
      if (event === 'error') {
        let message = 'AI 服务暂时不可用'
        try {
          message = JSON.parse(dataLine)?.message || message
        } catch {
          // ignore
        }
        handlers.onError?.(message)
        void reader.cancel().catch(() => {})
        return
      }
      idx = buffer.indexOf('\n\n')
    }
  }
}

export type AssistantShare = {
  id: string
  session_id: string
  created_by: string
  expires_at: string
  revoked_at?: string
  created_at: string
}

export type AssistantShareCreated = AssistantShare & { token: string }

export type SharedAssistantMessage = {
  role: string
  content: string
  created_at: string
}

export type SharedAssistantSession = {
  title: string
  summary: string
  created_at: string
  expires_at: string
  messages: SharedAssistantMessage[]
}

// createAssistantShare：创建只读分享链接，token 明文只在响应里返回一次。
export function createAssistantShare(sessionId: string, expiresInDays: number) {
  return request<AssistantShareCreated>({
    url: `/assistant/sessions/${sessionId}/shares`,
    method: 'POST',
    data: { expires_in_days: expiresInDays }
  })
}

export function listAssistantShares(sessionId: string) {
  return request<{ items: AssistantShare[] }>({ url: `/assistant/sessions/${sessionId}/shares` })
}

export function revokeAssistantShare(sessionId: string, shareId: string) {
  return request<{ revoked: boolean }>({
    url: `/assistant/sessions/${sessionId}/shares/${shareId}/revoke`,
    method: 'POST',
    data: {}
  })
}

// getAssistantShare：公开只读快照（无需登录；token 无效/过期/撤销返回 404）。
export function getAssistantShare(token: string) {
  return request<SharedAssistantSession>({
    url: `/assistant/shares/${encodeURIComponent(token)}`
  })
}

export type AssistantAttachment = {
  id: string
  session_id: string
  user_id: string
  filename: string
  content_type: string
  size_bytes: number
  created_at: string
}

export function listAssistantAttachments(sessionId: string) {
  return request<{ items: AssistantAttachment[] }>({
    url: `/assistant/sessions/${sessionId}/attachments`
  })
}

// createAssistantAttachment：上传文本文件作为会话参考资料（正文不随列表回传）。
export function createAssistantAttachment(sessionId: string, filename: string, content: string) {
  return request<AssistantAttachment>({
    url: `/assistant/sessions/${sessionId}/attachments`,
    method: 'POST',
    data: { filename, content }
  })
}

export function deleteAssistantAttachment(sessionId: string, attachmentId: string) {
  return request<{ deleted: boolean }>({
    url: `/assistant/sessions/${sessionId}/attachments/${attachmentId}`,
    method: 'DELETE'
  })
}

export type AdminAssistantSessionDetail = {
  session: AssistantSession
  messages: AssistantMessage[]
  attachments: AssistantAttachment[]
}

// getAdminAssistantSession：管理员只读查看任意会话（仅 admin；服务端每次读取写审计）。
export function getAdminAssistantSession(sessionId: string) {
  return request<AdminAssistantSessionDetail>({
    url: `/admin/assistant/sessions/${sessionId}`
  })
}
