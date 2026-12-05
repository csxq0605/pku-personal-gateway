"""Personal request profiles. Profiles are chosen by the authenticated key ID."""

import re


EFFORTS = ("minimal", "low", "medium", "high", "xhigh", "max")
INFERENCE_PATHS = (
    "/v1/chat/completions", "/chat/completions", "/v1/responses", "/responses",
    "/v1/messages", "/v1/messages/count_tokens",
)


def clean_profile(value):
    if not isinstance(value, dict):
        raise ValueError("配置必须为 JSON 对象")
    result = {}
    for field, limit in (("model", 200), ("context", 12), ("thinking", 12),
                         ("effort", 12), ("system_mode", 12), ("system", 24000),
                         ("prefix", 12000), ("suffix", 12000)):
        text = value.get(field, "")
        if not isinstance(text, str) or len(text) > limit:
            raise ValueError(f"{field} 必须是 {limit} 字符以内的文本")
        if text.strip():
            result[field] = text if field in ("system", "prefix", "suffix") else text.strip()
    if result.get("thinking", "") not in ("", "on", "off"):
        raise ValueError("无效的思考设置")
    if result.get("effort", "") not in ("", *EFFORTS):
        raise ValueError("无效的思考强度")
    if result.get("thinking") != "on" and result.get("effort"):
        raise ValueError("选择开启思考后才可指定强度")
    if result.get("system_mode", "") not in ("", "replace", "omit"):
        raise ValueError("无效的系统提示词设置")
    if result.get("system_mode") == "replace" and not result.get("system"):
        raise ValueError("请输入替换用的系统提示词")
    if result.get("system_mode") != "replace":
        result.pop("system", None)
    if result.get("context") and not re.fullmatch(r"[1-9][0-9]*(?:[KMkm])?", result["context"]):
        raise ValueError("上下文窗口必须为 token 数或目录中的标签")
    if result.get("model") and any(ord(c) < 32 for c in result["model"]):
        raise ValueError("模型名不能包含控制字符")
    return result


def select_profile(profiles, key_entry):
    key = (key_entry or {}).get("id")
    profile = profiles.get(key, profiles.get(""))
    return profile if isinstance(profile, dict) else {}


def apply_system(profile, system, template_system):
    mode = profile.get("system_mode")
    if mode == "replace":
        system = profile["system"]
    elif mode == "omit":
        system = ""
    elif system is None:
        system = template_system
    return "\n\n".join(text for text in (profile.get("prefix"), system, profile.get("suffix"))
                       if text)
