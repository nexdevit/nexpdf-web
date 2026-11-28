'use client';
/**
 * @nexdevit/nexpdf-web/react — React & Next.js (App Router + Pages Router) component
 */
import React, { useEffect, useRef } from 'react';
import { NexPdfViewer, type NexPdfEvents, type NexPdfViewerOptions } from './index';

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

  // The viewer is recreated only when the server changes; other props are applied in place.
  useEffect(() => {
    if (!hostRef.current) return;
    const viewer = new NexPdfViewer({ container: hostRef.current, serverUrl, document, config, initialMode, theme, language, licenseKey });
    viewerRef.current = viewer;
    const offs = EVENTS.map((type) =>
      viewer.on(type, (detail) => {
        handlers.current.onEvent?.(type, detail as never);
        if (type === 'customItemTapped') handlers.current.onCustomItemTapped?.((detail as NexPdfEvents['customItemTapped']).id);
      }),
    );
    void viewer.ready().then(() => handlers.current.onReady?.(viewer));
    return () => {
      offs.forEach((off) => off());
      viewer.destroy();
      viewerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serverUrl]);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    void viewerRef.current?.setConfig(JSON.parse(configKey));
  }, [configKey]);

  const firstDoc = useRef(true);
  useEffect(() => {
    if (firstDoc.current) { firstDoc.current = false; return; }
    if (document) void viewerRef.current?.loadDocument(document);
  }, [document]);

  return <div ref={hostRef} className={className} style={{ width: '100%', height: '100vh', ...style }} />;
};

export default NexPdfViewerComponent;
