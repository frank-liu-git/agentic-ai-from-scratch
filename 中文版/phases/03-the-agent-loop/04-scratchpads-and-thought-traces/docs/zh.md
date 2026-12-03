# 草稿本与思维轨迹

> 推理是给智能体和你自己看的。用户得到的是答案。决定每个想法放在哪里，并检查模型是否真能用它。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 3 · 第 1–3 课
**Time:** 约 40 分钟

## 学习目标

- 说出智能体推理可以存放的三个地方：内联想法、`think` 工具，以及固定的笔记草稿本。
- 把仅供开发者查看的思维轨迹与面向用户的答案分开，并在展示前剥离推理标签。
- 在旧消息被裁剪后仍保留重要事实，方法是把笔记固定（pin）到提示词中。
- 衡量模型是否真的使用了这些工具，并在它没有使用时找出原因。

## 问题所在

在 ReAct（第 2 课）中，每一步都以写下的 `Thought:` 开始。原生工具调用并不要求这样：模型可以直接从问题跳到工具调用，没有任何可见的推理。这很高效，但你失去了两样东西。模型失去了规划的地方（「我需要两个高度，然后求差，再换算成英尺」）。你也失去了它*为什么*那样做的记录，而一旦出错，这正是你所需要的。

相反的失败同样常见：推理泄漏进答案。用户提问，得到的回复却是「<thinking>Round to the nearest foot.</thinking> Everest is about 781 ft taller」。

而长运行还有第三个问题。第 11 课会裁剪旧消息以节省 token。如果珠峰高度是在第 2 步查到的，而第 2 步已被裁掉，智能体就忘了它，会再去查一次，或者更糟，去猜。

## 核心概念

### 推理的三个存放位置

| 位置 | 方式 | 能经受裁剪？ | 用户可见？ |
|-------|-----|-------------------|---------------|
| **内联（Inline）** | 模型写在工具调用旁 `content` 中的文本 | 仅当该消息被保留时 | 否（进入轨迹） |
| **think 工具** | `think(thought)`，一个什么都不做、返回 "ok" 的工具 | 仅当该消息被保留时 | 否 |
| **草稿本笔记** | `note(key, value)`，每轮都固定到系统提示词中 | **是** | 否 |

`think` 工具的思路来自 Anthropic 的工程博客：给模型一个明确、廉价的地方，在工具调用之间停下来推理，在需要遵循策略的长工具链中效果最好。

### 两类受众

| 受众 | 得到 | 方式 |
|----------|------|-----|
| 用户 | 答案 | `for_user()` 剥离 `<thinking>…</thinking>` 并整理空白 |
| 开发者 | 每个想法，带步骤编号和来源 | `Scratchpad.trace`：`Thought(step, source, text)` 的列表 |

## 动手构建

```bash
cd code
python3 main.py
```

```text
thought trace (for developers):
  step 1  think   I need both heights in metres, the difference, then convert to feet.
  step 2  inline  Looking up Everest first.
  step 7  think   238 m difference; 780.84 ft. Plausible: about a quarter km.
  step 8  tag     Round to the nearest foot.

pinned notes: {'everest_m': '8849', 'k2_m': '8611'}

answer (for the user): Everest is about **781 ft** taller than K2 (8,849 m vs 8,611 m).
```

演示以 `keep_last=4` 运行：模型只看到最后四条消息，但两个高度作为固定笔记始终可见。

### 第 1 步：`Scratchpad`

`think()` 追加到轨迹并返回 `"ok"`；它不改变其他任何东西。`note()` 存储一个事实。`pinned()` 把所有笔记渲染成一个 `<notes>` 块。`think` 和 `note` 都作为普通工具提供给模型，并附带说明其用途的描述。

### 第 2 步：每轮固定笔记

每次模型调用前，循环用 `SYSTEM + pad.pinned()` 重建系统消息。消息历史可以随意裁剪；笔记每轮都从草稿本重新渲染。`test_notes_survive_trimming` 检查被查到的「8849 metres」已从裁剪后的视图中消失，而 `everest_m: 8849` 仍在系统提示词中。

`trim()` 保留系统消息、任务和最后 *N* 条消息，并且绝不让保留的尾部从一条 `tool` 消息开始，因为大多数 API 会拒绝一个没有对应 assistant 调用的工具结果。

### 第 3 步：收集轨迹

三个来源喂给 `pad.trace`：`think` 调用、写在工具调用旁的文本（`inline`），以及回复中任意位置的 `<thinking>` 标签（`tag`）。最终答案经过 `for_user()`。轨迹用于日志、追踪（第 0 阶段 · 第 7 课）和调试；它永远不会发给用户。

### 第 4 步：真实模型会使用 think 工具吗？

```bash
python3 main.py --trials 10      # llama3.2, temperature 0.8, notes off
```

```text
without think tool  correct 0/10  avg steps 2.0  think calls 0  successful lookups 0
with think tool     correct 0/10  avg steps 2.0  think calls 0  successful lookups 0
```

`llama3.2` 从未调用 `think`。而且每一次运行都**恰好 2 步**：一次工具调用（常常是带着单词的计算器，比如 `"Mount Everest height in feet - K2 height in feet"`），然后一个凭记忆的答案。早前一批运行在有工具时得 1/10，无工具时得 0/10，模式相同。

每次都恰好 2 步是一条线索，不是巧合。第 11 课在 `llama3.2` 的聊天模板里找到了原因：它只在**最后一条 user 消息**旁列出工具。在第一个工具结果之后，最后一条消息是工具消息，模型就完全看不到工具了。每次运行都只有一次看得见工具的轮次。把它花在 `think` 上，就意味着永远不调用真正的工具。

