# 把循环看作图

> 智能体循环就是一个有两个节点、一条条件边的图。一旦你看明白了，加一个步骤就是加一个节点。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 3 · 第 1、8、9 课
**Time:** 约 55 分钟

## 学习目标

- 把智能体循环表达成图：共享状态、返回局部更新的节点，以及选择下一步运行的边（固定的或条件的）。
- 实现一个图运行时，包含 reducer、编译时的连线检查、带扇出的超步、递归限制、检查点和中断。
- 通过添加一个节点（有据可依性检查）来扩展智能体，而不触碰循环本身。
- 把每一部分映射到 LangGraph 的 API，让第 9 阶段的框架读起来像熟悉的代码。

## 问题所在

本阶段的每一课都给循环加了点东西：停止条件、格式错误调用处理、重试、流式、中断、预算。每一样都加在 `run()` *内部*。继续下去，`run()` 就变成没人愿意碰的函数：300 行交织在一起的关注点，每个新特性都会危及其他特性。

第 9 课展示了一种出路：把控制流变成显式数据。但状态机的状态是预先固定和命名的。智能体需要更宽松的东西：「模型回复后，如果它调用了工具就去 tools，否则去 checker；checker 之后，如果答案没有依据就回到模型。」这就是图。

## 核心概念

### 三个思路

| 思路 | 本课中 | 在 LangGraph 中 |
|------|----------------|--------------|
| **状态**：每个节点共享的一个 dict | `{"messages": [...], "retries": 0}` | 带 `TypedDict` 的 `StateGraph(MyState)` |
| **节点**：返回*局部*更新的函数 | `agent(state) -> {"messages": [reply]}` | `graph.add_node("agent", fn)` |
| **Reducer**：更新如何合并进状态 | `messages` 追加；其他覆盖 | `Annotated[list, add_messages]` |
| **边**：固定的或条件的 | `add_edge("tools", "agent")`、`add_conditional_edges("agent", router, [...])` | 同名 |
| **超步**：运行所有活跃节点、合并、沿边前进 | `Compiled.stream` | Pregel 式执行 |

### 作为图的智能体循环

| 从 | 边 | 到 |
|------|------|----|
| start | 固定 | `agent` |
| `agent` | 条件：有工具调用？ | `tools` |
| `agent` | 条件：无工具调用 | `check`（没有 checker 则结束） |
| `tools` | 固定 | `agent` |
| `check` | 条件：有据可依，或重试耗尽 | 结束 |
| `check` | 条件：添加了反馈 | `agent` |

没有 `check`，这正是第 1 课的循环。有了它，你就添加了一道护栏，**而没有编辑任何一个现有节点**。

## 动手构建

```bash
cd code
python3 main.py
```

```text
  agent  assistant Everest is about 800 feet taller than K2.
  check  user      Your answer uses numbers you did not get from a tool. Look them up or compute them, then a
  check  verified=False
  agent  assistant lookup({"topic": "Mount Everest height"})
  tools  tool      8849 metres
  agent  assistant lookup({"topic": "K2 height"})
  tools  tool      8611 metres
  agent  assistant calculator({"expression": "(8849 - 8611) * 3.28084"})
  tools  tool      780.8399
  agent  assistant Everest is 238 m taller than K2: about 780.84 feet.
  check  verified=True

10 checkpoints (one per super-step); verified=True
```

脚本化模型先凭记忆作答（「about 800 feet」）。`check` 节点抓住了它并把它发回去，第二个答案就是有据可依的。

### 第 1 步：`StateGraph` 与 `compile()`

`add_node`、`add_edge`、`add_conditional_edges` 和 `set_entry` 只记录连线。`compile()` 在任何东西运行之前检查它们：入口存在、每个节点都有出边、每条边都指向真实节点、每个节点都可达。连线错误会在构建时带着消息失败，而不是在一次付费运行的中途失败。

### 第 2 步：Reducer

```python
StateGraph(reducers={"messages": append})
```

一个节点只返回它改变的东西。`merge` 应用每个键的 reducer：`messages` 用 `append`，没有 reducer 的一切都是后来写入者胜出。这就是节点保持很小的原因：`tools` 返回 `{"messages": [results]}`，不需要知道状态里还有什么。

### 第 3 步：超步、扇出和递归限制

`stream()` 以超步运行：每个活跃节点都在状态的**同一份快照**上运行，它们的更新按顺序合并，它们所有的边共同决定下一组活跃节点。路由器可以返回一个列表，扇出到并行分支。如果两个分支都通向 `join`，它只运行一次。`recursion_limit`（默认 25）就是图的 `max_steps`。

### 第 4 步：检查点与中断

每个超步后，运行时把 `(superstep, next_nodes, state)` 追加到 `checkpoints`。`compile(interrupt_before=("tools",))` 在某个节点运行前抛出 `Interrupted`，并携带状态；`invoke(state, resume_at=["tools"])` 继续。这就是第 8 课的审批流程，变成两行配置。

### 第 5 步：`check` 节点，以及真实运行发现的 bug

