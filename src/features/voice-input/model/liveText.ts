import { spacedInsert, type CaretSnapshot } from "./insertAtCaret";

/**
 * Text that grows in the message box while the user speaks, and is replaced by
 * the full transcript at the end.
 *
 * The box stays the user's. Typing before or after the spoken text moves it
 * along. Typing inside it keeps what stands there, and only words that come
 * after are added. A box the app emptied, by sending, ends it (`gone`).
 */
export class LiveText {
  /** What the box held after the last change made here or taken over. */
  private value: string;
  private start: number;
  private end: number;
  /** What stood there before, put back when nothing is kept. */
  private replaced: string;
  /** Words of the transcript that the user has already changed or kept. */
  private settled = 0;
  private spoken = "";

  constructor(
    private readonly field: HTMLTextAreaElement,
    caret: CaretSnapshot | null,
  ) {
    this.value = field.value;
    const length = field.value.length;
    const kept = caret?.value === field.value ? caret : null;
    this.start = kept?.start ?? field.selectionStart ?? length;
    this.end = Math.max(this.start, kept?.end ?? field.selectionEnd ?? length);
    this.replaced = this.value.slice(this.start, this.end);
    field.addEventListener("input", this.onInput);
  }

  /** The app emptied the box, so what was said so far is sent. */
  get gone(): boolean {
    return this.value !== "" && this.field.value === "";
  }

  /** Everything heard so far. */
  show(text: string): void {
    this.take();
    this.spoken = text;
    const words = text.split(/\s+/).filter(Boolean).slice(this.settled);
    // Nothing heard yet leaves a selection as it is.
    if (words.length) this.write(words.join(" "));
    else this.put(this.settled ? "" : this.replaced);
  }

  /** The full transcript. Nothing in it puts the box back as it was. */
  finish(text: string): void {
    if (text) this.show(text);
    else this.drop();
    this.close();
  }

  /** Puts back what stood there. Text the user has worked on stays. */
  drop(): void {
    this.take();
    if (this.spoken) this.put(this.settled ? "" : this.replaced);
    this.close();
  }

  /** Stops following the box and leaves it as it is. */
  close(): void {
    this.field.removeEventListener("input", this.onInput);
  }

  /** A change by hand is taken over at once. The app's own is not. */
  private onInput = (event: Event) => {
    if (event.isTrusted) this.take();
  };

  /** Takes over a change made to the box since the last one made here. */
  private take(): void {
    const now = this.field.value;
    const was = this.value;
    if (now === was) return;
    let head = 0;
    const most = Math.min(now.length, was.length);
    while (head < most && now[head] === was[head]) head += 1;
    let tail = 0;
    while (
      tail < most - head &&
      now[now.length - 1 - tail] === was[was.length - 1 - tail]
    ) {
      tail += 1;
    }
    const until = was.length - tail;
    const grown = now.length - was.length;
    this.value = now;
    if (until <= this.start) {
      this.start += grown;
      this.end += grown;
    } else if (head < this.end) {
      this.settled = this.spoken.split(/\s+/).filter(Boolean).length;
      this.replaced = "";
      this.start = Math.min(now.length, Math.max(0, this.end + grown));
      this.end = this.start;
    }
  }

  private write(text: string): void {
    this.put(
      spacedInsert(
        this.value.slice(0, this.start),
        text,
        this.value.slice(this.end),
      ),
    );
  }

  private put(text: string): void {
    if (this.value.slice(this.start, this.end) === text) return;
    const { field } = this;
    const follows =
      field.selectionEnd >= this.start && field.selectionStart <= this.end;
    field.setRangeText(text, this.start, this.end, "preserve");
    this.end = this.start + text.length;
    this.value = field.value;
    // A caret elsewhere is where the user works.
    if (follows) field.setSelectionRange(this.end, this.end);
    // A raw `input` event is what React listens for.
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
}
