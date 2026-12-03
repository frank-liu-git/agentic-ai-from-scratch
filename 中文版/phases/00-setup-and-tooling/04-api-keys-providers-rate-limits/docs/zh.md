# API 密钥、服务商与速率限制

> 一个 Agent 每项任务要调用几十次 API。到了这个量级，泄露的密钥、写死的服务商或缺失的重试就不是边缘情况了，而是家常便饭。

**Type:** 构建
**Languages:** Python 3.10+（仅用标准库）
**Prerequisites:** 阶段 0 · 你的 Agent 开发环境
**Time:** 约 30 分钟

## 学习目标

- 从环境变量中选择服务商和模型，让同一个 Agent 能跑在 Ollama、OpenAI、Anthropic、Gemini、Groq 或 OpenRouter 上。
- 安全地从 `.env` 文件加载密钥，并拒绝那些会被 git 提交的文件。
- 对任何可能被记录、打印或追踪的内容做密钥脱敏。
- 用令牌桶和遵守 `Retry-After` 的重试，扛住速率限制和服务中断。

## 问题所在

聊天机器人每条用户消息调用一次。Agent 每项任务调用 10 到 100 次：规划、调用工具、观察、再调用、重试。这个量级把罕见问题变成了常态：

- **429 Too Many Requests** 在任务中途到达，没有重试的 Agent 会丢掉此前所有工作。
- **朴素的重试循环** 和其他所有 worker 齐步走地猛敲 API，让 429 变得更糟。
- **密钥进了日志。** 错误消息、请求 dump 和追踪记录都爱带上请求头。日志会被分享，于是密钥也被分享了。
- **服务商被写死了**，所以想用本地模型测试，或在某家服务商宕机时切换，都得改代码。

## 核心概念

### 一个接口，多家服务商

现在大多数服务商都接受 OpenAI 风格的请求 `POST {base_url}/chat/completions`。这意味着切换服务商是配置问题，不是代码问题：

| 服务商 | Base URL | 密钥变量 |
|----------|----------|--------------|
| Ollama（本地） | `http://localhost:11434/v1` | 无 |
| OpenAI | `https://api.openai.com/v1` | `OPENAI_API_KEY` |
| Anthropic | `https://api.anthropic.com/v1`（OpenAI 兼容端点） | `ANTHROPIC_API_KEY` |
| Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` | `GEMINI_API_KEY` |
| Groq | `https://api.groq.com/openai/v1` | `GROQ_API_KEY` |
| OpenRouter | `https://openrouter.ai/api/v1` | `OPENROUTER_API_KEY` |

这里的规则是：`AGENT_PROVIDER` 显式指定一家。否则，使用第一个设置了密钥的服务商。再否则，使用本地 Ollama。`AGENT_MODEL` 覆盖模型名。默认模型名很快过时，所以要紧的场景都设置 `AGENT_MODEL`。

兼容层覆盖常见路径（消息、工具、流式）。服务商特有功能，比如 Anthropic 的提示缓存或扩展思考，通常需要原生 API。第 05 课你会构建一个 Anthropic 原生客户端。

### 密钥：它们在哪，绝不能去哪

| 要做 | 不要做 |
|----|-------|
| 环境变量，或**被 git 忽略**的 `.env` | 把密钥硬编码，或放进 notebook |
| 只记录*哪个*密钥被设置了（`sk-…C3d4`） | 记录请求头、完整请求，或配置对象的 `repr()` |
| 密钥一暴露就轮换 | 用删除提交来“修复”泄露 |

### 对正确的错误，用正确的方式重试

| 状态码 | 含义 | 重试？ |
|--------|---------|--------|
| 400、404 | 你的请求有误 | 否。去修它 |
| 401、403 | 密钥错误或没有权限 | 否。重试不会改变密钥 |
| 408、409、429 | 超时、冲突、被限流 | 是 |
| 500、502、503、504、529 | 服务端故障或过载 | 是 |

**要等多久：**

1. 如果响应里有 `Retry-After`，就严格等那么久。
2. 否则用**带全抖动的指数退避**（exponential backoff with full jitter）：在 0 到 `min(cap, base × 2^attempt)` 之间随机取一个延迟。随机性能防止一群 worker 齐步重试（“惊群”）。
3. 几次尝试后放弃，并把错误上报。

### 最好一开始就不要撞上限

**令牌桶**（token bucket）最多装 N 个 token，每周期补充 N 个。每个请求取一个 token，没有就等待。它允许短时突发，然后回落到稳定速率，这与服务商执行限流的方式一致。

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：解析服务商

```text
env keys (none)                       -> ResolvedProvider(ollama, model=llama3.2, key=<none>)
env keys ['GROQ_API_KEY']             -> ResolvedProvider(groq, model=llama-3.3-70b-versatile, key=gsk…xxxx)
env keys ['AGENT_MODEL', 'AGENT_PROVIDER', 'ANTHROPIC_API_KEY']
                                      -> ResolvedProvider(anthropic, model=claude-sonnet-5-5, key=sk-…yyyy)
```

