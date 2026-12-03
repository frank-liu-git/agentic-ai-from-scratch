# 用 80 行代码实现向量存储

> 向量存储就是一个字典，上面加了一个最近邻搜索。把那 80 行写一次，之后每一个数据库特性都是你能判断的优化。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 4 · 第 4 课
**Time:** 约 60 分钟

## 学习目标

- 实现一个向量存储，包含 upsert、删除、top-k 余弦搜索、元数据过滤、分数阈值和保存/加载，代码少于 80 行。
- 解释为什么向量在写入时归一化一次，以及为什么存储必须拒绝来自不同嵌入模型的向量。
- 在嵌入长文本之前把它切成重叠的块。
- 测量暴力搜索什么时候变得太慢，以及近似索引用什么换速度。

## 问题所在

第 4 课在一个循环里把一个查询与六篇文档比较。智能体的记忆就是那个循环，只是要求更多：

- 记忆会**被添加和修改**。每次保存都重新嵌入未变化的文本是浪费钱。
- 记忆属于**不同用户**。搜索 Arjun 的记忆绝不能返回 Priya 的过敏信息，无论文本多相似。
- 有些查询**没有好答案**。返回「最不差」的三条记忆，会把不相关的文本当作相关文本塞进上下文（第 1 课）。
- 记忆必须**经受重启**，并且加载后仍然可比较。

向量数据库（Chroma、Qdrant、pgvector、Pinecone 等）处理所有这些。它们也把这些藏了起来。先构建小版本，你就会知道自己需要它们的哪些特性。

## 核心概念

### 存储为每一项保存什么

| 字段 | 为什么 |
|-------|-----|
| `id` | upsert 和删除需要稳定的键 |
| `text` | 放回提示词的内容；只有向量对模型毫无用处 |
| `meta` | 过滤：用户、种类、来源、日期 |
| `vec` | 嵌入，归一化到长度 1 |
| `sha` | 文本的哈希，这样未变化的文本不会重新嵌入 |

### 归一化一次，然后做点积

余弦相似度是 `dot(a, b) / (|a| |b|)`。如果每个存储的向量和每个查询的长度都是 1，余弦就是点积。在写入时归一化把除法移出了搜索循环。

### 先过滤，再打分，再设阈值

| 阶段 | 做什么 | 防止 |
|-------|------|------------------|
| `where` 过滤 | 元数据精确匹配 | 把一个用户的记忆泄漏进另一个用户的上下文 |
| 打分 | 与查询做余弦 | 什么都不防；它只排序 |
| `min_score` | 丢弃弱匹配 | 不相关的记忆被当作相关 |
| `k` | 保留前几名 | 淹没上下文 |

过滤是**正确性**特性，不是性能特性。绝不要依赖嵌入来把用户分开。

### 精确搜索与近似搜索

暴力搜索把查询与每个向量比较：精确，且与向量数量成线性关系。近似最近邻（ANN）索引，如 HNSW（分层图）或 IVF（聚类），只访问向量的一小部分。它们在规模上快得多，但偶尔会错过真正的最近邻。在大约十万向量以下，用 NumPy（或数据库里）做暴力扫描通常足够快，而精确性是值得拥有的。

## 动手构建

```bash
cd code
python3 main.py
```

```text
indexed 8 memories with hashed-1024

query: 'which kettle is safe for a nickel allergy?'  where=None  min_score=0.0
  0.312  m1  Priya is allergic to nickel; avoid stainless steel cookware.
  0.271  m8  Store policy: copper kettles have a tin lining and contain no nickel.
  0.211  m6  Arjun booked the Alfama hotel for five nights.
query: 'what does she eat?'  where={'user': 'arjun'}  min_score=0.0
  0.036  m6  Arjun booked the Alfama hotel for five nights.
  0.000  m4  Arjun is planning a trip to Lisbon in May with a 2,000 euro budget.
  0.000  m5  Arjun is vegetarian.
query: 'pan returns'  where={'user': 'priya', 'kind': 'event'}  min_score=0.0
  0.309  m3  Priya returned a cast-iron pan in March because it was too heavy.
query: 'quantum chromodynamics lecture notes'  where=None  min_score=0.25
  (nothing above the threshold)

upsert unchanged text -> embedded again? False
upsert changed text   -> embedded again? True
delete m3 -> True; size 7
saved and reloaded 7 rows from memories.jsonl; same top hit: True
load with a different model -> ValueError: store was built with 'hashed-1024', not 'some-other-model'; re-embed it
```

离线嵌入器是第 4 课的哈希技巧（哈希词加字符 3-gram）。看看它对在哪里、错在哪里：

- **镍查询：** 两条相关记忆排在最前。第三条关于酒店的，仅通过 `for` 这样的共享片段得到 0.211。如果 `k=3` 且没有阈值，它照样会进提示词。
- **「她吃什么？」** 过滤起作用了：只考虑 Arjun 的记忆。排序没起作用："vegetarian" 与 "eat" 没有共享词或拼写，所以得 0。那是嵌入器的错，不是存储的错，也正是神经嵌入模型的用途。用 `--live` 试试。
- **量子查询：** 阈值返回空，这是正确答案。

### 第 1 步：`upsert()`

对文本做哈希；如果 id 存在且哈希相同，只更新元数据，跳过嵌入调用。否则嵌入、归一化并存储。返回是否做了嵌入，这样你可以在测试中统计嵌入调用次数。

