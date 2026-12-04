export const regDaysSql = (reg = 'r', option = 'o') => `COALESCE(${reg}.day_ids, ${option}.day_ids)`
