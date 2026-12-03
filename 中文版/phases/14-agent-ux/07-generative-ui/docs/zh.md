# 生成式 UI

> 让模型选择*展示哪些*组件。绝不要让它写页面。一个组件目录、严格的校验和转义，能把「模型生成了 UI」从一个安全漏洞变成一个功能。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 阶段 1 · 结构化输出与 JSON 模式；阶段 12 · 直接与间接提示注入；14.02 · 展示工作过程：步骤视图
**Time:** 约 45 分钟

## 学习目标

- 定义组件目录：允许的类型、类型化 props、哪些可以有子节点、允许的按钮动作，以及大小和深度限制。
- 根据目录校验模型输出的 JSON 组件树，并在渲染时对每个字符串转义。
- 任何失败都回退到纯文本，让一份糟糕的规范只是降低答案质量，而不是破坏或攻击页面。
- 跑一次真实模型，看看它哪里出错，并且只在严格校验之前加一个*狭窄的*规范化步骤。

## 问题所在

「给我看看订单 1042」值得的不只是一个段落：应该有一张带状态的卡片、一个商品表格和一个「发起退货」按钮。你可以让模型写 HTML。然后它从客户消息里读到的文本（阶段 12：间接注入）就带着 `<img src=x onerror=...>` 进了你的页面，某个链接写着 `javascript:...`，某个按钮接到了 `delete_account`。

只有当模型从你构建的东西里挑选，且由你的代码决定它们能做什么时，生成式 UI 才是安全的。

## 核心概念

### 模型提议，目录裁决

```text
model ─▶ JSON tree ─▶ normalise (narrow) ─▶ validate against catalog ─▶ render (escape everything) ─▶ page
                                                     │ fails
                                                     ▼
                                             plain-text fallback (escaped)
```

| 规则 | 阻止 |
|------|------|
| 只允许已知组件类型（`card`、`table`、`stat`、`button`、`link`、…） | 一个 `html` 或 `iframe`「组件」 |
| 类型化 props；不接受未知 props | `onclick`、`style`，以及你从没打算渲染的 props |
| 按钮动作来自允许列表 | `delete_account`、`transfer_funds` |
| 链接必须是 `https://` | `javascript:` 和 `data:` URL |
| 节点数、深度和文本长度限制 | 让客户端卡死的大而深嵌套的树 |
| 渲染时每个字符串都转义 | 标题、单元格和标签里的脚本 |

转义和校验各司其职。转义让文本可以安全地*显示*。校验决定什么被允许*存在*：一个转义过的 `javascript:` URL 仍然是一个能用的链接。

### 当模型把结构搞错时

小模型常常产出*几乎*正确的结构。要审慎选择容忍什么：

| 错误 | 应对 |
|------|------|
| 真正的根外面多包了一层 key（`{"card": {"type": "card", ...}}`） | 拆掉这一层，然后严格校验 |
| 其它任何格式错误 | 回退到文本；可选地让模型修复一次 |
| 合法但效果差（空表格、货币错误） | 校验抓不到；评估可以（阶段 11） |

## 动手构建

```bash
cd code
python3 main.py            # add --real to also try AGENT_BASE_URL / AGENT_MODEL
```

### 第 1 步：校验

```python
spec = CATALOG.get(node["type"])
if spec is None:
    raise SpecError(f"unknown component {node['type']!r}")
for key, value in props.items():
    if key not in spec["props"] or not isinstance(value, spec["props"][key]): raise SpecError(...)
if node["type"] == "button" and props.get("action") not in ACTIONS: raise SpecError(...)
if node["type"] == "link" and not props.get("href", "").startswith("https://"): raise SpecError(...)
```

### 第 2 步：渲染，转义一切

```python
e = lambda v: html.escape(str(v))
if t == "button":
    return f'<button data-action="{e(p["action"])}" data-args="{e(json.dumps(p.get("args", {})))}">{e(p["label"])}</button>'
```

按钮带一个 `data-action`。你的客户端代码把允许的动作映射到真正的处理器。模型永远不提供代码。

### 输出

