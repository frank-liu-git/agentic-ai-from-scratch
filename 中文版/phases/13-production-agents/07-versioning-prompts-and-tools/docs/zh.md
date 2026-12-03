# 提示词与工具的版本管理（Versioning Prompts and Tools）

> 提示词是没有编译器就能发布的代码。给它一个版本，在发布中固定它，并且在昨天的真实流量和你的评估套件都说它仍然可用之前，不要提升它。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 2 · 从第一性原理设计工具 schema（Tool schemas from first principles）；阶段 11 · 重放与回归（Replay and regression）
**Time:** 约 40 分钟

## 学习目标（Learning Objectives）

- 按内容哈希存储提示词和工具 schema，并根据 schema 的 diff 计算工具的版本（major、minor、patch）。
- 定义一次智能体**发布（release）**：一个固定模型、提示词和工具版本清单，并记录在每次运行上。
- 用两道检查把守提升：记录的生产工具调用必须仍能通过验证，且评估套件不得退化。
- 通过移动一个指针来回滚。

## 问题（The Problem）

周二有人整理退款提示词：把"Always cite the policy clause you rely on"（始终引用你所依据的策略条款）换成了"Be concise"（简洁一点）。周三有人把 `refund` 工具改成接受整数分而不是欧元。周四客服问为什么退款不再引用策略，以及为什么一些在飞运行以"missing argument"（缺少参数）崩溃。没人能说出某个特定运行用的是哪个提示词和哪个工具 schema，因为两者都没有版本。提示词存在于一个 Python 字符串里，schema 存在于一个装饰器中。

智能体比普通服务有更多活动部件（模型、提示词、每个工具 schema、采样设置），其中任何一个都能改变行为。你需要知道，对每一次运行，究竟是哪一种组合产生了它。

## 概念（The Concept）

### 什么要版本化（What's versioned）

| 制品 | 身份 | 版本 |
|----------|----------|---------|
| 提示词 | 内容哈希 `p-714f6d4137` | 哈希本身；任何编辑都是新提示词 |
| 工具 schema | 名称 | 从与上一版本的 diff 计算出的语义版本 |
| 模型 | 提供方带日期的 model id | 固定；生产中绝不用 "latest" |
| 发布（Release） | 模型 + 提示词 + 工具版本的哈希 | `rel-e9c7c8552b`；每次运行都记录它 |

### Schema diff → 语义版本（Schema diffs → semver）

| 变更 | 升级 | 原因 |
|--------|------|-----|
| 参数删除或重命名、类型改变、变为必填、枚举收窄、新增必填参数、工具重命名 | **major** | 以前能用的调用现在失败 |
| 新增可选参数、枚举放宽、参数变为可选 | minor | 旧调用仍可用；新调用能做更多 |
| 描述改变 | patch | 调用仍通过验证，但模型可能表现不同：仍要跑评估 |

描述变更对 *schema* 来说只是 "patch"。对*模型*来说，描述是提示词的一部分，能改变它选择哪个工具。

### 提升前的两道关卡（Two gates before promotion）

| 关卡 | 捕捉 |
|------|---------|
| **重放（Replay）**：用新 schema 验证记录的生产工具调用 | 破坏性的 schema 变更，包括评估套件未覆盖的那些 |
| **评估（Evals）**：得分至少与线上版本相当 | 行为变化：一次删掉某条规则的提示词编辑 |

## 动手构建（Build It）

```bash
cd code
python3 main.py
```

### 第 1 步：diff 一个 schema（Step 1: diff a schema）

```python
for name in op.keys() - np_.keys():
    reasons.append(("major", f"removed parameter `{name}`"))
for name in np_.keys() - op.keys():
    reasons.append(("major" if name in nreq else "minor", f"added ... parameter `{name}`"))
...
bump = max(levels, key={"none": 0, "patch": 1, "minor": 2, "major": 3}.get)
```

### 第 2 步：发布就是清单（Step 2: releases are manifests）

```python
manifest = {"model": "model-x-2026-06", "prompt": "p-714f6d4137", "tools": {"refund": "1.1.0"}}
rid = "rel-" + digest(manifest)          # same contents, same id; notes don't count
```

### 第 3 步：把守、提升、回滚（Step 3: gate, promote, roll back）

演示的评估套件使用一个照字面遵循提示词的替身模型：只有被要求时才引用条款，除非被禁止否则承诺交付日期。这让演示中的提示词编辑保持确定性。你真实的关卡应对真实模型运行真实的评估套件（阶段 11、阶段 15）。

### 输出（Output）

