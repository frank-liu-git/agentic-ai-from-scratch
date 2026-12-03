# 调试卡住的循环

> 卡住的智能体不会崩溃。它会礼貌地一遍遍做同样的无用功，直到预算耗尽。说出模式，然后干预。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 3 · 第 1–11 课
**Time:** 约 45 分钟

## 学习目标

- 识别卡住或失败运行的五种形态：重复调用、振荡、连续错误、没有进展、过早停止。
- 实现读取记录的检测器，报告哪里出了问题、在哪一步，并给出建议的修复。
- 用一套检测器读取多种格式的轨迹（原生工具调用和文本 ReAct）。
- 构建一个在运行中干预的看门狗：先给出具体的提醒，然后强制给出答案。

## 问题所在

第 2 课的真实运行问 `llama3.2` 埃菲尔铁塔比自由女神像高多少倍。它一直跑到 `max_steps` 也没给出答案，用光了每一步。没有东西崩溃，没有东西记录错误，步数预算尽到了职责。但你从 `stop: max_steps` 里学到的只是它*失败*了，而不是*为什么*。

手工读轨迹能告诉你原因，但在长运行里这要花些时间。你想让计算机来读：「第 2–5 步在 `round(1.062295)`（错误）和 `1.062295`（回显）之间交替」。你还想让循环自己注意到，这样它能在第 6 步之前而不是之后介入。

## 核心概念

### 五种模式

| 模式 | 看起来像 | 通常原因 | 干预 |
|---------|-------------------|-------------|--------------|
| **重复调用（Repeated call）** | 相同工具、相同参数，3 次以上 | 模型期待不同的结果；或忘了它已经问过 | 「结果不会变。用它，或者回答。」 |
| **振荡（Oscillation）** | A、B、A、B | 尝试修复、撤销、再尝试 | 展示两个结果；让它决定 |
| **连续错误（Error streak）** | 每次调用都失败，连续 3 步以上 | 模型不理解工具的契约 | 指向错误：它说明了*什么*是被允许的 |
| **没有进展（No progress）** | 相同的成功结果反复出现 | 重新获取它已有的东西 | 「你已经有了那个。回答。」 |
| **过早停止（Premature stop）** | 最终的「答案」是写成文本的工具调用 | 模型把调用写进了 `content`（第 5 课） | 不是卡住：挽救该调用 |

### 检测、提醒，然后强制

看门狗在每一步后运行检测器：

1. **第一次检测：** 追加一条*具体的*提醒作为 user 消息。具体很重要：「你重复了 `calculator(round(...))`，且每次都以同样方式失败」胜过「请试试别的」。
2. **提醒之后：** 每一步若重复了之前的调用或彻底失败，就是一次 strike。超过 `patience` 次 strike 后，**拿走工具**：最后一次不带工具的模型调用，要求给出答案。

强制的答案可能不完整或未经核实。它仍然比 `max_steps` 加什么都没有好，而且运行会记录它是被强制的。

## 动手构建

```bash
cd code
python3 main.py
```

一个不断调用 `round()` 的脚本化模型，而计算器不支持它：

```text
without watchdog:
  -> calculator({"expression": "round(330 / 93, 2)"})
  <- error: ValueError: only numbers and + - * / are allowed
  ... the same call 5 more times ...
  stop: max_steps after 6 steps; interventions: -

diagnosis:
  step  3  error_streak    3 steps in a row failed; most common: 'error: ValueError: only numbers and + - * / are allowed' x3
           fix: The model doesn't understand the tool's contract. Make the error say what IS allowed, with an example.
  step  4  repeated_call   calculator({"expression": "round(330 / 93, 2)"}) called 3 times
           fix: Tell the model the result won't change, and what to do instead.
```

注意 `repeated_call` 在第 4 步而不是第 3 步触发：第 2 步发送的是 `round(330/93, 2)`，没有空格，是一个不同的字符串。练习 1 修复了这一点。

有了看门狗，同一个卡住的模型在第 3 步收到提醒，无视它，攒了两次 strike，然后被强制作答：

```text
  [watchdog] Your last calls all failed with the same kind of error. Read the error: it says what is al
  -> calculator({"expression": "round(330 / 93, 2)"})
  <- error: ValueError: only numbers and + - * / are allowed
  -> calculator({"expression": "round(330 / 93, 2)"})
  <- error: ValueError: only numbers and + - * / are allowed
  [watchdog] Stop using tools. Give your final answer now, using what you know.
  answer: 330 / 93 is about 3.55.
  stop: forced_answer after 6 steps; interventions: ['error_streak', 'forced_answer']
```

而一个听劝的模型在一次提醒后就修正了调用（`330 / 93`），并在 5 步内完成。

### 第 1 步：`steps()` 规范化记录

它把记录按模型步骤分组：每条 assistant 消息的调用（工具名加规范化的 JSON 参数）以及回应它们的结果，通过 `tool_call_id` 匹配。每个检测器都只针对这一种形态工作。

### 第 2 步：检测器

每个检测器都是一个小函数，返回 `Finding(kind, step, evidence, fix)`。它们彼此独立，所以你可以添加自己的检测器（练习 3）而不触碰其他检测器。`diagnose()` 运行所有检测器，并按步骤排序发现项。

