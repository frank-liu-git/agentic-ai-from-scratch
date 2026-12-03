---
name: structured-output
description: >
  从模型那里获得可靠的 JSON：选择服务商支持的最强模式（Schema 约束输出，其次是 JSON 模式，
  最后是仅靠提示词加提取），编写 JSON Schema，验证服务器确实支持所用到的每一项 Schema 特性，
  并加上带具体错误的客户端提取与校验。当 Agent 把模型输出解析为工具参数、路由决策或记录时使用。
---

# 结构化输出

## 1. 选择模式

Schema 模式（OpenAI json_schema strict、Ollama format=<schema>、vLLM 引导解码、Anthropic 工具
input_schema） > JSON 模式 > 仅提示词。绝不要把仅提示词加一个裸 json.loads 就上线。

## 2. 编写 Schema

每个字段都设为 required，additionalProperties: false，类别用 enums，可选值用 ["string","null"]，
id 用 patterns。只使用服务器支持特性。

## 3. 验证服务器

对每个服务器 / 模型发送一次确切的 Schema。留意：错误、崩溃（Ollama 0.15.1 的运行器遇到 `\d`
模式会崩溃；`[0-9]` 则正常），以及被悄悄忽略的约束。简化到能工作为止。

## 4. 客户端永远要做

- 检查停止原因：任何模式下被截断的回复都是无效的。
- 提取：先严格解析，再试代码围栏，最后试第一个 {...}。
- 校验并返回具体错误（字段、期望、实际）以便重试（阶段 1 · 第 7 课）。

## 5. 测量

在有标注的样本上，逐个模式测量：严格解析率、Schema 有效率、字段正确率。Schema 模式修好的是
形态；字段正确率衡量的是 Schema 无法强制的含义。

参考：Agentic AI from Scratch，阶段 1，第 6 课。
