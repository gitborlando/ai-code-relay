# ai-council-relay

多模型本地编程工作台：独立方案、交叉互审、融合、执行和复查。

## 准备

安装 Node.js、pnpm、Git 和 EdgeOne CLI。运行 `pnpm install`。复制 `.env.example`，在 EdgeOne Pages 的项目环境变量中填写：

- `RELAY_BASE_URL`：兼容接口的基础地址，例如 `https://example.com/v1`。
- `RELAY_API_KEY`：模型中转站密钥。

在腾讯云 EdgeOne Pages 控制台创建 KV 命名空间，并绑定变量名 `WORKBENCH_KV`。创建名为 `workbench-blobs` 的 Blob 存储，供图片附件使用。部署项目根目录选择 `apps/web`，构建命令使用 `pnpm build`，输出目录使用 `dist`。在 `apps/web` 目录运行 `edgeone pages link`，按提示关联项目，让本地调试读取项目配置。

## 本地运行

在项目根目录运行 `pnpm dev`。这会启动本机代码代理，并在 `apps/web` 中运行 `edgeone pages dev`；EdgeOne CLI 会启动前端和函数调试服务。按命令行提示打开页面。

部署后的网页需要访问本机代理时，在启动前设置 `LOCAL_AGENT_ORIGINS`，值为网页的完整来源，如 `https://example.edgeone.app`；多个来源用英文逗号分隔。代理仅监听本机 `127.0.0.1:3721`。

在页面创建工作区、绑定本机目录、选择模型后即可创建任务。复查读取工作区 Git 改动，包含新增的未跟踪文件；目录需要位于已有提交的 Git 仓库内。

## 校验

运行 `pnpm typecheck`、`pnpm exec prettier --check .` 和 `pnpm --filter @council/web build`。
