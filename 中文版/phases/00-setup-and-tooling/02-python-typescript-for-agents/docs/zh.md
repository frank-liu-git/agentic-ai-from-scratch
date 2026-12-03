# 面向 Agent 的 Python 与 TypeScript

> Agent 代码大部分时间都在等待：等模型、等工具、等网络。真正重要的语言特性，是那些让等待变得安全、有类型、可并发的特性。

**Type:** 构建
**Languages:** Python 3.10+（仅用标准库）、TypeScript（Node 23.6+，无需构建步骤）
**Prerequisites:** 阶段 0 · 你的 Agent 开发环境
**Time:** 约 60 分钟

## 学习目标

- 把聊天消息建模为带类型的数据，并在 JSON 进入程序的地方做校验。
- 并发运行大量耗时的模型或工具调用，带并发上限和每次调用的超时。
- 在 Python 和 TypeScript 中用生成器逐 token 流式输出回复。
- 能阅读两种语言的 Agent 代码，因为它们的模式一一对应。

## 问题所在

构建 Agent 不需要精通整个 Python，但你必须烂熟其中四个部分。大多数 Agent bug 恰好就藏在这四个地方：

- 一条 `role: "robot"` 的消息混了进去，三次调用之后 API 拒绝整个请求。
- 来自模型或工具的不可信 JSON，被当成已经是正确的形状直接使用。
- 五个工具调用一个接一个地跑，本来 1 秒的任务花了 5 秒。或者它们一起跑，其中一个卡住，整个 Agent 跟着卡死。
- 用户对着空白屏幕看了 8 秒，因为你等的是完整回复，而不是流式输出。

这门课里的每个框架（以及每个 SDK）都由这四块搭成。在这里学一次，剩下的课程讲的就都是 Agent，而不是语言特性了。

## 核心概念

| 需求 | Python | TypeScript |
|------|--------|------------|
| 一组固定的取值 | `Literal["system", "user", …]` | `type Role = "system" \| "user" \| …` |
| 记录类型 | `@dataclass(frozen=True)` | `interface Message { … }` |
| 校验不可信 JSON | `__post_init__` 抛异常 | 类型守卫 `isMessage(x): x is Message` |
| 并发运行调用 | `asyncio.gather(...)` | `Promise.all(...)` |
| 限制在途调用数 | `asyncio.Semaphore(n)` | N 个 worker 从队列取任务 |
| 让单次调用超时 | `asyncio.wait_for(coro, t)` | `Promise.race([p, timeout])` |
| 流式产出值 | 生成器：`yield` | 异步生成器：`async function*` |

### 在边界校验，内部信任

JSON 从三个地方进入 Agent：你的 API 响应、模型输出和工具结果。在它进入的那一刻**只解析校验一次**，转成带类型的对象。这道关口之后的代码可以信任类型；之前的代码什么都不能信。

### 并发关乎等待，而非计算

一次模型调用有约 99% 的时间在等网络。`async` 让一个线程同时等多组调用。两个护栏让它安全：

- **上限**（`Semaphore`）。服务商会限流，本地服务器会排队。绝不要无限制地发起调用。
- **每次调用超时**。一个卡住的调用必须变成错误*结果*，而不是冻住的 Agent。

`asyncio.gather` 按你传入的顺序返回结果，而不是按完成的顺序。当结果要对应回各个工具调用时，这很重要。

### 流式就是一个生成器

流式 API 会随时间把数据一块块交给你。生成器正是这种形状：调用方取一块，对它做点事（打印出来），再取下一块。第 06 课在此基础上实现一个真正的 SSE 流读取器。

## 动手构建

```bash
cd code
python3 main.py
node main.ts        # same ideas in TypeScript, Node 23.6+ runs .ts directly
```

### 第 1 步：带类型的消息

`Message` 是一个冻结的 dataclass，其 `role` 是 `Literal`。`__post_init__` 强制两条类型检查器管不到的规则：role 在运行时必须合法，`tool` 消息必须带 `tool_call_id`。

### 第 2 步：JSON 进出

`to_wire` 会丢掉空的可选字段（服务商出人意料地经常拒绝 `"tool_call_id": null`）。`from_wire` 解析不可信 JSON 并重建 `Message` 对象，于是错误的 role 就*在这里*以清晰的错误失败：

