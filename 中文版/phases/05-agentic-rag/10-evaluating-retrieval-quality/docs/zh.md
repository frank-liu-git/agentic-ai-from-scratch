# 评估检索质量

> 本阶段每一课都声称一种检索器胜过另一种。证明它：带标注的查询、标准指标、按查询种类细分的结果，以及检查你的测试集是否大到足以区分差异。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 5 · 第 1–4 课
**Time:** 约 45 分钟

## 学习目标

- 构建一个带分级相关性判断（qrels）的带标注查询集，并按查询种类切分。
- 实现 hit@1、recall@k、precision@k、MRR 和 nDCG@k，并说出各自奖励什么。
- 整体和按查询种类比较检索器，并在看平均值之前先看逐类细分。
- 用配对 bootstrap 判断一个差异是真实的，还是落在小测试集的噪音之内。

## 问题所在

第 1 到 9 课每一次都改变了检索的工作方式，并在少数精挑细选的问题上展示它有帮助。那是学习一项技术的方式。不是决定上线一项技术的方式。精挑细选的问题偏向被演示的技术，而五个问题分不清真正的改进和运气。

跳过测量的团队最终凭感觉改块大小、嵌入器和重排器，也说不出上个月那次改动到底有没有帮助。检索评估相比端到端评估很便宜：给一个排名打分不需要模型调用，所以你可以在每次改动时都跑它。

## 核心概念

### Qrels：每个查询的「相关」意味着什么

| 查询 | 种类 | 相关性 |
|-------|------|-----------|
| how many days of annual leave | keyword | leave: 2, sick: 1, parental: 1 |
| time off when my baby is born | paraphrase | parental: 2, leave: 1 |
| WireGuard port | keyword | vpn: 2 |

2 表示「回答该查询」，1 表示「相关、有用的上下文」。分级标签让指标奖励把答案放在仅仅相关的文本之上。也要标种类，因为平均值会掩盖检索器在哪里失败。

### 指标

| 指标 | 回答的问题 | 奖励 |
|--------|---------------------|---------|
| **hit@1** | 第一名是答案吗？ | 朴素阅读器用的东西（第 1 课） |
| **recall@k** | 相关文档中有多少比例在前 k 里？ | 拿到阅读器可能需要的一切 |
| **precision@k** | 前 k 中有多少比例是相关的？ | 干净的上下文；查询相关文档少于 k 时会被封顶 |
| **MRR** | 第一个答案的 1 / rank | 答案靠近顶部 |
| **nDCG@k** | 分级收益，按位置折扣，按最佳可能归一化 | 答案在前，相关文档其次，一切按顺序 |

nDCG 是分级相关性常用的单一数字。把它和 recall@k 并排读：nDCG 告诉你顺序，recall 告诉你阅读器到底有没有拿到它需要的东西。

### 差异是真实的吗？

只有 16 个查询时，一个查询翻转就会大幅改变均值。**配对 bootstrap** 对查询有放回地重采样 2,000 次，每次重新计算两个检索器之间的均值差，取中间 95% 作为区间。如果区间包含 0，这个测试集区分不了它们。「配对」意味着两个系统总是在同一批重采样查询上打分，这消除了某些查询本来就较难带来的变化。

## 动手构建

```bash
cd code
python3 main.py
```

```text
retriever  queries           hit@1     recall@3  precision@3          mrr       ndcg@3
bm25       all               0.688        0.750        0.375        0.719        0.725
bm25       keyword           1.000        0.938        0.542        1.000        0.974
bm25       paraphrase        0.375        0.562        0.208        0.438        0.476
vectors    all               0.625        0.698        0.333        0.730        0.685
vectors    keyword           1.000        0.896        0.500        1.000        0.963
vectors    paraphrase        0.250        0.500        0.167        0.460        0.408
hybrid     all               0.688        0.812        0.396        0.777        0.766
hybrid     keyword           1.000        0.938        0.542        1.000        0.978
hybrid     paraphrase        0.375        0.688        0.250        0.553        0.554

paired bootstrap on nDCG@3 (16 queries, 2000 resamples):
  hybrid - bm25: +0.042  95% interval [+0.000, +0.123]  -> can't tell apart
  hybrid - vectors: +0.081  95% interval [+0.011, +0.173]  -> real difference
  vectors - bm25: -0.039  95% interval [-0.158, +0.081]  -> can't tell apart
```

十六篇文档、十六条带标注查询（八条关键词、八条改述）、三种检索器：BM25（第 3 课）、字符 3-gram 向量（离线；`--live` 换成真实嵌入器），以及它们的 RRF 混合。

