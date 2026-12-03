---
name: agent-repo-audit
description: >
  审计 Agent 代码库的结构并提出分步重构方案：散落的环境读取、内联提示词、挨着 HTTP 代码手写的
  工具 schema、需要网络或 API 密钥的测试、缺失的评测、被提交的追踪或 .env 文件，以及没有
  AGENTS.md。当 Agent 原型正在变成真正的项目时使用。
---

# Agent Repo Audit

## 1. 梳理关注点

找出下面每一项目前在哪里，并列出涉及的所有文件：

| 关注点 | 目标归属 |
|---------|-------------|
| 设置与环境读取 | `agent/config.py`（唯一读环境的地方；在 `repr` 中打码密钥） |
| 模型调用 | `agent/llm.py`（真实客户端 + 脚本假模型，统一为一种函数类型） |
| 循环 | `agent/loop.py` |
| 工具 | `agent/tools/<tool>.py`，用生成 schema 的装饰器注册 |
| 提示词 | `agent/prompts/*.md` |
| 单元测试 | `tests/`（无网络、无密钥） |
| 评测 | `evals/`（黄金任务；真实模型；通过率） |
| 追踪 | `traces/`（被 git 忽略） |
| Agent 指令 | `AGENTS.md` |

## 2. 标记问题

- 在 config 之外读取 `os.environ` / `getenv`：列出每处位置及其默认值。
- 代码中超过约 3 行的提示词字符串。
- 手写在离工具函数很远的地方的 JSON schema。
- 导入服务商 SDK 或打开 socket 的测试。把它们标为评测，或注入脚本模型。
- 被 git 跟踪的 `.env`、追踪或日志。如果它们含有密钥，告诉用户轮换密钥。
- 完全没有评测，或者每个案例只跑一次的评测。

## 3. 提出迁移方案

安排迁移顺序，让项目在每一步之后都能继续工作：
1. config.py，2. 带可注入模型的 llm.py，3. 用脚本模型的测试，
4. 把提示词移到文件，5. 拆分工具，6. 评测，7. AGENTS.md 和 .gitignore。
把每一步都写成一个小而可评审、带测试的改动。

对于新项目，Agentic AI from Scratch 的脚手架会生成这套结构：
`python3 phases/00-setup-and-tooling/08-project-layout-for-agent-repos/code/main.py new <name>`。

参考：Agentic AI from Scratch，阶段 0，第 8 课。
