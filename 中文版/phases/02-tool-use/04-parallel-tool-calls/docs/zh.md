# 并行工具调用

> 当一回合请求多个独立的查询时，同时运行它们，把每个结果按它自己的 id 返回，永远不要以模型没有要求的顺序去执行两个副作用。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 2 · 课程 1–3
**Time:** 约 45 分钟

## 学习目标

- 用线程或 asyncio 并发运行一回合中的工具调用，并按调用 id 匹配、按模型的顺序返回结果。
- 隔离失败，并对整批调用施加一个截止时间。
- 让有副作用的工具保持顺序执行，而只读工具并行运行。
- 检测模型把多个值塞进一个参数的情况，并把它拆散成并行调用。

## 问题所在

"浦那、奥斯陆和利马的天气怎么样？"需要三次查询。如果每次耗时 300 毫秒，并且你一个接一个地运行，用户要等将近一秒钟，模型才开始回答。一起运行则只需 300 毫秒。

API 支持这一点：一条助手消息可以包含多个 `tool_calls`，每个都有自己的 id。你的循环必须运行它们、把结果分开保存，并把每个结果按正确的 id 发回。而且还必须小心：并行运行"发送邮件"和"更新记录"可能以错误的顺序完成。

实时运行中还有一个意外：模型一开始并不总是把工作拆成并行调用。

## 概念

### 什么可以并行运行

| 一回合中的调用 | 如何运行 |
|-------------------|---------|
| 多个读取（天气、汇率、搜索） | 并发 |
| 一个读取和一个写入 | 读取并发，然后写入 |
| 多个写入 | 一次一个，按模型的顺序 |
| 需要另一个调用结果的调用 | 不在同一回合：模型必须等待第一个结果 |

API 只有在模型认为调用彼此独立时，才会把它们放进同一回合。在看到某个调用的结果之前，模型无法把它用在另一个调用的参数里。

### 结果必须与 id 匹配

每条 `tool` 消息都带有它所回答调用的 `tool_call_id`。即使完成顺序不同，也要按模型请求的顺序返回。某些提供商会拒绝其中任何一个调用缺少结果的回合。

### 拆散（Fan-out）

如果一个工具只接受一个城市，但模型发送了 `city: "['Pune', 'Oslo', 'Lima']"`，意图很清楚：每个城市运行一次工具。把这样的调用拆成并行子调用，并把结果按原始 id 合并回来，是一种无损修复（阶段 3 · 课程 5），前提是工具没有副作用。

## 动手构建

```bash
cd code
python3 main.py
```

```text
5 read-only calls at 0.3s each: sequential 1.52s, threads 0.31s, asyncio 0.31s

mixed batch (results in the order the model asked):
  c1 get_weather  -> Pune: 22C
  c2 get_weather  -> Oslo: 22C
  c3 get_weather  -> error: LookupError: unknown city 'Atlantis'
  c4 get_fx       -> 1 USD = 0.92 EUR
  c5 append_note  -> note 1 saved
  c6 get_weather  -> Lima: 22C
  c7 append_note  -> note 2 saved
ledger order: ['first', 'second']

one call with a list crammed into 'city' -> fan-out to 3 parallel calls in 0.31s: 'Pune: 22C\nOslo: 22C\nLima: 22C'
```

### 第 1 步：`run_one`

运行单个调用，并且*总是*返回一条 `tool` 消息：要么是结果，要么在任何异常时返回 `error: …`。这正是让失败彼此隔离的原因：Atlantis 失败了，另外六个调用不受影响。

### 第 2 步：`run_parallel`

只读调用（`parallel_safe=True`）进入线程池；`cf.wait(..., timeout=deadline)` 限制整批调用，任何未完成的调用都会得到一个超时结果。然后有副作用的调用按模型顺序一个接一个运行：账本显示先是 `first`，再是 `second`。最后，结果按原始调用的顺序放回去。

### 第 3 步：`run_async`

用 asyncio 实现同样的功能：阻塞的工具通过 `asyncio.to_thread` 在线程中运行，每个都带 `wait_for`，`gather` 按输入顺序返回结果。当你的工具是异步的（比如 `httpx` 这样的 HTTP 客户端）时，使用这种形式。

### 第 4 步：llama3.2 实际做了什么

```bash
python3 main.py --live
```

