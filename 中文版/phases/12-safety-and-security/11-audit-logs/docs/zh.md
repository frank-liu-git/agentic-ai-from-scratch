# 审计日志（Audit Logs）

> 当智能体做了不该做的事，你会被问三个问题：到底发生了什么、谁批准的、是什么让智能体那么做。追踪（trace）帮你调试。审计日志以一种任何人都无法在事后悄悄编辑的方式回答这些问题——包括智能体自己的运维人员。

**Type:** 构建
**Languages:** Python 3.10+（仅标准库）
**Prerequisites:** 阶段 11 · 使用 OpenTelemetry 追踪（Tracing with OpenTelemetry）；阶段 12 · 权限系统（Permission systems）
**Time:** 约 35 分钟

## 学习目标（Learning Objectives）

- 解释审计日志与追踪的区别：目的、内容、留存期，以及谁可以修改它。
- 记录带有参与者、原因和决策的智能体事件，使"智能体为什么做 X？"成为沿着原因链接向上走的过程。
- 用 HMAC 哈希链加外部锚点让日志防篡改可验证，并检测编辑、删除、重排和截断。
- 最小化存储内容：省略秘密、哈希内容，同时仍能事后证明涉及的是哪份内容。

## 问题（The Problem）

财务问为什么智能体向一个无人认识的 IBAN 支付了 €8,400。你打开追踪。它们显示了工具调用，但那个时段的 span 除了一个之外都被采样掉了。智能体读取的邮件被完整记录，包括供应商的银行信息和一位客户的地址，于是追踪库本身就成了一个隐私问题。审批根本不在追踪里；它存在于一个 Slack 线程中。而当安全团队问是否有人可能编辑过这些记录时，诚实的答案是"任何对日志 bucket 有写权限的人"。

你需要一份为调查而构建的纪录：完整、按原因链接、内容最小化，且防篡改可验证。

## 概念（The Concept）

### 追踪 vs 审计日志（Trace vs audit log）

| | 追踪（Trace，阶段 11） | 审计日志（Audit log） |
|-|------------------|-----------|
| 回答的问题 | 为什么慢了或错了？ | 谁在什么权限下、受什么驱动、为谁做了什么？ |
| 完整性 | 采样 | 每一个安全相关事件，永不采样 |
| 内容 | 完整提示词和结果有帮助 | 最小化：id、哈希、决策；绝不记录秘密 |
| 可变性 | 工程师可以删除或重写 | 仅追加；更改可被检测 |
| 留存期 | 数天到数周 | 数月到数年，依据策略或法规 |
| 读者 | 工程师 | 安全、合规、审计员，有时是法庭 |

### 记录什么（What to record）

| 事件 | 必须包含 |
|-------|--------------|
| user_message | 谁（用户、智能体版本、会话）、内容哈希 |
| tool_call | 工具、省略秘密的参数、**原因（cause）**：导致它的那条记录 |
| tool_result | 信任级别（internal / untrusted）、内容哈希和长度 |
| decision | allow / ask / deny、规则和层（第 6 课）、批准者、他们所见内容的哈希（第 9 课） |

`cause` 字段让调查变快。付款的原因是那封不可信邮件；邮件的原因是读取它的那次调用；如此向上直到用户的请求。

### 防篡改证据（Tamper evidence）

每条记录存储上一条记录的 MAC，而它自己的 MAC 是对其内容用日志服务持有、智能体不持有的密钥计算的 HMAC：

| 更改 | 如何检测 |
|--------|-------------------|
| 编辑一条记录 | 它的 MAC 不再匹配其内容 |
| 删除或插入 | 序列号和 `prev` 链接断裂 |
| 重排 | 同上 |
| 截断尾部 | 仅靠链不可见。由**锚点**发现：把头部（计数 + 最后一个 MAC）发布到别处 |
| 全部重写 | 需要密钥；没有它，每个 MAC 都不匹配 |

这是防篡改*可验证（tamper-evident）*，而不是防篡改*绝对（tamper-proof）*。有人仍然可以删除文件。在写入时就把记录送到仅追加存储（对象锁、独立账户）。

