# 用 Schema 解析与校验

> 有效的 JSON 是起点，不是终点。检查形态、转换成真正的类型、检查 Schema 表达不了的规则，然后让模型修复失败的地方。

**Type:** 实践
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 1 · 第 6 课
**Time:** 约 45 分钟

## 学习目标

- 为嵌套对象和数组编写一个 JSON Schema 校验器，其错误带有路径，如 `$.items[1].qty`。
- 用类型提示把校验过的 JSON 转换成带类型的 Python dataclass（嵌套类、列表、`Optional`、`Literal`）。
- 检查任何 Schema 都表达不了的含义，比如「总额等于各条目的总和」。
- 运行「校验 → 反馈错误 → 重试」循环，并在真实模型上测量首次尝试与重试后的成功率。

## 问题

第 6 课用 Schema 模式把形态弄对了。但你的代码不想要一个 dict。它想要一个 `Receipt`，其中的 `Item` 的 `qty` 是 `int`，而且希望这张收据讲得通：数量至少为 1，价格不为负，总额与条目对得上。

有些东西 Schema 能表达（类型、最小值、枚举、日期格式）。有些不能：「total = Σ qty × unit_price」把字段彼此关联起来。而当模型弄错时，直接丢掉回复就浪费了这次调用。一条具体的错误消息（「`$.date` must match YYYY-MM-DD, got '03.11.2026'」）通常能让模型再试一次就修好。

## 概念

### 三层

| 层 | 捕获什么 | 工具 |
|-------|---------|------|
| 形态 | 类型错误、缺失字段、多余字段、非法枚举、非法格式、越界数字 | JSON Schema 校验器 |
| 类型 | 不适合程序里各类的数据 | `from_dict` 转成 dataclass |
| 含义 | 各自都没问题但放在一起不成立的值 | 普通 Python 规则 |

### 带路径的错误

`$.items[1].qty: expected integer, got string` 能让你和模型都确切知道问题在哪。在嵌套数据中，不带路径的错误几乎没用。

### 修复循环

| 尝试 | 模型看到什么 |
|---------|---------------------|
| 1 | 收据和 Schema |
| 2 | 它的回复，然后是「你的 JSON 有这些问题：……只回复修正后的 JSON。」 |
| 3 | 同上，附上新的错误 |
| 放弃 | 不返回结果，加上每次尝试的错误，供日志记录或人工审查 |

## 动手构建

```bash
cd code
python3 main.py
```

```text
attempt 1: ["$.currency: must be one of ['INR', 'USD', 'EUR'], got '$'", '$.items[1].qty: expected integer, got string']
attempt 2: ['$.total: 13.0 does not equal the sum of qty x unit_price = 20.5']
attempt 3: valid

result: Receipt(store='Blue Bottle Coffee', currency='USD', items=[Item(name='Latte', qty=1, unit_price=5.5), Item(name='Croissant', qty=2, unit_price=3.75)], total=13.0, date='2026-11-03')
```

一个脚本化的模型在每一层各犯一个错。第 1 次尝试没通过 Schema（币种是 `$`，数量是字符串）。第 2 次通过了 Schema，但没通过规则：它把可颂的行的小计（7.50）写成了单价。第 3 次在每一层都有效。

### 第 1 步：带路径的 `validate`

一个递归校验器，支持 `type`（包括类型列表）、`enum`、`minLength`、`pattern`、`minimum`/`maximum`、`minItems`、`items`、`required` 和 `additionalProperties`。每次递归调用都会扩展路径。`is_type` 让 `True` 只是布尔值而绝不是整数，并让任意整数都可作为数字。

### 第 2 步：`from_dict` 转成 dataclass

它读取 dataclass 的类型提示并逐字段转换：嵌套 dataclass、`list[Item]`、`Literal["INR", "USD", "EUR"]`、`Optional[str]`（缺失或 `null` 变成 `None`），以及在声明为 `float` 时把 `int` 加宽。类型错误会抛出带同样路径格式的 `TypeError`。这就是 Pydantic 做的事，大约 40 行代码。

### 第 3 步：`check_rules`

跨字段规则（总额在一分钱内与条目相符）以及任何其他属于业务逻辑的规则。这些只在数据形态和类型都正确之后运行，所以规则可以安全地使用 `r.items[0].qty`。

### 第 4 步：`parse_receipt`，循环

每次尝试都跑完三层。如果有任何一层失败，就把回复和完整错误列表作为下一条用户消息发回给模型。三次失败后返回 `None` 以及每次尝试的错误。

### 第 5 步：真实模型

```bash
python3 main.py --live 3     # 5 receipts x 3 runs, llama3.2, JSON mode, temperature 0.7
```

