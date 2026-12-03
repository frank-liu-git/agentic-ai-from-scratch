# LlamaIndex 智能体

> LlamaIndex 最初是一个数据框架，它的智能体也体现了这一点：你把每个索引包装成查询引擎，把每个查询引擎包装成工具，让智能体选择要问哪个知识库。问题隐藏在工具内部。每次查询引擎调用本身都是一次检索—综合的模型调用，所以一次「工具调用」的成本可能相当于一个智能体步骤。

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库；可选的 `with_llamaindex.py` 需要 `llama-index-core`）
**Prerequisites:** 阶段 9 · 同样的循环，十个框架；阶段 5 · 检索作为工具；阶段 3 · ReAct：推理、行动、观察
**Time:** 约 45 分钟

## 学习目标

- 构建索引 → 查询引擎 → 工具 → 智能体这一栈，并解释每一层增加了什么。
- 实现一个文本 ReAct 解析器，把解析错误作为观察反馈回去，而且绝不对模型输出做 `eval`。
- 统计一个查询引擎工具隐藏的模型调用，并决定何时改为返回原始分块。
- 用脚本化的 `CustomLLM` 在真正的 LlamaIndex 上运行同一个智能体。

## 问题

你公司的 HR 政策在一个地方，IT 政策在另一个地方，产品 wiki 在第三个地方。一个大的向量索引把它们混在一起，所以「我有多少天假？」检索到的是笔记本更换规则。你想要一个知道该问哪个知识库、并能把答案与计算结合起来的智能体。

这是 LlamaIndex 的主场：索引作为工具。但当你看账单时，一个三步的智能体运行进行了四次模型调用，没人能解释第四次。它藏在查询引擎里。

## 概念

| 层 | 做什么 | 模型调用 |
|-------|--------------|-------------|
| 索引 | 存储分块；为查询检索 top-k | 0（向量索引还要加嵌入） |
| 查询引擎 | 检索，然后让模型根据分块回答 | **每次查询 1 次** |
| `QueryEngineTool` | 把查询引擎作为带名称和描述的工具暴露 | 与引擎相同 |
| `FunctionTool` | 暴露一个 Python 函数；schema 来自签名 | 0 |
| 智能体（`ReActAgent`、`FunctionAgent`） | 逐步选择工具 | 每步 1 次 |

**ReAct 文本协议。** LlamaIndex 的 `ReActAgent` 不需要原生函数调用。它在提示中描述工具并解析回复：

| 模型写 | 智能体做 |
|--------------|------------|
| `Thought: …` `Action: hr_policies` `Action Input: {"input": "…"}` | 运行工具，追加 `Observation: …` |
| `Thought: …` `Answer: …` | 返回答案 |
| 其他任何内容 | 追加 `Observation: Error: Could not parse…` 并再次询问 |

`FunctionAgent` 是面向具备原生工具调用能力的模型的替代方案：无需解析文本格式，因此格式失败更少。

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：一个索引和一个查询引擎

`KeywordIndex` 是对句子的 BM25（阶段 5 · 混合搜索）。`QueryEngine.query()` 检索 top-k 分块，并用一个仿照 LlamaIndex 默认提示的综合提示把它们发给模型：

```text
Context information is below.
---------------------
source: hr/leave.md

Employees get 24 vacation days per year.
...
---------------------
Given the context information and not prior knowledge, answer the query.
Query: annual vacation days
Answer:
```

如果没有检索到任何内容，它返回 `Empty Response` 而不调用模型。

### 第 2 步：工具

```python
query_engine_tool(hr, "hr_policies", "HR policies: vacation, sick leave, benefits.")
function_tool(subtract)          # schema from subtract(a: int, b: int) -> int
```

工具描述就是路由信号。「HR policies: vacation, sick leave, benefits」告诉智能体何时选择这个知识库。

### 第 3 步：安全地解析 ReAct

```python
try:
    args = json.loads(raw.group(1))
except json.JSONDecodeError:
    args = ast.literal_eval(raw.group(1))    # literals only: never runs code
```

模型常写 Python 风格的字典（`{'a': 24}`）。`ast.literal_eval` 接受这些，但拒绝任何非纯字面量的东西，所以 `{__import__('os')}` 会失败。一个测试恰好检查了这一点。这里绝不要用 `eval`。

### 第 4 步：运行它

