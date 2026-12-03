# Token 与上下文窗口

> 模型读的不是字符或单词，而是 token。你会遇到的每一个限制和每一项价格，都是按 token 计算的。

**Type:** 实践
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 1 · 第 1 课
**Time:** 约 50 分钟

## 学习目标

- 解释什么是 token，并实现字节级字节对编码（byte-pair encoding，BPE）：训练、编码和解码。
- 解释为什么真正的分词器会先把文本切成单词大小的块，再进行合并。
- 用真实的分词器测量不同类型文本（散文、代码、JSON、数字、其他文字、emoji）各要花多少 token。
- 为上下文窗口做预算：固定开销、预留输出，以及还能放下多少历史内容。

## 问题

「上下文窗口是 128K」听起来很充裕，直到 Agent 的一次运行被工具结果填满。那时你才会以惨痛的方式明白 token 是什么：4,000 个字符的报告只有 1,000 个 token，JSON 比你猜的要多，同一个问题用印地语写的成本是英语的三倍。

阶段 0 · 第 3 课展示过本地服务器如何悄悄截断提示词以塞进窗口。要避免这种情况，你需要知道 token 是什么以及如何计数。

## 概念

### token 是学习出来的字节块

分词器有一个固定的词表，通常是 3.2 万到 20 万条。每条都是一个字节序列：一个完整的常见单词（" agent"）、一个较罕见单词的一部分（"un"）、标点符号，或者单个字节。文本会被切成词表允许的最长片段，模型看到的是一个整数 id 列表。

### 字节对编码

| 步骤 | 发生什么 |
|------|--------------|
| 起点 | 每个字节（0–255）都是一个 token，因此任何文本都能被编码 |
| 计数 | 在训练文本中找出出现频率最高的一对相邻 token |
| 合并 | 把这一对做成一个新 token，并在所有地方替换它 |
| 重复 | 直到词表达到目标大小 |
| 编码新文本 | 按学习到的顺序应用学到的合并规则 |

训练数据中的高频序列会变成单个 token。罕见的则保持为多个片段。分词器很少见到的文字会退化成接近一字节一个 token，而许多文字在 UTF-8 中每个字符占 2–4 字节。

### 预分词

没有规则的话，BPE 会跨单词合并，在重复性数据上甚至会把整句话学成单个 token。（本课的第一版草稿正是如此。）真正的分词器会先用正则把文本切成块：单词连同其前导空格、连续的标点、最多三位的数字组。合并只在一个块内部发生。

### 窗口是共享的

| 占用空间的东西 | 说明 |
|-------------|-------|
| 系统提示词 | 每次调用 |
| 工具定义 | 每次提供工具的调用 |
| 历史 | 每一步都在增长 |
| 输出 | 预留：输入 + 输出必须一起放得下 |

![使用 llama3.2 分词器时六类文本每个 token 对应的字符数、我们的 BPE 如何切分一个见过的短语和一个没见过的词，以及由系统提示词、工具定义、不断增长的历史和预留输出共享的一个上下文窗口](assets/context-window.svg)

## 动手构建

```bash
cd code
python3 main.py
```

```text
trained 118 merges on 837 characters
first merges: [' t', ' a', 'he', ' the', 'oo', ' m', 'on', 'es', ' i', ' r']
later merges: [' grow', ' grows', ' of', ' A', 'or', ' arg', ' argu', ' argume', ' argument', ' arguments']
'the agent calls a tool' -> ['t', 'he', ' agent', ' call', 's', ' a', ' tool']
'unbelievable' -> ['un', 'b', 'e', 'l', 'i', 'e', 'v', 'a', 'b', 'l', 'e']
```

分词器学到了 " the"、" agent"、" tool"，并通过一次次合并学到 " argument" → " arguments"。"unbelievable" 从未出现在训练中，所以它几乎拆成了单个字母。

### 第 1 步：`train`

`chunks()` 用预分词正则切分语料。每个不同的块是一个带计数的字节元组。每一轮统计所有块中相邻 token 对的计数（按块出现频率加权），把最频繁的一对合并成一个新 id，当最佳组合只出现一次时提前停止。

### 第 2 步：`encode` 与 `decode`

`encode` 把新文本切成块，并在每个块内反复应用最早学到的匹配合并规则。`decode` 把 id 映射回字节并拼接起来。往返测试覆盖散文、印地语、emoji、重音符号、制表符和空字符串：字节级 BPE 能编码任何东西，因为每个字节都在词表里。

### 第 3 步：用真实分词器比较各类文本

```bash
python3 main.py --live
```

live 模式通过 Ollama 的原始模式（raw mode）用 llama3.2 自己的分词器计数（没有聊天模板，因此计数是文本加上一个文本起始 token，我们会测量并减去它）：

