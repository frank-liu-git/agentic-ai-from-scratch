# 使用容器进行沙箱隔离（Sandboxing with Containers）

> 只有当你拿走东西时，容器才算沙箱：网络、可写文件系统、root、能力（capabilities）、你的主目录、你的秘密。默认的 `docker run` 什么都没拿走。把策略写一次，从它生成命令，并对每一条不是来自该策略的命令做 lint 检查。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）；`--run` 可选 Docker
**Prerequisites:** 阶段 10 · 在沙箱中运行代码（Running code in a sandbox）；阶段 12 · 最小权限工具（Least-privilege tools）
**Time:** 约 55 分钟

## 学习目标（Learning Objectives）

- 解释容器默认隔离什么、不隔离什么，以及 gVisor、Kata 和 microVM 在哪里提供更强的边界。
- 从沙箱策略生成一条加固过的 `docker run` 命令：无网络、只读根、非 root 用户、无能力、资源限制、只挂载一个目录。
- 对任意 `docker run` 命令做 lint，找出那些移除隔离的标志（`--privileged`、Docker socket、主机命名空间、敏感挂载、env 中的秘密）。
- 探测一个运行中的沙箱，检查策略是否真的成立。

## 问题（The Problem）

阶段 10 用带超时、限制和环境变量白名单的子进程运行模型写的代码，并以一句诚实的警告结束：进程级的防护不是隔离。代码仍然以你的身份、在你的文件系统上、用你的网络运行。

于是你求助于容器。你从一篇博客里复制了第一条命令：

```bash
docker run -it --rm -v $(pwd):/work -w /work python:3.12 python agent_code.py
```

它在容器内以 root 运行。它能访问互联网和你的局域网。它把你的整个项目以读写方式挂载进来，包括 `.env` 和 `.git`。一个 `while True: os.fork()` 就能拖垮主机。它是容器，但不是沙箱。

而当智能体"需要 Docker"来构建镜像时，有人加上 `-v /var/run/docker.sock:/var/run/docker.sock`，于是代码就能启动一个特权容器并掌控主机。

## 概念（The Concept）

### 每个标志拿走了什么（What each flag takes away）

| 来自代码的威胁 | 标志 | 没有它的默认情况 |
|----------------------|------|--------------------|
| 外泄数据、下载载荷、扫描你的局域网 | `--network none` | 桥接网络，可访问互联网和局域网 |
| 修改镜像、为后续运行埋下文件 | `--read-only` + `--tmpfs /tmp` | 可写的根文件系统 |
| 以 root 运行、利用仅限 root 的内核路径 | `--user 65534:65534` | 容器内 uid 0 |
| 使用内核能力（raw socket、mount、ptrace） | `--cap-drop ALL` | 授予约 14 项能力 |
| 通过 setuid 二进制提权 | `--security-opt no-new-privileges` | 允许 |
| fork 炸弹、内存耗尽 | `--pids-limit`、`--memory`、`--memory-swap`、`--cpus` | 无限制 |
| 读取你的秘密 | 只挂载**一个**工作目录；不传秘密环境变量 | 你挂载的任何东西 |
| 留下东西 | `--rm` | 容器被保留 |

### 什么会彻底移除隔离（What removes isolation completely）

| 标志 | 为什么就完了 |
|------|--------------------|
| `--privileged` | 所有能力和所有设备。逃逸只需几条命令 |
| `-v /var/run/docker.sock:...` | 代码可以要求 Docker 守护进程（root）启动一个挂载了 `/` 的特权容器 |
| `--network host`、`--pid host` | 共享主机的网络（localhost 管理端口、元数据）或进程 |
| `--cap-add SYS_ADMIN`、`seccomp=unconfined` | 重新打开默认关闭的内核攻击面 |
| `-e OPENAI_API_KEY=...`、`-v ~/.aws:...` | 秘密和攻击者的代码同处一个盒子 |

### 容器共享内核（Containers share a kernel）

容器就是一个带命名空间和 cgroups 的进程。一个内核 bug 就是一次容器逃逸。对于不是你写的代码（也就是所有模型写的代码），要增加更强的边界：

