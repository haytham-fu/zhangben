#!/usr/bin/env python3
"""Build 账本截屏快记.shortcut (unsigned) using pure Python stdlib plistlib."""
from __future__ import annotations

import plistlib
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
GROCERY_BASE = "https://haytham-fu.github.io/zhangben/?action=grocery&amount="

COMMENT = (
    "【账本截屏快记】使用说明\n"
    "\n"
    "1. 建议绑定到：iPhone 设置 → 辅助功能 → 触控 → 轻点背面（两下/三下）\n"
    "   或 操作按钮 / 控制中心。\n"
    "2. 流程：内存截屏（不污染相册）→ Apple Vision 离线 OCR → 提取金额 → 确认金额、选币种（支持自动识别 MOP/HKD/RMB 等）与选分类。\n"
    "3. 选「🥬 买菜入库」直接跳转账本网页填写食材详情。\n"
    "4. 选其他类别会静默上报到你的 Cloudflare Worker 队列并弹通知，打开主屏幕 PWA 自动入账。\n"
    "5. 首次导入或更换部署时，请填写前两个文本动作里的 Worker 地址与 Token。"
)

CURRENCIES = [
    "🤖 自动识别（从截图判断）",
    "🇭🇰 港币 HKD",
    "🇨🇳 人民币 RMB",
    "🇲🇴 澳门币 MOP",
    "🇺🇸 美元 USD",
    "🇪🇺 欧元 EUR",
    "🇯🇵 日元 JPY",
    "🇬🇧 英镑 GBP",
    "🇹🇼 新台币 TWD",
    "🇸🇬 新加坡元 SGD",
]

CATEGORIES = [
    "🍜 吃饭",
    "☕ 咖啡/奶茶",
    "🚇 交通",
    "🥬 买菜入库（跳转填详情）",
    "👕 洗衣",
    "❄️ 空调",
    "🧴 日用品",
    "📅 月度支出",
    "📱 通讯费",
    "🛋️ 家具电器",
    "🎮 爱好/模型",
    "💳 八达通充值",
    "📦 其他基础",
    "📦 其他专项",
]


def make_uuid() -> str:
    return str(uuid.uuid4()).upper()


def ref(output_uuid: str, output_name: str, extra: dict | None = None) -> dict:
    val = {
        "OutputName": output_name,
        "OutputUUID": output_uuid,
        "Type": "ActionOutput",
    }
    if extra:
        val.update(extra)
    return val


def token_string(*parts: str | dict) -> dict:
    """Build WFTextTokenString with \ufffc object-replacement placeholders."""
    text_buf: list[str] = []
    attachments: dict[str, dict] = {}
    pos = 0
    for part in parts:
        if isinstance(part, str):
            text_buf.append(part)
            pos += len(part)
        else:
            text_buf.append("\ufffc")
            attachments[f"{{{pos}, 1}}"] = part
            pos += 1
    return {
        "Value": {
            "attachmentsByRange": attachments,
            "string": "".join(text_buf),
        },
        "WFSerializationType": "WFTextTokenString",
    }


def token_attachment(ref_dict: dict) -> dict:
    return {
        "Value": ref_dict,
        "WFSerializationType": "WFTextTokenAttachment",
    }


