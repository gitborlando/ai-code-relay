# 本机代码代理

在仓库根目录安装依赖后运行 `pnpm dev:agent`，或执行 `pnpm --filter @code/local-agent start`。代理以 Hono RPC 提供接口，固定监听 `127.0.0.1:3721`。

## 配对

设置 `LOCAL_AGENT_TOKEN`，或按启动日志提示读取 `~/.code-relay/agent-token` 中自动生成的令牌。请求携带 `Origin` 时须通过来源校验。默认允许 HTTP 回环浏览器来源，已部署网页需要通过 `LOCAL_AGENT_ORIGINS` 指定其完整来源。健康检查和通过来源校验的预检请求免令牌，其余请求须携带 `X-Code-Token`。开发模式显式设置 `LOCAL_AGENT_DEV_NO_TOKEN=1` 时，携带允许来源的请求可在文件和 Git 等工作区接口跳过令牌校验。模型和同步接口始终校验令牌。

根目录按工作区保存到 `~/.code-relay/roots.json`。重复连接会读回已保存的根目录。所有 POST 和 PUT 接收 JSON。错误包含 `error.code`、`error.message` 及可选的 `error.details`。浏览器通过 `@code/local-agent/app` 导出的 `LocalAgentApp` 推导参数和响应。

## 接口

模型接口读取仓库根目录 `.env` 中的 `RELAY_BASE_URL` 和 `RELAY_API_KEY`，提供 `GET /api/ai/models` 和 `POST /api/ai/chat`。配置 COS 后，可通过 `/api/sync/manifest`、`/api/sync/record` 和 `/api/sync/blob` 访问工作台同步清单、记录和图片。所有这些接口均使用本机配对令牌。

| 路由                   | 用途                                                                |
| ---------------------- | ------------------------------------------------------------------- |
| `GET /health`          | 返回版本和 `rg`、Git 能力。                                         |
| `GET /roots`           | 按可选查询参数 `workspaceId` 查询根目录。                           |
| `PUT /roots`           | 设置一个工作区的根目录，包含 `id`、`label` 和 `absolutePath`。      |
| `POST /fs/list_dir`    | 列出目录，`relativePath` 可省略。                                   |
| `POST /fs/read_file`   | 按闭区间读取文本，并返回完整内容哈希、编码和换行风格。              |
| `POST /fs/edit_file`   | 提供 `expectedHash` 和非空 `edits`，使用唯一的 `oldText` 锚点替换。 |
| `POST /fs/write_file`  | 新建或完整写入文件。已有文件须提供刚读到的哈希。                    |
| `POST /fs/search_text` | 搜索字面文本或正则。最多返回 200 个命中。                           |
| `POST /git/diff`       | 获取相对 HEAD 的结构化差异，包含符合规则的未跟踪文件。              |
| `POST /git/checkpoint` | 保存 Git 工作区的可恢复状态。                                       |
| `POST /git/restore`    | 根据本机生成的检查点引用恢复工作区。                                |

文件与 Git 请求通过 `workspaceId` 和 `rootId` 锁定根目录。路径使用工作区根下的相对路径。受保护的敏感路径和符号链接被拦截。文本文件上限为 1 MiB，写入保留原编码和换行，也会按工作区串行执行。恢复检查点会覆盖检查点后该根目录中的符合条件的变更，操作前请仔细核对范围。代理进程最多保留最近 3 个可恢复的检查点，重启后需重新创建。
