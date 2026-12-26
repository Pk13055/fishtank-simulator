// Just enough of a DOM, without layout or a browser's own behaviour, to run `src/ui/controls.ts`: a tree,
// attributes, listeners that events bubble through, and focus.

export type FakeEvent = {
  type: string;
  target: FakeElement | null;
  key?: string;
  preventDefault(): void;
  stopPropagation(): void;
};
type Listener = (event: FakeEvent) => void;

class Listening {
  private listeners: { type: string; listener: Listener; capture: boolean }[] = [];
  addEventListener(type: string, listener: Listener, options?: { signal?: AbortSignal; capture?: boolean }): void {
    const entry = { type, listener, capture: options?.capture ?? false };
    this.listeners.push(entry);
    options?.signal?.addEventListener('abort', () => (this.listeners = this.listeners.filter((one) => one !== entry)));
  }
  heard(event: FakeEvent, capture: boolean): void {
    for (const one of this.listeners) if (one.type === event.type && one.capture === capture) one.listener(event);
  }
}

export class FakeElement extends Listening {
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  className = '';
  id = '';
  type = '';
  value = '';
  checked = false;
  open = false;
  offsetHeight = 500;
  style = { setProperty() {} };
  private text = '';
  private attributes = new Map<string, string>();
  private page: FakeDocument;
  readonly tag: string;

  constructor(page: FakeDocument, tag: string) {
    super();
    this.page = page;
    this.tag = tag;
  }
  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join('');
  }
  set textContent(text: string) {
    this.text = text;
    this.children = [];
  }
  append(...children: FakeElement[]): void {
    for (const child of children) child.parent = this;
    this.children.push(...children);
  }
  prepend(child: FakeElement): void {
    child.parent = this;
    this.children.unshift(child);
  }
  remove(): void {
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = null;
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  get tagName(): string {
    return this.tag.toUpperCase();
  }
  contains(other: FakeElement | null): boolean {
    for (let at = other; at; at = at.parent) if (at === this) return true;
    return false;
  }
  focus(): void {
    this.page.activeElement = this;
  }
  /** This element and all under it. */
  all(): FakeElement[] {
    return [this, ...this.children.flatMap((child) => child.all())];
  }
  /** Fires `type` down from the document to here and back up, until a listener stops it. */
  fire(type: string, init: { key?: string } = {}): void {
    let stopped = false;
    const event: FakeEvent = { type, target: this, preventDefault() {}, stopPropagation: () => (stopped = true), ...init };
    const path: Listening[] = [this];
    for (let at = this.parent; at; at = at.parent) path.push(at);
    path.push(this.page);
    for (const capture of [true, false]) {
      for (const one of capture ? [...path].reverse() : path) {
        if (stopped) return;
        one.heard(event, capture);
      }
    }
  }
}

export class FakeDocument extends Listening {
  body = new FakeElement(this, 'body');
  activeElement: FakeElement = this.body;
  createElement(tag: string): FakeElement {
    return new FakeElement(this, tag);
  }
  createElementNS(_namespace: string, tag: string): FakeElement {
    return new FakeElement(this, tag);
  }
  find(test: (element: FakeElement) => boolean): FakeElement | undefined {
    return this.body.all().find(test);
  }
}
