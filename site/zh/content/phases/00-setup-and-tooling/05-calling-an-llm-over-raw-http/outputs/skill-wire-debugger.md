---
name: wire-debugger
description: >
  通过重建实际 HTTP 请求并按 OpenAI 兼容或 Anthropic Messages 线缆格式检查，
  调试失败的 LLM API 调用。适用于 “roles must alternate”、“max_tokens: Field required”、
  “tool_call_id not found”、“invalid x-api-key”、意外的 400，或工具调用静默不发生等错误。
---

# Wire Debugger

## 1. 拿到真实请求

索取或捕获实际发送的 JSON body 和请求头：打开 SDK 调试日志、包裹传输层，或在发送前打印 body。密钥要脱敏。

## 2. 识别线缆格式

- `POST …/chat/completions` 带 `Authorization: Bearer` → **OpenAI 兼容**
- `POST …/messages` 带 `x-api-key` 和 `anthropic-version` → **Anthropic Messages**

## 3. 检查规则

**OpenAI 兼容**
- 工具：`{"type": "function", "function": {name, description, parameters}}`
- 助手工具调用：`tool_calls[].function.arguments` 是一个 JSON **字符串**
- 每个工具结果：`{"role": "tool", "tool_call_id": <matching id>, "content": "<string>"}`
- 每个 `tool_call_id` 都必须回应紧邻上一条助手消息中的一次调用

**Anthropic Messages**
- `max_tokens` 必填，`system` 在顶层（绝不能是一条消息）
- role 按 user/assistant 交替，第一条消息来自 user
- 助手工具调用是 `tool_use` 块，`input` 是一个**对象**
- 工具结果是 `tool_result` 块，每轮放在**一条**用户消息里，带匹配的 `tool_use_id`
- 请求头：`x-api-key` 和 `anthropic-version: 2023-06-01`

## 4. 常见修复

| 错误 | 修复 |
|-------|-----|
| roles must alternate | 合并连续的用户轮次，尤其是多个 `tool_result` 块 |
| `tool_call_id` / `tool_use_id` not found | 结果必须紧跟在发起调用的助手消息之后，且 id 原样复制 |
| `max_tokens` required | 加上它（Anthropic） |
| Anthropic 上密钥有效却报 401 | 用了 `Authorization: Bearer` 而不是 `x-api-key`，或缺少 `anthropic-version` |
| 模型从不调用工具 | body 里没有工具、包装形状错误，或模型不支持工具 |
| arguments 上 `JSONDecodeError` | 模型输出了畸形 JSON；校验它并返回一个错误观察结果 |

展示修正后的 body，解释它违反了哪条规则，并建议一个把它固定下来的测试。

参考：Agentic AI from Scratch，阶段 0，第 5 课。
