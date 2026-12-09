<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, provide, reactive, ref, watch, watchEffect, type Ref } from 'vue'
import {
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Plus,
  Trash2,
  Columns3,
  Braces,
  Brackets,
  SlidersHorizontal,
  ArrowUp,
  ArrowDown,
  RotateCcw,
  Eye,
  EyeOff,
  Check,
  X,
  Copy,
  CopyPlus,
} from 'lucide-vue-next'
import type { ExpandSignal, PathSegment, ValueType } from '../types/config'
import {
  convertValueToType,
  deepClone,
  getContainerSummary,
  getValueType,
  isContainer,
  isObjectArray,
  isPlainObject,
} from '../utils/parser'
import { formatPath, getPathChangeStatus } from '../utils/diff'
import { APP_TOAST_KEY, copyText, formatCopyText } from '../utils/clipboard'

defineOptions({ name: 'RecursiveTable' })

const props = withDefaults(
  defineProps<{
    modelValue: Record<string, unknown> | unknown[]
    originalRoot: unknown
    path?: PathSegment[]
    depth?: number
    expandSignal?: ExpandSignal
    toolsAnchorId?: string
  }>(),
  {
    path: () => [],
    depth: 0,
    toolsAnchorId: '',
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: Record<string, unknown> | unknown[]): void
}>()

const VALUE_TYPES: ValueType[] = ['string', 'number', 'boolean', 'null', 'object', 'array']
const instanceId = `rt-${Math.random().toString(36).slice(2, 10)}`

function headerToolsId(expandId: string): string {
  return `rt-tools-${instanceId}-${expandId.replace(/[^A-Za-z0-9_-]/g, '-')}`
}

interface NestedFieldTool {
  active: boolean
  title: string
  toggle: () => void
}

const nestedFieldTools = reactive<Record<string, NestedFieldTool>>({})

function registerChildFieldTool(id: string, tool: NestedFieldTool | null) {
  if (!id) return
  if (tool) nestedFieldTools[id] = tool
  else delete nestedFieldTools[id]
}

provide('registerNestedFieldTool', registerChildFieldTool)

const registerNestedFieldTool = inject<typeof registerChildFieldTool | null>(
  'registerNestedFieldTool',
  null,
)

const KEY_INPUT_FONT =
  "600 12.5px 'JetBrains Mono', 'SFMono-Regular', Menlo, Monaco, Consolas, monospace"
const CELL_INPUT_FONT =
  "400 12.5px 'JetBrains Mono', 'SFMono-Regular', Menlo, Monaco, Consolas, monospace"
const BADGE_FONT =
  "600 11.5px 'JetBrains Mono', 'SFMono-Regular', Menlo, Monaco, Consolas, monospace"
const HEADER_FONT =
  "600 11.5px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif"
const PREVIEW_FONT =
  "400 11.5px 'JetBrains Mono', 'SFMono-Regular', Menlo, Monaco, Consolas, monospace"

const TEXT_WIDTH_CACHE_KEY = '__configTableTextWidthCache'
const TEXT_WIDTH_CANVAS_KEY = '__configTableTextWidthCanvas'

function measureTextWidth(text: string, font: string): number {
  if (!text) return 0
  const host = globalThis as Record<string, unknown>
  let cache = host[TEXT_WIDTH_CACHE_KEY] as Map<string, number> | undefined
  if (!cache) {
    cache = new Map()
    host[TEXT_WIDTH_CACHE_KEY] = cache
  }
  const cacheKey = `${font}\0${text}`
  const cached = cache.get(cacheKey)
  if (cached !== undefined) return cached

  let canvas = host[TEXT_WIDTH_CANVAS_KEY] as HTMLCanvasElement | null | undefined
  if (!canvas && typeof document !== 'undefined') {
    canvas = document.createElement('canvas')
    host[TEXT_WIDTH_CANVAS_KEY] = canvas
  }
  const ctx = canvas?.getContext('2d')
  if (!ctx) return text.length * 8
  ctx.font = font
  const width = ctx.measureText(text).width
  if (cache.size > 4000) cache.clear()
  cache.set(cacheKey, width)
  return width
}

interface PanelLayout {
  left: number
  width: number
  arrowX: number
}

// Track expanded keys (for plain objects & primitive arrays) and expanded cells (for object arrays)
const expandedKeys = reactive<Record<string, boolean>>({})
const expandedCells = reactive<Record<string, boolean>>({})
const panelLayouts = reactive<Record<string, PanelLayout>>({})

const mode = computed<'object' | 'object-array' | 'array'>(() => {
  if (isPlainObject(props.modelValue)) return 'object'
  if (isObjectArray(props.modelValue)) return 'object-array'
  return 'array'
})

// --- Customizable Field Display State ---
const showFieldConfig = ref(false)
const fieldSearch = ref('')
const hiddenFields = reactive<Record<string, boolean>>({})
const customOrder = ref<string[]>([])
const columnWidths = reactive<Record<string, number>>({})
const initialColWidths = reactive<Record<string, number>>({})
const resizingCol = ref<string | null>(null)
let activeResizeCleanup: (() => void) | null = null

// Global manual toggle for type column (shared across root and all nested tables)
const GLOBAL_TYPE_COL_KEY = 'rt-global-show-type-col'
const injectedGlobalShowTypeCol = inject<Ref<boolean> | null>(GLOBAL_TYPE_COL_KEY, null)
const globalShowTypeCol = injectedGlobalShowTypeCol ?? ref(false)
if (!injectedGlobalShowTypeCol) {
  provide(GLOBAL_TYPE_COL_KEY, globalShowTypeCol)
}

// Inline add-data states (when global toggle is off, type column only appears while adding data)
const addingField = ref(false)
const newFieldName = ref('')
const newFieldType = ref<ValueType>('string')
const newFieldInitial = ref('')

const addingArrayItem = ref(false)
const newArrayItemType = ref<ValueType>('string')
const newArrayItemInitial = ref('')

const showTypeCol = computed(() => {
  if (mode.value === 'object') return globalShowTypeCol.value || addingField.value
  if (mode.value === 'array') return globalShowTypeCol.value || addingArrayItem.value
  return false
})

const hasCustomWidths = computed(() => Object.keys(columnWidths).length > 0)

// Key rename drafts (declared early so autoColWidths reacts live while typing)
const keyDrafts = reactive<Record<string, string>>({})
const keyError = ref<string | null>(null)

const autoColWidths = computed<Record<string, number>>(() => {
  const widths: Record<string, number> = {}
  if (mode.value === 'object') {
    const headerW = measureTextWidth('键名 (Key)', HEADER_FONT) + 36
    let maxKeyW = headerW
    for (const key of visibleFields.value) {
      const displayKey = keyDrafts[key] !== undefined ? keyDrafts[key] : key
      const w = measureTextWidth(displayKey, KEY_INPUT_FONT) + 56
      if (w > maxKeyW) maxKeyW = w
    }
    widths.__key = Math.round(Math.min(420, Math.max(112, maxKeyW)))
    return widths
  }

  if (mode.value === 'object-array' && Array.isArray(props.modelValue)) {
    const rows = props.modelValue as Record<string, unknown>[]
    for (const col of visibleFields.value) {
      const headerW = measureTextWidth(col, HEADER_FONT) + 54
      let maxColW = headerW
      for (const row of rows) {
        const val = row[col]
        let cellW = 72
        if (isContainer(val)) {
          const badge = getContainerSummary(val).badge
          cellW = measureTextWidth(badge, BADGE_FONT) + 64
        } else if (typeof val === 'boolean') {
          cellW = 92
        } else if (typeof val === 'number') {
          cellW = measureTextWidth(String(val), CELL_INPUT_FONT) + 56
        } else if (val !== null && val !== undefined) {
          cellW = measureTextWidth(String(val), CELL_INPUT_FONT) + 42
        }
        if (cellW > maxColW) maxColW = cellW
      }
      widths[`col:${col}`] = Math.round(Math.min(360, Math.max(88, maxColW)))
    }
  }
  return widths
})

function getDefaultColWidth(colKey: string): number {
  if (autoColWidths.value[colKey] !== undefined) return autoColWidths.value[colKey]
  if (colKey === '__key') return 180
  if (colKey === '__type') return 104
  if (colKey === '__idx') return 60
  if (colKey === '__val') return 260
  if (colKey === '__act') return 116
  return 140
}

function getEffectiveColWidth(colKey: string): number {
  return columnWidths[colKey] ?? getDefaultColWidth(colKey)
}

const activeColumnKeys = computed<string[]>(() => {
  if (mode.value === 'object') {
    return showTypeCol.value
      ? ['__key', '__type', '__val', '__act']
      : ['__key', '__val', '__act']
  }
  if (mode.value === 'object-array') {
    return ['__idx', ...visibleFields.value.map((col) => `col:${col}`), '__act']
  }
  return showTypeCol.value
    ? ['__idx', '__type', '__val', '__act']
    : ['__idx', '__val', '__act']
})

const tableWidthStyle = computed<Record<string, string> | undefined>(() => {
  if (!hasCustomWidths.value) return undefined
  const total = activeColumnKeys.value.reduce((sum, key) => sum + getEffectiveColWidth(key), 0)
  return {
    width: `${total}px`,
    minWidth: `${total}px`,
    tableLayout: 'fixed',
  }
})

function getColStyle(colKey: string): Record<string, string> | undefined {
  if (hasCustomWidths.value) {
    const w = getEffectiveColWidth(colKey)
    return {
      width: `${w}px`,
      minWidth: `${w}px`,
      maxWidth: `${w}px`,
    }
  }
  const autoW = autoColWidths.value[colKey]
  if (autoW !== undefined) {
    return {
      width: `${autoW}px`,
      minWidth: `${autoW}px`,
    }
  }
  return undefined
}

function clearColumnWidths() {
  for (const key of Object.keys(columnWidths)) {
    delete columnWidths[key]
  }
  for (const key of Object.keys(initialColWidths)) {
    delete initialColWidths[key]
  }
}

function startColResize(colKey: string, event: MouseEvent, minWidth = 80) {
  event.preventDefault()
  event.stopPropagation()
  const handle = event.currentTarget as HTMLElement | null
  const th = handle?.closest('th')
  const tr = th?.parentElement
  if (!th || !tr) return

  const startX = event.clientX
  const wasEmpty = !hasCustomWidths.value
  const pendingSnapshots: Record<string, number> = {}

  for (const cell of Array.from(tr.children) as HTMLElement[]) {
    const key = cell.dataset.colKey
    if (key && columnWidths[key] === undefined) {
      pendingSnapshots[key] = Math.round(cell.getBoundingClientRect().width)
    }
  }

  const startWidth =
    columnWidths[colKey] ?? pendingSnapshots[colKey] ?? Math.round(th.getBoundingClientRect().width)
  let hasMoved = false
  resizingCol.value = colKey

  const prevCursor = document.body.style.cursor
  const prevUserSelect = document.body.style.userSelect
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'

  const onMouseMove = (moveEvent: MouseEvent) => {
    const delta = moveEvent.clientX - startX
    if (!hasMoved && delta === 0) return
    if (!hasMoved) {
      hasMoved = true
      for (const [k, w] of Object.entries(pendingSnapshots)) {
        columnWidths[k] = w
        if (initialColWidths[k] === undefined) {
          initialColWidths[k] = w
        }
      }
      if (initialColWidths[colKey] === undefined) {
        initialColWidths[colKey] = startWidth
      }
    }
    columnWidths[colKey] = Math.max(minWidth, Math.round(startWidth + delta))
  }

  const cleanup = () => {
    window.removeEventListener('mousemove', onMouseMove)
    window.removeEventListener('mouseup', cleanup)
    resizingCol.value = null
    document.body.style.cursor = prevCursor
    document.body.style.userSelect = prevUserSelect
    activeResizeCleanup = null
    if (!hasMoved && wasEmpty) {
      clearColumnWidths()
    }
  }

  activeResizeCleanup = cleanup
  window.addEventListener('mousemove', onMouseMove)
  window.addEventListener('mouseup', cleanup)
}

