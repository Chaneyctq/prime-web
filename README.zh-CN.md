# Prime Web

[English](./README.md) | [日本語](./README.ja.md) | [Русский](./README.ru.md)

[Prime Agent](https://www.primeintellect.ai/) 的本地浏览器工作台。视觉系统和交互模型直接改编自采用 MIT 许可证的 [agegr/pi-web](https://github.com/agegr/pi-web)；致谢信息见 [UPSTREAM.md](./UPSTREAM.md)。

Prime Web 将智能体执行保留在 Prime Agent 守护进程中。浏览器仅访问本地 Next.js API 路由，服务端通过 `DaemonClient` 与 `DaemonAgentConnection` 连接可持久化会话。

## MVP 功能

- 浏览、关联、继续、重命名、分支和删除 Prime Agent 会话。
- 通过 SSE 流式输出提示词响应；页面刷新或重连后可从持久化快照恢复。
- 支持模型和思考等级控制、中止、引导、追问、上下文压缩，以及 Bash、Python 和工具调用渲染。
- 提供项目级文件浏览、安全预览、Git 状态/Diff 与 worktree 导航。
- Prime 状态栏展示 Persistent Goal、自主运行活动、RLM 子代理、心跳和定时任务。
- 守护进程凭据与 Socket 连接信息始终保留在服务端；默认仅监听回环地址。

## 环境要求

- Node.js 22.19 或更高版本。
- 已安装并完成认证的 Prime Agent。Prime Web 使用同一安装中的 `prime-agent` Node 包。
- 建议运行 Prime Agent 守护进程；必要时 Prime Web 会启动 `prime-agent --mode daemon`。

## 快速开始

```bash
npm install
npm run dev
```

打开 [http://127.0.0.1:30142](http://127.0.0.1:30142)。端口 `30142` 有意区别于 pi-web 默认的 `30141`。除非另行配置，服务仅监听 `127.0.0.1`。

如 Prime Agent 安装在非标准位置，请设置 `PRIME_AGENT_BIN`；也可设置 `PRIME_AGENT_DAEMON_SOCKET` 指定守护进程 Socket。

## 配置

端口和主机名的命令行选项优先于对应环境变量。`--no-open` 或 `PRIME_WEB_NO_OPEN=1` 均可阻止自动打开浏览器。

| 选项或环境变量 | 用途 | 默认值 |
| --- | --- | --- |
| `--port <port>`、`-p <port>` 或 `PORT` | 服务端口 | `30142` |
| `--hostname <host>`、`-H <host>` 或 `PRIME_WEB_HOSTNAME` | 监听主机名 | `127.0.0.1` |
| `--no-open` 或 `PRIME_WEB_NO_OPEN=1` | 不自动打开浏览器 | 自动打开 |
| `PRIME_WEB_ALLOWED_HOSTS` | 额外允许的代理或自定义主机名，多个值以逗号分隔且须精确匹配 | 未设置 |
| `PRIME_WEB_PASSWORD` | 启用 HTTP Basic Auth；用户名固定为 `pi` | 不启用认证 |

示例：

```bash
prime-web -p 8080 -H 0.0.0.0 --no-open
```

### 远程访问

监听非回环地址会暴露一个可执行高权限操作的智能体。在可信局域网中使用时，也应设置足够长的随机密码：

```bash
PRIME_WEB_PASSWORD='足够长的随机密码' prime-web --hostname 0.0.0.0
```

Basic Auth 不会加密传输中的密码。不要通过明文 HTTP 将 Prime Web 暴露到互联网；应使用可信反向代理提供 HTTPS，或通过可信 VPN 访问。若反向代理传递外部主机名，请将该精确名称加入 `PRIME_WEB_ALLOWED_HOSTS`。此白名单不会改变 Prime Web 的监听地址。

### HTTP 代理

服务端模型和 API 请求遵循标准的 `HTTP_PROXY`、`HTTPS_PROXY` 与 `NO_PROXY` 环境变量。

macOS 或 Linux：

```bash
HTTP_PROXY=http://127.0.0.1:7890 \
HTTPS_PROXY=http://127.0.0.1:7890 \
NO_PROXY=localhost,127.0.0.1 \
npx @agegr/prime-web@latest
```

Windows PowerShell：

```powershell
$env:HTTP_PROXY = "http://127.0.0.1:7890"
$env:HTTPS_PROXY = "http://127.0.0.1:7890"
$env:NO_PROXY = "localhost,127.0.0.1"
npx @agegr/prime-web@latest
```

## 注意事项

- **智能体数据：**会话及其生命周期由 Prime Agent 守护进程和 `~/.prime/agent` 管理；Prime Web 不会在浏览器或 Next.js 进程内执行智能体。
- **文件系统边界：**文件 API 仅允许访问已知会话/项目根目录，以及通过 `PRIME_WEB_ALLOWED_ROOTS` 显式提供的目录。
- **凭据：**Provider 密钥、认证文件和守护进程 Socket 路径绝不会返回给浏览器代码。
- **上游项目：**UI 起源于 pi-web v0.8.8，保留其 MIT 许可证和致谢。

## 开发

```bash
npm install
npm run dev
```

Prime Web 开发服务器运行在 [http://127.0.0.1:30142](http://127.0.0.1:30142)。常用检查命令：

```bash
npm test
node_modules/.bin/tsc --noEmit
npm run lint
```

日常开发请勿运行 `next build` 或 `npm run build`。它们会写入 `.next/`，可能干扰 Prime Web 开发服务器；构建仅应留给发布流程。

贡献者指南：[国际化](./docs/i18n.md)与[发布流程](./docs/release.md)。

## 仓库结构

```text
app/             Next.js UI 和 API 路由
components/      React UI 组件
hooks/           客户端状态和交互 hooks
lib/             会话、智能体、模型、文件、Git 和安全逻辑
public/          静态资源和 PWA 文件
bin/             npm CLI 入口及启动参数解析
docs/            面向用户和贡献者的专题文档
```

架构说明和详细文件地图见 [AGENTS.md](./AGENTS.md)。

## 许可证

[MIT](./LICENSE)
