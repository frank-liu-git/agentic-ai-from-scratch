# 并行扇出、扇入（Parallel Fan-Out, Fan-In）

> 把 24 个独立子任务一次发给工作器，耗时应等于最慢的那个，而不是所有任务之和。实践中，最慢的那个非常慢，提供商限制了并发请求数，而且结果装不进一个上下文。扇出需要上限和应对长尾的方案；扇入需要应对规模的方案。

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 8 · 第 2 课；阶段 2 · 第 4 课；阶段 3 · 第 6 课
**Time:** 约 45 分钟

## 学习目标

- 把并发限制在提供商的限额内，并展示超限如何浪费调用而不节省时间。
- 用每任务超时、对冲请求（hedged requests）和法定人数（quorums）处理长尾延迟，并说明每种方案的取舍。
- 按子任务隔离失败和超时，使一个坏项目不会拖垮整批。
- 当结果装不进综合器的窗口时，用树形归约把许多结果合并为一个答案。

## 问题

第 2 课的编排器扇出到三个工作器。真实批次更大：总结 24 份文档、检查 50 家供应商、审查 200 个 pull request。显而易见的代码（全部启动，全部等待）会在四方面崩溃：

- **速率限制。** 你的 API 密钥允许固定数量的并发请求。一次启动 24 个会让其中大多数变成 `429 Too Many Requests`，而天真的重试会进一步猛击 API。
- **长尾延迟。** 大多数模型调用只需几秒；有些要三十秒。等待所有意味着每次都等最慢的那个。
- **部分失败。** 一份文档损坏，或一次调用超时。「等待全部」把这变成整批失败。
- **扇入溢出。** 24 份各 600 token 的摘要共 14,400 token，超过了这里综合器的窗口。

## 概念

![文档扇出到工作器，最多 k 个在途，包括对冲和失败的任务；结果要么装得下并拼接，要么分组归约，然后进入综合器](assets/fan-out-fan-in.svg)

| 技术 | 买到 | 付出 |
|-----------|------|-------|
| 有界并发（k = 提供商限额） | 没有 429 风暴；负载可预测 | 失去任何提高并发本可获得的东西 |
| 每任务超时 | 整批有一个截止期限 | 慢项目的结果缺失 |
| 对冲请求（在第 p 百分位后复制） | 去掉大部分长尾，保留所有结果 | 多几次调用 |
| 法定人数（完成 X% 就停） | 最快的答案 | 最后的项目永远用不上 |
| 逐项错误隔离 | 一个失败就只是一个失败 | 你必须报告缺失了什么 |
| 树形归约 | 任意数量的结果都能装进窗口 | 额外调用和另一层摘要 |

**对冲请求**来自大规模 Web 系统（Dean 和 Barroso，《The Tail at Scale》）：如果一个请求在大多数请求都已返回时还没回来，就把同样的请求再发一次，取先返回的答案。因为慢通常与当下有关（繁忙的服务器、长长的队列），而不是与请求本身有关，复制品通常很快返回。

## 动手构建

```bash
cd code
python3 main.py
```

工作器延迟是模拟的（有种子，带类似真实模型 API 的重尾），用小型离散事件仿真调度，因此时间精确且可复现。`fan_out()` 是真正的线程实现；测试用短睡眠运行它。

### 第 1 步：工作负载

```text
24 documents; worker latency 3-6 s typically, slowest three: [32.5, 26.4, 22.6] s (simulated)
```

### 第 2 步：六种调度方式

```python
def schedule(lat, slots, timeout=None, hedge_after=None, backoff_429=2.0, limit=RATE_LIMIT):
    ...
        in_flight = [e for e in in_flight if e > t]
        calls += 1
        if len(in_flight) >= limit:        # provider says 429
            errors += 1
            pending[w] = task
            heapq.heappush(events, (t + backoff_429, w))
            continue
```

```text
  strategy                                      done    time  calls  429s
  sequential (1 worker)                         24/24  175.9s     24     0
  all at once (24 workers, provider limit 8)    24/24   46.5s     98    74
  bounded: 8 workers                            24/24   44.4s     24     0
  bounded + 12 s timeout per task               21/24   23.9s     24     0
  bounded + hedge after 8 s                     24/24   24.4s     27     0
  bounded: stop at a quorum of 80%              20/24   16.7s    24*     0
  * the quorum run started all 24 calls; the last ones are cancelled or ignored
```

从中要吸取的教训：

- **超限一无所得。** 24 个工作器比 8 个完成得还略晚，而且调用了 98 次而非 24 次，因为其中 74 次被 429 拒绝。让并发与限额匹配。
- **长尾主导。** 用 8 个工作器时整批耗时 44 秒，尽管大多数文档不到 6 秒。三个慢调用决定了完成时间。
- **三种削减长尾的方法。** 12 秒超时在 24 秒内完成，但丢了 3 份文档。对冲在大致相同时间内完成且保留全部 24 份文档，代价是 3 次额外调用。法定人数用 24 份中的 20 份在 17 秒内给出答案。

