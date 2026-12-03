# 线上指标与反馈

> 离线评估告诉你智能体能否完成你写出来的任务。生产环境告诉你它能否完成用户带来的任务。用户很少评分，而评分的人大多不高兴。所以要衡量他们*做*的事（升级人工、改写、放弃），连同延迟、成本和工具错误。用一个知道自己有多少数据的检验，把金丝雀版本与基线比较，并安排人去读正确的对话。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** Phase 11 · Why agent evals are hard（为什么智能体评估很难）；Phase 11 · Tracing with OpenTelemetry（使用 OpenTelemetry 进行追踪）
**Time:** 约 40 分钟

## 学习目标

- 为智能体选择生产指标：显式反馈、隐式信号、可靠性、延迟百分位和成本。
- 解释为什么点赞／点踩数据稀疏且有偏，以及该改用什么。
- 用双比例检验加最小效应量，把金丝雀版本与基线比较，并估算检测需要多少流量。
- 建立人工审查队列，覆盖被标记的对话和未被评分的对话。

## 问题所在

你把客服智能体的 v2 发布给 10% 的流量。仪表盘看起来很平静：点踩率不变，仍是 55%，工具错误持平。五天后你把它推到 100%，客服团队的队列里充满了升级请求。v2 一直把两倍于以往的对话转给人工。信号一直在那里，在一个没人设告警的指标里，而且样本量小到看不出来。

## 概念

| 指标 | 类型 | 为什么重要 | 坑 |
|--------|------|----------------|---------|
| 点赞／点踩 | 显式 | 用户的直接判断 | 很少用户评分；不高兴的用户评分更多 |
| 升级率 | 隐式 | 智能体放弃了，或用户要求人工 | 有些升级是正确的 |
| 改写率 | 隐式 | "那没回答我的问题" | 需要在真实日志中做相似度检测 |
| 工具错误率 | 可靠性 | 集成坏了 | 智能体恢复过来的错误也被计入 |
| p50 / p95 延迟 | 体验 | 典型和最坏情况的等待 | 平均值掩盖长尾 |
| 每次对话成本 | 业务 | 失控的循环先在这里显现 | 按每次成功对话比较 |

**金丝雀比较：** 把一部分流量导到新版本，在同一时期与基线比较。只有当金丝雀差了至少一个有意义的幅度**并且**差异不太可能是噪声时才告警（双比例 z 检验；这里 p < 0.01）。两个条件都重要。只看效应量会对噪声报警。只看显著性会在流量变大后对小到无关紧要的差异报警。

## 动手构建

```bash
cd code
python3 main.py
```

日志是**模拟的**（带种子）：10 天 4,000 段对话，v2 从第 6 天起推给 10% 的流量。v2 有一个植入的问题：大约两倍的对话走向糟糕，且其中大多会升级人工。

### 第 1 步：各版本的指标

```text
metric (days 6-10)                v1          v2
conversations                  1,803         197
feedback_coverage               7.1%        5.6%
thumbs_down_of_rated           55.5%       54.5%
escalation_rate                 7.7%       11.2%
rephrase_rate                   3.3%        4.1%
tool_error_rate                 2.8%        2.6%
p50_latency_ms                 1,456       1,655
p95_latency_ms                 2,979       3,681
cost_per_conversation        $0.0119     $0.0115
```

有两件事值得注意。首先，**点踩在这里没用。** 只有约 6–7% 的用户评分，而评分者大多不高兴（只有约 11% 的对话走向糟糕，却有 55% 的点踩）。v2 的 11 个评分什么都区分不了。其次，**行为信号动了**：升级 +3.5 个百分点、改写上升、p95 延迟 +700 毫秒。

### 第 2 步：什么时候告警？

```python
def canary_check(events, metric="escalated", min_effect=0.03, alpha=0.01):
    ...
    if r2 - r1 >= min_effect and p < alpha:
        return Alert(metric, r1, r2, p)
```

```text
when would the canary alarm have fired? (escalation, needs +3 points and p < 0.01)
  through day  6:  38 v2 conversations -> no alert
  through day  7:  77 v2 conversations -> no alert
  through day  8: 116 v2 conversations -> no alert
  through day  9: 155 v2 conversations -> no alert
  through day 10: 197 v2 conversations -> no alert
```

