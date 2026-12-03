# MCP 到底解决了什么问题？

> “我们已经有 function calling 了。为什么还需要 Model Context Protocol（模型上下文协议）？当我正在决定是否采用它时，请你给我讲清楚。”

**Level:** 1
**Type:** Concept
**Time:** ~6 minutes
**Taught in:** 07-model-context-protocol/01-why-mcp-exists, 07-model-context-protocol/04-tools-resources-prompts

## 简短回答

Function calling 是一个模型请求某个应用运行工具的方式。MCP 则是让工具被*打包*成任何应用都能使用的形式。没有它，每个应用（IDE、聊天客户端、智能体）都要为每个服务写自己的集成：N 个应用 × M 个服务。有了 MCP，一个服务只需发布一个 server，通过标准协议暴露工具、资源和提示词，任何支持 MCP 的 host 都能连接。它并不取代 function calling：host 仍然要把 MCP 工具转换成模型的工具定义。当你希望自己的工具能跨 host 使用，或希望无需定制胶水代码就能使用别人的工具时，就采用它。

## 完整回答

### N × M 问题

| 没有 MCP | 有 MCP |
|-------------|----------|
| 每个 host 自己集成每个服务 | 每个服务发布一个 server |
| 每一对都有不同的鉴权、schema 和错误处理 | 一个协议：发现、调用、错误 |
| N × M 个集成 | N + M |

### 一个 server 暴露什么

| 原语 | 控制方 | 示例 |
|-----------|---------------|---------|
| 工具（Tools） | 模型（经由 host） | `create_issue`、`query_db` |
| 资源（Resources） | 应用或用户 | 作为上下文附加的文件、记录、文档 |
| 提示词（Prompts） | 用户 | 像“总结这个 PR”这样的模板 |

### 它处在哪一层

Host（Claude Desktop、某个 IDE、你的智能体）→ MCP client → MCP server → 真正的服务。模型看到的仍是普通的工具定义；转换由 host 完成。

### 什么时候不值得

单个应用只有少量内部工具，从协议层里收益甚微。价值随 host 和服务数量增长，也随社区 server 的复用而增长。

### 注意点

连接一个 server，意味着它的工具描述和结果会进入模型的上下文。第三方 server 是一个信任决策（见本主题的安全题）。

## 追问

- **L2.** MCP 使用哪些传输方式？*参考：* 本地 server 作为子进程启动时用 stdio；远程 server 用 Streamable HTTP，并对远程 server 采用基于 OAuth 的授权。
- **L2.** MCP 是否绑定某一家模型供应商？*参考：* 不绑定；它是开放协议，host 可以用任何模型。这正是它的意义之一。
- **L3.** 如何安全地通过 MCP 暴露一个内部 API？*参考：* 提供狭窄的、任务级的工具；用 OAuth 做按用户鉴权，而不是共享管理员 token；对只读和破坏性工具加注解；并配备测试和审计日志。

## 错误答案

- “MCP 取代 function calling。” host 仍然使用模型的 function calling；MCP 标准化的是工具的提供方式。
- “MCP 是一个模型。” 它是 host 与 server 之间的协议。
- “MCP 让工具变安全。” 它标准化的是连接；信任、鉴权和权限仍然是你的责任。
