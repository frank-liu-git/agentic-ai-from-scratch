# OpenAI Agents SDK

> Agents SDK 是一个声明式智能体加上一个拥有循环的 Runner。它的四个理念是：从类型提示生成函数工具、交接（本质上是切换当前智能体的工具）、可以提前终止运行的护栏（guardrails），以及类型化的最终输出。用 250 行重建它们，这个 SDK 读起来就像一份配置文件。

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库；可选的 `with_openai_agents.py` 需要 `openai-agents`）
**Prerequisites:** 阶段 9 · 同样的循环，十个框架；阶段 8 · 智能体之间的交接；阶段 1 · 结构化输出与 JSON 模式
**Time:** 约 50 分钟

## 学习目标

- 用标准库实现 `function_tool`、`Agent`、`Runner.run`、交接、输入护栏和 `output_type`。
- 解释为什么交接是一次工具调用，其结果是智能体的切换。
- 用 `ScriptedModel` 在真实 SDK 上离线运行同一个应用。
- 知道两个让人意外的默认值：10 轮预算，以及与模型并行运行的护栏。

## 问题

一个支持机器人最初是一个带十个工具和 2000 字系统提示的智能体，提示涵盖账单、物流、退货和「请不要做作业」。随着提示增长，它什么都变得更差。你把它拆成分诊智能体和专家，现在你需要一种在它们之间传递对话的方式、一种廉价拒绝离题请求的方式，以及一个后端能解析而非自由文本的最终答案。

Agents SDK 恰好打包了这些需求。它小到可以重建，这是在默认值在生产中让你措手不及之前理解它们的最好方式。

## 概念

| SDK 概念 | 它实际是什么 | 我们的版本 |
|-------------|-------------------|-------------|
| `@function_tool` | 从签名和文档字符串生成 JSON schema | `function_tool()` |
| `Agent` | 配置：名称、指令、工具、交接、output_type、护栏 | `Agent` dataclass |
| `Runner.run` | 循环，带 `max_turns`（默认 10） | `Runner.run` |
| 交接 | 一个名为 `transfer_to_<agent>` 的工具；调用它切换当前智能体 | `handoff_tool_name` |
| 输入护栏 | 对用户输入的检查，可以触发熔断并中止运行 | `homework_guardrail` |
| `output_type` | 最终消息必须解析成的 schema | `Resolution` |

**交接与智能体作为工具的对比。** 使用交接时，专家接手对话并产出最终答案。使用智能体作为工具时，调用者保持掌控，并把专家的答案作为工具结果拿回来。交接用于路由（「你现在在和账单部门说话」），智能体作为工具用于编排（阶段 8 · 编排器—工作器）。

**演示的运行追踪：**

| 轮次 | 当前智能体 | 模型做 | Runner 做 |
|------|--------------|------------|-------------|
| 0 | 分诊 | | 运行输入护栏 |
| 1 | 分诊 | 调用 `transfer_to_billing_agent` | 把当前智能体切换为账单 |
| 2 | 账单 | 调用 `list_charges("A-7")` | 运行工具、追加结果 |
| 3 | 账单 | 用 JSON 回复 | 解析成 `Resolution`，停止 |

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：函数工具

```python
def function_tool(fn):
    sig = inspect.signature(fn)
    props = {n: {"type": JSON_TYPES.get(p.annotation, "string")} for n, p in sig.parameters.items()}
    required = [n for n, p in sig.parameters.items() if p.default is inspect.Parameter.empty]
    return FunctionTool(fn.__name__, (fn.__doc__ or "").strip(), {...}, fn)
```

带默认值的参数变成可选。真正的 SDK 通过 Pydantic 做同样的事，并从文档字符串中读取每个参数的描述。

### 第 2 步：交接就是工具

```python
for target in agent.handoffs:
    schemas.append({"type": "function", "function": {
        "name": handoff_tool_name(target),          # transfer_to_billing_agent
        "description": f"Hand off to {target.name}. {target.handoff_description}", ...}})
```

在循环中，对那个工具的调用并不运行函数。它设置 `current = target`，下一轮使用新智能体的指令和工具，并沿用相同的消息历史。

### 第 3 步：护栏，然后是循环

```python
for guard in agent.input_guardrails:
    result = guard(user_input)
    if result.tripwire_triggered:
        raise InputGuardrailTripwireTriggered(guard.__name__, result.info)
```

我们的版本在任何模型调用之前检查。**真正 SDK 的默认不同：** 输入护栏的 `run_in_parallel=True`，因此第一个智能体的模型调用同时开始。当输入没问题时节省了延迟，但护栏触发时可能已经让你付出了一次模型调用。当检查必须最先发生时，设置 `run_in_parallel=False`。

### 第 4 步：类型化输出

```python
def parse_output(agent, text):
    data = json.loads(text)
    return agent.output_type(**{f.name: data[f.name] for f in dataclasses.fields(agent.output_type)})
```

糟糕的 JSON 变成 `ModelBehaviorError`，这是 SDK 对「模型破坏了契约」的叫法。

