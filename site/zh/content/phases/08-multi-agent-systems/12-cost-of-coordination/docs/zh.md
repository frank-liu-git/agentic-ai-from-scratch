# 协调的成本（The Cost of Coordination）

> 每一个额外的智能体都会重新读取指令、接收一次交接、写下另一个智能体必须阅读的东西。这就是协调，你要用 token、调用和秒数来支付它。在同一任务上逐模式统计它，把它与实际工作分开，多智能体决策就变成了算术：额外的成功率能否抵消额外的成本？

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 8 · 第 1、2、4 和 6 课；阶段 1 · 第 8 课；阶段 3 · 第 11 课
**Time:** 约 35 分钟

## 学习目标

- 核算一次运行中的每一次调用：输入 token 拆分为工作和协调、输出 token、缓存 token，以及关键路径延迟。
- 在同一任务上比较单智能体、编排器—工作器、两层层级和辩论。
- 看清提示缓存如何改变哪种模式最便宜。
- 计算盈亏平衡的任务价值：在什么价值下，某模式更高的成功率能抵消其额外成本。

## 问题

「多智能体更好」和「多智能体太贵」都被人自信地说出口，却很少带数字。Anthropic 报告称，在其数据中，智能体使用的 token 约为一次聊天交互的 4 倍，多智能体系统约为 15 倍。他们的研究系统在广度优先的问题上也表现好得多。两个事实都重要，但都不能告诉你在你的任务上该怎么做。

你需要的是你的任务在每种设计下的账单，逐项列出，以及你自己测得的成功率。然后决策就是一个比较：额外答对的价值与额外成本之比。

## 概念

对每一次模型调用：

```
cost    = (input − cached) × price_in + cached × price_cached + output × price_out
latency = per stage, the slowest call in it; stages run one after another
input   = work (request, tool results, findings) + coordination (system prompts, plans,
          handoffs, other agents' outputs)
```

| 协调 token 来自哪里 | 示例 |
|------------------------------------|---------|
| 每次调用、每个智能体都重新读取的指令 | 系统提示和工具定义 |
| 向下传递的计划和简报 | 每个工作器上下文中的编排器计划 |
| 向上传递的结果 | 主智能体上下文中的工作器摘要 |
| 智能体互相阅读 | 辩论轮次、评判、黑板条目 |

**盈亏平衡。** 如果一个模式把成功率从 p₁ 提高到 p₂，且每项任务多花 Δ，那么当一项成功任务的价值 V 满足 V × (p₂ − p₁) > Δ，即 V > Δ / (p₂ − p₁) 时就值回成本。

## 动手构建

```bash
cd code
python3 main.py
python3 main.py --prices 1.0 5.0 0.1    # your $/1M input, output, cached input
```

**这里每一个价格、延迟和成功率都是假设，在 `main.py` 顶部写明。** 它们是合理的数量级，让算术有意义。请把它们替换为提供商的价格、你的追踪记录和你的评测结果。

### 第 1 步：把每种模式描述为调用

```python
def orchestrator_worker():
    r = Run("orchestrator + 3 workers")
    r.add("lead", TASK, SYSTEM, plan, 0, cached_in=SYSTEM)
    for v in range(3):
        seen = 0
        for step in range(STEPS_PER_VENDOR):
            r.add("worker", seen, SYSTEM + plan // 3, NOTE, 1 + step, cached_in=SYSTEM + seen)
            seen += NOTE + RESULT
        r.add("worker", seen, SYSTEM + plan // 3, SUMMARY, 1 + STEPS_PER_VENDOR, cached_in=SYSTEM + seen)
    r.add("lead", TASK + 3 * SUMMARY, SYSTEM + plan, ANSWER, 2 + STEPS_PER_VENDOR, cached_in=SYSTEM)
```

每次调用记录它读取什么（拆分为工作和协调）、写入什么、在哪个阶段运行，以及它的输入中有多少是提供商可以缓存的前缀。

### 第 2 步：账单

```text
Task: compare 3 vendors. Prices (assumed): $3.0/M in, $15.0/M out, $0.3/M cached in

  pattern                          calls  tokens in    out  overhead     cost   cached  latency
  single agent (ReAct)                 7     42,000  2,200      10% $ 0.1590 $ 0.0484    51.0s
  orchestrator + 3 workers            11     25,050  3,700      31% $ 0.1306 $ 0.0703    43.0s
  top + 3 leads + 3 workers each      17     28,830  4,600      42% $ 0.1555 $ 0.1280    41.0s
  3 agents x 3 debate rounds          10     37,500  6,650      72% $ 0.2122 $ 0.1961    53.0s
  overhead = share of input tokens that are system prompts, plans, handoffs or other agents' text
```

四点解读：

