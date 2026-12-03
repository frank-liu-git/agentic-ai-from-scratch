# 混合搜索：BM25 + 向量

> 关键词搜索找到确切的错误码。向量搜索找到改述。融合它们的排名，而不是分数，并在融合前丢掉不匹配的项。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 5 · 第 1 课；阶段 4 · 第 4 课
**Time:** 约 55 分钟

## 学习目标

- 从零实现 BM25，并解释它的三个成分：逆文档频率、饱和词频和长度归一化。
- 解释关键词搜索赢哪类查询（标识符、代码、名称），向量搜索赢哪类（改述）。
- 实现倒数排名融合（RRF），并解释为什么它融合排名而不是分数。
- 避免最常见的混合 bug：让零分数的关键词「匹配」参与融合投票。

## 问题所在

客服智能体收到两类问题。一些包含确切的标识符：「what does ERR-4012 mean?」「KT-250 warranty」。另一些是改述：「stop my membership」对应写着「cancel a subscription」的文档。

稠密嵌入擅长改述，常常不擅长标识符。对很多嵌入模型，`ERR-4012` 和 `ERR-4021` 几乎是同一个字符串；对你的客户来说，一个是拒卡，一个是超时。关键词搜索正好相反：对标识符精确，对同义词视而不见。这就是第 1 课的词汇不匹配失败，两个方向都有。

把两者都跑一遍并合并结果，称为**混合搜索**。几乎每个生产 RAG 系统最终都在这么做。大多数一开始都把合并这步稍微搞错。

## 核心概念

### BM25，每个思路一行

BM25 对一个查询给文档打分，是把查询的每个词的贡献加起来：

| 成分 | 公式片段 | 效果 |
|------------|---------------|--------|
| **IDF** | `log(1 + (N − df + 0.5) / (df + 0.5))` | 稀有词（ERR-4012）的权重远高于常见词（account） |
| **饱和 TF** | `f (k1 + 1) / (f + k1 · …)` | 一个词出现 8 次比 1 次权重高，但不是 8 倍 |
| **长度归一化** | `1 − b + b · len / avg_len` | 长文档不会因为词多就赢 |

`k1 = 1.5` 和 `b = 0.75` 是常用默认值。它有几十年历史（Robertson 等人，1990 年代），快、不需要模型，至今仍是强基线。

### 为什么融合排名

BM25 分数无上界（这里在 0 到约 3.4 之间）；余弦相似度在 −1 到 1 之间。把它们相加会任意地给某一侧加权。**倒数排名融合**忽略分数：每个排名给一篇文档 `1 / (k + rank)`，然后把票数相加（Cormack 等人，2009）。`k = 60` 抑制第 1 名和第 2 名的差异，让没有任何单一列表主导。两侧都排得好的文档胜出。

### 零分数陷阱

如果一篇文档与查询没有共享词，它的 BM25 分数是 0。这不是弱匹配，它根本不是匹配。但一个返回所有文档并按分数排序的搜索函数仍然给它一个排名，RRF 会给那个排名一票。当 BM25 没有真正的匹配时，那些任意的票会把融合排名从向量侧正确答案那里拉偏。融合前丢掉零分数。

## 动手构建

```bash
cd code
python3 main.py
```

```text
query                              kind                   bm25         vectors rrf, zeros kept             rrf
ERR-4021                           exact code           rank 1          rank 2          rank 1          rank 1
what does ERR-4012 mean            exact code           rank 1          rank 4          rank 2          rank 1
KT-250 warranty                    exact SKU            rank 1          rank 2          rank 1          rank 1
how do I get a refund              paraphrase        not found          rank 1          rank 2          rank 1
how long does delivery take        paraphrase        not found          rank 1          rank 2          rank 1
stop my membership                 paraphrase        not found          rank 1          rank 4          rank 1
I can't remember my credentials    paraphrase        not found          rank 1          rank 4          rank 1
download a receipt                 paraphrase        not found          rank 1          rank 5          rank 1
hit@1                                                      3/8             5/8             2/8             8/8
MRR                                                      0.375           0.781           0.525             1.0
```

十篇客服文章，八个查询。要说清离线的「vectors」列是什么：`concept_embed()` 通过手写的同义词表把词映射到概念，并把每个标识符变成一个共享的 `<code>` 特征。它故意漫画式地模仿稠密嵌入器：擅长改述，分不清 ERR-4012 和 ERR-4021。所以最后干净的 8/8 展示的是机制，不是真实数据上的预期。真实嵌入器没这么整齐，第 5 步让你测量一个。

表格诚实展示的是：

- **BM25** 赢下每个标识符查询，改述一个也找不到。「how do I get a refund」什么都找不到，因为文档写的是「refunds」：没有词干化，`refund` 和 `refunds` 是不同的词。
- **向量**赢下每个改述，把正确的错误码排到第 2 或第 4。
- **RRF，保留零分**比单用向量还*差*：2/8。对改述，BM25 把所有十篇文档按任意顺序排了名，那些排名投了票。
- **丢掉零分的 RRF** 得到 8/8：BM25 没有匹配时，只有向量侧投票。

