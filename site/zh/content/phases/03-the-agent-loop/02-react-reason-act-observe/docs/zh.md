# ReAct：推理、行动、观察

> 在原生工具调用出现之前，智能体只是一个提示词格式加一个解析器。把它做一次，你就能理解工具调用为你做了什么。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 3 · 第 1 课
**Time:** 约 60 分钟

## 学习目标

- 把最初的 ReAct 模式实现为文本形式：一个定义了 `Thought / Action / Action Input / Observation`（思考 / 行动 / 行动输入 / 观察）的提示词、一个解析器和一个循环。
- 解释停止序列（stop sequence）的作用，并测量没有它时会发生什么：模型会捏造自己的观察结果。
- 把格式错误变成观察，让循环继续进行。
- 对比文本 ReAct 与原生工具调用，知道什么时候仍会使用文本形式。

## 问题所在

第 1 课的循环依赖 API 的 `tool_calls` 字段：模型发出结构化调用，你的代码去运行它们。这个字段是后来才有的便利。ReAct 论文（2022）只用文本就做到了：提示词向模型展示一种格式，模型写出 `Action: lookup` 和 `Action Input: {...}`，代码再从回复中把它解析出来。

你仍然会遇到这种方式。有些模型和端点没有工具调用能力。有些框架（较老的 LangChain 智能体、许多教程）仍在使用文本 ReAct。而了解文本版本如何出问题，能让你确切看到原生工具调用为你做了什么。

它会以一种非常特定的方式出问题。模型见过成千上万个 `Action → Observation` 的例子，所以在写出一个动作之后，它会继续写下去，凭想象把观察也写了出来。然后它基于一个根本没有工具返回过的结果进行推理。

## 核心概念

### 格式

```text
Thought: what you need to do next
Action: one of [calculator, lookup]
Action Input: a JSON object with the tool's arguments
Observation: (written by your code, never by the model)
... repeat ...
Thought: I know the answer
Final Answer: the answer
```

| 行 | 由谁写 | 用途 |
|------|-----------|---------|
| `Thought:` | 模型 | 公开推理，让下一个动作以它为依据 |
| `Action:` / `Action Input:` | 模型 | 工具调用，以文本形式 |
| `Observation:` | **你的代码** | 工具的真实结果 |
| `Final Answer:` | 模型 | 结束循环 |

### 停止序列

停止序列告诉 API，一旦出现给定字符串就停止生成。使用 `stop=["\nObservation:"]` 时，模型的回复会在 `Action Input` 之后立刻结束，来不及捏造结果。这是文本 ReAct 智能体中最重要的一行。

### 原生工具调用与文本 ReAct 的对比

| | 文本 ReAct | 原生工具调用（第 1 课） |
|--|-----------|-------------------------------|
| 调用格式 | 从自由文本中解析 | 结构化的 `tool_calls` 字段 |
| 捏造的观察 | 可能；由停止序列阻止 | 不可能：该轮在调用处结束 |
| 并行调用 | 别扭 | 内置支持 |
| 适用于任何文本模型 | 是 | 需要模型和端点支持 |
| 推理可见 | 总是（`Thought:`） | 可选（调用旁的 `content`） |

## 动手构建

```bash
cd code
python3 main.py
```

```text
Question: How many times taller is the Eiffel Tower than the Statue of Liberty?

Thought: I need the height of the Eiffel Tower first.
Action: lookup
Action Input: {"topic": "Eiffel Tower height"}

Observation: 330 metres (with antennas, 2022)

Thought: Now the Statue of Liberty.
Action: lookup
Action Input: {"topic": "Statue of Liberty height"}

Observation: 93 metres (ground to torch)

Thought: Divide the two heights.
Action: calculator
Action Input: {"expression": "330 / 93"}

Observation: 3.548387

Thought: I know the answer
Final Answer: The Eiffel Tower (330 m) is about 3.5 times as tall as the Statue of Liberty (93 m).

stop: final_answer after 4 step(s); invented observations dropped: 0
```

### 第 1 步：提示词

`system_prompt()` 列出每个工具及其文档字符串，并展示确切的格式。工具列表由函数生成，因此不会过时。

### 第 2 步：解析器

`parse()` 用一个正则找到字段标签，并读取它们之间的文本。它处理代码围栏包裹的 JSON 和用反引号括起的工具名。三条规则很重要：

1. **从模型自己写的 `Observation:` 开始的一切都被丢弃**，该步会被标记为 `invented_observation`。建立在捏造结果之上的最终答案也会被忽略。
2. 没有 `Action:` 也没有 `Final Answer:` 会抛出 `ParseError`。
3. `Action Input` 必须是一个 JSON 对象。

### 第 3 步：循环

每一轮：带着停止序列调用模型、解析、运行工具，并把 `Observation: <result>` 作为 user 消息追加。`ParseError` 会变成 `Observation: error: no 'Action:' or 'Final Answer:' line found. Use the format exactly.`，循环继续，这与第 1 课的「错误即观察」规则相同。只有解析出来的部分会进入历史，捏造的部分永远不会进入。

### 第 4 步：用真实模型运行

```bash
python3 main.py --live      # llama3.2 via Ollama, temperature 0
```

