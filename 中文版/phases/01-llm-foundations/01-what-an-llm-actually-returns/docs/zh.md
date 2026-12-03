# LLM 实际返回什么

> 你拿到的不只是「文本」。你会拿到文本、它停止生成的原因、一张 token 账单，以及（如果你要求的话）每个 token 的概率。Agent 需要所有这些东西。

**Type:** 学习
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 0 · 第 3、5 课
**Time:** 约 45 分钟

## 学习目标

- 读取来自 OpenAI 兼容、Anthropic 和 Ollama 原生 API 的原始 chat-completion 响应，并说出 Agent 关心的每一个字段。
- 把这三种响应形态归一化为一个 `Completion`，包括对同一停止原因的不同命名。
- 根据停止原因检测被截断的回复，而不是轻信那些看起来像是写完了的文本。
- 读取 token 的对数概率（log-probability），并解释它们能说明（以及不能说明）模型有多确定。

## 问题

大多数教程都是 `response.choices[0].message.content` 然后就往下走了。这一行代码丢掉了你的 Agent 需要的事实：

- **它写完了吗？** 被 `max_tokens` 截断的回复可能停在句子中间，更糟的是停在 JSON 中间。单看文本通常没什么问题。
- **它想调用工具吗？** 当停止原因是 `tool_calls` 时，`content` 往往是空的或 `null`，真正的答案在别处。
- **它花了多少钱？** 每次调用都会返回 token 计数。如果你忽略它们，就无法做预算（阶段 3 · 第 11 课）。
- **它有多确定？** 对数概率能显示模型何时在「Canberra」和「Sydney」之间犹豫。

而且每个服务商的叫法都不一样：`finish_reason: "length"` 对 `stop_reason: "max_tokens"` 对 `done_reason: "length"`。

## 概念

### 真正重要的字段

| 含义 | OpenAI 兼容 | Anthropic | Ollama 原生 |
|---------|-------------------|-----------|---------------|
| 文本 | `choices[0].message.content` | `content[]` 中 `type: "text"` 的块 | `message.content` |
| 工具调用 | `choices[0].message.tool_calls` | `content[]` 中 `type: "tool_use"` 的块 | `message.tool_calls` |
| 停止原因 | `finish_reason` | `stop_reason` | `done_reason` |
| 输入 token | `usage.prompt_tokens` | `usage.input_tokens` | `prompt_eval_count` |
| 输出 token | `usage.completion_tokens` | `usage.output_tokens` | `eval_count` |
| 耗时 | （不返回） | （不返回） | `total_duration`、`eval_duration`（纳秒） |
| token 概率 | `choices[0].logprobs.content` | （不返回） | 通过 `/v1` 并设 `logprobs: true` |

### 归一化后的停止原因

| 归一化值 | 含义 | Agent 应该做什么 |
|------------|-------|--------------------------|
| `stop` | 自然结束（`stop`、`end_turn`、`stop_sequence`） | 使用这份回复 |
| `length` | 触达 token 上限（`length`、`max_tokens`） | 视为不完整：继续生成，或用更大的额度重试 |
| `tool_calls` | 想要调用工具（`tool_calls`、`tool_use`） | 执行它们（阶段 2） |
| `content_filter` | 被安全过滤器拦截 | 不要盲目重试；把情况暴露出来 |

### 对数概率

在每个位置上，模型都会对整个词表产生一个概率分布，然后挑出一个 token。`logprob` 是被选中 token 概率的自然对数；`exp(logprob)` 把它还原成概率。`top_logprobs` 列出紧随其后的候选。它们能告诉你模型在哪里犹豫过，这对识别猜测很有用。但它们**不是**衡量正确性的指标：模型可以对一个错误答案 100% 确信。

## 动手构建

```bash
cd code
python3 main.py
```

```text
openai-compatible (Ollama /v1)
  text='Hi! How'
  stop_reason=length truncated=True tokens in/out=27/3 tool_calls=0
    'Hi'            65.7%   runner-up 'Hello' 33.4%
    '!'             67.1%   runner-up ' there' 29.3%
anthropic messages
  text='Let me check.'
  stop_reason=tool_calls truncated=False tokens in/out=412/38 tool_calls=1
ollama native /api/chat
  text='{ "city": "Paris", "country": "France" }'
  stop_reason=stop truncated=False tokens in/out=32/15 tool_calls=0 seconds=1.06
```

### 第 1 步：为所有服务商统一一种形态

`Completion` 保存文本、归一化后的停止原因、输入和输出 token 数、工具调用、每个 token 的概率、模型名称以及（如果有的话）耗时。`truncated` 是一个属性：`stop_reason == "length"`。

### 第 2 步：三个解析器与一个检测器

`from_openai`、`from_anthropic` 和 `from_ollama` 各自读取一种响应形态。`STOP_MAP` 翻译各服务商的停止原因词汇表。`parse()` 根据响应的键（`choices`、`type: "message"`，或 `message` + `done`）选择解析器，并且拒绝无法识别的形态，而不是瞎猜。

