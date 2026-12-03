# 智能体之间的交接（Handoffs）

> 交接传递的是对话，而不是子任务：下一个智能体接手与用户交谈。转移本身很容易，就是一次工具调用。难的是决定什么东西随它一起传递，因为下一个智能体只知道你给它的东西。

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 8 · 第 1 和 2 课；阶段 3 · 第 9 课
**Time:** 约 50 分钟

## 学习目标

- 将交接实现为转移工具，在一次对话中切换当前活动的智能体。
- 比较交接可携带的三种内容（完整历史、自由文本摘要、结构化负载）在重复提问、读取 token 和丢失事实方面的差异。
- 为交接设置防护：允许的转移、必需的理由和负载、乒乓检测与交接上限，并升级给人工。
- 针对给定问题在交接与编排器—工作器之间做出选择。

## 问题

第 2 课的工作器从不与用户交谈。它们拿到一个子任务，完成它，然后向编排器汇报。客户支持不符合这种形态。有人写信进来，分诊判断这是账单问题，账单部门修复扣费，然后发现应用崩溃，把这个人转给技术支持。每一步都是一位专家接手同一场对话。

每个被在部门之间转来转去的人都知道这会怎么失败：「能再说一遍你的账号吗？」第二个智能体没得到第一个智能体了解到的信息。或者相反：它们得到了 40 分钟的记录，却漏掉了要紧的那一句。智能体会以同样两种方式失败，外加第三种人类很少做到的：两个智能体永远把客户来回传递。

## 概念

```
 user ──► triage ──transfer_to_billing(reason, payload)──► billing ──transfer_to_tech(...)──► tech ──► user
            │                                                │                                  │
            └── sees whole conversation                      └── sees: handoff context          └── sees: handoff context
                                                                 + everything since it took over      + everything since
```

**编排器—工作器与交接的对比。**

| | 编排器—工作器 | 交接 |
|---|---|---|
| 谁与用户交谈 | 编排器 | 当前活动的智能体 |
| 控制权返回 | 总是返回编排器 | 只有当有人交回时才返回 |
| 适合 | 把工作拆成并行子任务 | 在领域之间流转的对话 |
| 主要风险 | 糟糕的计划、丢失的结果 | 上下文丢失、乒乓、死胡同 |

**交接携带什么。**

| 策略 | 下一个智能体看到 | 优点 | 缺点 |
|--------|--------------------|----------|----------|
| 完整历史 | 到目前为止的一切 | 什么都不丢 | 随对话增长；携带噪音、其他智能体的推理，以及它们私密的内容 |
| 摘要 | 前一个智能体写的一两句话 | 小 | 摘要者遗漏的任何东西都丢失了 |
| 结构化负载 | 接收方智能体需要的字段，转移前经过检查 | 小，且天生完整 | 你必须设计 schema；schema 之外的事实会丢失 |

**防护。** 交接是一次工具调用，所以可以像工具一样校验（阶段 2 · 第 3 课）：这个转移是否被允许，是否有理由，负载是否包含必填字段？然后是对话级别的防护：交接总次数上限，以及 A → B → A → B 乒乓检测。当防护触发时，把对话连同历史交给人工，而不是继续猜测。

## 动手构建

```bash
cd code
python3 main.py
```

每个智能体的「模型」都是一段脚本化策略：几行代码根据该智能体能看到的内容，决定是询问用户、调用工具、转移还是回答。这些策略在每次运行中完全相同。只有每个智能体收到的上下文发生变化，而这正是本课关注的变量。

### 第 1 步：转移是一次工具调用

```python
return {"handoff": "tech", "reason": "billing resolved; app crash remains",
        "summary": "Refunded the duplicate charge. The app still crashes.",
        "payload": {"customer_id": cid, "issues": ["tech"], "done": ["refunded duplicate 49.00"],
                    "app_version": ...}}
```

在模型驱动的系统中，这是模型调用的一个函数 `transfer_to_tech(reason, ...)`。运行器检查它、记录它，并切换 `convo.active`。

### 第 2 步：下一个智能体看到什么

```python
def context_for(convo, policy, incoming, since):
    if policy == "full" or incoming is None:
        return list(convo.history)
    if policy == "summary":
        head = [Msg("handoff", incoming.to, f"Summary from previous agent: {incoming.summary}")]
    else:
        head = [Msg("handoff", incoming.to, f"Handoff payload: {json.dumps(incoming.payload, sort_keys=True)}")]
    return head + convo.history[since:]
```

`since` 是智能体接手的位置：交接之后，它总能看到自己的工具结果和用户的回复。

### 第 3 步：用三种方式运行同一场对话

