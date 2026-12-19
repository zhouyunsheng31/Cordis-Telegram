/*
 * Example external plugin: message-card (matched message -> declarative card).
 *
 * The host executes the manifest match rule (`textPrefix: "/todo "`) and passes
 * only `{text, truncated}`. Clicking the declarative button dispatches an
 * `action` event back into the sandbox; it never sends a message or touches
 * chat history / account state.
 */
tweb.renderers.register('todo', async function(input) {
  var settings = {};
  try {
    settings = await tweb.settings.get();
  } catch (error) {
    settings = {};
  }
  var text = input && typeof input.text === 'string' ? input.text : '';
  var body = text.replace(/^\/todo\s*/, '');
  var completed = 0;
  try {
    completed = Number(await tweb.storage.get('completed')) || 0;
  } catch (error) {
    completed = 0;
  }
  var title = (settings && typeof settings.cardTitle === 'string' && settings.cardTitle) || '待办';
  return {
    type: 'element',
    tag: 'section',
    className: 'tweb-ext-card tweb-ext-message-card',
    attrs: {'data-plugin': 'org.example.message-card', role: 'note'},
    children: [
      {type: 'element', tag: 'strong', text: title},
      {type: 'element', tag: 'div', className: 'tweb-ext-todo-body', text: body || '（空）'},
      {
        type: 'element',
        tag: 'button',
        className: 'tweb-ext-action',
        attrs: {type: 'button'},
        text: '完成',
        action: 'complete',
        payload: {body: body.slice(0, 80)}
      },
      {type: 'element', tag: 'small', className: 'tweb-ext-count', text: '已完成 ' + completed + ' 次'}
    ]
  };
});

tweb.events.on('action', async function(event) {
  if (!event || event.action !== 'complete') return null;
  var count = Number(await tweb.storage.get('completed')) || 0;
  await tweb.storage.set('completed', count + 1);
  return null;
});
