# 跨提供商的原生函数调用

> 每个提供商原则上以同样的方式做工具调用，但在网络传输上各不相同。保持一个中性的工具层，为每个提供商写一个小小的适配器，处理它们不同的三个地方。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 0 · 课程 5；阶段 2 · 课程 1–3
**Time:** 约 50 分钟

## 学习目标

- 说出工具调用在提供商之间不同的三个地方：声明工具、读取调用、发送结果。
- 围绕中性的 `ToolSpec`、`ToolCall` 和 `ToolResult` 类型，为 OpenAI Chat Completions、Anthropic Messages、Google Gemini 和 Ollama 原生 API 实现适配器。
- 处理各种陷阱：参数是 JSON 字符串还是对象、缺失的调用 id、必须分组在一条消息里的结果，以及提供商拒绝的 schema 关键字。
- 让同一次往返穿过两种网络格式，得到相同的答案。

## 问题所在

你的智能体在某个提供商上工作。然后你需要另一个：出于成本、备用方案（阶段 3 · 课程 6）、本地模型，或客户的要求。模型的*行为*大致相同，但 JSON 不一样：

- OpenAI 把参数作为一个**包含 JSON 的字符串**发送。Anthropic 和 Gemini 发送的是**对象**。
- Anthropic 把工具调用放在 `content` 块里，与文本并列，并要求**所有**结果放在**一条**用户消息里发回。
- Gemini 的调用可能没有 id，因此结果按函数名匹配，而且结果必须是对象。
- Gemini 历史上曾拒绝某些 JSON Schema 关键字，比如 `additionalProperties`。

阶段 0 · 课程 5 通过原始 HTTP 讲了 OpenAI 和 Anthropic 格式。本课构建的这一层，让你智能体的其余部分不必关心自己在跟谁说话。

## 概念

### 三处差异

| | OpenAI Chat Completions | Anthropic Messages | Google Gemini | Ollama `/api/chat` |
|--|------------------------|--------------------|---------------|--------------------|
| 声明 | `tools: [{type: "function", function: {name, description, parameters}}]` | `tools: [{name, description, input_schema}]` | `tools: [{functionDeclarations: [{name, description, parameters}]}]` | 与 OpenAI 相同 |
| 调用 | `message.tool_calls[].function.arguments`（JSON 字符串） | `content[]` 中 `type: "tool_use"` 的块，带 `id` 和 `input`（对象） | 带 `functionCall: {name, args}` 的 `parts[]`（对象；`id` 可能缺失） | `message.tool_calls[].function.arguments`（对象） |
| 结果 | 每次调用一条 `{role: "tool", tool_call_id, content}` 消息 | 一条 `{role: "user"}` 消息，其中每次调用一个 `tool_result` 块 | `{role: "user", parts: [{functionResponse: {name, response: {...}}}]}` | `{role: "tool", content}`（较新版本接受 `tool_name`） |
| 错误标志 | 放进内容里 | 块上的 `is_error: true` | 放进响应对象里 | 放进内容里 |

### 中性层

```text
ToolSpec(name, description, parameters)      -> adapter.tools()
provider response                           -> adapter.parse()   -> Turn(text, [ToolCall(id, name, arguments: dict)])
[ToolResult(call, content, is_error)]        -> adapter.results() -> messages to append
```

你的工具、调度器（课程 3）和循环（阶段 3）只看到中性类型。

## 动手构建

```bash
cd code
python3 main.py
```

```text
== openai
  parsed : [('call_7Qx', 'get_weather', {'city': 'Pune'})] | text: ''
  results: [{"role": "tool", "tool_call_id": "call_7Qx", "content": "{\"city\": \"Pune\", \"temp_c\": 31, \"sky\": \"sunny\"}"}]
== anthropic
  parsed : [('toolu_01A', 'get_weather', {'city': 'Pune'})] | text: 'Let me check the weather.'
  results: [{"role": "user", "content": [{"type": "tool_result", "tool_use_id": "toolu_01A", "content": "..."}]}]
== gemini
  parsed : [('get_weather-0', 'get_weather', {'city': 'Pune'})] | text: ''
  results: [{"role": "user", "parts": [{"functionResponse": {"name": "get_weather", "response": {"result": "..."}}}]}]
== ollama
  parsed : [('call_0', 'get_weather', {'city': 'Pune'})] | text: ''
  results: [{"role": "tool", "tool_name": "get_weather", "content": "..."}]
```

同一个调用 `get_weather(city="Pune")`，从四种响应形态中解析出来，同一个结果以四种方式发回。记录的响应是各 API 文档格式的最小版本。

### 第 1 步：适配器

每个提供商类有三个静态方法：`tools`、`parse` 和 `results`。`parse` 还会返回 `raw_assistant`，即要*完全按照提供商发送的样子*追加到历史里的助手消息。从中性类型重建它，可能会丢掉某些提供商在下次请求时要求的字段（Anthropic 期望它的 `tool_use` 块原样返回）。

### 第 2 步：逐一处理陷阱

