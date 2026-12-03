# 后台智能体与通知

> 后台智能体最大的优点是你可以忘了它。最大的缺点是它每取得一点进展手机就嗡一下。只在需要人时通知，其余的汇总起来，并且尊重夜晚。

**Type:** 构建
**Languages:** Python 3.10+（仅使用标准库）
**Prerequisites:** 13.03 · 队列、工作进程与长任务；14.03 · 审批与撤销
**Time:** 约 40 分钟

## 学习目标

- 为后台运行的状态建模（进行中、需要输入、完成、失败），并决定每种状态是否值得通知。
- 构建通知策略：立即推送、汇总、推迟到早晨，或仅在应用内显示，并带去重和可被真实截止时间覆盖的免打扰时段。
- 通过基于时间戳和正文做 HMAC 签名的 webhook 把通知送达其他系统，带重试和退避。
- 在接收端验证 webhook：拒绝被篡改的正文和旧的回放，并对重复项确认收到而不重复处理。

## 问题所在

后台智能体在你做别的事时运行：一次耗时一小时的重构、每晚的依赖更新、每周一的报告。两种失败模式很常见：
- **太安静。** 智能体从 9:20 起就在等一个没人看到的审批，而今天该完成的任务没完成。
- **太吵。** 每次进展更新、每次运行完成、每次重试都推送。一周之内人们就会把它静音，然后他们就错过了审批。

机器也是如此。当你的智能体通过 webhook 告诉另一个系统「退款已批准」时，那个系统需要知道消息确实来自你、没有被改动，而且不是昨天消息的回放。

## 核心概念

### 哪些状态要通知

| 状态 | 默认 | 原因 |
|------|------|------|
| progress | 仅在应用内 | 没有人需要采取行动 |
| needs_input | 立即推送；免打扰时段内推迟，除非今天有截止时间 | 有人正阻塞着智能体 |
| failed | 立即推送；免打扰时段内推迟到早晨 | 有人该看一下，但很少是在午夜 |
| done | 汇总，在 15 分钟没有新完成后发送 | 好消息可以等一等并合并发送 |

按（运行，状态）去重：队列（阶段 13）的重试和至少一次投递会产生重复。

### 签名 webhook

```text
signature = "v1=" + HMAC_SHA256(secret, f"{timestamp}." + body)
headers:   X-Event-Id, X-Timestamp, X-Signature
```

| 接收端检查 | 阻止 |
|------------|------|
| 用常量时间比较重新计算 HMAC | 伪造或被篡改的请求 |
| 时间戳在 ±5 分钟以内 | 被截获的请求稍后被回放 |
| 事件 id 已见过 → 返回 200，不处理 | 发送方重试时的重复处理 |
| 接收端返回 5xx → 发送方退避重试 | 接收端宕机期间丢失通知 |
| 接收端返回 4xx → 发送方停止重试 | 重试永远不会被接受的内容 |

## 动手构建

```bash
cd code
python3 main.py
```

### 第 1 步：策略

```python
if state == "needs_input":
    if in_quiet(m) and not deadline_today:
        self.deferred.append((next_morning(m), ...))
        return "deferred to 08:00 (quiet hours, no deadline)"
    self.sent.append((m, "push", ...))
```

`tick(m)` 在早晨释放被推迟的通知，并在完成事件停止 15 分钟后发送汇总。

### 第 2 步：签名与投递

```python
sig = "v1=" + hmac.new(SECRET, f"{ts}.".encode() + body, hashlib.sha256).hexdigest()
for attempt in range(1, max_attempts + 1):
    ...
    except HTTPError as e:
        if e.code < 500:
            return e.code, attempt          # 4xx: retrying won't help
        time.sleep(base * 2 ** (attempt - 1))
```

把时间戳和正文一起签名，意味着攻击者不能拿一个旧签名换上新的时间戳。

### 输出

