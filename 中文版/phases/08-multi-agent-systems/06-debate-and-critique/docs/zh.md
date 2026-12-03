# 辩论与评判（Debate and Critique）

> 让第二个智能体检查第一个，听起来一定有帮助。当第二个智能体带来新东西时它才有用：不同模型的不同错误，或者一个真正能检查的工具。同一个模型的副本互相争论，大多会同意同一个错误答案；而一个只有意见、没有证据的评判者也会破坏正确答案。

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 6 · 第 5 和 7 课；阶段 8 · 第 1 课
**Time:** 约 45 分钟

## 学习目标

- 在同一批智能体之上实现投票、多轮辩论、评判和工具校验的验证。
- 用共同随机数公平地比较它们，使差异来自策略而非运气。
- 展示相关错误（同一模型的副本共享一个错误）如何限制投票和辩论。
- 测量没有工具的评判者修复了什么、破坏了什么，以及何时值得拥有它。

## 问题

阶段 6 · 第 5 课让一个智能体评判自己的工作，第 7 课使用了验证器。多智能体系统把这个想法推得更远：三个智能体回答并投票，或辩论几轮，或一个提出、另一个评判。论文报告这些方法都带来了收益。团队也报告过这样的运行：三个智能体自信地同意某个错误的事情，或者一个评判者说服提出者放弃了正确答案。

两者都是真的，区别在于每个额外智能体增加了什么。当投票者的错误相互独立时，投票有帮助。当某个智能体确实能被更好的论证说服时，辩论有帮助，而这要求房间里存在更好的论证。当评判者发现的错误多于它臆造的错误时，评判有帮助。你可以用一个小型模拟来推理这三种情况。

## 概念

| 策略 | 增加了什么 | 何时有用 | 何时失败 |
|----------|-------------|------------|-----------|
| 投票（自洽性，self-consistency） | 更多样本 | 错误答案分散 | 错误答案一致（共享误解） |
| 辩论 | 智能体看到彼此的答案和论证 | 有人有更好、可检验的论证 | 没有：智能体收敛到多数，无论对错 |
| 无工具的评判者 | 第二意见 | 它发现的错误远多于误报 | 误报让提出者改掉正确答案 |
| 带工具的检查者 | 证据：重新计算、运行测试、查资料 | 答案可以被检查 | 没有什么可检查 |

**相关错误。** 同一个模型的三个副本，用相同方式提示，在同一问题上往往会犯同样的错误。当其中两个出错时，它们常常以相同的方式出错，于是投票压过那个正确的。不同模型、不同提示或不同工具会打破这种相关性。

## 动手构建

```bash
cd code
python3 main.py
```

**本课是一个模拟。** 每个智能体回答一道订单总价问题（价格 × 数量，减去折扣），正确率 60%。出错时，它会犯几种特定错误之一：「同模型」团队共享一个最爱的错误（忘记折扣）；「多样化」团队的模型各有不同的错误。一切都有随机种子。这些数字展示的是在这些假设下策略的行为，而非任何真实模型的表现。

### 第 1 步：智能体与共同随机数

```python
def solve(profile, q, key):
    rng = random.Random(repr(key))
    if rng.random() < profile.p_correct:
        return q.answer
    ...
```

智能体 `a` 对问题 `i` 的第一次答案总是用键 `(i, a, 0)` 抽取，因此每种策略都从完全相同的第一次答案开始。同模型团队和多样化团队甚至在完全相同的问题上是正确的；它们只是在出错时说什么不同。

### 第 2 步：策略

```python
def vote(i, q, team):
    return plurality([solve(p, q, (i, a, 0)) for a, p in enumerate(team)]), len(team)

def debate(i, q, team, rounds=2, p_conform=0.7):
    # each round, an agent nobody agrees with switches to the others' most common answer
    # with probability p_conform; otherwise it keeps its own

def critique(i, q, team, catch=0.5, false_alarm=0.15, max_redos=2):
    # a critic objects to wrong answers 50% of the time and to right ones 15% of the time;
    # on an objection the proposer answers again

def verified(i, q, team, max_redos=2):
    # code recomputes the total; wrong answers are redone
```

### 第 3 步：结果

```text
  strategy                             same-model     diverse  model calls
  single agent                                60% (one agent)          1.0
  vote of 3 (self-consistency)                68%         72%          3.0
  debate: 3 agents, 2 rounds                  68%         72%          9.0
  critic without tools, up to 2 redos         66% (one agent)          2.6
  checker with a tool, up to 2 redos          92% (one agent)          1.6
```

从这张表中可以读出四件事：

1. 投票有帮助，对多样化团队帮助更大。
2. 辩论在准确率上与投票持平，但调用了三倍的次数。
3. 没有工具的评判者只是勉强胜过单个智能体。
4. 能重新计算总价的检查者胜过一切，而且在所有多步骤策略中调用最少，因为它只在答案确实错误时才再次调用模型。