```text
rejected bad input: role must be one of ('system', 'user', 'assistant', 'tool'), got 'robot'
```

### 第 3 步：带上限和超时的并发

```text
3. four model calls, ~1s of waiting in total
    sequential: 1.06s   concurrent: 0.30s

   now all five, at most 3 in flight, 1s timeout each (one call hangs)
    finished in 1.30s, peak in flight: 3
    ok  summarize the doc    answer to 'summarize the doc'
    ...
    ERR hang forever         timed out after 1.0s
```

并发的耗时取决于*最慢*的那次调用，而不是所有调用之和。加上上限和超时后，本来要挂 5 秒的调用在 1 秒处被切断并报告，其他四个仍然成功。

### 第 4 步：用生成器做流式

`stream_tokens` 一次 yield 一个词，演示代码用 `flush=True` 在每块数据到达时就打印出来。在 TypeScript 中，`async function*` 加 `for await` 做同样的事。

### 第 5 步：TypeScript 双胞胎

`main.ts` 只用可擦除（*erasable*）的 TypeScript（类型和接口，不用 `enum`），所以 Node 无需编译器就能运行。注意那里的并发上限：N 个 worker 从一个共享索引里取任务。没有内置信号量时，这就是标准模式。

### 运行测试

```bash
python3 -m unittest -v test_main
```

测试套件检查往返转换、边界校验、真实的加速效果、并发上限、超时转成结果，以及生成器的惰性。如果安装了 Node 23.6+，它还会运行 `main.ts` 并检查其输出。

## 应用

- **Pydantic**（`BaseModel`）是大多数 Python Agent SDK 用来表示消息和工具参数的库：大规模地在边界做校验。
- **Zod** 在 TypeScript 中扮演同样角色（OpenAI 和 Vercel AI SDK 用它定义工具 schema）。
- **`asyncio.TaskGroup`**（Python 3.11+）是 `gather` 的结构化并发升级版。**anyio** 和 **trio** 走得更远。
- **`p-limit`** 是 TypeScript 中常用的 npm 并发上限包。
- 每个主流 SDK 都把流式暴露为迭代器：Python 中 `for chunk in stream:`，TypeScript 中 `for await (const chunk of stream)`。

## 交付

`outputs/prompt-agent-code-review.md` 是一份审查提示词，用来检查任意 Agent 代码库是否存在本课的四个故障点：未校验的 JSON、无上限的并发、缺少超时、非流式输出。

## 练习

1. **简单。** 把 `"developer"` 加为合法 role（有些服务商用它替代 `system`）。代码里还有什么需要改？
2. **中等。** 用 `asyncio.TaskGroup` 替换 `asyncio.gather`。当某次调用抛出一个你*没有*捕获的异常时，其他调用会怎样？
3. **中等。** 给 `call_one` 加重试：超时最多重试 2 次，延迟分别为 0.1s 和 0.2s。确保重试在休眠时不占着信号量。
4. **困难。** 用 `AbortController` 把 `run_concurrent` 移植到 TypeScript，让超时的调用被真正取消，而不只是被忽略。

## 关键术语

| 术语 | 大家怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 边界校验（Boundary validation） | “Parse, don't validate” | 在不可信 JSON 进入程序的那一刻把它转成带类型的对象 |
| 协程（Coroutine） | “async function” | 一个在等待时可以暂停、让其他代码运行的函数 |
| 信号量（Semaphore） | “并发上限” | 一个计数器，最多只允许 N 个任务同时进入某段代码 |
| 超时（Timeout） | “Deadline” | 最长等待时间，超过后放弃该调用并报告为错误 |
| 生成器（Generator） | “惰性迭代器” | 一个按需一次 `yield` 一个值的函数 |

## 延伸阅读

- [Python 文档，`asyncio` 任务函数（`gather`、`wait_for`、`TaskGroup`）](https://docs.python.org/3/library/asyncio-task.html)
- [Python 文档，`typing.Literal` 与 dataclasses](https://docs.python.org/3/library/typing.html#typing.Literal)
- [Node.js 文档，原生运行 TypeScript](https://nodejs.org/en/learn/typescript/run-natively)
- [Pydantic 文档](https://docs.pydantic.dev/)
