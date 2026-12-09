export const APP_TOAST_KEY = 'config-table-toast'

/** 把任意配置值转成可写入剪贴板的完整文本，不做界面摘要或截断。 */
export function formatCopyText(value: unknown): string {
  if (value === undefined) return ''
  if (value === null) return 'null'
  if (typeof value === 'string') return value
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return String(value)
  try {
    return JSON.stringify(value, null, 2)
  } catch (error) {
    console.error('序列化复制内容失败', error)
    throw error
  }
}

export async function copyText(text: string): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return
    }
  } catch (error) {
    console.warn('Clipboard API 写入失败，改用兜底复制', error)
  }

  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', 'true')
  area.style.position = 'fixed'
  area.style.top = '0'
  area.style.left = '0'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.focus()
  area.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } finally {
    document.body.removeChild(area)
  }
  if (!ok) {
    throw new Error('复制失败')
  }
}