```text
good spec            rendered
    <section class="card"><h3>Order 1042</h3><div class="row"><div class="stat"><b>Delayed</b><span>status</span></div>...
injected text        rendered
    <section class="card"><h3>Order &lt;img src=x onerror=alert(document.cookie)&gt;</h3><p>&lt;script&gt;fetch(...
javascript: link     fallback: link href must start with https:// (got 'javascript:alert(1)')
    <p>Order 1042 is delayed; the new delivery date is Thursday 3 December.</p>
unlisted action      fallback: button action 'delete_account' isn't allowed (allowed: contact_support, open_order, start_return)
raw HTML component   fallback: unknown component 'html' (allowed: card, text, table, stat, button, link, row)
broken JSON          fallback: Expecting property name enclosed in double quotes
```

被注入的规范*会渲染*，但无害：它的脚本只是页面上的文本。

### 用真实模型

`python3 main.py --real` 配合 llama3.2（3B，通过 Ollama），在提示词中给出目录：

```text
real model (llama3.2:latest), attempt 1: fallback: every component needs a type
    model output: { "card": { "type": "card", "props": { "title": "Order #1042" }, "children": [ ...

real model (llama3.2:latest), attempt 2: fallback: every component needs a type
    model output: { "card": { "type": "card", "props": { "title": "Order #1042" }, "children": [ ...
```

模型把树多包了一层 `{"card": ...}`。把校验错误发回去要求修复，得到同样的输出。所以现在代码会精确拆掉这种形状——一个 key，其值是该类型的组件——并且像对待其它情况一样严格校验结果。测试套件检查被包裹的 `javascript:` 链接仍然会被拒绝。之后：

```text
real model (llama3.2:latest), attempt 1: rendered (after unwrapping a top-level wrapper)
```

但看看渲染出来的是什么：一个有列标题却**没有行**的表格，商品成了下面松散的文本，而且提示词说的是 EUR，价格却用了 `$`。每个节点都合法。UI 仍然很差。校验保证页面*安全*；它是否*正确*是评估要回答的问题。

### 运行测试

```bash
python3 -m unittest -v
```

## 应用场景

| 关注点 | 这里 | 其他地方 |
|---------|------|-----------|
| 组件目录 | 一个 dict | 你的设计系统组件，以 schema 形式暴露给模型 |
| 模型输出 | 回复中的 JSON 树 | 结构化输出或带 JSON Schema 的工具调用，在 API 层就拒绝许多结构错误 |
| 渲染 | 转义后的 HTML 字符串 | React 等框架默认转义文本；绝不要把模型输出传给 `innerHTML` 或原生 HTML props |
| 动作 | `data-action` ＋ 允许列表 | 你的客户端把动作名映射到处理器；任何有副作用的行为都要走审批（14.03） |
| 框架 | — | AI SDK 和智能体 UI 协议中的生成式 UI 支持，会把组件规范流式传给客户端 |

## 交付成果

`outputs/skill-generative-ui-safety.md` 是一项关于审查生成式 UI 功能的技能：目录、prop 类型、动作允许列表、URL 规则、限制、转义、回退，以及质量评估。

## 练习

1. **简单。** 拒绝没有行的表格，看看真实模型的规范是否还能渲染。「空表格」是校验规则还是质量评估？
2. **中等。** 把目录作为 JSON Schema 传给服务商的结构化输出功能，用 20 个提示词对比 llama3.2（或其它模型）在使用和不使用时的规范合法率。
3. **中等。** 增加 `chart` 组件（根据标签和数字画柱状图），限制柱子数量与数值范围，用转义过标签的内联 SVG 渲染。
4. **困难。** 流式渲染 UI：每个校验过的子树一完成就发给客户端（14.01 的事件流），让卡片标题先于表格出现。

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|-----------------|------------------------|
| 生成式 UI | 「模型做 UI」 | 模型选择并填充组件；你的代码负责渲染它们 |
| 组件目录 | 「给模型的设计系统」 | 允许的组件类型、props 和动作 |
| 允许列表 | 「白名单」 | 只接受列出的值；其它一律拒绝 |
| 回退 | 「优雅降级」 | 规范校验失败时显示纯文本 |
| 规范化 | 「修整输出」 | 在严格校验前修正某一类特定的无害结构错误 |

## 延伸阅读

- [OWASP，跨站脚本防护速查表](https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html)
- [OWASP LLM 应用 Top 10，不安全的输出处理](https://genai.owasp.org/llmrisk/llm052025-improper-output-handling/)
- [Vercel AI SDK，生成式用户界面](https://ai-sdk.dev/docs/ai-sdk-ui/generative-user-interfaces)
- [OpenAI，结构化输出](https://platform.openai.com/docs/guides/structured-outputs)
