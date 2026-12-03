# 检索作为一种工具

> 一条流水线每次都用用户原话搜索一次。带搜索工具的智能体决定是否搜索、用学到的东西再搜一次，并在工具说什么都没匹配到时说「没有记载」。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 5 · 第 1、5 课；阶段 2 · 第 6 课；阶段 3 · 第 1 课
**Time:** 约 45 分钟

## 学习目标

- 在第 3 阶段的智能体循环里把检索变成工具（`search_docs`、`read_doc`）。
- 设计一个供模型阅读的搜索工具：id、分数、短文本，以及明确的「没有超过阈值的结果」消息。
- 在闲聊、单跳、多跳和没有记载的问题上，对比「总是检索」的流水线与智能体。
- 解释智能体为灵活性付出的代价：模型调用、延迟，以及一种新的失败方式（该搜的时候不搜）。

## 问题所在

第 1 课的流水线只有一种固定形状：用问题搜索，从最高块回答。这种形状对真实助手的大部分对话都是错的：

| 用户说 | 流水线做 | 应该做 |
|-----------|---------------|-----------|
| 「Thanks, that's all!」 | 搜索手册，用休假政策回答 | 说不客气 |
| 「Who would stand in for the payments escalation contact?」 | 搜一次；找到 Dana，永远找不到 Dana 的副手 | 搜索、读名字、再搜一次 |
| 「Is there a student discount on kettles?」 | 用水壶保修回答 | 说没有记载 |

第 5 课用查询变换修复了其中一些，但仍是在固定流水线里。更通用的修复是不在代码里决定检索步骤，让模型来决定，把检索作为它的工具之一。这正是人们通常说的**智能体 RAG**。

## 核心概念

### 循环中的检索

第 3 阶段的智能体循环，加上两个工具：

| 工具 | 参数 | 返回 |
|------|-----------|---------|
| `search_docs` | `query`、可选 `k` | `[id] (score) text` 行，或「No results above 0.35 (best was 0.26)...」 |
| `read_doc` | `doc` | 整篇文档，当一块不够时 |

模型选择查询（它自己的改写，第 5 课），读结果，然后决定：回答、用新词再搜、读整篇文档，或说没有记载。

### 给模型而不是人看的搜索工具

| 设计选择 | 为什么 |
|---------------|-----|
| 块 id 放在方括号里 | 模型可以引用它们，你可以核对引用 |
| 显示分数 | 模型能看到弱匹配就是弱匹配 |
| 一个阈值，加明确的「no results」消息 | 「没有相关内容」变成它可据以行动的观察，而不是三条它觉得必须用的不相关块 |
| 短片段，更多用 `read_doc` | 结果塞得进上下文（第 2 阶段 · 第 9 课） |
| 错误作为字符串 | 坏 id 是要修正的东西，不是崩溃（第 2 阶段 · 第 5 课） |

### 流水线与智能体

| | 流水线 | 带检索工具的智能体 |
|---|----------|---------------------------|
| 每个问题的模型调用 | 1 | 每步 1 次：单次搜索 2 次，两跳问题 3 次 |
| 延迟 | 可预测 | 随步数变化 |
| 闲聊 | 照样搜索 | 可以跳过 |
| 多跳 | 失败 | 可以串联搜索 |
| 新的失败 | | 该搜时不搜；绕圈搜索 |

## 动手构建

```bash
cd code
python3 main.py
```

```text
[small talk] Thanks, that's all!
  pipeline WRONG  searches=1  context= 184 chars  Full-time employees get 25 days of paid leave per year. [leave.md#0]
  agent    right  searches=0  context=   0 chars  You're welcome! Anything else about the handbook?

[single hop] How many days of paid leave do I get?
  pipeline right  searches=1  context= 190 chars  Full-time employees get 25 days of paid leave per year. [leave.md#0]
  agent    right  searches=1  context=  75 chars  Full-time employees get 25 days of paid leave per year. [leave.md#0]
           calls: search_docs('How many days of paid leave do I get')

[multi-hop] Who would stand in for the payments escalation contact?
  pipeline WRONG  searches=1  context= 266 chars  The escalation contact for the payments team is Dana Okafor. [oncall.m
  agent    right  searches=2  context= 267 chars  Dana Okafor leads the payments team, and the deputy of Dana Okafor is 
           calls: search_docs('Who would stand in for the payments escalation contact') -> search_docs('deputy of Dana Okafor')

[not documented] Is there a student discount on kettles?
  pipeline WRONG  searches=1  context= 193 chars  Kettles carry a two-year warranty. [warranty.md#0]
  agent    right  searches=1  context=  83 chars  That isn't documented in the handbook.
           calls: search_docs('Is there a student discount on kettles')
```

