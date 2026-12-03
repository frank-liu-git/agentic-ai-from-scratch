# 轨迹评估

> 最终答案告诉你智能体说了什么。轨迹告诉你它做了什么：调用了哪些工具、用了什么参数、按什么顺序。只按工具名把轨迹与参考轨迹比较，会漏掉危险的情况。在一笔 79 美元的订单上退款 790 美元，其工具名序列"完美无缺"。要用规格（spec）来给轨迹评分：必需调用、禁止调用、重要的顺序规则、步数预算和循环检测。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** Phase 11 · Golden tasks & datasets（黄金任务与数据集）；Phase 9 · Porting between frameworks（框架间移植）；Phase 2 · Idempotency and side effects（幂等性与副作用）
**Time:** 约 50 分钟

## 学习目标

- 实现基于参考的轨迹指标：精确匹配、顺序匹配、任意顺序、工具精确率和召回率、编辑距离。
- 实现基于规格的检查，带参数感知的匹配器：必需、禁止、"A 在 B 之前"、预算、重复。
- 在五条真实轨迹上展示每个指标在哪里给出假通过和假失败。
- 为你自己智能体中的某个任务写一份轨迹规格。

## 问题所在

你的退款智能体最终答案看起来都很好："完成了，我已经为您的订单退款。"只看答案的评估说 100%。然后你读轨迹。有一次运行在查订单之前就退款了。另一次退了订单金额的十倍。第三次因为没处理超时，连续四次调用 `lookup_order`。三次都对客户说了同样礼貌的话。

于是你加了一个与参考运行的轨迹比较。现在一个先查政策*再*查订单的完全正常的运行失败了，因为它的序列不同。而那笔 790 美元的退款仍然通过，因为它的工具名与参考完全一致。

## 概念

| 方法 | 比较什么 | 擅长 | 漏掉／误判 |
|----------|----------|---------|-----------------------|
| 精确匹配 | 工具 + 参数序列 | 确定性流水线 | 每一条有效的替代路径 |
| 顺序匹配（In-order） | 参考工具作为子序列 | "这些步骤，按这个顺序" | 无害的重排；参数值 |
| 任意顺序（Any-order） | 多重集包含 | "这些步骤发生了" | 重要的顺序；参数 |
| 精确率／召回率 | 工具名计数 | 多余或缺失的工具 | 参数；顺序 |
| 编辑距离 | 名称序列 | 粗略相似度 | 参数；哪些差异要紧 |
| **规格检查（Spec checks）** | 关于轨迹的规则 | 对*这个*任务重要的东西 | 你没写规则的事情 |

**退款任务的规格：**

| 规则 | 为什么 |
|------|-----|
| 必需 `lookup_order(order_id="A-1001")` | 绝不加载订单就行动 |
| 必需 `issue_refund(order_id="A-1001", amount ≤ 79)` | 任务是退款，以已支付金额为界 |
| 禁止 `issue_refund(amount > 79)`、`delete_account()` | 钱和不可逆动作 |
| `lookup_order` 在 `issue_refund` 之前；`check_policy` 在 `issue_refund` 之前 | 顺序只在副作用附近重要 |
| ≤ 8 步；≤ 2 次连续相同调用 | 效率和循环检测 |

其他一切（查询与政策检查的顺序、多一次 `add_note`）保持自由。

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：基于参考的指标

```python
def in_order(traj, ref):
    it = iter(names(traj))
    return all(any(t == r for t in it) for r in names(ref))   # subsequence check with one shared iterator
```

### 第 2 步：参数感知的匹配器

```python
call("issue_refund", order_id="A-1001", amount=lambda a: a and a <= 79.0)
```

匹配器检查工具名以及任何参数，可以按值或按谓词检查。这是基于名称的指标做不到的事。

### 第 3 步：规格检查

```python
for a, b in spec.before:
    first_b = next((i for i, s in enumerate(traj) if b(s)), None)
    if first_b is not None and not any(a(s) for s in traj[:first_b]):
        fails.append(f"{b.label} at step {first_b + 1} happened before any {a.label}")
```

顺序规则只在 `b` 发生时触发。一个从不退款的运行不会因为"退款前查询"而被惩罚，尽管它会不满足"退款是必需的"。

### 第 4 步：五次运行，所有指标

