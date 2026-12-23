import { Fragment, useRef, useState } from 'react';
import { Plus, X, ArrowDownRight, ArrowUpRight, PiggyBank, Pencil, Check, Settings2, Trash2, MessageSquare } from 'lucide-react';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip } from 'recharts';
import { useData } from '../context/DataContext';
import MonthSelector from '../components/MonthSelector';
import { formatCurrency } from '../utils/format';
import { calcYearMonths } from '../utils/calculations';
import { MONTH_NAMES_FULL_PT, MONTH_NAMES_PT } from '../types';
import type { LineItem } from '../types';

// 'investments' is the extraordinary-expenses table; real investments are types inside 'savings'.
type Kind = 'income' | 'expenses' | 'investments' | 'savings';

// Colours match the Table page's sections.
const KINDS: Record<Kind, { title: string; noun: string; text: string; button: string; centre: string }> = {
  income:      { title: 'Income',                 noun: 'income',                text: 'text-emerald-600', button: 'bg-emerald-600 hover:bg-emerald-700', centre: 'Earned this month' },
  expenses:    { title: 'Expenses',               noun: 'expense',               text: 'text-red-600',     button: 'bg-red-500 hover:bg-red-600', centre: 'Spent this month' },
  investments: { title: 'Extraordinary expenses', noun: 'extraordinary expense', text: 'text-violet-600',  button: 'bg-violet-600 hover:bg-violet-700', centre: 'Extraordinary this month' },
  savings:     { title: 'Savings',                noun: 'savings',               text: 'text-teal-600',    button: 'bg-teal-600 hover:bg-teal-700', centre: 'Saved this month' },
};

// Donut slice shades per kind, darkest first.
const SHADES: Record<Kind, string[]> = {
  income:      ['#047857', '#059669', '#10b981', '#34d399', '#6ee7b7', '#a7f3d0'],
  expenses:    ['#b91c1c', '#dc2626', '#ef4444', '#f87171', '#fca5a5', '#fecaca'],
  investments: ['#6d28d9', '#7c3aed', '#8b5cf6', '#a78bfa', '#c4b5fd', '#ddd6fe'],
  savings:     ['#0f766e', '#0d9488', '#14b8a6', '#2dd4bf', '#5eead4', '#99f6e4'],
};
const shade = (kind: Kind, i: number) => SHADES[kind][i % SHADES[kind].length];

// Spend-rate strip colours: a distinct hue per category.
const STRIP = ['#f97316', '#ef4444', '#eab308', '#8b5cf6', '#3b82f6', '#14b8a6', '#ec4899', '#84cc16', '#64748b', '#06b6d4'];

const pct = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 0);
const fmtPct = (v: number) => `${Math.round(v)}%`;

const NEW_CATEGORY = '__new__';

const ALL_KINDS: Kind[] = ['income', 'expenses', 'investments', 'savings'];

// Comments live in a value's note, one per line.
const noteLines = (note?: string) => (note ?? '').split('\n').map(l => l.trim()).filter(Boolean);
interface CommentEntry { key: string; kind: Kind; item: LineItem; index: number; text: string }

// Types in other sections that are really money kept; counted in My savings.
const LINKED_INVESTMENTS = { expenses: ['Investments'], investments: ['Stocks'] };

// Category names used anywhere in the year, in column order.
function categoryNames(items: LineItem[], year: number): string[] {
  const order = new Map<string, number>();
  items.filter(i => i.year === year).forEach(i => {
    const cur = order.get(i.name) ?? Infinity;
    if ((i.sortOrder ?? 99) < cur) order.set(i.name, i.sortOrder ?? 99);
  });
  return [...order.entries()].sort((a, b) => a[1] - b[1]).map(([n]) => n);
}

