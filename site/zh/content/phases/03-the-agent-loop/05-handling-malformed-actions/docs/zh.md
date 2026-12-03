# 处理格式错误的动作

> 修复那些不会改变含义的问题。其余的用一个明确说明该发什么的错误来拒绝。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 3 · 第 1–4 课
**Time:** 约 40 分钟

## 学习目标

- 对模型的工具调用可能出现格式错误的方式分类：JSON 损坏、结构不对、参数缺失或多余、类型错误、枚举值非法、未知工具，以及写成文本的调用。
- 实现一个修复层，只修复无损的问题（代码围栏、尾部文本、尾随逗号、Python 风格的引号、数字字符串），绝不把模型输出当代码运行。
- 根据工具的 JSON Schema 校验参数，并把每一次拒绝都变成模型可以据此行动的错误消息。
- 测量真实模型实际发送了什么，而不是猜测。

## 问题所在

第 1 课把每一次工具失败都当作观察，这让循环得以继续。但「error: invalid arguments」是一条很单薄的观察。是哪个参数？它应该长什么样？而且有些失败本不该是失败：`{"topic": "K2 height"}` 被包在 Markdown 代码围栏里，是一个完全清楚的请求。

有两种方式会把它搞砸。太严格，你就会弹回那些明显没问题的调用，烧掉步数和 token。太宽松，你就会把一次调用「修」成模型本不是那个意思的东西：猜 `look_up` 就是 `lookup`，丢掉一个你不认识的参数，把 `"about 8611"` 四舍五入成 `8611`。一个靠猜测的宽松解析器，是 bug 生成器。

本课划出这条界线，然后测量真实模型的调用到底落在哪一边。

## 核心概念

### 格式错误目录

| 问题 | 示例 | 可无损修复？ | 我们的做法 |
|---------|---------|------------------|------------|
| 代码围栏 | ` ```json {"topic": "K2"} ``` ` | 是 | 剥离后运行 |
| 前缀或后缀文本 | `Sure: {"topic": "K2"} I will now…` | 是 | 取第一个 JSON 对象 |
| 尾随逗号 | `{"topic": "K2",}` | 是 | 移除它 |
| Python 字面量 | `{'topic': 'K2', 'exact': True}` | 是 | `ast.literal_eval`，它从不运行代码 |
| 数字写成字符串 | 对 `number` 传 `{"value": "8611"}` | 是，若能精确解析 | 强制转换 |
| 不是 JSON | `topic=K2` | 否 | 带示例拒绝 |
| 结构不对 | `["K2"]` | 否 | 拒绝：必须是对象 |
| 参数缺失 | 没有 `unit_from` | 否 | 拒绝，并点名该参数 |
| 参数多余 | `"lang": "en"` | 否（它可能携带含义） | 拒绝，列出允许的参数 |
| 枚举值非法 | `"unit_from": "metres"` | 否 | 拒绝，列出合法值 |
| 工具名近似 | `look_up` | 否 | 拒绝并提示「Did you mean 'lookup'?」 |
| 捏造的工具 | `Evaluate` | 否 | 拒绝并附上工具列表 |
| 写成文本的调用 | `content` 中的 `{"name": "lookup", "parameters": {…}}` | 是，若能解析 | 重写为真实工具调用 |

经验法则：**如果两个人会一致同意模型的意思，就修复；否则，就询问。**

### 拒绝就是指令

拒绝是模型在运行中得到的唯一教学信号。对比一下：

```text
error: invalid arguments
error: invalid arguments for convert: 'unit_from' must be one of ['m', 'ft', 'km', 'mi'], got 'metres'.
       Example: {"value": 100, "unit_from": "m", "unit_to": "ft"}
```

第二条点名了参数、允许的值，并展示了一次有效调用。

## 动手构建

```bash
cd code
python3 main.py
```

