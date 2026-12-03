<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import {
  ChevronRight,
  ChevronDown,
  Plus,
  Trash2,
  Columns3,
  Braces,
  Brackets,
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
import { getPathChangeStatus } from '../utils/diff'

defineOptions({ name: 'RecursiveTable' })

const props = withDefaults(
  defineProps<{
    modelValue: Record<string, unknown> | unknown[]
    originalRoot: unknown
    path?: PathSegment[]
    depth?: number
    expandSignal?: ExpandSignal
  }>(),
  {
    path: () => [],
    depth: 0,
  },
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: Record<string, unknown> | unknown[]): void
}>()

const VALUE_TYPES: ValueType[] = ['string', 'number', 'boolean', 'null', 'object', 'array']

// Track expanded keys (for plain objects & primitive arrays) and expanded cells (for object arrays)
const expandedKeys = reactive<Record<string, boolean>>({})
const expandedCells = reactive<Record<string, boolean>>({})

const mode = computed<'object' | 'object-array' | 'array'>(() => {
  if (isPlainObject(props.modelValue)) return 'object'
  if (isObjectArray(props.modelValue)) return 'object-array'
  return 'array'
})

const objectEntries = computed(() => {
  if (!isPlainObject(props.modelValue)) return []
  return Object.entries(props.modelValue)
})

const arrayItems = computed(() => {
  if (!Array.isArray(props.modelValue)) return []
  return props.modelValue
})

const objectArrayColumns = computed(() => {
  if (!isObjectArray(props.modelValue)) return []
  const cols = new Set<string>()
  for (const row of props.modelValue) {
    for (const key of Object.keys(row)) {
      cols.add(key)
    }
  }
  return Array.from(cols)
})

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
        for (const col of objectArrayColumns.value) {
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
  },
)

function toggleExpandKey(key: string) {
  expandedKeys[key] = !expandedKeys[key]
}

function toggleExpandCell(rowIdx: number, col: string) {
  const id = `${rowIdx}::${col}`
  expandedCells[id] = !expandedCells[id]
}

function getExpandedColsForRow(rowIdx: number, row: Record<string, unknown>): string[] {
  return objectArrayColumns.value.filter(
    (col) => expandedCells[`${rowIdx}::${col}`] && isContainer(row[col]),
  )
}

function rowStatus(seg: PathSegment, val: unknown): 'unchanged' | 'modified' | 'added' {
  return getPathChangeStatus(props.originalRoot, val, [...props.path, seg])
}

function cellStatus(rowIdx: number, col: string, val: unknown): 'unchanged' | 'modified' | 'added' {
  return getPathChangeStatus(props.originalRoot, val, [...props.path, rowIdx, col])
}

// --- Plain Object Mutations ---
const keyDrafts = reactive<Record<string, string>>({})
const keyError = ref<string | null>(null)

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
  } else {
    delete expandedKeys[key]
  }
}

function deleteObjectKey(key: string) {
  if (!isPlainObject(props.modelValue)) return
  const next = deepClone(props.modelValue)
  delete next[key]
  delete expandedKeys[key]
  emit('update:modelValue', next)
}

function addObjectKey() {
  if (!isPlainObject(props.modelValue)) return
  const next = deepClone(props.modelValue)
  let idx = 1
  let candidate = 'newField'
  while (Object.prototype.hasOwnProperty.call(next, candidate)) {
    candidate = `newField_${idx++}`
  }
  next[candidate] = ''
  emit('update:modelValue', next)
}

