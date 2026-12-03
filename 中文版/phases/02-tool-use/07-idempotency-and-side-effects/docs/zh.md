# 幂等性与副作用

> 智能体会重复调用：重试、恢复的运行、调用两次的模型。把写入工具设计成第二次调用无害，并让危险的工具在行动前先询问。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 2 · 课程 3 和 6；阶段 3 · 课程 6 和 8
**Time:** 约 40 分钟

## 学习目标

- 按效果对工具分类：读取、幂等写入、非幂等写入、不可逆。
- 实现四种让重复无害的工具设计：设置而非增加、请求 id、比较并交换（compare-and-set）、先预览后提交。
- 模拟至少一次（at-least-once）投递，并衡量每种设计产生的错误结果。
- 重放一个真实模型的调用，看看哪种工具设计能扛得住。

## 问题所在

一次工具调用可能在没人做错任何事的情况下被投递多次：

- 网络丢失了*响应*；运行器重试（阶段 3 · 课程 6）。第一次调用已经执行过了。
- 一次运行在工具执行之后、结果保存之前崩溃；它恢复并再次运行工具（阶段 3 · 课程 8）。
- 模型自己把同一个工具调用了两次。
- 一次评测把同一个任务运行了两次。阶段 2 · 课程 1 就这样创建了两张支持工单。

阶段 3 在*运行器*里用幂等键处理了这件事。本课在*工具*里处理它，这是代价最小的地方：把一个工具设计成做两次和做一次一样。

## 概念

### 效果

| 种类 | 示例 | 重复安全吗？ |
|------|---------|-----------------|
| 读取 | `get_order` | 安全 |
| 幂等写入 | `set_quantity("mug", 2)` | 安全：最终状态相同 |
| 非幂等写入 | `add_item("mug", 2)`、`send_email` | 不安全：每次调用都会增加 |
| 不可逆 | `charge_card`、`delete_account` | 不安全，且无法撤销 |

### 四种设计

| 设计 | 做法 | 用于 |
|--------|-----|---------|
| 设置，而非增加 | 接受目标状态（`qty=2`），而不是变化量（`+1`） | 数量、标志、字段 |
| 请求 id | 调用方发送一个 id；工具保存 id → 结果并在重复时重放它 | 追加、发送、支付 |
| 比较并交换 | 调用方发送它读到的版本；如果变了工具就拒绝 | 并发编辑 |
| 先预览，后提交 | 一次试运行返回*将会*发生什么，以及一个一次性令牌 | 破坏性或不可逆的行动 |

## 动手构建

```bash
cd code
python3 main.py
```

```text
100 carts, each call delivered twice 30% of the time:
  add_item       wrong carts  27/100   extra side effects 27
  set_quantity   wrong carts   0/100   extra side effects 0
  add_item_once  wrong carts   0/100   extra side effects 0

compare-and-set: {"error": "conflict", "message": "cart changed (version 5, you read 4); read it again", "retryable": true}
                 cart now has 2 mug

preview: {'would_remove': {'mug': 2, 'pan': 1}, 'confirm_token': '765dfb80', 'note': 'nothing changed yet; call commit(confirm_token) to apply'}
commit: cart cleared | again: {"error": "invalid_token", "message": "unknown or already used token"}
```

### 第 1 步：`Cart`

一个包含全部四种设计的小服务。`log` 记录每一个真正发生的效果，模拟正是靠它统计额外的副作用。

### 第 2 步：至少一次投递

`deliver` 把每次调用运行一次，并以 0.3 的概率（重复率）再运行第二次。`storm` 给 100 个客户一个购物车和目标"2 个 mug"，每种设计各一次。用 `add_item` 时，每一次重复都变成一个错误的购物车（100 个中有 27 个，是 4 个 mug 而不是 2 个）。`set_quantity` 不在乎运行多少次。`add_item_once` 记住请求 id（`order-<n>`）并重放它的第一次结果。

### 第 3 步：比较并交换

`set_if_version` 接受调用方读到的版本。如果其间有任何变化，它返回一个标记为可重试的 `conflict` 错误，这样模型（或代码）会重新读取，而不是覆盖别人的改动。

### 第 4 步：先预览，后提交

`preview_clear` 什么都不改变：它返回将被移除的东西和一个与当前版本绑定的令牌。`commit(token)` 只生效一次，且仅当购物车自预览以来没有变化。模型不可能通过一次调用意外清空购物车，重放的提交会被拒绝。这也是人工审批的自然形态（课程 8）：把预览展示给人，只有他们说是之后才提交。

### 第 5 步：真实模型的调用，重放

```bash
python3 main.py --live 3
```

