import { Injectable, inject } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';

/** Short messages at the bottom of the screen. */
@Injectable({ providedIn: 'root' })
export class Notify {
  private readonly snack = inject(MatSnackBar);
  ok(message: string) {
    this.snack.open(message, undefined, { duration: 2000, panelClass: 'snack-ok' });
  }
  error(message: string) {
    this.snack.open(message, '✕', { duration: 6000, panelClass: 'snack-error' });
  }
}
