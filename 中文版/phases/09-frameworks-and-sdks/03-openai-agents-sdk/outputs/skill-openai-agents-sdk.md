---
name: openai-agents-sdk
description: >
  设计和搭建一个基于 OpenAI Agents SDK 的应用：智能体、工具、交接与智能体作为工具的对比、护栏、
  类型化输出、轮次预算，以及用 ScriptedModel 做离线测试。当有人要求用 Agents SDK 构建多智能体应用、
  增加交接或护栏，或者在没有 API 密钥的情况下测试 Agents SDK 应用时使用。
---

# OpenAI Agents SDK 应用设计

## 1. 智能体表

| 智能体 | 指令（一行） | 工具 | 交接给 | output_type |
|-------|-------------------------|-------|-------------|-------------|

对智能体之间的每条边决定：
- **交接**：如果目标应该接手对话并回答用户。
- **智能体作为工具**（`agent.as_tool(...)`）：如果调用者应保持掌控并使用结果。

## 2. 护栏

| 护栏 | 输入还是输出 | 检查 | 阻塞式？ |
|-----------|-----------------|-------|-----------|

输入护栏默认 `run_in_parallel=True`：模型调用同时开始。当检查必须先完成（成本或安全）时用 `run_in_parallel=False`。

## 3. 契约

- 把每个 `output_type` 定义为 Pydantic `BaseModel`。其他类型（dataclass、列表、基本类型）会被包裹在 `response` 键下。
- 在 `Runner.run` 上显式设置 `max_turns`（默认 10）。捕获 `MaxTurnsExceeded`。
- 决定调用者在 `ModelBehaviorError` 和熔断异常时该做什么。

## 4. 追踪

追踪默认开启并导出到 OpenAI。如果数据必须留在你的基础设施上，禁用它（`set_tracing_disabled(True)`）或添加你自己的处理器。

## 5. 测试（无需 API 密钥）

对每条路径写一个测试，给每个智能体一个 `agents.testing.ScriptedModel`，带上 `function_call(...)` 和 `assistant_message(...)` 步骤，运行 `Runner.run_sync`，并断言：`last_agent`、发起的工具调用、解析后的 `final_output`，以及触发的护栏会抛异常。
