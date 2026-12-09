<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue'
import {
  Table2,
  FileCode2,
  GitCompare,
  Upload,
  Download,
  Copy,
  RotateCcw,
  Undo2,
  Redo2,
  Save,
  ChevronsUpDown,
  ChevronsDownUp,
  FileJson,
  Check,
  Globe,
  Clock,
  X,
} from 'lucide-vue-next'
import RecursiveTable from './components/RecursiveTable.vue'
import CodeEditorView from './components/CodeEditorView.vue'
import DiffView from './components/DiffView.vue'
import ImportModal from './components/ImportModal.vue'
import { SAMPLE_CONFIGS } from './data/samples'
import type { ConfigFormat, ExpandSignal, PathSegment, SampleConfig, ViewMode } from './types/config'
import {
  canDisplayAsTable,
  deepClone,
  detectFormat,
  parseConfig,
  serializeConfig,
} from './utils/parser'
import { computeStructuralDiff, revertPathChange } from './utils/diff'
import { APP_TOAST_KEY, copyText } from './utils/clipboard'
import {
  forgetLocalFile,
  listRecentLocalFiles,
  rememberLocalFile,
  type RecentLocalFile,
} from './utils/recentFiles'

interface FilePickerAcceptType {
  description?: string
  accept: Record<string, string[]>
}

interface LocalFileHandle {
  kind: 'file'
  name: string
  getFile: () => Promise<File>
  createWritable: () => Promise<{
    write: (data: string) => Promise<void>
    close: () => Promise<void>
  }>
  queryPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>
  requestPermission?: (descriptor?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>
}

interface FileSystemWindow extends Window {
  showOpenFilePicker?: (options?: {
    multiple?: boolean
    types?: FilePickerAcceptType[]
  }) => Promise<LocalFileHandle[]>
  showSaveFilePicker?: (options?: {
    suggestedName?: string
    types?: FilePickerAcceptType[]
  }) => Promise<LocalFileHandle>
}

interface DataTransferItemWithHandle extends DataTransferItem {
  getAsFileSystemHandle?: () => Promise<{ kind: string } & Partial<LocalFileHandle>>
}

interface HistorySnapshot {
  rawText: string
  format: ConfigFormat
  data: unknown
  parseError: string | null
  fileName: string
}

const FILE_PICKER_TYPES: FilePickerAcceptType[] = [
  {
    description: 'JSON / YAML 配置文件',
    accept: {
      'application/json': ['.json'],
      'text/yaml': ['.yaml', '.yml'],
      'text/plain': ['.txt'],
    },
  },
]

const isMac =
  typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent)
const undoShortcutLabel = isMac ? '⌘Z' : 'Ctrl+Z'
const redoShortcutLabel = isMac ? '⇧⌘Z' : 'Ctrl+Shift+Z'
const saveShortcutLabel = isMac ? '⌘S' : 'Ctrl+S'

// Initial sample
const initialSample = SAMPLE_CONFIGS[0]
const initialParsed = parseConfig(initialSample.content, initialSample.format)

const fileName = ref<string>(initialSample.name)
const format = ref<ConfigFormat>(initialSample.format)
const viewMode = ref<ViewMode>('table')
const fileHandle = ref<LocalFileHandle | null>(null)
const recentFiles = ref<RecentLocalFile[]>([])
const recentMenuOpen = ref(false)
const recentMenuRef = ref<HTMLElement | null>(null)
const isSaving = ref(false)

const originalData = ref<unknown>(initialParsed.ok ? deepClone(initialParsed.data) : null)
const currentData = ref<unknown>(initialParsed.ok ? deepClone(initialParsed.data) : null)
const originalRawText = ref<string>(initialSample.content)
const rawText = ref<string>(initialSample.content)
const parseError = ref<string | null>(initialParsed.ok ? null : initialParsed.error)

// Undo / Redo history stack
const MAX_HISTORY = 100
const undoStack = ref<HistorySnapshot[]>([])
const redoStack = ref<HistorySnapshot[]>([])
let lastHistoryMeta: { key: string; time: number } | null = null

