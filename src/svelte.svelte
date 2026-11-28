<script>
  /**
   * @nexdevit/nexpdf-web/svelte — Svelte 4/5 & SvelteKit component.
   * Plain JavaScript so it compiles without a TypeScript preprocessor; types are in svelte.d.ts.
   *
   * Events: on:ready (detail = viewer), on:event (detail = { type, detail }) and one event per
   * viewer event name (on:documentLoaded, on:pageChanged, on:customItemTapped, …).
   */
  import { onDestroy, onMount, createEventDispatcher } from 'svelte';
  import { NexPdfViewer } from './index';

  export let serverUrl = 'http://127.0.0.1:7878';
  /** @type {string | File | Uint8Array | undefined} */
  export let document = undefined;
  /** @type {import('./ui-config').NexPdfUIConfig | undefined} */
  export let config = undefined;
  /** @type {import('./ui-config').ViewerMode | undefined} */
  export let initialMode = undefined;
  /** @type {'light' | 'dark' | 'system' | undefined} */
  export let theme = undefined;
  /** @type {string | undefined} */
  export let language = undefined;
  /** @type {string | undefined} */
  export let licenseKey = undefined;
  /** CSS height of the viewer. */
  export let height = '100vh';
  let className = '';
  export { className as class };

  const EVENTS = ['ready', 'documentLoaded', 'documentChanged', 'modeChanged', 'pageChanged', 'themeChanged', 'languageChanged', 'customItemTapped', 'remoteChange'];
  const dispatch = createEventDispatcher();

  /** @type {HTMLDivElement} */
  let host;
  /** @type {NexPdfViewer | null} */
  let viewer = null;
  /** @type {(() => void)[]} */
  let offs = [];
  let appliedConfig = '';
  /** @type {typeof document} */
  let appliedDocument;

  /** The underlying viewer, for commands (setMode, exportAs, …). */
  export function getViewer() {
    return viewer;
  }

  function mount() {
    viewer = new NexPdfViewer({ container: host, serverUrl, document, config, initialMode, theme, language, licenseKey });
    appliedConfig = JSON.stringify(config ?? {});
    appliedDocument = document;
    const v = viewer;
    offs = EVENTS.map((type) =>
      v.on(/** @type {any} */ (type), (detail) => {
        dispatch('event', { type, detail });
        if (type !== 'ready') dispatch(type, detail);
      }),
    );
    v.ready().then(() => {
      if (viewer === v) dispatch('ready', v);
    });
  }

  function unmount() {
    offs.forEach((off) => off());
    offs = [];
    viewer?.destroy();
    viewer = null;
  }

  onMount(mount);
  onDestroy(unmount);

  // Apply later prop changes in place (the viewer is recreated only for a new server).
  let mountedServer = serverUrl;
  $: if (viewer && serverUrl !== mountedServer) {
    mountedServer = serverUrl;
    unmount();
    mount();
  }
  $: if (viewer && JSON.stringify(config ?? {}) !== appliedConfig) {
    appliedConfig = JSON.stringify(config ?? {});
    viewer.setConfig(config ?? {});
  }
  $: if (viewer && document && document !== appliedDocument) {
    appliedDocument = document;
    viewer.loadDocument(document);
  }
</script>

<div bind:this={host} class={className} style="width:100%;height:{height}"></div>
