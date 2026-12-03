---
name: langgraph-design
description: >
  在写代码之前先在纸上设计 LangGraph 智能体：状态键和 reducer、节点、边、中断、检查点器和递归限制。
  当有人要求用 LangGraph 构建智能体或工作流、给 LangGraph 智能体增加人工审批，或者让它可恢复时使用。
---

# 设计一个 LangGraph 智能体

先产出这五张表，再写代码。

## 1. 状态

| 键 | 类型 | Reducer | 原因 |
|-----|------|---------|-----|
| messages | list | `add_messages`（或 `operator.add`） | 节点只返回新消息 |
| … | | 覆盖（默认） | |

规则：任何被多个节点写入、或随时间增长的键，都需要 reducer。

## 2. 节点

| 节点 | 读取 | 返回（部分更新） | 有副作用？ |
|------|-------|--------------------------|---------------|

把副作用（金钱、邮件、写入）放在自己的节点里，这样你可以在它之前中断。

## 3. 边

| 从 | 到 | 条件 |
|------|----|-----------|
| START | … | 总是 |

对标准的 模型 → 工具 → 模型 循环使用 `tools_condition`。

## 4. 持久性与人工

- **检查点器：** `InMemorySaver` 只用于测试。生产环境用 SQLite 或 Postgres saver。
- **线程 ID：** 什么标识一次运行（对话、工单、作业）？
- **中断：** `interrupt_before=[node]` 用于审批；当你需要向人类提问时在节点内用 `interrupt()`；用 `invoke(None, config)` 或 `Command(resume=...)` 恢复。

## 5. 预算

- 配置中的 `recursion_limit`。不要依赖默认值（它在版本之间变过）；按最长合法路径 × 2 设置。
- 决定调用者在 `GraphRecursionError` 时看到什么。

## 然后写代码

`StateGraph(State)` → `add_node` → `add_edge` / `add_conditional_edges` →
`compile(checkpointer=..., interrupt_before=[...])`。加一个测试，用脚本化模型运行图，并断言审批前没有副作用节点运行。
