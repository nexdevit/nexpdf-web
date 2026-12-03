/**
 * @nexdevit/nexpdf-web/angular — Angular standalone component
 */
import {
  AfterViewInit,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges,
  ViewChild,
} from '@angular/core';
import { NexPdfViewer, applyLiveProps, buildConfig, type LiveViewerProps, type NexPdfEvents, type NexPdfUIConfig, type ViewerMode } from './index';

@Component({
  selector: 'nexpdf-viewer',
  standalone: true,
  template: `<div #host style="width:100%;height:100vh"></div>`,
})
export class NexPdfViewerComponent implements AfterViewInit, OnChanges, OnDestroy {
  @ViewChild('host', { static: true }) hostRef!: ElementRef<HTMLDivElement>;
  @Input() serverUrl = 'http://127.0.0.1:7878';
  @Input() document?: string | File | Uint8Array;
  @Input() config?: NexPdfUIConfig;
  @Input() initialMode?: ViewerMode;
  @Input() theme?: 'light' | 'dark' | 'system';
  @Input() language?: string;
  @Input() licenseKey?: string;
  @Output() ready = new EventEmitter<NexPdfViewer>();
  /** Every viewer event: { type, detail }. */
  @Output() viewerEvent = new EventEmitter<{ type: keyof NexPdfEvents; detail: unknown }>();
  @Output() customItemTapped = new EventEmitter<string>();

  private viewer?: NexPdfViewer;
  private offs: (() => void)[] = [];
  private applied: LiveViewerProps = {};
  private appliedConfig = '';
  private appliedDocument?: string | File | Uint8Array;

  ngAfterViewInit(): void {
    this.create();
  }

  private create(): void {
    if (this.viewer) return; // already created: never a second viewer
    const v = new NexPdfViewer({
      container: this.hostRef.nativeElement,
      serverUrl: this.serverUrl,
      document: this.document,
      config: this.config,
      initialMode: this.initialMode,
      theme: this.theme,
      language: this.language,
      licenseKey: this.licenseKey,
    });
    this.viewer = v;
    this.applied = { initialMode: this.initialMode, theme: this.theme, language: this.language, licenseKey: this.licenseKey };
    this.appliedConfig = JSON.stringify(this.config ?? {});
    this.appliedDocument = this.document;
    const events: (keyof NexPdfEvents)[] = ['documentLoaded', 'documentChanged', 'modeChanged', 'pageChanged', 'themeChanged', 'languageChanged', 'customItemTapped', 'remoteChange'];
    this.offs = events.map((type) =>
      v.on(type, (detail) => {
        this.viewerEvent.emit({ type, detail });
        if (type === 'customItemTapped') this.customItemTapped.emit((detail as NexPdfEvents['customItemTapped']).id);
      }),
    );
    v.ready().then(() => { if (this.viewer === v) this.ready.emit(v); }, () => undefined); // rejects when destroyed first
  }

  private dispose(): void {
    this.offs.forEach((off) => off());
    this.offs = [];
    this.viewer?.destroy();
    this.viewer = undefined;
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!this.viewer) return;
    if (changes['serverUrl'] && !changes['serverUrl'].firstChange) {
      // Another server: a new viewer (it starts from the current inputs).
      this.dispose();
      this.create();
      return;
    }
    const prev = this.applied;
    const next = { initialMode: this.initialMode, theme: this.theme, language: this.language, licenseKey: this.licenseKey };
    this.applied = { initialMode: next.initialMode ?? prev.initialMode, theme: next.theme ?? prev.theme, language: next.language ?? prev.language, licenseKey: next.licenseKey ?? prev.licenseKey };
    applyLiveProps(this.viewer, prev, next).catch((e) => console.warn('NexPdfViewer: could not apply the new inputs', e));
    const key = JSON.stringify(this.config ?? {});
    if (key !== this.appliedConfig) {
      this.appliedConfig = key;
      void this.viewer.setConfig(buildConfig({ config: this.config, initialMode: this.initialMode, theme: this.theme, language: this.language }));
    }
    if (this.document && this.document !== this.appliedDocument) {
      this.appliedDocument = this.document;
      this.viewer.loadDocument(this.document).catch((e) => console.error(e));
    }
  }

  ngOnDestroy(): void {
    this.dispose();
  }
}