const canUndo = computed(() => undoStack.value.length > 0)
const canRedo = computed(() => redoStack.value.length > 0)

function createSnapshot(): HistorySnapshot {
  return {
    rawText: rawText.value,
    format: format.value,
    data: deepClone(currentData.value),
    parseError: parseError.value,
    fileName: fileName.value,
  }
}

function pushHistory(coalesceKey?: string) {
  const now = Date.now()
  if (
    coalesceKey &&
    lastHistoryMeta &&
    lastHistoryMeta.key === coalesceKey &&
    now - lastHistoryMeta.time < 500 &&
    undoStack.value.length > 0
  ) {
    lastHistoryMeta.time = now
    redoStack.value = []
    return
  }

  undoStack.value.push(createSnapshot())
  if (undoStack.value.length > MAX_HISTORY) {
    undoStack.value.shift()
  }
  redoStack.value = []
  lastHistoryMeta = coalesceKey ? { key: coalesceKey, time: now } : null
}

function clearHistory() {
  undoStack.value = []
  redoStack.value = []
  lastHistoryMeta = null
}

function applySnapshot(snap: HistorySnapshot) {
  rawText.value = snap.rawText
  format.value = snap.format
  currentData.value = deepClone(snap.data)
  parseError.value = snap.parseError
  fileName.value = snap.fileName
  lastHistoryMeta = null
}

function undo() {
  const prev = undoStack.value.pop()
  if (!prev) return
  redoStack.value.push(createSnapshot())
  applySnapshot(prev)
  showToast('已回退上一步修改')
}

function redo() {
  const next = redoStack.value.pop()
  if (!next) return
  undoStack.value.push(createSnapshot())
  applySnapshot(next)
  showToast('已重做修改')
}

const expandSignal = ref<ExpandSignal>({ mode: 'collapse', version: 0 })
const documentKey = ref(0)
const importModalOpen = ref(false)
const isDragging = ref(false)
const fileInputRef = ref<HTMLInputElement | null>(null)
const toastMessage = ref<string | null>(null)
let toastTimer: number | undefined

const isTableCapable = computed(() => !parseError.value && canDisplayAsTable(currentData.value))

const fallbackReason = computed<string | null>(() => {
  if (parseError.value) {
    return `当前 ${format.value.toUpperCase()} 内容存在语法错误，已自动切换为源码格式展示，请修复后切回表格视图。`
  }
  if (!canDisplayAsTable(currentData.value)) {
    return `当前内容为非对象/数组结构（纯标量或空值），无法构建表格，已自动按 ${format.value.toUpperCase()} 源码格式展示。`
  }
  return null
})

const effectiveViewMode = computed<ViewMode>(() => {
  if (viewMode.value === 'table' && !isTableCapable.value) {
    return 'code'
  }
  return viewMode.value
})

const diffChanges = computed(() => {
  if (parseError.value) return []
  return computeStructuralDiff(originalData.value, currentData.value)
})

const changeCount = computed(() => {
  if (parseError.value) return rawText.value !== originalRawText.value ? 1 : 0
  return diffChanges.value.length
})

function showToast(msg: string) {
  toastMessage.value = msg
  if (toastTimer) window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    toastMessage.value = null
  }, 2400)
}

provide(APP_TOAST_KEY, showToast)

function loadContent(
  content: string,
  name: string,
  hint?: ConfigFormat,
  handle: LocalFileHandle | null = null,
) {
  const detected = hint ?? detectFormat(name, content)
  const parsed = parseConfig(content, detected)

  fileName.value = name
  fileHandle.value = handle
  format.value = parsed.format
  rawText.value = content
  originalRawText.value = content
  documentKey.value++
  clearHistory()

  if (parsed.ok) {
    parseError.value = null
    originalData.value = deepClone(parsed.data)
    currentData.value = deepClone(parsed.data)
    // Prefer table view when possible; fallback to code view otherwise
    viewMode.value = canDisplayAsTable(parsed.data) ? 'table' : 'code'
  } else {
    parseError.value = parsed.error
    originalData.value = null
    currentData.value = null
    viewMode.value = 'code'
  }
}

