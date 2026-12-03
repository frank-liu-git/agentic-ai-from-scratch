# 纠正性 RAG 循环

> 在基于检索结果生成之前先给它评级。好就精炼它，不好就再搜一次，这个来源没有就试下一个，全都失败就以「未找到」停下。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 5 · 第 4、5、7 课
**Time:** 约 50 分钟

## 学习目标

- 实现一个检索评估器，把检索到的块评为正确、模糊或不正确。
- 实现纠正动作：知识精炼（丢弃过时版本，保留相关句子）、查询改写，以及回退到另一个来源。
- 构建带显式预算和「未找到」退出、并记录每个动作的循环。
- 根据案例设定评分阈值，包括语料无法回答的问题。

## 问题所在

第 7 课检查答案。那能抓住被改的数字，但如果检索返回了错误的文档，一个经过检查的答案最多只能是「我无法核实」。更早一步抓住问题更便宜：在生成*之前*看看返回了什么。

朴素 RAG 从不看。它把排名第一的东西直接发给模型：

| 问题 | 朴素 RAG 的最高块 |
|----------|-----------------------|
| How many days to return unused items? | 过时的 2024 政策（14 天） |
| How long does the fast option take to arrive? | 休假政策 |
| Which port is the VPN on? | 休假政策；答案在 IT wiki，另一个来源 |
| What is the parental leave policy? | 年假政策；产假没有任何记载 |

每一种都需要不同的纠正。纠正性 RAG（CRAG；Yan 等人，2024）加了一个轻量检索评估器，以及一组由其判定触发的动作。

## 核心概念

### 先评级，再行动

| 判定 | 何时 | 动作 |
|---------|------|--------|
| **正确（Correct）** | 最佳块覆盖问题词项的 ≥ 60% | 精炼并回答 |
| **模糊（Ambiguous）** | 在 40% 到 60% 之间 | 精炼已有的，同时也再搜一次 |
| **不正确（Incorrect）** | 低于 40% | 丢弃；改写查询并再搜；然后试下一个来源 |

这里的评估器是词项覆盖率，一个廉价的替身。CRAG 为此训练了一个小模型；重排器（第 4 课）或模型裁判也行。重要的是它产生一个代码可以分支的判定。

### 知识精炼

检索到的块包含的不只是答案。精炼在它们进入提示词前清理：

1. 如果一个块标着 `superseded` 且当前版本也在，丢弃过时那个。
2. 把块切成句子（CRAG 里的「知识条」）。
3. 保留与问题相关的条。

提示词里文字更少，意味着模型的干扰更少，之后要核实的也更少。

### 预算与退出

| 预算 | 这里 |
|--------|------|
| 每个来源的改写次数 | 1 |
| 来源 | 手册，然后 IT wiki |
| 退出 | 每个来源都试过后「未找到」 |

没有退出，一个对无法回答问题的纠正循环要么永远运行，要么更糟，将就最不差的证据。产假那个案例就是陷阱。

## 动手构建

```bash
cd code
python3 main.py
```

```text
Q: How many days of paid leave do full-time employees get?
  handbook: search 'How many days of paid leave do full-time employees get?' -> ['hb-leave', 'hb-refund-2024'] graded correct
  evidence: ['[hb-leave] Full-time employees get 25 days of paid leave per year.']
  corrective: answered, right   plain RAG top chunk: right ([hb-leave] Full-time employees get 25 days o...)

Q: How many days do I have to return unused items for a full refund?
  handbook: search 'How many days do I have to return unused items for a full refund?' -> ['hb-refund-2024', 'hb-refund-2026'] graded correct
  evidence: ['[hb-refund-2026] Unused items can be returned within 30 days for a full refund.']
  corrective: answered, right   plain RAG top chunk: wrong ([hb-refund-2024] Unused items can be returne...)

Q: How long does the fast option take to arrive?
  handbook: search 'How long does the fast option take to arrive?' -> ['hb-leave', 'hb-refund-2024'] graded incorrect
    rewrite -> 'express delivery business days'
  handbook: search 'express delivery business days' -> ['hb-shipping', 'hb-leave'] graded correct
  evidence: ['[hb-shipping] Express delivery takes 1 business day and costs 9 euros.', '[hb-shipping] Standard delivery takes 3 to 5 business days.']
  corrective: answered, right   plain RAG top chunk: wrong ([hb-leave] Full-time employees get 25 days o...)

Q: Which port is the VPN on?
  handbook: search 'Which port is the VPN on?' -> ['hb-leave', 'hb-refund-2024'] graded incorrect
    rewrite -> 'VPN port'
  handbook: search 'VPN port' -> ['hb-leave', 'hb-refund-2024'] graded incorrect
    nothing usable in handbook; next source
  it-wiki: search 'Which port is the VPN on?' -> ['it-vpn', 'it-printer'] graded correct
  evidence: ['[it-vpn] The office VPN uses WireGuard on port 51820.']
  corrective: answered, right   plain RAG top chunk: wrong ([hb-leave] Full-time employees get 25 days o...)

Q: What is the parental leave policy?
  handbook: search 'What is the parental leave policy?' -> ['hb-leave', 'hb-refund-2024'] graded incorrect
    rewrite -> 'parental leave policy'
  handbook: search 'parental leave policy' -> ['hb-leave', 'hb-refund-2024'] graded incorrect
    nothing usable in handbook; next source
  it-wiki: search 'What is the parental leave policy?' -> ['it-vpn', 'it-printer'] graded incorrect
    rewrite -> 'parental leave policy'
  it-wiki: search 'parental leave policy' -> ['it-vpn', 'it-printer'] graded incorrect
    nothing usable in it-wiki; next source
  evidence: -
  corrective: not found, right   plain RAG top chunk: wrong ([hb-leave] Full-time employees get 25 days o...)
```

