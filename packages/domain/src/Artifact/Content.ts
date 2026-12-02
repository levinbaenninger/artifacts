import { Schema } from "effect"

export const Version = Schema.Int.check(Schema.isGreaterThan(0)).pipe(Schema.brand("Version"))
export type Version = typeof Version.Type
export const Sha256 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)).pipe(Schema.brand("Sha256"))
export type Sha256 = typeof Sha256.Type
export const Kind = Schema.Literals(["html", "markdown"])
export type Kind = typeof Kind.Type
export const Visibility = Schema.Literals(["private", "link"])
export type Visibility = typeof Visibility.Type

/** The most bytes one version may hold. */
export const MAX_CONTENT_BYTES = 5 * 1024 * 1024
export const Title = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200))
export const Source = Schema.String.check(Schema.isMaxLength(64)) // free text: "claude-code", "codex", ...

/** Bytes already stored outside the model, named by their digest. The model never sees the bytes. */
export const Blob = { sha256: Sha256, sizeBytes: Schema.Int } as const
