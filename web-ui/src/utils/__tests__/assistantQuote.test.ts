import { describe, it, expect, beforeEach } from 'vitest'
import { consumeAssistantQuote, setAssistantQuote } from '../assistantQuote'

beforeEach(() => {
  sessionStorage.clear()
})

describe('assistantQuote', () => {
  it('set + consume roundtrip，取走即清', () => {
    setAssistantQuote({ title: '日志 abc123', text: '请基于以下日志内容回答：\n内容' })
    expect(sessionStorage.getItem('assistant_quote')).not.toBeNull()
    const quote = consumeAssistantQuote()
    expect(quote).toEqual({ title: '日志 abc123', text: '请基于以下日志内容回答：\n内容' })
    expect(sessionStorage.getItem('assistant_quote')).toBeNull()
    expect(consumeAssistantQuote()).toBeNull()
  })

  it('空文本/null 不产生草稿', () => {
    sessionStorage.setItem('assistant_quote', JSON.stringify({ title: 'x', text: '   ' }))
    expect(consumeAssistantQuote()).toBeNull()
    sessionStorage.setItem('assistant_quote', 'null')
    expect(consumeAssistantQuote()).toBeNull()
  })

  it('非法 JSON 返回 null 并清理', () => {
    sessionStorage.setItem('assistant_quote', '{broken')
    expect(consumeAssistantQuote()).toBeNull()
    expect(sessionStorage.getItem('assistant_quote')).toBeNull()
  })

  it('缺省标题回退「引用」，超长文本截断到 6000 字', () => {
    setAssistantQuote({ title: '  ', text: 'a'.repeat(7000) })
    const quote = consumeAssistantQuote()
    expect(quote?.title).toBe('引用')
    expect(quote?.text.length).toBe(6000)
  })
})
