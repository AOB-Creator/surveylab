import { TestBed } from '@angular/core/testing';
import { I18n } from './i18n';

describe('I18n', () => {
  beforeEach(() => localStorage.clear());

  it('translates, fills parameters and falls back to Uzbek', () => {
    const i18n = TestBed.inject(I18n);
    i18n.set('ru');
    expect(i18n.t('nav.surveys')).toBe('Опросы');
    expect(i18n.t('mon.suppressed', { k: 5 })).toContain('n < 5');
    i18n.set('kaa');
    expect(i18n.t('nav.surveys')).toBe("So'rovnomalar");
    expect(i18n.t('no.such.key')).toBe('no.such.key');
  });

  it('turns server error codes into messages', () => {
    const i18n = TestBed.inject(I18n);
    i18n.set('en');
    expect(i18n.error({ status: 401, error: { error: 'invalid_credentials' } })).toBe('Wrong email or password');
    expect(i18n.error({ status: 429 })).toContain('Too many requests');
    expect(i18n.error({ status: 500, error: { error: 'whatever' } })).toBe('Something went wrong');
  });
});
