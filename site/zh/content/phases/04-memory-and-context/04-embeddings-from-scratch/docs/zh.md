# 从零开始实现嵌入

> 嵌入把文本变成一个方向。意思相近的文本应该指向同一个方向。亲手做三个，你就会确切知道真正的嵌入在修复什么。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 4 · 第 1 课
**Time:** 约 60 分钟

## 学习目标

- 解释什么是嵌入，以及为什么用余弦相似度来比较它们。
- 亲手实现三种嵌入器：TF-IDF、哈希字符 n-gram 和 PPMI 词向量。
- 预测每一种在哪类查询上失败（拼写错误、词形变化、同义词）以及为什么。
- 用一个小型带标注的检索测试评估任何嵌入器，包括真实的嵌入模型。

## 问题所在

如果智能体的长期记忆找不到正确的那条，它就毫无用处。用户要求「see a doctor（看医生）」；相关的笔记写的是「the physician has a clinic on weekdays（这位医生工作日有诊所）」。按关键词搜索什么也找不到：两段文本没有共同的词。

第 5 到 7 课存储记忆，并按相似度检索。那里的「相似度」指的是**嵌入**之间的相似度：由文本计算出的数字列表。大多数人使用一个嵌入 API，并把它当成魔法。当检索失败时（「为什么它找不到那条明显的笔记？」），他们完全不知道该去哪里查。

所以在这一课，你自己做三次嵌入，每一次都修复上一次的一个失败。然后用同样的测试跑一个真实的嵌入模型，看看它修复了你的模型做不到的事。

## 核心概念

### 文本作为一个方向

嵌入把一段文本映射成一个向量。你用**余弦相似度**通过两个向量之间的夹角来比较它们：1 表示方向相同，0 表示无关。余弦忽略长度，所以一篇长文档和一个关于同一件事的短查询仍然能匹配。

| 嵌入器 | 维度含义 | 何时相似 |
|----------|-----------------|--------------|
| TF-IDF | 每个词一个维度 | 两段文本共享稀有词 |
| 字符 n-gram | 3 字母片段的哈希桶 | 两段文本拼写相似 |
| PPMI | 每个上下文词一个维度 | 两段文本的词用在相似的上下文中 |
| 神经模型 | 学出来的，无单独含义 | 模型从数十亿例子中学会它们用法相似 |

### TF-IDF

每个词是一个维度。它的权重是它在这段文本里出现的频率（词频）乘以它在所有文档中的稀有程度（逆文档频率）。"the" 到处都是，权重接近零；"physician" 很稀有，有权重。没有共享词，相似度为 0。

### 哈希字符 n-gram

把每个词拆成重叠的 3 字母片段：`<restaurant>` 给出 `<re`、`res`、`est`……像 `restaurnt` 这样的拼写错误保留了其中大部分片段。不用词表，每个片段被哈希进 512 个桶之一（**哈希技巧**），所以没见过的词也能得到向量。不过拼写不等于含义："cheap" 和 "inexpensive" 没有共同点。

### PPMI：从邻居得到含义

「观其伴，知其意」（Firth, 1957）。统计每个词在几个词之内与其他每个词共同出现的频率。**点互信息**问的是：一对词同时出现的频率是否高于偶然所预测；**正的** PMI 只保留那些确实如此的词对。一个词的向量就是它那一行 PPMI 分数。如果 "car" 和 "automobile" 都常与 "engine"、"mechanic"、"drive" 为伴，它们的向量就指向同一方向。一段文本的向量是它所有词的向量的平均值。

神经嵌入模型（word2vec，然后是 transformer 编码器）把同样的信号学得好得多。Levy 和 Goldberg 表明 word2vec 的 skip-gram 与分解一个 PMI 矩阵密切相关，所以 PPMI 是对那些模型所学内容的一个公平的小规模写照。

## 动手构建

```bash
cd code
python3 main.py
```

六篇文档、六个查询、三种嵌入器。对每个查询：正确的文档是否排第一，余弦分数是多少？

```text
query                  hard part              tf-idf    char 3-grams            ppmi
python loops           exact words          ok  0.63        ok  0.58        ok  0.97
restaurnt              typo                MISS 0.00        ok  0.58       MISS 0.00
dog training           word form+syn       MISS 0.00        ok  0.29        ok  0.81
automobile service     synonym             MISS 0.00       MISS 0.08        ok  0.31
see a doctor           synonym             MISS 0.00        ok  0.11        ok  0.57
inexpensive airfare    two synonyms        MISS 0.00       MISS 0.12        ok  0.76
right doc first                                  1/6             4/6             5/6

ppmi nearest neighbours:
  car      automobile 0.68, engines 0.66, replaces 0.66
  doctor   physician 0.67, clinic 0.65, nurse 0.61
  cheap    inexpensive 0.76, airfare 0.74, trip 0.70
  airfare  cheap 0.74, flights 0.70, inexpensive 0.55
```

逐列读：

- **TF-IDF** 只找到与它的文档共享词的查询。
- **字符 3-gram** 修复了拼写错误和 `training`/`train`。"see a doctor" 被标为 ok，但理由不对：`see` 与 "The physician sees patients" 里的 `sees` 共享片段。0.11 的分数是弱信号；文档再多就会输。
- **PPMI** 找到了三个同义词查询，但没找到拼写错误的那个，因为 `restaurnt` 不是它见过的词。

没有哪个嵌入器全赢。这就是为什么生产搜索经常把关键词方法和嵌入方法结合起来（「混合搜索」，第 5 阶段）。

