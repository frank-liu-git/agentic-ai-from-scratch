# 查询改写与分解

> 用户写的是问题；文档包含的是答案。在它们之间放一个模型，把问题变成更好的搜索，对多跳问题则变成一串搜索，其中每个答案塑造下一个。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 5 · 第 1、3 课
**Time:** 约 45 分钟

## 学习目标

- 实现四种查询变换：改写、多查询加排名融合、HyDE（用假设答案搜索），以及分解成有依赖的步骤。
- 解释每一种针对哪种失败：啰嗦的措辞、词汇不匹配，以及多跳问题。
- 实现顺序分解，把一步的答案代入下一步的查询。
- 公平比较各策略，并认识到没有哪一种在所有地方都赢。

## 问题所在

第 1 课把用户的问题直接发给检索器。用户不写搜索查询。他们写「hey so my kettle smashed when it fell off the counter, will you replace it for free?」。手册写的是「The warranty does not cover damage from dropping the appliance.」。两者只共享一个有用的词。

有些问题根本没法一次搜索回答。「Who stands in for the payments escalation contact?」需要两个事实：升级联系人是谁（Dana Okafor，在值班文档里），以及 Dana 的副手是谁（Luis Ferreira，在团队文档里）。第二次搜索需要一个只有第一次搜索才能提供的名字。

更好的嵌入（第 4 阶段 · 第 4 课）和混合搜索（第 3 课）帮助解决第一个问题。检索层没有任何东西解决第二个。你需要一个检索之前的步骤，让模型重写、扩展或规划搜索。

## 核心概念

### 四种变换

| 策略 | 模型写 | 检索 | 针对 |
|----------|------------------|-----------|---------|
| **改写（Rewrite）** | 一个用文档词汇写成短查询 | 一次搜索 | 啰嗦的问题、词汇不匹配 |
| **多查询（Multi-query）** | 几种措辞 | 每种一次搜索，用 RRF 融合 | 词汇不匹配，靠覆盖更多说法 |
| **HyDE** | 一段假设的答案 | 用那段文字搜索，而不是问题 | 看起来不像问题的答案（Gao 等人，2022） |
| **分解（Decompose）** | 一组步骤，后面的带 `{answer}` 槽 | 每步一次搜索，按顺序 | 多跳问题 |

每一种都至少要在检索前多花一次模型调用，并增加用户等待的延迟。

### HyDE，反直觉的那个

一个问题与它的答案在嵌入空间里往往相距很远：「how long does the fast option take?」对「Express delivery takes 1 business day」。一个编出来的答案（「Express delivery takes one business day and costs extra」）接近真实答案，即使细节是错的。你用这个猜测去搜索，然后从实际检索到的内容回答，绝不从猜测回答。

### 分解是顺序的

| 步骤 | 查询 | 最高块 | 答案 |
|------|-------|-----------|--------|
| 1 | Who is the escalation contact for the payments team? | 「The escalation contact for the payments team is Dana Okafor.」 | Dana Okafor |
| 2 | Who is the deputy of **{answer}**? → of Dana Okafor | 「...the deputy of Dana Okafor is Luis Ferreira.」 | Luis Ferreira |

第 2 步要等第 1 步回答后才能写出来。这是「检索、阅读、决定下一步检索什么」循环的最简单形式，第 6 课把它变成一个智能体。

## 动手构建

```bash
cd code
python3 main.py
```

```text
case                                            plain      rewrite  multi-query         hyde    decompose
chatty question                                     -        found            -        found            -
vocabulary                                          -        found        found        found        found
multi-hop                                           -        found            -        found        found

decomposing: Who stands in for the payments escalation contact?
  step: 'Who is the escalation contact for the payments team?'
    top chunk: 'The escalation contact for the payments team is Dana Okafor.'
    answer so far: Dana Okafor
  step: 'Who is the deputy of Dana Okafor?'
    top chunk: 'Dana Okafor leads the payments team, and the deputy of Dana Okafor is Luis Ferreira.'
    answer so far: Luis Ferreira
```

「found」表示回答问题的句子在前 2 名。检索用的是第 1 课的哈希嵌入器，作用在句子块上（第 2 课）。

关于表格是怎么来的，说一句。离线时，每个策略的模型输出是 `STAND_INS` 里的**手写替身**：每个问题一个像样的改写、一组变体、一个假设答案和一次分解。它们在那里让你确定性地看清机制；它们不是记录下来的模型输出。不同的措辞会移动个别格子。用 `--live` 时，是真实模型写它们。

无论措辞如何都成立的是：

