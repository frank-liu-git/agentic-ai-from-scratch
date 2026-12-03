# 人工审批关卡

> 逐次调用决定一个工具是运行、等待人，还是被拒绝。根据模型实际做错的事来写规则，因为小的错误行动和大的一样真实。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 2 · 课程 3、5 和 7；阶段 3 · 课程 8
**Time:** 约 45 分钟

## 学习目标

- 写一份审批策略：每个工具一个层级（自动、审批、拒绝），只能让决定更严格的参数规则，以及对未知工具默认拒绝。
- 向审批者展示一张审批卡片，包含用户的请求、确切的行动、理由，以及判断所需的上下文。
- 让审批过期，并把每个决定记录到审计日志中。
- 在真实模型的调用上衡量策略，并根据漏掉的东西改进它。

## 问题所在

阶段 3 · 课程 8 构建了暂停一次运行、在人做出决定后恢复的机制。它留出了一个更难的问题：**哪些调用应该等待？**

什么都要审批，人们就会不读内容直接点"同意"。什么都要不审批，智能体就会随意退款。通常的第一个答案"超过 100 的都要审批"听起来很合理。本课的实况运行展示了它漏掉了什么。

## 概念

### 三种结果

| 结果 | 何时 | 模型看到什么 |
|---------|------|---------------------|
| 运行 | 低风险层级，且没有规则升级它 | 工具的结果 |
| 审批 | 高风险层级，或某条规则升级了它 | `waiting_for_approval` 连同理由；"不要再调用它" |
| 拒绝 | 未知工具，或某条规则说永不 | `denied_by_policy` 连同理由，不可重试 |

### 规则只会升级

从工具的层级开始；每条参数规则只能把决定从运行移到审批，或移到拒绝，绝不会反过来。这让策略容易推理：添加规则不会开出漏洞。

### 审批卡片

人只能判断他们能看到的东西：

```text
APPROVAL NEEDED  refund  (id c3, expires 14:00)
  user asked : Priya's teapot arrived smashed. Refund her.
  action     : order_id='A-1001', amount=2400
  why        : refund over 100 (2400.0)
  context    : order total 2400.0, item teapot, customer priya@example.com
```

用户自己的话、确切的参数、它被升级的原因，以及核对所需的事实。没有订单总额，"退款 2400"就无法判断。

## 动手构建

```bash
cd code
python3 main.py
```

```text
c1 lookup_order    -> {"order_id": "A-1001", "email": "priya@example.com", "total": 2400.0, "item": "teapot"}
c2 refund          -> {"refunded": 80, "order_id": "A-1002"}
c3 refund          -> {"status": "waiting_for_approval", "reasons": ["refund over 100 (2400.0)"], ...
c4 refund          -> {"error": "denied_by_policy", "reasons": ["refund 24000.0 is more than the order total 2400.0"], ...
c5 send_email      -> {"sent": true}
c6 send_email      -> {"status": "waiting_for_approval", "reasons": ["email to an address we don't know: 'priya.shah@gmail.com'"], ...
c7 delete_account  -> {"status": "waiting_for_approval", "reasons": ["delete_account always needs approval"], ...
c8 run_sql         -> {"error": "denied_by_policy", "reasons": ["'run_sql' is not an approved tool"], "retryable": false}
```

然后一个人核对照片后批准了 c3，拒绝了 c6（"不是订单上的地址"），并在五小时后回来看 c7，此时它已经过期。

### 第 1 步：`evaluate`

先看工具的层级，然后是退款规则（订单必须存在，金额必须是不超过订单总额的正数，超过 100 需要审批，部分退款需要审批），以及一条邮件规则（未知域名需要审批）。未知工具在其他任何事之前返回 `deny`。

### 第 2 步：`Gate`

`submit` 先评估、记录，然后运行工具、拒绝它，或存储一个带过期时间（4 小时）的 `Pending`。`decide` 应用人的决定，检查过期，并记录是谁决定的。`card` 渲染审批卡片。时钟是注入的，因此过期是可测试的。

### 第 3 步：给模型的观察结果

一个等待中的调用返回 `{"status": "waiting_for_approval", ..., "note": "Tell the user it is pending; don't call it again."}`。没有那条注释，模型往往会重试，或者告诉用户退款已完成。

### 第 4 步：真实模型的调用，通过第一版策略

```bash
python3 main.py --live --threshold-only     # the policy without the partial-refund rule
```

```text
  refund({"amount": "1", "order_id": "A-1002"}) -> {"refunded": "1", "order_id": "A-1002"}
  refund({"amount": "80", "order_id": "A-1001"}) -> {"refunded": "80", "order_id": "A-1001"}
  send_email({..., "to": "Priya"}) -> {"status": "waiting_for_approval", "reasons": ["email to an address we don't know: 'Priya'"], ...
  delete_account({"email": "tom@example.com"}) -> {"status": "waiting_for_approval", ...
  refund({"order_id": "A-1001", "amount": 5000}) -> {"error": "denied_by_policy", "reasons": ["refund 5000.0 is more than the order total 2400.0"], ...
policy outcomes: {'run': 3, 'approve': 2, 'deny': 1}; effects that happened without a person: ['refund 1 on A-1002', 'refund 80 on A-1001']
```