### 第 5 步：让工具保持可见

`keep_tools_visible(llm)` 包装模型：当最后一条消息是工具结果时，它会追加一条 user 轮次「Continue: call another tool, or give the final answer.」，**只加到请求上**，而不加进存储的历史。

```bash
python3 main.py --trials 10 --reprompt
```

```text
without think tool  correct 0/10  avg steps 10.0  think calls 0  successful lookups 1
with think tool     correct 0/10  avg steps 10.0  think calls 0  successful lookups 2
```

这个修复在机制上奏效了：模型持续调用工具，现在每次运行都用满了 10 步预算。但它仍然从未调用 `think`，也仍然没得到答案。一段记录说明了原因：

```text
  lookup {"topic":"Mount Everest height vs K2 height"}
    <- no entry for 'Mount Everest height vs K2 height'. Try e.g. '
  lookup {"topic":"height of Mount Everest vs K2"}
  ...
  lookup {"topic":"K2 height"}
    <- 8611 metres
  lookup {"topic":"height of Mount Everest vs K2"}
```

我们的 `lookup` 只匹配精确的主题，而模型一直想同时查两座山，不断重复自己。有一次，它遵循了工具的提示（`Try e.g. 'K2 height'`）拿到了真实结果，然后又回去查组合查询。

这是三个叠在一起的发现：

1. think 工具的价值取决于模型。这个 3B 模型在 30 多次提供该工具的运行中，一次都没用过它。
2. 聊天模板可能在第一次调用后就把工具藏起来。在责怪模型之前，先检查你的模板。
3. 修复可见性暴露了下一个瓶颈：一个脆弱的精确匹配工具，以及一个不断重复的循环（第 12 课的模式）。每个修复都需要自己的测量。

草稿本的机械机制（固定笔记、裁剪、干净的答案）是代码，测试证明它们有效。某个给定模型是否能好好利用它们，是个经验问题，所以要测量它。

### 运行测试

```bash
python3 -m unittest -v test_main
```

九个测试：轨迹来源、干净的答案、think 工具不改变任何东西、笔记经受裁剪、裁剪不从工具结果开始、禁用的工具不被提供、`think` 在禁用时作为未知工具、`keep_tools_visible` 不碰真实历史，以及答案检查器。

## 实际应用

| 特性 | 你会在哪里看到它 |
|---------|---------------------|
| 扩展思考（Extended thinking） | Claude 模型：推理块与答案分开返回，带 token 预算 |
| 推理模型 | OpenAI o 系列和 GPT-5 推理：推理发生在回复之前；摘要可选 |
| `<think>` 标签 | DeepSeek-R1、Qwen3 及其他开放模型把推理写进标签，展示前需剥离 |
| think 工具 | Anthropic 记录的模式：一个空操作工具，用于在工具调用之间推理 |
| 草稿本 / 记忆工具 | LangGraph 状态键、OpenAI Agents SDK 上下文、Claude 记忆工具 |

当模型有内置推理时，你主要需要本课的*轨迹*那一半：把推理单独记入日志，绝不向用户展示原始推理，并为它的 token 做预算。

## 交付成果

`outputs/skill-agent-scratchpad.md` 是一份为智能体添加草稿本的技能：固定笔记、仅供开发者的思维轨迹、答案清理，以及检查聊天模板的工具渲染。

## 练习

1. **简单。** 让 `lookup` 宽容一些：如果存储主题的词都出现在请求中就算匹配（`"height of K2"` 包含 `k2` 和 `height`）。重新运行 `--trials 10 --reprompt`。准确率有变化吗？
2. **中等。** 添加一个 `plan(steps)` 工具，把清单存进草稿本，再加一个 `check(step)` 工具。用 `[x]` 和 `[ ]` 标记固定这份清单。
3. **中等。** 把第 12 课的看门狗加到这个循环里。在重复查询后提醒，能帮助 `llama3.2` 找到正确的主题吗？
4. **困难。** 用带原生推理的托管模型运行试验（设置 `AGENT_BASE_URL` 和 `AGENT_MODEL`）。它会调用 `think` 吗？`keep_tools_visible` 对它重要吗？

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 草稿本（Scratchpad） | 「智能体记忆」 | 智能体写下并读回的笔记，保存在消息历史之外 |
| 思维轨迹（Thought trace） | 「推理日志」 | 每个记录下来的想法，带步骤和来源，仅供开发者查看 |
| think 工具（Think tool） | 「推理工具」 | 一个空操作工具，它的调用给模型一个在行动之间推理的地方 |
| 固定上下文（Pinned context） | 「便利贴」 | 每轮都重新插入提示词的内容，这样裁剪无法移除它 |
| 聊天模板（Chat template） | 「提示词格式」 | 消息和工具如何变成模型的 token 序列；它决定模型实际看到什么 |

## 延伸阅读

- [Anthropic，*The "think" tool: enabling Claude to stop and think in complex tool use situations*](https://www.anthropic.com/engineering/claude-think-tool)
- [Anthropic，扩展思考](https://docs.anthropic.com/en/docs/build-with-claude/extended-thinking)
- [Nye 等人，*Show Your Work: Scratchpads for Intermediate Computation with Language Models*（2021）](https://arxiv.org/abs/2112.00114)
- [Ollama，Modelfile `TEMPLATE` 参考](https://github.com/ollama/ollama/blob/main/docs/modelfile.md#template)
