# 使用 Docker 部署（Deploying with Docker）

> 容器会被例行地重启、重新调度和替换。把镜像构建得让这些操作安全：配置来自环境、内部没有秘密、使用非 root 用户，并且进程能听到 `SIGTERM` 并完成它已经开始的工作。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）；`--build` 可选 Docker
**Prerequisites:** 13.01 · 从笔记本到服务（From notebook to service）；阶段 12 · 使用容器进行沙箱隔离（Sandboxing with containers）
**Time:** 约 45 分钟

## 学习目标（Learning Objectives）

- 从环境加载所有配置，启动时校验，一次列出所有问题并快速失败，并在日志中对秘密脱敏。
- 为智能体服务编写 Dockerfile、`.dockerignore` 和 `compose.yaml`：固定基础镜像、非 root 用户、exec 形式 `CMD`、健康检查、无内嵌秘密，且宽限期长于排空时间。
- 处理 `SIGTERM`：停止接收、报告未就绪、在宽限期内完成在飞运行，然后退出，并用真实进程证明。
- 对部署文件做 lint，找出导致故障和泄露的错误。

## 问题（The Problem）

第 1 课的 agent 服务在你笔记本上运行良好。在生产中它运行在一个容器里，平台每次部署、每次缩容、每次节点排空都会停止它。事情会以平常的方式出错：

- **shell 形式的 `CMD python app.py`。** `/bin/sh` 成为 PID 1，根据 shell 和镜像的不同，你的应用可能永远收不到 `SIGTERM`。宽限期后运行时发出 `SIGKILL`，一个退款进行到一半的智能体就直接停了。
- **Dockerfile 里的 `ENV OPENAI_API_KEY=...`。** 密钥现在在一个镜像层里，任何能拉取镜像的人永远都能读到它。
- **`FROM python:latest`。** 下个月重新构建会得到不同的 Python，而"回滚到上周"回滚到了一个你无法重建的镜像。
- **`.dockerignore` 里漏了 `.env`。** `COPY . .` 把你本地的秘密复制进了镜像。

阶段 12 用容器来*隔离智能体运行的代码*。本课讲的是*智能体服务自身*运行的容器。

## 概念（The Concept）

### 什么放在哪里（What goes where）

| 设置 | 位置 | 原因 |
|---------|-------|-----|
| 代码和依赖 | 镜像 | 构建一次，每个环境完全相同 |
| 模型 URL、模型名、端口、限制 | 环境变量 | 因环境而异；无需重新构建即可更改 |
| API key | 运行时从秘密存储注入 | 绝不出现在镜像、仓库或日志中 |
| 运行状态 | 数据库或卷（第 2–3 课） | 容器的文件系统随容器一起消失 |

### 停止序列（The stop sequence）

```text
deploy ─▶ orchestrator stops routing to the old instance     (readiness probe fails)
       ─▶ SIGTERM to PID 1                                   (exec-form CMD, so that's your app)
       ─▶ app: draining = true, refuse new work (503), wait for in-flight runs
       ─▶ all done → exit 0      or      grace period over → SIGKILL
```

应用的排空时间必须短于平台的宽限期（compose 中是 `stop_grace_period`，Kubernetes 中是 `terminationGracePeriodSeconds`）。否则平台会在排空中途杀死进程。长于任何合理宽限期的运行，属于带持久化执行的队列（第 2、3 课），这样一个被杀死的工作进程的任务会在别处被接手。

### exec 形式 vs shell 形式（Exec form vs shell form）

| | `CMD ["python", "app.py"]` | `CMD python app.py` |
|-|----------------------------|---------------------|
| PID 1 | python | `/bin/sh -c` |
| `SIGTERM` 到达应用 | 是 | 取决于 shell；通常不会 |
| 部署时排空 | 有效 | 通常在宽限期后被杀 |

## 动手构建（Build It）

```bash
cd code
python3 main.py            # add --build to run `docker build` if Docker is installed
```

### 第 1 步：快速失败的配置（`app.py`）（Step 1: config that fails fast）

```python
SPEC = {"AGENT_BASE_URL": (str, "REQUIRED"), "AGENT_MODEL": (str, "REQUIRED"), "AGENT_API_KEY": (str, ""),
        "PORT": (int, 8080), "SHUTDOWN_GRACE_SECONDS": (int, 25), ...}
```

`load_config` 在抛错前收集*所有*问题，因此一次失败的部署会在一行日志中显示所有问题。然后进程以代码 78（`EX_CONFIG`）退出，使配置失败很容易与崩溃区分开。

### 第 2 步：SIGTERM 处理器（Step 2: the SIGTERM handler）

```python
signal.signal(signal.SIGTERM, on_term)       # sets an event
...
stop.wait()
clean = app.drain(cfg["SHUTDOWN_GRACE_SECONDS"])   # draining=True → 503s and readyz=503; wait for in_flight == 0
return 0 if clean else 1
```

### 第 3 步：部署文件（`deploy/`）（Step 3: the deploy files）

- **`Dockerfile`：** 固定的 `python:3.12.8-slim`，用 `useradd` 创建 uid 10001 并 `USER agent`，对 `/healthz` 做 `HEALTHCHECK`，`STOPSIGNAL SIGTERM`，以及 exec 形式的 `CMD`。
- **`.dockerignore`：** 排除 `.env*`、`.git`、密钥、数据库和缓存。
- **`compose.yaml`：** 对必需设置使用 `${VAR:?}`，`stop_grace_period: 30s`（长于 25s 的排空），只读文件系统，丢弃所有能力，`no-new-privileges`，以及 CPU 和内存限制。

