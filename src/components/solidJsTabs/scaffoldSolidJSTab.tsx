import {Component, Show} from 'solid-js';
import {render} from 'solid-js/web';
import {LangPackKey} from '@lib/langPack';
import SolidJSHotReloadGuardProvider from '@lib/solidjs/hotReloadGuardProvider';
import {InstanceOf} from '@types';
import {SliderSuperTab} from '@components/slider';
import {SliderSuperTabEventable} from '@components/sliderTab';
import {EventListenerListeners} from '@helpers/eventListenerBase';
import {PromiseCollector} from '@components/solidJsTabs/promiseCollector';
import {SuperTabProvider} from '@components/solidJsTabs/superTabProvider';
import {createSlotFirstAccessor} from '@/plugin/tweb/UISlotSolid';


type ScaffoldSolidJSTabArgs<Payload> = {
  title: LangPackKey | ((payload: Payload) => LangPackKey);
  getComponentModule: () => Promise<{default: Component}>;
  onOpenAfterTimeout?: (this: InstanceOf<ScaffoledClass<Payload>>) => void;
  onClose?: (this: InstanceOf<ScaffoledClass<Payload>>) => void;
  onCloseAfterTimeout?: (this: InstanceOf<ScaffoledClass<Payload>>) => void;
};

type ScaffoledClass<Payload = void> = new (...args: ConstructorParameters<typeof SliderSuperTab>) => SliderSuperTab & {
  payload: Payload;
  init(payload: Payload, overrideTitle?: LangPackKey): Promise<void>;
};

type TabSlotHostProps = {
  TabComponent: Component;
  self: SliderSuperTab;
  slotKey?: string;
  renderFallback: () => {node: Node; dispose: () => void};
};

/**
 * P5.3 UI slot `sidebar.tab` (keyed first by tab title LangPackKey): a plugin
 * may own a sidebar/settings tab content. The default built-in plugin asks
 * the host component `tabContent`, which renders the original component with
 * the same providers; disabled/missing plugins render the fallback component
 * directly and `show:false` hides the tab content.
 */
function TabSlotHost(props: TabSlotHostProps) {
  const slot = createSlotFirstAccessor('sidebar.tab', () => ({
    title: props.slotKey,
    tab: props.self,
    payload: (props.self as any)?.payload,
    hostComponents: {
      tabContent: () => props.renderFallback()
    }
  }), props.slotKey);

  const fallback = () => {
    const Tab = props.TabComponent;
    return <Tab />;
  };

  return (
    <Show when={props.slotKey ? slot() : undefined} keyed fallback={fallback()}>
      {(entry: any) => entry.node}
    </Show>
  );
}

export function renderSolidJSTab(TabComponent: Component, self: SliderSuperTab, container: HTMLElement, slotKey?: string) {
  const promiseCollectorHelper = PromiseCollector.createHelper();
  // The plugin host bridge renders the original component in its own root
  // with the same providers (SuperTabProvider / PromiseCollector / HMR guard).
  const renderFallback = () => {
    const host = document.createElement('div');
    host.style.display = 'contents';
    const dispose = render(() => (
      <SolidJSHotReloadGuardProvider>
        <PromiseCollector onCollect={promiseCollectorHelper.onCollect}>
          <SuperTabProvider self={self}>
            <TabComponent />
          </SuperTabProvider>
        </PromiseCollector>
      </SolidJSHotReloadGuardProvider>
    ), host);
    return {node: host as Node, dispose};
  };

  const dispose = render(() => (
    <SolidJSHotReloadGuardProvider>
      <PromiseCollector onCollect={promiseCollectorHelper.onCollect}>
        <SuperTabProvider self={self}>
          <TabSlotHost
            TabComponent={TabComponent}
            self={self}
            slotKey={slotKey}
            renderFallback={renderFallback}
          />
        </SuperTabProvider>
      </PromiseCollector>
    </SolidJSHotReloadGuardProvider>
  ), container);

  return {dispose, ready: promiseCollectorHelper.await()};
}

export function scaffoldSolidJSTab<Payload = void>({
  title,
  getComponentModule,
  onOpenAfterTimeout,
  onClose,
  onCloseAfterTimeout
}: ScaffoldSolidJSTabArgs<Payload>): ScaffoledClass<Payload> {
  return class extends SliderSuperTab {
    public payload: Payload;

    private dispose?: () => void;

    public async init(payload: Payload, overrideTitle?: LangPackKey) {
      const resolvedTitle = overrideTitle || (typeof title === 'function' ? title(payload) : title);
      this.setTitle(resolvedTitle);
      this.payload = payload;

      const div = document.createElement('div');

      const {default: Component} = await getComponentModule();

      const {dispose, ready} = renderSolidJSTab(Component, this, div, String(resolvedTitle));
      this.dispose = dispose;

      this.scrollable.append(div);

      await ready;
    }

    protected onClose() {
      onClose?.call?.(this);
    }

    protected onCloseAfterTimeout() {
      onCloseAfterTimeout?.call?.(this);
      this.dispose?.();
      super.onCloseAfterTimeout();
    }

    protected onOpenAfterTimeout() {
      onOpenAfterTimeout?.call?.(this);
    }
  } as ScaffoledClass<Payload>;
}


type ScaffoldSolidJSTabEventableArgs<Payload> = {
  title: LangPackKey | ((payload: Payload) => LangPackKey);
  getComponentModule: () => Promise<{default: Component}>;
  onOpenAfterTimeout?: (this: InstanceOf<ScaffoledEventableClass<Payload>>) => void;
};

type ScaffoledEventableClass<Payload = void, Events extends EventListenerListeners = {}> =
  new (...args: ConstructorParameters<typeof SliderSuperTab>) => SliderSuperTabEventable<Events> & {
    payload: Payload;
    init(payload: Payload, overrideTitle?: LangPackKey): Promise<void>;
  };

export function scaffoldSolidJSTabEventable<Payload = void, Events extends EventListenerListeners = {}>({
  title,
  getComponentModule,
  onOpenAfterTimeout
}: ScaffoldSolidJSTabEventableArgs<Payload>): ScaffoledEventableClass<Payload, Events> {
  return class extends SliderSuperTabEventable<Events> {
    public payload: Payload;

    private dispose?: () => void;

    public async init(payload: Payload, overrideTitle?: LangPackKey) {
      const resolvedTitle = overrideTitle || (typeof title === 'function' ? title(payload) : title);
      this.setTitle(resolvedTitle);
      this.payload = payload;

      const div = document.createElement('div');

      const {default: Component} = await getComponentModule();

      const {dispose, ready} = renderSolidJSTab(Component, this, div, String(resolvedTitle));
      this.dispose = dispose;

      this.scrollable.append(div);

      await ready;
    }

    public onCloseAfterTimeout() {
      this.dispose?.();
      return super.onCloseAfterTimeout();
    }

    protected onOpenAfterTimeout() {
      onOpenAfterTimeout?.call?.(this);
    }
  } as ScaffoledEventableClass<Payload, Events>;
}
