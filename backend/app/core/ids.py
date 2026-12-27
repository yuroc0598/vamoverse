from itertools import count
from time import time_ns
from typing import Literal
from uuid import uuid4

type IdPrefix = Literal[
    "usr",
    "ply",
    "pro",
    "crt",
    "off",
    "ses",
    "bkg",
    "pay",
    "pkg",
    "pkp",
    "csn",
    "inv",
    "cnv",
    "ntf",
    "asm",
    "act",
    "ath",
    "aus",
    "dev",
    "cer",
    "prm",
    "rfd",
    "evt",
    "evd",
    "eho",
    "eop",
    "ewv",
    "reg",
    "erc",
    "mat",
    "orc",
    "clc",
    "ord",
    "rpt",
    "grp",
    "lvl",
    "pho",
    "crq",
    "blk",
    "avr",
    "avo",
    "gan",
    "gpn",
    "sop",
    "pcn",
    "spm",
    "chg",
    "mdt",
    "pur",
    "lrq",
    "bc",
    "sti",
    "tdp",
]


_written = count(time_ns())


def new_id(prefix: IdPrefix) -> str:
    return f"{prefix}_{uuid4().hex}"


def next_message_id() -> str:
    return f"msg_{next(_written):016x}{uuid4().hex[:16]}"
