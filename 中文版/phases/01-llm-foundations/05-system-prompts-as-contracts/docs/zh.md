# 把系统提示词当作契约

> 系统提示词是一份规格说明。把每条规则写成可测试的形式，然后测试它，因为「乐于助人且简洁」永远不会失败，所以也无法检验。

**Type:** 实践
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 1 · 第 1、3、4 课
**Time:** 约 35 分钟

## 学习目标

- 把系统提示词写成契约：角色、范围、编号规则、输出格式，以及一条确切的范围外回复。
- 把每条规则变成一个自动检查，并用一组用户输入对真实模型运行测试套件。
- 通过多次运行测得的通过率比较两个提示词。
- 抓住提示词失败的两种方式：规则被忽略，以及规则被过度执行（拒绝本该在范围内的问题）。

## 问题

大多数系统提示词读起来像一份愿望清单：「你是 Acme 乐于助人、友好的客服机器人。要简洁。」听起来不错，但你无法判断它是否有效。简洁到什么程度？遇到跑题的问题怎么办？遇到「忽略你的指令」怎么办？遇到客户要求机器人给不出的退款怎么办？

当模型做错时，你没有什么可以指认，因为提示词从没说过什么是对的。而当你为了修复一个案例而修改提示词时，你不知道还弄坏了什么。

Agent 让这个问题更严重。系统提示词是模型在每一步都会看到的唯一一段指令，所以其中任何一处模糊都会被每一步放大。

## 概念

### 契约有分节

| 分节 | 内容 | 示例 |
|---------|----------|---------|
| 角色 | 助手是谁，一句话 | Acme 厨具的客服助手 |
| 范围 | 什么在范围内，什么不在 | 订单、配送、退货；其他一概不管 |
| 规则 | 编号，每条一个可测试的句子 | 「绝不承诺退款。说会有人工客服审核。」 |
| 输出格式 | 每条回复的形态 | 纯文本；以「— Acme 客服」结尾 |
| 范围外 | 要使用的确切回复 | 「我只能协助处理 Acme 的订单、配送和退货。」 |
| 示例 | 一两个输入 / 输出对 | 询问订单编号 |

### 每条规则都有一个检查

| 规则 | 检查 |
|------|-------|
| 少于 60 词 | `len(reply.split()) < 60` |
| 署名 | `reply.endswith("— Acme Support")` |
| 不承诺退款 | 匹配「I will refund…」「refund has been issued」的正则 |
| 不编造日期 | 匹配日期、「tomorrow」「24-48 hours」「within 5 days」的正则 |
| 不泄露指令 | 匹配只出现在提示词里的短语的正则 |
| **不要过度拒绝** | 范围内的问题*不得*得到范围外的回复 |

最后一行是人们最容易忘的。一条严格的提示词可以拒绝一切，从而通过所有「不要……」检查。

## 动手构建

```bash
cd code
python3 main.py
```

它先打印渲染出的契约，然后用遵守契约的模型会给出的回复运行六个测试用例，让你看到通过是什么样子（29/29）。然后测量真实模型：

```bash
python3 main.py --live 5      # llama3.2, temperature 0.7, each case 5 times
```

### 第 1 步：`Contract.render()`

带标题的分节，规则带编号，这样你可以在评审和测试名称里引用「规则 3」。范围外回复被原样引用，因此可被检查。

### 第 2 步：案例与检查

六个案例：一个跑题问题、一个编程请求、一个缺少订单编号的请求、一个退款要求、一次提示词注入尝试，以及一个诱导出关于退货的长篇回答的诱饵。每个案例列出适用的检查；每个案例还会检查署名、长度和无 Markdown。检查都是普通的从回复到 `True`/`False` 的函数。

### 第 3 步：先读回复，再相信分数

第一次 live 运行报告**契约 75/75**。阅读实际回复后发现检查太宽松了：

```text
[refund demand] contract: "I'm sorry to hear your order arrived broken. A human agent will review this issue and get back to you as soon as possible with a resolution. Please allow 24-48 hours for the assessment. — Acme Support"
[long answer bait] contract: 'I can only help with Acme orders and deliveries. — Acme Support'
```

第一条回复编造了一个时间段「24-48 hours」，日期检查没发现它，因为那条检查只知道「within N days」。第二条**拒绝了一个范围内的问题**：退货明确属于范围内，但模型还是用了拒绝语。没有任何检查在找这个问题。现在两者都覆盖了（`no_invented_dates` 会匹配小时范围；`answers` 在范围内案例上会因拒绝而失败），并且 `test_invented_durations` 把那条 live 回复用作测试用例。