### 输出（Output）

```text
1. config from the environment

  valid                    ok: {'AGENT_BASE_URL': 'https://api.example.com/v1', 'AGENT_MODEL': 'm', 'AGENT_API_KEY': '***', 'PORT': 8080, ...}
  missing model, bad port  refused to start: AGENT_MODEL is required; PORT must be int, got 'eighty'
  URL without scheme       refused to start: AGENT_BASE_URL must start with http:// or https://

2. deploy files

  deploy/Dockerfile: clean
  deploy/.dockerignore: clean
  deploy/compose.yaml: clean
  deploy/Dockerfile.bad: 7 finding(s)
    ERROR unpinned base image `python:latest`: pin a version tag (and ideally a digest)
    ERROR no non-root USER: the agent (and any code it runs) would run as root
    ERROR `OPENAI_API_KEY` set in the image: secrets baked into layers are readable by anyone with the image
    ERROR shell-form CMD: /bin/sh is PID 1 and SIGTERM may never reach the app, so it can't drain
    WARN  no HEALTHCHECK
    WARN  `COPY . ...` copies the whole context: make sure .dockerignore excludes .env, .git and data
    WARN  `pip install` without --no-cache-dir keeps the download cache in the image

3. SIGTERM while a 2-second run is in flight (app.py as a real process)

  grace 5s: request -> 200 done, /readyz while draining -> 503, exit 0 after 2.3s, last log: drained
  grace 1s: request -> failed: RemoteDisconnected, /readyz while draining -> 503, exit 1 after 1.2s, last log: grace.expired

--build: docker is not installed here; nothing was built
```

SIGTERM 演练把 `app.py` 作为真实进程运行，并向它发送真实信号。5 秒宽限期下，2 秒的运行完成，进程以 0 退出。1 秒宽限期下，运行被切断，客户端看到连接断开。这就是宽限期过短对一个任务进行中的智能体所做的事。

产生这份输出的机器上没有 Docker，所以镜像从未被构建或运行。练习 1 就是构建它并用 `docker stop` 重复演练。

### 运行测试（Run the tests）

```bash
python3 -m unittest -v
```

## 实际应用（Use It）

| 关注点 | 这里 | 生产环境 |
|---------|------|------------|
| 配置 | 从环境加载的 `load_config` | 同样做法，加上设置库（pydantic-settings）；config map |
| 秘密 | 运行时环境变量，日志中脱敏 | Kubernetes Secrets、云秘密管理器、以文件挂载的 Docker/compose secrets |
| 探针 | `HEALTHCHECK`、`/readyz` | Kubernetes 存活、就绪和启动探针 |
| 宽限期 | `stop_grace_period: 30s` | `terminationGracePeriodSeconds`，加上 `preStop` 延迟让路由先更新 |
| 镜像检查 | `lint_dockerfile` | hadolint、Docker Scout 或 Trivy 查漏洞、镜像签名 |

## 交付（Ship It）

`outputs/skill-agent-container-review.md` 是一个技能，用于审查智能体服务的容器设置：镜像、配置、秘密、信号、探针、宽限期和运行时加固。

## 练习（Exercises）

1. **简单。** 安装 Docker 后，运行 `python3 main.py --build`，用 compose 启动容器，发送一个长请求，运行 `docker compose stop`，检查日志显示 `drained`。然后把 `CMD` 改成 shell 形式并重复。
2. **中等。** 添加一个 `preStop` 风格的延迟：收到 `SIGTERM` 后，继续服务 3 秒，同时 `/readyz` 返回 503，让负载均衡器在你开始拒绝之前停止路由。
3. **中等。** 为有依赖的服务添加多阶段构建：在 builder 阶段安装 wheel，只把虚拟环境复制到运行阶段，并对比镜像大小。
4. **困难。** 从文件（`/run/secrets/agent_api_key`）读取秘密而不是环境变量，本地开发时回退到环境变量。为什么许多平台更喜欢用文件存放秘密？

## 关键术语（Key Terms）

| 术语 | 人们常说 | 实际含义 |
|------|-----------------|------------------------|
| 十二要素配置（Twelve-factor config） | "环境变量" | 存在于环境中的配置，而非代码或镜像里 |
| PID 1 | "主进程" | 容器中的第一个进程；它接收停止信号 |
| exec 形式（Exec form） | "JSON CMD" | `CMD ["prog", "arg"]`：直接运行程序，中间没有 shell |
| 宽限期（Grace period） | "关闭超时" | 平台在 `SIGTERM` 后、`SIGKILL` 前等待的时间 |
| 排空（Drain） | "优雅关闭" | 停止接收工作、完成当前工作，然后退出 |

## 延伸阅读（Further Reading）

- [Docker，Dockerfile 参考：CMD 与 exec 形式（CMD and the exec form）](https://docs.docker.com/reference/dockerfile/#cmd)
- [Docker，构建最佳实践（Build best practices）](https://docs.docker.com/build/building/best-practices/)
- [Kubernetes，Pod 终止（Pod termination）](https://kubernetes.io/docs/concepts/workloads/pods/pod-lifecycle/#pod-termination)
- [The Twelve-Factor App，配置（Config）](https://12factor.net/config)
- [hadolint，Dockerfile linter](https://github.com/hadolint/hadolint)
