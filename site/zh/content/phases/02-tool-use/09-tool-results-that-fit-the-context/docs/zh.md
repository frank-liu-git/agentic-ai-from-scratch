# 适配上下文的工具结果

> 工具的结果是提示词的一部分。返回答案需要的字段、行和计算，而不是你拥有的一切，模型会同时变得更便宜、更准确。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 1 · 课程 2 和 8；阶段 2 · 课程 6
**Time:** 约 40 分钟

## 学习目标

- 塑造搜索工具的结果：选择字段、带总数和游标分页、使用紧凑表格，并在工具里过滤和排序。
- 衡量每种形态的真实 token 成本，以及模型在每种形态下的准确率。
- 解释为什么更小的结果往往*更*准确，而不只是更便宜。
- 避免塑造结果的陷阱：丢掉单位、把部分页面当成完整结果，以及侥幸通过。

## 问题所在

写搜索工具最简单的方法是返回数据库返回的东西：每一个匹配、每一个字段，漂亮地打印出来。对于本课商品目录中的 40 个水壶，那是 33,000 个字符，大约 9,200 个真实 token，并在运行的每一个后续步骤中重新发送（阶段 3 · 课程 11）。而且它甚至没有帮助：当被问到最便宜的有货水壶时，llama3.2 读了那堵 JSON 墙，却说错了名字。

模型必须在你返回的任何东西里*找到*答案。每一个无关的字段、每一行它需要比较的内容，都是另一次出错的机会。

## 概念

### 同一结果的六种形态

| 形态 | 返回什么 | 谁来做工 |
|-------|-----------------|-------------------|
| raw | 所有匹配、所有字段、缩进的 JSON | 模型，跨越 9,000 多个 token |
| fields | 只有 `id, name, price, in_stock` | 模型，但文本更少 |
| page | 这些字段、10 行、`total`、`next_cursor` | 模型，但它只看到 10 行 |
| table | 该页写成 `id \| name \| price \| in_stock` 的行 | 同样，但 token 更少 |
| filtered | 工具先应用 `in_stock`、`max_price`、`sort` | 工具过滤，模型挑选 |
| top | 过滤排序后只有计数和第一行 | 工具作答；模型转述 |

### 规则

1. **任何部分结果都要返回总数**，这样"有多少"类问题就不会去数可见的行。
2. **把过滤、排序和计数推到工具里。** 代码能精确完成这些；小模型不能（阶段 1 · 课程 10）。
3. **保留单位。** 如果你丢掉 `currency`，模型会自己编一个。
4. **说明缺了什么**："showing 10 of 40; next_cursor 10"。

## 动手构建

```bash
cd code
python3 main.py
```

```text
raw        33,206 chars  ~ 8,301 tokens (estimate)
fields      3,349 chars  ~   837 tokens (estimate)
page          869 chars  ~   217 tokens (estimate)
table         500 chars  ~   125 tokens (estimate)
filtered      505 chars  ~   126 tokens (estimate)
top           167 chars  ~    41 tokens (estimate)
```

### 第 1 步：一个有真实数据量的商品目录

五个类别中的 200 个产品，每个都有长描述、规格和三条评论：真实产品 API 会返回的那种记录。带种子（seeded），因此正确答案是固定的。

### 第 2 步：`search`

一个函数，带可选的 `fields`、`limit`/`cursor`、`in_stock`、`max_price` 和 `sort`。它总是返回 `total`（分页前的匹配数），并在还有更多时返回 `next_cursor`。

### 第 3 步：`shaped`

从同一个 `search` 构建六种形态中的每一种。`as_table` 写一行表头说明显示了多少行，然后每行一行。

### 第 4 步：衡量 token 和答案

```bash
python3 main.py --live
```

每个问题都在工具调用已完成、且以某一种结果形态作为工具消息的情况下提出（温度 0，`num_ctx` 16384，因此没有任何东西被截断）。真实的提示词 token 数来自 Ollama：

```text
raw       correct 1/4   mean prompt tokens   9183
fields    correct 1/4   mean prompt tokens   1454
page      correct 2/4   mean prompt tokens    447
table     correct 2/4   mean prompt tokens    298
filtered  correct 2/4   mean prompt tokens    281
top       correct 4/4   mean prompt tokens    151
```

