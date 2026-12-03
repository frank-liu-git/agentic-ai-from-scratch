---
name: agent-tracing
description: >
  为智能体添加 OpenTelemetry 追踪：智能体、模型和工具 span 的名称与 GenAI 语义约定属性、错误状态、向工具和服务的 traceparent 传播、内容捕获策略，以及导出器。当有人要求给智能体添加可观测性／追踪、跨服务调试智能体运行，或把智能体追踪发往 Langfuse、Phoenix、Jaeger 等时使用。
---

# 用 OpenTelemetry 追踪智能体

## 1. Span

| 操作 | Span 名称 | 类型 | 属性 |
|-----------|-----------|------|------------|
| 智能体运行 | `invoke_agent {name}` | INTERNAL | gen_ai.operation.name、gen_ai.agent.name、gen_ai.conversation.id |
| 模型调用 | `chat {model}` | CLIENT | gen_ai.provider.name、gen_ai.request.model、gen_ai.usage.input_tokens、gen_ai.usage.output_tokens、gen_ai.response.finish_reasons |
| 工具调用 | `execute_tool {tool}` | INTERNAL | gen_ai.tool.name、gen_ai.tool.call.id |
| 检索 | `retrieval {source}` | CLIENT | gen_ai.operation.name=retrieval、结果数量 |

固定你遵循的语义约定版本；GenAI 名称仍在演进。

## 2. 错误

在 span 上记录异常（事件 + ERROR 状态），同时仍把它们作为观察结果返回给模型。
当智能体因预算而停止时，把智能体 span 标为 ERROR。

## 3. 传播

在每个对外调用（HTTP、MCP、A2A）中注入 `traceparent`；在你自己的服务中提取它，
让它们的 span 加入追踪。

## 4. 内容策略

默认关闭。若启用：限定哪些环境、擦除规则、保留期、谁可以看。

## 5. 导出

开发：控制台或内存。生产：OTLP 到收集器，再到你选择的后端。
量大时采样，但保留 100% 的错误追踪。

## 6. 检查

跑一个任务并确认：端到端一个 trace ID、token 总数相符、失败的工具调用连同错误可见。