function onModalImport(payload: { content: string; name: string; formatHint?: ConfigFormat }) {
  loadContent(payload.content, payload.name, payload.formatHint, null)
  showToast(`已导入：${payload.name}`)
}

function onSelectSample(sample: SampleConfig) {
  loadContent(sample.content, sample.name, sample.format, null)
  showToast(`已加载示例：${sample.name}`)
}

async function triggerFileOpen() {
  const fsWindow = window as FileSystemWindow
  if (typeof fsWindow.showOpenFilePicker === 'function') {
    try {
      const [handle] = await fsWindow.showOpenFilePicker({
        multiple: false,
        types: FILE_PICKER_TYPES,
      })
      if (!handle) return
      const file = await handle.getFile()
      const content = await file.text()
      loadContent(content, file.name, undefined, handle)
      void trackLocalFile(handle)
      showToast(`已打开本地文件：${file.name}（支持直接保存）`)
      return
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return
      }
      // Fall back to classic file input when picker is blocked/unavailable
    }
  }
  fileInputRef.value?.click()
}

function handleFileRead(file: File, handle: LocalFileHandle | null = null) {
  const reader = new FileReader()
  reader.onload = () => {
    const content = typeof reader.result === 'string' ? reader.result : ''
    loadContent(content, file.name, undefined, handle)
    showToast(handle ? `已导入本地文件：${file.name}（支持直接保存）` : `已导入文件：${file.name}`)
  }
  reader.readAsText(file)
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) {
    handleFileRead(file, null)
    input.value = ''
  }
}

async function onDrop(event: DragEvent) {
  isDragging.value = false
  const firstItem = event.dataTransfer?.items?.[0] as DataTransferItemWithHandle | undefined
  if (firstItem && typeof firstItem.getAsFileSystemHandle === 'function') {
    try {
      const handle = await firstItem.getAsFileSystemHandle()
      if (handle && handle.kind === 'file' && typeof handle.getFile === 'function') {
        const fileHandleObj = handle as LocalFileHandle
        const file = await fileHandleObj.getFile()
        const content = await file.text()
        loadContent(content, file.name, undefined, fileHandleObj)
        void trackLocalFile(fileHandleObj)
        showToast(`已导入本地文件：${file.name}（支持直接保存）`)
        return
      }
    } catch {
      // Fall back to standard DataTransfer file
    }
  }
  const file = event.dataTransfer?.files?.[0]
  if (file) {
    handleFileRead(file, null)
  }
}

function onTableUpdate(nextData: Record<string, unknown> | unknown[]) {
  const nextRaw = serializeConfig(nextData, format.value)
  if (nextRaw === rawText.value && !parseError.value) return
  const active = document.activeElement
  const isTextTyping =
    active instanceof HTMLInputElement &&
    (active.type === 'text' || active.type === 'number' || active.type === 'search')
  pushHistory(isTextTyping ? 'table-typing' : undefined)
  currentData.value = nextData
  parseError.value = null
  rawText.value = nextRaw
}

function onCodeTextUpdate(nextText: string) {
  if (nextText === rawText.value) return
  pushHistory('code-typing')
  rawText.value = nextText
  const parsed = parseConfig(nextText, format.value)
  if (parsed.ok) {
    parseError.value = null
    currentData.value = parsed.data
  } else {
    parseError.value = parsed.error
  }
}

function onChangeFormat(nextFormat: ConfigFormat) {
  if (nextFormat === format.value) return
  pushHistory()
  format.value = nextFormat
  if (!parseError.value) {
    rawText.value = serializeConfig(currentData.value, nextFormat)
    // Update file extension cleanly
    fileName.value = fileName.value.replace(/\.(json|ya?ml)$/i, '') + `.${nextFormat}`
  }
}

function onBeautify() {
  if (parseError.value) return
  const formatted = serializeConfig(currentData.value, format.value)
  if (formatted !== rawText.value) {
    pushHistory()
    rawText.value = formatted
  }
  showToast(`已按 ${format.value.toUpperCase()} 格式美化`)
}