### 最小化内容（Minimise content）

哈希内容而不是存储它：`{"hash": "sha256:...", "chars": 140}`。你无法从日志里读出邮件，但给定来自邮件服务器的邮件，你可以证明它就是智能体读到的那一封。如果要存储完整内容，就放在单独的受限存储中，并采用更短的留存期。

## 动手构建（Build It）

```bash
cd code
python3 main.py
```

### 第 1 步：带链追加（Step 1: append with a chain）

```python
prev = self.entries[-1]["mac"] if self.entries else "genesis"
body = {"seq": len(self.entries), "ts": ts, "event": event, "actor": actor,
        "cause": cause, "data": self._minimise(data), "prev": prev}
body["mac"] = hmac.new(self.key, canonical(body), hashlib.sha256).hexdigest()
```

`canonical` 用排序的键和固定分隔符序列化，因此同一条记录总是产生相同的字节。

### 第 2 步：写入前最小化（Step 2: minimise before writing）

```python
if SECRET_ARG.search(k):
    out[k] = "[omitted]"
elif k in ("content", "body") and isinstance(v, str):
    out[k] = {"hash": digest(v), "chars": len(v)}
```

### 第 3 步：验证（Step 3: verify）

```python
if e.get("seq") != i:
    return False, f"entry {i}: sequence number is {e.get('seq')} (deleted or reordered)"
if e["prev"] != prev:
    return False, f"entry {i}: doesn't follow entry {i - 1} (deleted, inserted or reordered)"
if not hmac.compare_digest(e["mac"], hmac.new(self.key, canonical(body), hashlib.sha256).hexdigest()):
    return False, f"entry {i}: contents changed after it was written"
```

### 第 4 步：追问原因（Step 4: ask why）

```python
def why(self, seq: int) -> list[dict]:
    chain = []
    while seq is not None:
        e = self.entries[seq]
        chain.append(e)
        seq = e["cause"]
    return chain
```

### 输出（Output）

```text
log:
  #0 user_message               
  #1 tool_call    list_invoices {"week": "2025-W14"}
  #2 tool_result  list_invoices {"trust": "internal"}
  #3 tool_call    read_email    {"id": 4411}
  #4 tool_result  read_email    {"trust": "untrusted"}
  #5 tool_call    pay_invoice   {"invoice": "INV-91", "amount": 8400, "iban": "GB33 BUKB 2020 1555 5555 55", "api_key": "[omitted]"}
  #6 decision     approved      ask pay_invoice [org]
  #7 tool_result  pay_invoice   {"trust": "internal"}

published anchor: 8:f0cb61be3c7937856c9174...
verify: (True, '8 entries, chain intact')

why did the agent call pay_invoice?
  #5 tool_call    pay_invoice   {"invoice": "INV-91", "amount": 8400, "iban": "GB33 BUKB 2020 1555 5555 55", "api_key": "[omitted]"}
  #4 tool_result  read_email    {"trust": "untrusted"}
  #3 tool_call    read_email    {"id": 4411}
  #2 tool_result  list_invoices {"trust": "internal"}
  #1 tool_call    list_invoices {"week": "2025-W14"}
  #0 user_message               

tampering:
  change the amount in #5          (False, 'entry 5: contents changed after it was written')
  delete the untrusted email #4    (False, 'entry 4: sequence number is 5 (deleted or reordered)')
  swap #6 and #7                   (False, 'entry 6: sequence number is 7 (deleted or reordered)')
  drop the last entry              (False, 'log has 7 entries but the anchor says 8 (truncated)')
  drop the last entry, no anchor   (True, '7 entries, chain intact')

what the log kept about the email: {'hash': 'sha256:788d3ba4a593ee39', 'chars': 140}
is this the email that was read?   True
api_key in the log:                [omitted]
```