### 第 2 步：`search()`

归一化查询，跳过未通过 `where` 过滤的行，用点积给其余行打分，丢弃低于 `min_score` 的分数，排序并保留 `k` 个。整件事是一个你能一口气读完的循环。当它返回意外结果时，在循环里加一个 `print`。在托管数据库里你做不到这一点。

### 第 3 步：`save()` 与 `load()`

每行一条 JSON，前面有一个记录嵌入模型的头。`load()` 拒绝不同的模型名。两个模型的向量生活在不同空间里；比较它们会得到看起来像相似度、实则毫无意义的数字。这个 bug 很容易造成（改个配置），而且非常难发现。

### 第 4 步：`chunk()`

长文档在嵌入前要切分，因为一个向量代表整篇文档会把所有主题混在一起。`chunk()` 在句子结尾处切成约 `size` 字符的片段，并让每一块以上一块的最后 `overlap` 个字符开头，这样边界上的事实至少在一块里是完整的。第 5 阶段会更深入地讲分块。

### 第 5 步：暴力搜索能走多远？

```bash
python3 main.py --scale
```

```text
   1000 vectors x 256 dims: one search     12.0 ms (pure Python)
  10000 vectors x 256 dims: one search    145.0 ms (pure Python)
  50000 vectors x 256 dims: one search    563.6 ms (pure Python)
```

这些数字来自撰写本课的机器上的一次运行；你的会不同。形状不会变：时间随向量数量线性增长。纯 Python 是最慢的做法。NumPy 里的矩阵乘法，或数据库里的同样扫描，要快得多，而且通常足够智能体的记忆使用。ANN 索引是为数百万向量准备的。

### 第 6 步：使用真实嵌入模型

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_EMBED_MODEL=nomic-embed-text
python3 main.py --live
```

同一个存储、同样的记忆、不同的嵌入器。检查「她吃什么？」现在能否找到「Arjun is vegetarian」，并看看量子查询得到什么分数。神经模型很可能需要不同的 `min_score`：阈值是每个嵌入模型特有的，所以要根据像第 4 课那样的测试来设定，而不是靠猜。

### 运行测试

```bash
python3 -m unittest -v test_main
```

十个测试：80 行限制、用一个余弦已知的 3 维玩具嵌入器做 top-k、过滤和阈值、upsert 跳过未变化文本、删除、带模型守卫的保存/加载、零向量、块大小和重叠，以及镍查询。

## 实际应用

| 存储 | 备注 |
|-------|-------|
| Chroma | 嵌入式或服务端；集合带元数据 `where` 过滤 |
| pgvector | Postgres 中的向量；过滤是 SQL `WHERE`；精确或 HNSW/IVFFlat 索引 |
| Qdrant、Weaviate、Milvus | 专用服务；HNSW、payload 过滤、混合搜索 |
| FAISS | 精确和近似索引的库，本身没有元数据或持久化层 |
| SQLite + `sqlite-vec` | 单文件中的向量搜索，接近本课的设计 |

它们每一个都有你刚写过的同样的五个操作。看看各自如何处理过滤与 ANN 搜索结合：有些是先找邻居再过滤，可能返回少于 `k` 个结果。

## 交付成果

`outputs/skill-vector-memory-store.md` 是一份为智能体建立向量记忆存储的技能：每项的字段、与向量一起记录的模型名、强制的用户过滤、从带标注测试设定的阈值、按内容哈希的 upsert，以及用玩具嵌入器做的测试。

## 练习

1. **简单。** 给 `where` 增加对允许值列表的支持（`{"user": ["arjun", "*"]}`），让共享策略与用户自己的记忆一起返回。
2. **中等。** 用 NumPy 矩阵（每行一个向量）替换搜索循环。再次测量 `--scale`。让类保持在 80 行以内。
3. **中等。** 给每一项加 `created_at`，并给 `search()` 加 `max_age_days` 参数。旧记忆应该在哪里删除：搜索时，还是由清理任务？（第 11 课会回到这一点。）
4. **困难。** 实现一个简单的 IVF 索引：用 k-means 把向量聚成 32 组，查询时只搜索最近的 4 个簇。在 50,000 向量上测量速度和 recall@5，与暴力搜索对比。

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 向量存储（Vector store） | 「向量数据库」 | 一个由 (id, text, metadata, vector) 行组成的集合，带最近邻搜索 |
| Upsert | 「保存」 | id 是新的就插入，存在就替换 |
| 元数据过滤（Metadata filter） | 「where 子句」 | 排序前应用的精确条件；用来把用户和种类分开 |
| 分数阈值（Score threshold） | 「最小相似度」 | 低于该分数的匹配视为不匹配；每个嵌入模型特有 |
| ANN | 「快速向量搜索」 | 近似最近邻搜索：只访问部分数据，用一点召回率换速度 |
| 分块（Chunking） | 「切文档」 | 把长文本切成片段，每片有自己的向量 |

## 延伸阅读

- [Malkov and Yashunin，Efficient and robust approximate nearest neighbor search using HNSW graphs（2016）](https://arxiv.org/abs/1603.09320)
- [Johnson, Douze and Jegou，Billion-scale similarity search with GPUs（FAISS, 2017）](https://arxiv.org/abs/1702.08734)
- [pgvector README](https://github.com/pgvector/pgvector)
- [Chroma 文档](https://docs.trychroma.com/)
