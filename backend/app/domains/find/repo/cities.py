def city_key_sql(col: str) -> str:
    return f"lower(regexp_replace(regexp_replace(btrim({col}), '(\\s*,\\s*(ca|calif\\.?|california|usa|us|united states))+$', '', 'i'), '\\s+', ' ', 'g'))"
