import { useEffect, useMemo, useRef, useState } from "react";
import { BubbleMenu, EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import { createPortal } from "react-dom";
import type { NodeViewProps } from "@tiptap/react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import type { JSONContent } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import TaskList from "@tiptap/extension-task-list";
import TaskItem from "@tiptap/extension-task-item";
import TaskItemView from "@/components/TaskItemView";
import Image from "@tiptap/extension-image";
import Youtube from "@tiptap/extension-youtube";
import Placeholder from "@tiptap/extension-placeholder";
import Link from "@tiptap/extension-link";
import { Bold, CheckSquare, FileSpreadsheet, Heading1, Heading2, Heading3, ImagePlus, Italic, Link2, List, ListOrdered, Loader2, MoveDiagonal, Quote, Sparkles, Strikethrough, UsersRound, Youtube as YoutubeIcon } from "lucide-react";
import { Extension } from "@tiptap/core";
import { MentionSpreadsheet } from "@/components/MentionSpreadsheet";
import { MentionUser } from "@/components/MentionUser";
import ErrorBoundary from "@/components/ErrorBoundary";
import { findSpreadsheetMentionQuery, getSpreadsheetMentionRange, isValidSpreadsheetId } from "@/components/spreadsheetMentionUtils";
import { trpc } from "@/lib/trpc";

export type PendingTaskImage = { uploadId: string; file: File };

export function legacyTextToTaskContent(value: string): JSONContent {
  const paragraphs = value.split(/\r?\n/).map(text => ({ type: "paragraph", ...(text ? { content: [{ type: "text", text }] } : {}) }));
  return { type: "doc", content: paragraphs.length ? paragraphs : [{ type: "paragraph" }] };
}

export function taskContentToPlainText(content: JSONContent): string {
  const lines: string[] = [];
  const walk = (node: JSONContent) => {
    if (node.type === "text" && node.text) lines.push(node.text);
    if (node.type === "hardBreak") lines.push("\n");
    for (const child of node.content ?? []) walk(child);
    if (["paragraph", "heading", "listItem", "taskItem", "blockquote", "youtube", "image"].includes(node.type ?? "")) lines.push("\n");
  };
  walk(content);
  return lines.join("").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function textToImprove(selectedText: string, content: JSONContent): string {
  return selectedText.trim() || taskContentToPlainText(content);
}

function ResizableImageView({ node, updateAttributes, selected }: NodeViewProps) {
  const imageRef = useRef<HTMLImageElement>(null);
  const resizeStart = useRef<{ pointerX: number; width: number } | null>(null);
  const attrs = node.attrs as { src?: string; alt?: string; title?: string; width?: number | null };
  const width = typeof attrs.width === "number" && Number.isFinite(attrs.width) ? attrs.width : null;

  const startResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const measuredWidth = imageRef.current?.getBoundingClientRect().width ?? 320;
    resizeStart.current = { pointerX: event.clientX, width: width ?? measuredWidth };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveResize = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const start = resizeStart.current;
    if (!start) return;
    const availableWidth = imageRef.current?.parentElement?.parentElement?.getBoundingClientRect().width ?? window.innerWidth;
    const nextWidth = Math.round(Math.max(80, Math.min(availableWidth, start.width + event.clientX - start.pointerX)));
    updateAttributes({ width: nextWidth });
  };
  const stopResize = () => { resizeStart.current = null; };
  const resizeByKeyboard = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const measuredWidth = imageRef.current?.getBoundingClientRect().width ?? 320;
    const delta = event.key === "ArrowRight" ? 16 : -16;
    const availableWidth = imageRef.current?.parentElement?.parentElement?.getBoundingClientRect().width ?? window.innerWidth;
    updateAttributes({ width: Math.round(Math.max(80, Math.min(availableWidth, (width ?? measuredWidth) + delta))) });
  };

  return <NodeViewWrapper as="div" className={`task-image-node${selected ? " is-selected" : ""}`}>
    <img ref={imageRef} src={attrs.src ?? ""} alt={attrs.alt ?? ""} title={attrs.title} style={width ? { width: `${width}px` } : undefined} draggable={false} onDragStart={event => event.preventDefault()}/>
    <button type="button" className="task-image-resize-handle" contentEditable={false} aria-label="Redimensionar imagem" title="Arraste para redimensionar · setas para ajustar" onPointerDown={startResize} onPointerMove={moveResize} onPointerUp={stopResize} onPointerCancel={stopResize} onLostPointerCapture={stopResize} onKeyDown={resizeByKeyboard}><MoveDiagonal size={13}/></button>
  </NodeViewWrapper>;
}

const RichImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      attachmentId: { default: null },
      uploadId: { default: null },
      width: {
        default: null,
        parseHTML: element => {
          const parsed = Number(element.getAttribute("width"));
          return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
        },
        renderHTML: attributes => attributes.width ? { width: attributes.width } : {},
      },
    };
  },
  addNodeView() { return ReactNodeViewRenderer(ResizableImageView); },
}).configure({ inline: false, allowBase64: false });

const RichTaskItem = TaskItem.extend({
  addNodeView() {
    return ReactNodeViewRenderer(TaskItemView);
  },
}).configure({ nested: true });

const SlashTrigger = Extension.create({
  name: "slashTrigger",
  addKeyboardShortcuts() {
    return { "/": () => { this.options.onSlash?.(); return false; } };
  },
  addOptions() { return { onSlash: undefined as (() => void) | undefined }; },
});

type Props = {
  value: JSONContent;
  onChange: (content: JSONContent, plainText: string) => void;
  pendingImages: PendingTaskImage[];
  onPendingImages: (images: PendingTaskImage[]) => void;
  attachmentUrls?: Record<string, string>;
  onImprove: (text: string) => Promise<string | null>;
  improving?: boolean;
  spreadsheets?: Array<{ id: number; name: string }>;
};

function TaskContentEditorContent({ value, onChange, pendingImages, onPendingImages, attachmentUrls = {}, onImprove, improving = false, spreadsheets = [] }: Props) {
  const imageInput = useRef<HTMLInputElement>(null);
  const [slashOpen, setSlashOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionMenuPosition, setMentionMenuPosition] = useState<{ top: number; left: number } | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const mountedRef = useRef(false);
  const pendingChangeRef = useRef<{ content: JSONContent; plainText: string } | null>(null);
  const changeScheduledRef = useRef(false);
  const pendingUiRef = useRef<{ slashOpen: boolean; mentionQuery: string | null; position: { top: number; left: number } | null } | null>(null);
  const uiFrameRef = useRef<number | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (uiFrameRef.current !== null) window.cancelAnimationFrame(uiFrameRef.current);
      pendingUiRef.current = null;
      pendingChangeRef.current = null;
    };
  }, []);
  const scheduleEditorUi = (next: { slashOpen: boolean; mentionQuery: string | null; position: { top: number; left: number } | null }) => {
    pendingUiRef.current = next;
    if (uiFrameRef.current !== null) return;
    uiFrameRef.current = window.requestAnimationFrame(() => {
      uiFrameRef.current = null;
      const pending = pendingUiRef.current;
      pendingUiRef.current = null;
      if (!pending || !mountedRef.current) return;
      setSlashOpen(pending.slashOpen);
      setMentionQuery(pending.mentionQuery);
      setMentionMenuPosition(pending.position);
    });
  };
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
      MentionSpreadsheet,
      MentionUser,
      TaskList,
      RichTaskItem,
      RichImage,
      Youtube.configure({ controls: true, nocookie: true, modestBranding: true, width: 640, height: 360 }),
      Placeholder.configure({ placeholder: "Escreva uma descrição… digite / para inserir um bloco" }),
      Link.configure({ openOnClick: false, autolink: true, linkOnPaste: true }),
      SlashTrigger.configure({ onSlash: () => scheduleEditorUi({ slashOpen: true, mentionQuery: null, position: null }) }),
    ],
    content: value,
    editorProps: {
      attributes: { class: "task-content-prose", "aria-label": "Conteúdo da tarefa" },
      handleKeyDown: (_view, event) => {
        if (event.key === "Escape") setSlashOpen(false);
        return false;
      },
    },
    onUpdate: ({ editor: current }) => {
      const json = current.getJSON();
      pendingChangeRef.current = { content: json, plainText: taskContentToPlainText(json) };
      if (!changeScheduledRef.current) {
        changeScheduledRef.current = true;
        queueMicrotask(() => {
          changeScheduledRef.current = false;
          const pending = pendingChangeRef.current;
          pendingChangeRef.current = null;
          if (pending && mountedRef.current) onChangeRef.current(pending.content, pending.plainText);
        });
      }
      const text = current.state.doc.textBetween(Math.max(0, current.state.selection.from - 1), current.state.selection.from, "\n");
      const beforeCursor = current.state.doc.textBetween(Math.max(0, current.state.selection.from - 120), current.state.selection.from, "\n");
      const nextMentionQuery = findSpreadsheetMentionQuery(beforeCursor);
      let position: { top: number; left: number } | null = null;
      if (nextMentionQuery !== null) {
        try {
          const coords = current.view.coordsAtPos(current.state.selection.from);
          position = {
            top: Math.max(8, Math.min(coords.bottom + 6, window.innerHeight - 180)),
            left: Math.max(8, Math.min(coords.left, window.innerWidth - 300)),
          };
        } catch {
          position = null;
        }
      }
      scheduleEditorUi({ slashOpen: text === "/", mentionQuery: nextMentionQuery, position });
    },
  });

  useEffect(() => {
    if (!editor) return;
    const current = JSON.stringify(editor.getJSON());
    const next = JSON.stringify(value);
    if (current !== next) editor.commands.setContent(value, false);
  }, [editor, value]);

  useEffect(() => {
    if (!editor) return;
    const content = editor.getJSON();
    let changed = false;
    const resolve = (node: JSONContent): JSONContent => {
      const attrs = node.attrs;
      if (node.type === "image" && attrs?.attachmentId && !attrs.src && attachmentUrls[String(attrs.attachmentId)]) {
        changed = true;
        return { ...node, attrs: { ...attrs, src: attachmentUrls[String(attrs.attachmentId)] } };
      }
      return node.content ? { ...node, content: node.content.map(resolve) } : node;
    };
    const resolved = resolve(content);
    if (changed) editor.commands.setContent(resolved, false);
  }, [editor, attachmentUrls]);

  const chooseImage = (files: FileList | null) => {
    if (!files || !editor) return;
    const existing = [...pendingImages];
    for (const file of Array.from(files).slice(0, 5)) {
      if (!["image/jpeg", "image/png", "image/webp", "image/gif"].includes(file.type) || file.size > 10 * 1024 * 1024) continue;
      const uploadId = crypto.randomUUID();
      const src = URL.createObjectURL(file);
      editor.chain().focus().command(({ commands }) => commands.insertContent({ type: "image", attrs: { src, alt: file.name, title: file.name, uploadId } })).run();
      existing.push({ uploadId, file });
    }
    onPendingImages(existing);
    if (imageInput.current) imageInput.current.value = "";
  };

  const insertYoutube = () => {
    if (!editor) return;
    const raw = window.prompt("Cole o link do vídeo YouTube");
    if (!raw) return;
    try {
      const url = new URL(raw);
      const valid = url.protocol === "https:" && !url.username && !url.password && !url.port && (url.hostname === "youtu.be" || url.hostname === "www.youtube.com" || url.hostname === "youtube.com" || url.hostname === "m.youtube.com");
      const id = url.hostname === "youtu.be" ? url.pathname.slice(1) : url.searchParams.get("v") ?? url.pathname.split("/embed/")[1]?.split("/")[0];
      if (!valid || !id || !/^[A-Za-z0-9_-]{11}$/.test(id)) throw new Error("invalid URL");
      editor.chain().focus().setYoutubeVideo({ src: `https://www.youtube-nocookie.com/embed/${id}` }).run();
    } catch { window.alert("Use um link válido do YouTube."); }
  };

  const slashCommands = useMemo(() => [
    { label: "Título 1", icon: Heading1, run: () => editor?.chain().focus().toggleHeading({ level: 1 }).run() },
    { label: "Título 2", icon: Heading2, run: () => editor?.chain().focus().toggleHeading({ level: 2 }).run() },
    { label: "Título 3", icon: Heading3, run: () => editor?.chain().focus().toggleHeading({ level: 3 }).run() },
    { label: "Lista com marcadores", icon: List, run: () => editor?.chain().focus().toggleBulletList().run() },
    { label: "Lista numerada", icon: ListOrdered, run: () => editor?.chain().focus().toggleOrderedList().run() },
    { label: "Checklist", icon: CheckSquare, run: () => editor?.chain().focus().toggleTaskList().run() },
  ], [editor]);
  const matchingSpreadsheets = spreadsheets.filter(item => item.name.toLocaleLowerCase("pt-BR").includes((mentionQuery ?? "").trim().toLocaleLowerCase("pt-BR"))).slice(0, 8);
  const searchQuery = (mentionQuery ?? "").trim();
  const peopleSearch = trpc.user.search.useQuery({ query: searchQuery }, { enabled: mentionQuery !== null && searchQuery.length >= 2, staleTime: 15_000, retry: false });
  const insertSpreadsheetMention = (spreadsheet: { id: number; name: string }) => {
    if (!editor || mentionQuery === null || !isValidSpreadsheetId(spreadsheet.id)) return;
    const range = getSpreadsheetMentionRange(editor.state.selection.from, mentionQuery);
    editor.chain().focus().insertContentAt(range, [
      { type: "spreadsheetMention", attrs: { spreadsheetId: spreadsheet.id, name: spreadsheet.name } },
      { type: "text", text: " " },
    ]).run();
    setMentionQuery(null);
    setMentionMenuPosition(null);
  };
  const insertUserMention = (person: { id: number; name: string | null; email: string | null }) => {
    if (!editor || mentionQuery === null || !Number.isSafeInteger(person.id) || person.id <= 0 || !person.email) return;
    const range = getSpreadsheetMentionRange(editor.state.selection.from, mentionQuery);
    editor.chain().focus().insertContentAt(range, [
      { type: "userMention", attrs: { userId: person.id, name: person.name?.trim() || person.email, email: person.email } },
      { type: "text", text: " " },
    ]).run();
    setMentionQuery(null);
    setMentionMenuPosition(null);
  };
  if (!editor) return <div className="task-content-loading" role="status">A preparar editor…</div>;

  const improveSelection = async () => {
    if (improving) return;
    const selection = editor.state.selection;
    const selectedText = selection.empty ? "" : editor.state.doc.textBetween(selection.from, selection.to, "\n");
    const text = textToImprove(selectedText, editor.getJSON());
    if (!text) return;

    const improvedText = (await onImprove(text))?.trim();
    if (!improvedText) return;
    if (selection.empty) {
      editor.commands.setContent(legacyTextToTaskContent(improvedText));
      return;
    }
    editor.chain().focus().insertContentAt({ from: selection.from, to: selection.to }, improvedText).run();
  };

  return <section className="task-content-editor" aria-label="Editor de conteúdo rico">
    <div className="task-content-toolbar" role="toolbar" aria-label="Formatação do conteúdo">
      <div className="task-content-tool-group" aria-label="Formatação">
        <button type="button" title="Negrito" aria-label="Negrito" aria-pressed={editor.isActive("bold")} onClick={() => editor.chain().focus().toggleBold().run()}><Bold size={20}/></button>
        <button type="button" title="Itálico" aria-label="Itálico" aria-pressed={editor.isActive("italic")} onClick={() => editor.chain().focus().toggleItalic().run()}><Italic size={20}/></button>
        <button type="button" title="Rasurado" aria-label="Rasurado" aria-pressed={editor.isActive("strike")} onClick={() => editor.chain().focus().toggleStrike().run()}><Strikethrough size={20}/></button>
      </div>
      <span className="task-content-separator"/>
      <div className="task-content-tool-group" aria-label="Inserir conteúdo">
        <button type="button" title="Lista com marcadores" aria-label="Lista com marcadores" aria-pressed={editor.isActive("bulletList")} onClick={() => editor.chain().focus().toggleBulletList().run()}><List size={20}/></button>
        <button type="button" title="Lista numerada" aria-label="Lista numerada" aria-pressed={editor.isActive("orderedList")} onClick={() => editor.chain().focus().toggleOrderedList().run()}><ListOrdered size={20}/></button>
        <button type="button" title="Checklist" aria-label="Checklist" aria-pressed={editor.isActive("taskList")} onClick={() => editor.chain().focus().toggleTaskList().run()}><CheckSquare size={20}/></button>
        <button type="button" title="Citação" aria-label="Citação" onClick={() => editor.chain().focus().toggleBlockquote().run()}><Quote size={20}/></button>
        <button type="button" title="Inserir imagem" aria-label="Inserir imagem" onClick={() => imageInput.current?.click()}><ImagePlus size={20}/></button>
        <button type="button" title="Incorporar YouTube" aria-label="Incorporar YouTube" onClick={insertYoutube}><YoutubeIcon size={20}/></button>
      </div>
      <button type="button" className="task-content-ai" onMouseDown={event => event.preventDefault()} onClick={() => void improveSelection()} disabled={improving} aria-busy={improving}>{improving ? <Loader2 size={17} className="task-content-ai-spinner"/> : <Sparkles size={17} />}{improving ? "A melhorar…" : "Melhorar com IA"}</button>
      <input ref={imageInput} hidden type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple onChange={event => chooseImage(event.currentTarget.files)}/>
    </div>
      <div translate="no" className="task-content-edit-area tiptap-editor-wrapper notranslate" onClick={() => editor.commands.focus()}><EditorContent editor={editor}/></div>
    {mentionQuery !== null && mentionMenuPosition && createPortal(
      <div className="task-content-slash-menu spreadsheet-mention-menu mention-suggestions-menu" style={{ position: "fixed", top: mentionMenuPosition.top, left: mentionMenuPosition.left, zIndex: 80 }} role="listbox" aria-label="Sugestões de menção">
        <section role="group" aria-label="Planilhas">
          <h4 className="mention-suggestion-heading">Planilhas</h4>
          {matchingSpreadsheets.length ? matchingSpreadsheets.map(item => <button type="button" role="option" key={item.id} onMouseDown={event => event.preventDefault()} onClick={() => insertSpreadsheetMention(item)}><FileSpreadsheet size={15}/>{item.name}<span>Abrir após guardar</span></button>) : <p className="mention-suggestion-empty">{spreadsheets.length ? "Nenhuma planilha corresponde à busca." : "Ainda não tem planilhas para mencionar."}</p>}
        </section>
        <section role="group" aria-label="Pessoas">
          <h4 className="mention-suggestion-heading">Pessoas</h4>
          {searchQuery.length < 2 ? <p className="mention-suggestion-empty">Digite pelo menos 2 caracteres para pesquisar pessoas.</p> : peopleSearch.isLoading ? <p className="mention-suggestion-empty" role="status">Pesquisando pessoas…</p> : peopleSearch.isError ? <p className="mention-suggestion-empty" role="alert">Não foi possível carregar as pessoas.</p> : peopleSearch.data?.length ? peopleSearch.data.map(person => <button type="button" role="option" key={person.id} onMouseDown={event => event.preventDefault()} onClick={() => insertUserMention(person)}><UsersRound size={15}/><span className="mention-person-label"><strong>{person.name || person.email}</strong><small>{person.email}</small></span></button>) : <p className="mention-suggestion-empty">Nenhuma pessoa encontrada.</p>}
        </section>
      </div>, document.body)}
    <BubbleMenu editor={editor} tippyOptions={{ duration: 100 }}>
      <div className="task-content-bubble" role="toolbar" aria-label="Formatação rápida"><button type="button" aria-label="Negrito" onClick={() => editor.chain().focus().toggleBold().run()}><Bold size={15}/></button><button type="button" aria-label="Itálico" onClick={() => editor.chain().focus().toggleItalic().run()}><Italic size={15}/></button><button type="button" aria-label="Adicionar ligação" onClick={() => { const href = window.prompt("Endereço da ligação"); if (href && /^https?:\/\//i.test(href)) editor.chain().focus().setLink({ href }).run(); }}><Link2 size={15}/></button></div>
    </BubbleMenu>
    {slashOpen && <div className="task-content-slash-menu" role="menu" aria-label="Comandos de bloco">{slashCommands.map(({ label, icon: Icon, run }) => <button type="button" role="menuitem" key={label} onMouseDown={event => event.preventDefault()} onClick={() => { run(); setSlashOpen(false); }}><Icon size={15}/>{label}</button>)}</div>}
    <small className="task-content-hint">Digite <kbd>/</kbd> para inserir um bloco · conteúdo privado da sua tarefa</small>
  </section>;
}

export default function TaskContentEditor(props: Props) {
  return <ErrorBoundary fallback={<div className="task-content-editor-error" role="alert">Não foi possível abrir o editor de conteúdo. O restante da tarefa continua disponível; feche e reabra a edição para tentar novamente.</div>}>
    <TaskContentEditorContent {...props}/>
  </ErrorBoundary>;
}
