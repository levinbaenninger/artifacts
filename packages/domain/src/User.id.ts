import { Schema } from "effect"

export const UserId = Schema.String.check(Schema.isMinLength(1)).pipe(Schema.brand("UserId"))
export type UserId = typeof UserId.Type
