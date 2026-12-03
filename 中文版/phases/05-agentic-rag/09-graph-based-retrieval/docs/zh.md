# 基于图的检索

> 当答案是一条链（这个服务依赖那个，那个团队拥有它，那个人领导那个团队），就把链接存下来并沿着它走。相似度搜索找到看起来像问题的文档；图找到与它相连的文档。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 5 · 第 1、5 课
**Time:** 约 55 分钟

## 学习目标

- 从文本中抽取 (subject, relation, object) 三元组，并构建一张可以双向行走的图。
- 实现实体链接和 k 跳邻域检索，把三元组渲染成上下文。
- 对每个问题测量答案路径上的事实有多少进入了上下文，对比向量 top-k 与 1 到 3 跳图。
- 解释代价：抽取会丢事实，每一跳都会增大上下文。

## 问题所在

「如果 checkout 依赖挂了，我该找谁？」答案在文档的六句话里：

```
checkout service --depends_on--> inventory service    inventory service <--owns-- warehouse team <--leads-- Mina Shah
checkout service --depends_on--> fraud service        fraud service     <--owns-- risk team      <--leads-- Tom Berg
```

这六句没有一句看起来像问题。「Mina Shah leads the warehouse team」与「page if a checkout dependency breaks」没有共同词。向量搜索找到第一跳（提到 checkout 的句子）就停了。第 5 课的分解可以串联搜索，每跳一次模型调用，而且只有当模型规划出正确的步骤时才行。

很多组织和技术问题都有这种形状：归属、依赖、汇报线、哪条政策适用于哪个产品。它们的答案是路径，而路径正是图所存储的。

## 核心概念

### 文本到三元组

| 句子 | 三元组 |
|----------|--------|
| Mina Shah leads the warehouse team. | (mina shah, leads, warehouse team) |
| The inventory service is owned by the warehouse team. | (warehouse team, owns, inventory service) |
| The checkout service depends on the fraud service. | (checkout service, depends_on, fraud service) |
| The payments team meets on Tuesdays. | *（无：没有对应模式）* |

这里，抽取是一组正则。实践中由模型来做，带一个允许关系的 schema（第 1 阶段 · 第 6 课）。无论哪种方式，抽取**都会丢信息**：任何塞不进关系的东西都从图里消失了。在每个三元组上保留源句子 id，这样你能回到原文。

### 图检索

1. **链接（Link）**：找到问题中提到的图节点（`checkout service`）。
2. **扩展（Expand）**：收集 k 跳内的每个三元组，两个方向都沿边走。
3. **渲染（Render）**：把三元组作为文本给模型，一行一个。

### 跳消耗上下文

每一跳都会把目前到达的每个节点的所有邻居加进来。在真实图里，热门节点（一个共享库、一个大团队）有数百条边，三跳能到达图的大部分。限制沿哪些关系走，或给路径排序，能让规模可控。微软的 GraphRAG 走了另一条路：把图聚成社区，并为每个社区预先写好摘要，这样宽泛的问题由摘要回答，而不是沿边走。

## 动手构建

```bash
cd code
python3 main.py
```

```text
14 sentences -> 13 triples (not extracted: ['The payments team meets on Tuesdays.'])

Q (1 hop): Who leads the payments team?
  linked entities: ['payments team']
  vector top-3  facts on path 1/1   context  3 lines
  vector top-6  facts on path 1/1   context  6 lines
  graph 1 hop   facts on path 1/1   context  2 lines
  graph 2 hops  facts on path 1/1   context  6 lines
  graph 3 hops  facts on path 1/1   context  9 lines

Q (2 hops): Who is the deputy of the payments team lead?
  linked entities: ['payments team']
  vector top-3  facts on path 1/2   context  3 lines
  vector top-6  facts on path 2/2   context  6 lines
  graph 1 hop   facts on path 1/2   context  2 lines
  graph 2 hops  facts on path 2/2   context  6 lines
  graph 3 hops  facts on path 2/2   context  9 lines

Q (3 hops): Who should I page if a checkout dependency breaks?
  linked entities: ['checkout service']
  vector top-3  facts on path 2/6   context  3 lines
  vector top-6  facts on path 2/6   context  6 lines
  graph 1 hop   facts on path 2/6   context  4 lines
  graph 2 hops  facts on path 4/6   context  8 lines
  graph 3 hops  facts on path 6/6   context 12 lines
```

「路径上的事实」统计答案所需的事实有多少进入了上下文（一个事实的两个实体在同一行）。横向读每个块：

