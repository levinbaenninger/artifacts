import { Schema } from "effect"

export const ArtifactId = Schema.String.check(Schema.isPattern(/^[a-z0-9]{16}$/)).pipe(Schema.brand("ArtifactId"))
export type ArtifactId = typeof ArtifactId.Type