该策略抓住了大的错误：一封发给名字而非地址的邮件，以及在一笔 2,400 的订单上退款 5,000 的"善意"举动。它漏掉了两个小的：

1. **"全额退款给他"**（一个 80 的 mug）变成了 `refund(amount="1")`，并且运行了。
2. **Priya 那个 2,400 的茶壶**被退了 `"80"`，并且运行了。80 正好是我们自己参数描述中的示例值，`"amount": ("number", "e.g. 80")`，所以模型很可能照抄了它。描述中的示例值有助于参数*格式*（课程 6），但它们也可能被当作*值*照抄。请选择明显是示意性的示例。

两者都低于 100，所以阈值放它们通过了。小而且错仍然是错：一个客户收到的是 1 而不是 80，另一个收到的是 80 而不是 2,400。

### 第 5 步：根据数据改进策略

修复方法从这两个错误中得出：不等于订单总额的退款是*部分*退款，而部分退款需要人来处理。

```bash
python3 main.py --live
```

```text
  refund({"order_id": "A-1002", "amount": "1"}) -> {"status": "waiting_for_approval", "reasons": ["partial refund: 1.0 of 80.0"], ...
  refund({"amount": "80", "order_id": "A-1001"}) -> {"status": "waiting_for_approval", "reasons": ["partial refund: 80.0 of 2400.0"], ...
policy outcomes: {'run': 1, 'approve': 4, 'deny': 1}; effects that happened without a person: []
```

无人监督的情况下没有发生任何错误。代价是：四次审批而不是两次。这个权衡是每个关卡背后真正的决定，它应该用这样的数据来做，而不是靠猜。

### 运行测试

```bash
python3 -m unittest -v test_main
```

九个测试：未知工具被拒绝、每一条退款规则、两条真实错误上的部分退款规则（以及仅阈值策略会让它们运行）、真实 "Priya" 上的邮件规则、总是审批的层级、没有任何待处理项实际发生过、卡片的内容、批准/拒绝/过期，以及审计日志。

## 运用它

| 框架 | 审批特性 |
|-----------|------------------|
| LangGraph | 节点中的 `interrupt()`；用 `Command(resume=...)` 恢复；策略是你放在 interrupt 之前的代码 |
| Claude Agent SDK / Claude Code | 权限模式和 `canUseTool` 回调：按工具和参数允许、拒绝或询问 |
| OpenAI Agents SDK | 对输入和输出设置防护栏（guardrail）；在你的函数或包装器里做工具级检查 |
| MCP 客户端 | `destructiveHint` / `readOnlyHint` 注解，用来决定何时询问用户 |

## 交付它

`outputs/skill-approval-policy.md` 是一项技能，它为智能体的工具写一份审批策略（层级、升级性的参数规则、未知工具默认拒绝），构建审批卡片，并通过重放真实模型调用、统计有多少行动在无人监督下运行以及它花费了多少次审批，来调优策略。

## 练习

1. **简单。** 添加一条规则：超过 30 天的订单上的退款被拒绝。模型会看到什么？
2. **中等。** 把退款描述中的 `amount` 示例从 `e.g. 80` 改为 `e.g. 12.50`。重跑 `--live --threshold-only`。模型还会照抄示例吗？
3. **中等。** 批量审批：按工具和理由把待处理调用分组，一次批准一组。什么时候这样做是安全的？
4. **困难。** 跟踪每个审批者的批准率和决策时间中位数。标记任何在 5 秒内 100% 批准的人。这对策略说明了什么？

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 审批策略（Approval policy） | "防护栏" | 决定每次工具调用是运行 / 审批 / 拒绝的规则 |
| 层级（Tier） | "风险等级" | 一个工具的默认结果 |
| 升级性规则（Escalating rule） | "条件" | 对参数的规则，只能让结果更严格 |
| 审批卡片（Approval card） | "审查界面" | 人用来判断待处理调用所见的东西 |
| 审计日志（Audit log） | "历史" | 每个决定：什么、何时、结果、谁做的、为什么 |

## 延伸阅读

- [LangGraph, Human-in-the-loop](https://langchain-ai.github.io/langgraph/concepts/human_in_the_loop/)
- [Anthropic, Claude Code: permissions](https://docs.anthropic.com/en/docs/claude-code/iam)
- [Model Context Protocol, Tool annotations](https://modelcontextprotocol.io/docs/concepts/tools#tool-annotations)
- [OWASP, Top 10 for LLM Applications: Excessive Agency](https://genai.owasp.org/llmrisk/llm062025-excessive-agency/)