注意自定义的 `__repr__`。dataclass 默认会打印每个字段，所以调试时一句 `print(config)` 就会泄露密钥。这里把它掩盖了。

### 第 2 步：安全加载 `.env`

`load_dotenv` 处理注释、`export`、引号和行内注释，而且绝不覆盖真实环境中已经设置的变量。读取之前，它先问 git：`git check-ignore -q .env`。如果 git 会提交这个文件，它就抛 `PermissionError`，并告诉你把 `.env` 加入 `.gitignore`。这是最便宜的密钥泄露预防措施。

### 第 3 步：脱敏

`redact()` 把已知的机密值，以及任何像服务商密钥形状的东西（`sk-…`、`sk-ant-…`、`gsk_…`、`AIza…`），替换成打码形式：

```text
redacted: POST /v1/chat/completions failed, headers={'Authorization': 'Bearer sk-…C3d4'}
```

让每一行日志、每条错误消息和每个追踪属性都经过它。

### 第 4 步：重试

```text
t= 0.00s  429: rate limited  -> retry 1 in 2.00s
t= 2.00s  503: overloaded  -> retry 2 in 0.32s
t= 2.32s  200 OK: hello
```

第一次等待严格按服务器的 `Retry-After`。第二次是带抖动的退避。`401` 立即抛错，零重试。

### 第 5 步：令牌桶

```text
12 calls against a 5-requests-per-10s limit
call start times: 0s, 0s, 0s, 0s, 0s, 2s, 4s, 6s, 8s, 10s, 12s, 14s
```

五次调用一次性冲过去，然后每 2 秒一次。这正是每 10 秒 5 次的速率。

整个演示跑在一个虚拟的 `Clock` 上，所以 14 秒的等待瞬间完成，测试可以断言精确的时间。生产环境中传入 `time.monotonic` 和 `time.sleep`。

### 运行测试

```bash
python3 -m unittest -v test_main
```

15 项测试中有一项会创建一个真实的临时 git 仓库，证明在被忽略之前 `.env` 会被拒绝。

## 应用

- **OpenAI** 和 **Anthropic** 的 Python SDK 会自动重试 408/409/429/5xx（默认 2 次，用 `max_retries=` 修改），并遵守 `Retry-After`。
- **tenacity** 是 Python 中标准的重试策略库；**p-retry** 在 TypeScript 中扮演这个角色。
- **LiteLLM** 和 **OpenRouter** 用一套 OpenAI 兼容 API 挡在多家服务商前面，并在它们之间做故障转移。
- **python-dotenv** 和 **direnv** 加载 `.env` 文件。把它们与 **gitleaks** 或 GitHub secret scanning 搭配使用。

## 交付

`outputs/skill-provider-hygiene.md` 是一份 skill，审计 Agent 代码库中是否有硬编码密钥、不安全的 `.env` 处理、未脱敏的日志、会重试 401 的重试循环，以及缺失的速率限制，并修复它们。

## 练习

1. **简单。** 把 `deepseek`（`https://api.deepseek.com/v1`、`DEEPSEEK_API_KEY`）加入 `PROVIDERS`，并为它写个测试。
2. **中等。** 当 `Retry-After` 是 HTTP 日期（`Wed, 21 Oct 2026 07:28:00 GMT`）而不是秒数时，解析它。
3. **中等。** 加一条**故障转移链**：如果选中的服务商在所有重试后仍以可重试错误失败，就尝试下一个配置好的服务商。为了安全，服务商之间哪些东西必须保持一致？
4. **困难。** 让 `TokenBucket` 按 **token** 而不是请求来计数：服务商也会限制每分钟 token 数。`acquire(cost)` 应该取估算的提示词加输出 token 数。

## 关键术语

| 术语 | 大家怎么说 | 实际含义 |
|------|-----------------|------------------------|
| OpenAI 兼容（OpenAI-compatible） | “能和 OpenAI SDK 一起用” | 接受 OpenAI 请求格式的 `POST /chat/completions` |
| 速率限制（Rate limit） | “429” | 服务商对每分钟请求数或 token 数的上限 |
| `Retry-After` | “等待头” | 服务器明确告诉你重试前要等多久 |
| 全抖动（Full jitter） | “随机退避” | 在 0 到退避上限之间随机休眠，让客户端不会同步重试 |
| 令牌桶（Token bucket） | “节流器” | 一种限流器，允许最多 N 次突发，然后每周期稳定 N 次 |

## 延伸阅读

- [AWS Architecture Blog，*指数退避与抖动*](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/)
- [OpenAI，速率限制指南](https://platform.openai.com/docs/guides/rate-limits)
- [Anthropic，速率限制与错误](https://docs.anthropic.com/en/api/rate-limits)
- [MDN，`Retry-After` 响应头](https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Retry-After)
- [GitHub，Secret scanning](https://docs.github.com/en/code-security/secret-scanning/about-secret-scanning)
