# 本地文件代理

Node.js 20+。安装依赖后运行 `npm start`，固定监听 `127.0.0.1:3721`，无需令牌。

默认允许 `http://localhost` 和 `http://127.0.0.1` 任意端口的网页来源。EdgeOne 来源须在启动前通过 `LOCAL_AGENT_ORIGINS` 配置，多个完整来源用英文逗号分隔，例如 `https://example.edgeone.app,https://example.com`；只允许精确匹配。无 Origin 的请求仅可调用健康检查。受信任网页可以配置本机目录并读写其中的非敏感文件，因此只应添加完全信任的来源。

根目录按 workspace 独立配置，每个 workspace 可有多个 root。配置仅保存在代理进程内；代理重启后浏览器需重新提交。所有 POST、PUT 请求使用 JSON，错误返回 `{ "error": "说明" }`。

- `GET /health` → `{ "ok": true }`。
- `GET /roots?workspaceId=w` → `{ "workspaceId": "w", "roots": [{ "id": "r", "label": "项目", "absolutePath": "绝对路径" }] }`；未配置时返回空数组。
- `PUT /roots`，`{ "workspaceId": "w", "roots": [{ "id": "r", "label": "项目", "absolutePath": "绝对路径" }] }` → `{ "workspaceId": "w", "roots": [...] }`。整组替换该 workspace 的根目录；空数组清空。绝对路径须为本机已存在的目录。
- `POST /fs/list_dir`，`{ "workspaceId": "w", "rootId": "r", "relativePath": "." }` → `{ "path": ".", "entries": [{ "name": "src", "type": "directory" }] }`；`relativePath` 可省略，默认根目录。
- `POST /fs/search_text`，`{ "workspaceId": "w", "rootId": "r", "relativePath": ".", "query": "文字" }` → `{ "results": [{ "path": "src/a.ts", "line": 1, "text": "文字" }], "truncated": false }`；`relativePath` 可省略，最多 200 条；搜索遵循根目录及其子目录的 `.gitignore` 规则。
- `POST /fs/read_file`，`{ "workspaceId": "w", "rootId": "r", "relativePath": "src/a.ts" }` → `{ "path": "src/a.ts", "content": "...", "encoding": "utf8", "newline": "\n" }`。
- `POST /fs/write_file`，`{ "workspaceId": "w", "rootId": "r", "relativePath": "src/a.ts", "content": "..." }` → `{ "path": "src/a.ts", "ok": true }`。
- `POST /fs/task-diff`，`{ "workspaceId": "w", "rootId": "r", "relativePath": "." }` → `{ "diff": "Git 补丁" }`。`relativePath` 可省略，默认整个根目录；包含相对 HEAD 的变更和未跟踪文件，根目录须位于已有提交的 Git 仓库内。

文件路径相对指定根目录。拒绝绝对路径、父目录穿越和符号链接；所有文件接口都屏蔽 `node_modules`、Git 元数据及常见凭据文件。文本限制 1 MiB；已有文件保留 UTF-8/UTF-16 BOM、编码和换行风格，新文件使用 UTF-8。写入新文件时自动创建必要的父目录，并逐级检查符号链接与受保护路径。同一 workspace 的写入按队列串行处理；已有文件超过 50 行且新内容不超过原行数的 30%，并包含省略注释时，拒绝写入。根目录应由可信本机用户管理，检查与操作之间不能防止其他进程并发替换路径。

前端对接需要将代理地址改为 `http://127.0.0.1:3721`，使用以上 `/roots` 和 `relativePath` 接口，并在代理重启后重新提交各 workspace 的 roots。
