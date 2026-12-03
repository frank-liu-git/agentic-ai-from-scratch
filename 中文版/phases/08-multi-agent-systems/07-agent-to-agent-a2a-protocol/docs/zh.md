# 智能体间（A2A）协议

> MCP 把智能体连接到工具。A2A 把智能体连接到另一个它无法控制的智能体：由另一个团队或公司构建、运行在别处、有自己的模型和数据。你看到它的智能体卡片（Agent Card），给它发消息，跟踪任务经历各种状态，直到它交回产物（artifacts）。内部发生什么留在内部。

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 7 · 第 2 和 6 课；阶段 8 · 第 2 课
**Time:** 约 55 分钟

## 学习目标

- 在 `/.well-known/agent-card.json` 发布和读取 A2A v1.0 智能体卡片：接口、能力和技能。
- 为远程智能体实现 JSON-RPC 绑定核心方法（`SendMessage`、`GetTask`、`CancelTask`、`SendStreamingMessage`）。
- 驱动任务遍历其状态，包括用于多轮交互的 `TASK_STATE_INPUT_REQUIRED`，并读取由文本和数据部分组成的产物。
- 在长任务的等待、轮询和流式之间选择，并处理 A2A 错误。

## 问题

本阶段到目前为止的一切都是你写的智能体，处于同一个进程，共享你的代码和模型。真实组织不是这样。旅行团队有一个预订智能体；财务团队有一个报销智能体；合作伙伴公司提供一个物流智能体。你的智能体想委派给它们，但它不能导入它们的代码，不知道它们用什么模型，也不该看到它们的提示或内部数据。

你可以把每一个包装成 MCP 工具，对于简单的请求和响应这行得通。但智能体不是函数。一次预订可能要几分钟，需要问一个后续问题（「你的预算是多少？」），产生文档而不是一个返回值，而且可能中途被取消。这需要一种围绕对等方之间的任务和对话构建的协议：A2A。

## 概念

```
 your agent (client)                                  hotel agent (remote, opaque)
   │ GET /.well-known/agent-card.json  ─────────────►  name, skills, interfaces, capabilities
   │ SendMessage {message}             ─────────────►  creates task
   │ ◄──── {task: state INPUT_REQUIRED, status.message: "max price per night?"}
   │ SendMessage {message with taskId, data part}  ─►  same task continues
   │ ◄──── {task: state COMPLETED, artifacts: [text part, data part]}
```

| | MCP | A2A |
|---|---|---|
| 连接 | 一个智能体（宿主）到工具、资源和提示 | 一个智能体到另一个智能体 |
| 另一端是 | 你调用的能力提供者 | 一个拥有自己推理、模型和状态的对等方 |
| 工作单元 | 一次返回结果的工具调用 | 一个有生命周期和产物的任务 |
| 多轮 | `input_required` 往返（阶段 7 · 第 8 课） | `TASK_STATE_INPUT_REQUIRED` 和同一任务上的后续消息 |
| 发现 | `server/discover`、`tools/list` | 智能体卡片 |

它们可以组合：远程 A2A 智能体内部可能使用 MCP 服务器，而你的宿主可能把「委派给酒店智能体」作为一个工具暴露给它的模型。

**v1.0 的核心对象。**

| 对象 | 重要字段 |
|--------|-------------------|
| 智能体卡片 | `name`、`description`、`version`、`provider`、`supportedInterfaces[{url, protocolBinding, protocolVersion}]`、`capabilities{streaming, pushNotifications}`、`defaultInputModes`、`defaultOutputModes`、`skills[{id, name, description, tags, examples}]` |
| 消息（Message） | `messageId`、`role`（`ROLE_USER` 或 `ROLE_AGENT`）、`parts`、可选的 `taskId` 和 `contextId` |
| 部分（Part） | `text`、`data`（JSON）、`url`（文件引用）或 `raw`（base64 字节）之一，加上可选的 `mediaType` 和 `filename` |
| 任务（Task） | `id`、`contextId`、`status{state, message, timestamp}`、`artifacts`、`history` |
| 产物（Artifact） | `artifactId`、`name`、`parts`：任务的输出 |

