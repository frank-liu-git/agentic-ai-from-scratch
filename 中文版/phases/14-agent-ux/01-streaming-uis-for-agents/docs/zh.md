# 为智能体构建流式 UI

> 一个沉默工作三十秒的智能体会让人以为它坏了，即使它并没有。把它正在做的事情作为带类型的事件流式输出，并让这条流在连接断开后依然能够恢复。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 0 · 使用 SSE 的流式响应；阶段 3 · 流式输出智能体的步骤；13.01 · 从笔记本到服务
**Time:** 约 45 分钟

## 学习目标

- 为智能体运行设计一套事件协议（`run.started`、`step.started`、`tool.started`、`tool.finished`、`text.delta`、`run.completed`），让 UI 无需了解智能体内部即可渲染。
- 从一个只追加（append-only）的事件日志中以服务器发送事件（server-sent events）的形式提供，带上 id、`retry` 和保活注释。
- 使用 `Last-Event-ID` 在连接断开后恢复：不重复、不遗漏。
- 衡量流式输出到底改变了什么：用户看到进展的时间，与总运行时长的对比。

## 问题所在

阶段 0 流式输出的是一次模型调用的 token。智能体运行则不同：它包含多次模型调用和工具调用，而大部分等待发生在 token *之间*——也就是工具运行时。如果只流式输出最终答案的 token，用户在运行的大部分时间里仍然只能盯着一个旋转的加载图标。

而且连接会断。用户在火车上、代理在 60 秒后掐断空闲连接、笔记本进入睡眠。如果 UI 每次都得重新开始运行（或者在运行中丢失位置），长时间运行就变得不可用。

## 核心概念

### 事件，而非 token

| 事件 | 携带内容 | UI 显示 |
|------|----------|---------|
| `run.started` | 任务 | 任务内容、工作中指示器 |
| `step.started` | 步骤编号 | 步骤列表中的新一行 |
| `tool.started` | 工具、参数 | 「… 正在搜索订单」 |
| `tool.finished` | 是否成功、耗时、简短预览 | 「✓ search_orders 400 ms：…」 |
| `text.delta` | 几个词 | 逐渐增长的答案 |
| `run.completed` / `run.failed` | 步骤数 / 错误 | 完成，或清晰的错误 |

UI 只依赖这些事件类型。你可以更换智能体的模型或工具而无需改动 UI，这与阶段 15 中钩子（hooks）带来的解耦是一样的。

### 为什么要用事件日志

服务端把每个事件追加到该次运行的日志中，赋予递增的 id，然后*从*日志中流式输出。这带来三点好处：
- **恢复。** 重连的客户端发送 `Last-Event-ID: 6`，就能拿到第 7 个及之后的事件。
- **后来加入者。** 第二个标签页或页面刷新，可以拿到截至目前为止的完整运行过程。
- **解耦。** 智能体永远不会等待慢客户端。它只管追加事件然后继续。

### 重要的 SSE 细节

| 行 | 用途 |
|----|------|
| `id: 7` | 让浏览器的 `EventSource` 在重连时自动发送 `Last-Event-ID` |
| `event: tool.finished` | 客户端监听的事件类型 |
| `data: {...}` | 单行的 JSON |
| `retry: 1000` | 浏览器重连前等待的时长 |
| `: keep-alive` | 每隔几秒发送一条注释，避免空闲代理关闭连接 |

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：日志

```python
class RunEvents:
    def emit(self, type_, **data):
        with self.cond:
            self.events.append({"id": len(self.events) + 1, "type": type_, ...})
            self.cond.notify_all()

    def after(self, last_id, timeout):          # block until there's something after last_id
```

### 第 2 步：流

```python
last = int(self.headers.get("Last-Event-ID") or 0)
while True:
    events, closed = run.after(last, timeout=2.0)
    if not events and not closed:
        self.wfile.write(b": keep-alive\n\n")
    for e in events:
        self.wfile.write(sse(e))
        last = e["id"]
    if closed and last >= len(run.events):
        return
```

