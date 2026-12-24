/** A centred line of text over the page: loading progress and load failures. */
export function createMessage(): {
  show(text: string): void;
  hide(): void;
} {
  const element = document.createElement('div');
  element.setAttribute('role', 'status');
  element.style.cssText =
    'position: fixed; inset: 0; display: grid; place-content: center; text-align: center;' +
    'white-space: pre-line; font: 18px/1.6 system-ui, sans-serif; color: #d7e6ea; pointer-events: none;';
  document.body.append(element);

  return {
    show(text) {
      element.textContent = text;
    },
    hide() {
      // An inline `display` outranks `hidden`, so the element is removed instead.
      element.remove();
    },
  };
}