### 第 4 步：为什么相关性很重要

```text
Why the same-model team gains less: how often are two wrong answers identical?
  same-model: 38/62 times (61%)
  diverse   : 0/62 times (0%)
```

当两个同模型智能体都出错时，多数情况下它们以相同方式出错，于是形成错误的多数。多样化团队的错误答案从不重合，因此投票退回到第一个智能体，而不是锁定一个错误。

### 第 5 步：没有新信息的辩论

```text
Debate vs vote, same first answers (same-model team)
  lone dissenters conform with p=0.0: 68.5%  (vote: 68.5%)
  lone dissenters conform with p=0.7: 67.5%  (vote: 68.5%)
  lone dissenters conform with p=1.0: 68.5%  (vote: 68.5%)
```

在这个模拟中，智能体只能采纳彼此的答案；没有人能提出比「别人都这么说」更好的论证。所以辩论在投票本会结束的地方结束，却花了三倍的调用，而随大流偶尔还会让它更糟。已发表的辩论收益来自智能体带来真正推理或证据并实际修正的轮次。在你付钱之前，值得在自己的任务上测试它。

### 第 6 步：评判者破坏了什么

```text
A critic without tools, and what it breaks
  catches 50% of errors, objects to 15% of right answers: fixed 33, broke 13
  catches 50% of errors, objects to 40% of right answers: fixed 33, broke 45
  catches 90% of errors, objects to 5% of right answers: fixed 72, broke 5
```

每一次对正确答案的反对都是把它变错的机会，因为提出者会重新回答，而它只有 60% 的时间正确。一个吹毛求疵的评判者（40% 误报）破坏的多于修复的。在把评判者放进循环之前，先在带标注的样本上测量它的发现率和误报率（阶段 6 · 第 5 课的回归检查是同样的思路）。

### 运行测试

```bash
python3 -m unittest -v
```

## 使用它

| 情况 | 使用 |
|-----------|-----|
| 答案可以被代码、测试或资料来源检查 | 带工具的检查者。永远优先 |
| 简短答案、错误可能独立 | 对样本投票，理想情况下来自不同模型或提示 |
| 可以比较论证的开放式推理 | 辩论，但要与同等规模的投票对比衡量 |
| 写作、计划、设计 | 带评分标准的评判者，并测量误报（阶段 6 · 第 5 课） |
| 高风险判断 | 人工，并把智能体的论证摆出来 |

## 交付它

`outputs/skill-multi-agent-checking.md` 是一项用于选择和调整检查策略的技能：优先寻找基于工具的检查、测量候选智能体之间的错误相关性、将辩论与同等规模的投票对比、测量评判者的发现率和误报率，并设置重做上限。

## 练习

1. **简单。** 让多样化团队的模型 C 成功率为 75%。投票和辩论如何变化？平局决胜顺序中谁应该排第一？
2. **中等。** 增加一个「带证据的辩论」变体：持异议的智能体可以运行一次检查者并分享结果。它需要几轮、多少次调用？
3. **中等。** 让评判者的误报率取决于答案（它对较大的总价反对更多）。现在评判对哪些问题伤害最大？
4. **困难。** 在 50 道算术应用题上，用温度为 0.7 的真实模型替换模拟智能体。测量两个错误答案相同的频率。给每个智能体不同的系统提示能降低它吗？

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 自洽性 | 「多数投票（majority vote）」 | 采样多个答案并取最常见的那个 |
| 多智能体辩论 | 「智能体争论（agents argue）」 | 智能体在多轮中看到彼此的答案并修正 |
| 相关错误 | 「群体思维（groupthink）」 | 智能体在同一输入上犯同样的错误，因此投票压过正确答案 |
| 从众 | 「对同行的谄媚（sycophancy to peers）」 | 没有新证据就转向多数 |
| 误报 | 「过度纠正（over-correction）」 | 评判者反对正确答案，可能把它变错 |
| 共同随机数 | 「配对比较（paired comparison）」 | 在相同的随机抽取上运行策略，使差异归因于策略 |

## 延伸阅读

- [Du 等，通过多智能体辩论提升语言模型的事实性与推理（2023）](https://arxiv.org/abs/2305.14325)
- [Wang 等，自洽性改进思维链推理（2022）](https://arxiv.org/abs/2203.11171)
- [Huang 等，大型语言模型尚不能自我纠正推理（2023）](https://arxiv.org/abs/2310.01798)
- [Smit 等，我们该用 MAD 吗？审视 LLM 的多智能体辩论策略（2023）](https://arxiv.org/abs/2311.17371)
- [Irving、Christiano 和 Amodei，通过辩论实现 AI 安全（2018）](https://arxiv.org/abs/1805.00899)