function resetColWidth(colKey: string) {
  if (initialColWidths[colKey] !== undefined) {
    columnWidths[colKey] = initialColWidths[colKey]
  } else {
    delete columnWidths[colKey]
  }
  const allAtInitial = Object.keys(columnWidths).every(
    (k) => initialColWidths[k] !== undefined && columnWidths[k] === initialColWidths[k],
  )
  if (allAtInitial) {
    clearColumnWidths()
  }
}

onBeforeUnmount(() => {
  activeResizeCleanup?.()
  scrollResizeObserver?.disconnect()
  if (layoutRafId !== null) cancelAnimationFrame(layoutRafId)
})

const allRawFields = computed<string[]>(() => {
  if (mode.value === 'object' && isPlainObject(props.modelValue)) {
    return Object.keys(props.modelValue)
  }
  if (mode.value === 'object-array' && isObjectArray(props.modelValue)) {
    const cols = new Set<string>()
    for (const row of props.modelValue) {
      for (const key of Object.keys(row)) {
        cols.add(key)
      }
    }
    return Array.from(cols)
  }
  return []
})

// Keep customOrder synced with newly added / removed fields
const orderedFields = computed<string[]>(() => {
  const raw = allRawFields.value
  if (customOrder.value.length === 0) return raw
  const rawSet = new Set(raw)
  const kept = customOrder.value.filter((f) => rawSet.has(f))
  const keptSet = new Set(kept)
  const appended = raw.filter((f) => !keptSet.has(f))
  return [...kept, ...appended]
})

const visibleFields = computed<string[]>(() =>
  orderedFields.value.filter((f) => !hiddenFields[f]),
)

const filteredConfigFields = computed<string[]>(() => {
  const q = fieldSearch.value.trim().toLowerCase()
  if (!q) return orderedFields.value
  return orderedFields.value.filter((f) => f.toLowerCase().includes(q))
})

const hiddenCount = computed(
  () => orderedFields.value.filter((f) => hiddenFields[f]).length,
)

const hasCustomDisplay = computed(() => {
  return (
    hiddenCount.value > 0 ||
    customOrder.value.length > 0 ||
    (props.depth === 0 && globalShowTypeCol.value) ||
    hasCustomWidths.value
  )
})

const canCustomizeFields = computed(
  () =>
    (mode.value === 'object' || mode.value === 'object-array') && allRawFields.value.length > 0,
)

const showConfigBar = computed(() => {
  if (props.depth === 0) return canCustomizeFields.value || mode.value === 'array'
  return canCustomizeFields.value && hasCustomDisplay.value
})

watchEffect((onCleanup) => {
  if (!registerNestedFieldTool || !props.toolsAnchorId || props.depth === 0) return
  const anchorId = props.toolsAnchorId
  if (!canCustomizeFields.value) {
    registerNestedFieldTool(anchorId, null)
  } else {
    registerNestedFieldTool(anchorId, {
      active: showFieldConfig.value || hasCustomDisplay.value,
      title: `字段自定义展示 ${visibleFields.value.length}/${allRawFields.value.length}`,
      toggle: () => {
        showFieldConfig.value = !showFieldConfig.value
      },
    })
  }
  onCleanup(() => registerNestedFieldTool(anchorId, null))
})

function toggleFieldVisible(field: string) {
  if (hiddenFields[field]) {
    delete hiddenFields[field]
  } else {
    hiddenFields[field] = true
  }
}

function showAllFields() {
  for (const key of Object.keys(hiddenFields)) {
    delete hiddenFields[key]
  }
}

function invertFields() {
  for (const f of orderedFields.value) {
    if (hiddenFields[f]) delete hiddenFields[f]
    else hiddenFields[f] = true
  }
}

function moveField(field: string, delta: -1 | 1) {
  const list = [...orderedFields.value]
  const idx = list.indexOf(field)
  const targetIdx = idx + delta
  if (idx < 0 || targetIdx < 0 || targetIdx >= list.length) return
  const [item] = list.splice(idx, 1)
  list.splice(targetIdx, 0, item)
  customOrder.value = list
}

function resetFieldDisplay() {
  showAllFields()
  clearColumnWidths()
  customOrder.value = []
  if (props.depth === 0) {
    globalShowTypeCol.value = false
  }
  fieldSearch.value = ''
}

const objectEntries = computed<[string, unknown][]>(() => {
  if (!isPlainObject(props.modelValue)) return []
  const obj = props.modelValue
  return visibleFields.value.map((k) => [k, obj[k]])
})

const arrayItems = computed(() => {
  if (!Array.isArray(props.modelValue)) return []
  return props.modelValue
})

const objectArrayColumns = computed(() => visibleFields.value)

// React to global expand/collapse all signal
watch(
  () => props.expandSignal?.version,
  () => {
    if (!props.expandSignal) return
    const shouldExpand = props.expandSignal.mode === 'expand'
    if (mode.value === 'object' && isPlainObject(props.modelValue)) {
      for (const [k, v] of Object.entries(props.modelValue)) {
        if (isContainer(v)) expandedKeys[k] = shouldExpand
      }
    } else if (mode.value === 'object-array' && isObjectArray(props.modelValue)) {
      props.modelValue.forEach((row, rIdx) => {
        for (const col of allRawFields.value) {
          if (isContainer(row[col])) {
            expandedCells[`${rIdx}::${col}`] = shouldExpand
          }
        }
      })
    } else if (mode.value === 'array' && Array.isArray(props.modelValue)) {
      props.modelValue.forEach((v, idx) => {
        if (isContainer(v)) expandedKeys[String(idx)] = shouldExpand
      })
    }
    if (shouldExpand) {
      triggerLayoutSync()
    } else {
      notifyParentLayoutChange?.()
    }
  },
)

const PARENT_LAYOUT_KEY = 'rt-parent-layout-notify'
const NESTED_WIDTH_KEY = 'rt-nested-width'
const PANEL_CHROME = 26
const SUB_PANEL_INSET = 56

type NestedWidthReporter = (pathKey: string, width: number) => void

const notifyParentLayoutChange = inject<(() => void) | null>(PARENT_LAYOUT_KEY, null)
const reportNestedWidth = inject<NestedWidthReporter | null>(NESTED_WIDTH_KEY, null)
const nestedOuterWidths = reactive<Record<string, number>>({})

function acceptNestedWidth(pathKey: string, width: number) {
  if (!(width > 0)) {
    if (pathKey in nestedOuterWidths) {
      delete nestedOuterWidths[pathKey]
      schedulePanelLayoutUpdate()
    }
    return
  }
  const next = Math.round(width)
  if (nestedOuterWidths[pathKey] === next) return
  nestedOuterWidths[pathKey] = next
  schedulePanelLayoutUpdate()
}

provide(NESTED_WIDTH_KEY, acceptNestedWidth)

const wrapperRef = ref<HTMLElement | null>(null)
const tableScrollRef = ref<HTMLElement | null>(null)
let scrollResizeObserver: ResizeObserver | null = null
let layoutRafId: number | null = null

function segmentsForExpand(expandId: string): PathSegment[] {
  if (expandId.startsWith('cell:')) {
    const body = expandId.slice(5)
    const sep = body.indexOf('::')
    return [...props.path, Number(body.slice(0, sep)), body.slice(sep + 2)]
  }
  const raw = expandId.slice(4)
  if (mode.value === 'object') return [...props.path, raw]
  return [...props.path, Number(raw)]
}

function nestedFieldLabel(segment: PathSegment): string {
  return typeof segment === 'number' ? `[${segment}]` : String(segment)
}

function nestedHeaderText(segments: PathSegment[]): string {
  if (props.depth === 0) return formatPath(segments)
  const last = segments[segments.length - 1]
  return last === undefined ? '' : nestedFieldLabel(last)
}

const PATH_TAG_FONT =
  "600 12.5px 'JetBrains Mono', 'SFMono-Regular', Menlo, Monaco, Consolas, monospace"

function nestedHeaderMinWidth(segments: PathSegment[]): number {
  const text = measureTextWidth(nestedHeaderText(segments), PATH_TAG_FONT)
  return Math.ceil(text + 268)
}

function fallbackPanelWidth(expandId: string): number {
  const is2d = expandId.startsWith('cell:')
  if (props.depth === 0) return is2d ? 480 : 420
  return is2d ? 400 : 360
}

function updateNestedPanelLayouts() {
  const root = wrapperRef.value
  const scrollEl = tableScrollRef.value
  if (!root || !scrollEl) return

  const panels = root.querySelectorAll<HTMLElement>(
    `.nested-panel[data-rt-owner="${instanceId}"]`,
  )
  if (panels.length === 0) return

  const scrollRect = scrollEl.getBoundingClientRect()
  const edgePad = props.depth > 0 ? 10 : 12
  const padX = props.depth > 0 ? 10 : 12
  const triggers = new Map<string, HTMLElement>()
  for (const trigger of root.querySelectorAll<HTMLElement>(
    `.collapse-trigger[data-rt-owner="${instanceId}"]`,
  )) {
    const triggerId = trigger.dataset.triggerId
    if (triggerId) triggers.set(triggerId, trigger)
  }

  for (const panel of Array.from(panels)) {
    const expandId = panel.dataset.expandId
    if (!expandId) continue

    const cell = panel.closest<HTMLElement>('.rt-expanded-cell')
    const trigger = triggers.get(expandId)
    if (!cell || !trigger) continue

    const cellRect = cell.getBoundingClientRect()
    const triggerRect = trigger.getBoundingClientRect()

    const contentOriginX = cellRect.left + padX
    const cellContentWidth = Math.max(0, cellRect.width - padX * 2)

    const visLeft = Math.max(0, scrollRect.left - contentOriginX + edgePad)
    const visRight = Math.max(visLeft, scrollRect.right - contentOriginX - edgePad)
    const visWidth = Math.max(0, visRight - visLeft)

    const anchorLeft = Math.max(0, triggerRect.left - contentOriginX)
    const anchorCenter = anchorLeft + triggerRect.width / 2

    const segments = segmentsForExpand(expandId)
    const reported = nestedOuterWidths[formatPath(segments)]
    const panelWidth = Math.max(
      reported > 0 ? reported : fallbackPanelWidth(expandId),
      nestedHeaderMinWidth(segments),
    )

    const idealLeft = anchorCenter - panelWidth / 2
    let panelLeft = 0
    if (panelWidth <= cellContentWidth) {
      let minLeft = 0
      let maxLeft = cellContentWidth - panelWidth
      if (panelWidth <= visWidth) {
        minLeft = Math.min(maxLeft, Math.max(0, visLeft))
        maxLeft = Math.max(minLeft, Math.min(maxLeft, visRight - panelWidth))
      }
      panelLeft = Math.min(Math.max(idealLeft, minLeft), maxLeft)
    }
    panelLeft = Math.round(panelLeft)
    const rawArrowX = anchorCenter - panelLeft
    const arrowX = Math.round(Math.min(Math.max(rawArrowX, 18), panelWidth - 18))

    const prev = panelLayouts[expandId]
    if (
      !prev ||
      prev.left !== panelLeft ||
      prev.width !== panelWidth ||
      prev.arrowX !== arrowX
    ) {
      panelLayouts[expandId] = { left: panelLeft, width: panelWidth, arrowX }
    }
  }
}

