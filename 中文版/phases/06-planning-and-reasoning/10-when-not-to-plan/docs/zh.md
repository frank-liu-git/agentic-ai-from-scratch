# 何时不该规划

> 本阶段的每一项技术都要消耗调用、延迟和代码。大多数请求根本不需要它们。把每个任务路由到能够完成它的最轻量方法，并写下理由。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 6 · 第 2 课和第 7 课
**Time:** 约 30 分钟

## 学习目标

- 用少数几个属性描述任务：是否需要工具、步骤数、路径是否事先已知、是否不可逆、是否可检查。
- 实现一个路由器，挑选最轻量的适用方法（直接回答、单次工具调用、ReAct 循环、先规划后执行，加上批准），并给出明确理由。
- 统计一组混合任务中每种方法的模型调用次数，并进行同类比较。
- 认识两种相反的错误：给只需要一次调用的任务做规划，以及给路径无法事先知道的任务做规划。

## 问题所在

学了九课的规划、分解、搜索、反思和验证之后，你很想把这一切都放在每个请求之前。用户问「列表和元组有什么区别？」，智能体却写了一份计划，执行这个一步计划，然后反思它。两三次模型调用、好几秒，只为了一个一次调用就能给出的答案。

相反的错误同样常见。「为什么从今天早上开始结账变慢了？」无法预先规划：第二步取决于第一步发现了什么。在查看任何数据之前写下的固定计划，只是多了几个步骤的猜测。

Anthropic 关于构建智能体的指南也表达了同样的观点：从能奏效的最简单的东西开始，一次调用或一个固定工作流，只有当任务确实需要时才加入智能体循环。

## 核心概念

### 五个属性

| 属性 | 问题 |
|------|------|
| **需要工具** | 模型能否仅凭请求本身回答？ |
| **步骤** | 一个好的解法需要多少次工具调用？ |
| **路径已知** | 你能在看到任何结果之前把步骤写下来吗？ |
| **不可逆** | 是否有某一步会发送、付款、删除或发布？ |
| **可检查** | 结果能否用代码验证？ |

### 路由规则

| 如果 | 方法 | 调用次数 |
|------|------|----------|
| 不需要工具 | 直接回答 | 1 |
| 一次工具调用 | 单次工具调用 | 2 |
| 路径事先未知 | ReAct 循环（阶段 3） | 步数 + 1 |
| 路径已知 | 先规划后执行（第 2 课） | 2 + 修复 |
| ……且不可逆 | ……加上运行前的校验与批准 | 2 + 一次人工 |
| ……且可检查 | 验证结果（第 7 课），而不是增加推理 | — |

顺序很重要：「路径未知」优先于「不可逆」。你无法批准一份写不出来的计划；带有风险步骤的探索性任务，需要在循环内部对这些步骤进行批准（阶段 2 · 第 8 课）。

## 动手构建

```bash
cd code
python3 main.py
```

```text
direct answer                What's the difference between a list and a tuple in Python?
                             - no tools needed: one model call
single tool call             What's the weather in Lisbon right now?
                             - one tool call: no loop, no plan
plan-and-execute             Convert this CSV of 200 rows to JSON and validate it against the schema.
                             - the steps are known in advance: plan once, execute without a call per step
                             - results are checkable: verify instead of adding reasoning (Lesson 7)
react loop                   Why is the checkout service slow since this morning?
                             - each result decides the next step: a fixed plan would be wrong
plan-and-execute + approval  Release version 1.5 and announce it.
                             - the steps are known in advance: plan once, execute without a call per step
                             - irreversible steps: validate the plan and get approval before running it
                             - results are checkable: verify instead of adding reasoning (Lesson 7)
plan-and-execute + approval  Find a meeting slot for five people across three time zones and send the invite.
                             - the steps are known in advance: plan once, execute without a call per step
                             - irreversible steps: validate the plan and get approval before running it
                             - results are checkable: verify instead of adding reasoning (Lesson 7)
direct answer                Summarise this pasted email in two sentences.
                             - no tools needed: one model call
react loop                   Research three vector databases and compare them on filtering and pricing.
                             - each result decides the next step: a fixed plan would be wrong

model calls per task                                        routed  always react  always plan
What's the difference between a list and a tuple in Pyth         1             1            2
What's the weather in Lisbon right now?                          2             2            2
Convert this CSV of 200 rows to JSON and validate it aga         2             3            2
Why is the checkout service slow since this morning?             7             7        wrong
Release version 1.5 and announce it.                             2             7            2
Find a meeting slot for five people across three time zo         2             4            2
Summarise this pasted email in two sentences.                    1             1            2
Research three vector databases and compare them on filt        10            10        wrong
total, all 8 tasks                                              27            35            -
total, the 6 tasks a fixed plan can do                          10            18           12
```

