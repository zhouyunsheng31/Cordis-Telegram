import type {MessageRenderResult, MessageRenderer, MessageRendererRegistryLike} from '../types';

export class MessageRendererRegistry implements MessageRendererRegistryLike {
  private entries = new Map<string, {renderer: MessageRenderer; order: number}>();
  private listeners = new Set<() => void>();
  private seq = 0;

  register(renderer: MessageRenderer): () => void {
    if(!renderer || typeof renderer.id !== 'string' || !renderer.id) {
      throw new Error('messageRenderers.register: renderer.id is required');
    }
    if(typeof renderer.render !== 'function') {
      throw new Error(`messageRenderers.register: renderer "${renderer.id}" needs a render(ctx) function`);
    }
    if(this.entries.has(renderer.id)) {
      throw new Error(`messageRenderers.register: duplicate renderer "${renderer.id}"`);
    }

    const entry = {
      renderer: {...renderer, priority: renderer.priority ?? 0},
      order: ++this.seq
    };
    this.entries.set(renderer.id, entry);
    this.changed();

    let disposed = false;
    return () => {
      if(disposed) return;
      disposed = true;
      const current = this.entries.get(renderer.id);
      if(current === entry) {
        this.entries.delete(renderer.id);
        this.changed();
      }
    };
  }

  unregister(id: string): boolean {
    const removed = this.entries.delete(id);
    if(removed) this.changed();
    return removed;
  }

  list(): MessageRenderer[] {
    return [...this.entries.values()]
      .sort((left, right) => {
        const priority = (right.renderer.priority ?? 0) - (left.renderer.priority ?? 0);
        return priority || left.order - right.order;
      })
      .map((entry) => entry.renderer);
  }

  private matches(renderer: MessageRenderer, ctx: Parameters<MessageRenderer['render']>[0]): boolean {
    if(!renderer.match) return true;
    try {
      return !!renderer.match(ctx);
    } catch(error) {
      console.error(`[tweb-plugins] renderer "${renderer.id}" match() failed`, error);
      return false;
    }
  }

  select(ctx: Parameters<MessageRenderer['render']>[0]): MessageRenderer | undefined {
    for(const renderer of this.list()) {
      if(this.matches(renderer, ctx)) return renderer;
    }
    return undefined;
  }

  render(ctx: Parameters<MessageRenderer['render']>[0]): MessageRenderResult | undefined {
    for(const renderer of this.list()) {
      if(!this.matches(renderer, ctx)) continue;
      try {
        const output = renderer.render(ctx);
        if(output === undefined || output === null) continue;
        return {rendererId: renderer.id, output};
      } catch(error) {
        console.error(`[tweb-plugins] renderer "${renderer.id}" render() failed`, error);
      }
    }
    return undefined;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private changed(): void {
    for(const listener of [...this.listeners]) {
      try {
        listener();
      } catch(error) {
        console.error('[tweb-plugins] renderer registry listener failed', error);
      }
    }
  }
}

declare module 'cordis' {
  interface Context {
    messageRenderers: import('../types').MessageRendererRegistryLike;
  }
}
