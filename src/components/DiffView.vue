<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { RotateCcw, Check, GitCompare, ListTree, Columns2, AlignLeft } from 'lucide-vue-next'
import type { ConfigFormat, DiffChange, PathSegment } from '../types/config'
import { computeLineDiff, revertLineDiffHunk } from '../utils/diff'
import { formatValueDisplay, serializeConfig } from '../utils/parser'

const props = defineProps<{
  originalData: unknown
  currentData: unknown
  originalRawText: string
  currentRawText: string
  hasParseError: boolean
  format: ConfigFormat
  changes: DiffChange[]
}>()

const emit = defineEmits<{
  (e: 'revert-path', path: PathSegment[]): void
  (e: 'revert-code-hunk', payload: { text: string; format: ConfigFormat }): void
  (e: 'revert-all'): void
  (e: 'accept-baseline'): void
}>()

const diffTab = ref<'structural' | 'split' | 'unified'>('structural')
const codeFormat = ref<ConfigFormat>(props.format)
const hoveredHunkId = ref<number | null>(null)

watch(
  () => props.format,
  (nextFmt) => {
    codeFormat.value = nextFmt
  },
)

watch(
  () => props.hasParseError,
  (hasErr) => {
    if (hasErr && diffTab.value === 'structural') {
      diffTab.value = 'split'
    }
  },
  { immediate: true },
)

const addedCount = computed(() => props.changes.filter((c) => c.kind === 'added').length)
const modifiedCount = computed(() => props.changes.filter((c) => c.kind === 'modified').length)
const removedCount = computed(() => props.changes.filter((c) => c.kind === 'removed').length)

const beforeCode = computed(() => {
  if (props.hasParseError) return props.originalRawText
  return serializeConfig(props.originalData, codeFormat.value)
})

const afterCode = computed(() => {
  if (props.hasParseError) return props.currentRawText
  return serializeConfig(props.currentData, codeFormat.value)
})

const lineDiff = computed(() => computeLineDiff(beforeCode.value, afterCode.value))
const hasAnyDiff = computed(() => {
  if (props.hasParseError) return props.originalRawText !== props.currentRawText
  return props.changes.length > 0
})

function kindLabel(kind: DiffChange['kind']): string {
  if (kind === 'added') return '新增'
  if (kind === 'removed') return '删除'
  return '修改'
}

function onRevertHunk(hunkId: number) {
  const nextText = revertLineDiffHunk(lineDiff.value.segments, hunkId)
  hoveredHunkId.value = null
  emit('revert-code-hunk', {
    text: nextText,
    format: props.hasParseError ? props.format : codeFormat.value,
  })
}
</script>