- **朴素**三个都没找到。
- **改写**和 **HyDE** 修复了啰嗦的问题，把「smashed」「fell off the counter」换成政策用的词。
- **多查询**漏掉了啰嗦的问题。一个变体（「kettle accidental damage warranty」）把正确的句子排第一。但四次搜索里有三次返回泛泛的「All kettles and toasters carry a two-year warranty」，两次返回「Orders over 50 euros ship free」，所以融合后那两个压过了唯一的好命中。融合奖励一致性，而这里搜索在错误的事情上一致了。
- **分解**是唯一为多跳案例构建的策略。改写和 HyDE 在这里也找到了，因为它们的措辞碰巧包含「deputy」和「payments」，即第二跳的词。在有若干副手的更大语料里，只有代入「Dana Okafor」的那一步可靠。
- **分解**对单跳问题什么也没做：只有一步，而且是一次温和的改写。

### 第 1 步：`ask()` 与替身

每个策略都调用 `ask(llm, kind, question)`，每种 kind 有一条指令。`offline_llm()` 查替身；`live_llm()` 把指令发给 `AGENT_MODEL`。两者互换是两种模式的唯一区别。

### 第 2 步：`rewrite()`、`multi_query()`、`hyde()`

每个都是三行。`multi_query()` 总是把原问题包含在搜索里，然后用 RRF 融合并保留前 2。`hyde()` 只嵌入假设答案，别的都不嵌。

### 第 3 步：`decompose()`

按顺序运行步骤。每次搜索后，它取最高块里第一个人名作为该步答案，并把它代入下一步的 `{answer}`。真实系统会让模型根据其块回答每一步（练习 3）；人名正则让离线运行保持确定性。

### 第 4 步：用真实模型

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_MODEL=llama3.2
python3 main.py --live
```

现在模型写每一个改写、变体列表、假设答案和步骤列表。看它写了什么，而不只是表格。分解按要求用了 `{answer}` 吗？HyDE 捏造细节了吗（一个价格、一个天数）？那些细节对检索无害，但如果泄漏进最终答案就危险了。

### 运行测试

```bash
python3 -m unittest -v test_main
```

六个测试：回退、每个策略和问题的替身、融合去重、分解中的答案代入、朴素搜索什么都找不到，以及记分板。

## 实际应用

| 工具 | 查询变换 |
|------|-----------------------|
| LangChain | `MultiQueryRetriever`；通过 `HypotheticalDocumentEmbedder` 做 HyDE；查询分析指南 |
| LlamaIndex | `HyDEQueryTransform`、`SubQuestionQueryEngine`、`MultiStepQueryEngine` |
| DSPy | 学习到的查询生成模块，在你的例子上优化 |
| 搜索引擎 | 查询扩展和拼写纠正已经做了几十年，没有 LLM |

## 交付成果

`outputs/skill-query-transformation.md` 是一份在检索前添加查询变换的技能：给问题分类，选择改写、多查询、HyDE 或分解，把原查询留在组合里，限制额外调用，并按问题类型测量每种策略。

## 练习

1. **简单。** 从 `multi_query()` 的搜索里去掉原问题。啰嗦案例变了吗？为什么保留它仍是更安全的默认？
2. **中等。** 加一个路由器：一次模型调用把问题标为 `simple`、`chatty` 或 `multi-hop`，然后选朴素、改写或分解。标错代价是什么？
3. **中等。** 让 `decompose()` 用阅读器而不是人名正则回答每一步，这样它能处理不是名字的答案（「how many days of leave does the payments lead get?」）。
4. **困难。** 给语料加第二个副手（「the deputy of Mina Shah is Tom Berg」，infra 团队）。哪些策略仍能对多跳问题找到 Luis？写一个对改写失败、对分解通过的测试。

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 查询改写（Query rewriting） | 「查询扩展」 | 模型把用户的问题变成更好的搜索查询 |
| 多查询（Multi-query） | 「查询扇出」 | 搜索几种措辞并融合结果 |
| HyDE | 「假设文档嵌入」 | 嵌入一段模型写的答案猜测并用它搜索 |
| 查询分解（Query decomposition） | 「子问题」 | 把问题拆成更简单的步骤，按顺序回答 |
| 多跳（Multi-hop） | 「需要推理」 | 需要多处事实、且找到一个依赖于另一个 |

## 延伸阅读

- [Gao 等人，Precise Zero-Shot Dense Retrieval without Relevance Labels（HyDE, 2022）](https://arxiv.org/abs/2212.10496)
- [Ma 等人，Query Rewriting for Retrieval-Augmented Large Language Models（2023）](https://arxiv.org/abs/2305.14283)
- [Press 等人，Measuring and Narrowing the Compositionality Gap in Language Models（Self-Ask, 2022）](https://arxiv.org/abs/2210.03350)
- [Trivedi 等人，Interleaving Retrieval with Chain-of-Thought Reasoning for Knowledge-Intensive Multi-Step Questions（IRCoT, 2022）](https://arxiv.org/abs/2212.10509)
