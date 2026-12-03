# 对话缓冲区与截断

> 按完整单位、从最旧的一端裁剪历史，并把绝不能裁的东西固定住。切错位置的切片要么忘了用户，要么破坏请求。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 4 · 第 1 课；阶段 2 · 第 3 课
**Time:** 约 40 分钟

## 学习目标

- 实现四种缓冲区策略：全部保留、最后 N 条消息（朴素版和安全版），以及 token 窗口。
- 解释为什么工具调用及其结果必须一起保留或一起丢弃，并检测服务方会拒绝的历史。
- 固定那些必须在截断中幸存的消息，并标记历史被裁掉的位置。
- 测量每种策略耗费多少 token、遗忘了什么。

## 问题所在

最简单的聊天记忆是一个列表：追加每条消息，发送整个列表。十轮以内它都能用。到一百轮时，每次调用都要花真金白银（第 3 阶段 · 第 11 课），最终它根本塞不进上下文窗口。

于是你去裁剪。`history[-12:]` 是显而易见的第一次尝试，而它会以两种不同的方式失败：

1. **它忘了用户。** 人们会在第一条消息里介绍自己、目标和约束。滑动窗口恰恰最先丢掉那条消息。
2. **它破坏了请求。** 如果切片从一条工具结果开始，那这条结果回应的是一个已经不在的调用。与 OpenAI 兼容的 API 会用 HTTP 400 拒绝它。有些本地服务悄悄接受，模型于是读到一份什么也没回答的天气报告。

## 核心概念

### 四种策略

| 策略 | 保留 | 成本 | 失败方式 |
|----------|-------|------|----------|
| 全部保留 | 一切 | 每轮增长 | 耗尽窗口和钱 |
| 最后 N 条（朴素） | system + 最后 N 条消息 | 固定 | 忘掉开头；工具结果成孤儿 |
| 最后 N 条（安全） | system + 最后 N 条，且从不从工具结果开始 | 固定 | 忘掉开头 |
| token 窗口 | system + 固定消息 + 塞得下的最新完整单位 | 按 token 固定 | 忘掉中间（有意如此） |

### 消息以单位形式出现

历史不是一个扁平列表。它是一个**单位**列表：

| 单位 | 消息 | 规则 |
|------|----------|------|
| 普通轮次 | 一条 `user` 或 `assistant` 消息 | 可单独丢弃 |
| 工具交换 | 一条带 `tool_calls` 的 `assistant` 消息，然后每次调用一条 `tool` 消息 | 全留或全弃 |

每一个支持工具调用的 API 都要求每条 `tool` 消息回应同一请求中更早某条 assistant 消息里的 `tool_call_id`。在它们之间切割会产生无效请求。

### 用 token 计数，而不是消息数

「最后 12 条消息」是对大小的猜测。一条工具结果可能比它前面的十二条消息还长。token 窗口衡量的是你真正受限的东西。

### 先固定，再从最新往回填

token 窗口按顺序做三件事：

1. **固定（Pin）** 系统提示词和第一条 user 消息。它们装着智能体是谁、用户想要什么。
2. **填充（Fill）** 从最新的单位往回走，直到下一个单位塞不下。
3. **标记（Mark）** 缺口，插入一条短消息（「[14 earlier messages were removed to save space]」），让模型知道历史不完整，不要凭空编造其中的内容。

## 动手构建

```bash
cd code
python3 main.py
```

```text
conversation: 36 messages, ~1072 tokens

keep all            36 msgs  ~ 1072 tokens  valid
                   answer: You're Arjun, and your budget is 1,500 euros.
last 13 (naive)     14 msgs  ~  408 tokens  INVALID: message 1: tool result call_7 has no matching tool call
                   answer: Sorry, I don't have your name or budget in this conversation. Could you remind me?
last 13 (safe)      13 msgs  ~  382 tokens  valid
                   answer: Sorry, I don't have your name or budget in this conversation. Could you remind me?
token window 600    20 msgs  ~  582 tokens  valid
                   answer: You're Arjun, and your budget is 1,500 euros.
```

答案来自 `scripted()`，一个只根据窗口作答的替身模型。它也会回答无效的「朴素」历史；真实 API 会在任何模型看到它之前就拒绝。

### 第 1 步：`groups()` 与 `validate()`

