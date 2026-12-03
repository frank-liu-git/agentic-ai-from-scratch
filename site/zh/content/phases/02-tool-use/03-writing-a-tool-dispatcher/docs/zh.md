# 编写工具调度器

> 从"模型请求了一个工具"到"函数运行"之间，有六个步骤。把它们都放在一个地方，这样每个工具都能免费获得它们。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 2 · 课程 1 和 2
**Time:** 约 60 分钟

## 学习目标

- 构建一个工具注册表，它能从函数签名生成 schema，并拒绝重名。
- 实现一个包含六个阶段的调度器：解析名称、解析参数、校验、钩子、带超时运行、序列化。
- 为每次调用返回一个带类型的结果（成功，或五种错误类型之一），并保留每个工具的统计信息。
- 衡量有多少真实的模型调用校验失败，并用无损参数强制转换（coercion）把它们救回来。

## 问题所在

课程 1 用一个三行的 `run_tool` 运行工具。在出现以下情况之前，它都能工作：

- 模型调用了 `get_wether`，
- 它把参数作为带尾随逗号的 JSON 字符串发送，
- 它给一个想要数字的参数发送了 `"amount": "250"`（字符串），
- 某个工具挂起了一分钟，
- 某个工具返回了一个 dataclass，或者 50,000 个字符，
- 有人要求 `send_email` 发往外部地址，
- 而你想知道哪个工具失败得最多。

如果每个工具各自处理这些情况，每个工具的处理方式都会不同，或者干脆不处理。调度器把它们处理一次。

## 概念

### 六个阶段

![一次工具调用穿过六个阶段（解析名称、解析参数、校验、钩子、运行、序列化）；前五个阶段中的每一个都可能带着一种错误类型退出，每条路径最终都以一个带字符串 content 的 Result 交回模型](assets/dispatcher.svg)

| 阶段 | 处理的失败 | 错误类型 |
|-------|-------------------|------------|
| 1. 解析名称 | 未知的工具名 | `unknown_tool` |
| 2. 解析参数 | 参数是字典或 JSON 字符串；JSON 损坏 | `bad_arguments` |
| 3. 校验（在可选的强制转换之后） | 缺失、多余或类型错误的参数 | `bad_arguments` |
| 4. 钩子 | 权限规则、速率限制、日志 | `denied` |
| 5. 带超时运行 | 工具内部的异常；挂起 | `tool_error`、`timeout` |
| 6. 序列化并限长 | dataclass、字典、`None`、巨大的结果 | — |

每条路径都返回一个 `Result`，其中带一个供模型使用的字符串 `content`，因此循环永远不会因为某个工具而崩溃。

### 强制转换：只做不会改变含义的转换

| 模型发送 | schema 要求 | 强制转换？ |
|------------|--------------|---------|
| `"250"` | number | 是：`250.0` |
| `"10"` | integer | 是：`10` |
| 可选参数的 `null` | integer | 是：丢弃它，使用默认值 |
| `"ten"` | integer | 否：带消息拒绝 |
| 必填参数的 `null` | string | 否：拒绝 |

## 动手构建

```bash
cd code
python3 main.py
```

```text
get_weather      ok               20.3 ms  {"city": "Pune", "temp_c": 24, "sky": "cloudy"}
convert_currency ok                0.1 ms  {"amount": 8410.0, "currency": "INR"}
search_docs      ok                0.0 ms  ["Refunds are issued within 5 days of approval."]
get_wether       unknown_tool      0.0 ms  error: unknown tool 'get_wether'. Available: ['convert_currency', 'get_weather', 'sea
convert_currency bad_arguments     0.0 ms  error: invalid arguments for convert_currency: 'amount' must be number, got str
convert_currency tool_error        0.1 ms  error: KeyError: 'JPY'
slow_report      timeout         210.1 ms  error: slow_report timed out after 0.2s
send_email       denied            0.0 ms  error: send_email may only send to @acme.example addresses, not 'someone@gmail.com'
send_email       ok                0.3 ms  ok
search_docs      bad_arguments     0.1 ms  error: arguments are not valid JSON (Illegal trailing comma before end of object)
```

十次调用覆盖了每条路径（演示在关闭强制转换的情况下运行，这样你能看到字符串形式的 amount 被拒绝）。

### 第 1 步：`Registry.tool()`

一个带选项的装饰器（`timeout`、`side_effect`）。它从类型提示和 docstring 构建 schema，并拒绝同名第二个工具，因为静默覆盖会把调用送到错误的函数。课程 2 构建更丰富的 schema（枚举、可选参数、每个参数的描述）；这个注册表只保留调度器需要的东西。

### 第 2 步：`Dispatcher.dispatch`

按顺序执行六个阶段，每个阶段都带着带类型的错误提前返回。两个细节：

- **超时**使用线程池：`future.result(timeout=...)` 在时间限制后停止*等待*。线程本身仍在后台继续运行。Python 无法杀死线程，所以真正失控的工具需要子进程。超时保护的是智能体的延迟，而不是机器。
- **钩子**在校验之后、执行之前运行，因此权限检查看到的是干净的参数，被拒绝的调用永远不会运行。`only_company_email` 会阻止 `send_email` 发往 `@acme.example` 之外的任何地址。