### 第 1 步：`tokens()`

转小写，并把 `err-4012` 和 `kt-250` 保留为单个 token（正则 `[a-z]+-?\d+` 放在前面）。一个把 `ERR-4012` 拆成 `err` 和 `4012` 的分词器，会让所有错误码共享 `err` 这个词。

### 第 2 步：`BM25`

`__init__` 统计每篇文档的词频、文档长度和文档频率，并预计算 IDF。`score()` 就是上面的公式，逐词计算。`search()` 默认只返回正分数的文档，除非 `keep_zero=True`。测试检查每个成分：稀有词权重更高、词频饱和、长文档受惩罚。

### 第 3 步：`VectorSearch`

一个小包装：每篇文档嵌入一次，嵌入查询，按相似度排序。它接受任意嵌入和相似度函数，所以 `--live` 换成真实模型时无需其他改动。

### 第 4 步：`rrf()`

跨排名对每篇文档求和 `1 / (k + rank)`。一个测试给出两个分数尺度差异巨大、文档顺序相反的排名，检查融合后分数打平：只有排名重要。

### 第 5 步：用真实嵌入模型

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_EMBED_MODEL=nomic-embed-text
python3 main.py --live
```

现在向量列是真实模型。先检查三个标识符查询：对查询「ERR-4021」，它把 ERR-4021 排在 ERR-4012 前面了吗？然后是改述。然后看 RRF 是否仍然胜过两侧，以及胜出多少。预期结果介于干净的离线表格和毫无改善之间；收益大小取决于两侧在你的查询上失败方式的差异。

### 运行测试

```bash
python3 -m unittest -v test_main
```

十个测试：代码分词、IDF、TF 饱和、长度归一化、丢零、概念嵌入器的强项和盲点、只看排名的融合、融合奖励一致性、记分板，以及各侧在哪里失败。

## 实际应用

| 工具 | 混合搜索 |
|------|---------------|
| Elasticsearch / OpenSearch | 默认 BM25；kNN 向量字段；RRF 和基于分数的混合查询 |
| Weaviate、Qdrant、Milvus | 内置混合查询（BM25 或稀疏向量 + 稠密），带融合选项 |
| Postgres | 全文搜索（`tsvector`）加 `pgvector`，在 SQL 中融合 |
| LangChain | `EnsembleRetriever`（对多个检索器做加权 RRF） |
| `rank_bm25`（Python） | 小语料的 BM25 实现 |

## 交付成果

`outputs/skill-hybrid-search.md` 是一份给 RAG 系统添加混合检索的技能：保留标识符的分词器、BM25、稠密检索器、零分数过滤、RRF，以及按查询种类切分的带标注查询集，以显示各侧的贡献。

## 练习

1. **简单。** 给 `tokens()` 加一个粗糙的词干器（去掉末尾的 "s"）。哪些 BM25 结果变了？出现了哪些新的错误匹配？
2. **中等。** 实现加权分数融合：把每侧分数 min-max 归一化到 0–1，然后 `0.5 · bm25 + 0.5 · vector`。在八个查询上与 RRF 比较。BM25 只返回一个文档时，归一化会怎样？
3. **中等。** 改变 RRF 里的 `k`（1、10、60、600）。它什么时候重要？构造一个 `k = 1` 和 `k = 60` 给出不同 top-1 的案例。
4. **困难。** 运行 `--live`，找一个两侧都把正确文档排第二、但融合后排第一的查询，再找一个融合让它变差的查询。分别解释。

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| BM25 | 「关键词搜索」 | 结合 IDF、饱和词频和长度归一化的排序函数 |
| 稀疏检索（Sparse retrieval） | 「词法搜索」 | 按精确词匹配；每个词表词一个维度、大部分为零的向量 |
| 稠密检索（Dense retrieval） | 「语义搜索」 | 按学到的嵌入匹配，每个维度都用上 |
| 混合搜索（Hybrid search） | 「两全其美」 | 同时跑稀疏和稠密检索并合并结果 |
| 倒数排名融合（Reciprocal rank fusion） | 「RRF」 | 对每篇文档求和 1/(k + rank) 来合并排名，忽略原始分数 |

## 延伸阅读

- [Robertson and Zaragoza，The Probabilistic Relevance Framework: BM25 and Beyond（2009）](https://www.staff.city.ac.uk/~sbrp622/papers/foundations_bm25_review.pdf)
- [Cormack, Clarke and Buettcher，Reciprocal Rank Fusion outperforms Condorcet and individual Rank Learning Methods（2009）](https://plg.uwaterloo.ca/~gvcormac/cormacksigir09-rrf.pdf)
- [Thakur 等人，BEIR: A Heterogeneous Benchmark for Zero-shot Evaluation of Information Retrieval Models（2021）](https://arxiv.org/abs/2104.08663)
- [Anthropic，Introducing Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)（上下文 BM25 + 嵌入）
