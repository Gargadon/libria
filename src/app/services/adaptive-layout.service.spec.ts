import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdaptiveLayout, workspaceMode } from './adaptive-layout.service';
import { BookStore } from '../store/book.store';

function resize(width: number) {
  vi.stubGlobal('innerWidth', width);
  window.dispatchEvent(new Event('resize'));
}

describe('adaptive manuscript workspace', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
  });

  it('uses available width and keeps large touch screens touch-friendly', () => {
    expect(workspaceMode(767, false)).toBe('phone');
    expect(workspaceMode(768, true)).toBe('tablet');
    expect(workspaceMode(1199, false)).toBe('tablet');
    expect(workspaceMode(1200, false)).toBe('desktop');
    expect(workspaceMode(1366, true)).toBe('tablet');
  });

  it('keeps the manuscript and active tool on rotation without changing desktop preferences', () => {
    resize(1440);
    const store = TestBed.inject(BookStore);
    store.createNewProject();
    store.closeSidebar();
    const chapter = store.activeChapter()!;
    resize(390);
    expect(store.previewVisible()).toBe(false);
    store.setNav('notebook');
    expect(store.sidebarVisible()).toBe(true);
    resize(1024);
    expect(store.sidebarVisible()).toBe(true);
    store.togglePreview();
    expect(store.sidebarVisible()).toBe(false);
    expect(store.previewVisible()).toBe(true);
    store.togglePreview();
    resize(1440);
    expect(store.sidebarVisible()).toBe(false);
    expect(store.previewVisible()).toBe(true);
    expect(store.activeChapter()).toBe(chapter);
  });

  it('returns to editing on chapter selection and resets the pane for a new book', () => {
    resize(375);
    const store = TestBed.inject(BookStore);
    const layout = TestBed.inject(AdaptiveLayout);
    store.createNewProject();
    store.setNav('manuscript');
    store.setActiveChapter(store.activeChapterId());
    expect(layout.pane()).toBe('editor');
    store.togglePreview();
    store.createNewProject();
    expect(layout.pane()).toBe('editor');
  });
});
