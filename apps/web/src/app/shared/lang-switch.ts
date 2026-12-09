import { Component, inject } from '@angular/core';
import { MatSelectModule } from '@angular/material/select';
import { I18n, UI_LANGS, UiLang } from '../core/i18n';

@Component({
  selector: 'app-lang-switch',
  imports: [MatSelectModule],
  template: `
    <mat-select class="lang-switch" [value]="i18n.lang()" (valueChange)="set($event)" aria-label="Language">
      @for (l of langs; track l.code) { <mat-option [value]="l.code">{{ l.name }}</mat-option> }
    </mat-select>
  `,
  styles: `.lang-switch { width: 9.5rem; font-size: 0.9rem; }`,
})
export class LangSwitch {
  protected readonly i18n = inject(I18n);
  protected readonly langs = UI_LANGS;
  set(l: UiLang) {
    this.i18n.set(l);
  }
}
