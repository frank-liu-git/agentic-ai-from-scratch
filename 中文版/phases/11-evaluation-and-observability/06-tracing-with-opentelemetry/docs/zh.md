# 使用 OpenTelemetry 进行追踪

> 追踪（trace）是把智能体的运行表示成一棵树。智能体一个 span，每次模型调用和工具调用各一个子 span，这些工具调用的服务里再有孙 span，全部共享一个 trace ID。OpenTelemetry 标准化了形状，它的 GenAI 语义约定标准化了名称（`gen_ai.request.model`、`gen_ai.usage.input_tokens`、`gen_ai.tool.name`），所以任何后端都能读懂你智能体的追踪。先手工构建数据模型，然后用 30 行代码换成真正的 SDK。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库；可选的 `with_otel.py` 需要 `opentelemetry-sdk`）
**Prerequisites:** Phase 0 · Tracing from day one（从第一天开始追踪）；Phase 11 · Trajectory evaluation（轨迹评估）；Phase 7 · Streamable HTTP transport（Streamable HTTP 传输）
**Time:** 约 50 分钟

## 学习目标

- 实现带有 trace、span 和父 ID 的 span，以及跟随调用栈的上下文。
- 用 GenAI 语义约定属性为智能体、模型和工具 span 埋点。
- 用 W3C `traceparent` 头把追踪传播到另一个服务，并把错误记录为 span 状态。
- 以 OTLP JSON 格式导出 span，并在真正的 OpenTelemetry SDK 上运行同样的埋点。

## 问题所在

用户报告"智能体说它找不到价格"。你的日志里有来自三个进程的、每次模型调用一行和每次工具调用一行的记录，还与其他用户的请求交织在一起。哪个工具调用属于那段对话？是价格服务失败了，还是智能体传了个坏参数？整个运行花了多少 token？

日志回答"这个时刻发生了什么"。追踪回答"这个请求里发生了什么"，带有父子结构、时间信息，以及请求触及的每个服务中相同的 ID。

## 概念

| 部件 | 它是什么 |
|-------|------------|
| 追踪（Trace） | 一个请求的所有 span，共享一个 32 位十六进制的 `trace_id` |
| Span | 一次操作：名称、`span_id`、`parent_id`、起止时间、属性、事件、状态 |
| 上下文（Context） | "哪个 span 是当前 span"，这样新 span 成为它的子 span（Python `contextvars`） |
| 类型（Kind） | `INTERNAL`（智能体逻辑）、`CLIENT`（向外调用，例如模型 API）、`SERVER`（处理请求） |
| 状态（Status） | `UNSET`、`OK` 或带消息的 `ERROR`；异常也会成为 span 事件 |
| 传播（Propagation） | `traceparent: 00-<trace_id>-<span_id>-01` 把上下文带到另一个进程 |
| 导出器（Exporter） | 把完成的 span 发到某处：控制台、文件或 OTLP 端点 |

**GenAI 语义约定**（对照 `opentelemetry-semantic-conventions` 0.66b2 核对）：

| Span | 名称 | 关键属性 |
|------|------|----------------|
| 智能体运行 | `invoke_agent {agent}` | `gen_ai.operation.name=invoke_agent`、`gen_ai.agent.name` |
| 模型调用 | `chat {model}` | `gen_ai.operation.name=chat`、`gen_ai.provider.name`、`gen_ai.request.model`、`gen_ai.usage.input_tokens`、`gen_ai.usage.output_tokens`、`gen_ai.response.finish_reasons` |
| 工具调用 | `execute_tool {tool}` | `gen_ai.operation.name=execute_tool`、`gen_ai.tool.name`、`gen_ai.tool.call.id` |

GenAI 约定仍标记为开发中，所以名称可能在不同版本间变化。固定你遵循的版本。

**内容是选择加入的。** 提示词和补全可能包含个人数据。约定把捕获它们视为可选，本课也一样（`TRACE_CAPTURE_CONTENT=1`）。

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：span 与上下文

```python
@contextmanager
def start_as_current_span(self, name, kind="INTERNAL", parent=None, **attributes):
    current = _current.get()
    if parent:                       # continuing a trace from another process
        trace_id, parent_id = parent
    elif current:                    # child of whatever span is current
        trace_id, parent_id = current.trace_id, current.span_id
    else:                            # a new trace
        trace_id, parent_id = secrets.token_hex(16), None
    ...
    token = _current.set(span)
    try:
        yield span
    except Exception as exc:
        span.record_exception(exc)
        raise
    finally:
        span.end_ns = time.time_ns()
        _current.reset(token)
```

`contextvars` 跟随调用栈，而且能跨 `asyncio` 任务工作，这就是 OpenTelemetry 的 Python SDK 使用它的原因。

### 第 2 步：给智能体埋点

`traced_llm` 把模型函数包在一个 `chat {model}` CLIENT span 中，并记录 token 用量。`run_agent` 打开 `invoke_agent shopper`，每次工具调用各一个 `execute_tool {name}` span。工具异常记录在工具 span 上，并作为观察结果返回给模型（第二阶段）：追踪显示错误，而智能体继续运行。

### 第 3 步：跨越进程边界

```python
out = tools[name](**args, traceparent=traceparent(tool_span))     # the agent side
...
with REMOTE.start_as_current_span(f"GET /price/{item}", kind="SERVER",
                                  parent=parse_traceparent(traceparent)): ...   # the service side
```

价格服务是一个独立的 `Tracer`，代表另一个进程。它从请求头延续追踪，于是它的 span 加入智能体的树。通过 HTTP——包括 MCP 的 Streamable HTTP 传输和 A2A 的 HTTP 调用——它作为一个普通的 HTTP 头传播。