```text
valid call            [-                           ] run lookup({"topic": "K2 height"})
code fence            [code_fence                  ] run lookup({"topic": "K2 height"})
trailing text         [trailing_text               ] run lookup({"topic": "K2 height"})
trailing comma        [trailing_comma              ] run lookup({"topic": "K2 height"})
single quotes         [python_literal              ] run lookup({"topic": "K2 height"})
number as string      [coerced                     ] run convert({"value": 8611.0, "unit_from": "m", "unit_to": "ft"})
not JSON at all       [bad_json                    ] error: arguments are not valid JSON. Send arguments as a JSON object, …
array, not object     [schema                      ] error: invalid arguments for lookup: arguments must be a JSON object, …
missing argument      [schema                      ] error: invalid arguments for convert: missing required argument 'unit_from'. …
extra argument        [schema                      ] error: invalid arguments for lookup: unexpected argument 'lang'; …
bad enum value        [schema                      ] error: invalid arguments for convert: 'unit_from' must be one of […], …
near-miss tool name   [unknown_tool                ] error: unknown tool 'look_up'. Did you mean 'lookup'? …
invented tool         [unknown_tool                ] error: unknown tool 'Evaluate'. Available: ['calculator', 'convert', 'lookup']
```

### 第 1 步：`repair_json`

它先尝试严格的 `json.loads`，所以格式良好的调用不花任何代价。然后依次：剥离代码围栏、跳过前缀文本、只解码第一个 JSON 值（`raw_decode`）、移除尾随逗号，最后对单引号和 `True`/`None` 尝试 `ast.literal_eval`。`literal_eval` 只接受字面量；`__import__('os')` 会被拒绝，测试会检查这一点。每次修复都会被记录下来，这样你能看到模型多久需要它一次。

### 第 2 步：`validate`

一个小型 JSON Schema 子集：`required`、`properties`、`additionalProperties: false`、`type` 和 `enum`。强制转换刻意做得很窄：`"8611"` 变成 `8611.0`，但 `"about 8611"` 被拒绝，而且即使 Python 认为 `bool` 是 `int`，`True` 也不是数字。

### 第 3 步：`check_call` 与循环

`check_call` 把两者结合起来，要么返回可运行的参数，要么返回一个点名问题并附上示例调用的错误。对于未知工具，`difflib` 会建议最接近的名字。这只是提示，绝不自动重命名。

在循环中，写成文本的调用会被**挽救**：重写为一条带 id 的真正 `tool_calls` 条目，这样历史对下一次请求仍然格式良好。一个纠正预算（`max_corrections`）会阻止不断发送垃圾的模型。

### 第 4 步：测量真实模型

```bash
python3 main.py --survey 5      # 4 tasks x 5 runs against llama3.2, temperature 0.8
```

在撰写本课时 `llama3.2` 发送的内容：

```text
20 runs, 20 tool calls (0 of them rescued from text)
     2  valid as sent
     5  repaired, then run
    13  rejected
why calls were rejected (one call can have several problems):
    14  schema: unexpected argument X
     4  schema: X must be one of [X, X, X, X]
     3  schema: X must be number
     1  schema: X must be string
stop reasons: {'final_answer': 20}
```

20 次调用中只有 2 次按原样有效。查看调用本身说明了原因：

```text
How tall is K2 in feet?      lookup {"topic":"K2 height","unit_from":"feet"}
Convert 42.195 km to miles.  convert {"value":"42.195","unit_from":"km","unit_to":"mi"}
What is 17% of 2,340?        calculator {"expression":"{\"type\":\"string\",\"value\":\"(2340 * 0.17)\"}"}
```

1. **参数在工具之间串味。** `unit_from` 属于 `convert`，但模型把它放到了 `lookup` 上。小型模型同时看到所有 schema，会把它们弄混。每步减少工具数量（第 9 课）会有帮助。
2. **数字以字符串形式到达。** 全部 5 次修复都是 `"42.195"` 式的转换。光是这项修复就让能运行的调用增加了两倍多（2 → 7）。
3. **模型把 schema 格式回显进了计算器的表达式。**
4. **它从不重试。** 每次运行都以 `final_answer` 结束。被拒绝后，`llama3.2` 改为凭记忆作答，而不是修正它的调用。我们的错误消息具体而正确，它仍然没有使用它们。

