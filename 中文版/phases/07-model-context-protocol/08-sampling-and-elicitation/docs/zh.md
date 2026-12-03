# 采样与引出

> 有时服务端需要只有客户端那边才有的东西：用户的回答，或客户端模型的补全。在无状态协议中，服务端不会回调。它返回一个带给自己签名便笺的「需要输入」，客户端带着答案重试原请求。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 7 · 第 3、5 课；阶段 2 · 第 8 课
**Time:** 约 45 分钟

## 学习目标

- 实现多轮往返请求（Multi Round-Trip Requests，MRTR）：带 `inputRequests` 和 `requestState` 的 `input_required` 结果，以及完成这些请求并带 `inputResponses` 重试的客户端。
- 在表单模式下用引出（elicitation）获取缺失的非敏感细节，在 URL 模式下处理任何涉及凭据的事情，并处理接受、拒绝和取消。
- 解释采样（sampling）、它在 2026-07-28 中为何被弃用，以及迁移路径。
- 把 `requestState` 当作攻击者可控的数据：对它签名，绑定到用户、请求和较短的过期时间，并在重要场景强制单次使用。

## 问题所在

模型调用 `book_room(room="Atlas", date="2026-12-03")`。服务端需要参会人数，而模型没有发送、也不应该猜测。返回错误会让模型在下一轮编造一个数字。服务端真正想要的是去问人。

较早的修订版通过让服务端在调用中途向客户端发送自己的请求（`elicitation/create`、`sampling/createMessage`）并等待答案来处理这种事。那需要一个活着的、双向的连接，钉死在一个服务端实例上，并且在人类阅读表单期间保持状态。在无状态 HTTP 部署中（第 6 课），接收答案的实例可能不是提出问题的那个。

## 核心概念

```
 client                                              server (any instance)
   │ tools/call book_room {room, date}         id 1  │
   │ ─────────────────────────────────────────────►  │  needs attendees
   │ ◄─────────────────────────────────────────────  │
   │   resultType: "input_required"                  │
   │   inputRequests: {details: elicitation/create, form, schema}
   │   requestState: "<signed: user, request digest, expiry, step>"
   │                                                 │
   │  ask the user, get {attendees: 6}               │
   │                                                 │
   │ tools/call book_room {room, date}         id 2  │  verify state, finish
   │   inputResponses: {details: {action: accept, content: {...}}}
   │   requestState: (echoed exactly)                │
   │ ─────────────────────────────────────────────►  │
   │ ◄──────────────── resultType: "complete" ─────  │
```

**规则。** 只有 `tools/call`、`prompts/get` 和 `resources/read` 可以返回 `input_required`。结果中包含 `inputRequests`、`requestState` 或两者。重试是一个带新 id 的新请求。客户端原样回显 `requestState`，不读取也不修改它。服务端绝不发送客户端未在 `clientCapabilities` 中声明的输入请求类型（而是以 -32021 失败，并点明所需的能力）。如果答案缺失或无效，服务端会再次询问，而不是报错。

**引出**用来问用户。

| 模式 | 用于 | 形态 | 绝不 |
|------|------|------|------|
| `form` | 缺失的细节：数量、选项、日期 | `requestedSchema`：一个由字符串、数字、布尔值、枚举组成的扁平对象 | 密码、令牌、密钥、卡号 |
| `url` | 登录、支付、任何敏感事项 | 一个客户端完整展示、且仅在同意后打开的 URL | URL 本身中的凭据 |

用户的回答是 `accept`（表单时带 `content`）、`decline`（拒绝）或 `cancel`（关闭）。客户端声明它支持哪些模式：`{"elicitation": {"form": {}, "url": {}}}`。

**采样**向客户端的模型请求补全（`sampling/createMessage`），这样服务端无需自己的 API key 就能使用 LLM。它在 **2026-07-28 中已被弃用**，与 Roots 和 Logging 一起：在弃用期内它仍然可用，但新服务端不应使用。推荐的迁移路径是服务端直接调用模型提供商。两个实际问题解释了这一变化：借用一个模型的服务端会用用户没写的提示词消耗用户的配额，而且每个这样的请求在客户端都需要人工审核步骤才安全。

