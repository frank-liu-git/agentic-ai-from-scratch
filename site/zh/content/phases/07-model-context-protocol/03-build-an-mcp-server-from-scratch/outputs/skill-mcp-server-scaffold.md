---
name: mcp-server-scaffold
description: >
  构建或审查 MCP 服务端：从带类型的函数注册工具并生成 JSON Schema，在处理程序运行前校验参数，
  三路错误区分（工具和校验失败用 isError 结果，崩溃用通用消息且 traceback 写到 stderr，无法处理的
  请求用 JSON-RPC 错误），注解，带 outputSchema 的 structuredContent，确定性的分页列举，_meta 与
  版本检查，以及 stdio 卫生。当编写新的 MCP 服务端，或现有服务端让模型困惑、泄露内部信息、
  破坏客户端时使用。
---

# MCP 服务端脚手架

## 1. 从函数注册工具

每个工具一个带类型的函数。从签名生成 `inputSchema`（或使用 SDK 的装饰器）；显式添加约束
（`minLength`、`maximum`、`enum`）。遇到不支持的类型时在启动时失败。
名称：1–128 个 `[A-Za-z0-9_.-]` 字符，且唯一。

## 2. 为模型而描述

描述要说明它做什么、何时使用、返回什么。错误要说明下一步做什么
（「没有 id 为 'n9' 的笔记；search_notes 会列出 id」）。

## 3. 先校验

在处理程序之前根据 schema 校验参数。把每个问题连同其路径作为 `isError: true` 结果返回。
对象上使用 `additionalProperties: false`。

## 4. 区分错误

- 模型可以据以行动的工具失败 → 抛出 ToolError → `isError: true` 附带消息。
- 意外异常 → `isError: true`，通用消息；traceback 写到 stderr。
- 未知工具、未知方法、缺失 `_meta`、版本不支持 → JSON-RPC 错误。

## 5. 结果

始终包含文本内容。如果输出是数据，加上 `outputSchema` 和 `structuredContent`，并检查它们匹配。
每个结果都有 `resultType` 和 `_meta` 中的 serverInfo。

## 6. 列举

确定性顺序；`ttlMs` 与 `cacheScope`；不透明游标；用 -32602 拒绝坏游标。

## 7. 注解

如实设置 `readOnlyHint`、`destructiveHint`、`idempotentHint`、`openWorldHint`。记住宿主把它们
当作不可信的提示。

## 8. stdio 卫生

stdout 上只有协议消息，每条消息后 flush；日志写到 stderr；stdin 关闭时干净退出。

参考资料：Agentic AI from Scratch，阶段 7，第 3 课。