朴素 RAG 的最高块五次只对一次。纠正性 RAG 五次全对，每个案例展示一种动作：

- **退款：** 判定正确；精炼丢弃了过时的 2024 政策，因为 2026 版也被检索到了。
- **快速选项：** 判定不正确；一次改写（手写替身 `REWRITES`；实时模式让模型写）修好了它，精炼只保留两条运输句子。
- **VPN：** 在手册里即使改写也不正确；答案在 IT wiki。注意那次浪费的改写：问题本身没问题，只是来源错了。按主题路由能省下那次调用（练习 2）。
- **产假：** 「leave」匹配到年假政策，所以覆盖了三个词中的一个（0.33）。在本课第一版里，下限阈值是 0.3，把它判成*模糊*，循环用年假政策回答了产假问题。把下限提到 0.4 让它在各处都是*不正确*，循环现在以「未找到」结束。要根据这样的题而不是简单的题来设定阈值。

### 第 1 步：`relevance()` 与 `grade()`

`relevance()` 是问题的（词干化、去停用词后）词项出现在一篇文本里的比例。`grade()` 取最佳块的相关度并应用两个阈值。测试钉住两个阈值。

### 第 2 步：`refine()`

只有当有当前版本时才丢弃过时块（如果过时的是你唯一有的，就在答案里说明，而不是藏起来），切成句子，保留相关度至少 0.5 的。

### 第 3 步：`corrective_rag()`

按顺序对每个来源：搜索、评级、可用则精炼、正确则停止、在预算内改写重试，然后继续下一个。每一步都进 `log`，当用户问「它为什么那样说？」时，你要读的就是它。

### 第 4 步：用真实模型改写

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_MODEL=llama3.2
python3 main.py --live
```

只有改写会变。模型对「fast option」的改写包含手册用的词吗？对产假问题，模型改写会漂向语料*确实*有的东西（「leave policy」）吗，评分器仍然拒绝它吗？

### 运行测试

```bash
python3 -m unittest -v test_main
```

九个测试：词项提取、相关度、两个阈值、三种情况的精炼、每个案例都对而朴素 RAG 只对一次、回退被记录，以及改写预算。

## 实际应用

| 工具 | 纠正性检索 |
|------|----------------------|
| CRAG（Yan 等人） | 训练过的检索评估器；网页搜索作为回退来源；先分解再重组的精炼 |
| LangGraph | 纠正性 RAG 和 adaptive RAG 教程：给文档评级、改写、网页搜索节点 |
| LlamaIndex | `CorrectiveRAGPack`；跨来源的检索器路由 |
| 搜索 API | Tavily、Brave、Bing 作为回退来源（对网页文本要有你自己的信任规则） |

回退到网页会引入不可信文本（第 4 阶段 · 第 11 课）。在答案里标注它的来源，绝不要让它悄悄覆盖你自己的文档。

## 交付成果

`outputs/skill-corrective-rag.md` 是一份在生成前添加纠正循环的技能：一个阈值根据难题设定的检索评估器、精炼、改写预算、有序的来源列表、「未找到」退出，以及动作日志。

## 练习

1. **简单。** 设 `max_rewrites=0`。哪些案例结果变了？VPN 问题的日志长什么样？
2. **中等。** 在循环前加一个路由器，从问题选择来源（IT 词先去 IT wiki）。五个案例总共省了多少次搜索和改写？
3. **中等。** 把 `relevance()` 换成第 4 课的 `pair_score()` 除以 10。重新调两个阈值，让五个案例仍然全对。
4. **困难。** 加第三个来源，一个「web」替身，包含一篇关于产假法的公开文章。现在循环对产假问题应该做什么？写一个答案模板，清楚说明它来自公司手册之外。

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 纠正性 RAG（CRAG） | 「会自我检查的 RAG」 | 在生成前给检索到的文档评级并采取纠正动作 |
| 检索评估器（Retrieval evaluator） | 「文档评分器」 | 一个评分器，其判定（正确、模糊、不正确）决定下一步动作 |
| 知识精炼（Knowledge refinement） | 「上下文过滤」 | 在检索文本进入提示词前丢弃过时和不相关的部分 |
| 回退来源（Fallback source） | 「网页搜索」 | 第一个来源没有好东西时尝试的另一个索引或搜索 |
| 未找到退出（Not-found exit） | 「我不知道」 | 所有来源和改写都失败时循环的显式结束 |

## 延伸阅读

- [Yan 等人，Corrective Retrieval Augmented Generation（2024）](https://arxiv.org/abs/2401.15884)
- [Jeong 等人，Adaptive-RAG: Learning to Adapt Retrieval-Augmented LLMs through Question Complexity（2024）](https://arxiv.org/abs/2403.14403)
- [LangGraph，纠正性 RAG 教程](https://langchain-ai.github.io/langgraph/tutorials/rag/langgraph_crag/)
- [Asai 等人，Self-RAG（2023）](https://arxiv.org/abs/2310.11511)
