# 结构化输出与 JSON 模式

> 好好请求 JSON 在大多数时候管用。Agent 需要它每次都管用，所以让服务器强制约束形态，而含义你自己检查。

**Type:** 实践
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 1 · 第 1–5 课
**Time:** 约 50 分钟

## 学习目标

- 比较从模型获取 JSON 的三种方式：仅靠提示词、JSON 模式，以及 Schema 约束输出。
- 从用散文或代码围栏包裹 JSON 的回复中提取 JSON，并用 JSON Schema 校验它。
- 在同一任务上测量每种方法：严格解析率、Schema 有效性和字段正确率。
- 了解限制：服务器只支持 JSON Schema 的一部分，而且没有任何模式能让*值*变正确。

## 问题

Agent 把模型输出变成行动：工具的参数、路由决策、数据库中的一条记录。所有这些都需要结构化数据，通常是 JSON，而且你的代码无需人工查看就能解析。

在提示词里要求 JSON 会得到 JSON……可能是包在代码围栏里，或者前面有「这是 JSON：」，或者在你列出四个允许值之后给出 `"issue": "none"`，或者因为触达 `max_tokens` 而在对象中间被截断（第 1 课）。百分之一的错误解析就是百分之一的 Agent 运行崩溃。

## 概念

### 三层强制约束

| 模式 | 方式 | 保证 | 不保证 |
|------|-----|------------|-------------------|
| 仅提示词 | 「只用 JSON 回复」 | 什么也不保证 | 语法、形态、值 |
| JSON 模式 | `format: "json"`（Ollama）、`response_format: {"type": "json_object"}`（OpenAI） | 语法有效的 JSON | 正确的键、类型或值 |
| Schema 模式 | `format: <schema>`（Ollama）、`response_format: {"type": "json_schema", ...}`（OpenAI） | 符合你的 Schema 的 JSON | 值是*真的* |

Schema 模式通过**约束解码**工作：每一步服务器只允许那些能让输出继续符合 Schema 的 token（相当于第 3 课的采样去掉了被禁止的 token）。如果 Schema 说 `enum: [damaged, late, wrong_item, other]`，模型根本写不出 `"issue": "none"`。

### 无论如何都要校验

你仍然要在自己这一侧校验，因为：
- 各服务商支持不同的 JSON Schema 子集，
- 你可能切换到没有 Schema 模式的模型或端点，
- 被截断的回复在任何模式下都是无效的。

## 动手构建

```bash
cd code
python3 main.py
```

```text
clean       strict=True  parsed=True  valid=True  fields=4/4  []
chatty      strict=False parsed=True  valid=True  fields=4/4  []
wrong enum  strict=True  parsed=True  valid=False fields=2/4  ["'issue' must be one of ['damaged', 'late', 'wrong_item', 'other'], got 'delayed'", "'wants_refund' should be boolean, got str"]
bad id      strict=True  parsed=True  valid=False fields=3/4  ["'order_id' must match ^A-[0-9]{4}$, got '2044'", "unexpected 'mood'"]
truncated   strict=False parsed=False valid=False fields=0/4  ['no JSON object found']
```

同一封邮件的五条回复，展示了 JSON 出错的四种方式。

### 第 1 步：任务与 Schema

从六封有已知正确答案的客户邮件中抽取 `name`、`order_id`（`A-1234` 或 `null`）、`issue`（四个值之一）和 `wants_refund`（布尔值）。Schema 使用了 `required`、`additionalProperties: false`、类型列表（`["string", "null"]`）、`enum` 和 `pattern`。

### 第 2 步：`extract_json`

先严格 `json.loads`。如果失败：取代码围栏里的内容（带或不带 `json` 标记），然后在任何位置找到的第一个 `{...}` 对象，使用 `raw_decode` 以便忽略尾部文本。它从不修复损坏的 JSON；那是第 7 课的事。

### 第 3 步：`validate`

一个针对这里所用 Schema 特性的小型校验器。它返回具体错误的列表（「'order_id' must match ^A-[0-9]{4}$, got '2044'」），你可以把这些反馈给模型让它重试。它处理了一个 Python 陷阱：`True` 在 Python 中是 `int`，所以布尔值绝不能当作字符串或数字通过，反之亦然。

### 第 4 步：测量三种模式

```bash
python3 main.py --live 3       # 6 emails x 3 runs per mode, llama3.2, temperature 0.7
```

```text
mode     strict JSON extractable schema-valid fields right
prompt          5/18       18/18        15/18       65/72
         e.g. '``` {   "name": "Tom",   "order_id": "A-2044",   "issue": "late",   "wants_refund": true } ```'
json           18/18       18/18        15/18       66/72
         e.g. '{"name": "Tom", "order_id": "A-2044", "issue": "late", "wants_refund": true}'
schema         18/18       18/18        18/18       71/72
         e.g. '{"name": "Tom", "order_id": "A-2044", "issue": "late", "wants_refund": true}'
```

