# 设计模型能够使用的工具

> 工具是给模型的接口，不是给程序员的接口。按任务给它命名，接受人们实际输入的东西，返回答案需要的东西，并让做错事变得困难。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 2 · 课程 1–5
**Time:** 约 50 分钟

## 学习目标

- 在同一个后端、同一批任务上，比较通用的、后端形状的工具集与任务形状的工具集。
- 应用设计规则：任务级名称、少量参数、枚举、宽容的输入、可读的结果，以及在工具内部强制执行的业务规则。
- 用真实模型衡量任务成功率，并检查通过的答案是否真的以工具结果为依据。
- 识别最危险的通用工具失败：一个工具为一个并未发生的行动报告成功。

## 问题所在

让智能体访问一个系统最快的方法是包装它的 API：`db_query(table, where)`、`db_update(table, id, field, value)`。两个工具，完全的灵活性。

要使用它们，模型必须知道你的表名、客户通过 `cid` 关联、状态 `1` 表示"处理中"、你的 `where` 语法如何工作，以及取消订单意味着把 `st` 设为 `9`。这些都不在工具描述里，如果写进去了，你就等于把数据库手册写进了提示词。

## 概念

### 设计规则

| 规则 | 通用工具集 | 设计过的工具集 |
|------|-----------------|------------------|
| 命名任务，而非机制 | `db_query`、`db_update` | `get_order`、`find_orders`、`cancel_order` |
| 参数是用户能提供的 | `table`、`where`、`cid` | `order_id`、`customer_email` |
| 封闭集合用枚举 | 自由文本 `value` | `status: processing / shipped / ...`、`reason: duplicate / ...` |
| 接受人们输入的形式 | 必须精确是 `A-1002` | `1002`、`#1002`、`a1002` 都能用 |
| 返回答案需要的东西 | `{"st": 2, "cid": "C7"}` | `{"status": "shipped", "customer_email": "..."}`，外加一个 `count` |
| 在工具内部强制规则 | 任意字段、任意值 | 只有处理中的订单才能取消 |
| 带示例的描述 | "Query a table." | "Ids look like 'A-1001'." |

设计过的工具集的 schema 更大（1,221 个字符对 521 个字符）。这些 token 花得值。

### 更少的步骤

用通用工具时，"tom@example.com 下了多少订单？"需要两次调用：先在 `customers` 里查他的 `cid`，再查询 `orders`。用 `find_orders(customer_email)` 只需一次。每多一步就是一次失败的机会，而且用 llama3.2 时第二次工具调用往往根本不会发生（阶段 1 · 课程 9）。

## 动手构建

```bash
cd code
python3 main.py
```

```text
generic : db_query('orders', "cid = 'C8'") -> [{"id": "A-1003", "cid": "C8", "st": 1, "item": "wok", "upd": "2026-11-22"}, ...]
designed: find_orders('tom@example.com')   -> {"customer_email": "tom@example.com", "status_filter": "any", "count": 2, "orders": [...]}
```

同样的数据。一个结果需要密码本才能解读，另一个直接回答了问题。

### 第 1 步：一个后端

`DB` 保存客户和订单，带着内部代码，就像真实后端可能做的那样。`reset()` 在每次运行前恢复它，这样一次运行的行动不会泄漏到下一次。

### 第 2 步：两套工具集

通用：`db_query` 带一个极简的 `where` 语法，`db_update` 能写任意字段。设计过：`get_order`（带 `normalise_id`）、`find_orders`（按邮箱、可选状态枚举，返回计数），以及 `cancel_order`（带 `reason` 枚举和"只有处理中的订单才能取消"的规则）。三者都返回可读的 JSON 和结构化错误（课程 5）。

### 第 3 步：同样的任务，同样的循环

六个员工问题，五次查询和一次取消。每项检查要么看答案文本，对于取消则看数据库本身。`run_task` 在每次请求都发送工具，并在模型回答时或四步之后停止。

### 第 4 步：一个真实模型

```bash
python3 main.py --live 2      # llama3.2, temperature 0.7, each task twice per toolset
```

统计 24 次运行：**通用 1/12，设计过 10/12。** 摘录：

```text
How many orders has tom@example.com placed?
  generic  fail  calls=['db_query({"table": "orders", "where": "email = \'tom@example.com\'"})']  answer='It appears that Tom at tom@example.com has not placed any or'
  designed PASS  calls=['find_orders({"customer_email": "tom@example.com"})']  answer='Tom from tom@example.com has placed 2 orders. Here are the d'
Cancel order A-1003, it's a duplicate.
  generic  fail  calls=['db_update({"table": "orders", "id": "A-1003", "field": "status", "valu)']  answer='Order A-1003 has been successfully cancelled. You should now'
  designed PASS  calls=['cancel_order({"order_id": "A-1003", "reason": "duplicate"})']  answer='Order A-1003 has been successfully cancelled. The order was '
```

