# -*- coding: utf-8 -*-
# @Time    : 2026-12-10 11:51:49
# @Author  : yangyuexiong
# @File    : enums.py

from enum import StrEnum


class UserStatus(StrEnum):
    normal = "正常"
    disable = "禁用"


class Environment(StrEnum):
    DEVELOPMENT = "development"
    TEST = "test"
    STAGING = "staging"
    PRODUCTION = "production"


class TriggerType(StrEnum):
    date = "date"
    interval = "interval"
    cron = "cron"


class LoginType(StrEnum):
    single = "single"
    many = "many"
