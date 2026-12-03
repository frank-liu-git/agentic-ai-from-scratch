# 通过原始 HTTP 调用 LLM

> 每个 SDK 都只是对一次 HTTP POST 的薄封装。亲手把那个 POST 用两种重要格式写一遍，从此任何 SDK 错误都不再是谜。

**Type:** 构建
**Languages:** Python 3.10+（仅用标准库）
**Prerequisites:** 阶段 0 · API 密钥、服务商与速率限制
**Time:** 约 45 分钟

## 学习目标

- 只用 `urllib`，以 OpenAI 兼容格式和 Anthropic Messages 格式向 LLM 发送带工具的聊天请求。
- 在两种格式之间转换一段对话，包括工具调用和工具结果。
- 把两种响应归一成同一个 `Reply`：文本、工具调用、停止原因、token 用量。
- 把 HTTP 故障（401、429、连接被拒）映射成一个携带 `Retry-After` 的错误类型。

## 问题所在

你用过 `client.chat.completions.create(...)`。然后出了问题：

- `400: messages: roles must alternate between "user" and "assistant"`。是哪几条消息？你从没写过那样的 role。
- Anthropic SDK 要 `max_tokens`，要 `system` 作为单独参数，还要把工具结果放进一条*用户*消息里。你的 OpenAI 形状的历史记录塞不进去。
- 一条追踪记录里显示了一个 `tool_use` 块，而你不知道模型实际收到了什么。

一旦你见过线缆上的数据，这一切都说得通了。本课程中、以及所有框架中的每一次模型调用，最终都是 HTTP 上的一个 JSON body。本节课亲手写出这个 body，针对覆盖几乎所有服务商的两种格式。

## 核心概念

![两条通道：OpenAI 兼容的请求与响应，以及 Anthropic Messages 的请求与响应，两者都归一成一个包含 text、tool_calls、stop、input_tokens 和 output_tokens 的 Reply](assets/wire-formats.svg)

### 两种线缆格式

| | OpenAI 兼容 | Anthropic Messages |
|--|-------------------|--------------------|
| 端点 | `POST {base}/chat/completions` | `POST {base}/messages` |
| 鉴权 | `Authorization: Bearer <key>` | `x-api-key: <key>` + `anthropic-version: 2023-06-01` |
| 系统提示词 | 一条 `role: "system"` 的消息 | 顶层 `system` 字段 |
| `max_tokens` | 可选 | **必填** |
| 工具定义 | `{"type": "function", "function": {name, description, parameters}}` | `{name, description, input_schema}` |
| 模型请求工具 | `message.tool_calls[]`，参数是**JSON 字符串** | `tool_use` 内容块，`input` 是 JSON **对象** |
| 你返回结果 | 一条带 `tool_call_id` 的 `role: "tool"` 消息 | **用户**消息里的 `tool_result` 块 |
| 停止原因 | `finish_reason`：`stop` · `length` · `tool_calls` | `stop_reason`：`end_turn` · `max_tokens` · `tool_use` |
| 用量 | `prompt_tokens`、`completion_tokens` | `input_tokens`、`output_tokens` |

OpenAI 格式被 OpenAI、Ollama、Groq、vLLM、LM Studio、OpenRouter 使用，也（通过兼容端点）被 Gemini 和 Anthropic 使用。Anthropic 格式是 Claude 的原生格式，能使用 Claude 独有的功能。

### 在边缘归一

Agent 代码不该关心它跟哪种线缆说了话。响应一到，就在原地把它转成统一的内部结构（`Reply`）。这就是第 02 课“在边界校验”的规则，应用到服务商上。

## 动手构建

```bash
cd code
python3 main.py            # local fake server that speaks both formats
python3 main.py --live     # Ollama (or any AGENT_BASE_URL)
```

### 第 1 步：传输层

`post_json` 是约 20 行 `urllib`。有意思的部分是失败处理：两套 API 都把原因放在 `{"error": {"message": ...}}` 里，所以它读出这个，再加上 `Retry-After` 头，塞进一个统一的 `APIError(status, message, retry_after)`。连接被拒会变成 `status=0`，而不是原始的 `URLError`。

### 第 2 步：OpenAI 兼容请求

历史记录原样发送。工具被包进 `{"type": "function", "function": ...}`。解析器有一个陷阱：`arguments` 是一个**装着 JSON 的字符串**，所以需要 `json.loads`，而且它可能是畸形的（Phase 2 处理这个）。

### 第 3 步：Anthropic 请求

`to_anthropic_messages` 干真正的活：

- `system` 消息被抽出来放进顶层 `system` 字段。
- 带 `tool_calls` 的助手消息变成 `tool_use` 块。
- `tool` 结果变成**用户**消息里的 `tool_result` 块，连续的结果被合并成*一个*用户轮次。连续两条用户消息，正是“问题所在”里那个 “roles must alternate” 错误。

