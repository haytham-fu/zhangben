# 账本截屏快记 · 苹果快捷指令包

> **重要纠偏**：iOS「个人自动化」**没有**「发生截屏 / 照片加入屏幕快照」这个触发器，旧版通过系统截屏键自动拉起快捷指令的文档已废弃。
> 当前唯一原生稳定、且不污染相册的方案是：**轻点手机背面 / 操作按钮 / 控制中心 → 触发「账本截屏快记」**。

---

## 工作流程

1. 支付完成停留在微信、支付宝、八达通或小票界面，**轻点手机背面两下**（或按操作按钮）。
2. 快捷指令自动执行：
   - **内存截屏**（`Take Screenshot`，不会保存到相册）
   - **Apple Vision 离线 OCR** 提取画面文字
   - **正则抓取金额** 并弹出「确认消费金额（可修改）」输入框
   - **选择币种**（默认 `🤖 自动识别（从截图判断）`，也支持手动选 `MOP` / `HKD` / `RMB` / `USD` / `EUR` / `JPY` / `GBP` / `TWD` / `SGD`）
   - **选择消费类别**：
     - 选 **「🥬 买菜入库（跳转填详情）」**：携带识别金额与原文直接跳转账本网页进入买菜入库流程（自动显示识别总额、币种、支付方式，方便拆分各食材）。
     - 选 **其他任意类别**（吃饭、交通、咖啡等）：后台直接 `POST` 到你部署的 **Cloudflare Worker 队列** 并弹通知「账本已入账」，**完全不跳转浏览器**；之后无论你打开 Safari 还是**主屏幕 PWA**，都会自动把记录拉取并合并进本地账本！

---

## 本目录文件

| 文件 | 说明 |
|------|------|
| `账本截屏快记-已签名.shortcut` | **Mac 已签名版本（推荐直接隔空投送到 iPhone 导入）** |
| `账本截屏快记.shortcut` | 未签名构建产物（供本地重新签名） |
| `build_shortcut.py` | 纯 Python 标准库构建脚本（无第三方依赖） |
| `自动化设置.md` | iPhone 绑定「轻点背面 / 操作按钮」及排错指南 |

---

## 快速上手（3 步）

1. **部署云端中转队列**：按 [worker/README.md](../../worker/README.md) 在 Cloudflare 免费部署 Worker + KV，拿到 `Worker URL` 和 `INBOX_TOKEN`。
2. **账本绑定队列**：打开账本网页（或主屏幕 PWA）→「设置」→「快捷指令入账」→ 填入 `Worker URL` 与 `Token`，点「测试连接」。
3. **导入并绑定快捷指令**：
   - 把 `账本截屏快记-已签名.shortcut` 隔空投送到 iPhone，用「快捷指令」App 导入，按提示填入 `Worker URL` 和 `Token`。
   - 按 [自动化设置.md](./自动化设置.md) 将其绑定到 **轻点背面** 或 **操作按钮**。

---

## 重新生成与签名（维护者）

```bash
python3 docs/shortcuts/build_shortcut.py
shortcuts sign --mode anyone --input docs/shortcuts/账本截屏快记.shortcut --output docs/shortcuts/账本截屏快记-已签名.shortcut
cp docs/shortcuts/账本截屏快记-已签名.shortcut public/shortcuts/账本截屏快记-已签名.shortcut
```