function schedulePanelLayoutUpdate() {
  nextTick(() => {
    if (layoutRafId !== null) cancelAnimationFrame(layoutRafId)
    layoutRafId = requestAnimationFrame(() => {
      layoutRafId = null
      updateNestedPanelLayouts()
    })
  })
}

function triggerLayoutSync() {
  schedulePanelLayoutUpdate()
  notifyParentLayoutChange?.()
}

provide(PARENT_LAYOUT_KEY, triggerLayoutSync)

function getNestedPanelStyle(expandId: string): Record<string, string> | undefined {
  const layout = panelLayouts[expandId]
  if (!layout) return undefined
  return {
    marginLeft: `${layout.left}px`,
    width: `${layout.width}px`,
    '--anchor-arrow-x': `${layout.arrowX}px`,
  }
}

watch(
  tableScrollRef,
  (el) => {
    scrollResizeObserver?.disconnect()
    scrollResizeObserver = null
    if (el && typeof ResizeObserver !== 'undefined') {
      scrollResizeObserver = new ResizeObserver(() => {
        schedulePanelLayoutUpdate()
      })
      scrollResizeObserver.observe(el)
    }
  },
  { flush: 'post' },
)

watch(
  [
    showTypeCol,
    () => props.modelValue,
    () => visibleFields.value.join('|'),
    () =>
      Object.entries(autoColWidths.value)
        .map(([k, v]) => `${k}:${v}`)
        .join('|'),
    () =>
      Object.entries(columnWidths)
        .map(([k, v]) => `${k}:${v}`)
        .join('|'),
  ],
  () => {
    schedulePanelLayoutUpdate()
  },
)

function scrollExpandedIntoView(expandId: string) {
  nextTick(() => {
    updateNestedPanelLayouts()
    notifyParentLayoutChange?.()
    const root = wrapperRef.value
    if (!root) return
    const panels = root.querySelectorAll<HTMLElement>(
      `.nested-panel[data-rt-owner="${instanceId}"]`,
    )
    for (const panel of Array.from(panels)) {
      if (panel.dataset.expandId === expandId) {
        panel.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })
        break
      }
    }
  })
}

function toggleExpandKey(key: string) {
  const next = !expandedKeys[key]
  expandedKeys[key] = next
  if (next) {
    scrollExpandedIntoView(`key:${key}`)
  } else {
    triggerLayoutSync()
  }
}

function toggleExpandCell(rowIdx: number, col: string) {
  const id = `${rowIdx}::${col}`
  const next = !expandedCells[id]
  expandedCells[id] = next
  if (next) {
    scrollExpandedIntoView(`cell:${id}`)
  } else {
    triggerLayoutSync()
  }
}

function getExpandedColsForRow(rowIdx: number, row: Record<string, unknown>): string[] {
  return objectArrayColumns.value.filter(
    (col) => expandedCells[`${rowIdx}::${col}`] && isContainer(row[col]),
  )
}

function measureDisplayWidth(value: unknown): number {
  if (isContainer(value)) {
    const summary = getContainerSummary(value as Record<string, unknown> | unknown[])
    const badgeW = measureTextWidth(summary.badge, BADGE_FONT)
    const previewW = summary.preview
      ? Math.min(420, measureTextWidth(summary.preview, PREVIEW_FONT))
      : 0
    const triggerChrome = summary.preview ? 74 : 56
    return badgeW + previewW + triggerChrome + 26
  }
  if (typeof value === 'boolean') return 96
  if (typeof value === 'number') return measureTextWidth(String(value), CELL_INPUT_FONT) + 56
  if (value === null || value === undefined) return 64
  return measureTextWidth(String(value), CELL_INPUT_FONT) + 42
}

const valueColumnWidth = computed(() => {
  if (columnWidths.__val !== undefined) return columnWidths.__val
  let maxW = props.depth > 0 ? 180 : 260
  const values =
    mode.value === 'object'
      ? objectEntries.value.map((entry) => entry[1])
      : mode.value === 'array'
        ? arrayItems.value
        : []
  for (const value of values) {
    const width = measureDisplayWidth(value)
    if (width > maxW) maxW = width
  }
  return Math.ceil(maxW)
})

const tableContentWidth = computed(() => {
  let total = 0
  for (const key of activeColumnKeys.value) {
    total +=
      key === '__val' && columnWidths.__val === undefined
        ? valueColumnWidth.value
        : getEffectiveColWidth(key)
  }
  return Math.ceil(total)
})

function expandedPanelWidth(segments: PathSegment[]): number {
  const reported = nestedOuterWidths[formatPath(segments)] ?? 0
  return Math.max(reported, nestedHeaderMinWidth(segments))
}

const panelOuterWidth = computed(() => {
  const is2d = mode.value === 'object-array'
  const minWidth = props.depth <= 1 ? (is2d ? 480 : 420) : is2d ? 400 : 360
  let childNeed = 0
  if (mode.value === 'object') {
    for (const key of Object.keys(expandedKeys)) {
      if (!expandedKeys[key]) continue
      const width = expandedPanelWidth([...props.path, key])
      if (width > childNeed) childNeed = width
    }
  } else if (mode.value === 'array' && Array.isArray(props.modelValue)) {
    props.modelValue.forEach((_, idx) => {
      if (!expandedKeys[String(idx)]) return
      const width = expandedPanelWidth([...props.path, idx])
      if (width > childNeed) childNeed = width
    })
  } else if (Array.isArray(props.modelValue)) {
    const rows = props.modelValue as Record<string, unknown>[]
    rows.forEach((row, rowIdx) => {
      for (const col of getExpandedColsForRow(rowIdx, row)) {
        const width = expandedPanelWidth([...props.path, rowIdx, col])
        if (width > childNeed) childNeed = width
      }
    })
  }
  const withChildren = childNeed > 0 ? childNeed + SUB_PANEL_INSET : 0
  return Math.round(Math.max(260, minWidth, tableContentWidth.value + PANEL_CHROME, withChildren))
})

watch(
  panelOuterWidth,
  (width) => {
    if (!reportNestedWidth || props.depth === 0) return
    reportNestedWidth(formatPath(props.path), width)
  },
  { flush: 'post', immediate: true },
)

onBeforeUnmount(() => {
  if (reportNestedWidth && props.depth > 0) {
    reportNestedWidth(formatPath(props.path), 0)
  }
})

function rowStatus(seg: PathSegment, val: unknown): 'unchanged' | 'modified' | 'added' {
  return getPathChangeStatus(props.originalRoot, val, [...props.path, seg])
}

function cellStatus(rowIdx: number, col: string, val: unknown): 'unchanged' | 'modified' | 'added' {
  return getPathChangeStatus(props.originalRoot, val, [...props.path, rowIdx, col])
}

// --- Plain Object Mutations ---
function getKeyDraft(key: string): string {
  return keyDrafts[key] !== undefined ? keyDrafts[key] : key
}

function onKeyInput(oldKey: string, nextKey: string) {
  keyDrafts[oldKey] = nextKey
}

function commitKeyRename(oldKey: string) {
  if (!isPlainObject(props.modelValue)) return
  const rawNewKey = (keyDrafts[oldKey] ?? oldKey).trim()
  delete keyDrafts[oldKey]
  if (!rawNewKey || rawNewKey === oldKey) {
    keyError.value = null
    return
  }
  if (Object.prototype.hasOwnProperty.call(props.modelValue, rawNewKey)) {
    keyError.value = `键名 "${rawNewKey}" 已存在`
    setTimeout(() => {
      if (keyError.value === `键名 "${rawNewKey}" 已存在`) keyError.value = null
    }, 2500)
    return
  }
  keyError.value = null
  const next: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(props.modelValue)) {
    next[k === oldKey ? rawNewKey : k] = deepClone(v)
  }
  if (expandedKeys[oldKey]) {
    expandedKeys[rawNewKey] = true
    delete expandedKeys[oldKey]
    if (panelLayouts[`key:${oldKey}`]) {
      panelLayouts[`key:${rawNewKey}`] = panelLayouts[`key:${oldKey}`]
      delete panelLayouts[`key:${oldKey}`]
    }
    schedulePanelLayoutUpdate()
  }
  if (customOrder.value.length > 0) {
    customOrder.value = customOrder.value.map((f) => (f === oldKey ? rawNewKey : f))
  }
  emit('update:modelValue', next)
}

function updateObjectValue(key: string, nextVal: unknown) {
  if (!isPlainObject(props.modelValue)) return
  const next = deepClone(props.modelValue)
  next[key] = nextVal
  emit('update:modelValue', next)
}

function updateObjectType(key: string, targetType: ValueType) {
  if (!isPlainObject(props.modelValue)) return
  const converted = convertValueToType(props.modelValue[key], targetType)
  updateObjectValue(key, converted)
  if (isContainer(converted)) {
    expandedKeys[key] = true
    schedulePanelLayoutUpdate()
  } else {
    delete expandedKeys[key]
    delete panelLayouts[`key:${key}`]
  }
}

function deleteObjectKey(key: string) {
  if (!isPlainObject(props.modelValue)) return
  const next = deepClone(props.modelValue)
  delete next[key]
  delete expandedKeys[key]
  delete hiddenFields[key]
  emit('update:modelValue', next)
}

function createDefaultValue(type: ValueType, rawVal = ''): unknown {
  switch (type) {
    case 'number': {
      if (rawVal.trim() === '') return 0
      const n = Number(rawVal)
      return Number.isFinite(n) ? n : 0
    }
    case 'boolean':
      return rawVal === 'true'
    case 'null':
      return null
    case 'object':
      return {}
    case 'array':
      return []
    default:
      return rawVal
  }
}

function createDefaultFromSample(sample: unknown): unknown {
  const t = getValueType(sample)
  if (t === 'object' && isPlainObject(sample)) {
    const tpl: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(sample)) {
      tpl[k] = createDefaultValue(getValueType(v))
    }
    return tpl
  }
  return createDefaultValue(t)
}

// --- Plain Object Add Field ---
function openAddField() {
  addingField.value = true
  newFieldName.value = ''
  if (isPlainObject(props.modelValue)) {
    const keys = orderedFields.value
    if (keys.length > 0) {
      const lastKey = keys[keys.length - 1]
      newFieldType.value = getValueType(props.modelValue[lastKey])
    } else {
      newFieldType.value = 'string'
    }
  } else {
    newFieldType.value = 'string'
  }
  newFieldInitial.value = ''
}

function cancelAddField() {
  addingField.value = false
  newFieldName.value = ''
  newFieldInitial.value = ''
}