function triggerExpandAll(mode: 'expand' | 'collapse') {
  expandSignal.value = { mode, version: expandSignal.value.version + 1 }
}

function onRevertPath(path: PathSegment[]) {
  pushHistory()
  const reverted = revertPathChange(originalData.value, currentData.value, path)
  currentData.value = reverted
  parseError.value = null
  rawText.value = serializeConfig(reverted, format.value)
  showToast('已撤销该字段修改')
}

function onRevertCodeHunk(payload: { text: string; format: ConfigFormat }) {
  const parsed = parseConfig(payload.text, payload.format)
  if (parsed.ok) {
    pushHistory()
    currentData.value = parsed.data
    parseError.value = null
    rawText.value =
      payload.format === format.value ? payload.text : serializeConfig(parsed.data, format.value)
    showToast('已回退该变更块')
    return
  }

  if (payload.format === format.value) {
    pushHistory()
    rawText.value = payload.text
    parseError.value = parsed.error
    showToast('已回退该变更块（当前源码存在语法错误，请检查）')
  } else {
    showToast(`该变更块回退后无法解析为合法 ${payload.format.toUpperCase()}，请切回原格式或在结构化对比中撤销`)
  }
}

function onRevertAll() {
  pushHistory()
  if (originalData.value !== null || !parseError.value) {
    currentData.value = deepClone(originalData.value)
    rawText.value = serializeConfig(originalData.value, format.value)
    parseError.value = null
  } else {
    rawText.value = originalRawText.value
  }
  showToast('已恢复至未修改前的初始版本')
}

function onAcceptBaseline() {
  if (parseError.value) return
  originalData.value = deepClone(currentData.value)
  originalRawText.value = rawText.value
  showToast('已将当前内容设为新的对比基准')
}

async function writeToHandle(handle: LocalFileHandle, content: string): Promise<boolean> {
  if (typeof handle.queryPermission === 'function') {
    let state = await handle.queryPermission({ mode: 'readwrite' })
    if (state !== 'granted' && typeof handle.requestPermission === 'function') {
      state = await handle.requestPermission({ mode: 'readwrite' })
    }
    if (state !== 'granted') {
      return false
    }
  }
  const writable = await handle.createWritable()
  await writable.write(content)
  await writable.close()
  return true
}

function syncBaselineAfterSave() {
  originalRawText.value = rawText.value
  if (!parseError.value) {
    originalData.value = deepClone(currentData.value)
  }
}

async function saveFile() {
  if (isSaving.value) return
  isSaving.value = true
  try {
    // 1. Directly overwrite the linked local source file when available
    if (fileHandle.value) {
      const ok = await writeToHandle(fileHandle.value, rawText.value)
      if (ok) {
        syncBaselineAfterSave()
        void trackLocalFile(fileHandle.value)
        showToast(`已保存到源文件：${fileHandle.value.name}`)
        return
      }
      showToast('未获得写入权限，已取消保存')
      return
    }

    // 2. Otherwise use Save File Picker (binds handle for future one-click saves)
    const fsWindow = window as FileSystemWindow
    if (typeof fsWindow.showSaveFilePicker === 'function') {
      const handle = await fsWindow.showSaveFilePicker({
        suggestedName: fileName.value,
        types: FILE_PICKER_TYPES,
      })
      const ok = await writeToHandle(handle, rawText.value)
      if (ok) {
        fileHandle.value = handle
        fileName.value = handle.name
        syncBaselineAfterSave()
        void trackLocalFile(handle)
        showToast(`已保存并关联源文件：${handle.name}`)
      }
      return
    }

    // 3. Fallback for browsers without File System Access API
    downloadFile()
    syncBaselineAfterSave()
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return
    }
    const msg = err instanceof Error ? err.message : String(err)
    showToast(`保存失败：${msg}`)
  } finally {
    isSaving.value = false
  }
}

function isDraftOrModalInput(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.closest('.modal-card')) return true
  if (
    (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') &&
    target.closest('.add-row-form, .add-col-form, .field-mgr-panel, .col-filter-box')
  ) {
    return true
  }
  return false
}