**requestState** 让服务端保持无状态：它把恢复所需的东西（哪一步、一个 nonce）放进一个不透明字符串，并在重试时拿回来。规范说要把它当作攻击者可控的。如果它影响服务端的行为，服务端必须保护其完整性（HMAC 或认证加密），并应把它绑定到已认证用户、原始请求（方法加参数摘要）和较短的过期时间。签名阻止不了同一份有效状态被提交两次；必须至多发生一次的操作需要服务端侧的检查。

## 动手构建

```bash
cd code
python3 main.py
```

订房服务端和客户端在进程内运行。填表单的「用户」和回答采样请求的客户端「模型」都是脚本化的。

### 第 1 步：索要细节

```python
return self.ask(principal, req_digest, {"details": {"method": "elicitation/create", "params": {
    "mode": "form",
    "message": f"Booking {args['room']} on {args['date']}. How many people, and do you need a projector?",
    "requestedSchema": {"type": "object", "properties": {
        "attendees": {"type": "integer", "minimum": 1, "maximum": 12, "title": "Attendees"},
        "projector": {"type": "boolean", "title": "Projector", "default": False}},
        "required": ["attendees"]}}}}, {"step": "details", "nonce": secrets.token_hex(8)})
```

客户端的循环：

```python
if result["resultType"] == "complete":
    return ...
responses = {k: self.fulfil(req) for k, req in result.get("inputRequests", {}).items()}
params = {"name": name, "arguments": arguments, "inputResponses": responses}
if "requestState" in result:
    params["requestState"] = result["requestState"]
```

```text
1. Elicitation (form): the tool needs details the model didn't have
  id 1 -> input_required: details (elicitation/create)
    user sees form: "Booking Atlas on 2026-12-03. How many people, and do you need a projector?" -> accept {'attendees': 6, 'projector': True}
  -> Booked Atlas on 2026-12-03 for 6 with projector.
```

### 第 2 步：错误答案与没有答案

```text
2. Invalid answer: the server asks again instead of failing
  id 1 -> input_required: details (elicitation/create)
    user sees form: "Booking Atlas on 2026-12-04. How many people, and do you need a projector?" -> accept {'attendees': 40}
  id 2 -> input_required: details (elicitation/create)
    user sees form: "Attendees must be a whole number from 1 to 12." -> accept {'attendees': 9}
  -> Booked Atlas on 2026-12-04 for 9 without projector.

3. The user says no
  decline  -> isError: Not booked: the user declined to give details.
  cancel   -> isError: Not booked: the user dismissed the form.

4. A client that didn't declare elicitation is never sent a form
  -> error -32021: Missing required client capability {'requiredCapabilities': {'elicitation': {'form': {}}}}
```

拒绝是正常结果，因此它是模型可以读取的工具结果（「未预订」），而不是协议错误。客户端还会限制轮数，于是一直询问的服务端无法无限循环。

### 第 3 步：采样，以及取代它的东西

```text
5. Sampling (deprecated): the server borrows the client's model, with the user's approval
  id 1 -> input_required: summary (sampling/createMessage)
    user reviews the server's prompt for the client's model -> approve
  -> Summary (scripted-model): Customers like the new search but find checkout slow on mobile.
  without sampling -> isError: Summary unavailable: this client doesn't offer sampling. (The migration path: the server calls its own model provider.)
```

在 MRTR 下，采样请求与表单走同样的路径。客户端在运行前把服务端想发给模型的内容展示给用户。可靠需要摘要的服务端应该自己掌控模型调用；采样只对仍然提供它的客户端有效。

### 第 4 步：用于登录的 URL 模式

```text
6. Elicitation (URL): credentials go to a web page, not through the client
  id 1 -> input_required: link (elicitation/create)
    user sees link https://calendar.example/connect?user=ben (full URL shown) -> accept
  -> Calendar connected.
  cy opens the link but closes the tab, then dismisses the second prompt:
  id 1 -> input_required: link (elicitation/create)
    user sees link https://calendar.example/connect?user=cy (full URL shown) -> accept
  id 2 -> input_required: link (elicitation/create)
    user sees link https://calendar.example/connect?user=cy (full URL shown) -> cancel
  -> isError: Calendar not connected: the user declined.
```

密码进入日历提供商的页面，绝不经过 MCP 客户端或模型的上下文。接受只意味着「我打开了它」；重试告诉服务端检查登录是否真的发生，如果没有，就再次询问。

### 第 5 步：受攻击的 requestState

