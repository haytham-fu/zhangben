#!/usr/bin/env python3
"""Build 账本截屏快记.shortcut (unsigned) using pure Python stdlib plistlib."""
from __future__ import annotations

import argparse
import plistlib
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent

COMMENT = (
    "【账本截屏快记】一键智能版\n"
    "\n"
    "1. 建议绑定到：iPhone 设置 → 辅助功能 → 触控 → 轻点背面（两下/三下）\n"
    "   或 操作按钮 / 控制中心。\n"
    "2. 流程：内存截屏 → Apple 离线 OCR → 云端智能识别金额与币种（支持 HKD/MOP/RMB 等）→ 仅弹出一次类别选择，点选即后台静默入账！\n"
    "3. 若想微调金额或币种，在列表里点「✏️ 修改金额或币种」即可。\n"
    "4. 如需彻底告别反复弹窗，请在 iPhone「设置 → App → 快捷指令 → 高级」开启「允许共享大量数据」，首次弹窗点「始终允许」。"
)

CURRENCIES = [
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
    "🍪 零食",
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

CATEGORIES_WITH_EDIT = ["✏️ 修改金额或币种", *CATEGORIES]


def make_uuid() -> str:
    return str(uuid.uuid4()).upper()


def ref(output_uuid: str, output_name: str, coerce_text: bool = False) -> dict:
    d: dict = {
        "OutputName": output_name,
        "OutputUUID": output_uuid,
        "Type": "ActionOutput",
    }
    if coerce_text:
        d["Aggrandizements"] = [
            {
                "CoercionItemClass": "WFStringContentItem",
                "Type": "WFCoercionVariableAggrandizement",
            }
        ]
    return d


def var_ref(name: str, coerce_text: bool = False) -> dict:
    d: dict = {
        "Type": "Variable",
        "VariableName": name,
    }
    if coerce_text:
        d["Aggrandizements"] = [
            {
                "CoercionItemClass": "WFStringContentItem",
                "Type": "WFCoercionVariableAggrandizement",
            }
        ]
    return d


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


def set_var_action(name: str, val_ref: dict) -> dict:
    return {
        "WFWorkflowActionIdentifier": "is.workflow.actions.setvariable",
        "WFWorkflowActionParameters": {
            "UUID": make_uuid(),
            "WFInput": token_attachment(val_ref),
            "WFVariableName": name,
        },
    }


def get_dict_key_action(out_uuid: str, dict_uuid: str, dict_output_name: str, key: str) -> dict:
    return {
        "WFWorkflowActionIdentifier": "is.workflow.actions.getvalueforkey",
        "WFWorkflowActionParameters": {
            "UUID": out_uuid,
            "WFDictionaryKey": key,
            "WFInput": token_attachment(ref(dict_uuid, dict_output_name)),
        },
    }


def build(
    output_path: Path | None = None,
    worker_url: str | None = None,
    token: str | None = None,
) -> Path:
    static_mode = bool(worker_url and token)
    base_url = worker_url.rstrip("/") if worker_url else ""

    u_worker_url = make_uuid()
    u_token = make_uuid()
    u_screenshot = make_uuid()
    u_ocr = make_uuid()
    u_ocr_text = make_uuid()
    u_parse_url = make_uuid()
    u_parse_resp = make_uuid()
    u_parse_dict = make_uuid()
    u_parsed_status = make_uuid()
    u_parsed_amt = make_uuid()
    u_parsed_cur = make_uuid()
    u_parsed_pay = make_uuid()
    u_parsed_note = make_uuid()
    u_parsed_prompt = make_uuid()
    u_default_cat = make_uuid()
    u_status_text = make_uuid()

    u_has_amt_group = make_uuid()
    u_cat_list_1 = make_uuid()
    u_chosen_cat_1 = make_uuid()

    u_cat_text_1 = make_uuid()
    u_edit_group = make_uuid()
    u_ask_amt = make_uuid()
    u_cur_list = make_uuid()
    u_chosen_cur = make_uuid()
    u_cat_list_2 = make_uuid()
    u_chosen_cat_2 = make_uuid()

    u_cat_text_2 = make_uuid()
    u_grocery_group = make_uuid()
    u_gsess_url = make_uuid()
    u_gsess_resp = make_uuid()
    u_gsess_dict = make_uuid()
    u_grocery_url = make_uuid()
    u_inbox_url = make_uuid()
    u_post_resp = make_uuid()
    u_post_dict = make_uuid()
    u_msg = make_uuid()

    actions: list[dict] = [
        # 0: Comment
        {
            "WFWorkflowActionIdentifier": "is.workflow.actions.comment",
            "WFWorkflowActionParameters": {
                "UUID": make_uuid(),
                "WFCommentActionText": COMMENT,
            },
        },
    ]

    if not static_mode:
        actions.extend(
            [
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
            ]
        )

    parse_url_val = (
        f"{base_url}/parse"
        if static_mode
        else token_string(ref(u_parse_url, "URL"))
    )
    gsess_url_val = (
        f"{base_url}/grocery-session"
        if static_mode
        else token_string(ref(u_gsess_url, "URL"))
    )
    inbox_url_val = (
        f"{base_url}/inbox"
        if static_mode
        else token_string(ref(u_inbox_url, "URL"))
    )
    auth_header_token = (
        token_string(f"Bearer {token}")
        if static_mode
        else token_string("Bearer ", ref(u_token, "Text"))
    )
    body_token_val = (
        token_string(token)
        if static_mode
        else token_string(ref(u_token, "Text"))
    )

    actions.extend(
        [
            # Take Screenshot (in-memory, does not save to Photos)
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.takescreenshot",
                "WFWorkflowActionParameters": {
                    "UUID": u_screenshot,
                },
            },
            # Extract Text from Image (WorkflowKit native OCR via WFImage)
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.extracttextfromimage",
                "WFWorkflowActionParameters": {
                    "UUID": u_ocr,
                    "WFImage": token_attachment(ref(u_screenshot, "Screenshot")),
                },
            },
            # Combine recognized lines into a single string
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.text.combine",
                "WFWorkflowActionParameters": {
                    "UUID": u_ocr_text,
                    "WFTextSeparator": "New Lines",
                    "text": token_attachment(ref(u_ocr, "Text from Image")),
                },
            },
        ]
    )

    if not static_mode:
        actions.append(
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.url",
                "WFWorkflowActionParameters": {
                    "UUID": u_parse_url,
                    "WFURLActionURL": token_string(ref(u_worker_url, "Text"), "/parse"),
                },
            }
        )

    actions.extend(
        [
            # POST /parse to extract amount, currency, paymentMethod, note & prompt
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.downloadurl",
                "WFWorkflowActionParameters": {
                    "ShowHeaders": True,
                    "UUID": u_parse_resp,
                    "WFHTTPBodyType": "JSON",
                    "WFHTTPMethod": "POST",
                    "WFURL": parse_url_val,
                    "WFHTTPHeaders": {
                        "Value": {
                            "WFDictionaryFieldValueItems": [
                                {
                                    "WFItemType": 0,
                                    "WFKey": token_string("Authorization"),
                                    "WFValue": auth_header_token,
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
                                    "WFKey": token_string("token"),
                                    "WFValue": body_token_val,
                                },
                                {
                                    "WFItemType": 0,
                                    "WFKey": token_string("rawText"),
                                    "WFValue": token_string(ref(u_ocr_text, "Combined Text")),
                                },
                            ]
                        },
                        "WFSerializationType": "WFDictionaryFieldValue",
                    },
                },
            },
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.detect.dictionary",
                "WFWorkflowActionParameters": {
                    "UUID": u_parse_dict,
                    "WFInput": token_attachment(ref(u_parse_resp, "Contents of URL")),
                },
            },
            get_dict_key_action(u_parsed_status, u_parse_dict, "Dictionary", "status"),
            get_dict_key_action(u_parsed_amt, u_parse_dict, "Dictionary", "amount"),
            get_dict_key_action(u_parsed_cur, u_parse_dict, "Dictionary", "currency"),
            get_dict_key_action(u_parsed_pay, u_parse_dict, "Dictionary", "paymentMethod"),
            get_dict_key_action(u_parsed_note, u_parse_dict, "Dictionary", "note"),
            get_dict_key_action(u_parsed_prompt, u_parse_dict, "Dictionary", "prompt"),
            set_var_action("amt", ref(u_parsed_amt, "Dictionary Value")),
            set_var_action("cur", ref(u_parsed_cur, "Dictionary Value")),
            # Default cat to edit sentinel in case amount is empty
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.gettext",
                "WFWorkflowActionParameters": {
                    "UUID": u_default_cat,
                    "WFTextActionText": "✏️ 修改金额或币种",
                },
            },
            set_var_action("cat", ref(u_default_cat, "Text")),
            # Coerce status dictionary value to explicit Text so WFCondition 99 (Contains) validates cleanly
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.gettext",
                "WFWorkflowActionParameters": {
                    "UUID": u_status_text,
                    "WFTextActionText": token_string(ref(u_parsed_status, "Dictionary Value")),
                },
            },
            # If status == "ok": 1-tap category picker showing recognized amount & currency
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.conditional",
                "WFWorkflowActionParameters": {
                    "GroupingIdentifier": u_has_amt_group,
                    "WFCondition": 99,  # Contains
                    "WFConditionalActionString": "ok",
                    "WFControlFlowMode": 0,
                    "WFInput": {
                        "Type": "Variable",
                        "Variable": token_attachment(ref(u_status_text, "Text", coerce_text=True)),
                    },
                },
            },
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.list",
                "WFWorkflowActionParameters": {
                    "UUID": u_cat_list_1,
                    "WFItems": CATEGORIES_WITH_EDIT,
                },
            },
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.choosefromlist",
                "WFWorkflowActionParameters": {
                    "UUID": u_chosen_cat_1,
                    "WFChooseFromListActionPrompt": token_string(
                        ref(u_parsed_prompt, "Dictionary Value")
                    ),
                    "WFInput": token_attachment(ref(u_cat_list_1, "List")),
                },
            },
            set_var_action("cat", ref(u_chosen_cat_1, "Chosen Item")),
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.conditional",
                "WFWorkflowActionParameters": {
                    "GroupingIdentifier": u_has_amt_group,
                    "WFControlFlowMode": 2,
                },
            },
            # Coerce cat variable to explicit Text before Contains "修改"
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.gettext",
                "WFWorkflowActionParameters": {
                    "UUID": u_cat_text_1,
                    "WFTextActionText": token_string(var_ref("cat")),
                },
            },
            # If cat contains "修改" (user requested edit OR amount was empty): ask amount, currency & category
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.conditional",
                "WFWorkflowActionParameters": {
                    "GroupingIdentifier": u_edit_group,
                    "WFCondition": 99,  # Contains
                    "WFConditionalActionString": "修改",
                    "WFControlFlowMode": 0,
                    "WFInput": {
                        "Type": "Variable",
                        "Variable": token_attachment(ref(u_cat_text_1, "Text", coerce_text=True)),
                    },
                },
            },
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.ask",
                "WFWorkflowActionParameters": {
                    "UUID": u_ask_amt,
                    "WFAskActionDefaultAnswer": token_string(var_ref("amt")),
                    "WFAskActionPrompt": "确认或输入消费金额（如 38.50）",
                    "WFInputType": "Text",
                },
            },
            set_var_action("amt", ref(u_ask_amt, "Provided Input")),
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.list",
                "WFWorkflowActionParameters": {
                    "UUID": u_cur_list,
                    "WFItems": CURRENCIES,
                },
            },
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.choosefromlist",
                "WFWorkflowActionParameters": {
                    "UUID": u_chosen_cur,
                    "WFChooseFromListActionPrompt": "选择币种",
                    "WFInput": token_attachment(ref(u_cur_list, "List")),
                },
            },
            set_var_action("cur", ref(u_chosen_cur, "Chosen Item")),
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.list",
                "WFWorkflowActionParameters": {
                    "UUID": u_cat_list_2,
                    "WFItems": CATEGORIES,
                },
            },
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.choosefromlist",
                "WFWorkflowActionParameters": {
                    "UUID": u_chosen_cat_2,
                    "WFChooseFromListActionPrompt": "选择消费类别",
                    "WFInput": token_attachment(ref(u_cat_list_2, "List")),
                },
            },
            set_var_action("cat", ref(u_chosen_cat_2, "Chosen Item")),
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.conditional",
                "WFWorkflowActionParameters": {
                    "GroupingIdentifier": u_edit_group,
                    "WFControlFlowMode": 2,
                },
            },
            # Coerce cat variable to explicit Text before Contains "买菜"
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.gettext",
                "WFWorkflowActionParameters": {
                    "UUID": u_cat_text_2,
                    "WFTextActionText": token_string(var_ref("cat")),
                },
            },
            # If cat contains "买菜": create single-use relay ticket via /grocery-session & open returned URL
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.conditional",
                "WFWorkflowActionParameters": {
                    "GroupingIdentifier": u_grocery_group,
                    "WFCondition": 99,
                    "WFConditionalActionString": "买菜",
                    "WFControlFlowMode": 0,
                    "WFInput": {
                        "Type": "Variable",
                        "Variable": token_attachment(ref(u_cat_text_2, "Text", coerce_text=True)),
                    },
                },
            },
        ]
    )

    if not static_mode:
        actions.append(
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.url",
                "WFWorkflowActionParameters": {
                    "UUID": u_gsess_url,
                    "WFURLActionURL": token_string(ref(u_worker_url, "Text"), "/grocery-session"),
                },
            }
        )

    actions.extend(
        [
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.downloadurl",
                "WFWorkflowActionParameters": {
                    "ShowHeaders": True,
                    "UUID": u_gsess_resp,
                    "WFHTTPBodyType": "JSON",
                    "WFHTTPMethod": "POST",
                    "WFURL": gsess_url_val,
                    "WFHTTPHeaders": {
                        "Value": {
                            "WFDictionaryFieldValueItems": [
                                {
                                    "WFItemType": 0,
                                    "WFKey": token_string("Authorization"),
                                    "WFValue": auth_header_token,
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
                                    "WFKey": token_string("token"),
                                    "WFValue": body_token_val,
                                },
                                {
                                    "WFItemType": 0,
                                    "WFKey": token_string("amount"),
                                    "WFValue": token_string(var_ref("amt")),
                                },
                                {
                                    "WFItemType": 0,
                                    "WFKey": token_string("currency"),
                                    "WFValue": token_string(var_ref("cur")),
                                },
                                {
                                    "WFItemType": 0,
                                    "WFKey": token_string("paymentMethod"),
                                    "WFValue": token_string(
                                        ref(u_parsed_pay, "Dictionary Value")
                                    ),
                                },
                                {
                                    "WFItemType": 0,
                                    "WFKey": token_string("note"),
                                    "WFValue": token_string(
                                        ref(u_parsed_note, "Dictionary Value")
                                    ),
                                },
                            ]
                        },
                        "WFSerializationType": "WFDictionaryFieldValue",
                    },
                },
            },
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.detect.dictionary",
                "WFWorkflowActionParameters": {
                    "UUID": u_gsess_dict,
                    "WFInput": token_attachment(ref(u_gsess_resp, "Contents of URL")),
                },
            },
            get_dict_key_action(u_grocery_url, u_gsess_dict, "Dictionary", "url"),
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.openurl",
                "WFWorkflowActionParameters": {
                    "UUID": make_uuid(),
                    "WFInput": token_attachment(ref(u_grocery_url, "Dictionary Value")),
                },
            },
            # Otherwise: POST /inbox silently & show notification
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.conditional",
                "WFWorkflowActionParameters": {
                    "GroupingIdentifier": u_grocery_group,
                    "WFControlFlowMode": 1,
                },
            },
        ]
    )

    if not static_mode:
        actions.append(
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.url",
                "WFWorkflowActionParameters": {
                    "UUID": u_inbox_url,
                    "WFURLActionURL": token_string(ref(u_worker_url, "Text"), "/inbox"),
                },
            }
        )

    actions.extend(
        [
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.downloadurl",
                "WFWorkflowActionParameters": {
                    "ShowHeaders": True,
                    "UUID": u_post_resp,
                    "WFHTTPBodyType": "JSON",
                    "WFHTTPMethod": "POST",
                    "WFURL": inbox_url_val,
                    "WFHTTPHeaders": {
                        "Value": {
                            "WFDictionaryFieldValueItems": [
                                {
                                    "WFItemType": 0,
                                    "WFKey": token_string("Authorization"),
                                    "WFValue": auth_header_token,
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
                                    "WFKey": token_string("token"),
                                    "WFValue": body_token_val,
                                },
                                {
                                    "WFItemType": 0,
                                    "WFKey": token_string("amount"),
                                    "WFValue": token_string(var_ref("amt")),
                                },
                                {
                                    "WFItemType": 0,
                                    "WFKey": token_string("currency"),
                                    "WFValue": token_string(var_ref("cur")),
                                },
                                {
                                    "WFItemType": 0,
                                    "WFKey": token_string("category"),
                                    "WFValue": token_string(var_ref("cat")),
                                },
                                {
                                    "WFItemType": 0,
                                    "WFKey": token_string("paymentMethod"),
                                    "WFValue": token_string(
                                        ref(u_parsed_pay, "Dictionary Value")
                                    ),
                                },
                                {
                                    "WFItemType": 0,
                                    "WFKey": token_string("note"),
                                    "WFValue": token_string(
                                        ref(u_parsed_note, "Dictionary Value")
                                    ),
                                },
                            ]
                        },
                        "WFSerializationType": "WFDictionaryFieldValue",
                    },
                },
            },
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.detect.dictionary",
                "WFWorkflowActionParameters": {
                    "UUID": u_post_dict,
                    "WFInput": token_attachment(ref(u_post_resp, "Contents of URL")),
                },
            },
            get_dict_key_action(u_msg, u_post_dict, "Dictionary", "message"),
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.notification",
                "WFWorkflowActionParameters": {
                    "UUID": make_uuid(),
                    "WFNotificationActionBody": token_string(ref(u_msg, "Dictionary Value")),
                    "WFNotificationActionSound": False,
                    "WFNotificationActionTitle": "账本已入账",
                },
            },
            {
                "WFWorkflowActionIdentifier": "is.workflow.actions.conditional",
                "WFWorkflowActionParameters": {
                    "GroupingIdentifier": u_grocery_group,
                    "WFControlFlowMode": 2,
                },
            },
        ]
    )

    import_questions = (
        []
        if static_mode
        else [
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
        ]
    )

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
        "WFWorkflowImportQuestions": import_questions,
        "WFWorkflowInputContentItemClasses": [],
        "WFWorkflowMinimumClientVersion": 900,
        "WFWorkflowMinimumClientVersionString": "900",
        "WFWorkflowOutputContentItemClasses": [],
        "WFWorkflowTypes": [],
    }

    out_path = output_path or (HERE / "账本截屏快记.shortcut")
    with out_path.open("wb") as f:
        plistlib.dump(shortcut, f, fmt=plistlib.FMT_BINARY)
    mode_label = "static personal" if static_mode else "template"
    print(f"wrote {out_path} ({len(actions)} actions, {mode_label}, unsigned)")
    return out_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Build 账本截屏快记.shortcut")
    parser.add_argument("--worker-url", help="Bake static Worker base URL directly into network actions")
    parser.add_argument("--token", help="Bake static Bearer token directly into network actions")
    parser.add_argument("--output", help="Output .shortcut path")
    args = parser.parse_args()
    out = Path(args.output) if args.output else None
    build(output_path=out, worker_url=args.worker_url, token=args.token)


if __name__ == "__main__":
    main()
