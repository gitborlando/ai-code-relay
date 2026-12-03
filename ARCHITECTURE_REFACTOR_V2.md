# ai-council-relay V2 架构重构总纲与分步施工文档

> **文档性质**：权威架构设计与逐阶段施工指令书。施工 AI 必须严格遵循本文档的目录结构、类型契约、模块职责边界、依赖方向、工程约束与验收标准，**禁止自行降级方案、跳过分层、偷懒使用 `as any` 或绕过契约手写重复类型**。

---

## 0. 全局工程铁律（所有 Phase 强制遵守）

### 0.1 改造策略：留壳换芯（严禁直接往旧 `src` 里打补丁）

1. 在新分支 `refactor/v2` 上开展施工，保留根 `package.json`、`pnpm-workspace.yaml`、`dev.ts`、`apps/web/vite.config.ts`、`apps/web/index.html`、`apps/web/edge-functions`、`apps/web/cloud-functions` 壳子与 EdgeOne 部署约定。
2. 保留旧代码作为编码细节参考（UTF-8 BOM / UTF-16 编解码、换行符保真、逐级 `lstat` 符号链接防护、Windows 盘符大小写、`git diff --no-index`、角色默认提示词）：
   - 在 Phase 2 开始前，将旧 `apps/local-agent/src` 暂移至 `apps/local-agent/src_legacy`，Phase 2 验收通过后删除。
   - 在 Phase 3 开始前，将旧 `apps/web/src` 暂移至 `apps/web/src_legacy`（暂不纳入 `tsconfig.json` 编译范围），Phase 6 全部切换完成后删除。

### 0.2 绝对禁令（验收一票否决项）

- **禁止类型塌陷**：严禁出现 `any`、`as any`、`@ts-ignore`、`@ts-expect-error`、`as unknown as X`（除非位于边界反序列化函数内且紧跟 Zod `safeParse`）。
- **禁止多头定义类型**：所有跨包、跨接口、领域持久化、LLM Tool 入参/出参、错误码的类型**必须**来自 `@council/contracts`，严禁在 `apps/web` 或 `apps/local-agent` 重新定义同名/近似类型。
- **禁止裸文案判断错误**：严禁 `error.message.includes('404')` 等字符串匹配逻辑；所有业务/网络/系统错误必须使用 `@council/contracts` 的 `AppError` 与 `ErrorCode` 枚举。
- **禁止绕过响应式**：所有读取 MobX / `mobx-keystone` 状态的 React 组件必须用 `observer()` 包裹；严禁根部 `refresh(v => v + 1)` 强制整树重渲染。
- **禁止在渲染层写业务逻辑**：组件中禁止直接调用 `fetch`、拼接 Prompt、解析 VS Code 引用、操作 `localStorage` / `IndexedDB` 或维护全局业务 `useState`。
- **禁止同步大对象写 `localStorage`**：工作台领域数据必须经由 `IndexedDB` 异步增量持久化。
- **禁止未测试即宣告完成**：每个 Phase 必须自带 Vitest 单元测试/集成测试并通过 `pnpm typecheck`、`pnpm test`、`pnpm exec prettier --check .`。

### 0.3 统一技术栈与依赖约定

在根目录和子包补齐以下标准依赖（严格对齐，避免重复造轮子）：

- **根仓库 devDependencies**：`vitest`（统一测试框架）、`@vitest/coverage-v8`（可选）。
- **`packages/contracts`**：
  - `dependencies`: `zod` (`^3.24.0`)、`zod-to-json-schema`（用于从 Zod 单源生成 LLM Function Calling JSON Schema）。
  - `package.json` 必须配置规范的 `exports` 字段（同时支持源码 TS 直引，便于 Vite 与 `tsx` 无构建步骤联动），并让 `apps/web` 与 `apps/local-agent` 通过 `"@council/contracts": "workspace:*"` 显式依赖。
- **`apps/local-agent`**：
  - 保留：`hono`、`@hono/node-server`、`ignore`、`zod`。
  - 新增：`@council/contracts: workspace:*`、`@hono/zod-validator`。
  - 移除闲置依赖：`tinyglobby`、`@gitborlando/utils`（若不再使用）。
- **`apps/web`**：
  - 保留：`react`、`react-dom`、`mobx`、`mobx-keystone`、`mobx-react-lite`、`@ark-ui/react`、`@emotion/react`、`lucide-react`、`zod`、`@edgeone/pages-blob`。
  - 新增：`@council/contracts: workspace:*`、`hono`（仅用于 `hono/client` 的 `hc` RPC 客户端）、`@council/local-agent: workspace:*`（仅作为 `devDependencies` 做 `import type { LocalAgentApp }`，绝不打包运行时代码）、`idb`（轻量标准 IndexedDB Promise 封装）。
  - 注意：`apps/web/tsconfig.json` 中 `noUncheckedIndexedAccess: true` 必须打开，与 `local-agent` 保持同等严格度。
  - 注意：`packages/contracts` 与 `apps/web` 的 `tsconfig.json` 需确保兼容 `mobx-keystone` 的 TC39 Stage 3 装饰器配置（`experimentalDecorators: false`, `useDefineForClassFields: true`），与 `vite.config.ts` 中 `@babel/plugin-proposal-decorators` (`version: '2023-11'`) 严格对齐。

---

## 1. 目标全景架构图

