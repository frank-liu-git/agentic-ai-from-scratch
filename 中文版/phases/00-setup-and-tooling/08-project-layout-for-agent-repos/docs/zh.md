# Agent 仓库的项目结构

> 演示用的 Agent 塞在一个文件里就行。真正的 Agent 有配置、提示词、工具、测试、评测和追踪，如果它们第一天没有各自的归属，最后就会到处都是。

**Type:** 构建
**Languages:** Python 3.10+（仅用标准库）
**Prerequisites:** 阶段 0 · 第 1–7 课
**Time:** 约 30 分钟

## 学习目标

- 规划一个 Agent 仓库，让配置、模型访问、工具、提示词、测试、评测和追踪各有一个明确的归属。
- 区分快速的离线**测试**（代码能用吗？）与**评测**（Agent 表现好吗？），并理解为什么两者都需要。
- 用脚手架生成结构，并通过运行生成项目的测试、CLI 和评测来证明它能工作。
- 写一份 `AGENTS.md`，让在你仓库里工作的编码 Agent 遵守和你一样的规则。

## 问题所在

每个 Agent 都从 `agent.py` 开始。一个月后，那个文件：

- 在九个地方读 `os.environ`，每处默认模型还不一样，
- 系统提示词是函数中间的一个 f-string，被三个人改过，
- 在 HTTP 客户端旁边手写工具 schema，
- 没有测试，因为每条代码路径都会调用付费 API，
- 还“在我机器上能跑”，而且 Agent 出问题时不留任何记录。

这些没有一件是早期难以修复的，也没有一件是后期修起来不痛苦的。本节用结构解决它，再用脚手架让这个结构可复现。

## 核心概念

### 每种关注点一个归属

```text
my-agent/
├── agent/
│   ├── config.py        settings from env/.env — the only file that reads os.environ
│   ├── llm.py           the only module that talks to a model (real or scripted)
│   ├── loop.py          think → act → observe, step budget, transcript traces
│   ├── tools/           one tool per file, registered with @tool
│   └── prompts/         prompts as files, versioned and reviewed like code
├── tests/               fast, offline unit tests (scripted model)
├── evals/               golden tasks that measure behavior
├── traces/              run records (git-ignored)
├── .env.example         variable names only; the real .env is git-ignored
├── AGENTS.md            rules for coding agents working in this repo
└── pyproject.toml
```

| 规则 | 原因 |
|------|-----|
| 只有 `config.py` 读环境 | 一处就能看到每个设置及其默认值；密钥在 `repr` 中打码 |
| 只有 `llm.py` 和模型对话 | 换服务商、加重试（第 04 课）或加追踪（第 07 课）都是改一个文件 |
| 提示词是文件 | diff 能显示提示词变化；评审能抓住它们；评测能比较版本 |
| 一个工具一个文件 | 工具是 Agent 的 API 门面。每个都有自己的 docstring、schema、测试 |
| `tests/` 绝不碰网络 | 每次 push 都能在 CI 里跑，免费且确定 |
| `evals/` 可以打真实模型 | 测量行为；按需运行，发布前和提示词改动后运行 |

### 测试 vs 评测

| | 测试 | 评测 |
|--|-------|-------|
| 问题 | 代码是否按我写的行为？ | Agent 是否做了用户需要的事？ |
| 模型 | 脚本假模型 | 真实模型 |
| 结果 | 通过/失败，确定性的 | 一个每次运行会变的分数 |
| 时机 | 每次提交 | 发布前，提示词或模型改动后 |

两者你都需要。步数预算坏掉的循环会挂一个*测试*；靠记忆而不是用计算器算算术的模型会挂一个*评测*。

## 动手构建

```bash
cd code
python3 main.py new my-agent
cd my-agent
python3 -m agent "what is 6 * 7?"
python3 -m unittest discover -s tests
python3 evals/run_evals.py
```

### 第 1 步：模板与脚手架

`main.py` 把每个生成的文件都作为模板保存，用 `__NAME__` 作为唯一占位符。`scaffold()` 校验名字，没有 `--force` 时拒绝写入非空目录，然后写出 17 个文件。

### 第 2 步：生成的 Agent 立刻能跑

没有 `AGENT_BASE_URL` 时，CLI 使用脚本模型，所以新项目零配置就能用：

```text
Config(base_url='', model='llama3.2', api_key=<none>, max_steps=8)

  act     -> calculator({"expression": "6 * 7"})
  observe <- 42

[final_answer after 2 step(s); trace saved in traces/]
```