```text
Handoff carries: full
  [triage] -> transfer_to_billing('customer reports billing, tech issue(s)')
  [billing] refund({'customer_id': 'C-1042', 'amount': 49.0}) -> refunded 49.00 to C-1042
  [billing] -> transfer_to_tech('billing resolved; app crash remains')
  [tech] says: Known crash in 4.2.0 on login; fixed in 4.2.1. Please update to 4.2.1. Your refund for the duplicate charge is already done.
  refunds: [('C-1042', 49.0)]; questions back to the user: 0

Handoff carries: summary
  [triage] -> transfer_to_billing('customer reports billing, tech issue(s)')
  [billing] asks the user again: Could you give me your customer ID? It starts with C-.  -> C-1042
  [billing] refund({'customer_id': 'C-1042', 'amount': 49.0}) -> refunded 49.00 to C-1042
  [billing] -> transfer_to_tech('billing resolved; app crash remains')
  [tech] asks the user again: Which customer ID is this for?  -> C-1042
  [tech] asks the user again: Which app version are you on? (Settings > About)  -> 4.2.0
  [tech] says: Known crash in 4.2.0 on login; fixed in 4.2.1. Please update to 4.2.1.
  refunds: [('C-1042', 49.0)]; questions back to the user: 3

Handoff carries: structured
  [triage] -> transfer_to_billing('customer reports billing, tech issue(s)')
  [billing] refund({'customer_id': 'C-1042', 'amount': 49.0}) -> refunded 49.00 to C-1042
  [billing] -> transfer_to_tech('billing resolved; app crash remains')
  [tech] says: Known crash in 4.2.0 on login; fixed in 4.2.1. Please update to 4.2.1. Your refund for the duplicate charge is already done.
  refunds: [('C-1042', 49.0)]; questions back to the user: 0
```

摘要是合理的句子，但仍然丢失了客户 ID 和应用版本，所以用户不得不重复三次。摘要运行中的技术智能体也从未得知退款已完成。结构化负载恰好携带了下一个智能体需要的内容。

### 第 4 步：对话增长时的成本

```text
Summary (tokens the specialists read: this conversation / with 15 earlier small-talk turns)
  policy      handoffs  re-asked  specialist tokens
  full               2         0       162 /    909
  summary            2         3       202 /    202
  structured         2         0        99 /     99
```

加上 15 轮之前无关的闲聊，完整历史的专家读取量超过五倍，全部与账单或技术无关。即便在这里，摘要运行也比结构化运行读取更多，因为每一次重复提问都是新一轮。

### 第 5 步：防护

```python
path = [a for a, _ in convo.handoffs] + [convo.active, to]
if len(path) >= 4 and path[-1] == path[-3] and path[-2] == path[-4]:
    return f"ping-pong between {path[-2]} and {path[-1]}"
```

```text
A ping-pong between two specialists
  [triage] -> transfer_to_billing('customer reports billing, tech issue(s)')
  [billing] -> transfer_to_tech('sounds technical')
  [tech] -> transfer_to_billing('sounds like billing')
  [billing] handoff to tech blocked: ping-pong between billing and tech; escalating to a human
  handoffs before the guard stopped it: [('triage', 'billing'), ('billing', 'tech'), ('tech', 'billing')]

A handoff without the required payload
  [triage] handoff to billing blocked: payload missing ['customer_id', 'done']; escalating to a human
```

「发票页面显示错误」确实同时属于账单和技术问题，两个都认为是对方问题的智能体会永远把它踢来踢去。防护在一次往返后就把它变成升级给人工。

### 运行测试

```bash
python3 -m unittest -v
```

## 使用它

| 框架 | 交接 |
|-----------|----------|
| OpenAI Agents SDK | 智能体上的 `handoffs=[agent, ...]`；每个都变成一个 `transfer_to_<name>` 工具；输入过滤器决定下一个智能体获得什么历史 |
| LangGraph | 一个工具返回 `Command(goto=agent, update=state)`；图的状态就是传递的内容 |
| Swarm 风格的设计 | 智能体从函数调用中返回下一个智能体 |
| 呼叫中心平台 | 带案例记录的热转移（warm transfer）：结构化负载的人工版本 |

## 交付它

`outputs/skill-agent-handoff-design.md` 是一项用于设计交接的技能：智能体图和允许的转移、每个接收方智能体的负载 schema、保留或过滤哪些历史、防护（理由、负载校验、乒乓、上限）和人工升级路径，以及如何衡量重复提问。

## 练习

1. **简单。** 当问题不属于技术问题时，增加从技术智能体到 `transfer_to_triage` 的转移。负载应包含什么，才能让分诊不再重复提问？
2. **中等。** 改进摘要策略的摘要：让账单部门的摘要包含它看到的每一个 ID。还剩多少次重复提问？为什么「写得更好的摘要」相比 schema 很脆弱？
3. **中等。** 增加一条隐私规则：账单智能体的工具结果包含银行卡后四位，技术智能体绝不能看到。哪些策略会泄露它们？
4. **困难。** 用模型调用替换脚本化策略，让模型获得上下文和一份 `transfer_to_*` 工具列表（阶段 2 · 第 10 课）。在 20 条生成的对话中测量每种策略的重复提问数。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 交接 | 「转移（transfer）」 | 通过一次工具调用切换对话中哪个智能体处于活动状态 |
| 交接负载 | 「上下文转移（context transfer）」 | 下一个智能体收到的数据；完整历史、摘要或结构化字段 |
| 输入过滤器 | 「历史裁剪（history trimming）」 | 决定接收方智能体看到哪些消息的函数 |
| 乒乓 | 「交接循环（handoff loop）」 | 两个智能体把同一场对话来回转移 |
| 热转移 | 「带备注的升级（escalation with notes）」 | 带着已知和已完成事项的记录进行移交，这样什么都不会被重复询问 |

## 延伸阅读

- [OpenAI Agents SDK，交接（Handoffs）](https://openai.github.io/openai-agents-python/handoffs/)
- [LangGraph，多智能体系统与交接](https://langchain-ai.github.io/langgraph/concepts/multi_agent/)
- [OpenAI，编排智能体：例程与交接（cookbook）](https://cookbook.openai.com/examples/orchestrating_agents)
- [Anthropic，构建有效的智能体：路由](https://www.anthropic.com/engineering/building-effective-agents)
