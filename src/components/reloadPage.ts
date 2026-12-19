// Separate module so tests can observe reloads (jsdom's location.reload is not configurable).
export function reloadPage() {
  window.location.reload();
}