def build() -> Path:
    u_worker_url = make_uuid()
    u_token = make_uuid()
    u_screenshot = make_uuid()
    u_ocr = make_uuid()
    u_matches = make_uuid()
    u_first_match = make_uuid()
    u_clean_amt = make_uuid()
    u_ask_amt = make_uuid()
    u_cur_list = make_uuid()
    u_chosen_cur = make_uuid()
    u_cat_list = make_uuid()
    u_chosen_cat = make_uuid()
    u_cond_group = make_uuid()
    u_encoded_cur = make_uuid()
    u_encoded_ocr = make_uuid()
    u_grocery_url = make_uuid()
    u_inbox_url = make_uuid()
    u_post_resp = make_uuid()
    u_msg = make_uuid()

    actions = [
        # 0: Comment
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.comment",
            "WFWorkflowActionParameters": {
                "UUID": make_uuid(),
                "WFCommentActionText": COMMENT,
            },
        },
        # 1: Worker Base URL (import question 0)
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.gettext",
            "WFWorkflowActionParameters": {
                "UUID": u_worker_url,
                "WFTextActionText": "https://zhangben-quick-inbox.你的子域.workers.dev",
            },
        },
        # 2: Bearer Token (import question 1)
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.gettext",
            "WFWorkflowActionParameters": {
                "UUID": u_token,
                "WFTextActionText": "在这里填入你的INBOX_TOKEN",
            },
        },
        # 3: Take Screenshot (in-memory, does not save to Photos)
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.takescreenshot",
            "WFWorkflowActionParameters": {
                "UUID": u_screenshot,
            },
        },
        # 4: Extract Text from Image (Apple Vision offline OCR)
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.extracttextfromimage",
            "WFWorkflowActionParameters": {
                "AppIntentDescriptor": {
                    "ActionRequiresAppInstallation": True,
                    "AppIntentIdentifier": "extracttextfromimage",
                    "BundleIdentifier": "com.apple.VisionAppIntents",
                    "Name": "VisionAppIntents",
                    "TeamIdentifier": "0000000000",
                },
                "UUID": u_ocr,
                "imageFile": token_attachment(ref(u_screenshot, "Screenshot")),
            },
        },
        # 5: Regex match money amounts across 9 currencies
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.text.match",
            "WFWorkflowActionParameters": {
                "UUID": u_matches,
                "WFMatchTextPattern": r"(?:MOP\$?|HK\$|HKD|NT\$|TWD|US\$|USD|S\$|SGD|RMB|CNY|EUR|GBP|JPY|￥|¥|\$|€|£|-)\s*[0-9]{1,6}(?:\.[0-9]{1,2})?|[0-9]{1,6}\.[0-9]{2}",
                "text": token_string(ref(u_ocr, "Extracted Text")),
            },
        },
        # 6: First matched amount
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.getitemfromlist",
            "WFWorkflowActionParameters": {
                "UUID": u_first_match,
                "WFInput": token_attachment(ref(u_matches, "Matches")),
                "WFItemSpecifier": "First Item",
            },
        },
        # 7: Strip currency symbols / dashes / spaces
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.text.replace",
            "WFWorkflowActionParameters": {
                "UUID": u_clean_amt,
                "WFReplaceTextFind": r"[^0-9.]",
                "WFReplaceTextRegularExpression": True,
                "WFReplaceTextReplace": "",
                "WFInput": token_string(ref(u_first_match, "Item from List")),
            },
        },
        # 8: Ask for Input (Number) prefilled with recognized amount
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.ask",
            "WFWorkflowActionParameters": {
                "UUID": u_ask_amt,
                "WFAskActionDefaultAnswerNumber": token_string(ref(u_clean_amt, "Updated Text")),
                "WFAskActionPrompt": "确认消费金额（可修改）",
                "WFInputType": "Number",
            },
        },
        # 9: Currency list
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.list",
            "WFWorkflowActionParameters": {
                "UUID": u_cur_list,
                "WFItems": CURRENCIES,
            },
        },
        # 10: Choose currency
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.choosefromlist",
            "WFWorkflowActionParameters": {
                "UUID": u_chosen_cur,
                "WFChooseFromListActionPrompt": "选择币种（默认自动识别）",
                "WFInput": token_attachment(ref(u_cur_list, "List")),
            },
        },
        # 11: Category list
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.list",
            "WFWorkflowActionParameters": {
                "UUID": u_cat_list,
                "WFItems": CATEGORIES,
            },
        },
        # 12: Choose category
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.choosefromlist",
            "WFWorkflowActionParameters": {
                "UUID": u_chosen_cat,
                "WFChooseFromListActionPrompt": "选择消费类别",
                "WFInput": token_attachment(ref(u_cat_list, "List")),
            },
        },
        # 13: Conditional start — if chosen category contains "买菜"
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.conditional",
            "WFWorkflowActionParameters": {
                "GroupingIdentifier": u_cond_group,
                "WFCondition": 99,  # Contains
                "WFConditionalActionString": "买菜",
                "WFControlFlowMode": 0,
                "WFInput": {
                    "Type": "Variable",
                    "Variable": token_attachment(ref(u_chosen_cat, "Chosen Item")),
                },
            },
        },
        # 14 (True branch): URL Encode chosen currency
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.urlencode",
            "WFWorkflowActionParameters": {
                "UUID": u_encoded_cur,
                "WFEncodeMode": "Encode",
                "WFInput": token_string(ref(u_chosen_cur, "Chosen Item")),
            },
        },
        # 15 (True branch): URL Encode OCR text
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.urlencode",
            "WFWorkflowActionParameters": {
                "UUID": u_encoded_ocr,
                "WFEncodeMode": "Encode",
                "WFInput": token_string(ref(u_ocr, "Extracted Text")),
            },
        },
        # 16 (True branch): Build grocery deep-link URL
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.url",
            "WFWorkflowActionParameters": {
                "UUID": u_grocery_url,
                "WFURLActionURL": token_string(
                    GROCERY_BASE,
                    ref(u_ask_amt, "Provided Input"),
                    "&currency=",
                    ref(u_encoded_cur, "URL Encoded Text"),
                    "&text=",
                    ref(u_encoded_ocr, "URL Encoded Text"),
                ),
            },
        },
        # 17 (True branch): Open URL to fill grocery details in web app
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.openurl",
            "WFWorkflowActionParameters": {
                "UUID": make_uuid(),
                "WFInput": token_attachment(ref(u_grocery_url, "URL")),
            },
        },
        # 18: Conditional Otherwise
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.conditional",
            "WFWorkflowActionParameters": {
                "GroupingIdentifier": u_cond_group,
                "WFControlFlowMode": 1,
            },
        },
        # 19 (False branch): Build Worker /inbox URL
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.url",
            "WFWorkflowActionParameters": {
                "UUID": u_inbox_url,
                "WFURLActionURL": token_string(ref(u_worker_url, "Text"), "/inbox"),
            },
        },
        # 20 (False branch): POST JSON to Worker /inbox
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.downloadurl",
            "WFWorkflowActionParameters": {
                "UUID": u_post_resp,
                "WFHTTPBodyType": "JSON",
                "WFHTTPMethod": "POST",
                "WFURL": token_string(ref(u_inbox_url, "URL")),
                "WFHTTPHeaders": {
                    "Value": {
                        "WFDictionaryFieldValueItems": [
                            {
                                "WFItemType": 0,
                                "WFKey": token_string("Authorization"),
                                "WFValue": token_string("Bearer ", ref(u_token, "Text")),
                            }
                        ]
                    },
                    "WFSerializationType": "WFDictionaryFieldValue",
                },
                "WFJSONValues": {
                    "Value": {
                        "WFDictionaryFieldValueItems": [
                            {
                                "WFItemType": 0,
                                "WFKey": token_string("amount"),
                                "WFValue": token_string(ref(u_ask_amt, "Provided Input")),
                            },
                            {
                                "WFItemType": 0,
                                "WFKey": token_string("currency"),
                                "WFValue": token_string(ref(u_chosen_cur, "Chosen Item")),
                            },
                            {
                                "WFItemType": 0,
                                "WFKey": token_string("category"),
                                "WFValue": token_string(ref(u_chosen_cat, "Chosen Item")),
                            },
                            {
                                "WFItemType": 0,
                                "WFKey": token_string("rawText"),
                                "WFValue": token_string(ref(u_ocr, "Extracted Text")),
                            },
                        ]
                    },
                    "WFSerializationType": "WFDictionaryFieldValue",
                },
            },
        },
        # 21 (False branch): Extract "message" from JSON response
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.getvalueforkey",
            "WFWorkflowActionParameters": {
                "UUID": u_msg,
                "WFDictionaryKey": "message",
                "WFInput": token_attachment(ref(u_post_resp, "Contents of URL")),
            },
        },
        # 22 (False branch): Show notification
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.notification",
            "WFWorkflowActionParameters": {
                "UUID": make_uuid(),
                "WFNotificationActionBody": token_string(ref(u_msg, "Dictionary Value")),
                "WFNotificationActionSound": False,
                "WFNotificationActionTitle": "账本已入账",
            },
        },
        # 23: Conditional End If
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.conditional",
            "WFWorkflowActionParameters": {
                "GroupingIdentifier": u_cond_group,
                "WFControlFlowMode": 2,
            },
        },
    ]

    shortcut = {
        "WFQuickActionSurfaces": [],
        "WFWorkflowActions": actions,
        "WFWorkflowClientVersion": "4018.0.4",
        "WFWorkflowHasOutputFallback": False,
        "WFWorkflowHasShortcutInputVariables": False,
        "WFWorkflowIcon": {
            "WFWorkflowIconGlyphNumber": 61440,
            "WFWorkflowIconStartColor": 431817727,
        },
        "WFWorkflowImportQuestions": [
            {
                "ActionIndex": 1,
                "Category": "Parameter",
                "DefaultValue": "https://zhangben-quick-inbox.你的子域.workers.dev",
                "ParameterKey": "WFTextActionText",
                "Text": "填入你部署好的 Cloudflare Worker 地址（末尾不要加斜杠）",
            },
            {
                "ActionIndex": 2,
                "Category": "Parameter",
                "DefaultValue": "",
                "ParameterKey": "WFTextActionText",
                "Text": "填入你在 Worker 设置的 INBOX_TOKEN 密钥",
            },
        ],
        "WFWorkflowInputContentItemClasses": [],
        "WFWorkflowMinimumClientVersion": 900,
        "WFWorkflowMinimumClientVersionString": "900",
        "WFWorkflowOutputContentItemClasses": [],
        "WFWorkflowTypes": [],
    }

    out_path = HERE / "账本截屏快记.shortcut"
    with out_path.open("wb") as f:
        plistlib.dump(shortcut, f, fmt=plistlib.FMT_BINARY)
    print(f"wrote {out_path} ({len(actions)} actions, unsigned)")
    return out_path


if __name__ == "__main__":
    build()
