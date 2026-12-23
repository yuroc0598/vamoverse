def reg_days_sql(reg: str = "r", option: str = "o") -> str:
    return f"COALESCE({reg}.day_ids, {option}.day_ids)"