**任务状态。** 运行时为 `TASK_STATE_SUBMITTED` 和 `TASK_STATE_WORKING`。`TASK_STATE_INPUT_REQUIRED` 和 `TASK_STATE_AUTH_REQUIRED` 表示任务暂停，等待客户端。`TASK_STATE_COMPLETED`、`TASK_STATE_FAILED`、`TASK_STATE_CANCELED` 和 `TASK_STATE_REJECTED` 是终态：不再接受消息。

**版本。** v1.0（2026 年 3 月）把方法重命名为 `SendMessage` 风格，把枚举值改为 `SCREAMING_SNAKE_CASE`，并从部分中去掉了 `kind` 字段。较旧的 v0.3 代码使用 `message/send`、`"completed"` 和 `{"kind": "text"}`。在客户端迁移期间，一张卡片可以同时列出两个版本的接口。请求携带 `A2A-Version` 头。

## 动手构建

```bash
cd code
python3 main.py
```

两个智能体都在 localhost 上运行。远程酒店智能体是脚本化的，代表真实 A2A 端点背后的任何模型或系统。客户端反正看不到它。

### 第 1 步：卡片

```python
"supportedInterfaces": [{"url": base + "/a2a", "protocolBinding": "JSONRPC", "protocolVersion": "1.0"}],
"capabilities": {"streaming": True, "pushNotifications": False},
"skills": [{"id": "book-hotel", "name": "Book a hotel", "description": ..., "tags": ["travel", "hotel", "booking"],
            "examples": ["Book a hotel in Lisbon from Dec 3 to Dec 5 under 150 EUR a night"]}],
```

```text
1. Discovery: GET /.well-known/agent-card.json
   Hotel Booking Agent v2.1.0 by Example Travel
   interface: JSONRPC 1.0 at <base>/a2a; streaming=True
   skills: [('book-hotel', ['travel', 'hotel', 'booking'])]
```

客户端选择它所支持的绑定和版本的接口，并像宿主使用工具描述那样使用技能的描述、标签和示例：判断这个智能体是否适合该项工作。

### 第 2 步：一个多轮任务

```python
task = client.call("SendMessage", {"message": user_message("Book a hotel in Lisbon from Dec 3 to Dec 5")})["task"]
...
reply = user_message(data={"max_per_night": 150}, task=task)   # sets taskId and contextId
task = client.call("SendMessage", {"message": reply})["task"]
```

```text
2. SendMessage, then the agent needs more input
   task c23ccf6e: TASK_STATE_INPUT_REQUIRED - What's your maximum price per night, in EUR?
   (same taskId, data part {'max_per_night': 150})
   task c23ccf6e: TASK_STATE_COMPLETED
   artifact 'booking': Booked Casa Azul, 128 EUR/night, 2 nights.
   artifact 'booking': {"hotel": "Casa Azul", "city": "Lisbon", "nightly_eur": 128, "nights": 2, "confirmation": "HB-C23CCF"}
```

答案以 `data` 部分返回，是结构化 JSON 而非散文，因此远程智能体不必解析「大约一百五十」。产物两者都有：给人看的文本部分，给代码看的数据部分。

### 第 3 步：长任务的三种方式

默认情况下 `SendMessage` 会等到任务完成或暂停。使用 `configuration.returnImmediately`，它立即返回，客户端进行轮询：

```text
3. returnImmediately, then poll GetTask
   states seen: TASK_STATE_WORKING -> TASK_STATE_COMPLETED; result: Booked Alfama Rooms, 96 EUR/night, 2 nights.
```

如果卡片说 `streaming: true`，客户端也可以流式传输：

```text
4. SendStreamingMessage: events as they happen
   statusUpdate: TASK_STATE_WORKING - Searching Lisbon hotels under 200 EUR
   artifactUpdate: Booked Hotel Tejo, 172 EUR/night, 2 nights.
   statusUpdate: TASK_STATE_COMPLETED
```

每个 SSE 事件的 `result` 持有 `task`、`message`、`statusUpdate` 或 `artifactUpdate` 之一。对于耗时数小时的任务，A2A 还定义了向客户端 webhook 推送通知，不过本服务器不提供（`pushNotifications: false`）。

