# 在框架之间移植（Porting Between Frameworks）

> 移植不是在新代码能跑时就完成了。只有当新代码在相同输入上用相同参数发起相同工具调用时才算完成。先用框架中立的规格描述智能体，从中生成各框架的代码，然后把录制的模型回复在旧和新运行时中重放，对比轨迹。只检查最终答案会让一个严重损坏的移植通过。

**Type:** 构建（Build）
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 9 · 第 2、3、8 和 9 课；阶段 3 · 120 行实现智能体循环
**Time:** 约 45 分钟

## 学习目标

- 写一份框架中立的智能体规格：指令、工具、审批、输出字段和预算。
- 从规格生成 Pydantic AI、OpenAI Agents SDK 和 LangGraph 代码，并携带审批和预算。
- 在两个运行时中重放录制的模型回复，找出轨迹中第一处分歧。
- 解释为什么最终答案比较会漏掉移植缺陷，以及为什么框架增加的提示文本需要行为检查。

## 问题

你要把一个智能体从手写循环迁移到框架，或从一个框架迁移到另一个。移植能编译，演示问题给出正确答案，你就发布了。一周后财务发现退款停了。新工具 schema 用的是 `orderId`，而函数仍然接受 `order_id`，每一次退款调用都失败，而模型礼貌地告诉客户他们的退款已处理。

移植缺陷藏在模型与你的函数之间的空间里：参数名、默认值、审批标志、轮次预算、框架加到提示中的额外指令。你需要一种检查智能体*做了什么*的方式，而不只是它*说了什么*。

## 概念

**安全移植的三步：**

| 步骤 | 产物 | 能抓住 |
|------|----------|---------|
| 1. 规格 | `AgentSpec`：指令、带参数和审批标志的工具、输出字段、`max_turns` | 遗漏的审批和预算 |
| 2. 生成 | 从规格生成框架代码，并检查能解析 | 手抄错误、不一致的 schema |
| 3. 一致性 | 在旧和中重放录制运行；对比轨迹 | 改名的参数、改变的工具行为、提前停止 |

**轨迹包含什么：** 每一次工具调用及其参数（键排序）、每一个工具结果，以及最终答案。两次运行每一行都匹配才算匹配。

**移植时需要的概念映射：**

| 概念 | 手写 | Pydantic AI | OpenAI Agents SDK | LangGraph |
|---------|--------------|-------------|-------------------|-----------|
| 指令 | 系统消息 | `instructions=` | `instructions=` | `prompt=` |
| 工具 | 函数 + schema | `@agent.tool_plain` | `@function_tool` | `@tool` |
| 审批 | 你自己的门 | 延迟工具 | `needs_approval=True` | 工具前中断 |
| 类型化输出 | 你的校验器 | `output_type=` | `output_type=` | 结构化响应／你的节点 |
| 预算 | `max_turns` | `UsageLimits(request_limit=)` | `max_turns=` | `recursion_limit`（≈ 2 × 轮次 + 1） |

## 动手构建

```bash
cd code
python3 main.py
python3 main.py --emit pydantic_ai     # print the generated code for one framework
```

### 第 1 步：一份规格

```python
SPEC = AgentSpec(
    name="refund_agent",
    instructions="Decide refunds. Look the order up first. Never refund more than was paid.",
    tools=[ToolSpec("lookup_order", "Look up an order by id.", {"order_id": "string"}, lookup_order),
           ToolSpec("issue_refund", "Refund an order.", {"order_id": "string", "amount": "number"}, issue_refund,
                    needs_approval=True)],
    output_fields={"order_id": "string", "refunded": "boolean", "amount": "number"},
)
```

业务函数（`lookup_order`、`issue_refund`）保持为普通 Python，因此生成的代码从 `impl` 导入它们，而不是复制它们。

### 第 2 步：生成并检查

```text
1. generate code from one spec
  pydantic_ai     30 lines, parses OK, functions: lookup_order, issue_refund, run
  openai_agents   29 lines, parses OK, functions: lookup_order, issue_refund, run
  langgraph       28 lines, parses OK, functions: lookup_order, issue_refund, build, run
```

测试还检查审批和预算是否保留下来：`issue_refund` 上的 `@function_tool(needs_approval=True)`、`request_limit=8`、`max_turns=8`、`recursion_limit` 17。

我们更进一步，把三个生成的文件对真实库（`pydantic-ai-slim` 2.71.0、`openai-agents` 0.25.0、`langgraph` 1.2.24）都做了导入。结果暴露了两件事：

1. 第一版 LangGraph 生成器引用了一个未定义的全局 `model`。`ast.parse` 抓不到这个；只有导入并运行才能。生成器现在发出 `build(model)`。
2. LangGraph 1.x 警告：`create_react_agent has been moved to langchain.agents. Please update your import to from langchain.agents import create_agent.` API 在版本之间会移动。锁定版本，并在每次升级后重跑一致性检查。

### 第 3 步：重放与对比

```python
def parity(spec, task, cassette, buggy_port=False):
    src = run_source(spec, task, replaying(cassette))
    tgt = run_target(spec, task, replaying(cassette, follow_schema), buggy_port)
    a, b = trajectory(src), trajectory(tgt)
    first = next((i for i, (x, y) in enumerate(zip(a, b)) if x != y), ...)
```