**最小的形态是唯一全对的**，token 比 raw 少 60 倍。

### 第 5 步：看答案，而不只是分数

1. **计数需要总数。** "有多少个 mug？"在每种形态下都通过了，因为每种形态都包含 `total: 40`。"有多少个低于 1000 的茶壶？"在 raw、fields 和 page 下都失败了（"There are 40 teapots that cost under 1000 rupees"），在 table 下也失败了（"There are 10"，即可见行数）。只有当工具做了过滤并返回计数 7 时才通过。
2. **模型误读了简短、排好序的表格。** 用过滤后、最便宜优先的表格，它回答"Everyday kettle 25… P-1025, priced at $584.73"：那是第 4 行，而第 1 行是 P-1165，价格 271.97。对于最贵的平底锅，它选了第 3 行。更少的 token 并没有让它读得更准确。只有 `top`——只有一行需要转述——两个都答对了。
3. **两次通过是靠运气。** "最贵的平底锅"在未排序的 page 和 table 下通过了，因为最贵的平底锅碰巧在前 10 行里。要检查*为什么*某个东西通过了。
4. **丢掉单位就会被编造。** 我们的 `FIELDS` 漏掉了 `currency`，答案把以卢比计价的价格说成了 "$3998"。字段选择是一个设计决定：保留单位、日期以及正确读取一个值所需的任何其他东西。

### 运行测试

```bash
python3 -m unittest -v test_main
```

七个测试：字段、分页和游标；过滤和排序；总数统计的是匹配数而不是当前页；形态逐渐缩小；表格格式；`top` 形态回答每个问题；以及丢掉的 `currency` 字段。

## 运用它

| 模式 | 你会在哪里见到它 |
|---------|---------------------|
| 字段选择 | GraphQL；REST API 中的 `fields=` / `$select` 查询参数 |
| 游标分页 | Stripe、Slack、GitHub GraphQL；MCP 列表操作上的 `cursor` / `nextCursor` |
| 服务器端过滤和聚合 | SQL `WHERE` / `ORDER BY` / `COUNT`；搜索引擎分面（facet） |
| 响应大小限制 | Claude Code 会截断过长的工具输出；Anthropic 的工具编写指南推荐分页、过滤和带合理默认值的截断 |
| 简洁与详细模式 | 一个 `response_format` 参数，让智能体只在需要时请求更多内容 |

## 交付它

`outputs/skill-tool-result-shaping.md` 是一项技能，它以真实 token 衡量智能体的工具结果，然后重塑它们：保留单位的字段选择、总数和游标、在工具里做过滤排序、紧凑格式，以及针对常见问题的答案形态结果。

## 练习

1. **简单。** 把 `currency` 加回 `FIELDS`。重跑 `--live`。那些 "$" 答案消失了吗？token 代价是多少？
2. **中等。** 给模型真正的 `search` 工具及其全部参数，让它自己选择过滤器（一次往返，保留工具）。它会自己传 `in_stock` 和 `sort` 吗？
3. **中等。** 添加一个 `response_format: "concise" | "detailed"` 参数。哪些问题需要 `detailed`？
4. **困难。** 用 `num_ctx` 4096 运行 raw 形态。那个 9,000 token 的结果会怎样，模型又回答什么？（阶段 0 · 课程 3。）

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 投影（Projection） | "字段选择" | 只返回每条记录的部分字段 |
| 游标（Cursor） | "下一页" | 一个用于取当前页之后各行的令牌 |
| 总数（Total） | "计数" | 分页前的匹配数，这样部分结果不会被误当成完整结果 |
| 答案形态的结果（Answer-shaped result） | "只要答案" | 针对问题计算出的结果（计数、最佳项），而非原始行 |
| 上下文成本（Context cost） | "token 膨胀" | 一个结果给本次调用及每个后续步骤增加的 token |

## 延伸阅读

- [Anthropic Engineering, *Writing effective tools for agents*: returning meaningful context and token efficiency](https://www.anthropic.com/engineering/writing-tools-for-agents)
- [Model Context Protocol, Pagination](https://modelcontextprotocol.io/specification/2025-06-18/server/utilities/pagination)
- [Stripe API, Pagination](https://docs.stripe.com/api/pagination)
- [Liu et al., *Lost in the Middle* (2023)](https://arxiv.org/abs/2307.03172)