- **一跳：** 一切都行。图对直接问题毫无增益，还要付出抽取成本。
- **二跳：** 向量 top-3 漏了副手；top-6 碰巧包含它，因为「deputy」是问题里的词。图需要 2 跳，因为路径有 2 条边。
- **三跳：** 向量搜索最多到 6 个中的 2 个，无论取多少结果；领导者那些句子不像问题。图在两跳得到 6 个中的 4 个，三跳得到全部 6 个，用了 12 行上下文，是这个小图 13 个三元组中的 12 个。三跳也带进了无关的 search service 和 growth team。在真实图上，那就是上下文爆炸的地方。

### 第 1 步：`extract()` 与 `Graph`

`extract()` 尝试每个模式，返回三元组或什么都不返回。主动和被动语态（「owns」/「is owned by」）产生同一个三元组，所以图不关心句子怎么写。`Graph` 在每个三元组的两个节点下都建索引，所以行走可以双向：从 checkout service 你能到达*拥有*它的团队。

### 第 2 步：`link()`

匹配问题里的节点名，或节点的第一个词（「mina」找到 `mina shah`）。真实的实体链接还处理别名、缩写和拼写错误；它常常是图 RAG 中最弱的一步。链接不到任何实体的问题什么都检索不到。

### 第 3 步：`neighbourhood()`

广度优先：每一跳收集接触当前前沿的所有三元组，并把前沿移到它们的另一端。三元组去重，节点只访问一次。

### 第 4 步：问真实模型

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_MODEL=llama3.2
python3 main.py --live
```

对每个问题，模型用向量 top-3 回答一次，再用问题跳数处的图邻域回答一次。对三跳问题，它能从三元组回答「Mina Shah and Tom Berg」吗？它会指出向量上下文缺了什么，还是猜？它能可靠地遵循 `-->` 箭头吗，还是句子（「Mina Shah leads the warehouse team」）作为上下文更好？

### 运行测试

```bash
python3 -m unittest -v test_main
```

八个测试：抽取模式、主动和被动产生一个三元组、链接（含标点）、双向邻域增长、事实覆盖、三跳记分板、每个案例在其跳数处被覆盖，以及上下文随跳数增长。

## 实际应用

| 工具 | 图检索 |
|------|-----------------|
| Microsoft GraphRAG | LLM 抽取、社区发现、社区摘要、局部和全局搜索 |
| LightRAG | 在实体和关系层面结合图加向量检索 |
| Neo4j + LLM | 把图存在图数据库里；让模型写 Cypher，或检索邻域 |
| LlamaIndex | `PropertyGraphIndex`，带 LLM 抽取器和图检索器 |
| LangChain | `LLMGraphTransformer` 做抽取；图问答链 |

## 交付成果

`outputs/skill-graph-retrieval.md` 是一份判断语料是否需要图检索、然后建立它的技能：模式引导的抽取并带源 id、实体链接、关系过滤且有跳数限制的邻域检索，以及相对向量搜索的路径覆盖测试。

## 练习

1. **简单。** 为「X meets on Y」加一个模式，让没有句子丢失。你会用什么关系名，它对哪个问题有帮助？
2. **中等。** 让 `neighbourhood()` 接受一组允许的关系。对找人问题，哪些关系就够了，现在三跳占多少行？
3. **中等。** 为每个三元组存源句子索引，并渲染原句子而不是箭头。用 `--live` 比较两种上下文格式。
4. **困难。** 把 `extract()` 换成模型调用，让它对固定关系列表返回 JSON 三元组。在 14 个句子上跑五次。它多久漏一个三元组、捏造一个、或把方向弄反？

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 知识图谱（Knowledge graph） | 「事实图」 | 实体为节点、关系为带类型边，这里从文本构建 |
| 三元组（Triple） | 「一个事实」 | (subject, relation, object)，图存储的单元 |
| 实体链接（Entity linking） | 「找到实体」 | 把问题里的词映射到图中的节点 |
| k 跳邻域（k-hop neighbourhood） | 「附近的事实」 | 链接实体 k 条边内可达的所有三元组 |
| GraphRAG | 「基于图的 RAG」 | 对抽取出的图做检索；在微软的版本里，带社区摘要 |

## 延伸阅读

- [Edge 等人，From Local to Global: A Graph RAG Approach to Query-Focused Summarization（2024）](https://arxiv.org/abs/2404.16130)
- [Guo 等人，LightRAG: Simple and Fast Retrieval-Augmented Generation（2024）](https://arxiv.org/abs/2410.05779)
- [Pan 等人，Unifying Large Language Models and Knowledge Graphs: A Roadmap（2023）](https://arxiv.org/abs/2306.08302)
- [Microsoft GraphRAG 文档](https://microsoft.github.io/graphrag/)
