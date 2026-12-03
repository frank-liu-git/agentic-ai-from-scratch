---
name: mini-coding-agent
description: >
  在真实 Python 仓库上运行本课程的迷你编码智能体并评判结果：准备 AGENTS.md、选择模型、在工作副本上运行、阅读状态、对话记录和 diff，并决定是否应用它。当有人想在自己的代码上试试第十阶段的智能体，或询问如何评估单次编码智能体运行时使用。
---

# 在仓库上运行迷你编码智能体

## 1. 准备
- 确保 `python -m unittest`（或该仓库的测试命令）能从仓库根目录运行。
  如果仓库用 pytest，先改造 `TEST_RUNNER` 或加一层薄薄的 unittest 包装。
- 添加一份简短的 `AGENTS.md`：项目是什么、如何运行测试、布局、规则。
- 选择一个工具调用能力可靠的模型。小型本地模型（约 3B）很少能完成
  多步编辑；7B 以上的编码模型或托管模型表现好得多。

## 2. 运行
```bash
AGENT_BASE_URL=... AGENT_MODEL=... python3 main.py --repo path/to/repo "Fix the failing tests in X"
```
智能体编辑一个临时副本。只读 shell 命令会运行；其他任何命令都会询问。

## 3. 评判
| 状态 | 怎么做 |
|--------|----|
| verified | 阅读 diff。它是否最小？修的是根因还是表象？用 `git apply` 应用。 |
| unverified | 模型在最后一次编辑后没有测试通过就停下了。不要相信答案文本。 |
| stuck | 阅读对话记录中最后的失败；给智能体一条提示或缩小任务范围。 |
| tampered | 丢弃这次运行。收紧指令；考虑拒绝 shell 写入。 |
| budget | 只有当对话记录显示进展稳定时，才提高 `--max-steps`。 |

## 4. 记录
把对话记录（`transcript-*.jsonl`）连同决定一起保留。这些运行会成为你在第十一步的第一个评估数据集。