### 第 3 步：序列化并限长

`None` 变成 `"ok"`（模型需要*某个*观察结果），dataclass 变成字典，所有非字符串的东西变成 JSON，任何长于 `max_chars` 的内容都会被截断，并附一条说明截掉了多少。课程 9 会妥善地做这件事。

### 第 4 步：统计

`stats()` 给出每个工具的调用次数、成功次数、错误类型和延迟中位数。在生产中，这些数字告诉你哪些工具描述让模型困惑（大量 `bad_arguments`），以及哪些后端不稳定（`timeout`、`tool_error`）。

### 第 5 步：一个真实模型

```bash
python3 main.py --live
```

llama3.2 为六个请求各做了一次调用。实时模式把同样的六次调用分别通过一个严格调度器和一个带强制转换的调度器重放：

```text
strict dispatcher:
  get_weather({"city": "Lisbon"}) -> ok: {"city": "Lisbon", "temp_c": 26, "sky": "cloudy"}
  convert_currency({"amount": "250", "from_code": "EUR", "to_code": "INR"}) -> bad_arguments: error: invalid arguments for convert_currency: 'amount' must
  search_docs({"query": "Refunds processing time", "limit": "10"}) -> bad_arguments: error: invalid arguments for search_docs: 'limit' must be in
  convert_currency({"amount": "40", "from_code": "GBP", "to_code": "USD"}) -> bad_arguments: error: invalid arguments for convert_currency: 'amount' must
  get_weather({"city": "Nairobi"}) -> ok: {"city": "Nairobi", "temp_c": 27, "sky": "clear"}
  search_docs({"query": "shipping policy", "limit": null}) -> bad_arguments: error: invalid arguments for search_docs: 'limit' must be in
  ok 2/6

coercing dispatcher:
  ...
  ok 6/6
```

模型每次都选对了工具，并且每次都把*值*弄对了。但它在六次调用中有四次的*类型*错了：数字写成了字符串（`"250"`、`"10"`、`"40"`），以及给可选的 `limit` 传了 `null`。严格校验把四个好的调用变成了四个错误。无损强制转换把它们又变回了四个成功。（阶段 3 · 课程 5 发现了同样的"数字写成字符串"习惯，并表明 llama3.2 在出错后很少重试，因此拒绝这些调用本会损失四个答案。）

### 运行测试

```bash
python3 -m unittest -v test_main
```

十一个测试：从签名生成 schema、重名、每条调度路径、字符串结果、超时强制执行、钩子在执行前阻止、统计、强制转换修复的四次实时失败、有损的值仍然被拒绝、对一次实时调用做强制转换调度，以及序列化。

## 运用它

| 框架 | 它的调度器 |
|-----------|----------------|
| OpenAI Agents SDK | `FunctionTool` 配合 Pydantic 校验；`failure_error_function` 把异常变成面向模型的错误 |
| LangChain / LangGraph | `ToolNode` 运行工具调用；`handle_tool_errors` 把错误作为 `ToolMessage` 返回 |
| Claude Agent SDK | 工具处理器加上执行前的权限回调 |
| MCP 服务器 | 服务器根据工具的 `inputSchema` 校验输入，并返回 `isError: true` 的结果 |

## 交付它

`outputs/skill-tool-dispatcher.md` 是一项技能，它为智能体加入一个中心调度器：注册表、六个阶段、带类型的错误、无损强制转换、超时、权限钩子和每个工具的统计信息，并为每条路径配一个测试。

## 练习

1. **简单。** 添加一个 `rate_limit` 钩子：每个工具每分钟最多 3 次调用（使用注入的时钟）。
2. **中等。** 支持别名：用 `aliases=["weather"]` 注册 `get_weather`。这和猜测 `get_wether` 是一回事吗？为什么？
3. **中等。** 在子进程中运行慢工具，让超时真正能停下来。测量每次调用的开销。
4. **困难。** 让 `dispatch` 变成异步的，并并发运行独立的调用（课程 4 会这么做；先自己试试）。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 注册表（Registry） | "工具列表" | 名称 → 函数和 schema，名称唯一 |
| 调度器（Dispatcher） | "工具运行器" | 从工具调用到结果的单一代码路径，处理每一种失败 |
| 钩子（Hook） | "中间件" | 围绕每次调用运行的代码：权限、日志、速率限制 |
| 无损强制转换（Lossless coercion） | "类型修复" | 只在含义不可能改变时转换值（`"250"` → 250） |
| 带类型的错误（Typed error） | "错误码" | 一个类别（unknown_tool、bad_arguments、denied、timeout、tool_error），可以统计并据此行动 |

## 延伸阅读

- [OpenAI Agents SDK, Tools: function tools and error handling](https://openai.github.io/openai-agents-python/tools/)
- [LangGraph, ToolNode](https://langchain-ai.github.io/langgraph/how-tos/tool-calling/)
- [Model Context Protocol, Tools](https://modelcontextprotocol.io/docs/concepts/tools)
- [Python docs, `concurrent.futures`](https://docs.python.org/3/library/concurrent.futures.html)
