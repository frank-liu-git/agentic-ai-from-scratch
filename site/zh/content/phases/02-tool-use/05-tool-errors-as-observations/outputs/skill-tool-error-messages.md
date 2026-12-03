---
name: tool-error-messages
description: >
  把智能体的工具错误重写成面向模型的观察结果：带类型的类别（not_found、invalid_input、
  rate_limited、permission_denied 等）、在消息中引用出错的值、可重试标志、提示，
  以及工具能算出正确值时的 did_you_mean。移除原始 traceback，并衡量模型下一次调用是否恢复。
  当智能体重复失败调用或出错后放弃时使用。
---

# 工具错误消息

## 1. 找出错误

列出每个工具当前所有失败的方式，以及模型目前收到的文本。标记原始 traceback（它们还会泄露路径）、光秃秃的 "error"/"failed"，以及没有引用出错值的消息。

## 2. 给它们分类

错误类带有一个类别和一个可重试标志。只有瞬时失败（速率限制、超时、5xx）才是可重试的。

## 3. 为模型写每条消息

{"error": kind, "tool": name, "message": "<what happened, bad value quoted>", "retryable": bool,
 "hint": "<general rule>", "did_you_mean": {<param>: <exact corrected value>}}
当工具能算出来时（匹配的 id、改名的实体、相对日期、单位名称），计算 did_you_mean。

## 4. 衡量恢复

构建一段第一次调用就已失败的对话；每种风格询问 3–5 次下一次调用。在可重试错误上通过说明不了什么（模型默认会重复调用）。

## 5. 考虑改为修复工具

如果工具能毫不含糊地解析输入（某个星期几、缺失的前缀），就接受它，并在结果中说明它解析成了什么，而不是依赖模型自我纠正。

参考：Agentic AI from Scratch，阶段 2，课程 5。