`check` 是一个启发式方法：如果答案中至少有一个数字以工具返回数字开头，就算有据可依。对 `llama3.2`，第一版**放过了一个凭记忆写出的答案**：

```text
  agent  assistant lookup({"topic":"K2 height in feet"})
  tools  tool      no entry for 'K2 height in feet'
  agent  assistant I was unable to find the height of K2 in feet. However, I can tell you that K2 is approxim
  check  verified=True
```

答案里 "**K2**" 中的 "2" 匹配上了工具错误消息里的 "K2"。修复方法：忽略属于单词一部分的数字，以及少于 3 位的数字。那个案例现在是一条回归测试（`test_digits_inside_words_are_not_evidence`）。修复后，同样的真实运行：

```text
  agent  assistant lookup({"topic":"K2 height in feet"})
  tools  tool      no entry for 'K2 height in feet'
  agent  assistant I was unable to find the height of K2 in feet. However, I can tell you that K2 is approxim
  check  user      Your answer uses numbers you did not get from a tool. Look them up or compute them, then a
  check  verified=False
  agent  assistant calculator({"expression":"(29,029 - 28,251)"})
  tools  tool      error: SyntaxError: leading zeros in decimal integer literals are not permitted; use an 0o
  agent  assistant It seems that the calculator tool is unable to calculate the difference in height between
  check  verified=False

8 checkpoints (one per super-step); verified=False
```

检查器抓住了那个凭记忆的答案。模型的重试用*记住的*高度计算，还带着千位分隔符，计算器拒绝了它们，运行以 unverified 结束。模型从没用更简单的主题如 "K2 height" 重新 `lookup`。`verified=False` 是诚实的结果，它在最终状态里供调用方处理。

### 运行测试

```bash
python3 -m unittest -v test_main
```

十二个测试：连线错误、reducer、未声明的路由器目标、递归限制、带共享快照和单一 join 的扇出、中断与恢复、检查点、check 节点的重试和重试限制、真实回归，以及第 1 课的普通循环。

## 实际应用

同一个智能体用 LangGraph 实现：

```python
from langgraph.graph import StateGraph, START, END, MessagesState
from langgraph.prebuilt import ToolNode, tools_condition

g = StateGraph(MessagesState)
g.add_node("agent", call_model)
g.add_node("tools", ToolNode(tools))
g.add_edge(START, "agent")
g.add_conditional_edges("agent", tools_condition)   # -> "tools" or END
g.add_edge("tools", "agent")
app = g.compile(checkpointer=memory, interrupt_before=["tools"])
```

| 本课 | LangGraph |
|-------------|-----------|
| `reducers={"messages": append}` | `MessagesState`（使用 `add_messages`，它还会按消息 id 替换） |
| `checkpoints` 列表 | `checkpointer=`（内存、SQLite、Postgres），以 `thread_id` 为键 |
| `Interrupted` + `resume_at` | `interrupt_before` / `interrupt()` + `Command(resume=...)` |
| `recursion_limit` | `config={"recursion_limit": 25}` |
| `to_mermaid` | `app.get_graph().draw_mermaid()` |

## 交付成果

`outputs/skill-loop-to-graph.md` 是一份把单体智能体循环重构成图节点的技能：它识别 `run()` 中纠缠的关注点，给每个关注点一个返回局部更新的节点，连好边，并加入编译时和递归限制测试。

## 练习

1. **简单。** 添加一个 `budget` 键和一个在 token 预算（第 11 课）耗尽时停止图的节点。
2. **中等。** 让 `tools` 把每个工具调用作为单独的并行分支运行（一个为每个调用返回一个节点的路由器）。reducer 必须改什么？
3. **中等。** 把 `checkpoints` 按 `thread_id` 持久化到 JSON 文件，并从新进程的最后一个检查点恢复运行。
4. **困难。** 把 `check` 中的数字启发式换成 LLM 裁判，用第 9 课的 `choose()` 回答 `grounded` 或 `ungrounded`。在 10 次真实运行上测量两个检查器。哪个犯错更多，是哪种错误？

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 图（Graph） | 「工作流」 | 节点加上共享状态上的边；智能体循环是最简单的环 |
| 节点（Node） | 「步骤」 | 从状态到局部更新的函数 |
| Reducer | 「合并函数」 | 一个键如何组合旧值和新值：追加、相加、覆盖 |
| 条件边（Conditional edge） | 「路由器」 | 一个根据状态命名下一个节点的函数 |
| 超步（Super-step） | 「tick」 | 一轮：在同一快照上运行每个活跃节点、合并、沿边前进 |
| 递归限制（Recursion limit） | 「最大步数」 | 对超步的上限，把环变成干净的错误 |

## 延伸阅读

- [LangGraph，底层概念](https://langchain-ai.github.io/langgraph/concepts/low_level/)
- [LangGraph，持久化与检查点器](https://langchain-ai.github.io/langgraph/concepts/persistence/)
- [Malewicz 等人，*Pregel: A System for Large-Scale Graph Processing*（2010）](https://research.google/pubs/pregel-a-system-for-large-scale-graph-processing/)
- [Anthropic，*Building Effective Agents*](https://www.anthropic.com/research/building-effective-agents)