1. **仅提示词：18 条回复中有 13 条不是严格 JSON**，大多是 JSON 被包在代码围栏里。`extract_json` 把它们全恢复了，所以「可提取」是 18/18，但直接调用 `json.loads` 的代码有 72% 的概率会失败。
2. **JSON 模式修好了语法，没修好形态。** 18 条全部严格解析成功，但仍有 3 条不符合 Schema。在后续一次运行中统计这些错误：每一条都是产品相关问题（Sofia 的邮件）上 `issue` 被设为 `"none"` 或 `null`，而答案应该是 `"other"`。
3. **Schema 模式：18/18 有效**，字段正确率也是最高的（71/72）。
4. **剩下的错误关乎含义。** 在每种模式下，模型都说 Tom 的 `wants_refund: true`，但他的邮件写的是「只要告诉我什么时候到就行」。Schema 允许 `true`，所以约束解码帮不上忙。把值弄对仍然是模型的任务，而检查它们是你的任务（第 7 课）。

### 第 5 步：Schema 模式有局限，而且可能很难看

Schema 的第一版用了模式 `^A-\d{4}$`。用了它之后，每个 Schema 模式请求都失败：

```text
500 {"error":"model runner has unexpectedly stopped, this may be due to resource limitations or an internal error, check ollama server logs for details"}
```

这不是校验错误：Ollama 0.15.1 的模型运行器崩溃了。测试变体后定位到了原因：`^A-[0-9]{4}$` 可用，`\d` 会让运行器崩溃，而不带锚点的 `A-[0-9]{4}` 会因为「invalid JSON schema in format」被拒绝。每个服务商只实现 JSON Schema 的一个子集（formats、patterns、`anyOf`、递归和字符串长度各不相同），而失败可能表现为清晰的错误、崩溃，或者一条被悄悄忽略的约束。用你确切的 Schema 在你确切的服务器上测试，并保留客户端校验。

### 运行测试

```bash
python3 -m unittest -v test_main
```

八个测试：从严格、围栏、无标记围栏和内嵌 JSON 中提取；截断和缺失 JSON；标准答案通过校验；具体错误消息；`null` 只在声明处允许（包括 live 的 `issue: null`）；布尔 / 字符串混淆；缺失键；以及评分。

## 应用

| 服务商 / 库 | Schema 约束输出 |
|--------------------|---------------------------|
| OpenAI | `response_format: {"type": "json_schema", "json_schema": {..., "strict": true}}`；严格工具也一样 |
| Anthropic | 带 `input_schema` 的工具使用（较新模型还支持结构化输出） |
| Ollama | 在 `/api/chat` 和 `/api/generate` 上用 `format: <JSON Schema>` |
| vLLM / llama.cpp | 用 JSON Schema、正则或语法（GBNF）做引导解码 |
| Pydantic + Instructor / Outlines | 从 Python 类构建 Schema；校验并重试；为本地模型做约束生成 |

## 交付

`outputs/skill-structured-output.md` 是一个技能（skill），选择服务商支持的最强结构化输出模式，编写 Schema，检查它在那个服务器上确实有效，并添加带具体错误消息的客户端提取与校验。

## 练习

1. **简单。** 在 Schema 模式下把 `max_tokens` 设为 15。回复长什么样，`score()` 会怎么说？
2. **中等。** 给 Schema 加上 `"confidence": {"type": "number"}`。模型给出的置信度与它的错误（Tom 的退款）对得上吗？
3. **中等。** 在温度 0 下运行三种模式。哪些差异缩小了，哪些仍在？
4. **困难。** 只针对 `issue` 字段实现一个微型约束解码器：用第 4 课的原始模式，预填充到 `"issue": "` 之前的所有内容，然后选择其 token 的总 logprob 最高的枚举值（第 1 课）。与 Schema 模式比较。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| JSON 模式 | 「强制 JSON」 | 服务器保证语法有效的 JSON，不保证特定形态 |
| 结构化输出 | 「Schema 模式」 | 约束生成使输出符合某个 JSON Schema |
| 约束解码 | 「语法采样」 | 每一步去掉会破坏 Schema 或语法的 token |
| Schema 有效 | 「正确的 JSON」 | 符合 Schema 的键、类型、枚举和模式；不涉及真实性 |
| 字段正确率 | 「答对了」 | 每个抽取出的值等于已知正确答案 |

## 延伸阅读

- [OpenAI，Structured Outputs](https://platform.openai.com/docs/guides/structured-outputs)
- [Ollama，Structured outputs](https://ollama.com/blog/structured-outputs)
- [JSON Schema，Understanding JSON Schema](https://json-schema.org/understanding-json-schema/)
- [Willard & Louf，*Efficient Guided Generation for Large Language Models*（2023），Outlines 论文](https://arxiv.org/abs/2307.09702)