```text
live: rel-228266b7f9  refund 1.0.0  prompt p-714f6d4137  eval 100%

tool changes, versioned by diff:
  reword the description                             -> 1.0.1 (patch)
      patch: tool description changed
  add optional `notify`, accept reason=wrong_item    -> 1.1.0 (minor)
      minor: added optional parameter `notify`
      minor: `reason` now also accepts ['wrong_item']
  switch to integer cents, make `reason` required    -> 2.0.0 (major)
      major: removed parameter `amount`
      major: added required parameter `amount_cents`
      major: `reason` became required

candidate releases:
  rel-e9c7c8552b refund 1.1.0, same prompt            replay: 3/3 calls valid  eval 100%  -> PROMOTE
  rel-ce4cf34d6f refund 2.0.0, same prompt            replay: 0/3 calls valid  eval 100%  -> BLOCK
      breaks: refund({"order_id": "991", "amount": 40.0, "reason": "damaged"}): missing `amount_cents`
      ...
  rel-5d72cbae83 refund 1.1.0, 'be concise' prompt    replay: 3/3 calls valid  eval 33%  -> BLOCK

live now: rel-e9c7c8552b  manifest: {"model": "model-x-2026-06", "prompt": "p-714f6d4137", "tools": {"refund": "1.1.0"}, "notes": ""}
rollback -> live: rel-228266b7f9
```

每一道关卡都抓到了另一道看不到的问题：

- **2.0.0 工具通过了所有评估，** 因为评估任务从未用旧参数调用 `refund`。重放抓住了它：昨天三次真实调用没有一次能通过验证。
- **"be concise" 提示词通过了重放，** 因为 schema 没变。评估抓住了它：不再引用条款，还承诺了交付日期。

这个演示第一次运行时给*原始*提示词打了 67%。替身模型区分大小写地检查 "never promise"，而提示词写的是 "Never promise"。这提醒我们，在把评估当作关卡信任之前，要先用已知良好的基线检查它们。

### 运行测试（Run the tests）

```bash
python3 -m unittest -v
```

## 实际应用（Use It）

| 关注点 | 这里 | 生产环境 |
|---------|------|------------|
| 提示词存储 | 哈希 → 文本 | 提示词放在仓库中，像代码一样审查；或带版本和标签的提示词注册表（Langfuse、LangSmith、PromptLayer） |
| Schema 兼容性 | `diff_tool` | 与 API 版本管理相同的规则；OpenAPI 用 `oasdiff`；schema 注册表 |
| 发布清单 | Dict + 哈希 | 与服务一起部署的配置文件；选择发布版本的特性开关 |
| 重放 | 记录的调用 | 采样的生产追踪（阶段 11 · 重放与回归） |
| 回滚 | 指针 | 翻转开关或重新部署旧清单；在飞运行保留它们固定的发布版本 |

**在飞运行保留它们的发布版本。** 一个在 `rel-228266b7f9` 上开始的持久化运行（第 2 课）必须在该版本上完成，或被有意迁移。否则重放在中途遇到了不同的 schema。

## 交付（Ship It）

`outputs/skill-agent-release-gate.md` 是一个技能，用于在发布前审查智能体改动：什么被版本化了、每个 schema 变更的语义版本、针对记录调用的重放、评估对比，以及回滚计划。

## 练习（Exercises）

1. **简单。** 扩展 `validate_call`，报告每次调用的*所有*错误，而不只是第一个。订单 17 在 2.0.0 下会以两种方式失败。
2. **中等。** 为一次 major 变更支持弃用期：新运行使用 2.0.0，通过把 `amount` 转换为 `amount_cents`，在两周内继续接受 1.x 参数，并记录每次转换。
3. **中等。** 为提示词添加一个不只是哈希的 diff：显示改变的句子，并把包含 "always"、"never" 或 "must" 的被删除行标记出来以供额外审查。
4. **困难。** 让评估关卡具有统计性：对线上版本和候选版本，用真实模型把每个评估任务运行 10 次，只有当候选版本在 95% 置信度下更差时才阻止。

## 关键术语（Key Terms）

| 术语 | 人们常说 | 实际含义 |
|------|-----------------|------------------------|
| 内容哈希（Content hash） | "提示词 id" | 从文本计算出的标识符，因此相同文本总有相同 id |
| 语义版本（Semantic versioning） | "Semver" | major.minor.patch，其中 major 表示现有调用者可能失败 |
| 发布清单（Release manifest） | "智能体版本" | 定义一个可部署智能体的固定模型、提示词和工具版本 |
| 重放检查（Replay check） | "向后兼容性测试" | 用新的 schema 验证记录的真实调用 |
| 评估关卡（Eval gate） | "回归测试" | 拒绝得分低于线上版本的发布 |

## 延伸阅读（Further Reading）

- [语义版本 2.0.0（Semantic Versioning 2.0.0）](https://semver.org/)
- [Google AIP-180，向后兼容性（Backwards compatibility）](https://google.aip.dev/180)
- [Langfuse，提示词管理（Prompt management）](https://langfuse.com/docs/prompts/get-started)
- [Anthropic，模型概览（固定的模型版本和别名）（Models overview (pinned model versions and aliases)）](https://docs.anthropic.com/en/docs/about-claude/models/overview)
