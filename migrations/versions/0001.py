# -*- coding: utf-8 -*-
# @Time    : 2026-12-10 11:51:49
# @Author  : yangyuexiong
# @File    : 0001.py

"初始化示例表"

from alembic import op
import sqlalchemy as sa


revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    """应用本次结构变更。"""
    op.create_table(
        "admin",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False, comment="主键 ID"),
        sa.Column("username", sa.String(length=255), nullable=True, comment="用户名"),
        sa.Column("password", sa.String(length=255), nullable=False, comment="密码"),
        sa.Column("nickname", sa.String(length=128), nullable=True, comment="昵称"),
        sa.Column("phone", sa.String(length=64), nullable=True, comment="手机号"),
        sa.Column("mail", sa.String(length=256), nullable=True, comment="邮箱"),
        sa.Column("code", sa.String(length=64), nullable=True, comment="用户编号"),
        sa.Column("seat", sa.String(length=64), nullable=True, comment="座位编号"),
        sa.Column("department", sa.String(length=64), nullable=True, comment="部门"),
        sa.Column("position", sa.String(length=64), nullable=True, comment="职位"),
        sa.Column("superior", sa.String(length=64), nullable=True, comment="上级"),
        sa.Column("login_type", sa.String(length=64), nullable=True, comment="登录类型:single;many"),
        sa.Column("is_tourist", sa.Integer(), nullable=False, comment="0-游客账户;1-非游客账户"),
        sa.Column("creator", sa.String(length=32), nullable=True, comment="创建人"),
        sa.Column("creator_id", sa.BigInteger(), nullable=True, comment="创建人id"),
        sa.Column("modifier", sa.String(length=32), nullable=True, comment="更新人"),
        sa.Column("modifier_id", sa.BigInteger(), nullable=True, comment="更新人id"),
        sa.Column("remark", sa.String(length=255), nullable=True, comment="备注"),
        sa.Column("create_time", sa.DateTime(timezone=True), nullable=False, comment="创建时间"),
        sa.Column("update_time", sa.DateTime(timezone=True), nullable=False, comment="更新时间"),
        sa.Column("create_timestamp", sa.BigInteger(), nullable=False, comment="创建时间戳"),
        sa.Column("update_timestamp", sa.BigInteger(), nullable=False, comment="更新时间戳"),
        sa.Column("is_deleted", sa.BigInteger(), nullable=True, comment="逻辑删除标识"),
        sa.Column("status", sa.BigInteger(), nullable=True, comment="状态(通用字段)"),
        sa.PrimaryKeyConstraint("id"),
        comment="用户表",
    )
    op.create_table(
        "aps_tasks",
        sa.Column("id", sa.Integer(), autoincrement=True, nullable=False, comment="主键 ID"),
        sa.Column("task_id", sa.String(length=64), nullable=False, comment="任务id"),
        sa.Column("trigger_type", sa.String(length=16), nullable=False, comment="触发器类型:date;interval;cron"),
        sa.Column("trigger_param", sa.JSON(), nullable=False, comment="触发器参数"),
        sa.Column("task_function_name", sa.String(length=255), nullable=True, comment="任务函数名称"),
        sa.Column("task_function_args", sa.JSON(), nullable=False, comment="任务参数:args"),
        sa.Column("task_function_kwargs", sa.JSON(), nullable=False, comment="任务参数:kwargs"),
        sa.Column("create_time", sa.DateTime(timezone=True), nullable=False, comment="创建时间"),
        sa.Column("update_time", sa.DateTime(timezone=True), nullable=False, comment="更新时间"),
        sa.Column("create_timestamp", sa.BigInteger(), nullable=False, comment="创建时间戳"),
        sa.Column("update_timestamp", sa.BigInteger(), nullable=False, comment="更新时间戳"),
        sa.Column("is_deleted", sa.BigInteger(), nullable=True, comment="逻辑删除标识"),
        sa.Column("status", sa.BigInteger(), nullable=True, comment="状态(通用字段)"),
        sa.PrimaryKeyConstraint("id"),
        comment="定时任务表",
    )


def downgrade() -> None:
    """回退本次结构变更。"""
    op.drop_table("aps_tasks")
    op.drop_table("admin")