```text
ai-council-relay/
├── packages/
│   └── contracts/                    # [Phase 1] 单一真相源（Zero Runtime Side Effects）
│       └── src/
│           ├── index.ts              # 统一出口
│           ├── errors.ts             # ErrorCode 枚举 + AppError + ErrorEnvelopeSchema
│           ├── domain.ts             # 领域实体 Zod Schemas + SCHEMA_VERSION + Migration
│           ├── model-caps.ts         # 思考参数策略 Schema + reasoningParams 纯函数
│           ├── tools.ts              # LLM Tool Zod Schemas + toOpenAiTools() 单源生成器
│           ├── local-agent.ts        # Local-Agent 所有 HTTP 请求/响应 Zod Schemas
│           └── sync.ts               # 多端增量同步 Manifest/Record/Blob/Merge Schemas
│
├── apps/
│   ├── local-agent/                  # [Phase 2] 本地代码引擎（Hono + Zod + RPC AppType）
│   │   └── src/
│   │       ├── index.ts              # 进程入口（启动监听 127.0.0.1:3721 + 打印配对信息）
│   │       ├── app.ts                # Hono 组装（Middleware + 链式路由 + export type LocalAgentApp）
│   │       ├── security/
│   │       │   ├── path-guard.ts     # 根目录校验 + 逐级 lstat 防 symlink + 敏感路径拦截
│   │       │   └── auth.ts           # Origin 白名单 + 本地 Capability Token 鉴权
│   │       ├── workspace/
│   │       │   └── root-store.ts     # 本机根目录持久化（~/.council-relay/roots.json，原子写）
│   │       ├── fs/
│   │       │   ├── codec.ts          # UTF-8 / UTF-8-BOM / UTF-16LE / UTF-16BE + 换行符保真
│   │       │   ├── write-queue.ts    # 按 workspaceId 串行写队列
│   │       │   └── file-service.ts   # listDir / readFile(分段+SHA256) / editFile(乐观锁+原子rename) / writeFile(原子rename)
│   │       ├── search/
│   │       │   └── search-service.ts # 策略模式：rg -> git grep -> Node fallback（支持 .gitignore 与正则）
│   │       └── git/
│   │           └── git-service.ts    # 结构化 diff（文件列表+stat+按预算截断）+ 轻量 checkpoint/restore
│   │
│   └── web/
│       ├── edge-functions/api/       # [Phase 5] EdgeOne 边缘函数（统一鉴权 + 错误信封）
│       │   ├── _middleware.ts        # 公共鉴权（AUTH_TOKEN）、CORS、统一错误包装
│       │   ├── ai/_proxy.ts
│       │   ├── ai/chat.ts
│       │   ├── ai/models.ts
│       │   └── sync/
│       │       ├── _kv.ts
│       │       ├── manifest.ts
│       │       └── record.ts
│       ├── cloud-functions/api/sync/ # [Phase 5] EdgeOne Blob 云函数（复核鉴权 + 内容寻址校验）
│       │   └── blob.ts
│       └── src/
│           ├── domain/               # [Phase 3] MobX-Keystone 充血模型树 + Computed 状态机
│           │   ├── workbench.model.ts
│           │   ├── workspace.model.ts
│           │   ├── task.model.ts     # 产物 DAG + 流程状态机（canCrossReview / canMerge / latestByKind）
│           │   ├── column.model.ts
│           │   ├── message.model.ts
│           │   ├── note.model.ts
│           │   ├── artifact.model.ts
│           │   ├── settings.model.ts
│           │   ├── role-prompts.ts   # 角色默认提示词
│           │   └── index.ts
│           │
│           ├── infra/                # [Phase 3 & 5] 基础设施适配器（严格面向接口）
│           │   ├── persistence/
│           │   │   ├── idb-store.ts          # IndexedDB 仓库（按聚合根分表存 settings / workspaces / tasks）
│           │   │   └── persistence-driver.ts # 监听 onPatch 做聚合级 dirty-tracking + 防抖异步落盘 + Migration
│           │   ├── local-agent/
│           │   │   ├── client.ts             # Hono RPC hc<LocalAgentApp>() 强类型客户端 + Token 管理
│           │   │   └── health-monitor.ts     # 可观察的代理健康状态机（MobX observable）
│           │   ├── sync/
│           │   │   ├── sync-client.ts        # 带鉴权头 + 有限并发的 KV/Blob 客户端
│           │   │   ├── blob-cache.ts         # Browser Cache API / IDB 内容寻址永久缓存 + DataURL 转换
│           │   │   └── sync-engine.ts        # Per-Entity 三方合并（含墓碑删除 + 冲突模型 + 后台队列）
│           │   └── vscode-ref/
│           │       └── ref-resolver.ts       # 统一解析 File: / path:line:col 引用并经 local-agent 展开
│           │
│           ├── engine/               # [Phase 4] 独立于 React 的 Agent Runtime
│           │   ├── types.ts          # StreamEvent / RunEvent / RunSession 强类型定义
│           │   ├── llm-adapter.ts    # SSE 解析 + 兼容流转 AsyncIterable<StreamEvent>（含 reasoning_delta）
│           │   ├── tool-registry.ts  # 声明式工具注册表 + 洋葱 Middleware（权限/预算/缓存/埋点）
│           │   ├── context-assembler.ts # 角色 Prompt + 历史 + 附件 + 根目录上下文统一拼装
│           │   ├── agent-loop.ts     # 事件驱动 ReAct 循环 + AbortController 级联中止
│           │   ├── run-store.ts      # MobX 运行态 Store（多任务并行、单栏流、Tool Trace、一键中止）
│           │   └── workflow-orchestrator.ts # 阶段编排（propose/crossReview/merge/execute/review/rework/chat/note）
│           │
│           ├── app/                  # [Phase 6] Composition Root（依赖注入根）
│           │   ├── container.ts      # 组装所有 Domain/Engine/Infra 实例与 Commands
│           │   ├── context.tsx       # React Context + useAppContainer() / useCommands()
│           │   └── main.tsx          # 启动引导（IDB Hydration -> Render）
│           │
│           ├── ui/                   # [Phase 6] 基于 Ark UI + Emotion 的设计系统原语
│           │   ├── theme.ts          # Design Tokens（明/暗色语义色板、间距、字号、圆角、层级）
│           │   ├── global-styles.tsx # 仅 Reset 与排版基础，严禁业务类名
│           │   ├── button.tsx
│           │   ├── input.tsx
│           │   ├── dialog.tsx        # Ark UI Dialog 封装
│           │   ├── confirm-dialog.tsx # 替代 window.confirm 的异步确认弹窗
│           │   ├── combobox.tsx      # Ark UI Combobox 封装（替代 <datalist> 模型选择）
│           │   ├── select.tsx        # Ark UI Select 封装
│           │   ├── toast.tsx         # Ark UI Toast 封装（全局非阻塞通知与报错）
│           │   └── badge.tsx
│           │
│           └── features/             # [Phase 6] Feature-Sliced 薄展示层（全部 observer）
│               ├── sidebar/          # 工作区列表 + 新建工作区 + 同步状态指示
│               ├── workspace/        # 工作区头 + 本机根目录管理 + 同步操作/冲突解决弹窗
│               ├── task/             # 任务列表 + 新建任务表单（含粘贴图片/引用展开）+ 阶段操作栏
│               ├── council-board/    # 五栏协作面板 + 流式输出 + Tool Trace 折叠时间线 + 中止按钮 + 旁注卡片
│               └── settings/         # 模型列表配置 + 思考参数表 + 角色 Prompt + 本地代理 Token/云端 Token 设置
```

### 依赖方向约束（严禁循环依赖）

```text
features  -->  ui, app(container), domain, engine(RunStore), contracts
app       -->  domain, engine, infra, contracts
engine    -->  domain, infra(interfaces), contracts
infra     -->  domain(snapshot/patch), contracts
domain    -->  contracts
local-agent -> contracts
edge/cloud  -> contracts (仅纯类型与 Zod 校验)
```

---

## 2. 分阶段施工计划总览

严格按以下 **6 个 Phase** 串行推进。**每完成一个 Phase，必须停下来执行验收命令并经主架构师审核通过后，才能开启下一个 Phase。**

| Phase       | 核心交付                                                                                   | 建议施工模型           | 建议思考程度            | 依赖前置      |
| :---------- | :----------------------------------------------------------------------------------------- | :--------------------- | :---------------------- | :------------ |
| **Phase 1** | 契约层 `packages/contracts` + 根测试基建                                                   | GPT-6.2 / 旗舰编程模型 | **High（高）**          | 无            |
| **Phase 2** | 本地代码引擎 `apps/local-agent` 完整重写（Hono RPC + `edit_file` + `rg` + Token Auth）     | GPT-6.2 / 旗舰编程模型 | **High（高）**          | Phase 1       |
| **Phase 3** | 前端领域层（Keystone 充血模型树 + DAG 状态机）+ IndexedDB 增量持久化                       | GPT-6.2 / 旗舰编程模型 | **High（高）**          | Phase 1       |
| **Phase 4** | Agent Runtime 执行引擎（LLM Adapter + Tool Registry + Agent Loop + `RunStore` + Workflow） | GPT-6.2 / 旗舰编程模型 | **High（高）**          | Phase 1, 2, 3 |
| **Phase 5** | 边缘/云函数鉴权 + Local-First 三方合并同步引擎 + Blob 缓存 + RPC 客户端                    | GPT-6.2 / 旗舰编程模型 | **Medium-High（中高）** | Phase 1, 2, 3 |
| **Phase 6** | Composition Root + Ark UI/Emotion 设计系统 + Feature-Sliced UI 重写 + 清理 `_legacy`       | GPT-6.2 / 旗舰编程模型 | **Medium（中）**        | Phase 1~5     |

---

## 3. 各 Phase 详细技术规格与验收标准

---

### Phase 1：契约层 `packages/contracts` 与测试基建

> **目标**：把 `packages/contracts` 建成全仓库唯一类型与协议真相源，统一所有术语命名，搭建 Vitest 测试基建。
> **思考程度要求**：**High**

