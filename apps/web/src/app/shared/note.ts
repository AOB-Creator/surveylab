import { Component, input } from '@angular/core';

/** An inline message box: info, success, warn or error. */
@Component({
  selector: 'app-note',
  template: `<div class="note" [class]="'note ' + kind()" role="status"><ng-content /></div>`,
})
export class Note {
  readonly kind = input<'info' | 'success' | 'warn' | 'error' | 'muted'>('info');
}
