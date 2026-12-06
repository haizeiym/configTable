import { diffLines } from 'diff'
import type { DiffChange, PathSegment } from '../types/config'
import { deepClone, isPlainObject } from './parser'

export function formatPath(segments: PathSegment[]): string {
  if (segments.length === 0) return '(root)'
  return segments
    .map((seg, idx) => {
      if (typeof seg === 'number') return `[${seg}]`
      const needsBracket = /[^a-zA-Z0-9_$]/.test(seg)
      if (needsBracket) return `["${seg}"]`
      return idx === 0 ? seg : `.${seg}`
    })
    .join('')
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== typeof b || a === null || b === null) return false
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false
    return a.every((item, idx) => deepEqual(item, b[idx]))
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a)
    const keysB = Object.keys(b)
    if (keysA.length !== keysB.length) return false
    return keysA.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]))
  }
  return false
}

export function computeStructuralDiff(
  before: unknown,
  after: unknown,
  path: PathSegment[] = [],
): DiffChange[] {
  if (deepEqual(before, after)) return []

  if (isPlainObject(before) && isPlainObject(after)) {
    const changes: DiffChange[] = []
    const allKeys = Array.from(new Set([...Object.keys(before), ...Object.keys(after)]))
    for (const key of allKeys) {
      const hasBefore = Object.prototype.hasOwnProperty.call(before, key)
      const hasAfter = Object.prototype.hasOwnProperty.call(after, key)
      const nextPath = [...path, key]
      if (!hasBefore && hasAfter) {
        changes.push({
          path: nextPath,
          pathText: formatPath(nextPath),
          kind: 'added',
          before: undefined,
          after: after[key],
        })
      } else if (hasBefore && !hasAfter) {
        changes.push({
          path: nextPath,
          pathText: formatPath(nextPath),
          kind: 'removed',
          before: before[key],
          after: undefined,
        })
      } else {
        changes.push(...computeStructuralDiff(before[key], after[key], nextPath))
      }
    }
    return changes
  }

  if (Array.isArray(before) && Array.isArray(after)) {
    const changes: DiffChange[] = []
    const maxLen = Math.max(before.length, after.length)
    for (let i = 0; i < maxLen; i++) {
      const nextPath = [...path, i]
      if (i >= before.length) {
        changes.push({
          path: nextPath,
          pathText: formatPath(nextPath),
          kind: 'added',
          before: undefined,
          after: after[i],
        })
      } else if (i >= after.length) {
        changes.push({
          path: nextPath,
          pathText: formatPath(nextPath),
          kind: 'removed',
          before: before[i],
          after: undefined,
        })
      } else {
        changes.push(...computeStructuralDiff(before[i], after[i], nextPath))
      }
    }
    return changes
  }

  return [
    {
      path,
      pathText: formatPath(path),
      kind: 'modified',
      before,
      after,
    },
  ]
}

export function getValueAtPath(
  root: unknown,
  segments: PathSegment[],
): { exists: boolean; value: unknown } {
  let curr: unknown = root
  for (const seg of segments) {
    if (Array.isArray(curr) && typeof seg === 'number') {
      if (seg < 0 || seg >= curr.length) return { exists: false, value: undefined }
      curr = curr[seg]
    } else if (isPlainObject(curr) && typeof seg === 'string') {
      if (!Object.prototype.hasOwnProperty.call(curr, seg)) {
        return { exists: false, value: undefined }
      }
      curr = curr[seg]
    } else {
      return { exists: false, value: undefined }
    }
  }
  return { exists: true, value: curr }
}

export function getPathChangeStatus(
  originalRoot: unknown,
  currentValue: unknown,
  segments: PathSegment[],
): 'unchanged' | 'modified' | 'added' {
  const orig = getValueAtPath(originalRoot, segments)
  if (!orig.exists) return 'added'
  return deepEqual(orig.value, currentValue) ? 'unchanged' : 'modified'
}

export function revertPathChange(
  originalRoot: unknown,
  currentRoot: unknown,
  segments: PathSegment[],
): unknown {
  if (segments.length === 0) {
    return deepClone(originalRoot)
  }

  const cloned = deepClone(currentRoot)
  const orig = getValueAtPath(originalRoot, segments)
  const parentSegments = segments.slice(0, -1)
  const lastSeg = segments[segments.length - 1]
  const parentRes = getValueAtPath(cloned, parentSegments)

  if (!parentRes.exists) return cloned
  const parent = parentRes.value

  if (isPlainObject(parent) && typeof lastSeg === 'string') {
    if (orig.exists) {
      parent[lastSeg] = deepClone(orig.value)
    } else {
      delete parent[lastSeg]
    }
  } else if (Array.isArray(parent) && typeof lastSeg === 'number') {
    if (orig.exists) {
      parent[lastSeg] = deepClone(orig.value)
    } else if (lastSeg < parent.length) {
      parent.splice(lastSeg, 1)
    }
  }

  return cloned
}

export interface DiffHunk {
  id: number
  kind: 'added' | 'removed' | 'modified'
  beforeValue: string
  afterValue: string
}

export interface LineDiffSegment {
  type: 'unchanged' | 'hunk'
  hunkId: number | null
  text?: string
  beforeValue?: string
  afterValue?: string
}