- **平均值掩盖了故事。** 每个检索器在关键词查询上都近乎完美，在改述上都很弱。它们之间所有差异都在改述那几行。如果你的用户大多用改述，「all」那行高估了每一个。
- **混合在平均值上赢**（nDCG 0.766 对 0.725 和 0.685），主要靠把改述的 recall@3 从 0.56 提到 0.69。
- **只有一个差异可区分。** 混合对向量：区间不含 0。混合对 BM25：+0.042，区间下探到 0。十六条查询不足以声称它。这不是拒绝混合搜索的理由；而是在引用数字之前标注更多查询的理由。
- **precision@3 到处看起来都低**，因为大多数查询只有一两篇相关文档；一个完美的检索器在只有一篇相关文档的查询上最多得 0.33，两篇得 0.67。只在系统之间比较它，绝不要拿它和 1.0 比。

### 第 1 步：qrels

`QRELS` 就是测试集：查询、种类，以及带等级的相关文档字典。本课其他一切都对照它打分。写它是昂贵的部分，也是编码用户真正需要什么的部分。

### 第 2 步：`metrics()`

一个排名、一组标签、五个数字。测试钉住每一个：完美排名除 precision 外都得 1，答案在第 2 名给 MRR 0.5，把一篇相关文档换到答案之上会降低 nDCG，MRR 忽略相关但不回答的文档。

### 第 3 步：`evaluate()`

在每个查询上运行一个检索器（可选只跑某一类）并取平均。它还返回逐查询的 nDCG 列表，bootstrap 需要它。

### 第 4 步：`paired_bootstrap()`

对查询索引做 2,000 次重采样，固定随机种子，所以输出可复现。返回观测到的均值差以及第 2.5 和第 97.5 百分位。

### 第 5 步：评估真实嵌入器

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_EMBED_MODEL=nomic-embed-text
python3 main.py --live
```

向量那几行现在用神经嵌入器。预期改述那几行变化最大。然后再读 bootstrap 行：「向量对 BM25」现在是真实差异了吗，混合仍然胜过两者中较好的那个吗？

### 运行测试

```bash
python3 -m unittest -v test_main
```

十一个测试：手工可核对排名上的五项指标、相同系统和持续不同系统上的 bootstrap、它的确定性、测试集的平衡、记分板，以及改述是弱点。

## 实际应用

| 工具 | 检索评估 |
|------|----------------------|
| `ranx`、`pytrec_eval`、`ir_measures` | 对 qrels 的标准 IR 指标和显著性检验 |
| BEIR、MTEB 检索任务 | 公开基准；适合挑候选，不适合你的语料 |
| RAGAS | 用模型作裁判的上下文 precision/recall，加端到端指标 |
| 模型生成的问题 | 从你的文档引导出测试集；信任前要人工审查问题 |

## 交付成果

`outputs/skill-retrieval-eval.md` 是一份构建和维护检索测试集的技能：真实查询带分级相关性和种类标签、整体和逐类的标准指标、在声称获胜前做配对 bootstrap，以及每次检索改动都做回归检查。

## 练习

1. **简单。** 把 `k` 改成 5。哪个指标变化最大，为什么每个检索器的 precision@5 都下降？
2. **中等。** 再加八条带标签的改述查询。重新运行 bootstrap。「混合对 BM25」变成真实差异了吗？
3. **中等。** 在混合的 top 5 上加第 4 课的重排器。报告逐类的 nDCG@3，以及与朴素混合的 bootstrap 对比。
4. **困难。** 用模型从文档生成 20 个问题（`--live`），自己标注，并比较检索器在生成问题和手写问题上的分数。生成的问题常常照抄文档的措辞。这对 BM25 的分数有什么影响？

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| Qrels | 「ground truth」 | 相关性判断：每个查询哪些文档相关、相关多少 |
| Recall@k | 「我们找到了吗」 | 所有相关文档中出现在前 k 的比例 |
| MRR | 「平均倒数排名」 | 第一个回答文档的 1/rank 的平均值 |
| nDCG@k | 「排名质量」 | 分级收益按位置折扣，除以最佳可能排序 |
| 配对 bootstrap | 「显著吗」 | 对查询重采样，得到在同一批查询上 scoring 的两个系统差异的区间 |

## 延伸阅读

- [Manning, Raghavan and Schütze，Introduction to Information Retrieval，第 8 章：Evaluation](https://nlp.stanford.edu/IR-book/html/htmledition/evaluation-in-information-retrieval-1.html)
- [Järvelin and Kekäläinen，Cumulated Gain-Based Evaluation of IR Techniques（2002）](https://dl.acm.org/doi/10.1145/582415.582418)
- [Sakai，Statistical Significance, Power, and Sample Sizes: A Systematic Review of SIGIR and TOIS, 2006–2015（2016）](https://dl.acm.org/doi/10.1145/2911451.2911492)
- [Thakur 等人，BEIR（2021）](https://arxiv.org/abs/2104.08663)
