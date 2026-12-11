import { Node, mergeAttributes } from "@tiptap/core";
import { isValidSpreadsheetId, spreadsheetMentionHref } from "@/components/spreadsheetMentionUtils";

export const MentionSpreadsheet = Node.create({
  name: "spreadsheetMention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      spreadsheetId: {
        default: null,
        parseHTML: element => {
          const raw = element.getAttribute("data-spreadsheet-id");
          const id = raw === null ? null : Number(raw);
          return isValidSpreadsheetId(id) ? id : null;
        },
        renderHTML: attrs => isValidSpreadsheetId(attrs.spreadsheetId)
          ? { "data-spreadsheet-id": String(attrs.spreadsheetId) }
          : {},
      },
      name: {
        default: "Planilha",
        parseHTML: element => element.getAttribute("data-name") ?? "Planilha",
        renderHTML: attrs => ({ "data-name": String(attrs.name || "Planilha") }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "span[data-spreadsheet-id]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["span", mergeAttributes(HTMLAttributes, { class: "spreadsheet-mention-chip" }), `▦ ${HTMLAttributes["data-name"] ?? "Planilha"}`];
  },
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement("span");
      dom.className = "spreadsheet-mention-chip";
      dom.contentEditable = "false";
      dom.setAttribute("role", "group");

      const icon = document.createElement("span");
      icon.className = "spreadsheet-mention-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = "▦";

      const title = document.createElement("strong");
      const link = document.createElement("a");
      link.textContent = "Abrir ↗";

      dom.append(icon, title, link);

      const updateDom = (currentNode: typeof node) => {
        const id: unknown = currentNode.attrs.spreadsheetId;
        const name = String(currentNode.attrs.name || "Planilha");
        title.textContent = name;
        dom.setAttribute("aria-label", `Planilha: ${name}`);
        dom.setAttribute("data-name", name);

        const href = spreadsheetMentionHref(id);
        if (href) {
          dom.setAttribute("data-spreadsheet-id", String(id));
          link.setAttribute("href", href);
          link.setAttribute("aria-label", `Abrir planilha ${name}`);
          link.removeAttribute("aria-disabled");
        } else {
          dom.removeAttribute("data-spreadsheet-id");
          link.removeAttribute("href");
          link.setAttribute("aria-disabled", "true");
          link.setAttribute("aria-label", "Planilha indisponível");
        }
      };
      updateDom(node);

      return {
        dom,
        update(nextNode) {
          if (nextNode.type !== node.type) return false;
          updateDom(nextNode);
          return true;
        },
        selectNode() {
          dom.classList.add("ProseMirror-selectednode");
        },
        deselectNode() {
          dom.classList.remove("ProseMirror-selectednode");
        },
        stopEvent(event) {
          return event.target instanceof Element && Boolean(event.target.closest("a"));
        },
        ignoreMutation() {
          // This inline atom has no contentDOM; its DOM belongs to this NodeView.
          return true;
        },
      };
    };
  },
});