录制盒（cassette）保存从源智能体录制的模型回复。`follow_schema` 让重放表现得像一个真实模型在读取*新* schema：如果 schema 说 `orderId`，模型就发送 `orderId`。

### 第 4 步：忠实的移植

```text
  faithful port: PARITY OK
     call lookup_order {"order_id": "A-1001"}                         |  call lookup_order {"order_id": "A-1001"}
     result {"item": "headphones", "total": 79.0}                     |  result {"item": "headphones", "total": 79.0}
     call issue_refund {"amount": 79.0, "order_id": "A-1001"}         |  call issue_refund {"amount": 79.0, "order_id": "A-1001"}
     result refunded $79.00 on A-1001                                 |  result refunded $79.00 on A-1001
     answer {"order_id": "A-1001", "refunded": true, "amount": 79.0}  |  answer {"order_id": "A-1001", "refunded": true, "amount": 79.0}
  system prompt diff (frameworks add their own instructions; re-check behaviour, not just code):
    @@ -1,0 +2 @@
    +When you have the final answer, reply with JSON only.
```

一致性成立，但提示 diff 是一个警告。目标运行时加了一条指令，大多数框架都会这么做（第 5 和 7 课展示了真实例子）。重放无法告诉你真实模型在多了这些文本时行为是否会不同。在重放通过后跑一次小型真实评测（阶段 11）。

### 第 5 步：故事里的那个缺陷

```text
  port with camelCase tool params: DIVERGED at step 0
  !! call lookup_order {"order_id": "A-1001"}                         |  call lookup_order {"orderId": "A-1001"}
  !! result {"item": "headphones", "total": 79.0}                     |  result error: TypeError: lookup_order() got an unexpected keyword argument 'orderId'. Did you mean 'order_id'?
  !! call issue_refund {"amount": 79.0, "order_id": "A-1001"}         |  call issue_refund {"amount": 79.0, "orderId": "A-1001"}
  !! result refunded $79.00 on A-1001                                 |  result error: TypeError: issue_refund() got an unexpected keyword argument 'orderId'. Did you mean 'order_id'?
     answer {"order_id": "A-1001", "refunded": true, "amount": 79.0}  |  answer {"order_id": "A-1001", "refunded": true, "amount": 79.0}
```

看最后一行：**最终答案匹配。** 一个只比较答案的检查会让这个移植通过，尽管每一次工具调用都失败了、没有发放任何退款。这里的答案是重放出来的，但真实模型也经常做同样的事：它报告自己并未达成的成功。要对比轨迹。

### 运行测试

```bash
python3 -m unittest -v
```

## 使用它

| 移植步骤 | 实用建议 |
|--------------|------------------|
| 录制 | 记录真实运行的模型回复和工具调用（阶段 11 · 重放与回归）；20—50 条覆盖大多数路径 |
| 规格 | 即使在移植后也把规格留在仓库里；它记录了智能体 |
| 生成 | 生成一次，然后手工编辑；一致性套件保护这些编辑 |
| 一致性 | 在每次改动和每次框架升级时在 CI 中运行重放一致性检查 |
| 真实检查 | 一致性通过后运行一次小型真实评测，因为框架的提示文本会改变行为 |
| 切换 | 影子流量：两者都运行，对比轨迹，一致时再切换 |

## 交付它

`outputs/skill-framework-port.md` 是一项规划和验证移植的技能：从现有智能体提取规格、把每个概念映射到目标框架、生成代码、录制录制盒、运行轨迹一致性检查、审查框架增加的提示文本，并在切换前运行真实评测。

## 练习

1. **简单。** 给规格增加第三个工具 `get_customer(email)`。检查三个生成器都识别了它。
2. **中等。** 引入一个不同的移植缺陷：目标的 `issue_refund` 在缺少 `amount` 时默认为订单总额。写一个能抓住它的录制盒。
3. **中等。** 写 `extract_spec()`，读取阶段 3 的 `ToolRegistry` 并从中构建 `AgentSpec`。
4. **困难。** 把 `run_target` 换成第 8 课真正的 `with_pydantic_ai.py`，用 `FunctionModel` 重放录制盒，并在手写循环与真实 Pydantic AI 之间运行一致性检查。

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 智能体规格 | 「配置（config）」 | 一份框架中立的描述：指令、工具、审批、输出和预算 |
| 录制盒 | 「录制的运行（recorded run）」 | 从真实运行保存的模型回复，按顺序重放 |
| 轨迹 | 「智能体做了什么（what the agent did）」 | 有序的工具调用、参数、结果和最终答案 |
| 一致性 | 「相同行为（same behaviour）」 | 在相同重放输入上轨迹完全相同 |
| 第一处分歧 | 「哪里坏了（where it broke）」 | 两条轨迹首次不同的那一步 |
| 影子流量 | 「两者都运行（run both）」 | 在切换前把真实请求同时发给旧版和新版并对比 |

## 延伸阅读

- [Martin Fowler，绞杀榕应用（Strangler Fig Application）](https://martinfowler.com/bliki/StranglerFigApplication.html)
- [LangGraph 发布（变更日志和弃用）](https://github.com/langchain-ai/langgraph/releases)
- [OpenAI Agents SDK：工具](https://openai.github.io/openai-agents-python/tools/)
- [Pydantic AI：测试](https://ai.pydantic.dev/testing/)
- [VCR.py：录制和重放 HTTP 交互](https://vcrpy.readthedocs.io/)