### 第 1 步：`words()` 与 `cosine()`

`words()` 转成小写、保留字母、丢掉停用词。`cosine()` 既支持稀疏向量（dict，用于 TF-IDF 和 PPMI），也支持稠密向量（list，用于 n-gram 和 API）。

### 第 2 步：`TfIdf`

`fit` 发生在 `__init__` 里：对每个词，统计有多少文档包含它。`embed()` 返回 `{word: count x idf}`。注意 IDF 是从你要搜索的文档计算出来的，所以增加文档会改变每个向量。真实的嵌入模型没有这个性质；模型训练好后向量就固定了。

### 第 3 步：`char_ngrams()`

给每个词加上 `<` 和 `>` 填充，取每个 3 字符片段，并给桶 `crc32(piece) % 512` 加 1。它用 `crc32` 而不是 Python 的 `hash()`，后者每个进程都随机化；一个在两次运行之间会变化的嵌入是无法存储的。

### 第 4 步：`PPMI`

统计 4 个词距离内的 `(word, context)` 对，计算 `log(P(w,c) / (P(w) P(c)))`，只保留正值。训练语料 `TRAIN` 是 21 个句子，特意写成让一些同义词共享上下文。这是这个嵌入器诚实的局限：它只知道语料教过它的东西。练习 2 会删掉那些有帮助的句子。

### 第 5 步：测试真实的嵌入模型

```bash
export AGENT_BASE_URL=http://localhost:11434/v1   # Ollama serves OpenAI-compatible /embeddings
export AGENT_EMBED_MODEL=nomic-embed-text         # ollama pull nomic-embed-text
python3 main.py --live
```

这为同样的六个查询加上第四列。运行前先预测：一个在网上训练的模型能同时修复拼写错误*和*同义词吗？也要看分数，而不只是 ok/MISS。神经嵌入很少给无关文本 0 分；正确文档与下一名之间的差距才是重要的。六个查询远远不够用来选模型；练习 4 会构建一个更大的测试。

### 运行测试

```bash
python3 -m unittest -v test_main
```

十个测试：分词、两种向量类型上的余弦、IDF 权重、TF-IDF 对同义词视而不见、n-gram 的拼写容错和稳定性、PPMI 邻居、PPMI 在没有共享上下文时失败、排序顺序，以及确切的记分板。

## 实际应用

| 工具 | 它给你什么 |
|------|-------------------|
| OpenAI、Voyage、Cohere、Google 嵌入 API | `POST /embeddings` 风格的端点，返回稠密向量 |
| Ollama（`nomic-embed-text`、`mxbai-embed-large`） | 通过同样的 OpenAI 兼容端点提供本地嵌入模型 |
| sentence-transformers | 在 Python 中运行开放的嵌入模型 |
| scikit-learn `TfidfVectorizer`、`HashingVectorizer` | 第 2、3 步的生产版本 |
| MTEB 排行榜 | 选模型的基准；仍要在你自己的数据上测试 |

从本课继承的规则：用**同一个**模型嵌入查询和文档，记录每个向量由哪个模型生成，换模型时全部重新嵌入。

## 交付成果

`outputs/skill-embedding-eval.md` 是一份技能，它从你自己的数据构建一个小型带标注的检索测试（带拼写错误、词形变化和同义词的查询），在候选嵌入器上运行它，并报告命中率以及与第二名的分数差距。

## 练习

1. **简单。** 把 `char_ngrams` 改成用 4-gram，然后 2-gram。哪些查询变了？为什么非常短的 n-gram 让一切都看起来相似？
2. **中等。** 从 `TRAIN` 中删除 `automobile` 和 `physician` 的句子。现在 PPMI 漏掉了哪些查询？这告诉你嵌入模型的知识来自哪里？
3. **中等。** 组合两个嵌入器：分数 = 0.5 × n-gram 余弦 + 0.5 × PPMI 余弦。它能得到 6/6 吗？把余弦加权求和是合理的计算吗？
4. **困难。** 为你自己的笔记或文档写 30 个查询（10 个精确、10 个拼写错误或词形变化、10 个改述）。运行全部四种嵌入器。分别报告每一类的 top-1 和 top-3 命中率。

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 嵌入（Embedding） | 「AI 向量」 | 从文本到定长数字列表的函数，使相似文本得到相似向量 |
| 余弦相似度（Cosine similarity） | 「相似度分数」 | 两个向量之间夹角的余弦；忽略它们的长度 |
| TF-IDF | 「关键词搜索」 | 用词在集合中的稀有程度加权的词频 |
| 哈希技巧（Hashing trick） | 「特征哈希」 | 用哈希函数把特征映射到固定数量的桶，因此不需要词表 |
| PPMI | 「共现」 | 正点互信息：两个词同时出现比偶然预测多多少 |

## 延伸阅读

- [Mikolov 等人，Efficient Estimation of Word Representations in Vector Space（2013）](https://arxiv.org/abs/1301.3781)，word2vec
- [Levy and Goldberg，Neural Word Embedding as Implicit Matrix Factorization（2014）](https://papers.nips.cc/paper/2014/hash/feab05aa91085b7a8012516bc3533958-Abstract.html)
- [Reimers and Gurevych，Sentence-BERT（2019）](https://arxiv.org/abs/1908.10084)
- [Muennighoff 等人，MTEB: Massive Text Embedding Benchmark（2022）](https://arxiv.org/abs/2210.07316)
- [Jurafsky and Martin，Speech and Language Processing，向量语义章节](https://web.stanford.edu/~jurafsky/slp3/)
