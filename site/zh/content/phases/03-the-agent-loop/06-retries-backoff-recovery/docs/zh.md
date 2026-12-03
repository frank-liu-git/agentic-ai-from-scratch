# 重试、退避与恢复

> 重试那些下次可能成功的事。绝不要盲目重试已经改变了世界的事。其余一切都要告诉模型。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 3 · 第 1、5 课；阶段 0 · 第 4 课
**Time:** 约 45 分钟

## 学习目标

- 把失败分类为瞬时性（重试）或永久性（不重试），模型调用和工具调用都是如此。
- 实现模型回退链：对瞬时错误用带抖动的退避重试，对永久性错误切换到下一个模型。
- 解释为什么有副作用的工具不能盲目重试，并用幂等键让重试变得安全。
- 实现一个熔断器，停止猛撞一个已死的工具，并告诉模型绕开它。

## 问题所在

第 0 阶段 · 第 4 课重试了对模型服务方的 HTTP 调用。智能体会失败的东西更多，而且它们并不都值得同样的对待：

- 模型 API 连续两次返回 503，然后就好了。重试。
- 你配置的模型不存在（404）。重试没用；换模型。
- 天气 API 超时。重试：读两次天气是无害的。
- 支付 API 超时。**扣款成功了吗？** 你不知道。重试可能会向客户收两次钱。
- 搜索 API 已经宕机十分钟。每一个调用它的智能体步骤都会等待超时、失败，然后在下一步再试。

重试一切是错的，什么都不重试也是错的。每一层都需要自己的规则。

## 核心概念

### 四层，四条规则

| 层 | 失败 | 规则 |
|-------|---------|------|
| 模型调用 | 瞬时（429、5xx、连接重置） | 用全抖动退避重试 |
| 模型调用 | 永久（400、401、404 模型未找到） | 不重试。回退到下一个模型 |
| 工具调用，幂等 | 瞬时 | 重试 |
| 工具调用，有副作用 | 瞬时 | **仅当**带幂等键时重试；否则报告「可能生效，也可能没有」 |
| 工具，反复失败 | 一连串多次瞬时失败 | 熔断：冷却期内快速失败，然后试一次 |
| 其他一切 | 永久性或重试耗尽 | 一条供模型推理的观察 |

### 幂等键

如果一个操作做两次和做一次效果相同，它就是**幂等的（idempotent）**。读是幂等的；刷卡不是。幂等键让有副作用的操作变得幂等：服务端（或你的工具包装器）按键记住结果，用同一个键重复的请求会返回保存的结果，而不是再次执行动作。例如，Stripe 正是为此接受 `Idempotency-Key` 头。

在智能体中，一个自然的键就是工具调用的 id：同一次调用的重放（在崩溃并恢复之后，第 8 课）绝不会重复副作用。

### 熔断器

| 状态 | 行为 | 转移到 |
|-------|-----------|----------|
| closed（闭合） | 调用照常通过；统计失败次数 | 连续 N 次失败后 → open |
| open（断开） | 调用快速失败，不调用工具 | 冷却后 → half-open |
| half-open（半开） | 一次试探调用 | 成功 → closed，失败 → open |

快速失败对模型来说是一条观察：「搜索暂时不可用；继续而不使用它，或告知用户。」这比每一步都等 30 秒超时好得多。

## 动手构建

```bash
cd code
python3 main.py
```

```text
1) model layer: primary returns 503 twice, then a permanent 400; the fallback answers
   answered by: backup
2) tool layer: a read-only API that fails twice, then works
   -> Pune: 21C, clear
3) a payment tool is not idempotent: no blind retries
   -> error: pay failed after 1 attempt(s): 503 service unavailable. It may or may not have taken effect; check before retrying.
   with an idempotency key it may retry, and a replay is deduplicated:
   -> charged 500
   -> charged 500 (charges made: [500])
4) circuit breaker on a dead search API
   call 1: error: search failed after 1 attempt(s): 503 service unavailable.  [closed]
   call 2: error: search failed after 1 attempt(s): 503 service unavailable.  [closed]
   call 3: error: search failed after 1 attempt(s): 503 service unavailable.  [open]
   call 4: error: search is temporarily unavailable (circuit open after 3 failure  [open]
   call 5: error: search is temporarily unavailable (circuit open after 3 failure  [open]
   after 31s cooldown: [half-open] -> one trial call: error: search failed after 1 attempt(s): [open]

log (7 lines, 0.98s of backoff, none of it real):
   primary: transient (503 service unavailable); retry 1 in 0.16s
   primary: transient (503 service unavailable); retry 2 in 0.15s
   primary: giving up (Permanent: 400 bad request); falling back
   weather: transient (503 service unavailable); retry 1 in 0.33s
   weather: transient (503 service unavailable); retry 2 in 0.07s
   pay: transient (503 service unavailable); retry 1 in 0.27s
   pay: idempotency key order-42 seen; returning the saved result
```

整个演示瞬间跑完：退避的 sleep 都走了一个假时钟。

### 第 1 步：分类

两种异常类型 `Transient` 和 `Permanent`，`classify_http(status)` 把状态码映射到它们：408、409、425、429、5xx 和连接失败（状态 0）是瞬时性的；其他都是永久性的。工具抛出其中之一；真实的模型客户端把 `HTTPError` 和 `URLError` 转换成它们。

### 第 2 步：`retry` 与 `with_fallback`