1. **没有缓存时，单智能体并不最便宜。** 它在每次调用都重新读取每一个早前的搜索结果（第 1 课），因此它读取的输入最多。
2. **有缓存时，它最便宜。** 它不断增长的上下文是一个很长的前缀，缓存效果很好。多智能体模式把工作分散到许多短上下文中，可复用的较少。有缓存时，单智能体的成本约为编排器的三分之二。
3. **延迟的改善不如你期望的大。** 并行工作器从单智能体的 51 秒中削减了 8 秒，因为规划阶段和综合阶段仍然串行运行。层级再多花 6 次调用，只省了 2 秒。
4. **辩论几乎全是开销。** 它 72% 的输入是智能体互相阅读彼此的答案，而且它最慢、最贵。

### 第 3 步：什么时候值回成本？

```text
When does it pay? (success rates assumed: single 70%, orchestrator 85%, two-level 86%, debate 74%)
  orchestrator + 3 workers         vs single agent: pays for tasks worth more than $0.146 each
  top + 3 leads + 3 workers each   vs single agent: pays for tasks worth more than $0.497 each
  3 agents x 3 debate rounds       vs single agent: pays for tasks worth more than $3.690 each
```

如果一次正确的供应商比较价值超过约 15 美分，在这些假设下编排器就能值回成本。层级多出的一个百分点成功率，每个百分点成本是三倍。辩论需要一项价值数美元的任务，才能证明 4 个百分点的提升是合理的。成功率是本页最重要的假设：在相信任何盈亏平衡之前，先在你自己的任务上测量它（阶段 11）。

### 第 4 步：开销去了哪里

```text
Where the orchestrator run spends its input tokens
  lead     2 calls:  1,500 work tokens,  1,500 coordination tokens
  worker   9 calls: 15,750 work tokens,  6,300 coordination tokens
```

工作器协调成本的大头是 600 token 的系统提示，在全部九次调用中都被重新读取。精简共享指令（或缓存它们）是大多数多智能体系统中最便宜的优化。

### 运行测试

```bash
python3 -m unittest -v
```

## 使用它

| 杠杆 | 效果 |
|-------|--------|
| 提示缓存 | 对重复前缀大幅折扣：系统提示、工具定义、不断增长的上下文 |
| 更短的共享指令 | 每个智能体每次调用都省 |
| 智能体之间固定大小的摘要 | 限制负责人和综合器的读取量 |
| 工作器用更便宜的模型 | 工作器完成大多数调用；主智能体通常需要更强的模型 |
| 每个请求的预算（第 11 课） | 限制最坏情况，而不只是平均值 |
| 路由（阶段 6 · 第 10 课） | 只对值得的任务走多智能体路径 |

## 交付它

`outputs/skill-coordination-cost-model.md` 是一项为智能体设计定价的技能：把每种模式建模为调用，把工作 token 与协调 token 分开，应用真实价格和缓存，计算关键路径延迟，代入测得的成功率，报告盈亏平衡的任务价值和最便宜的优化。

## 练习

1. **简单。** 用 `--prices 0.25 1.25 0.025` 运行（小模型）。盈亏平衡值是否按比例变化？为什么？
2. **中等。** 给工作器一个价格为主智能体五分之一的模型。哪种模式受益最大？
3. **中等。** 增加一个「带摘要结果的单智能体」模式：每次搜索后，智能体用 300 token 的摘要替换原始结果。在成本、开销和延迟上与编排器比较。
4. **困难。** 用测量值替换假设数字：在 20 个真实任务上运行第 2 课的编排器与单个 ReAct 智能体，记录每次调用的 token 和成功情况，重新计算表格和盈亏平衡。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 协调开销 | 「多智能体税（multi-agent tax）」 | 花在指令、计划、交接和其他智能体文本而非任务内容上的输入 token |
| 关键路径 | 「挂钟时间（wall-clock time）」 | 无法并行运行的阶段序列 |
| 提示缓存 | 「缓存输入（cached input）」 | 对最近见过的一个输入前缀的更便宜处理 |
| 盈亏平衡价值 | 「值不值（is it worth it?）」 | 额外收益恰好抵消额外成本的任务价值 |
| 每次成功成本 | 「单位经济（unit economics）」 | 每次运行成本除以成功率 |

## 延伸阅读

- [Anthropic，我们如何构建多智能体研究系统（2025）](https://www.anthropic.com/engineering/multi-agent-research-system)
- [Anthropic，提示缓存](https://docs.claude.com/en/docs/build-with-claude/prompt-caching)
- [OpenAI，提示缓存](https://platform.openai.com/docs/guides/prompt-caching)
- [Kapoor 等，真正重要的 AI 智能体（2024）](https://arxiv.org/abs/2407.01502)
