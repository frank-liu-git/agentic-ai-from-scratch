---
name: validate-and-repair
description: >
  为把模型输出转成数据的代码添加三层校验（带路径限定错误的 JSON Schema 形态检查、转换成带类型的
  对象、跨字段业务规则），再加上把错误反馈给模型的有界修复循环。报告首次尝试和修复后的成功率。
  当模型输出会变成记录、工具参数或决策时使用。
---

# 校验与修复

## 1. 形态

用 JSON Schema，设置 required、additionalProperties: false、enums、patterns、minimum/maximum、minItems。
每条错误都带路径：`$.items[1].qty: expected integer, got string`。

## 2. 类型

转换成带类型的对象（dataclass 或 Pydantic）：嵌套类、列表、Optional、Literal。
绝不让原始 dict 深入程序内部。

## 3. 含义

把 Schema 表达不了的规则写成对带类型对象的普通函数：总额等于求和、结束时间晚于开始时间、
id 存在于数据库中、值出现在源文本里。

## 4. 修复循环

失败时，附上模型的回复和一条列出所有错误的信息，要求只返回修正后的 JSON，然后重试。
限制在 2–3 次尝试。放弃时不返回结果，并附上每次尝试的错误。

## 5. 测量并保留

记录：首次有效、修复后有效、平均尝试次数，以及（在有标注数据上）正确率。
「有效但错误」是存在的。每发现一个就把它变成一条新规则或一个测试用例。

参考：Agentic AI from Scratch，阶段 1，第 7 课。