最后这一点才是重要的。好的错误消息是必要的，但模型是否据此行动，取决于模型本身以及它能看到什么。第 11 课在这里发现了一个可能的原因：`llama3.2` 的聊天模板只在最后一条 *user* 消息旁显示工具定义，所以在工具结果之后，模型不再看到任何工具。强大的托管模型通常会在下一轮修正调用。练习 2 测试了另一个思路。

### 运行测试

```bash
python3 -m unittest -v test_main
```

十二个测试：每一项修复、`literal_eval` 安全检查、转换限制、全部 13 个目录案例的预期结果、近似提示、文本调用挽救后历史格式良好，以及纠正预算。

## 实际应用

| 工具 | 它对格式错误调用做了什么 |
|------|-----------------------------------|
| OpenAI / Anthropic 严格工具 schema | 约束解码：API 保证参数匹配 schema，因此上表大多数情况不会发生 |
| Ollama `format` / llama.cpp 语法 | 对本地模型同理，使用 JSON Schema 或 GBNF 语法 |
| Pydantic `model_validate_json` | 带可读错误的校验；把 `e.errors()` 反馈给模型 |
| Instructor | 把模型调用包装成校验 → 反馈错误 → 重试 |
| `json-repair`（PyPI） | 激进的 JSON 修复。有用，但它猜测得比本课允许的更多 |

当你的服务提供方支持时，约束解码是最好的修复。无论如何都要保留校验层：schema 无法表达每一条规则（「金额不得超过订单总额」），而且你会换模型。

## 交付成果

`outputs/skill-tool-call-hardening.md` 是一份技能，它按上面的目录审查项目的工具调用处理，添加带具体错误的修复与校验层，并添加一个测量你所用模型格式错误情况的调查脚本。

## 练习

1. **简单。** 添加 `integer` 转换：对 `integer` 参数，`"3"` 变成 `3`，但 `"3.5"` 被拒绝。各加一个测试。
2. **中等。** 添加一个策略选项，丢弃意料之外的参数，并在观察中说明（`note: ignored unknown argument 'unit_from'`）。重新运行调查。有更多运行以有工具依据的答案结束吗？在 K2 的例子里，丢弃是无损的吗？
3. **中等。** 只传与任务相关的工具（例如算术题不传 `convert`）。参数串味会减少吗？
4. **困难。** 用 Ollama 的 `format` 参数（JSON Schema）约束一个 ReAct 风格的调用（第 2 课）。把它的格式错误率与原生工具调用调查对比。

## 关键术语

| 术语 | 人们怎么说 | 它实际的含义 |
|------|-----------------|------------------------|
| 格式错误的动作（Malformed action） | 「坏的工具调用」 | 一个无法按原样运行的工具请求：坏的 JSON、错误的参数、未知工具 |
| 无损修复（Lossless repair） | 「修 JSON」 | 所有人都同意保留模型意图的改动，比如剥离代码围栏 |
| 强制转换（Coercion） | 「类型转换」 | 当 schema 要求数字且字符串能精确解析时，把 `"8611"` 转成 `8611` |
| 挽救（Rescue） | 「解析文本」 | 把写在 `content` 里的工具调用变成真正的 `tool_calls` 条目 |
| 约束解码（Constrained decoding） | 「结构化输出」 | 让模型的采样器无法产生违反 schema 或语法的输出 |

## 延伸阅读

- [JSON Schema 参考](https://json-schema.org/understanding-json-schema/reference)
- [OpenAI，结构化输出与严格函数调用](https://platform.openai.com/docs/guides/structured-outputs)
- [Anthropic，工具使用：如何实现工具使用](https://docs.anthropic.com/en/docs/agents-and-tools/tool-use/implement-tool-use)
- [Ollama，结构化输出](https://ollama.com/blog/structured-outputs)
- [Python 文档，`ast.literal_eval`](https://docs.python.org/3/library/ast.html#ast.literal_eval)
