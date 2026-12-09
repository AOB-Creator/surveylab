import { Component, inject, input, OnInit, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { Api, download } from '../core/api';
import { I18n, TPipe } from '../core/i18n';
import { LANG_NAMES, LANGS, type Lang, type Survey } from '../core/models';
import { Notify } from '../core/notify';

@Component({
  selector: 'app-settings-tab',
  imports: [FormsModule, MatButtonModule, MatIconModule, TPipe],
  template: `
    <div class="panel stack">
      <div class="field">
        <label for="title">{{ 'surveys.name' | t }}</label>
        <input class="inp" id="title" [(ngModel)]="title" maxlength="200" />
      </div>

      <div class="field">
        <label>{{ 'settings.languages' | t }}</label>
        <div class="row">
          @for (l of allLangs; track l) {
            <label class="check"><input type="checkbox" [checked]="languages.includes(l)" (change)="toggle(languages, l)" />{{ langNames[l] }}</label>
          }
        </div>
      </div>

      <div class="field">
        <label>{{ 'settings.channels' | t }}</label>
        <div class="row">
          @for (c of allChannels; track c) {
            <label class="check"><input type="checkbox" [checked]="channels.includes(c)" (change)="toggle(channels, c)" />{{ 'channel.' + c | t }}</label>
          }
        </div>
      </div>

      @for (l of languages; track l) {
        <div class="field">
          <label [for]="'consent' + l">{{ 'settings.consent' | t }} · {{ langNames[l] }}</label>
          <textarea class="inp" [id]="'consent' + l" rows="3" [(ngModel)]="consent[l]" maxlength="5000"></textarea>
        </div>
      }

      <div class="row">
        <div class="field">
          <label for="k">{{ 'settings.kAnonymity' | t }}</label>
          <input class="inp" id="k" type="number" min="1" max="50" [(ngModel)]="kAnonymity" />
        </div>
        <div class="field">
          <label for="exp">{{ 'settings.expectedMinutes' | t }}</label>
          <input class="inp" id="exp" type="number" min="1" max="240" [(ngModel)]="expectedMinutes" />
        </div>
      </div>

      <div class="row">
        <button mat-flat-button (click)="save()" [disabled]="busy() || !languages.length || !channels.length || !title.trim()"><mat-icon>save</mat-icon>{{ 'common.save' | t }}</button>
      </div>
    </div>

    <div class="panel row">
      @if (survey().status === 'live') {
        <button mat-stroked-button (click)="setStatus('closed')"><mat-icon>pause</mat-icon>{{ 'settings.close' | t }}</button>
      } @else if (survey().status === 'closed') {
        <button mat-stroked-button (click)="setStatus('live')"><mat-icon>play_arrow</mat-icon>{{ 'settings.reopen' | t }}</button>
      }
      @if (survey().liveVersion) {
        <button mat-stroked-button (click)="exportDefinition()"><mat-icon>download</mat-icon>{{ 'settings.exportDefinition' | t }}</button>
      }
      <span class="spacer"></span>
      <button mat-button class="danger" (click)="remove()"><mat-icon>delete</mat-icon>{{ 'common.delete' | t }}</button>
    </div>
  `,
})
export class SettingsTab implements OnInit {
  private readonly api = inject(Api);
  private readonly i18n = inject(I18n);
  private readonly notify = inject(Notify);
  private readonly router = inject(Router);
  readonly survey = input.required<Survey>();
  readonly changed = output<Survey>();
  protected readonly busy = signal(false);
  protected readonly allLangs = LANGS;
  protected readonly langNames = LANG_NAMES;
  protected readonly allChannels = ['web', 'telegram'] as const;

  title = '';
  languages: Lang[] = [];
  channels: string[] = [];
  consent: Partial<Record<Lang, string>> = {};
  kAnonymity: number | null = null;
  expectedMinutes: number | null = null;

  toggle(list: string[], v: string) {
    const i = list.indexOf(v);
    if (i >= 0) list.splice(i, 1);
    else list.push(v);
  }

  ngOnInit() {
    const s = this.survey();
    this.title = s.title;
    this.languages = [...s.languages];
    this.channels = [...s.channels];
    this.consent = { ...s.consentText };
    this.kAnonymity = s.settings.kAnonymity ?? 5;
    this.expectedMinutes = s.settings.expectedMinutes ?? null;
  }

  private async act(fn: () => Promise<Survey | void>, success = 'common.saved') {
    this.busy.set(true);
    try {
      const s = await fn();
      if (s) this.changed.emit(s);
      this.notify.ok(this.i18n.t(success));
    } catch (e) {
      this.notify.error(this.i18n.error(e));
    } finally {
      this.busy.set(false);
    }
  }

  save() {
    const consentText: Partial<Record<Lang, string>> = {};
    for (const l of this.languages) if (this.consent[l]?.trim()) consentText[l] = this.consent[l]!.trim();
    const settings: Record<string, number> = {};
    if (this.kAnonymity) settings['kAnonymity'] = this.kAnonymity;
    if (this.expectedMinutes) settings['expectedMinutes'] = this.expectedMinutes;
    const order = (xs: string[], all: readonly string[]) => all.filter((x) => xs.includes(x));
    return this.act(() =>
      this.api.patch<Survey>(`/surveys/${this.survey().id}`, {
        title: this.title.trim(),
        languages: order(this.languages, LANGS),
        channels: order(this.channels, this.allChannels),
        consentText,
        settings,
      }),
    );
  }

  setStatus(status: 'live' | 'closed') {
    return this.act(() => this.api.post<Survey>(`/surveys/${this.survey().id}/status`, { status }));
  }

  async exportDefinition() {
    const d = await this.api.get(`/surveys/${this.survey().id}/definition`);
    download(JSON.stringify(d, null, 2), `${this.survey().slug}-definition.json`, 'application/json');
  }

  async remove() {
    if (!confirm(this.i18n.t('settings.deleteConfirm'))) return;
    try {
      await this.api.delete(`/surveys/${this.survey().id}`);
      await this.router.navigateByUrl('/surveys');
    } catch (e) {
      this.notify.error(this.i18n.error(e));
    }
  }
}
