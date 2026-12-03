# 持久化执行（Durable Execution）

> 进程可能在任意两行代码之间死掉。把智能体写成让死亡变得平淡无奇的样子：下一个进程拿起日志（journal）继续，而现实世界中没有任何事发生两次。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 13.01 · 从笔记本到服务（From notebook to service）；阶段 3 · 120 行代码实现智能体循环（The agent loop in 120 lines）
**Time:** 约 55 分钟

## 学习目标（Learning Objectives）

- 把每一次模型调用和工具调用记录为日志中的一个步骤，并重放已完成的步骤而不是重新运行它们。
- 解释"副作用已经发生"与"日志已记录"之间的间隙，并用从步骤推导出的幂等键封堵它。
- 检测非确定性：重放时，代码必须按相同顺序请求相同的步骤。
- 在选定位置真实地崩溃工作进程，展示每种设计对退款、邮件和模型调用的影响。

## 问题（The Problem）

一个智能体给订单退款，然后给客户发邮件。进行到一半时，容器被驱逐，或者第 1 课的部署超出了它的宽限期，或者机器内存耗尽。编排器从头重启任务。智能体查找订单，看到它仍需要退款（它没检查，或者这次模型做了不同决定），于是又退了一次。

长时间运行的智能体让这件事成为常态，而非罕见。它们耗时数分钟，多次调用缓慢的外部 API，并且运行在你随时会重启东西的基础设施上。重试整个运行只有在每一步都可安全重复时才安全，而"退款 40 欧元"不是。

## 概念（The Concept）

### 日志（The journal）

| 步骤 | 记录 | 重放时 |
|------|----------|-----------|
| 模型调用 | 决策（工具 + 参数，或答案） | 从日志返回：不发起新的模型调用，且与上次的决策相同 |
| 工具调用 | 结果 | 从日志返回：不调用工具 |

记录模型的决策和记录工具结果同样重要。重启时一次新的模型调用可能做出不同选择，日志就再也无法与代码的路径匹配。重放意味着返回已记录的答案，直到日志用完，然后继续实时执行。

### 间隙（The gap）

```text
fn(...)            <- the payment API has charged
   ... crash here ...
journal.write(...) <- never happens
```

重启后日志里没有该步骤，于是它又运行一次。两道防护覆盖了这一点：

| 防护 | 覆盖 |
|------------|--------|
| 日志（Journal） | 每一个已完成、已记录的步骤 |
| 幂等键 = `run_id:step_number`，传给外部 API | 那个间隙：API 再次看到相同的 key，返回第一次的结果 |

如果外部 API 不接受 key（这里是邮件 API），你在该步骤上得到的是**至少一次（at-least-once）**投递。演示恰好展示了这一点，也说明了为什么对任何重要的事都应优先选择接受幂等键的 API。

### 确定性（Determinism）

重放时，位置 *n* 上的步骤必须与它被记录时具有相同的名称和相同的输入。如果有人在崩溃和重启之间改了代码，日志与代码就会不一致，继续运行会混合两个程序。日志会抛出 `NonDeterminism` 而不是继续。Temporal 和其他工作流引擎强制同样的规则。

## 动手构建（Build It）

```bash
cd code
python3 main.py
```

### 第 1 步：`Journal.step`

```python
def step(self, name, fn, inputs):
    self.seq += 1
    row = db.execute("SELECT name, input_hash, output FROM journal WHERE run_id=? AND seq=?", ...)
    if row:
        if (row.name, row.input_hash) != (name, hash(inputs)):
            raise NonDeterminism(...)
        return json.loads(row.output)              # replay
    key = f"{self.run_id}:{self.seq}"              # same key on every retry of this step
    out = fn(key)
    db.execute("INSERT INTO journal ...", ...)     # then commit
    return out
```

### 第 2 步：包裹循环的两种调用（Step 2: wrap the loop's two kinds of call）

```python
decision = journal.step("model", lambda key: model(messages), {"n": len(messages)})
...
out = journal.step(decision["tool"], lambda key: tool(**args, key=key), args)
```

智能体循环还是同一个循环。只有调用被包裹起来了。

### 第 3 步：真实地崩溃（Step 3: crash for real）

当 `CRASH_AT` 匹配时，`crash_point(label)` 调用 `os._exit(137)`：没有异常，没有 `finally`，就像 `SIGKILL`。每一次尝试都是独立的 Python 进程，共享一个 SQLite 文件，其中既保存日志，也保存支付和邮件系统的替身。

### 输出（Output）

