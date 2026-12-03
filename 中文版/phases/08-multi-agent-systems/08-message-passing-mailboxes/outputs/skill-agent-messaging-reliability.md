---
name: agent-messaging-reliability
description: >
  让消息传递智能体可靠：信封字段（id、sender、recipient、kind、correlation id、attempt、deadline）、
  带超时和相同 ID 重发的请求／回复、带去重存储和保留窗口的幂等处理器、有界邮箱及每个边的背压策略
  （等待 vs 拒绝）、重试上限和带告警的死信队列，以及带丢弃和重复投递的测试。当智能体通过队列、
  代理或 actor 运行时通信，或者重试导致重复的副作用时使用。
---

# 智能体消息可靠性（Agent Messaging Reliability）

## 1. 信封

id（唯一，重发时稳定不变）、sender、recipient、kind、body、correlation_id（在回复上）、attempt、deadline。记录每一个信封。

## 2. 请求／回复

带超时地等待 correlation_id；用相同 ID 重发；限制重试次数；把「没有回复」作为观察结果呈现给调用者，而不是让它崩溃。

## 3. 幂等性

每个有副作用的处理器都检查以消息 ID（或业务键）为键的去重存储；保留时间长于最大重发窗口；在同一消费者的多个实例之间共享。

## 4. 背压

给每个邮箱设置上限。内部边：生产者等待。外部边：带 retry-after 拒绝。监控队列深度和消息存在时间。

## 5. 失败

处理器失败时用退避重试 N 次；然后连同错误一起死信。未知接收方 -> 死信。DLQ 增长时告警；提供重放工具。

## 6. 测试

确定性地注入丢弃和重复；断言副作用恰好发生一次。

参考：Agentic AI from Scratch，阶段 8，第 8 课。
