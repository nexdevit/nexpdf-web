/**
 * @nexdevit/nexpdf-web/vue — Vue 3 & Nuxt.js (client-only) component
 */
import { defineComponent, h, onBeforeUnmount, onMounted, ref, watch, type PropType } from 'vue';
import { NexPdfViewer, applyLiveProps, buildConfig, type LiveViewerProps, type NexPdfEvents, type NexPdfUIConfig, type ViewerMode } from './index';

const EVENTS: (keyof NexPdfEvents)[] = ['documentLoaded', 'documentChanged', 'modeChanged', 'pageChanged', 'themeChanged', 'languageChanged', 'customItemTapped', 'remoteChange'];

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
  emits: ['ready', 'document-loaded', 'document-changed', 'mode-changed', 'page-changed', 'theme-changed', 'language-changed', 'custom-item-tapped', 'remote-change'],
  setup(props, { emit, expose }) {
    const el = ref<HTMLElement | null>(null);
    let viewer: NexPdfViewer | null = null;
    const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());

    let offs: (() => void)[] = [];
    let applied: LiveViewerProps = {};
    let appliedConfig = '';
    let appliedDocument: typeof props.document;

    function mount() {
      if (!el.value || viewer) return; // already mounted: mounting twice must not build a second viewer
      const v = new NexPdfViewer({
        container: el.value,
        serverUrl: props.serverUrl,
        document: props.document,
        config: props.config,
        initialMode: props.initialMode,
        theme: props.theme,
        language: props.language,
        licenseKey: props.licenseKey,
      });
      viewer = v;
      applied = { initialMode: props.initialMode, theme: props.theme, language: props.language, licenseKey: props.licenseKey };
      appliedConfig = JSON.stringify(props.config ?? {});
      appliedDocument = props.document;
      offs = EVENTS.map((type) => v.on(type, (detail) => emit(kebab(type) as 'ready', detail)));
      v.ready().then(() => { if (viewer === v) emit('ready', v); }, () => undefined); // rejects when destroyed first
    }

    function unmount() {
      offs.forEach((off) => off());
      offs = [];
      viewer?.destroy();
      viewer = null;
    }

    onMounted(mount);

    // The viewer is recreated for another server; the other props are applied in place.
    watch(() => props.serverUrl, () => { unmount(); mount(); });
    watch(() => [props.initialMode, props.theme, props.language, props.licenseKey] as const, ([initialMode, theme, language, licenseKey]) => {
      if (!viewer) return;
      const prev = applied;
      applied = { initialMode: initialMode ?? prev.initialMode, theme: theme ?? prev.theme, language: language ?? prev.language, licenseKey: licenseKey ?? prev.licenseKey };
      applyLiveProps(viewer, prev, { initialMode, theme, language, licenseKey }).catch((e) => console.warn('NexPdfViewer: could not apply the new props', e));
    });
    watch(() => JSON.stringify(props.config ?? {}), (c) => {
      if (!viewer || c === appliedConfig) return;
      appliedConfig = c;
      void viewer.setConfig(buildConfig({ config: JSON.parse(c), initialMode: props.initialMode, theme: props.theme, language: props.language }));
    });
    watch(() => props.document, (d) => {
      if (!viewer || !d || d === appliedDocument) return;
      appliedDocument = d;
      viewer.loadDocument(d).catch((e) => console.error(e));
    });

    onBeforeUnmount(unmount);

    expose({ viewer: () => viewer });
    return () => h('div', { ref: el, style: { width: '100%', height: '100vh' } });
  },
});

export default NexPdfViewerVue;