任务属性是人工标注的；调用次数假设每次运行都按计划进行（没有修复、重试或重新规划，否则每一列都会增加）。

- **路由**处理全部八个任务用了 27 次调用；**始终 ReAct** 用了 35 次，主要是把调用花在那些步骤事先已知的任务上，每步一次（发布：7 次而不是 2 次）。
- **始终规划**无法完成其中两个任务：调查和研究没有可知的路径。在它能完成的六个任务上，它用了 12 次调用，而路由用了 10 次，因为即使没什么可规划的它也会规划（Python 问题和邮件总结）。
- 每条路由都附带理由。当任务被错误路由时，理由会告诉你哪个属性被标错了。

### 第 1 步：`Task`

五个字段。难的是 `path_known`：「你能在看到任何结果之前把步骤写下来吗？」发布、迁移和填表：能。调试、研究以及任何以「为什么」开头的事情：通常不能。

### 第 2 步：`route()`

按顺序排列的五条规则，每条一行，每条返回一个理由。它们本来就是拿来争论的。你的产品可能需要第六条（例如「延迟预算低于 2 秒 → 只允许直接回答或单次工具调用」）。

### 第 3 步：`compare()`

一个任务中每种方法的调用次数，方法无法完成任务处为 `None`。输出的最后一行进行同类比较：只比较每种方法都能完成的任务。

### 第 4 步：让模型标注任务

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_MODEL=llama3.2
python3 main.py --live
```

模型把每个请求的属性标注为 JSON，同样的规则据此路由。输出会标出它的路由与人工标注不同的地方。哪个属性它最常搞错？路由器的好坏取决于它的标注，而 `path_known` 是最难仅凭请求判断的。

### 运行测试

```bash
python3 -m unittest -v test_main
```

六个测试：每条路由规则、每条路由的理由、路径未知优先于不可逆、每种方法的调用次数、不可能的计划被标记，以及总数。

## 应用场景

| 模式 | 适用场景 |
|------|----------|
| 单次 LLM 调用 | 从请求或提供的上下文中回答 |
| 提示链／工作流 | 固定的步骤序列，每步一次调用；无循环（Anthropic，《Building effective agents》） |
| 路由 | 分类器按请求选择工作流或模型，就像本课这样 |
| 智能体循环 | 开放式任务，每个结果决定下一步 |
| 先规划后执行 | 已知的多步骤路径；行动前校验并批准 |

## 交付成果

`outputs/skill-approach-router.md` 是一项技能，它为智能体产品中的每类任务选择最轻量的方法：标注任务属性，按明确规则路由并给出理由，进行同类调用次数对比，并按出错的属性复查错误路由。

## 练习

1. **简单。** 添加一个任务：「取消我下午 3 点的会议。」你会如何标注它，它会路由到哪里？
2. **中等。** 增加一条延迟规则：如果用户在聊天界面等待且任务不可逆，就把方法限制在 3 次模型调用以内。哪些任务会改变，它们失去了什么？
3. **中等。** 把修复和重新规划计入统计（例如 30% 的计划需要一次修复，20% 的运行需要一次重新规划）。总数会改变排名吗？
4. **困难。** 从一个你熟悉的产品中收集 30 个真实请求。人工标注、路由，然后运行 `--live` 标注。报告每个属性的一致率，以及每次不一致的调用成本。

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| 路由 | 「分诊」 | 根据请求的属性为每个请求选择方法（或模型） |
| 已知路径 | 「可预测任务」 | 在看到任何中间结果之前就能写下步骤 |
| 规划税 | 「开销」 | 为不需要规划的任务做规划所花的额外调用和延迟 |
| 工作流 | 「流水线」 | 代码中定义的固定步骤序列，不由模型选择 |
| 最轻量的适用方法 | 「保持简单」 | 真正能完成任务的最便宜的方法 |

## 延伸阅读

- [Anthropic，Building effective agents](https://www.anthropic.com/engineering/building-effective-agents)
- [Kapoor 等人，AI Agents That Matter（2024）](https://arxiv.org/abs/2407.01502)
- [OpenAI，A practical guide to building agents](https://cdn.openai.com/business-guides-and-resources/a-practical-guide-to-building-agents.pdf)
