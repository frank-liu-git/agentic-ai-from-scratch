# 审批与撤销

> 对无法收回的事，先问。让其他一切都容易收回。并且诚实说明哪个是哪个。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 2 · 人工审批关卡；阶段 12 · 人在回路设计；14.02 · 展示工作过程：步骤视图
**Time:** 约 40 分钟

## 学习目标

- 按可撤销程度对智能体的每个动作分类：可逆、可补偿或不可逆。
- 设计审批卡片，展示确切影响（diff、金额与收款人、消息文本）以及可以怎样撤销。
- 实现撤销：文件用检查点，支付用补偿动作，对消息诚实说明「无法撤销」。
- 检测撤销冲突，避免恢复智能体的「之前」状态时毁掉人后来的工作。

## 问题所在

阶段 12 表明，只要问得足够频繁，人们会批准一切被要求批准的事。所以少问：只对重要的动作提问。但你*不问*的那些动作必须做错了也安全，这意味着它们要可撤销。

撤销并不都一样：
- **文件编辑可以精确还原。**
- **退款无法「当作没发生过」。** 可以在一段时间内用一笔新交易冲正。
- **已经发出的邮件根本无法召回。**

一个对三者都提供同一个「撤销」按钮的 UI，在其中两件事上是在撒谎。

## 核心概念

### 撤销类别

| 类别 | 示例 | 撤销 | 审批 |
|------|------|------|------|
| 可逆 | 编辑工作区中的文件 | 恢复编辑前的检查点 | 不需要；在步骤视图中显示，可撤销 |
| 可补偿 | 退款、创建工单、安排会议 | 补偿动作（冲正退款、关闭工单），通常有时限 | 当金额或受众重要时询问 |
| 不可逆 | 发邮件或消息、删除远程数据、发布 | 无；最多是更正 | 一律先问 |

审批规则由撤销类别决定：一个动作越难撤销，就越需要在它发生*之前*有个人参与。

### 一张好的审批卡片

| 显示 | 示例 |
|------|------|
| 动作及其确切影响 | `refund 40.00 EUR to the card used for order 991` |
| 受影响的人或物 | `to: ana@example.com` |
| 用文字描述的风险 | `leaves the company; can't be recalled` |
| 撤销会是什么样 | `CANNOT be undone once done` |

展示真实的参数，而不是模型对参数的描述。阶段 12 展示了当卡片只做摘要时会出什么问题。

### 带冲突的撤销

撤销恢复的是*智能体改动之前*的状态。如果此后有人编辑过该文件，恢复会丢掉他们的工作。因此撤销会记录智能体版本的哈希，在恢复前进行比较，如果不匹配就拒绝并显示此后的变化。

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：先检查点，再编辑

```python
before = p.read_text()
p.write_text(after)

def undo():
    if sha(p.read_text()) != after_hash:
        return "CONFLICT: ... not restored. Their changes since:\n" + diff(after, current)
    p.write_text(before)
```

### 第 2 步：补偿

```python
self.w.refunds.append({"id": rid, "order": order, "amount": amount})

def undo():
    self.w.refunds.append({"order": order, "amount": -amount, "reverses": rid})   # a new record, never a deletion
```

冲正是一条新的账目记录。历史中仍然同时保留退款及其冲正，正如审计日志（阶段 12）应有的那样。

### 第 3 步：撤销整次运行，从最新开始

每条日志项都带有自己的撤销函数，或 `None`。`undo_all` 像编辑器的撤销栈一样反向遍历日志。它跳过已撤销的项，并对可补偿项检查冲正时限。

### 输出

