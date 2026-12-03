# 从第一天开始做追踪

> 你没法从一次 Agent 运行的最终答案里调试出第 38 步出了什么问题。从第一行代码起，就把每次模型调用和工具调用记录成一个 span，这门课后面每个阶段都会变轻松。

**Type:** 构建
**Languages:** Python 3.10+（仅用标准库）
**Prerequisites:** 阶段 0 · 面向 Agent 的 Python 与 TypeScript
**Time:** 约 35 分钟

## 学习目标

- 解释 trace（追踪）和 span（跨度），以及为什么 Agent 比普通 Web 服务更需要它们。
- 用 `contextvars` 构建一个带嵌套 span 的追踪器，在线程和 asyncio 任务间都保持正确。
- 用 OpenTelemetry 的 GenAI 属性名（`gen_ai.*`）记录模型和工具调用，让追踪以后能移植到真实工具上。
- 把追踪导出为 JSONL，清洗机密，并渲染一张瀑布图，显示时间和 token 都花在哪了。

## 问题所在

一个 Agent 把一个客服问题答错了。是模型的错、检索的错，还是某个工具失败后被掩盖了？最终答案告诉不了你。而且 Agent 运行很长：一个编码 Agent 为一项任务可能做 50 多次模型调用和 100 多次工具调用。`print()` 调试撑不起这个规模，而在生产环境出问题*之后*再加日志也太晚了，因为那次运行已经没了。

如果你一开始就做，修复成本很低。从第一天起把每次模型调用和工具调用都包进一个 **span**。后面的阶段都依赖它：评测（Phase 11）给*轨迹*打分，而轨迹就是追踪；调试卡住的循环（Phase 3）从“把追踪给我看”开始。

## 核心概念

### 追踪与 span

| 概念 | 它是什么 | 在 Agent 中 |
|---------|------------|-------------|
| **Trace（追踪）** | 一次请求中发生的一切，共享一个 `trace_id` | 一次 Agent 运行 |
| **Span（跨度）** | 一次带名字、开始、结束、状态、属性的计时操作 | 一次模型调用、一次工具调用、整次运行 |
| **Parent（父级）** | 本 span 开始时正处于活跃状态的那个 span | Agent 运行是它各次模型调用的父级 |
| **Attributes（属性）** | 关于该 span 的键值事实 | 模型、token、工具名、参数 |
| **Events（事件）** | span 内带时间戳的备注 | 一个异常、一次重试 |

### GenAI 语义约定

OpenTelemetry 为 LLM 工作定义了标准属性名。现在就用它们，意味着以后你的追踪能在 Jaeger、Grafana、Langfuse、Phoenix 等工具里直接用，无需改名：

| 属性 | 示例 |
|-----------|---------|
| `gen_ai.operation.name` | `chat`、`execute_tool`、`invoke_agent` |
| `gen_ai.request.model` | `llama3.2` |
| `gen_ai.usage.input_tokens` / `gen_ai.usage.output_tokens` | `412` / `28` |
| `gen_ai.response.finish_reasons` | `["tool_calls"]` |
| `gen_ai.tool.name` / `gen_ai.tool.call.id` | `lookup_order` / `call_2` |
| `gen_ai.agent.name` | `support-bot` |

这些约定仍标记为*开发*状态，所以名字可能变化。把它们集中在代码里的一个地方。

### 上下文传播

“哪个 span 是父级？”必须自动回答，否则没人愿意加埋点。`contextvars.ContextVar` 保存当前 span：

- **asyncio 任务**在创建时复制上下文，所以并发任务不会搞混各自的父级。
- **新线程**以**空**上下文启动。在普通线程里创建的 span 会成为一个新根，脱离本次运行，除非你把上下文传进去（`contextvars.copy_context().run(fn)`）。本节的测试固定了这个行为，让你知道它的存在。

### 两条规则

1. **记录错误，绝不吞掉。** 失败的 span 标记为 `error`，加一个 `exception` 事件，异常重新抛出。
2. **导出前清洗。** 追踪包含提示词、参数，有时还有请求头。在它们被写到任何地方之前，先经过脱敏器（第 04 课）。

## 动手构建

```bash
cd code
python3 main.py                      # traces a scripted support agent
python3 main.py traces/run.jsonl     # re-render the saved trace
```

### 第 1 步：`Span` 和 `Tracer.span()`

`with tracer.span("chat llama3.2", {"gen_ai.operation.name": "chat"}) as s:` 创建一个 span，其父级是当前所处的任意 span，它自己成为当前 span，退出时恢复前一个。即使发生异常也是如此，异常会被记录并重新抛出。

### 第 2 步：给 Agent 加埋点