`retry(fn, attempts, clock, log, label)` 只重试 `Transient`，在两次尝试之间休眠 `backoff(attempt)`：一个介于 0 和 `min(cap, base · 2^attempt)` 之间的随机时长（全抖动，这样许多客户端不会步调一致地同时重试）。`Permanent` 立即向上传播。

`with_fallback([(name, llm), ...])` 把多个模型包装成一个 `llm` 函数。每个模型都得到自己的重试；永久性错误或重试耗尽就转到下一个。回复在 `_model` 中记录是哪个模型回答的，循环在保存消息前会把它剥掉。

### 第 3 步：`ToolRunner`

每个 `Tool` 声明 `idempotent` 和 `retries`。`ToolRunner.run(name, args, key)`：

1. 如果 `key` 之前见过，返回保存的结果（没有第二次副作用）。
2. 如果工具的熔断器是开着的，快速失败并返回一条观察。
3. 只有当工具是幂等的**或**提供了 key 时才重试。
4. 一个没有 key 就失败的非幂等工具，会得到警告「It may or may not have taken effect; check before retrying.」
5. 永久性错误不会触发熔断器：那是调用方的错，不是工具的错。

`run_agent` 给每一次对非幂等工具的调用都赋予 key `"<tool>:<tool_call_id>"`，这样重放的 assistant 消息就不会扣两次款。测试 `test_agent_replay_does_not_double_charge` 正是检查这一点。

### 第 4 步：真实的回退

```bash
python3 main.py --live
```

回退链是一个不存在的模型（`llama9`），然后是 `llama3.2`：

```text
llama9: giving up (Permanent: HTTP 404: {"error":{"message":"model 'llama9' not found","type":"api_error","param":null,"code":null}}); falling back
answered by llama3.2 in 0.74s: 'Hello from the digital world.'
```

这个 404 被归类为永久性，所以没有浪费重试：对 `llama9` 请求一次，然后直接回退。模型名里的拼写错误是最常见的生产事故之一；回退链把它从一次停机变成一行日志。（同一命令早前一次运行花了 16.8 秒，因为它和同一个 Ollama 服务器上的其他作业一起排队。要在真实负载下测量你的回退耗时。）

### 运行测试

```bash
python3 -m unittest -v test_main
```

十四个测试：状态码分类、有上限的全抖动退避、不真实休眠的重试、永久性错误不重试、回退链、幂等工具重试、副作用不重试、key 去重、熔断器生命周期、熔断期间快速失败、永久性错误不触发熔断、重放不重复扣款，以及所有模型都失败时的干净停止。

## 实际应用

| 工具 | 它给你什么 |
|------|-------------------|
| `tenacity` | 带退避、抖动和按异常类型规则的重试装饰器 |
| OpenAI / Anthropic SDK | 内置对 429 和 5xx 的重试（`max_retries`），遵守 `Retry-After` |
| LiteLLM Router | 跨服务方的模型回退链、重试和冷却 |
| LangGraph | 每个节点的 `RetryPolicy`；检查点让恢复的运行跳过已完成的节点 |
| Stripe 和大多数支付 API | `Idempotency-Key` 头，用于安全地重试扣款 |
| `pybreaker`、`circuitbreaker` | Python 的熔断器实现 |

## 交付成果

`outputs/skill-agent-resilience.md` 是一份逐层审查智能体失败处理的技能：它把每个工具分类为幂等或非幂等，在需要处添加 key，加入回退链和熔断器，并用假时钟写测试。

## 练习

1. **简单。** 遵守 `Retry-After` 值：让 `Transient` 携带一个可选的 `retry_after`，并至少休眠那么久。
2. **中等。** 把熔断器的失败阈值改成比率（例如最近 10 次调用的 50%），而不是连续次数。哪些测试会变化？
3. **中等。** 把 `ToolRunner.done`（幂等存储）持久化到 JSON 文件，这样崩溃并恢复的进程（第 8 课）仍然能去重。
4. **困难。** 添加「先便宜后强大」的回退：先试小模型，当小模型的回复校验失败时（第 5 课），回退到更大的模型，而不仅是在它报错时。在 10 个真实任务上测量它多久回退一次。

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 瞬时错误（Transient error） | 「不稳定」 | 重试可能成功的失败：超时、429、5xx |
| 永久错误（Permanent error） | 「硬失败」 | 重试也不会改变的失败：坏请求、鉴权失败、未找到 |
| 全抖动（Full jitter） | 「随机退避」 | 休眠一段介于 0 和指数增长上限之间的随机时间 |
| 幂等（Idempotent） | 「可安全重试」 | 做两次和做一次效果相同 |
| 幂等键（Idempotency key） | 「去重键」 | 一个 id，让接收方认出并跳过重复请求 |
| 熔断器（Circuit breaker） | 「快速失败」 | 在冷却期内停止调用一个失败的依赖，然后测试一次 |
| 回退链（Fallback chain） | 「模型故障转移」 | 前一个模型失败时要尝试的有序模型列表 |

## 延伸阅读

- [AWS 架构博客，*Exponential Backoff and Jitter*](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/)
- [Stripe，幂等请求](https://docs.stripe.com/api/idempotent_requests)
- [Martin Fowler，*CircuitBreaker*](https://martinfowler.com/bliki/CircuitBreaker.html)
- [LiteLLM，Router：回退与重试](https://docs.litellm.ai/docs/routing)
