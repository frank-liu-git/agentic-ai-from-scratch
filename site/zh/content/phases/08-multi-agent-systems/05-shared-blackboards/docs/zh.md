# 共享黑板（Shared Blackboards）

> 不是让经理告诉智能体该做什么，而是每个智能体监视一块共享的板子，看到自己能利用的东西就行动。工作顺序从数据中自然浮现。这让添加新专家很容易，却让将要发生的事更难预测，因此黑板需要结构、溯源和一个控制循环。

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 8 · 第 2 课；阶段 4 · 第 6 课
**Time:** 约 45 分钟

## 学习目标

- 构建一块带有类型化条目、作者和溯源链接（`based_on`）的黑板。
- 把智能体写成「触发器 + 动作」对，并编写一个控制循环，选择每个周期由哪个智能体行动并干净地停止。
- 添加一个新智能体而不改动其他智能体，观察结论如何改善。
- 使用带版本（乐观）的写入，防止两个智能体编辑同一条目时发生更新丢失。

## 问题

编排器（第 2 课）必须事先知道计划：谁做什么，按什么顺序。这对「研究这三家供应商」没问题。但对调查就不合适了，因为没人提前知道会发现什么。日志显示连接池耗尽，这提示了一个假设，假设需要测试，测试结果可能要求检查部署，而这在任何人的计划里都没有。

你可以把它写成不断增长的交接链，或者一个每得到结果就重新规划的监督器。或者你也可以像事件响应室那样做：把所有东西放到一块共享板上，让每位专家在自己领域看到情况时介入。最后一种方案是 1970 年代 AI 研究中的一个模式（Hearsay-II 语音系统），它出人意料地很适合智能体。

## 概念

![七个智能体读写一块共享黑板，黑板上有类型化条目（告警、症状、假设、证据、结论），每个条目都引用它所依据的条目](assets/blackboard.svg)

| 部件 | 是什么 |
|-------|-----------|
| 条目（Entry） | 一条类型化记录：`kind`、`content`、`author`、`based_on`（溯源）、`version` |
| 知识源（Knowledge source） | 一个带有**触发器**（我能否基于当前板子行动？）和**动作**（发布或更新条目）的智能体 |
| 控制循环 | 选择下一个触发的智能体运行（此处为固定优先级顺序），并决定何时停止 |
| 溯源（Provenance） | 每个条目列出它所派生自的条目，因此任何结论都可以追溯 |

**与编排器相比：** 没有人持有计划，智能体不互相调用，新智能体通过监视板子接入。代价是：你必须仔细设计条目类型（它们是智能体之间的接口），工作顺序更难预测，而且终止不是自动的。一个没有停止条件的循环会愉快地一直发布下去。

**并发写入。** 如果两个智能体读取一个条目，都修改它，并都写回，第二次写入会悄悄抹掉第一次：这就是更新丢失。带版本的写入可以解决：每次写入声明它读取的版本，如果条目已经变化则写入失败。失败者重新读取并重试。

## 动手构建

```bash
cd code
python3 main.py
```

这些智能体是脚本化函数，因此运行是确定性的。在真实系统中，每个智能体都是一次模型调用或一个使用工具的智能体。板子、触发器、循环、溯源和版本控制在两种方式下工作方式相同。

### 第 1 步：板子

```python
def post(self, kind, content, author, based_on=None):
    ...
def update(self, entry_id, content, expected_version):
    with self.lock:
        e = self.entries[entry_id]
        if e.version != expected_version:
            raise Conflict(f"{entry_id} is at v{e.version}, you read v{expected_version}")
        e.content, e.version = dict(content), e.version + 1
```

### 第 2 步：智能体即触发器 + 动作

```python
def tester(bb):
    untested = [h for h in bb.all("hypothesis") if h.content["status"] == "untested"]
    if untested:
        h = untested[0]
        def act():
            verdict, why = CHECKS[h.content["claim"]]
            ev = bb.post("evidence", {"verdict": verdict, "detail": why}, "tester", [h.id])
            ...
        return act
```

返回 `None` 意味着「这里没有我的事」。决策者只在每个假设都经过测试时触发，并选择没有其他受支持假设能解释的那个受支持假设：也就是原因背后的原因。

### 第 3 步：运行循环

```text
Incident: checkout is slow. Sources: log_reader, metrics_agent, hypothesizer, tester, decider
  cycle  1: log_reader      posted S2, S3
  cycle  2: metrics_agent   posted S4, S5, S6
  cycle  3: hypothesizer    posted H7, H8
  cycle  4: tester          posted E9
  cycle  5: tester          posted E10
  cycle  6: decider         posted C11
  conclusion: database connection pool exhausted
```

没有人写「先读日志，再读指标，然后提出假设」。假设提出者在有症状时运行；测试者在有未测试假设时运行。

### 第 4 步：添加一个专家

