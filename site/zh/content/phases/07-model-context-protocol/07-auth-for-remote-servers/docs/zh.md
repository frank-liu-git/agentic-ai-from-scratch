# 远程服务端的认证

> 远程 MCP 服务端就是一个 OAuth 2.1 资源服务端。它告诉客户端去哪里获取令牌，只接受为它签发的令牌，在某项操作需要时请求更大的权限范围，并且绝不把用户的令牌交给别人。每一条规则都封堵了一种特定的攻击。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 7 · 第 6 课
**Time:** 约 50 分钟

## 学习目标

- 实现发现链：带 `WWW-Authenticate` 的 401、受保护资源元数据（RFC 9728），然后是授权服务端元数据（RFC 8414）。
- 运行带 PKCE（S256）、`resource` 参数（RFC 8707）、`state` 与 `iss` 检查的授权码流程，并使用客户端 ID 元数据文档作为 client id。
- 在服务端校验令牌：签名、签发者、过期时间和受众，且只接受来自 `Authorization` 头部的令牌。
- 通过升级授权处理 `insufficient_scope`，并解释为什么禁止令牌透传。

## 问题所在

第 6 课的服务端对任何能够访问它的请求都予以答复。在 localhost 上这没问题，但对一个保存着用户笔记、邮件或公司数据的服务端来说就错了。远程服务端需要知道谁在调用，以及他们被允许做什么。

手工制作的 API key 不太适合 MCP。用户把一个服务端 URL 加到别人写的宿主里，而宿主此前从没听说过这个服务端。要求用户把长期有效的 key 粘贴到每个工具里，意味着 key 被到处复制、从不限定范围、从不轮换。需要的是一种标准方式，让任何客户端都能发现如何为任何服务端获取令牌，让用户准确批准客户端可以做什么，并获得一个在其他地方毫无用处的短期令牌。

这就是 OAuth。MCP 为 HTTP 传输使用它的一个特定且收紧的子集。（对于 stdio 服务端，规范说改为从环境中获取凭据：服务端以用户身份运行在用户机器上。）

## 核心概念

```
 client                       notes MCP server              authorization server
   │  POST /mcp (no token)          │                               │
   │ ─────────────────────────────► │                               │
   │  401 WWW-Authenticate: Bearer resource_metadata="…/.well-known/oauth-protected-resource", scope="notes:read"
   │ ◄───────────────────────────── │                               │
   │  GET /.well-known/oauth-protected-resource                     │
   │ ─────────────────────────────► │  {resource, authorization_servers: [AS]}
   │  GET AS/.well-known/oauth-authorization-server ───────────────►│  endpoints, S256, issuer
   │  (browser) /authorize?client_id=<metadata URL>&code_challenge=…&resource=<server>&scope=…&state=…
   │ ──────────────────────────────────────────────────────────────►│  user consents
   │  redirect ?code=…&state=…&iss=AS ◄─────────────────────────────│
   │  POST /token code + code_verifier + resource ─────────────────►│  {access_token, aud=server, scope}
   │  POST /mcp  Authorization: Bearer … ►│ checks sig, iss, exp, aud, scope
```

| 机制 | 阻止什么 |
|------|----------|
| 受保护资源元数据 | 客户端需要针对每个服务端做配置才能找到授权服务端 |
| PKCE（S256） | 被盗的授权码被没有 verifier 的人兑换 |
| `resource` 参数 + 受众检查 | 为服务端 A 签发的令牌在服务端 B 重放 |
| `state` | 重定向时的跨站请求伪造 |
| `iss` 检查（RFC 9207） | 混淆攻击：来自一个授权服务端的代码被送到另一个的令牌端点 |
| 一次性、短期有效的代码 | 被截获代码的重放 |
| 令牌只放在 `Authorization` 头部 | 令牌通过 URL、日志和 Referer 头部泄露 |
| `insufficient_scope` + 升级 | 初始授权过宽：从小开始，操作需要时再增加范围 |
| 禁止令牌透传 | 服务端拿着用户凭据变成「糊涂代理人」 |

**客户端注册。** 授权服务端需要知道客户端是谁。按优先级：**客户端 ID 元数据文档**（`client_id` 是一个 HTTPS URL；授权服务端在那里抓取一个 JSON 文档，列出客户端名称和重定向 URI）、预先注册，或动态客户端注册（在 MCP 中现已弃用）。

