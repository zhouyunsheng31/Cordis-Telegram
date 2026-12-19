import Badge from '@components/badge';
import Tabs from '@components/tabs';
import FolderTitleTsx from '@components/folderTitleTsx';
import {FOLDER_ID_ALL, FOLDER_ID_ARCHIVE} from '@lib/appManagers/constants';
import {P5dSlotHost} from '@/plugin/tweb/P5dSlotHost';
import {i18n} from '@lib/langPack';
import useFolders from '@stores/folders';
import {For} from 'solid-js';

export default function FoldersTabs(props: {
  scrollableProps?: Partial<Parameters<typeof Tabs.MenuScrollable>[0]>,
  menuProps?: Partial<Parameters<typeof Tabs.Menu>[0]>,
  gradientProps?: Parameters<typeof Tabs.MenuGradient>[0]
}) {
  const {folderItems} = useFolders();

  const Tab = (item: typeof folderItems[0]) => {
    const title = () => {
      if(item.id === FOLDER_ID_ALL) {
        return i18n('FilterAllChatsShort');
      }

      return <FolderTitleTsx title={item.filter.title} textColor="secondary-text-color" />;
    };

    const content = () => (
      <>
        <span class="text-super" dir="auto">
          {title()}
        </span>
        <Badge
          tag="div"
          size={20}
          color={item.notifications.muted ? 'gray' : 'primary'}
          count={item.notifications.count}
        />
      </>
    );

    const slotKey = item.id === FOLDER_ID_ALL ? 'all' : item.id === FOLDER_ID_ARCHIVE ? 'archive' : undefined;

    return (
      <Tabs.MenuTab
        ref={(ref) => ref.dataset.filterId = '' + item.filter.id}
      >
        {slotKey ? (
          <P5dSlotHost
            slot="foldersTabs.tab"
            slotKey={slotKey}
            hostComponent="foldersTab"
            context={() => ({filterId: item.filter.id, count: item.notifications.count, muted: item.notifications.muted})}
            fallback={content}
          />
        ) : content()}
      </Tabs.MenuTab>
    );
  };

  return (
    <Tabs>
      {props.gradientProps && <Tabs.MenuGradient {...props.gradientProps} />}
      <Tabs.MenuScrollable {...(props.scrollableProps || {})}>
        <Tabs.Menu {...(props.menuProps || {})}>
          <For each={folderItems}>{Tab}</For>
        </Tabs.Menu>
      </Tabs.MenuScrollable>
    </Tabs>
  );
}