### 第 4 步：一个 Agent，两种线缆

`weather_round_trip` 提问、执行请求的工具、发回结果，并打印答案。同一个函数跑在两种格式上：

```text
[openai] same agent code, different wire format
  stop=tool_calls tools=[('get_weather', {'city': 'Bengaluru'})]  tokens in/out=61/17
  stop=stop       text="It's 27°C."
  last message sent: {"role": "tool", "tool_call_id": "call_1", "content": "{\"temp_c\": 27}"}

[anthropic] same agent code, different wire format
  stop=tool_calls tools=[('get_weather', {'city': 'Bengaluru'})]  tokens in/out=58/21
  stop=stop       text="It's 27°C."
  last message sent: {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "toolu_1", ...}]}
```

看各自的最后一行：含义相同，线缆不同。

### 第 5 步：错误

```text
status=401 retry_after=None  invalid api key
status=429 retry_after=7.0  rate limit exceeded
status=0   retry_after=None  connection failed: [Errno 61] Connection refused
```

把 `APIError` 直接喂给第 04 课的 `with_retries`：它知道该重试哪些状态、该等多久。

### 第 6 步：真实模型

Ollama 运行时，`--live` 通过它的 OpenAI 兼容端点把同样的往返发给 `llama3.2`。一次真实运行：

```text
stop=tool_calls tools=[('get_weather', {'city': 'Bengaluru'})]  tokens in/out=155/20
stop=stop       text='The current temperature in Bengaluru is 27 degrees Celsius.'
```

一次用本地模型完成的完整工具调用交互，约 20 行传输代码，没有用 SDK。

### 运行测试

```bash
python3 -m unittest -v test_main
```

假服务器是一个真正的 `ThreadingHTTPServer`，监听随机本地端口，所以测试走的是真实的 socket、请求头和状态码，不是 mock。编写本节课时，有一项测试失败，因为 urllib 发送的 `Anthropic-version` 首字母是大写：HTTP 头名不区分大小写，而假服务器把它们存进了区分大小写的 dict。比较头名时要不区分大小写。

## 应用

- **OpenAI SDK**：`client.chat.completions.create(model=..., messages=..., tools=...)` 构造的正是第 2 步的 body。把 `base_url` 指向 Ollama 或 Groq 仍然能用。
- **Anthropic SDK**：`client.messages.create(model=..., system=..., max_tokens=..., tools=...)` 构造第 3 步的 body，`content` 以块的形式返回。
- **LiteLLM** 和 **Vercel AI SDK** 在一个接口后面为几十家服务商做第 3 步的转换。
- 当 SDK 错误让你困惑时，打开 HTTP 日志（`OPENAI_LOG=debug`，或 `httpx` 日志）读 body。你现在知道它该长什么样了。

## 交付

`outputs/skill-wire-debugger.md` 是一份 skill，它接收一个失败的 LLM 请求或令人困惑的服务商错误，重建实际的 HTTP body，按本节的格式规则检查它，并修复它。

## 练习

1. **简单。** 给两个请求构造器都加上 `temperature` 和 `stop` 序列。各家服务商分别期望它们放在哪里？
2. **中等。** 加第三种线缆格式：Ollama 原生的 `/api/chat`（第 03 课）。它返回工具调用和用量的方式有什么不同？
3. **中等。** 让 `to_anthropic_messages` 能处理用户消息中的图片（OpenAI 格式中的 `{"type": "image_url", ...}` → Anthropic 的 `image` 块，带 base64 `source`）。
4. **困难。** 把这个 `LLM` 类接到 Phase 3 · 第 1 课的 Agent 循环里，替代 `openai_compatible_llm`，并在每次调用外面套上第 04 课的 `with_retries`。分别在 Ollama 上运行，如果有密钥也在 Anthropic 上运行。

## 关键术语

| 术语 | 大家怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 线缆格式（Wire format） | “API 形状” | 通过 HTTP 发送的确切 JSON body 和请求头 |
| 内容块（Content block） | “部件” | Anthropic 对消息的分类型片段：`text`、`tool_use`、`tool_result`、`image` |
| `finish_reason` / `stop_reason` | “为什么停” | 正常结束、撞到 token 上限，或想调用工具 |
| `tool_call_id` / `tool_use_id` | “调用 id” | 把每个工具结果关联到发起它的请求 |
| 归一化（Normalization） | “适配器” | 在边界处把每家服务商的响应转成统一的内部结构 |

## 延伸阅读

- [OpenAI API 参考，Chat Completions](https://platform.openai.com/docs/api-reference/chat/create)
- [Anthropic API 参考，Messages](https://docs.anthropic.com/en/api/messages)
- [Anthropic，工具使用：处理工具结果](https://docs.anthropic.com/en/docs/build-with-claude/tool-use/overview)
- [Ollama，OpenAI 兼容性](https://github.com/ollama/ollama/blob/main/docs/openai.md)