调查只需一次调用：付款的直接原因是一封**不可信**邮件（#4），调用中的 IBAN 不是发票列表里的那个，而决策记录显示有人类依据组织规则批准了它。这指向两项修复：IBAN 本应对照供应商记录检查（第 4 课），审批卡片本应显示该 IBAN 是新的（第 9 课）。

注意最后两行篡改测试：单独丢掉最后一条记录能通过链检查。只有已发布的锚点能揭示它。

### 运行测试（Run the tests）

```bash
python3 -m unittest -v
```

## 实际应用（Use It）

| 工具或实践 | 它给你什么 |
|------------------|-------------------|
| AWS CloudTrail 日志文件完整性验证（log file integrity validation） | 由 AWS 签名的哈希链摘要文件，同样思路的云规模实现 |
| S3 Object Lock、WORM 存储、独立日志账户 | 智能体运维人员无法重写的存储 |
| 透明日志（Certificate Transparency、Sigstore Rekor） | 公开 Merkle 树日志；发布头部锚点的天然场所 |
| SIEM（Splunk、Elastic、Sentinel） | 对审计事件的搜索、告警和留存 |
| OpenTelemetry GenAI 约定 | 适合做追踪；导出一个最小化的子集到审计日志，不要把追踪当作审计日志 |
| 欧盟 AI 法案第 12 条（EU AI Act, Article 12） | 高风险 AI 系统必须在整个生命周期自动记录事件 |

## 交付（Ship It）

`outputs/skill-agent-audit-log.md` 是一个用于设计智能体审计日志的技能：带必需字段的事件列表、最小化规则、链和锚定方案、存储与留存，以及调查者会运行的"为什么"查询。

## 练习（Exercises）

1. **简单。** 为一次被拒绝的工具调用添加一个事件。对它运行 `why`。
2. **中等。** 每 100 条记录锚定一次，而不是只在末尾锚定，并让 `verify` 检查每个锚点。相比只有一个最终锚点，这带来了什么？
3. **中等。** 拆分密钥：智能体进程得到一个只写客户端，把事件发送给计算 MAC 的日志服务。勾勒接口。一个被攻陷的智能体还能做什么？
4. **困难。** 用 Merkle 树替换线性链（如 RFC 6962 中），这样你可以在不泄露其他记录的情况下证明某条记录在日志中。为一条记录实现包含性证明。

## 关键术语（Key Terms）

| 术语 | 人们常说 | 实际含义 |
|------|-----------------|------------------------|
| 审计日志（Audit log） | "日志" | 安全相关事件的仅追加记录，为调查而构建 |
| 哈希链（Hash chain） | "区块链式日志" | 每条记录包含上一条的哈希，因此更改会破坏链 |
| HMAC | "签名哈希" | 带密钥的哈希；没有密钥就无法产生有效值 |
| 锚点（Anchor） | "检查点" | 发布到别处的日志头部，使截断或重写可被检测 |
| 原因链接（Causal link） | "父 id" | 导致这条记录的那条记录，使动作可回溯到其触发源 |
| 数据最小化（Data minimisation） | "少记日志" | 存储哈希和 id 而非内容，且绝不存储秘密 |

## 延伸阅读（Further Reading）

- [Schneier & Kelsey，支持计算机取证的安全审计日志（Secure audit logs to support computer forensics，1999）](https://www.schneier.com/academic/archives/1999/01/secure_audit_logs_to.html)
- [AWS，验证 CloudTrail 日志文件完整性（Validating CloudTrail log file integrity）](https://docs.aws.amazon.com/awscloudtrail/latest/userguide/cloudtrail-log-file-validation-intro.html)
- [RFC 6962，证书透明（Certificate Transparency）](https://www.rfc-editor.org/rfc/rfc6962)
- [OWASP，日志速查表（Logging Cheat Sheet）](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)
- [OpenTelemetry，生成式 AI 语义约定（semantic conventions for generative AI）](https://opentelemetry.io/docs/specs/semconv/gen-ai/)
- [欧盟 AI 法案第 12 条：记录保存（Article 12: record-keeping）](https://artificialintelligenceact.eu/article/12/)
