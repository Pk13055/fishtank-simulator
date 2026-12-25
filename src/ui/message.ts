/** A breath in the text while something is being loaded, and how long one takes. */
const PULSE: Keyframe[] = [{ opacity: 1 }, { opacity: 0.55 }, { opacity: 1 }];
const PULSE_MS = 1600;

/** A centred line of text over the page: loading progress and load failures. */
export function createMessage(): {
  /**
   * With `busy`, the text pulses until the next `show`, which the browser keeps going while the page's script
   * is busy and no new figure can be written.
   */
  show(text: string, busy?: boolean): void;
  hide(): void;
  /** Shows `text` for good: no later call changes or hides it. */
  fix(text: string): void;
} {
  const element = document.createElement('div');
  element.setAttribute('role', 'status');
  element.style.cssText =
    'position: fixed; inset: 0; display: grid; place-content: center; text-align: center;' +
    'white-space: pre-line; font: 18px/1.6 system-ui, sans-serif; color: #d7e6ea; pointer-events: none;' +
    // Read over the tank too, where the window behind it is bright.
    'text-shadow: 0 0 3px #050708, 0 0 10px #050708;';
  document.body.append(element);

  let pulse: Animation | null = null;

  let fixed = false;
  const messages = {
    show(text: string, busy = false) {
      if (fixed) return;
      element.textContent = text;
      if (!element.isConnected) document.body.append(element);
      if (busy) pulse ??= element.animate(PULSE, { duration: PULSE_MS, iterations: Infinity });
      else {
        pulse?.cancel();
        pulse = null;
      }
    },
    hide() {
      if (fixed) return;
      // An inline `display` outranks `hidden`, so the element is removed instead.
      element.remove();
    },
    fix(text: string) {
      messages.show(text);
      fixed = true;
    },
  };
  return messages;
}
