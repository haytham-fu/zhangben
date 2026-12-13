# 账本截屏快记 · 苹果快捷指令包

> **重要纠偏**：iOS「个人自动化」**没有**「发生截屏 / 照片加入屏幕快照」这个触发器，旧版通过系统截屏键自动拉起快捷指令的文档已废弃。
> 当前唯一原生稳定、且不污染相册的方案是：**轻点手机背面 / 操作按钮 / 控制中心 → 触发「账本截屏快记」**。

---

## 一键智能工作流程（免手动填金额和币种）

1. 支付完成停留在微信、支付宝、八达通、AlipayHK、PayMe、MPay 或小票界面，**轻点手机背面两下**（或按操作按钮）。
2. 快捷指令自动执行：
   - **内存截屏**（`Take Screenshot`，不会保存到相册）
   - **Apple Vision 离线 OCR** 提取画面文字
   - **调用你的 Worker `/parse` 智能识别金额、币种（自动区分 HKD / MOP / RMB 等）与支付方式**
   - **只弹出一次类别列表**（标题直接显示识别结果，例如 `识别到 HK$38.50（八达通 · 大家乐）· 选类别直接入账`）：
     - 点 **任意消费类别**（吃饭、交通、咖啡等）：后台静默入账并弹系统通知，**不跳转浏览器**；打开 Safari 或主屏幕 PWA 自动同步。
     - 点 **「🥬 买菜入库（跳转填详情）」**：直接跳转账本网页进入买菜入库流程并带入总额、币种与支付方式。
     - 如果偶发识别不准，点列表底部的 **「✏️ 修改金额或币种」**（若没识别到金额会自动进入这一步），确认后再入账。

---

## 本目录文件

| 文件 | 说明 |
|------|------|
| `账本截屏快记-已签名.shortcut` | **Mac 已签名通用版（导入时会提示填 Worker 地址与 Token）** |
| `账本截屏快记.shortcut` | 未签名构建产物（供本地重新签名） |
| `build_shortcut.py` | 纯 Python 标准库构建脚本（支持 `--worker-url` 与 `--token` 生成免弹窗静态个人版） |
| `自动化设置.md` | iPhone 绑定「轻点背面 / 操作按钮」及彻底关闭重复弹窗指南 |

---

## 重新生成与签名（维护者）

```bash
# 通用模板版
python3 docs/shortcuts/build_shortcut.py
shortcuts sign --mode anyone --input docs/shortcuts/账本截屏快记.shortcut --output docs/shortcuts/账本截屏快记-已签名.shortcut
cp docs/shortcuts/账本截屏快记-已签名.shortcut public/shortcuts/账本截屏快记-已签名.shortcut

# 个人静态直连版（把固定 URL 写死在动作里，彻底免除动态 URL 重复弹窗；切勿提交含密钥的文件到 Git）
python3 docs/shortcuts/build_shortcut.py --worker-url https://你的地址.workers.dev --token 你的TOKEN --output /tmp/personal.shortcut
shortcuts sign --mode anyone --input /tmp/personal.shortcut --output ../账本截屏快记-个人专用.shortcut
```
