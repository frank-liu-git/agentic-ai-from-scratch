# Pydantic AI 类型化智能体（Typed Agents）

> Pydantic AI 把智能体当作一个类型化函数：依赖进去，经过校验的对象出来，中间任何校验失败的东西都作为模型能修复的错误发回给模型。最终答案本身也是一次工具调用 `final_result`，所以同一套校验—重试机制同时覆盖工具和输出。

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库；可选的 `with_pydantic_ai.py` 需要 `pydantic-ai-slim`）
**Prerequisites:** 阶段 9 · 同样的循环，十个框架；阶段 1 · 用 schema 解析和校验；阶段 2 · 把工具错误当作观察
**Time:** 约 45 分钟

## 学习目标

- 通过 `RunContext` 实现依赖注入，让工具无需全局变量就能获得数据库或客户端。
- 通过 `final_result` 工具交付结构化输出，并逐字段校验。
- 在工具和输出校验器中使用 `ModelRetry` 让模型自我纠正，带有限的重试次数。
- 用用量限制强制执行请求预算，并用一个代替模型的函数来测试这一切。

## 问题

你的退款智能体返回后端要解析的 JSON。大多数时候没问题。有时金额是字符串，有时缺一个字段，还有一次它在 79 美元的订单上退了 120 美元。你的代码要么在糟糕的 JSON 上崩溃，要么更糟——接受了它。

光有校验还不够：崩溃或静默拒绝解决不了任何问题。你想要的是每一次违规，无论是类型错误、缺失字段还是业务规则，都作为精确的消息发回给模型，并限制它能尝试多少次。这就是 Pydantic AI 的核心。

## 概念

| Pydantic AI | 做什么 | 我们的版本 |
|-------------|--------------|-------------|
| `Agent(model, deps_type=, output_type=)` | 一个类型化智能体：依赖进，输出出 | `Agent` |
| `RunContext[Deps]` | 传给工具和校验器；持有依赖和重试次数 | `RunContext` |
| `@agent.tool` / `@agent.tool_plain` | 带或不带上下文的工具 | 相同 |
| `output_type=SomeModel` | 暴露为 `final_result` 工具；参数经过校验 | `final_result` + `validate()` |
| `ModelRetry("…")` | 向模型发回消息并让它再试 | 相同 |
| `@agent.output_validator` | 对校验后输出施加业务规则 | 相同 |
| `retries`（默认 1） | 放弃前每个工具和输出的最大重试次数 | 相同 |
| `UsageLimits(request_limit=50)` | 限制每次运行的模型请求 | 相同 |
| `FunctionModel`、`TestModel` | 用于测试的离线模型 | `scripted_llm` |

**输出的重试循环：**

| 模型发送 | 检查 | 结果 |
|-------------|-------|--------|
| 纯文本 | output_type 不是 `str` | 重试：「请把你的响应放进工具调用」 |
| 类型错误的 `final_result` | schema 校验 | 重试，列出每个字段错误 |
| 违反规则的 `final_result` | 输出校验器抛出 `ModelRetry` | 带你的消息重试 |
| 有效的 `final_result` | 全部通过 | 返回类型化对象 |

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：通过上下文传递依赖

```python
@agent.tool
def get_order(ctx: RunContext[Deps], order_id: str) -> dict:
    """Look up an order by id."""
    if order_id not in ctx.deps.orders:
        raise ModelRetry(f"No order {order_id!r}. Order ids look like 'A-1001'.")
    return ctx.deps.orders[order_id]
```

构建工具 schema 时 `ctx` 被跳过；模型只看到 `order_id`。测试中 `deps` 是一个 dict。生产中，它是你的数据库客户端。两种方式都没有全局变量。

### 第 2 步：校验一切，报告一切

`validate()` 检查必填字段、类型（允许 int → float，类似 Pydantic 的宽松模式）、`ge`/`le` 约束和意外字段，并一次报告所有错误：

```text
4 validation error(s) for RefundDecision: order_id: Input should be a valid string, got 7; refund: Input should be a valid boolean, got 'yes'; amount: Field required; unexpected fields: ['extra']
```

一条消息包含所有问题能省下重试。每轮只修一个字段意味着每个字段花一次模型调用。

### 第 3 步：输出是一个工具

```python
schemas.append({"type": "function", "function": {
    "name": "final_result", "description": "The final response which ends this conversation",
    "parameters": schema_for(self.output_type)}})
```

调用 `final_result` 是模型表示「我完成了」的方式。它的参数经过 `validate()`，然后经过每个输出校验器。

### 第 4 步：有界的重试

