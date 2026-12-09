<script setup lang="ts">
import { computed, ref } from 'vue'
import { Globe, ClipboardPaste, X, Loader2, AlertCircle, Clock, Link2 } from 'lucide-vue-next'
import type { ConfigFormat } from '../types/config'
import { detectFormat } from '../utils/parser'
import { RECENT_RECORD_LIMIT } from '../utils/recentFiles'

const RECENT_URLS_KEY = 'configTable.recentUrls'

const props = defineProps<{
  open: boolean
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'import', payload: { content: string; name: string; formatHint?: ConfigFormat }): void
}>()

const activeTab = ref<'url' | 'paste'>('url')

// Online URL state
const urlInput = ref('')
const loading = ref(false)
const urlError = ref<string | null>(null)
const recentUrls = ref<string[]>(loadRecentUrls())

function splitRecentUrl(raw: string): { host: string; path: string } {
  try {
    const parsed = new URL(raw)
    const path = `${parsed.pathname}${parsed.search}${parsed.hash}`
    return {
      host: parsed.host,
      path: path === '/' ? '' : path,
    }
  } catch (error) {
    console.warn('解析最近地址失败', error)
    return { host: raw, path: '' }
  }
}

const recentUrlItems = computed(() =>
  recentUrls.value.map((url) => ({ url, ...splitRecentUrl(url) })),
)

const PRESET_URLS = [
  {
    label: 'JSONPlaceholder 用户列表 (JSON)',
    url: 'https://jsonplaceholder.typicode.com/users',
  },
  {
    label: 'Swagger Petstore OpenAPI (YAML)',
    url: 'https://petstore3.swagger.io/api/v3/openapi.yaml',
  },
]

// Paste state
const pasteName = ref('pasted-config.yaml')
const pasteContent = ref('')
const pasteError = ref<string | null>(null)

function loadRecentUrls(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_URLS_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string').slice(0, RECENT_RECORD_LIMIT) : []
  } catch {
    return []
  }
}

function saveRecentUrl(url: string) {
  const next = [url, ...recentUrls.value.filter((u) => u !== url)].slice(0, RECENT_RECORD_LIMIT)
  recentUrls.value = next
  try {
    localStorage.setItem(RECENT_URLS_KEY, JSON.stringify(next))
  } catch {
    // ignore storage errors
  }
}

function extractFilenameFromUrl(rawUrl: string, contentType: string | null, content: string): string {
  try {
    const u = new URL(rawUrl)
    const seg = u.pathname.split('/').filter(Boolean).pop()
    if (seg && /\.(json|ya?ml)$/i.test(seg)) {
      return decodeURIComponent(seg)
    }
    const base = seg ? decodeURIComponent(seg) : u.hostname
    const fmt = detectFormatFromHeaderOrContent(contentType, content)
    return `${base}.${fmt}`
  } catch {
    const fmt = detectFormat(undefined, content)
    return `remote-config.${fmt}`
  }
}

function detectFormatFromHeaderOrContent(
  contentType: string | null,
  content: string,
): ConfigFormat {
  const ct = (contentType || '').toLowerCase()
  if (ct.includes('json')) return 'json'
  if (ct.includes('yaml') || ct.includes('yml')) return 'yaml'
  return detectFormat(undefined, content)
}