<template>
  <div class="diff-view">
    <div class="diff-toolbar">
      <div class="mode-tabs">
        <button
          type="button"
          class="mode-btn"
          :class="{ active: diffTab === 'structural' }"
          :disabled="hasParseError"
          @click="diffTab = 'structural'"
        >
          <ListTree :size="14" /> 结构化对比
        </button>
        <button
          type="button"
          class="mode-btn"
          :class="{ active: diffTab === 'split' }"
          @click="diffTab = 'split'"
        >
          <Columns2 :size="14" /> 并排源码对比
        </button>
        <button
          type="button"
          class="mode-btn"
          :class="{ active: diffTab === 'unified' }"
          @click="diffTab = 'unified'"
        >
          <AlignLeft :size="14" /> 统一源码对比
        </button>
      </div>

      <div v-if="diffTab !== 'structural' && !hasParseError" class="format-mini">
        <button
          type="button"
          :class="{ active: codeFormat === 'yaml' }"
          @click="codeFormat = 'yaml'"
        >
          YAML
        </button>
        <button
          type="button"
          :class="{ active: codeFormat === 'json' }"
          @click="codeFormat = 'json'"
        >
          JSON
        </button>
      </div>

      <div class="diff-stats">
        <span class="stat added">+{{ addedCount }} 新增</span>
        <span class="stat modified">~{{ modifiedCount }} 修改</span>
        <span class="stat removed">-{{ removedCount }} 删除</span>
      </div>

      <div class="diff-actions">
        <button
          type="button"
          class="act-btn"
          :disabled="!hasAnyDiff"
          @click="emit('revert-all')"
        >
          <RotateCcw :size="14" /> 全部还原
        </button>
        <button
          type="button"
          class="act-btn primary"
          :disabled="!hasAnyDiff || hasParseError"
          @click="emit('accept-baseline')"
        >
          <Check :size="14" /> 设为新基准
        </button>
      </div>
    </div>

    <div v-if="!hasAnyDiff" class="diff-empty">
      <GitCompare :size="32" class="empty-icon" />
      <p class="empty-title">当前内容与未修改前的基准版本完全一致</p>
      <p class="empty-sub">在「表格视图」或「源码视图」中修改任意字段后，可在此实时查看差异并逐项还原。</p>
    </div>

    <!-- STRUCTURAL DIFF -->
    <div v-else-if="diffTab === 'structural' && !hasParseError" class="structural-card">
      <table class="diff-table">
        <thead>
          <tr>
            <th style="width: 84px">变更类型</th>
            <th style="width: 28%">字段路径 (Path)</th>
            <th>修改前 (Original)</th>
            <th>修改后 (Current)</th>
            <th style="width: 84px; text-align: center">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in changes" :key="item.pathText" :class="`kind-${item.kind}`">
            <td>
              <span class="kind-pill" :class="item.kind">{{ kindLabel(item.kind) }}</span>
            </td>
            <td class="path-cell">{{ item.pathText }}</td>
            <td class="val-cell before">
              <code>{{ formatValueDisplay(item.before) }}</code>
            </td>
            <td class="val-cell after">
              <code>{{ formatValueDisplay(item.after) }}</code>
            </td>
            <td style="text-align: center">
              <button
                type="button"
                class="revert-one-btn"
                title="撤销此项修改"
                @click="emit('revert-path', item.path)"
              >
                <RotateCcw :size="13" /> 撤销
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- SPLIT CODE DIFF -->
    <div v-else-if="diffTab === 'split'" class="code-diff-card">
      <div class="split-header">
        <div>修改前（基准版本）</div>
        <div class="split-header-right">
          <span>修改后（当前版本）</span>
          <span class="hunk-count-hint">共 {{ lineDiff.hunks.length }} 处变更块</span>
        </div>
      </div>
      <div class="split-body">
        <div
          v-for="(row, idx) in lineDiff.split"
          :key="idx"
          class="split-row"
          :class="{
            'hunk-hovered': hoveredHunkId !== null && row.hunkId === hoveredHunkId,
            'hunk-start-row': row.isHunkStart,
          }"
        >
          <div class="split-pane" :class="`line-${row.leftType}`">
            <span class="ln">{{ row.leftLine ?? '' }}</span>
            <span class="prefix">{{ row.leftType === 'removed' ? '-' : ' ' }}</span>
            <span class="code-text">{{ row.leftContent }}</span>
          </div>
          <div class="split-pane split-pane-right" :class="`line-${row.rightType}`">
            <span class="ln">{{ row.rightLine ?? '' }}</span>
            <span class="prefix">{{ row.rightType === 'added' ? '+' : ' ' }}</span>
            <span class="code-text">{{ row.rightContent }}</span>
            <button
              v-if="row.isHunkStart && row.hunkId !== null"
              type="button"
              class="hunk-revert-btn"
              title="将此变更块回退为基准版本"
              @mouseenter="hoveredHunkId = row.hunkId"
              @mouseleave="hoveredHunkId = null"
              @click="onRevertHunk(row.hunkId)"
            >
              <RotateCcw :size="12" /> 回退此块
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- UNIFIED CODE DIFF -->
    <div v-else class="code-diff-card">
      <div class="unified-header">
        <span>统一源码变更对比</span>
        <span class="hunk-count-hint">共 {{ lineDiff.hunks.length }} 处变更块</span>
      </div>
      <div class="unified-body">
        <div
          v-for="(line, idx) in lineDiff.unified"
          :key="idx"
          class="unified-row"
          :class="[
            `line-${line.type}`,
            {
              'hunk-hovered': hoveredHunkId !== null && line.hunkId === hoveredHunkId,
              'hunk-start-row': line.isHunkStart,
            },
          ]"
        >
          <span class="ln">{{ line.oldLine ?? '' }}</span>
          <span class="ln">{{ line.newLine ?? '' }}</span>
          <span class="prefix">
            {{ line.type === 'added' ? '+' : line.type === 'removed' ? '-' : ' ' }}
          </span>
          <span class="code-text">{{ line.content }}</span>
          <button
            v-if="line.isHunkStart && line.hunkId !== null"
            type="button"
            class="hunk-revert-btn"
            title="将此变更块回退为基准版本"
            @mouseenter="hoveredHunkId = line.hunkId"
            @mouseleave="hoveredHunkId = null"
            @click="onRevertHunk(line.hunkId)"
          >
            <RotateCcw :size="12" /> 回退此块
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.diff-view {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.diff-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.mode-tabs {
  display: inline-flex;
  padding: 3px;
  background: var(--surface-subtle);
  border: 1px solid var(--border);
  border-radius: 8px;
}

.mode-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 11px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}

