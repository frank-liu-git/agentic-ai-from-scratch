# 集群的失败模式（Failure Modes of Swarms）

> 一组智能体会以单个智能体不会的方式失败：把任务绕圈传递、把同一工作做两次、不断自我复制直到账单到来、把一个编造的事实扩散到每份报告、过早宣布胜利，或者永远互相等待。每一种都有廉价的防护，而且没有一种防护依赖模型表现良好。

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 8 · 第 2 到 8 课
**Time:** 约 45 分钟

## 学习目标

- 确定性地复现六种多智能体失败模式：委派循环、重复工作、失控派生、错误级联、虚假完成和死锁。
- 为每种失败增加一条运行时防护：跳数限制、任务认领、全局预算、交接时的来源要求、验收检查和等待超时。
- 解释为什么这些防护属于运行时而非提示。
- 把在追踪记录中看到的失败映射到本可以阻止它的防护。

## 问题

本阶段每一课都增加了一种智能体协同工作的方式，也随之增加了一种共同失败的方式。一项对多智能体系统追踪记录的研究（Cemri 等，2025）发现失败集中在三个主题：规格和系统设计不佳、智能体之间不一致、验证和终止薄弱。其中许多并不是关于某个智能体出错。它们是关于智能体周围的系统：没人拥有任务，没人检查声明，没人设定限制。

提示修复不了系统失败。「不要循环委派」阻止不了三个都真诚相信下一个智能体拥有任务的智能体。修复方案是运行时规则，就像任何分布式系统都有的超时和限制。

## 概念

| 失败 | 表现 | 防护 | 位于何处 |
|---------|-------------------|-------|----------------|
| 委派循环 | A → B → C → A → … | 每个任务的跳数；超出则升级 | 任务信封 |
| 重复工作 | 两个智能体接下同一个子任务 | 开始前先认领（锁或租约） | 任务板 |
| 失控派生 | 每个智能体派生帮手，帮手又派生帮手 | 每个请求的全局调用／token 预算 | 运行时 |
| 错误级联 | 一个无依据的声明被之后每个智能体继续构建 | 事实跨越交接必须携带来源 | 交接校验 |
| 虚假完成 | 验收标准未满足却「全部完成！」 | 结束前对照验收检查验证 | 编排器 |
| 死锁 | A 等 B，同时 B 等 A | 带回退的等待超时；依赖环检查 | 运行时 |

本阶段还见过：乒乓交接（第 3 课）、更新丢失（第 5 课）、从众和相关错误（第 6 课）、有毒消息（第 8 课）。同样的原则：运行时中的一条规则，而不是提示中的一个希望。

## 动手构建

```bash
cd code
python3 main.py
```

智能体是脚本化行为，因此每种失败都精确且可重复。每个场景运行两次：先无防护，再加一条防护。

### 第 1 步：委派循环

```python
if g.max_hops is not None and len(path) > g.max_hops:
    return f"stopped after {g.max_hops} hops; returned to the user: 'no agent claims this task' ..."
```

```text
delegation loop
  no guard:   50 delegations and counting: planner -> researcher -> analyst -> planner -> researcher -> analyst -> planner ...
  guarded:    stopped after 4 hops; returned to the user: 'no agent claims this task' (planner -> researcher -> analyst -> planner ...)
  guard used: {'max_hops': 4}
```

跳数随任务一起传递，因此无论涉及多少智能体都有效。触发时，诚实的答案（「没有智能体认领这个」）返回给能修复路由的人。

### 第 2 步：重复工作

```text
duplicate work
  no guard:   4 pieces of work, 2 duplicated, covered ['pricing', 'security']
  guarded:    4 pieces of work, 0 duplicated, covered ['integrations', 'pricing', 'security', 'support']
  guard used: {'claim_tasks': True}
```

两个工作器读取同一份列表并从顶部开始。同样的努力，一半的覆盖率。开始前先认领子任务（这里是锁；在分布式系统中是带过期的租约，以便崩溃工作器的认领可以被释放）让每个子任务只有一个所有者。

### 第 3 步：失控派生

```text
runaway spawning
  no guard:   63 model calls for one request
  guarded:    20 calls, then the budget of 20 refused 21 more; partial result returned
  guard used: {'budget': 20}
```

每个智能体都做了一个局部合理的决定（「这很大，我把它拆成两半」）。五层之后，一个请求花费了 63 次调用。每个请求的预算由运行时强制执行，并被每个子智能体继承（第 4 课），限制了损害。运行返回已有的内容并说明预算耗尽。

### 第 4 步：错误级联