### 第 4 步：取消与错误

```text
5. CancelTask while it's working
   TASK_STATE_CANCELED - Cancelled before booking; nothing was reserved.

6. Errors
   GetTask with an unknown id         -> -32001 Task not found (TASK_NOT_FOUND)
   CancelTask on a completed task     -> -32002 Task cannot be canceled (TASK_NOT_CANCELABLE)
   a method this agent doesn't have   -> -32601 Method not found (METHOD_NOT_FOUND)
   a request outside its skills       -> TASK_STATE_REJECTED - I can only book hotels in cities I know: Lisbon
```

错误在 `data` 中携带一个 `google.rpc.ErrorInfo` 条目，带有机器可读的 `reason`。具体代码请查看你的 SDK 错误表；原因字符串才是稳定的部分。注意最后一行：「我做不到」不是协议错误。请求本身没问题，是智能体拒绝了这个任务。

### 运行测试

```bash
python3 -m unittest -v
```

## 使用它

| 工具 | 角色 |
|------|------|
| A2A SDK（Python、JavaScript、Java、Go、.NET） | 三种绑定（JSON-RPC、gRPC、HTTP+JSON）的服务器和客户端类 |
| 智能体框架（Google ADK 等） | 通过 A2A 暴露一个智能体，或把远程 A2A 智能体作为子智能体调用 |
| A2A Inspector / TCK | 检查一个在线智能体；检查一致性 |
| 智能体卡片签名 | 卡片上的 JWS 签名，使客户端能验证发布者 |

安全性沿袭阶段 7：双向认证（卡片上的 `securitySchemes`），把产物和状态消息当作不可信输入（阶段 7 · 第 11 课），委派任务时只给所需的数据。

## 交付它

`outputs/skill-a2a-integration.md` 是一项通过 A2A 暴露或调用智能体的技能：编写诚实的卡片、选择输入和输出模式、任务状态转换、多轮输入、轮询与流式与推送的选择、取消、错误、版本和安全审查。

## 练习

1. **简单。** 给卡片增加第二个技能 `cancel-booking` 并实现它。鉴于 `SendMessage` 并不指明技能，客户端如何判断一条消息针对哪个技能？
2. **中等。** 让客户端成为一个 LLM 工具：`delegate_to_hotel_agent(request)` 返回产物文本，或在任务需要输入时返回智能体的问题。在模型的各轮之间 `taskId` 应该如何处理？
3. **中等。** 实现按 `contextId` 过滤的 `ListTasks`，并用 `contextId` 把三次相关预订归为一次行程。
4. **困难。** 让 v0.3 和 v1.0 并行服务：卡片中增加第二个 `protocolVersion: "0.3"` 的接口，接受 `message/send` 并返回 `"completed"` 和 `{"kind": "text"}` 部分。写一个优先使用 1.0 并在失败时回退的客户端。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| A2A | 「智能体对智能体（agent-to-agent）」 | 一个开放协议（Linux 基金会项目），供智能体互相发现和委派 |
| 智能体卡片 | 「智能体清单（agent manifest）」 | 位于 `/.well-known/agent-card.json` 的 JSON，描述智能体的技能、接口和认证 |
| 任务 | 「作业（job）」 | 一个有 ID、状态、历史和产物的工作单元 |
| 产物 | 「输出（output）」 | 任务产生的内容，由文本、数据或文件部分组成 |
| 不透明智能体 | 「黑盒（black box）」 | 远程智能体的提示、模型和工具从不暴露给客户端 |
| 上下文 | 「对话 ID（conversation id）」 | `contextId` 把相关任务和消息归为一组 |

## 延伸阅读

- [A2A 协议规范](https://a2a-protocol.org/latest/specification/)
- [A2A v1.0 的新特性](https://github.com/a2aproject/A2A/blob/main/docs/whats-new-v1.md)
- [GitHub 上的 A2A](https://github.com/a2aproject/A2A)
- [A2A 与 MCP](https://a2a-protocol.org/latest/topics/a2a-and-mcp/)
- [RFC 8615：Well-Known URIs](https://datatracker.ietf.org/doc/html/rfc8615)
