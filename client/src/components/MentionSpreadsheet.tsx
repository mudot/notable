import { Node, mergeAttributes } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer } from "@tiptap/react";
import type { NodeViewProps } from "@tiptap/react";
import { ArrowUpRight, FileSpreadsheet } from "lucide-react";

function SpreadsheetMentionView({ node }: NodeViewProps) {
  const { spreadsheetId, name } = node.attrs as { spreadsheetId: number; name: string };
  return <NodeViewWrapper as="span" className="spreadsheet-mention-chip" contentEditable={false}>
    <FileSpreadsheet size={15}/><strong>{name}</strong>
    <a href={`/apps/spreadsheet?open=${encodeURIComponent(spreadsheetId)}`} aria-label={`Abrir planilha ${name}`}>Abrir <ArrowUpRight size={13}/></a>
  </NodeViewWrapper>;
}

export const MentionSpreadsheet = Node.create({
  name: "spreadsheetMention",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { spreadsheetId: { default: null, parseHTML: element => Number(element.getAttribute("data-spreadsheet-id")), renderHTML: attrs => ({ "data-spreadsheet-id": String(attrs.spreadsheetId) }) }, name: { default: "Planilha", parseHTML: element => element.getAttribute("data-name") ?? "Planilha", renderHTML: attrs => ({ "data-name": String(attrs.name) }) } };
  },
  parseHTML() { return [{ tag: "span[data-spreadsheet-id]" }]; },
  renderHTML({ HTMLAttributes }) { return ["span", mergeAttributes(HTMLAttributes, { class: "spreadsheet-mention-chip" }), `📊 ${HTMLAttributes["data-name"]}`]; },
  addNodeView() { return ReactNodeViewRenderer(SpreadsheetMentionView); },
});