```text
What's the weather in Pune, Oslo and Lima?
  model asked for 1 call(s): get_weather({"city": "['Pune', 'Oslo', 'Lima']"})
  as asked, sequential 0.30s -> ["['Pune', 'Oslo', 'Lima']: 22C"]
  fan-out + parallel   0.31s -> ['Pune: 22C | Oslo: 22C | Lima: 22C']
Give me the USD exchange rates for EUR, INR and GBP.
  model asked for 1 call(s): get_fx({"code": "['EUR', 'INR', 'GBP']"})
  as asked, sequential 0.31s -> ["1 USD = 1.0 ['EUR', 'INR', 'GBP']"]
  fan-out + parallel   0.31s -> ['1 USD = 0.92 EUR | 1 USD = 84.1 INR | 1 USD = 0.79 GBP']
What's the weather in Tokyo, and the USD to EUR rate?
  model asked for 2 call(s): get_weather({"city": "Tokyo"}), get_fx({"code": "EUR"})
  as asked, sequential 0.60s -> ['Tokyo: 23C', '1 USD = 0.92 EUR']
  fan-out + parallel   0.30s -> ['Tokyo: 23C', '1 USD = 0.92 EUR']
Compare the weather in Delhi and Mumbai.
  model asked for 1 call(s): get_weather({"city": "['Delhi', 'Mumbai']"})
  as asked, sequential 0.31s -> ["['Delhi', 'Mumbai']: 27C"]
  fan-out + parallel   0.31s -> ['Delhi: 23C | Mumbai: 24C']
```

1. **当调用是针对不同工具时，模型确实发出了真正的并行调用**，一起运行把时间减半（0.60 秒 → 0.30 秒）。
2. **当它需要多次使用同一个工具时，它从不发出多个调用。** 四个提示中有三个，它把一个 Python 风格的列表塞进了字符串参数，尽管每个工具描述都写着"一个城市"或"一个货币代码"。
3. **工具静静地返回了胡说八道。** `get_weather` 欣然报告了一个名叫 `['Pune', 'Oslo', 'Lima']` 的城市天气。没有错误，因此没有任何东西会提醒模型或你。接受任意字符串的工具必须提防这一点。
4. **拆散修复了全部三个问题**：每个项目一个子调用，并行运行，结果按模型原始调用 id 合并，因此模型对它发出的每次调用都恰好得到一个结果。

拆散只适用于 `parallel_safe` 工具。把 `append_note(text="['a', 'b']")` 拆成两次写入，这是对意图的猜测，而且会把副作用翻倍，所以不动它。

### 运行测试

```bash
python3 -m unittest -v test_main
```

九个测试：并行与顺序结果相同但更快、结果按模型顺序、失败隔离、副作用有序、整批截止时间、asyncio 版本、列表检测（包括列表字符串永远不被当作代码求值）、拆散的拆分与重组，以及有副作用的工具永不拆散。

## 运用它

| API / 框架 | 并行工具调用 |
|-----------------|---------------------|
| OpenAI | 每条消息多个 `tool_calls`；`parallel_tool_calls: false` 会关闭它 |
| Anthropic | 每条消息多个 `tool_use` 块；所有 `tool_result` 在一条用户消息中发回；`disable_parallel_tool_use` |
| LangGraph `ToolNode` | 并发运行一条消息中的工具调用 |
| OpenAI Agents SDK | 并发运行同一回合的函数工具 |

对于一个通常会被多次调用的工具，也可以考虑提供一个接受列表的批处理版本（`get_weather(cities: list[str])`）。课程 6 讨论了这一设计选择。

## 交付它

`outputs/skill-parallel-tool-execution.md` 是一项技能，它为智能体的工具步骤加入并发执行：把工具分类为并行安全或不安全，带截止时间并发运行读取，保持写入有序，按 id 按序返回结果，并为被塞进列表的参数加入拆散。

## 练习

1. **简单。** 设置 `max_workers=2` 并运行 5 次调用。先预测时间，再测量。
2. **中等。** 不用拆散，而是让 `get_weather` 拒绝看起来像列表的字符串，并提示"每个城市调用一次 get_weather"。用第二轮往返运行实时提示。llama3.2 在出错后会分别调用吗？
3. **中等。** 在 `get_weather` 旁边加一个批处理工具 `get_weather_many(cities: list[str])`。对于"Pune, Oslo and Lima"，llama3.2 会选哪个？
4. **困难。** 给有副作用的工具一个 `resource` 键（例如它们写入的记录），把对*不同*资源的写入并行运行，同时保持对同一资源的写入有序。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 并行工具调用（Parallel tool calls） | "多个工具调用" | 一个助手回合中的多个工具调用，意在彼此独立 |
| 并行安全（Parallel-safe） | "只读" | 并发执行不会改变结果的工具 |
| 批次截止时间（Batch deadline） | "超时" | 对整组调用的限制，这样一个慢工具就不会拖住整个回合 |
| 拆散（Fan-out） | "拆分" | 把一个带有一组值的调用变成每个值一次调用 |
| 调用 id（Call id） | "tool_call_id" | 把每个结果与其所回答调用连接起来的 id |

## 延伸阅读

- [OpenAI, Function calling: parallel function calling](https://platform.openai.com/docs/guides/function-calling#parallel-function-calling)
- [Anthropic, Parallel tool use](https://docs.anthropic.com/en/docs/agents-and-tools/tool-use/implement-tool-use#parallel-tool-use)
- [Python docs, `concurrent.futures.wait`](https://docs.python.org/3/library/concurrent.futures.html#concurrent.futures.wait)
- [Python docs, `asyncio.gather`](https://docs.python.org/3/library/asyncio-task.html#asyncio.gather)
