# 走一遍基于 stdio 的 MCP 工具调用

> “你的智能体 host 把一个本地 MCP server 作为子进程启动。请你带我走一遍从启动到工具结果返回之间的消息，并告诉我哪里可能出错。”

**Level:** 2
**Type:** Concept
**Time:** ~8 minutes
**Taught in:** 07-model-context-protocol/02-the-protocol-json-rpc-over-stdio, 07-model-context-protocol/05-build-an-mcp-client, 07-model-context-protocol/10-testing-mcp-servers

## 简短回答

host 启动 server 进程，通过它的 stdin 和 stdout 用 JSON-RPC 2.0 通信，每行一条 JSON 消息。首先是带上协议版本和能力的 `initialize` 请求、server 的响应，然后是一条 `initialized` 通知。host 调用 `tools/list` 获取名称、描述和输入 schema，并交给模型。当模型请求某个工具时，host 发送带名称和参数的 `tools/call`；server 返回内容（或错误结果），host 再把它作为工具结果传回模型。典型故障：往 stdout 写日志（破坏消息流）、版本不匹配、调用没有超时而挂住，以及进程崩溃。

## 完整回答

### 时序

1. **启动：** host 派生 server 命令；stdin/stdout 承载协议消息；stderr 用于日志。
2. **初始化：** `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":…,"capabilities":…,"clientInfo":…}}`。server 用自身能力和信息响应。
3. **已初始化：** 客户端发送 `notifications/initialized` 通知（无 id，无响应）。
4. **发现：** `tools/list`（用 cursor 分页）→ 返回带 `name`、`description`、`inputSchema` 及可选注解的工具。
5. **调用：** `tools/call` 带 `{"name": …, "arguments": {…}}` → 返回带 `content` 项的结果，工具级失败时可能带 `isError: true`。
6. **通知：** 例如工具发生变化时的 `notifications/tools/list_changed`。
7. **关闭：** 关闭 stdin，终止进程。

### 错误：两类

| 类型 | 示例 | 形式 |
|------|---------|-------|
| 协议错误 | 未知方法、无效参数 | JSON-RPC `error` 对象 |
| 工具执行错误 | API 返回 404 | 正常结果，带 `isError: true` 和模型可读的消息 |

### 哪里会出错

- server 里 `print()` 到 stdout 会破坏分帧；要往 stderr 写日志。
- `tools/call` 没有超时：一个挂住的 server 会把智能体也挂住。
- schema 漂移：host 缓存了 `tools/list`，而 server 变了。
- 崩溃：检测进程退出，报告给模型，带退避地重启。

## 追问

- **L2.** 你会如何测试一个 server？*参考：* 用脚本化的 JSON-RPC 消息通过 stdio 驱动它：握手、列表、合法与非法调用；断言响应；不需要模型。
- **L3.** 换成 Streamable HTTP 有什么变化？*参考：* 请求是 HTTP POST，响应可能通过 SSE 流式返回，会话带 id，远程 server 需要授权（OAuth）和来源检查。
- **L3.** 为什么要区分协议错误和工具错误？*参考：* 工具错误应作为模型可据此行动的观察传给它；协议错误是 host 或 server 的 bug，要在代码里处理。

## 错误答案

- “模型直接和 MCP server 对话。” 是 host 的客户端在做；模型只看到转换后的工具定义和结果。
- “工具失败应该作为 JSON-RPC 错误返回。” 执行失败应作为带 `isError` 的结果返回，好让模型作出响应。
- “调试时用 print 打日志没问题。” 在 stdio 上，stdout 是协议通道。