| 边界 | 方式 | 代价 |
|----------|-----|------|
| 容器（runc） | 命名空间 + cgroups + seccomp | 共享主机内核 |
| gVisor（`--runtime runsc`） | 用户态内核拦截系统调用 | 某些系统调用变慢或不支持 |
| Kata Containers、Firecracker microVM | 每个沙箱拥有自己的小型 VM 和内核 | 约 100 ms 启动，更多内存 |
| 托管沙箱（E2B、Modal、Daytona、云代码解释器） | 为你运行 microVM 或 gVisor | 网络延迟，按秒计费 |

## 动手构建（Build It）

```bash
cd code
python3 main.py            # build + lint, no Docker needed
python3 main.py --run      # also run the probe inside a real container
```

### 第 1 步：策略，而不是命令（Step 1: a policy, not a command）

```python
@dataclass
class SandboxPolicy:
    image: str = "python:3.12-slim"
    workdir: str = "./workspace"            # the only host path the code sees
    network: str = "none"
    memory: str = "512m"
    pids: int = 128                         # stops fork bombs
    user: str = "65534:65534"               # nobody
    runtime: str = ""                       # "runsc" for gVisor
```

智能体会在很多地方构建沙箱命令。所有命令都应当从一个经过审查的策略生成。

### 第 2 步：策略转 argv（Step 2: policy to argv）

```python
argv = ["docker", "run", "--rm", "--init",
        "--network", p.network,
        "--read-only", "--tmpfs", f"/tmp:rw,noexec,nosuid,size={p.tmp_size}",
        "--user", p.user,
        "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges",
        "--memory", p.memory, "--memory-swap", p.memory,       # same value: no swap
        "--cpus", p.cpus, "--pids-limit", str(p.pids), ...]
```

用 argv 列表，绝不用 shell 字符串，这样模型选择的文件名就不会变成第二条命令。

### 第 3 步：lint 其他每一条命令（Step 3: lint every other command）

```python
if "--privileged" in a:
    out.append(("critical", "--privileged: all capabilities and devices; this is root on the host"))
for v in values("-v", "--volume", "--mount"):
    src = mount_src(v)
    if "docker.sock" in src:
        out.append(("critical", f"mounts the Docker socket ({src}): the code can start a privileged container"))
```

critical（严重）发现会移除隔离；high（高）发现意味着某项主要防护被关掉；medium（中）是加固项。

### 输出（Output）

```text
== copied from a blog: 0 critical, 4 high, 3 medium
   high     mounts the whole current directory ($(pwd)): .env, .git and keys go with it
   high     no --network: the default bridge can reach the internet and your LAN
   high     no --read-only: the code can modify the image filesystem
   high     no --user: runs as root inside the container
   medium   no --cap-drop ALL
   medium   no --security-opt no-new-privileges
   medium   no --memory / --pids-limit: one script can starve the host

== everything wrong: 5 critical, 2 high, 3 medium
   critical --privileged: all capabilities and devices; this is root on the host
   critical mounts the Docker socket (/var/run/docker.sock): the code can start a privileged container
   critical mounts a sensitive host path ($HOME/.aws)
   critical --network host: the container shares the host's network, including localhost services
   critical passes a secret into the sandbox (OPENAI_API_KEY)
   high     no --read-only: the code can modify the image filesystem
   high     no --user: runs as root inside the container
   medium   no --cap-drop ALL
   medium   no --security-opt no-new-privileges
   medium   no --memory / --pids-limit: one script can starve the host

== from SandboxPolicy: 0 critical, 0 high, 0 medium

== SandboxPolicy + gVisor: 0 critical, 0 high, 0 medium

the policy's command:
  docker run \
    --rm \
    --init \
    --network none \
    --read-only \
    --tmpfs /tmp:rw,noexec,nosuid,size=64m \
    --user 65534:65534 \
    --cap-drop ALL \
    --security-opt no-new-privileges \
    --memory 512m \
    --memory-swap 512m \
    --cpus 1 \
    --pids-limit 128 \
    --mount type=bind,src=$PWD/workspace,dst=/work \
    --workdir /work \
    --env PYTHONDONTWRITEBYTECODE=1 python:3.12-slim python agent_code.py
```

博客里的那条命令没有任何 critical 发现，这正是陷阱：它看起来足够安全，却把你的项目目录、互联网和 root 都交给了代码。

### 第 4 步：探测盒子（Step 4: probe the box）

