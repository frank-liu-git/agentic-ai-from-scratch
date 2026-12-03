# 智能体的状态机

> 让模型做小的、经过检查的选择。让代码掌握操作的顺序。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 3 · 第 1–8 课
**Time:** 约 55 分钟

## 学习目标

- 解释什么时候自由运行的智能体循环是错误的形态，以及状态机能保证什么。
- 实现一个状态机，带有显式的转移表、非法转移错误、按状态划分的工具、暂停状态，以及能经受暂停的访问次数限制。
- 把模型约束为从列表中选择一个选项，校验选择，并带反馈重试。
- 在带标注的数据上测量模型的选择，并设计这台机器，让错误的选择也是安全的。

## 问题所在

一个把 `lookup_order`、`refund` 和 `send_email` 放在自由循环里的客服智能体，可以按任何顺序做任何事。通常它会做对。但「通常」对于钱来说是错误的词。循环里没有任何东西阻止它在确认订单存在之前就退款、退一个三个月前已送达的订单，或者退两次款。

你可以在提示词里加规则（「总是先验证」）。提示词只是建议。本课真实运行中的那个 3B 模型，即使提示词里有标签定义，仍把一个退款请求标成了「returns」。

有些工作流有已知的形状：分类、验证、检查策略、行动。对于这些，把形状写成代码，只让模型填补那些需要语言理解的决定。

## 核心概念

### 自由循环与状态机

| | 自由循环（第 1 课） | 状态机 |
|--|---------------------|---------------|
| 谁决定下一步 | 模型 | 转移表 |
| 可用的工具 | 每一轮全部工具 | 只有当前状态的工具 |
| 「退款前验证」 | 一条提示词指令 | 不可能跳过：`refund` 只能从 `check_policy` 到达 |
| 无限循环 | 由 `max_steps` 限制 | 按状态限制（`max_visits`） |
| 调试 | 读记录 | 读路径：`classify → verify_order → check_policy → refund` |
| 适合 | 开放式任务 | 带风险步骤的已知流程 |

### 本课的机器

| 状态 | 谁决定 | 可去往 |
|-------|-------------|-----------|
| `classify` | **模型**：refund / shipping / returns / other 之一 | `verify_order`、`answer_faq`、`escalate` |
| `verify_order` | 代码：找订单 id，查它 | `check_policy`、`ask_customer`、`escalate` |
| `ask_customer` | 暂停：等待人类 | `verify_order` |
| `check_policy` | 代码：已送达？30 天内？ | `refund`、`decline`、`escalate` |
| `refund` | 代码：**唯一**会动钱的状态 | `done` |
| `decline`、`answer_faq`、`escalate` | 代码 | `done` |

`python3 main.py --mermaid` 把同一张表打印成 Mermaid 图，你可以粘贴到 GitHub。

模型只做一个决定：类别。所有有后果的事情都是你可以测试的代码。

## 动手构建

```bash
cd code
python3 main.py
```

```text
ticket: My teapot arrived broken, I want a refund.
  path:   classify -> verify_order -> ask_customer
  status: waiting_user
  reply:  Could you share your order number? It looks like A-1234.
  customer replies with A-1001 -> check_policy -> refund -> done
  status: done
  reply:  I've refunded 2400 for your ceramic teapot.
  actions: ['refunded 2400 on A-1001']

ticket: Refund please: order A-1002, the lamp flickers.
  path:   classify -> verify_order -> check_policy -> decline -> done
  reply:  Your order was delivered 45 days ago, outside our 30-day refund window, so I can't refund it.

ticket: How long does shipping take?
  path:   classify -> answer_faq -> done
  reply:  Orders ship within 2 business days; delivery takes 3 to 5 days.
```

### 第 1 步：转移表

`TRANSITIONS` 把每个状态映射到它允许去往的状态集合。`Machine.run` 调用当前状态的处理函数，如果处理函数返回一个不被允许的状态，就抛出 `IllegalTransition`。像「classify 直接跳到 refund」这样的 bug，会在测试中大声失败，而不是在生产中悄悄发生。

### 第 2 步：处理函数很小，且主要是代码

每个处理函数接收上下文并返回下一个状态的名字。只有 `classify` 调用模型。`check_policy` 是三行普通 Python，这正是重点：退款窗口是一条业务规则，而业务规则属于代码。

### 第 3 步：`choose`，受约束的决策

```python
choose(llm, question, ["refund", "shipping", "returns", "other"], definitions=DEFINITIONS)
```

它要求只回答一个词；当恰好出现一个选项时，接受 `"Refund."` 或 `"The category is shipping."`；用 `"Invalid. Reply with exactly one of: …"` 重试；并回退到最后一个选项（`other`，它会升级给人类）。回退到的是最安全的选项，而不是最可能的选项。

### 第 4 步：暂停，以及一个被测试抓到的 bug

