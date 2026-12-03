---
name: mrtr-elicitation
description: >
  通过多轮往返请求把用户输入加入 MCP 工具、提示词或资源读取：返回带 inputRequests 和
  requestState 的 input_required，非敏感细节用表单引出、凭据用 URL 引出，处理接受／拒绝／取消
  与再次询问，检查客户端能力（-32021），设计 requestState（签名、绑定到用户／请求摘要／过期时间、
  必要时单次使用），构建带轮数限制和敏感字段策略的客户端完成逻辑，并从已弃用的采样迁移。
  当工具需要只有用户才有的信息，或把服务端发起的请求移植到 2026-07-28 协议时使用。
---

# MRTR 与引出

## 1. 决策

- 只有用户知道、非敏感的细节 → 表单引出。
- 登录、支付、秘密 → URL 引出。
- 需要 LLM → 调用你自己的模型提供商（采样已弃用）。
- 需要确认危险动作 → 宿主的批准关卡，而不是引出。

## 2. 服务端

只有 tools/call、prompts/get、resources/read 返回 `input_required`。包含 `inputRequests`、
`requestState` 或两者。绝不发送客户端未声明的请求类型；以 -32021 和 `requiredCapabilities` 失败。
缺失／无效答案 → 再次询问。拒绝／取消 → 模型可以读取的正常 `isError` 结果。

## 3. requestState

签名（HMAC）或加密（AEAD）。内含：主体、方法 + 重要参数的摘要、过期时间（分钟）、步骤、nonce。
任何不匹配都以 -32602 拒绝。至多一次的动作：在共享存储中记录已用 nonce，或使用幂等键。

## 4. 表单

由字符串／数字／布尔值／枚举组成的扁平对象，带标题、默认值、`required`。用简短消息说明原因。

## 5. 客户端

完成每个输入请求；用新 id 重试，带 `inputResponses`，原样回显 `requestState`。
限制轮数。拒绝任何索要秘密的表单。完整展示 URL 模式链接；仅在同意后打开。
运行前向用户展示采样提示词。

参考资料：Agentic AI from Scratch，阶段 7，第 8 课。
