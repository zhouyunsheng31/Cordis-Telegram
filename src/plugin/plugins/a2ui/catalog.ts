/*
 * Loom Basic Catalog — a deliberately small subset of the A2UI v1.0 Basic
 * Catalog. It documents exactly what this renderer can draw, shared with the
 * Telegram Plugin Lab POC.
 */

export const CATALOG_ID = 'loom.basic.v1';
export const PROTOCOL_VERSION = 'v1.0';

export const BASIC_CATALOG = Object.freeze({
  catalogId: CATALOG_ID,
  protocolVersion: PROTOCOL_VERSION,
  name: 'Loom Basic Catalog',
  status: 'subset',
  instructions: 'Minimal A2UI v1.0-compatible catalog: flat component adjacency list, JSON Pointer data bindings, event actions. No functions/RPC, checks, themes or accessibility metadata.',
  components: {
    Column: {
      props: {children: 'ComponentId[]', gap: 'number?'},
      description: 'Vertical stack. Root component must be Column with id "root".'
    },
    Row: {
      props: {children: 'ComponentId[]', gap: 'number?', justify: '"start"|"center"|"between"|"end"?'},
      description: 'Horizontal layout that wraps on narrow screens.'
    },
    Card: {
      props: {children: 'ComponentId[]', variant: '"elevated"|"soft"?'},
      description: 'Rounded surface container that groups related content.'
    },
    Heading: {
      props: {text: 'DynamicString', level: '1|2|3?'},
      description: 'Section title.'
    },
    Text: {
      props: {text: 'DynamicString', tone: '"default"|"muted"|"accent"|"success"|"warning"|"danger"?', size: '"body"|"caption"?', bold: 'boolean?', mono: 'boolean?'},
      description: 'Paragraph or label. Empty strings are not drawn.'
    },
    Badge: {
      props: {text: 'DynamicString', tone: '"neutral"|"accent"|"success"|"warning"|"danger"?'},
      description: 'Small status pill.'
    },
    Button: {
      props: {text: 'DynamicString', variant: '"primary"|"tonal"|"text"|"danger"?', action: 'Action?', disabled: 'DynamicBoolean?'},
      description: 'Triggers an event action; context supports {"@path": "/pointer"} bindings.'
    },
    TextField: {
      props: {label: 'string?', placeholder: 'string?', value: 'DynamicString?', inputMode: 'string?', valueType: '"string"|"number"?', maxLength: 'number?', disabled: 'boolean?'},
      description: 'Two-way bound via a {"@path": "/..."} value. User input mutates the data model. inputMode is only a keyboard hint and never changes the stored type. A field stores JSON numbers only when its bound value is already a JSON number or it explicitly declares valueType:"number" (inputType:"number" also accepted); valid decimal input becomes a finite number, empty input stays "" (never 0), and invalid input stays a string. Strings such as postal codes or "007" stay strings with leading zeros even with inputMode:"numeric".'
    },
    Divider: {props: {}, description: 'Thin horizontal rule.'},
    Progress: {
      props: {value: 'DynamicNumber', label: 'DynamicString?', showValue: 'boolean?'},
      description: 'Progress bar clamped to 0–100.'
    }
  },
  functions: {},
  notImplemented: [
    'callRendererFunction / callAgentFunction RPC',
    'JSON Schema validation and catalog negotiation',
    'Checkable validators (@checks), scope-relative paths, @index',
    'Tabs, ChoicePicker, Slider, DateTimeInput, List, Modal and remaining official Basic Catalog components',
    'multimodal / accessibility metadata / theming tokens'
  ]
});
