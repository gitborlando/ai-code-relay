# Code Relay

多模型本地编程工作台。五个协作栏分别承担 A/B 方案、合并、执行和复查，支持交叉互审、主栏追问和消息旁注。

## 启动

安装 Node.js 20.12+、pnpm 和 Git。在仓库根目录把 `.env.example` 复制为 `.env`，填写 OpenAI 兼容中转的 `RELAY_BASE_URL` 和 `RELAY_API_KEY`。如果此前在 `apps/web/.env` 保存了模型配置，将这两项复制到根目录的 `.env`。

```sh
pnpm install
pnpm dev
```

打开 Vite 在终端显示的地址，默认是 `http://127.0.0.1:3722`。在「设置 → 连接与安全」填写启动日志所提示的本机代理令牌，并保留默认代理地址 `http://127.0.0.1:3721`。工作台通过代理加载模型、转发对话和访问同步接口。

新建工作区、绑定本机项目目录，并为各协作栏选择模型。用户主动启动执行或返工时，模型可以修改已绑定目录中的文件。Git 根目录支持结构化 diff 与执行前检查点，恢复需要用户确认。[本机代理说明](apps/local-agent/README.md)

## 腾讯云 COS 同步

工作台快照保存在浏览器的 IndexedDB 中。启用多设备同步或图片附件时，在根目录 `.env` 填写 `COS_SECRET_ID`、`COS_SECRET_KEY`、带 APPID 的 `COS_BUCKET` 和 `COS_REGION`。`COS_PREFIX` 默认为 `code-relay/`。使用私有存储桶，并将密钥权限限制为指定前缀内的对象读写。同一组设备使用相同的存储桶和前缀。密钥由本机代理读取。

COS 将同步清单、实体记录和图片分别保存在 `manifest.json`、`records/` 和 `blobs/` 下。原先存储在 EdgeOne 的云数据需要单独迁移。使用同一浏览器地址和端口时，工作台会继续读取该站点已有的 IndexedDB 数据。浏览器按地址和端口隔离本地存储。如果你在 `5173` 上已有工作区或浏览器设置，可运行 `pnpm dev:web --port 5173`，再用原来的地址访问。配置了 COS 的设备也可以在新端口登录代理后同步工作区。

更新同步清单时，代理会核对 COS ETag 并透传条件头。标准 COS 存储桶的 PUT 文档没有承诺 `If-Match` 原子生效，多台设备同时提交仍有覆盖风险。

## 校验

- `pnpm --filter @code/local-agent typecheck`
- `pnpm --filter @code/web typecheck`
- `pnpm --filter @code/web build`
