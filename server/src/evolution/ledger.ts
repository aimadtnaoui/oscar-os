import {
  amount,
  isGoal,
  labelKey,
  rate,
  type Entry,
} from "../../../shared/annual/model.js";
import { balance, outflows } from "../../../shared/annual/money.js";
import { aggregate, type Sources } from "./core.js";
import type { Span } from "./periods.js";

export function financial(
  { books, window: w, result: { lines } }: Sources,
  annualOnly = false,
) {
  // The journal has already been corrected and carried forward by nextYear.
  // Only end-of-period stocks are sampled. Flows are differences of prefixes.
  const sources = new Map<string, string>();
  const ledger = books.map((book) => {
    const targets = book.entries.filter(
      (e) => isGoal(e) && e.mode === "income",
    );
    const goal = targets.length === 1 ? targets[0] : undefined;
    const { ledger } = balance(book.entries);
    return {
      undated: ledger.some((m) => m.entry.kind === "loan" && !m.entry.day),
      year: book.year,
      target: goal ? amount(goal) : 0n,
      ledger,
    };
  });
  const flows = new Map<string, { day: string; sum: bigint }[]>();
  function add(id: string, e: Entry) {
    const list = flows.get(id) ?? [];
    list.push({ day: e.day!, sum: (list.at(-1)?.sum ?? 0n) + amount(e) });
    flows.set(id, list);
  }
  for (const { ledger: rows } of ledger)
    for (const { entry: e } of rows) {
      if (e.kind === "earned") {
        if (!annualOnly) {
          const id = "source:" + labelKey(e.name!);
          sources.set(id, e.name!);
          add(id, e);
        }
        add("earned", e);
      } else if (outflows.includes(e.kind)) add("spent", e);
    }
  function flow(name: string, id: string) {
    const list = flows.get(id) ?? [];
    function before(day: string, inclusive: boolean) {
      let lo = 0,
        hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1,
          when = list[mid]!.day;
        if (when < day || (inclusive && when === day)) lo = mid + 1;
        else hi = mid;
      }
      return list[lo - 1]?.sum ?? 0n;
    }
    return aggregate(name, w, ({ start, end }) =>
      id.startsWith("source:") && list[0]!.day > end
        ? null
        : before(end, true) - before(start, false),
    );
  }
  const stocks = new Map<
    string,
    { cash: bigint; debt: bigint; percent: number | null }
  >();
  const byYear = new Map(ledger.map((b) => [b.year, b]));
  function stock({ end }: Span) {
    const book = byYear.get(Number(end.slice(0, 4)));
    if (book?.undated && end !== w.today && !end.endsWith("-12-31"))
      return { cash: null, debt: null, percent: null };
    let value = stocks.get(end);
    if (!value) {
      const row = book?.ledger.findLast((m) => (m.entry.day ?? "") <= end);
      const cash = row?.cash ?? 0n;
      value = {
        cash,
        debt: row?.debt ?? 0n,
        percent: rate(cash, book?.target ?? 0n),
      };
      stocks.set(end, value);
    }
    return value;
  }
  const cash = aggregate("الرصيد النقدي", w, (b) => stock(b).cash);
  const amounts = [flow("الدخل المكتسب", "earned"), flow("المصاريف", "spent")];
  lines.cash = [cash];
  lines.flows = amounts;
  if (annualOnly) return;
  lines.debt = [aggregate("الديون المتبقية", w, (b) => stock(b).debt)];
  lines.target = [aggregate("التقدم نحو الهدف", w, (b) => stock(b).percent)];
  lines.sources = Array.from(sources, ([key, name]) => flow(name, key));
}