`run_agent` 把整次运行包在 `invoke_agent` 里，每次模型调用包在 `chat …` 里并带 token 用量，每次工具调用包在 `execute_tool …` 里并带工具名、调用 id 和参数。其中一个工具（`lookup_order` 查找不存在的订单）抛错：span 记录错误，循环继续。

本节的第一版自动把 `gen_ai_usage_input_tokens=` 这样的关键字参数转换成点号名，结果生成了 `gen.ai.usage_input_tokens`，而汇总行悄悄报告了 **0 次模型调用**。在 `input_tokens` 这类名字里下划线是有歧义的，所以追踪器现在显式接收字典形式的点号名。在埋点代码里，聪明是正确的敌人。

### 第 3 步：渲染瀑布图

```text
session                                595ms |████████████████████████████|
  invoke_agent support-bot             595ms |███████████████████████████ |
    chat scripted-model                123ms |█████                       | 412→28 tok
    execute_tool search_docs            55ms |     ███                    |
    chat scripted-model                105ms |        █████               | 530→31 tok
    execute_tool lookup_order           31ms |             █              | ERROR 'order A-1009 not found'
    chat scripted-model                 95ms |              █████         | 601→30 tok
    execute_tool lookup_order           32ms |                   █        |
    chat scripted-model                154ms |                    ███████ | 688→42 tok

4 model calls (477ms, 2231→131 tokens), 3 tool calls (118ms), errors: ['execute_tool lookup_order']
```

这张图一眼回答三个问题。时间花在模型调用（477ms）而不是工具（118ms）。输入 token 每步都在增长（412 → 688），因为历史在变长；这正是 Phase 4 要讲的代价曲线。有一个工具失败了，之后 Agent 换了个订单 id 重试。

### 第 4 步：导出

`export_jsonl` 每行写一个 JSON span，经过 `scrub()`。演示故意把一个假 API 密钥放进 span 属性；文件里是 `[REDACTED]`，演示打印 `redacted in file: True`。JSONL 便于追加、便于 grep，一行代码就能加载进 pandas 或 DuckDB。

### 运行测试

```bash
python3 -m unittest -v test_main
```

## 应用

- **OpenTelemetry SDK**（`opentelemetry-sdk`）：同样的 `with tracer.start_as_current_span(...)` 形态，外加通过 OTLP 导出到任意后端的 exporter。
- **OpenLLMetry / OpenInference** 用 `gen_ai.*` 属性自动埋点 OpenAI、Anthropic 和 LangChain 调用。
- **Langfuse**、**Arize Phoenix**、**LangSmith** 和 **Braintrust** 是专为 LLM 应用打造的追踪查看器。大多数接受 OTLP。
- **OpenAI Agents SDK** 和 **Claude Agent SDK** 内置发出 Agent 运行的追踪；Phase 9 你会把它们和你自己做的比较。

## 交付

`outputs/skill-trace-reader.md` 是一份 skill，读取 JSONL 格式的 Agent 追踪，回答“哪里出了问题，时间和 token 都花在哪了”：最慢的 span、失败的工具、每步 token 增长、重试循环，以及可疑的重复。

## 练习

1. **简单。** 用价格表给每个 chat span 加 `gen_ai.usage.cost_usd`，并在汇总中包含总成本。
2. **中等。** 让在 `ThreadPoolExecutor` 中创建的 span 挂到正确的父级上。用 `contextvars.copy_context().run` 包裹提交的函数。
3. **中等。** 给重新渲染命令加一个 `--slowest N` 选项，打印最慢的 N 个 span 及其属性。
4. **困难。** 用这个追踪器给 Phase 3 · 第 1 课的 Agent 循环加埋点，在 Ollama 上运行，比较一次成功运行的追踪和模型把工具调用写成文本的那次。

## 关键术语

| 术语 | 大家怎么说 | 实际含义 |
|------|-----------------|------------------------|
| Trace（追踪） | “运行日志” | 一次请求的所有 span，由共享的 `trace_id` 关联 |
| Span（跨度） | “一步” | 一次带属性、状态和父级的计时操作 |
| 上下文传播（Context propagation） | “父级跟踪” | 跨异步任务和线程自动知道当前 span |
| GenAI semconv | “gen_ai 属性” | OpenTelemetry 为 LLM 和 Agent 操作定义的标准属性名 |
| 瀑布图（Waterfall） | “时间线” | 把 span 画在共享时间轴上的条形图，按父级嵌套 |

## 延伸阅读

- [OpenTelemetry，生成式 AI 语义约定](https://opentelemetry.io/docs/specs/semconv/gen-ai/)
- [OpenTelemetry，Traces 概念](https://opentelemetry.io/docs/concepts/signals/traces/)
- [Python 文档，`contextvars`](https://docs.python.org/3/library/contextvars.html)
- [Anthropic，*Building Effective Agents*（关于可观测性与调试）](https://www.anthropic.com/research/building-effective-agents)