`groups()` 遍历历史，把每条 `tool` 消息挂到调用它的 assistant 消息上。每种尊重这些单位的策略都会产生有效请求。`validate()` 像服务方那样检查历史：每条工具结果必须回应一个待定调用，每个调用都必须在对话继续之前拿到它的结果。在智能体循环里每次调用前运行它；它把令人困惑的 400 错误变成清晰的消息。

### 第 2 步：朴素切片

`last_n_naive()` 保留系统提示词和 `messages[-13:]`。取 13 时，切片恰好从 `call_7` 的结果开始，请求无效。把 `n` 改成 12 就碰巧有效了。危险正在于此：它在你的测试里能跑，换一段形状略有不同的对话就崩。

### 第 3 步：安全切片

`last_n_safe()` 丢弃开头的 `tool` 消息，直到尾部从一个完整单位开始。请求有效了，但智能体仍然记不住用户的名字。安全不等于有用。

### 第 4 步：token 窗口

`token_window()` 固定系统提示词和第一条 user 轮次，为标记预留空间，然后从最新往回添加完整单位。在 600 token 预算下，它保留了 36 条消息中的 20 条，待在预算内，并且仍然知道 Arjun 是谁。`test_token_window_fits_pins_and_marks` 在四种大小下检查预算、有效性和固定项。

### 第 5 步：在真实模型上试试

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_MODEL=llama3.2
python3 main.py --live
```

每种缓冲区都原样发送，并打印回复。要注意两件事：你的服务是否对朴素历史返回错误（托管 API 会，某些本地服务不会），以及当模型窗口里没有名字时，它会说明还是编一个。

### 运行测试

```bash
python3 -m unittest -v test_main
```

十个测试：单位分组、双向校验、朴素切片产生孤儿结果、安全切片对每个 `n` 都有效、四种预算下的 token 窗口、没有固定项时的遗忘、没裁东西时没有标记，以及脚本化回忆。

## 实际应用

| 工具 | 缓冲区策略 |
|------|-----------------|
| LangChain | `trim_messages(strategy="last", max_tokens=..., start_on="human", include_system=True)` |
| LlamaIndex | `ChatMemoryBuffer.from_defaults(token_limit=...)` |
| OpenAI Agents SDK | `Session` 存储完整历史；裁剪由你负责（自定义 session 或包装器） |
| Anthropic API | 上下文编辑可以在服务端清除旧工具结果；但发什么仍由你决定 |

读一读默认值。有几个框架按消息数裁剪，有几个需要一个选项来避免从工具消息开始。

## 交付成果

`outputs/skill-history-buffer.md` 是一份给智能体添加安全历史缓冲区的技能：单位分组、每次调用前运行的校验器、带固定消息和裁剪标记的 token 窗口，以及针对每个预算的测试。

## 练习

1. **简单。** 找出 1 到 35 之间所有让 `last_n_naive` 产生无效历史的 `n`。有规律吗？
2. **中等。** 固定任何包含 "my name is"、"I'm allergic" 或 "budget" 的 user 消息，而不只是第一条。如果用户在每条消息里都提预算，预算会怎样？
3. **中等。** 让一条工具结果有 3,000 字符长。现在 `token_window(budget=600)` 保留了什么？把它与第 3 阶段 · 第 11 课的 `trim_observation` 结合。
4. **困难。** 添加一种策略，保留最新的单位，并对每个被丢弃的工具交换保留一行存根（「called weather(Lisbon): 21C」）。比较它与普通 token 窗口的 token 成本和回忆能力。

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 缓冲区（Buffer） | 「聊天记忆」 | 你的代码选择再次发送的历史消息列表 |
| 滑动窗口（Sliding window） | 「最后 N 条消息」 | 保留最新的 N 条；最旧的先掉出去 |
| 单位（Unit） | 「一轮」 | 不破坏请求就能丢弃的最小历史片段 |
| 孤儿工具结果（Orphaned tool result） | 「坏请求」 | 一条 `tool` 消息，其 `tool_call_id` 在请求中匹配不到任何调用 |
| 固定消息（Pinned message） | 「粘性」 | 无论预算如何，缓冲区都不丢弃的消息 |

## 延伸阅读

- [OpenAI，函数调用指南](https://platform.openai.com/docs/guides/function-calling)
- [LangChain，如何裁剪消息](https://python.langchain.com/docs/how_to/trim_messages/)
- [Liu 等人，Lost in the Middle（2023）](https://arxiv.org/abs/2307.03172)
