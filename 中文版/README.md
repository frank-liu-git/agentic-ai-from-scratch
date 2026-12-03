<p align="center">
  <a href="https://agentic-ai-from-scratch.vercel.app/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/readme/header-dark.svg">
      <img src="assets/readme/header-light.svg" alt="从零构建 Agentic AI" width="840">
    </picture>
  </a>
</p>

<p align="center">
  在导入任何一个框架之前，先用一个裸 while 循环和一次 HTTP 调用构建 AI 智能体。<br>
  工具、记忆、规划、MCP、多智能体系统、评测与安全，全部手写并经过测试。
</p>

<p align="center">
  <a href="https://agentic-ai-from-scratch.vercel.app/"><b>网站</b></a> ·
  <a href="#quick-start"><b>快速开始</b></a> ·
  <a href="#learning-paths"><b>选择路径</b></a> ·
  <a href="#contents"><b>课程大纲</b></a> ·
  <a href="https://agentic-ai-from-scratch.vercel.app/interviews/"><b>面试准备</b></a> ·
  <a href="ROADMAP.md"><b>路线图</b></a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-1a1a1a?style=flat-square&labelColor=fafaf5" alt="MIT 许可"></a>
  <a href="#contents"><img src="https://img.shields.io/badge/phases-16-EC4D36?style=flat-square&labelColor=fafaf5" alt="16 个阶段"></a>
  <a href="ROADMAP.md"><img src="https://img.shields.io/badge/lessons-163-EC4D36?style=flat-square&labelColor=fafaf5" alt="163 节课"></a>
  <a href="https://github.com/Ramakm/agentic-ai-from-scratch/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Ramakm/agentic-ai-from-scratch/ci.yml?branch=main&style=flat-square&labelColor=fafaf5&label=tests" alt="测试"></a>
  <a href="https://github.com/Ramakm/agentic-ai-from-scratch/stargazers"><img src="https://img.shields.io/github/stars/Ramakm/agentic-ai-from-scratch?style=flat-square&labelColor=fafaf5&color=EC4D36" alt="GitHub 星标"></a>
</p>

---

> **中文版说明**：本目录收录整门课程的中文翻译。可运行代码、`quiz.json` 与静态站点仍在仓库根目录的 `phases/` 和 `site/`。本地预览站点：在仓库根目录执行 `python -m http.server 8000 --directory site`，然后打开 <http://127.0.0.1:8000/>。若文档中的链接指向 `code/` 或 `quiz.json`，请以仓库根目录为基准查看。

## 为什么要从零构建智能体

大多数智能体资料都是框架教程。你能搭起一个由五个智能体组成的团队，却说不清第三个为什么陷入死循环；你能装上一个 MCP 服务器，却写不出它所应答的那条 JSON-RPC 消息。

这门课程反其道而行之。每一种模式都先手工构建，用你能一口气读完的朴素 Python 写出来：

| 你先构建 | 再使用 |
|-----------|----------------|
| 带模式（schema）校验的工具分发器 | 原生函数调用（native function calling）、`@function_tool` |
| 约 120 行的 ReAct 循环 | LangGraph、OpenAI 与 Claude 的 Agent SDK |
| 约 80 行的向量存储 | pgvector、Chroma、LlamaIndex |
| 基于 stdio 的 MCP 服务器 | 现成的 MCP 服务器 |
| 带并行工作节点的编排器 | CrewAI、AutoGen、LangGraph `Send` |
| 评测框架（eval harness）与追踪查看器 | LangSmith、Braintrust、OpenTelemetry 后端 |
| 注入防御、权限规则与审计日志 | 护栏（guardrail）产品与智能体沙箱 |

当框架在第 9 阶段登场时，你已经知道它们在底层做了什么，也知道什么时候该跳过它们。

<a id="quick-start"></a>

## 快速开始

你需要 Python 3.10+ 和 git。不需要 API 密钥、GPU 或模型：每节课都先离线运行。

```bash
git clone https://github.com/Ramakm/agentic-ai-from-scratch.git
cd agentic-ai-from-scratch

# check your machine for the route you're starting (prints the fix for anything missing)
python3 phases/00-setup-and-tooling/01-your-agent-dev-environment/code/main.py

# run your first agent, against a scripted model
python3 phases/03-the-agent-loop/01-the-agent-loop-in-120-lines/code/main.py
```

用两个环境变量就能把任意课程切换到真实模型。Ollama、OpenAI、vLLM、LM Studio、OpenRouter 以及任何其他兼容 OpenAI 的服务器都可以：

```bash
ollama pull llama3.2
AGENT_BASE_URL=http://localhost:11434/v1 AGENT_MODEL=llama3.2 \
  python3 phases/03-the-agent-loop/01-the-agent-loop-in-120-lines/code/main.py
```

对于托管 API，还要设置 `AGENT_API_KEY`。课程代码只从环境变量读取密钥。环境检查器还覆盖其他路线：`--route real-model --ping`、`typescript`、`sandboxing` 和 `sdks`。用 `--list` 查看全部路线，或阅读 [00.01 你的智能体开发环境](phases/00-setup-and-tooling/01-your-agent-dev-environment/docs/zh.md)。

## 每节课是如何进行的

每节课都遵循相同的四个步骤：

