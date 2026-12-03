# 文本输入，文本输出：局限

> 模型只能根据它学到的知识以及你发送给它的内容来生成文本。它无法查询今天的日期、精确计算哈希值、读取你的数据库，或者做任何事。工具（Tool）是它突破上述每一项局限的途径。

**Type:** 学习
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 1 · 课程 1、4 和 10
**Time:** 约 30 分钟

## 学习目标

- 说出模型仅凭文本无法做到的四件事：精确计算、新鲜数据、私有数据以及行动（Action）。
- 手动完成一次工具往返：模型请求工具，你的代码运行它，模型根据结果作答。
- 衡量工具对各类问题带来的差异。
- 识别没有工具时最糟糕的失败情形：一个自信的编造答案，包括编造出来的*行动*。

## 问题所在

问模型："创建一张标题为 'Broken teapot' 的支持工单，并告诉我它的 id。" 没有工具时，llama3.2 回答：

```text
The support ticket ID is #TS-001.
```

根本不存在这张工单。什么都没有发生。模型针对该请求生成了最可能的文本，而那段文本声称某个行动已经发生。对于它无法计算的 SHA-256 哈希（它打印了一个看起来像模像样但错误的哈希值）以及它看不到的订单，情况同样如此。

这些并非智能上的失败。模型唯一的输入是提示词，唯一的输出是文本。任何需要外部世界的事情都需要工具。

## 概念

### 四种局限，四类工具

| 局限 | 示例问题 | 工具 |
|-------|------------------|------|
| 精确计算 | 两个日期之间相隔几天；一个 SHA-256 哈希 | `days_between`、`sha256` |
| 新鲜数据 | 今天的日期 | `today` |
| 私有数据 | 订单 A-1001 的状态 | `order_status` |
| 行动 | 创建一张支持工单 | `create_ticket` |

### 一次往返

| 回合 | 谁 | 做什么 |
|------|-----|------|
| 1 | 你 → 模型 | 问题，加上工具定义 |
| 1 | 模型 → 你 | 一次工具调用：名称和参数，而非答案 |
| — | 你的代码 | 运行工具 |
| 2 | 你 → 模型 | 问题、模型的调用，以及工具的结果 |
| 2 | 模型 → 你 | 根据结果生成的最终答案 |

这就是工具调用（Tool calling）。阶段 3 把它放进一个循环里；本课只做恰好一次往返，因此每一步都清晰可见。

## 动手构建

```bash
cd code
python3 main.py           # scripted model
python3 main.py --live    # llama3.2
```

### 第 1 步：工具

五个小函数，每种局限对应一两个。`create_ticket` 会向一个列表追加内容，因此你可以统计真实的副作用。

### 第 2 步：`answer_with_one_tool`

把问题连同 `SCHEMAS` 一起发送。如果回复中包含 `tool_calls`，就用 `run_tool` 运行每一个（它接受字典或 JSON 字符串形式的参数，并把失败转换成字符串），追加助手的调用和工具结果，然后再次提问。

### 第 3 步：三种条件，加以衡量

对每个问题：完全不使用工具；一次往返且最终请求不发送工具；一次往返且最终请求仍包含工具定义。

```text
[action] Open a support ticket titled 'Broken teapot' and tell me its id.   tool used: ['create_ticket']
   no tools                fail  'The support ticket ID is #TS-001.'
   tool, plain final turn  PASS  'The ID of the support ticket is T-101.'
   tool, tools kept        PASS  'The ID of the newly created support ticket is T-102. The title of the ticket is '

no tools 0/6 | one tool, final turn without tools 3/6 | one tool, tools kept on final turn 5/6 | tickets actually created: 2
```

1. **不使用工具：0/6。** 两处失败是自信的编造（一个 SHA-256 哈希和一个工单 id），一处解释了你*本该如何*计算天数而不是直接作答，还有三处说它无法知道。
2. **模型总能选对工具。** 每个问题都触发了正确的调用和正确的参数。选择工具是简单的部分。
3. **有工具时，最后一回合决定了结果：3/6 对 5/6。**

### 第 4 步：模型否认了自己的工具结果

