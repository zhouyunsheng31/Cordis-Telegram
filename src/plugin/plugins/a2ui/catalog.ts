/*
 * A2UI / Intelligent UI catalogs.
 *
 * `loom.basic.v1` is the M0 subset (10 components) kept for old messages.
 * `intelligent.ui.v1` is the M1 catalog rendered by the Solid + Ark UI layer:
 * the same 10 components plus Slider, SegmentedControl, NumberField,
 * BudgetSummary, Table and dynamic List. The catalog text is also the single
 * source for the concise model prompt summary (`buildCatalogPromptSummary`).
 */

export const CATALOG_ID = 'loom.basic.v1';
export const INTELLIGENT_CATALOG_ID = 'intelligent.ui.v1';
export const PROTOCOL_VERSION = 'v1.0';

const TFIELD_DESCRIPTION = 'Two-way bound via a {"@path": "/..."} value. User input mutates the data model. inputMode is only a keyboard hint and never changes the stored type. A field stores JSON numbers only when its bound value is already a JSON number or it explicitly declares valueType:"number" (inputType:"number" also accepted); valid decimal input becomes a finite number, empty input stays "" (never 0), and invalid input stays a string. Strings such as postal codes or "007" stay strings with leading zeros even with inputMode:"numeric".';

const SHARED_COMPONENTS = {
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
    props: {text: 'DynamicString', tone: '"default"|"muted"|"accent"|"success"|"warning"|"danger"?', size: '"body"|"caption"?', bold: 'boolean?', mono: 'boolean?', prefix: 'DynamicString?', suffix: 'DynamicString?'},
    description: 'Paragraph or label. Empty strings are not drawn. prefix/suffix wrap the resolved text (useful with bound numbers).'
  },
  Badge: {
    props: {text: 'DynamicString', tone: '"neutral"|"accent"|"success"|"warning"|"danger"?'},
    description: 'Small status pill.'
  },
  Button: {
    props: {text: 'DynamicString', variant: '"primary"|"tonal"|"text"|"danger"?', action: 'Action?', disabled: 'DynamicBoolean?', busyText: 'string?'},
    description: 'Triggers an event action (action.event.name + context with {"@path"} bindings) sent back to the chat, or a host action (action.host:"copy" + context/template) handled locally without a model call. Shows busyText while the same submission is pending; duplicate clicks are deduplicated.'
  },
  TextField: {
    props: {label: 'string?', placeholder: 'string?', value: 'DynamicString?', inputMode: 'string?', valueType: '"string"|"number"?', maxLength: 'number?', disabled: 'boolean?'},
    description: TFIELD_DESCRIPTION
  },
  Divider: {props: {}, description: 'Thin horizontal rule.'},
  Progress: {
    props: {value: 'DynamicNumber', label: 'DynamicString?', showValue: 'boolean?', tone: '"default"|"success"|"warning"|"danger"?'},
    description: 'Progress bar clamped to 0–100; live updates when its bound value changes.'
  }
} as const;

export const BASIC_CATALOG = Object.freeze({
  catalogId: CATALOG_ID,
  protocolVersion: PROTOCOL_VERSION,
  name: 'Loom Basic Catalog',
  status: 'subset',
  instructions: 'Minimal A2UI v1.0-compatible catalog: flat component adjacency list, JSON Pointer data bindings, event actions. No functions/RPC, checks, themes or accessibility metadata.',
  components: {
    ...SHARED_COMPONENTS,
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
    'Tabs, ChoicePicker, DateTimeInput, Modal and remaining official Basic Catalog components',
    'multimodal / accessibility metadata / theming tokens'
  ]
});

