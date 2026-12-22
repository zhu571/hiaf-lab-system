// 统一的浏览器 Blob 下载：临时 <a download> 必须挂载到 document 再 click（Safari/Firefox 对游离节点
// 可能忽略），click 后立即移除节点，但 object URL 延迟 1 秒释放，避免部分浏览器异步启动下载时 URL
// 已被提前 revoke 导致下载取消/失败。

export const BLOB_URL_REVOKE_DELAY_MS = 1_000

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.style.display = 'none'
  document.body.appendChild(link)
  try {
    link.click()
  } finally {
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), BLOB_URL_REVOKE_DELAY_MS)
  }
}