function confirmAddObjectKey() {
  if (!isPlainObject(props.modelValue)) return
  const key = newFieldName.value.trim()
  if (!key) {
    keyError.value = '请输入字段名'
    setTimeout(() => {
      if (keyError.value === '请输入字段名') keyError.value = null
    }, 2200)
    return
  }
  if (Object.prototype.hasOwnProperty.call(props.modelValue, key)) {
    keyError.value = `键名 "${key}" 已存在`
    setTimeout(() => {
      if (keyError.value === `键名 "${key}" 已存在`) keyError.value = null
    }, 2500)
    return
  }
  keyError.value = null
  const next = deepClone(props.modelValue)
  const val = createDefaultValue(newFieldType.value, newFieldInitial.value)
  next[key] = val
  if (isContainer(val)) {
    expandedKeys[key] = true
    schedulePanelLayoutUpdate()
  }
  cancelAddField()
  emit('update:modelValue', next)
}

// --- Object Array Mutations ---
const addingColumn = ref(false)
const newColumnName = ref('')
const newColumnType = ref<ValueType>('string')

function updateCell(rowIdx: number, col: string, nextVal: unknown) {
  if (!Array.isArray(props.modelValue)) return
  const next = deepClone(props.modelValue)
  const targetRow = next[rowIdx]
  if (isPlainObject(targetRow)) {
    targetRow[col] = nextVal
  }
  emit('update:modelValue', next)
}

function addObjectArrayRow() {
  if (!isObjectArray(props.modelValue)) return
  const next = deepClone(props.modelValue)
  const template: Record<string, unknown> = {}
  const lastRow = props.modelValue[props.modelValue.length - 1]
  for (const col of allRawFields.value) {
    let sample: unknown = lastRow?.[col]
    if (sample === undefined) {
      for (let i = props.modelValue.length - 2; i >= 0; i--) {
        if (props.modelValue[i]?.[col] !== undefined) {
          sample = props.modelValue[i][col]
          break
        }
      }
    }
    template[col] = createDefaultFromSample(sample)
  }
  next.push(template)
  emit('update:modelValue', next)
}

function deleteArrayRow(rowIdx: number) {
  if (!Array.isArray(props.modelValue)) return
  const next = deepClone(props.modelValue)
  next.splice(rowIdx, 1)
  emit('update:modelValue', next)
}

function openAddColumn() {
  addingColumn.value = true
  newColumnName.value = ''
  newColumnType.value = 'string'
}

function cancelAddColumn() {
  addingColumn.value = false
  newColumnName.value = ''
}

function confirmAddColumn() {
  const col = newColumnName.value.trim()
  if (!col || !isObjectArray(props.modelValue)) {
    cancelAddColumn()
    return
  }
  if (allRawFields.value.includes(col)) {
    keyError.value = `字段列 "${col}" 已存在`
    setTimeout(() => {
      if (keyError.value === `字段列 "${col}" 已存在`) keyError.value = null
    }, 2500)
    return
  }
  keyError.value = null
  const next = deepClone(props.modelValue)
  for (const row of next) {
    if (!Object.prototype.hasOwnProperty.call(row, col)) {
      row[col] = createDefaultValue(newColumnType.value)
    }
  }
  cancelAddColumn()
  emit('update:modelValue', next)
}

function deleteObjectArrayColumn(col: string) {
  if (!isObjectArray(props.modelValue)) return
  const next = deepClone(props.modelValue)
  for (const row of next) {
    delete row[col]
  }
  delete hiddenFields[col]
  delete columnWidths[`col:${col}`]
  delete initialColWidths[`col:${col}`]
  for (const cellKey of Object.keys(expandedCells)) {
    if (cellKey.endsWith(`::${col}`)) {
      delete expandedCells[cellKey]
    }
  }
  if (customOrder.value.length > 0) {
    customOrder.value = customOrder.value.filter((f) => f !== col)
  }
  emit('update:modelValue', next)
}

function deleteFieldFromConfig(field: string) {
  if (mode.value === 'object') {
    deleteObjectKey(field)
  } else if (mode.value === 'object-array') {
    deleteObjectArrayColumn(field)
  }
}

// --- Primitive / Mixed Array Mutations ---
function updateArrayItem(idx: number, nextVal: unknown) {
  if (!Array.isArray(props.modelValue)) return
  const next = deepClone(props.modelValue)
  next[idx] = nextVal
  emit('update:modelValue', next)
}

function updateArrayItemType(idx: number, targetType: ValueType) {
  if (!Array.isArray(props.modelValue)) return
  const converted = convertValueToType(props.modelValue[idx], targetType)
  updateArrayItem(idx, converted)
  if (isContainer(converted)) {
    expandedKeys[String(idx)] = true
    schedulePanelLayoutUpdate()
  } else {
    delete expandedKeys[String(idx)]
    delete panelLayouts[`key:${idx}`]
  }
}

function openAddArrayItem() {
  addingArrayItem.value = true
  if (Array.isArray(props.modelValue) && props.modelValue.length > 0) {
    newArrayItemType.value = getValueType(props.modelValue[props.modelValue.length - 1])
  } else {
    newArrayItemType.value = 'string'
  }
  newArrayItemInitial.value = ''
}

function cancelAddArrayItem() {
  addingArrayItem.value = false
  newArrayItemInitial.value = ''
}

function confirmAddArrayItem() {
  if (!Array.isArray(props.modelValue)) return
  const next = deepClone(props.modelValue)
  const lastSample = props.modelValue.length > 0 ? props.modelValue[props.modelValue.length - 1] : undefined
  const newVal =
    newArrayItemType.value === 'object' &&
    lastSample !== undefined &&
    isPlainObject(lastSample)
      ? createDefaultFromSample(lastSample)
      : createDefaultValue(newArrayItemType.value, newArrayItemInitial.value)
  next.push(newVal)
  if (isContainer(newVal)) {
    expandedKeys[String(next.length - 1)] = true
    schedulePanelLayoutUpdate()
  }
  cancelAddArrayItem()
  emit('update:modelValue', next)
}

function onNumberInput(raw: string, fallback: number): number {
  if (raw.trim() === '') return 0
  const n = Number(raw)
  return Number.isFinite(n) ? n : fallback
}

function commitNullEdit(raw: string, updater: (val: string) => void) {
  if (raw === '') return
  updater(raw)
}

const notify = inject<((message: string) => void) | null>(APP_TOAST_KEY, null)

async function copyValue(value: unknown, successMessage: string) {
  try {
    await copyText(formatCopyText(value))
    notify?.(successMessage)
  } catch (error) {
    console.error('复制数据失败', error)
    notify?.('复制失败，请检查剪贴板权限')
  }
}

function copyObjectField(key: string, value: unknown) {
  void copyValue({ [key]: value }, '已复制该字段的全部内容')
}

function copyRowValue(value: unknown) {
  void copyValue(value, '已复制该行的全部内容')
}

function nextCopyKey(sourceKey: string, data: Record<string, unknown>): string {
  const base = `${sourceKey}_copy`
  if (!Object.prototype.hasOwnProperty.call(data, base)) return base
  let index = 2
  while (Object.prototype.hasOwnProperty.call(data, `${base}${index}`)) index += 1
  return `${base}${index}`
}

function scrollLastRowIntoView() {
  void nextTick(() => {
    const rows = tableScrollRef.value?.querySelectorAll<HTMLElement>(
      ':scope > .rt-table > tbody > tr.rt-row',
    )
    rows?.[rows.length - 1]?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  })
}

function duplicateObjectField(key: string) {
  if (!isPlainObject(props.modelValue) || !Object.prototype.hasOwnProperty.call(props.modelValue, key)) {
    return
  }
  try {
    const next = deepClone(props.modelValue)
    const newKey = nextCopyKey(key, next)
    next[newKey] = deepClone(props.modelValue[key])
    emit('update:modelValue', next)
    notify?.(`已复制并追加到末尾：${newKey}`)
    scrollLastRowIntoView()
  } catch (error) {
    console.error('复制并追加字段失败', error)
    notify?.('复制并追加失败')
  }
}

function duplicateArrayItem(idx: number) {
  if (!Array.isArray(props.modelValue) || idx < 0 || idx >= props.modelValue.length) return
  try {
    const next = deepClone(props.modelValue)
    next.push(deepClone(props.modelValue[idx]))
    emit('update:modelValue', next)
    notify?.('已复制并追加到末尾')
    scrollLastRowIntoView()
  } catch (error) {
    console.error('复制并追加数据失败', error)
    notify?.('复制并追加失败')
  }
}
</script>

