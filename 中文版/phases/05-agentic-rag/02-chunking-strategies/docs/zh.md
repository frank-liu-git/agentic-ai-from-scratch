# 分块策略

> 你在哪里切文档，决定了哪些事实还能被完整地找到。按含义切，而不是按字符数切，并告诉每个块它来自哪里。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 5 · 第 1 课
**Time:** 约 45 分钟

## 学习目标

- 实现五种分块器：固定大小、带重叠的固定大小、句子打包、Markdown 章节，以及带标题路径前缀的章节。
- 用两个数字衡量分块器：多少事实在某个块中完整存活，以及多少问题检索到包含完整事实的块。
- 解释为什么重叠让事实保持完整却可能损害检索，以及为什么标题路径帮助短章节被找到。
- 根据测量而不是默认值，为一个语料选择块大小和策略。

## 问题所在

在第 1 课，「谁是副手？」的答案回来是「Luis Fe」。检索器找到了正确的块。是分块器把名字切成了两半。

分块看起来像管道工程：拆文档让它们塞得进嵌入模型，因为教程用了 500 token 就选 500，然后继续。但后面每一步都在块上工作。被拆到两个块里的事实只能以两半的形式被检索。一个说「每晚限额 150 欧元」却没提酒店的块，可能永远匹配不上关于酒店的问题。一个混合三个主题的块，与三者的匹配都很弱。

## 核心概念

### 五种分块器

| 分块器 | 切点 | 保持在一起 | 弱点 |
|---------|---------|----------------|----------|
| **固定（Fixed）** | 每 N 个字符 | 没有特别的东西 | 切断词、句子、名字 |
| **固定 + 重叠** | 每 N − overlap 个字符，块重叠 | 边界上的事实在两个块之一中完整出现 | 块更多；仍混合主题；重复命中 |
| **句子（Sentences）** | 句末，打包到 N | 完整句子 | 仍可能混合章节 |
| **章节（Sections）** | Markdown 标题（长了再按句子） | 一个章节的主题 | 短章节失去标题给的上下文 |
| **章节 + 路径** | 标题，且每块以 `Travel > Hotels > Capital cities:` 开头 | 主题和它所在的位置 | 块稍长 |

### 两个测量

| 测量 | 回答的问题 |
|---------|---------------------|
| **事实完整（Facts intact）** | 每个所需事实是否完全在某个块内？如果不是，没有检索器能完整找到它。 |
| **Top-1 含事实** | 每个问题排名最高的块是否包含完整事实？ |

第一个只衡量分块器。第二个衡量分块器与检索的结合。一个分块器可以让每个事实都完整，却在第二项上输，如果它的块嘈杂或缺少上下文。

### 块中的上下文

「### Hotels / #### Most cities」下的一个章节可能只写「The nightly limit is 150 euros, including breakfast.」*hotel* 和 *city* 这些词在标题里，不在正文中。加上标题路径前缀把它们放了回去。Anthropic 的 Contextual Retrieval 更进一步，让模型为每个块写一句上下文；标题路径是同一思路的免费版本。

## 动手构建

```bash
cd code
python3 main.py
```

```text
chunker         chunks avg chars  facts intact  top-1 has fact
fixed                8       111           5/7             3/7
fixed+overlap       11       117           7/7             4/7
sentences            9        97           7/7             6/7
sections             7        98           7/7             6/7
sections+path        7       124           7/7             7/7

the Paris chunk, as each chunker cuts it:
  fixed           '.\n#### Capital cities\nIn London, Paris and Zurich the nightly limit is 220 euros. Book through the travel portal so the '
  fixed+overlap   '\n### Hotels\n#### Most cities\nThe nightly limit is 150 euros, including breakfast.\n#### Capital cities\nIn London, Paris a'
  sentences       'In London, Paris and Zurich the nightly limit is 220 euros. Book through the travel portal so the rate is applied.'
  sections        'In London, Paris and Zurich the nightly limit is 220 euros. Book through the travel portal so the rate is applied.'
  sections+path   'Travel > Hotels > Capital cities: In London, Paris and Zurich the nightly limit is 220 euros. Book through the travel portal so the rate is applied.'
```

一本 Markdown 手册上的七个问题，120 字符的块，离线哈希嵌入：

- **固定**把两个事实切成两半（5/7 完整），只有 3 个问题找到完整事实。
- **固定 + 重叠**让每个事实在某处都完整，但额外的半个块与好块竞争：4/7。重叠对第一个数字的帮助大于第二个。
- **句子**和**章节**让一切完整，找到 6/7。它们漏掉的不同。
- **章节 + 路径**找到全部 7 个。它独自答对的问题是「What is the nightly hotel limit in most cities?」：章节正文从没说 "hotel" 或 "cities"，只有路径说了。

