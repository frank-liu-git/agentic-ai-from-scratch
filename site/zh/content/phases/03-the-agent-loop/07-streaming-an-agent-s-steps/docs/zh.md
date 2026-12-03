# 流式输出智能体的步骤

> token 流式展示的是一条正在写出的回复。智能体需要更多：它在哪一步、正在调用什么、返回了什么。让循环产出事件。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 3 · 第 1 课；阶段 0 · 第 6 课
**Time:** 约 45 分钟

## 学习目标

- 把智能体循环变成一个类型化事件的生成器（`step_start`、`text`、`tool_call`、`tool_result`、`final`、`error`）。
- 把流式传输的工具调用片段合并成完整的调用。
- 用多种方式渲染同一个事件流：终端视图、供浏览器使用的 Server-Sent Events，以及计时指标。
- 支持取消（消费者停止读取），并把流失败变成事件而不是 traceback。

## 问题所在

一次智能体运行要花几秒到几分钟。第 0 阶段 · 第 6 课流式输出了一条回复的 token，这对最终答案有帮助。但智能体大部分时间并不花在写最终答案上。它花在决定工具调用、等待工具、阅读结果上。在这些时候，token 流什么也不显示。

用户盯着转圈 12 秒，会以为它坏了。调试一次运行的开发者想知道它*在*哪里。而 UI 需要在事情发生时显示「正在查找 K2 的高度……」，然后显示结果。

解决办法是流式输出*事件*，而不只是 token：循环一边行动一边宣告每一步，由消费者决定如何展示。

## 核心概念

### 事件词汇表

| 事件 | 何时 | 数据 |
|-------|------|------|
| `run_start` | 一次，最先 | 任务 |
| `step_start` | 每次模型调用前 | 步骤编号 |
| `text` | 来自模型的每个文本片段 | `delta` |
| `tool_call` | 一个完整的工具调用组装好时 | id、名称、参数 |
| `tool_result` | 工具运行后 | id、名称、输出、ms |
| `step_end` | 某一步的工具完成后 | |
| `final` | 模型给出了答案 | 答案、步数 |
| `error` | 流失败，或预算耗尽 | 消息 |

每个事件都带 `t`，即自运行开始以来的秒数，这样任何消费者都能计算计时。

### 一个生产者，多个消费者

| 消费者 | 它拿事件做什么 |
|----------|------------------------------|
| 终端 | 文本到达时打印，每次工具调用和结果各打印一行 |
| 浏览器 | 以 Server-Sent Events 接收（`event: tool_call`、`data: {...}`） |
| 指标 | 首个事件、首次工具调用、首个文本、最终答案的时间 |
| 日志 | 每个事件追加为一行 JSON |

循环不知道也不关心是谁在读。

## 动手构建

```bash
cd code
python3 main.py
```

```text
[  0.00s] step 1
          Let me look up both heights.
[  0.44s]   -> lookup({"topic": "Mount Everest height"})
[  0.44s]   <- 8849 metres  (0.1 ms)

[  0.44s] step 2
[  0.61s]   -> lookup({"topic": "K2 height"})
[  0.61s]   <- 8611 metres  (0.0 ms)

[  0.61s] step 3
[  0.79s]   -> calculator({"expression": "(8849 - 8611) * 3.28084"})
[  0.79s]   <- 780.8399  (0.4 ms)

[  0.79s] step 4
          Mount Everest (8,849 m) is 238 m taller than K2 (8,611 m), which is about 781 feet.
[  1.54s] done in 4 step(s)

timings: {'first_event': 0.0, 'first_tool_call': 0.438, 'first_text': 0.045, 'final': 1.539}
events: 39
```

脚本化模型每个片段休眠 40 ms，这样你能看到它流式输出。

### 第 1 步：`run_stream` 是第 1 课循环的生成器版本

第 1 课默默地向 `messages` 追加，而 `run_stream` 还会 `yield` 一个事件。文本 delta 一到就产出。工具调用在完整后才产出，因为收到一半的调用无法运行。

### 第 2 步：合并工具调用片段

流式 API 分片段发送工具调用：第一个片段带 `index`、`id` 和 `name`；后续片段带更多 `arguments` 文本。`merge_tool_deltas` 按 `index` 收集它们，这样在流中交错的两个并行调用最终会变成两个完整的调用。演示把每个调用的参数拆成三个片段来演练这一点。

并非每个服务端都会分片。对 Ollama，`llama3.2` 的工具调用是**一个块**到达的，带着完整的参数，且在模型写完才到达。像 OpenAI 和 Anthropic 这样的托管 API 则分片流式传输参数。合并代码两种情况都能处理。

### 第 3 步：消费者

- `render_terminal(events)` 打印上面的视图。
- `to_sse(event)` 产生 `event: <type>\ndata: <json>\n\n`。浏览器的 `EventSource` 按类型分发它，所以 `source.addEventListener("tool_call", ...)` 直接就能用。data 里的换行会做 JSON 转义，所以一个事件永远恰好是一行 `data:`。
- `timings(events)` 记录每种事件类型首次出现的时间。

