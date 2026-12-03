# LangGraph：状态图（State Graphs）

> LangGraph 就是你阶段 3 的循环画成图。节点返回部分状态，reducer 合并它，条件边决定接下来运行什么，检查点器（checkpointer）在每一步之后保存状态。这些检查点带来暂停等待人工审批、崩溃后恢复和时间旅行。亲手构建这四个部分，这个库就不再神奇。

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库；可选的 `with_langgraph.py` 需要 `langgraph`）
**Prerequisites:** 阶段 9 · 同样的循环，十个框架；阶段 3 · 把循环看作图；阶段 3 · 中断与恢复
**Time:** 约 60 分钟

## 学习目标

- 实现一个状态图，包含节点、reducer、条件边和递归限制。
- 解释为什么需要 reducer，以及没有它会出什么问题。
- 加入检查点器，用 `interrupt_before` 让智能体暂停等待人工审批，然后从全新的进程恢复它。
- 把同一个智能体移植到真正的 `langgraph` 库并匹配其行为。

## 问题

你的智能体发放退款。法务说没有人工批准不得退款。在普通的 while 循环中，这意味着让一个线程阻塞在 `input()` 上，而人类去吃午饭了；如果进程重启，你会丢失对话和完成一半的任务。

你需要的是一个状态在每一步之后都被保存的智能体，它能在命名点停下、等待数小时，并在另一台机器上像什么都没发生一样继续。这正是 LangGraph 所围绕的问题，而且值得看看核心用了多少代码。

## 概念

| 部分 | 是什么 | 本课中 |
|------|------------|----------------|
| **状态（State）** | 每个节点读取的一个 dict | `{"messages": [...]}` |
| **节点（Node）** | 一个函数 `state -> partial update` | `model`、`tools` |
| **Reducer** | 更新如何合并到某个键 | `operator.add` 追加消息；默认覆盖 |
| **边（Edge）** | 接下来运行什么，固定的或计算出来的 | `tools_condition` 路由到 `tools` 或 `END` |
| **检查点器** | 按线程在每一步后保存状态 + 下一个节点 | `MemorySaver` |
| **中断（Interrupt）** | 在某节点前停下、返回、稍后恢复 | `interrupt_before=("tools",)` |

智能体图：

| 从 | 到 | 何时 |
|------|----|------|
| `START` | `model` | 总是 |
| `model` | `tools` | 最后一条消息带工具调用 |
| `model` | `END` | 不带 |
| `tools` | `model` | 总是 |

**为什么需要 reducer？** 节点只返回它们改动的东西。如果 `tools` 返回 `{"messages": [tool_result]}` 而该键只是被覆盖，你就删掉了整个对话。每个键配一个 reducer 就能说「追加」。在真正的 LangGraph 中，你用 `Annotated[list, operator.add]` 或内置的 `add_messages` 来挂载它。当两个节点在同一步并行运行时，reducer 也是它们更新合并的方式。

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：用 reducer 合并更新

```python
def _merge(self, state, update):
    merged = dict(state)
    for key, value in (update or {}).items():
        reducer = self.graph.reducers.get(key)
        merged[key] = reducer(merged[key], value) if reducer and key in merged else value
    return merged
```

### 第 2 步：运行直到 END，带预算

```python
while node != END:
    if node in self.interrupt_before and not resuming:
        return state                                  # paused
    if step >= limit:
        raise GraphRecursionError(...)
    state = self._merge(state, self.graph.nodes[node](state))
    step += 1
    node = self.graph.edges[node](state)
    self._save(thread, Checkpoint(step, state, node))
```

每一步都保存状态和下一个节点。我们的默认预算是 25 步。真正的 LangGraph 在达到 `recursion_limit` 时也会抛出 `GraphRecursionError`，但默认值在版本之间变过：1.2.24 默认是 10,007 步，而旧版本用 25。请自己设置，而不是相信默认值。

### 第 3 步：恢复

`invoke(None, config)` 加载该线程最新的检查点，并从它的 `next` 节点继续。因为检查点持有一切，图对象可以是全新的，在其他进程中构建。其中一个测试证明了这一点。

### 第 4 步：智能体

```python
g = StateGraph(reducers={"messages": operator.add})
g.add_node("model", model).add_node("tools", tools)
g.add_edge(START, "model")
g.add_conditional_edges("model", tools_condition)
g.add_edge("tools", "model")
agent = g.compile(checkpointer, interrupt_before=("tools",))
```

### 第 5 步：运行它

```text
paused before 'tools': lookup_order({"order_id": "A-1001"})
  human: approve
paused before 'tools': issue_refund({"order_id": "A-1001", "amount": 79.0})
  human: approve
answer: Done: I refunded $79.00 for your headphones (order A-1001).

checkpoints saved for thread 'customer-42': 5
  step 1: 2 messages, next -> tools
  step 2: 3 messages, next -> model
  step 3: 4 messages, next -> tools
  step 4: 5 messages, next -> model
  step 5: 6 messages, next -> __end__
```

