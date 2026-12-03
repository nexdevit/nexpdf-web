'use client';
/**
 * @nexdevit/nexpdf-web/react — React & Next.js (App Router + Pages Router) component
 */
import React, { useEffect, useRef } from 'react';
import { NexPdfViewer, applyLiveProps, buildConfig, type LiveViewerProps, type NexPdfEvents, type NexPdfViewerOptions } from './index';

type EventHandler = <K extends keyof NexPdfEvents>(type: K, detail: NexPdfEvents[K]) => void;

export interface NexPdfReactProps extends Omit<NexPdfViewerOptions, 'container'> {
  className?: string;
  style?: React.CSSProperties;
  /** Called once the viewer has loaded its first document. */
  onReady?: (viewer: NexPdfViewer) => void;
  /** Every viewer event (documentLoaded, modeChanged, customItemTapped, …). */
  onEvent?: EventHandler;
  onCustomItemTapped?: (id: string) => void;
}

const EVENTS: (keyof NexPdfEvents)[] = ['ready', 'documentLoaded', 'documentChanged', 'modeChanged', 'pageChanged', 'themeChanged', 'languageChanged', 'customItemTapped', 'remoteChange'];

export const NexPdfViewerComponent: React.FC<NexPdfReactProps> = ({
  serverUrl,
  document,
  config,
  initialMode,
  theme,
  language,
  licenseKey,
  className,
  style,
  onReady,
  onEvent,
  onCustomItemTapped,
}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<NexPdfViewer | null>(null);
  const handlers = useRef({ onReady, onEvent, onCustomItemTapped });
  handlers.current = { onReady, onEvent, onCustomItemTapped };
  const configKey = JSON.stringify(config ?? {});
  // What a viewer created now would start from, and what the running one was last given.
  const latest = useRef({ document, config, initialMode, theme, language, licenseKey });
  latest.current = { document, config, initialMode, theme, language, licenseKey };
  const applied = useRef<LiveViewerProps>({});
  const appliedConfig = useRef('');
  const appliedDocument = useRef<typeof document>(undefined);

  // The viewer is recreated only when the server changes; other props are applied in place (below).
  // Creation is deferred one tick: React StrictMode (and a fast remount) runs mount, cleanup, mount
  // back to back, and the first round must not build an iframe and fetch the document just to throw them away.
  useEffect(() => {
    if (!hostRef.current) return;
    const host = hostRef.current;
    let viewer: NexPdfViewer | null = null;
    let offs: (() => void)[] = [];
    const timer = setTimeout(() => {
      const p = latest.current;
      viewer = new NexPdfViewer({ container: host, serverUrl, document: p.document, config: p.config, initialMode: p.initialMode, theme: p.theme, language: p.language, licenseKey: p.licenseKey });
      const v = viewer;
      viewerRef.current = v;
      applied.current = { initialMode: p.initialMode, theme: p.theme, language: p.language, licenseKey: p.licenseKey };
      appliedConfig.current = JSON.stringify(p.config ?? {});
      appliedDocument.current = p.document;
      offs = EVENTS.map((type) =>
        v.on(type, (detail) => {
          handlers.current.onEvent?.(type, detail as never);
          if (type === 'customItemTapped') handlers.current.onCustomItemTapped?.((detail as NexPdfEvents['customItemTapped']).id);
        }),
      );
      v.ready().then(() => handlers.current.onReady?.(v), () => undefined); // rejects when destroyed first
    }, 0);
    return () => {
      clearTimeout(timer);
      offs.forEach((off) => off());
      viewer?.destroy();
      if (viewerRef.current === viewer) viewerRef.current = null;
    };
  }, [serverUrl]);

  // theme, language, initialMode and licenseKey: applied to the running viewer.
  useEffect(() => {
    const v = viewerRef.current;
    if (!v) return;
    const next = { initialMode, theme, language, licenseKey };
    const prev = applied.current;
    applied.current = { initialMode: next.initialMode ?? prev.initialMode, theme: next.theme ?? prev.theme, language: next.language ?? prev.language, licenseKey: next.licenseKey ?? prev.licenseKey };
    applyLiveProps(v, prev, next).catch((e) => console.warn('NexPdfViewer: could not apply the new props', e));
  }, [initialMode, theme, language, licenseKey]);

  useEffect(() => {
    if (!viewerRef.current || configKey === appliedConfig.current) return;
    appliedConfig.current = configKey;
    const p = latest.current;
    // The shortcut props (theme, language, initialMode) are part of the configuration the viewer is given.
    void viewerRef.current?.setConfig(buildConfig({ config: JSON.parse(configKey), initialMode: p.initialMode, theme: p.theme, language: p.language }));
  }, [configKey]);

  useEffect(() => {
    if (!viewerRef.current || !document || document === appliedDocument.current) return;
    appliedDocument.current = document;
    viewerRef.current.loadDocument(document).catch((e) => console.error(e));
  }, [document]);

  return <div ref={hostRef} className={className} style={{ width: '100%', height: '100vh', ...style }} />;
};

export default NexPdfViewerComponent;