function onGlobalKeyDown(event: KeyboardEvent) {
  const mod = event.metaKey || event.ctrlKey
  if (!mod || event.altKey) return

  const key = event.key.toLowerCase()

  // Cmd/Ctrl + S => Save source file
  if (key === 's') {
    event.preventDefault()
    if (!importModalOpen.value) {
      void saveFile()
    }
    return
  }

  if (importModalOpen.value || isDraftOrModalInput(event.target)) {
    return
  }

  // Cmd/Ctrl + Z => Undo; Cmd/Ctrl + Shift + Z => Redo
  if (key === 'z') {
    if (event.shiftKey) {
      if (canRedo.value) {
        event.preventDefault()
        redo()
      }
    } else if (canUndo.value) {
      event.preventDefault()
      undo()
    }
    return
  }

  // Ctrl + Y => Redo (Windows/Linux)
  if (key === 'y' && !event.shiftKey && !event.metaKey) {
    if (canRedo.value) {
      event.preventDefault()
      redo()
    }
  }
}

onMounted(() => {
  window.addEventListener('keydown', onGlobalKeyDown)
  void refreshRecentFiles()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onGlobalKeyDown)
  window.removeEventListener('pointerdown', onRecentMenuPointerDown)
})

function onRecentMenuPointerDown(event: PointerEvent) {
  if (!recentMenuRef.value?.contains(event.target as Node)) {
    recentMenuOpen.value = false
  }
}

watch(recentMenuOpen, (open) => {
  if (open) {
    window.addEventListener('pointerdown', onRecentMenuPointerDown)
  } else {
    window.removeEventListener('pointerdown', onRecentMenuPointerDown)
  }
})

async function refreshRecentFiles() {
  recentFiles.value = await listRecentLocalFiles()
}

async function trackLocalFile(handle: LocalFileHandle) {
  try {
    await rememberLocalFile(handle)
    await refreshRecentFiles()
  } catch (error) {
    console.error('更新最近本地文件失败', error)
  }
}

async function reopenRecentFile(item: RecentLocalFile) {
  recentMenuOpen.value = false
  const handle = item.handle as LocalFileHandle
  try {
    if (typeof handle.getFile !== 'function') {
      throw new DOMException('记录已失效', 'NotFoundError')
    }
    if (typeof handle.queryPermission === 'function') {
      let state = await handle.queryPermission({ mode: 'read' })
      if (state !== 'granted' && typeof handle.requestPermission === 'function') {
        state = await handle.requestPermission({ mode: 'read' })
      }
      if (state !== 'granted') {
        showToast('未获得读取权限，已取消打开')
        return
      }
    }
    const file = await handle.getFile()
    const content = await file.text()
    loadContent(content, file.name, undefined, handle)
    void trackLocalFile(handle)
    showToast(`已打开本地文件：${file.name}`)
  } catch (error) {
    const name = error instanceof DOMException ? error.name : ''
    if (name === 'NotFoundError' || name === 'NotAllowedError' || name === 'SecurityError') {
      try {
        await forgetLocalFile(item.id)
        await refreshRecentFiles()
      } catch (removeError) {
        console.error('移除失效本地文件记录失败', removeError)
      }
      showToast('该文件已无法访问，已从最近记录中移除')
      return
    }
    console.error('重新打开本地文件失败', error)
    const msg = error instanceof Error ? error.message : String(error)
    showToast(`打开失败：${msg}`)
  }
}

async function removeRecentFile(item: RecentLocalFile) {
  try {
    await forgetLocalFile(item.id)
    await refreshRecentFiles()
    if (recentFiles.value.length === 0) recentMenuOpen.value = false
  } catch (error) {
    console.error('移除最近本地文件失败', error)
    showToast('移除记录失败')
  }
}

async function copyContent() {
  try {
    await copyText(rawText.value)
    showToast(`已复制完整 ${format.value.toUpperCase()} 源码`)
  } catch (error) {
    console.error('复制源码失败', error)
    showToast('复制失败，请检查剪贴板权限')
  }
}

