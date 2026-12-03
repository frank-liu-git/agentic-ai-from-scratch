# 队列、工作进程与长任务（Queues, Workers & Long Jobs）

> 一个持有任务的工作进程，是在做出一个它可能无法兑现的承诺。租约（lease）让这个承诺会过期，心跳续约它，而围栏令牌（fencing token）阻止已经违背承诺的工作进程仍然写入结果。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 13.01 · 从笔记本到服务（From notebook to service）；13.02 · 持久化执行（Durable execution）
**Time:** 约 50 分钟

## 学习目标（Learning Objectives）

- 在数据库表上构建一个任务队列：原子租约、优先级，且任何任务都不会同时交给两个工作进程。
- 使用租约和心跳，让死亡工作进程的任务被另一个接手，并让长任务能报告进度。
- 使用围栏令牌，在租约被接管后拒绝过期工作进程的结果。
- 用指数退避和抖动重试可重试的失败，并把永久性失败和耗尽的重试送到死信队列。

## 问题（The Problem）

第 1 课在 Web 服务器内用线程池运行智能体。运行一变长，它就崩溃了：

- 一次部署会杀掉所有进行中的运行。
- 流量峰值与正在运行的智能体争抢同一台机器。
- 一个需要 20 分钟和三次模型重试的运行，在两次尝试之间无处等待。

标准答案把运行放到**队列**上，让独立的**工作进程（workers）**取走它们。但随之出现三个问题：工作进程死了的任务怎么办？如果工作进程没死，只是冻结了一分钟，然后在另一个工作进程完成任务后回来了呢？哪些失败值得再试一次？

## 概念（The Concept）

### 一个任务的生命（A job's life）

| 状态 | 含义 | 下一步 |
|-------|---------|------|
| `queued` | 等待中，从 `available_at` 起可运行 | `leased` |
| `leased` | 一个工作进程持有它直到 `lease_until` | `done`、`queued`（重试）、`dead`，或租约过期后被别人 `leased` |
| `done` | 结果已存储 | — |
| `dead` | 死信队列：需要人类或代码修复 | 手动重新入队 |

### 四种机制（The four mechanisms）

| 机制 | 它保证什么 | 这里 |
|-----------|-------------------|------|
| 原子租约（Atomic lease） | 每个任务同一时刻只有一个工作进程 | 一个事务中的 `BEGIN IMMEDIATE` + `UPDATE ... WHERE id = ?` |
| 租约 + 心跳（Lease + heartbeat） | 死亡工作进程的任务会被找回 | `lease_until`，每一步由 `heartbeat()` 延长 |
| 围栏令牌（Fencing token） | 迟到的工作进程无法覆盖真正的结果 | 每次租约生成新的随机 `lease_token`；`complete()` 要求匹配 |
| 退避 + 死信（Backoff + dead letter） | 瞬时错误被重试，毒任务停止 | `available_at = now + base·2^(n-1)·jitter`；达到 `max_attempts` 或永久错误后 `dead` |

租约提供的是**至少一次（at-least-once）**处理：一个工作进程*看起来*死了的任务可能被处理两次。围栏令牌确保只有一个结果算数。任务内部的副作用仍然需要第 2 课的日志和幂等键。

### 可重试还是永久（Retryable or permanent）

| 错误 | 重试？ |
|-------|--------|
| 模型 API 超时、连接重置、429、5xx | 是，带退避 |
| 无效输入、代码中的 bug、400、401 | 否：直接进死信 |

重试一个永久性错误会浪费三次尝试，而且可能把副作用重复三次。本演示的第一版正是这样处理毒任务的。

## 动手构建（Build It）

```bash
cd code
python3 main.py
```

### 第 1 步：原子租约（Step 1: lease atomically）

```python
db.execute("BEGIN IMMEDIATE")              # take the write lock before reading
row = db.execute("""SELECT id ... WHERE (status='queued' AND available_at <= ?)
                    OR (status='leased' AND lease_until < ?) ORDER BY priority DESC, id LIMIT 1""")
db.execute("UPDATE jobs SET status='leased', lease_token=?, lease_until=?, attempts=attempts+1 WHERE id=?")
db.execute("COMMIT")
```

读取和认领发生在同一个写事务中，因此两个工作进程不可能同时看到同一个任务是空闲的。Postgres 支持的队列用 `SELECT ... FOR UPDATE SKIP LOCKED` 做同样的事。

### 第 2 步：心跳与围栏（Step 2: heartbeat and fence）

```python
def heartbeat(self, db, job, progress):
    cur = db.execute("UPDATE jobs SET lease_until=?, progress=? WHERE id=? AND lease_token=? AND status='leased'", ...)
    return cur.rowcount == 1                   # False: you lost the job

def complete(self, db, job, worker, result):
    cur = db.execute("UPDATE jobs SET status='done', result=? WHERE id=? AND lease_token=? AND status='leased'", ...)
```

### 第 3 步：带着决策失败（Step 3: fail with a decision）

```python
except Exception as e:
    q.fail(db, job, name, f"{type(e).__name__}: {e}", retryable=isinstance(e, (TimeoutError, ConnectionError)))
```