<template>
  <div ref="wrapperRef" class="rt-wrapper" :class="{ 'rt-nested': depth > 0 }">
    <div v-if="keyError" class="rt-inline-error">{{ keyError }}</div>

    <!-- Field Customization Bar (for Object & Object-Array tables, plus root primitive arrays) -->
    <div v-if="showConfigBar" class="rt-config-bar">
      <button
        v-if="depth === 0 && canCustomizeFields"
        type="button"
        class="cfg-toggle-btn"
        :class="{ active: showFieldConfig || hasCustomDisplay }"
        @click="showFieldConfig = !showFieldConfig"
      >
        <SlidersHorizontal :size="13" />
        <span>字段自定义展示</span>
        <span class="cfg-count">{{ visibleFields.length }}/{{ allRawFields.length }}</span>
      </button>

      <label
        v-if="depth === 0"
        class="cfg-type-check"
        :class="{ active: globalShowTypeCol }"
        title="全局控制所有层级是否常驻显示类型列"
      >
        <input v-model="globalShowTypeCol" type="checkbox" />
        <span>显示类型列</span>
      </label>

      <span v-if="hiddenCount > 0" class="hidden-hint">
        <EyeOff :size="12" /> 已隐藏 {{ hiddenCount }} 个字段
        <button type="button" class="link-btn" @click="showAllFields">显示全部</button>
      </span>

      <button
        v-if="hasCustomDisplay"
        type="button"
        class="cfg-reset-mini"
        title="恢复默认展示设置"
        @click="resetFieldDisplay"
      >
        <RotateCcw :size="12" /> 重置展示
      </button>
    </div>

    <!-- Field Customization Panel -->
    <div
      v-if="showFieldConfig && (mode === 'object' || mode === 'object-array')"
      class="cfg-panel"
    >
      <div class="cfg-panel-top">
        <input
          v-model="fieldSearch"
          type="text"
          class="cfg-search"
          placeholder="搜索字段名..."
        />
        <div class="cfg-quick-acts">
          <button type="button" class="cfg-mini-btn" @click="showAllFields">
            <Eye :size="12" /> 全选
          </button>
          <button type="button" class="cfg-mini-btn" @click="invertFields">反选</button>
          <button type="button" class="cfg-mini-btn" @click="resetFieldDisplay">
            <RotateCcw :size="12" /> 恢复默认
          </button>
        </div>
      </div>

      <div class="cfg-field-list">
        <div
          v-for="(field, idx) in filteredConfigFields"
          :key="field"
          class="cfg-field-item"
          :class="{ hidden: hiddenFields[field] }"
        >
          <label class="cfg-check-label">
            <input
              type="checkbox"
              :checked="!hiddenFields[field]"
              @change="toggleFieldVisible(field)"
            />
            <span class="cfg-field-raw" :title="field">{{ field }}</span>
          </label>
          <div class="cfg-order-btns">
            <button
              type="button"
              class="order-btn"
              title="上移"
              :disabled="idx === 0"
              @click="moveField(field, -1)"
            >
              <ArrowUp :size="12" />
            </button>
            <button
              type="button"
              class="order-btn"
              title="下移"
              :disabled="idx === filteredConfigFields.length - 1"
              @click="moveField(field, 1)"
            >
              <ArrowDown :size="12" />
            </button>
            <button
              type="button"
              class="order-btn danger"
              title="删除该字段"
              @click="deleteFieldFromConfig(field)"
            >
              <Trash2 :size="12" />
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- MODE 1: PLAIN OBJECT (Key-Value Table) -->
    <template v-if="mode === 'object'">
      <div ref="tableScrollRef" class="rt-table-scroll">
        <table class="rt-table" :style="tableWidthStyle">
          <thead>
            <tr>
              <th class="col-key" data-col-key="__key" :style="getColStyle('__key')">
                <span>键名 (Key)</span>
                <span
                  class="col-resize-handle"
                  :class="{ resizing: resizingCol === '__key' }"
                  title="拖拽调整列宽，双击恢复默认"
                  @mousedown="startColResize('__key', $event, 120)"
                  @dblclick.stop="resetColWidth('__key')"
                />
              </th>
              <th v-if="showTypeCol" class="col-type" data-col-key="__type" :style="getColStyle('__type')">
                <span>类型</span>
                <span
                  class="col-resize-handle"
                  :class="{ resizing: resizingCol === '__type' }"
                  title="拖拽调整列宽，双击恢复默认"
                  @mousedown="startColResize('__type', $event, 76)"
                  @dblclick.stop="resetColWidth('__type')"
                />
              </th>
              <th class="col-val" data-col-key="__val" :style="getColStyle('__val')">
                <span>值 (Value)</span>
                <span
                  class="col-resize-handle"
                  :class="{ resizing: resizingCol === '__val' }"
                  title="拖拽调整列宽，双击恢复默认"
                  @mousedown="startColResize('__val', $event, 160)"
                  @dblclick.stop="resetColWidth('__val')"
                />
              </th>
              <th class="col-act" data-col-key="__act" :style="getColStyle('__act')">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="allRawFields.length === 0">
              <td :colspan="showTypeCol ? 4 : 3" class="rt-empty">空对象，点击下方按钮添加字段</td>
            </tr>
            <tr v-else-if="objectEntries.length === 0">
              <td :colspan="showTypeCol ? 4 : 3" class="rt-empty">
                所有字段均已隐藏，
                <button type="button" class="link-btn" @click="showAllFields">点击显示全部</button>
              </td>
            </tr>
            <template v-for="[key, val] in objectEntries" :key="key">
              <tr class="rt-row" :class="`status-${rowStatus(key, val)}`">
                <td class="col-key" :style="getColStyle('__key')">
                  <div class="key-cell">
                    <span
                      v-if="rowStatus(key, val) !== 'unchanged'"
                      class="change-dot"
                      :class="`dot-${rowStatus(key, val)}`"
                      :title="rowStatus(key, val) === 'added' ? '新增字段' : '已修改'"
                    />
                    <div class="key-input-wrap">
                      <input
                        class="cell-input key-input"
                        type="text"
                        :value="getKeyDraft(key)"
                        @input="onKeyInput(key, ($event.target as HTMLInputElement).value)"
                        @blur="commitKeyRename(key)"
                        @keydown.enter="($event.target as HTMLInputElement).blur()"
                      />
                    </div>
                  </div>
                </td>
                <td v-if="showTypeCol" class="col-type" :style="getColStyle('__type')">
                  <select
                    class="type-select"
                    :class="`type-${getValueType(val)}`"
                    :value="getValueType(val)"
                    @change="
                      updateObjectType(key, ($event.target as HTMLSelectElement).value as ValueType)
                    "
                  >
                    <option v-for="t in VALUE_TYPES" :key="t" :value="t">{{ t }}</option>
                  </select>
                </td>
                <td class="col-val" :style="getColStyle('__val')">
                  <!-- Nested Container: Collapsed by default, click to expand -->
                  <template v-if="isContainer(val)">
                    <button
                      type="button"
                      class="collapse-trigger"
                      :class="{ expanded: !!expandedKeys[key] }"
                      :data-rt-owner="instanceId"
                      :data-trigger-id="`key:${key}`"
                      @click="toggleExpandKey(key)"
                    >
                      <ChevronDown v-if="expandedKeys[key]" :size="15" class="chevron" />
                      <ChevronRight v-else :size="15" class="chevron" />
                      <Brackets v-if="Array.isArray(val)" :size="13" class="kind-icon array" />
                      <Braces v-else :size="13" class="kind-icon object" />
                      <span class="summary-badge">{{ getContainerSummary(val).badge }}</span>
                      <span class="summary-preview">{{ getContainerSummary(val).preview }}</span>
                    </button>
                  </template>
                  <!-- Boolean -->
                  <template v-else-if="typeof val === 'boolean'">
                    <label class="bool-toggle">
                      <input
                        type="checkbox"
                        :checked="val"
                        @change="
                          updateObjectValue(key, ($event.target as HTMLInputElement).checked)
                        "
                      />
                      <span class="bool-pill" :class="{ on: val }">
                        {{ val ? 'true' : 'false' }}
                      </span>
                    </label>
                  </template>
                  <!-- Number -->
                  <template v-else-if="typeof val === 'number'">
                    <input
                      class="cell-input num-input"
                      type="number"
                      step="any"
                      :value="val"
                      @input="
                        updateObjectValue(
                          key,
                          onNumberInput(($event.target as HTMLInputElement).value, val),
                        )
                      "
                    />
                  </template>
                  <!-- Null -->
                  <template v-else-if="val === null || val === undefined">
                    <input
                      class="cell-input null-empty-input"
                      type="text"
                      value=""
                      aria-label="空值 (null)"
                      title="空值 (null)，点击可直接输入内容"
                      @change="
                        commitNullEdit(($event.target as HTMLInputElement).value, (next) =>
                          updateObjectValue(key, next),
                        )
                      "
                      @keydown.enter="($event.target as HTMLInputElement).blur()"
                    />
                  </template>
                  <!-- String -->
                  <template v-else>
                    <input
                      class="cell-input"
                      type="text"
                      :value="String(val)"
                      @input="updateObjectValue(key, ($event.target as HTMLInputElement).value)"
                    />
                  </template>
                </td>
                <td class="col-act" :style="getColStyle('__act')">
                  <div class="act-btns">
                    <button
                      type="button"
                      class="icon-btn"
                      title="复制该字段全部内容（含嵌套数据）"
                      @click="copyObjectField(key, val)"
                    >
                      <Copy :size="14" />
                    </button>
                    <button
                      type="button"
                      class="icon-btn"
                      title="复制该字段全部内容并追加到末尾"
                      @click="duplicateObjectField(key)"
                    >
                      <CopyPlus :size="14" />
                    </button>
                    <button
                      type="button"
                      class="icon-btn danger"
                      title="删除字段"
                      @click="deleteObjectKey(key)"
                    >
                      <Trash2 :size="14" />
                    </button>
                  </div>
                </td>
              </tr>
              <!-- Expanded Nested Sub-Table -->
              <tr v-if="isContainer(val) && expandedKeys[key]" class="rt-expanded-row">
                <td :colspan="showTypeCol ? 4 : 3" class="rt-expanded-cell">
                  <div
                    class="nested-panel"
                    :class="`depth-tone-${depth % 4}`"
                    :data-rt-owner="instanceId"
                    :data-expand-id="`key:${key}`"
                    :style="getNestedPanelStyle(`key:${key}`)"
                  >
                    <div class="nested-header" :class="{ 'is-inner': depth > 0 }">
                      <span class="nested-depth-dot" />
                      <span class="nested-path-tag" :title="formatPath([...path, key])">
                        {{ nestedHeaderText([...path, key]) }}
                      </span>
                      <span class="nested-count-pill">{{ getContainerSummary(val).badge }}</span>
                      <button
                        v-if="nestedFieldTools[headerToolsId(`key:${key}`)]"
                        type="button"
                        class="nested-fields-btn"
                        :class="{ active: nestedFieldTools[headerToolsId(`key:${key}`)]?.active }"
                        :title="nestedFieldTools[headerToolsId(`key:${key}`)]?.title"
                        @click="nestedFieldTools[headerToolsId(`key:${key}`)]?.toggle()"
                      >
                        <SlidersHorizontal :size="13" />
                      </button>
                      <button
                        type="button"
                        class="nested-close-btn"
                        @click="toggleExpandKey(key)"
                      >
                        <ChevronUp :size="12" /> 收起
                      </button>
                    </div>
                    <div class="nested-body">
                      <RecursiveTable
                        :model-value="val"
                        :original-root="originalRoot"
                        :path="[...path, key]"
                        :depth="depth + 1"
                        :expand-signal="expandSignal"
                        :tools-anchor-id="headerToolsId(`key:${key}`)"
                        @update:model-value="(next) => updateObjectValue(key, next)"
                      />
                    </div>
                  </div>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
      <div class="rt-footer rt-footer-flex">
        <button v-if="!addingField" type="button" class="add-btn" @click="openAddField">
          <Plus :size="14" /> 添加字段
        </button>
        <div v-else class="inline-creator">
          <input
            v-model="newFieldName"
            type="text"
            class="creator-input"
            placeholder="字段名 (Key)"
            autofocus
            @keydown.enter="confirmAddObjectKey"
            @keydown.esc="cancelAddField"
          />
          <select v-model="newFieldType" class="creator-select">
            <option v-for="t in VALUE_TYPES" :key="t" :value="t">{{ t }}</option>
          </select>
          <select
            v-if="newFieldType === 'boolean'"
            v-model="newFieldInitial"
            class="creator-select"
          >
            <option value="false">false</option>
            <option value="true">true</option>
          </select>
          <input
            v-else-if="newFieldType === 'string' || newFieldType === 'number'"
            v-model="newFieldInitial"
            :type="newFieldType === 'number' ? 'number' : 'text'"
            class="creator-input val"
            :placeholder="newFieldType === 'number' ? '初始数值 (默认 0)' : '初始值 (选填)'"
            @keydown.enter="confirmAddObjectKey"
            @keydown.esc="cancelAddField"
          />
          <button type="button" class="creator-btn confirm" @click="confirmAddObjectKey">
            <Check :size="13" /> 添加
          </button>
          <button type="button" class="creator-btn" @click="cancelAddField">
            <X :size="13" /> 取消
          </button>
        </div>
      </div>
    </template>

    <!-- MODE 2: OBJECT ARRAY (2D Columnar Table) -->
    <template v-else-if="mode === 'object-array'">
      <div ref="tableScrollRef" class="rt-table-scroll">
        <table class="rt-table rt-table-2d" :style="tableWidthStyle">
          <thead>
            <tr>
              <th class="col-idx" data-col-key="__idx" :style="getColStyle('__idx')">
                <span>#</span>
                <span
                  class="col-resize-handle"
                  :class="{ resizing: resizingCol === '__idx' }"
                  title="拖拽调整列宽，双击恢复默认"
                  @mousedown="startColResize('__idx', $event, 48)"
                  @dblclick.stop="resetColWidth('__idx')"
                />
              </th>
              <th
                v-for="col in objectArrayColumns"
                :key="col"
                class="col-dynamic th-col-header"
                :data-col-key="`col:${col}`"
                :style="getColStyle(`col:${col}`)"
                :title="col"
              >
                <div class="th-col-inner">
                  <span class="th-col-label">{{ col }}</span>
                  <button
                    type="button"
                    class="th-del-col"
                    :title="`删除字段列 ${col}`"
                    @click="deleteObjectArrayColumn(col)"
                  >
                    <Trash2 :size="12" />
                  </button>
                </div>
                <span
                  class="col-resize-handle"
                  :class="{ resizing: resizingCol === `col:${col}` }"
                  title="拖拽调整列宽，双击恢复默认"
                  @mousedown="startColResize(`col:${col}`, $event, 84)"
                  @dblclick.stop="resetColWidth(`col:${col}`)"
                />
              </th>
              <th class="col-act" data-col-key="__act" :style="getColStyle('__act')">
                <button
                  type="button"
                  class="th-add-col"
                  title="新增字段列"
                  @click="openAddColumn"
                >
                  <Columns3 :size="13" /> +列
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="objectArrayColumns.length === 0">
              <td colspan="2" class="rt-empty">
                所有列均已隐藏，
                <button type="button" class="link-btn" @click="showAllFields">点击显示全部</button>
              </td>
            </tr>
            <template
              v-for="(row, rowIdx) in (arrayItems as Record<string, unknown>[])"
              v-else
              :key="rowIdx"
            >
              <tr class="rt-row" :class="`status-${rowStatus(rowIdx, row)}`">
                <td class="col-idx" :style="getColStyle('__idx')">
                  <span class="idx-badge">{{ rowIdx }}</span>
                </td>
                <td
                  v-for="col in objectArrayColumns"
                  :key="col"
                  class="col-dynamic"
                  :style="getColStyle(`col:${col}`)"
                  :class="`cell-status-${cellStatus(rowIdx, col, row[col])}`"
                >
                  <!-- Nested Container in 2D Cell -->
                  <template v-if="isContainer(row[col])">
                    <button
                      type="button"
                      class="collapse-trigger compact"
                      :class="{ expanded: !!expandedCells[`${rowIdx}::${col}`] }"
                      :data-rt-owner="instanceId"
                      :data-trigger-id="`cell:${rowIdx}::${col}`"
                      @click="toggleExpandCell(rowIdx, col)"
                    >
                      <ChevronDown
                        v-if="expandedCells[`${rowIdx}::${col}`]"
                        :size="14"
                        class="chevron"
                      />
                      <ChevronRight v-else :size="14" class="chevron" />
                      <span class="summary-badge">
                        {{ getContainerSummary(row[col] as Record<string, unknown> | unknown[]).badge }}
                      </span>
                    </button>
                  </template>
                  <template v-else-if="typeof row[col] === 'boolean'">
                    <label class="bool-toggle">
                      <input
                        type="checkbox"
                        :checked="row[col] as boolean"
                        @change="
                          updateCell(rowIdx, col, ($event.target as HTMLInputElement).checked)
                        "
                      />
                      <span class="bool-pill" :class="{ on: row[col] }">
                        {{ row[col] ? 'true' : 'false' }}
                      </span>
                    </label>
                  </template>
                  <template v-else-if="typeof row[col] === 'number'">
                    <input
                      class="cell-input num-input"
                      type="number"
                      step="any"
                      :value="row[col]"
                      @input="
                        updateCell(
                          rowIdx,
                          col,
                          onNumberInput(($event.target as HTMLInputElement).value, row[col] as number),
                        )
                      "
                    />
                  </template>
                  <template v-else-if="row[col] === null || row[col] === undefined">
                    <input
                      class="cell-input null-empty-input"
                      type="text"
                      value=""
                      aria-label="空值 (null)"
                      title="空值 (null)，点击可直接输入内容"
                      @change="
                        commitNullEdit(($event.target as HTMLInputElement).value, (next) =>
                          updateCell(rowIdx, col, next),
                        )
                      "
                      @keydown.enter="($event.target as HTMLInputElement).blur()"
                    />
                  </template>
                  <template v-else>
                    <input
                      class="cell-input"
                      type="text"
                      :value="String(row[col])"
                      @input="updateCell(rowIdx, col, ($event.target as HTMLInputElement).value)"
                    />
                  </template>
                </td>
                <td class="col-act" :style="getColStyle('__act')">
                  <div class="act-btns">
                    <button
                      type="button"
                      class="icon-btn"
                      title="复制该行全部内容（含隐藏列与嵌套数据）"
                      @click="copyRowValue(row)"
                    >
                      <Copy :size="14" />
                    </button>
                    <button
                      type="button"
                      class="icon-btn"
                      title="复制该行全部内容并追加到末尾"
                      @click="duplicateArrayItem(rowIdx)"
                    >
                      <CopyPlus :size="14" />
                    </button>
                    <button
                      type="button"
                      class="icon-btn danger"
                      title="删除行"
                      @click="deleteArrayRow(rowIdx)"
                    >
                      <Trash2 :size="14" />
                    </button>
                  </div>
                </td>
              </tr>

              <!-- Expanded Nested Sub-Tables for any expanded cells in this row -->
              <tr
                v-for="expCol in getExpandedColsForRow(rowIdx, row)"
                :key="`${rowIdx}-${expCol}`"
                class="rt-expanded-row"
              >
                <td :colspan="objectArrayColumns.length + 2" class="rt-expanded-cell">
                  <div
                    class="nested-panel"
                    :class="`depth-tone-${depth % 4}`"
                    :data-rt-owner="instanceId"
                    :data-expand-id="`cell:${rowIdx}::${expCol}`"
                    :style="getNestedPanelStyle(`cell:${rowIdx}::${expCol}`)"
                  >
                    <div class="nested-header" :class="{ 'is-inner': depth > 0 }">
                      <span class="nested-depth-dot" />
                      <span class="nested-path-tag" :title="formatPath([...path, rowIdx, expCol])">
                        {{ nestedHeaderText([...path, rowIdx, expCol]) }}
                      </span>
                      <span class="nested-count-pill">
                        {{ getContainerSummary(row[expCol] as Record<string, unknown> | unknown[]).badge }}
                      </span>
                      <button
                        v-if="nestedFieldTools[headerToolsId(`cell:${rowIdx}::${expCol}`)]"
                        type="button"
                        class="nested-fields-btn"
                        :class="{ active: nestedFieldTools[headerToolsId(`cell:${rowIdx}::${expCol}`)]?.active }"
                        :title="nestedFieldTools[headerToolsId(`cell:${rowIdx}::${expCol}`)]?.title"
                        @click="nestedFieldTools[headerToolsId(`cell:${rowIdx}::${expCol}`)]?.toggle()"
                      >
                        <SlidersHorizontal :size="13" />
                      </button>
                      <button
                        type="button"
                        class="nested-close-btn"
                        @click="toggleExpandCell(rowIdx, expCol)"
                      >
                        <ChevronUp :size="12" /> 收起
                      </button>
                    </div>
                    <div class="nested-body">
                      <RecursiveTable
                        :model-value="row[expCol] as Record<string, unknown> | unknown[]"
                        :original-root="originalRoot"
                        :path="[...path, rowIdx, expCol]"
                        :depth="depth + 1"
                        :expand-signal="expandSignal"
                        :tools-anchor-id="headerToolsId(`cell:${rowIdx}::${expCol}`)"
                        @update:model-value="(next) => updateCell(rowIdx, expCol, next)"
                      />
                    </div>
                  </div>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
      <div class="rt-footer rt-footer-flex">
        <button type="button" class="add-btn" @click="addObjectArrayRow">
          <Plus :size="14" /> 添加行
        </button>
        <button v-if="!addingColumn" type="button" class="add-btn" @click="openAddColumn">
          <Columns3 :size="14" /> 添加字段(列)
        </button>
        <div v-else class="inline-creator">
          <input
            v-model="newColumnName"
            type="text"
            class="creator-input"
            placeholder="新字段列名"
            autofocus
            @keydown.enter="confirmAddColumn"
            @keydown.esc="cancelAddColumn"
          />
          <select v-model="newColumnType" class="creator-select">
            <option v-for="t in VALUE_TYPES" :key="t" :value="t">{{ t }}</option>
          </select>
          <button type="button" class="creator-btn confirm" @click="confirmAddColumn">
            <Check :size="13" /> 添加列
          </button>
          <button type="button" class="creator-btn" @click="cancelAddColumn">
            <X :size="13" /> 取消
          </button>
        </div>
      </div>
    </template>

    <!-- MODE 3: PRIMITIVE / MIXED ARRAY -->
    <template v-else>
      <div ref="tableScrollRef" class="rt-table-scroll">
        <table class="rt-table" :style="tableWidthStyle">
          <thead>
            <tr>
              <th class="col-idx" data-col-key="__idx" :style="getColStyle('__idx')">
                <span>索引</span>
                <span
                  class="col-resize-handle"
                  :class="{ resizing: resizingCol === '__idx' }"
                  title="拖拽调整列宽，双击恢复默认"
                  @mousedown="startColResize('__idx', $event, 54)"
                  @dblclick.stop="resetColWidth('__idx')"
                />
              </th>
              <th v-if="showTypeCol" class="col-type" data-col-key="__type" :style="getColStyle('__type')">
                <span>类型</span>
                <span
                  class="col-resize-handle"
                  :class="{ resizing: resizingCol === '__type' }"
                  title="拖拽调整列宽，双击恢复默认"
                  @mousedown="startColResize('__type', $event, 76)"
                  @dblclick.stop="resetColWidth('__type')"
                />
              </th>
              <th class="col-val" data-col-key="__val" :style="getColStyle('__val')">
                <span>值 (Value)</span>
                <span
                  class="col-resize-handle"
                  :class="{ resizing: resizingCol === '__val' }"
                  title="拖拽调整列宽，双击恢复默认"
                  @mousedown="startColResize('__val', $event, 160)"
                  @dblclick.stop="resetColWidth('__val')"
                />
              </th>
              <th class="col-act" data-col-key="__act" :style="getColStyle('__act')">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="arrayItems.length === 0">
              <td :colspan="showTypeCol ? 4 : 3" class="rt-empty">空数组，点击下方按钮添加元素</td>
            </tr>
            <template v-for="(item, idx) in arrayItems" :key="idx">
              <tr class="rt-row" :class="`status-${rowStatus(idx, item)}`">
                <td class="col-idx" :style="getColStyle('__idx')">
                  <div class="key-cell">
                    <span
                      v-if="rowStatus(idx, item) !== 'unchanged'"
                      class="change-dot"
                      :class="`dot-${rowStatus(idx, item)}`"
                    />
                    <span class="idx-badge">{{ idx }}</span>
                  </div>
                </td>
                <td v-if="showTypeCol" class="col-type" :style="getColStyle('__type')">
                  <select
                    class="type-select"
                    :class="`type-${getValueType(item)}`"
                    :value="getValueType(item)"
                    @change="
                      updateArrayItemType(
                        idx,
                        ($event.target as HTMLSelectElement).value as ValueType,
                      )
                    "
                  >
                    <option v-for="t in VALUE_TYPES" :key="t" :value="t">{{ t }}</option>
                  </select>
                </td>
                <td class="col-val" :style="getColStyle('__val')">
                  <template v-if="isContainer(item)">
                    <button
                      type="button"
                      class="collapse-trigger"
                      :class="{ expanded: !!expandedKeys[String(idx)] }"
                      :data-rt-owner="instanceId"
                      :data-trigger-id="`key:${idx}`"
                      @click="toggleExpandKey(String(idx))"
                    >
                      <ChevronDown v-if="expandedKeys[String(idx)]" :size="15" class="chevron" />
                      <ChevronRight v-else :size="15" class="chevron" />
                      <span class="summary-badge">{{ getContainerSummary(item).badge }}</span>
                      <span class="summary-preview">{{ getContainerSummary(item).preview }}</span>
                    </button>
                  </template>
                  <template v-else-if="typeof item === 'boolean'">
                    <label class="bool-toggle">
                      <input
                        type="checkbox"
                        :checked="item"
                        @change="
                          updateArrayItem(idx, ($event.target as HTMLInputElement).checked)
                        "
                      />
                      <span class="bool-pill" :class="{ on: item }">
                        {{ item ? 'true' : 'false' }}
                      </span>
                    </label>
                  </template>
                  <template v-else-if="typeof item === 'number'">
                    <input
                      class="cell-input num-input"
                      type="number"
                      step="any"
                      :value="item"
                      @input="
                        updateArrayItem(
                          idx,
                          onNumberInput(($event.target as HTMLInputElement).value, item),
                        )
                      "
                    />
                  </template>
                  <template v-else-if="item === null || item === undefined">
                    <input
                      class="cell-input null-empty-input"
                      type="text"
                      value=""
                      aria-label="空值 (null)"
                      title="空值 (null)，点击可直接输入内容"
                      @change="
                        commitNullEdit(($event.target as HTMLInputElement).value, (next) =>
                          updateArrayItem(idx, next),
                        )
                      "
                      @keydown.enter="($event.target as HTMLInputElement).blur()"
                    />
                  </template>
                  <template v-else>
                    <input
                      class="cell-input"
                      type="text"
                      :value="String(item)"
                      @input="updateArrayItem(idx, ($event.target as HTMLInputElement).value)"
                    />
                  </template>
                </td>
                <td class="col-act" :style="getColStyle('__act')">
                  <div class="act-btns">
                    <button
                      type="button"
                      class="icon-btn"
                      title="复制该元素的全部内容（含嵌套数据）"
                      @click="copyRowValue(item)"
                    >
                      <Copy :size="14" />
                    </button>
                    <button
                      type="button"
                      class="icon-btn"
                      title="复制该元素的全部内容并追加到末尾"
                      @click="duplicateArrayItem(idx)"
                    >
                      <CopyPlus :size="14" />
                    </button>
                    <button
                      type="button"
                      class="icon-btn danger"
                      title="删除元素"
                      @click="deleteArrayRow(idx)"
                    >
                      <Trash2 :size="14" />
                    </button>
                  </div>
                </td>
              </tr>
              <tr v-if="isContainer(item) && expandedKeys[String(idx)]" class="rt-expanded-row">
                <td :colspan="showTypeCol ? 4 : 3" class="rt-expanded-cell">
                  <div
                    class="nested-panel"
                    :class="`depth-tone-${depth % 4}`"
                    :data-rt-owner="instanceId"
                    :data-expand-id="`key:${idx}`"
                    :style="getNestedPanelStyle(`key:${idx}`)"
                  >
                    <div class="nested-header" :class="{ 'is-inner': depth > 0 }">
                      <span class="nested-depth-dot" />
                      <span class="nested-path-tag" :title="formatPath([...path, idx])">
                        {{ nestedHeaderText([...path, idx]) }}
                      </span>
                      <span class="nested-count-pill">{{ getContainerSummary(item).badge }}</span>
                      <button
                        v-if="nestedFieldTools[headerToolsId(`key:${idx}`)]"
                        type="button"
                        class="nested-fields-btn"
                        :class="{ active: nestedFieldTools[headerToolsId(`key:${idx}`)]?.active }"
                        :title="nestedFieldTools[headerToolsId(`key:${idx}`)]?.title"
                        @click="nestedFieldTools[headerToolsId(`key:${idx}`)]?.toggle()"
                      >
                        <SlidersHorizontal :size="13" />
                      </button>
                      <button
                        type="button"
                        class="nested-close-btn"
                        @click="toggleExpandKey(String(idx))"
                      >
                        <ChevronUp :size="12" /> 收起
                      </button>
                    </div>
                    <div class="nested-body">
                      <RecursiveTable
                        :model-value="item"
                        :original-root="originalRoot"
                        :path="[...path, idx]"
                        :depth="depth + 1"
                        :expand-signal="expandSignal"
                        :tools-anchor-id="headerToolsId(`key:${idx}`)"
                        @update:model-value="(next) => updateArrayItem(idx, next)"
                      />
                    </div>
                  </div>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
      <div class="rt-footer rt-footer-flex">
        <button v-if="!addingArrayItem" type="button" class="add-btn" @click="openAddArrayItem">
          <Plus :size="14" /> 添加元素
        </button>
        <div v-else class="inline-creator">
          <select v-model="newArrayItemType" class="creator-select">
            <option v-for="t in VALUE_TYPES" :key="t" :value="t">{{ t }}</option>
          </select>
          <select
            v-if="newArrayItemType === 'boolean'"
            v-model="newArrayItemInitial"
            class="creator-select"
          >
            <option value="false">false</option>
            <option value="true">true</option>
          </select>
          <input
            v-else-if="newArrayItemType === 'string' || newArrayItemType === 'number'"
            v-model="newArrayItemInitial"
            :type="newArrayItemType === 'number' ? 'number' : 'text'"
            class="creator-input val"
            :placeholder="newArrayItemType === 'number' ? '初始数值 (默认 0)' : '初始值 (选填)'"
            autofocus
            @keydown.enter="confirmAddArrayItem"
            @keydown.esc="cancelAddArrayItem"
          />
          <button type="button" class="creator-btn confirm" @click="confirmAddArrayItem">
            <Check :size="13" /> 添加
          </button>
          <button type="button" class="creator-btn" @click="cancelAddArrayItem">
            <X :size="13" /> 取消
          </button>
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.rt-wrapper {
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  overflow: hidden;
}

