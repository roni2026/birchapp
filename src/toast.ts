export function toast(text: string) {
  window.dispatchEvent(new CustomEvent("outrigger:toast", { detail: { text } }));
}
