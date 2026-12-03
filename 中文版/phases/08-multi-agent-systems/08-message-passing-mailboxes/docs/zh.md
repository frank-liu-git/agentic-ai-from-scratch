# 消息传递与邮箱（Message Passing and Mailboxes）

> 给每个智能体一个邮箱，让它一次处理一条消息，什么都不共享。这就是 actor 模型，它让并发容易推理。它也带来了网络的问题：消息会丢失、重复、堆积或卡住，每一种都需要一个明确的答案。

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 8 · 第 2 和 5 课；阶段 2 · 第 7 课
**Time:** 约 50 分钟

## 学习目标

- 构建 actor：一个拥有私有状态、邮箱和一次处理一条消息的循环的智能体。
- 实现带消息 ID 和关联 ID（correlation ids）、超时和重发（至少一次投递，at-least-once delivery）的请求／回复。
- 通过按消息 ID 去重使处理器幂等，这样重发和重复不会重复执行副作用。
- 使用有界邮箱实现背压（backpressure），并为无法投递或处理的消息设置死信队列（dead-letter queue）。

## 问题

第 5 课的黑板在智能体之间共享一个存储，所以需要锁和带版本的写入。另一种方案是什么都不共享：每个智能体拥有自己的状态，影响它的唯一方式是给它发消息。没有锁，没有更新丢失。每个智能体按顺序处理消息，所以它自己的代码永远不会与自身并发运行。

代价在智能体运行于不同进程或机器时立刻显现，而生产级多智能体系统最终都是这样。请求发出去了，没有回复。是请求丢了，还是回复丢了？如果你重发，接收方可能把工作做两次：向客户收费两次，发两封邮件。突发的工作到达速度超过智能体处理速度，它的队列无限制增长。一条格式错误的消息在每次重试时都让处理器崩溃。这些都不是模型问题，模型也解决不了。

## 概念

```
 planner (Requester)                  bus (may drop or duplicate)              billing (Actor)
   ask(id=planner-7) ───── send ─────────────► mailbox [m..m..m] ──► handle one at a time
        │ waits on correlation id                                        │ seen planner-7? skip
        │ timeout? resend same id                                        │ private state: charges
   ◄─── reply(correlation_id=planner-7) ◄───────────────────────────────┘
```

| 问题 | 机制 |
|---------|-----------|
| 哪个回复对应哪个请求？ | 每条消息都有 `id`；回复携带 `correlation_id` = 请求的 ID |
| 没有回复 | 超时并重发**同一条**消息（相同 ID）：至少一次投递 |
| 重复（来自重发或网络） | 接收方记住已处理的 ID 并跳过重复：幂等处理 |
| 工作到达快于处理速度 | 有界邮箱：生产者等待或消息被拒绝（背压） |
| 一条总是失败的消息 | 重试几次，然后移到死信队列，供人工或修复作业处理 |
| 发给不存在智能体的消息 | 连同原因一起死信，而不是丢失 |

「恰好一次」投递不是网络能保证的。你能构建的是**恰好一次的效果**：至少一次投递加上幂等处理。

## 动手构建

```bash
cd code
python3 main.py
```

这里的智能体只是普通处理器，没有模型，所以运行是确定性的。不可靠网络是模拟的：一次投递是否被丢弃或重复，由消息 ID 和尝试次数的哈希决定，因此每次运行都相同。

### 第 1 步：actor

```python
class Actor:
    def _loop(self):
        while True:
            env = self.mailbox.get()
            ...
            try:
                self.handle(env)
            except Exception as e:
                n = self.failures[env.id] = self.failures.get(env.id, 0) + 1
                if n >= self.max_attempts:
                    self.bus.dead_letters.append((env, f"{type(e).__name__}: {e} after {n} attempts"))
                else:
                    self.mailbox.put(env)
```

每个 actor 一个线程，一次一条消息。真实智能体的 `handle` 会调用模型或工具；这很慢，而这正是它获得自己队列的原因。

### 第 2 步：在有损总线上请求／回复

```python
def ask(self, recipient, kind, body, timeout=0.1, retries=4):
    env = Envelope(kind, body, self.name, recipient, id=f"{self.name}-{self.asked}")
    ...
    for attempt in range(1, retries + 2):
        env.attempt = attempt
        self.bus.send(env)          # same id every time: receivers can recognise a resend
        try:
            return box.get(timeout=timeout)
```

规划器要求账单智能体为 40 个研究工作收费，总线会丢弃 15% 的投递并复制 10%：

```text
1. Request/reply with correlation ids over a lossy bus (15% dropped, 10% duplicated)
  billing without dedupe       : 40 jobs, 40 answered, 53 charges for 40 jobs (sends 107, dropped 15, duplicated 8)
  billing dedupes by message id: 40 jobs, 40 answered, 40 charges for 40 jobs (sends 107, dropped 15, duplicated 8)
```