### 第 4 步：运行它

```text
trace a2390d54962de6143c8f38ca9c89ec13 (10 spans, 2 services):

invoke_agent shopper                       48.7 ms
  chat llama3.2                              12.5 ms  model=llama3.2, input_tokens=312, output_tokens=41
  execute_tool price                          3.5 ms  name=price
    GET /price/notebook                         3.3 ms
  execute_tool price                          3.8 ms  name=price  ERROR KeyError: "no price for 'pens'"
    GET /price/pens                             3.8 ms    ERROR KeyError: "no price for 'pens'"
  chat llama3.2                              12.5 ms  model=llama3.2, input_tokens=401, output_tokens=22
  execute_tool price                          3.7 ms  name=price
    GET /price/pen                              3.6 ms
  chat llama3.2                              12.5 ms  model=llama3.2, input_tokens=455, output_tokens=15

tokens: 1168 in / 78 out · spans with errors: ['execute_tool price', 'GET /price/pens']
OTLP-shaped JSON: 9,646 bytes written
```

用户的问题一眼就能看清。智能体请求了 `pens`（复数），价格服务没有该商品，智能体下一轮用 `pen` 重试。整个运行用了 1,168 个输入 token。（模型是脚本化的；token 数来自脚本。）

### 第 5 步：真正的 SDK

`with_otel.py` 通过一个针对 `opentelemetry-sdk` 1.45.2 的 30 行适配器，原样复用 `run_agent` 和 `traced_llm`，使用内存导出器，服务端用官方的 `TraceContextTextMapPropagator`：

```text
10 spans, trace ids: ['938d60a7a62aa9a2ed5fe5e1706e1e9a']
invoke_agent shopper                 INTERNAL status=UNSET
  chat llama3.2                        CLIENT   status=UNSET input_tokens=312
  execute_tool price                   INTERNAL status=UNSET
    GET /price/notebook                  SERVER   status=UNSET
  execute_tool price                   INTERNAL status=ERROR
    GET /price/pens                      SERVER   status=ERROR
  ...
```

同一棵树，两个"服务"共享一个 trace ID。真正的 SDK 自己把服务端 span 设成了 `ERROR`：`start_as_current_span` 默认记录异常并设置状态。把内存导出器换成 OTLP 导出器，这些 span 就会发往 Jaeger、Grafana Tempo、Honeycomb、Langfuse、Phoenix 或任何 OTLP 后端。

### 运行测试

```bash
python3 -m unittest -v
```

## 实际应用

| 工具 | 与 OpenTelemetry 的关系 |
|------|-------------------------------|
| OpenTelemetry SDK + OTLP 导出器 | 标准；厂商中立 |
| OpenLLMetry、OpenInference | 自动埋点库，为流行的 SDK 和框架生成 GenAI span |
| Langfuse、Arize Phoenix、LangSmith、Braintrust、Honeycomb、Datadog | 接受 OTLP 追踪的后端（许多也有自己的 SDK） |
| 框架追踪（Agents SDK、LangGraph、Pydantic AI/Logfire） | 内置追踪，通常可导出到 OTLP |

用 OpenTelemetry 埋点一次，你就能更换后端而不触碰智能体代码。

## 交付成果

`outputs/skill-agent-tracing.md` 是一份为智能体添加追踪的技能：智能体、模型和工具 span 的名称与 GenAI 属性、错误状态、向工具和服务传播 `traceparent`、内容捕获策略，以及导出器选择。

## 练习

1. **简单。** 给智能体 span 加上 `gen_ai.conversation.id`，并从导出的 JSON 中打印每段对话的总 token。
2. **中等。** 在一个假搜索工具周围添加 `retrieval` span（`gen_ai.operation.name=retrieval`），把返回的文档数作为属性。
3. **中等。** 用 `http.server` 写一个读取 `traceparent` 头的微型 HTTP 价格服务，让 `price()` 用 `urllib` 调用它。检查 trace ID 跨进程一致。
4. **困难。** 把 `with_otel.py` 指向真实后端：添加 `opentelemetry-exporter-otlp`，在 Docker 中本地运行 Jaeger 或 Phoenix，发送追踪。然后用同样的方式追踪第 10 阶段的迷你编码智能体。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 追踪（Trace） | "一个请求的旅程" | 共享一个 trace ID 的所有 span |
| Span | "一步" | 一次带属性、事件和状态的计时操作 |
| 上下文传播（Context propagation） | "把追踪传下去" | 跨函数、异步和进程边界携带 trace 和 span ID |
| traceparent | "追踪头" | 在服务之间携带追踪上下文的 W3C 头 |
| 语义约定（Semantic conventions） | "标准属性名" | 约定的名称，如 `gen_ai.usage.input_tokens`，让工具理解你的数据 |
| OTLP | "OpenTelemetry 协议" | 把遥测数据发往收集器和后端的线格式 |

## 延伸阅读

- [OpenTelemetry：生成式 AI 语义约定](https://opentelemetry.io/docs/specs/semconv/gen-ai/)
- [OpenTelemetry：GenAI 智能体与框架 span](https://opentelemetry.io/docs/specs/semconv/gen-ai/gen-ai-agent-spans/)
- [W3C Trace Context](https://www.w3.org/TR/trace-context/)
- [OpenTelemetry Python 文档](https://opentelemetry.io/docs/languages/python/)
- [OTLP 规范](https://opentelemetry.io/docs/specs/otlp/)
