# 为行动构建思维链

> 要求模型在每次工具调用前写一行推理：约束条件，以及做出的选择。然后不要信任那行推理。用行动去核对推理，再用约束条件去核对行动。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 3 · 第 2 课和第 4 课
**Time:** 约 40 分钟

## 学习目标

- 通过系统提示词在每次工具调用前添加一行 `Thought:`，并从模型的消息中解析出来。
- 用代码检查推理与行动是否一致（推理是否点明了调用所作用的对象），以及行动是否符合任务约束。
- 让思考内容不出现在给用户的回复中，并衡量其成本。
- 运行一次真实实验，对比「直接行动」与「先思考再行动」，而不是凭空假设答案。

## 问题所在

「预订到达时间早于 10:00 的最便宜的里昂—巴黎火车票。」搜索返回三趟列车。最便宜的是 39 欧元的 T3，但它 10:25 才到达。一个直接从搜索结果跳到 `book()` 的模型，往往会抓住最便宜的那一趟，因为「最便宜」是请求中最显眼的词。约束条件就摆在那里，只是没有被应用。

思维链提示（Chain-of-thought prompting，Wei 等人，2022）表明，把中间步骤写出来可以提升多步推理能力。ReAct（阶段 3 · 第 2 课）将这一思路应用到智能体上：在每次行动前先思考。有两点较少被提及。第一，思考是文本，行动是单独的输出；没有任何机制强制二者一致。第二，思考每一步都要消耗 token 并增加延迟，它是否划算取决于模型和任务。这需要通过测量来发现。

## 核心概念

### 直接行动，还是先思考后行动

| 风格 | 每次工具调用前模型会写 | 典型失败模式 |
|------|------------------------|--------------|
| **行动（Act）** | 什么都不写 | 只应用最显眼的标准，忽略其他标准 |
| **思考（Think）** | `Thought: <constraints>; <candidates>; <choice and why>` | 更慢；而且行动仍可能与思考不一致 |

如今许多推理模型在回答前会进行内部思考（第 9 课）。本课关注的是你可以用提示词控制的、显式可见的版本：它适用于任何模型，并且可检查。

### 三项检查，用代码实现

| 检查 | 问题 | 能发现什么 |
|------|------|------------|
| **约束检查** | 预订的火车是否满足约束条件？ | 被忽略的约束 |
| **正确性** | 它是满足条件的最佳选择吗？ | 有效但次优的选择 |
| **一致性** | 最后一条思考是否点明了被预订的火车？ | 推理正确，行动错误 |

一致性检查刻意做得很简单：思考中最后提到的列车 id 必须就是调用中的 id。这是一种启发式方法（一条以「不要 T3」结尾的思考会骗过它），但它足够廉价，可以在每一步都运行。

### 思考是给智能体和你自己看的

思考内容属于轨迹（Phase 0 · 第 7 课），当出现问题时，它们可以解释决策。它们不属于给用户的回复。检查项 `leaked` 会标记出包含「Thought:」的回复。

## 动手构建

```bash
cd code
python3 main.py
```

```text
style: act
  task 1: booked T3 (best T2)  correct=False  meets constraints=False  thought matches action=None  thought chars=0  thoughts leaked to user=False
  task 2: booked T5 (best T5)  correct=True  meets constraints=True  thought matches action=None  thought chars=0  thoughts leaked to user=False
  task 3: booked T8 (best T7)  correct=False  meets constraints=False  thought matches action=None  thought chars=0  thoughts leaked to user=False

style: think
  task 1: booked T2 (best T2)  correct=True  meets constraints=True  thought matches action=True  thought chars=116  thoughts leaked to user=False
  task 2: booked T5 (best T5)  correct=True  meets constraints=True  thought matches action=True  thought chars=78  thoughts leaked to user=False
  task 3: booked T6 (best T7)  correct=False  meets constraints=True  thought matches action=False  thought chars=113  thoughts leaked to user=False
```

离线对话记录是手工构造的（`STAND_INS`），目的是让每种结果各出现一次；它们并不是对任何模型的测量结果。但评判它们的检查是真实的。

- **行动（Act）** 预订了最便宜的火车，并在任务 1 和任务 3 中忽略了约束条件。约束检查把这两次都抓了出来。
- **思考（Think）** 正确完成了任务 1 和任务 2，代价是每次预订约 100 个字符的思考内容。
- **任务 3，思考风格：** 思考正确地缩小到 T6 和 T7 并选择了 T7，但调用却预订了 T6。T6 满足所有约束，因此约束检查放行了它。只有一致性检查注意到行动没有遵循推理。没有它，表面合理的推理会让错误的预订看起来有理有据。