```python
if state["sub"] != principal:
    raise RPCError(-32602, "Invalid requestState: issued to another user")
if state["req"] != request_digest:
    raise RPCError(-32602, "Invalid requestState: issued for a different request")
```

```text
7. requestState is attacker-controlled input
  echoed unchanged, same user and request        -> Booked Atlas on 2026-12-07 for 2 without projector.
  the same state sent a second time              -> Already booked with this confirmation; nothing changed.
  edited payload (signature no longer matches)   -> -32602 Invalid requestState: signature
  replayed by another user                       -> -32602 Invalid requestState: issued to another user
  replayed for a different room                  -> -32602 Invalid requestState: issued for a different request
  presented after its 5-minute expiry            -> -32602 Invalid requestState: expired
```

第二行是签名抓不到的那种：状态是真实的。其中的 nonce 与已用 nonce 集合核对，使预订只发生一次。（这里集合放在内存中；多实例部署需要把它放到共享存储中，或在预订系统自身使用幂等键，阶段 2 · 第 7 课。）

### 第 6 步：客户端侧策略

```text
8. Client policy: forms never collect secrets
    client policy: form asks for ['api_key']; secrets never go through forms -> decline
  -> {'action': 'decline'}
```

提出要求的是服务端，而服务端可能是恶意的（第 11 课）。客户端无论服务端消息说什么，都执行自己的规则。

### 运行测试

```bash
python3 -m unittest -v
```

## 应用场景

| 场景 | 使用 |
|------|------|
| 工具缺少只有用户知道的细节 | 在 `tools/call` 内部进行表单引出 |
| 连接第三方账号、支付、登录 | URL 引出 |
| 服务端想用 LLM 做摘要或分类 | 它自己的模型提供商（采样已弃用） |
| 危险动作需要确认 | 宿主自己的批准关卡（阶段 2 · 第 8 课）；引出是服务端在问，批准是宿主在决定 |
| 不支持引出的客户端 | 以 -32021 失败，或返回一条告诉模型缺什么的 `isError` 结果 |

## 交付成果

`outputs/skill-mrtr-elicitation.md` 是一项技能，用于通过 MRTR 把用户输入加入 MCP 工具：何时引出、何时失败，表单与 URL 模式，`requestState` 设计（签名、绑定、过期、必要时单次使用），能力检查，客户端完成规则，以及从采样迁移。

## 练习

1. **简单。** 给预订表单添加一个 `enum` 字段（`"layout": ["boardroom", "theatre", "u-shape"]`），并在脚本化用户的回答中展示它。
2. **中等。** 在 `prompts/get` 中使用 MRTR：一个 `weekly_report` 提示词，当 `team` 参数缺失时询问用户属于哪个团队。
3. **中等。** 对 `requestState` 加密而不只是签名，让客户端无法读取步骤或 nonce。这在什么时候重要？
4. **困难。** 把两个 `RoomServer` 实例放在轮询之后（第 6 课），仅共享签名密钥。展示当重试落到另一个实例时引出流程仍然有效，以及双重提交检查现在为何需要共享存储。

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| MRTR | 「多轮往返」 | 服务端返回 `input_required`；客户端带着答案重试原请求 |
| `inputRequests` | 「服务端需要什么」 | 服务端选择的键到引出、采样或 roots 请求的映射 |
| `inputResponses` | 「答案」 | 客户端对每个键的结果，在重试时发送 |
| `requestState` | 「续接令牌」 | 重试时原样回显的不透明服务端数据；验证前视为攻击者可控 |
| 引出 | 「问用户」 | 客户端向用户展示的表单（非敏感字段）或 URL（任何敏感事项） |
| 采样 | 「借模型」 | 服务端向客户端的模型请求补全；2026-07-28 中已弃用 |

## 延伸阅读

- [MCP 规范 2026-07-28：多轮往返请求](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/mrtr)
- [MCP 规范 2026-07-28：引出](https://modelcontextprotocol.io/specification/2026-07-28/client/elicitation)
- [MCP 规范 2026-07-28：已弃用特性](https://modelcontextprotocol.io/specification/2026-07-28/deprecated)
- [MCP 2026-07-28 变更日志](https://modelcontextprotocol.io/specification/2026-07-28/changelog)
- [Python 文档，hmac：compare_digest](https://docs.python.org/3/library/hmac.html#hmac.compare_digest)