llama3.2 得到"购物车里已经有 1 个 mug。确保它恰好有 2 个 mug。"，并配以一个只能增加的工具或一个设置工具。它的调用被应用一次，然后重放一次：

```text
  add only [('add_item', {'item': '{"type":"string","description":"mug"}', 'qty': '2'})]
           after the call: {'mug': 1, '{"type":"string","description":"mug"}': 2}   after one replay: {'mug': 1, '{"type":"string","description":"mug"}': 4}
add only: clean arguments 0/3, replay changed the cart 2/3

  set      [('set_quantity', {'item': '{"type":"string","description":"mug"}', 'qty': '2'})]
           after the call: {'mug': 1, '{"type":"string","description":"mug"}': 2}   after one replay: {'mug': 1, '{"type":"string","description":"mug"}': 2}
set: clean arguments 0/3, replay changed the cart 0/3
```

1. **重放在 3 次纯增加运行中有 2 次改变了购物车，在 3 次设置运行中有 0 次。** 第三次纯增加运行有一个工具根本无法使用的参数，所以调用和重放都没做任何事。
2. **参数从来都不对。** 每一次运行，llama3.2 都把 schema 文本放进了 `item`。我们试过在描述里放示例值、把 `item` 改名为 `product`、加一条系统提示，以及四种任务措辞，温度设为 0：全都把 schema 文本放进了 item 参数。同一个模型在课程 3 和课程 6 的工具上产生了干净的参数。我们不知道这里是什么触发了它。
3. **这是关于写入的第二课。** 购物车接受了名叫 `{"type":"string","description":"mug"}` 的商品。写入工具应该拒绝不可能是真的值：根据商品目录检查商品，并返回 `not_found` 错误（课程 5）。幂等性阻止一次写入被加倍；校验则从一开始就阻止错误的写入发生。

### 运行测试

```bash
python3 -m unittest -v test_main
```

九个测试：add 不幂等、set 幂等（且只记录真实变化）、请求 id 重放结果、比较并交换、预览后单次提交、变化后提交产生冲突、至少一次投递、storm 的数字，以及对模型真实参数的宽容应用。

## 运用它

| 位置 | 幂等特性 |
|-------|---------------------|
| Stripe 和大多数支付 API | `Idempotency-Key` 请求头；重复请求返回第一次的结果 |
| HTTP | `PUT` 和 `DELETE` 被定义为幂等的；`POST` 不是 |
| 数据库 | `INSERT ... ON CONFLICT DO NOTHING`；用版本列做乐观锁 |
| Terraform、Kubernetes | 声明期望状态；无论运行多少次，apply 都会收敛到它 |
| MCP 工具注解 | `idempotentHint`、`destructiveHint` 告诉客户端要多么小心 |

## 交付它

`outputs/skill-safe-write-tools.md` 是一项技能，它审查智能体的写入工具，按效果对每一个分类，并转换成幂等设计（用设置代替增加、请求 id、比较并交换、先预览后提交），配有重复投递测试。

## 练习

1. **简单。** 让 `send_email(to, body, request_id)` 幂等。第二次调用应该返回什么？
2. **中等。** 让请求 id 存储 24 小时后过期。过期太早会出什么问题？太晚呢？
3. **中等。** 给 `add_item` 和 `set_quantity` 加上商品目录校验（`mug`、`pan`、`kettle`）。重跑 `--live`。模型在 `not_found` 错误后会怎么做？
4. **困难。** 运行两个"智能体"（线程），各自读取购物车并设置 `mug = 当前值 + 1`，分别在有和没有比较并交换的情况下。没有它时更新丢失的频率有多高？

## 关键术语

| 术语 | 人们怎么说 | 实际含义 |
|------|-----------------|------------------------|
| 幂等（Idempotent） | "可安全重试" | 做两次和做一次效果相同 |
| 至少一次投递（At-least-once delivery） | "重试" | 每次调用都会运行，有些会运行不止一次 |
| 请求 id（Request id） | "幂等键" | 由调用方选择的 id，工具用它识别重复 |
| 比较并交换（Compare-and-set） | "乐观锁" | 仅当状态仍是你要修改时读到的版本时，才应用更改 |
| 预览 / 试运行（Preview / dry run） | "计划" | 展示一个行动会做什么，但不真的去做 |

## 延伸阅读

- [Stripe, Idempotent requests](https://docs.stripe.com/api/idempotent_requests)
- [Brandur Leach, *Implementing Stripe-like Idempotency Keys in Postgres*](https://brandur.org/idempotency-keys)
- [MDN, Idempotent HTTP methods](https://developer.mozilla.org/en-US/docs/Glossary/Idempotent)
- [Model Context Protocol, Tool annotations](https://modelcontextprotocol.io/docs/concepts/tools#tool-annotations)
