---
name: a2a-integration
description: >
  通过 A2A v1.0 暴露一个智能体或委派给远程 A2A 智能体：编写诚实的智能体卡片（带绑定和版本的接口、
  能力、带标签和示例的技能、安全方案），实现或调用 SendMessage、GetTask、CancelTask 和
  SendStreamingMessage，驱动任务状态包括 INPUT_REQUIRED 和 AUTH_REQUIRED，使用文本和数据部分及产物，
  在等待、轮询、流式与推送之间选择，按 reason 处理错误，从 v0.3 迁移，并做安全审查。当不同团队或
  公司拥有的智能体需要互相委派工作时使用。
---

# A2A 集成（A2A Integration）

## 1. 卡片

提供 `/.well-known/agent-card.json`：名称、描述、版本、提供者、supportedInterfaces（url、protocolBinding、protocolVersion；迁移期间列出 0.3 和 1.0）、capabilities（只声明你实现的）、输入／输出模式、技能（id、描述、标签、示例）、securitySchemes。如果客户端需要验证发布者，就对它签名。

## 2. 任务

新消息 -> 新任务（SUBMITTED/WORKING）。需要更多信息 -> INPUT_REQUIRED，并附带状态消息准确说明需要什么。后续消息携带 taskId 和 contextId。超出你的技能范围 -> REJECTED。终态不再接受消息。

## 3. 内容

值用 `data` 部分；散文用 `text`；文件用 `url` 或 `raw` 并附 mediaType。产物同时包含人可读和机器可读的部分。

## 4. 长工作

短任务默认等待；`returnImmediately` + GetTask 轮询；当 `streaming` 为 true 时使用 SendStreamingMessage；非常长的任务用推送通知。支持 CancelTask 并真正停止工作。

## 5. 错误

协议问题用带 ErrorInfo reason 的 JSON-RPC 错误（TASK_NOT_FOUND 等）；业务结果用任务状态（REJECTED、FAILED）。

## 6. 安全

双向认证；委派消息中只放最少的数据；把产物和状态消息当作不可信输入；每个任务写审计日志。

参考：Agentic AI from Scratch，阶段 8，第 7 课。
