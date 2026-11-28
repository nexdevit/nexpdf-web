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
import { NexPdfViewer, type NexPdfEvents, type NexPdfUIConfig, type ViewerMode } from './index';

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

  ngAfterViewInit(): void {
    this.viewer = new NexPdfViewer({
      container: this.hostRef.nativeElement,
      serverUrl: this.serverUrl,
      document: this.document,
      config: this.config,
      initialMode: this.initialMode,
      theme: this.theme,
      language: this.language,
      licenseKey: this.licenseKey,
    });
    const events: (keyof NexPdfEvents)[] = ['documentLoaded', 'documentChanged', 'modeChanged', 'pageChanged', 'themeChanged', 'languageChanged', 'customItemTapped'];
    events.forEach((type) =>
      this.viewer!.on(type, (detail) => {
        this.viewerEvent.emit({ type, detail });
        if (type === 'customItemTapped') this.customItemTapped.emit((detail as NexPdfEvents['customItemTapped']).id);
      }),
    );
    void this.viewer.ready().then(() => this.ready.emit(this.viewer));
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!this.viewer) return;
    if (changes['config'] && !changes['config'].firstChange) void this.viewer.setConfig(this.config ?? {});
    if (changes['document'] && !changes['document'].firstChange && this.document) void this.viewer.loadDocument(this.document);
  }

  ngOnDestroy(): void {
    this.viewer?.destroy();
  }
}
