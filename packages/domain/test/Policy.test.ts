import { describe, expect, it } from "vite-plus/test"
import { UserId, type Visibility } from "../src/Api.ts"
import { canEdit, canView, isOwner, type Viewer } from "../src/Policy.ts"

const owner = UserId.make("owner")
const viewers: Record<string, Viewer> = {
  owner: { _tag: "User", id: owner },
  other: { _tag: "User", id: UserId.make("other") },
  anonymous: { _tag: "Anonymous" },
}

// visibility × viewer → [isOwner, canView, canEdit]
const table: ReadonlyArray<readonly [Visibility, keyof typeof viewers, boolean, boolean, boolean]> = [
  ["private", "owner", true, true, true],
  ["private", "other", false, false, false],
  ["private", "anonymous", false, false, false],
  ["link", "owner", true, true, true],
  ["link", "other", false, true, false],
  ["link", "anonymous", false, true, false],
]

describe("Policy", () => {
  it.each(table)("%s artifact, %s viewer", (visibility, viewer, owns, view, edit) => {
    const artifact = { ownerId: owner, visibility }
    const v = viewers[viewer]!
    expect([isOwner(artifact, v), canView(artifact, v), canEdit(artifact, v)]).toEqual([owns, view, edit])
  })
})