```text
approval cards the person saw (edits didn't need one: they're undoable):

  ┌ refund · risk: money moves
  │ refund 40.00 EUR to the card used for order 991
  └ undo: can be reversed for 30 days (a reversal is recorded)   -> approved

  ┌ send_email · risk: leaves the company; can't be recalled
  │ to: ana@example.com
  │ Your refund of 40.00 EUR for order 991 is on its way.
  └ undo: CANNOT be undone once done   -> approved

meanwhile, a person edits notes.md by hand after the agent did

the person clicks 'undo this run':

  #4 emailed ana@example.com: can't be undone (already delivered). Offer: send a correction.
  #3 refunded 40.00 EUR for 991: recorded reversal of refund #1 (-40.00 EUR)
  #2 edited notes.md: CONFLICT: notes.md changed after the agent's edit; not restored. Their changes since:
        --- a/notes.md
        +++ b/notes.md
        @@ -2,0 +3 @@
        +checked by Sam
  #1 edited pricing.py: restored pricing.py

after undo: pricing.py FREE_ABOVE line = 'FREE_ABOVE = 50'; refund ledger = [40.0, -40.0]; emails sent = 1
```

撤销输出的每一行都是一种不同的诚实：已恢复、已冲正（两条记录都保留）、因为别人的工作而拒绝、以及不可能。冲突提示的初稿承诺「以 diff 显示」却没有真的显示。现在它会显示 diff。

### 运行测试

```bash
python3 -m unittest -v
```

## 应用场景

| 关注点 | 这里 | 其他地方 |
|--------|------|----------|
| 文件检查点 | 内存中的旧内容 | 每步一个 Git 提交或 stash；提供检查点与回退的编程智能体 |
| 补偿 | 每个动作一个冲正函数 | saga 模式：每一步都注册自己的补偿步骤 |
| 审批 UI | 文本卡片 | LangGraph 和 Agents SDK 中的中断，呈现为 UI 卡片（14.01 的事件流） |
| 撤销时限 | `reversal_window_s` | 支付服务商的退款窗口；邮件客户端的「延迟发送／撤销发送」 |

**短暂的延迟能把某些不可逆动作变成可逆的。** 把邮件排队 30 秒再发送，并在该时间段内显示「撤销」。练习 2 会实现它。

## 交付成果

`outputs/skill-approvals-and-undo.md` 是一项技能，用于按撤销类别对智能体动作分类、决定哪些需要审批、设计卡片，并规定撤销方式（包括冲突与时限）。

## 练习

1. **简单。** 增加 `delete_file` 作为可逆动作：把文件移到回收站文件夹，撤销时移回。
2. **中等。** 增加发送延迟：邮件在发件箱里等待 30 秒，期间撤销可取消发送。此时审批卡片应该怎么写？
3. **中等。** 让人可以批准「本次运行中此类动作」一次：例如本次运行中低于 20 欧元的退款。记录所有以此方式批准的动作。
4. **困难。** 把撤销改为按步骤而非按运行，并处理依赖关系。撤销退款时应警告说邮件（其中提到了退款）现在不对了，并提供更正。

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|----------|----------|
| 可逆动作 | 「可撤销」 | 其影响可以从检查点精确移除 |
| 补偿动作 | 「冲正」 | 一个新动作抵消先前动作的影响，而先前动作仍留在历史中 |
| 不可逆动作 | 「不归路」 | 其影响无法移除：消息、删除、发布 |
| 审批卡片 | 「确认对话框」 | 人在动作前看到的内容：确切影响、风险和撤销方式 |
| 撤销冲突 | 「别人改了它」 | 自智能体动作以来状态已变化，恢复会丢失工作 |

## 延伸阅读

- [Garcia-Molina 与 Salem，Sagas（1987）](https://www.cs.cornell.edu/andru/cs711/2002fa/reading/sagas.pdf)
- [microservices.io，Saga 模式](https://microservices.io/patterns/data/saga.html)
- [Nielsen Norman Group，确认对话框可以防止用户错误（如果不过度使用）](https://www.nngroup.com/articles/confirmation-dialog/)
- [LangGraph，人在回路](https://langchain-ai.github.io/langgraph/concepts/human_in_the_loop/)
