# 账本快捷指令云端队列（Cloudflare Worker + KV）

用于接收 iPhone「截屏快记」快捷指令静默上报的消费记录，并在你打开「账本」Safari 或**主屏幕 PWA** 时自动拉取并入账（拉取确认后自动从队列清除）。

- **免费额度**：Cloudflare Workers 免费版每天 100,000 次请求、KV 免费存储，个人记账完全零成本。
- **隐私安全**：只有携带你自设 `INBOX_TOKEN` 的请求才能读写队列；数据入账到你手机本地后即从 KV 删除。

---

## 方法一：网页零命令行部署（推荐，约 3 分钟）

1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/)。
2. **创建 KV 命名空间**：
   - 左侧菜单进入 **Storage & Databases → Workers KV** → 点 **Create a namespace**。
   - 名称填 `zhangben-inbox`，创建。
3. **创建 Worker**：
   - 左侧菜单进入 **Compute (Workers) → Workers & Pages** → **Create** → **Create Worker**。
   - 名称可填 `zhangben-quick-inbox` → **Deploy**。
   - 点右上角 **Edit code**，清空默认代码，把本目录 `inbox-worker.mjs` 全文粘贴进去，点 **Deploy**。
4. **绑定 KV 与密钥**：
   - 回到该 Worker 的 **Settings → Bindings** → **Add** → 选 **KV Namespace**：
     - Variable name 必须填：**`INBOX_KV`**
     - KV namespace 选刚才创建的 `zhangben-inbox`
   - 切换到 **Settings → Variables and Secrets** → **Add**：
     - Type 选 **Secret**
     - Variable name 必须填：**`INBOX_TOKEN`**
     - Value 自己设一个随机密码（例如 `zb_9f3k2m8x`，记住它，后面要填进快捷指令和账本设置）。
   - 点 **Deploy** 保存生效。
5. 记下你的 Worker 地址（如 `https://zhangben-quick-inbox.你的子域.workers.dev`）。

---

## 方法二：使用 Wrangler CLI 部署

```bash
cd worker
npx wrangler login
npx wrangler kv namespace create INBOX_KV
# 把输出的 id 写入 wrangler.toml 里的 [[kv_namespaces]]
npx wrangler secret put INBOX_TOKEN
npx wrangler deploy
```

---

## 验证接口是否正常

```bash
# 1. 健康检查
curl https://你的地址.workers.dev/health

# 2. 模拟快捷指令写入一笔消费
curl -X POST https://你的地址.workers.dev/inbox \
  -H "Authorization: Bearer 你的INBOX_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"amount": 28.5, "category": "🍜 吃饭", "rawText": "微信支付 付款金额 ¥28.50"}'

# 3. 查看待拉取列表
curl https://你的地址.workers.dev/inbox \
  -H "Authorization: Bearer 你的INBOX_TOKEN"
```

确认返回 `{"ok":true,...}` 后，把 **Worker 地址** 与 **Token** 分别填入：
1. 账本网页「设置 → 快捷指令入账」
2. iPhone 导入快捷指令 `账本截屏快记-已签名.shortcut` 时的引导弹窗（或在快捷指令编辑页前两个文本块）
