# 从第一性原理理解工具 schema

> 模型看不到你的函数。它看到的是一个名称、一句话和一个 JSON Schema。把这三样写好，大多数工具调用 bug 就不会发生。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 2 · 课程 1（文本输入，文本输出：局限）
**Time:** 约 50 分钟

## 学习目标

- 准确说明当你"给它一个工具"时模型收到的是什么，以及为什么描述与代码同样重要。
- 从一个带类型的 Python 函数生成 JSON Schema，包括枚举、可选参数、默认值和数组。
- 在运行任何东西之前，根据 schema 校验模型的参数，并返回模型能够修复的错误。
- 用 OpenAI（`function.parameters`）和 Anthropic（`input_schema`）两种格式输出同一个工具。

## 问题所在

你已经上线了一个 LLM 应用。你添加了一个 `search_flights` 工具，一天之内日志里就出现了这样的调用：

```json
{"origin": "Bangalore", "date": "next friday", "cabin": "first", "seat": "aisle"}
```

这次调用用了城市名而不是机场代码，没有目的地，用了你的 API 不接受的日期格式，一个你们不卖的舱位等级，以及一个根本不存在的参数。这些都不是模型"笨"。它尽可能填好了你给它的 schema。如果 schema 含糊，调用就含糊。如果你从不检查调用，最终就是你的后端在做校验，并返回一个不透明的 500。

解决办法分两半。把 schema 写好，让模型不容易出错；校验每一次调用，这样当它出错时，它能学到原因。

## 概念

### 模型实际看到的是什么

每个提供商都会向模型发送类似这样的东西：

| 部分 | 示例 | 控制什么 |
|------|---------|------------------|
| `name` | `search_flights` | 模型是否会想到这个工具 |
| `description` | "Search one-way flights between two airports." | 模型*何时*决定调用它 |
| `parameters` | JSON Schema 对象 | 模型*如何*填写调用 |

函数体是不可见的。一个实现完美但描述只有一个词的工具，会在错误的时间用错误的参数被调用。

### Python 类型 → JSON Schema

| Python 提示 | JSON Schema | 说明 |
|-------------|-------------|------|
| `str`、`int`、`float`、`bool` | `string`、`integer`、`number`、`boolean` | |
| `Literal["economy", "business"]` | `{"type": "string", "enum": [...]}` | 枚举是你手里最强的护栏 |
| `list[str]` | `{"type": "array", "items": {"type": "string"}}` | |
| `Optional[int] = None` | `{"type": "integer", "default": null}` | 之所以可选是因为它有默认值，而不是因为 `None` |
| 无默认值 | 列入 `required` | |
| `int \| str` | `{"anyOf": [...]}` | 少用；模型处理联合类型很吃力 |

加上 `"additionalProperties": false`，这样像 `"seat"` 这样编造出来的参数会被拒绝，而不是被悄悄忽略。

### 描述就是提示词

docstring 的摘要会变成工具的 `description`，每一条 `Args:` 行会变成参数描述。把格式写进描述里（`"IATA code, e.g. BLR"`、`"YYYY-MM-DD"`）。这是工具调用中性价比最高的准确率提升手段。

### 先校验，再执行

把参数当作来自网络的不受信任输入，因为它们就是。解析 JSON，对照 schema 检查，然后才调用函数。每个问题都变成一条具体的行，例如 `args.cabin: must be one of ['economy', 'business']`，这样模型下一次尝试就能精确地修好它。

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：映射一个类型提示

`type_to_schema` 使用 `typing.get_origin` 和 `typing.get_args` 处理基本类型、`Literal`、`list`、`dict` 和联合类型。其他任何类型都会在定义时抛出 `TypeError`。在注册工具时失败，远比在模型调用时失败要好得多。

### 第 2 步：读取 docstring

`parse_docstring` 把 Google 风格的 docstring 拆成摘要（工具描述）和 `Args:` 块（每个参数的描述）。没有 docstring 的函数会被拒绝，因为模型根本不知道何时该调用它。