#### 1.1 术语彻底对齐（消除历史漂移）

全项目从此统一使用以下命名，严禁混用旧名：

- 角色 `Role`: `'proposer' | 'merger' | 'executor' | 'reviewer'`
- 主协作栏 `Column`: `'proposalA' | 'proposalB' | 'merge' | 'execution' | 'review'`（废弃旧 `MainSlot` 中的 `'execute'`）
- 产物类型 `ArtifactKind`: `'proposalA' | 'proposalB' | 'reviewA' | 'reviewB' | 'executionPlan' | 'changeSet' | 'reviewReport'`
- 思考参数字段：`effortParameter: 'reasoning_effort' | 'thinking_budget' | 'none'`（废弃旧 `effortParam`）
- 思考档位 `EffortLevel`: `'low' | 'medium' | 'high'`

#### 1.2 必建文件与精确职责

1. **`packages/contracts/src/errors.ts`**：

   - 定义 `ErrorCodeSchema`（`z.enum([...])`），至少覆盖：
     - 通用：`VALIDATION_ERROR`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `RATE_LIMITED`, `INTERNAL_ERROR`, `ABORTED`
     - 本地代理：`AGENT_OFFLINE`, `ROOT_NOT_FOUND`, `PATH_OUTSIDE_ROOT`, `SYMLINK_FORBIDDEN`, `SENSITIVE_PATH_FORBIDDEN`, `FILE_TOO_LARGE`, `BINARY_FILE_UNSUPPORTED`, `FILE_CONFLICT`（乐观锁 hash 不匹配）, `EDIT_ANCHOR_NOT_FOUND`, `EDIT_ANCHOR_AMBIGUOUS`, `OMISSION_DETECTED`, `GIT_REPO_REQUIRED`
     - AI/工作流：`MODEL_NOT_SELECTED`, `UPSTREAM_LLM_ERROR`, `STREAM_INCOMPLETE`, `TOOL_PERMISSION_DENIED`, `TOOL_BUDGET_EXCEEDED`, `STAGE_PRECONDITION_FAILED`, `TASK_ALREADY_RUNNING`
     - 同步：`SYNC_HASH_MISMATCH`, `SYNC_CONFLICT`, `BLOB_NOT_FOUND`, `BLOB_INTEGRITY_FAILED`
   - 定义 `ErrorEnvelopeSchema = z.object({ error: z.object({ code: ErrorCodeSchema, message: z.string(), details: z.record(z.unknown()).optional() }) })`。
   - 定义 `AppError extends Error`，包含 `readonly code: ErrorCode`、`readonly status: number`、`readonly details?: Record<string, unknown>`，以及 `toEnvelope()`、`static fromEnvelope()`、`static isAppError()` 工具方法。

2. **`packages/contracts/src/domain.ts`**：

   - 导出 `CURRENT_SCHEMA_VERSION = 2`。
   - 用 Zod 完整定义：`SelectionSchema`, `ImageAttachmentSchema`, `ToolTraceEntrySchema`（记录工具名、脱敏参数摘要、耗时、成功/错误码）, `MessageSchema`, `ColumnConversationSchema`, `NoteSchema`, `ArtifactSchema`（**必须包含** `id`, `kind`, `version`, `content`, `createdAt`, `parentIds: string[]`, `roundId?: string`, `runId?: string`, `files?: string[]`, `checkpointRef?: string`）, `TaskSchema`, `WorkspaceSchema`, `ModelCapabilitySchema`, `SettingsSchema`, `WorkbenchSnapshotSchema`（顶层带 `schemaVersion: z.number().int().positive()`）。
   - 导出 `migrateWorkbenchSnapshot(raw: unknown): WorkbenchSnapshot`：
     - 支持将 V1 旧快照（无 `schemaVersion`、旧 `Artifact` 无 `parentIds`、用 `proposalA.id:proposalB.id:uuid` 拼接 `runId`）安全迁移到 V2 标准快照，并通过 `WorkbenchSnapshotSchema.parse` 校验。

3. **`packages/contracts/src/model-caps.ts`**：

   - 导出 `defaultBudgets: Record<EffortLevel, number>`（`low: 1024, medium: 4096, high: 8192`）。
   - 导出 `resolveReasoningParams({ effort, capability })`：纯函数，校验失败抛 `AppError('VALIDATION_ERROR', ...)`。

4. **`packages/contracts/src/tools.ts`**：

   - 定义全部 LLM 工具的 Zod 入参 Schema：
     - `ListDirToolInputSchema`: `{ rootId, relativePath? }`
     - `ReadFileToolInputSchema`: `{ rootId, relativePath, startLine?, endLine? }`
     - `SearchTextToolInputSchema`: `{ rootId, query, relativePath?, isRegex?, caseSensitive?, maxResults? }`
     - `EditFileToolInputSchema`: `{ rootId, relativePath, expectedHash, edits: Array<{ oldText: string; newText: string }> }`（要求 `edits` 非空，精确唯一匹配替换）
     - `WriteFileToolInputSchema`: `{ rootId, relativePath, content, expectedHash? }`（新建时省略 `expectedHash`；覆盖已有文件时强校验 `expectedHash`）
   - 导出工具元信息表 `TOOL_CATALOG`（每个工具包含 `name`, `permission: 'read' | 'write'`, `description`, `inputSchema`）。
   - 导出 `toOpenAiToolDefinitions(options: { writable: boolean })`：使用 `zod-to-json-schema` 自动将 Zod Schema 转为标准 Function Calling `ToolDefinition[]`（剥离 `$schema` 元字段，确保 `additionalProperties: false`），实现 **Zod -> LLM JSON Schema 单源生成**。

5. **`packages/contracts/src/local-agent.ts`**：

   - 定义 `LocalRootSchema` 及全部 HTTP 路由的 Request / Response Zod Schema：
     - `GET /health` -> `{ ok: true, version: string, capabilities: { rg: boolean, git: boolean } }`
     - `GET /roots` / `PUT /roots`（支持按 `workspaceId` 读写及全局列举）
     - `POST /fs/list_dir` -> `{ path, entries: Array<{ name, type, size? }> }`
     - `POST /fs/read_file` -> `{ path, content, contentHash, encoding, newline, totalLines, startLine, endLine, truncated }`
     - `POST /fs/edit_file` -> `{ path, contentHash, appliedEdits, ok: true }`
     - `POST /fs/write_file` -> `{ path, contentHash, created: boolean, ok: true }`
     - `POST /fs/search_text` -> `{ results: Array<{ path, line, text, matchStart?, matchEnd? }>, truncated: boolean, engine: 'rg' | 'git-grep' | 'node' }`
     - `POST /git/diff` -> `{ summary: { filesChanged, insertions, deletions }, files: Array<{ path, status: 'added' | 'modified' | 'deleted' | 'renamed', patch: string, truncated: boolean }>, truncated: boolean }`
     - `POST /git/checkpoint` -> `{ ref: string, createdAt: number }`（安全捕获工作区当前状态用于执行前快照，不得污染用户 `HEAD` 分支历史）
     - `POST /git/restore` -> `{ ok: true, restoredFiles: string[] }`

6. **`packages/contracts/src/sync.ts`**：

   - `SyncEntityMetaSchema`: `{ hash: string, rev: number, updatedAt: number, deleted?: boolean }`
   - `SyncManifestSchema`: `z.object({ schemaVersion: z.number(), entities: z.record(z.string(), SyncEntityMetaSchema) })`
   - `SyncConflictSchema`: `{ key, localRev, remoteRev, baseRev, localRaw, remoteRaw }`

