import { useMemo, useState, type FormEvent } from "react";
import { ArrowDownLeft, ArrowUpRight, CalendarDays, ChartPie, LoaderCircle, Pencil, Plus, Trash2, Wallet, X } from "lucide-react";
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { toast } from "sonner";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { trpc } from "@/lib/trpc";
import "@/styles/finance.css";

type Transaction = inferRouterOutputs<AppRouter>["finance"]["listTransactions"][number];
type TransactionType = "income" | "expense";
type TransactionForm = { type: TransactionType; description: string; amount: string; category: string; date: string };

const chartColors = ["#7667df", "#43a38c", "#e6a34d", "#e07373", "#5394c5", "#b878b5", "#8c9d57", "#d08357"];
const localDate = () => {
  const today = new Date();
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
};
const emptyForm = (type: TransactionType): TransactionForm => ({ type, description: "", amount: "", category: "", date: localDate() });
const money = (value: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
const dateLabel = (value: string) => new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: "numeric" }).replace(".", "");

export default function FinancePage() {
  const utils = trpc.useUtils();
  const transactionsQuery = trpc.finance.listTransactions.useQuery(undefined, { retry: false, staleTime: 30_000, refetchOnWindowFocus: true });
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [form, setForm] = useState<TransactionForm>(emptyForm("expense"));
  const refresh = async () => utils.finance.listTransactions.invalidate();
  const closeDialog = () => { setDialogOpen(false); setEditing(null); };
  const createTransaction = trpc.finance.createTransaction.useMutation({
    onSuccess: async () => { await refresh(); closeDialog(); toast.success("Transação registada."); },
    onError: error => toast.error(error.message),
  });
  const updateTransaction = trpc.finance.updateTransaction.useMutation({
    onSuccess: async () => { await refresh(); closeDialog(); toast.success("Transação atualizada."); },
    onError: error => toast.error(error.message),
  });
  const deleteTransaction = trpc.finance.deleteTransaction.useMutation({
    onSuccess: async () => { await refresh(); toast.success("Transação eliminada."); },
    onError: error => toast.error(error.message),
  });

  const transactions = transactionsQuery.data ?? [];
  const totals = useMemo(() => transactions.reduce((result, transaction) => {
    result[transaction.type] += transaction.amount;
    return result;
  }, { income: 0, expense: 0 }), [transactions]);
  const categoryTotals = useMemo(() => {
    const categories = new Map<string, number>();
    for (const transaction of transactions) {
      if (transaction.type === "expense") categories.set(transaction.category, (categories.get(transaction.category) ?? 0) + transaction.amount);
    }
    return [...categories.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
  }, [transactions]);

  const openNew = (type: TransactionType) => { setEditing(null); setForm(emptyForm(type)); setDialogOpen(true); };
  const openEdit = (transaction: Transaction) => {
    setEditing(transaction);
    setForm({ type: transaction.type, description: transaction.description, amount: String(transaction.amount), category: transaction.category, date: transaction.date });
    setDialogOpen(true);
  };
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const amount = Number(form.amount);
    if (!Number.isFinite(amount) || amount <= 0) { toast.error("Introduza um valor superior a zero."); return; }
    const values = { ...form, amount };
    if (editing) updateTransaction.mutate({ id: editing.id, ...values });
    else createTransaction.mutate(values);
  };
  const isSaving = createTransaction.isPending || updateTransaction.isPending;

  return <section className="finance-page" aria-label="Finanças pessoais">
    <header className="finance-hero">
      <div className="finance-hero-copy"><div className="finance-kicker"><Wallet size={15}/> VISÃO FINANCEIRA</div><h2>O seu dinheiro, com clareza.</h2><p>Registe entradas e saídas e acompanhe para onde vai o seu orçamento.</p></div>
      <div className="finance-balance"><span>SALDO ATUAL</span><strong className={totals.income - totals.expense < 0 ? "finance-negative" : ""}>{money(totals.income - totals.expense)}</strong><small>Receitas menos despesas</small></div>
      <div className="finance-hero-actions"><button type="button" className="finance-action finance-action-income" onClick={() => openNew("income")}><ArrowDownLeft size={17}/> Nova Receita</button><button type="button" className="finance-action finance-action-expense" onClick={() => openNew("expense")}><ArrowUpRight size={17}/> Nova Despesa</button></div>
    </header>

    <div className="finance-stat-grid">
      <article className="finance-stat-card"><span className="finance-stat-icon income"><ArrowDownLeft size={17}/></span><div><small>RECEITAS</small><strong>{money(totals.income)}</strong></div></article>
      <article className="finance-stat-card"><span className="finance-stat-icon expense"><ArrowUpRight size={17}/></span><div><small>DESPESAS</small><strong>{money(totals.expense)}</strong></div></article>
      <article className="finance-stat-card"><span className="finance-stat-icon neutral"><CalendarDays size={17}/></span><div><small>LANÇAMENTOS</small><strong>{transactions.length}</strong></div></article>
    </div>

    <div className="finance-content-grid">
      <section className="finance-panel finance-transactions-panel">
        <header className="finance-panel-header"><div><span className="eyebrow">MOVIMENTOS RECENTES</span><h3>Transações</h3></div><button type="button" className="finance-add-small" onClick={() => openNew("expense")}><Plus size={15}/> Adicionar</button></header>
        {transactionsQuery.isLoading ? <div className="finance-state" role="status"><LoaderCircle size={18} className="finance-spinner"/> A carregar transações…</div>
          : transactionsQuery.isError ? <div className="finance-state finance-error" role="alert"><p>Não foi possível carregar as transações.</p><button type="button" className="button-secondary" onClick={() => void transactionsQuery.refetch()}>Tentar novamente</button></div>
          : transactions.length === 0 ? <div className="finance-state finance-empty"><span className="finance-empty-icon"><Wallet size={21}/></span><strong>Sem transações por enquanto</strong><p>Adicione uma receita ou despesa para começar a acompanhar o seu saldo.</p><div><button type="button" className="finance-action finance-action-income" onClick={() => openNew("income")}><ArrowDownLeft size={16}/> Nova Receita</button><button type="button" className="finance-action finance-action-expense" onClick={() => openNew("expense")}><ArrowUpRight size={16}/> Nova Despesa</button></div></div>
          : <div className="finance-transaction-list" role="list">{transactions.map(transaction => <article className="finance-transaction-row" role="listitem" key={transaction.id}>
            <span className={`finance-transaction-icon ${transaction.type}`} aria-hidden="true">{transaction.type === "income" ? <ArrowDownLeft size={17}/> : <ArrowUpRight size={17}/>}</span>
            <div className="finance-transaction-main"><strong>{transaction.description}</strong><span>{transaction.category} <i>·</i> {dateLabel(transaction.date)}</span></div>
            <strong className={`finance-transaction-amount ${transaction.type}`}>{transaction.type === "income" ? "+" : "−"}{money(transaction.amount)}</strong>
            <div className="finance-row-actions"><button type="button" aria-label={`Editar ${transaction.description}`} title="Editar" onClick={() => openEdit(transaction)}><Pencil size={14}/></button><button type="button" aria-label={`Eliminar ${transaction.description}`} title="Eliminar" onClick={() => { if (window.confirm(`Eliminar “${transaction.description}”?`)) deleteTransaction.mutate({ id: transaction.id }); }} disabled={deleteTransaction.isPending}><Trash2 size={14}/></button></div>
          </article>)}</div>}
      </section>

      <section className="finance-panel finance-chart-panel">
        <header className="finance-panel-header"><div><span className="eyebrow">ONDE ESTÁ A SAIR</span><h3>Despesas por categoria</h3></div><span className="finance-chart-mark"><ChartPie size={18}/></span></header>
        {categoryTotals.length === 0 ? <div className="finance-chart-empty"><ChartPie size={25}/><p>As despesas registadas aparecem aqui por categoria.</p></div> : <>
          <div className="finance-chart"><ResponsiveContainer width="100%" height={210}><PieChart><Pie data={categoryTotals} dataKey="value" nameKey="name" innerRadius={54} outerRadius={82} paddingAngle={3} stroke="none">{categoryTotals.map((entry, index) => <Cell key={entry.name} fill={chartColors[index % chartColors.length]}/>)}</Pie><Tooltip formatter={value => money(Number(value))}/></PieChart></ResponsiveContainer><div className="finance-chart-total"><small>TOTAL</small><strong>{money(totals.expense)}</strong></div></div>
          <ul className="finance-legend">{categoryTotals.slice(0, 6).map((entry, index) => <li key={entry.name}><span className="finance-legend-dot" style={{ backgroundColor: chartColors[index % chartColors.length] }}/><span>{entry.name}</span><strong>{money(entry.value)}</strong></li>)}</ul>
        </>}
      </section>
    </div>

    {dialogOpen && <div className="dialog-backdrop finance-dialog-backdrop" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget && !isSaving) closeDialog(); }}><section className="task-dialog finance-dialog" role="dialog" aria-modal="true" aria-labelledby="finance-dialog-title">
      <header className="dialog-header"><div><span className="eyebrow">{editing ? "ATUALIZE O SEU REGISTO" : form.type === "income" ? "ENTRADA DE DINHEIRO" : "SAÍDA DE DINHEIRO"}</span><h2 id="finance-dialog-title">{editing ? "Editar transação" : form.type === "income" ? "Nova receita" : "Nova despesa"}</h2></div><button type="button" className="icon-button" aria-label="Fechar" onClick={closeDialog} disabled={isSaving}><X size={18}/></button></header>
      <form onSubmit={onSubmit}>
        {!editing && <div className="finance-type-switch" role="group" aria-label="Tipo de transação"><button type="button" className={form.type === "income" ? "selected income" : ""} onClick={() => setForm(current => ({ ...current, type: "income" }))}><ArrowDownLeft size={15}/> Receita</button><button type="button" className={form.type === "expense" ? "selected expense" : ""} onClick={() => setForm(current => ({ ...current, type: "expense" }))}><ArrowUpRight size={15}/> Despesa</button></div>}
        <label className="finance-field">Descrição<input autoFocus required maxLength={240} placeholder="Ex.: Supermercado, salário…" value={form.description} onChange={event => setForm(current => ({ ...current, description: event.target.value }))}/></label>
        <div className="finance-form-row"><label className="finance-field">Valor (R$)<input required type="number" min="0.01" step="0.01" inputMode="decimal" placeholder="0,00" value={form.amount} onChange={event => setForm(current => ({ ...current, amount: event.target.value }))}/></label><label className="finance-field">Data<input required type="date" value={form.date} onChange={event => setForm(current => ({ ...current, date: event.target.value }))}/></label></div>
        <label className="finance-field">Categoria<input required maxLength={80} placeholder="Ex.: Moradia, alimentação…" value={form.category} onChange={event => setForm(current => ({ ...current, category: event.target.value }))}/></label>
        <footer className="dialog-footer"><button type="button" className="button-quiet" onClick={closeDialog} disabled={isSaving}>Cancelar</button><button type="submit" className="button-primary" disabled={isSaving}>{isSaving && <LoaderCircle size={15} className="finance-spinner"/>}{isSaving ? "A guardar…" : editing ? "Guardar alterações" : "Registar transação"}</button></footer>
      </form>
    </section></div>}
  </section>;
}
