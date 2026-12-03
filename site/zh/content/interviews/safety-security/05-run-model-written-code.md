# 安全地运行模型写的代码

> 你的数据 agent 会写 Python 来分析上传的 CSV 并运行它。现在它在 API 服务器上用 `subprocess.run` 运行。请设计执行环境。

**Level:** 3
**Type:** Design
**Time:** ~12 minutes
**Taught in:** 10-coding-and-computer-use/03-running-code-in-a-sandbox, 12-safety-and-security/05-sandboxing-with-containers, 12-safety-and-security/08-secrets-and-credentials

## 简答

把代码当作敌意的：它是模型写的任何东西，也是 CSV 里的注入说服它写的任何东西。在 API 服务器之外的一次性沙箱里运行它：每个任务一个容器或 microVM，无网络，只读根文件系统加一个临时目录，非 root 用户，丢弃所有 capabilities，禁止提权，限制 CPU、内存、进程和时间，并且只挂载该任务的输入文件。环境里没有机密。返回有上限的输出。对不可信代码，加一层比共享内核更强的边界（gVisor、Kata、Firecracker 或托管沙箱）。

## 详答

### 今天在 API 服务器上可能出的错

读取环境变量（API key）、读取其他用户的文件、调用内部服务、云元数据端点、fork 炸弹、填满磁盘、留下持久后门。

### 沙箱策略

| 控制 | 设置 |
|---------|---------|
| 隔离 | 每任务一个容器；不可信代码用 gVisor 或 microVM |
| 网络 | 无；如果需要包，用一个只允许你包镜像的代理 |
| 文件系统 | 只读根；tmpfs 临时盘；输入只读挂载；输出拷出 |
| 身份 | 非 root uid；`cap-drop ALL`；`no-new-privileges` |
| 资源 | 内存（无 swap）、CPU、pids 限制、墙钟超时、输出大小上限 |
| 机密 | 无；只允许白名单里的环境变量 |
| 生命周期 | 任务结束后销毁 |

### 会破坏这些的 flag

`--privileged`、挂载 Docker socket、host 网络或 pid namespace、挂载家目录或凭证。对每一个沙箱定义都要针对这些做 lint。

### 验证

在 CI 里于沙箱内跑一个探针：尝试网络连接、往临时目录外写、读环境变量找秘密、检查 uid。每一行都应显示被阻止。

## 追问

- **L3.** 代码需要 `pandas`。网络关着。怎么办？*参考：* 预构建带常用包的镜像；或者一个只能访问你审查过的镜像的代理。不要打开通用网络访问。
- **L3.** 如何安全返回结果？*参考：* 拷出指定的输出文件、限制大小，并且在输出回到模型上下文时把输出当作不可信文本。
- **L4.** 自建还是采购？*参考：* 托管沙箱减少运维负担并提供 microVM 隔离；自建则带来控制和数据本地性。根据数据驻留、每秒成本和启动延迟来决定。

## 错误答案

- "用 Python 的受限 exec 或 AST 过滤器。" 语言级沙箱有漫长的逃逸历史。
- "Docker 容器就是沙箱。" 默认容器有网络、内部 root 和共享内核。
- "我们在运行前审查代码。" 模型写代码比人审查快，而且注入可以很隐蔽。
