# 用 SSE 实现流式响应

> 用户感知的不是总延迟，而是首 token 时间。流式把一个 3 秒的等待变成半秒就开始出现的回复——前提是你的解析器扛得住网络。

**Type:** 构建
**Languages:** Python 3.10+（仅用标准库）
**Prerequisites:** 阶段 0 · 通过原始 HTTP 调用 LLM
**Time:** 约 40 分钟

## 学习目标

- 解释 LLM API 用来流式输出的 Server-Sent Events（SSE，服务器发送事件）格式：`data:` 行、空行边界和 `[DONE]`。
- 构建一个增量 SSE 解析器，无论网络在哪个位置切分字节都能正确工作，包括切在一行中间和 UTF-8 字符中间。
- 重建流式文本和流式工具调用（参数分片到达，按 index 索引）。
- 测量首 token 时间（TTFT）与总时间的差异，知道什么时候流式对 Agent 有意义。

## 问题所在

对一个本地模型的非流式请求要 3 秒，这 3 秒里你的 UI 什么都不显示。流式解决了这个问题，但朴素的流式代码会以只在真实网络上才出现的方式崩溃：

- 对每个数据块做 `line.split("\n")` 在 localhost 上能用，到生产环境就失败，因为 TCP 不关心你的行边界。
- `chunk.decode("utf-8")` 在一个 emoji 或 `°` 被切到两个数据块之间时会抛 `UnicodeDecodeError`。
- 工具调用以 `{"ci` … `ty": "Bengal` … `uru"}` 的形式到达。单独解析任何一片都会得到 `JSONDecodeError`。

## 核心概念

### 线缆格式

设置 `"stream": true` 时，响应是 `Content-Type: text/event-stream`：

```text
: keep-alive

data: {"choices":[{"delta":{"content":"Stream"}}]}

data: {"choices":[{"delta":{"content":"ing"}}]}

data: {"choices":[{"delta":{},"finish_reason":"stop"}]}

data: [DONE]
```

重要的规则（来自 HTML 规范）：

| 规则 | 后果 |
|------|-------------|
| 行以 `\n`、`\r\n` 或 `\r` 结尾 | 三种都要处理，包括被切到两个数据块之间的 `\r\n` |
| **空行**结束一个事件 | 累积 `data:` 行，直到看到空行 |
| 一个事件中的多个 `data:` 行用 `\n` 连接 | 不要假设一个事件只有一行 |
| 以 `:` 开头的行是注释 | 服务器把它们当保活发送。忽略它们 |
| `event: name` 设置事件类型 | Anthropic 使用命名事件（`content_block_delta`、`message_stop`） |
| `[DONE]` | OpenAI 风格的流结束标记（不属于 SSE 本身） |

### 字节不是字符

网络数据块是字节。`✅` 在 UTF-8 中是 3 个字节，一个数据块可能停在第一字节之后。**增量解码器**（`codecs.getincrementaldecoder("utf-8")`）会暂存不完整的字节，直到其余部分到达。行也是同样的思路：缓冲到换行出现为止。

### 是增量，不是消息

每个事件携带一个**增量**（delta）：回复的下一段。文本增量被拼接起来。工具调用更棘手：

```text
delta.tool_calls: [{index: 0, id: "call_9", function: {name: "get_weather", arguments: ""}}]
delta.tool_calls: [{index: 0, function: {arguments: "{\"ci"}}]
delta.tool_calls: [{index: 0, function: {arguments: "ty\": \"Bengal"}}]
...
```

某个 `index` 的第一个分片带 `id` 和 `name`。后面的分片只追加参数文本。并行工具调用按 `index` 交错。只有在流结束后才把参数解析成 JSON。

### 什么时候流式对 Agent 有意义

| 场景 | 流式？ |
|-----------|---------|
| 展示给人的最终答案 | 是，TTFT 就是体验 |
| Agent 循环中的中间步骤 | 可选。用来展示进度很有用（“正在搜索……”） |
| 你的代码要执行的工具调用 | 无论如何都得等完整参数 |
| 批处理任务、评测 | 否，不流式更简单 |

## 动手构建

```bash
cd code
python3 main.py            # fake server that writes 37-byte chunks
python3 main.py --live     # Ollama
```

### 第 1 步：解析器

`SSEParser.feed(chunk)` 把解码后的文本追加到缓冲区，只处理**完整**的行。它处理三种行尾（并暂存孤立的 `\r`，以防下一个是 `\n`），连接多行 data，跳过注释，按空行分派。测试套件以 1、2、3、5、7、13 字节的分块喂入同一条流，要求每次得到的事件都相同。

### 第 2 步：累加器

`accumulate()` 把事件转成 `(new_text, result_so_far)` 对。它在第一个非空内容到达时记录**首 token 时间**，按 `index` 合并工具调用分片，只在最后解析参数。

### 第 3 步：读取 HTTP 响应

```python
while chunk := resp.read1(read_size):
    yield from parser.feed(chunk)
```

