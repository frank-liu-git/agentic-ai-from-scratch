---
name: typed-agent-contract
description: >
  以 Pydantic AI 风格设计类型化智能体契约：依赖、带约束的输出模型、抛出带修复消息的 ModelRetry 的
  校验器、重试和用量限制，以及每条失败路径的离线测试。当有人需要一个输出能被代码解析的智能体，
  或者问如何让智能体不再返回无效 JSON 时使用。
---

# 类型化智能体契约（Typed agent contract）

## 1. 输入

- **依赖类型：** 一个 dataclass，包含工具所需的服务（数据库客户端、HTTP 客户端、用户 ID）。不用全局变量。
- **提示：** 用户或调用代码发送的内容。

## 2. 输出模型

```python
class Decision(BaseModel):
    field: type = Field(..., ge=..., le=..., description="...")
```

- 你的代码读取的每个字段，都带上无需上下文即可检查的约束。
- 当「我无法决定」是有效答案时，考虑联合类型（`Decision | Escalation`）。

## 3. 业务规则（输出校验器）

| 规则 | 需要依赖？ | ModelRetry 消息（告诉模型如何修复） |
|------|-------------|---------------------------------------------------|

消息要写成「amount 120 exceeds order total 79」，而不是「invalid amount」。

## 4. 工具

对每个工具：签名、它抛出什么 `ModelRetry` 以及附带什么指导。

## 5. 限制

- `retries`（默认 1）；传 `{"tools": n, "output": m}` 分别限制。只在有证据时提高它。
- `UsageLimits(request_limit=…)`（默认 50）。按最长合法运行来设置。
- 决定调用者在 `UnexpectedModelBehavior` 和 `UsageLimitExceeded` 时做什么。

## 6. 用 FunctionModel 测试

每条路径一个测试：正常路径；类型错误后修复；业务规则后修复；纯文本后改用工具调用；重试耗尽；触及用量限制。断言类型化输出和请求次数。
