---
name: claude-agent-sdk-permissions
description: >
  为 Claude Agent SDK 应用编写和测试权限策略：哪些工具自由运行、哪些询问人工、哪些绝不允许，
  加上危险模式的钩子和审计日志。当有人在 Claude Agent SDK 上构建智能体，或者问如何让 Claude Code
  自动化变得安全时使用。
---

# Claude Agent SDK 应用的权限策略

## 1. 分类每个工具

| 工具 | 自由 | 询问 | 永不 | 原因 |
|------|------|-----|-------|-----|
| Read、Glob、Grep | ✓ | | | 只读 |
| Edit、Write | | ✓ | | 修改文件 |
| Bash | | ✓ | | 任意命令；在下面加钩子 |
| WebFetch | | | ? | 不可信内容可能携带提示注入 |
| mcp__<server>__<tool> | | | | 逐个工具决定 |

- 自由 -> `allowed_tools`
- 永不 -> `disallowed_tools`
- 询问 -> 两者都不放，实现 `can_use_tool`

## 2. 选择权限模式

- 交互应用且人工在 `can_use_tool` 后面时用 `default`。
- 只读探索和规划用 `plan`。
- 预期会修改文件的可信自动化用 `acceptEdits`。
- `bypassPermissions` 只在一次性容器或 VM 中使用。

## 3. 钩子

- `PreToolUse` 配 `matcher="Bash"`：拒绝破坏性模式（`rm -r`、`git push --force`、`curl … | sh`、仓库外写入）。返回 `{"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": "..."}}`。
- `PostToolUse` 不设 matcher：把工具名、输入、结果和时间追加到审计日志。

## 4. 预算

设置 `max_turns` 和 `max_budget_usd`。把 `cwd` 设为任务所需的最窄目录。

## 5. 无模型测试策略

直接用样例输入调用每个钩子和 `can_use_tool`，并断言：
- 破坏性命令被带原因地拒绝，
- 安全命令得到 `{}`（没有意见），
- 「永不」列中的每个工具都在 `disallowed_tools` 中。

把策略报告为上面的表格加上钩子规则，然后是代码。
