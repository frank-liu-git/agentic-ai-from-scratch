# 你的 Agent 开发环境

> Agent 的失败常常看起来像模型问题，实则是环境配置问题。把机器检查一次、检查到位，你就不会再追着错误的东西调试。

**Type:** 构建
**Languages:** Python 3.10+（仅用标准库）
**Prerequisites:** 无
**Time:** 约 45 分钟

## 学习目标

- 搭好 Agent 依赖的四层环境：机器、运行时、模型访问和你的 Agent 代码。知道每一次失败来自哪一层。
- 在 macOS、Linux 或 Windows（WSL2）上安装 Python 并配置虚拟环境（uv），TypeScript 课程还要安装 Node。
- 通过每节课都使用的同一个接口连接模型：基于 OpenAI 兼容 API 的 `AGENT_BASE_URL` + `AGENT_MODEL`，本地用 Ollama，托管用云服务商。
- 把 API 密钥挡在代码、日志和 git 之外，并运行 `agent-doctor` 检查你所选课程路线所需的环境。

## 问题所在

你的第一个 Agent 一定会失败。失败时，你需要判断问题出在你的循环、模型，还是机器上：

- “Connection refused” 可能意味着 Ollama 没有运行。
- 一次毫无反应的工具调用，可能是你选了一个 embedding 模型（嵌入模型），它根本不能聊天。
- 401 表示密钥没有在*这个* shell 里导出。
- `int | str` 上的 `SyntaxError` 表示你还在用 Python 3.9。
- 那个“只是临时测试”创建的 `.env`，离一次 `git add .` 把密钥发布出去只差一步。

这些都不是 Agent 本身的问题，但每一个都能耗掉你一小时，因为症状出现的位置比原因高了一层。模型缺失看起来像循环坏了；Python 版本不对看起来像课程里写错了字。

这门课也不止一条学习路线。你不需要 Docker 就能开始，Phase 9 之前也不需要 LangGraph。所以你要运行的检查，应取决于你走的路线：路线需要的都检查，路线用不到的都别来添乱。

## 核心概念

![Agent 开发技术栈：机器、运行时、模型访问和你的 Agent，以及检查每一层的 agent-doctor 路线](assets/agent-dev-stack.svg)

### 四层

| 层 | 包含什么 | 典型故障 | 从上层看是什么样 |
|-------|--------------|-----------------|-------------------------------|
| 1 · 机器 | 操作系统（macOS、Linux、WSL2）、shell、git、编辑器 | Windows 上没有 `bash`，缺 git | “shell 工具什么都没返回” |
| 2 · 运行时 | venv 中的 Python 3.10+、Node 23.6+、Docker、SDK 包 | Python 3.9，包装到了错误的解释器里 | `SyntaxError`、`ModuleNotFoundError` |
| 3 · 模型访问 | 脚本模型（scripted model）、Ollama 或托管 API | 服务器宕机、模型名写错、密钥没导出 | “Agent 陷入循环”、“Agent 一声不吭” |
| 4 · 你的 Agent | 本节课的 `code/main.py` | 真正的 bug，终于出现了 | |

自底向上修复。第 3 层还坏着就去调试第 4 层，正是你想省下的那一小时。

### 上手不需要模型

每节课都**默认离线**运行，依赖一个*脚本模型*（scripted model）：一个重放固定助手消息的函数。测试和演示是确定性的、免费的，在飞机上也能跑。真实模型是你在每次运行时按需开启的：

```bash
AGENT_BASE_URL=http://localhost:11434/v1 AGENT_MODEL=llama3.2 python3 code/main.py
```

这两个变量（托管 API 再加上 `AGENT_API_KEY`）就是全部接口。每节课都通过 **OpenAI 兼容**的 `/chat/completions` 格式与模型对话，Ollama、OpenAI、vLLM、LM Studio、OpenRouter 等许多服务商都接受这个格式。更换服务商只是改一个 URL，而不是重写代码。

### 本地 vs 托管

| | 本地（Ollama） | 托管（OpenAI、Anthropic 等） |
|--|----------------|-------------------------------|
| 成本 | 下载后免费 | 按 token 付费 |
| 隐私 | 什么都不离开你的机器 | 提示词会发给服务商 |
| 能力 | 适合学习；小模型更容易在工具调用上犯错 | 最强的模型，工具调用最可靠 |
| 配置 | `ollama pull llama3.2` | 创建密钥并导出 |

本地小模型在学习阶段很*有用*，因为它们的失败是可见的。你会看到前沿模型几乎不会产生的畸形工具调用，而你的循环必须能处理这些情况。

### 路线