```python
def retry(key, call_id, msg):
    retries[key] = retries.get(key, 0) + 1
    if retries[key] > self.retries:
        raise UnexpectedModelBehavior(f"Exceeded maximum retries ({self.retries}) for {key}: {msg}")
```

计数器按工具分别计算，输出另有一个，所以一个不稳定的搜索工具用不完输出的重试次数。

### 第 5 步：运行它

```text
tools offered: ['get_order', 'final_result']
model -> get_order({"order_id": "A-1001"})
      <- {"item": "headphones", "total": 79.0}
model -> final_result({"order_id": "A-1001", "refund": true, "amount": 120, "reason": "broken"})
      <- amount 120.0 exceeds order total 79.0
model -> final_result({"order_id": "A-1001", "refund": true, "amount": 79, "reason": "arrived broken"})

output: RefundDecision(order_id='A-1001', refund=True, amount=79.0, reason='arrived broken')
requests: 3, tool calls: 1
```

那笔 120 美元的退款通过了类型校验，但未通过业务规则。模型拿到原因并修正了它。

### 第 6 步：真正的库

`with_pydantic_ai.py` 用 `pydantic-ai-slim` 2.71.0 和 `FunctionModel` 构建同一个智能体，`FunctionModel` 让一个 Python 函数扮演模型：

```text
tools offered: ['get_order'] + output tool: ['final_result']
model was told: amount 120.0 exceeds order total 79.0

output: RefundDecision(order_id='A-1001', refund=True, amount=79.0, reason='arrived broken')
requests: 3, tool calls: 1
```

相同的输出，相同的 3 次请求和 1 次工具调用。Pydantic AI 把输出工具与函数工具分开列出，但对模型来说两者都只是工具，默认输出工具名为 `final_result`。

### 运行测试

```bash
python3 -m unittest -v
```

## 使用它

| 需求 | Pydantic AI |
|------|-------------|
| 类型化输出 | `output_type=YourModel`（也支持联合、列表、`NativeOutput`、`PromptedOutput` 用于其他输出模式） |
| 业务规则 | `@agent.output_validator` 抛出 `ModelRetry` |
| 工具输入问题 | 在工具中抛出 `ModelRetry` |
| 更多尝试 | `retries=2`，或 `retries={"tools": 3, "output": 1}` 分别限制（2.71） |
| 预算 | `usage_limits=UsageLimits(request_limit=…, …)` |
| 单元测试 | `TestModel`（自动生成有效调用）或 `FunctionModel`（你来写脚本） |
| 追踪 | Logfire / OpenTelemetry 集成（阶段 11） |
| 多智能体 | 在工具中调用另一个智能体（委派），或使用图库 |

## 交付它

`outputs/skill-typed-agent-contract.md` 是一项设计类型化智能体契约的技能：依赖类型、带约束的输出模型、抛出带修复消息的 `ModelRetry` 的业务规则校验器、重试和用量限制，以及每条失败路径一个 `FunctionModel` 测试。

## 练习

1. **简单。** 给 `amount` 加 `le=1000` 并发送一笔 5,000 美元的退款。阅读重试消息。
2. **中等。** 把输出改为联合类型：`RefundDecision | Escalation`。工具和 `final_result` 应如何改变？
3. **中等。** 让 `get_order` 有自己的 3 次重试限制，而输出保持 1 次。
4. **困难。** 为 `main.py` 写一个 `TestModel` 风格的模型：它读取工具 schema 并自动生成有效参数。用它对任何智能体做冒烟测试，无需写脚本。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 依赖注入 | 「deps」 | 通过上下文对象把服务传给工具，而非全局变量 |
| RunContext | 「ctx」 | 每次运行的对象，持有依赖、重试次数和消息 |
| 输出工具 | 「结构化输出（structured output）」 | 一个 `final_result` 工具，其参数就是类型化答案 |
| ModelRetry | 「自我纠正（self-correction）」 | 一个异常，变成给模型的消息和另一次尝试 |
| 输出校验器 | 「业务规则（business rule）」 | schema 校验后运行的检查，可以抛出 ModelRetry |
| 用量限制 | 「预算（budget）」 | 每次运行的请求（和 token）上限 |

## 延伸阅读

- [Pydantic AI 文档](https://ai.pydantic.dev/)
- [Pydantic AI：智能体](https://ai.pydantic.dev/agents/)
- [Pydantic AI：输出](https://ai.pydantic.dev/output/)
- [Pydantic AI：依赖](https://ai.pydantic.dev/dependencies/)
- [Pydantic AI：测试](https://ai.pydantic.dev/testing/)