// --- Object Array Mutations ---
const addingColumn = ref(false)
const newColumnName = ref('')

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
  const firstRow = props.modelValue[0]
  for (const col of objectArrayColumns.value) {
    const sample = firstRow?.[col]
    const t = getValueType(sample)
    if (t === 'number') template[col] = 0
    else if (t === 'boolean') template[col] = false
    else if (t === 'object') template[col] = {}
    else if (t === 'array') template[col] = []
    else if (t === 'null') template[col] = null
    else template[col] = ''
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

function confirmAddColumn() {
  const col = newColumnName.value.trim()
  if (!col || !isObjectArray(props.modelValue)) {
    addingColumn.value = false
    newColumnName.value = ''
    return
  }
  const next = deepClone(props.modelValue)
  for (const row of next) {
    if (!Object.prototype.hasOwnProperty.call(row, col)) {
      row[col] = ''
    }
  }
  addingColumn.value = false
  newColumnName.value = ''
  emit('update:modelValue', next)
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
  } else {
    delete expandedKeys[String(idx)]
  }
}

function addArrayItem() {
  if (!Array.isArray(props.modelValue)) return
  const next = deepClone(props.modelValue)
  next.push('')
  emit('update:modelValue', next)
}

function onNumberInput(raw: string, fallback: number): number {
  if (raw.trim() === '') return 0
  const n = Number(raw)
  return Number.isFinite(n) ? n : fallback
}
</script>