export default function Home() {
  const {
    state, loading, upsertLineItem, deleteLineItem, updateYearConfig,
    selectedYear, selectedMonth, setSelectedYear, setSelectedMonth,
    getAvailableYears, pendingYear, getMonthsForYear, getYearConfig, updateMonthMeta, loadedYear,
  } = useData();
  const availableYears = getAvailableYears();

  const [adding, setAdding] = useState<Kind | null>(null);
  const [category, setCategory] = useState('');
  const [newCategory, setNewCategory] = useState('');
  const [amount, setAmount] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  // Changes each time the add form opens or closes.
  const formSession = useRef(0);
  const retryId = useRef<{ key: string; id: string } | null>(null);
  const [lastAdded, setLastAdded] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  // Show only one type's comments in the Comments card (null = all).
  const [commentFilter, setCommentFilter] = useState<{ kind: Kind; name: string } | null>(null);
  const commentsRef = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<Kind>('expenses');
  // 'year' shows the whole selected year; entering/editing values needs a month.
  const [period, setPeriod] = useState<'month' | 'year'>('month');
  const [managing, setManaging] = useState<Kind | null>(null);

  // Wait for the selected year's rows too, so totals never flash €0,00.
  if (loading || loadedYear !== selectedYear) {
    return <div className="flex items-center justify-center h-64 text-gray-400">Loading…</div>;
  }

  const openAdd = (kind: Kind) => {
    const names = categoryNames(state[kind], selectedYear);
    formSession.current++;
    setSaveError(null);
    setAdding(kind);
    setCategory(names[0] ?? NEW_CATEGORY);
    setNewCategory('');
    setAmount('');
    setComment('');
    setLastAdded(null);
  };

  const closeAdd = () => { formSession.current++; setSaveError(null); setAdding(null); };

  // Non-zero items of one kind for a month, in column order.
  const monthItems = (kind: Kind, month = selectedMonth) => {
    const order = categoryNames(state[kind], selectedYear);
    return state[kind]
      .filter(i => i.year === selectedYear && i.month === month && i.amount !== 0)
      .sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  };
  const sum = (items: LineItem[]) => items.reduce((s, i) => s + i.amount, 0);
  const totalsFor = (month: number) => ({
    income: sum(monthItems('income', month)),
    expenses: sum(monthItems('expenses', month)),
    investments: sum(monthItems('investments', month)),
  });
  const isYear = period === 'year';
  const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);

  // Whole-year totals per type, as one row per type.
  const yearItems = (kind: Kind): LineItem[] => {
    const byName = new Map<string, number>();
    state[kind].filter(i => i.year === selectedYear).forEach(i => byName.set(i.name, (byName.get(i.name) ?? 0) + i.amount));
    return categoryNames(state[kind], selectedYear)
      .map(name => ({ id: `${kind}:${name}`, year: selectedYear, month: 0, name, amount: Math.round((byName.get(name) ?? 0) * 100) / 100 }))
      .filter(i => i.amount !== 0);
  };
  const periodItems = (kind: Kind) => (isYear ? yearItems(kind) : monthItems(kind));

  const addTotals = (a: ReturnType<typeof totalsFor>, b: ReturnType<typeof totalsFor>) =>
    ({ income: a.income + b.income, expenses: a.expenses + b.expenses, investments: a.investments + b.investments });
  const totals = isYear
    ? MONTHS.map(totalsFor).reduce(addTotals)
    : totalsFor(selectedMonth);
  const prevTotals = totalsFor(selectedMonth - 1);

  // A source of savings money: a whole kind, or only some of its types.
  type Source = { kind: Kind; only?: string[] };
  // Investments recorded as spending instead of in the Savings section.
  const LINKED_SOURCES: Source[] = [
    { kind: 'expenses', only: LINKED_INVESTMENTS.expenses },
    { kind: 'investments', only: LINKED_INVESTMENTS.investments },
  ];
  const matches = (src: Source, name: string) =>
    !src.only || src.only.some(o => o.toLowerCase() === name.toLowerCase());
  const itemsOf = (sources: Source[]) =>
    sources.flatMap(src => state[src.kind]
      .filter(i => i.year === selectedYear && matches(src, i.name))
      .map(i => ({ item: i, src })));

  // Sum for every month of the year (index 0 = January).
  const perMonth = (sources: Source[]) => {
    const totals = Array(12).fill(0) as number[];
    itemsOf(sources).forEach(({ item }) => { totals[item.month - 1] += item.amount; });
    return totals.map(v => Math.round(v * 100) / 100);
  };
  const linkedByMonth = perMonth(LINKED_SOURCES);
  const savingsByMonth = perMonth([{ kind: 'savings' }, ...LINKED_SOURCES]);

  // Balances at the end of a month:
  //   Balance   = everything you have: bank + savings
  //   Available = what's in the bank: Balance − savings
  // The Table page's BALANCE column already includes savings but treats the
  // "Investments"/"Stocks" types as spending, so add those back here.
  const yearCalc = calcYearMonths(
    getMonthsForYear(selectedYear), state.income, state.expenses, state.investments, state.savings,
    getYearConfig(selectedYear).initialBalance, state.savings,
  );
  const balancesAt = (month: number) => {
    const c = yearCalc.find(m => m.month === month);
    const upTo = (byMonth: number[]) => byMonth.slice(0, month).reduce((s, v) => s + v, 0);
    const bal = (c?.totalBalance ?? 0) + upTo(linkedByMonth);
    return {
      balance: bal,
      available: bal - (c?.totalSavingsBalance ?? 0) - upTo(linkedByMonth),
      kept: c ? c.calc.cashIn - c.calc.gastosR - (c.calc.savingsTotal) : 0,
    };
  };
  const { balance, available: availableBalance } = balancesAt(isYear ? 12 : selectedMonth);
  const monthMeta = state.months.find(m => m.year === selectedYear && m.month === selectedMonth);

  // Expected expenses (G.EX.) vs real (G.REAL): per month, or summed for the year.
  const expected = isYear
    ? (yearCalc.some(m => m.gastosExOverride != null) ? yearCalc.reduce((s, m) => s + m.calc.gastosEx, 0) : null)
    : monthMeta?.gastosExOverride ?? null;

  const changeYear = (year: number) => {
    if (pendingYear !== null) return; // finish or discard the new year on the Table page first
    void setSelectedYear(year);
  };
  const sortedYears = [...availableYears].sort((x, y) => x - y);
  const prevYear = sortedYears.filter(y => y < selectedYear).pop();
  const nextYear = sortedYears.find(y => y > selectedYear);

  // Rename or remove a type for the whole selected year (every month's value).
  const itemsNamed = (kind: Kind, name: string) => state[kind].filter(i => i.year === selectedYear && i.name === name);
  const renameType = async (kind: Kind, from: string, to: string) => {
    await Promise.all(itemsNamed(kind, from).map(i => upsertLineItem(kind, { ...i, name: to })));
  };
  const deleteType = async (kind: Kind, name: string) => {
    await Promise.all(itemsNamed(kind, name).map(i => deleteLineItem(kind, i.id)));
  };

  const submit = async () => {
    if (!adding || saving) return;
    const raw = amount.trim();
    const value = raw === '' ? 0 : parseFloat(raw.replace(',', '.'));
    const name = (category === NEW_CATEGORY ? newCategory : category).trim();
    const note = comment.trim();
    setLastAdded(null);
    if (!name) { setSaveError('Give the new type a name.'); return; }
    if (isNaN(value)) { setSaveError('That value is not a number.'); return; }
    // A value, a comment, or both.
    if (value === 0 && !note) { setSaveError('Enter a value or a comment.'); return; }

    const session = formSession.current;
    setSaveError(null);
    setSaving(true);
    const existing = state[adding].find(
      i => i.year === selectedYear && i.month === selectedMonth && i.name === name
    );
    const total = Math.round(((existing?.amount ?? 0) + value) * 100) / 100;
    const notes = note ? [...noteLines(existing?.note), note].join('\n') : existing?.note;
    let saved = false;
    try {
      if (existing) {
        saved = await upsertLineItem(adding, { ...existing, amount: total, note: notes }, { revertOnFail: true });
      } else {
        // Keep the new category's position consistent with the year's other months.
        const sibling = state[adding].find(i => i.year === selectedYear && i.name === name);
        // Retrying a failed save reuses its id, in case the first try did reach the server.
        const key = [adding, selectedYear, selectedMonth, name].join('|');
        if (retryId.current?.key !== key) retryId.current = { key, id: crypto.randomUUID() };
        saved = await upsertLineItem(adding, {
          id: retryId.current.id,
          year: selectedYear,
          month: selectedMonth,
          name,
          amount: total,
          note: notes,
          sortOrder: sibling?.sortOrder ?? 99,
        }, { revertOnFail: true });
        if (saved) retryId.current = null;
      }
    } finally {
      setSaving(false);
    }
    if (!saved) {
      setSaveError(`Couldn't save ${value !== 0 ? formatCurrency(value) : 'the comment'} to ${name}. Check your connection and try again.`);
      return; // keep what was typed
    }
    // Closed (or reopened) while saving: leave the form as it is now.
    if (session !== formSession.current) return;
    setLastAdded(value !== 0
      ? `${formatCurrency(value)} added to ${name} — now ${formatCurrency(total)}${note ? ' · comment saved' : ''}`
      : `Comment added to ${name}`);
    // Stay open for quick consecutive entries; keep the category selected.
    if (category === NEW_CATEGORY) setCategory(name);
    setAmount('');
    setComment('');
  };

  // ── Comments: stored one per line in each value's note ──────────────────
  const periodRows = (kind: Kind) => state[kind].filter(
    i => i.year === selectedYear && (isYear || i.month === selectedMonth)
  );
  const comments: CommentEntry[] = ALL_KINDS.flatMap(kind => periodRows(kind).flatMap(item =>
    noteLines(item.note).map((text, index) => ({ key: `${item.id}:${index}`, kind, item, index, text }))
  )).sort((x, y) => x.item.month - y.item.month || ALL_KINDS.indexOf(x.kind) - ALL_KINDS.indexOf(y.kind));
  const commentCount = (kind: Kind, name: string) => comments.filter(c => c.kind === kind && c.item.name === name).length;
  const writeLines = async (c: CommentEntry, lines: string[]) => {
    await upsertLineItem(c.kind, { ...c.item, note: lines.length ? lines.join('\n') : undefined });
  };
  const editComment = (c: CommentEntry, text: string) => {
    const lines = noteLines(c.item.note);
    lines[c.index] = text;
    return writeLines(c, lines);
  };
  const deleteComment = (c: CommentEntry) => writeLines(c, noteLines(c.item.note).filter((_, i) => i !== c.index));
  const showComments = (kind: Kind, name: string) => {
    setCommentFilter({ kind, name });
    commentsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const names = adding ? categoryNames(state[adding], selectedYear) : [];
  const current = adding
    ? state[adding].find(
        i => i.year === selectedYear && i.month === selectedMonth
          && i.name === (category === NEW_CATEGORY ? newCategory.trim() : category)
      )?.amount ?? 0
    : 0;

  return (
    <div className="space-y-4 sm:space-y-6 pb-20 md:pb-0">
      <div className="sm:hidden flex p-0.5 bg-gray-100 rounded-xl" role="tablist" aria-label="Period">
          {(['month', 'year'] as const).map(p => (
            <button key={p} role="tab" aria-selected={period === p} onClick={() => setPeriod(p)}
              className={`flex-1 h-9 text-sm rounded-lg transition-colors ${
                period === p ? 'bg-white shadow-sm font-semibold text-gray-900' : 'text-gray-500 hover:text-gray-800'
              }`}>
              {p === 'month' ? 'Month' : 'Year'}
            </button>
          ))}
        </div>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-gray-900">
            {isYear ? selectedYear : `${MONTH_NAMES_FULL_PT[selectedMonth - 1]} ${selectedYear}`}
          </h1>
        </div>
        <div className="flex items-center gap-2 shrink-0">
        <div className="hidden sm:flex p-0.5 bg-gray-100 rounded-lg" role="tablist" aria-label="Period">
          {(['month', 'year'] as const).map(p => (
            <button key={p} role="tab" aria-selected={period === p} onClick={() => setPeriod(p)}
              className={`px-2.5 sm:px-3 h-9 sm:h-8 text-sm rounded-md transition-colors ${
                period === p ? 'bg-white shadow-sm font-semibold text-gray-900' : 'text-gray-500 hover:text-gray-800'
              }`}>
              {p === 'month' ? 'Month' : 'Year'}
            </button>
          ))}
        </div>
        {isYear ? (
          <div className="flex items-center gap-1">
            <button onClick={() => prevYear && changeYear(prevYear)} disabled={!prevYear} title="Previous year"
              className="w-10 h-10 sm:w-7 sm:h-[34px] flex items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 disabled:opacity-30 shadow-sm">‹</button>
            <span className="px-3 h-10 sm:h-[34px] flex items-center rounded-lg border border-gray-200 bg-white text-base sm:text-sm font-medium text-gray-700 shadow-sm tabular-nums">{selectedYear}</span>
            <button onClick={() => nextYear && changeYear(nextYear)} disabled={!nextYear} title="Next year"
              className="w-10 h-10 sm:w-7 sm:h-[34px] flex items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 disabled:opacity-30 shadow-sm">›</button>
          </div>
        ) : (
        <MonthSelector
          selectedYear={selectedYear}
          selectedMonth={selectedMonth}
          availableYears={availableYears}
          onChange={(year, month) => {
            if (year !== selectedYear) {
              if (pendingYear !== null) return; // finish or discard the new year on the Table page first
              void setSelectedYear(year).then(() => setSelectedMonth(month));
              return;
            }
            void setSelectedMonth(month);
          }}
        />
        )}
        </div>
      </div>
      {/* Each figure stays whole; on narrow phones they wrap as units. */}
      <div className="!mt-1 flex flex-wrap items-center gap-x-3 sm:gap-x-4 gap-y-0.5 text-xs sm:text-sm text-gray-500 tabular-nums">
        <span className="whitespace-nowrap inline-flex items-center gap-1">
          Start
          <InlineMoney value={getYearConfig(selectedYear).initialBalance}
            title={`Starting balance for ${selectedYear}`}
            onSave={v => updateYearConfig({ year: selectedYear, initialBalance: v })} />
        </span>
        <span className="whitespace-nowrap">
          {isYear ? 'Balance at year end' : 'Balance'}{' '}
          <span className={`font-semibold ${balance < 0 ? 'text-red-600' : 'text-blue-600'}`}>{formatCurrency(balance)}</span>
        </span>
        <span className="whitespace-nowrap">
          Available <span className={`font-semibold ${availableBalance < 0 ? 'text-red-600' : 'text-blue-600'}`}>{formatCurrency(availableBalance)}</span>
        </span>
      </div>

      <Summary
        income={totals.income}
        outcome={totals.expenses + totals.investments}
        prevIncome={prevTotals.income}
        prevOutcome={prevTotals.expenses + prevTotals.investments}
        hasPrev={!isYear && selectedMonth > 1}
        expected={expected}
        realExpenses={totals.expenses}
        onSaveExpected={!isYear && monthMeta ? (v => updateMonthMeta({ ...monthMeta, gastosExOverride: v })) : undefined}
      />

      {isYear && (
        <ByMonth
          rows={MONTHS.filter(m => yearCalc.some(c => c.month === m)).map(m => ({ month: m, ...balancesAt(m) }))}
          onOpen={m => { setPeriod('month'); void setSelectedMonth(m); }}
        />
      )}

      <SpendRate
        items={[...periodItems('expenses'), ...periodItems('investments')]}
        prevItems={isYear ? [] : [...monthItems('expenses', selectedMonth - 1), ...monthItems('investments', selectedMonth - 1)]}
        income={totals.income}
        hasPrev={!isYear && selectedMonth > 1}
      />

      <div className="grid grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-5">
        <div className="lg:col-span-3 order-2 lg:order-1 min-w-0">
          <Breakdown
            tab={tab}
            onTab={setTab}
            items={periodItems(tab)}
            period={period}
            onAdd={isYear ? undefined : () => openAdd(tab)}
            onEdit={isYear ? undefined : async (item, amount) => { await upsertLineItem(tab, { ...item, amount }); }}
            onManage={() => setManaging(tab)}
            commentCount={name => commentCount(tab, name)}
            onComments={name => showComments(tab, name)}
          />
        </div>
        {/* Phone: the savings sum above the breakdown. */}
        <div className="lg:col-span-2 order-1 lg:order-2 content-start">
          <Holdings
            title="My savings" style={HOLDINGS.savings}
            year={selectedYear} byMonth={savingsByMonth}
            onAdd={isYear ? undefined : () => openAdd('savings')}
          />
        </div>
      </div>

      {/* Phone: floating add button above the tab bar, for the selected tab. */}
      {!adding && !isYear && (
        <button onClick={() => openAdd(tab)} aria-label={`Add ${KINDS[tab].noun}`}
          className={`md:hidden fixed right-4 z-30 w-14 h-14 rounded-full shadow-lg text-white flex items-center justify-center active:scale-95 transition ${KINDS[tab].button}`}
          style={{ bottom: 'calc(5rem + env(safe-area-inset-bottom, 0px))' }}>
          <Plus className="w-6 h-6" />
        </button>
      )}

      <div ref={commentsRef} className="scroll-mt-20">
        <Comments
          entries={commentFilter ? comments.filter(c => c.kind === commentFilter.kind && c.item.name === commentFilter.name) : comments}
          filter={commentFilter ? `${commentFilter.name} · ${KINDS[commentFilter.kind].title}` : null}
          onClearFilter={() => setCommentFilter(null)}
          showMonth={isYear}
          when={isYear ? String(selectedYear) : `${MONTH_NAMES_FULL_PT[selectedMonth - 1]} ${selectedYear}`}
          onEdit={editComment}
          onDelete={deleteComment}
        />
      </div>

      {managing && (
        <ManageTypes
          title={KINDS[managing].title}
          year={selectedYear}
          types={categoryNames(state[managing], selectedYear).map(name => {
            const items = itemsNamed(managing, name);
            return { name, total: items.reduce((s, i) => s + i.amount, 0), months: items.filter(i => i.amount !== 0).length };
          })}
          onRename={(from, to) => renameType(managing, from, to)}
          onDelete={name => deleteType(managing, name)}
          onClose={() => setManaging(null)}
        />
      )}

      {/* A save that failed after the form was closed. */}
      {saveError && !adding && (
        <div role="alert" className="fixed z-50 inset-x-4 top-16 sm:inset-x-auto sm:right-6 sm:w-96 flex items-start gap-2 p-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl shadow-lg">
          <span className="flex-1">{saveError}</span>
          <button onClick={() => setSaveError(null)} aria-label="Dismiss" className="p-1 -m-1"><X className="w-4 h-4" /></button>
        </div>
      )}

      {adding && (
        <>
          <div className="fixed inset-0 z-50 bg-black/30" onClick={closeAdd} />
          {/* Bottom sheet on phones, centred dialog from sm up. */}
          <form
            onSubmit={e => { e.preventDefault(); void submit(); }}
            className="fixed z-50 inset-x-0 bottom-0 rounded-t-3xl px-5 pt-5 bg-white shadow-2xl border border-gray-100 space-y-4
              sm:inset-x-auto sm:bottom-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl sm:p-6 sm:w-[22rem]"
            style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom, 0px))' }}
          >
            <div className="mx-auto w-10 h-1 rounded-full bg-gray-200 sm:hidden" />
            <div className="flex items-center justify-between">
              <h3 className="text-base sm:text-sm font-bold text-gray-800">
                Add {KINDS[adding].noun} · {MONTH_NAMES_FULL_PT[selectedMonth - 1]}
              </h3>
              <button type="button" onClick={closeAdd} aria-label="Close" className="p-2 -m-2 text-gray-400 hover:text-gray-600">
                <X className="w-5 h-5 sm:w-4 sm:h-4" />
              </button>
            </div>

            <label className="block">
              <span className="text-xs text-gray-500">Type</span>
              <select
                value={category}
                onChange={e => setCategory(e.target.value)}
                className="mt-1 w-full text-base sm:text-sm bg-white border border-gray-200 rounded-xl sm:rounded-lg px-3 py-3 sm:py-2 focus:outline-none focus:ring-1 focus:ring-violet-400"
              >
                {names.map(n => <option key={n} value={n}>{n}</option>)}
                <option value={NEW_CATEGORY}>+ New type…</option>
              </select>
            </label>

            {category === NEW_CATEGORY && (
              <label className="block">
                <span className="text-xs text-gray-500">New type name</span>
                <input
                  value={newCategory}
                  onChange={e => setNewCategory(e.target.value)}
                  autoFocus
                  className="mt-1 w-full text-base sm:text-sm bg-white border border-gray-200 rounded-xl sm:rounded-lg px-3 py-3 sm:py-2 focus:outline-none focus:ring-1 focus:ring-violet-400"
                />
              </label>
            )}

            <label className="block">
              <span className="text-xs text-gray-500">Value</span>
              <input
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={e => setAmount(e.target.value)}
                autoFocus={category !== NEW_CATEGORY}
                placeholder="0,00"
                className="mt-1 w-full text-2xl sm:text-sm font-semibold sm:font-normal border border-gray-200 rounded-xl sm:rounded-lg px-3 py-3 sm:py-2 tabular-nums focus:outline-none focus:ring-1 focus:ring-violet-400"
              />
              <span className="text-xs text-gray-400 mt-1 block">
                Current this month: {formatCurrency(current)}
              </span>
            </label>

            <label className="block">
              <span className="text-xs text-gray-500">Comment <span className="text-gray-400">(optional)</span></span>
              <input
                value={comment}
                onChange={e => setComment(e.target.value)}
                placeholder="e.g. Lidl, birthday dinner…"
                className="mt-1 w-full text-base sm:text-sm bg-white border border-gray-200 rounded-xl sm:rounded-lg px-3 py-3 sm:py-2 focus:outline-none focus:ring-1 focus:ring-violet-400"
              />
            </label>

            {lastAdded && <p className="text-xs text-emerald-600">{lastAdded}</p>}
            {saveError && <p role="alert" className="text-xs text-red-600">{saveError}</p>}

            <div className="flex gap-2">
              <button type="button" onClick={closeAdd}
                className="flex-1 py-3 sm:py-2 text-base sm:text-sm font-semibold text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-xl sm:rounded-lg transition-colors">
                Done
              </button>
              <button type="submit" disabled={saving}
                className="flex-1 py-3 sm:py-2 text-base sm:text-sm font-semibold text-white bg-violet-600 hover:bg-violet-700 disabled:opacity-50 rounded-xl sm:rounded-lg transition-colors">
                {saving ? 'Saving…' : 'Add'}
              </button>
            </div>
          </form>
        </>
      )}
    </div>
  );
}

