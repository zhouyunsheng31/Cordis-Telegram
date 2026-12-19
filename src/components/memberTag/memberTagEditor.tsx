import {createSignal} from 'solid-js';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import type InputField from '@components/inputField';
import MemberTagPreview from '@components/memberTag/memberTagPreview';
import {cleanMemberTag, MemberTagRole} from '@appManagers/utils/chats/memberTag';
import styles from '@components/memberTag/memberTagEditor.module.scss';
import {P5dSlotHost} from '@/plugin/tweb/P5dSlotHost';

type MemberTagFieldProps = {
  chatPeerId: PeerId,
  peerId: PeerId,
  role: MemberTagRole,
  inputField: InputField
};

export function MemberTagFieldPreview(props: MemberTagFieldProps & {class?: string}) {
  const {inputField} = props;
  const [value, setValue] = createSignal(inputField.value);
  subscribeOn(inputField.input)('input', () => setValue(inputField.value));

  return (
    <MemberTagPreview
      class={props.class}
      chatPeerId={props.chatPeerId}
      peerId={props.peerId}
      rank={cleanMemberTag(value())}
      role={props.role}
    />
  );
}

export default function MemberTagEditor(props: MemberTagFieldProps) {
  return (
    <div class={styles.editor}>
      <P5dSlotHost
        slot="memberTag.field"
        slotKey="preview"
        hostComponent="memberTagField"
        context={() => ({chatPeerId: props.chatPeerId, peerId: props.peerId})}
        fallback={() => <MemberTagFieldPreview {...props} />}
      />
      <P5dSlotHost
        slot="memberTag.field"
        slotKey="input"
        hostComponent="memberTagField"
        context={() => ({chatPeerId: props.chatPeerId, peerId: props.peerId})}
        fallback={() => props.inputField.container as any}
      />
    </div>
  );
}
