import yaml from 'js-yaml'
import type { ConfigFormat, ValueType } from '../types/config'

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isObjectArray(value: unknown): value is Record<string, unknown>[] {
  return Array.isArray(value) && value.length > 0 && value.every((item) => isPlainObject(item))
}

export function isContainer(value: unknown): value is Record<string, unknown> | unknown[] {
  return isPlainObject(value) || Array.isArray(value)
}

export function canDisplayAsTable(value: unknown): boolean {
  return isPlainObject(value) || Array.isArray(value)
}

export function getValueType(value: unknown): ValueType {
  if (value === null || value === undefined) return 'null'
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'object') return 'object'
  if (typeof value === 'boolean') return 'boolean'
  if (typeof value === 'number') return 'number'
  return 'string'
}

export function convertValueToType(value: unknown, targetType: ValueType): unknown {
  const currentType = getValueType(value)
  if (currentType === targetType) return value

  switch (targetType) {
    case 'string':
      if (value === null || value === undefined) return ''
      if (typeof value === 'object') return JSON.stringify(value)
      return String(value)
    case 'number': {
      if (typeof value === 'boolean') return value ? 1 : 0
      const parsed = Number(value)
      return Number.isFinite(parsed) ? parsed : 0
    }
    case 'boolean':
      if (typeof value === 'string') {
        const lower = value.trim().toLowerCase()
        if (lower === 'false' || lower === '0' || lower === '' || lower === 'no') return false
        return true
      }
      return Boolean(value)
    case 'null':
      return null
    case 'object':
      if (Array.isArray(value)) {
        const obj: Record<string, unknown> = {}
        value.forEach((v, i) => {
          obj[`item_${i}`] = v
        })
        return obj
      }
      return {}
    case 'array':
      if (isPlainObject(value)) {
        return Object.values(value)
      }
      if (value === null || value === undefined || value === '') return []
      return [value]
  }
}

export function deepClone<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    return value.map((item) => deepClone(item)) as unknown as T
  }
  const result: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    result[k] = deepClone(v)
  }
  return result as T
}

export function detectFormat(filename?: string, content?: string): ConfigFormat {
  if (filename) {
    const lower = filename.toLowerCase()
    if (lower.endsWith('.yaml') || lower.endsWith('.yml')) return 'yaml'
    if (lower.endsWith('.json')) return 'json'
  }
  if (content) {
    const trimmed = content.trim()
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        JSON.parse(trimmed)
        return 'json'
      } catch {
        // fall through to yaml
      }
    }
  }
  return 'yaml'
}

export type ParseResult =
  | { ok: true; data: unknown; format: ConfigFormat }
  | { ok: false; error: string; format: ConfigFormat }

export function parseConfig(content: string, formatHint?: ConfigFormat): ParseResult {
  const trimmed = content.trim()
  const guessedFormat = formatHint ?? detectFormat(undefined, content)

  if (!trimmed) {
    return { ok: true, data: null, format: guessedFormat }
  }

  if (guessedFormat === 'json') {
    try {
      const data = JSON.parse(trimmed)
      return { ok: true, data, format: 'json' }
    } catch (jsonErr) {
      // If no explicit hint was given, try YAML as fallback
      if (!formatHint) {
        try {
          const data = yaml.load(trimmed)
          return { ok: true, data: data === undefined ? null : data, format: 'yaml' }
        } catch {
          // return original JSON error
        }
      }
      const message = jsonErr instanceof Error ? jsonErr.message : String(jsonErr)
      return { ok: false, error: message, format: 'json' }
    }
  }

  try {
    const data = yaml.load(trimmed)
    return { ok: true, data: data === undefined ? null : data, format: 'yaml' }
  } catch (yamlErr) {
    const message = yamlErr instanceof Error ? yamlErr.message : String(yamlErr)
    return { ok: false, error: message, format: 'yaml' }
  }
}

export function serializeConfig(data: unknown, format: ConfigFormat): string {
  if (format === 'json') {
    return JSON.stringify(data, null, 2)
  }
  return yaml.dump(data, {
    indent: 2,
    lineWidth: -1,
    noRefs: true,
    sortKeys: false,
  })
}

export function getContainerSummary(value: Record<string, unknown> | unknown[]): {
  badge: string
  preview: string
} {
  if (Array.isArray(value)) {
    const badge = `[ ${value.length} ${value.length === 1 ? 'item' : 'items'} ]`
    if (value.length === 0) return { badge, preview: '空数组' }
    if (isObjectArray(value)) {
      const keys = Array.from(new Set(value.flatMap((row) => Object.keys(row))))
      const keyPreview = keys.slice(0, 4).join(', ') + (keys.length > 4 ? ', ...' : '')
      return { badge, preview: `列: ${keyPreview}` }
    }
    const itemsPreview = value
      .slice(0, 3)
      .map((item) => (isContainer(item) ? (Array.isArray(item) ? '[...]' : '{...}') : String(item)))
      .join(', ')
    return { badge, preview: itemsPreview + (value.length > 3 ? ', ...' : '') }
  }

  const keys = Object.keys(value)
  const badge = `{ ${keys.length} ${keys.length === 1 ? 'key' : 'keys'} }`
  if (keys.length === 0) return { badge, preview: '空对象' }
  const pairs = keys.slice(0, 3).map((k) => {
    const v = value[k]
    const vText = isContainer(v) ? (Array.isArray(v) ? `[${v.length}]` : '{...}') : String(v)
    return `${k}: ${vText}`
  })
  return { badge, preview: pairs.join(', ') + (keys.length > 3 ? ', ...' : '') }
}

export function formatValueDisplay(value: unknown): string {
  if (value === undefined) return '—'
  if (value === null) return 'null'
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}
