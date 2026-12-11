import { describe, expect, it } from "vitest";
import { extractUserMentionIds, newlyMentionedUserIds } from "./taskMentions";

const doc = (...userIds: unknown[]) => ({
  type: "doc",
  content: userIds.map(userId => ({ type: "userMention", attrs: { userId } })),
});

describe("task user mentions", () => {
  it("extracts distinct positive safe user IDs from nested document content", () => {
    expect(extractUserMentionIds({
      type: "doc",
      content: [
        { type: "paragraph", content: [
          { type: "userMention", attrs: { userId: 7 } },
          { type: "userMention", attrs: { userId: 7 } },
          { type: "userMention", attrs: { userId: -1 } },
          { type: "userMention", attrs: { userId: Number.MAX_SAFE_INTEGER + 1 } },
        ] },
      ],
    })).toEqual([7]);
  });

  it("returns only recipients newly added in an edited task", () => {
    expect(newlyMentionedUserIds(doc(2, 3, 3), doc(2))).toEqual([3]);
    expect(newlyMentionedUserIds(doc(2), doc(2))).toEqual([]);
  });

  it("treats malformed documents as containing no mentions", () => {
    expect(extractUserMentionIds(null)).toEqual([]);
    expect(extractUserMentionIds({ type: "userMention", attrs: { userId: 8 } })).toEqual([8]);
  });
});