### 输出（Output）

七个任务，三个工作进程，每个任务表现不同：

```text
7 jobs, 3 workers, lease 0.6s, finished in 2.3s

job 3 (flaky)
    w1: leased (attempt 1)
    w1: failed: TimeoutError: model API timed out -> retry in 0.16s
    w3: leased (attempt 2)
    w3: failed: TimeoutError: model API timed out -> retry in 0.26s
    w3: leased (attempt 3)
    w3: completed
job 4 (poison)
    w1: leased (attempt 1)
    w1: failed: ValueError: ticket text is not valid UTF-8 (permanent error) -> dead-letter queue
job 5 (crash)
    w1: leased (attempt 1)
    w3: lease expired, taken over
    w3: completed
job 6 (stall)
    w2: leased (attempt 1)
    w3: lease expired, taken over
    w2: completion REFUSED (stale lease token)
    w3: completed
job 7 (ok, priority 5)
    w1: leased (attempt 1)
    w1: completed

final: {'dead': 1, 'done': 6}
first-attempt lease order: [7, 1, 2, 3, 4, 5, 6] (the priority-5 job jumps the line)
```

任务 6 是重要的那个。工作进程 `w2` 冻结超过了租约期，`w3` 接手并完成了任务，然后 `w2` 苏醒过来试图用它的旧令牌完成任务。数据库拒绝了。没有围栏令牌，过期工作进程的结果就会覆盖真正的结果。

写这一课的过程中发现了两个 bug：

- **毒任务被重试了三次。** 在把错误拆成可重试和永久两类之前，每个错误都被当作可重试。
- **冻结测试不稳定。** 被冻结的工作进程有时在任何人接管之前就回来了，于是没有东西被围栏。现在冻结会一直等到接管真正发生，这才是要演示的情形。

### 运行测试（Run the tests）

```bash
python3 -m unittest -v
```

有一个测试让 5 个线程并发租用 30 个任务，检查每个任务只被分发了一次。

## 实际应用（Use It）

| 关注点 | 这里 | 生产环境 |
|---------|------|------------|
| 队列 | SQLite 表 | Postgres（`SKIP LOCKED`；pgmq、Graphile Worker、Oban）、Redis（BullMQ、RQ）、SQS、Cloud Tasks |
| 租约 | `lease_until` | SQS 可见性超时、BullMQ 锁定时长 |
| 心跳 | `heartbeat()` | `ChangeMessageVisibility`、Temporal activity 心跳 |
| 死信 | `status = 'dead'` | SQS 死信队列、BullMQ 失败任务 |
| 围栏 | `lease_token` | 锁服务中的围栏令牌；版本列上的乐观并发 |

## 交付（Ship It）

`outputs/skill-agent-job-queue.md` 是一个技能，用于围绕长智能体任务设计队列：租约长度和心跳间隔、哪些错误重试、退避设置、死信处理，以及进度报告。

## 练习（Exercises）

1. **简单。** 让工作进程在 `heartbeat()` 返回 `False` 时立即停止，而不是继续完成一个结果会被拒绝的工作。衡量在冻结场景下节省的浪费时间。
2. **中等。** 添加一个 `requeue_dead(job_id)` 管理函数，以及一个 `GET /v1/jobs/dead` 端点，显示每个死任务的错误。
3. **中等。** 添加按租户公平性：一个租户入队 100 个任务，另一个入队 2 个。修改租约查询，让第二个租户的任务不必等在那 100 个后面。
4. **困难。** 把本课与第 2 课结合：每个任务都是一个带日志的智能体运行，这样崩溃后被接管的任务会从它的日志恢复，而不是从头开始。展示退款仍然只发生一次。

## 关键术语（Key Terms）

| 术语 | 人们常说 | 实际含义 |
|------|-----------------|------------------------|
| 租约（Lease） | "带超时的锁" | 一个工作进程对任务直到某个截止时间的主张，可通过心跳续期 |
| 心跳（Heartbeat） | "还活着" | 周期性的租约延长，通常携带进度 |
| 围栏令牌（Fencing token） | "租约版本" | 每次租约都会改变的值，使旧持有者的写入可被拒绝 |
| 带抖动的退避（Backoff with jitter） | "稍后重试" | 指数增长的延迟，并随机化使重试不会同时到达 |
| 死信队列（Dead-letter queue） | "DLQ" | 重试也无济于事时任务去的地方 |
| 至少一次（At-least-once） | "可能运行两次" | 每个任务都会运行，可能不止一次；结果必须被围栏，效果必须幂等 |

## 延伸阅读（Further Reading）

- [Martin Kleppmann，如何做分布式锁（围栏令牌）（How to do distributed locking (fencing tokens)）](https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html)
- [AWS 架构博客，指数退避与抖动（Exponential backoff and jitter）](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/)
- [Amazon SQS，可见性超时（Visibility timeout）](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-visibility-timeout.html)
- [PostgreSQL，`SELECT ... FOR UPDATE SKIP LOCKED`](https://www.postgresql.org/docs/current/sql-select.html#SQL-FOR-UPDATE-SHARE)