.rt-wrapper.rt-nested {
  position: relative;
  z-index: 1;
  isolation: isolate;
  border-radius: 8px;
  border-color: var(--border-strong);
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.04);
}

.rt-inline-error {
  padding: 6px 12px;
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 12px;
  border-bottom: 1px solid rgba(220, 38, 38, 0.2);
}

/* Field Customization Bar & Panel */
.rt-config-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 12px;
  background: var(--surface-subtle);
  border-bottom: 1px solid var(--border-light);
  flex-wrap: wrap;
}

.cfg-toggle-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s;
}

.cfg-toggle-btn:hover,
.cfg-toggle-btn.active {
  border-color: var(--primary);
  color: var(--primary);
  background: var(--primary-soft);
}

.cfg-count {
  font-family: var(--font-mono);
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(37, 99, 235, 0.1);
  color: var(--primary-dark);
}

.hidden-hint {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  color: var(--text-muted);
}

.link-btn {
  border: none;
  background: transparent;
  color: var(--primary);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  padding: 0 2px;
  text-decoration: underline;
}

.cfg-reset-mini {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text-muted);
  font-size: 11.5px;
  cursor: pointer;
}

.cfg-reset-mini:hover {
  border-color: var(--primary);
  color: var(--primary);
}

.cfg-panel {
  padding: 10px 12px 12px;
  background: #f8fafc;
  border-bottom: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.cfg-panel-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}