- **OpenAI**：在工具调用回合，`content` 是 `null`，`arguments` 必须做 `json.loads`。模型可能在这个字符串里发送无效 JSON，因此在真实智能体中，课程 3 的调度器和阶段 3 · 课程 5 的修复正是在这里介入。
- **Anthropic**：文本和 `tool_use` 块共享 `content`。一个回合中所有调用的结果都放进**一条**用户消息；把它们作为独立消息发送会破坏用户和助手回合的交替。
- **Gemini**：当调用没有 id 时，适配器会为内部跟踪造一个（`get_weather-0`），但不把它发回去。`response` 必须是对象，因此字符串结果被包装成 `{"result": ...}` 或 `{"error": ...}`。`schema()` 递归地剥离 `UNSUPPORTED` 中列出的关键字，而不改变你原始的 spec。提供商的 schema 支持会变化，因此请查阅你所用模型当前的文档。
- **Ollama 原生**：参数已经是对象。在我们的实时运行中，原生 API 返回了调用 id（`call_6nwii8ce`）；旧版本不返回，这就是适配器在缺失时生成一个的原因。

### 第 3 步：一次实时往返，两种网络格式

```bash
python3 main.py --live
```

```text
ollama  via /api/chat
  call : [('call_6nwii8ce', 'get_weather', {'city': 'Pune'})]
  answer: 'The current weather in Pune is sunny with a temperature of 31 degrees Celsius.'
openai  via /v1/chat/completions
  call : [('call_v0bqhemw', 'get_weather', {'city': 'Pune'})]
  answer: 'The current weather in Pune is sunny with a temperature of 31 degrees Celsius.'
```

同一个模型，通过它的原生 API 和它的 OpenAI 兼容 API，每次用不同的适配器：相同的调用和相同的最终答案。`round_trip()` 在两个请求上都发送工具，这对 llama3.2 很重要（课程 1）。OpenAI 和 Anthropic 适配器也能针对它们真实的 API 工作；你只需改 URL、加上认证请求头，以及（对 Anthropic）加上 `anthropic-version` 请求头和 `max_tokens`（阶段 0 · 课程 5）。

### 运行测试

```bash
python3 -m unittest -v test_main
```

十个测试：声明形态、Gemini 剥离关键字而不改原始对象、全部四个提供商解析出相同的调用、OpenAI 的字符串参数和 null 内容、Anthropic 的混合块、生成的 id、OpenAI 的一次结果一条消息、Anthropic 的带错误标志的单条用户消息、Gemini 的按名字匹配的对象响应，以及工具错误变成结果。

## 运用它

| 库 | 它规范化了什么 |
|---------|--------------------|
| LiteLLM | 100 多个提供商的 OpenAI 格式请求和响应，包括工具调用 |
| Vercel AI SDK | 提供商中立的 `tool()` 定义和工具调用部分（parts） |
| LangChain | `bind_tools` 和 `AIMessage.tool_calls`，使用标准的 `{name, args, id}` 形状 |
| OpenAI Responses API / Anthropic SDK | 每个提供商原生格式的类型化对象 |
| MCP | 一种提供商中立地*提供*工具的方式；客户端仍需翻译成每个模型的格式 |

库能省时间。知道这三处差异，就能在提供商变更导致问题时知道该检查什么。

## 交付它

`outputs/skill-provider-tool-adapter.md` 是一项技能，它为一个使用中性工具类型的智能体加入提供商适配器（声明、解析、结果），包括每个提供商的陷阱和一个使用记录响应的往返测试。

## 练习

1. **简单。** 添加第二个工具，以及一份带两个 `tool_use` 块的记录的 Anthropic 响应。检查 `results()` 是否在一条消息里返回两者。
2. **中等。** 为 OpenAI Responses API 添加一个适配器（`function_call` 和 `function_call_output` 项）。三处各有什么变化？
3. **中等。** 让 `OpenAI.parse` 在 `arguments` 含无效 JSON 时也能存活，为该调用返回一个 `ToolResult` 错误（阶段 3 · 课程 5）。
4. **困难。** 有了 API 密钥，通过适配器对某个托管提供商运行 `round_trip`。记录的 fixture 漏掉了真实响应中的哪些字段？

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 适配器（Adapter） | "提供商包装器" | 在中性工具类型与某个提供商的网络格式之间转换的代码 |
| 网络格式（Wire format） | "API 形状" | 提供商发送和期望的确切 JSON |
| 工具调用 id（Tool call id） | "call_id" | 调用与其结果之间的链接；由提供商签发，或在缺失时生成 |
| 工具结果块（Tool result block） | "tool_result" | Anthropic 的内容块，在用户消息中携带一个结果 |
| functionResponse | "Gemini 工具结果" | Gemini 携带结果的 part，按函数名匹配 |

## 延伸阅读

- [OpenAI, Function calling](https://platform.openai.com/docs/guides/function-calling)
- [Anthropic, Tool use: implementing tool use](https://docs.anthropic.com/en/docs/agents-and-tools/tool-use/implement-tool-use)
- [Google, Gemini API function calling](https://ai.google.dev/gemini-api/docs/function-calling)
- [Ollama API, Chat request with tools](https://github.com/ollama/ollama/blob/main/docs/api.md#chat-request-with-tools)