```text
  09:02  R1 progress    -> in app only
  09:10  R1 done        -> added to digest
  09:14  R2 done        -> added to digest
  09:14  R2 done        -> dropped (duplicate)
  09:20  R3 needs_input -> push now
  11:05  R4 failed      -> push now
  23:40  R5 failed      -> deferred to 08:00
  23:50  R6 needs_input -> push now
  23:55  R7 needs_input -> deferred to 08:00 (quiet hours, no deadline)

  what reached the person:
  09:20  [push] R3 needs your input: approve refund of 340 EUR for order 2290
  09:29  [email digest] 2 tasks finished: R1: refactor PR #412 opened; R2: weekly report drafted
  11:05  [push] R4 failed: migration check failed: 3 tests red
  23:50  [push] R6 needs your input: approve vendor payment (deadline today)
  08:00  [push] R5 failed: nightly dependency update failed (held overnight)
  08:00  [push] R7 needs your input: review the draft blog post (held overnight)

  9 events -> 6 notifications

PART 2: a signed webhook to another system

  delivery: HTTP 204 after 3 attempts
  sent again (same event id): HTTP 200
  tampered in transit:      HTTP 400
  captured and replayed an hour later: HTTP 400

  receiver log:
    503 (receiver temporarily down)
    503 (receiver temporarily down)
    204 accepted evt_001: refund of 340 EUR approved by Sam
    200 duplicate: acknowledged, not processed again
    400 rejected: bad signature
    400 rejected: timestamp outside tolerance (possible replay)
```

夜里只有一次推送：那笔有截止时间的供应商付款。这正是叫醒某人是正确的那一种情况。

第一版对重复项返回 `400`。这是错的：如果第一个 `204` 在传输中丢了，发送方会把重试得到的 `400` 当成失败。重复意味着一件已经成功的成功，所以应该返回 `200`。

### 运行测试

```bash
python3 -m unittest -v
```

## 应用场景

| 关注点 | 这里 | 其他地方 |
|---------|------|-----------|
| 策略 | `Policy` | 带汇总和偏好设置的通知服务（Knock、Novu、Courier）；按用户设置 |
| 推送／邮件 | 一个列表 | APNs/FCM、邮件服务商、Slack 或 Teams 消息 |
| webhook 签名 | 对时间戳＋正文做 HMAC | Stripe 和 GitHub 用同样的方式签名 webhook；Standard Webhooks 规范 |
| 投递 | 带退避的重试 | 带重试和死信队列的队列（阶段 13，第 3 课） |

## 交付成果

`outputs/skill-agent-notification-policy.md` 是一项关于设计后台智能体如何通知人和系统的技能：状态表、渠道、免打扰时段与例外、汇总、去重，以及 webhook 签名与验证。

## 练习

1. **简单。** 让每个用户设置自己的免打扰时段和时区。分别测试东京和伦敦的用户。
2. **中等。** 升级未答复的审批：如果 `needs_input` 在 2 小时内没被答复，就通知备份人员，并记录最终是谁批准的。
3. **中等。** 增加一个 Slack 风格的界面，在通知本身里展示 14.03 的审批卡片，并带「批准」和「拒绝」按钮，回调时携带签名请求。
4. **困难。** 不停机轮换 webhook 密钥：在过渡窗口内同时用旧密钥和新密钥签名（头部放两个签名），并让接收端接受任意一个。

## 关键术语

| 术语 | 常见说法 | 实际含义 |
|------|-----------------|------------------------|
| 后台智能体 | 「异步智能体」 | 无人观看也继续运行的智能体运行 |
| 通知策略 | 「告警规则」 | 哪些状态通知谁、通过哪个渠道、什么时候 |
| 汇总 | 「摘要邮件」 | 把多条低优先级更新合并成一条通知 |
| 免打扰时段 | 「勿扰」 | 只有紧急通知才会发出的时段 |
| webhook 签名 | 「HMAC 头」 | 一个带密钥的哈希，证明发送方身份且正文未被改动 |
| 回放攻击 | 「重发截获的请求」 | 再次发送一个有效的旧请求；用时间戳和事件 id 来阻断 |

## 延伸阅读

- [Standard Webhooks 规范](https://www.standardwebhooks.com/)
- [Stripe，验证 webhook 签名](https://docs.stripe.com/webhooks#verify-events)
- [GitHub，验证 webhook 投递](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)
- [Google Material Design，通知](https://m3.material.io/foundations/content-design/notifications)
