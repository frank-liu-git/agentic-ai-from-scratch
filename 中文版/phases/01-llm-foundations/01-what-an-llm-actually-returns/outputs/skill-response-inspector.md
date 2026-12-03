---
name: response-inspector
description: >
  审计调用 LLM API 的代码中被忽略的响应字段：未检查的停止原因（把截断当作已完成的答案）、
  模型调用工具时的空 content、被丢弃的 token usage，以及服务商特有的字段名。添加一个带
  truncated 标志的归一化响应类型。当回复有时被截断、为空或成本未知时使用。
---

# 响应检查器（Response Inspector）

## 1. 找出每一个调用点

列出代码中读取模型响应的所有位置。对每一处，记下它读取了哪些字段。

## 2. 标记问题

- 只读取文本（`choices[0].message.content`、`content[0].text`）。
- 从不检查停止原因。`length` / `max_tokens` 停止意味着文本不完整。
- 假定 content 是字符串；在工具调用时它可能是 null（OpenAI）或被拆成多个块（Anthropic）。
- 丢弃 `usage` / `prompt_eval_count`。
- 从回复里解析 JSON，却不检查它是否被截断。

## 3. 修复

引入一个归一化类型：text、stop_reason（stop | length | tool_calls | content_filter）、
input_tokens、output_tokens、tool_calls，以及可选的 token logprobs。映射各服务商的字段名：
end_turn/stop_sequence -> stop；max_tokens -> length；tool_use -> tool_calls。
遇到 `length`：继续生成或用更大的上限重试，绝不当作最终答案使用。每次调用都记录 usage。

## 4. 可选：置信度

在支持的地方请求 logprobs，并标记关键 token 概率低于约 60% 的答案。请记住，
高概率并不等于正确。

参考：Agentic AI from Scratch，阶段 1，第 1 课。