// ── Income vs outcome ──────────────────────────────────────────────────────
function Change({ now, before, goodWhenUp }: { now: number; before: number; goodWhenUp: boolean }) {
  if (before === 0) return null;
  const diff = ((now - before) / Math.abs(before)) * 100;
  if (Math.round(diff) === 0) return <span className="text-xs text-gray-400">=<span className="hidden sm:inline"> same as last month</span></span>;
  const up = diff > 0;
  const good = up === goodWhenUp;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-medium ${good ? 'text-emerald-600' : 'text-red-600'}`}>
      <Icon className="w-3.5 h-3.5" />{fmtPct(Math.abs(diff))}<span className="hidden sm:inline">&nbsp;vs last month</span>
    </span>
  );
}

// Expected expenses for the month — the Table page's G.EX. column, compared
// with real expenses (G.REAL); the difference is its SALDO column.
// Click to set; clear the field to remove it.
function ExpectedOutcome({ expected, real, onSave }: {
  expected: number | null; real: number; onSave?: (v: number | null) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const done = useRef(false);

  const start = () => {
    if (!onSave) return;
    done.current = false;
    setValue(expected != null ? String(expected).replace('.', ',') : '');
    setEditing(true);
  };
  const save = async () => {
    if (done.current) return;
    done.current = true;
    setEditing(false);
    const trimmed = value.trim();
    const parsed = Math.round(parseFloat(trimmed.replace(',', '.')) * 100) / 100;
    const next = trimmed === '' ? null : isNaN(parsed) ? expected : parsed;
    if (next !== expected && onSave) await onSave(next);
  };

  const left = expected != null ? expected - real : 0;
  return (
    <div className="mt-3 pt-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs">
      <span className="text-gray-500">Expected</span>
      {editing ? (
        <form onSubmit={e => { e.preventDefault(); void save(); }}>
          <input autoFocus inputMode="decimal" value={value} placeholder="not set"
            onChange={e => setValue(e.target.value)}
            onFocus={e => e.target.select()}
            onKeyDown={e => { if (e.key === 'Escape') { done.current = true; setEditing(false); } }}
            onBlur={() => void save()}
            className="w-28 sm:w-24 text-base sm:text-xs text-right tabular-nums border border-gray-300 rounded-md px-2 py-1 focus:outline-none focus:ring-1 focus:ring-violet-400" />
        </form>
      ) : (
        <button onClick={start} title="Set expected expenses"
          className="group flex items-center gap-1 font-semibold tabular-nums text-gray-800 rounded px-1 -mr-1 hover:bg-gray-50">
          {expected != null ? formatCurrency(expected) : <span className="font-normal text-gray-400">not set</span>}
          {onSave && <Pencil className="w-3 h-3 text-gray-300 group-hover:text-gray-500" />}
        </button>
      )}
      {expected != null && !editing && (
        <span className={`basis-full text-right tabular-nums ${left >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
          {formatCurrency(Math.abs(left))} {left >= 0 ? 'left' : 'over'} · real expenses {formatCurrency(real)}
        </span>
      )}
    </div>
  );
}