```bash
python3 main.py --sse | head -6
```

```text
event: run_start
data: {"type":"run_start","step":0,"data":{"task":"How much taller is Mount Everest than K2, in feet?"},"t":0.0}

event: step_start
data: {"type":"step_start","step":1,"data":{},"t":0.0}
```

### 第 4 步：取消与失败

当消费者停止读取时（Stop 按钮、关闭的浏览器标签页），它调用 `gen.close()`。Python 在暂停的 `yield` 处抛出 `GeneratorExit`，循环就此结束：不再发起任何模型调用。`test_consumer_can_cancel` 检查一个在第一个工具结果后取消的运行，恰好只做了一次模型调用。

如果模型的流在回复中途断掉，异常会被捕获，运行以一个 `error` 事件结束。UI 可以显示「连接丢失」，而不是挂住。

### 第 5 步：对真实模型

```bash
python3 main.py --live
```

```text
[  0.00s] step 1
[  2.01s]   -> lookup({"topic":"K2 height in feet"})
[  2.01s]   <- no entry for 'K2 height in feet'  (0.0 ms)

[  2.01s] step 2
          I was unable to find the height of K2 in feet. However, I can tell you that K2 is approximately 28,251 feet (8,611 meters) tall.
...
So, Mount Everest is approximately 778 feet taller than K2.
[ 11.90s] done in 2 step(s)

timings: {'first_event': 0.0, 'first_tool_call': 2.012, 'first_text': 2.617, 'final': 11.903}
events: 119
```

没有流式时，用户在 **11.9 秒**内什么也看不到。有了流式，他们在 2.0 秒看到工具调用，在 2.6 秒看到答案开始出现。第 1 步完全没有产生文本，只有工具调用，所以即使开了流式，纯 token 流在最开始两秒也会是静默的。

这次运行还重演了第 10 课的一个失败：模型查找 "K2 height in feet"，没找到条目，然后凭记忆作答（778 ft，而真实高度算出来是 781 ft）。流式让这一点在发生时可见：`no entry` 结果比那个自信的答案早 10 秒出现在屏幕上。

### 运行测试

```bash
python3 -m unittest -v test_main
```

十个测试：事件顺序、文本 delta 重建答案、跨交错调用的片段合并、真实工具结果、取消、流失败变成事件、max-steps 事件、来自注入时钟的时间戳、SSE 分帧，以及终端渲染器。

## 实际应用

| 框架 | 智能体事件流 |
|-----------|--------------------|
| OpenAI Agents SDK | `Runner.run_streamed()` → `stream_events()`，带原始响应、运行项和智能体更新事件 |
| LangGraph | `graph.stream(..., stream_mode="updates" \| "messages" \| "custom")` 和 `astream_events` |
| Claude Agent SDK | `query()` 产出类型化消息：assistant 文本、工具使用、工具结果、最终结果 |
| Vercel AI SDK | `streamText` 带工具调用；UI 协议把文本和工具部分流式传给 React |

各处的思路都一样：一个类型化事件流，文本 delta 只是其中一种事件类型。

## 交付成果

`outputs/skill-agent-event-stream.md` 是一份给现有智能体循环添加事件流的技能：它定义事件类型、把循环改为生成器、合并工具调用片段，并加入 SSE 输出和取消测试。

## 练习

1. **简单。** 每次模型调用后加一个 `usage` 事件，带上该步的 token 计数（第 11 课）。
2. **中等。** 写一个 30 行 HTML 页面，向一个提供 `--sse` 输出的微型 `http.server` 端点打开 `EventSource`，并把工具调用渲染成卡片。
3. **中等。** 在线程池中运行工具，在各自完成时产出 `tool_result` 事件，而不是按调用顺序。这样 `id` 字段让什么成为可能？
4. **困难。** 让 `run_stream` 可恢复：把每个事件写入 JSONL 文件，重启时重放文件以重建消息，然后从最后一个 `step_end` 继续（第 8 课）。

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 事件流（Event stream） | 「流式输出智能体」 | 循环在每一步发生时产出该步的类型化记录 |
| Delta | 「块」 | 来自流式 API 的一段文本或工具调用参数 |
| SSE | 「服务端推送」 | Server-Sent Events：在一个 HTTP 响应上发送 `event:` 和 `data:` 行 |
| 首事件时间（Time to first event） | 「响应性」 | 用户要多久才看到任何东西 |
| 取消（Cancellation） | 「停止按钮」 | 消费者停止读取，生产者停止工作 |

## 延伸阅读

- [MDN，使用 server-sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events)
- [OpenAI，流式函数调用](https://platform.openai.com/docs/guides/function-calling#streaming)
- [OpenAI Agents SDK，流式输出](https://openai.github.io/openai-agents-python/streaming/)
- [LangGraph，流式输出](https://langchain-ai.github.io/langgraph/concepts/streaming/)
- [Python 文档，生成器 `close()`](https://docs.python.org/3/reference/expressions.html#generator.close)