.mode-btn.active {
  background: var(--surface);
  color: var(--primary);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}

.mode-btn:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.format-mini {
  display: inline-flex;
  border: 1px solid var(--border);
  border-radius: 7px;
  overflow: hidden;
}

.format-mini button {
  padding: 5px 10px;
  border: none;
  background: var(--surface);
  color: var(--text-secondary);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}

.format-mini button.active {
  background: var(--primary-soft);
  color: var(--primary);
}

.diff-stats {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  font-weight: 600;
}

.stat {
  padding: 3px 9px;
  border-radius: 999px;
}

.stat.added {
  background: var(--success-soft);
  color: var(--success);
}

.stat.modified {
  background: var(--primary-soft);
  color: var(--primary);
}

.stat.removed {
  background: var(--danger-soft);
  color: var(--danger);
}

.diff-actions {
  margin-left: auto;
  display: inline-flex;
  gap: 8px;
}

.act-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--text);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}

.act-btn:hover:not(:disabled) {
  border-color: var(--primary);
  color: var(--primary);
}

.act-btn.primary {
  background: var(--primary);
  border-color: var(--primary);
  color: #fff;
}

.act-btn.primary:hover:not(:disabled) {
  background: var(--primary-dark);
  color: #fff;
}

.act-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.diff-empty {
  padding: 56px 24px;
  border: 1px dashed var(--border-strong);
  border-radius: 12px;
  background: var(--surface);
  text-align: center;
}

.empty-icon {
  color: var(--text-muted);
  margin-bottom: 10px;
}

.empty-title {
  margin: 0 0 6px;
  font-size: 15px;
  font-weight: 600;
  color: var(--text);
}

.empty-sub {
  margin: 0;
  font-size: 13px;
  color: var(--text-muted);
}

.structural-card {
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  overflow: auto;
  max-height: calc(100vh - 245px);
}

.diff-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
  font-size: 13px;
}

.diff-table thead th {
  position: sticky;
  top: 0;
  z-index: 3;
  text-align: left;
  padding: 10px 12px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-muted);
  background: var(--surface-subtle);
  box-shadow: inset 0 -1px 0 var(--border), 0 1px 3px rgba(15, 23, 42, 0.04);
}

.diff-table td {
  padding: 9px 12px;
  border-bottom: 1px solid var(--border-light);
  vertical-align: top;
}

