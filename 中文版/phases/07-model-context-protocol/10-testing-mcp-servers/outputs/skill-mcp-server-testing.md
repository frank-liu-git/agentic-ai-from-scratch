---
name: mcp-server-testing
description: >
  发布前用黑盒一致性框架测试 MCP 服务端（discover、id 回显、错误码、_meta 与版本检查、畸形
  JSON、通知、带 ttlMs/cacheScope 的稳定列举、合法名称与 schema、未知工具），用带种子的 schema
  引导模糊测试检查崩溃、挂起和畸形回复，做卫生检查（stdout 干净、stdin 关闭时退出、延迟），
  并用 tools/list 快照差异在出现破坏性变更时让 CI 失败。当发布或升级 MCP 服务端，或宿主报告
  某个服务端不稳定时使用。
---

# MCP 服务端测试

## 1. 各层

对处理程序的单元测试（快）；针对真实进程的一致性框架（每次提交）；带种子的模糊测试（每次提交，
固定种子加上每晚一个随机种子）；快照差异（每次提交）；工具使用的模型评估（发布前）。

## 2. 一致性清单

server/discover 列出当前版本；每个结果都有 resultType；id 原样回显（类型也要）；-32601 未知方法；
-32602 缺失 _meta／未知工具；-32022 带 `supported`；-32700 坏 JSON 且继续运行；通知不回复；
确定性的 tools/list 带 ttlMs 和 cacheScope；合法工具名；inputSchema 类型为 object；错误参数类型
→ isError 结果。

## 3. 模糊测试

从每个 inputSchema 出发：基本合法的值，加上错误类型、null、多余／缺失字段、空字符串和极长字符串、
unicode、换行、看起来像注入的字符串、枚举之外的值。每次回复都必须格式良好；分别统计崩溃和挂起；
崩溃后重启；缩减失败的输入。

## 4. 卫生

stdout 上只有 JSON-RPC；日志在 stderr；stdin 关闭时迅速退出；tools/list 延迟预算。

## 5. 快照差异

提交 tools/list 输出。BREAKING：工具被移除、参数被移除、变成必填、类型改变、枚举收窄 →
让 CI 失败，除非做了版本化。ok：新工具、新可选参数。review：描述变更。

参考资料：Agentic AI from Scratch，阶段 7，第 10 课。
