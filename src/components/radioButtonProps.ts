import type { KeyboardEvent } from "react";

function moveRadio(event: KeyboardEvent<HTMLButtonElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
  const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
  const backward = event.key === "ArrowLeft" || event.key === "ArrowUp";
  if (!forward && !backward) return;

  const group = event.currentTarget.closest('[role="radiogroup"]');
  if (!group) return;
  event.preventDefault();
  const buttons = Array.from(group.querySelectorAll<HTMLButtonElement>('button[role="radio"]:enabled'));
  const current = buttons.indexOf(event.currentTarget);
  if (current < 0 || buttons.length < 2) return;
  const next = buttons[(current + (forward ? 1 : -1) + buttons.length) % buttons.length];
  next.focus();
  next.click();
}

// Follow the controlled selection even when playback restores the previous tone.
export function radioButtonProps(checked: boolean) {
  return { role: "radio", "aria-checked": checked, tabIndex: checked ? 0 : -1, onKeyDown: moveRadio };
}
