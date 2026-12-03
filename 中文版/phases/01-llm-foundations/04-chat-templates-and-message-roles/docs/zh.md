# 聊天模板与消息角色

> 模型从来没看到过一个消息列表。它看到的是一个带有特殊 token 的长字符串，由一段你没写过、但应该去读的模板构建而成。

**Type:** 实践
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 1 · 第 1–3 课
**Time:** 约 40 分钟

## 学习目标

- 解释聊天模板如何把 `system`、`user`、`assistant` 和 `tool` 消息变成单个 token 序列。
- 手工渲染 llama3.2 的模板，并逐 token 对照真实服务器验证。
- 找出工具和工具结果在模板中的位置，以及这对 Agent 意味着什么。
- 使用预填充（prefill）：自己先写下 assistant 回复的开头，以引导格式。

## 问题

阶段 3 反复遇到一个奇怪的现象：llama3.2 调用了一次工具，然后就不再使用工具了。代码没问题，提示词也没问题。第 11 课在一个大多数开发者从不查看的地方找到了原因——**聊天模板**，它只在最后一条用户消息里展示工具。

每个聊天 API 都是这样工作的。你发送 JSON 消息，服务器把它们渲染成一个带特殊 token 的字符串，再喂给模型。模型训练时用的就是这种格式的文本。当渲染做了你没预料到的事（隐藏工具、合并系统消息、重命名角色），模型就会表现「古怪」，而你在 API 这一侧看不出原因。

## 概念

### 角色

| 角色 | 谁写的 | Llama 3 头部 | ChatML |
|------|---------------|----------------|--------|
| system | 你：常驻指令 | `system` | `<\|im_start\|>system` |
| user | 用户（或你的代码） | `user` | `<\|im_start\|>user` |
| assistant | 模型（或其历史） | `assistant` | `<\|im_start\|>assistant` |
| tool | 你的代码：工具的结果 | **`ipython`** | `tool`（因模型而异） |

### 用大白话说 llama3.2 的模板

| 规则 | 后果 |
|------|-------------|
| 固定的系统头部，含「Cutting Knowledge Date: December 2023」，然后拼接所有系统消息 | 多条系统消息变成一条；它们从来不是「轮次」 |
| 有工具时，在系统消息里加两句话 | 模型被告知它可以调用工具 |
| 工具定义**只插入到最后一条用户消息中**，位于一段固定指令之后 | 在工具结果之后，模型看不到工具（阶段 3 · 第 4、11 课） |
| 工具调用渲染成 `{"name": ..., "parameters": ...}` 文本 | 模型把工具调用学成了写 JSON；服务器再把它解析回来 |
| 工具结果使用 `ipython` 角色 | 以 Llama 3 训练时使用的角色命名 |
| 提示词以一个未闭合的 `assistant` 头部结束 | 这就是「生成提示词」：模型从那里继续写 |

### 预填充

因为模型从未闭合的 assistant 头部继续生成，你放在它后面的任何内容都会成为回复的开头。用 `{"city": "` 结束提示词，几乎就能保证输出 JSON。

## 动手构建

```bash
cd code
python3 main.py
```

```text
---- llama 3 ----
<|start_header_id|>system<|end_header_id|>

Cutting Knowledge Date: December 2023

You are terse. Answer in at most five words.<|eot_id|><|start_header_id|>user<|end_header_id|>

What is the capital of Australia?<|eot_id|><|start_header_id|>assistant<|end_header_id|>

Canberra.<|eot_id|><|start_header_id|>user<|end_header_id|>

And of New Zealand?<|eot_id|><|start_header_id|>assistant<|end_header_id|>
```

同一段对话用 ChatML 则使用 `<|im_start|>role` 和 `<|im_end|>`。思路相同，标记不同，而模型只能与其训练时所用的标记正常配合。

### 第 1 步：`render_llama3`

它逐行遵循 Ollama 为 llama3.2 提供的模板（可以用 `ollama show llama3.2 --template` 自己查看）：系统头部、拼接起来的系统消息、工具前言，然后是每一轮。最后一条用户（或工具）消息以一个未闭合的 assistant 头部结束。较早的 assistant 轮次用 `<|eot_id|>` 闭合；如果你发送了最后一条，它保持未闭合。

### 第 2 步：工具调用与工具结果

assistant 的工具调用渲染成文本 `{"name": "lookup", "parameters": {"topic":"K2 height"}}`，工具结果渲染成一个 `ipython` 轮次。看看 `main.py` 打印的第三个渲染结果，那是工具结果之后的一段对话：工具列表在其中无处可寻。模板只在*最后*一条消息是用户消息时才插入工具。

### 第 3 步：对照真实服务器验证

```bash
python3 main.py --live
```

对每段对话，live 模式把消息发给 Ollama 的 `/api/chat`，并把*我们*渲染的字符串以原始模式发给 `/api/generate`（不应用模板）。如果渲染完全准确，token 计数和输出就会一致：

