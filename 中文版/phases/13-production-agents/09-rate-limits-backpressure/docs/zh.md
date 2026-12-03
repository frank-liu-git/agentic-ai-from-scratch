# 限流与背压（Rate Limits & Backpressure）

> 你无法比提供方的限额更快。但你可以停止浪费调用去撞限额，并且当"现在不行"仍然是一个有用的答案时，把它告诉你的调用方。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 0 · API 密钥、提供方与限流（API keys, providers & rate limits）；13.06 · 模型路由与回退（Model routing & fallbacks）
**Time:** 约 40 分钟

## 学习目标（Learning Objectives）

- 把提供方的每分钟请求数和每分钟 token 限额建模为令牌桶，并读取 `429` + `Retry-After`。
- 在一次突发流量上比较四种客户端策略：朴素重试、按请求退避、客户端令牌桶、自适应（AIMD）并发。
- 解释为什么没有哪种客户端策略能比限额允许的时间更快完成，以及每种策略替代节省了什么。
- 在智能体前放置一个有界队列并提前卸载负载，使被接受的请求等待几秒而不是几分钟。

## 问题（The Problem）

一位客户导入了 300 张客服工单，你的智能体为每一张做一次模型调用。你的提供方允许每分钟 60 次请求和 40,000 token。第一分钟一切正常。然后每个调用都返回 `429 Too Many Requests`，你的循环立即重试，重试也全是 `429`。

无论你怎么做，这批突发都要花大约四分钟。问题在于：这四分钟里你做了多少次浪费的调用（它们可能计入你的配额，有些提供方还会对反复滥用升级处理），以及*第 301 个*调用者的体验是什么：立即告诉你"一分钟后重试"，还是转四分钟的圈。

## 概念（The Concept）

### 两侧的令牌桶（Token buckets, on both sides）

| | 容量 | 补充 | 空了意味着 |
|-|----------|--------|-------------|
| 提供方的请求桶 | 60 | 每秒 1 个 | `429`，`Retry-After` 直到下一次请求放得下 |
| 提供方的 token 桶 | 40,000 | 每秒 667 | `429`，`Retry-After` 直到该调用的 token 放得下 |
| 你的客户端桶 | 相同的限额 | 相同 | 在本地等待，不发送任何东西 |

在客户端镜像这些限额，你就只发送会被接受调用。大多数提供方公布它们的限额并返回剩余配额的头。使用那些，而不是猜测。

### 不知道限额时：AIMD（When you don't know the limits: AIMD）

**A**dditive **i**ncrease、**m**ultiplicative **d**ecrease（加性增、乘性减，TCP 拥塞控制背后的思想）：允许 *c* 个调用在飞；每次成功把 *c* 稍微提高；遇到 `429` 就减半。它自己找到限额，并在撞上时限速猛降。

### 背压（Backpressure）

| 智能体前的队列 | 被接受的请求等待 | 多余的请求 |
|-----------------------------|------------------------|-----------------|
| 无界 | 直到整批突发（数分钟） | 等待，而且很可能最终还是超时 |
| 有界（如 20） | 数秒 | 立即从*你的* API 得到 `429` + `Retry-After` |

一个快速的"不"是调用方可以据此行动的答复：稍后重试、显示一条消息、把导入摊开。四分钟的转圈则不是。

## 动手构建（Build It）

```bash
cd code
python3 main.py
```

### 第 1 步：桶（Step 1: the buckets）

```python
class Bucket:
    def can(self, n):      return self.level >= n
    def take(self, n):     self.level -= n
    def refill(self, dt):  self.level = min(self.capacity, self.level + self.rate * dt)
    def wait_for(self, n): return max(0.0, (n - self.level) / self.rate)     # -> Retry-After
```

### 第 2 步：四种客户端（Step 2: four clients）

```python
if strategy == "token bucket":
    if not (rpm_bucket.can(1) and tpm_bucket.can(r.tokens)):
        break                                   # wait locally, in order
...
if strategy == "adaptive":
    concurrency = max(1.0, concurrency / 2)     # on 429
...
concurrency = min(concurrency + 1 / concurrency, 50)   # on success
```

### 输出（Output）

所有数字都是模拟的（100 ms 一个 tick）：

