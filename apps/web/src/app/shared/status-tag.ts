import { Component, input } from '@angular/core';
import { TPipe } from '../core/i18n';

@Component({
  selector: 'app-status-tag',
  imports: [TPipe],
  template: `<span class="tag" [class]="'tag ' + status()">{{ 'status.' + status() | t }}</span>`,
})
export class StatusTag {
  readonly status = input.required<string>();
}