```text
system + user          tokens chat=  43 ours=  43 MATCH
                       chat: 'Canberra.'
                       ours: 'Canberra.'
multi-turn             tokens chat=  61 ours=  61 MATCH
                       chat: 'Wellington.'
                       ours: 'Wellington.'
user + tools           tokens chat= 153 ours= 159 DIFFERENT
                       chat: '[{"arguments":{"topic":"K2"},"index":0,"name":"lookup"}]'
                       ours: '{"name": "lookup", "parameters": {"topic": "K2 height"}}'
after a tool result    tokens chat=  93 ours=  93 MATCH
                       chat: 'The height of Mount K2, the second-highest mountain in the world, is 8'
                       ours: 'The height of Mount K2, the second-highest mountain in the world, is 8'
```

四个中有三个完全一致，包括工具结果之后的对话。模型的输出也完全相同，这是最有力的证据：输入 token 相同，输出 token 也相同。

工具那个例子差了 6 个 token。模板对每个工具只写了 `{{ . }}`，而工具定义的实际格式化发生在 Ollama 的 Go 代码里。我们尝试了八种看似合理的序列化方式（字段顺序、带或不带描述或 `required`、紧凑与带空格），没有一种恰好得到 153。所以模板文件并不是全部：服务器会在输入到达模板之前对它做转换。因为提示词不同，输出也不同：服务器版本要求 `"K2"`，我们的要求 `"K2 height"`。（还要注意，`/api/chat` 把模型的 JSON 文本又解析回了结构化的工具调用。）

### 第 4 步：预填充

```text
prefilled the reply with '{"city": "' -> model continued: 'Tokyo"}'
```

模型只补上了 JSON 剩下的部分。Anthropic 的 API 直接支持预填充（用一条不完整的 `assistant` 消息结束你的消息列表）。OpenAI 风格的 API 通常做不到，但本地服务器的原始模式可以。

### 运行测试

```bash
python3 -m unittest -v test_main
```

八个测试：系统头部与生成提示词、合并的系统消息、已闭合的历史轮次、工具只出现在最后一条用户消息、工具结果之后无工具、工具前言、Go 风格的紧凑 JSON，以及 ChatML。

## 应用

| 位置 | 如何查看模板 |
|-------|-------------------------|
| Ollama | `ollama show <model> --template`，或 `/api/show` |
| Hugging Face | `tokenizer.apply_chat_template(messages, tools=..., tokenize=False)` |
| vLLM / llama.cpp | 模型在 `tokenizer_config.json` 中的 `chat_template`（Jinja），或用 `--chat-template` 覆盖 |
| 托管 API（OpenAI、Anthropic） | 不可见；你只能看到自己的 token 计数 |

用开源模型时，你可以打印模型收到的确切字符串。每往 Agent 里放一个模型，就打印一次。

## 交付

`outputs/skill-template-inspector.md` 是一个技能（skill），用于打印并阅读模型的聊天模板，检查系统消息、工具、工具调用和工具结果最终落在哪里，并标记与 Agent 相关的意外情况，比如第一个工具结果之后工具就消失了。

## 练习

1. **简单。** 向 `/api/chat` 和我们的渲染器各发送两条系统消息。确认 token 计数仍然一致。
2. **中等。** 在模板层面实现阶段 3 · 第 4 课的 `keep_tools_visible` 变通方案：每一轮都把工具列表渲染进最后一条用户消息。用 `--live` 验证工具结果之后确实出现了工具。
3. **中等。** 用预填充强制进行分类：用 `Category: ` 结束提示词，并把输出限制为 3 个 token。与阶段 3 · 第 9 课的 `choose()` 比较准确率。
4. **困难。** 找出 Ollama 使用的确切工具序列化方式（阅读 Ollama 源码中的 `api/types.go`），让「user + tools」这一例也匹配。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 聊天模板（Chat template） | 「提示词格式」 | 把消息和工具渲染成模型读取的单个字符串的代码 |
| 特殊 token（Special tokens） | 「控制 token」 | 像 `<\|eot_id\|>` 这样标记轮次和角色的词表条目 |
| 生成提示词（Generation prompt） | 「assistant 头部」 | 末尾未闭合的 assistant 头部，让模型以 assistant 身份继续 |
| 预填充（Prefill） | 「替它把话说一半」 | 自己写出 assistant 回复的开头 |
| 原始模式（Raw mode） | 「不用模板」 | 直接把预先渲染好的字符串发给模型 |

## 延伸阅读

- [Hugging Face，Chat templates](https://huggingface.co/docs/transformers/main/en/chat_templating)
- [Meta，Llama 3.2 prompt format](https://www.llama.com/docs/model-cards-and-prompt-formats/llama3_2/)
- [Ollama，Modelfile `TEMPLATE`](https://github.com/ollama/ollama/blob/main/docs/modelfile.md#template)
- [Anthropic，Prefill Claude's response](https://docs.anthropic.com/en/docs/build-with-claude/prompt-engineering/prefill-claudes-response)