1. **问题。** 一个具体的失败案例，例如 *模型只返回文本；你让它订机票，它却描述如何订机票。*
2. **动手构建。** 原始代码，不用框架，尽可能只用标准库。
3. **使用它。** 生产工具中的相同理念，让你读懂它们在做什么。
4. **交付它。** 一个可以保留的工件：一个工具、一段提示词、一个 MCP 服务器，或你的编码智能体能加载的技能。

每个已上线课程的目录结构都相同：

```text
phases/03-the-agent-loop/01-the-agent-loop-in-120-lines/
├── docs/en.md          the lesson
├── code/main.py        runnable, offline by default (scripted model)
├── code/test_main.py   unit tests, run in CI
├── quiz.json           6 questions: pre, check, post
└── outputs/            what you ship: skill-*.md, prompt-*.md
```

课程**默认离线**运行，使用脚本模型，因此结果确定且免费，测试也从不触网。当课程展示模型输出时，那是真实运行得到的真实输出，包括失败案例。

## 学习方式

- **在网站上。** 每节课都配有图示、测验，学习进度保存在你的浏览器中：**[agentic-ai-from-scratch.vercel.app](https://agentic-ai-from-scratch.vercel.app/)**
- **让你的编码智能体当导师。** 把技能安装到 Claude Code、Codex、Cursor 或任何能读取 `SKILL.md` 的智能体中：

  ```bash
  npx skills add Ramakm/agentic-ai-from-scratch
  ```

  然后说：**"使用 start-building 开始课程。"**

  | 技能 | 作用 |
  |-------|--------------|
  | `find-your-level` | 10 题分级测验，帮你定位适合的起始阶段 |
  | `start-building` | 与你访谈并生成 `BUILD.md`，即你的个人构建计划 |
  | `build` | 逐节讲解下一课、对你测验并审查你的代码 |
  | `check-understanding` | 针对任意阶段或课程对你进行测验 |
  | `debug-my-agent` | 读取你智能体的追踪记录或错误，指出能解决问题的课程 |

- **本地学习。** 克隆仓库，按顺序学习 `phases/`。每节课的 `code/` 都能独立运行，在其中执行 `python3 -m unittest` 即可运行测试。

<a id="learning-paths"></a>

## 学习路径

| 路径 | 适合 | 阶段 |
|------|-----|--------|
| **01 · 构建单智能体** | 你的第一个能真正完成任务的智能体 | 01 → 06 |
| **02 · 工具、协议与计算机操作** | MCP、浏览器与终端控制、编码智能体 | 07、10 |
| **03 · 多智能体系统** | 编排器、交接、A2A、框架 | 08 → 09 |
| **04 · 生产环境中的可靠智能体** | 评测、追踪、护栏、持久化执行、用户体验 | 11 → 15 |

## 从哪里开始

| 如果你… | 从这里开始 |
|-------------|----------|
| 刚接触智能体 | [00.01 你的智能体开发环境](phases/00-setup-and-tooling/01-your-agent-dev-environment/docs/zh.md) |
| 已经在上线的 LLM 应用 | [02.02 从第一性原理理解工具模式](phases/02-tool-use/02-tool-schemas-from-first-principles/docs/zh.md) |
| 想从零构建智能体 | [03.01 120 行代码实现智能体循环](phases/03-the-agent-loop/01-the-agent-loop-in-120-lines/docs/zh.md) |
| 要构建多智能体 | [08.02 编排器—工作节点](phases/08-multi-agent-systems/02-orchestrator-worker/docs/zh.md) |
| 想保护已在运行的智能体 | [12.01 智能体威胁模型](phases/12-safety-and-security/01-the-agent-threat-model/docs/zh.md) |

前置要求：熟练使用 Python，会使用终端。无需机器学习背景。

## 面试准备

[**66 道智能体工程面试题**](https://agentic-ai-from-scratch.vercel.app/interviews/)，覆盖 11 个主题，从基础到专家级：概念、调试、设计、权衡、估算和白板编程题。每道题都有简短答案、完整答案、追问（含优秀回答应涵盖的要点）、面试官最常听到的错误答案，以及讲解该知识点的课程链接。原文位于 [`interviews/`](interviews/)，每题一个 Markdown 文件。

<a id="contents"></a>

## 目录

<!-- CONTENTS:START -->
<!-- Generated by scripts/build.mjs. Edit curriculum.json instead. -->

**16 个阶段 · 163 节课 · 163 节已上线 · 约 127 小时**

<details open>
<summary><b>阶段 00 · 设置与工具链</b> · 8 节课 · 8 节已上线</summary>

在写智能体之前，先搭好开发环境，接通本地与托管模型、原始 HTTP 调用、流式输出与追踪。

| # | 课程 | 状态 | 时长 |
|---|--------|--------|------|
| 00.01 | [你的智能体开发环境](phases/00-setup-and-tooling/01-your-agent-dev-environment/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 00.02 | [面向智能体的 Python 与 TypeScript](phases/00-setup-and-tooling/02-python-typescript-for-agents/docs/zh.md) | ■ 已上线 | 60 分钟 |
| 00.03 | [用 Ollama 运行本地模型](phases/00-setup-and-tooling/03-running-local-models-with-ollama/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 00.04 | [API 密钥、供应商与速率限制](phases/00-setup-and-tooling/04-api-keys-providers-rate-limits/docs/zh.md) | ■ 已上线 | 30 分钟 |
| 00.05 | [通过原始 HTTP 调用 LLM](phases/00-setup-and-tooling/05-calling-an-llm-over-raw-http/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 00.06 | [用 SSE 实现流式响应](phases/00-setup-and-tooling/06-streaming-responses-with-sse/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 00.07 | [从第一天开始做追踪](phases/00-setup-and-tooling/07-tracing-from-day-one/docs/zh.md) | ■ 已上线 | 35 分钟 |
| 00.08 | [智能体仓库的项目布局](phases/00-setup-and-tooling/08-project-layout-for-agent-repos/docs/zh.md) | ■ 已上线 | 30 分钟 |

[阶段概览 →](phases/00-setup-and-tooling/README.md)

</details>

<details open>
<summary><b>阶段 01 · 面向智能体的 LLM 基础</b> · 10 节课 · 10 节已上线</summary>

模型实际返回什么、上下文窗口如何被填满，以及如何强制输出结构化、可解析的结果。

| # | 课程 | 状态 | 时长 |
|---|--------|--------|------|
| 01.01 | [LLM 实际返回什么](phases/01-llm-foundations/01-what-an-llm-actually-returns/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 01.02 | [Token 与上下文窗口](phases/01-llm-foundations/02-tokens-and-the-context-window/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 01.03 | [采样：温度、top-p 与确定性](phases/01-llm-foundations/03-sampling-temperature-top-p-determinism/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 01.04 | [对话模板与消息角色](phases/01-llm-foundations/04-chat-templates-and-message-roles/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 01.05 | [作为契约的系统提示词](phases/01-llm-foundations/05-system-prompts-as-contracts/docs/zh.md) | ■ 已上线 | 35 分钟 |
| 01.06 | [结构化输出与 JSON 模式](phases/01-llm-foundations/06-structured-output-json-mode/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 01.07 | [用模式（schema）解析与校验](phases/01-llm-foundations/07-parsing-and-validating-with-schemas/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 01.08 | [Token 预算与成本计算](phases/01-llm-foundations/08-token-budgets-cost-math/docs/zh.md) | ■ 已上线 | 35 分钟 |
| 01.09 | [为智能体任务选择模型](phases/01-llm-foundations/09-model-selection-for-agent-work/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 01.10 | [为什么强大的模型仍会失败](phases/01-llm-foundations/10-why-capable-models-still-fail/docs/zh.md) | ■ 已上线 | 45 分钟 |

[阶段概览 →](phases/01-llm-foundations/README.md)

</details>

<details open>
<summary><b>阶段 02 · 工具使用与函数调用</b> · 11 节课 · 11 节已上线</summary>

把文本变成行动。工具模式、分发器、并行调用，以及作为观察结果反馈回来的错误。

| # | 课程 | 状态 | 时长 |
|---|--------|--------|------|
| 02.01 | [文本进、文本出：局限性](phases/02-tool-use/01-text-in-text-out-the-limit/docs/zh.md) | ■ 已上线 | 30 分钟 |
| 02.02 | [从第一性原理理解工具模式](phases/02-tool-use/02-tool-schemas-from-first-principles/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 02.03 | [编写工具分发器](phases/02-tool-use/03-writing-a-tool-dispatcher/docs/zh.md) | ■ 已上线 | 60 分钟 |
| 02.04 | [并行工具调用](phases/02-tool-use/04-parallel-tool-calls/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 02.05 | [将工具错误作为观察结果](phases/02-tool-use/05-tool-errors-as-observations/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 02.06 | [设计模型能用的工具](phases/02-tool-use/06-designing-tools-models-can-use/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 02.07 | [幂等性与副作用](phases/02-tool-use/07-idempotency-and-side-effects/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 02.08 | [人工审批关卡](phases/02-tool-use/08-human-approval-gates/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 02.09 | [适配上下文的工具结果](phases/02-tool-use/09-tool-results-that-fit-the-context/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 02.10 | [各供应商的原生函数调用](phases/02-tool-use/10-native-function-calling-across-providers/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 02.11 | [独立测试工具](phases/02-tool-use/11-testing-tools-in-isolation/docs/zh.md) | ■ 已上线 | 40 分钟 |

[阶段概览 →](phases/02-tool-use/README.md)

</details>

<details open>
<summary><b>阶段 03 · 智能体循环</b> · 12 节课 · 12 节已上线</summary>

一个 while 循环、一个模型和一个工具箱。ReAct、停止条件、重试、中断，以及将循环表示为图。

| # | 课程 | 状态 | 时长 |
|---|--------|--------|------|
| 03.01 | [120 行代码实现智能体循环](phases/03-the-agent-loop/01-the-agent-loop-in-120-lines/docs/zh.md) | ■ 已上线 | 60 分钟 |
| 03.02 | [ReAct：推理、行动、观察](phases/03-the-agent-loop/02-react-reason-act-observe/docs/zh.md) | ■ 已上线 | 60 分钟 |
| 03.03 | [停止条件与最大步数](phases/03-the-agent-loop/03-stop-conditions-max-steps/docs/zh.md) | ■ 已上线 | 35 分钟 |
| 03.04 | [草稿本与思维轨迹](phases/03-the-agent-loop/04-scratchpads-and-thought-traces/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 03.05 | [处理格式错误的动作](phases/03-the-agent-loop/05-handling-malformed-actions/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 03.06 | [重试、退避与恢复](phases/03-the-agent-loop/06-retries-backoff-recovery/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 03.07 | [流式输出智能体的步骤](phases/03-the-agent-loop/07-streaming-an-agent-s-steps/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 03.08 | [中断与恢复](phases/03-the-agent-loop/08-interrupts-and-resumption/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 03.09 | [智能体状态机](phases/03-the-agent-loop/09-state-machines-for-agents/docs/zh.md) | ■ 已上线 | 55 分钟 |
| 03.10 | [将循环表示为图](phases/03-the-agent-loop/10-the-loop-as-a-graph/docs/zh.md) | ■ 已上线 | 55 分钟 |
| 03.11 | [成本与步数预算](phases/03-the-agent-loop/11-cost-and-step-budgets/docs/zh.md) | ■ 已上线 | 35 分钟 |
| 03.12 | [调试卡住的循环](phases/03-the-agent-loop/12-debugging-a-stuck-loop/docs/zh.md) | ■ 已上线 | 45 分钟 |

[阶段概览 →](phases/03-the-agent-loop/README.md)

</details>

<details open>
<summary><b>阶段 04 · 记忆与上下文工程</b> · 11 节课 · 11 节已上线</summary>

上下文即程序。缓冲区、摘要、嵌入、手写的向量存储，以及保持干净的记忆。

| # | 课程 | 状态 | 时长 |
|---|--------|--------|------|
| 04.01 | [上下文即程序](phases/04-memory-and-context/01-context-is-the-program/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 04.02 | [对话缓冲区与截断](phases/04-memory-and-context/02-conversation-buffers-truncation/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 04.03 | [摘要记忆](phases/04-memory-and-context/03-summarization-memory/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 04.04 | [从零实现嵌入（embedding）](phases/04-memory-and-context/04-embeddings-from-scratch/docs/zh.md) | ■ 已上线 | 60 分钟 |
| 04.05 | [80 行代码实现的向量存储](phases/04-memory-and-context/05-a-vector-store-in-80-lines/docs/zh.md) | ■ 已上线 | 60 分钟 |
| 04.06 | [情景记忆](phases/04-memory-and-context/06-episodic-memory/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 04.07 | [语义记忆与程序性记忆](phases/04-memory-and-context/07-semantic-procedural-memory/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 04.08 | [记忆写入：保留什么](phases/04-memory-and-context/08-memory-writes-what-to-keep/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 04.09 | [上下文压缩](phases/04-memory-and-context/09-context-compaction/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 04.10 | [文件作为长期记忆](phases/04-memory-and-context/10-files-as-long-term-memory/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 04.11 | [记忆投毒与卫生](phases/04-memory-and-context/11-memory-poisoning-hygiene/docs/zh.md) | ■ 已上线 | 40 分钟 |

[阶段概览 →](phases/04-memory-and-context/README.md)

</details>

<details open>
<summary><b>阶段 05 · 检索与 Agentic RAG</b> · 10 节课 · 10 节已上线</summary>

把检索变成智能体决定何时调用的工具。混合搜索、重排序、改写与自我纠错循环。

| # | 课程 | 状态 | 时长 |
|---|--------|--------|------|
| 05.01 | [朴素 RAG 及其失效之处](phases/05-agentic-rag/01-naive-rag-and-where-it-breaks/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 05.02 | [分块策略](phases/05-agentic-rag/02-chunking-strategies/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 05.03 | [混合搜索：BM25 + 向量](phases/05-agentic-rag/03-hybrid-search-bm25-vectors/docs/zh.md) | ■ 已上线 | 55 分钟 |
| 05.04 | [重排序](phases/05-agentic-rag/04-reranking/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 05.05 | [查询改写与分解](phases/05-agentic-rag/05-query-rewriting-decomposition/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 05.06 | [将检索作为工具](phases/05-agentic-rag/06-retrieval-as-a-tool/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 05.07 | [自我纠错 RAG](phases/05-agentic-rag/07-self-correcting-rag/docs/zh.md) | ■ 已上线 | 55 分钟 |
| 05.08 | [纠错式 RAG 循环](phases/05-agentic-rag/08-corrective-rag-loops/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 05.09 | [基于图的检索](phases/05-agentic-rag/09-graph-based-retrieval/docs/zh.md) | ■ 已上线 | 55 分钟 |
| 05.10 | [评估检索质量](phases/05-agentic-rag/10-evaluating-retrieval-quality/docs/zh.md) | ■ 已上线 | 45 分钟 |

[阶段概览 →](phases/05-agentic-rag/README.md)

</details>

<details open>
<summary><b>阶段 06 · 规划与推理</b> · 10 节课 · 10 节已上线</summary>

规划与执行、任务树、思维树、反思、验证器，以及知道何时不该规划。

| # | 课程 | 状态 | 时长 |
|---|--------|--------|------|
| 06.01 | [面向行动的思维链](phases/06-planning-and-reasoning/01-chain-of-thought-for-actions/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 06.02 | [规划与执行](phases/06-planning-and-reasoning/02-plan-and-execute/docs/zh.md) | ■ 已上线 | 55 分钟 |
| 06.03 | [任务分解树](phases/06-planning-and-reasoning/03-task-decomposition-trees/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 06.04 | [思维树（Tree of Thoughts）搜索](phases/06-planning-and-reasoning/04-tree-of-thoughts-search/docs/zh.md) | ■ 已上线 | 60 分钟 |
| 06.05 | [反思与自我批评](phases/06-planning-and-reasoning/05-reflection-self-critique/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 06.06 | [Reflexion：从失败中学习](phases/06-planning-and-reasoning/06-reflexion-learning-from-failures/docs/zh.md) | ■ 已上线 | 55 分钟 |
| 06.07 | [验证器与检查器](phases/06-planning-and-reasoning/07-verifiers-and-checkers/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 06.08 | [遇到意外时重新规划](phases/06-planning-and-reasoning/08-replanning-on-surprise/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 06.09 | [循环中的推理模型](phases/06-planning-and-reasoning/09-reasoning-models-in-the-loop/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 06.10 | [何时不做规划](phases/06-planning-and-reasoning/10-when-not-to-plan/docs/zh.md) | ■ 已上线 | 30 分钟 |

[阶段概览 →](phases/06-planning-and-reasoning/README.md)

</details>

<details open>
<summary><b>阶段 07 · Model Context Protocol</b> · 11 节课 · 11 节已上线</summary>

从线缆层理解 MCP。基于 stdio 的 JSON-RPC、手写服务器与客户端、传输、认证与安全。

| # | 课程 | 状态 | 时长 |
|---|--------|--------|------|
| 07.01 | [MCP 为何存在](phases/07-model-context-protocol/01-why-mcp-exists/docs/zh.md) | ■ 已上线 | 35 分钟 |
| 07.02 | [协议：基于 stdio 的 JSON-RPC](phases/07-model-context-protocol/02-the-protocol-json-rpc-over-stdio/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 07.03 | [从零构建 MCP 服务器](phases/07-model-context-protocol/03-build-an-mcp-server-from-scratch/docs/zh.md) | ■ 已上线 | 60 分钟 |
| 07.04 | [工具、资源与提示词](phases/07-model-context-protocol/04-tools-resources-prompts/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 07.05 | [构建 MCP 客户端](phases/07-model-context-protocol/05-build-an-mcp-client/docs/zh.md) | ■ 已上线 | 55 分钟 |
| 07.06 | [Streamable HTTP 传输](phases/07-model-context-protocol/06-streamable-http-transport/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 07.07 | [远程服务器的认证](phases/07-model-context-protocol/07-auth-for-remote-servers/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 07.08 | [采样与引导（elicitation）](phases/07-model-context-protocol/08-sampling-and-elicitation/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 07.09 | [组合多个服务器](phases/07-model-context-protocol/09-composing-many-servers/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 07.10 | [测试 MCP 服务器](phases/07-model-context-protocol/10-testing-mcp-servers/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 07.11 | [MCP 安全陷阱](phases/07-model-context-protocol/11-mcp-security-pitfalls/docs/zh.md) | ■ 已上线 | 45 分钟 |

[阶段概览 →](phases/07-model-context-protocol/README.md)

</details>

<details open>
<summary><b>阶段 08 · 多智能体系统</b> · 12 节课 · 12 节已上线</summary>

编排器、工作节点、交接、监督者、黑板、A2A，以及协作的真实代价。

| # | 课程 | 状态 | 时长 |
|---|--------|--------|------|
| 08.01 | [当一个智能体不够用时](phases/08-multi-agent-systems/01-when-one-agent-is-not-enough/docs/zh.md) | ■ 已上线 | 35 分钟 |
| 08.02 | [编排器—工作节点](phases/08-multi-agent-systems/02-orchestrator-worker/docs/zh.md) | ■ 已上线 | 55 分钟 |
| 08.03 | [智能体之间的交接](phases/08-multi-agent-systems/03-handoffs-between-agents/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 08.04 | [监督者层级](phases/08-multi-agent-systems/04-supervisor-hierarchies/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 08.05 | [共享黑板](phases/08-multi-agent-systems/05-shared-blackboards/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 08.06 | [辩论与批评](phases/08-multi-agent-systems/06-debate-and-critique/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 08.07 | [智能体间（A2A）协议](phases/08-multi-agent-systems/07-agent-to-agent-a2a-protocol/docs/zh.md) | ■ 已上线 | 55 分钟 |
| 08.08 | [消息传递与邮箱](phases/08-multi-agent-systems/08-message-passing-mailboxes/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 08.09 | [并行扇出与扇入](phases/08-multi-agent-systems/09-parallel-fan-out-fan-in/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 08.10 | [角色设计与专业化](phases/08-multi-agent-systems/10-role-design-specialization/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 08.11 | [群体（swarm）的失效模式](phases/08-multi-agent-systems/11-failure-modes-of-swarms/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 08.12 | [协作的代价](phases/08-multi-agent-systems/12-cost-of-coordination/docs/zh.md) | ■ 已上线 | 35 分钟 |

[阶段概览 →](phases/08-multi-agent-systems/README.md)

</details>

<details open>
<summary><b>阶段 09 · 框架与 SDK</b> · 10 节课 · 10 节已上线</summary>

现在导入框架。在 LangGraph、Agent SDK、CrewAI、AutoGen 中实现同一个循环，以及何时干脆不用它们。

| # | 课程 | 状态 | 时长 |
|---|--------|--------|------|
| 09.01 | [同一个循环，十个框架](phases/09-frameworks-and-sdks/01-the-same-loop-ten-frameworks/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 09.02 | [LangGraph：状态图](phases/09-frameworks-and-sdks/02-langgraph-state-graphs/docs/zh.md) | ■ 已上线 | 60 分钟 |
| 09.03 | [OpenAI Agents SDK](phases/09-frameworks-and-sdks/03-openai-agents-sdk/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 09.04 | [Claude Agent SDK](phases/09-frameworks-and-sdks/04-claude-agent-sdk/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 09.05 | [CrewAI 角色与团队](phases/09-frameworks-and-sdks/05-crewai-roles-crews/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 09.06 | [AutoGen 对话](phases/09-frameworks-and-sdks/06-autogen-conversations/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 09.07 | [LlamaIndex 智能体](phases/09-frameworks-and-sdks/07-llamaindex-agents/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 09.08 | [Pydantic AI 类型化智能体](phases/09-frameworks-and-sdks/08-pydantic-ai-typed-agents/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 09.09 | [选择（或跳过）框架](phases/09-frameworks-and-sdks/09-choosing-or-skipping-a-framework/docs/zh.md) | ■ 已上线 | 35 分钟 |
| 09.10 | [在框架之间迁移](phases/09-frameworks-and-sdks/10-porting-between-frameworks/docs/zh.md) | ■ 已上线 | 45 分钟 |

[阶段概览 →](phases/09-frameworks-and-sdks/README.md)

</details>

<details open>
<summary><b>阶段 10 · 编码智能体与计算机操作智能体</b> · 11 节课 · 11 节已上线</summary>

能编辑文件、运行测试、操控浏览器和终端的智能体。最终你会拥有一个自己的迷你编码智能体。

| # | 课程 | 状态 | 时长 |
|---|--------|--------|------|
| 10.01 | [编码智能体的解剖结构](phases/10-coding-and-computer-use/01-anatomy-of-a-coding-agent/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 10.02 | [文件读取、编辑与搜索工具](phases/10-coding-and-computer-use/02-file-read-edit-search-tools/docs/zh.md) | ■ 已上线 | 55 分钟 |
| 10.03 | [在沙箱中运行代码](phases/10-coding-and-computer-use/03-running-code-in-a-sandbox/docs/zh.md) | ■ 已上线 | 55 分钟 |
| 10.04 | [测试驱动的智能体循环](phases/10-coding-and-computer-use/04-test-driven-agent-loops/docs/zh.md) | ■ 已上线 | 55 分钟 |
| 10.05 | [仓库地图与上下文](phases/10-coding-and-computer-use/05-repository-maps-context/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 10.06 | [技能与 SKILL.md](phases/10-coding-and-computer-use/06-skills-and-skill-md/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 10.07 | [浏览器智能体](phases/10-coding-and-computer-use/07-browser-agents/docs/zh.md) | ■ 已上线 | 55 分钟 |
| 10.08 | [计算机操作：从截图到点击](phases/10-coding-and-computer-use/08-computer-use-screenshots-to-clicks/docs/zh.md) | ■ 已上线 | 60 分钟 |
| 10.09 | [终端智能体](phases/10-coding-and-computer-use/09-terminal-agents/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 10.10 | [长周期任务](phases/10-coding-and-computer-use/10-long-horizon-tasks/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 10.11 | [构建一个迷你编码智能体](phases/10-coding-and-computer-use/11-build-a-mini-coding-agent/docs/zh.md) | ■ 已上线 | 90 分钟 |

[阶段概览 →](phases/10-coding-and-computer-use/README.md)

</details>

<details open>
<summary><b>阶段 11 · 评测与可观测性</b> · 10 节课 · 10 节已上线</summary>

黄金任务、轨迹评测、谨慎使用的 LLM 评判者、OpenTelemetry 追踪、回放，以及你自己的评测框架。

| # | 课程 | 状态 | 时长 |
|---|--------|--------|------|
| 11.01 | [为什么智能体评测很难](phases/11-evaluation-and-observability/01-why-agent-evals-are-hard/docs/zh.md) | ■ 已上线 | 35 分钟 |
| 11.02 | [黄金任务与数据集](phases/11-evaluation-and-observability/02-golden-tasks-datasets/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 11.03 | [轨迹评测](phases/11-evaluation-and-observability/03-trajectory-evaluation/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 11.04 | [谨慎使用 LLM 作为评判者](phases/11-evaluation-and-observability/04-llm-as-judge-carefully/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 11.05 | [工具调用准确率](phases/11-evaluation-and-observability/05-tool-call-accuracy/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 11.06 | [用 OpenTelemetry 做追踪](phases/11-evaluation-and-observability/06-tracing-with-opentelemetry/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 11.07 | [回放与回归](phases/11-evaluation-and-observability/07-replay-and-regression/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 11.08 | [在线指标与反馈](phases/11-evaluation-and-observability/08-online-metrics-feedback/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 11.09 | [基准测试：从 SWE-bench 到 τ-bench](phases/11-evaluation-and-observability/09-benchmarks-swe-bench-to-tau-bench/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 11.10 | [构建评测框架](phases/11-evaluation-and-observability/10-building-an-eval-harness/docs/zh.md) | ■ 已上线 | 70 分钟 |

[阶段概览 →](phases/11-evaluation-and-observability/README.md)

</details>

<details open>
<summary><b>阶段 12 · 安全、防护与护栏</b> · 11 节课 · 11 节已上线</summary>

智能体威胁模型。提示词注入、数据外泄、最小权限、沙箱、权限与红队测试。

| # | 课程 | 状态 | 时长 |
|---|--------|--------|------|
| 12.01 | [智能体威胁模型](phases/12-safety-and-security/01-the-agent-threat-model/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 12.02 | [提示词注入：直接注入与间接注入](phases/12-safety-and-security/02-prompt-injection-direct-indirect/docs/zh.md) | ■ 已上线 | 55 分钟 |
| 12.03 | [数据外泄路径](phases/12-safety-and-security/03-data-exfiltration-paths/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 12.04 | [最小权限工具](phases/12-safety-and-security/04-least-privilege-tools/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 12.05 | [用容器做沙箱隔离](phases/12-safety-and-security/05-sandboxing-with-containers/docs/zh.md) | ■ 已上线 | 55 分钟 |
| 12.06 | [权限系统](phases/12-safety-and-security/06-permission-systems/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 12.07 | [输入与输出护栏](phases/12-safety-and-security/07-input-output-guardrails/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 12.08 | [密钥与凭据](phases/12-safety-and-security/08-secrets-and-credentials/docs/zh.md) | ■ 已上线 | 35 分钟 |
| 12.09 | [人在回路（human-in-the-loop）设计](phases/12-safety-and-security/09-human-in-the-loop-design/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 12.10 | [对智能体做红队测试](phases/12-safety-and-security/10-red-teaming-your-agent/docs/zh.md) | ■ 已上线 | 55 分钟 |
| 12.11 | [审计日志](phases/12-safety-and-security/11-audit-logs/docs/zh.md) | ■ 已上线 | 35 分钟 |

[阶段概览 →](phases/12-safety-and-security/README.md)

</details>

<details open>
<summary><b>阶段 13 · 生产环境智能体</b> · 10 节课 · 10 节已上线</summary>

持久化执行、队列、缓存、路由、成本控制、版本管理与事故处理手册。

| # | 课程 | 状态 | 时长 |
|---|--------|--------|------|
| 13.01 | [从 Notebook 到服务](phases/13-production-agents/01-from-notebook-to-service/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 13.02 | [持久化执行](phases/13-production-agents/02-durable-execution/docs/zh.md) | ■ 已上线 | 55 分钟 |
| 13.03 | [队列、工作节点与长任务](phases/13-production-agents/03-queues-workers-long-jobs/docs/zh.md) | ■ 已上线 | 50 分钟 |
| 13.04 | [提示词缓存与延迟](phases/13-production-agents/04-prompt-caching-latency/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 13.05 | [大规模成本控制](phases/13-production-agents/05-cost-control-at-scale/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 13.06 | [模型路由与回退](phases/13-production-agents/06-model-routing-fallbacks/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 13.07 | [提示词与工具的版本管理](phases/13-production-agents/07-versioning-prompts-and-tools/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 13.08 | [用 Docker 部署](phases/13-production-agents/08-deploying-with-docker/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 13.09 | [速率限制与背压](phases/13-production-agents/09-rate-limits-backpressure/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 13.10 | [事故处理手册](phases/13-production-agents/10-incident-playbooks/docs/zh.md) | ■ 已上线 | 35 分钟 |

[阶段概览 →](phases/13-production-agents/README.md)

</details>

<details open>
<summary><b>阶段 14 · 智能体用户体验与界面</b> · 8 节课 · 8 节已上线</summary>

流式步骤视图、审批与撤销、语音、后台智能体，以及信任的设计。

| # | 课程 | 状态 | 时长 |
|---|--------|--------|------|
| 14.01 | [面向智能体的流式 UI](phases/14-agent-ux/01-streaming-uis-for-agents/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 14.02 | [展示工作过程：步骤视图](phases/14-agent-ux/02-showing-the-work-step-views/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 14.03 | [审批与撤销](phases/14-agent-ux/03-approvals-undo/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 14.04 | [聊天不是唯一的界面](phases/14-agent-ux/04-chat-is-not-the-only-interface/docs/zh.md) | ■ 已上线 | 35 分钟 |
| 14.05 | [语音智能体](phases/14-agent-ux/05-voice-agents/docs/zh.md) | ■ 已上线 | 55 分钟 |
| 14.06 | [后台智能体与通知](phases/14-agent-ux/06-background-agents-notifications/docs/zh.md) | ■ 已上线 | 40 分钟 |
| 14.07 | [生成式 UI](phases/14-agent-ux/07-generative-ui/docs/zh.md) | ■ 已上线 | 45 分钟 |
| 14.08 | [信任与可解释性](phases/14-agent-ux/08-trust-and-explainability/docs/zh.md) | ■ 已上线 | 35 分钟 |

[阶段概览 →](phases/14-agent-ux/README.md)

</details>

<details open>
<summary><b>阶段 15 · 毕业设计：你自己的智能体框架</b> · 8 节课 · 8 节已上线</summary>

一次性整合所有内容。循环、工具注册表、记忆、MCP、子智能体、权限与评测，打包成一个 CLI 交付。

| # | 课程 | 状态 | 时长 |
|---|--------|--------|------|
| 15.01 | [为什么要构建智能体框架（harness）](phases/15-capstone-agent-harness/01-why-build-a-harness/docs/zh.md) | ■ 已上线 | 35 分钟 |
| 15.02 | [核心循环与工具注册表](phases/15-capstone-agent-harness/02-the-core-loop-tool-registry/docs/zh.md) | ■ 已上线 | 70 分钟 |
| 15.03 | [记忆与上下文管理器](phases/15-capstone-agent-harness/03-memory-context-manager/docs/zh.md) | ■ 已上线 | 70 分钟 |
| 15.04 | [MCP 客户端集成](phases/15-capstone-agent-harness/04-mcp-client-integration/docs/zh.md) | ■ 已上线 | 60 分钟 |
| 15.05 | [子智能体与任务委派](phases/15-capstone-agent-harness/05-subagents-delegation/docs/zh.md) | ■ 已上线 | 60 分钟 |
| 15.06 | [权限与沙箱](phases/15-capstone-agent-harness/06-permissions-sandbox/docs/zh.md) | ■ 已上线 | 60 分钟 |
| 15.07 | [评测与追踪](phases/15-capstone-agent-harness/07-evals-traces/docs/zh.md) | ■ 已上线 | 60 分钟 |
| 15.08 | [交付：CLI + 文档](phases/15-capstone-agent-harness/08-ship-it-cli-docs/docs/zh.md) | ■ 已上线 | 60 分钟 |

[阶段概览 →](phases/15-capstone-agent-harness/README.md)

</details>

<!-- CONTENTS:END -->

## 仓库结构

| 路径 | 内容 |
|------|------|
| [`phases/`](phases/) | 16 个阶段，每节课一个目录：`docs/en.md`、`code/`、`quiz.json`、`outputs/` |
| [`interviews/`](interviews/) | 面试题，每题一个 Markdown 文件，在网站上渲染到 `/interviews/` |
| [`skills/`](skills/) | 通过 `npx skills add` 安装的导师技能 |
| [`site/`](site/) | 网站：静态 HTML、CSS 与 JS，无框架 |
| [`scripts/`](scripts/) | `build.mjs` 生成网站数据、本 README 的目录、路线图和阶段页面；`test_lessons.py` 运行每节课的测试 |
| [`curriculum.json`](curriculum.json) | 阶段、课程、标题与时长的唯一数据源 |

```bash
python3 scripts/test_lessons.py         # every lesson's tests, each in isolation
node scripts/build.mjs                  # regenerate derived files
python3 -m http.server -d site 8000     # preview the site at localhost:8000
```

## 贡献

全部 163 节课都已写完。目前最有价值的贡献是：
- 修正课程：错误论断、表述不清、代码失效；
- 为只展示脚本输出的课程补充真实模型结果；
- 新的面试题；
- 翻译。

1. 提一个 issue 描述改动（小修正可以直接提 PR）。
2. 代码要保持用脚本模型离线可运行，带测试且不联网。
3. 运行 `python3 scripts/test_lessons.py` 和 `node scripts/build.mjs --check`，然后提交 PR。

面试题遵循 [interviews/README.md](interviews/README.md) 中的格式；构建脚本会检查每一道题。完整指南：[CONTRIBUTING.md](CONTRIBUTING.md)。代表他人贡献的智能体应阅读 [AGENTS.md](AGENTS.md)。

## 维护者

<table>
  <tr>
    <td width="96"><img src="https://github.com/Ramakm.png?size=192" width="88" alt="Ramakrushna Mohapatra"></td>
    <td>
      <b>Ramakrushna Mohapatra</b><br>
      高级数据科学家 · GenAI 与 LLM 工程师 · 技术讲师 · <a href="https://www.growtechie.in">GrowTechie</a> 创始人<br>
      <a href="https://www.linkedin.com/in/ramakrushnamohapatra"><img src="assets/readme/icons/linkedin.svg" width="16" height="16" alt="LinkedIn"> ramakrushnamohapatra</a> &nbsp;·&nbsp;
      <a href="https://www.instagram.com/techwith.ram/"><img src="assets/readme/icons/instagram.svg" width="16" height="16" alt="Instagram"> techwith.ram</a> &nbsp;·&nbsp;
      <a href="https://x.com/techwith_ram"><img src="assets/readme/icons/x.svg" width="16" height="16" alt="X (Twitter)"> techwith_ram</a>
    </td>
  </tr>
</table>

如果这门课程对你有帮助，请给仓库点个星并分享出去，帮助更多人找到它。

## 许可

[MIT](LICENSE) © 2026 Ramakrushna Mohapatra。使用、Fork、用它教学皆可。