```python
FACT = re.compile(r"\[fact: (.*?)(?: \| source: (.*?))?\]")
...
if m.group(2):
    kept.append(m.group(0))
else:
    log.append(f"blocked unsourced fact before {to}: '{m.group(1)}'")
```

```text
error cascade
  no guard:   final report states: ['export usage grew 40%', 'competitor X charges 30 EUR per seat', 'price at 25 EUR to undercut X']
  guarded:    final report states: ['export usage grew 40%']; blocked unsourced fact before analyst: 'competitor X charges 30 EUR per seat'
  guard used: {'require_sources': True}
```

研究员编造了一个竞争对手的价格。分析师合理地信任同事，在此基础上做了定价建议。在单个智能体中这只是一次幻觉；在流水线中，之后每个智能体都把它洗白成看起来有充分支持的东西。在每次交接时要求来源，在第一个边界就阻止了它。注意防护还让依赖该事实的建议根本无从产生。

### 第 5 步：虚假完成

```text
false completion
  no guard:   agent said 'Release prepared. All done!' and the run ended; tests were never checked
  guarded:    agent said 'done'; verifier found ['tests pass']; task reopened
  guard used: {'verify_done': True}
```

「完成」和其他声明一样只是一个声明。编排器对照工作开始前写好的验收标准检查它（阶段 6 · 第 7 课）。

### 第 6 步：死锁

```text
deadlock
  no guard:   writer and reviewer each waiting for the other (killed by the demo after 0.3 s)
  guarded:    writer timed out; sent a first draft without notes; reviewer reviewed the draft
  guard used: {'wait_timeout': 0.2}
```

写作者想在起草前拿到意见；审查者想在写意见前拿到草稿。每个等待单独看都合理。带合理回退（没有意见的草稿）的超时打破了循环。更好的是在设计时抓住它：第 10 课的静态检查能发现相互依赖。

### 运行测试

```bash
python3 -m unittest -v
```

## 使用它

| 防护 | 常见实现 |
|-------|-----------------------|
| 跳数和深度限制 | 图运行时中的递归限制（例如 LangGraph 的 `recursion_limit`）；最大交接次数 |
| 预算 | 智能体 SDK 中的最大轮次、最大 token 或每次运行成本；否则用自己的计数器 |
| 认领和租约 | 数据库行锁、队列可见性超时、带所有者的任务板 |
| 来源要求 | 带必填 `sources` 字段的结构化输出，在交接时检查 |
| 验收检查 | 测试、验证器、带工具的验证智能体 |
| 超时 | 每一次等待上：工具调用、消息、人工审批 |

追踪一切（阶段 11）。这些失败大多数在追踪记录中很明显，而在最终答案中看不见。

## 交付它

`outputs/skill-swarm-failure-review.md` 是一项审查多智能体系统群体性失败的技能：失败模式清单、每种的防护、在运行时中的位置，以及如何在追踪记录中发现每一种。

## 练习

1. **简单。** 把 `max_hops` 设为 2。用户会看到什么？对这个团队来说这比 4 更好还是更糟？
2. **中等。** 把任务认领变成 10 秒后过期的租约。写一个工作器认领后崩溃的测试，展示子任务仍然完成。
3. **中等。** 让失控防护更聪明：每个派生的智能体获得父级剩余预算的一半。现在它能走多少层，部分结果覆盖什么？
4. **困难。** 写一个追踪分析器，接收事件列表（`delegate`、`claim`、`spawn`、`handoff`、`done`、`wait`），报告六种失败中哪些发生了，并给出显示它的事件 ID。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 委派循环 | 「绕圈（going in circles）」 | 任务在智能体之间传递，却没有人承担所有权 |
| 租约 | 「带过期的认领（claim with expiry）」 | 对任务的独占所有权，所有者消失即失效 |
| 失控派生 | 「智能体爆炸（agent explosion）」 | 子智能体创建子智能体，直到成本或限制崩溃 |
| 错误级联 | 「幻觉传播（hallucination propagation）」 | 一个无依据的声明被后来的智能体不断构建，直到看起来已确立 |
| 虚假完成 | 「过早完成（premature done）」 | 仅凭智能体的声明结束任务，不检查验收标准 |
| 死锁 | 「互相等待（waiting on each other）」 | 智能体各自阻塞在只有对方才能产出的输出上 |

## 延伸阅读

- [Cemri 等，为什么多智能体 LLM 系统会失败？（2025）](https://arxiv.org/abs/2503.13657)
- [Anthropic，我们如何构建多智能体研究系统（2025）](https://www.anthropic.com/engineering/multi-agent-research-system)
- [Cognition，不要构建多智能体（2025）](https://cognition.ai/blog/dont-build-multi-agents)
- [Martin Kleppmann，如何做分布式锁（2016）](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html)