### 第 1 步：`run()`

一个普通的工具循环（搜索、预订、回复），同时收集每一条 `Thought:` 行、记录预订了什么，并在 `book()` 发生的那一刻，将最后一条思考中的最后一个列车 id 与预订的 id 进行比较。然后它会根据约束条件以及在代码中计算出的正确答案 `best()` 对预订结果打分。

### 第 2 步：提示词

`SYSTEM["think"]` 要求在每次工具调用前写一行以「Thought:」开头的内容，点明约束条件和所选的 id，并告诉模型不要把思考放进回复中。明确要求写出 id，正是一致性检查得以实现的前提。

### 第 3 步：运行实验

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_MODEL=llama3.2
python3 main.py --live 5
```

两种风格，三个任务，每个任务在 temperature 0.7 下运行五次。按风格统计：正确预订数、违反约束数、思考与行动不一致数、思考长度、泄漏次数。先预测一下：对你的模型来说，思考对任务 1 有帮助吗？在任务 2 这种没什么可推理的场景下，它是不是只是白白消耗 token？小模型有时会把思考*写在回复内部*，或者干脆跳过；计数器会把这两种情况都显示出来。

### 运行测试

```bash
python3 -m unittest -v test_main
```

七个测试：每个任务的最佳火车、约束检查、直接行动忽略约束、思考风格抓住失误、思考产生字符开销但未泄漏、泄漏检测，以及未知列车为无效。

## 应用场景

| 工具 | 行动前的推理 |
|------|--------------|
| ReAct 提示词 | 文本中的 `Thought: / Action: / Observation:`（阶段 3 · 第 2 课） |
| 原生工具调用 | 推理写在助手的 `content` 中，与 `tool_calls` 并列，就像本课这样 |
| Anthropic 扩展思考、OpenAI 推理模型 | 模型在工具调用前进行内部推理；你看到的是摘要，或什么也看不到（第 9 课） |
| 结构化输出 | 工具参数中的 `reason` 字段，由 schema 校验 |

## 交付成果

`outputs/skill-reasoned-actions.md` 是一项技能，它为智能体的工具调用添加显式推理：提示词契约、思考解析、代码中的思考—行动一致性与约束检查、将思考保留在轨迹中而不进入回复，以及一次「直接行动 vs. 思考」的对比实验。

## 练习

1. **简单。** 增加第四个任务，其中没有有效的火车（要求 06:00 前到达）。智能体应该怎么做？添加一项检查，检测「在没有有效选项时仍然预订了某趟车」。
2. **中等。** 将推理移入工具调用：给 `book` 添加一个必填的 `reason` 参数。一致性检查是更容易写还是更难写？
3. **中等。** 让一致性检查更严格：思考中排除掉的每一个列车 id 都不能是最终预订的那一趟。哪些思考表述会让它失效？
4. **困难。** 运行 `--live 20`，按风格计算带 95% 区间的准确率（阶段 5 · 第 10 课的自举法同样适用于 0/1 结果）。对你的模型来说，这个差异是真实的吗？

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| 思维链（Chain-of-thought） | 「让它想一想」 | 提示模型在答案或行动之前写出中间推理 |
| 思考—行动一致性 | 「它是否言行一致」 | 显式推理所点明的选择是否与工具调用做出的选择相同 |
| 约束检查 | 「校验」 | 用代码检验行动是否满足任务要求 |
| 思考泄漏 | 「把思考过程展示给用户」 | 内部推理出现在面向用户的回复中 |
| 推理成本 | 「思考 token」 | 每一步花在思考上的额外输出 token 和延迟 |

## 延伸阅读

- [Wei 等人，Chain-of-Thought Prompting Elicits Reasoning in Large Language Models（2022）](https://arxiv.org/abs/2201.11903)
- [Yao 等人，ReAct: Synergizing Reasoning and Acting in Language Models（2022）](https://arxiv.org/abs/2210.03629)
- [Turpin 等人，Language Models Don't Always Say What They Think（2023）](https://arxiv.org/abs/2305.04388)
- [Lanham 等人，Measuring Faithfulness in Chain-of-Thought Reasoning（2023）](https://arxiv.org/abs/2307.13702)
