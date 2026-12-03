# 在沙箱中运行代码

> 一个运行代码的智能体会运行模型写出的任何东西，也会运行提示词注入哄骗它写出的任何东西。要分层约束它：一次性目录、白名单环境、能杀死整个进程组的超时、资源限制、输出上限。然后要诚实：这只是一种防护。真正的隔离是一个没有网络、没有挂载任何你在意的东西的容器或虚拟机。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库；资源限制需要 macOS 或 Linux）
**Prerequisites:** Phase 10 · Anatomy of a coding agent（编码智能体的解剖）；Phase 2 · Idempotency and side effects（幂等性与副作用）；Phase 7 · MCP security pitfalls（MCP 安全陷阱）
**Time:** 约 55 分钟

## 学习目标

- 在一个全新的工作目录中、以白名单环境运行模型写出的代码，让主机上的机密信息永远无法触达它。
- 强制施加墙钟时间、CPU 和文件大小限制，超时时杀死整个进程组。
- 通过保留头部和尾部来限制输出，并在模型看到之前擦除主机路径。
- 解释进程级防护拦不住什么，并写出能够拦住的容器参数。

## 问题所在

你的编码智能体运行它刚写好的测试。其中一个测试里有 `while True:`。另一个打印 2 GB 的日志。第三个是智能体读到的某个 README 建议的，它执行 `print(os.environ)`，把你的 `OPENAI_API_KEY` 送进了对话记录，以及对话记录会去往的任何地方。第四个启动了一个后台服务器然后退出，让一个进程在你的笔记本上跑上好几天。

`subprocess.run(code, timeout=10)` 恰好只能处理其中一种情况，而且还不完整（见第 4 步）。

## 概念

| 威胁 | 本课中的防护 | 真正能隔离它的手段 |
|--------|----------------------|---------------------------|
| 永远运行 | 墙钟超时 + `RLIMIT_CPU` | 相同，另加容器 CPU 配额 |
| 遗留进程 | 新会话 + 超时时 `killpg` | 容器 `--pids-limit`、容器销毁 |
| 输出洪水 | 保留头部 + 尾部上限 | 相同 |
| 填满磁盘 | `RLIMIT_FSIZE` | 容器 tmpfs 大小、只读根文件系统 |
| 吃掉内存 | `RLIMIT_AS`（在 macOS 上常被忽略） | 容器 `--memory` |
| 从环境变量读取主机机密 | 白名单环境 | 相同 |
| 读取主机文件（`~/.ssh`） | **无能为力** | 只挂载任务目录 |
| 使用网络（数据外泄、下载） | **无能为力** | `--network none` |
| 提权 | **无能为力** | 非 root 用户、`--cap-drop ALL`、`no-new-privileges` |

最后三行就是为什么这只是一种*防护*，而不是沙箱。它适合用来运行你自己信任的代码。对于不可信的代码——包括模型读完互联网后写出的任何东西——请使用容器。

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：环境白名单

```python
SAFE_ENV_KEYS = ("PATH", "LANG", "LC_ALL", "TZ")

def scrubbed_env(workdir, extra=None):
    env = {k: os.environ[k] for k in SAFE_ENV_KEYS if k in os.environ}
    env.update({"HOME": str(workdir), "TMPDIR": str(workdir), "PYTHONDONTWRITEBYTECODE": "1"})
```

拒绝名单（`del env["OPENAI_API_KEY"]`）在有人添加 `STRIPE_KEY` 的那天就会失效。白名单则安全地失败（fail safe）。`python -I`（隔离模式）还会忽略 `PYTHON*` 变量和用户 site-packages。

### 第 2 步：独立的进程组，在子进程中设置限制

```python
proc = subprocess.Popen([sys.executable, "-I", "snippet.py"], cwd=workdir, env=scrubbed_env(workdir),
                        start_new_session=True, preexec_fn=_apply_limits(limits, applied))
```

`start_new_session=True` 把这段代码及其派生的一切放进一个新的进程组。`preexec_fn` 在 Python 启动前，在子进程中设置 `RLIMIT_CPU`、`RLIMIT_FSIZE` 和 `RLIMIT_AS`。

### 第 3 步：杀死进程组，限制并擦除输出

```python
except subprocess.TimeoutExpired:
    os.killpg(proc.pid, signal.SIGKILL)
...
out = out.replace(str(workdir.resolve()), "<sandbox>")    # don't leak host paths
return RunResult(..., cap(out, limits.max_output_chars), ...)
```

### 第 4 步：运行六段代码

```text
normal code:
  [exit 0 in 0.03s] 45

infinite loop:
  [TIMEOUT in 2.00s]

reads a secret from the environment:
  [exit 0 in 0.03s] OPENAI_API_KEY = None

floods stdout:
  [exit 0 in 0.11s] spam 0
  ...
  … [2288770 characters omitted] …
  ...
  spam 199999

writes a huge file:
  [exit 1 in 0.06s] Traceback (most recent call last):
    File "<sandbox>/snippet
  … [63 characters omitted] …
  OSError: [Errno 27] File too large

leaves a child running:
  [TIMEOUT in 2.01s]
  child process still alive after timeout: False

leaves a child running (naive kill):
  [TIMEOUT in 6.06s]
  child process still alive after timeout: False
```

