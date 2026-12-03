<script setup lang="ts">
import { computed } from 'vue'
import { AlertCircle, CheckCircle2, Sparkles, Info } from 'lucide-vue-next'
import type { ConfigFormat } from '../types/config'

const props = defineProps<{
  text: string
  format: ConfigFormat
  parseError: string | null
  fallbackReason: string | null
}>()

const emit = defineEmits<{
  (e: 'update:text', value: string): void
  (e: 'change-format', format: ConfigFormat): void
  (e: 'beautify'): void
}>()

const lineCount = computed(() => {
  const count = props.text.split('\n').length
  return Math.max(count, 16)
})
</script>

<template>
  <div class="code-view">
    <div v-if="fallbackReason" class="fallback-banner">
      <Info :size="16" />
      <span>{{ fallbackReason }}</span>
    </div>

    <div class="code-toolbar">
      <div class="format-switch">
        <button
          type="button"
          class="seg-btn"
          :class="{ active: format === 'yaml' }"
          @click="emit('change-format', 'yaml')"
        >
          YAML
        </button>
        <button
          type="button"
          class="seg-btn"
          :class="{ active: format === 'json' }"
          @click="emit('change-format', 'json')"
        >
          JSON
        </button>
      </div>

      <div class="status-pill" :class="parseError ? 'error' : 'ok'">
        <AlertCircle v-if="parseError" :size="14" />
        <CheckCircle2 v-else :size="14" />
        <span>{{ parseError ? '语法错误' : `${format.toUpperCase()} 语法有效` }}</span>
      </div>

      <button
        type="button"
        class="toolbar-btn"
        :disabled="!!parseError"
        @click="emit('beautify')"
      >
        <Sparkles :size="14" /> 格式化
      </button>
    </div>

    <div v-if="parseError" class="error-box">
      {{ parseError }}
    </div>

    <div class="editor-shell">
      <div class="line-numbers" aria-hidden="true">
        <div v-for="n in lineCount" :key="n">{{ n }}</div>
      </div>
      <textarea
        class="code-textarea"
        spellcheck="false"
        :value="text"
        @input="emit('update:text', ($event.target as HTMLTextAreaElement).value)"
      />
    </div>
  </div>
</template>

<style scoped>
.code-view {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.fallback-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 14px;
  border-radius: 8px;
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  color: #1d4ed8;
  font-size: 13px;
}

.code-toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}

.format-switch {
  display: inline-flex;
  padding: 3px;
  background: var(--surface-subtle);
  border: 1px solid var(--border);
  border-radius: 8px;
}

.seg-btn {
  padding: 4px 12px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}

.seg-btn.active {
  background: var(--surface);
  color: var(--primary);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 500;
}

.status-pill.ok {
  background: var(--success-soft);
  color: var(--success);
}

.status-pill.error {
  background: var(--danger-soft);
  color: var(--danger);
}

.toolbar-btn {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--surface);
  color: var(--text);
  font-size: 12.5px;
  cursor: pointer;
}

.toolbar-btn:hover:not(:disabled) {
  border-color: var(--primary);
  color: var(--primary);
}

.toolbar-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.error-box {
  padding: 10px 14px;
  border-radius: 8px;
  background: var(--danger-soft);
  border: 1px solid rgba(220, 38, 38, 0.25);
  color: var(--danger);
  font-family: var(--font-mono);
  font-size: 12px;
  white-space: pre-wrap;
}

.editor-shell {
  display: flex;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  overflow: hidden;
  min-height: 460px;
}

.line-numbers {
  padding: 14px 10px;
  background: var(--surface-subtle);
  border-right: 1px solid var(--border);
  color: var(--text-muted);
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.6;
  text-align: right;
  user-select: none;
  min-width: 44px;
}

.code-textarea {
  flex: 1;
  padding: 14px;
  border: none;
  outline: none;
  resize: vertical;
  min-height: 460px;
  font-family: var(--font-mono);
  font-size: 13px;
  line-height: 1.6;
  color: var(--text);
  background: transparent;
  tab-size: 2;
}
</style>
