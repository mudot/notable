import { Node, mergeAttributes } from "@tiptap/core";

function isValidUserId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function safeText(value: unknown, fallback: string, limit: number) {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, limit) : fallback;
}

export const MentionUser = Node.create({
  name: "userMention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      userId: {
        default: null,
        parseHTML: element => {
          const raw = element.getAttribute("data-user-mention-id");
          const id = raw === null ? null : Number(raw);
          return isValidUserId(id) ? id : null;
        },
        renderHTML: attrs => isValidUserId(attrs.userId) ? { "data-user-mention-id": String(attrs.userId) } : {},
      },
      name: {
        default: "",
        parseHTML: element => element.getAttribute("data-user-name") ?? "",
        renderHTML: attrs => ({ "data-user-name": safeText(attrs.name, "Pessoa", 160) }),
      },
      email: {
        default: "",
        parseHTML: element => element.getAttribute("data-user-email") ?? "",
        renderHTML: attrs => ({ "data-user-email": safeText(attrs.email, "", 320) }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-user-mention-id]" }];
  },
  renderHTML({ HTMLAttributes }) {
    const label = safeText(HTMLAttributes["data-user-name"], HTMLAttributes["data-user-email"] || "Pessoa", 160);
    return ["span", mergeAttributes(HTMLAttributes, { class: "user-mention-chip" }), `@${label}`];
  },
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement("span");
      dom.className = "user-mention-chip";
      dom.contentEditable = "false";
      dom.setAttribute("role", "group");

      const label = document.createElement("strong");
      dom.append(label);

      const updateDom = (currentNode: typeof node) => {
        const id: unknown = currentNode.attrs.userId;
        const name = safeText(currentNode.attrs.name, "Pessoa", 160);
        const email = safeText(currentNode.attrs.email, "", 320);
        const display = name === "Pessoa" && email ? email : name;
        label.textContent = `@${display}`;
        dom.setAttribute("aria-label", email ? `Pessoa mencionada: ${name}, ${email}` : `Pessoa mencionada: ${name}`);
        dom.setAttribute("data-user-name", name);
        if (email) dom.setAttribute("data-user-email", email);
        else dom.removeAttribute("data-user-email");
        if (isValidUserId(id)) dom.setAttribute("data-user-mention-id", String(id));
        else dom.removeAttribute("data-user-mention-id");
        if (email) dom.title = email;
        else dom.removeAttribute("title");
      };
      updateDom(node);

      return {
        dom,
        update(nextNode) {
          if (nextNode.type !== node.type) return false;
          updateDom(nextNode);
          return true;
        },
        selectNode() { dom.classList.add("ProseMirror-selectednode"); },
        deselectNode() { dom.classList.remove("ProseMirror-selectednode"); },
        ignoreMutation() { return true; },
      };
    };
  },
});