.kind-pill {
  display: inline-block;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
}

.kind-pill.added {
  background: var(--success-soft);
  color: var(--success);
}

.kind-pill.removed {
  background: var(--danger-soft);
  color: var(--danger);
}

.kind-pill.modified {
  background: var(--primary-soft);
  color: var(--primary);
}

.path-cell {
  font-family: var(--font-mono);
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text);
  word-break: break-all;
}

.val-cell code {
  display: inline-block;
  font-family: var(--font-mono);
  font-size: 12px;
  padding: 2px 6px;
  border-radius: 5px;
  word-break: break-all;
}

.kind-removed .val-cell.before code,
.kind-modified .val-cell.before code {
  background: var(--danger-soft);
  color: #b91c1c;
}

.kind-added .val-cell.after code,
.kind-modified .val-cell.after code {
  background: var(--success-soft);
  color: #15803d;
}

.revert-one-btn {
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

.revert-one-btn:hover {
  border-color: var(--primary);
  color: var(--primary);
}

.code-diff-card {
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  overflow: hidden;
  font-family: var(--font-mono);
  font-size: 12.5px;
}

.split-header {
  display: grid;
  grid-template-columns: 1fr 1fr;
  background: var(--surface-subtle);
  border-bottom: 1px solid var(--border);
  font-family: var(--font-sans);
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
}

.split-header > div {
  padding: 8px 12px;
}

.split-header > div:first-child {
  border-right: 1px solid var(--border);
}

.split-header-right,
.unified-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.unified-header {
  padding: 8px 12px;
  background: var(--surface-subtle);
  border-bottom: 1px solid var(--border);
  font-family: var(--font-sans);
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
}

.hunk-count-hint {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--text-muted);
}

.split-body,
.unified-body {
  overflow-x: auto;
  max-height: 540px;
  overflow-y: auto;
}

.split-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  border-bottom: 1px solid var(--border-light);
}

.split-pane {
  display: flex;
  align-items: center;
  line-height: 1.6;
  min-width: 0;
  position: relative;
}

.split-pane:first-child {
  border-right: 1px solid var(--border);
}

.unified-row {
  display: flex;
  align-items: center;
  line-height: 1.6;
  border-bottom: 1px solid var(--border-light);
  position: relative;
}

.hunk-start-row {
  border-top: 1px solid rgba(37, 99, 235, 0.16);
}

.hunk-hovered .split-pane,
.unified-row.hunk-hovered {
  box-shadow: inset 3px 0 0 var(--primary);
  filter: saturate(1.18) brightness(0.97);
}

.hunk-revert-btn {
  position: sticky;
  right: 8px;
  margin-left: auto;
  margin-right: 8px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 8px;
  border: 1px solid rgba(37, 99, 235, 0.28);
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.92);
  color: var(--primary);
  font-family: var(--font-sans);
  font-size: 11px;
  font-weight: 600;
  line-height: 1.4;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.06);
  transition: all 0.14s;
}

.hunk-revert-btn:hover {
  background: var(--primary);
  border-color: var(--primary);
  color: #fff;
}

.ln {
  width: 40px;
  padding: 1px 8px;
  text-align: right;
  color: var(--text-muted);
  background: rgba(15, 23, 42, 0.02);
  user-select: none;
  flex-shrink: 0;
}

.prefix {
  width: 18px;
  text-align: center;
  user-select: none;
  flex-shrink: 0;
  font-weight: 700;
}

.code-text {
  white-space: pre;
  padding: 1px 10px 1px 4px;
  flex: 1;
}

.line-added {
  background: #ecfdf5;
  color: #14532d;
}

.line-added .prefix {
  color: #16a34a;
}

.line-removed {
  background: #fef2f2;
  color: #7f1d1d;
}

.line-removed .prefix {
  color: #dc2626;
}

.line-empty {
  background: #f8fafc;
}
</style>