7. **根测试基建**：
   - 在根目录 `package.json` 添加 `vitest` 与 `"test": "vitest run"`、`vitest.config.ts`（支持 workspace projects 或多目录测试匹配）。

#### 1.3 Phase 1 验收标准

- `packages/contracts` 可被 `apps/web` 和 `apps/local-agent` 正常 `import { ... } from '@council/contracts'`。
- 为 `errors.ts`、`domain.ts`（含 V1 -> V2 Migration）、`model-caps.ts`、`tools.ts`（验证生成的 JSON Schema 结构无 `$schema`、必填项正确）编写完整 Vitest 单元测试。
- `pnpm typecheck` 与 `pnpm test` 全绿。

---

### Phase 2：本地代码引擎 `apps/local-agent` 完整重写

> **目标**：把旧 390 行单文件脚本重构成高内聚、生产级、端到端 Hono RPC 强类型的本地代码引擎。
> **思考程度要求**：**High**

#### 2.1 前置动作

- 将 `apps/local-agent/src` 移至 `apps/local-agent/src_legacy`（供参考编码/安全细节），新建干净的 `apps/local-agent/src`。

#### 2.2 模块设计与关键实现要求

1. **`security/auth.ts`（Origin 白名单 + Capability Token 双重防线）**：

   - 启动时从环境变量 `LOCAL_AGENT_TOKEN` 读取令牌；若未设置，则在 `~/.council-relay/agent-token` 自动生成并持久化一个 32 字节 hex 随机令牌（文件权限 `0o600`），启动日志打印令牌或提示路径（开发模式 `NODE_ENV=development` 允许通过配置或显式开关简化配对，但**生产与默认启动必须校验 `X-Council-Token` 请求头**）。
   - CORS 规则：允许显式配置的 `LOCAL_AGENT_ORIGINS` 及 `http://localhost:*` / `http://127.0.0.1:*`；`Access-Control-Allow-Headers` 必须包含 `Content-Type, X-Council-Token`；`Access-Control-Allow-Private-Network: true`。
   - `/health` 端点允许免 Token 探测存活（但不泄露任何路径或敏感配置，仅返回 `{ ok, version, capabilities }`），其余所有接口必须通过 Origin + Token 双重校验，失败返回 `401/403` 标准 `ErrorEnvelope`。

2. **`security/path-guard.ts`（路径沙箱守卫）**：

   - 独立可单测类 `PathGuard`，继承并强化旧实现的安全规则：
     - 屏蔽 `node_modules`、`.git`、`.env*`、`.ssh`、`.aws`、`.gnupg`、`.npmrc`、`.netrc`、`.pypirc`、`id_rsa`、`id_ed25519`、`credentials*`、`secret*`、`*.pem`、`*.key`、`*.p12`、`*.pfx`。
     - 拒绝空字节、绝对路径（含 Windows 盘符）、`..` 穿越。
     - 逐级 `fs.lstat` 检查，根目录及所有中间/目标节点一律禁止符号链接。
     - 所有拒绝均抛出携带精确 `ErrorCode` 的 `AppError`（`PATH_OUTSIDE_ROOT` / `SYMLINK_FORBIDDEN` / `SENSITIVE_PATH_FORBIDDEN`）。

3. **`workspace/root-store.ts`（本机根目录持久化权威源）**：

   - 默认持久化路径 `~/.council-relay/roots.json`（支持构造注入自定义路径便于测试）。
   - 启动自动加载；`setRoots(workspaceId, roots)` 校验每个路径真实存在、非符号链接、非敏感目录、`realpath` 归一化后，通过 **写临时文件 + `fs.rename` 原子落盘**。
   - 进程重启不丢失配置，前端不再需要每次跑任务前强行 `PUT /roots` 兜底（仅在用户修改绑定目录时调用）。

4. **`fs/codec.ts` & `fs/write-queue.ts`**：

   - 复用旧版经过验证的编码识别逻辑（`utf8` / `utf8-bom` / `utf16le` / `utf16be` + 二进制 `\0` 检测 + `\r\n`/`\n`/`\r` 换行保真），错误统一抛 `AppError('BINARY_FILE_UNSUPPORTED', ...)`。
   - `WriteQueue`：按 `workspaceId` 串行化所有写/改操作，失败安全释放队尾，支持 `AbortSignal`。

5. **`fs/file-service.ts`（核心文件读写引擎）**：

   - `listDir(root, relativePath)`：过滤符号链接和敏感路径，按目录优先+字母序排序返回。
   - `readFile(root, { relativePath, startLine?, endLine? })`：
     - 文件大小上限 1 MiB（超出抛 `FILE_TOO_LARGE`）。
     - 计算完整文件原始解码后规范文本的 **SHA-256 `contentHash`**。
     - 支持 1-indexed 闭区间 `[startLine, endLine]` 切片读取，返回 `{ path, content, contentHash, encoding, newline, totalLines, startLine, endLine, truncated }`。
   - **`editFile(root, { relativePath, expectedHash, edits })`（主力代码修改工具）**：
     - 进入 `WriteQueue` 串行执行。
     - 读取磁盘最新内容并计算当前 `actualHash`，若 `actualHash !== expectedHash`，立即抛出 `AppError('FILE_CONFLICT', '文件已在磁盘被修改，请重新读取最新内容后再编辑', { expectedHash, actualHash })`。
     - 将待匹配 `oldText` 按文件实际换行风格归一化；逐条检查每个 `edits[i].oldText` 在当前文本中的出现次数：
       - `count === 0` -> 抛出 `AppError('EDIT_ANCHOR_NOT_FOUND', ...)`（全事务回滚，不写半成品）；
       - `count > 1` -> 抛出 `AppError('EDIT_ANCHOR_AMBIGUOUS', ...)`（要求提供更长上下文锚点）；
       - 全部校验通过后依次应用替换，校验最终大小不超过 1 MiB。
     - 按原编码与换行符重新编码，**写入同目录隐藏临时文件 `.tmp-<uuid>`，再原子 `fs.rename` 覆盖目标文件**（失败清理临时文件）。
     - 返回新 `contentHash` 和 `appliedEdits`。
   - `writeFile(root, { relativePath, content, expectedHash? })`：
     - 若文件已存在：必须提供 `expectedHash` 且与磁盘一致（否则抛 `FILE_CONFLICT`）；保留大文件（>50 行）骤缩 <=30% 且含省略注释的 `OMISSION_DETECTED` 兜底拦截。
     - 若文件不存在：逐级安全建目录；同样走临时文件 + 原子 `rename`。

6. **`search/search-service.ts`（多引擎策略搜索）**：

   - 启动时探测 `rg --version` 与 `git --version`，结果暴露给 `/health.capabilities`。
   - 策略优先级：`RipgrepEngine` -> `GitGrepEngine` -> `NodeFallbackEngine`（继承旧版多层 `.gitignore` 规则以防用户环境既无 `rg` 又无 `git`）。
   - 无论哪种引擎，最终结果**必须经过 `PathGuard.isSensitivePath` 二次过滤**，绝不泄露敏感文件；支持 `isRegex`、`caseSensitive`、`maxResults`（上限 200）及 `truncated` 标记。

