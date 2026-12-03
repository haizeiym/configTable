export type ConfigFormat = 'json' | 'yaml'

export type ValueType = 'string' | 'number' | 'boolean' | 'null' | 'object' | 'array'

export type ViewMode = 'table' | 'code' | 'diff'

export type PathSegment = string | number

export type DiffKind = 'added' | 'removed' | 'modified'

export interface DiffChange {
  path: PathSegment[]
  pathText: string
  kind: DiffKind
  before: unknown
  after: unknown
}

export interface ExpandSignal {
  mode: 'expand' | 'collapse'
  version: number
}

export interface SampleConfig {
  id: string
  name: string
  description: string
  format: ConfigFormat
  content: string
}
