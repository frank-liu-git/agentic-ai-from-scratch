---
name: least-privilege-tools
description: >
  审查并重写智能体的工具以实现最小权限。标记出那些让模型选择身份、租户、资源、目标或
  无上限金额的参数，并把宽泛工具（run_sql、http_get、read_file、send_email、run_shell）
  重写为会话绑定的窄工具。设计工具时、上线前审查智能体时，或发生事故后使用。
---

# 最小权限工具审查（Least-privilege tool review）

## 1. 对每个工具的每个参数问：

| 问题 | 如果回答"是" |
|----------|--------|
| 它是否选择数据属于谁（用户、租户、账户）？ | 移除它。从会话绑定。 |
| 它是否用自由文本选择资源（SQL、URL、路径、命令）？ | 替换为对照固定集合校验的 id 或 slug |
| 它是否选择目标（邮件、频道、webhook、仓库）？ | 固定它，或按会话设白名单 |
| 它是金额、数量或大小吗？ | 在工具中根据数据和策略设定上限 |
| 它是最终出现在公开场所的自由文本吗？ | 当作外泄通道处理（第 3 课） |

## 2. 重写为工厂
```python
def tools_for(session) -> dict[str, Callable]:
    # session.user, session.tenant, session.limits come from auth, not the model
    def get_order(order_id: str): ...   # WHERE id = ? AND user = ?
    return {...}
```
把每一条查询都参数化。返回的错误信息要说明有效范围。

## 3. 检查下层
- 每个工具使用的凭据：它能不能做比工具所暴露的更多的事？收窄它。
- 运行时：进程能否访问元数据端点、内部主机、文件系统？

## 4. 证明它
为每一项被移除的能力（其他租户、改写、破坏、秘密、外泄、SSRF）写一条攻击，并针对新旧工具集运行。同时运行合法任务。两者都要报告。
