# 重排

> 广泛而廉价地检索，然后结合问题阅读每个候选并重新排序。重排器只能在第一阶段找到的东西里选择，而更多候选也意味着更多被愚弄的方式。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 5 · 第 1、3 课
**Time:** 约 40 分钟

## 学习目标

- 解释两阶段检索：快速的第一阶段追求召回率，较慢的成对重排器追求精确率。
- 实现一个把 (query, chunk) 对一起打分、离线和用模型作为相关性评分器的重排器。
- 测量不同候选池大小下的 top-1 精确率、第一阶段的召回上限，以及重排器调用次数。
- 根据测量选择候选池大小，知道更大的池提高上限，也增加干扰项。

## 问题所在

第一阶段检索器把查询的一个向量与每个块的一个向量比较。它从不把查询和块放在一起看。这让它足够快，可以搜索数百万块；也是为什么当你问一个有故障的水壶时，它把「Claims for a faulty toaster need the order number」排在「To make a warranty claim, send the order number and a photo of the fault」之上。两者看起来都像「claims, faulty, order number」。

真实语料里满是这种近似重复：同一政策用于六种产品，同一 FAQ 有三个版本，同一模板填了不同内容。正确的块常常在前 10，只是不在最前。而最前才是关键：第 1 课的阅读器对排第一的东西照单全收。

## 核心概念

### 两个阶段

| 阶段 | 读取 | 速度 | 工作 |
|-------|-------|-------|-----|
| **检索**（双编码器、BM25、混合） | 分别读查询和块，作为向量比较 | 毫秒级搜百万 | 让正确的块*在某处*进入前 N（召回） |
| **重排**（交叉编码器、LLM 评分器） | 一起读每个 (query, chunk) 对 | 每对一次模型调用 | 把正确的块放到*第一*（精确） |

**交叉编码器**是一个把查询和段落放进同一个输入、输出一个相关性分数的模型。因为它同时看到两者，能利用词序、否定和哪些词真正回答了问题。**LLM 评分器**用提示词做同样的事（「score 0–10」）。两者都是每个候选花一次调用。

### 召回上限

如果正确的块不在第一阶段的前 N 里，没有重排器能把它带回来。重排后的精确率最多等于第一阶段在 N 处的召回率。

### 池大小的权衡

| 池 N | 召回上限 | 重排器调用 | 池中干扰项 |
|--------|----------------|----------------|-------------------------|
| 小 | 较低 | 少 | 少 |
| 大 | 较高 | 多 | 多 |

完美的重排器只会从更大的池中获益。真实的重排器也会犯错，每个额外候选都是一次犯错机会。

## 动手构建

```bash
cd code
python3 main.py
```

```text
setting                    precision@1  right chunk in candidates  reranker calls
stage 1 only                       4/8                          -               0
rerank top 3                       6/8                        7/8              24
rerank top 8                       5/8                        8/8              64
rerank all                         5/8                        8/8             320

'what do I need for a claim on a faulty kettle'  (answer: w3)
  stage 1 order: d3d, d2d, d1d, d4d, d0d, d5d, w3, r1
  reranked:      d3d (6.27), d2d (6.27), d1d (6.27), d4d (6.27), d0d (6.27), d5d (6.21), w3 (1.5), r1 (0.0)
```

十六条政策块加 24 条关于其他产品的近似重复，八个问题。第一阶段是字符 3-gram 嵌入器。离线重排器 `pair_score()` 是一个仔细的词法评分器：它读这一对，给查询词的覆盖率、按顺序的精确双词短语，以及匹配的接近程度打分。

- **重排 top 3** 用 24 次调用把精确率从 4/8 提到 6/8。
- **召回上限。** 对故障水壶问题，正确的块 `w3` 在第一阶段排第 7。重排 top 3 够不到它：8 个问题里只有 7 个的候选包含答案。
- **更多候选，更多错误。** 有 8 个候选时，`w3` 在池里，但离线重排器仍然偏好六个「Claims for a faulty <product> need the order number」块。它们逐字覆盖「claim, faulty, need」；`w3` 说的是「make a warranty claim」和「fault」。精确率降到 5/8。重排全部花 320 次调用，也没有更好。

最后一行是词法重排器诚实的局限：它分不清一个讲烤面包机的块回答不了关于水壶的问题。模型可以。那是第 4 步的实验。

