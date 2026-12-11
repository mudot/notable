export function extractUserMentionIds(content: unknown): number[] {
  const ids = new Set<number>();
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const node = value as Record<string, unknown>;
    if (node.type === "userMention" && node.attrs && typeof node.attrs === "object" && !Array.isArray(node.attrs)) {
      const userId = (node.attrs as Record<string, unknown>).userId;
      if (typeof userId === "number" && Number.isSafeInteger(userId) && userId > 0) ids.add(userId);
    }
    if (Array.isArray(node.content)) node.content.forEach(visit);
  };
  visit(content);
  return [...ids];
}

export function newlyMentionedUserIds(nextContent: unknown, previousContent: unknown): number[] {
  const previousIds = new Set(extractUserMentionIds(previousContent));
  return extractUserMentionIds(nextContent).filter(userId => !previousIds.has(userId));
}