如果客户端断开，写入会抛出异常，处理器返回，而运行继续。UI 之后可以再回来。

### 第 3 步：一个会断开一次的客户端

演示中的客户端读取六个事件，关闭连接，然后用 `Last-Event-ID: 6` 重新连接。

### 输出

```text
what the user sees, with timestamps:

   0.01s  ▶ Why did order 991's refund fail?
   0.01s    … search_orders({"order_id": "991"})
   0.41s    ✓ search_orders 400 ms: order 991: refund REJECTED by bank, code 51 (insufficient fu
   0.41s    … lookup_code({"code": "51"})
   0.41s    (connection dropped after event 6; reconnecting with Last-Event-ID: 6)
   0.71s    ✓ lookup_code 300 ms: code 51: the merchant account had insufficient funds at the
   0.71s    first words of the answer on screen
   1.34s  ■ done in 3 steps

  events received: 40 of 40; duplicates: 0; gaps: []
  streamed: first tool shown at 0 ms, first answer words at 0.71 s; without streaming, nothing until 1.33 s
```

这里的运行很短。用真实的工具和模型，一次 30 秒的运行会立刻流式输出第一次工具调用，而非流式 UI 则在 30 秒内什么也不显示。重连没有丢失任何东西：40 个事件全部按顺序收到。

### 运行测试

```bash
python3 -m unittest -v
```

测试通过真实的 HTTP 进行流式传输：完整运行一次、断开再恢复、运行结束后重连，以及根据事件构建屏幕内容。

## 应用场景

| 关注点 | 这里 | 生产环境 |
|--------|------|----------|
| 传输 | `http.server` 上的 SSE | SSE（浏览器中的 `EventSource`），当客户端也要发送数据时用 WebSocket（审批，第 3 课） |
| 事件日志 | 内存中的列表 | Redis Streams、Postgres，或持久化日志（阶段 13，第 2 课） |
| 事件类型 | 自定义的 | AG-UI 之类的协议定义了标准智能体事件类型；厂商 SDK 会流式输出自己的运行事件 |
| 代理 | `X-Accel-Buffering: no`、保活注释 | 在代理或 CDN 上为流式路由禁用响应缓冲 |

## 交付成果

`outputs/skill-agent-event-stream.md` 是一项关于设计智能体事件流的技能：事件类型、每个事件的载荷、恢复语义，以及 UI 为每个事件渲染什么。

## 练习

1. **简单。** 为耗时较长的工具增加 `tool.progress` 事件（例如「第 3 页，共 10 页」），并把它渲染成进度条。
2. **中等。** 批量发送 `text.delta` 事件：每 50 毫秒发送一条，包含自上次以来的所有词，而不是每个词发一条。测量事件数量以及视觉上的流畅度。
3. **中等。** 用 `EventSource` 在浏览器中打开流（提供一个小的 HTML 页面），运行中掐断服务端连接，观察浏览器如何自行用 `Last-Event-ID` 重连。
4. **困难。** 把事件日志保存到 SQLite，让客户端即使在*服务端*重启后也能恢复，并结合阶段 13 的持久化运行，使运行本身也能恢复。

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| 服务器发送事件（server-sent events） | 「SSE」 | 在普通 HTTP 响应上单向传输文本事件的流 |
| 事件日志 | 「运行事件」 | 只追加、有序、带 id 的运行事件列表 |
| `Last-Event-ID` | 「恢复」 | 重连客户端发送的请求头，让服务端从该事件之后继续 |
| 保活注释 | 「心跳」 | 为保持空闲连接不断开而发送的 SSE 注释行 |
| 首个进展时间 | 「感知延迟」 | 用户多久才能看到智能体开始做事 |

## 延伸阅读

- [WHATWG HTML 标准，Server-sent events](https://html.spec.whatwg.org/multipage/server-sent-events.html)
- [MDN，使用服务器发送事件](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events/Using_server-sent_events)
- [AG-UI 协议](https://docs.ag-ui.com/)
- [OpenAI Agents SDK，流式输出](https://openai.github.io/openai-agents-python/streaming/)
