// assistantQuote：日志/Issue 等页面「问 AI」的跨页草稿传递。
// 只放 sessionStorage（一次性、同标签页、离开即清），不放全局 Pinia store（约定仅 auth/project 两个全局 store）。
export type AssistantQuote = {
  title: string
  text: string
}

const STORAGE_KEY = 'assistant_quote'
const MAX_TEXT_LENGTH = 6000

export function setAssistantQuote(quote: AssistantQuote): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ title: quote.title, text: quote.text }))
  } catch {
    // sessionStorage 不可用（隐私模式/配额）时静默失败，不影响原页面
  }
}

export function consumeAssistantQuote(): AssistantQuote | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    sessionStorage.removeItem(STORAGE_KEY)
    const parsed = JSON.parse(raw) as Partial<AssistantQuote> | null
    if (typeof parsed?.text !== 'string' || !parsed.text.trim()) return null
    const title = typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim() : '引用'
    return { title, text: parsed.text.slice(0, MAX_TEXT_LENGTH) }
  } catch {
    try {
      sessionStorage.removeItem(STORAGE_KEY)
    } catch {
      // ignore
    }
    return null
  }
}