function downloadFile() {
  const blob = new Blob([rawText.value], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName.value
  a.click()
  URL.revokeObjectURL(url)
  showToast(`已导出 ${fileName.value}`)
}
</script>

<template>
  <div
    class="app-shell"
    @dragover.prevent="isDragging = true"
    @dragleave.self="isDragging = false"
    @drop.prevent="onDrop"
  >
    <!-- Drag overlay -->
    <div v-if="isDragging" class="drop-overlay" @dragleave.prevent="isDragging = false">
      <div class="drop-card">
        <Upload :size="36" />
        <p>释放鼠标导入 JSON / YAML 文件</p>
      </div>
    </div>

    <!-- Header -->
    <header class="app-header">
      <div class="brand">
        <div class="brand-icon">
          <FileJson :size="20" />
        </div>
        <div>
          <h1 class="brand-title">ConfigTable</h1>
          <p class="brand-sub">JSON / YAML 表格化配置编辑器</p>
        </div>
      </div>

      <div class="file-meta">
        <span class="file-name">{{ fileName }}</span>
        <span class="fmt-badge" :class="format">{{ format.toUpperCase() }}</span>
        <span v-if="fileHandle" class="linked-badge" title="已关联本地源文件，点击保存可直接覆写">
          已关联源文件
        </span>
        <span v-if="changeCount > 0" class="dirty-badge">
          已修改 · {{ changeCount }} 处
        </span>
      </div>

      <div class="header-actions">
        <input
          ref="fileInputRef"
          type="file"
          accept=".json,.yaml,.yml,.txt"
          style="display: none"
          @change="onFileChange"
        />
        <button type="button" class="btn primary" @click="triggerFileOpen">
          <Upload :size="15" /> 本地文件
        </button>
        <div v-if="recentFiles.length > 0" ref="recentMenuRef" class="recent-local">
          <button
            type="button"
            class="btn"
            title="最近打开的本地文件"
            @click="recentMenuOpen = !recentMenuOpen"
          >
            <Clock :size="15" /> 最近
          </button>
          <div v-if="recentMenuOpen" class="recent-local-menu" role="menu">
            <div v-for="item in recentFiles" :key="item.id" class="recent-local-item">
              <button
                type="button"
                class="recent-local-name"
                :title="`重新打开 ${item.name}`"
                @click="reopenRecentFile(item)"
              >
                {{ item.name }}
              </button>
              <button
                type="button"
                class="recent-local-remove"
                title="从最近记录中移除"
                @click="removeRecentFile(item)"
              >
                <X :size="12" />
              </button>
            </div>
          </div>
        </div>
        <button type="button" class="btn" @click="importModalOpen = true">
          <Globe :size="15" /> 在线 / 粘贴
        </button>

        <div class="sample-dropdown">
          <select
            class="sample-select"
            aria-label="选择示例配置"
            @change="
              (e) => {
                const id = (e.target as HTMLSelectElement).value
                const found = SAMPLE_CONFIGS.find((s) => s.id === id)
                if (found) onSelectSample(found)
              }
            "
          >
            <option v-for="s in SAMPLE_CONFIGS" :key="s.id" :value="s.id">
              示例：{{ s.name }}
            </option>
          </select>
        </div>

        <button
          type="button"
          class="btn icon-only"
          :disabled="!canUndo"
          :title="`撤销上一步修改 (${undoShortcutLabel})`"
          @click="undo"
        >
          <Undo2 :size="15" />
        </button>
        <button
          type="button"
          class="btn icon-only"
          :disabled="!canRedo"
          :title="`重做 (${redoShortcutLabel})`"
          @click="redo"
        >
          <Redo2 :size="15" />
        </button>

        <button
          type="button"
          class="btn save-btn"
          :class="{ dirty: changeCount > 0 }"
          :disabled="isSaving"
          :title="
            fileHandle
              ? `直接保存到源文件 ${fileHandle.name} (${saveShortcutLabel})`
              : `保存到本地文件 (${saveShortcutLabel})`
          "
          @click="saveFile"
        >
          <Save :size="15" /> {{ isSaving ? '保存中...' : '保存' }}
        </button>
        <button type="button" class="btn" title="复制当前格式的完整源码（含全部嵌套内容）" @click="copyContent">
          <Copy :size="15" /> 复制
        </button>
        <button type="button" class="btn" title="导出文件" @click="downloadFile">
          <Download :size="15" /> 导出
        </button>
        <button
          type="button"
          class="btn"
          :disabled="changeCount === 0"
          title="恢复到未修改前"
          @click="onRevertAll"
        >
          <RotateCcw :size="15" /> 重置
        </button>
      </div>
    </header>

    <!-- View Tabs & Sub-toolbar -->
    <div class="workspace-bar">
      <div class="view-tabs">
        <button
          type="button"
          class="tab-btn"
          :class="{ active: effectiveViewMode === 'table' }"
          :disabled="!isTableCapable"
          :title="isTableCapable ? '以表格形式编辑' : '当前内容不支持表格结构，已降级为源码视图'"
          @click="viewMode = 'table'"
        >
          <Table2 :size="15" /> 表格视图
        </button>
        <button
          type="button"
          class="tab-btn"
          :class="{ active: effectiveViewMode === 'code' }"
          @click="viewMode = 'code'"
        >
          <FileCode2 :size="15" /> 源码视图 ({{ format.toUpperCase() }})
        </button>
        <button
          type="button"
          class="tab-btn"
          :class="{ active: effectiveViewMode === 'diff' }"
          @click="viewMode = 'diff'"
        >
          <GitCompare :size="15" /> 版本对比
          <span v-if="changeCount > 0" class="tab-count">{{ changeCount }}</span>
        </button>
      </div>

      <div v-if="effectiveViewMode === 'table'" class="table-tools">
        <span class="hint-text">嵌套对象默认折叠，点击即可递归展开为子表格</span>
        <button type="button" class="mini-btn" @click="triggerExpandAll('expand')">
          <ChevronsUpDown :size="14" /> 全部展开
        </button>
        <button type="button" class="mini-btn" @click="triggerExpandAll('collapse')">
          <ChevronsDownUp :size="14" /> 全部折叠
        </button>
      </div>
    </div>

    <!-- Main Workspace -->
    <main class="workspace-main">
      <RecursiveTable
        v-if="effectiveViewMode === 'table' && isTableCapable"
        :key="documentKey"
        :model-value="currentData as Record<string, unknown> | unknown[]"
        :original-root="originalData"
        :expand-signal="expandSignal"
        @update:model-value="onTableUpdate"
      />

      <CodeEditorView
        v-else-if="effectiveViewMode === 'code'"
        :text="rawText"
        :format="format"
        :parse-error="parseError"
        :fallback-reason="fallbackReason"
        @update:text="onCodeTextUpdate"
        @change-format="onChangeFormat"
        @beautify="onBeautify"
      />

      <DiffView
        v-else
        :original-data="originalData"
        :current-data="currentData"
        :original-raw-text="originalRawText"
        :current-raw-text="rawText"
        :has-parse-error="!!parseError"
        :format="format"
        :changes="diffChanges"
        @revert-path="onRevertPath"
        @revert-code-hunk="onRevertCodeHunk"
        @revert-all="onRevertAll"
        @accept-baseline="onAcceptBaseline"
      />
    </main>

    <!-- Online URL / Paste Import Modal -->
    <ImportModal
      :open="importModalOpen"
      @close="importModalOpen = false"
      @import="onModalImport"
    />

    <!-- Toast -->
    <Transition name="fade">
      <div v-if="toastMessage" class="toast">
        <Check :size="15" />
        <span>{{ toastMessage }}</span>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.app-shell {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  position: relative;
}

.drop-overlay {
  position: fixed;
  inset: 0;
  z-index: 50;
  background: rgba(37, 99, 235, 0.14);
  backdrop-filter: blur(3px);
  display: flex;
  align-items: center;
  justify-content: center;
}

.drop-card {
  padding: 36px 56px;
  border-radius: 16px;
  border: 2px dashed var(--primary);
  background: var(--surface);
  color: var(--primary);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  font-size: 16px;
  font-weight: 600;
  box-shadow: 0 20px 40px rgba(15, 23, 42, 0.12);
}

.app-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 14px 24px;
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  flex-wrap: wrap;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
}

