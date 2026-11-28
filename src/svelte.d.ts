import type { SvelteComponent } from 'svelte';
import type { NexPdfViewer, NexPdfViewerOptions } from './index';
import type { NexPdfEvents } from './ui-config';

export interface NexPdfSvelteProps extends Omit<NexPdfViewerOptions, 'container'> {
  /** CSS height of the viewer (default 100vh). */
  height?: string;
  class?: string;
}

type ViewerEvents = { [K in keyof NexPdfEvents]: CustomEvent<NexPdfEvents[K]> };

export interface NexPdfSvelteEvents extends Omit<ViewerEvents, 'ready'> {
  ready: CustomEvent<NexPdfViewer>;
  event: CustomEvent<{ type: keyof NexPdfEvents; detail: unknown }>;
}

export default class NexPdf extends SvelteComponent<NexPdfSvelteProps, NexPdfSvelteEvents> {
  /** The underlying viewer, for commands (setMode, exportAs, …). */
  getViewer(): NexPdfViewer | null;
}
