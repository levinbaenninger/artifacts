import * as Domain from "@alchemy.run/domain"
import { Schema } from "effect"

export class ContentTooLarge extends Domain.Rejection(
  "ContentTooLarge",
  { maxBytes: Schema.Int, actualBytes: Schema.Int },
  { httpApiStatus: 413 },
) {}
