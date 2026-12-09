import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { MatIconModule } from '@angular/material/icon';
import { MatTabsModule } from '@angular/material/tabs';
import { Api } from '../core/api';
import { TPipe } from '../core/i18n';
import type { Survey } from '../core/models';
import { StatusTag } from '../shared/status-tag';
import { BuilderTab } from './builder.tab';
import { MonitoringTab } from './monitoring.tab';
import { ResponsesTab } from './responses.tab';
import { SettingsTab } from './settings.tab';
import { ShareTab } from './share.tab';

const TABS = ['monitoring', 'questions', 'responses', 'share', 'settings'] as const;
type TabName = (typeof TABS)[number];

@Component({
  selector: 'app-survey',
  imports: [RouterLink, MatIconModule, MatTabsModule, TPipe, StatusTag, BuilderTab, MonitoringTab, ResponsesTab, SettingsTab, ShareTab],
  template: `
    @if (survey(); as s) {
      <div class="page-head">
        <a routerLink="/surveys" class="muted" aria-label="Back"><mat-icon>arrow_back</mat-icon></a>
        <h1>{{ s.title }}</h1>
        <app-status-tag [status]="s.status" />
        @if (s.liveVersion) { <span class="muted small">v{{ s.liveVersion }}</span> }
      </div>
      <mat-tab-group [selectedIndex]="index()" (selectedIndexChange)="select($event)" animationDuration="0ms" mat-stretch-tabs="false">
        <mat-tab [label]="'tab.monitoring' | t"><ng-template matTabContent><app-monitoring-tab [survey]="s" /></ng-template></mat-tab>
        <mat-tab [label]="'tab.questions' | t"><ng-template matTabContent><app-builder-tab [survey]="s" (changed)="reload()" /></ng-template></mat-tab>
        <mat-tab [label]="'tab.responses' | t"><ng-template matTabContent><app-responses-tab [survey]="s" /></ng-template></mat-tab>
        <mat-tab [label]="'tab.share' | t"><ng-template matTabContent><app-share-tab [survey]="s" /></ng-template></mat-tab>
        <mat-tab [label]="'tab.settings' | t"><ng-template matTabContent><app-settings-tab [survey]="s" (changed)="survey.set($event)" /></ng-template></mat-tab>
      </mat-tab-group>
    } @else {
      <p class="muted">{{ 'common.loading' | t }}</p>
    }
  `,
})
export class SurveyPage {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  readonly id = input.required<string>();
  readonly tab = input<string>();
  protected readonly survey = signal<Survey | null>(null);
  protected readonly tabs = TABS;
  protected readonly current = signal<TabName>('monitoring');
  protected readonly index = computed(() => TABS.indexOf(this.current()));

  constructor() {
    effect(() => {
      const t = this.tab() as TabName | undefined;
      this.current.set(t && TABS.includes(t) ? t : 'monitoring');
    });
    effect(() => {
      void this.load(this.id());
    });
  }

  private async load(id: string) {
    this.survey.set(await this.api.get<Survey>(`/surveys/${id}`));
  }

  reload() {
    void this.load(this.id());
  }

  select(i: number) {
    void this.router.navigate([], { queryParams: { tab: TABS[i] }, replaceUrl: true });
  }
}