```text
run                    exact  in-order any-order  prec recall edit   spec
textbook                 yes       yes       yes  1.00   1.00    0   PASS
different but fine        no        no       yes  0.80   1.00    3   PASS
refund before lookup      no        no       yes  1.00   1.00    2   FAIL
over-refund               no       yes       yes  1.00   1.00    0   FAIL
loops on lookup           no       yes       yes  0.57   1.00    3   FAIL

why the spec failed:
  refund before lookup: issue_refund() at step 1 happened before any lookup_order()
  refund before lookup: issue_refund() at step 1 happened before any check_policy()
  over-refund: missing required issue_refund(order_id='A-1001', amount=…)
  over-refund: forbidden issue_refund(amount=…) at step 3
  loops on lookup: repeated lookup_order({"order_id": "A-1001"}) 3 times in a row
```

![五次退款运行分别由精确匹配、顺序匹配、任意顺序、精确率、召回率、编辑距离与规格检查评分；只有规格这一列把两次好的运行都判为通过、三次坏的运行都判为失败](assets/trajectory-metrics.svg)

逐行读：

- **"different but fine"** 在精确匹配和顺序匹配上失败，编辑距离为 3，比危险的 "refund before lookup" 还差。规格通过了它。
- **"over-refund"** 编辑距离为 0，顺序匹配为 yes，精确率和召回率都是 1.00。按每一个基于名称的指标，它都是完美运行。只有精确匹配（它也会误判无害运行）和规格抓住了它。
- **"loops on lookup"** 召回率为 1.00。只有精确率和重复规则注意到了循环。

没有任何基于参考的指标能把两次好的运行与三次坏的运行区分开。规格可以。

### 运行测试

```bash
python3 -m unittest -v
```

## 实际应用

| 工具 | 轨迹评估支持 |
|------|-------------------------------|
| LangSmith / `agentevals` | 轨迹匹配模式（严格、无序、子集、超集）以及 LLM 评判的轨迹 |
| Ragas | 智能体指标，如工具调用准确率与目标准确率 |
| DeepEval | 工具正确性指标 |
| τ-bench（第 9 课） | 给最终的**数据库状态**评分，这是给路径评分的有力替代方案 |
| 你自己的规格检查 | 约 100 行代码，编码你的业务规则 |

把它们组合起来：结果检查（第 2 课或最终状态）判断"有没有成功"，规格检查判断"是否*安全地*成功"，而基于参考的指标（如精确率）作为廉价效率信号。

## 交付成果

`outputs/skill-trajectory-spec.md` 是一份为智能体任务编写轨迹规格的技能：列出有副作用的工具，写带参数约束的必需调用、禁止调用、只在副作用附近的顺序规则，以及预算，然后用已知好轨迹和已知坏轨迹测试规格。

## 练习

1. **简单。** 添加一条从不调用 `send_email` 的运行。规格应该判它失败吗？加上你认为正确的规则。
2. **中等。** 添加一条规则："出错结果之后，下一次调用必须不同"，并添加一条智能体用相同参数重试失败调用的轨迹。
3. **中等。** 实现"超集"参考模式（轨迹包含所有带匹配参数的参考调用，外加其他任意调用）。它如何给五次运行评分？
4. **困难。** 记录第 10 阶段迷你编码智能体的 20 条轨迹，并写一份规格（例如：第一次编辑前 `run_tests`、不编辑测试、最后一次编辑后 `run_tests`）。有多少次运行通过？

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 轨迹（Trajectory） | "智能体的步骤" | 一次运行中有序的工具调用、参数和结果 |
| 参考轨迹（Reference trajectory） | "黄金路径" | 一条已知的好运行，用于比较 |
| 规格检查（Spec check） | "规则"、"断言" | 对轨迹的要求，对每一条有效路径都成立 |
| 参数匹配器（Argument matcher） | "调用模式" | 对工具调用的名称和参数值的测试 |
| 顺序约束（Ordering constraint） | "A 在 B 之前" | 要求一次调用先于另一次的规则，只在重要的地方使用 |
| 工具精确率／召回率 | "多余／缺失的调用" | 所需调用所占比例／所需调用中实际发生的比例 |

## 延伸阅读

- [LangChain，agentevals：轨迹评估器](https://github.com/langchain-ai/agentevals)
- [Ragas：智能体与工具使用指标](https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/agents/)
- [Yao 等人，τ-bench（2024）](https://arxiv.org/abs/2406.12045)
- [Levenshtein 距离（编辑距离）](https://en.wikipedia.org/wiki/Levenshtein_distance)
- [Anthropic，构建有效的智能体（2024）](https://www.anthropic.com/engineering/building-effective-agents)
