import type {Context} from 'cordis';

/**
 * Inject a plugin-owned <style> element as a Cordis effect: unloading the
 * plugin removes the element. Scoped by data attribute + plugin id.
 */
export function injectPluginStyle(ctx: Context, id: string, css: string): void {
  if(typeof document === 'undefined' || !document.head) return;
  ctx.effect(() => {
    const style = document.createElement('style');
    style.dataset.twebPluginStyle = id;
    style.textContent = css;
    document.head.appendChild(style);
    return () => {
      style.remove();
    };
  }, `style:${id}`);
}