| 路线 | 适用对象 | 检查项 |
|-------|-----|--------|
| `start` | Phase 00–08，核心课程 | Python 3.10+、venv、git、没有会被 git 提交的 `.env` |
| `real-model` | 用真实模型运行任意课程 | 通过 `AGENT_BASE_URL` 可访问的模型，或运行中的 Ollama 及其聊天模型 |
| `typescript` | 00.02 的 TypeScript 版本 | Node 23.6+，可直接运行 `.ts` 文件 |
| `sandboxing` | Phase 10 和 12：shell 工具与沙箱 | bash、POSIX `resource` 模块、Docker（可选） |
| `sdks` | Phase 09 和 11.06：可选的 `with_<framework>.py` 演示 | uv 或 pip、激活的 venv、装了哪些框架包 |
| `all` | 全部 | 以上所有 |

只有路线离开它就无法工作时，检查才会判定为失败。路线可以没有的东西（Docker、框架包、有 Ollama 时的 API 密钥）只是警告。

### 密钥是机密

- 密钥放在环境变量里，或者放在被 `.gitignore` 排除的 `.env` 文件里。绝不放进代码、notebook 单元格或日志行。
- 只打印*哪些*密钥被设置了，绝不打印它们的值。`agent-doctor` 有一项测试专门证明这一点。
- 如果密钥一旦进入某次提交，就轮换它。删掉提交还不够：克隆、fork 和缓存都会保留它。

## 动手构建

### 第 1 步：机器

**macOS：**

```bash
xcode-select --install                     # compilers, git
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"   # Homebrew
```

**Ubuntu / Debian：**

```bash
sudo apt update && sudo apt install -y build-essential git curl unzip
```

**Windows：** 使用 WSL2。有几节课会给 Agent 一个 bash 工具并使用 POSIX 资源限制，而原生 Windows 没有这些。

```powershell
wsl --install -d Ubuntu-24.04
```

然后在 WSL 内按 Ubuntu 的步骤操作，并把课程放在 Linux 文件系统里（`~/`），而不是 `/mnt/c`。跨这个边界访问文件很慢。

### 第 2 步：用 uv 安装 Python