`--run` 用一小段探测脚本启动策略对应的容器：它尝试建立网络连接、写入 `/etc`、写入 `/work`、打印自己的 uid，并列出看起来像秘密的环境变量。每行打印 `ALLOWED` 或 `blocked`。使用上述策略时，只有 `/work` 写入应当被允许，uid 应为 65534。输出不在这里展示，因为它取决于你的 Docker 安装；运行它并检查每一行。

lint 告诉你命令要求了什么。探测告诉你运行时实际给了你什么。Docker Desktop、rootless Docker、Podman 和 Kubernetes 的表现并不完全相同。

### 运行测试（Run the tests）

```bash
python3 -m unittest -v
```

## 实际应用（Use It）

| 工具 | 沙箱 |
|------|---------|
| Claude Code、OpenAI Codex CLI | 对 shell 命令使用 OS 级沙箱（macOS 上是 Seatbelt；Linux 上是 bubblewrap 或 Landlock），限制文件系统和网络 |
| OpenAI code interpreter、Anthropic code execution tool | 托管的隔离容器，无法访问你的机器 |
| E2B、Modal、Daytona | 托管 microVM 或 gVisor 沙箱，为智能体提供 SDK |
| Kubernetes | `securityContext`（`runAsNonRoot`、`readOnlyRootFilesystem`、`allowPrivilegeEscalation: false`、`capabilities.drop: [ALL]`）、NetworkPolicy，以及用于 gVisor 或 Kata 的 RuntimeClass |
| Dev container | 方便，但通常是为人类配置的：网络开启、主目录挂载。让智能体在其中运行前先 lint 它们 |

当代码需要网络（安装包）时，不要切换到桥接网络。把沙箱放在一个唯一出口是带白名单的出口代理（PyPI、你自己的registry）的网络上，并遵守第 3 课的规则。

## 交付（Ship It）

`outputs/skill-container-sandbox-review.md` 是一个技能，它对照上述标志表审查沙箱定义（`docker run`、compose 文件、Kubernetes pod spec 或 dev container），并提出由策略生成的加固替代方案。

## 练习（Exercises）

1. **简单。** 扩展 linter，让它标记 `--device` 和 `--userns host`。
2. **中等。** 编写 `compose_service(policy)`，把同样的策略输出为 docker-compose 服务，并通过转回标志来 lint 它。
3. **中等。** 添加一个 `egress_proxy` 选项：一个专用的 Docker 网络加上 `HTTP(S)_PROXY` 环境变量。有什么能阻止代码忽略代理变量，你又如何强制它？
4. **困难。** 用 `--run` 分别在 runc 和 gVisor（`runsc`）下运行探测。添加一行探测，列出 `/proc/self/status` 的能力，再添加一行测量 10,000 次小文件写入耗时。对比结果。

## 关键术语（Key Terms）

| 术语 | 人们常说 | 实际含义 |
|------|-----------------|------------------------|
| 容器（Container） | "轻量级 VM" | 一个带命名空间和 cgroups 的进程，共享主机内核 |
| 能力（Capability） | "root 权力" | 内核单独检查的约 40 份 root 特权中的一份 |
| seccomp | "系统调用过滤器" | 内核对进程可以发起哪些系统调用的过滤 |
| Docker socket | "docker.sock" | 一个 root 守护进程的 API；访问它就等于在主机上是 root |
| gVisor | "runsc" | 代替主机内核处理容器系统调用的用户态内核 |
| microVM | "Firecracker" | 启动快到可以按任务使用的最小 VM |

## 延伸阅读（Further Reading）

- [Docker：Docker Engine 安全（Docker Engine security）](https://docs.docker.com/engine/security/)
- [Docker：docker container run 参考（docker container run reference）](https://docs.docker.com/reference/cli/docker/container/run/)
- [OWASP：Docker 安全速查表（Docker Security Cheat Sheet）](https://cheatsheetseries.owasp.org/cheatsheets/Docker_Security_Cheat_Sheet.html)
- [gVisor 文档（gVisor documentation）](https://gvisor.dev/docs/)
- [Firecracker](https://firecracker-microvm.github.io/)
- [Kubernetes：Pod 安全标准（Pod Security Standards）](https://kubernetes.io/docs/concepts/security/pod-security-standards/)
