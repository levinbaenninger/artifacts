import type { Artifact, UserId } from "./Api.ts"

export type Viewer = { readonly _tag: "Anonymous" } | { readonly _tag: "User"; readonly id: UserId }
type Subject = Pick<Artifact, "ownerId" | "visibility">

export const isOwner = (a: Subject, v: Viewer): boolean => v._tag === "User" && v.id === a.ownerId
/** May read title, kind and content. */
export const canView = (a: Subject, v: Viewer): boolean => isOwner(a, v) || a.visibility === "link"
/** May publish versions, rename, change visibility, delete, and see history. */
export const canEdit = (a: Subject, v: Viewer): boolean => isOwner(a, v)