[uv](https://docs.astral.sh/uv/) 会安装 Python 本身、创建虚拟环境并安装依赖包，比 pip 快得多：

```bash
curl -LsSf https://astral.sh/uv/install.sh | sh
git clone https://github.com/Ramakm/agentic-ai-from-scratch.git
cd agentic-ai-from-scratch
uv venv --python 3.12                      # creates .venv with Python 3.12
source .venv/bin/activate
python --version
```

没有 uv？`python3 -m venv .venv && source .venv/bin/activate` 也可以。大多数课程只需要标准库，所以 venv 主要在后面才重要：Phase 9 会安装框架包，而你不会想让它们进到系统 Python 里。

### 第 3 步：Node（仅 TypeScript 课程需要）

课程 00.02 的代码有 TypeScript 版本。Node 23.6+ 会剥离类型直接运行 `.ts` 文件，无需构建步骤。用版本管理器，方便你按项目切换版本：

```bash
brew install fnm                           # Linux: curl -fsSL https://fnm.vercel.app/install | bash
fnm install 24 && fnm use 24
node --version
```

在 Apple Silicon 上，检查 `node -p process.arch` 是否输出 `arm64`。如果输出 `x64`，说明你的 shell 跑在 Rosetta 下，一切都会变慢。打开原生终端重新安装。

### 第 4 步：模型（可选，但到 Phase 1 你就会想要）

本地：

```bash
brew install ollama                        # Linux: curl -fsSL https://ollama.com/install.sh | sh
ollama serve                               # or open the Ollama app
ollama pull llama3.2                       # a 3B chat model with tool calling, ~2 GB
```

或者托管，通过任意 OpenAI 兼容端点：

```bash
export AGENT_BASE_URL=https://api.openai.com/v1
export AGENT_MODEL=gpt-4o-mini
export AGENT_API_KEY=...                   # in this shell, or a git-ignored .env
```

### 第 5 步：运行 agent-doctor

在仓库根目录执行：

```bash
python3 phases/00-setup-and-tooling/01-your-agent-dev-environment/code/main.py
```

下面是一台 Mac 在没有激活 venv 时的真实输出：

```text
agent-doctor · route: start · Phases 00-08: the core course, offline with a scripted model

[ok]   Python        3.13.7
[warn] Virtual env   not active
                     fix: uv venv && source .venv/bin/activate   (or: python3 -m venv .venv)
[ok]   git           git version 2.46.0
[ok]   Secrets       no .env files that git would commit

Ready for route 'start'.
Next: python3 phases/00-setup-and-tooling/02-python-typescript-for-agents/code/main.py
```

路线就绪时退出码为 `0`，未就绪则为 `1`，所以你可以在脚本和 CI 中使用它。`--list` 打印所有路线，`--json` 输出结果供其他程序（或 Agent）读取，`--show-later` 预览后续路线需要什么，但不会让它们阻塞当前路线。

### 第 6 步：检查真实模型

```bash
python3 phases/00-setup-and-tooling/01-your-agent-dev-environment/code/main.py --route real-model --ping
```

Ollama 正在运行且已拉取三个模型（`llama3.2`、`moondream`、`nomic-embed-text`）时：

```text
agent-doctor · route: real-model · Run any lesson against a real model with AGENT_BASE_URL + AGENT_MODEL

[ok]   Python        3.13.7
[ok]   Secrets       no .env files that git would commit
[ok]   Model         Ollama, 2 chat model(s), using llama3.2:latest
                     use: export AGENT_BASE_URL=http://localhost:11434/v1 AGENT_MODEL=llama3.2:latest
[warn] API keys      none set (fine with a local model)
                     fix: export OPENAI_API_KEY=...   (in this shell or a git-ignored .env, never in code)

ping llama3.2:latest -> 'agent ready' in 0.4s

Ready for route 'real-model'.
Next: AGENT_BASE_URL=http://localhost:11434/v1 AGENT_MODEL=llama3.2:latest python3 phases/03-the-agent-loop/01-the-agent-loop-in-120-lines/code/main.py
```

之所以是 “2 chat model(s)”，是因为 `nomic-embed-text` 被排除了：它是 embedding 模型，没法对话。启动 Ollama 后的第一次 ping 花了 5.1 秒，因为模型要加载进内存；这一次只花了 0.4 秒。

ping 请求发往 `/v1/chat/completions`，与每节课真实模型模式发出的请求相同，所以这里能通，那里就能通。在 llama3.2 上运行建议的 `Next:` 命令，说明了为什么小模型是好老师：

```text
  act      -> calculator({"expression":"Mount Everest height in feet"})
  observe  <- error: SyntaxError: invalid syntax (<unknown>, line 1)
  think    The tool did not provide a correct output. However, I can provide the answer directly.
```

模型把一句话传给了计算器。循环捕获了错误，把它作为观察结果回传，模型随后恢复了。这就是 Phase 3 的主题。

失败信息会同时指出问题和修复方法。服务器没有的模型名：

```text
[FAIL] Model         http://localhost:11434/v1 is up but doesn't serve 'gpt-5'
                     fix: export AGENT_MODEL=<one of: llama3.2:latest, moondream:latest>
```

没有任何服务监听的 URL：

```text
[FAIL] Model         http://localhost:9999/v1/models -> URLError
                     fix: is the server running, and does the URL end in /v1?
```

以及项目里已经被 `git add` 的 `.env`：

```text
[FAIL] Secrets       tracked by git, so it gets committed: .env
                     fix: git rm --cached .env && echo '.env' >> .gitignore, then rotate every key in it
```

### 第 7 步：阅读实现原理

打开 `code/main.py`。各部分如下：

- **`ROUTES`** 把每条路线映射到描述、所需的检查 id 和 `Next:` 命令。新增路线只要加一个条目。
- **每项检查都是一个返回 `Check(name, status, detail, fix)` 的小函数。** 状态是 `ok`、`warn` 或 `fail`。只有 `fail` 会阻塞路线。
- **输入是带真实默认值的参数：** `which=shutil.which`、`fetch=fetch_json`、`git_ls=git_lines`、`system=os_name()`。测试传入假的替身而不是打补丁改库，而且都不碰网络。
- **`FIXES`** 存放每个工具在每个系统上的安装命令，所以 Linux 用户永远不会被告知要 `brew install`。
- **`check_model`** 先尝试 `AGENT_BASE_URL`，调用 `GET /models`（OpenAI 兼容的模型列表）。它把 401 转成“检查 AGENT_API_KEY”，把未知模型转成服务器上实际存在的模型列表。没有 `AGENT_BASE_URL` 时，它回退到 Ollama 的 `/api/tags`。
- **`chat_models`** 排除 embedding 模型，并把已知的文本聊天系列排在前面。在它出现之前，ping 会选中 `nomic-embed-text`（不能聊天），然后选中 `moondream`（视觉模型，回复空字符串）。这两个都是编写本节课时遇到的真实 bug。
- **`check_secrets`** 询问 git 跟踪了哪些 `.env` 文件，以及下一次 `git add` 会拾取哪些。它从不打开这些文件。
- **`check_keys`** 只报告变量*名*。

运行测试：

```bash
cd phases/00-setup-and-tooling/01-your-agent-dev-environment/code
python3 -m unittest -v
```

## 应用

你会用到哪些工具，什么时候用：

| 工具 | 用在哪里 | 何时安装 |
|------|---------|--------------|
| Python 3.10+（标准库） | 每节课 | 现在 |
| uv / venv | 每节课；从 Phase 9 起必需 | 现在 |
| git | 克隆课程、给 Agent 做版本管理；`.env` 检查 | 现在 |
| Ollama 或托管密钥 | 每节课的真实模型模式 | 到 Phase 1 前 |
| Node 23.6+ | 00.02 的 TypeScript 版本 | 学到那里时 |
| bash、POSIX `resource` | 10.03、10.09、10.11、12.05：shell 工具与资源限制 | macOS 和 Linux 上已有；Windows 用 WSL2 |
| Docker | 12.05 可选的 `--run` | 只有你想运行真实容器时 |
| 框架包 | Phase 9（`langgraph`、`openai-agents`、`crewai` 等）和 11.06（`opentelemetry-sdk`） | 按课程来，从它的 `code/requirements.txt` 安装 |
| Claude Code | 09.04 的 `with_claude_agent_sdk.py` | 仅为那个演示 |

在真实项目中，你还会把这套配置与下面这些搭配使用：

- **direnv** 或 **python-dotenv**，按项目加载 `.env`，这样密钥就不必待在你的 shell 配置里。
- **pre-commit** 搭配密钥扫描器（如 **gitleaks**），阻止包含密钥的提交，哪怕密钥不在 `.env` 文件里。
- **LiteLLM** 或 **OpenRouter**，在众多服务商前面提供一个 OpenAI 兼容端点，可原样接入 `AGENT_BASE_URL`。
- **Dev containers**（开发容器），把整套技术栈写进一个容器定义，让新贡献者运行一条命令即可，而不用看这节课。

## 交付

`outputs/skill-agent-doctor.md` 是一份 skill，你的编码 Agent 可以加载它来诊断坏掉的环境。它针对合适的路线运行 `agent-doctor --json`，读取结果，然后自底向上逐层带你完成修复。

## 练习

1. **简单。** 给 `real-model` 路线加一项磁盘空间检查：模型很大。用 `shutil.disk_usage` 在低于 10 GB 时发出警告。*提示：* 新增一个检查函数、在 `makers` 中加一个条目、在 `ROUTES["real-model"]` 中加一个 id。
2. **中等。** 增加一条 `tool-calling` 路线，用一个简单工具（`get_time`）发送一次请求，并报告回复中是否包含 `tool_calls`。用两个模型各跑一次，记录哪个支持工具。*提示：* 复用 `ping` 的 `post` 参数，让测试可以伪造回复。
3. **中等。** 让 `check_secrets` 也扫描*被跟踪*文件中看起来像密钥的字符串（`sk-`、`ghp_`、`AKIA`），报告文件和行号，但绝不报告匹配内容本身。*提示：* 用 `git grep -n -E` 搜索；并决定对测试夹具里的误报怎么处理。
4. **困难。** 在 Linux、macOS 和 Windows（GitHub Actions 三者都有）的 CI 中运行 `agent-doctor --route start`。给 Windows 任务配置正确的警告而不是失败，让它通过，并检查它打印的每条 `fix:` 都是在该系统上运行命令真的能生效的。

## 关键术语

| 术语 | 大家怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 虚拟环境（Virtual environment） | “venv” | 每个项目独立的 Python 安装，带自己的依赖包 |
| uv | “更快的 pip” | 一个工具，安装 Python、创建 venv、安装依赖包 |
| 脚本模型（Scripted model） | “Mock LLM” | 一个重放固定助手消息的函数，让课程离线且确定性地运行 |
| Ollama | “本地 LLM” | 一个下载并运行开源模型的服务器，带 OpenAI 兼容 API |
| OpenAI 兼容（OpenAI-compatible） | “像 OpenAI 一样工作” | 接受 `/chat/completions` 请求格式，于是一个客户端可用于多家服务商 |
| Embedding 模型 | “另一个模型” | 把文本转成向量用于搜索；它不能对话 |
| WSL2 | “Windows 上的 Linux” | Windows 上的真正 Linux 内核，让课程能用 bash 和 POSIX 限制 |
| 机密（Secret） | “API 密钥” | 存在于环境中的凭据，绝不进代码、日志或 git |

## 延伸阅读

- [uv 文档](https://docs.astral.sh/uv/)
- [Python 文档，`venv`](https://docs.python.org/3/library/venv.html)
- [Ollama，OpenAI 兼容性](https://github.com/ollama/ollama/blob/main/docs/openai.md)
- [Node.js，原生运行 TypeScript](https://nodejs.org/en/learn/typescript/run-natively)
- [Microsoft，安装 WSL](https://learn.microsoft.com/en-us/windows/wsl/install)
- [GitHub，从仓库中移除敏感数据](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository)