**令牌透传。** 如果笔记服务端需要调用日历 API，它必须为该 API 获取自己的令牌。把用户的笔记令牌转发过去，会破坏审计追踪，如果日历 API 不检查受众就绕过它的控制，并让任何能访问笔记服务端的人以用户的日历权限行动。规范直截了当地说：服务端不得接受或传递其他令牌。

## 动手构建

```bash
cd code
python3 main.py
```

三个服务端在随机的 localhost 端口上启动：一个授权服务端、笔记 MCP 服务端和一个日历 API。在输出中它们的 URL 显示为 `<auth-server>`、`<notes-mcp>` 和 `<calendar-api>`。用户的同意界面是模拟的（默认全部批准），抓取客户端元数据文档则用一次字典查找代替 HTTPS 抓取。

### 第 1 步：服务端告知去哪里

```python
def challenge(self, h, status, scope, error=None):
    parts = [f'error="{error}"'] if error else []
    parts += [f'resource_metadata="{self.base}/.well-known/oauth-protected-resource"', f'scope="{scope}"']
    h.reply(status, {...}, {"WWW-Authenticate": "Bearer " + ", ".join(parts)})
```

元数据文档命名服务端的规范 URI 及其授权服务端：

```python
{"resource": self.resource, "authorization_servers": [self.auth.base],
 "scopes_supported": ["notes:read"], "bearer_methods_supported": ["header"]}
```

### 第 2 步：客户端沿着链条走

```text
First contact: no token
  tools/call -> 401 scope="notes:read"
    protected resource metadata: resource=<notes-mcp> authorization_servers=[<auth-server>]
    authorization server metadata from /.well-known/oauth-authorization-server
    authorize: scope="notes:read" resource=<notes-mcp> PKCE S256
    token issued: scope="notes:read" expires_in=600
  retry with token -> Q3 planning: book the offsite
```

客户端请求的是质询中给出的范围，而不是服务端支持的一切。它先尝试 RFC 8414 元数据，再尝试 OpenID Connect 发现；如果授权服务端不支持 S256，就拒绝继续。重定向前，它记录签发者和 `state`；重定向返回时，两者都必须匹配。

```python
verifier, challenge = pkce_pair()          # verifier stays here; challenge = SHA-256(verifier)
...
"code_challenge": challenge, "code_challenge_method": "S256", "resource": prm["resource"]
...
if cb.get("iss") != expected_issuer:
    raise RuntimeError("authorization response iss doesn't match the expected issuer (mix-up?)")
```

### 第 3 步：升级

```text
Step-up: writing needs a scope we weren't given
  tools/call -> 403 insufficient_scope scope="notes:write"
    protected resource metadata: resource=<notes-mcp> authorization_servers=[<auth-server>]
    authorization server metadata from /.well-known/oauth-authorization-server
    authorize: scope="notes:read notes:write" resource=<notes-mcp> PKCE S256
    token issued: scope="notes:read notes:write" expires_in=600
  retry with token -> added note 2
  granted now: ['notes:read', 'notes:write']
```

新的请求是客户端已有的与质询要求的**并集**；否则获得 `notes:write` 就会丢掉 `notes:read`。客户端重试次数有限，因此用户不断拒绝某个范围时，会得到一个清晰的错误，而不是陷入循环。

### 第 4 步：服务端拒绝什么

```python
if (claims is None or claims["iss"] != self.auth.base or claims["exp"] < time.time()
        or claims["aud"] != self.resource):
    return self.challenge(h, 401, "notes:read", "invalid_token")
```

```text
What the MCP server rejects (status, error)
  valid token                                          200
  no token                                             401
  token sent in the query string                       401
  token minted for the calendar API (wrong audience)   401 invalid_token
  expired token                                        401 invalid_token
  scope edited after signing                           401 invalid_token
  token from another issuer                            401 invalid_token
```

这里的令牌是签名后的 JSON，是 JWT 的替身。真实服务端用授权服务端公布的密钥校验 JWT，或对不透明令牌做令牌内省（token introspection）。检查项相同。

### 第 5 步：授权服务端拒绝什么

```text
What the authorization server rejects
  stolen code, attacker has no PKCE verifier           400 invalid_grant: PKCE verification failed
  code redeemed for a different resource               400 invalid_target: resource differs from authorization
  code used a second time                              400 invalid_grant: unknown, used or expired code
  redirect_uri not in the client metadata document     400 invalid_request
```