```text
NAIVE: crash right after the refund, then rerun from the start
  attempt 1 (crash at after:refund):
    !! process killed at after:refund
  attempt 2 (the platform restarts the job):
    finished: Refunded 40 EUR for order 991 and emailed the customer.
  in the world: {'refunds': 2, 'emails': 1, 'model_calls': 6}

DURABLE: crash after the refund was journaled
  attempt 1 (crash at journaled:refund):
    !! process killed at journaled:refund
  attempt 2 (the platform restarts the job):
    finished: Refunded 40 EUR for order 991 and emailed the customer. (replayed 4 steps, executed 3)
  in the world: {'refunds': 1, 'emails': 1, 'model_calls': 4}

DURABLE: crash in the gap (refund done, journal not written yet)
  attempt 1 (crash at after:refund):
    !! process killed at after:refund
  attempt 2 (the platform restarts the job):
    finished: Refunded 40 EUR for order 991 and emailed the customer. (replayed 3 steps, executed 4)
  in the world: {'refunds': 1, 'emails': 1, 'model_calls': 4}

DURABLE: crash in the gap after the email (email API has no idempotency keys)
  attempt 1 (crash at after:email):
    !! process killed at after:email
  attempt 2 (the platform restarts the job):
    finished: Refunded 40 EUR for order 991 and emailed the customer. (replayed 5 steps, executed 2)
  in the world: {'refunds': 1, 'emails': 2, 'model_calls': 4}
```

解读：

- **朴素版（Naive）。** 两次退款，而且一个只需 4 次调用的任务用了 6 次模型调用。
- **持久化，日志写入后崩溃。** 一次退款、一封邮件，两个进程合计 4 次模型调用。重启没有为已经完成的步骤再次调用模型。
- **持久化，间隙中崩溃。** 退款步骤又运行了一次，但带着相同的 key（`run-991:4`），所以支付 API 返回了第一次的退款。仍然只有一次退款。
- **持久化，邮件后的间隙。** 两封邮件。邮件 API 忽略 key，所以日志在这个间隙里帮不上忙。这就是至少一次投递，被清晰地展示了出来。

朴素场景的第一版根本没有显示崩溃：崩溃点只在日志内部被调用。现在演示在两条路径中都调用了它。

### 运行测试（Run the tests）

```bash
python3 -m unittest -v
```

最后一个测试把全部四个场景作为真实子进程运行。

## 实际应用（Use It）

| 关注点 | 这里 | 生产环境 |
|---------|------|------------|
| 日志 | SQLite 表，`(run_id, seq)` | Temporal 事件历史、DBOS、Restate、AWS Step Functions、Inngest |
| 确定性检查 | 每个位置的名称 + 输入哈希 | Temporal 重放时的非确定性错误 |
| 副作用 | 幂等键 `run:seq` | Stripe 风格的 `Idempotency-Key`、outbox 模式 |
| 智能体框架 | 包裹模型和工具调用 | LangGraph checkpointer、OpenAI Agents SDK 配合 Temporal、Pydantic AI 持久化执行 |

在依赖某个框架之前，先检查它如何记录模型调用。如果它只记录工具结果，重启就会重新调用模型，并可能走另一条路径。

## 交付（Ship It）

`outputs/skill-durable-agent-review.md` 是一个审查智能体崩溃安全性的技能。对每个有副作用的工具，它都会问：如果进程在调用前、调用中和调用后死亡会发生什么，并列出哪些步骤是至少一次的。

## 练习（Exercises）

1. **简单。** 添加一条 `journal show run-991` 命令，打印每个步骤的名称、简短输出，以及在最近一次尝试中它是被重放还是被执行的。
2. **中等。** 用**outbox 模式**让邮件步骤变成恰好一次：该步骤在与日志条目同一个事务中把"邮件待发送"写入数据库，一个独立的发送器投递 outbox 行并标记为已发送。
3. **中等。** 在第 1 次和第 2 次尝试之间修改脚本化模型，让它请求一个不同的退款金额。确认 `NonDeterminism` 阻止了运行，并写下你会如何把一个在飞运行迁移到新代码。
4. **困难。** 添加一个定时器步骤 `journal.sleep("wait-for-approval", hours=24)`，它记录唤醒时间而不是真的睡眠，再添加一个调度器恢复时间已到的运行。这就是持久化智能体等待人类的方式。

## 关键术语（Key Terms）

| 术语 | 人们常说 | 实际含义 |
|------|-----------------|------------------------|
| 持久化执行（Durable execution） | "可恢复运行" | 让代码运行时，重启能从已记录的进度继续，而不是从头开始 |
| 日志（Journal） | "事件历史" | 一个运行中每个步骤结果的有序记录 |
| 重放（Replay） | "恢复" | 重新运行代码，但返回已记录的结果而不是重新执行 |
| 幂等键（Idempotency key） | "去重键" | 外部 API 用来识别同一请求重复的标识符 |
| 至少一次（At-least-once） | "可能重复" | 崩溃后可能运行多次的步骤 |
| 非确定性（Non-determinism） | "代码变了" | 重放的代码请求了与日志记录不同的步骤 |

## 延伸阅读（Further Reading）

- [Temporal，工作流执行与确定性（Workflow execution and determinism）](https://docs.temporal.io/workflows)
- [DBOS，持久化执行（Durable execution）](https://docs.dbos.dev/)
- [LangGraph，持久化与 checkpointer（Persistence and checkpointers）](https://langchain-ai.github.io/langgraph/concepts/persistence/)
- [Stripe，用幂等性设计健壮且可预测的 API（Designing robust and predictable APIs with idempotency）](https://stripe.com/blog/idempotency)
- [microservices.io，事务性 outbox 模式（Transactional outbox pattern）](https://microservices.io/patterns/data/transactional-outbox.html)