.cfg-search {
  width: 220px;
  padding: 5px 9px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--surface);
  font-size: 12px;
  color: var(--text);
}

.cfg-search:focus {
  outline: none;
  border-color: var(--primary);
}

.cfg-quick-acts {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.cfg-type-check {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  font-size: 12px;
  font-weight: 500;
  color: var(--text-secondary);
  cursor: pointer;
  user-select: none;
  transition: all 0.15s;
}

.cfg-type-check input {
  margin: 0;
  accent-color: var(--primary);
  cursor: pointer;
}

.cfg-type-check:hover,
.cfg-type-check.active {
  border-color: var(--primary);
  color: var(--primary);
  background: var(--primary-soft);
}

.cfg-mini-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text-secondary);
  font-size: 11.5px;
  cursor: pointer;
}

.cfg-mini-btn:hover {
  border-color: var(--primary);
  color: var(--primary);
}

.cfg-field-list {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 6px;
  max-height: 210px;
  overflow-y: auto;
}

.cfg-field-item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  width: fit-content;
  max-width: 100%;
  padding: 5px 8px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
}

.cfg-field-item.hidden {
  opacity: 0.58;
  background: var(--surface-subtle);
}

.cfg-check-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  cursor: pointer;
}

.cfg-check-label input {
  accent-color: var(--primary);
  cursor: pointer;
}

.cfg-field-raw {
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 600;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cfg-order-btns {
  display: inline-flex;
  gap: 2px;
  flex-shrink: 0;
}

.order-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--surface);
  color: var(--text-secondary);
  cursor: pointer;
}

.order-btn:hover:not(:disabled) {
  border-color: var(--primary);
  color: var(--primary);
}

.order-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.order-btn.danger:hover:not(:disabled) {
  border-color: var(--danger);
  color: var(--danger);
  background: var(--danger-soft);
}

.rt-table-scroll {
  overflow: auto;
  max-height: calc(100vh - 245px);
  container-type: inline-size;
}

.rt-wrapper.rt-nested .rt-table-scroll {
  max-height: 420px;
  overflow-x: hidden;
  overflow-y: auto;
}

.rt-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: 13px;
}

.rt-table thead th {
  position: sticky;
  top: 0;
  z-index: 4;
  height: 36px;
  text-align: left;
  padding: 0 12px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-muted);
  background: var(--surface-subtle);
  box-shadow: inset -1px 0 0 var(--border-light), inset 0 -1px 0 var(--border),
    0 1px 3px rgba(15, 23, 42, 0.04);
  white-space: nowrap;
}

.rt-table thead th:last-child {
  box-shadow: inset 0 -1px 0 var(--border), 0 1px 3px rgba(15, 23, 42, 0.04);
}

.col-resize-handle {
  position: absolute;
  top: 0;
  right: -3px;
  width: 7px;
  height: 100%;
  cursor: col-resize;
  z-index: 10;
  touch-action: none;
}

.col-resize-handle::after {
  content: '';
  position: absolute;
  top: 7px;
  bottom: 7px;
  left: 3px;
  width: 2px;
  border-radius: 1px;
  background: transparent;
  transition: background-color 0.15s ease, top 0.15s ease, bottom 0.15s ease;
}

.rt-table thead th:hover .col-resize-handle::after {
  background: var(--border-strong);
}

.col-resize-handle:hover::after,
.col-resize-handle.resizing::after {
  top: 0;
  bottom: 0;
  background: var(--primary);
}

.rt-table thead th:first-child {
  position: sticky;
  left: 0;
  z-index: 6;
}

.rt-table tbody tr.rt-row td:first-child {
  position: sticky;
  left: 0;
  z-index: 2;
  background: var(--surface);
  box-shadow: inset -1px 0 0 var(--border-light);
}

.rt-table tbody tr.rt-row:hover td:first-child {
  background: var(--row-hover);
}