有两个容易踩的坑：OpenAI 风格的 `content` 在模型只调用工具时是 `null`，所以解析器用 `or ""`；Anthropic 把文本和工具调用拆成不同的内容块，解析器需要把它们合并并收集起来。

### 第 3 步：从 logprobs 得到置信度

`confidence()` 列出每个被选中的 token 及其概率和最强备选。`pct()` 打印三位有效数字，这样 0.00691% 的备选不会被四舍五入成「0%」。

### 第 4 步：一次真实响应

```bash
python3 main.py --live
```

```text
raw response keys: ['choices', 'created', 'id', 'model', 'object', 'system_fingerprint', 'usage'] | choice keys: ['finish_reason', 'index', 'logprobs', 'message']
finished normally
  text='The capital of Australia is Canberra.'
  stop_reason=stop truncated=False tokens in/out=38/8 tool_calls=0
    'The'           88.9%   runner-up 'Can' 10.7%
    ' capital'       100%   runner-up ' city' 0.00242%
    ' of'            100%   runner-up ' city' 0.00925%
    ' Australia'     100%   runner-up 'Australia' 9.42e-05%
    ' is'            100%   runner-up ',' 0.00016%
    ' Canberra'      100%   runner-up ' Sydney' 0.00691%
    '.'              100%   runner-up ',' 0.00776%

cut off by max_tokens=4
  text='The capital of Australia'
  stop_reason=length truncated=True tokens in/out=38/4 tool_calls=0
```

有四点值得注意：

1. **唯一真正的决策发生在第一个 token。**「The」是 88.9%，而「Can」（开头是「Canberra…」）是 10.7%。在那之后模型基本确定了。经典的错误答案「Sydney」只有 0.007%。
2. **8 个输出 token，可见的只有 7 个。** usage 计数包含结束轮次的 token，你为它付了钱却永远看不到。
3. **被截断的回复看起来是个成立的短语。**「The capital of Australia」里没有任何错误标记。只有 `stop_reason=length` 告诉你它不完整。对 JSON 来说，截断的回复是无效 JSON；对散文来说，它就是悄无声息地错了。
4. **一个 12 词的问题用了 38 个输入 token。** 聊天模板（第 4 课）在你的消息外面加了头部和一段系统前言。

同一个请求在温度 0 下更早的一次运行中，「The」是 89.1%。即便是「确定性」设置在真实硬件上也会轻微波动；第 3 课会测量这一点。

### 运行测试

```bash
python3 -m unittest -v test_main
```

九个测试：各服务商的响应形态、停止原因归一化、未知停止原因原样透传、工具调用时 `content` 为 `null`、拒绝未知形态、logprobs 转概率，以及小百分比格式化。

## 应用

| 库 | 归一化后的响应 |
|---------|---------------------|
| LiteLLM | 为 100 多个服务商返回 OpenAI 形态的响应，并映射停止原因和 usage |
| LangChain | `AIMessage`，带 `response_metadata`（停止原因、usage）和 `usage_metadata` |
| Vercel AI SDK | 跨服务商归一化的 `finishReason` 和 `usage` |
| OpenAI / Anthropic SDK | 带类型的响应对象；`stop_reason` / `finish_reason` 为枚举 |

无论你用什么，找到它保存停止原因和 usage 的位置，并在每次调用时检查这两者。

## 交付

`outputs/skill-response-inspector.md` 是一个技能（skill），用于审计调用 LLM API 的代码中是否存在忽略停止原因、未检查截断、工具调用时 `content` 为 `null`、以及丢弃 usage 的问题，并添加一个归一化的响应类型。

## 练习

1. **简单。** 用一张价格表给 `Completion` 加一个 `cost` 属性（第 8 课）。
2. **中等。** 当 `truncated` 为真时，自动发送后续请求（「从你刚才停下的地方继续」）并把各部分拼接起来。在 `max_tokens=4` 上测试。
3. **中等。** 找一个 llama3.2 第一个 token 概率低于 60% 的问题。在温度 0.8 下多次运行，答案会变化吗？
4. **困难。** 把流式响应（阶段 0 · 第 6 课）解析成同样的 `Completion`，包括最后的 usage 数据块。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 停止原因（Stop reason） | 「finish_reason」 | 生成结束的原因：自然停止、token 上限、工具调用或过滤器 |
| 截断（Truncation） | 「它被截断了」 | 生成触达 `max_tokens`；即使文本看起来完整，它也是不完整的 |
| Usage | 「token 计数」 | 服务商为本次调用计费的输入和输出 token |
| Logprob | 「置信度」 | 模型给它所选 token 的概率的对数 |
| Top logprobs | 「备选」 | 某个位置上最有可能的 token 及其 logprob |

## 延伸阅读

- [OpenAI API 参考，Chat completion object](https://platform.openai.com/docs/api-reference/chat/object)
- [Anthropic，Messages API：停止原因](https://docs.anthropic.com/en/api/handling-stop-reasons)
- [Ollama API，Generate a chat completion](https://github.com/ollama/ollama/blob/main/docs/api.md#generate-a-chat-completion)
- [OpenAI Cookbook，Using logprobs](https://cookbook.openai.com/examples/using_logprobs)