### 第 6 步：令牌透传

`forward_to_calendar` 把用户的笔记令牌转发给日历 API：

```text
Token passthrough: forward_to_calendar sends the user's notes token to the calendar API
  calendar API that checks audience:   calendar refused: 401
  calendar API that skips the check:   calendar said: {"events": ["Mon 10:00 board meeting"]}
  (the notes server used a token it should never have forwarded; the second API trusted it)
```

日历 API 的受众校验救了第一种情况。你不能指望每个下游 API 都这么做，因此规则落在 MCP 服务端上：不要转发。要调用日历，笔记服务端应获取一个以日历为受众的令牌（用它自己的客户端凭据，或代表用户做令牌交换）。

### 运行测试

```bash
python3 -m unittest -v
```

测试还覆盖混淆攻击（元数据签发者不同于重定向中的 `iss`）、用户拒绝同意，以及用户从不授予某范围时的重试上限。

## 应用场景

| 部件 | 生产中 |
|------|--------|
| 授权服务端 | 你的身份提供商（Okta、Auth0、Entra ID、Keycloak、Cognito 等）或托管的 MCP 认证服务 |
| 令牌校验 | 带签发者 JWKS 的 JWT 库，或令牌内省 |
| MCP SDK 认证辅助 | 提供受保护资源元数据、构建 401/403 质询、校验令牌 |
| 宿主客户端 | 打开用户浏览器进行同意，按服务端和签发者存储令牌，刷新令牌 |
| API 网关 | 可以在流量到达 MCP 服务端之前校验令牌 |

## 交付成果

`outputs/skill-mcp-remote-auth-review.md` 是一项技能，用于审查远程 MCP 服务端及其客户端的认证：发现文档、质询头部、PKCE、资源参数与受众检查、范围设计与升级、注册方式、令牌存储，以及禁止令牌透传规则。

## 练习

1. **简单。** 从笔记服务端移除受众检查，重新运行「服务端拒绝什么」。哪一行变了？
2. **中等。** 添加刷新令牌：令牌端点随访问令牌返回一个刷新令牌，当调用因访问令牌过期得到 401 `invalid_token` 时，客户端使用它，而不是完整重新授权。
3. **中等。** 正确修复 `forward_to_calendar`：笔记服务端注册为自己的客户端，并从授权服务端获取一个以日历为受众的令牌。它应该请求哪些范围？
4. **困难。** 让范围具有层次（`notes:admin` 蕴含 `notes:write` 蕴含 `notes:read`）。更新服务端的范围检查和客户端的并集逻辑。规范要求服务端在这里做什么？

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| 资源服务端 | 「那个 API」 | MCP 服务端：接受并校验访问令牌 |
| 受保护资源元数据 | 「well-known 文档」 | RFC 9728 JSON，命名服务端的规范 URI 和授权服务端 |
| PKCE | 「Pixie」 | 代码交换的证明密钥：客户端通过揭示其先发送了哈希的 verifier，来证明是自己发起了流程 |
| 资源指示器 | 「受众」 | RFC 8707 `resource` 参数，命名令牌是为哪个服务端签发的；成为令牌的 `aud` |
| 升级授权 | 「请求更大范围」 | 在 403 `insufficient_scope` 后，用已授予与质询范围的并集重新授权 |
| 令牌透传 | 「转发令牌」 | 服务端把客户端的令牌传给另一个 API；在 MCP 中被禁止 |
| 客户端 ID 元数据文档 | 「CIMD」 | 一个作为 HTTPS URL 的 client id，指向客户端的元数据 JSON |

## 延伸阅读

- [MCP 规范 2026-07-28：授权](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization)
- [RFC 9728：OAuth 2.0 受保护资源元数据](https://datatracker.ietf.org/doc/html/rfc9728)
- [RFC 8707：OAuth 2.0 的资源指示器](https://www.rfc-editor.org/rfc/rfc8707.html)
- [RFC 7636：代码交换的证明密钥（PKCE）](https://datatracker.ietf.org/doc/html/rfc7636)
- [RFC 9207：OAuth 2.0 授权服务端签发者标识](https://datatracker.ietf.org/doc/html/rfc9207)
- [OAuth 2.1 草案](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-13)