export interface UnifiedDiffLine {
  type: 'unchanged' | 'added' | 'removed'
  oldLine: number | null
  newLine: number | null
  content: string
  hunkId: number | null
  isHunkStart?: boolean
}

export interface SplitDiffRow {
  leftLine: number | null
  leftContent: string
  leftType: 'unchanged' | 'removed' | 'empty'
  rightLine: number | null
  rightContent: string
  rightType: 'unchanged' | 'added' | 'empty'
  hunkId: number | null
  isHunkStart?: boolean
}

export interface LineDiffResult {
  unified: UnifiedDiffLine[]
  split: SplitDiffRow[]
  hunks: DiffHunk[]
  segments: LineDiffSegment[]
}

function splitChunkLines(value: string): string[] {
  const lines = value.split('\n')
  if (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop()
  }
  return lines
}

export function computeLineDiff(beforeText: string, afterText: string): LineDiffResult {
  const parts = diffLines(beforeText, afterText)
  const unified: UnifiedDiffLine[] = []
  const split: SplitDiffRow[] = []
  const hunks: DiffHunk[] = []
  const segments: LineDiffSegment[] = []

  let oldLine = 1
  let newLine = 1
  let nextHunkId = 0

  let i = 0
  while (i < parts.length) {
    const part = parts[i]
    const lines = splitChunkLines(part.value)

    if (!part.added && !part.removed) {
      segments.push({ type: 'unchanged', hunkId: null, text: part.value })
      for (const line of lines) {
        unified.push({ type: 'unchanged', oldLine, newLine, content: line, hunkId: null })
        split.push({
          leftLine: oldLine,
          leftContent: line,
          leftType: 'unchanged',
          rightLine: newLine,
          rightContent: line,
          rightType: 'unchanged',
          hunkId: null,
        })
        oldLine++
        newLine++
      }
      i++
      continue
    }

    // Pair consecutive removed + added blocks for clean side-by-side alignment
    if (part.removed && i + 1 < parts.length && parts[i + 1].added) {
      const hunkId = nextHunkId++
      const beforeValue = part.value
      const afterValue = parts[i + 1].value
      hunks.push({ id: hunkId, kind: 'modified', beforeValue, afterValue })
      segments.push({ type: 'hunk', hunkId, beforeValue, afterValue })

      const removedLines = lines
      const addedLines = splitChunkLines(afterValue)

      removedLines.forEach((line, idx) => {
        unified.push({
          type: 'removed',
          oldLine: oldLine++,
          newLine: null,
          content: line,
          hunkId,
          isHunkStart: idx === 0,
        })
      })
      addedLines.forEach((line, idx) => {
        unified.push({
          type: 'added',
          oldLine: null,
          newLine: newLine++,
          content: line,
          hunkId,
          isHunkStart: removedLines.length === 0 && idx === 0,
        })
      })

      // Compute split lines using starting line numbers
      let lNum = oldLine - removedLines.length
      let rNum = newLine - addedLines.length
      const max = Math.max(removedLines.length, addedLines.length)
      for (let k = 0; k < max; k++) {
        const hasL = k < removedLines.length
        const hasR = k < addedLines.length
        split.push({
          leftLine: hasL ? lNum++ : null,
          leftContent: hasL ? removedLines[k] : '',
          leftType: hasL ? 'removed' : 'empty',
          rightLine: hasR ? rNum++ : null,
          rightContent: hasR ? addedLines[k] : '',
          rightType: hasR ? 'added' : 'empty',
          hunkId,
          isHunkStart: k === 0,
        })
      }
      i += 2
      continue
    }

    if (part.removed) {
      const hunkId = nextHunkId++
      hunks.push({ id: hunkId, kind: 'removed', beforeValue: part.value, afterValue: '' })
      segments.push({ type: 'hunk', hunkId, beforeValue: part.value, afterValue: '' })
      lines.forEach((line, idx) => {
        unified.push({
          type: 'removed',
          oldLine,
          newLine: null,
          content: line,
          hunkId,
          isHunkStart: idx === 0,
        })
        split.push({
          leftLine: oldLine,
          leftContent: line,
          leftType: 'removed',
          rightLine: null,
          rightContent: '',
          rightType: 'empty',
          hunkId,
          isHunkStart: idx === 0,
        })
        oldLine++
      })
    } else if (part.added) {
      const hunkId = nextHunkId++
      hunks.push({ id: hunkId, kind: 'added', beforeValue: '', afterValue: part.value })
      segments.push({ type: 'hunk', hunkId, beforeValue: '', afterValue: part.value })
      lines.forEach((line, idx) => {
        unified.push({
          type: 'added',
          oldLine: null,
          newLine,
          content: line,
          hunkId,
          isHunkStart: idx === 0,
        })
        split.push({
          leftLine: null,
          leftContent: '',
          leftType: 'empty',
          rightLine: newLine,
          rightContent: line,
          rightType: 'added',
          hunkId,
          isHunkStart: idx === 0,
        })
        newLine++
      })
    }
    i++
  }

  return { unified, split, hunks, segments }
}

export function revertLineDiffHunk(segments: LineDiffSegment[], targetHunkId: number): string {
  return segments
    .map((seg) => {
      if (seg.type === 'unchanged') return seg.text ?? ''
      return seg.hunkId === targetHunkId ? (seg.beforeValue ?? '') : (seg.afterValue ?? '')
    })
    .join('')
}