function Summary({ income, outcome, prevIncome, prevOutcome, hasPrev, expected, realExpenses, onSaveExpected }: {
  income: number; outcome: number; prevIncome: number; prevOutcome: number; hasPrev: boolean;
  expected: number | null; realExpenses: number; onSaveExpected?: (v: number | null) => Promise<void>;
}) {
  const kept = income - outcome;
  const spentPct = pct(outcome, income);
  const keptPct = income > 0 ? Math.max(0, 100 - spentPct) : 0;
  // Phone: three compact tiles in one row; sm and up: full cards.
  const card = 'bg-white rounded-2xl border border-gray-200 shadow-sm p-3 sm:p-5 min-w-0';
  const label = 'text-[10px] sm:text-xs font-semibold text-gray-500 uppercase tracking-wide';
  // Long amounts (year totals) get a smaller size on phones instead of being cut off.
  const value = (v: number) =>
    `${formatCurrency(v).length > 10 ? 'text-xs' : 'text-sm'} sm:text-2xl font-bold tabular-nums mt-0.5 sm:mt-1 whitespace-nowrap`;
  const note = 'text-[10px] sm:text-xs text-gray-400 mt-1 sm:mt-1.5 leading-tight';
  const bar = (v: number, colour: string) => (
    <div className="mt-2 sm:mt-3 h-1.5 sm:h-2.5 rounded-full bg-gray-100 overflow-hidden">
      <div className={`h-full rounded-full ${colour}`} style={{ width: `${Math.min(100, v)}%` }} />
    </div>
  );
  return (
    <div className="space-y-2 sm:space-y-0">
      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        <div className={card}>
          <p className={label}>Income</p>
          <p className={`${value(income)} text-emerald-600`}>{formatCurrency(income)}</p>
          {hasPrev && <Change now={income} before={prevIncome} goodWhenUp />}
          {bar(income > 0 ? 100 : 0, 'bg-emerald-500')}
        </div>
        <div className={card}>
          <p className={label}>Outcome</p>
          <p className={`${value(outcome)} text-red-600`}>{formatCurrency(outcome)}</p>
          {hasPrev && <Change now={outcome} before={prevOutcome} goodWhenUp={false} />}
          {bar(spentPct, spentPct > 100 ? 'bg-red-600' : 'bg-red-400')}
          <p className={note}>{fmtPct(spentPct)}<span className="hidden sm:inline"> of income</span> spent</p>
          <div className="hidden sm:block">
            <ExpectedOutcome expected={expected} real={realExpenses} onSave={onSaveExpected} />
          </div>
        </div>
        <div className={card}>
          <p className={label}>Kept</p>
          <p className={`${value(kept)} ${kept >= 0 ? 'text-blue-600' : 'text-red-600'}`}>{formatCurrency(kept)}</p>
          <span className="hidden sm:inline text-xs text-gray-400">income minus outcome</span>
          {bar(keptPct, 'bg-blue-500')}
          <p className={note}>{fmtPct(keptPct)}<span className="hidden sm:inline"> of income</span> kept</p>
        </div>
      </div>
      {/* Phone: expected outcome gets its own full-width row. */}
      <div className="sm:hidden bg-white rounded-2xl border border-gray-200 shadow-sm px-3 pb-3 [&>div]:mt-0 [&>div]:border-t-0">
        <ExpectedOutcome expected={expected} real={realExpenses} onSave={onSaveExpected} />
      </div>
    </div>
  );
}