async function fetchRemoteFile(targetUrl?: string) {
  const rawUrl = (targetUrl ?? urlInput.value).trim()
  if (!rawUrl) {
    urlError.value = '请输入有效的线上文件 URL（http:// 或 https://）'
    return
  }
  if (!/^https?:\/\//i.test(rawUrl)) {
    urlError.value = 'URL 必须以 http:// 或 https:// 开头'
    return
  }

  urlInput.value = rawUrl
  loading.value = true
  urlError.value = null

  try {
    const res = await fetch(rawUrl, {
      headers: {
        Accept: 'application/json, application/yaml, text/yaml, text/plain, */*',
      },
    })
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText || '请求失败'}`)
    }
    const text = await res.text()
    const contentType = res.headers.get('content-type')
    const fileName = extractFilenameFromUrl(rawUrl, contentType, text)
    const formatHint = detectFormat(fileName, text)

    saveRecentUrl(rawUrl)
    emit('import', { content: text, name: fileName, formatHint })
    emit('close')
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    const isCorsOrNetwork =
      msg.toLowerCase().includes('failed to fetch') ||
      msg.toLowerCase().includes('networkerror') ||
      msg.toLowerCase().includes('load failed')
    urlError.value = isCorsOrNetwork
      ? '无法拉取该链接：目标服务器可能未开启跨域 (CORS) 或网络不可达。可将文件内容复制后切换到「粘贴 / 新建」标签导入。'
      : `拉取失败：${msg}`
  } finally {
    loading.value = false
  }
}

function submitPaste() {
  if (!pasteContent.value.trim()) {
    pasteError.value = '请先粘贴或输入 JSON / YAML 内容'
    return
  }
  pasteError.value = null
  const fmt = detectFormat(pasteName.value, pasteContent.value)
  const finalName = pasteName.value.trim() || `config.${fmt}`
  emit('import', {
    content: pasteContent.value,
    name: finalName,
    formatHint: detectFormat(finalName, pasteContent.value),
  })
  emit('close')
}
</script>

<template>
  <Teleport to="body">
    <div v-if="props.open" class="modal-backdrop" @click.self="emit('close')">
      <div class="modal-card" role="dialog" aria-modal="true" aria-label="在线导入或粘贴配置">
        <div class="modal-header">
          <div class="modal-tabs">
            <button
              type="button"
              class="m-tab"
              :class="{ active: activeTab === 'url' }"
              @click="activeTab = 'url'"
            >
              <Globe :size="15" /> 线上 URL 导入
            </button>
            <button
              type="button"
              class="m-tab"
              :class="{ active: activeTab === 'paste' }"
              @click="activeTab = 'paste'"
            >
              <ClipboardPaste :size="15" /> 粘贴 / 新建
            </button>
          </div>
          <button type="button" class="close-btn" title="关闭" @click="emit('close')">
            <X :size="16" />
          </button>
        </div>

        <!-- TAB 1: ONLINE URL -->
        <div v-if="activeTab === 'url'" class="modal-body">
          <label class="field-label" for="remote-url-input">远程 JSON / YAML 文件地址</label>
          <div class="url-row">
            <input
              id="remote-url-input"
              v-model="urlInput"
              type="url"
              class="text-input"
              placeholder="https://example.com/config.yaml 或 .json"
              :disabled="loading"
              @keydown.enter="fetchRemoteFile()"
            />
            <button
              type="button"
              class="submit-btn"
              :disabled="loading"
              @click="fetchRemoteFile()"
            >
              <Loader2 v-if="loading" :size="15" class="spin" />
              <span>{{ loading ? '拉取中...' : '加载' }}</span>
            </button>
          </div>

          <div v-if="urlError" class="modal-error">
            <AlertCircle :size="15" />
            <span>{{ urlError }}</span>
          </div>

          <div class="section-block">
            <div class="section-title"><Link2 :size="13" /> 公开在线示例</div>
            <div class="preset-list">
              <button
                v-for="p in PRESET_URLS"
                :key="p.url"
                type="button"
                class="preset-chip"
                :disabled="loading"
                @click="fetchRemoteFile(p.url)"
              >
                <span class="preset-label">{{ p.label }}</span>
                <span class="preset-url">{{ p.url }}</span>
              </button>
            </div>
          </div>

          <div v-if="recentUrlItems.length > 0" class="section-block recent-section">
            <div class="section-title">
              <Clock :size="13" /> 最近打开的地址
              <span class="section-count">{{ recentUrlItems.length }}</span>
            </div>
            <div class="recent-list">
              <button
                v-for="item in recentUrlItems"
                :key="item.url"
                type="button"
                class="recent-item"
                :title="item.url"
                :disabled="loading"
                @click="fetchRemoteFile(item.url)"
              >
                <span class="recent-host">{{ item.host }}</span>
                <span v-if="item.path" class="recent-path">{{ item.path }}</span>
              </button>
            </div>
          </div>
        </div>

        <!-- TAB 2: PASTE / NEW -->
        <div v-else class="modal-body">
          <div class="paste-meta">
            <label class="field-label" for="paste-name-input">配置名称</label>
            <input
              id="paste-name-input"
              v-model="pasteName"
              type="text"
              class="text-input"
              placeholder="例如 config.yaml 或 data.json"
            />
          </div>

          <label class="field-label" for="paste-textarea">JSON / YAML 内容</label>
          <textarea
            id="paste-textarea"
            v-model="pasteContent"
            class="paste-textarea"
            spellcheck="false"
            placeholder="直接粘贴 JSON 或 YAML 文本..."
          />

          <div v-if="pasteError" class="modal-error">
            <AlertCircle :size="15" />
            <span>{{ pasteError }}</span>
          </div>

          <div class="modal-footer">
            <button type="button" class="cancel-btn" @click="emit('close')">取消</button>
            <button type="button" class="submit-btn" @click="submitPaste">导入内容</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  background: rgba(15, 23, 42, 0.45);
  backdrop-filter: blur(2px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
}

.modal-card {
  width: 100%;
  max-width: 560px;
  max-height: calc(100vh - 40px);
  display: flex;
  flex-direction: column;
  background: var(--surface);
  border-radius: 14px;
  border: 1px solid var(--border);
  box-shadow: 0 24px 48px rgba(15, 23, 42, 0.2);
  overflow: hidden;
}

.modal-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 16px;
  background: var(--surface-subtle);
  border-bottom: 1px solid var(--border);
}

.modal-tabs {
  display: inline-flex;
  gap: 4px;
}

.m-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.m-tab.active {
  background: var(--surface);
  color: var(--primary);
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}

.close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.close-btn:hover {
  background: var(--border-light);
  color: var(--text);
}

.modal-body {
  padding: 18px 20px 20px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow-y: auto;
}

.field-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-secondary);
}

.url-row {
  display: flex;
  gap: 8px;
}

.text-input {
  flex: 1;
  padding: 8px 11px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  font-family: var(--font-mono);
  font-size: 12.5px;
  color: var(--text);
  background: var(--surface);
}

.text-input:focus {
  outline: none;
  border-color: var(--primary);
  box-shadow: 0 0 0 2px var(--primary-soft);
}

.submit-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px 16px;
  border: none;
  border-radius: 8px;
  background: var(--primary);
  color: #fff;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.submit-btn:hover:not(:disabled) {
  background: var(--primary-dark);
}

.submit-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.cancel-btn {
  padding: 8px 14px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface);
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
}

.modal-error {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--danger-soft);
  color: var(--danger);
  font-size: 12.5px;
  line-height: 1.5;
}

.section-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 4px;
}

.section-title {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--text-muted);
}

.section-count {
  margin-left: 2px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--surface-subtle);
  color: var(--text-muted);
  font-size: 11px;
  line-height: 16px;
}

.recent-section {
  margin-top: 6px;
  padding-top: 14px;
  border-top: 1px solid var(--border-light);
}

.preset-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.preset-chip {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 8px 11px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-subtle);
  text-align: left;
  cursor: pointer;
  transition: all 0.15s;
}

.preset-chip:hover:not(:disabled) {
  border-color: var(--primary);
  background: var(--primary-soft);
}

.preset-label {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text);
}

.preset-url {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--text-muted);
  word-break: break-all;
}

.recent-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 280px;
  overflow-y: auto;
  padding-right: 2px;
}

.recent-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-subtle);
  text-align: left;
  cursor: pointer;
}

.recent-item:hover:not(:disabled) {
  border-color: var(--primary);
  background: var(--primary-soft);
}

.recent-host {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text);
}

.recent-path {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-mono);
  font-size: 11.5px;
  line-height: 1.4;
  color: var(--text-muted);
}

.recent-item:hover:not(:disabled) .recent-host {
  color: var(--primary);
}

.paste-meta {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.paste-textarea {
  min-height: 200px;
  padding: 10px 12px;
  border: 1px solid var(--border-strong);
  border-radius: 8px;
  font-family: var(--font-mono);
  font-size: 12.5px;
  line-height: 1.55;
  color: var(--text);
  resize: vertical;
}

.paste-textarea:focus {
  outline: none;
  border-color: var(--primary);
  box-shadow: 0 0 0 2px var(--primary-soft);
}

.modal-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}

.spin {
  animation: spin 0.8s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
