import type { SampleConfig } from '../types/config'

export const SAMPLE_CONFIGS: SampleConfig[] = [
  {
    id: 'service-yaml',
    name: 'service-config.yaml',
    description: '多级嵌套 YAML 服务配置（对象 + 对象数组 + 嵌套子对象）',
    format: 'yaml',
    content: `appName: ConfigTable Gateway
version: 2.4.0
debug: false
proxyUrl: null
server:
  host: 0.0.0.0
  port: 8080
  tls:
    enabled: true
    certPath: /etc/ssl/certs/gateway.pem
    minVersion: TLS1.3
database:
  driver: postgres
  primary:
    host: db-primary.internal
    port: 5432
    pool:
      min: 4
      max: 32
      idleTimeoutMs: 30000
  replicas:
    - name: replica-us-east
      host: db-east.internal
      weight: 60
      readonly: true
    - name: replica-eu-west
      host: db-west.internal
      weight: 40
      readonly: true
services:
  - name: auth-service
    port: 9001
    enabled: true
    env:
      JWT_TTL: 3600
      OAUTH_PROVIDER: google
  - name: billing-service
    port: 9002
    enabled: true
    env:
      CURRENCY: USD
      RETRY_LIMIT: 3
tags:
  - production
  - api-gateway
  - high-availability
`,
  },
  {
    id: 'users-json',
    name: 'team-members.json',
    description: 'JSON 对象数组（自动渲染为二维表格，嵌套对象可折叠展开）',
    format: 'json',
    content: JSON.stringify(
      [
        {
          id: 101,
          name: '林知夏',
          role: 'Tech Lead',
          active: true,
          profile: {
            email: 'zhixia@example.com',
            location: 'Shanghai',
            preferences: {
              theme: 'light',
              notifications: true,
            },
          },
          skills: ['Vue', 'TypeScript', 'Architecture'],
        },
        {
          id: 102,
          name: '陈明远',
          role: 'Backend Engineer',
          active: true,
          profile: {
            email: 'mingyuan@example.com',
            location: 'Beijing',
            preferences: {
              theme: 'dark',
              notifications: false,
            },
          },
          skills: ['Go', 'PostgreSQL', 'Kubernetes'],
        },
        {
          id: 103,
          name: '苏婉清',
          role: 'Product Designer',
          active: false,
          remark: null,
          profile: {
            email: 'wanqing@example.com',
            location: 'Shenzhen',
            preferences: {
              theme: 'system',
              notifications: true,
            },
          },
          skills: ['Figma', 'Design System'],
        },
      ],
      null,
      2,
    ),
  },
  {
    id: 'scalar-fallback',
    name: 'plain-value.yaml',
    description: '非表格结构示例（自动降级为 JSON / YAML 源码视图展示）',
    format: 'yaml',
    content: `"这是一个纯标量字符串，不具备对象或数组表格结构，系统会自动按源码格式展示并支持直接编辑。"`,
  },
]
