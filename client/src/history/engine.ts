// One revision cell per edge. Two neighbouring commands share it ONLY if the
// server confirmed an unbroken sequence. Never rebase across a foreign write.
export type Step = {
  scope: string;
  before: number;
  after: number;
  run: (redo: boolean, revision: number, request: string) => Promise<number>;
};
type Edge = { value: number };
type RecordStep = { step: Step; before: Edge; after: Edge; request?: string };
export const conflict =
  "تغيّرت البيانات منذ الحفظ، ربما على جهاز آخر. تعذّر تطبيق العملية بأمان ولم يتم تجاوزها.";
export class Blocked extends Error {}

export class Timeline {
  private past: RecordStep[] = [];
  private future: RecordStep[] = [];
  private generation = 0;
  private pending = 0;
  private listeners = new Set<() => void>();
  private version = 0;
  running = false;
  error = "";
  get busy() {
    return this.running || this.pending > 0;
  }
  available(redo: boolean) {
    return !this.busy && !!(redo ? this.future : this.past).length;
  }
  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => {
      this.listeners.delete(f);
    };
  };
  snapshot = () => this.version;
  private emit() {
    this.version++;
    this.listeners.forEach((f) => f());
  }
  clear() {
    this.generation++;
    this.pending = 0;
    this.running = false;
    this.past = [];
    this.future = [];
    this.error = "";
    this.emit();
  }
  // Navigating to a different year changes the settings row, not preferences.
  advance(scope: string, before: number, after: number) {
    const prev = this.past.findLast((r) => r.step.scope === scope)?.after;
    const next = this.future.findLast((r) => r.step.scope === scope)?.before;
    for (const edge of [prev, next])
      if (edge?.value === before) edge.value = after;
  }
  forget(scope: string) {
    this.past = this.past.filter((r) => r.step.scope !== scope);
    this.future = [];
    this.error = "";
    this.emit();
  }
  // Capture the lifetime before the write, so a late response after logout
  // cannot populate the history of a new session.
  begin() {
    const generation = this.generation;
    let finished = false;
    this.pending++;
    this.emit();
    return (step?: Step) => {
      if (finished || generation !== this.generation) return;
      finished = true;
      this.pending--;
      if (step && step.before !== step.after) {
        const last = this.past.findLast((r) => r.step.scope === step.scope);
        const before =
          last?.after.value === step.before
            ? last.after
            : { value: step.before };
        this.past.push({ step, before, after: { value: step.after } });
        if (this.past.length > 50) this.past.shift();
        this.future = [];
        this.error = "";
      }
      this.emit();
    };
  }
  async apply(redo: boolean) {
    if (!this.available(redo)) return;
    const generation = this.generation;
    const from = redo ? this.future : this.past,
      to = redo ? this.past : this.future;
    const op = from.at(-1)!;
    this.running = true;
    this.error = "";
    this.emit();
    try {
      op.request ??= crypto.randomUUID();
      const revision = await op.step.run(
        redo,
        (redo ? op.before : op.after).value,
        op.request,
      );
      if (generation !== this.generation) return;
      if (from.at(-1) !== op) throw new Blocked(conflict);
      (redo ? op.after : op.before).value = revision;
      delete op.request;
      from.pop();
      to.push(op);
      return op.step.scope;
    } catch (e) {
      if (generation === this.generation)
        this.error =
          e instanceof Blocked
            ? e.message
            : "تعذّر تأكيد العملية. تحقق من الاتصال ثم حاول مجددًا.";
    } finally {
      if (generation === this.generation) {
        this.running = false;
        this.emit();
      }
    }
  }
}
export const general = new Timeline();
