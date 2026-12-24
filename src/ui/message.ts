/** A centred line of text over the page: loading progress and load failures. */
export function createMessage(): {
  show(text: string): void;
  hide(): void;
} {
  const element = document.createElement('div');
  element.setAttribute('role', 'status');
  element.style.cssText =
    'position: fixed; inset: 0; display: grid; place-content: center; text-align: center;' +
    'white-space: pre-line; font: 18px/1.6 system-ui, sans-serif; color: #d7e6ea; pointer-events: none;' +
    // Read over the tank too, where the window behind it is bright.
    'text-shadow: 0 0 3px #050708, 0 0 10px #050708;';
  document.body.append(element);

  return {
    show(text) {
      element.textContent = text;
      if (!element.isConnected) document.body.append(element);
    },
    hide() {
      // An inline `display` outranks `hidden`, so the element is removed instead.
      element.remove();
    },
  };
}