重发确保每个工作都得到了回复。不做去重时，13 个工作被收费两次：有些是因为网络复制了请求，有些是因为账单智能体收了费、回复丢了、规划器又重发了。账单智能体除了按 ID 之外，无法知道第二次请求与第一次相同。

### 第 3 步：背压

消费者忙时，30 条消息突发到达：

```text
2. Backpressure: a burst of 30 messages while the consumer is busy
  unbounded-ish mailbox       : accepted 30, rejected  0, processed 30, peak mailbox depth 30
  bounded (5), drop when full : accepted  5, rejected 25, processed  5, peak mailbox depth  5
  bounded (5), producer waits : accepted 30, rejected  0, processed 30, peak mailbox depth  5, producer had to wait
```

无界邮箱接受一切，在长期运行的系统中，内存和延迟就是这样增长到系统崩溃的。有界邮箱强制做出选择：拒绝（生产者必须处理拒绝），或让生产者等待，使其速度降到消费者的节奏。对智能体而言，等待通常适合内部工作；在边缘处（用户或其他系统调用进来）则用「稍后重试」拒绝更合适。

### 第 4 步：死信

```text
3. Poison message and unknown recipient
  summariser processed 1 message(s)
  dead letter: summarise to summariser: ValueError: cannot decode input after 3 attempts
  dead letter: summarise to translator: no such recipient
```

垃圾消息失败三次后被放到一边，它后面的正常消息仍然得到了处理。没有死信队列，一条有毒消息要么永远阻塞它的邮箱，要么消失得无影无踪。

### 运行测试

```bash
python3 -m unittest -v
```

## 使用它

| 技术 | 等价的邮箱 |
|------------|-------------------|
| Erlang/Elixir 进程、Akka actor | 原始的 actor 模型：邮箱、监督者、「让它崩溃（let it crash）」 |
| Ray actors | 带方法调用消息的 Python actor，用于分布式智能体 |
| 消息代理（RabbitMQ、SQS、Kafka、NATS） | 持久队列，带确认、重投递、死信队列、消费者限制 |
| 智能体框架的事件驱动运行时 | 智能体订阅主题并发布消息（例如 AutoGen 基于 actor 的核心） |

代理免费给你持久邮箱和重投递。它们不会给你幂等处理器：那永远是你的代码。

## 交付它

`outputs/skill-agent-messaging-reliability.md` 是一项让消息传递智能体可靠的技能：信封字段、关联、超时和重发策略、幂等键及其存储位置、邮箱上限和每个边的背压策略，以及带告警的死信处理。

## 练习

1. **简单。** 把丢弃率设为 40%。需要多少次重发，是否有请求耗尽重试次数？那时规划器该怎么办？
2. **中等。** 账单智能体的 `seen` 集合无限增长。用一个只保留 ID 10 分钟的存储替换它。如果重发在 11 分钟后到达，有什么风险？
3. **中等。** 增加一个监督者 actor，重启崩溃的 actor（其线程死亡）并重新投递它未确认的消息。现在哪些消息可能被处理两次？
4. **困难。** 把一个队列后面放两个账单 actor（竞争消费者）。当请求的重复副本去了另一个实例时，去重会发生什么？修复它。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| Actor | 「带收件箱的智能体（agent with an inbox）」 | 私有状态 + 邮箱 + 一次一条的处理器；只通过消息通信 |
| 关联 ID | 「请求 ID（request id）」 | 请求的 ID，复制到回复中，以便发送方匹配 |
| 至少一次投递 | 「重试（retries）」 | 重发直到被确认；可能出现重复 |
| 幂等处理器 | 「可安全重试（safe to retry）」 | 处理同一条消息两次与一次效果相同 |
| 背压 | 「慢下来（slow down）」 | 邮箱满了让生产者等待或被拒绝 |
| 死信队列 | 「DLQ」 | 无法投递或反复失败的消息被放到此处以供检查 |

## 延伸阅读

- [Hewitt、Bishop 和 Steiger，用于人工智能的通用模块化 ACTOR 形式体系（1973）](https://www.ijcai.org/Proceedings/73/Papers/027B.pdf)
- [Joe Armstrong，在存在软件错误的情况下构建可靠的分布式系统（2003）](https://erlang.org/download/armstrong_thesis_2003.pdf)
- [Ray，Actors](https://docs.ray.io/en/latest/ray-core/actors.html)
- [AWS，Amazon SQS 死信队列](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html)
- [Martin Kleppmann，《设计数据密集型应用》](https://dataintensive.net/)
