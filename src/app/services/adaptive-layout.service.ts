import { isAndroid } from '../../android';
import { computed, DestroyRef, inject, Injectable, linkedSignal, signal } from '@angular/core';

export type WorkspacePane = 'editor' | 'sidebar' | 'preview';

export function workspaceMode(width: number, touch: boolean) {
  if (width < 768) return 'phone';
  if (width < 1200 || touch) return 'tablet';
  return 'desktop';
}

@Injectable({ providedIn: 'root' })
export class AdaptiveLayout {
  private readonly pointer = window.matchMedia?.('(pointer: coarse)');
  private readonly width = signal(window.innerWidth);
  readonly touch = signal(this.pointer?.matches ?? false);
  readonly mode = computed(() => workspaceMode(this.width(), this.touch() || isAndroid()));
  readonly compact = computed(() => this.mode() !== 'desktop');
  // Rotation preserves the current tool. Crossing into desktop restores its own panel choices.
  readonly pane = linkedSignal<boolean, WorkspacePane>({
    source: this.compact,
    computation: () => 'editor',
  });

  constructor() {
    const resize = () => this.width.set(window.innerWidth);
    const pointerChange = () => this.touch.set(this.pointer?.matches ?? false);
    window.addEventListener('resize', resize);
    this.pointer?.addEventListener?.('change', pointerChange);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('resize', resize);
      this.pointer?.removeEventListener?.('change', pointerChange);
    });
  }
}
