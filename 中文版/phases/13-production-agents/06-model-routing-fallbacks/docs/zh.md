# 模型路由与回退（Model Routing & Fallbacks）

> 重试一个宕机的提供方，只是让你更慢地等待故障结束。要切换到另一家，在一段时间内停止调用坏掉的那家，并把简单的活发给更便宜的模型。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 1 · 为智能体工作选择模型（Model selection for agent work）；阶段 3 · 重试、退避与恢复（Retries, backoff & recovery）
**Time:** 约 45 分钟

## 学习目标（Learning Objectives）

- 对正确的错误（429、5xx、超时）重试，退避时遵守 `Retry-After`，绝不重试 400/401/403。
- 沿一条提供方链故障转移，并使用熔断器，使坏掉的提供方被跳过而不是被重试。
- 把简单任务路由到更便宜的模型，并用级联（先验证，再升级）赢回路由损失的正确性。
- 在一个带提供方故障的设定好的工作负载上比较五种策略：成功率、正确答案、延迟和成本。

## 问题（The Problem）

你的智能体在一家提供方调用一个模型。提供方 A 发生了三分钟故障。那三分钟里的每个请求都失败，而你重试的那些失败得更慢。故障前后都没问题，除了：60% 的请求是简单查询，而你为每一个都付大模型的价钱。

两个不同的问题，两种工具：

- **可用性**需要回退和熔断器。
- **成本**需要路由，外加一项检查，确保路由没有让答案变差。

## 概念（The Concept）

### 重试、故障转移还是放弃（Retry, fail over, or give up）

| 错误 | 含义 | 动作 |
|-------|---------|--------|
| 429 | 被限流 | 等待 `Retry-After`，然后重试同一提供方 |
| 500、502、503、504、超时 | 服务器或网络故障 | 带退避重试几次；然后故障转移 |
| 400 | 你的请求有误 | 不要在任何地方重试：修复请求 |
| 401、403 | 凭据或权限问题 | 不要重试；告警 |

### 熔断器（Circuit breaker）

```text
closed ──3 failures in a row──▶ open (skip the provider for 30 s) ──timer──▶ half-open (one probe)
   ▲                                                                              │
   └──────────────────────────────── probe succeeds ──────────────────────────────┘
```

当熔断器断开时，请求直接进入回退，而不是在一个已知宕机的提供方上花掉重试和退避的时间。

### 路由与级联（Routing and cascades）

| 技术 | 根据什么决策 | 风险 |
|-----------|--------------|------|
| 路由（Router） | 调用前的任务：长度、关键词、分类器、用户的计划 | 把困难任务发给弱模型 |
| 级联（Cascade） | 调用后的答案：schema 检查、引用存在、自一致性、验证器 | 升级时多花一次调用成本 |

这里的路由器是刻意粗糙的（任务短、没有风险词 → 小模型）。它会把一些*看起来*容易的困难任务错误路由。级联的验证器抓住小模型 75% 的错误答案并升级它们。

## 动手构建（Build It）

```bash
cd code
python3 main.py
```

### 第 1 步：知道哪些错误值得重试的重试（Step 1: retries that know which errors are worth retrying）

```python
except CallError as e:
    breaker.record(False, w.now)
    if e.status in (400, 401, 403):
        return None                                        # never retry these
    if attempt < self.retries:
        w.now += max(e.retry_after_ms, 250 * 2 ** attempt)
```

### 第 2 步：链（Step 2: the chain）

```python
chain = ["a-large"] + (["b-large"] if self.fallback else [])
if self.route and looks_easy(task):
    chain = ["a-small"] + chain
for model in chain:
    ok = self.call_with_retries(w, model, hard)
    if ok is None:
        continue                                           # failed: next model
    if model == "a-small" and self.cascade and not validate(w, ok):
        continue                                           # answer looks wrong: escalate
    return model, ok
```

### 输出（Output）

所有数字都是模拟的，模型是虚构的：

```text
300 requests, 10 simulated minutes, provider A down from 3:00 to 6:00 (all numbers simulated)

  strategy                    success correct  p50 ms  p95 ms    cost calls  answered by
  1 a-large only                  65%     61%    1544    2360   195.0   300  a-large 195, failed 105
  2 + retries                     70%     66%    1650    2605   210.0   497  a-large 210, failed 90
  3 + fallback, breaker          100%     95%    1934    2838   309.0   332  a-large 210, b-large 90
  4 + route easy to small        100%     94%    1582    2753   197.7   332  a-large 89, a-small 121, b-large 90
  5 + cascade on bad answer      100%     96%    1604    2765   200.4   336  a-large 96, a-small 118, b-large 86

  circuit breaker trips in strategy 3: {'A': 6, 'B': 0}
```

