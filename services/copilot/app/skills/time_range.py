"""业务日期解析：只信任本轮文本，返回包含起止日期的范围。"""

from __future__ import annotations

import re
from calendar import monthrange
from datetime import date, timedelta


def parse_business_range(text: str, today: date) -> tuple[date, date] | None:
    """滚动天/周与自然月按各自边界解析；不把模糊的“近期”猜成三十天。"""
    dates = re.findall(r"\b\d{4}-\d{2}-\d{2}\b", text)
    if dates:
        if len(dates) != 2:
            return None
        try:
            start, end = (date.fromisoformat(value) for value in dates)
        except ValueError:
            return None
        return (start, end) if start <= end and (end - start).days <= 366 else None
    if "上个月" in text:
        end = today.replace(day=1) - timedelta(days=1)
        return end.replace(day=1), end
    if re.search(r"(?:近|最近|过去)\s*(?:一|1)\s*个?月", text):
        month = today.month - 1 or 12
        year = today.year - int(today.month == 1)
        return date(year, month, min(today.day, monthrange(year, month)[1])), today
    weeks = re.search(r"(?:过去|最近|近)\s*(\d{1,2}|四|一)\s*(?:周|个星期|weeks?)", text, re.I)
    if weeks:
        raw = weeks.group(1)
        count = int(raw) if raw.isdigit() else {"一": 1, "四": 4}[raw]
        return (today - timedelta(days=count * 7 - 1), today) if 1 <= count <= 52 else None
    days = re.search(r"(?:最近|近|近期|过去|last)?\s*(\d{1,3})\s*(?:天|日|days?|d)(?![A-Za-z0-9])", text, re.I)
    if days:
        count = int(days.group(1))
        return (today - timedelta(days=count - 1), today) if 1 <= count <= 366 else None
    return None