离线智能体是 `scripted()`，一个确定性策略，像使用工具的模型那样读消息：闲聊跳过搜索，用问题搜索，当问题问谁接替某人时用找到的名字追问，工具报告无结果时说「没有记载」，否则从最高结果回答。说清它的局限：追问规则是针对这类问题写的。决定*何时*需要追问搜索，正是真实模型必须做的判断，而实时运行测试它。

智能体在单跳和没有记载的问题上上下文更小：阈值丢弃了弱结果，所以它读一行而不是三行。

### 第 1 步：`search_docs()`

给每个块打分，保留分数至少为 `min_score` 的前 `k` 个，并格式化成模型可读的形式。当没有通过的，它会说明并报告最高分，这样模型（以及你，在日志里）能看到它有多接近。

### 第 2 步：`agent()`

第 3 阶段循环：调用模型；如果它返回工具调用，就运行并追加结果；在它回答后或 `max_steps` 后停止。未知工具作为错误字符串回来。它记录每次调用，以及模型读了多少字符的工具输出。

### 第 3 步：`pipeline()`

第 1 课的四行版，用同样的 `search_docs` 但不设阈值，这样比较只关乎谁做决定。

### 第 4 步：用真实模型

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_MODEL=llama3.2       # needs native tool calling
python3 main.py --live
```

在 calls 行里检查四件事：它在 "Thanks" 上跳过搜索了吗？它写的查询是什么（你的话还是它自己的）？在多跳问题上，它用名字做第二次搜索，还是只回答「Dana Okafor」？在折扣问题上，它相信「No results」，还是用常识回答？小模型常常在第二和第四项失败；那就是上表里的新失败模式。

### 运行测试

```bash
python3 -m unittest -v test_main
```

八个测试：搜索输出格式、无结果消息、`read_doc`、未知工具作为观察、步数限制、智能体与流水线的正确性、每种案例的搜索次数，以及使用第一次结果的第二次查询。

## 实际应用

| 工具 | 检索作为工具 |
|------|---------------------|
| OpenAI Agents SDK / Responses API | 对向量存储的 `FileSearchTool`；你自己的函数工具 |
| Anthropic | 你自己的 `search` 工具；带引用的搜索结果内容块 |
| LangGraph | 带检索器工具的 `create_react_agent`；智能体 RAG 教程 |
| LlamaIndex | `QueryEngineTool` 把 query engine 包装给智能体 |
| MCP | 检索服务把搜索暴露为任何 MCP 客户端都能调用的工具（第 7 阶段） |

## 交付成果

`outputs/skill-retrieval-tool.md` 是一份把检索暴露给智能体的技能：工具 schema 和描述、带 id 和分数的模型可读结果、带明确无结果消息的阈值、读取更多的工具、步数上限，以及针对闲聊、多跳和没有记载问题的测试。

## 练习

1. **简单。** 在 `search_docs` 里设 `min_score=0`。脚本化智能体现在对折扣问题答什么？真实模型会怎么做？
2. **中等。** 给 `search_docs` 加一个 `filters` 参数（如 `{"doc": "teams.md"}`）并在 schema 里描述它。实时模型会用它吗？
3. **中等。** 让智能体引用它使用的每个块 id，并写一个检查，确认每个引用的 id 都是本次运行中某个工具调用实际返回的。
4. **困难。** 加一个答案需要三跳的问题。运行 `--live` 十次并统计：答对、早早放弃、绕圈搜索直到步数上限。把「你可以搜索多次」加进工具描述而不是系统提示词时，会有什么变化？

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 智能体 RAG（Agentic RAG） | 「带智能体的 RAG」 | 把检索作为工具提供，由模型决定何时搜、搜什么 |
| 检索工具（Retrieval tool） | 「搜索函数」 | 接收查询、返回带分数、可引用、为模型格式化结果的工具 |
| 无结果观察（No-results observation） | 「空结果」 | 一条明确说明没有东西超过阈值的消息，让模型能说「没有记载」 |
| 追问搜索（Follow-up search） | 「第二跳」 | 用早前搜索返回的内容写出的新查询 |
| 总是检索的流水线（Always-retrieve pipeline） | 「朴素 RAG」 | 不管什么问题都每次搜一次的代码 |

## 延伸阅读

- [Yao 等人，ReAct: Synergizing Reasoning and Acting in Language Models（2022）](https://arxiv.org/abs/2210.03629)
- [Asai 等人，Self-RAG: Learning to Retrieve, Generate, and Critique through Self-Reflection（2023）](https://arxiv.org/abs/2310.11511)
- [Singh 等人，Agentic Retrieval-Augmented Generation: A Survey on Agentic RAG（2025）](https://arxiv.org/abs/2501.09136)
- [LangGraph，智能体 RAG 教程](https://langchain-ai.github.io/langgraph/tutorials/rag/langgraph_agentic_rag/)