// ── Where the money went, as a share of income ─────────────────────────────
function SpendRate({ items, prevItems, income, hasPrev }: {
  items: LineItem[]; prevItems: LineItem[]; income: number; hasPrev: boolean;
}) {
  // Same type can appear in both expenses and extraordinary: merge by name.
  const merge = (list: LineItem[]) => {
    const m = new Map<string, number>();
    list.forEach(i => m.set(i.name, (m.get(i.name) ?? 0) + i.amount));
    return m;
  };
  const now = [...merge(items).entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  const before = merge(prevItems);
  const total = now.reduce((s, [, v]) => s + v, 0);
  if (now.length === 0) return null;
  const base = income > 0 ? income : total;

  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-5">
      <div className="flex items-baseline justify-between mb-4">
        <h2 className="text-sm font-semibold text-gray-800">Current spend rate</h2>
        <span className="text-xs text-gray-400">{income > 0 ? 'share of income' : 'share of outcome'}</span>
      </div>
      <div className="flex flex-nowrap sm:flex-wrap overflow-x-auto -mx-5 px-5 sm:mx-0 sm:px-0 gap-x-5 gap-y-3 mb-4 pb-1 sm:pb-0">
        {now.map(([name, value], i) => {
          const share = pct(value, base);
          const prev = before.get(name);
          const delta = hasPrev && prev ? pct(value, base) - pct(prev, base) : null;
          return (
            <div key={name} className="flex items-center gap-2 min-w-0 shrink-0">
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: STRIP[i % STRIP.length] }} />
              <div className="min-w-0">
                <p className="text-xs text-gray-600 truncate max-w-[9rem]">{name}</p>
                <p className="text-xs tabular-nums">
                  <span className="font-semibold text-gray-800">{fmtPct(share)}</span>
                  {delta !== null && Math.round(delta) !== 0 && (
                    <span className={`ml-1 ${delta > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                      {delta > 0 ? '+' : '−'}{fmtPct(Math.abs(delta))}
                    </span>
                  )}
                </p>
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex h-3 rounded-full overflow-hidden bg-gray-100 gap-0.5">
        {now.map(([name, value], i) => (
          <div key={name} title={`${name}: ${formatCurrency(value)}`}
            style={{ width: `${pct(value, Math.max(base, total))}%`, background: STRIP[i % STRIP.length] }} />
        ))}
      </div>
    </div>
  );
}

// ── Category breakdown with tabs and donut ─────────────────────────────────
// Click to edit a value that was already entered; Enter saves, Esc cancels.
// The new value replaces the total (it does not add to it).
function EditableAmount({ item, colour, onSave }: {
  item: LineItem; colour: string; onSave: (item: LineItem, amount: number) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const cancelled = useRef(false);

  const start = () => { cancelled.current = false; setValue(String(item.amount).replace('.', ',')); setEditing(true); };
  const save = async () => {
    if (cancelled.current) return;
    cancelled.current = true; // Enter + blur must not save twice
    const amount = Math.round(parseFloat(value.replace(',', '.')) * 100) / 100;
    setEditing(false);
    if (isNaN(amount) || amount === item.amount) return;
    await onSave(item, amount);
  };

  if (!editing) {
    return (
      <button onClick={start} title="Edit value"
        className={`group flex items-center gap-1.5 text-sm font-semibold tabular-nums rounded-md px-1.5 py-0.5 -mr-1.5 hover:bg-gray-50 ${colour}`}>
        {formatCurrency(item.amount)}
        <Pencil className="w-3.5 h-3.5 text-gray-300 group-hover:text-gray-500" />
      </button>
    );
  }
  return (
    <form onSubmit={e => { e.preventDefault(); void save(); }} className="flex items-center gap-1">
      <input
        autoFocus
        inputMode="decimal"
        value={value}
        onChange={e => setValue(e.target.value)}
        onFocus={e => e.target.select()}
        onKeyDown={e => { if (e.key === 'Escape') { cancelled.current = true; setEditing(false); } }}
        onBlur={() => void save()}
        className="w-28 sm:w-24 text-base sm:text-sm text-right tabular-nums border border-gray-300 rounded-md px-2 py-1 focus:outline-none focus:ring-1 focus:ring-violet-400"
      />
      <button type="submit" onMouseDown={e => e.preventDefault()} title="Save"
        className="p-1 rounded-md text-emerald-600 hover:bg-emerald-50">
        <Check className="w-4 h-4" />
      </button>
    </form>
  );
}

function Breakdown({ tab, onTab, items, period, onAdd, onEdit, onManage, commentCount, onComments }: {
  tab: Kind; onTab: (k: Kind) => void; items: LineItem[]; period: 'month' | 'year';
  onAdd?: () => void; onEdit?: (item: LineItem, amount: number) => Promise<void>; onManage: () => void;
  commentCount: (name: string) => number; onComments: (name: string) => void;
}) {
  const when = period === 'year' ? 'this year' : 'this month';
  const k = KINDS[tab];
  const sorted = [...items].sort((a, b) => b.amount - a.amount);
  const total = sorted.reduce((s, i) => s + i.amount, 0);
  const slices = sorted.filter(i => i.amount > 0);
  const tabs: [Kind, string][] = [['income', 'Income'], ['expenses', 'Expenses'], ['investments', 'Extraordinary'], ['savings', 'Savings']];

  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 sm:p-5 h-full min-w-0">
      <div className="flex items-center justify-between gap-3 mb-4 flex-wrap">
        <h2 className="text-sm font-semibold text-gray-800 uppercase tracking-wide">Category breakdown</h2>
        <div className="flex items-center gap-2">
          <button onClick={onManage} title="Rename or remove types"
            className="flex items-center gap-1.5 px-3 py-2 sm:py-1.5 text-sm font-medium text-gray-600 border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors">
            <Settings2 className="w-4 h-4" /> Types
          </button>
          {onAdd && <button onClick={onAdd}
            className={`hidden md:flex items-center gap-1.5 px-3 py-1.5 text-sm font-semibold text-white rounded-lg transition-colors ${k.button}`}>
            <Plus className="w-4 h-4" /> Add {k.noun}
          </button>}
        </div>
      </div>
      <div className="flex items-center gap-2 mb-5 overflow-x-auto">
        {tabs.map(([key, label]) => (
          <Fragment key={key}>
          {/* Money in/out on the left; money you keep (savings) on the right. */}
          {key === 'savings' && <span aria-hidden className="self-stretch w-px bg-gray-300 mx-1.5 shrink-0" />}
          <button onClick={() => onTab(key)}
            className={`px-3.5 py-2 sm:py-1.5 text-sm rounded-full border whitespace-nowrap shrink-0 transition-colors ${
              tab === key ? 'border-gray-800 text-gray-900 font-semibold' : 'border-gray-200 text-gray-500 hover:text-gray-800'
            }`}>
            {label}
          </button>
          </Fragment>
        ))}
      </div>

      {sorted.length === 0 ? (
        <p className="text-sm text-gray-400 py-16 text-center">Nothing yet {when}.</p>
      ) : (
        <div className="grid gap-6 md:grid-cols-2 items-start">
          <div className="relative h-48 sm:h-56 md:sticky md:top-20">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={slices} dataKey="amount" nameKey="name" innerRadius="68%" outerRadius="95%"
                  paddingAngle={slices.length > 1 ? 2 : 0} stroke="none" startAngle={90} endAngle={-270}>
                  {slices.map((s, i) => <Cell key={s.id} fill={shade(tab, i)} />)}
                </Pie>
                <Tooltip formatter={(v: number) => formatCurrency(v)} />
              </PieChart>
            </ResponsiveContainer>
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
              <p className="text-xl font-bold text-gray-900 tabular-nums">{formatCurrency(total)}</p>
              <p className="text-xs text-gray-400">{k.centre.replace('this month', when)}</p>
            </div>
          </div>
          <ul className="space-y-2">
            {sorted.map((i, idx) => (
              <li key={i.id} className="flex items-center gap-3 rounded-xl border border-gray-100 px-3 py-3 sm:py-2.5">
                <span className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ background: i.amount > 0 ? shade(tab, idx) : '#d1d5db' }} />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-800 truncate">{i.name}</p>
                  <p className="text-xs text-gray-400">{fmtPct(pct(i.amount, total))} of {k.title.toLowerCase()}</p>
                </div>
                {commentCount(i.name) > 0 && (
                  <button onClick={() => onComments(i.name)} title="Show comments"
                    className="flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs text-gray-500 hover:bg-gray-100 tabular-nums">
                    <MessageSquare className="w-3.5 h-3.5" />{commentCount(i.name)}
                  </button>
                )}
                {onEdit
                  ? <EditableAmount key={`${i.id}-${i.amount}`} item={i} colour={k.text} onSave={onEdit} />
                  : <span className={`text-sm font-semibold tabular-nums ${k.text}`}>{formatCurrency(i.amount)}</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// ── Savings ─────────────────────────────────
const HOLDINGS = {
  savings:   { button: 'bg-teal-600 hover:bg-teal-700',     row: 'bg-teal-50/60',   badge: 'bg-teal-100',   icon: 'text-teal-700',   bar: '#14b8a6', barDim: '#ccfbf1', Icon: PiggyBank },
};


// The year's sum (all months), plus an Add button where it makes sense.
function Holdings({ title, style, year, byMonth, onAdd }: {
  title: string; style: typeof HOLDINGS.savings;
  year: number; byMonth: number[]; onAdd?: () => void;
}) {
  const thisYear = Math.round(byMonth.reduce((s, v) => s + v, 0) * 100) / 100;
  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-3 sm:p-5 min-w-0">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-[10px] sm:text-sm font-semibold text-gray-800 uppercase tracking-wide leading-tight">{title}</h2>
          <p className={`${formatCurrency(thisYear).length > 10 ? 'text-xs' : 'text-sm'} sm:text-2xl font-bold tabular-nums mt-0.5 sm:mt-1 whitespace-nowrap ${thisYear < 0 ? 'text-red-600' : style.icon}`}>
            {formatCurrency(thisYear)}
          </p>
          <p className="text-[10px] sm:text-xs text-gray-400">this year<span className="hidden sm:inline"> · {year}</span></p>
        </div>
        {onAdd && (
          <button onClick={onAdd}
            className={`hidden sm:flex items-center gap-1.5 px-3 py-1.5 text-sm font-semibold text-white rounded-lg transition-colors shrink-0 ${style.button}`}>
            <Plus className="w-4 h-4" /> Add
          </button>
        )}
      </div>
    </div>
  );
}

// ── Year view: balances at the end of each month ──────────────────────────
function ByMonth({ rows, onOpen }: {
  rows: { month: number; kept: number; balance: number; available: number }[];
  onOpen: (month: number) => void;
}) {
  const money = (v: number, base: string) => (
    <span className={`tabular-nums ${v < 0 ? 'text-red-600' : base}`}>{formatCurrency(v)}</span>
  );
  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 sm:p-5">
      <h2 className="text-sm font-semibold text-gray-800 uppercase tracking-wide mb-3">By month</h2>
      <div className="grid grid-cols-[3rem_1fr_1fr_1fr] gap-x-2 text-[10px] sm:text-xs font-semibold text-gray-400 uppercase tracking-wide px-2 pb-2 border-b border-gray-100">
        <span>Month</span><span className="text-right">Kept</span><span className="text-right">Balance</span><span className="text-right">Available</span>
      </div>
      <ul>
        {rows.map(r => (
          <li key={r.month}>
            <button onClick={() => onOpen(r.month)} title={`Open ${MONTH_NAMES_FULL_PT[r.month - 1]}`}
              className="w-full grid grid-cols-[3rem_1fr_1fr_1fr] gap-x-2 items-center px-2 py-3 sm:py-2 text-xs sm:text-sm text-left rounded-lg hover:bg-gray-50 border-b border-gray-50 last:border-0">
              <span className="font-semibold text-gray-700">{MONTH_NAMES_PT[r.month - 1]}</span>
              <span className="text-right">{money(r.kept, 'text-gray-700')}</span>
              <span className="text-right font-semibold">{money(r.balance, 'text-blue-600')}</span>
              <span className="text-right">{money(r.available, 'text-blue-500')}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── Small inline money editor (starting balance) ──────────────────────────
function InlineMoney({ value, title, onSave }: { value: number; title: string; onSave: (v: number) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const done = useRef(false);
  const save = async () => {
    if (done.current) return;
    done.current = true;
    setEditing(false);
    const v = Math.round(parseFloat(text.replace(',', '.')) * 100) / 100;
    if (!isNaN(v) && v !== value) await onSave(v);
  };
  if (editing) {
    return (
      <form onSubmit={e => { e.preventDefault(); void save(); }} className="inline">
        <input autoFocus inputMode="decimal" value={text} onChange={e => setText(e.target.value)}
          onFocus={e => e.target.select()}
          onKeyDown={e => { if (e.key === 'Escape') { done.current = true; setEditing(false); } }}
          onBlur={() => void save()}
          className="w-28 text-base sm:text-sm text-right tabular-nums border border-gray-300 rounded-md px-2 py-0.5 focus:outline-none focus:ring-1 focus:ring-violet-400" />
      </form>
    );
  }
  return (
    <button title={title} onClick={() => { done.current = false; setText(String(value).replace('.', ',')); setEditing(true); }}
      className={`group inline-flex items-center gap-1 font-semibold rounded px-0.5 hover:bg-gray-100 ${value < 0 ? 'text-red-600' : 'text-gray-800'}`}>
      {formatCurrency(value)}
      <Pencil className="w-3 h-3 text-gray-300 group-hover:text-gray-500" />
    </button>
  );
}

// ── Rename / remove types for the whole year ──────────────────────────────
function ManageTypes({ title, year, types, onRename, onDelete, onClose }: {
  title: string; year: number;
  types: { name: string; total: number; months: number }[];
  onRename: (from: string, to: string) => Promise<void>;
  onDelete: (name: string) => Promise<void>;
  onClose: () => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const startRename = (name: string) => { setRenaming(name); setNewName(name); setConfirmDelete(null); setError(null); };
  const saveRename = async () => {
    if (!renaming || busy) return;
    const to = newName.trim();
    if (!to || to === renaming) { setRenaming(null); return; }
    // Two types can't share a name in the same month, so don't allow a clash.
    if (types.some(t => t.name !== renaming && t.name.toLowerCase() === to.toLowerCase())) {
      setError(`"${to}" already exists.`);
      return;
    }
    setBusy(true);
    await onRename(renaming, to);
    setBusy(false);
    setRenaming(null);
  };
  const doDelete = async (name: string) => {
    setBusy(true);
    await onDelete(name);
    setBusy(false);
    setConfirmDelete(null);
  };

  return (
    <>
      <div className="fixed inset-0 z-50 bg-black/30" onClick={onClose} />
      <div
        className="fixed z-50 inset-x-0 bottom-0 max-h-[85vh] overflow-y-auto rounded-t-3xl px-5 pt-5 bg-white shadow-2xl border border-gray-100
          sm:inset-x-auto sm:bottom-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl sm:p-6 sm:w-[26rem]"
        style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom, 0px))' }}
      >
        <div className="mx-auto w-10 h-1 rounded-full bg-gray-200 sm:hidden mb-4" />
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-base sm:text-sm font-bold text-gray-800">{title} types · {year}</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="p-2 -m-2 text-gray-400 hover:text-gray-600">
            <X className="w-5 h-5 sm:w-4 sm:h-4" />
          </button>
        </div>
        <p className="text-xs text-gray-400 mb-4">Changes apply to every month of {year}.</p>

        {types.length === 0 ? (
          <p className="text-sm text-gray-400 py-6 text-center">No types yet.</p>
        ) : (
          <ul className="space-y-2">
            {types.map(t => (
              <li key={t.name} className="rounded-xl border border-gray-100 px-3 py-2.5">
                {renaming === t.name ? (
                  <form onSubmit={e => { e.preventDefault(); void saveRename(); }} className="space-y-2">
                    <input autoFocus value={newName} onChange={e => { setNewName(e.target.value); setError(null); }}
                      onKeyDown={e => { if (e.key === 'Escape') setRenaming(null); }}
                      className="w-full text-base sm:text-sm border border-gray-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-1 focus:ring-violet-400" />
                    {error && <p className="text-xs text-red-600">{error}</p>}
                    <div className="flex gap-2">
                      <button type="button" onClick={() => setRenaming(null)}
                        className="flex-1 py-2 text-sm font-semibold text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-lg">Cancel</button>
                      <button type="submit" disabled={busy}
                        className="flex-1 py-2 text-sm font-semibold text-white bg-violet-600 hover:bg-violet-700 disabled:opacity-50 rounded-lg">Save</button>
                    </div>
                  </form>
                ) : confirmDelete === t.name ? (
                  <div className="space-y-2">
                    <p className="text-sm text-gray-700">
                      Remove <span className="font-semibold">{t.name}</span> from all of {year}?
                      {t.months > 0 && <> This deletes {formatCurrency(t.total)} entered in {t.months} {t.months === 1 ? 'month' : 'months'}.</>}
                    </p>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => setConfirmDelete(null)}
                        className="flex-1 py-2 text-sm font-semibold text-gray-600 bg-gray-100 hover:bg-gray-200 rounded-lg">Cancel</button>
                      <button type="button" disabled={busy} onClick={() => void doDelete(t.name)}
                        className="flex-1 py-2 text-sm font-semibold text-white bg-red-500 hover:bg-red-600 disabled:opacity-50 rounded-lg">Remove</button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-gray-800 truncate">{t.name}</p>
                      <p className="text-xs text-gray-400 tabular-nums">{formatCurrency(t.total)} in {year}</p>
                    </div>
                    <button onClick={() => startRename(t.name)} aria-label={`Rename ${t.name}`}
                      className="p-2.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100"><Pencil className="w-4 h-4" /></button>
                    <button onClick={() => { setConfirmDelete(t.name); setRenaming(null); }} aria-label={`Remove ${t.name}`}
                      className="p-2.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50"><Trash2 className="w-4 h-4" /></button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

// ── All comments for the month (or year), editable ────────────────────────
function Comments({ entries, filter, onClearFilter, showMonth, when, onEdit, onDelete }: {
  entries: CommentEntry[]; filter: string | null; onClearFilter: () => void; showMonth: boolean; when: string;
  onEdit: (c: CommentEntry, text: string) => Promise<void>; onDelete: (c: CommentEntry) => Promise<void>;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [text, setText] = useState('');

  const save = async (c: CommentEntry) => {
    const t = text.trim();
    setEditing(null);
    if (!t) await onDelete(c);
    else if (t !== c.text) await onEdit(c, t);
  };

  return (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
        <h2 className="text-sm font-semibold text-gray-800 uppercase tracking-wide flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-gray-400" /> Comments
          <span className="text-xs font-normal normal-case tracking-normal text-gray-400">{when}</span>
        </h2>
        {filter && (
          <button onClick={onClearFilter}
            className="flex items-center gap-1 pl-3 pr-2 py-1 text-xs rounded-full bg-gray-100 text-gray-700 hover:bg-gray-200">
            {filter} <X className="w-3.5 h-3.5" /><span className="sr-only">Show all comments</span>
          </button>
        )}
      </div>
      {entries.length === 0 ? (
        <p className="text-sm text-gray-400 py-4 text-center">
          No comments yet. Add one with a value, using the Comment field.
        </p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {entries.map(c => (
            <li key={c.key} className="py-2.5 flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <p className="text-xs text-gray-400">
                  <span className={`font-medium ${KINDS[c.kind].text}`}>{c.item.name}</span>
                  {showMonth && <> · {MONTH_NAMES_FULL_PT[c.item.month - 1]}</>}
                </p>
                {editing === c.key ? (
                  <form onSubmit={e => { e.preventDefault(); void save(c); }} className="mt-1 flex gap-2">
                    <input autoFocus value={text} onChange={e => setText(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Escape') setEditing(null); }}
                      className="flex-1 min-w-0 text-base sm:text-sm border border-gray-300 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-1 focus:ring-violet-400" />
                    <button type="submit" title="Save" className="p-2 rounded-lg text-emerald-600 hover:bg-emerald-50"><Check className="w-4 h-4" /></button>
                    <button type="button" title="Cancel" onClick={() => setEditing(null)} className="p-2 rounded-lg text-gray-400 hover:bg-gray-100"><X className="w-4 h-4" /></button>
                  </form>
                ) : (
                  <p className="text-sm text-gray-800 break-words">{c.text}</p>
                )}
              </div>
              {editing !== c.key && (
                <div className="flex shrink-0">
                  <button onClick={() => { setEditing(c.key); setText(c.text); }} aria-label="Edit comment"
                    className="p-2 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100"><Pencil className="w-4 h-4" /></button>
                  <button onClick={() => void onDelete(c)} aria-label="Delete comment"
                    className="p-2 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50"><Trash2 className="w-4 h-4" /></button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