### 第 5 步：解读通过和失败

1. **那唯一一次通用工具的"通过"是编造的。** 那个任务中每一次通用查询都失败了，然后模型写道：*"According to our database, Order #1002 is currently: **Shipped**. The shipping carrier is USPS and the tracking number is #XXXXX."* 它猜了状态，而猜测碰巧对了。按有依据（grounded）来算，通用工具集得分 **0/12**。
2. **通用工具的取消是本课最糟糕的失败。** 模型调用了 `db_update(..., field="status", value="duplicate")`。工具添加了一个新字段并回复 `1 row updated`，模型告诉用户 *"Order A-1003 has been successfully cancelled."* 订单仍在处理中。一个灵活的工具为一个并未发生的行动报告了成功。`cancel_order` 不会被这样误用：正确的字段是在工具内部设置的。
3. **通用查询以富有创意的方式出错**：参数被包进虚构的 `object` 键里，`where` 子句写成了 JSON，用了一个 `orders` 上并不存在的列（`email`）。用设计过的工具，模型根本不需要这些知识。
4. **设计过的工具集的两次失败**是同一个习惯：把参数包进一个额外的键里（`get_order({"item": {"order_id": "A-1002"}})`）。课程 3 的调度器会清楚地报告这一点。解开一层包装是无损修复的候选方案。

### 第 6 步：途中遇到的一个测试框架 bug

`run_task` 的第一版在每条工具结果后都加了一条 "Continue: call another tool if needed, or answer" 消息，以保持 llama3.2 的工具可见（阶段 3 · 课程 4）。有了它，模型不断调用工具直到步数上限，而且**从不作答**：0/12 和 2/12，每个答案都是空的。移除这个催促修复了测试框架。两次运行的工具相同；只有对话形状变了。测量你的测试框架要像测量你的工具一样仔细。

### 运行测试

```bash
python3 -m unittest -v test_main
```

八个测试：通用查询暴露内部代码、实时运行中有意义的 "1 row updated" 写入、宽容的 id、带计数的可读结果、取消规则、结构化错误、schema 中的枚举，以及用设计过的工具集脚本化运行全部六个任务。

## 运用它

| 来源 | 指导 |
|--------|----------|
| Anthropic，*Writing effective tools for agents* | 把工作流合并成更少的工具；返回有意义的上下文；命名空间；用真实任务评估 |
| OpenAI，函数调用最佳实践 | 清晰的名称和描述、枚举、少于约 20 个工具、不要让模型填写代码已知的东西 |
| MCP 工具注解 | `readOnlyHint`、`destructiveHint`、`idempotentHint` 向客户端描述行为 |

## 交付它

`outputs/skill-tool-design-review.md` 是一项技能，它根据设计规则审查智能体的工具集，把通用或后端形状的工具重写成任务形状的工具，并在真实任务上衡量前后对比，检查通过是否真的有依据。

## 练习

1. **简单。** 给 `db_query` 加一条带示例的描述（"where like \"cid = 'C8'\"; status codes: 1=processing ..."）。通用工具的分数提高了多少？
2. **中等。** 给循环加入无损解包：如果参数是 `{"item": {...}}` 或 `{"object": "{...}"}` 且内部对象有正确的键，就使用内部对象。重跑。现在设计过的工具得分多少？
3. **中等。** 让 `get_order` 也接受客户邮箱并返回其最近订单。这是一个工具做两件事吗？测量两个版本。
4. **困难。** 给通用工具集加第三个工具 `describe_schema()`，返回表定义和状态码。模型会先调用它吗？分数会变吗？

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 任务形状的工具（Task-shaped tool） | "高层工具" | 围绕用户任务命名和参数化的工具，而非后端操作 |
| 宽容的输入（Forgiving input） | "归一化" | 接受用户实际输入的形式（`1002`、`#1002`），并在工具内部解析 |
| 可读的结果（Readable result） | "人类友好的输出" | 用名称和标签而非内部代码的结果 |
| 强制的规则（Enforced rule） | "工具内的护栏" | 在工具内部检查的业务规则，因此模型无法破坏它 |
| 有依据的通过（Grounded pass） | "真正的成功" | 根据工具结果而非侥幸猜测得出的正确答案 |

## 延伸阅读

- [Anthropic Engineering, *Writing effective tools for agents — with agents*](https://www.anthropic.com/engineering/writing-tools-for-agents)
- [OpenAI, Function calling: best practices](https://platform.openai.com/docs/guides/function-calling#best-practices-for-defining-functions)
- [Model Context Protocol, Tool annotations](https://modelcontextprotocol.io/docs/concepts/tools#tool-annotations)
- [Anthropic, *Building Effective Agents*: the agent–computer interface](https://www.anthropic.com/research/building-effective-agents)