.brand-icon {
  width: 36px;
  height: 36px;
  border-radius: 9px;
  background: linear-gradient(135deg, #2563eb, #4f46e5);
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
}

.brand-title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--text);
  line-height: 1.2;
}

.brand-sub {
  margin: 0;
  font-size: 11.5px;
  color: var(--text-muted);
}

.file-meta {
  display: flex;
  align-items: center;
  gap: 8px;
}

.file-name {
  font-family: var(--font-mono);
  font-size: 13px;
  font-weight: 600;
  color: var(--text);
}

.fmt-badge {
  padding: 2px 8px;
  border-radius: 6px;
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 700;
}

.fmt-badge.yaml {
  background: #fef3c7;
  color: #b45309;
}

.fmt-badge.json {
  background: #dbeafe;
  color: #1d4ed8;
}

.dirty-badge {
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--primary-soft);
  color: var(--primary);
  font-size: 11.5px;
  font-weight: 600;
}

.linked-badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--success-soft);
  color: var(--success);
  font-size: 11px;
  font-weight: 600;
}

.btn.icon-only {
  padding: 7px 9px;
}

.btn.save-btn.dirty {
  background: var(--success);
  border-color: var(--success);
  color: #fff;
}

.btn.save-btn.dirty:hover:not(:disabled) {
  background: #15803d;
  border-color: #15803d;
  color: #fff;
}

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.recent-local {
  position: relative;
}