```text
Add one source (deploy_watcher). Nothing else changes.
  cycle  1: log_reader      posted S2, S3
  cycle  2: metrics_agent   posted S4, S5, S6
  cycle  3: deploy_watcher  posted S7
  cycle  4: hypothesizer    posted H8, H9, H10
  cycle  5: tester          posted E11
  cycle  6: tester          posted E12
  cycle  7: tester          posted E13
  cycle  8: decider         posted C14
  conclusion: bad deploy v3.18 leaks connections
```

第一次运行的答案「连接池耗尽」是对的，但很浅：那只是个症状。当板子上有了部署记录，假设提出者可以提出更深的原因，测试者确认了它，决策者选择它，因为它解释了连接池耗尽。其他智能体的代码都没有改变。这是黑板的主要卖点。

### 第 5 步：我们为什么相信它？

```text
  why (provenance):
    C14 conclusion by decider: root_cause=bad deploy v3.18 leaks connections
      H10 hypothesis by hypothesizer: claim=bad deploy v3.18 leaks connections [supported]
        S2 symptom by log_reader: source=logs, fact=ERROR pool exhausted (50/50 connections)
          A1 alert by pager: service=checkout-api, fact=p99 latency > 3s
        S7 symptom by deploy_watcher: source=deploys, fact=10:02 checkout-api v3.18 deployed
          A1 (above)
      E13 evidence by tester: verdict=supports, detail=connections never released in v3.18 code path
        H10 (above)
```

当许多智能体往一个地方写入时，「这是从哪来的？」是你能回答的最重要的问题。一个没有链条回溯到观察到的事实的结论，只是多了几个步骤的幻觉（第 11 课）。

### 第 6 步：更新丢失

```text
Two testers add a note to the same hypothesis at the same time
  blind writes    : notes kept ['b'], conflicts retried: 0
  versioned writes: notes kept ['a', 'b'], conflicts retried: 1
```

两个测试者都读取了版本 1。使用盲写时，测试者 b 的写入替换了测试者 a 的备注。使用带版本的写入时，b 的写入因冲突失败，b 重新读取版本 2 并把备注加进去。

### 运行测试

```bash
python3 -m unittest -v
```

## 使用它

| 出现场景 | 形式 |
|---------------------|------|
| 智能体框架的共享状态 | 每个节点读写一个状态对象（LangGraph 状态，由 reducer 决定并发更新如何合并） |
| 共享草稿板／记忆文件 | 智能体读取并追加到同一文档或存储（阶段 4） |
| 事件响应工具 | 响应人员和机器人向时间线发布内容 |
| 数据库 | 使用版本列或 ETag（`If-Match`）的乐观并发 |

## 交付它

`outputs/skill-blackboard-design.md` 是一项用于构建黑板系统的技能：条目类型作为智能体之间的契约、每个条目都有溯源、不会永远触发的触发器、带停止条件的控制循环、带版本的写入，以及审查谁可以写什么。

## 练习

1. **简单。** 重新排列知识源，让测试者排在假设提出者之前。结果会变化吗？为什么？
2. **中等。** 让控制循环按优先级分数而非列表顺序选择：一个知识源的分数是它能反应的新条目数量。展示一个改变工作顺序的例子。
3. **中等。** 增加一个 `skeptic` 知识源，对任何证据只来自单一来源的结论发布一个 `challenge` 条目，并让决策者等待挑战被回应。
4. **困难。** 并发运行知识源（线程），每个在自己的触发器上循环。没有带版本的写入会出什么问题？在哪里需要幂等性，以免两个测试者重复测试同一个假设？

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 黑板 | 「共享工作区（shared workspace）」 | 一个类型化条目的存储，所有智能体读写它；它们是彼此之间唯一的通道 |
| 知识源 | 「专家智能体（specialist agent）」 | 由触发器（何时能贡献）和动作定义的智能体 |
| 控制循环 | 「调度器（scheduler）」 | 选择下一个触发的智能体运行以及何时停止 |
| 溯源 | 「血统（lineage）」 | 从每个条目指向其派生自的条目的链接 |
| 乐观并发 | 「带版本的写入（versioned writes）」 | 如果条目在读取后发生变化则写入失败；写入者重新读取并重试 |
| 更新丢失 | 「被覆盖的写入（clobbered write）」 | 一个并发写入悄悄覆盖另一个 |

## 延伸阅读

- [Erman 等，Hearsay-II 语音理解系统（1980）](https://dl.acm.org/doi/10.1145/356810.356816)
- [黑板系统（概览）](https://en.wikipedia.org/wiki/Blackboard_system)
- [LangGraph，状态与 reducer](https://langchain-ai.github.io/langgraph/concepts/low_level/#reducers)
- [Martin Kleppmann，《设计数据密集型应用》：更新丢失](https://dataintensive.net/)
