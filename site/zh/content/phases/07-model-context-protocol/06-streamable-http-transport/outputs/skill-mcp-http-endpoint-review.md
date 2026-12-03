---
name: mcp-http-endpoint-review
description: >
  审查或构建 Streamable HTTP MCP 端点（2026-07-28）：仅 POST 的单端点、JSON 或请求范围的 SSE
  响应、状态码（202、400、403、404、405）、镜像的 MCP-Protocol-Version、Mcp-Method、Mcp-Name 和
  Mcp-Param-* 头部（带 Base64 哨兵编码，不匹配时 -32020）、版本不支持时 -32022、关闭流即取消、
  无会话、Origin 检查、localhost 绑定，以及代理缓冲。当部署远程 MCP 服务端、把它放在网关之后，
  或调试 HTTP MCP 客户端时使用。
---

# MCP HTTP 端点审查

## 1. 端点

单一路径，仅 POST。GET/DELETE → 405。忽略 `Mcp-Session-Id` 和 `Last-Event-ID`；不创建会话。
通知 → 202，空正文。

## 2. 头部（先于一切检查）

- `MCP-Protocol-Version` 存在且等于 `_meta` 的 protocolVersion。
- `Mcp-Method` 存在且等于 `method`。
- tools/call、prompts/get 的 `Mcp-Name`（name）及 resources/read 的（uri），解码后相等。
- 参数中每个带 `x-mcp-header` 的都有匹配的 `Mcp-Param-{Name}`。
任何失败 → 400、-32020，并给出说明哪个头部的消息。

## 3. 然后

版本不支持 → 400、-32022 并带 `supported`。未知方法 → 404、-32601。普通 JSON-RPC 错误
（未知工具、参数错误）放在正常响应正文中。

## 4. 响应

快速结果用 `application/json`。耗时结果用 `text/event-stream`：只发本请求的通知（进度），
然后是响应，然后结束。发送 `X-Accel-Buffering: no`。绝不在流上发送服务端请求；改用 `input_required` 结果。

## 5. 取消

关闭的流 = 取消：停止工作，不再发送任何东西。客户端用新 id 重新发出丢失的请求。

## 6. 安全

校验 `Origin`（存在且不被允许则 403）。把本地服务端绑定到 127.0.0.1。远程服务端要做认证。
按 `Mcp-Method`／`Mcp-Name` 记录日志。

## 7. 客户端

两种内容类型都要接受；把不安全的头部值编码为 `=?base64?...?=`（看起来像哨兵的值也要）；
丢弃带有无效 `x-mcp-header` 注解的工具。

参考资料：Agentic AI from Scratch，阶段 7，第 6 课。