`read1` 返回已经到达的任意字节，不会为了填满缓冲区而等待。普通的 `read(n)` 会一直坐着等到凑够 `n` 个字节，这会让慢速流卡住。

### 第 4 步：假服务器故意很“刁钻”

它以 37 字节一片写出流，某些事件用 `\r\n`，发送保活注释，包含 `°` 和 `✅`，还把工具参数切成碎片。演示：

```text
[text] streaming from fake server (37-byte chunks)
  Streaming feels fast because the first words arrive in ~100ms, not after the whole reply. ✅
   time to first token: 0.25s   total: 1.63s   chunks: 18   finish: stop   usage: {'prompt_tokens': 42, ...}

[tool call] arguments arrive in fragments
   finish: tool_calls   rebuilt tool calls: [{'id': 'call_9', 'name': 'get_weather', 'arguments': {'city': 'Bengaluru', 'unit': '°C'}}]
```

### 第 5 步：真实模型

对着 Ollama 上的 `llama3.2`：

```text
time to first token: 0.49s   total: 3.16s   chunks: 64   finish: stop
```

读者在半秒后而不是三秒后就看到了文本。然后是工具调用请求，在编写本节课时跑了四次：

```text
run 1: finish: stop         text: {"name": "get_weather", "parameters": {"city": "Bengaluru", "unit": """}}
run 2: finish: tool_calls   arguments: {'unit': '', 'city': 'Bengaluru'}
run 3: finish: tool_calls   arguments: {'city': 'Bengaluru', 'unit': ''}
run 4: finish: tool_calls   arguments: {'unit': 'None', 'city': 'Bengaluru'}
```

四次里有一次，模型把工具调用写成了**纯文本**，JSON 还是坏的，而不是结构化的调用。这是 Phase 3 · 第 1 课出现过的同一个故障，现在变成偶发的了。其余几次它给可选的 `unit` 参数填了垃圾值（`''`、`'None'`）。在 schema 里加枚举（Phase 2 · 第 2 课）能解决这个问题。本地小模型用来学习没问题，但你的 Agent 必须能处理这两种失败。

还要留意，`usage` 之所以只在末尾出现，是因为请求设置了 `stream_options: {"include_usage": true}`。没有它，流式响应根本不报告 token。

### 运行测试

```bash
python3 -m unittest -v test_main
```

## 应用

- **OpenAI SDK：** `stream=True` 返回一个 chunk 对象的迭代器，也就是替你解析好的增量。
- **Anthropic SDK：** `client.messages.stream(...)` 使用*命名* SSE 事件（`message_start`、带 `input_json_delta` 表示工具参数的 `content_block_delta`、`message_stop`）。同一个解析器，只是事件名不同。
- **Vercel AI SDK** 和大多数 Agent UI 也通过 SSE 向浏览器流式输出。浏览器的 `EventSource` 替你解析；`fetch` + reader 就等于在 JavaScript 里把本节做一遍。
- 在代理后面，流式需要关掉缓冲（nginx 用 `X-Accel-Buffering: no`），否则代理会把每个数据块一直攒到结束。

## 交付

`outputs/skill-streaming-review.md` 是一份 skill，审查流式代码中的经典 bug：按数据块切行、非增量 UTF-8 解码、过早解析工具参数、缺失 `include_usage`，以及会缓冲的代理。它还会加一个逐字节喂入流的测试。

## 练习

1. **简单。** 流式输出时打印一个实时的每秒 token 计数器。
2. **中等。** 加入**取消**：当文本包含 `"STOP"` 这样的哨兵时停止读取并关闭连接。服务器会停止生成吗？
3. **中等。** 解析 Anthropic 格式的流：处理 `event:` 名、带 `text_delta` 和 `input_json_delta` 的 `content_block_delta`，以及表示停止原因的 `message_delta`。
4. **困难。** *在流式过程中*检测 run 1 那种失败：如果内容以 `{"name":` 开头，就先缓存而不展示，最后要么（经过 schema 校验后）把它转成真正的工具调用，要么返回一个错误观察结果。

## 关键术语

| 术语 | 大家怎么说 | 实际含义 |
|------|-----------------|------------------------|
| SSE | “事件流” | `text/event-stream`：`field: value` 行，事件之间用空行分隔 |
| 增量（Delta） | “数据块” | 一个事件携带的回复增量片段 |
| TTFT | “延迟” | 首 token 时间：用户多久才看到东西 |
| 增量解码器（Incremental decoder） | “流式 UTF-8” | 跨数据块暂存不完整多字节字符的解码器 |
| `include_usage` | “token 计数” | 一个流选项，追加一个带 token 用量的末尾数据块 |

## 延伸阅读

- [WHATWG HTML 规范，Server-sent events：解析事件流](https://html.spec.whatwg.org/multipage/server-sent-events.html#parsing-an-event-stream)
- [OpenAI，流式 API 响应](https://platform.openai.com/docs/api-reference/chat-streaming)
- [Anthropic，流式消息](https://docs.anthropic.com/en/docs/build-with-claude/streaming)
- [MDN，使用 server-sent events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events)