### 第 3 步：构建工具

`function_to_tool` 遍历 `inspect.signature`。没有默认值的参数进入 `required`，默认值被记录下来，`additionalProperties` 被设为 `false`。然后 `to_openai` 和 `to_anthropic` 分别为每个提供商包装同一份定义：

```python
to_openai(tool)     # {"type": "function", "function": {..., "parameters": {...}}}
to_anthropic(tool)  # {"name": ..., "description": ..., "input_schema": {...}}
```

### 第 4 步：校验每一次调用

`validate(schema, value)` 是一个小型递归校验器，覆盖类型、枚举、必填项、未知键和数组元素。它返回一份问题列表，而不是在第一个问题处停下，这样模型一次重试就能全部修好。注意一个 Python 陷阱：`bool` 是 `int` 的子类，因此如果不显式检查，`True` 会作为整数通过校验。

演示展示了来自模型的四次调用，以及它得到什么反馈：

```text
model sent: {"origin": "BLR", "date": "2026-12-01", "cabin": "first"}
observation: error: invalid arguments: args.destination: required; args.cabin: must be one of ['economy', 'business'], got 'first'
```

### 运行测试

```bash
python3 -m unittest -v test_main
```

## 运用它

生产中你很少手写这些，但每个库做的都是同样的事：

- **Pydantic** 有 `Model.model_json_schema()`，大多数 SDK 在底层使用它。
- **OpenAI Agents SDK** 有 `@function_tool`，它像 `function_to_tool` 一样读取类型提示和 docstring。
- **Claude Agent SDK / Anthropic SDK** 把工具作为 `input_schema` JSON Schema 接收，也就是同一个对象。
- **MCP** 用 `inputSchema` 声明工具。你会在阶段 7 构建一个。
- **严格 / 结构化模式**（OpenAI `strict: true`）把解码约束到 schema 上，这需要 `additionalProperties: false`，且每个字段都列入 `required`。

## 交付它

`outputs/prompt-tool-design-review.md` 是一个审查提示词。粘贴一份工具定义进去，就能得到针对其名称、描述、类型、枚举和错误消息的具体修改建议。

## 练习

1. **简单。** 模型发送了 `"max_stops": null`。目前这会被拒绝。应该拒绝吗？修改 schema 或校验器，让可选字段允许显式的 `null`，并添加一个测试。
2. **中等。** 使用 `typing.Annotated[int, Range(0, 3)]` 增加 `minimum`/`maximum` 支持（例如 `max_stops` 介于 0 和 3 之间）。
3. **中等。** 让 `to_openai(tool, strict=True)` 生成对严格模式有效的 schema：每个属性都必填，可选字段的类型写成 `["integer", "null"]`。
4. **困难。** 把 `call_tool` 接到阶段 3 · 课程 1 的注册表上，然后用 `llama3.2` 运行那个智能体。统计 10 次运行中校验器捕获了多少次无效调用。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 工具 schema（Tool schema） | "函数定义" | 名称 + 描述 + JSON Schema：模型唯一看到的东西 |
| JSON Schema | "类型" | 用于描述和校验 JSON 值的一套 JSON 词汇 |
| 枚举（Enum） | "允许的值" | 一组封闭的有效取值，模型遵循得非常可靠 |
| `additionalProperties` | "严格键" | 当为 `false` 时，任何不在 `properties` 中的参数都是无效的 |
| 校验错误（Validation error） | "坏调用" | 返回给模型作为观察结果的、精确到每个字段的消息 |

## 延伸阅读

- [JSON Schema: Getting Started](https://json-schema.org/learn/getting-started-step-by-step)
- [OpenAI, Function calling & strict mode](https://platform.openai.com/docs/guides/function-calling)
- [Anthropic, Tool use overview](https://docs.anthropic.com/en/docs/build-with-claude/tool-use/overview)
- [Anthropic, *Writing effective tools for agents*](https://www.anthropic.com/engineering/writing-tools-for-agents)