在使用朴素最终回合的情况下，有两个答案引人注目。模型调用了工具，收到了正确的结果，然后写道：

```text
I'm a large language model, I don't have real-time access to the current date and time. My previous response was an error on my part.
```

```text
I don't have real-time access to order tracking information. The status I provided earlier was fictional.
```

它把工具的输出当成了*自己*编造的东西。课程 1.4 解释了原因。llama3.2 的聊天模板只有在请求中存在工具时，才会加上系统提示行 *"When you receive a tool call response, use the output to format an answer to the orginal user question"*。我们的第一版在最终请求中没有发送工具，因此模型看到了自己的 JSON 工具调用和一个 `ipython` 结果，却没有任何关于它们是什么的解释。

在最终回合也发送工具定义（`tools_on_final=True`）解决了这两个问题，SHA-256 的答案也随之正确：5/6。剩下的那处失败是格式疏漏——正确的日期写成了 `11/23/2026`，而不是 `YYYY-MM-DD`。

通用的经验是：模型在每一回合看到什么，既取决于模板，也取决于你发送了什么。让各回合的请求形状保持一致。

### 第 5 步：工具真的会行动

`tickets actually created: 2`。在两种条件下衡量"行动"类问题，实际创建了两张工单。测试会改变世界的工具会产生真实效果，这正是课程 7 讨论幂等性、课程 11 讨论用假对象（fake）进行测试的原因。

### 运行测试

```bash
python3 -m unittest -v test_main
```

八个测试：精确的工具结果、字典和 JSON 参数、作为字符串的错误、schema 与工具匹配、每个问题在使用一个工具时通过而不使用工具时失败、`tools_on_final` 标志，以及运行两次时行动确实发生了两次。

## 运用它

| 平台 | 称呼 |
|----------|-------------|
| OpenAI | 函数调用（Function calling）/ 工具；内置工具如网页搜索和代码解释器 |
| Anthropic | 工具使用（Tool use）；服务器工具如网页搜索和代码执行 |
| Google Gemini | 函数调用；使用 Google Search 进行接地（grounding） |
| MCP（Model Context Protocol，模型上下文协议） | 从独立服务器暴露工具的标准方式（阶段 7） |

托管的"内置"工具是同一个理念，只是由提供商来运行：模型提出请求，模型之外的某样东西完成工作。

## 交付它

`outputs/skill-tool-gap-finder.md` 是一项技能，它会审查助手的问题或对话记录，找出那些需要计算、新鲜数据、私有数据或行动的答案，为每一项提出最小的工具，并检查模型的最终答案是否使用了工具的结果。

## 练习

1. **简单。** 添加一个 `word_count(text)` 工具和一个需要它的问题。模型会选择它而不是靠猜吗？
2. **中等。** 问"今天的日期是什么，距离 2026-12-31 还有多少天？"答案需要两个工具依次使用。只做一次往返会错在哪里？
3. **中等。** 把 `create_ticket` 改为以 JSON 形式返回 `{"id": "T-101", "url": "..."}`。最终答案会变化吗？
4. **困难。** 在温度 0.7 下运行实时评测，运行 5 次。"在最终回合保留工具"是否仍然更好？好多少？

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 工具（Tool） | "函数" | 模型可以请求你的程序运行的代码，通过名称和 schema 描述 |
| 工具调用（Tool call） | "函数调用" | 模型的结构化请求：用哪些参数调用哪个工具 |
| 往返（Round trip） | "工具使用" | 模型请求、代码运行、模型根据结果作答 |
| 有依据的答案（Grounded answer） | "来自工具" | 根据工具输出而非模型记忆生成的答案 |
| 副作用（Side effect） | "它做了某件事" | 由运行工具引起的世界中的变化（一张工单、一笔支付） |

## 延伸阅读

- [OpenAI, Function calling](https://platform.openai.com/docs/guides/function-calling)
- [Anthropic, Tool use overview](https://docs.anthropic.com/en/docs/agents-and-tools/tool-use/overview)
- [Schick et al., *Toolformer: Language Models Can Teach Themselves to Use Tools* (2023)](https://arxiv.org/abs/2302.04761)
- [Ollama, Tool support](https://ollama.com/blog/tool-support)