```text
  valid but wrong: Receipt(store='Bäckerei Münler', currency='EUR', items=[Item(name='Brezel', qty=3, unit_price=1.2), Item(name='Kaffee', qty=1, unit_price=2.8)], total=6.4, date='2026-11-03')
valid on first try: 9/15   valid within 3 attempts: 15/15   correct vs gold: 14/15   avg attempts 1.40
first-attempt errors:
    3  $.date: must match ^[0-9]{4}-[0-9]{2}-[0-9]{2}$, got '03.11.2026'
    2  $.date: must match ^[0-9]{4}-[0-9]{2}-[0-9]{2}$, got '11/04/2026'
    1  $.type: not allowed
```

（同一条命令更早的一次运行：首次有效 10/15，三次内有效 15/15，正确 14/15。）

1. **修复循环把 9/15 变成了 15/15。** 每一个首次失败的案例都靠把具体错误反馈回去而修好了，平均每张收据花费 1.4 次调用。
2. **大多数失败是日期照抄。** 德语收据的 `03.11.2026` 和美式收据的 `11/04/2026` 被原样传了过去，而没有转换成 `2026-11-03` 和 `2026-11-04`。引用了模式和错误值的错误消息足以修好它们。
3. **有一条回复把 Schema 自己的 `"type"` 键**照抄进了数据。`additionalProperties: false` 抓到了它。
4. **所有规则都通过了，结果仍然是错的。**「Bäckerei Münler」：模型在抄写时把「Müller」弄坏了。每一项检查都通过，因为没有任何检查知道正确的名字。校验抓的是不一致，不是所有错误。只有标准答案（或人）抓到了这一个。

注意这里每张收据的总额在第一次尝试时就与条目相符，所以求和规则在这次 live 运行中从未触发。它在脚本化演示中触发了，而且这是便宜的保险：遇到像「每个 0.15」× 12 这样的价格，这条规则很容易被破坏。

### 运行测试

```bash
python3 -m unittest -v test_main
```

十一个测试：有效收据、带路径的错误、类型（包括 bool/int/float 边界情况）、`minItems`、嵌套 dataclass 转换、带路径的转换错误、int 到 float 的加宽、求和规则、修复循环反馈错误、三次后放弃，以及 live 的「Münler」收据通过所有检查却在标准答案比对中失败。

## 应用

| 库 | 做了本课这些事 |
|---------|----------------------------|
| Pydantic | 形态、类型和自定义校验器（`@field_validator`、跨字段规则用 `@model_validator`）；`ValidationError.errors()` 带位置 |
| Instructor | 用 Pydantic 模型包装模型调用；带着校验错误重试（`max_retries`） |
| `jsonschema` | 完整的 JSON Schema 校验，带错误路径（`error.json_path`） |
| OpenAI Agents SDK / PydanticAI | 用 Pydantic 校验的结构化 `output_type`，失败时重试 |

## 交付

`outputs/skill-validate-and-repair.md` 是一个技能（skill），为任何把模型输出转成数据的代码添加三层校验和有界修复循环，带路径限定的错误消息，以及首次成功与修复后成功的指标。

## 练习

1. **简单。** 给 `validate` 加上 `"maxItems": 20` 支持，再加一条 `date` 不得在未来的规则。
2. **中等。** 让修复消息只包含自上次尝试以来的*新*错误。这样需要的重试次数更少吗？
3. **中等。** 加一条规则：店名必须出现在收据文本中（不区分大小写）。它能抓到「Münler」吗？它破坏了什么？
4. **困难。** 把 `Receipt` 和规则移植到 Pydantic，用 Instructor 风格的重试跑同样的 live 测量。比较首次和重试后的数字。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| JSON 路径 | 「错误在哪」 | 嵌套 JSON 中像 `$.items[1].qty` 这样的位置 |
| 解析成类型 | 「反序列化」 | 把 dict 变成带类型的对象，检查每个字段的类型 |
| 跨字段规则 | 「业务逻辑」 | 同时涉及多个字段的检查，Schema 无法表达 |
| 修复循环 | 「带反馈的重试」 | 把校验错误发回去，让模型改正自己的输出 |
| 有效但错误 | 「通过了检查」 | 输出与每条规则一致，却依然不正确 |

## 延伸阅读

- [Pydantic，Validators](https://docs.pydantic.dev/latest/concepts/validators/)
- [Instructor，Retrying with validation errors](https://python.useinstructor.com/concepts/retrying/)
- [python-jsonschema，Handling validation errors](https://python-jsonschema.readthedocs.io/en/stable/errors/)
- [JSON Schema，Understanding JSON Schema](https://json-schema.org/understanding-json-schema/)
