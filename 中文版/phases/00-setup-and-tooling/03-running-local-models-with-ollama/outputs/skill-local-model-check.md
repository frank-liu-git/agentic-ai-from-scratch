---
name: local-model-check
description: >
  检查本地 Ollama 模型，为 Agent 任务挑选合适的模型，并正确设置
  num_ctx、temperature、seed 和 keep_alive。当有人在局部模型上运行 Agent 时遇到
  上下文被截断、工具调用缺失、首次响应缓慢或测试结果不可复现，使用本 skill。
---

# Local Model Check

## 1. 清点模型

- `GET http://localhost:11434/api/tags` 列出模型。
- 对每个模型，`POST /api/show {"model": "<name>"}` 给出 `capabilities` 和 `model_info.*.context_length`。

报告一张表格：模型 · 参数量 · 量化 · 大小 · 训练上下文 · 能力。

## 2. 为任务挑模型

| 任务 | 要求 |
|------|-------------|
| 带工具的 Agent | `capabilities` 包含 `tools` |
| 聊天 / 摘要 | 包含 `completion` |
| 检索 / 搜索 | 包含 `embedding`（绝不要用它聊天） |
| 图像 | 包含 `vision` |

如果 `$AGENT_MODEL` 合格，优先用它。如果没有合格的，建议拉取一个，例如 `ollama pull llama3.2`。

## 3. 设置选项

- **num_ctx**：估算提示词 + 预期输出的 token 数，加 25% 余量，并保持不超过训练上下文。
  用真实调用验证：如果 `prompt_eval_count` 等于 `num_ctx`，说明提示词被截断了。提高它。
- 工具调用、评测和测试用 **temperature 0 + seed**。
- **keep_alive**：开发期间用 `"1h"`，避免反复出现 3–5 秒的冷启动；`0` 用于释放内存。

## 4. 需要警告的情况

- 静默截断（不会抛错）。
- 字符数 ÷ 4 只是估算。要相信 `prompt_eval_count`。
- 小模型（≤ 4B）经常把工具调用写成纯文本。让 Agent 循环检测这种情况并反馈纠正。
- `OLLAMA_NUM_PARALLEL` 限制并发请求；“并行”的 Agent 可能会排队。

参考：Agentic AI from Scratch，阶段 0，第 3 课。
