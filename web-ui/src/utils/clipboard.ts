// 剪贴板工具：Clipboard API 仅在安全上下文（HTTPS/localhost）可用。
// 内网 HTTP 访问时退回临时只读 textarea + document.execCommand('copy')，并确保清理临时节点。
export async function copyTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      // 部分浏览器在权限拒绝/非聚焦时会提供 clipboard.writeText 但 reject，继续尝试 execCommand 降级
    }
  }
  const helper = document.createElement('textarea')
  helper.value = text
  helper.setAttribute('readonly', '')
  helper.style.position = 'fixed'
  helper.style.top = '0'
  helper.style.left = '-9999px'
  document.body.appendChild(helper)
  helper.select()
  let copied = false
  try {
    copied = typeof document.execCommand === 'function' && document.execCommand('copy')
  } finally {
    helper.remove()
  }
  if (!copied) throw new Error('clipboard unavailable')
}
