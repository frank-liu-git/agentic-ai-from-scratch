---
name: agent-budget
description: >
  给智能体循环添加成本和步数预算：逐步计量 usage（prompt 和 completion token），
  用可配置的表格给它定价，对步数、输入 token、输出 token、美元和秒强制执行限制，
  在 80% 时警告模型让它收尾，裁剪过长的工具观察，并打印每步成本表。
  当智能体运行昂贵、缓慢或成本未知时使用本技能。
---

# 智能体预算

## 1. 计量

每次模型调用后，读取 `usage.prompt_tokens` 和 `usage.completion_tokens`。
每步记录一行：输入、输出、累计输入、成本、耗时秒数。有 `usage` 时绝不用估算。

## 2. 定价

把价格保存在配置里：每个模型每百万 token 的 `(input, output)` 美元价格。
不要硬编码你今天没在服务方定价页核对过的价格。

## 3. 限制

每次模型调用前强制执行：最大步数、最大输入 token、最大输出 token、最大美元、最大秒数。
停止原因点名该限制（`budget:usd`）。注入时钟，让测试永不休眠。

## 4. 警告

一旦任一限制超过 80%，追加一条 user 消息：「Budget notice: N% of your <limit> budget is
used. Finish with the information you have; make at most one more tool call.」

## 5. 缩减

- 裁剪工具观察（头部和尾部，加上说明裁掉多少的标记）。
- 让工具优先返回关键事实。
- 考虑把超过几步的观察做摘要。
- 对稳定前缀使用服务方的 prompt caching。

## 6. 用真实数字验证

把固定记录重放到真实端点，比较每项改动前后每步的 `prompt_tokens`。
检查模型的聊天模板：它会在步骤之间增加或删除内容（工具定义）。

参考：Agentic AI from Scratch，第 3 阶段，第 11 课。
