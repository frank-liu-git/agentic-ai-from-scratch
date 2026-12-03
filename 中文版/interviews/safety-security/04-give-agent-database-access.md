# 给 agent 数据库访问权

> 一个客服 agent 需要回答关于客户订单的问题，并发放小额退款。最快的路径是一个带应用数据库凭证的 `run_sql(query)` 工具。你会改而构建什么？

**Level:** 2
**Type:** Design
**Time:** ~10 minutes
**Taught in:** 12-safety-and-security/04-least-privilege-tools, 02-tool-use/06-designing-tools-models-can-use, 12-safety-and-security/08-secrets-and-credentials

## 简答

构建狭窄的、绑定会话的工具。用一个在会话启动时运行的工厂（factory）创建 `list_my_orders()`、`get_order(order_id)` 和 `refund_order(order_id, amount)`，把已认证客户的 id、退款上限和数据库句柄捕获在闭包里，这样模型永远不用传身份或限额。每条查询都参数化并按该客户过滤。退款在代码中受订单剩余金额和策略上限约束。工具用一个只能做这些操作的数据库角色连接。这样，被操纵的模型所能做的最坏的事，也就是该客户自己被允许的操作。

## 详答

### 为什么 `run_sql` 不行

提示词说"只看这个客户的订单"；工具却什么都能做。一次注入或一个能说会道的用户，就能读别的租户数据、改写金额，或删表。

### 绑定，而不是询问

| 决定 | 宽泛工具 | 狭窄工具 |
|----------|------------|-------------|
| 谁的数据 | 模型写 `WHERE user = …` | 从会话绑定 |
| 多少钱 | `UPDATE … SET refunded = total` | 在代码中设上限 |
| 哪个操作 | 任意 SQL | 只有有工具的那些操作 |
| 数据去哪 | 任何地方 | 只回到这个客户 |

### 纵深防御

1. **工具层：** 狭窄工具、参数化查询、归属检查、上限。
2. **凭证层：** 一个数据库角色，只对 orders 有 SELECT、对 refund 列有 UPDATE；没有 DDL。
3. **数据层：** 如果数据库支持，按租户做行级安全（row-level security）。
4. **运行时：** 没有其他数据库或元数据端点的网络路径。

### 确实需要临时 SQL 时

对内部分析 agent：对已按租户过滤的视图用只读角色、语句超时、行数限制和日志。

## 追问

- **L2.** 为什么返回"金额必须在 0 到 49.00 之间"而不是"拒绝"？*参考：* 错误是观察；精确的范围让合法用例重试就能成功，而不削弱检查。
- **L3.** 如果是客服*员工*在用 agent，可以看到本地区的任何订单。设计怎么变？*参考：* 工厂从认证里取员工的角色和地区；工具按地区过滤；仍然不给模型身份参数。
- **L3.** 你会如何审计一套工具是否存在这类问题？*参考：* 标记那些用自由文本选择身份、租户、资源、目标或无上限金额的参数。

## 错误答案

- "用 run_sql 并告诉模型它在服务哪个客户。" 提示词是请求；工具才是能力。
- "用正则校验 SQL 里的 DROP 和 DELETE。" SQL 表达力太强，无法靠黑名单安全过滤，而读别的租户不会被抓到。
- "用只读连接就安全了。" 只读仍会泄露其他客户的数据。

---

Wait, I need to check - the original file doesn't have a `---` at the end. Let me remove that. Actually I added it by mistake. Let me fix.</think:6124c78e>I accidentally added a trailing divider. Let me remove it<tool_call:6124c78e>Edit<arg_key:6124c78e>file_path</arg_key:6124c78e><arg_value:6124c78e>/g/github/Ramakm/agentic-ai-from-scratch/中文版/interviews/safety-security/04-give-agent-database-access.md