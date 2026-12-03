---
name: agent-container-review
description: >
  审查智能体服务的容器和部署设置：基础镜像固定、非 root 用户、秘密处理、环境配置校验、
  exec 形式的 CMD 与 SIGTERM 排空、探针、宽限期与排空时间的对比，以及运行时加固。
  首次部署前，或运行曾在部署中被杀、镜像中发现秘密后使用。
---

# 智能体容器审查（Agent container review）

## 检查清单（Checklist）

**镜像（Image）**
- [ ] 基础镜像按版本固定（最好按 digest）。没有 `latest`。
- [ ] 非 root 的 `USER`，带固定 uid。
- [ ] `ENV`、`ARG`、复制的文件或层中没有秘密。`.dockerignore` 排除 `.env*`、`.git`、密钥和数据。
- [ ] exec 形式的 `CMD`/`ENTRYPOINT`，使应用成为 PID 1（或使用一个转发信号的小型 init）。
- [ ] 安装依赖时不留缓存；如果有构建步骤则用多阶段。

**配置（Config）**
- [ ] 每项设置都来自环境，启动时校验，且所有问题一次报告。
- [ ] 秘密在运行时注入，日志中脱敏。

**生命周期（Lifecycle）**
- [ ] `SIGTERM` 处理器停止接收工作、把就绪翻转为 false、排空在飞运行，并以 0 退出。
- [ ] 排空时间短于平台的宽限期，且有余量。
- [ ] 长于宽限期的运行进入带持久化执行的队列，而不是请求路径。
- [ ] 存活探针和就绪探针分开。

**运行时（Runtime）**
- [ ] 只读根文件系统，用 tmpfs 作暂存，丢弃能力，no-new-privileges，以及 CPU 和内存限制。

## 流程（Procedure）

阅读 Dockerfile、ignore 文件、compose 或 Kubernetes 清单，以及应用的启动和关闭代码。用证据填写检查清单。如果可以，做一次演练：发送一个长请求、停止容器、阅读日志。
