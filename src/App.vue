<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  Table2,
  FileCode2,
  GitCompare,
  Upload,
  Download,
  Copy,
  RotateCcw,
  ChevronsUpDown,
  ChevronsDownUp,
  FileJson,
  Check,
  Globe,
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

// Initial sample
const initialSample = SAMPLE_CONFIGS[0]
const initialParsed = parseConfig(initialSample.content, initialSample.format)

const fileName = ref<string>(initialSample.name)
const format = ref<ConfigFormat>(initialSample.format)
const viewMode = ref<ViewMode>('table')

const originalData = ref<unknown>(initialParsed.ok ? deepClone(initialParsed.data) : null)
const currentData = ref<unknown>(initialParsed.ok ? deepClone(initialParsed.data) : null)
const originalRawText = ref<string>(initialSample.content)
const rawText = ref<string>(initialSample.content)
const parseError = ref<string | null>(initialParsed.ok ? null : initialParsed.error)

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

function loadContent(content: string, name: string, hint?: ConfigFormat) {
  const detected = hint ?? detectFormat(name, content)
  const parsed = parseConfig(content, detected)

  fileName.value = name
  format.value = parsed.format
  rawText.value = content
  originalRawText.value = content
  documentKey.value++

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
  loadContent(payload.content, payload.name, payload.formatHint)
  showToast(`已导入：${payload.name}`)
}

function onSelectSample(sample: SampleConfig) {
  loadContent(sample.content, sample.name, sample.format)
  showToast(`已加载示例：${sample.name}`)
}

function triggerFileOpen() {
  fileInputRef.value?.click()
}

function handleFileRead(file: File) {
  const reader = new FileReader()
  reader.onload = () => {
    const content = typeof reader.result === 'string' ? reader.result : ''
    loadContent(content, file.name)
    showToast(`已导入文件：${file.name}`)
  }
  reader.readAsText(file)
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) {
    handleFileRead(file)
    input.value = ''
  }
}

function onDrop(event: DragEvent) {
  isDragging.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) {
    handleFileRead(file)
  }
}

function onTableUpdate(nextData: Record<string, unknown> | unknown[]) {
  currentData.value = nextData
  parseError.value = null
  rawText.value = serializeConfig(nextData, format.value)
}

function onCodeTextUpdate(nextText: string) {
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
  format.value = nextFormat
  if (!parseError.value) {
    rawText.value = serializeConfig(currentData.value, nextFormat)
    // Update file extension cleanly
    fileName.value = fileName.value.replace(/\.(json|ya?ml)$/i, '') + `.${nextFormat}`
  }
}

function onBeautify() {
  if (parseError.value) return
  rawText.value = serializeConfig(currentData.value, format.value)
  showToast(`已按 ${format.value.toUpperCase()} 格式美化`)
}

function triggerExpandAll(mode: 'expand' | 'collapse') {
  expandSignal.value = { mode, version: expandSignal.value.version + 1 }
}

function onRevertPath(path: PathSegment[]) {
  const reverted = revertPathChange(originalData.value, currentData.value, path)
  currentData.value = reverted
  parseError.value = null
  rawText.value = serializeConfig(reverted, format.value)
  showToast('已撤销该字段修改')
}

function onRevertAll() {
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

async function copyContent() {
  try {
    await navigator.clipboard.writeText(rawText.value)
    showToast(`已复制 ${format.value.toUpperCase()} 内容到剪贴板`)
  } catch {
    showToast('复制失败，请手动复制源码')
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

        <button type="button" class="btn" title="复制源码" @click="copyContent">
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

.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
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