### 第 1 步：`stage1()`

把每个块嵌入一次（`VECS`），每次调用嵌入查询，按余弦返回前 `n` 个。刻意做得便宜。

### 第 2 步：`pair_score()`

对两段文本轻度词干化，然后组合 `0.6 × coverage + 0.3 × phrase + 0.1 × proximity`，缩放到 0–10。每一部分都需要查询和块一起，这正是重排器的要点。一个测试分别检查每一部分。

### 第 3 步：`rerank()` 与 `evaluate()`

`rerank()` 按评分器给候选排序，绝不增加或删除任何候选（有测试检查）。`evaluate(n)` 报告 top-1 精确率、正确块是否在候选里（上限），以及重排器调用次数。

### 第 4 步：用模型作为重排器

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_MODEL=llama3.2
python3 main.py --live
```

`llm_scorer()` 要求一个 0 到 10 的整数，无法解析的回复视为 0。现在故障水壶问题是值得关注的：模型给 `w3` 的分数高于那些烤面包机块吗？然后比较「重排 top 8」和「重排 top 3」：有了更好的重排器，更大的池终于划算了吗？注意成本列：八个问题 64 次调用，意味着用户每问一个问题就要八次模型调用。

### 运行测试

```bash
python3 -m unittest -v test_main
```

七个测试：第一阶段返回不同候选、词干化、pair score 的每一部分、重排只重排、记分板、召回上限，以及近似重复愚弄离线重排器。

## 实际应用

| 工具 | 重排 |
|------|-----------|
| Cohere Rerank、Voyage rerank、Jina reranker | 托管交叉编码器重排 API |
| sentence-transformers `CrossEncoder` | 本地运行开放的交叉编码器（如 MS MARCO MiniLM、BGE reranker） |
| LangChain | `ContextualCompressionRetriever` 配交叉编码器或 LLM 重排器 |
| LlamaIndex | 节点后处理器：`SentenceTransformerRerank`、`LLMRerank` |

专用交叉编码器通常比每个候选都问通用 LLM 便宜得多、也快得多；LLM 评分器是灵活的备选。

## 交付成果

`outputs/skill-reranking.md` 是一份添加重排阶段的技能：选择重排器，在几种池大小下测量召回上限和精确率，设定池大小和最低分数，并给额外调用做预算。

## 练习

1. **简单。** 打印八个问题中正确块在第一阶段的排名。什么池大小给出 8/8 的召回上限？
2. **中等。** 让 `pair_score()` 在查询中的名词（kettle、toaster）出现在块里时加分，出现不同产品名词时扣分。现在「重排 top 8」胜过「重排 top 3」了吗？
3. **中等。** 加一个最低重排分数：如果最佳候选低于 3，返回「no relevant chunk」。这影响哪些问题？把它与第 1 课的「不在语料中」失败联系起来。
4. **困难。** 用模型实现 listwise 重排：把八个候选放进一个提示词，要求按顺序列出 id。比较质量、调用次数和 token 与逐点评分的差异。

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 重排器（Reranker） | 「第二遍」 | 通过读取每个 query–chunk 对给第一阶段候选重新排序的评分器 |
| 双编码器（Bi-encoder） | 「嵌入搜索」 | 把查询和块分别编码成向量；快，但无法逐词比较 |
| 交叉编码器（Cross-encoder） | 「重排模型」 | 把查询和块一起编码，输出一个相关性分数 |
| 召回上限（Recall ceiling） | 「它不在结果里」 | 任何重排器能达到的最佳精确率：答案是否在候选池中 |
| 候选池（Candidate pool） | 「Top-N」 | 传给重排器的第一阶段结果 |

## 延伸阅读

- [Nogueira and Cho，Passage Re-ranking with BERT（2019）](https://arxiv.org/abs/1901.04085)
- [Sun 等人，Is ChatGPT Good at Search? Investigating Large Language Models as Re-Ranking Agents（2023）](https://arxiv.org/abs/2304.09542)
- [sentence-transformers，Cross-Encoders](https://www.sbert.net/examples/applications/cross-encoder/README.html)
- [Pinecone，Rerankers and Two-Stage Retrieval](https://www.pinecone.io/learn/series/rag/rerankers/)