export const INTELLIGENT_UI_CATALOG = Object.freeze({
  catalogId: INTELLIGENT_CATALOG_ID,
  protocolVersion: PROTOCOL_VERSION,
  name: 'Intelligent UI Catalog',
  status: 'm1',
  instructions: 'A2UI v1.0-shaped project catalog rendered with Solid + Ark UI for Telegram Web. Bind inputs with {"@path":"/pointer"}; local control changes update the data model and derived values immediately without calling the model. Only Button event actions submit to the chat.',
  components: {
    ...SHARED_COMPONENTS,
    Slider: {
      props: {label: 'string?', min: 'number', max: 'number', step: 'number?', value: 'DynamicNumber', unit: 'string?', showValue: 'boolean?', disabled: 'boolean?'},
      description: 'Numeric range slider (Ark UI). Drag/keyboard updates the bound number immediately in the local data model; no model call or chat message.'
    },
    SegmentedControl: {
      props: {label: 'string?', options: 'Array<string | {value: string|number, label?: string}>', value: 'DynamicString|DynamicNumber', disabled: 'boolean?'},
      description: 'Small mutually exclusive choice (Ark UI SegmentGroup). Preserves the option value type (number stays number).'
    },
    NumberField: {
      props: {label: 'string?', min: 'number?', max: 'number?', step: 'number?', value: 'DynamicNumber', unit: 'string?', placeholder: 'string?', disabled: 'boolean?'},
      description: 'Exact numeric input with step buttons (Ark UI NumberInput). Empty input stays ""; valid input stores a JSON number and updates bindings live.'
    },
    BudgetSummary: {
      props: {
        title: 'string?',
        items: 'Array<{key, label?, path?, bind?, unit?, unitPrice?}>?',
        bindings: 'Record<string, pointer>?',
        pricePerUnit: 'Record<string, number>?',
        prices: 'Record<string, number>?',
        budget: 'DynamicNumber',
        currency: 'string?',
        period: 'string?',
        derivedPaths: '{total?, remaining?, over?, overBudget?}?',
        showBar: 'boolean?'
      },
      description: 'Local cost/budget calculator. Reads bound quantities and unit prices (items[].unitPrice or pricePerUnit map), computes total = sum(pricePerUnit(qty, unitPrice)), remaining = budget - total, over = max(0, total - budget), overBudget = total > budget. Renders the current total, remaining/over amount and a budget bar with both color and text warning when over. Optionally writes derived values back to derivedPaths (e.g. "/derived/total") so Text/Table can bind them.'
    },
    Table: {
      props: {columns: 'Array<{key: string, label?: string, align?: "start"|"center"|"end"}>', rows: 'DynamicArray | Array<Record<string, DynamicValue>>', caption: 'string?'},
      description: 'Simple read-only table rendered with native Solid table + tweb tokens. Cells may be {"@path"} bindings so rows update live.'
    },
    List: {
      props: {
        bind: 'pointer?',
        items: 'DynamicArray?',
        title: 'string?',
        itemTitleField: 'string? (default "title")',
        itemDoneField: 'string? (default "done")',
        itemDateField: 'string? (optional)',
        itemNoteField: 'string? (optional)',
        addLabel: 'string?',
        placeholder: 'string?',
        emptyText: 'string?',
        countLabel: 'string?',
        hideDone: 'DynamicBoolean?',
        filter: 'DynamicString? ("all"|"active"|"done")'
      },
      description: 'Editable dynamic list (todo style) bound to an array of {id, title, done, date?, note?}. Add/remove/toggle/date edits mutate only the bound array, generate stable item ids, show counts (done/total), conditionally hide the date hint when date is empty, and support hideDone/filter conditional visibility. Put the array at dataModel[bind] (e.g. "/todos").'
    }
  },
  functions: {},
  notImplemented: [
    'callRendererFunction / callAgentFunction RPC',
    'JSON Schema validation and catalog negotiation',
    'Free-form HTML sandbox (M1-H)',
    'Charts (M2+), sorting/filtering tables, Tabs/DateTimeInput/Modal',
    'multimodal / accessibility metadata / theming tokens'
  ]
});

export const CATALOGS: Record<string, any> = {
  [CATALOG_ID]: BASIC_CATALOG,
  [INTELLIGENT_CATALOG_ID]: INTELLIGENT_UI_CATALOG
};

export function getCatalogDefinition(catalogId: string | null | undefined): any | null {
  if(!catalogId) return BASIC_CATALOG;
  return CATALOGS[catalogId] ?? null;
}

export function isSupportedCatalog(catalogId: string | null | undefined): boolean {
  return !catalogId || !!CATALOGS[catalogId];
}

export function isIntelligentCatalog(catalogId: string | null | undefined): boolean {
  return catalogId === INTELLIGENT_CATALOG_ID;
}

/** Concise model-facing summary generated from the catalog definitions. */
export function buildCatalogPromptSummary(catalogId: string = INTELLIGENT_CATALOG_ID): string {
  const catalog = CATALOGS[catalogId] ?? INTELLIGENT_UI_CATALOG;
  const lines: string[] = [];
  lines.push(`A2UI catalog ${catalog.catalogId} (${catalog.name})`);
  lines.push('Envelope: {"a2ui":{"version":"v1.0","surfaceId":"...","messages":[{"createSurface":{"surfaceId":"...","catalogId":"' + catalog.catalogId + '","dataModel":{...},"components":[...]}}, {"updateComponents":...}, {"updateDataModel":...}, {"deleteSurface":...}]}}');
  lines.push('Root component id="root" is Column. Bind values with {"@path":"/pointer"}. Local control edits update the client data model and derived values immediately without a model call; only Button event actions send a submission.');
  lines.push('Components:');
  for(const [name, def] of Object.entries<any>(catalog.components)) {
    const props = Object.entries<string>(def.props || {}).map(([key, type]) => `${key}:${type}`).join(', ');
    lines.push(`- ${name}(${props}): ${def.description}`);
  }
  lines.push('Host actions: Button action {"host":"copy","context":{...},"template":"CPU {cpu} 核..."} copies the resolved text locally; it does not send a chat message.');
  return lines.join('\n');
}