7. **`git/git-service.ts`（结构化 Diff + 安全 Checkpoint）**：

   - `getStructuredDiff(root, { relativePath?, maxTotalBytes = 256_000, maxFileBytes = 64_000 })`：
     - 覆盖已跟踪修改（相对 `HEAD`）与未跟踪新文件（`git ls-files --others --exclude-standard` + `git diff --no-index -- /dev/null <file>`），跳过敏感文件与符号链接。
     - 对常见噪音文件（如 `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `*.min.js`）仅保留文件状态与 stat，自动省略巨型 patch 正文并标记 `truncated: true`。
     - 严格按 `maxFileBytes` 与 `maxTotalBytes` 预算截断，返回结构化 `files[]` 与 `summary`。
   - `createCheckpoint(root)`：使用 **`git stash create`**（只创建悬空 commit 对象，**不修改工作区、不修改暂存区、不写入 `stash` 栈、不污染用户 Git 历史**；若工作区干净返回 `HEAD` hash；未跟踪文件单独记录快照清单或临时 index `GIT_INDEX_FILE` 方式打树对象，确保完全不干扰用户本地 Git 状态）。
   - `restoreCheckpoint(root, ref)`：仅在用户显式点击“回滚本次执行”时触发，恢复对应变更。

8. **`app.ts`（Hono 链式路由与 RPC 导出）**：
   - **关键要求**：所有路由必须使用 Hono 链式 `.get(...) .post(...) .put(...)` + `@hono/zod-validator`（验证失败统一返回 `400` `ErrorEnvelope`），并显式导出：
     ```ts
     export type LocalAgentApp = typeof routes
     ```
     严禁破坏链式类型推断（例如把路由拆散到不返回新类型的 `registerRoutes(app)` 函数里，导致 `LocalAgentApp` 退化成泛化 `Hono`）。
   - 全局 `app.onError` 统一将 `AppError` 与未知错误转为标准 `ErrorEnvelope`。

#### 2.3 Phase 2 验收标准

- 删除 `apps/local-agent/src_legacy`。
- 编写完整的 Vitest 测试套件（覆盖临时真实目录与临时 Git 仓库）：
  - `PathGuard`（路径穿越、符号链接、Windows 风格路径、敏感文件拦截）
  - `Auth`（Origin 拒绝、无 Token 拒绝、正确 Token 放行、`/health` 免 Token）
  - `FileService`（BOM/UTF-16/CRLF 保真、分段读取、`edit_file` 成功 / 乐观锁冲突 `FILE_CONFLICT` / 锚点不存在 / 锚点歧义、原子写入、`OMISSION_DETECTED`）
  - `SearchService`（`rg`/`git-grep`/`node` 引擎测试 + `.gitignore` + 敏感文件过滤）
  - `GitService`（已跟踪+未跟踪结构化 diff、锁文件截断、checkpoint 创建与恢复）
  - `Hono RPC` 端到端类型验证（确保 `hc<LocalAgentApp>` 可无断言推导所有接口输入输出）。
- `pnpm typecheck` 与 `pnpm test` 全绿。

---

### Phase 3：前端领域层（MobX-Keystone 充血模型树）+ IndexedDB 持久化

> **目标**：把贫血 God Model 重构为真正发挥 `mobx-keystone` 威力的充血模型树、产物 DAG 状态机与 `onPatch` 异步增量持久化。
> **思考程度要求**：**High**

#### 3.1 前置动作

- 将 `apps/web/src` 暂移至 `apps/web/src_legacy`（将 `apps/web/tsconfig.json` 的 `include` 限定为 `src`, `edge-functions`, `cloud-functions`, `vite.config.ts`，不包含 `src_legacy`），开始在干净的 `apps/web/src` 构建。

#### 3.2 领域模型树设计（`apps/web/src/domain/`）

每个实体都必须是独立的 `@model('council/...')` Keystone Model，使用 `@computed`（MobX）与 `@modelAction` 封装所有不变式：

1. **`ArtifactModel` (`@model('council/Artifact')`)**：
   - 字段对齐 `ArtifactSchema`：`id`, `kind`, `version`, `content`, `createdAt`, `parentIds: string[]`, `roundId?`, `runId?`, `files?`, `checkpointRef?`。
2. **`MessageModel` (`@model('council/Message')`)**：
   - 字段：`id`, `role`, `content`, `attachments`, `toolTrace`（可选，保存该轮工具调用摘要供历史回看）, `createdAt`。
3. **`NoteModel` (`@model('council/Note')`)**：
   - 字段：`id`, `messageId`, `column`, `selection`, `messages: MessageModel[]`。
   - 方法：`setSelection()`, `addMessage()`, `@computed get hasAssistantReply()`, `@computed get adoptionText()`（将原本散落在 `note-card.tsx` 里的“采纳旁注”文案生成内聚到领域模型！）。
4. **`ColumnModel` (`@model('council/Column')`)**：
   - 字段：`key: Column`, `selection`, `messages: MessageModel[]`。
   - 方法：`setSelection()`, `addMessage()`, `@computed get chatHistory()`。
5. **`TaskModel` (`@model('council/Task')`)（核心充血聚合根）**：
   - 字段：`id`, `name`, `requirement`, `attachments`, `columns: Record<Column, ColumnModel>`, `notes: NoteModel[]`, `artifacts: ArtifactModel[]`, `updatedAt`。
   - **产物 DAG 与状态机 `@computed`（全集中在此，UI 和 Workflow 只读这些派生属性）**：
     - `latestArtifact(kind: ArtifactKind): ArtifactModel | undefined`
     - `get latestProposalA()`, `get latestProposalB()`
     - `get currentReviewRound(): { roundId: string; reviewA?: ArtifactModel; reviewB?: ArtifactModel } | undefined`（通过 `parentIds` 精确匹配 `[latestProposalA.id, latestProposalB.id]`，彻底告别字符串前缀拼接！）
     - `get latestExecutionPlan()`, `get latestChangeSet()`, `get latestReviewReport()`
     - `get mergeInputs(): { mode: 'reviews' | 'proposals'; left: ArtifactModel; right: ArtifactModel } | undefined`
     - `get stageCapabilities()`：返回各按钮精确的可用状态与不可用原因（`canPropose`, `canCrossReview`, `canMerge`, `canExecute`, `canReview`, `canRework`）。
   - `@modelAction`：`addArtifact(...)`（自动计算递增版本号 + 维护 `parentIds` + 更新 `updatedAt`）、`createNote(...)`、`removeNote(...)`、`notesForMessage(messageId)`。
6. **`WorkspaceModel` (`@model('council/Workspace')`)**：
   - 字段：`id`, `name`, `tasks: TaskModel[]`, `updatedAt`。
   - 方法：`createTask(...)`, `removeTask(taskId)`, `findTask(taskId)`, `requireTask(taskId)`。
7. **`SettingsModel` (`@model('council/Settings')`)**：
   - 字段：`prompts`, `modelCaps`, `updatedAt`。
   - 方法：`setPrompt()`, `setModelCapability()`, `removeModelCapability()`, `capabilityFor(model)`。
8. **`WorkbenchModel` (`@model('council/Workbench')`)**：
   - 顶层根：`schemaVersion`, `workspaces: WorkspaceModel[]`, `settings: SettingsModel`。
   - 提供 `toDomainSnapshot()` 与静态工厂 `fromDomainSnapshot(raw)`（内部调用 `@council/contracts` 的 `migrateWorkbenchSnapshot` 完成 V1->V2 升级与 Zod 校验）。

#### 3.3 异步增量持久化（`apps/web/src/infra/persistence/`）

1. **`idb-store.ts`**：
   - 基于 `idb` 建立数据库 `council-workbench-db`（version 1），拆分为 4 个 ObjectStore：
     - `meta`（存 `schemaVersion`、本地同步 `baseRevs` 映射、墓碑记录）
     - `settings`（单条 `global`）
     - `workspaces`（按 `workspace.id` 存元数据 `{ id, name, taskIds, updatedAt }`）
     - `tasks`（按 `task.id` 存完整 Task 快照）
   - 提供可注入内存实现的 `StorageAdapter` 接口，方便 Vitest 在 Node 环境无头测试。
2. **`persistence-driver.ts`**：
   - **首次启动迁移**：若 IndexedDB 为空但 `localStorage` 存在旧 key `council-workbench-v2`，自动读取、跑 `migrateWorkbenchSnapshot`、写入 IndexedDB 并标记迁移完成（不破坏旧 key 直到成功写入）。
   - **增量脏追踪**：监听 `mobx-keystone` 的 `onPatch(workbench, (patch) => ...)`：
     - 根据 `patch.path` 精确识别变动的聚合（`settings` / 哪个 `workspaceId` / 哪个 `taskId` / 删除事件）；
     - 将变更聚合 ID 加入 `dirtySet`，经 **300ms 防抖**后在一个 IndexedDB 事务中只写入发生变化的记录；
     - 向外暴露 `onEntityMutated` 事件流，供 Phase 5 的同步引擎订阅。

#### 3.4 Phase 3 验收标准

- 编写完整的 Vitest 测试：
  - 验证 `TaskModel` 的产物 DAG（生成 A/B -> 互审 A/B -> 重试 A 后旧互审自动失效不再被 `mergeInputs` 误用 -> 重新互审 -> 融合 -> 执行 -> 复查 -> 返工完整链路）。
  - 验证 `fromDomainSnapshot` 对 V1 老快照的无损迁移。
  - 验证 `PersistenceDriver`：`onPatch` 仅标记修改的单个 `taskId` 为 dirty，防抖后只落盘该 Task 而不全量重写其他 Task；删除 Task 同步清理存储并产生删除事件。
- `pnpm typecheck` 与 `pnpm test` 全绿。

---

### Phase 4：独立 Agent Runtime 执行引擎（`apps/web/src/engine/`）

> **目标**：彻底解耦流式 LLM 调用、声明式工具调用、上下文组装、并发运行态与工作流编排，支持多任务并行、后台持续运行、Tool Trace 实时可视化与一键级联取消。
> **思考程度要求**：**High**

#### 4.1 分层设计与接口契约

1. **`engine/types.ts`**：

   - `StreamEvent` 联合类型：
     - `{ type: 'reasoning_delta'; text: string }`（兼容 `delta.reasoning_content` / `delta.reasoning`）
     - `{ type: 'text_delta'; text: string }`
     - `{ type: 'tool_call_delta'; index: number; id?: string; name?: string; argumentsDelta?: string }`
     - `{ type: 'usage'; promptTokens: number; completionTokens: number }`
     - `{ type: 'finish'; reason: string }`
   - `RunEvent` 联合类型：
     - `run_started` / `round_started` / `reasoning_delta` / `text_delta` / `tool_call_started` / `tool_call_finished` / `run_completed` / `run_failed` / `run_aborted`。

2. **`engine/llm-adapter.ts`**：

   - 独立的 `parseSSE(response: Response): AsyncGenerator<string>`（处理分块、CRLF、多行 data、末尾无空行、异常状态转为 `AppError('UPSTREAM_LLM_ERROR', ...)`）。
   - `interface LlmProvider { streamChat(req: LlmChatRequest, signal?: AbortSignal): AsyncIterable<StreamEvent> }`。
   - 默认实现 `OpenAiCompatProvider`：对接 `/api/ai/chat`，内部调用 `@council/contracts` 的 `resolveReasoningParams` 注入思考参数，支持在请求头附带云端鉴权 Token，同时解析 `delta.reasoning_content` 与 `delta.content`。

3. **`engine/tool-registry.ts`（声明式工具注册 + 洋葱中间件）**：

   - `ToolContext`: `{ workspaceId, taskId, column, writable, signal, readCache: Map<string, { contentHash: string }>, stats: { reads: number; writes: number } }`。
   - `ToolMiddleware`: `(ctx, call, next) => Promise<ToolExecutionResult>`。
   - 内置 4 个正交中间件（严格按序套娃）：
     1. `permissionGuardMiddleware`：按 `TOOL_CATALOG` 的 `permission` 字段与 `ctx.writable` 校验权限，越权抛 `AppError('TOOL_PERMISSION_DENIED', ...)`。
     2. `zodValidationMiddleware`：用 `@council/contracts` 中对应的 Zod Schema 校验模型输出的 `arguments`，非法直接返回结构化错误给模型自纠。
     3. `budgetAndHashGuardMiddleware`：控制单次运行 `read_file` 上限（默认 40）；对 `read_file` 返回的 `contentHash` 记录到 `ctx.readCache`；提醒模型先读后改。
     4. `telemetryMiddleware`：计算单次工具耗时，触发 `tool_call_started` / `tool_call_finished` 事件（附脱敏参数摘要）。
   - 注册全部 5 个工具：`list_dir`、`read_file`、`search_text`、`edit_file`、`write_file`（均通过 `LocalAgentClient` 强类型接口调用，不再手写 `if/else` 字符串分支）。

4. **`engine/context-assembler.ts`**：

   - 统一负责构造不同阶段的 `LlmMessage[]`（系统提示词 + 可用根目录列表 + 历史消息 + 图片附件 DataURL + 当前阶段输入）。
   - 附带统一的前置文件引用展开能力（对接 `infra/vscode-ref/ref-resolver.ts`）。

5. **`engine/agent-loop.ts`**：

   - 纯执行内核：`runAgentLoop(params): Promise<{ content: string; reasoning: string; toolTrace: ToolTraceEntry[]; modifiedFiles: string[] }>`。
   - 消费 `LlmProvider.streamChat`，实时向上 emit `RunEvent`，校验 `finish_reason`（非 `stop`/`tool_calls` 抛 `AppError('STREAM_INCOMPLETE', ...)`），驱动 `ToolRegistry` 并把结果回填继续下一轮（上限 `maxRounds = 15`），全程响应 `AbortSignal` 并抛出 `AppError('ABORTED', ...)`。

6. **`engine/run-store.ts`（独立 MobX 运行态 Store）**：

   - **完全脱离 React 组件生命周期**，全局单例由 Composition Root 创建。
   - 用 MobX `observable.map<string, RunSession>()` 管理并发运行态（key 为 `runId`，同时维护按 `taskId` 和 `taskId:column` 的索引）：
     - 每个 `RunSession` 持有：`runId`, `taskId`, `column`, `stage`, `status` (`running` | `completed` | `failed` | `aborted`), `streamText`, `reasoningText`, `toolTrace[]`, `startedAt`, `error?`, `controller: AbortController`。
   - 提供细粒度 `@computed` 与操作：
     - `isTaskRunning(taskId)`、`activeSessionFor(taskId, column)`
     - `abortRun(runId)` / `abortTask(taskId)`（立即触发 `AbortController.abort()`，级联取消 LLM 流与本地代理请求）。
   - 切换工作区或切换任务时，后台 `RunSession` 继续正常推进并落库，绝不因 UI 切换被销毁。

7. **`engine/workflow-orchestrator.ts`**：
   - 取代旧 `WorkflowService`，协调 `WorkbenchModel`、`RunStore`、`ContextAssembler`、`AgentLoop`、`LocalAgentClient`。
   - 支持 8 个语义动作：`propose`, `retryProposal`, `crossReview`, `merge`, `execute`, `review`, `rework`, `chat`, `askNote`。
   - 关键升级：
     - `propose` 与 `crossReview` 并发跑 A/B 两栏时，分别为两栏建独立 `RunSession` 并挂在同一父级 `AbortController` 下（一键可全部取消，且一栏报错不会抹掉另一栏已成功产出的产物）。
     - `execute` 开始前若代理在线且为 Git 仓库，自动调用 `git/checkpoint` 记录 `checkpointRef` 到产出的 `changeSet` 产物里，并把 `changeSet` 绑定 `parentIds: [executionPlan.id]`。
     - `review` 调用新的结构化 `git/diff`，组装清晰的文件清单 + 截断提示给审阅模型。
     - 所有阶段执行前先检查 `task.stageCapabilities`，不满足前置条件抛 `AppError('STAGE_PRECONDITION_FAILED', ...)`。

#### 4.2 Phase 4 验收标准

- 编写完整的 Vitest 测试（使用 Mock `LlmProvider` 与 Mock `LocalAgentClient`）：
  - SSE 流分块/CRLF/reasoning_delta/截断断流报错测试。
  - `ToolRegistry` 中间件链测试（只读角色调 `edit_file` 被 `TOOL_PERMISSION_DENIED` 拦截、Zod 参数非法回传错误让模型重试、超 40 次读取被预算拦截）。
  - `AgentLoop` 多轮 tool-calling + 中途 `AbortController` 立即中止测试。
  - `WorkflowOrchestrator` + `RunStore` 完整端到端流程测试（含多任务并行运行、互审产物 `parentIds` 血缘正确、执行前打 checkpoint、失败不影响另一栏已产出的方案）。
- `pnpm typecheck` 与 `pnpm test` 全绿。

---

### Phase 5：边缘/云函数鉴权 + Local-First 三方合并同步 + Infra 适配器

> **目标**：补齐公网部署安全底线，升级为可无感合并的实体级同步引擎与本地内容寻址缓存，接通 Hono RPC 客户端。
> **思考程度要求**：**Medium-High**

#### 5.1 边缘与云函数安全加固（`apps/web/edge-functions/` & `cloud-functions/`）

1. **`edge-functions/api/_middleware.ts`**：
   - 新增服务端环境变量 `WORKBENCH_AUTH_TOKEN`（同时更新 `.env.example` 和 `README.md` 说明）：
     - 若服务端配置了 `WORKBENCH_AUTH_TOKEN`，所有 `/api/*` 请求必须携带 `Authorization: Bearer <token>`（使用恒定时间字符串比对防时序攻击），否则返回 `401` 标准 `ErrorEnvelope`。
     - 若本地开发未配置 `WORKBENCH_AUTH_TOKEN`，仅允许来源为 `localhost`/`127.0.0.1` 的请求，非本机来源一律 `503` 拒绝（防止部署忘配密钥导致裸奔）。
   - 所有 `/api/ai/*` 和 `/api/sync/*` 统一接入该鉴权与标准 `ErrorEnvelope` 错误返回。
2. **`cloud-functions/api/sync/blob.ts`**：
   - 接入同等鉴权校验，并增加单文件大小上限校验（如 10 MiB）与允许的 `image/*` Content-Type 检查，防滥用对象存储。

#### 5.2 Hono RPC 客户端与健康监控（`apps/web/src/infra/local-agent/`）

1. **`client.ts`**：
   - 基于 `import { hc } from 'hono/client'` 和 `import type { LocalAgentApp } from '@council/local-agent/app'` 构建强类型客户端。
   - **零 `as` 断言**：所有方法（`health`, `getRoots`, `putRoots`, `listDir`, `readFile`, `editFile`, `writeFile`, `searchText`, `getDiff`, `createCheckpoint`, `restoreCheckpoint`）均享完整类型推导。
   - 自动注入 `X-Council-Token` 请求头（从本地安全配置读取，可在设置页配置）；非 2xx 响应统一解析为 `AppError` 抛出。
   - 代理地址通过可配置项注入（默认 `import.meta.env.VITE_LOCAL_AGENT_URL || 'http://127.0.0.1:3721'`）。
2. **`health-monitor.ts`**：
   - MobX 可观察服务，状态机 `checking | online | unauthorized | offline`，携带 `capabilities: { rg, git }`；提供 `start()` / `stop()` / `checkNow()`，支持页面切后台（`document.visibilityState === 'hidden'`）自动暂停轮询，切回前台立即探活。

#### 5.3 统一 VS Code 文件引用解析器（`apps/web/src/infra/vscode-ref/ref-resolver.ts`）

- 合并旧 `utils/path.ts`、`utils/vscode-ref-parser.ts` 与 `components/resolve-reference.ts` 三处割裂实现：
  - 同时兼容 `File: /abs/path (lines 10-20)`、`File: C:\path (line 5)` 以及 `path/to/file.ts:10:2` 格式。
  - 通过 `LocalAgentClient.readFile({ rootId, relativePath, startLine, endLine })` 直接按行区间读取（不再拉整文件在前端切片）。

#### 5.4 Blob 内容寻址本地缓存（`apps/web/src/infra/sync/blob-cache.ts`）

- 因为 Blob 地址是不可变 SHA-256，使用 Browser `Cache API`（降级到内存 `Map` 供单测）做**内容寻址永久缓存**：
  - `upload(file)`：计算 SHA-256 -> 检查远端是否存在 -> 上传 -> 同步写入本地 Cache。
  - `getBlob(hash)`：优先命本地 Cache（0 网络请求）-> 未命中再走远端拉取 + SHA-256 完整性校验 + 回填 Cache。
  - `toDataUrl(attachment)`：基于缓存 Blob 转 DataURL 并附带轻量 LRU 内存缓存，彻底消除每次发消息重复下载图片。

#### 5.5 Per-Entity 三方合并同步引擎（`apps/web/src/infra/sync/`）

1. **`sync-client.ts`**：
   - 封装 `/api/sync/manifest`、`/api/sync/record`、`/api/sync/blob`，自动带云端 `Authorization: Bearer` 头。
   - 批量推拉使用**有限并发池（concurrency = 5）** + 指数退避重试（仅重试 5xx/网络抖动）。
2. **`sync-engine.ts`**：
   - 维护本地持久化在 IndexedDB `meta` 表的 `baseManifest`（上次成功同步时的各实体 `rev` 与 `hash`）。
   - **增量实体切分**：`settings_global`、`workspace_<id>`（含工作区名与删除墓碑）、`task_<id>`（单任务独立实体）。
   - **三方合并算法（`syncNow()`）**：
     - 对每个实体 key 对比 `(base, local, remote)`：
       - 仅本地改 -> 并发 push，递增 `rev`；
       - 仅远端改 -> 并发 pull 并只局部更新该实体（不整库覆盖，不打断用户正在看的其他任务）；
       - 本地删且远端未改 -> 写入 `deleted: true` 墓碑；
       - 双端均修改且 hash 不同 -> 记入 `observable conflicts: SyncConflict[]`，由 UI 弹窗让用户按单任务精细选择“保留本地”或“采用云端”（也可一键全部解决），彻底告别“整库覆盖”的 `window.confirm`。
   - 支持订阅 `PersistenceDriver.onEntityMutated` 做可选自动后台静默同步（防抖 2 秒），并暴露 MobX 可观察的同步状态（`idle | syncing | conflict | error`, `lastSyncedAt`, `pendingCount`）。

#### 5.6 Phase 5 验收标准

- 编写完整的 Vitest 测试：
  - Edge/Cloud 鉴权中间件测试（无 Token 拒绝、错误 Token 拒绝、正确 Token 放行、本地开发回退策略）。
  - `SyncEngine` 全场景测试：仅本地改、仅远端改、双方改不同 Task 自动无感合并、墓碑删除传播、同一 Task 双端冲突检出与手动裁决解决、并发限流验证。
  - `BlobCache` 命中缓存免请求 + SHA-256 篡改检测测试。
  - `RefResolver` 多种引用格式 + Windows 路径大小写 + 分段读取测试。
- `pnpm typecheck` 与 `pnpm test` 全绿。

---

### Phase 6：Composition Root + 设计系统原语 + Feature-Sliced 薄 UI

> **目标**：彻底消灭 `useWorkbench` God Hook 和裸标签全局样式，建立真正用好 Ark UI + Emotion + MobX `observer` 的现代化前端，并清场 `_legacy`。
> **思考程度要求**：**Medium**

#### 6.1 Composition Root（`apps/web/src/app/`）

- `container.ts`：显式创建并接线 `WorkbenchModel`、`PersistenceDriver`、`LocalAgentClient`、`HealthMonitor`、`BlobCache`、`SyncClient`、`SyncEngine`、`LlmProvider`、`ToolRegistry`、`ContextAssembler`、`RunStore`、`WorkflowOrchestrator`、`RefResolver`，并封装语义化 `AppCommands`（如 `createTaskWithRefs`, `adoptNoteToDraft`, `rollbackExecution`）。
- `context.tsx`：提供 `<AppProvider container={...}>` 与 `useContainer()` / `useWorkbenchModel()` / `useRunStore()` / `useCommands()`。
- `main.tsx`：启动时先完成 `PersistenceDriver.hydrate()`（显示轻量启动骨架屏），再挂载 `<ThemeProvider>` + `<AppProvider>` + `<App />`。

#### 6.2 设计系统原语（`apps/web/src/ui/`）

- **`theme.ts`**：定义完整 Emotion `Theme`（类型扩展 `@emotion/react` 的 `Theme` 接口），包含明/暗两套语义 Token（`bg.canvas / surface / elevated`, `text.primary / secondary / muted`, `border.subtle / strong`, `accent.primary / danger / success / warning`, `space`, `radius`, `font`）。
- **`global-styles.tsx`**：仅做盒模型、字体、滚动条、背景色重置，**严禁定义 `.row` / `.panel` 等耦合布局的全局魔法类名**。
- **封装标准无头组件原语（基于 `@ark-ui/react` + Emotion `css`/`styled`）**：
  - `Dialog` & `ConfirmDialog`（彻底取代全项目所有 `window.confirm`）
  - `Combobox`（彻底取代简陋的原生 `<datalist>` 模型输入框，支持模糊过滤与自定义模型输入）
  - `Select`（思考档位选择）
  - `Toast`（全局非阻塞成功/警告/报错通知，彻底取代页面底部单一静态 `error` 条）
  - `Button`, `Input`, `Textarea`, `Badge`, `Card`

#### 6.3 Feature-Sliced 薄 View（`apps/web/src/features/`）

**铁律**：每个展示组件全部包裹 `observer(...)`；只读取自己需要的最小状态切片；表单草稿状态（新建工作区名、根目录输入、任务需求、追问草稿、旁注提问草稿）**100% 下沉到对应组件或局部 Store，绝不放顶层**。

1. **`features/sidebar/`**：工作区列表、新建工作区、健康状态徽标（点击可查看 `rg`/`git` 能力或配置代理 Token）、同步状态与快捷入口、主题切换、设置按钮。
2. **`features/workspace/`**：
   - 工作区顶栏 + 本机根目录管理（直接对接 `LocalAgentClient.getRoots/putRoots`，体现“本机代理是根目录权威源”）。
   - 同步按钮与 `SyncConflictDialog`（冲突时并排展示本地/云端摘要供单条裁决）。
3. **`features/task/`**：
   - 任务切换列表与删除确认（走 `ConfirmDialog`）。
   - `TaskCreateForm`：内部自管草稿，支持粘贴/上传图片、内嵌 VS Code 引用自动经 `RefResolver` 展开并给出 Toast 警告。
   - `TaskActionBar`：按钮禁用态**完全驱动自 `task.stageCapabilities`**（悬浮提示为何不可点，如“请先生成 A/B 方案”）；运行中实时变为**“中止运行”**按钮调用 `runStore.abortTask(task.id)`；若最新 `changeSet` 含 `checkpointRef`，提供“回滚此次改动”按钮（二次确认）。
4. **`features/council-board/`**：
   - 五栏横向看板，每栏独立 `observer` 组件 `CouncilColumn`（流式输出仅重绘正在输出的那一栏，其他四栏 0 重绘）。
   - 模型选择器用 `Combobox`，思考档用 `Select`。
   - **实时推理与工具活动可视化**：
     - 流式输出区支持折叠展示 `reasoningText`（思考过程）与 `streamText`（正文）。
     - 展示可展开的 **Tool Trace 时间线**（工具名、目标文件/查询词、耗时 ms、成功/失败状态，替代旧版干巴巴的“已读 X 个文件”）。
   - `NoteCard`：独立 `observer` 组件，内部自管展开态与输入草稿；“加入主流程”直接调用 `note.adoptionText` 填入对应栏的追问草稿。
5. **`features/settings/`**：
   - Ark UI `Dialog` 封装；分 Tab 管理：
     1. **连接与安全**：云端 `WORKBENCH_AUTH_TOKEN`、本地代理 URL 与 `X-Council-Token`（存浏览器本地，绝不进云端同步快照）。
     2. **模型能力**：`ModelCapsTable`（使用 `observer` 直接消费 `workbench.settings`）。
     3. **角色提示词**：四角色 Prompt 编辑与一键重置默认。

#### 6.4 收尾清理

- 删除 `apps/web/src_legacy`。
- 更新根 `README.md` 与 `apps/local-agent/README.md` 与 `.env.example`，精确反映 V2 鉴权配置、Hono RPC 与新工具能力。
- 执行全量校验：
  1. `pnpm typecheck`
  2. `pnpm test`
  3. `pnpm exec prettier --check .`
  4. `pnpm --filter @council/web build`

---

## 4. 给派单人的逐 Phase 指挥指令模板

每开启一个 Phase 时，只需把对应段落发给施工 AI（例如 GPT-6.2）：

```text
请严格按照项目根目录的 `ARCHITECTURE_REFACTOR_V2.md` 执行【Phase X】。
要求：
1. 先通读文档第 0 节（全局工程铁律）与【Phase X】全部条款，不得遗漏、不得降级实现、不得私自改动契约字段名。
2. 禁止任何 any / as any / @ts-ignore / 基于错误文案的字符串判断。
3. 必须补齐本 Phase 要求的所有 Vitest 测试，并实际运行 `pnpm typecheck`、`pnpm test`、`pnpm exec prettier --check .` 确认全绿后再汇报。
4. 汇报时列出：新增/修改文件清单、关键架构落地点、测试结果，以及是否发现任何与文档冲突的问题。
```

---

## 5. 架构师逐 Phase 验收清单（防施工 AI 偷工减料）

每个 Phase 交单时，重点查这 6 条：

1. **查 `any` 渗透**：全局搜 `as any`、`@ts-ignore`、`: any`，必须为 0。
2. **查契约单一真相**：`apps/web` 和 `apps/local-agent` 里不允许再出现手写的 `LocalRoot` / `ArtifactKind` / `ModelCapability` 重复定义。
3. **查 Hono RPC 链路（Phase 2 & 5）**：打开 `infra/local-agent/client.ts`，确认没有手写 URL 字符串拼接和 `as { ... }` 强转，返回值类型直接来自 `hc<LocalAgentApp>`。
4. **查 MobX 规范（Phase 3 & 6）**：确认所有 Model 都是 `@model` 充血类、UI 组件全部包 `observer()`、没有任何 `refresh(v => v + 1)` 或 `onSnapshot` 全量写 `localStorage`。
5. **查执行引擎隔离（Phase 4）**：确认 `engine/` 目录下零 `react` 导入，`AbortController` 能真正中断 `fetch` 和工具循环。
6. **查安全底线（Phase 2 & 5）**：确认 `local-agent` 默认启用 Token 校验、Edge/Cloud 函数在公网未配 Token 时不会裸奔。
