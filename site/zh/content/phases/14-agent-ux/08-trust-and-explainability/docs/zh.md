# 信任与可解释性

> 信任不是一种语气。它是三件用户可以核查的事：每个说法从哪里来、像这样的答案有多大比例是对的，以及智能体为了得到它到底做了什么。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 5 · 朴素 RAG 及其失效之处；阶段 11 · 谨慎使用 LLM 作为裁判；14.02 · 展示工作过程：步骤视图
**Time:** 约 35 分钟

## 学习目标

- 为每个说法附上来源，并在展示之前用**单一的支撑句**核验该说法。
- 衡量智能体声称的置信度是否有意义（可靠性表和期望校准误差），并用直方图分箱在留出数据上校准它。
- 把校准后的置信度转成文字，并在低于阈值时弃答（交给人工）。
- 根据运行的轨迹解释答案：它实际采取的步骤，而不是事后编出来的故事。

## 问题所在

智能体回答：「未使用的商品可在 30 天内全额退款 [policy#returns]。」它引用了真实来源，还说自己有 95% 的把握。引用和数字看起来都可信，但这个说法是错的：政策只给*损坏*商品 30 天，未使用的是 14 天。

用户无法核查所有内容，所以他们依赖一些信号：引用、置信度和解释。每个信号只有在诚实的时候才有价值：
- **引用只有在来源真的说了该说法时才有用。**
- **「95% 把握」只有在标为 95% 的答案大约 95% 的时候是对的才有意义。**
- **解释只有在描述智能体实际做了什么时才有意义。**

## 核心概念

### 三种可核查的信号

| 信号 | 何时诚实 | 这里 |
|------|----------|------|
| 引用 | 被引段落支撑该说法 | 句子级检查：与一个句子的关键词重合度，且说法中的每个数字都出现在该句中 |
| 置信度 | 声称的置信度与观察到的准确率吻合 | 可靠性表、ECE、直方图分箱校准 |
| 解释 | 来自轨迹，而不是模型事后叙述 | 「我是怎么得到这个的」由记录的步骤构建 |

### 为什么是句子级

核验器的第一版把一个说法与整段比较。「未使用的商品……30 天」通过了：「unused」和「returned」在一个句子里，而「30」在下一句。每一块都在来源里；但这个说法不在。对照最佳匹配的*单个句子*检查就能抓住它。

这里的检查器是词法层面的：它比较词和数字。这是一种廉价的替身。生产系统用蕴含（NLI）模型或 LLM 裁判（阶段 11）来做语义部分，但仍要在它前面保留一个像这样的严格数字检查，因为数字是错误说法造成最大伤害的地方。

### 校准

| 术语 | 含义 |
|------|------|
| 可靠性表 | 对每个声称置信度区间：答案实际正确的频率 |
| ECE | 期望校准误差：声称置信度与准确率之间的平均差距，按落入各区间的答案数加权 |
| 直方图分箱 | 用留出数据上在该区间观察到的准确率，替换每个区间声称的置信度 |

在一组答案上校准、在另一组上测量，否则你是在给自己的作业打分。

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：核验每个说法

```python
best = max(re.split(r"(?<=[.!?])\s+", passage), key=lambda s: len(words(claim) & words(s)))
overlap = len(words(claim) & words(best)) / len(words(claim))
if overlap < 0.5:                       return "unsupported"
if numbers(claim) - numbers(best):      return "contradicted"
return "supported"
```

### 第 2 步：校准

```python
table = fit_binning(train)              # band -> observed accuracy, from answers we've graded
p = calibrate(stated, table)            # what "95%" has actually meant
```

这些答案是为一个过度自信的智能体模拟的（带随机种子）。在真实系统上，你要给一批真实答案打分：由人来评、对照基准事实，或用一个经过验证的裁判（阶段 11）。

### 第 3 步：卡片

卡片只显示被支撑的说法，每个都带来源。它把校准后的置信度用文字表达（「很可能」、「可能」、「不确定」），低于 60% 就弃答，并列出轨迹中的步骤。

### 输出

```text
PART 1: verifying citations

  supported    Damaged items can be returned within 30 days.  [policy#returns]  (100% key-word overlap with one sentence, numbers match)
  contradicted Unused items can be returned within 30 days for a full refund.  [policy#returns]  (30 not in the matching sentence: "Customers may return unused items within 14 days of delivery")
  supported    Your kettle was delivered on 18 November and marked damaged.  [order#1042]  (100% key-word overlap with one sentence, numbers match)
  unsupported  Express shipping is free for loyalty members.  [policy#shipping]  (only 40% of the claim's key words appear in any sentence of policy#shipping)
  unsupported  Refunds reach your card in 2 days.  [None]  (no citation)

PART 2: is the agent's stated confidence believable? (simulated answers)

  stated        n avg stated actually right
  0.00-0.65    72        60%            24%
  0.65-0.75    87        70%            39%
  0.75-0.85    89        80%            63%
  0.85-0.93    86        90%            78%
  0.93-0.97    89        95%            83%
  0.97-1.00    77        99%            94%

  expected calibration error on held-out answers: stated 0.187 -> calibrated 0.054
  mapping learned on the first 500: 0.00+ -> 38%, 0.65+ -> 50%, 0.75+ -> 66%, 0.85+ -> 67%, 0.93+ -> 89%, 0.97+ -> 85%

PART 3: the answer card

Q: Can I still return my broken kettle?
A (very likely, ~89% by past accuracy at this stated confidence):
  Damaged items can be returned within 30 days. [1]
  Your kettle was delivered on 18 November and marked damaged. [2]
  Sources: [1] policy#returns  [2] order#1042
  Not shown (failed verification): "Unused items can be returned within 30 days for a full refund." (contradicted: ...)
  How I got this: read order 1042 (delivered 18 Nov, damaged) → searched the returns policy → matched 'damaged' rule (30 days)

Q: Will my refund arrive before Friday?
I'm not confident enough to answer this (estimated 50% chance of being right). I've passed it to a person.
```

值得注意的地方：

- **被矛盾的说法永远不会到达用户。**「Not shown」这一行是给审阅者和日志看的。在产品中，它属于步骤视图（14.02），而不属于答案。
- **校准映射不是单调的：**0.97+ 映射到 85%，低于 0.93+ 的 89%，而 0.85+（67%）只是略高于 0.75+（66%）。这是每区间只有约 80 个答案的结果。保序回归强制单调性（练习 2），更多打过分的答案会缩小噪声。
- **第二个问题弃答了。** 它唯一的说法没有来源，而「70% 把握」历史上大约只意味着 50%。

### 运行测试

```bash
python3 -m unittest -v
```

## 应用场景

| 关注点 | 这里 | 生产环境 |
|---------|------|------------|
| 引用 | 带来源 id 的说法 | 模型 API 的引用功能；返回带 id 段落的 RAG 流水线（阶段 5） |
| 说法核验 | 句子级词法＋数字 | NLI 模型、LLM 裁判、RAG 忠实度指标（RAGAS、TruLens） |
| 校准 | 直方图分箱 | 保序回归、Platt 缩放；来自自洽性的置信度（多次采样的一致性） |
| 弃答 | 一个阈值 | 选择性预测：只在置信度满足目标准确率时才回答 |
| 解释 | 来自轨迹 | 步骤视图（14.02）和审计日志（阶段 12） |

## 交付成果

`outputs/skill-trustworthy-answers.md` 是一项让智能体答案可核查的技能：引用与核验规则、带留出数据打分的校准方案、置信度措辞、弃答阈值，以及基于轨迹的解释。

## 练习

1. **简单。** 每个引用悬浮时显示支撑句，并高亮匹配的词。
2. **中等。** 用保序回归（pool adjacent violators）替换直方图分箱，并在留出的那一半上比较 ECE。现在映射单调了吗？
3. **中等。** 从目标反推弃答阈值：「我们展示的答案必须至少 85% 的时候是对的」。那么智能体会回答多大比例的问题？
4. **困难。** 把词法检查器换成 LLM 裁判，让它为（说法，句子）对返回 supported、contradicted 或 unsupported。在信任它之前，先测它与你自己的标注在 50 对上的一致率，并把数字检查留在它前面。

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|-----------------|------------------------|
| 有依据的说法 | 「有引用」 | 被用户可以打开的具体段落支撑的说法 |
| 矛盾的说法 | 「幻觉细节」 | 被引段落说的其实是另一回事，通常是数字不同 |
| 校准 | 「有意义的置信度」 | 声称的置信度与观察到的准确率吻合 |
| ECE | 「校准误差」 | 各区间上置信度与准确率的加权平均差距 |
| 弃答 | 「我不知道」 | 低于置信度阈值时拒绝回答并转交 |

## 延伸阅读

- [Guo 等人，论现代神经网络的校准（2017）](https://arxiv.org/abs/1706.04599)
- [Kadavath 等人，语言模型（大多）知道自己知道什么（2022）](https://arxiv.org/abs/2207.05221)
- [Anthropic，引用](https://docs.anthropic.com/en/docs/build-with-claude/citations)
- [Google PAIR，People + AI 指南：可解释性与信任](https://pair.withgoogle.com/chapter/explainability-trust/)
- [RAGAS，忠实度](https://docs.ragas.io/en/stable/concepts/metrics/available_metrics/faithfulness/)
