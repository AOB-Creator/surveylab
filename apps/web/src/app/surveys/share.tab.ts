import { Component, computed, inject, input, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { Api } from '../core/api';
import { I18n, TPipe } from '../core/i18n';
import type { Survey } from '../core/models';
import { Notify } from '../core/notify';
import { Note } from '../shared/note';

@Component({
  selector: 'app-share-tab',
  imports: [FormsModule, MatButtonModule, MatIconModule, Note, TPipe],
  template: `
    @if (survey().status !== 'live') { <app-note kind="warn">{{ 'share.notLive' | t }}</app-note> }
    <div class="panel stack">
      <div class="field">
        <label for="src">{{ 'share.source' | t }}</label>
        <input class="inp" id="src" [ngModel]="source()" (ngModelChange)="source.set(clean($event))" maxlength="30" placeholder="tg-channel" style="max-width: 16rem" />
      </div>
      @if (survey().channels.includes('web')) {
        <div class="field">
          <label>{{ 'share.web' | t }}</label>
          <div class="row">
            <input class="inp" readonly [value]="webLink()" class="w-full" style="flex: 1" />
            <button mat-stroked-button (click)="copy(webLink())"><mat-icon>content_copy</mat-icon>{{ 'common.copy' | t }}</button>
            <a mat-icon-button [href]="webLink()" target="_blank" rel="noopener" aria-label="Open"><mat-icon>open_in_new</mat-icon></a>
          </div>
        </div>
      }
      @if (survey().channels.includes('telegram')) {
        <div class="field">
          <label>{{ 'share.telegram' | t }}</label>
          @if (bot()) {
            <div class="row">
              <input class="inp" readonly [value]="tgLink()" class="w-full" style="flex: 1" />
              <button mat-stroked-button (click)="copy(tgLink())"><mat-icon>content_copy</mat-icon>{{ 'common.copy' | t }}</button>
            </div>
          } @else {
            <span class="muted small">{{ 'share.noBot' | t }}</span>
          }
        </div>
      }
    </div>
  `,
})
export class ShareTab implements OnInit {
  private readonly api = inject(Api);
  private readonly i18n = inject(I18n);
  private readonly notify = inject(Notify);
  readonly survey = input.required<Survey>();
  protected readonly source = signal('');
  protected readonly bot = signal<string | null>(null);

  protected readonly webLink = computed(() => {
    const src = this.source();
    return `${location.origin}/s/${this.survey().slug}${src ? `?src=${src}` : ''}`;
  });
  protected readonly tgLink = computed(() => {
    const src = this.source();
    return `https://t.me/${this.bot()}?start=${this.survey().slug}${src ? `_${src}` : ''}`;
  });

  async ngOnInit() {
    const c = await this.api.get<{ telegramBot: string | null }>('/public/config').catch(() => ({ telegramBot: null }));
    this.bot.set(c.telegramBot);
  }

  /** Letters, digits and "-" only: Telegram deep links use "_" to separate the survey from the source, and allow 64 characters in all. */
  clean(v: string) {
    return v.replace(/[^A-Za-z0-9-]/g, '').slice(0, 30);
  }

  async copy(text: string) {
    await navigator.clipboard.writeText(text);
    this.notify.ok(this.i18n.t('common.copied'));
  }
}