在 temperature 0 下，`llama3.2` 从未调用 `lookup`：

```text
...
Action: calculator
Action Input: {"expression": "324 / 305"}

Observation: 1.062295

Thought: Since we can't have a fraction of a time, we need to round this number to a whole number.
Action: calculator
Action Input: {"expression": "round(1.062295)"}

Observation: error: ValueError: only numbers and + - * / are allowed
...
stop: max_steps after 6 step(s)
```

一次运行中有两处失败：

1. **它凭记忆作答，还混用了单位。** 324 是埃菲尔铁塔以*米*为单位的高度（2022 年加装天线前的 6 m）；305 是自由女神像以*英尺*为单位的高度。比值 1.06 毫无意义。`lookup` 工具明明就在那里。
2. **它卡住了。** 它花了四步在 `round(1.062295)`（报错）和 `1.062295`（回显）之间来回，直到 `max_steps`。第 12 课正是用这段记录作为真实的卡住轨迹。

### 第 5 步：测量停止序列

```bash
python3 main.py --trials 20     # 20 runs each way at temperature 0.8
```

| | 开启停止序列 | 关闭停止序列 |
|--|------------------|-------------------|
| 出现捏造观察的运行 | **0** | **10** |
| 使用了 `lookup` 的运行 | 13 | 12 |
| 触及 `max_steps` 的运行 | 16 | 11 |
| 被反馈的解析错误 | 15 | 8 |
| 正确答案（约 3.5 倍） | 1 | 1 |

没有停止序列时，**一半的运行**中模型写出了自己的 `Observation:`。解析器捕获并丢弃了每一条，这正是那些运行没有基于捏造数字推理的唯一原因。开启停止序列时，这种情况从未发生。

两种情况下准确率都很差：20 次中 1 次。这是这个 3B 模型的问题，不是格式的问题。它通常跳过 `lookup`，凭记住的高度计算。停止序列能防止捏造观察；但它无法让模型用好工具。（早前 10 次的一批运行在两种方式下都是 0/10，所以你的数字可能会有所不同。）

### 运行测试

```bash
python3 -m unittest -v test_main
```

十一个测试：解析器的动作、最终答案、捏造观察、代码围栏和错误路径；演示运行；作为观察的解析错误；捏造观察不进入历史；停止序列被发送；未知动作；以及生成的提示词。

## 实际应用

| 你会在哪里遇到文本 ReAct | 备注 |
|------------------------------|-------|
| LangChain `create_react_agent`（经典版） | 同样的 `Thought/Action/Action Input/Observation` 提示词和一个输出解析器 |
| smolagents `CodeAgent` | 一种变体：动作是 Python 代码块而不是 JSON，在沙箱中运行 |
| 没有工具调用能力的模型 | 基础模型和一些微调模型；停止序列至关重要 |
| 原生工具调用（OpenAI、Anthropic、Ollama） | 现代默认方式；API 返回结构化调用，并在调用处结束该轮 |

只要可用，就优先使用原生工具调用。但无论如何都要记住本课的解析器规则：模型有时仍会把调用写成文本（第 1 课第 5 步），而第 5 课会拯救它们。

## 交付成果

`outputs/skill-react-agent.md` 是一份构建或审查文本 ReAct 智能体的技能：提示词格式、停止序列、丢弃捏造观察的解析器，以及作为观察返回的格式错误。

## 练习

1. **简单。** 移除停止序列和 `parse()` 中的捏造观察检查。在 temperature 0.8 下多次运行 `--live --no-stop`。模型会拿自己捏造的结果怎么做？
2. **中等。** 在系统提示词中添加一行正确高度的提示（「heights are in metres; look them up」）。重新运行 `--trials 10`。现在它多久用一次 `lookup`？
3. **中等。** 对于单参数工具，让 `Action Input` 可以是普通字符串（`Action Input: K2 height`），映射到该工具唯一的参数。
4. **困难。** 用第 1 课的原生工具调用循环运行同一个问题 20 次。把工具使用情况、步数和准确率与本课的表格对比。

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| ReAct | 「推理 + 行动」 | 把写出来的推理与行动交错进行，每个动作之后跟着一个真实的观察 |
| 停止序列（Stop sequence） | 「停止 token」 | 一个字符串，让 API 一旦生成它便停止 |
| 捏造的观察（Invented observation） | 「幻觉出的工具结果」 | 模型自己写出的 `Observation:`，而不是等待工具返回 |
| 输出解析器（Output parser） | 「解析响应」 | 把模型的文本变成结构化动作的代码 |
| 草稿本（Scratchpad） | 「智能体记忆」 | 在 ReAct 中，不断增长的 Thought/Action/Observation 记录 |

## 延伸阅读

- [Yao 等人，*ReAct: Synergizing Reasoning and Acting in Language Models*（2022）](https://arxiv.org/abs/2210.03629)
- [OpenAI API 参考，`stop` 参数](https://platform.openai.com/docs/api-reference/chat/create)
- [Hugging Face smolagents，带代码动作的智能体](https://huggingface.co/docs/smolagents/conceptual_guides/react)
- [Wei 等人，*Chain-of-Thought Prompting Elicits Reasoning in Large Language Models*（2022）](https://arxiv.org/abs/2201.11903)
