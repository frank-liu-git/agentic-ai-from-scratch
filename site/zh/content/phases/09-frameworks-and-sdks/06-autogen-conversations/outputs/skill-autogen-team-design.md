---
name: autogen-team-design
description: >
  设计一个 AutoGen AgentChat 团队：智能体描述、发言者选择（轮询、选择器模型或 selector_func）、
  工具反思，以及始终包含预算的终止条件。当有人用 AutoGen 构建智能体群聊，或者智能体之间的对话
  永不结束时使用。
---

# 设计一个 AutoGen 团队

## 1. 智能体

| 名称 | 描述（选择器会读这个） | system_message | 工具 | reflect_on_tool_use |
|------|----------------------------------------|----------------|-------|---------------------|

- 描述必须在一行内让角色可区分。
- 只在可读摘要重要时设置 `reflect_on_tool_use=True`；它花一次调用。

## 2. 发言顺序

选择可行的最便宜方案：
1. 当每个智能体每轮都有贡献时用**轮询**。
2. 当顺序遵循规则时用 **`selector_func`**（代码）。
3. 只有当下一个发言者确实取决于内容时才用**选择器模型**。预计会对含糊答案重试（`max_selector_attempts`，默认 3）。

## 3. 终止（必需）

始终：`<成功条件> | <预算条件>`。
- 成功：`TextMentionTermination("APPROVE")`、一次交接，或自定义检查。
- 预算：`MaxMessageTermination(n)`、token 用量上限，或超时。

写下最坏情况成本：`n 条消息 × (1 次调用 + 选择器调用) × 每次调用的 token`。

## 4. 离线测试

给每个智能体和选择器一个带预设回复的 `ReplayChatCompletionClient`。断言发言顺序、停止原因，以及一个永不批准的评论家仍会在预算处停止。
