# @transo/transo-subagent-timeline

面向 Transo / DeepSeek Harness 的独立 Cordis 组合插件包，提供：

- **主对话内联子智能体工具时间线（支持多轮往返切片）**：同时锚定首次委派（`subagent/catalog`）与后续追问（`send_message`），每轮通信下仅展示该轮对应的工具调用切片；历史轮次自动定格为「已返回」并默认折叠，最新一轮在运行中/待确认/失败时默认展开，过滤 JSON 括号与 XML 包装噪音，并支持展开查看每次调用的输入参数与输出。
- **用户任务组连续性展示**：将一次人类提问及其后续所有由子智能体自动唤醒（`agent-message` / `subagent-settled`）的续跑轮次归入同一任务组，中途自动隐藏中间轮次的底部操作栏、唤醒提示条（「收到任务消息」/「子任务状态更新」）与续跑轮次的「已完成，用时 X 秒」折叠条，待整个用户任务全部完成后仅在最终回答底部展示一次操作栏。
- **持久化工具计数投影（Host）**：通过 `ctx.sessionProjections.register` 注册 `subagentToolCounts`，排除 fork 继承前缀并幂等累计工具调用总数。
- **全 Web / Desktop 子会话默认只读视图**：全页页头与右侧 Sidebar 显示「只读」徽章、默认折叠底部输入框（审批/提问/CUA 等待确认交互时自动让位），并配合 `ui-conversation` 的 `subagentReadOnly` 策略禁用快捷键停止、划词引用与队列修改。

## 快速安装（Transo Desktop 零环境一键装）

本插件为**预构建、零第三方运行依赖的自包含包**，用户本机**无需安装 Node.js、pnpm 或 Git**：

- **方式一（推荐）**：在 Transo Desktop「插件 → 发现」中搜索 **子智能体工具时间线** 直接点击安装；
- **方式二**：在 **Transo Desktop → 插件管理** 中粘贴以下链接直接安装最新版本：

```text
https://github.com/test0dev/transo-agent-dsh-subagent-timeline/releases/latest/download/transo-subagent-timeline.tgz
```

卸载：在 Transo Desktop 插件管理中直接卸载 `@transo/transo-subagent-timeline`，或在 CLI 环境执行：

```sh
pnpm dsh plugin --profile web remove @transo/transo-subagent-timeline
```

---

## 本地开发与构建

> `main` 分支直接跟踪预构建产物 `lib/`，以确保用户即使直接粘贴仓库裸链接（`https://github.com/test0dev/transo-agent-dsh-subagent-timeline`）也能直接启用。修改 `src/` 后请务必执行 `pnpm run build` 并将更新后的 `lib/` 一并提交。

```sh
pnpm install
pnpm run typecheck
pnpm run test
pnpm run build
```

本地开发链接安装：

```sh
# 1. 在本仓库构建产物
pnpm install && pnpm run build

# 2. 在 transo-agent-dsh 仓库根目录挂载到 web / desktop profile
pnpm dsh plugin --profile web add /path/to/transo-subagent-timeline
```
