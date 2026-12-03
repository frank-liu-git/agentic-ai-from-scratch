---
name: mcp-client-checklist
description: >
  在智能体宿主中构建或审查 MCP 客户端：用 server/discover 做时代检测并回退到旧版 initialize
  握手，版本选择与明确的拒绝，带读取线程的请求 id，带 notifications/cancelled 的每请求超时，
  丢弃迟到响应，完整分页，把工具转换为模型格式，把工具错误、协议错误和超时映射为观察结果，
  以及干净关闭。当编写客户端、服务端连接失败，或一个坏服务端破坏智能体循环时使用。
---

# MCP 客户端清单

## 1. 连接

1. 在 `_meta` 中带上你最新版本发送 `server/discover`，并设置探测超时（0.5–3 秒）。
2. 有结果 → 现代版：选两个列表中都有的最新版本；没有 → 拒绝并附上两个列表。
3. -32022 → 现代版：从 `data.supported` 中选。
4. 其他错误或超时 → `initialize` {protocolVersion, capabilities, clientInfo}；
   检查返回的版本；发送 `notifications/initialized`。
5. 两者都不答复 → 拒绝：「answered neither server/discover nor initialize」。

## 2. 请求

唯一的 id；一个读取线程按 id 路由；每个现代请求都带 `_meta`（protocolVersion、
clientCapabilities、clientInfo）。每个请求都有超时；到期时发送 `notifications/cancelled`
并丢弃该 id，使迟到的回复被忽略。

## 3. 发现

沿着 `nextCursor` 一直读到末尾。按 `ttlMs` 缓存。把每个工具转换为模型格式，不要改动它的 schema。

## 4. 调用 → 观察结果

- `isError: true` → 工具的文本，标记为错误。
- JSON-RPC 错误 → "Tool call failed: <code> <message>"。
- 超时 → "Tool call failed: timed out after N s"。
绝不让其中任何一种从智能体循环中抛出。

## 5. 关闭

关闭 stdin，等待，然后 terminate，再 kill。

## 6. 对照测试

一个现代服务端、一个旧版服务端、一个没有共同版本的、一个从不答复的、一个分页列表、
一个慢工具、一个未知工具。

参考资料：Agentic AI from Scratch，阶段 7，第 5 课。