`ask_customer` 是一个暂停状态：机器返回 `waiting_user`，你稍后用 `machine.run(ctx, state="verify_order")` 恢复。第一版把它的访问计数器保存在 `run()` 内部，所以**每次暂停都会重置它**。一个从不发订单号的客户可以永远循环，每次都礼貌地问一句。`test_cycle_is_bounded` 抓到了它。现在计数器放在 `Ctx` 里，和运行状态的其他部分在一起，因此它能经受暂停（也能经受检查点，如第 8 课）。

### 第 5 步：测量模型做的那一个决定

```bash
python3 main.py --live        # 8 labelled tickets, llama3.2, temperature 0
```

第一个提示词只给了裸标签：

```text
labels only:
BAD want=refund   got=returns  raw='Returns'
BAD want=refund   got=returns  raw='Returns'
BAD want=shipping got=returns  raw='Returns'
BAD want=shipping got=returns  raw='returns'
ok  want=returns  got=returns  raw='returns'
ok  want=returns  got=returns  raw='returns'
BAD want=other    got=returns  raw='Technical issue' (+1 retry)
ok  want=other    got=other    raw='Informational' (+1 retry)
exactly one valid word on the first try: 6/8;  correct label: 3/8
```

"Refund" 和 "returns" 在日常英语里有重叠，模型几乎什么都往 "returns" 上靠。给每个标签加一行定义：

```text
with label definitions:
BAD want=refund   got=returns  raw='returns'
BAD want=refund   got=returns  raw='returns'
ok  want=shipping got=shipping raw='shipping'
BAD want=shipping got=other    raw='other'
ok  want=returns  got=returns  raw='returns'
ok  want=returns  got=returns  raw='returns'
ok  want=other    got=other    raw='other'
ok  want=other    got=other    raw='other'
exactly one valid word on the first try: 8/8;  correct label: 5/8
```

定义改进了格式（8/8 有效词）和准确率（3/8 → 5/8）。退款请求仍被标成 "returns"。用这个模型，分类器是薄弱环节。

现在看看机器如何处理这些错误。一个被标成 "returns" 的退款请求会去 `answer_faq`，得到退货政策。这是个更差的答案，但**没有钱在流动**：`refund` 只能通过 `verify_order` 和 `check_policy` 到达。在自由循环中，一个困惑的模型可以调用错误的工具并产生真实后果。在这里，错误标签最坏也只能把工单路由到一个安全状态。

### 运行测试

```bash
python3 -m unittest -v test_main
```

十个测试：退款、拒绝和暂停路径、未知订单、非法转移、跨越暂停的访问限制、处理函数对转移表的覆盖、Mermaid 输出，以及 `choose` 的解析、重试和回退。

## 实际应用

| 框架 | 状态机特性 |
|-----------|----------------------|
| LangGraph | 节点加条件边；图就是转移表（第 10 课） |
| OpenAI Agents SDK | 专门化智能体之间的 handoff，每个都有自己的工具 |
| AWS Step Functions / Temporal | 持久化工作流；一次 LLM 调用只是众多步骤中的一步 |
| XState / `transitions`（Python） | 通用状态机库；把模型调用包装在动作里 |

这个模式可以放大：每个状态都可以运行自己的小智能体循环，带自己的工具。机器决定*哪个*循环运行；循环决定*如何*运行。

## 交付成果

`outputs/skill-agent-state-machine.md` 是一份把自由智能体循环变成状态机的技能：它找出风险工具，设计状态让它们只在检查之后才可达，按状态限定工具范围，并编写非法转移和访问限制测试。

## 练习

1. **简单。** 为 31–60 天前送达的订单添加一个 `partial_refund` 状态。哪些转移会改变？
2. **中等。** 给 `classify` 每个类别三个 few-shot 示例。重新运行 `--live`。准确率能超过 5/8 吗？哪些工单仍然失败？
3. **中等。** 每次转移后把 `Ctx` 存成 JSON（第 8 课的检查点器），并从新进程恢复一个 `waiting_user` 的运行。
4. **困难。** 把 `answer_faq` 的字典换成一个小智能体循环（第 1 课），它只能调用 `search_faq` 工具。保持机器的测试通过。

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 状态机（State machine） | 「工作流」 | 一组固定的状态，外加一张哪个状态可以跟随哪个状态的表 |
| 转移表（Transition table） | 「流程」 | 允许的 `state → next state` 移动；其他都是错误 |
| 受约束选择（Constrained choice） | 「分类」 | 要求模型从固定列表中选一个选项，并在代码中校验 |
| 暂停状态（Pause state） | 「人在环路」 | 机器停下等待外部输入的状态 |
| 工具范围限定（Tool scoping） | 「最小权限」 | 每个状态只能使用它需要的工具 |

## 延伸阅读

- [Anthropic，*Building Effective Agents*：工作流与智能体](https://www.anthropic.com/research/building-effective-agents)
- [LangGraph，底层概念：图、节点、边](https://langchain-ai.github.io/langgraph/concepts/low_level/)
- [OpenAI Agents SDK，Handoffs](https://openai.github.io/openai-agents-python/handoffs/)
- [Statecharts: a visual formalism for complex systems（Harel, 1987）](https://www.sciencedirect.com/science/article/pii/0167642387900359)
