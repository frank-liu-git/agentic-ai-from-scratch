---
name: agent-event-stream
description: >
  给智能体循环加上类型化事件流：run_start、step_start、文本 delta、tool_call、
  tool_result、step_end、final 和 error 事件，都带时间戳。把循环改成生成器，
  按 index 合并流式工具调用片段，为浏览器加入 Server-Sent Events 输出，
  通过 generator close 实现取消，并加入计时指标。
  当用户盯着转圈等待，或 UI 需要在工具调用和结果发生时展示它们时使用本技能。
---

# 智能体事件流

## 1. 定义事件

`{type, step, data, t}`，类型有：run_start、step_start、text（delta）、tool_call（id、name、
arguments）、tool_result（id、name、output、ms）、step_end、final（answer、steps）、error（message）。
`t` 是自运行开始以来的秒数，来自一个可注入的时钟。

## 2. 改造循环

把循环变成生成器。文本 delta 立即产出。按 `index` 累积工具调用片段
（id 和 name 只到达一次，参数分片段到达），只在完整时产出 `tool_call`。
每次工具运行后产出 `tool_result`。包裹模型的流，让异常变成 `error` 事件。

## 3. 消费者

- 终端：内联打印文本，每次工具调用和结果各一行。
- 浏览器：每个事件输出 `event: <type>\ndata: <json>\n\n`，data 里的换行做 JSON 转义。
- 指标：首个事件、首次工具调用、首个文本、最终答案。

## 4. 取消

用户停止时，消费者对生成器调用 `close()`。测试关闭后不再发起模型调用。

## 5. 测试

事件顺序；文本 delta 等于最终答案；交错的片段合并成独立的调用；
取消；流失败产出 error 事件；SSE 分帧。

参考：Agentic AI from Scratch，第 3 阶段，第 7 课。