### 第 3 步：读取真实轨迹

`stuck_trace.json` 是第 2 课在撰写本课时保存的真实 `llama3.2` 运行。它是 ReAct 文本格式（`Action:` / `Observation:`），不是原生工具调用。`from_react()` 转换它，这样同一套检测器就能读取：

```bash
python3 main.py diagnose stuck_trace.json
```

```text
  step  5  oscillation     alternating calculator({"expression": "round(1.062295)"}) and calculator({"expression": "1.062295"})
           fix: The model keeps retrying the same pair of calls. Show it both results side by side and ask it to decide.
  step  5  no_progress     the same result '1.062295' came back 3 times
           fix: The model already has this. Tell it so, and ask for the answer.
```

这正是发生的事：它用记住的高度（还混了单位）算了一个比值，然后花了四步试图用计算器没有的函数给它取整。一个诊断工具只有能读取你实际拥有的轨迹才有用。转换成一种内部形态，让每个检测器都保持简单。

### 第 4 步：真实模型到底做了什么

用**原生**工具调用对 `llama3.2` 运行同样的计算器任务（9 次运行，temperature 0.8，无看门狗），它从未循环：

| 任务 | 运行次数 | 发生了什么 |
|------|------|---------------|
| 2 的平方根，保留 3 位小数 | 3 | 3 次都把工具调用写成文本然后停止（`text_tool_call`） |
| 330 / 93，保留 2 位小数 | 3 | 1 次文本工具调用；2 次调用一次，然后自己回答「3.55」 |
| 2,340 的 15%，取整 | 3 | 3 次都调用一次，然后不重试就回答 |

用这个小模型，常见的失败是**过早放弃**，而不是循环：4 次运行以写成文本的调用停止，5 次在调用一次工具后就用自己的算术作答。第 11 课展示了一个可能的原因：在第一个工具结果之后，`llama3.2` 的聊天模板不再向它展示工具定义。文本格式的 ReAct 运行会循环，而原生工具调用则早早退出。你的检测器必须覆盖两者，这就是为什么 `text_tool_call` 在列表里，即使严格说它不算「卡住」。

### 运行测试

```bash
python3 -m unittest -v test_main
```

十二个测试：每个检测器的正例和反例、ReAct 适配器和对真实轨迹的诊断，以及看门狗的三种结果（提醒奏效、提醒后强制、patience）。

## 实际应用

| 工具 | 它如何帮助处理卡住的循环 |
|------|-------------------------------|
| LangGraph | `recursion_limit` 抛出 `GraphRecursionError`；检查点历史展示出环 |
| OpenAI Agents SDK | `max_turns` 抛出 `MaxTurnsExceeded`；轨迹展示每一轮 |
| LangSmith / Langfuse / Phoenix | 轨迹查看器；按步数或重复工具 span 过滤运行 |
| Claude Code、Codex | 编码智能体用 hook 和循环检测器来停止重复同一个失败命令 |

大多数框架给你硬性停止（步数限制）和轨迹。检测器和「先提醒后强制」的策略通常要你自己写。

## 交付成果

`outputs/skill-stuck-loop-doctor.md` 是一份技能，它读取任意常见格式的智能体记录，运行五个检测器，用步骤编号解释每个发现项，并对工具、提示词或循环提出修复建议。

## 练习

1. **简单。** 比较调用前先规范化计算器表达式（去掉空格），让 `round(330/93, 2)` 和 `round(330 / 93, 2)` 算作同一次调用。哪个测试会变化？
2. **中等。** 让连续错误的提醒引用真实的错误和工具的描述，而不是一句固定句子。真实模型更常恢复吗？
3. **中等。** 添加一个**上下文膨胀**检测器：当某条观察超过记录字符数的 30% 时警告（第 11 课）。
4. **困难。** 对第 2 课的 ReAct 循环实时运行看门狗（改造循环，让它每步调用 `diagnose(from_react(...))`）。提醒能打破 `round()` 振荡吗？

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 卡住的循环（Stuck loop） | 「它在转圈」 | 一个不断行动却没有朝答案取得进展的运行 |
| 振荡（Oscillation） | 「反复横跳」 | 在两个动作之间交替，常常是一次尝试和一次撤销 |
| 看门狗（Watchdog） | 「循环检测器」 | 监视每一步并在出现卡住模式时介入的代码 |
| 提醒（Nudge） | 「提示」 | 一条具体的消息，告诉模型它陷入了什么模式以及该改做什么 |
| 强制答案（Forced answer） | 「收尾」 | 最后一次不提供工具的模型调用，因此它必须作答 |

## 延伸阅读

- [Anthropic，*Building Effective Agents*：停止条件与护栏](https://www.anthropic.com/research/building-effective-agents)
- [LangGraph，递归限制](https://langchain-ai.github.io/langgraph/how-tos/recursion-limit/)
- [OpenAI Agents SDK，运行智能体（max_turns）](https://openai.github.io/openai-agents-python/running_agents/)
- [Shinn 等人，*Reflexion: Language Agents with Verbal Reinforcement Learning*（2023）](https://arxiv.org/abs/2303.11366)