<template>
  <div class="rt-wrapper" :class="{ 'rt-nested': depth > 0 }">
    <div v-if="keyError" class="rt-inline-error">{{ keyError }}</div>

    <!-- MODE 1: PLAIN OBJECT (Key-Value Table) -->
    <template v-if="mode === 'object'">
      <div class="rt-table-scroll">
        <table class="rt-table">
          <thead>
            <tr>
              <th class="col-key">键名 (Key)</th>
              <th class="col-type">类型</th>
              <th class="col-val">值 (Value)</th>
              <th class="col-act">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="objectEntries.length === 0">
              <td colspan="4" class="rt-empty">空对象，点击下方按钮添加字段</td>
            </tr>
            <template v-for="[key, val] in objectEntries" :key="key">
              <tr class="rt-row" :class="`status-${rowStatus(key, val)}`">
                <td class="col-key">
                  <div class="key-cell">
                    <span
                      v-if="rowStatus(key, val) !== 'unchanged'"
                      class="change-dot"
                      :class="`dot-${rowStatus(key, val)}`"
                      :title="rowStatus(key, val) === 'added' ? '新增字段' : '已修改'"
                    />
                    <input
                      class="cell-input key-input"
                      type="text"
                      :value="getKeyDraft(key)"
                      @input="onKeyInput(key, ($event.target as HTMLInputElement).value)"
                      @blur="commitKeyRename(key)"
                      @keydown.enter="($event.target as HTMLInputElement).blur()"
                    />
                  </div>
                </td>
                <td class="col-type">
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
                <td class="col-val">
                  <!-- Nested Container: Collapsed by default, click to expand -->
                  <template v-if="isContainer(val)">
                    <button
                      type="button"
                      class="collapse-trigger"
                      :class="{ expanded: !!expandedKeys[key] }"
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
                    <span class="null-badge">null</span>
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
                <td class="col-act">
                  <button
                    type="button"
                    class="icon-btn danger"
                    title="删除字段"
                    @click="deleteObjectKey(key)"
                  >
                    <Trash2 :size="14" />
                  </button>
                </td>
              </tr>
              <!-- Expanded Nested Sub-Table -->
              <tr v-if="isContainer(val) && expandedKeys[key]" class="rt-expanded-row">
                <td colspan="4" class="rt-expanded-cell">
                  <div class="nested-header">
                    <span class="nested-path-tag">{{ key }}</span>
                    <span class="nested-kind-label">
                      {{ isObjectArray(val) ? '对象数组表格' : Array.isArray(val) ? '数组' : '嵌套对象' }}
                    </span>
                  </div>
                  <RecursiveTable
                    :model-value="val"
                    :original-root="originalRoot"
                    :path="[...path, key]"
                    :depth="depth + 1"
                    :expand-signal="expandSignal"
                    @update:model-value="(next) => updateObjectValue(key, next)"
                  />
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
      <div class="rt-footer">
        <button type="button" class="add-btn" @click="addObjectKey">
          <Plus :size="14" /> 添加字段
        </button>
      </div>
    </template>

    <!-- MODE 2: OBJECT ARRAY (2D Columnar Table) -->
    <template v-else-if="mode === 'object-array'">
      <div class="rt-table-scroll">
        <table class="rt-table rt-table-2d">
          <thead>
            <tr>
              <th class="col-idx">#</th>
              <th v-for="col in objectArrayColumns" :key="col" class="col-dynamic">
                {{ col }}
              </th>
              <th class="col-act">
                <button
                  v-if="!addingColumn"
                  type="button"
                  class="th-add-col"
                  title="新增列"
                  @click="addingColumn = true"
                >
                  <Columns3 :size="13" /> +列
                </button>
                <div v-else class="add-col-inline">
                  <input
                    v-model="newColumnName"
                    class="cell-input"
                    placeholder="列名"
                    autofocus
                    @keydown.enter="confirmAddColumn"
                    @keydown.esc="addingColumn = false"
                    @blur="confirmAddColumn"
                  />
                </div>
              </th>
            </tr>
          </thead>
          <tbody>
            <template v-for="(row, rowIdx) in (arrayItems as Record<string, unknown>[])" :key="rowIdx">
              <tr class="rt-row" :class="`status-${rowStatus(rowIdx, row)}`">
                <td class="col-idx">
                  <span class="idx-badge">{{ rowIdx }}</span>
                </td>
                <td
                  v-for="col in objectArrayColumns"
                  :key="col"
                  class="col-dynamic"
                  :class="`cell-status-${cellStatus(rowIdx, col, row[col])}`"
                >
                  <!-- Nested Container in 2D Cell -->
                  <template v-if="isContainer(row[col])">
                    <button
                      type="button"
                      class="collapse-trigger compact"
                      :class="{ expanded: !!expandedCells[`${rowIdx}::${col}`] }"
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
                      class="cell-input null-placeholder"
                      type="text"
                      placeholder="null"
                      value=""
                      @change="
                        updateCell(rowIdx, col, ($event.target as HTMLInputElement).value)
                      "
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
                <td class="col-act">
                  <button
                    type="button"
                    class="icon-btn danger"
                    title="删除行"
                    @click="deleteArrayRow(rowIdx)"
                  >
                    <Trash2 :size="14" />
                  </button>
                </td>
              </tr>

              <!-- Expanded Nested Sub-Tables for any expanded cells in this row -->
              <tr
                v-for="expCol in getExpandedColsForRow(rowIdx, row)"
                :key="`${rowIdx}-${expCol}`"
                class="rt-expanded-row"
              >
                <td :colspan="objectArrayColumns.length + 2" class="rt-expanded-cell">
                  <div class="nested-header">
                    <span class="nested-path-tag">[{{ rowIdx }}].{{ expCol }}</span>
                    <span class="nested-kind-label">
                      {{
                        isObjectArray(row[expCol])
                          ? '对象数组表格'
                          : Array.isArray(row[expCol])
                            ? '数组'
                            : '嵌套对象'
                      }}
                    </span>
                    <button
                      type="button"
                      class="nested-close-btn"
                      @click="toggleExpandCell(rowIdx, expCol)"
                    >
                      收起
                    </button>
                  </div>
                  <RecursiveTable
                    :model-value="row[expCol] as Record<string, unknown> | unknown[]"
                    :original-root="originalRoot"
                    :path="[...path, rowIdx, expCol]"
                    :depth="depth + 1"
                    :expand-signal="expandSignal"
                    @update:model-value="(next) => updateCell(rowIdx, expCol, next)"
                  />
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
      <div class="rt-footer">
        <button type="button" class="add-btn" @click="addObjectArrayRow">
          <Plus :size="14" /> 添加行
        </button>
      </div>
    </template>

    <!-- MODE 3: PRIMITIVE / MIXED ARRAY -->
    <template v-else>
      <div class="rt-table-scroll">
        <table class="rt-table">
          <thead>
            <tr>
              <th class="col-idx">索引</th>
              <th class="col-type">类型</th>
              <th class="col-val">值 (Value)</th>
              <th class="col-act">操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-if="arrayItems.length === 0">
              <td colspan="4" class="rt-empty">空数组，点击下方按钮添加元素</td>
            </tr>
            <template v-for="(item, idx) in arrayItems" :key="idx">
              <tr class="rt-row" :class="`status-${rowStatus(idx, item)}`">
                <td class="col-idx">
                  <div class="key-cell">
                    <span
                      v-if="rowStatus(idx, item) !== 'unchanged'"
                      class="change-dot"
                      :class="`dot-${rowStatus(idx, item)}`"
                    />
                    <span class="idx-badge">{{ idx }}</span>
                  </div>
                </td>
                <td class="col-type">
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
                <td class="col-val">
                  <template v-if="isContainer(item)">
                    <button
                      type="button"
                      class="collapse-trigger"
                      :class="{ expanded: !!expandedKeys[String(idx)] }"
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
                    <span class="null-badge">null</span>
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
                <td class="col-act">
                  <button
                    type="button"
                    class="icon-btn danger"
                    title="删除元素"
                    @click="deleteArrayRow(idx)"
                  >
                    <Trash2 :size="14" />
                  </button>
                </td>
              </tr>
              <tr v-if="isContainer(item) && expandedKeys[String(idx)]" class="rt-expanded-row">
                <td colspan="4" class="rt-expanded-cell">
                  <div class="nested-header">
                    <span class="nested-path-tag">[{{ idx }}]</span>
                    <span class="nested-kind-label">
                      {{ Array.isArray(item) ? '嵌套数组' : '嵌套对象' }}
                    </span>
                  </div>
                  <RecursiveTable
                    :model-value="item"
                    :original-root="originalRoot"
                    :path="[...path, idx]"
                    :depth="depth + 1"
                    :expand-signal="expandSignal"
                    @update:model-value="(next) => updateArrayItem(idx, next)"
                  />
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
      <div class="rt-footer">
        <button type="button" class="add-btn" @click="addArrayItem">
          <Plus :size="14" /> 添加元素
        </button>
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