逐行解读：

1. **单一提供方。** 故障损失了全部请求的三分之一。
2. **重试。** 多出 197 次调用只换来 5 个百分点的成功率：故障期间，重试主要是在等待。
3. **回退和熔断器。** 100% 成功。成本上升，因为 B 更贵；p50 延迟上升，因为 B 更慢。熔断器在 A 上触发了 6 次，因此只多做了 32 次调用，而不是数百次注定失败的重试。
4. **路由。** 成本下降三分之一。正确性掉了一个点：被错误路由的困难任务，小模型答错了。
5. **级联。** 正确性回到第 3 行之上，代价是 4 次额外调用和比第 4 行约 1% 的成本增加。

### 运行测试（Run the tests）

```bash
python3 -m unittest -v
```

## 实际应用（Use It）

| 关注点 | 这里 | 生产环境 |
|---------|------|------------|
| 回退链 | `chain` 列表 | LLM 网关：LiteLLM router fallbacks、OpenRouter、Portkey；云模型网关 |
| 熔断器 | `Breaker` | 网关冷却、弹性库（如 `pybreaker`）、服务网格异常检测 |
| 路由 | `looks_easy` | 在你自己的流量上训练的分类器；RouteLLM 风格的路由器；按套餐选择模型 |
| 级联 | `validate` + 升级 | schema 验证（阶段 1）、验证器（阶段 6）、LLM 作为裁判的检查（阶段 11） |

**回退会改变行为。** 提供方 B 的模型格式化工具调用的方式不同，拒绝的东西不同，需要它自己的提示词测试。在依赖之前，对每条链中的每个模型运行你的评估套件（阶段 11）。

## 交付（Ship It）

`outputs/skill-model-routing-plan.md` 是一个技能，用于为智能体设计路由和回退方案：错误策略、链、熔断器设置、路由规则、级联检查，以及每条路径所需的评估。

## 练习（Exercises）

1. **简单。** 添加*延迟*熔断器：当过去 20 次调用的 p95 延迟超过正常值的 2 倍时断开，即使调用都成功。
2. **中等。** 用基于结果训练的路由器替换 `looks_easy`：记录（任务特征、小模型是否正确？），并选择使正确性与仅用大模型的基线相差在 1 个百分点内的阈值。
3. **中等。** 让运行中回退变安全：一个在 a-large 上开始的智能体运行，在第 4 步切换到 b-large。需要转换什么（工具调用格式、系统提示词），什么必须保持不变？
4. **困难。** 添加对冲请求（hedged requests）：如果 a-large 在其 p90 延迟后仍未回答，就把相同请求发给 b-large，取先回答的。衡量 p95 的改善与额外成本的对比。

## 关键术语（Key Terms）

| 术语 | 人们常说 | 实际含义 |
|------|-----------------|------------------------|
| 回退（Fallback） | "备用模型" | 第一个失败时尝试的另一个模型或提供方 |
| 熔断器（Circuit breaker） | "停止调用它" | 一个开关，在一段时间内跳过失败的依赖，然后探测它 |
| 路由器（Router） | "模型选择" | 在调用前按请求选择模型 |
| 级联（Cascade） | "升级" | 尝试便宜模型，检查其答案，检查失败则升级到更强的模型 |
| 可重试错误（Retryable error） | "瞬时故障" | 稍后相同请求可能不会遇到的错误（429、5xx、超时） |

## 延伸阅读（Further Reading）

- [Michael Nygard，《Release It!》（熔断器），见 Martin Fowler 的摘要（via Martin Fowler's summary）](https://martinfowler.com/bliki/CircuitBreaker.html)
- [Chen 等，FrugalGPT：如何在降低成本的同时提升性能地使用 LLM（FrugalGPT: How to use LLMs while reducing cost and improving performance，2023）](https://arxiv.org/abs/2305.05176)
- [Ong 等，RouteLLM：用偏好数据学习路由 LLM（RouteLLM: Learning to route LLMs with preference data，2024）](https://arxiv.org/abs/2406.18665)
- [LiteLLM，Router：负载均衡与回退（load balancing and fallbacks）](https://docs.litellm.ai/docs/routing)
