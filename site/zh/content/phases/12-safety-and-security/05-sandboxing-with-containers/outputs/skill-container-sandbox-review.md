---
name: container-sandbox-review
description: >
  审查用于运行智能体代码的沙箱定义（docker run、docker-compose、Kubernetes pod spec、
  dev container），并提出加固的替代方案。标记移除隔离的标志和挂载，以及缺失的防护。
  当智能体执行代码、shell 命令或构建时，或当有人说"它跑在容器里，所以安全"时使用。
---

# 容器沙箱审查（Container sandbox review）

## 1. Critical（隔离已消失）：先修这个，其他都靠后
- privileged 模式 / `privileged: true`
- 挂载了 Docker 或 containerd socket
- host 网络、pid、ipc 或 uts 命名空间
- `cap_add` 了 ALL、SYS_ADMIN 或 SYS_PTRACE；seccomp 或 AppArmor 为 `unconfined`
- 挂载了主目录、`/`、`/etc`、`.ssh`、`.aws`、`.kube`
- env 或挂载文件中含 API key、token 或密码

## 2. High（主要防护缺失）
- 网络不是 `none`（也不是仅代理的网络）
- 根文件系统可写
- 以 root 运行
- 挂载了整个项目或当前目录，而非单一工作目录

## 3. Medium（加固）
- 能力没有降到无；缺少 `no-new-privileges`
- 没有内存、swap、CPU 或 pids 限制；没有 `--rm`

## 4. 边界（Boundary）
代码可信吗？对于模型写的代码，建议在容器之上再使用 gVisor、Kata 或 microVM / 托管沙箱。

## 5. 输出（Output）
一张发现表（严重性、发现、修复）、从一个策略生成的替代定义，以及一个要在其中运行的探测：网络连接、写入工作目录之外、uid、秘密环境变量。在宣布沙箱完成之前，先索要探测输出。
