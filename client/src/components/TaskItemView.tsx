import { NodeViewContent, NodeViewWrapper } from "@tiptap/react";
import type { NodeViewProps } from "@tiptap/react";

export default function TaskItemView({ node, updateAttributes, editor }: NodeViewProps) {
  const checked = Boolean(node.attrs.checked);

  return (
    <NodeViewWrapper
      as="li"
      style={{
        display: "flex",
        flexDirection: "row",
        alignItems: "flex-start",
        gap: "8px",
        width: "100%",
        listStyleType: "none",
        marginBottom: "4px",
        padding: 0,
        textAlign: "left",
      }}
    >
      <label
        contentEditable={false}
        style={{
          flex: "0 0 auto",
          flexShrink: 0,
          width: "fit-content",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "flex-start",
          marginTop: "4px",
          padding: 0,
          cursor: editor.isEditable ? "pointer" : "default",
        }}
      >
        <input
          type="checkbox"
          aria-label={checked ? "Reabrir item da checklist" : "Concluir item da checklist"}
          checked={checked}
          disabled={!editor.isEditable}
          onChange={event => updateAttributes({ checked: event.currentTarget.checked })}
          style={{
            display: "block",
            boxSizing: "border-box",
            flex: "0 0 16px",
            width: "16px",
            minWidth: "16px",
            maxWidth: "16px",
            height: "16px",
            minHeight: "16px",
            maxHeight: "16px",
            margin: 0,
            padding: 0,
            cursor: editor.isEditable ? "pointer" : "default",
            accentColor: "#8b5cf6",
            appearance: "auto",
          }}
        />
      </label>
      <div
        style={{
          display: "flex",
          flex: 1,
          minWidth: 0,
          alignItems: "flex-start",
          wordBreak: "break-word",
          textAlign: "left",
        }}
      >
        <NodeViewContent
          as="div"
          style={{
            display: "flex",
            flex: 1,
            minWidth: 0,
            margin: 0,
            wordBreak: "break-word",
            textAlign: "left",
          }}
        />
      </div>
    </NodeViewWrapper>
  );
}