智能体在每批工具前都暂停了。在真实应用中，你应该只在危险的那个之前中断（练习 2），或者在工具节点内部调用 LangGraph 的 `interrupt()`，带着要给人类的问题暂停。

### 第 6 步：真正的库

`with_langgraph.py` 用 `langgraph` 构建同一个智能体。形态几乎相同：一个带 `Annotated[list, operator.add]` 的 `TypedDict` 状态、`add_node`、`add_edge`、`add_conditional_edges`，以及 `compile(checkpointer=InMemorySaver(), interrupt_before=["tools"])`。配置键变成了 `{"configurable": {"thread_id": ...}}`。用 `langgraph` 1.2.24 运行：

```text
paused before ('tools',): lookup_order({"order_id": "A-1001"})
paused before ('tools',): issue_refund({"order_id": "A-1001", "amount": 79.0})
answer: Done: I refunded $79.00 for your headphones (order A-1001).
checkpoints saved: 7
```

相同的暂停，相同的答案。LangGraph 比我们多保存两个检查点：step −1 保存原始输入，step 0 保存 `START` 应用后的状态。它的 `get_state(cfg).next` 是一个元组，因为同一步可以有多个节点运行。

### 运行测试

```bash
python3 -m unittest -v
```

测试覆盖 reducer、路由、递归限制、拒绝没有出边的节点、审批门控（第二次批准前不退款），以及从新图对象恢复。

## 使用它

| 我们的版本 | LangGraph | 备注 |
|-------------|-----------|-------|
| `StateGraph(reducers=...)` | 带 `Annotated` reducer 的 `StateGraph(StateTypedDict)` | `add_messages` 还按消息 ID 合并 |
| `tools_condition` | `langgraph.prebuilt.tools_condition` | 相同的路由规则 |
| 手写的 `tools` 节点 | `ToolNode(tools)` | 运行调用、捕获错误 |
| `MemorySaver` | `InMemorySaver`、SQLite 和 Postgres savers | 生产环境选一个持久的 |
| `interrupt_before` | `interrupt_before`、`interrupt_after`、`interrupt()` + `Command(resume=...)` | `interrupt()` 在节点内部带负载暂停 |
| `recursion_limit` | 配置中的 `recursion_limit` | 1.2.24 默认 10,007（旧版 25）：显式设置 |
| 每步一个节点 | supersteps：每步并行多个节点 | reducer 合并它们的更新 |

当你需要持久状态、人在回路的暂停，或对多步工作流的显式控制时，使用 LangGraph。如果你只有一个运行几秒的智能体，阶段 3 的循环要学的东西更少、要调试的东西也更少。

## 交付它

`outputs/skill-langgraph-design.md` 是一项设计 LangGraph 智能体的技能：在写代码前列出状态键及其 reducer、把节点和边画成表格、选择中断位置、选择检查点器，并设置递归限制。

## 练习

1. **简单。** 让 `interrupt_before` 只在待执行调用是 `issue_refund` 时暂停。（提示：把 `tools` 拆成 `safe_tools` 和 `refund_tool` 节点，并在它们之间路由。）
2. **中等。** 增加 `interrupt_after` 选项，用它让人类在工具运行前编辑模型的消息。
3. **中等。** 写一个 `JsonFileSaver`，按线程把检查点追加到文件，然后在两次批准之间杀掉进程并恢复。
4. **困难。** 支持并行分支：让一条边返回一个节点列表，在同一步运行它们，并用 reducer 合并它们的更新。展示没有 reducer 时 `messages` 会怎样。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 状态图 | 「智能体工作流（agent workflow）」 | 返回部分状态的节点，加上选择下一个节点的边 |
| Reducer | 「带注解的状态（annotated state）」 | 把节点的更新合并进一个状态键的函数 |
| 条件边 | 「路由器（router）」 | 从状态到下一个节点名的函数 |
| 检查点器 | 「持久化（persistence）」 | 按线程存储每一步后的状态和下一个节点 |
| 线程 | 「对话 ID（conversation id）」 | 把一次运行的检查点归为一组的键 |
| 中断 | 「人在回路（human in the loop）」 | 在某节点前（或内部）停下，让人查看，然后恢复 |

## 延伸阅读

- [LangGraph 文档](https://langchain-ai.github.io/langgraph/)
- [LangGraph 概念：底层（状态、reducer、边）](https://langchain-ai.github.io/langgraph/concepts/low_level/)
- [LangGraph 概念：持久化](https://langchain-ai.github.io/langgraph/concepts/persistence/)
- [LangGraph 概念：人在回路](https://langchain-ai.github.io/langgraph/concepts/human_in_the_loop/)
- [Malewicz 等，Pregel：大规模图处理系统（2010）](https://dl.acm.org/doi/10.1145/1807167.1807184)，LangGraph supersteps 背后的模型
