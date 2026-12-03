---
name: template-inspector
description: >
  打印并阅读开源模型的聊天模板，看清楚模型到底收到了什么：系统消息如何被合并、工具定义放在哪里、
  工具调用和工具结果如何渲染、生成提示词是什么。标记与 Agent 相关的意外情况（工具只出现在最后一条
  用户消息里、角色被重命名、字段被丢弃），并通过在原始模式下比较 token 计数来验证手工渲染。
  当开源模型在工具或多轮对话上表现异常时使用。
---

# 模板检查器（Template Inspector）

## 1. 获取模板

- Ollama：`ollama show <model> --template`
- Hugging Face：`tokenizer.chat_template`，或 `apply_chat_template(messages, tools=tools, tokenize=False)`
- vLLM / llama.cpp：`tokenizer_config.json` 中的 `chat_template`

## 2. 渲染真实对话

渲染四种情况并阅读输出：系统 + 用户；多轮；用户 + 工具；工具结果之后。

## 3. 检查

| 问题 | 为什么重要 |
|----------|----------------|
| 多条系统消息是否被合并？ | 后面的「system」指令可能没有落在你预期的位置 |
| 工具定义放在哪里？每一轮都有，还是只有最后一条用户消息？ | 工具可能在第一次工具调用之后就消失了 |
| 工具调用如何渲染？ | 告诉你模型被训练成写什么 |
| 工具结果拿到了什么角色？ | 有些模板会丢弃或重命名未知角色 |
| 生成提示词是什么？ | 预填充和原始模式都需要它 |

## 4. 验证

以原始模式发送你的渲染结果，再通过 chat 端点发送消息；在温度 0 下比较提示词 token 计数和输出。
有差异就意味着服务器在模板之外还转换了输入。

参考：Agentic AI from Scratch，阶段 1，第 4 课。