.rt-table tbody tr.rt-row.status-modified td:first-child {
  background: #f5f8ff;
}

.rt-table tbody tr.rt-row.status-added td:first-child {
  background: #f2fcf5;
}

.th-col-inner {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  overflow: hidden;
}

.th-col-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.th-del-col {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  margin-left: 2px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  opacity: 0.35;
  cursor: pointer;
  transition: all 0.15s;
}

.th-col-header:hover .th-del-col {
  opacity: 1;
}

.th-del-col:hover {
  background: var(--danger-soft);
  color: var(--danger);
}

.rt-table td {
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-light);
  vertical-align: middle;
}

.rt-table tr.rt-row td {
  overflow: hidden;
}

.rt-row:hover {
  background: var(--row-hover);
}

.rt-row.status-modified {
  background: rgba(37, 99, 235, 0.035);
}

.rt-row.status-added {
  background: rgba(22, 163, 74, 0.045);
}

.cell-status-modified {
  box-shadow: inset 2px 0 0 var(--primary);
}

.cell-status-added {
  box-shadow: inset 2px 0 0 var(--success);
}

.col-key {
  width: 180px;
  min-width: 112px;
}

.rt-wrapper.rt-nested .col-key {
  width: 160px;
  min-width: 112px;
}

.col-type {
  width: 104px;
}

.col-idx {
  width: 60px;
  text-align: center;
}

.col-val {
  min-width: 260px;
}

.rt-wrapper.rt-nested .col-val {
  min-width: 180px;
}

.col-dynamic {
  min-width: 88px;
}

.col-act {
  width: 116px;
  min-width: 116px;
  text-align: center;
  white-space: nowrap;
}

.act-btns {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
}

.key-cell {
  display: flex;
  align-items: center;
  gap: 6px;
}

.key-input-wrap {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}

.change-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.dot-modified {
  background: var(--primary);
}

.dot-added {
  background: var(--success);
}

.idx-badge {
  display: inline-block;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--surface-subtle);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11.5px;
}

.cell-input {
  width: 100%;
  padding: 5px 8px;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 12.5px;
  transition: border-color 0.15s, background-color 0.15s;
}

.cell-input:hover {
  border-color: var(--border);
  background: var(--surface);
}

.cell-input:focus {
  outline: none;
  border-color: var(--primary);
  background: var(--surface);
  box-shadow: 0 0 0 2px var(--primary-soft);
}

.key-input {
  font-weight: 600;
  color: #1e293b;
}

.num-input {
  color: #0369a1;
}

.null-empty-input {
  min-height: 29px;
  border: 1px dashed rgba(148, 163, 184, 0.34);
  background: linear-gradient(
    135deg,
    rgba(248, 250, 252, 0.9) 0%,
    rgba(241, 245, 249, 0.55) 100%
  );
  transition: border-color 0.18s ease, background 0.18s ease, box-shadow 0.18s ease;
}

.null-empty-input:hover {
  border-color: rgba(37, 99, 235, 0.38);
  background: rgba(239, 246, 255, 0.38);
}

.null-empty-input:focus {
  border-style: solid;
  border-color: var(--primary);
  background: var(--surface);
  box-shadow: 0 0 0 2px var(--primary-soft);
}

.type-select {
  padding: 4px 6px;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--surface);
  font-family: var(--font-mono);
  font-size: 11.5px;
  cursor: pointer;
  color: var(--text-secondary);
}

.type-select.type-string {
  color: #0f766e;
}
.type-select.type-number {
  color: #0369a1;
}
.type-select.type-boolean {
  color: #7c3aed;
}
.type-select.type-object {
  color: #b45309;
}
.type-select.type-array {
  color: #be185d;
}
.type-select.type-null {
  color: #64748b;
}

.bool-toggle {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  user-select: none;
}

.bool-toggle input {
  accent-color: var(--primary);
  width: 15px;
  height: 15px;
  cursor: pointer;
}

.bool-pill {
  font-family: var(--font-mono);
  font-size: 12px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--surface-subtle);
  color: var(--text-muted);
}

.bool-pill.on {
  background: #ede9fe;
  color: #6d28d9;
}

.collapse-trigger {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 4px 10px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface-subtle);
  color: var(--text);
  font-size: 12px;
  cursor: pointer;
  transition: all 0.15s;
}

.collapse-trigger:hover {
  border-color: var(--primary);
  background: var(--primary-soft);
}

.collapse-trigger.expanded {
  border-color: var(--primary);
  background: var(--primary-soft);
  color: var(--primary-dark);
}

.collapse-trigger.compact {
  padding: 3px 8px;
}

.chevron {
  flex-shrink: 0;
  color: var(--text-muted);
}

.kind-icon.object {
  color: #d97706;
  flex-shrink: 0;
}

.kind-icon.array {
  color: #db2777;
  flex-shrink: 0;
}

.summary-badge {
  font-family: var(--font-mono);
  font-weight: 600;
  font-size: 11.5px;
  white-space: nowrap;
}

.summary-preview {
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 11.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 420px;
}

.rt-expanded-row {
  background: linear-gradient(180deg, #f8fafc 0%, #f3f6fb 100%);
}

.rt-expanded-cell {
  padding: 10px 12px 12px 12px !important;
  border-bottom: 1px solid var(--border);
  overflow: visible;
}

.rt-wrapper.rt-nested .rt-expanded-cell {
  padding: 9px 10px 10px 10px !important;
}

.rt-table tbody tr.rt-expanded-row:last-child > .rt-expanded-cell {
  border-bottom: none;
  padding-bottom: 14px !important;
}

.nested-panel {
  --nested-accent: #2563eb;
  --nested-accent-soft: #eff6ff;
  --nested-accent-text: #1d4ed8;
  --anchor-arrow-x: 24px;
  position: relative;
  width: 100%;
  max-width: none;
  box-sizing: border-box;
  border: 1px solid var(--border);
  border-left: 3px solid var(--nested-accent);
  border-radius: 10px;
  background: var(--surface);
  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.06), 0 1px 3px rgba(15, 23, 42, 0.04);
  animation: nestedReveal 0.16s ease-out;
}

.nested-panel::before,
.nested-panel::after {
  content: '';
  position: absolute;
  left: var(--anchor-arrow-x);
  transform: translateX(-50%);
  width: 0;
  height: 0;
  pointer-events: none;
}

.nested-panel::before {
  top: -7px;
  border-left: 7px solid transparent;
  border-right: 7px solid transparent;
  border-bottom: 7px solid var(--nested-accent);
  opacity: 0.45;
}

.nested-panel::after {
  top: -5.5px;
  border-left: 6px solid transparent;
  border-right: 6px solid transparent;
  border-bottom: 6px solid #f8fafc;
}

.nested-panel.depth-tone-1 {
  --nested-accent: #6366f1;
  --nested-accent-soft: #eef2ff;
  --nested-accent-text: #4338ca;
}

.nested-panel.depth-tone-2 {
  --nested-accent: #0d9488;
  --nested-accent-soft: #f0fdfa;
  --nested-accent-text: #0f766e;
}

.nested-panel.depth-tone-3 {
  --nested-accent: #d97706;
  --nested-accent-soft: #fffbeb;
  --nested-accent-text: #b45309;
}

@keyframes nestedReveal {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.nested-header {
  position: sticky;
  top: 36px;
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 38px;
  padding: 7px 12px 7px 10px;
  border-radius: 7px 9px 0 0;
  background:
    linear-gradient(90deg, var(--nested-accent-soft) 0%, rgba(255, 255, 255, 0.55) 38%, transparent 68%),
    var(--surface);
  border-bottom: 1px solid var(--border-light);
  box-shadow: inset 0 -1px 0 rgba(255, 255, 255, 0.7);
}

.nested-header.is-inner {
  position: relative;
  top: auto;
  z-index: 1;
}

.nested-depth-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--nested-accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--nested-accent) 18%, white);
  flex-shrink: 0;
}

.nested-path-tag {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  max-width: none;
  overflow: visible;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.3;
  letter-spacing: 0.01em;
  color: var(--nested-accent-text);
  background: var(--surface);
  padding: 3px 10px;
  border-radius: 999px;
  border: 1px solid color-mix(in srgb, var(--nested-accent) 28%, var(--border));
  box-shadow: 0 1px 1px rgba(15, 23, 42, 0.04);
}

.nested-count-pill {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-secondary);
  background: rgba(15, 23, 42, 0.04);
  padding: 1px 7px;
  border-radius: 999px;
  white-space: nowrap;
  flex-shrink: 0;
}

.nested-fields-btn {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 24px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-secondary);
  border-radius: 6px;
  cursor: pointer;
  flex-shrink: 0;
  transition: all 0.15s ease;
}

.nested-fields-btn:hover,
.nested-fields-btn.active {
  border-color: var(--nested-accent);
  color: var(--nested-accent-text);
  background: var(--nested-accent-soft);
}

.nested-header:not(:has(.nested-fields-btn)) .nested-close-btn {
  margin-left: auto;
}

.nested-close-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-secondary);
  font-size: 11.5px;
  padding: 2px 8px;
  border-radius: 6px;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: all 0.15s ease;
}

.nested-close-btn:hover {
  border-color: var(--nested-accent);
  color: var(--nested-accent-text);
  background: var(--nested-accent-soft);
}

.nested-body {
  padding: 8px;
  border-radius: 0 0 9px 7px;
  background: var(--surface);
  max-width: 100%;
  box-sizing: border-box;
}

.nested-body > .rt-wrapper.rt-nested {
  max-width: 100%;
  border-color: var(--border);
  box-shadow: none;
}

.rt-empty {
  text-align: center;
  padding: 20px !important;
  color: var(--text-muted);
  font-size: 12.5px;
}

.rt-footer {
  padding: 8px 12px;
  background: var(--surface-subtle);
  border-top: 1px solid var(--border-light);
}

.rt-footer-flex {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.inline-creator {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.creator-input {
  width: 150px;
  padding: 5px 8px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 12px;
}

.creator-input.val {
  width: 170px;
}

.creator-input:focus {
  outline: none;
  border-color: var(--primary);
  box-shadow: 0 0 0 2px var(--primary-soft);
}

.creator-select {
  padding: 5px 7px;
  border: 1px solid var(--border-strong);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 12px;
  cursor: pointer;
}

.creator-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 10px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.creator-btn:hover {
  border-color: var(--primary);
  color: var(--primary);
}

.creator-btn.confirm {
  background: var(--primary);
  border-color: var(--primary);
  color: #fff;
}

.creator-btn.confirm:hover {
  background: var(--primary-dark);
  color: #fff;
}

.add-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border: 1px dashed var(--border-strong);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s;
}

.add-btn:hover {
  border-color: var(--primary);
  color: var(--primary);
  background: var(--primary-soft);
}

.th-add-col {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px dashed var(--border-strong);
  background: var(--surface);
  color: var(--text-secondary);
  border-radius: 5px;
  padding: 2px 7px;
  font-size: 11px;
  cursor: pointer;
}

.th-add-col:hover {
  border-color: var(--primary);
  color: var(--primary);
}

.add-col-inline {
  width: 90px;
}

.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: all 0.15s;
}

.icon-btn:hover {
  background: var(--primary-soft);
  color: var(--primary);
}

.icon-btn.danger:hover {
  background: var(--danger-soft);
  color: var(--danger);
}
</style>