每次运行还会把完整 transcript 写到 `traces/run-<timestamp>.json`，这是最简单的追踪。需要 span 时换上第 07 课的追踪器。

### 第 3 步：测试与评测

离线时，五个单元测试通过，评测得分 3/3。这证明了*线路连通*。然后把评测指向真实模型：

```bash
AGENT_BASE_URL=http://localhost:11434/v1 python3 evals/run_evals.py
```

编写本节课时对 `llama3.2` 的两次运行：

```text
run 1:  FAIL what is 6 * 7?   PASS what is (2 + 3) ** 2?   FAIL what is 100 / 8?    → 1/3
run 2:  FAIL what is 6 * 7?                                PASS what is 100 / 8?
        answer for 6 * 7: {"name": "Evaluate", "parameters": {"expression": "6 * 7"}}
```

两次运行给出三个教训：

1. **模型发明了一个工具**（`Evaluate`），并把调用写成了文本，和 Phase 3 · 第 1 课同一个失败，这次是被评测抓住，而不是被用户抓住。
2. **分数每次运行都不同。** “100 / 8”先失败后通过。一次评测运行只是个逸闻；每个案例要跑几次并报告通过率。
3. **测试仍然通过了。** 代码没问题。只有评测能看到行为问题。这就是两者都存在的原因。

### 第 4 步：脚手架自己的测试

```bash
python3 -m unittest -v test_main
```

它们把项目生成到临时目录，编译每个生成的 `.py` 文件，在子进程里运行生成项目的测试、CLI 和评测，并检查 `.gitignore`。编写本节课时，这些测试抓到一个生成的 `__main__.py` 有语法错误：模板里一个转义引号变成了 `""""`。一个输出从不在测试中被执行的脚手架，交付出去的项目一定是坏的。

## 应用

- **cookiecutter** 和 **copier** 是基于模板的脚手架。Copier 还能在模板变化时*更新*已有项目。
- **uv init** 创建一个最小的 Python 项目（`pyproject.toml`、`.python-version`），你可以把这套结构放进去。
- **`AGENTS.md`** 被 Codex、Cursor、Claude Code（与 `CLAUDE.md` 一起）和其他编码 Agent 读取。这是让生成的改动与你的约定保持一致的最便宜方式。
- 框架会强加自己的结构（LangGraph 的 `langgraph.json`、CrewAI 的 `config/agents.yaml`）。底层关注点是相同的；把它们映射到这些归属上。

## 交付

`outputs/skill-agent-repo-audit.md` 是一份 skill，按这套结构审计已有的 Agent 仓库。它找出散落的环境读取、内联提示词、手写的 schema、依赖网络的测试、缺失的评测和被提交的追踪，并提出分步重构方案。

## 练习

1. **简单。** 加第二个工具 `get_time`，作为 `agent/tools/` 里的独立文件。你唯一还要改的是哪一行？
2. **中等。** 让 `evals/run_evals.py` 每个案例跑 5 次，并报告每个案例的通过率。对着 `llama3.2` 运行它。
3. **中等。** 给脚手架加一个 `--template minimal` 选项，只生成 `agent/`、`tests/` 和 `.gitignore`。
4. **困难。** 把 `loop.py` 里的 transcript 追踪换成第 07 课的追踪器，把 `llm.py` 里的模型换成第 05 课的 `LLM` 类，让项目同时支持 OpenAI 和 Anthropic 两种格式。保持生成的测试通过。

## 关键术语

| 术语 | 大家怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 脚手架（Scaffolder） | “项目模板” | 从模板生成一个可工作项目骨架的工具 |
| 测试（Test） | “单元测试” | 确定性的离线检查，验证代码按编写的行为工作 |
| 评测（Eval） | “基准测试” | 用真实任务跑真实模型并打分，以测量行为 |
| 黄金任务（Golden task） | “测试用例” | 一个有已知良好结果的输入，用于评测 |
| `AGENTS.md` | “Agent 指令” | 一个仓库文件，告诉编码 Agent 项目的规则和命令 |

## 延伸阅读

- [AGENTS.md，指导编码 Agent 的简单开放格式](https://agents.md/)
- [Python 打包用户指南，编写 pyproject.toml](https://packaging.python.org/en/latest/guides/writing-pyproject-toml/)
- [Copier 文档](https://copier.readthedocs.io/)
- [Anthropic，*Building Effective Agents*：先保持简单，只在有帮助时增加复杂度](https://www.anthropic.com/research/building-effective-agents)
