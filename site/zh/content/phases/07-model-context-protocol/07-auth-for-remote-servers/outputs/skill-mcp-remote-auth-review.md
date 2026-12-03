---
name: mcp-remote-auth-review
description: >
  对照 MCP 的 OAuth 2.1 配置审查远程（HTTP）MCP 服务端及其客户端的授权：受保护资源元数据与
  401/403 WWW-Authenticate 质询、授权服务端发现、PKCE S256、资源参数与受众校验、state 和 iss
  检查、客户端注册（客户端 ID 元数据文档、预注册、已弃用的 DCR）、范围设计与升级、令牌处理，
  以及禁止令牌透传规则。当把 MCP 服务端暴露到 localhost 之外，或客户端认证失败时使用。
---

# MCP 远程认证审查

## 1. 服务端发现

- 提供 `/.well-known/oauth-protected-resource`，含 `resource`（规范 URI，无尾部斜杠、无片段）
  和 `authorization_servers`。
- 401：`WWW-Authenticate: Bearer resource_metadata="...", scope="<最小范围>"`。
- 403：`error="insufficient_scope"`、`scope` 包含该操作所需的一切、`resource_metadata`。

## 2. 服务端令牌检查（每个请求）

只用 Authorization 头部（绝不用查询字符串）。签名／内省、`iss`、`exp`、`aud` 等于本服务端的
规范 URI、范围覆盖该操作（尊重范围层次）。失败：401 无效或过期，403 范围不足。

## 3. 绝不透传令牌

下游调用使用为下游 API 签发的令牌（自有客户端凭据或令牌交换）。拒绝并非为本服务端签发的令牌。

## 4. 客户端流程

PRM → AS 元数据（先 RFC 8414，后 OIDC）→ 要求 S256 → 记录签发者和 state → 带 `resource`、
最小 `scope`、PKCE 授权 → 检查 `state` 和 `iss` → 带 `code_verifier` 和 `resource` 请求令牌
→ 按服务端和签发者为键存储令牌。

## 5. 升级

收到 403 时：取已授予范围与质询范围的并集，重新授权，有限次数重试。

## 6. 注册

优先使用客户端 ID 元数据文档（HTTPS URL 作为 client_id，精确的重定向 URI）；否则预先注册；
DCR 仅用于旧版授权服务端。

## 7. stdio

没有 OAuth 流程；凭据来自环境，最小权限。

参考资料：Agentic AI from Scratch，阶段 7，第 7 课。
