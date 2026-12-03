# 朴素 RAG 及其失效之处

> 分块、嵌入、检索、塞入、回答：五步，一屏代码。然后问它六个问题，看着其中五个失败，每个理由都不同。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 4 · 第 4、5 课
**Time:** 约 45 分钟

## 学习目标

- 构建一个完整的检索增强生成（RAG）流水线：分块、嵌入、检索 top-k、构建提示词、带引用地回答。
- 说出朴素 RAG 的五种经典失败：过时的文档、被切散在多个块中的答案、多跳问题、词汇不匹配，以及没有答案的问题。
- 通过检查检索到了什么（而不只是回答了什么），区分检索失败与阅读失败。
- 把这些失败当作第 5 阶段其余部分的地图：后面每一课修复其中一个。

## 问题所在

模型不知道你公司的退款政策、值班表或上个月的差旅规定。检索增强生成解决了这个问题：找到相关文本，放进提示词，让模型基于它回答（Lewis 等人，2020）。这是把智能体连接到私有知识的最常见方式。

基础版本一个下午就能做出来，演示效果也好。你问「我有几天年假？」，它找到休假政策，带引用正确回答。然后真实用户问真实问题，它开始给出自信的答案，却来自去年的政策、半个名字，或者一篇完全讲别的事的文档。

修复方法不是「换个更好的模型」。每种失败都有具体原因，而你无法修复一个你没见过的原因。所以本课构建朴素流水线，然后故意把它弄坏。

## 核心概念

### 五个步骤

| 步骤 | 朴素版本 | 可能出什么错 |
|------|---------------|-------------------|
| **分块（Chunk）** | 把每篇文档切成 120 字符的片段 | 事实被切成两半 |
| **嵌入（Embed）** | 每块一个向量（第 4 阶段 · 第 4 课） | 同一事物的不同说法匹配不上 |
| **检索（Retrieve）** | 按余弦相似度取 top-2 块 | 新旧版本看起来一样；多跳问题的第二个事实永远取不到 |
| **塞入（Stuff）** | 把块连同 id 粘贴进提示词 | 不相关的块看起来和相关的块一样权威 |
| **回答（Answer）** | 模型基于上下文回答 | 上下文里没有答案它也回答 |

### 两种失败

| 种类 | 症状 | 去哪里查 |
|------|---------|---------------|
| **检索失败（Retrieval failure）** | 正确的文本从未到达模型 | `retrieved` 列表：正确的文档不在 |
| **阅读失败（Reading failure）** | 正确的文本在那里，答案仍然错 | 提示词：冲突、被切或嘈杂的上下文 |

永远记录检索到了什么。没有它，每个错误答案看起来都像「模型搞错了」，于是你去调提示词，而问题出在分块器上。

### 第 5 阶段的地图

| 失败 | 修复于 |
|---------|----------|
| 被切散在多个块中 | 第 2 课：分块策略 |
| 词汇不匹配 | 第 3 课：混合搜索；第 5 课：查询改写 |
| 不相关块排名高 | 第 4 课：重排 |
| 多跳问题 | 第 5 课：分解；第 6 课：检索作为工具；第 9 课：图 |
| 过时文档、没有答案 | 第 7、8 课：自我纠正和纠正性 RAG |
| 对这一切一无所知 | 第 10 课：评估检索 |

## 动手构建

```bash
cd code
python3 main.py
```

```text
8 documents -> 16 chunks of 120 characters

[control] How many days of paid leave do full-time employees get?
  retrieved: leave.md#0 0.595, refunds-2026.md#0 0.193   right doc in top-2: True
  answer:    Full-time employees get 25 days of paid leave per year. [leave.md#0]
  correct:   True

[outdated doc] How many days do I have to return an unused item for a full refund?
  retrieved: refunds-2024.md#0 0.546, refunds-2026.md#0 0.512   right doc in top-2: True
  answer:    Customers may return unused items within 14 days for a full refund. [refunds-2024.md#0]
  correct:   False

[split across chunks] Who is the deputy of the payments team lead?
  retrieved: teams.md#0 0.64, oncall.md#1 0.545   right doc in top-2: True
  answer:    Dana Okafor leads the payments team; her deputy is Luis Fe [teams.md#0]
  correct:   False

[multi-hop] Who is the deputy of the on-call escalation contact for payments?
  retrieved: oncall.md#0 0.547, oncall.md#1 0.524   right doc in top-2: False
  answer:    The escalation contact [oncall.md#0]
  correct:   False

[vocabulary mismatch] How long does the fast option take to arrive?
  retrieved: warranty.md#1 0.358, leave.md#1 0.305   right doc in top-2: False
  answer:    a photo of the fault. [warranty.md#1]
  correct:   False

[not in the corpus] Do you offer a student discount?
  retrieved: oncall.md#0 0.172, warranty.md#0 0.109   right doc in top-2: n/a
  answer:    On-call. [oncall.md#0]
  correct:   False

1/6 correct
```

