---
name: trace-reader
description: >
  读取 Agent 追踪（JSONL span、OpenTelemetry 导出，或框架的追踪视图）并解释发生了什么：
  时间和 token 花在哪了、哪些工具失败了、Agent 是否陷入循环或重复自己，以及错误答案最可能的根本原因。
  当 Agent 运行缓慢、昂贵、出错或卡住时使用。
---

# Trace Reader

## 1. 加载

接受 JSONL（每行一个 span，含 `name`、`span_id`、`parent_id`、`start`、`end`、`status`、`attributes`、`events`）或 OTLP JSON 导出。从 `parent_id` 重建树。`gen_ai.operation.name` 为 `chat`、`execute_tool` 和 `invoke_agent` 的 span 分别是模型调用、工具调用和 Agent 运行。

## 2. 汇总

- 整次运行：总时长、模型与工具调用次数、总输入/输出 token、错误。
- **时间：** 最慢的 5 个 span，以及模型时间与工具时间的对比。
- **Token：** 按顺序列出每次模型调用的输入 token。标出持续增长（历史膨胀）和任何单次 2 倍以上的跳变（一大块工具结果被塞进上下文）。
- **失败：** 每个 `status: error` 的 span，连同它的异常事件，以及 Agent 接下来做了什么。

## 3. 寻找 Agent 特有的异味

| 异味 | 追踪中的信号 |
|-------|---------------------|
| 循环 / 卡住 | 同一个工具带同样的参数出现 3 次以上 |
| 忽略失败 | 一个报错的工具后面跟着一个假定它成功的答案 |
| 提前停止 | `finish_reasons: ["stop"]`，但内容里是工具形状的 JSON |
| 成本失控 | 输入 token 每步增长却没有压缩 |
| “并行”工作被串行化 | 兄弟 span 在时间上从不重叠 |

## 4. 报告

给出这次运行的简短时间线（每步一行）、一两句话说明根本原因，以及一个具体的修复。如果有对应的 Agentic AI from Scratch 课程就链接过去：Agent 循环看 Phase 3，上下文增长看 Phase 4，评测看 Phase 11。

绝不打印你在追踪里找到的机密。指出它们本应在哪里被脱敏。

参考：Agentic AI from Scratch，阶段 0，第 7 课。
