import { useRef, useState } from "react";
import { Download, FileText, Image as ImageIcon, LoaderCircle, Paperclip, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const acceptedTypes = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"];

function formatSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function TaskAttachmentPanel({ taskId }: { taskId: number }) {
  const utils = trpc.useUtils();
  const fileInput = useRef<HTMLInputElement>(null);
  const [uploadStatus, setUploadStatus] = useState("");
  const [busyAttachmentId, setBusyAttachmentId] = useState<string | null>(null);
  const configured = trpc.attachment.configured.useQuery();
  const list = trpc.attachment.list.useQuery({ taskId }, { enabled: configured.data?.configured === true });
  const createUploadUrl = trpc.attachment.createUploadUrl.useMutation();
  const confirm = trpc.attachment.confirm.useMutation();
  const cancelUpload = trpc.attachment.cancelUpload.useMutation();
  const getDownloadUrl = trpc.attachment.getDownloadUrl.useMutation();
  const deleteAttachment = trpc.attachment.delete.useMutation();

  const uploadFile = async (file: File) => {
    if (!acceptedTypes.includes(file.type)) {
      toast.error("Tipo de arquivo não permitido. Envie JPG, PNG, WebP, GIF ou PDF.");
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      toast.error("Cada arquivo pode ter no máximo 10 MB.");
      return;
    }
    let attachmentId: string | undefined;
    let putCompleted = false;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 120_000);
    try {
      setUploadStatus(`Preparando ${file.name}…`);
      const signed = await createUploadUrl.mutateAsync({ taskId, originalName: file.name, mimeType: file.type, sizeBytes: file.size });
      attachmentId = signed.attachmentId;
      setUploadStatus(`Enviando ${file.name}…`);
      const response = await fetch(signed.signedUrl, {
        method: "PUT",
        headers: { "Content-Type": signed.mimeType },
        body: file,
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`O armazenamento recusou o envio (HTTP ${response.status}).`);
      putCompleted = true;
      setUploadStatus(`Verificando ${file.name}…`);
      await confirm.mutateAsync({ attachmentId });
      await utils.attachment.list.invalidate({ taskId });
      toast.success("Arquivo anexado à tarefa.");
    } catch (error) {
      if (attachmentId && !putCompleted) {
        try {
          await cancelUpload.mutateAsync({ attachmentId });
        } catch {
          // A pendência permanece reservada se o armazenamento não puder removê-la;
          // o script manual de órfãos a trata após 24 horas.
        }
      }
      const message = error instanceof Error ? error.message : "Não foi possível enviar o arquivo.";
      toast.error(message);
    } finally {
      window.clearTimeout(timeout);
      setUploadStatus("");
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  const download = async (attachmentId: string) => {
    setBusyAttachmentId(attachmentId);
    try {
      const result = await getDownloadUrl.mutateAsync({ attachmentId });
      const anchor = document.createElement("a");
      anchor.href = result.url;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.download = result.originalName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível baixar o anexo.");
    } finally {
      setBusyAttachmentId(null);
    }
  };

  const remove = async (attachmentId: string, name: string) => {
    if (!window.confirm(`Excluir o anexo “${name}”? O arquivo será removido permanentemente.`)) return;
    setBusyAttachmentId(attachmentId);
    try {
      await deleteAttachment.mutateAsync({ attachmentId });
      await utils.attachment.list.invalidate({ taskId });
      toast.success("Anexo excluído.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível excluir o anexo.");
    } finally {
      setBusyAttachmentId(null);
    }
  };

  if (configured.isLoading) return <section className="attachment-panel" aria-label="Anexos"><div className="attachment-title"><Paperclip size={15}/><b>Anexos</b></div><p className="attachment-muted">Verificando disponibilidade…</p></section>;
  if (!configured.data?.configured) return null;

  return <section className="attachment-panel" aria-label="Anexos">
    <div className="attachment-title"><div><Paperclip size={15}/><b>Anexos</b><span>{list.data?.length ?? 0}</span></div>
      <button type="button" className="button-secondary attachment-add" onClick={() => fileInput.current?.click()} disabled={Boolean(uploadStatus)}><Upload size={14}/> Anexar arquivo</button>
      <input ref={fileInput} type="file" accept=".jpg,.jpeg,.png,.webp,.gif,.pdf,image/jpeg,image/png,image/webp,image/gif,application/pdf" hidden onChange={event => { const file = event.currentTarget.files?.[0]; if (file) void uploadFile(file); }}/>
    </div>
    <p className="attachment-hint">JPG, PNG, WebP, GIF ou PDF · até 10 MB por arquivo</p>
    {uploadStatus && <div className="attachment-upload-state" role="status" aria-live="polite"><LoaderCircle size={15} className="attachment-spinner"/><span>{uploadStatus}</span></div>}
    {list.isLoading ? <p className="attachment-muted">Carregando arquivos…</p> : list.error ? <p className="attachment-error">Não foi possível carregar os anexos. Tente novamente.</p> : list.data?.length ? <ul className="attachment-list">{list.data.map(item => {
      const isImage = item.mimeType.startsWith("image/");
      const busy = busyAttachmentId === item.id;
      return <li key={item.id} className="attachment-item"><span className={`attachment-file-icon ${isImage ? "is-image" : "is-pdf"}`}>{isImage ? <ImageIcon size={16}/> : <FileText size={16}/>}</span><span className="attachment-file-info"><b title={item.originalName}>{item.originalName}</b><small>{formatSize(item.sizeBytes)} · {isImage ? "Imagem" : "PDF"}</small></span><button type="button" className="icon-button attachment-action" aria-label={`Baixar ${item.originalName}`} disabled={busy} onClick={() => void download(item.id)}>{busy ? <LoaderCircle size={15} className="attachment-spinner"/> : <Download size={15}/>}</button><button type="button" className="icon-button attachment-action attachment-delete" aria-label={`Excluir ${item.originalName}`} disabled={busy} onClick={() => void remove(item.id, item.originalName)}><Trash2 size={15}/></button></li>;
    })}</ul> : <div className="attachment-empty"><Paperclip size={18}/><span>Nenhum arquivo anexado ainda.</span><small>Adicione um comprovante, imagem ou documento.</small></div>}
  </section>;
}
