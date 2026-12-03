---
name: provider-tool-adapter
description: >
  为智能体加入提供商中立的工具层：ToolSpec / ToolCall / ToolResult 类型，以及每个提供商（OpenAI、Anthropic、
  Gemini、Ollama 或其他）一个实现声明、解析和结果处理的适配器，并处理各提供商的陷阱（JSON 字符串参数、
  null 内容、混合内容块、分组结果、缺失 id、仅限对象的响应、不支持的 schema 关键字）。
  当为智能体加入第二个提供商、备用模型或本地模型时使用。
---

# 提供商工具适配器

## 1. 中性类型

ToolSpec(name, description, parameters) · ToolCall(id, name, arguments: dict) · ToolResult(call, content,
is_error)。工具、调度器和循环只使用这些。

## 2. 每个提供商：三个方法

- `tools(specs)`：提供商的声明格式；剥离它拒绝的 schema 关键字（复制，不要修改原对象）。
- `parse(response)`：文本、调用（解析 JSON 字符串参数；缺失时生成 id），以及要原样追加的助手原始消息。
- `results(results)`：提供商的结果格式（每次调用一条工具消息；或一条包含所有 tool_result 块的用户消息；
  或带对象响应的 functionResponse parts）。携带错误标志。

## 3. 用记录响应测试

为每个提供商存一份真实响应（工具调用、文本 + 工具调用、两次调用）。断言每个适配器都解析出相同的中性调用，
并产生有效的结果消息。在切换流量前，为每个提供商运行一次实时往返。

参考：Agentic AI from Scratch，阶段 2，课程 10。