.recent-local-menu {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  z-index: 30;
  width: 260px;
  max-height: 320px;
  overflow-y: auto;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  box-shadow: 0 12px 28px rgba(15, 23, 42, 0.12);
}

.recent-local-item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 2px 4px;
  border-radius: 6px;
}

.recent-local-item:hover {
  background: var(--primary-soft);
}

.recent-local-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 4px 4px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.recent-local-item:hover .recent-local-name {
  color: var(--primary);
}

.recent-local-remove {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text-muted);
  flex-shrink: 0;
  cursor: pointer;
}

.recent-local-remove:hover {
  background: var(--danger-soft, #fee2e2);
  color: var(--danger, #dc2626);
}

.btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s;
}

.btn:hover:not(:disabled) {
  border-color: var(--primary);
  color: var(--primary);
}

.btn.primary {
  background: var(--primary);
  border-color: var(--primary);
  color: #fff;
}

.btn.primary:hover {
  background: var(--primary-dark);
  color: #fff;
}

.btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.sample-select {
  padding: 7px 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text);
  font-size: 12.5px;
  cursor: pointer;
}

.workspace-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 24px 0;
  flex-wrap: wrap;
}

.view-tabs {
  display: inline-flex;
  gap: 4px;
  padding: 4px;
  background: var(--surface-subtle);
  border: 1px solid var(--border);
  border-radius: 10px;
}

.tab-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 14px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s;
}

.tab-btn.active {
  background: var(--surface);
  color: var(--primary);
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
}

.tab-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.tab-count {
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--primary);
  color: #fff;
  font-size: 11px;
  font-weight: 700;
}

.table-tools {
  display: flex;
  align-items: center;
  gap: 8px;
}

.hint-text {
  font-size: 12px;
  color: var(--text-muted);
  margin-right: 4px;
}

.mini-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--text-secondary);
  font-size: 12px;
  cursor: pointer;
}

.mini-btn:hover {
  border-color: var(--primary);
  color: var(--primary);
}

.workspace-main {
  flex: 1;
  padding: 16px 24px 36px;
  max-width: 1440px;
  width: 100%;
  margin: 0 auto;
}

.toast {
  position: fixed;
  bottom: 24px;
  right: 24px;
  z-index: 60;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  border-radius: 10px;
  background: #0f172a;
  color: #fff;
  font-size: 13px;
  box-shadow: 0 10px 25px rgba(15, 23, 42, 0.2);
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s, transform 0.2s;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
  transform: translateY(8px);
}
</style>
