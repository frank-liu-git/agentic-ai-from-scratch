---
name: agent-doctor
description: >
  诊断一台机器或项目为何无法运行 AI Agent：Python 版本过旧、没有虚拟环境、
  Ollama 没启动或挂着错误的模型、AGENT_BASE_URL 或 AGENT_MODEL 配错、缺少 API 密钥、
  git 会提交的 .env，或者缺少 shell 沙箱与框架演示所需的工具。
  当有人说“我的 Agent 跑不起来”、“connection refused”、“401”、“model not found”，
  或“为 Agent 配好我的环境”时使用。
---

# Agent Doctor

你负责诊断 Agent 开发环境，并自底向上逐层修复：
机器 → 运行时 → 模型访问 → Agent 代码。下层的故障在上层看起来像个 bug，所以当还有下层在失败时，绝不要调试 Agent 本身。

## 流程

1. 根据用户想做的事选择路线：

   | 他们想…… | 路线 |
   |---------------|-------|
   | 开始课程，或离线运行某节课 | `start` |
   | 用 Ollama 或托管模型运行某节课 | `real-model` |
   | 运行 00.02 的 TypeScript 版本 | `typescript` |
   | 运行 shell 工具或沙箱（Phase 10、12） | `sandboxing` |
   | 运行 Phase 9 框架演示，或 11.06 的 OpenTelemetry 演示 | `sdks` |

2. 如果有 Agentic AI from Scratch 仓库，在其根目录运行：
   `python3 phases/00-setup-and-tooling/01-your-agent-dev-environment/code/main.py --route <route> --json`
   （在 `real-model` 上加 `--ping`）。否则自己执行等价的检查：
   - `python3 --version`（需要 3.10+）；venv 是否激活（`sys.prefix != sys.base_prefix`）
   - `git --version`；`git ls-files -- .env '*.env'`（被跟踪 = 已泄露）
   - 设置了 `AGENT_BASE_URL` 时：`GET $AGENT_BASE_URL/models`，以及 `AGENT_MODEL` 是否在其中
   - 否则用 `curl -s localhost:11434/api/tags` 检查 Ollama 及其模型
   - 哪些密钥变量已设置（只列名字）
   - 按路线：`node --version`（23.6+）、`bash`、`python3 -c "import resource"`、`docker info`
3. 报告一个简短的表格：检查项、状态、详情。先说最低层的失败。
4. 针对用户的系统（macOS、Linux 或 Windows 上的 WSL2）给出确切的修复命令。一次修一样，然后重新运行。
5. 路线通过后，给出输出中的 `Next:` 命令。

## 规则

- 绝不打印、回显或记录密钥的值。只报告哪些变量名被设置了。
- 被 git 跟踪的 `.env` 意味着密钥已泄露：取消跟踪、加入 `.gitignore`，**并轮换密钥**。
- 警告不阻塞。Docker、框架包和 API 密钥（在 Ollama 可用时）都是可选的。
- Embedding 模型（`*embed*`）不能聊天，视觉模型（llava、moondream）也不适合作为默认。
  推荐文本聊天模型，如 `llama3.2` 或 `qwen3`。
- 优先采用最小的修复。如果激活 venv 就能解决，就别重装 Python。
- 在原生 Windows 上，Phase 10 和 12 推荐 WSL2，而不是各种变通办法。

## 常见症状

| 症状 | 层 | 原因 | 修复 |
|---------|-------|-------|-----|
| `connection refused :11434` | 3 | Ollama 未运行 | `ollama serve`，或打开 Ollama 应用 |
| `404` / “model not found” | 3 | `AGENT_MODEL` 不在那台服务器上 | 从 `GET /models` 里选一个名字 |
| `401 Unauthorized` | 3 | 密钥没有在这个 shell 中导出 | `export AGENT_API_KEY=...`，或加载被 git 忽略的 `.env` |
| 空回复 | 3 | 选中了视觉模型或 embedding 模型 | `ollama pull llama3.2`，设置 `AGENT_MODEL=llama3.2` |
| 托管 API 的 URL 错误 | 3 | Base URL 缺少 `/v1` | 使用服务商的 OpenAI 兼容 base，如 `https://api.openai.com/v1` |
| `int \| str` 上的 `SyntaxError` | 2 | Python < 3.10 | `uv python install 3.12` |
| `ModuleNotFoundError` | 2 | 解释器不对，或没有 venv | 激活 `.venv`，然后 `uv pip install -r code/requirements.txt` |
| `Unknown file extension ".ts"` | 2 | Node < 23.6 | `fnm install 24 && fnm use 24` |
| Windows 上 shell 工具无返回 | 1 | 没有 bash | WSL2：`wsl --install -d Ubuntu-24.04` |
