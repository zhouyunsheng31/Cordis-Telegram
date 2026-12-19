/*
 * Example external plugin: word-count (selected text -> declarative card).
 *
 * Runs inside QuickJS with only the SDK on `tweb`:
 *   - no window/document/fetch/DOM/Cordis services;
 *   - the command input is only `{selectionText, truncated}` (selected snapshot);
 *   - returns declarative UI schema/data, rendered by the host.
 */
tweb.commands.register('wordCount', async function(input) {
  var settings = {};
  try {
    settings = await tweb.settings.get();
  } catch (error) {
    settings = {};
  }
  var text = input && typeof input.selectionText === 'string' ? input.selectionText : '';
  var chars = Array.from(text).length;
  var noSpaces = Array.from(text.replace(/\s+/g, '')).length;
  var trimmed = text.trim();
  var words = trimmed ? trimmed.split(/\s+/).length : 0;
  var lines = text ? text.split(/\r?\n/).length : 0;

  var limit = Number(settings && settings.previewLength);
  if (!isFinite(limit) || limit < 10) limit = 60;
  if (limit > 120) limit = 120;
  var preview = chars > limit ? Array.from(text).slice(0, limit).join('') + '…' : text;

  return {
    type: 'element',
    tag: 'section',
    className: 'tweb-ext-card tweb-ext-word-count',
    attrs: {'data-plugin': 'org.example.word-count', role: 'status'},
    children: [
      {type: 'element', tag: 'strong', text: '字数统计'},
      {
        type: 'element',
        tag: 'div',
        className: 'tweb-ext-metrics',
        text: '字符 ' + chars + ' · 不含空白 ' + noSpaces + ' · 词 ' + words + ' · 行 ' + lines
      },
      {
        type: 'element',
        tag: 'small',
        className: 'tweb-ext-preview',
        text: '选中：' + (preview || '（空）')
      }
    ]
  };
});