```text
hr_policies({"input": "annual vacation days"}) -> Employees get 24 vacation days per year.
subtract({"a": 24, "b": 9}) -> 15
answer: You have 15 vacation days left (24 per year, 9 used). Source: hr/leave.md

model calls: 4 (3 agent steps + 1 inside the hr_policies query engine)
sources retrieved by hr_policies: ['hr/leave.md', 'hr/leave.md']
```

三个智能体步骤，四次模型调用。多出来的一次是查询引擎根据检索到的分块写出「Employees get 24 vacation days per year.」

### 第 5 步：真正的库

`with_llamaindex.py` 用 `llama-index-core` 0.14.26 运行同一个问题：一个 `SummaryIndex` 包装在 `QueryEngineTool` 中，一个用于 `subtract` 的 `FunctionTool`，以及一个 `ReActAgent`，全部由脚本化的 `CustomLLM` 驱动。它也进行了 **4 次模型调用**并给出相同答案。从该次运行捕获的查询引擎提示：

```text
Context information is below.
---------------------
source: hr/leave.md

Employees get 24 vacation days per year. Unused days expire in March. Sick leave is separate and unlimited with a doctor's note.
---------------------
Given the context information and not prior knowledge, answer the query.
Query: annual vacation days
Answer:
```

真正的 ReAct 系统提示（同样捕获到了）把每个工具列为 `> Tool Name: … Tool Description: … Tool Args: {JSON schema}`，并把工具结果作为 `user: Observation: …` 反馈回来，形态与我们的相同。

### 运行测试

```bash
python3 -m unittest -v
```

## 使用它

| 需求 | LlamaIndex |
|------|------------|
| 在知识库之间路由 | 每个索引一个 `QueryEngineTool`，描述要精准 |
| 避免隐藏的综合调用 | 用 `FunctionTool`（或检索器工具）返回检索到的分块，让智能体综合一次 |
| 具备原生工具调用的模型 | `FunctionAgent` |
| 不具备的模型 | `ReActAgent` |
| 多个带交接的智能体 | 带 `can_handoff_to` 的 `AgentWorkflow` |
| 类型化最终答案 | 智能体上的 `output_cls=` |
| 工具很多 | `tool_retriever` 为每一步挑选子集 |

## 交付它

`outputs/skill-llamaindex-agent-design.md` 是一项设计 LlamaIndex 智能体的技能：每个知识库一个工具，带路由质量的描述，根据调用预算在查询引擎工具和原始检索工具之间选择，以及一个统计模型调用的脚本化 LLM 测试。

## 练习

1. **简单。** 问「如果我丢了笔记本怎么办？」智能体该选哪个工具？写出脚本并检查 `hr.last_sources` 保持为空。
2. **中等。** 增加一个 `retrieve_hr` 工具，返回带来源的原始分块而非综合答案。统计演示问题的模型调用数。
3. **中等。** 给两个政策工具都加上含糊描述「Company policies」。用真实模型运行 10 个问题，统计错误路由决策。
4. **困难。** 为原生工具调用格式实现 `FunctionAgent`（阶段 2），并用小型本地模型比较它与 `ReActAgent` 的解析失败率。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 查询引擎 | 「RAG 流水线（RAG pipeline）」 | 检索 top-k 分块，然后一次模型调用根据它们回答 |
| `QueryEngineTool` | 「索引作为工具（index as a tool）」 | 通过名称和描述向智能体暴露的查询引擎 |
| 综合 | 「响应生成（response generation）」 | 根据检索到的分块写出答案的那次模型调用 |
| ReAct 格式 | 「Thought/Action/Observation」 | 无原生函数调用时使用工具的文本协议 |
| 观察 | 「工具结果（tool result）」 | 工具运行或解析失败后追加到记录中的文本 |

## 延伸阅读

- [LlamaIndex：智能体](https://docs.llamaindex.ai/en/stable/module_guides/deploying/agents/)
- [LlamaIndex：工具](https://docs.llamaindex.ai/en/stable/module_guides/deploying/agents/tools/)
- [LlamaIndex：多智能体工作流](https://docs.llamaindex.ai/en/stable/understanding/agent/multi_agent/)
- [LlamaIndex：查询引擎](https://docs.llamaindex.ai/en/stable/module_guides/deploying/query_engine/)
- [Yao 等，ReAct（2022）](https://arxiv.org/abs/2210.03629)
