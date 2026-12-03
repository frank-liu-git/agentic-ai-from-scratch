---
name: stdio-wire-debugging
description: >
  调试使用 stdio 传输的 MCP 服务端：捕获原始 JSON-RPC 对话记录，逐行分类，检查换行帧格式以及
  stdout 是否只承载协议消息，解码 JSON-RPC 与 MCP 错误码，检查 _meta 和版本，并找出由未答复的
  id、阻塞的处理程序、缺失的 flush 或被忽略的取消所导致的卡死。当宿主显示服务端失败、工具始终
  不出现、调用挂起或连接断开时使用。
---

# stdio 线路调试

## 1. 捕获对话记录

在录制包装器（或 MCP Inspector）下运行服务端，保留三条流：客户端→服务端、服务端→客户端、
服务端 stderr。为每一行加上时间戳。

## 2. 检查 stdout

每一行 stdout 都必须能解析为 JSON，并分类为响应、错误或通知。任何其他行（调试打印、进度条、
警告、横幅）都是 bug：把它移到 stderr。

## 3. 检查帧格式

每条消息一行，以 `\n` 结尾，UTF-8。不要把美化打印的 JSON 跨成多行。不要批处理（JSON 数组）。
服务端在每条消息后都要 flush。

## 4. 解码错误

- -32700 该行不是 JSON；-32600 不是有效的 JSON-RPC 消息（id 为 null、jsonrpc 错误）。
- -32601 方法未实现；检查服务端的能力。
- -32602 参数错误：缺失 `_meta` 的 protocolVersion/clientCapabilities、未知工具、错误的参数。
- -32022 版本不支持：读取 `data.supported`，用其中之一重试。
- -32603 服务端崩溃：读取 stderr。

## 5. 找出卡死

列出没有响应的请求 id。对每一个：处理程序是否阻塞了读取线程？服务端是否 flush 了？
它是否收到了取消并（正确地）保持沉默？客户端是否有超时？

## 6. 关闭

关闭 stdin 应使服务端以退出码 0 退出。如果没有，查找非守护线程。

参考资料：Agentic AI from Scratch，阶段 7，第 2 课。