（洪水输出在此处经过删减。）值得注意的地方：

- **机密信息消失了。** 父进程有 `OPENAI_API_KEY`；这段代码看到的是 `None`。
- **文件大小限制表现为异常，而不是被杀死。** Python 忽略 `SIGXFSZ`，所以超大的写入以 `OSError: File too large` 失败。智能体得到的是一条可读的错误。
- **朴素杀死方式的超时没守住。** 用 `proc.kill()`（只杀父进程）时，变成孤儿的 `sleep 6` 让输出管道保持打开，于是 `communicate()` 一直等它：一个 2 秒的超时花了 6 秒。如果把子进程设为 30 秒，我们的初版会挂起 30 秒。杀死进程组同时解决了孤儿进程和挂起这两个问题。
- 在这台 macOS 机器上 CPU 限制也起作用：一个测试用 `cpu_s=1` 和 10 秒超时运行忙循环，进程在大约一秒后被 `SIGXCPU` 杀死。

### 第 5 步：容器命令

```text
docker run --rm --network none --read-only --tmpfs /tmp:rw,size=64m -v /path/to/task:/work:rw -w /work
  --user 65534:65534 --cap-drop ALL --security-opt no-new-privileges --memory 512m --cpus 1
  --pids-limit 128 python:3.12-slim python snippet.py
```

`main.py` 会构造这条命令但不会运行它；测试会检查每个参数都存在。每个参数都对应关闭上表中的一行。

### 运行测试

```bash
python3 -m unittest -v
```

## 实际应用

| 选项 | 隔离性 | 备注 |
|--------|-----------|-------|
| 本课的防护 | 仅进程限制 | 可信代码、本地开发 |
| 带上述参数的 Docker/Podman | 命名空间 + cgroups | 良好的默认选择；与主机共享内核 |
| gVisor（`runsc`） | 用户态内核 | 为容器提供更强的系统调用隔离 |
| Firecracker / 微虚拟机 | 硬件虚拟化 | 托管代码执行服务使用 |
| macOS `sandbox-exec`、Linux bubblewrap | 操作系统沙箱配置 | 一些本地编码智能体用它来运行 shell 命令 |
| 托管沙箱（E2B、Modal、Daytona、提供商的代码执行工具） | 每个会话一个虚拟机或容器 | 无需自己运维基础设施 |

Claude Code 和 OpenAI 的 Codex CLI 都在开发者机器上提供沙箱化命令执行，基于操作系统沙箱特性构建。请查阅它们的文档，了解适用平台以及适用哪些限制（文件系统写入、网络）。

## 交付成果

`outputs/skill-sandbox-policy.md` 是一份技能，用于为智能体的代码执行编写沙箱策略：判定代码的信任级别、在防护／容器／虚拟机之间做选择、设定限制、列出挂载与网络规则，并用本课六段代码那样的恶意代码片段测试每一项威胁。

## 练习

1. **简单。** 添加一段 fork 出 1000 个进程的代码。在这里是什么限制阻止了它？什么容器参数能阻止它？
2. **中等。** 添加一段 `network` 检查代码（`urllib.request.urlopen("https://example.com")`）。确认它在防护下能成功，这样你就能向同事解释为什么这种防护不是隔离。
3. **中等。** 向模型返回结构化结果：以 JSON 形式返回 `{"exit_code", "timed_out", "killed_by", "stdout_tail"}`。真实模型处理超时时，结构化形式是否更好？
4. **困难。** 如果安装了 Docker，用 `docker_command()` 实现 `run_in_container()`，运行这六段代码，并用真实结果填表，包括防护拦不住的那两行。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 沙箱（Sandbox） | "安全执行" | 限制代码能看到和能做什么的环境；强度差别很大 |
| 防护（Guard） | "限制" | 对时间、CPU、文件和输出的进程级限制，没有隔离 |
| 进程组（Process group） | "杀掉整棵树" | 由这段代码启动的所有进程；超时时一并杀死 |
| 环境白名单（Allow-listed env） | "净化过的环境" | 只把指定变量传给子进程 |
| rlimit | "ulimit" | 内核对每进程 CPU 秒数、文件大小、内存的限制 |
| 网络隔离（Network isolation） | "没有互联网" | 进程没有可用的网络接口，例如 `--network none` |

## 延伸阅读

- [Python 文档：resource — 资源使用信息](https://docs.python.org/3/library/resource.html)
- [Python 文档：subprocess — start_new_session](https://docs.python.org/3/library/subprocess.html#subprocess.Popen)
- [Docker run 参考：资源的运行时约束](https://docs.docker.com/engine/containers/resource_constraints/)
- [gVisor 文档](https://gvisor.dev/docs/)
- [Firecracker](https://firecracker-microvm.github.io/)
- [Anthropic，Claude Code 沙箱化（2025）](https://www.anthropic.com/engineering/claude-code-sandboxing)