![朴素 RAG 的五个步骤及各自可能导致的失败，分为检索失败和阅读失败，以及六个测试题的结果：一个正确](assets/naive-rag.svg)

离线阅读器是 `extractive_reader()`：它返回与问题共享词最多的上下文句子。它是模型的粗糙替身，但有一个重要的性质：像朴素流水线一样，它总是基于给它的东西回答。逐条看失败：

- **过时文档。** 两个退款政策都被检索到了。标着「superseded」的 2024 版排第一并胜出。检索没问题；上下文自相矛盾。
- **被切散。** 正确的块被检索到了，但它以「Luis Fe」结尾。名字的其余部分在下一块，而那块没被检索到。
- **多跳。** 答案需要两个事实：升级联系人是 Dana（值班文档），Dana 的副手是 Luis（团队文档）。问题看起来像值班文档，所以两个名额都给了它。
- **词汇不匹配。** "fast option" 和 "arrive" 与 "Express delivery takes 1 business day" 没有共同词。运输文档甚至没进 top 2。
- **不在语料中。** 没有学生折扣。top-k 总是返回 k 个块，所以阅读器拿到两个不相关的，回答「On-call.」。

### 第 1 步：`chunk()` 与 `build_index()`

固定 120 字符窗口，id 形如 `teams.md#0`。快速、确定，对句子和名字视而不见。第 2 课会替换它。

### 第 2 步：`retrieve()`

嵌入问题，用点积给每个块打分（向量已归一化），返回带分数的前 `k` 个。块向量只算一次，缓存在块上。

### 第 3 步：`prompt()`

每个块都标上它的 id，并告诉模型只从上下文回答并引用 id。引用让上面的失败可调试：你能看到一个答案来自哪个块。

### 第 4 步：`run_case()`

分别检查两件事：正确的文档是否在 top-k 里（**检索**），以及答案是否包含期望的字符串（**答案**）。过时和被切散的案例检索为 `True`、答案为 `False`，所以它们是阅读失败。多跳和词汇是检索失败。

### 第 5 步：用真实模型运行

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_EMBED_MODEL=nomic-embed-text
export AGENT_MODEL=llama3.2
python3 main.py --live
```

神经嵌入模型可能修复词汇案例（第 4 阶段 · 第 4 课）。真实模型可能注意到「superseded」而偏好 2026 政策，或者说它不知道学生折扣。运行前先预测每个案例，并且在看答案之前先看 `retrieved`。

### 运行测试

```bash
python3 -m unittest -v test_main
```

十个测试：固定大小分块、块 id、检索顺序、提示词、阅读器的引用，以及每个失败一个测试来钉住它*为什么*失败。

## 实际应用

| 工具 | 几行代码实现的朴素 RAG |
|------|--------------------------|
| LangChain | `RecursiveCharacterTextSplitter` + 向量存储 + `create_retrieval_chain` |
| LlamaIndex | `VectorStoreIndex.from_documents(docs).as_query_engine()` |
| OpenAI | 对向量存储的文件搜索工具 |
| Anthropic | Contextual Retrieval 文章；Messages API 中的 Citations |

它们全都是这条流水线的更好默认版本。本课的失败在它们身上仍然发生；只是频率变了。

## 交付成果

`outputs/skill-rag-failure-triage.md` 是一份对行为异常的 RAG 系统做分诊的技能：记录检索，把每个坏答案归为检索失败或阅读失败，分配到五种失败类型之一，并指出修复方法。

## 练习

1. **简单。** 设 `k=4`。哪些案例变了？更大的 k 制造了哪些新问题？
2. **中等。** 删除 `refunds-2024.md`。过时案例现在通过了吗？为什么「删除旧文档」并不总是可行，什么元数据能让你改为过滤它们？
3. **中等。** 当最佳句子与问题共享少于两个词时，让 `extractive_reader()` 回答「I don't know」。哪些案例改善了，对照组还过吗？
4. **困难。** 为这个语料再写十个问题，每种失败类型至少一个。离线和实时运行它们。列出检索命中率和答案正确率。真实模型下哪种失败最常见？

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| RAG | 「和你的文档聊天」 | 检索相关文本并放进提示词，让模型基于它回答 |
| 块（Chunk） | 「文档的一段」 | 你嵌入和检索的单位；它的边界决定哪些事实留在一起 |
| Top-k | 「最佳匹配」 | 得分最高的 k 个块，即使没有一个相关也会返回 |
| 多跳问题（Multi-hop question） | 「难题」 | 答案需要来自不同地方的两个或更多事实的问题 |
| 检索失败与阅读失败 | 「坏答案」 | 是正确的文本没到，还是到了却被误用 |

## 延伸阅读

- [Lewis 等人，Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks（2020）](https://arxiv.org/abs/2005.11401)
- [Barnett 等人，Seven Failure Points When Engineering a Retrieval Augmented Generation System（2024）](https://arxiv.org/abs/2401.05856)
- [Gao 等人，Retrieval-Augmented Generation for Large Language Models: A Survey（2023）](https://arxiv.org/abs/2312.10997)
- [Anthropic，Introducing Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)
