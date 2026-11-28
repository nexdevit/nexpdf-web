/**
 * @nexdevit/nexpdf-web/vue — Vue 3 & Nuxt.js (client-only) component
 */
import { defineComponent, h, onBeforeUnmount, onMounted, ref, watch, type PropType } from 'vue';
import { NexPdfViewer, type NexPdfEvents, type NexPdfUIConfig, type ViewerMode } from './index';

const EVENTS: (keyof NexPdfEvents)[] = ['documentLoaded', 'documentChanged', 'modeChanged', 'pageChanged', 'themeChanged', 'languageChanged', 'customItemTapped'];

export const NexPdfViewerVue = defineComponent({
  name: 'NexPdfViewer',
  props: {
    serverUrl: { type: String, default: 'http://127.0.0.1:7878' },
    document: { type: [String, Object] as PropType<string | File | Uint8Array>, default: undefined },
    config: { type: Object as PropType<NexPdfUIConfig>, default: undefined },
    initialMode: { type: String as PropType<ViewerMode>, default: undefined },
    theme: { type: String as PropType<'light' | 'dark' | 'system'>, default: undefined },
    language: { type: String, default: undefined },
    licenseKey: { type: String, default: undefined },
  },
  // ready(viewer), plus every viewer event under its own name, e.g. @custom-item-tapped.
  emits: ['ready', 'document-loaded', 'document-changed', 'mode-changed', 'page-changed', 'theme-changed', 'language-changed', 'custom-item-tapped'],
  setup(props, { emit, expose }) {
    const el = ref<HTMLElement | null>(null);
    let viewer: NexPdfViewer | null = null;
    const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());

    onMounted(() => {
      if (!el.value) return;
      viewer = new NexPdfViewer({
        container: el.value,
        serverUrl: props.serverUrl,
        document: props.document,
        config: props.config,
        initialMode: props.initialMode,
        theme: props.theme,
        language: props.language,
        licenseKey: props.licenseKey,
      });
      EVENTS.forEach((type) => viewer!.on(type, (detail) => emit(kebab(type) as 'ready', detail)));
      void viewer.ready().then(() => emit('ready', viewer));
    });

    watch(() => JSON.stringify(props.config ?? {}), (c) => void viewer?.setConfig(JSON.parse(c)));
    watch(() => props.document, (d) => { if (d) void viewer?.loadDocument(d); });

    onBeforeUnmount(() => {
      viewer?.destroy();
      viewer = null;
    });

    expose({ viewer: () => viewer });
    return () => h('div', { ref: el, style: { width: '100%', height: '100vh' } });
  },
});

export default NexPdfViewerVue;