下半部分打印每种分块器下第一个提到 Paris 的块。像模型那样读它们。

### 第 1 步：`fixed()`

`text[i:i+size]`，步长为 `size - overlap`。没有重叠时，把块拼回去正好得到原文（有测试检查），所以什么都没丢，只是被切了。

### 第 2 步：`sentences()`

在句末和换行处切，然后把片段打包进不超过 `size` 的块。单个句子若长于 `size`，保持完整而不被切。生产文本里有缩写（"e.g."、"Dr."）时要用真正的句子切分器。

### 第 3 步：`sections()`

逐行遍历 Markdown，维护当前标题路径（`path[:level-1] + [heading]`），遇到新标题时刷出正文。长章节用 `sentences()` 打包。`with_path=True` 时，每个块以文档标题下的各级标题开头。

### 第 4 步：先测量，再选择

`evaluate()` 对任意分块器报告块数、平均大小、事实完整和 top-1 命中。试着改 `fixed()` 和 `sentences()` 里的 `size`：在 160 字符时，这本小手册上每个分块器都让所有事实完整，差异基本消失。块大小与你事实的长度相互作用；要在你自己的文档上测量。

### 第 5 步：用真实嵌入模型

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_EMBED_MODEL=nomic-embed-text
python3 main.py --live
```

「事实完整」不依赖嵌入器；「top-1」依赖。神经嵌入器能缩小章节与章节+路径的差距吗，还是标题路径仍然有帮助？

### 运行测试

```bash
python3 -m unittest -v test_main
```

八个测试：无损固定块、重叠、句子不被切、长句子保持完整、章节和路径、更高级标题处路径重置、记分板，以及只有路径能救的那个问题。

## 实际应用

| 工具 | 分块器 |
|------|----------|
| LangChain | `RecursiveCharacterTextSplitter`、`MarkdownHeaderTextSplitter`（把标题保留为元数据） |
| LlamaIndex | `SentenceSplitter`、`MarkdownNodeParser`、`SemanticSplitterNodeParser` |
| Unstructured、Docling | 在分块前把 PDF 和 Office 文件解析成元素（标题、表格、列表） |
| Anthropic Contextual Retrieval | 模型在嵌入前为每个块写一句上下文 |

先解析结构，再分块。一个被压平成纯文本的 PDF，已经丢掉了本课依赖的标题。

## 交付成果

`outputs/skill-chunking-choice.md` 是一份为 RAG 语料选择分块策略的技能：解析结构，尝试几种分块器和大小，在真实问题上测量事实完整和 top-k 命中，并给块加上标题路径或上下文。

## 练习

1. **简单。** 把重叠设为 0、20、40、60。画出事实完整和 top-1 命中。它们在哪里达到峰值？
2. **中等。** 把标题路径存为元数据而不是文本，只在嵌入时前置（展示块给模型时不加）。检索变了吗？提示词变短了吗？
3. **中等。** 添加一种「父文档」策略：检索小的句子块，但把整个章节放进提示词。这解决了第 1 课的哪个失败？
4. **困难。** 给手册加一张表格（按城市列出酒店限额的 Markdown 管道表）。哪些分块器会破坏它？写一个让每行表格与表头保持在一起的分块器。

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 块（Chunk） | 「一段」 | 被嵌入、检索并粘贴进提示词的单位 |
| 重叠（Overlap） | 「滑动窗口」 | 在下一个块开头重复上一个块的结尾，让边界事实完整出现一次 |
| 结构感知分块（Structure-aware chunking） | 「智能切分」 | 在文档自身的边界切：标题、段落、句子、表格行 |
| 标题路径（Heading path） | 「面包屑」 | 一个章节上方标题的链条，加到它的块里作为上下文 |
| 事实完整（Facts intact） | 「覆盖率」 | 你需要的每个事实是否完全在某个块内 |

## 延伸阅读

- [Anthropic，Introducing Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)
- [LangChain，文本切分器](https://python.langchain.com/docs/concepts/text_splitters/)
- [LlamaIndex，节点解析器](https://docs.llamaindex.ai/en/stable/module_guides/loading/node_parsers/modules/)
- [Chen 等人，Dense X Retrieval: What Retrieval Granularity Should We Use?（2023）](https://arxiv.org/abs/2312.06648)
