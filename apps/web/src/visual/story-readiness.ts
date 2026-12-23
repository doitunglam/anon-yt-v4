export function markStoryFinished(canvas: HTMLElement, status: 'success' | 'error'): void {
  canvas.setAttribute('data-story-ready', status === 'success' ? 'true' : 'error');
}