它从未触发。v2 确实更差，但约 200 段对话无法在 p < 0.01 下区分 7.7% 和 11.2%。这是第 1 课的同样教训，搬到了生产环境：**金丝雀有检测下限**，而一个安静的金丝雀并不能证明它是好的。

### 第 3 步：按你关心的回归确定金丝雀规模

```text
how big must the canary be? first day the alert fires, by canary share:
   10% canary ( 197 v2 conversations in 5 days): no alert within 5 days
   30% canary ( 578 v2 conversations in 5 days): alert on day 7
   50% canary ( 987 v2 conversations in 5 days): alert on day 7
```

在 30% 时，同样的问题第二天就被发现。在发布前，先决定你必须抓住的最小回归以及多快抓住，然后据此确定金丝雀的规模和持续时间，或者明确接受你抓不到它。

### 第 4 步：谁读什么

```text
human review queue: 20 conversations (15 from the canary, 5 unrated)
```

先看每个金丝雀的点踩和升级，然后随机抽取一部分*未被评分*的对话。大多数糟糕的对话从未被评分，所以只从点踩构建的队列，向你展示的是有偏的失败样本。

### 运行测试

```bash
python3 -m unittest -v
```

## 实际应用

| 实践 | 为什么 |
|----------|-----|
| 对行为指标（升级、改写、放弃）告警，而不只是评分 | 它们覆盖每一段对话 |
| 按必须检测的效应量确定金丝雀规模 | 小金丝雀只能看到大的回归 |
| 延迟用百分位 | p95 才是不高兴用户体验到的 |
| 按版本跟踪每次对话成本 | 循环和啰嗦的提示词先表现为成本 |
| 把审查过的失败反馈进黄金数据集（第 2 课） | 线上失败变成离线测试 |
| 给追踪打上版本标签，让每个指标都能按版本切分 | 比较需要干净的分组 |

可观测性平台（Langfuse、LangSmith、Arize Phoenix、Braintrust、Datadog LLM Observability、Helicone）从追踪（第 6 课）计算其中许多指标，通过它们的 SDK 收集用户反馈，并支持对采样的生产流量运行在线评估器。

## 交付成果

`outputs/skill-online-agent-metrics.md` 是一份为智能体建立生产监控的技能：按类别选择指标，用效应量和显著性定义告警规则，确定金丝雀规模，设计人工审查队列。

## 练习

1. **简单。** 加一条 p95 延迟告警（比基线高 20% 以上）。对 10% 金丝雀会触发吗？
2. **中等。** 用正态近似计算：10% 金丝雀在 5 天内、p < 0.01、80% 功效下可检测的最小升级率差异。用模拟验证。
3. **中等。** 添加"每次*成功*对话成本"指标（未升级、未改写）。按这个指标哪个版本更便宜？
4. **困难。** 实现序贯检验：每天检查金丝雀，但对重复查看做校正（例如每次查看用更严格的 alpha）。它会晚多久告警，在 v2 *并不*更差的模拟中避免了多少误报？

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 显式反馈（Explicit feedback） | "评分" | 用户有意给出的赞、星或评论 |
| 隐式反馈（Implicit feedback） | "行为信号" | 用户做的事：升级、改写、放弃、复制答案 |
| 金丝雀（Canary） | "渐进式发布" | 把一部分真实流量导给新版本并做比较 |
| 效应量（Effect size） | "差多少" | 差异的大小，与是否显著分开 |
| 统计功效（Statistical power） | "我们能看见吗？" | 检验检测出给定大小的真实差异的概率 |
| 选择偏差（Selection bias） | "谁在评分" | 反馈来自不具代表性的用户子集 |

## 延伸阅读

- [Kohavi、Tang & Xu，《可信的在线受控实验》（2020）](https://experimentguide.com/)
- [Google SRE 手册，监控分布式系统（四个黄金信号）](https://sre.google/sre-book/monitoring-distributed-systems/)
- [Google SRE 工作手册，金丝雀发布](https://sre.google/workbook/canarying-releases/)
- [Langfuse：分数与用户反馈](https://langfuse.com/docs/scores/overview)
- [Hamel Husain，快速改进 AI 产品的实战指南（2025）](https://hamel.dev/blog/posts/field-guide/)
