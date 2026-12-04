export const PAY_SCOPE_SHAPE = /^[A-Za-z0-9_-]{22}$/

export const validPayScope = (value: unknown): value is string => typeof value === 'string' && PAY_SCOPE_SHAPE.test(value)
