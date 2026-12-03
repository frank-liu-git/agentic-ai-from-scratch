# 反思与自我批评

> 「检查你的答案并改进它」只有当检查有可依据的标准时才有用。否则，模型大多只是认可自己的工作。给批评者一份评分标准，让代码检查代码能检查的部分，并留意那些修好了这里却弄坏了那里的修改。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 6 · 第 1 课；阶段 5 · 第 7 课
**Time:** 约 45 分钟

## 学习目标

- 构建一个草稿 → 批评 → 修改的循环，并设置轮次上限和停止条件。
- 对比三种批评者：没有批评、未经校验的自我批评、以及在代码中按评分标准检查。
- 测量每一轮满足的要求数、使用的轮数，以及回归（修改引入了新问题）。
- 解释自我批评何时有帮助，何时只是增加成本。

## 问题所在

一份产品简介有硬性要求：最多 40 个词，必须提到容量、保温模式、两年保修和价格，并避免使用「最好」「革命性」这类夸大词汇。第一稿漏掉了两个事实，还用了三个违禁词。

流行的做法是多加一个提示词：「检查你的答案并改进它。」听起来应该管用。研究表明它常常不管用：Huang 等人（2023）发现，在没有外部反馈的情况下，被要求自我纠正推理的模型很少改进，有时还会把正确答案改成错误答案。Self-Refine（Madaan 等人，2023）报告在许多任务上有真实收益；区别很大程度上在于反馈所依据的东西。

还有第二个更隐蔽的问题。修改者修好了列出的问题，却可能破坏原本没问题的地方。在一份 38 词的简介里加上保修和价格，它就变成 45 个词了。

## 核心概念

### 循环

| 步骤 | 发生什么 |
|------|----------|
| 起草 | 模型根据简要说明写出第一版 |
| 批评 | 批评者列出问题，或表示通过 |
| 修改 | 模型以问题作为反馈重写 |
| 停止 | 没有问题、批评者通过，或达到轮次上限 |

### 三种批评者

| 批评者 | 依据 | 典型结果 |
|--------|------|----------|
| **无** | 无 | 直接采用草稿 |
| **自我，未校验** | 模型对自身工作的判断 | 表示通过，或提出不涉及要求的风格修改 |
| **代码中的评分标准** | 转化为检查项的简要说明 | 具体、完整、无可争辩的问题 |

在代码无法检查要求的地方（语气、清晰度），带有明确评分标准的模型批评者是次优选择。用一个独立的模型，或用同一个模型换一种提示词，对照检查清单进行批评，要比问「这好不好？」好得多。

### 回归

统计修改之后出现、而之前不存在的问题。它们说明修改者是一次修一项，没有重新通读整个简要说明。循环会通过再次检查来处理它们；但你的指标应该把它们显示出来，因为每一次回归都要花掉一轮。

## 动手构建

```bash
cd code
python3 main.py
```

```text
critic=none    requirements met per round: 4/9   rounds=0  regressions=0
  final (38 words): Meet the best kettle ever: the revolutionary Aurora boils 1.7 litres in minutes and has a handy keep-warm mode, so your tea is always ready whenever you want it, morning or night, at home or at the office.
  still failing: ['missing: two-year warranty', 'missing: 49 euros', 'banned word: best', 'banned word: revolutionary', 'banned word: ever']

critic=self    requirements met per round: 4/9 -> 4/9   rounds=1  regressions=0
  final (39 words): Brilliant! Meet the best kettle ever: the revolutionary Aurora boils 1.7 litres in minutes and has a handy keep-warm mode, so your tea is always ready whenever you want it, morning or night, at home or at the office.
  still failing: ['missing: two-year warranty', 'missing: 49 euros', 'banned word: best', 'banned word: revolutionary', 'banned word: ever']

critic=rubric  requirements met per round: 4/9 -> 8/9 -> 9/9   rounds=2  regressions=1
  final (32 words): Meet the kettle: the Aurora boils 1.7 litres in minutes and has a handy keep-warm mode, morning or night, at home or at the office, with a two-year warranty, for 49 euros.
```

离线情况下，草稿、自我复审和修改者都是替身：自我复审只要求一个更有力的开头，然后通过（这正是 Huang 等人描述的模式），而修改者逐条照字面执行反馈。评分标准是真实的代码。