### 第 5 步：运行它

```text
[Triage agent] handoff -> Billing agent
[Billing agent] list_charges({"order_id": "A-7"}) -> [19.99, 19.99]
[Billing agent] final output

last agent: Billing agent · turns: 3
final_output: Resolution(action='refund_duplicate', amount=19.99, message="You were charged twice. I've refunded $19.99.")

guardrail check:
  blocked before any model call: input guardrail 'homework_guardrail' tripped: {'matched': ['essay']}
```

### 第 6 步：真正的 SDK，离线

`with_openai_agents.py` 用 `openai-agents` 0.25.0 构建同样的两个智能体。每个智能体获得 SDK 自带的测试替身 `agents.testing.ScriptedModel`，因此不需要 API 密钥或网络。该次运行的输出：

```text
handoff_call_item      Triage agent
handoff_output_item    Triage agent
tool_call_item         Billing agent
tool_call_output_item  Billing agent
message_output_item    Billing agent

last agent: Billing agent
final_output: Resolution(action='refund_duplicate', amount=19.99, message="You were charged twice. I've refunded $19.99.")

blocked: InputGuardrailTripwireTriggered: {'matched': ['essay']}
```

我们在移植时遇到两件事，都值得知道：

1. **Dataclass 输出类型会被包裹。** 当 `output_type` 设为 `@dataclass` 时，SDK 期望 `{"response": {...}}`，并以 `ModelBehaviorError: Invalid JSON when parsing model output` 拒绝我们的纯 JSON。Pydantic 的 `BaseModel` 直接用作 schema，所以我们改用了它。
2. **追踪默认开启**并导出到 OpenAI。离线时，调用 `set_tracing_disabled(True)` 或配置你自己的追踪处理器。

### 运行测试

```bash
python3 -m unittest -v
```

测试覆盖 schema 生成、交接表现为工具、专家看到完整历史、在模型调用前阻止的护栏、糟糕的结构化输出、`max_turns`，以及工具错误变成观察。

## 使用它

| 需求 | SDK 功能 |
|------|-------------|
| 路由到专家 | `handoffs=[...]`、`handoff_description` |
| 专家作为帮手，调用者保持掌控 | `agent.as_tool(...)` |
| 廉价拒绝输入 | `@input_guardrail`，阻塞式检查用 `run_in_parallel=False` |
| 检查最终答案 | `@output_guardrail` |
| 解析最终答案 | `output_type=SomeBaseModel` |
| 限制成本 | `Runner.run(..., max_turns=N)`（默认 10，抛出 `MaxTurnsExceeded`） |
| 跨运行的对话记忆 | 会话，例如 `SQLiteSession` |
| 没有模型时测试 | `agents.testing.ScriptedModel` |
| 非 OpenAI 模型 | SDK 的模型提供商接口，或 OpenAI 兼容端点 |

## 交付它

`outputs/skill-openai-agents-sdk.md` 是一项设计 Agents SDK 应用的技能：列出智能体及其工具和交接、为每条边决定交接还是智能体作为工具、选择阻塞式或并行护栏、把输出类型定义为 `BaseModel`、设置 `max_turns`，并为每条路径写一个 `ScriptedModel` 测试。

## 练习

1. **简单。** 增加一个带 `track_package` 工具的 `Shipping agent`，把「我的订单在哪？」路由给它。
2. **中等。** 在 `main.py` 中实现 `agent.as_tool()`：运行一个子智能体直到完成，并把它的最终输出作为工具结果返回。把追踪与交接对比。
3. **中等。** 增加一条输出护栏，当 `Resolution.amount` 超过重复扣费之和时触发。
4. **困难。** 用线程让护栏与第一次模型调用并行运行，统计一条触发的护栏仍会花费多少次模型调用。然后让它像 `run_in_parallel` 一样可按护栏配置。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| Runner | 「运行智能体（running the agent）」 | 拥有模型—工具循环和轮次预算的对象 |
| 交接 | 「转移给智能体（transfer to an agent）」 | 切换当前智能体的工具调用；历史得以延续 |
| 智能体作为工具 | 「子智能体（sub-agent）」 | 一次子智能体运行，其最终输出作为工具结果返回给调用者 |
| 护栏 | 「安全检查（safety check）」 | 对输入或输出的检查，可以触发熔断并中止运行 |
| 熔断线 | 「被阻止（blocked）」 | 护栏设置的标志，用异常停止运行 |
| output_type | 「结构化输出（structured output）」 | 最终消息必须解析成的 schema |

## 延伸阅读

- [OpenAI Agents SDK 文档](https://openai.github.io/openai-agents-python/)
- [Agents SDK：交接](https://openai.github.io/openai-agents-python/handoffs/)
- [Agents SDK：护栏](https://openai.github.io/openai-agents-python/guardrails/)
- [Agents SDK：运行智能体](https://openai.github.io/openai-agents-python/running_agents/)
- [OpenAI，构建智能体实用指南（2025）](https://openai.com/business/guides-and-resources/a-practical-guide-to-building-ai-agents/)
