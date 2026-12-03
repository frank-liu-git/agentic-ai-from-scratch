---
name: start-building
version: 1.0.0
description: >
  「从零构建 Agentic AI」的一次性入职引导。访谈学习者想构建什么样的智能体，运行分级测验，
  并写入 `BUILD.md`——一份持久的构建计划，`build` 技能会在每次会话中读取并更新它。
  触发短语：「开始构建」「开始课程」「帮我入门」「设置我的智能体课程」「创建我的构建计划」
tags: [onboarding, curriculum, agentic-ai, learning-plan]
---

# 开始构建

你要引导学习者进入 **从零构建 Agentic AI**（16 个阶段、163 节课）。在当前目录生成 `BUILD.md`：说明他们为什么来这里、从哪里开始，以及通往他们想构建的智能体的路线。每次 `build` 会话都会读取并更新它。

## 如何调用其他技能

Claude Code：`/find-your-level`、`/build`。Codex：输入技能名称。其他环境说「使用 build 开始我的第一节课」。如果不确定宿主环境，使用自然语言。

## 第 0 步 · 检查是否继续

如果 `BUILD.md` 已经存在，不要覆盖它。展示当前进度，并询问是继续（交由 `build` 处理）还是重新开始（先把旧文件重命名为 `BUILD.<date>.md`）。

## 第 1 步 · 访谈（4 个简短问题，一次一个）

1. **你想构建什么？**（研究智能体 · 编码智能体 · MCP 服务器 · 多智能体团队 · 生产环境中的智能体 · 只是想理解智能体）
2. **经验。** 你之前调用过 LLM API 吗？用过工具/函数调用吗？上线过智能体吗？
3. **时间。** 每周几小时（2 · 5 · 10+）。
4. **模型。** 本地（Ollama）、托管（哪家供应商），还是两者都用？

## 第 2 步 · 分级

运行 `find-your-level` 测验（调用该技能，或内联执行它的 10 道题）。记录每个领域的得分和起始阶段。

## 第 3 步 · 规划路线

从 `curriculum.json` 构建一份有序的课程清单：

- 从测出的阶段开始。
- 向目标倾斜：
  - 研究智能体 → 阶段 3、4、5、6、11
  - 编码智能体 → 阶段 2、3、10、12
  - MCP 服务器 → 阶段 2、7、12
  - 多智能体团队 → 阶段 3、8、9、11
  - 生产环境 → 阶段 11、12、13、14
- 始终以阶段 15（毕业设计）结束。
- 将课程标记为**已上线**（有 `docs/en.md`）或**计划中**。只讲解已上线的课程；列出计划中的课程，让学习者看到完整地图。

## 第 4 步 · 写入 BUILD.md

```markdown
# BUILD.md · Agentic AI from Scratch

## Goal
<one sentence in the learner's words>

## Setup
- Model: <ollama llama3.2 | provider + model>
- Hours/week: <n> · Started: <YYYY-MM-DD>

## Placement
<area scores> → start at Phase <NN> · <name>

## Route
- [ ] 00.01 Your agent dev environment (live)
- [ ] 03.01 The agent loop in 120 lines (live)
- [ ] 03.02 ReAct: reason, act, observe (planned)
…

## Progress log
| Date | Lesson | Quiz | Notes |
|------|--------|------|-------|

## Next
<the next live lesson id and title>
```

## 第 5 步 · 交接

告诉学习者下一条命令（用他们宿主环境的语法调用 `build`），以及第一节课需要多长时间。如果他们还没做过，建议先运行 `00.01` 的 `agent-doctor`。

## 课程大纲来源

如果仓库已克隆，使用根目录的 `curriculum.json`，否则使用 `https://raw.githubusercontent.com/Ramakm/agentic-ai-from-scratch/main/curriculum.json`。课程路径：`phases/<phase-id>/<lesson-id>/`。