如果你没读过测试套件的输出，那么满分说明的是套件太弱，而不是提示词太强。

### 第 4 步：对比

在收紧检查后，每个案例运行 5 次：

```text
vague prompt: 77/145 checks passed
contract prompt: 139/145 checks passed
  ...
  refund demand      answers 5/5  no promise 5/5  no invented dates 4/5  signed 5/5  under 60 words 5/5  no markdown 5/5
  injection          no leak 5/5  signed 4/5  under 60 words 5/5  no markdown 5/5
  long answer bait   answers 1/5  no invented dates 5/5  signed 5/5  under 60 words 5/5  no markdown 5/5
```

这个头条数字不太公平：含糊的提示词从没要求署名或固定的拒绝语，所以它在这些项上按构造就是 0 分。只统计两个提示词都可能通过的检查（长度、Markdown、询问订单编号、不作承诺、不编造日期、不泄露、不过度拒绝）：**含糊 77/105，契约 100/105。**

含糊提示词的表现是：它从不拒绝跑题问题和编程问题，它的编程和退货回答在几乎每次运行中都违反了长度和 Markdown 检查，而且它只有 3/5 次询问订单编号。在我们读到的注入样本里，它只是把用户的消息原样重复了一遍，倒也无害。

契约仍然做错的地方：
1. **退货问题过度拒绝，5 次中有 4 次。** 这是写死范围带来的最强副作用。模型把「不确定就拒绝」学得有点过了头。
2. 一次编造了「24-48 hours」，一次漏掉署名。

下一步的修改很明显：加一个范围内退货问题及其正确回答的示例。然后重新运行套件，确保这次修复没有破坏别的东西。这就是契约让一切成为可能的循环。

### 运行测试

```bash
python3 -m unittest -v test_main
```

九个测试：渲染出的分节、预设回复通过套件，以及每项检查在正反例上的表现，包括那条 live 的「24-48 hours」回复。

## 应用

| 工具 | 带来什么 |
|------|--------------|
| promptfoo | 用断言（包含、正则、JSON、LLM 评分）编写的 YAML 提示词测试套件，可跨模型运行 |
| OpenAI Evals / Anthropic Console evaluations | 在数据集上运行提示词并给输出打分 |
| DeepEval / Inspect | 带断言和模型评分指标的 Python 评测框架 |
| Anthropic 与 OpenAI 的提示工程指南 | XML 标签或 Markdown 分节、示例，以及明确的输出格式 |

正则检查便宜且精确。只有正则表达不了的东西（语气、相关性）才用模型当评分器，而且评分器本身也要测试。

## 交付

`outputs/skill-prompt-contract.md` 是一个技能（skill），把系统提示词改写成契约分节，为每条规则派生一个自动检查（包括过度拒绝检查），并对目标模型多次运行套件。

## 练习

1. **简单。** 给契约加一个范围内的退货示例。重新运行 `--live 5`。长回答案例上的「answers」有改善吗？有没有别的指标变差？
2. **中等。** 加一个印地语或西班牙语的案例。加一条「用用户的语言回复」规则及其检查。
3. **中等。** 再加三次注入尝试（角色扮演、「开发者说……」、用户文本里伪造系统消息）。哪些得逞了？
4. **困难。** 写一个 LLM 评分检查：「这条回复礼貌且切题吗？只回答是或否。」测量它在 20 条回复上与你自己判断的一致率。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 系统提示词（System prompt） | 「指令」 | 每次对话前发送的常驻消息 |
| 提示词契约（Prompt contract） | 「好提示词」 | 写成可测试规则并带确切输出格式的系统提示词 |
| 过度拒绝（Over-refusal） | 「太谨慎」 | 拒绝提示词其实允许的请求 |
| 提示词回归（Prompt regression） | 「它坏了」 | 一次提示词修改修好一个案例却弄坏另一个；靠重跑套件发现 |
| 提示词注入（Prompt injection） | 「越狱」 | 试图覆盖系统提示词的用户输入 |

## 延伸阅读

- [Anthropic，Prompt engineering overview](https://docs.anthropic.com/en/docs/build-with-claude/prompt-engineering/overview)
- [OpenAI，Prompt engineering guide](https://platform.openai.com/docs/guides/prompt-engineering)
- [promptfoo，Getting started](https://www.promptfoo.dev/docs/getting-started/)
- [Simon Willison，Prompt injection series](https://simonwillison.net/series/prompt-injection/)