```text
300 model calls (179,479 tokens) arriving in the first 30 s; provider allows 60 req/min and 40,000 tokens/min (simulated)

  strategy                 done  calls   429s  shed p50 wait p95 wait all done
  naive                     300 223882 223582     0    77.0s   199.1s   242.1s
  backoff                   300  24980  24680     0    77.8s   199.0s   242.5s
  token bucket              300    300      0     0    77.0s   199.1s   242.1s
  adaptive                  300    356     56     0    77.5s   199.2s   242.1s

  lower bound from the limits: requests 240s, tokens 209s after the burst starts (starting with full buckets), so ~240s whatever the client does

backpressure: the same burst with a bounded queue in front (token bucket client)

  strategy                 done  calls   429s  shed p50 wait p95 wait all done
  token bucket              300    300      0     0    77.0s   199.1s   242.1s
  token bucket, queue≤60    149    149      0   151     9.6s    61.9s    91.1s
  token bucket, queue≤20    109    109      0   191     2.0s    21.9s    51.1s
```

解读：

- **每种策略都在约 242s 完成，** 这是请求限额设定的下界。更聪明的客户端并不会让提供方更快。
- **改变的是浪费。** 朴素重试为了 300 个答案做了 223,882 次调用。按请求退避仍做了 24,980 次，因为每个排队的请求各自退避，于是重试仍然成群到达。客户端桶恰好做了 300 次。AIMD 对限额一无所知，做了 356 次。
- **背压改变了等待。** 队列上限为 20 时，被接受的请求 p50 等 2 秒、p95 等 22 秒，而无界时是 77 秒和 199 秒。191 个调用者得到了即时的"稍后重试"。

演示的第一版说 token 是约束性限额。它在计算每分钟*速率*时没有算上开始时满的桶。表格显示请求设定了节奏（240s 对 209s）。

### 运行测试（Run the tests）

```bash
python3 -m unittest -v
```

## 实际应用（Use It）

| 关注点 | 这里 | 生产环境 |
|---------|------|------------|
| 提供方限额 | 模拟桶 | 公布的按层级限额；`x-ratelimit-remaining-*` 风格的头和 `Retry-After` |
| 客户端限流 | `Bucket` × 2 | Redis 中的共享限流器（你所有工作进程共用一个桶），或 LLM 网关 |
| 自适应并发 | AIMD | Netflix 的 concurrency-limits、Envoy 自适应并发 |
| 背压 | 有界队列 → `429` | 队列长度限制、每租户配额（第 5 课）、给客户端的 `Retry-After` |

客户端桶只有在**共享**时才有效。十个工作进程各自持有一个限额全开的桶，就是超出十倍。使用共享存储中的一个限流器，或给每个工作进程分配它的份额。

## 交付（Ship It）

`outputs/skill-rate-limit-plan.md` 是一个技能，用于围绕智能体规划限流：提供方按模型的限额、共享的客户端限流器、重试规则、对调用方的背压，以及用户看到什么。

## 练习（Exercises）

1. **简单。** 给 "backoff" 客户端指数退避（每次 ×2）而不是普通的 `Retry-After`。它是否进一步减少调用？完成时间会怎样？
2. **中等。** 运行 5 个工作进程，各自持有一个设为完整限额的 token 桶，展示 429 风暴。然后把限额五等分，最后共享一个桶。
3. **中等。** 添加优先级：交互式请求在队列中跳到批量导入之前，且队列满时只卸载批量请求。
4. **困难。** 使用真实响应头：一个在头中返回剩余请求数和 token 的提供方，让你能在每次调用后修正桶的液位。实现这种修正，并针对一个 token 计数与你的估算略有差异的 mock 服务器测试它。

## 关键术语（Key Terms）

| 术语 | 人们常说 | 实际含义 |
|------|-----------------|------------------------|
| RPM / TPM | "限流" | 提供方允许的请求每分钟数和 token 每分钟数 |
| 令牌桶（Token bucket） | "漏桶（Leaky bucket）" | 以固定速率补充的计数器；每个请求从中取用 |
| `Retry-After` | "何时重试" | 一个头，说明请求成功前要等多久 |
| AIMD | "自适应并发" | 成功时缓慢增加，被拒绝时急剧减少 |
| 背压（Backpressure） | "负载卸载" | 下游跟不上时在边缘拒绝或延迟工作 |
| 惊群（Thundering herd） | "重试风暴" | 许多客户端或请求在同一时刻重试 |

## 延伸阅读（Further Reading）

- [OpenAI，限流（Rate limits）](https://platform.openai.com/docs/guides/rate-limits)
- [Anthropic，限流（Rate limits）](https://docs.anthropic.com/en/api/rate-limits)
- [AWS Builders' Library，超时、重试与带抖动的退避（Timeouts, retries and backoff with jitter）](https://aws.amazon.com/builders-library/timeouts-retries-and-backoff-with-jitter/)
- [Netflix，负载下的性能（自适应并发限制）（Performance under load (adaptive concurrency limits)）](https://netflixtechblog.medium.com/performance-under-load-3e6fa9a60581)