哪种正确取决于任务：24 条搜索结果少 3 条可以接受，24 条合同条款少 3 条则不行。

### 第 3 步：真正的扇出

```python
def fan_out(fn, items, max_workers, timeout=None):
    pool = cf.ThreadPoolExecutor(max_workers=max_workers)
    futures = {pool.submit(fn, item): i for i, item in enumerate(items)}
    try:
        for fut in cf.as_completed(futures, timeout=timeout):
            ...
            except Exception as e:  # one failure doesn't sink the batch
                errors[i] = f"{type(e).__name__}: {e}"
    except cf.TimeoutError:
        ... errors[i] = "timed out"
```

线程池大小就是并发上限。结果和错误都按项目为键返回，因此可以准确告诉综合器缺了什么（第 2 课的「失败也是发现」）。

### 第 4 步：装得下的扇入

```python
def reduce_plan(n_results, per_result=SUMMARY_TOKENS, window=WINDOW, group_tokens=500):
    if n_results * per_result <= window:
        return {"levels": 1, "calls": 1, "final_input": n_results * per_result}
    while items * per > window:
        group = max(2, window // per)
        items, per = -(-items // group), group_tokens
```

```text
Fan-in: 24 summaries x 600 tokens into an 8000-token synthesiser
    8 results: concatenate        1 reduce call(s), final input  4800 tokens
   13 results: concatenate        1 reduce call(s), final input  7800 tokens
   24 results: tree, 2 levels     3 reduce call(s), final input  1000 tokens
  100 results: tree, 2 levels     9 reduce call(s), final input  4000 tokens
```

最多 13 份摘要能装下并直接拼接。超过之后，先把每 13 份分组摘要，再合并各组摘要。每一层都是又一次丢失细节的机会，所以保持层数少，并告诉中间归约器最终答案需要什么。

### 运行测试

```bash
python3 -m unittest -v
```

## 使用它

| 工具 | 扇出／扇入支持 |
|------|-------------------------|
| `asyncio.Semaphore`、`ThreadPoolExecutor(max_workers)` | 纯 Python 中的有界并发 |
| LangGraph `Send` | 动态扇出到每个项目一个节点，由 reducer 把结果合并进状态 |
| 提供商批量 API | 超大、能容忍延迟的批次，成本更低，数小时内出结果 |
| map-reduce 链 | 把许多文档树形归约为一份摘要 |

## 交付它

`outputs/skill-fan-out-fan-in.md` 是一项设计并行智能体批次的技能：根据速率限制设定并发、按缺失项目的代价选择长尾策略（超时、对冲或法定人数）、逐项错误报告、对 429 做带退避的重试，以及能装进窗口的扇入计划。

## 练习

1. **简单。** 改成 5 秒后对冲而非 8 秒。多了多少次调用，快了多少？拐点在哪里？
2. **中等。** 对队列排序，让最可能慢的文档（比如最长的）先开始。有界运行的完成时间会怎样？
3. **中等。** 让 429 退避变成带抖动的指数退避（1、2、4 秒，上下浮动 20%）。重新运行「全部启动」。它有可能胜过有界并发吗？
4. **困难。** 用 `asyncio` 和 `asyncio.Semaphore` 实现 `fan_out`，包括对冲：延迟后启动复制品并取消输家。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 扇出／扇入 | 「分散／收集（scatter / gather）」、「map / reduce」 | 把工作拆成并行子任务，再合并结果 |
| 有界并发 | 「最大工作器数（max workers）」 | 在途请求的上限，与提供商限额匹配 |
| 长尾延迟 | 「p99」 | 延迟分布中慢的一端，它决定批次的完成时间 |
| 对冲请求 | 「备份请求（backup request）」 | 重发慢请求并取先返回的答案 |
| 法定人数 | 「足够好（good enough）」 | 当设定比例的结果到齐就完成 |
| 树形归约 | 「层级摘要（hierarchical summarisation）」 | 分组逐层合并结果，使每一步都能装进窗口 |

## 延伸阅读

- [Dean 和 Barroso，《The Tail at Scale》（2013）](https://research.google/pubs/the-tail-at-scale/)
- [Python 文档，concurrent.futures](https://docs.python.org/3/library/concurrent.futures.html)
- [LangGraph，使用 Send 进行 map-reduce](https://langchain-ai.github.io/langgraph/how-tos/map-reduce/)
- [Anthropic，消息批量 API](https://docs.claude.com/en/docs/build-with-claude/batch-processing)
- [AWS 架构博客，指数退避与抖动](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/)
