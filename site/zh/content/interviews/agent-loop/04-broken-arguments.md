# 模型返回了一个参数损坏的工具调用

> 大约 2% 的 agent 工具调用在工具运行之前就失败了：非法 JSON、缺少必填字段、`"quantity": "two"`，或者一个不存在的工具名。目前这些会让步骤崩溃、任务失败。循环应该怎么做？

**Level:** 2
**Type:** Debug
**Time:** ~7 minutes
**Taught in:** 03-the-agent-loop/05-handling-malformed-actions, 01-llm-foundations/07-parsing-and-validating-with-schemas

## 简答

在运行每一次调用之前都校验它，并把每一种失败变成模型能够修正的精确观察结果："未知工具 `serch`；可用的是：search、lookup_order"或者 "`quantity` 必须是整数；得到的是 'two'"。每一步允许少量的纠正尝试，然后停止或升级。绝不要用未通过校验的参数运行工具，绝不以可能改变语义的方式静默强制转换。按工具和模型跟踪格式错误率，因为飙升意味着 schema 令人困惑或模型发生了回归。

## 完整回答

### 校验顺序

1. 工具名存在（建议最接近的匹配）。
2. 参数能解析为 JSON。
3. 参数符合 schema：必填字段、类型、枚举、范围。
4. 语义检查：id 存在且属于该用户，金额在限额内。

### 能起作用的错误消息

| 差 | 好 |
|-----|------|
| `ValidationError` | `error: field 'quantity' must be an integer (got "two")` |
| `KeyError: serch` | `error: unknown tool 'serch'. Did you mean 'search'? Tools: search, lookup_order` |
| `invalid` | `error: 'date' must be YYYY-MM-DD (got "next Tuesday"); resolve relative dates first` |

### 修复：什么时候可以

安全的机械性修复没问题：去掉 JSON 外面的代码围栏，把 `"3"` 转成整数计数 `3`。任何需要猜意图的事情（把"下周二"变成日期、挑一个最近的工具）都应该交回给模型。

### 降低发生率

原生工具调用或结构化输出、更清晰的 schema（用枚举而不是自由字符串）、更少的可选字段，以及在描述中为棘手格式给出例子。

## 追问

- **L2.** 几次纠正尝试？*预期：*通常每步 1–2 次。如果模型拿着精确的错误都改不好，更多尝试大多只是在烧 token。
- **L3.** 模型升级后格式错误率翻了一倍。你会怎么做？*预期：*找出是哪些工具和字段；比较各家服务商支持特性下的 schema；补充评测用例；考虑简化 schema，或在修复前固定使用旧模型。
- **L3.** 格式错误的调用该不该计入步骤预算？*预期：*该，它们消耗了 token；但要单独报告，这样你才能把困惑和真正的工作区分开。

## 错误答案

- "崩溃，让用户重试。"丢掉了已有工作，也没给模型纠正一个小错误的机会。
- "用宽容的解析器修好 JSON 就直接运行。"猜测式的修复可能执行错误动作。
- "一直重试同一个请求，直到输出合法。"不告诉模型哪里错了，它往往会重复同样的错误。