.rt-table-scroll {
  overflow-x: auto;
}

.rt-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}

.rt-table th {
  text-align: left;
  padding: 9px 12px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-muted);
  background: var(--surface-subtle);
  border-bottom: 1px solid var(--border);
  white-space: nowrap;
}

.rt-table td {
  padding: 6px 10px;
  border-bottom: 1px solid var(--border-light);
  vertical-align: middle;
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
  width: 240px;
  min-width: 170px;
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

.col-dynamic {
  min-width: 140px;
}

.col-act {
  width: 64px;
  text-align: center;
}

.key-cell {
  display: flex;
  align-items: center;
  gap: 6px;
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

.null-placeholder::placeholder {
  color: #94a3b8;
  font-style: italic;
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

.null-badge {
  display: inline-block;
  font-family: var(--font-mono);
  font-size: 12px;
  font-style: italic;
  color: #64748b;
  background: #f1f5f9;
  padding: 2px 8px;
  border-radius: 6px;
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
  max-width: 340px;
}

.rt-expanded-row {
  background: #f8fafc;
}

.rt-expanded-cell {
  padding: 10px 14px 12px 24px !important;
  border-left: 3px solid var(--primary);
  border-bottom: 1px solid var(--border);
}

.nested-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}

.nested-path-tag {
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 600;
  color: var(--primary-dark);
  background: var(--primary-soft);
  padding: 2px 8px;
  border-radius: 6px;
}

.nested-kind-label {
  font-size: 11.5px;
  color: var(--text-muted);
}

.nested-close-btn {
  margin-left: auto;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text-secondary);
  font-size: 11.5px;
  padding: 2px 8px;
  border-radius: 5px;
  cursor: pointer;
}

.nested-close-btn:hover {
  border-color: var(--primary);
  color: var(--primary);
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

.icon-btn.danger:hover {
  background: var(--danger-soft);
  color: var(--danger);
}
</style>