- **无批评者：** 9 项要求中满足 4 项。
- **自我批评：** 一轮，多一次模型调用，开头多了一句「Brilliant!」，而满足的仍是 9 项中的 4 项。复审谈的是风格，不是简要说明。
- **评分标准：** 第 1 轮修好五个问题（去掉三个违禁词、补上两个事实），同时制造了一个：简介超过 40 词。第 2 轮删掉一个从句。两轮达到 9/9，其中记录了一次回归。
- 最终的简介通过了所有检查，但读起来仍有些机械。评分标准检查的是要求，不是质量；质量需要人或者模型裁判（第 7 课）。

### 第 1 步：`check()`

把简要说明变成代码：缺失的事实、按完整单词匹配的违禁词（「bestow」没问题），以及字数限制。每一条失败都是修改者可以据以行动的一行。`kind()` 把「too long: 43 words」和「too long: 45 words」视为同一个问题，这样一份始终过长的简介不会被每一轮都算作新的回归。

### 第 2 步：`reflect()`

先起草，然后循环：批评，如果通过或没有失败项就停止，修改，统计回归，在评分标准通过或达到上限时停止。每轮的分数历史是主要输出：它显示每一轮批评是否带来了收益。

### 第 3 步：使用真实模型

```bash
export AGENT_BASE_URL=http://localhost:11434/v1
export AGENT_MODEL=llama3.2
python3 main.py --live
```

三个步骤都变成 temperature 0.7 下的模型调用。评分标准仍然对每个版本打分，因此你能看到未经校验的自我批评对你的模型到底修好了多少。多运行几次。自我复审提到缺失的价格了吗？带评分标准反馈的模型修改会造成回归吗？需要几轮？

### 运行测试

```bash
python3 -m unittest -v test_main
```

九个测试：评分标准的条目、按完整单词匹配违禁词、字数限制、合并长度问题、打分，以及每个批评者的结果，外加轮次上限。

## 应用场景

| 方法 | 批评的依据 |
|------|------------|
| Self-Refine | 模型自己用任务专属提示词生成的反馈 |
| 宪法式 AI（Constitutional AI）风格的批评 | 一份书面的原则清单，批评时对照检查 |
| CRITIC | 外部工具（搜索、代码执行、计算器）验证论断 |
| 带评分标准的 LLM 裁判 | 一个独立的提示词（或模型）对明确的标准打分 |

## 交付成果

`outputs/skill-grounded-critique.md` 是一项技能，它为生成步骤添加一个批评循环：先把要求变成代码检查，其余部分写成评分标准，给出具体反馈，设置轮次上限，跟踪回归，并保留每轮分数历史来判断这个循环是否值得那些调用。

## 练习

1. **简单。** 设 `MAX_WORDS = 30`。评分标准循环需要几轮？它有可能完成吗？
2. **中等。** 让修改者在每次修改后重新检查整个简要说明（应用所有修改，若太长则精简，放在同一轮内完成）。回归会消失吗？
3. **中等。** 写一个带评分标准的模型批评者（把简要说明作为检查清单），在 `--live` 模式下运行十次，与未经校验的自我批评对比。
4. **困难。** 增加一个质量裁判：模型对可读性打 1–5 分。满足要求是否降低了可读性？让循环优先满足要求、其次优化可读性，并报告两者。

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| 自我批评 | 「检查你的答案」 | 模型评估自己的输出 |
| 有依据的批评 | 「经过校验的反馈」 | 基于外部事物的批评：代码检查、工具、书面评分标准 |
| 修改循环 | 「自我精炼」 | 起草、批评、修改，重复直到输出通过或达到上限 |
| 回归 | 「弄坏了东西」 | 修改引入的、之前不存在的问题 |
| 评分标准 | 「检查清单」 | 写成具体、可检查条目的要求 |

## 延伸阅读

- [Madaan 等人，Self-Refine: Iterative Refinement with Self-Feedback（2023）](https://arxiv.org/abs/2303.17651)
- [Huang 等人，Large Language Models Cannot Self-Correct Reasoning Yet（2023）](https://arxiv.org/abs/2310.01798)
- [Gou 等人，CRITIC: Large Language Models Can Self-Correct with Tool-Interactive Critiquing（2023）](https://arxiv.org/abs/2305.11738)
- [Bai 等人，Constitutional AI: Harmlessness from AI Feedback（2022）](https://arxiv.org/abs/2212.08073)