```text
kind           chars bytes  our BPE chars/tok  llama3.2  chars/tok
English prose     68    68       24      2.83        13      5.23
Python code       48    48       37      1.30        18      2.67
JSON              68    68       61      1.11        23      2.96
Numbers           36    36       36      1.00        21      1.71
Hindi             61   157      157      0.39        34      1.79
Emoji              5    19       19      0.26        14      0.36
```

这些真实数字说明了什么：

1. **英语散文最便宜**：大约每 token 5 个字符。「每 token 4 个字符」的经验法则针对英语，即便如此也很粗糙（阶段 0 · 第 3 课在一段更长的文本上测得 5.26）。
2. **代码和 JSON 每字符的成本大约是它的两倍。** 花括号、引号和缩进也是 token。工具调用和工具结果都是 JSON，所以 Agent 的大部分上下文都按这个费率付费。
3. **数字很贵。**「1,234,567」会按数字组拆成好几个 token。这也是模型不擅长算术的原因之一（第 10 课）。
4. **印地语每字符的成本约为英语的 3 倍**，而同样的含义通常需要相近数量的字符。你的 Agent 的非英语用户会更快地填满窗口，并支付更多费用。
5. **五个 emoji 占了 14 个 token。**

我们这个玩具分词器只在 837 个字符的英语上训练过，各方面都更差：150 条词表对 llama3.2 的约 128,000 条。遇到没学过的东西，两者都会退化为按字节处理。

### 第 4 步：为窗口做预算

```text
window budget, 8,192 tokens: {'fixed': 2524, 'history_total': 10000, 'kept_messages': 14, 'dropped_messages': 11, 'free': 68}
```

`budget()` 先减去固定开销（系统提示词、工具定义、预留输出），然后按从新到旧保留历史消息，直到下一条放不下。在固定开销为 600 + 900 + 1,024 token 的情况下，25 条历史消息中只有 14 条放得下。阶段 4 会讲如何处理其余 11 条。

### 运行测试

```bash
python3 -m unittest -v test_main
```

八个测试：任意文本的往返、训练文本上的压缩、合并步骤、合并永不跨块、未见文字的字节回退、词表下限，以及窗口预算。

## 应用

| 工具 | 用途 |
|------|---------------|
| `tiktoken` | OpenAI 的快速 BPE 分词器；发送前先数 token |
| Hugging Face `tokenizers` / `AutoTokenizer` | Llama、Qwen、Mistral 等开源模型的精确分词器 |
| Anthropic `count_tokens` 端点 | Claude 的精确输入 token 计数，包含工具和图片 |
| Ollama 原始模式 / `prompt_eval_count` | 本地模型的精确计数，如本课所示 |

只要有可能，就用模型自己的分词器来计数。估算只适合粗略规划。

## 交付

`outputs/skill-token-budget-check.md` 是一个技能（skill），用于估算 Agent 的上下文去向（系统、工具、历史、工具结果、预留输出），用模型的真实分词器测量，并标记每字符成本异常高的内容。

## 练习

1. **简单。** 加入你自己语言的一份样本，用 `--live` 测量。它的成本是英语的几倍？
2. **中等。** 不做预分词，直接在语料上训练（把旧算法用在原始字节列表上）。打印学到的 10 个最长 token。哪里出了问题？
3. **中等。** 把同一份工具结果分别作为美化打印的 JSON、压缩的 JSON 和纯文本表格进行比较。用真实 token 衡量，哪种最便宜？
4. **困难。** 在更大的英语文本（一本公版书）上用 1,000 的词表训练。画出 chars/token 随词表大小变化的曲线。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| Token | 「一个词」 | 词表中的一条：一个学到的字节序列，通常是一个带前导空格的词片 |
| BPE | 「分词器」 | 字节对编码：通过反复合并最频繁的相邻对来构建词表 |
| 预分词（Pre-tokenization） | 「切分」 | 在 BPE 之前把文本切成单词大小的块，使合并只发生在词内 |
| 上下文窗口（Context window） | 「记忆」 | 一次调用中输入加输出的最大 token 数 |
| BOS token | 「起始 token」 | 标记文本开头的特殊 token；会被计数但不可见 |

## 延伸阅读

- [Sennrich 等，*Neural Machine Translation of Rare Words with Subword Units*（2016）](https://arxiv.org/abs/1508.07909)
- [Andrej Karpathy，*Let's build the GPT Tokenizer* 与 minbpe](https://github.com/karpathy/minbpe)
- [OpenAI tiktoken](https://github.com/openai/tiktoken)
- [Petrov 等，*Language Model Tokenizers Introduce Unfairness Between Languages*（2023）](https://arxiv.org/abs/2305.15425)
