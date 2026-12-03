# 自我纠正的 RAG

> 检索对了不代表答案就对。逐句对照它引用的块检查，把失败的送回去修改，当它仍无法核实时，明说而不是直接发出去。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 5 · 第 1、6 课；阶段 3 · 第 3 课
**Time:** 约 55 分钟

## 学习目标

- 用代码实现答案检查：引用必须指向检索到的块，数字必须出现在被引用的块里，句子的大部分实词也必须出现在那里。
- 构建草稿 → 检查 → 修改的循环，带修改上限，把具体问题作为反馈传回去。
- 安全降级：只返回经过核实的句子，并说明省略了什么。
- 认识检查器的误报，以及为什么检查器需要自己的测试。

## 问题所在

第 1 课把失败分成检索失败和阅读失败。本课讲的是第二种。正确的块在提示词里，答案却说：

- 「Refunds take **3** business days」，而块里写的是 5；
- 「It is free for loyalty members [shipping#3]」，引用了一个从未被检索到的块；
- 「Loyalty members get it at a discount [shipping#2]」，引用了一个真实的块，但那块根本没提会员。

这些是用户会截图发你的错误。它们也是可检查的。数字被改、引用被捏造、主张没有依据，都能在答案离开你的系统之前被抓住，而且常常不需要再调用一次模型。

## 核心概念

### 草稿、检查、修改

| 步骤 | 谁 | 做什么 |
|------|-----|------|
| 草稿 | 模型 | 从检索到的块回答，每句后引用一个 id |
| 检查 | 代码 | 每句对照它引用的块 |
| 修改 | 模型 | 同一个提示词加上失败句子列表和失败原因 |
| 停止 | 代码 | 所有句子通过，或达到修改上限 |
| 降级 | 代码 | 只保留核实的句子；告诉用户有东西被省略 |

这是 Self-RAG 的核心思想（Asai 等人，2023），模型被训练成发出反思 token 给自己的检索和生成打分。这里打分是普通代码，这让它更便宜、确定、可测试，也更窄。

### 检查，按顺序

| 检查 | 抓住 | 成本 |
|-------|---------|------|
| 句子提出主张但没有引用 | 无依据的陈述 | 免费 |
| 引用的 id 本次运行没被检索到 | 捏造的来源 | 免费 |
| 句子中的数字不在被引用块里 | 被改的数字：天数、价格、限额 | 免费 |
| 句子实词中不到 60% 在被引用块里 | 来源没做的主张 | 免费 |
| （可选）模型判断「这个块支持这句话吗？」 | 词检查漏掉的改述 | 每句一次调用 |

数字有专门的检查，因为它们最重要、也最少被改述。"Five" 对 "5" 是需要处理的问题；"3" 对 "5" 永远不是改述。

### 何时放弃

一个被告知「这句话没有依据」的模型，有时会修好它，有时会把它改述成另一句没有依据的话，有时会原样重复。限制修改次数（这里两次）。然后返回你*能*核实的东西，并直说你省略了什么。更短的真实答案胜过带着捏造折扣的更长答案。

## 动手构建

```bash
cd code
python3 main.py
```

```text
Q: How long do refunds take, and where does the money go?
  attempt 1: Refunds take 3 business days [refunds#2]. The money goes to the original payment method [refunds#2].
    x numbers ['3'] are not in ['refunds#2']: 'Refunds take 3 business days [refunds#2].'
  attempt 2: Refunds are paid within 5 business days [refunds#2]. The money goes to the original payment method [refunds#2].
  -> verified: Refunds are paid within 5 business days [refunds#2]. The money goes to the original payment method [refunds#2].

Q: How much is express delivery?
  attempt 1: Express delivery costs 9 euros [shipping#1]. It is free for loyalty members [shipping#3].
    x cites ['shipping#3'] which was not retrieved: 'It is free for loyalty members [shipping#3].'
  attempt 2: Express delivery costs 9 euros [shipping#1]. Loyalty members get it at a discount [shipping#2].
    x only 0% of its words are in ['shipping#2']: 'Loyalty members get it at a discount [shipping#2].'
  attempt 3: Express delivery costs 9 euros [shipping#1]. Loyalty members get it at a discount [shipping#2].
    x only 0% of its words are in ['shipping#2']: 'Loyalty members get it at a discount [shipping#2].'
  -> partly verified: Express delivery costs 9 euros [shipping#1]. (I couldn't verify the rest of my answer against the handbook, so I left it out.)

Q: Is a dropped kettle covered?
  attempt 1: No. Damage from dropping the appliance is not covered by the two-year warranty [warranty#1].
  -> verified: No. Damage from dropping the appliance is not covered by the two-year warranty [warranty#1].
```

`DRAFTS` 里的离线草稿是手写的，用来展示三种常见错误及它们的修改可能是什么样；它们不是记录下来的模型输出。检查是真实代码，对实时模型的草稿会一视同仁地判断。

- **退款：** 数字检查抓住了 "3"，修改修好了它。
- **快递：** 捏造的引用被抓住，修改捏造了另一个带真实引用的无依据主张，词检查抓住了它，第三次尝试重复。两次修改后，用户得到那一句核实过的句子和一条说明。
- **水壶：** 第一次尝试就核实通过。在这个检查器的第一版里，光秃秃的「No.」因「no citation」失败，导致两次无谓修改，然后删掉了问题的真正答案。没有实词的句子不做主张，所以现在跳过它们。检查器也是代码，也会和其他代码一样有 bug；一个拒绝好答案的过严检查器，和一个过松的检查器代价一样高。

### 第 1 步：`check()`

把答案切成句子，按顺序运行检查，每句在第一个失败处停下，这样每条问题消息都点名一个具体原因。计数数字和词之前会剥掉引用模式，所以 `refunds#2` 不会被算成数字 2。

### 第 2 步：`answer_with_checks()`

起草、检查，并把问题列表作为 `feedback` 传给下一次尝试。`max_revisions=2` 意味着最多三份草稿。如果没有一份通过，`strip_unsupported()` 保留自己能通过的那些句子。

### 第 3 步：用真实模型运行

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_MODEL=llama3.2
python3 main.py --live
```

`live()` 发送带 id 的上下文、每句都要引用的指令，并在修改时附上确切的问题。看三件事：它到底遵不遵守引用格式（不遵守的话一切都以「no citation」失败；那是提示词问题，不是有据可依问题）；修改是真的修了问题还是只是改述；以及误报——那些真实且被支持、但用词与块不同的句子。

### 运行测试

```bash
python3 -m unittest -v test_main
```

九个测试：被支持的句子、被改的数字、未检索的引用、无引用主张对光秃秃的「Yes.」、无依据的词、引用 id 不算数字、剥离、每个案例的结果，以及反馈到达生成器。

## 实际应用

| 工具 | 答案检查 |
|------|-----------------|
| Self-RAG | 一个被训练成用反思 token 批判自己的检索和输出的模型 |
| RAGAS、TruLens | 忠实性/有据可依性指标，通常用模型作裁判 |
| LangGraph | 带评分节点和重试边的 Self-RAG 与 adaptive-RAG 教程 |
| Anthropic Citations、OpenAI 文件搜索注释 | 模型返回哪些段落支持答案的哪些部分，让检查更容易 |

## 交付成果

`outputs/skill-grounded-answers.md` 是一份给 RAG 答案步骤添加验证循环的技能：引用格式、四项代码检查、带上限的反馈驱动修改、带说明的部分答案，以及包含检查器绝不能拒绝的真实答案的测试集。

## 练习

1. **简单。** 把 `min_overlap` 改成 0.4 和 0.8。哪些句子的判定变了？找出第一个真实句子失败的值。
2. **中等。** 让数字跨形式匹配："five" = "5"、"1,500" = "1500"、"two-year" 含 2。各加一个测试。
3. **中等。** 加一个模型裁判检查，只在通过代码检查但支持度低于 80% 的句子上运行。相比逐句都判断，这节省了多少次裁判调用？
4. **困难。** 对 20 个问题运行 `--live`。人工标注每个最终句子是否受支持。计算检查器抓无支持句子的精确率和召回率。哪项检查漏得最多？

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 有据可依（Groundedness） | 「忠实性」 | 答案中的每个主张都由它引用的检索文本支持 |
| 幻觉引用（Hallucinated citation） | 「假来源」 | 引用了未被检索到的块，或没说所主张内容的块 |
| 修改循环（Revision loop） | 「自我纠正」 | 把具体问题送回模型再试一次，带上限 |
| 优雅降级（Graceful degradation） | 「部分答案」 | 只返回核实过的部分，并说明省略了东西 |
| 检查器误报（Checker false positive） | 「太严」 | 一个真实、受支持却被检查器拒绝的句子 |

## 延伸阅读

- [Asai 等人，Self-RAG: Learning to Retrieve, Generate, and Critique through Self-Reflection（2023）](https://arxiv.org/abs/2310.11511)
- [Es 等人，RAGAS: Automated Evaluation of Retrieval Augmented Generation（2023）](https://arxiv.org/abs/2309.15217)
- [Gao 等人，Enabling Large Language Models to Generate Text with Citations（ALCE, 2023）](https://arxiv.org/abs/2305.14627)
- [Anthropic，Citations](https://docs.anthropic.com/en/docs/build-with-claude/citations)
