// The builder UI (Studio) — written once against the DOM and wrapped by React
// and Vue (builder/react, builder/vue), so both builders behave identically.
// The canvas uses the client's own components (`renderPreview`): preview == client.

import {
  ActionDispatcher, ActionSpec, ActionType, BUILDER_NOTE_PROP, ComponentFactory, DataContext, FIELD_PATTERNS, PayloadSecurity, SduiNode, SPEC_VERSION,
  FONT_STACKS, Symbols, TemplateDocument, TemplateSpec, compose, createEngine, evaluate, holdsControl, type ActionUse, type SduiProps, type SduiValue
} from '../core'
import { mount, renderNodeDOM, type MountedScreen } from '../vanilla'
import { REQUEST_VALUES, conditionEditor, describeCondition, requestNames, simulatedState, stateNames, stateValues, stateWarnings } from './state-editor'
import { layoutWarnings } from './layout-warnings'
import { EditorDocument } from './document'
import { ancestorsOf, find, flatten, flattenVisible, isGeneratedId, ordersOf, outlineLabel } from './tree'
import { ACTION_USES, actionUseOf, actionWarnings, describeComponent } from './describe'
import { placeholders } from './page'
import { colorField, multilineText, optionsTable } from './controls'
import { clippedContainers, findNodeJsonRange, renderPreview } from './preview'
import { STUDIO_CSS } from './studio-css'
import { diff, type ScreenChange } from './diff'

export interface StudioOptions {
  document?: EditorDocument
  factory?: ComponentFactory
  /// `adopt` (default): a constructable stylesheet — no inline `<style>`, so a strict CSP
  /// (`style-src 'self'`) holds. `external`: the app links `@fajekrina/sdui-r/builder/studio.css`.
  stylesheet?: 'adopt' | 'external'
  /// sample data for `{{tokens}}` in the preview
  sampleData?: Record<string, SduiValue>
  assetURL?: (name: string) => string
  /// spec 2.2 — upload a picture (a picked file) and answer its name: the template's default
  /// picture of an image (`name`; a maker can still replace it). Absent: names are typed.
  uploadAsset?: (source: AssetSource) => Promise<string>
  /// Names offered by the action editor — the app's allow-lists (screen keys,
  /// named requests, named links, host commands). Names only, never URLs; any
  /// other name can still be typed.
  screens?: readonly string[]
  /// the requests an `api` action sends (a button's submit …) — not the chart data sources
  requests?: readonly string[]
  /// the data sources a chart reads (its `api` action; `{ items: [{ key, label, value }] }`
  /// summaries). Absent = charts pick from `requests` (the lists are not split)
  sources?: readonly string[]
  links?: readonly string[]
  commands?: readonly string[]
  /// label shown in the toolbar, e.g. "merchant / home"
  title?: string
  /// the app's catalog of names: offered by the action editor (screens, requests, links,
  /// commands) and the image `name` field (assets). An explicit `screens` / … option wins.
  catalog?: StudioCatalog
  /// the payload of the active release: the Studio lists what the draft changes against it
  baseline?: unknown
  /// persist the validated payload (JSON object)
  onSave?: (payload: unknown) => void | Promise<void>
  /// publish it now (no review step): it goes live at once
  onPublish?: (payload: unknown) => void | Promise<void>
  onChange?: (payload: unknown) => void
  /// template mode: this template's deprecation (catalog state kept by the backend, not part of
  /// the template document); `null` / absent = in use. Shown as a banner.
  deprecation?: TemplateDeprecation | null
  /// template mode: deprecate the template (no new pages from it; existing pages keep working)
  onDeprecate?: (info: { reason: string; replacedBy?: string }) => void | Promise<void>
  /// template mode: take the deprecation back
  onRestore?: () => void | Promise<void>
  /// sdui-r 2.6 — a page (an EditorDocument with `locked: true`): the template it is made from
  /// (a template document JSON). What the page sets differently is marked in the inspector,
  /// with "↺ template" to take the template's value back.
  pageTemplate?: unknown
}

/// A deprecated template: why, what to use instead, who and when.
export interface TemplateDeprecation {
  reason?: string
  /// the template key makers should use instead
  replacedBy?: string
  by?: string
  at?: string
}

/// Options that may change after mounting (async lists, a new title, …).
export type StudioUpdate = Pick<StudioOptions, 'title' | 'screens' | 'requests' | 'sources' | 'links' | 'commands' | 'catalog' | 'baseline' | 'sampleData' | 'assetURL' | 'uploadAsset' | 'deprecation' | 'pageTemplate'>

/// A picture to upload: a picked / dropped file, or an https link the backend copies once.
export type AssetSource = { file: Blob & { name?: string } } | { url: string }

/// Picture types a maker may upload (no SVG: it can carry script).
export const IMAGE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

/// the State panel's "(no pick)" for a chart: a value no item key has
const NO_PICK = '∅'

export interface StudioCatalog {
  screens?: readonly string[]
  /// what an `api` action sends (buttons and other components)
  requests?: readonly string[]
  /// what a chart reads (a chart's `api` action); absent = charts use `requests`
  sources?: readonly string[]
  links?: readonly string[]
  commands?: readonly string[]
  /// image names the app's `assetURL` maps
  assets?: readonly string[]
  /// spec 2.3 — font names the app maps (`--sdui-font-<name>`), offered next to rounded / serif / mono
  fonts?: readonly string[]
  /// deprecated template keys: marked in the page picker of `navigate` (and the Screen Builder)
  deprecated?: readonly string[]
  /// sdui-r 2.6 — the template keys (a template's replacement when it is deprecated), when the
  /// pages a `navigate` offers (`screens`) are not the templates
  templates?: readonly string[]
}

/// The deprecation banner text: what it means for makers and pages.
export function deprecationText(key: string, dep: TemplateDeprecation): string {
  return `Template ${key} is deprecated${dep.reason ? `: ${dep.reason}` : ''}.` +
    `${dep.replacedBy ? ` Use ${dep.replacedBy} instead.` : ''} No new pages can be made from it; existing pages keep working.` +
    `${dep.by ? ` (${dep.by}${dep.at ? `, ${dep.at.slice(0, 10)}` : ''})` : ''}`
}

export interface MountedStudio {
  readonly document: EditorDocument
  /// apply changed options (e.g. a screen list loaded after mounting) and repaint
  update(options: StudioUpdate): void
  destroy(): void
}

/// how a prop is edited: `textarea` a multi-line text (a text's value: Enter = new line, with
/// bold / italic buttons), `color` a theme token or hex, `options` a picker's option table,
/// `items` a list's data (a `screen.load` request or a key path)
/// spec 2.3: `condition` (a state-bound prop), `transition`, `state` (a state name: button `toggle`)
export type FieldKind = 'text' | 'textarea' | 'number' | 'bool' | 'json' | 'color' | 'options' | 'items' | 'condition' | 'transition' | 'state' | 'font' | 'tip' | 'pick' | string[]
/// checkboxes whose prop defaults to true: unchecked writes `false`, checked removes the prop
export const DEFAULT_TRUE = new Set(['showLabels', 'showLegend'])
type Drag = { kind: 'type'; type: string } | { kind: 'node'; id: string }
type Zone = 'inside' | 'before' | 'after'
type RawAction = Record<string, unknown>

export const COLORS = ['', 'primary', 'onPrimary', 'secondary', 'surface', 'onSurface', 'background', 'muted', 'border', 'success', 'warning', 'danger']
// spec 2.2: paddingHorizontal / paddingVertical, borderColor / borderWidth, shadow, pin
export const SHARED: Array<[string, FieldKind]> = [['padding', 'number'], ['paddingHorizontal', 'number'], ['paddingVertical', 'number'],
  ['background', 'color'], ['cornerRadius', 'number'],
  // spec 2.7: one radius per corner (folded under cornerRadius), and `overlap` (a vstack child only)
  ['cornerRadiusTopLeading', 'number'], ['cornerRadiusTopTrailing', 'number'], ['cornerRadiusBottomLeading', 'number'], ['cornerRadiusBottomTrailing', 'number'],
  ['overlap', 'number'], ['foreground', 'color'], ['borderColor', 'color'], ['borderWidth', 'number'],
  ['shadow', ['', 'small', 'medium', 'top']], ['pin', ['', 'top', 'bottom']], ['a11yLabel', 'text'], ['a11yId', 'text'],
  // spec 2.3: shown only while a condition holds, and how it appears / disappears
  ['visibleWhen', 'condition'], ['transition', 'transition']]
const CORNER_KEYS = ['cornerRadiusTopLeading', 'cornerRadiusTopTrailing', 'cornerRadiusBottomLeading', 'cornerRadiusBottomTrailing']
export const FIELDS: Record<string, Array<[string, FieldKind]>> = {
  // spec 2.1: align, markup (**bold** / *italic* in the value); a text always shows in full
  // spec 2.3: font (a name from the app's list), transform, letterSpacing, lineHeight
  text: [['value', 'textarea'], ['markup', 'bool'], ['maskedWhen', 'condition'], ['style', ['', 'title', 'headline', 'body', 'caption']], ['font', 'font'], ['weight', ['', 'regular', 'medium', 'semibold', 'bold', 'heavy']],
    ['size', 'number'], ['color', 'color'], ['align', ['', 'leading', 'center', 'trailing']], ['transform', ['', 'uppercase', 'lowercase', 'capitalize']],
    ['letterSpacing', 'number'], ['lineHeight', 'number']],
  image: [['systemName', 'text'], ['name', 'text'], ['contentMode', ['', 'fit', 'fill']], ['width', 'number'], ['height', 'number']],
  // height / maxHeight: the container decides the size; a `scroll` inside fills it and scrolls
  // spec 2.2: alignment `fill` (children take the full width); a negative spacing overlaps
  vstack: [['spacing', 'number'], ['alignment', ['', 'leading', 'center', 'trailing', 'fill']], ['height', 'number'], ['maxHeight', 'number']],
  card: [['spacing', 'number'], ['alignment', ['', 'leading', 'center', 'trailing', 'fill']], ['height', 'number'], ['maxHeight', 'number']],
  hstack: [['spacing', 'number'], ['alignment', ['', 'top', 'center', 'bottom']]],
  zstack: [['width', 'number'], ['height', 'number']],
  // spec 2.2: an icon, the title's size / weight, and a choice (group + value; selected colors)
  button: [['title', 'text'], ['variant', ['', 'primary', 'secondary', 'plain']], ['size', 'number'], ['weight', ['', 'regular', 'medium', 'semibold', 'bold', 'heavy']],
    ['systemName', 'text'], ['iconPosition', ['', 'leading', 'top']], ['iconSize', 'number'], ['iconPadding', 'number'], ['iconCornerRadius', 'number'], ['iconBackground', 'color'], ['iconForeground', 'color'],
    ['group', 'text'], ['value', 'text'], ['toggle', 'state'], ['selectedBackground', 'color'], ['selectedForeground', 'color'], ['selectedIconBackground', 'color'], ['selectedIconForeground', 'color'],
    ['disabledWhen', 'condition']],
  spacer: [['height', 'number'], ['width', 'number']],
  grid: [['columns', 'number'], ['spacing', 'number'], ['rowHeight', 'number'], ['height', 'number'], ['maxHeight', 'number']],
  scroll: [['axis', ['', 'vertical', 'horizontal']], ['spacing', 'number']],
  list: [['items', 'items'], ['as', 'text'], ['spacing', 'number']],
  form: [['spacing', 'number']],
  textField: [['name', 'text'], ['label', 'text'], ['placeholder', 'text'], ['keyboard', ['', 'text', 'number', 'email', 'phone']], ['required', 'bool'], ['minLength', 'number'], ['maxLength', 'number'], ['pattern', ['', ...Object.keys(FIELD_PATTERNS)]], ['secure', 'bool'], ['disabledWhen', 'condition']],
  textArea: [['name', 'text'], ['label', 'text'], ['placeholder', 'text'], ['rows', 'number'], ['required', 'bool'], ['maxLength', 'number'], ['disabledWhen', 'condition']],
  picker: [['name', 'text'], ['label', 'text'], ['placeholder', 'text'], ['required', 'bool'], ['options', 'options'], ['disabledWhen', 'condition']],
  // sdui-r: data = a JSON array, or a key path into the screen data (e.g. a screen.load result)
  // the data source is the chart's ACTION (api → its request); no action = the static `data`
  chart: [['kind', ['', 'bar', 'line', 'area', 'pie', 'donut']], ['data', 'json'], ['labels', 'json'],
    ['keyKey', 'text'], ['labelKey', 'text'], ['valueKey', 'text'],
    ['color', 'color'], ['height', 'number'], ['min', 'number'], ['max', 'number'],
    ['showLabels', 'bool'], ['showKeys', 'bool'], ['showValues', 'bool'], ['showLegend', 'bool'],
    // spec 2.4 (bar): a tapped bar is picked; the tip above it reads {{item.x}}
    ['tip', 'tip'], ['selectState', 'state'], ['initialSelection', 'pick'], ['selectedColor', 'color'],
    // spec 2.5 (pie / donut): where the disc sits, where its legend goes
    ['alignment', ['', 'center', 'leading', 'trailing']], ['legendPosition', ['', 'bottom', 'top', 'right', 'left']]]
}

/// The chart props a `kind` reads (others are kept but unused: the inspector hides them, and lists them
/// with a Remove button when they hold a value). Not listed = every kind.
export const CHART_KINDS: Readonly<Record<string, readonly string[]>> = {
  color: ['bar', 'line', 'area'],
  min: ['bar', 'line', 'area'],
  max: ['bar', 'line', 'area'],
  showLegend: ['pie', 'donut'],
  legendPosition: ['pie', 'donut'],
  // a bar / line / area always takes the full width
  alignment: ['pie', 'donut']
  // spec 2.5: tip / selectState / initialSelection / selectedColor work on every kind
}
/// Does a chart of `kind` read prop `key`?
export function chartReads(kind: string, key: string): boolean {
  return CHART_KINDS[key]?.includes(kind || 'bar') ?? true
}

/// The inspector groups, in order (the action has its own section).
export const GROUPS = ['Content', 'Field', 'Data', 'Choice', 'State', 'Layout', 'Style', 'Accessibility'] as const
export type FieldGroup = typeof GROUPS[number]
const GROUP: Record<string, FieldGroup> = {
  value: 'Content', markup: 'Content', title: 'Content', systemName: 'Content', name: 'Content', label: 'Content', placeholder: 'Content', options: 'Content',
  items: 'Data', as: 'Data', data: 'Data', labels: 'Data', keyKey: 'Data', labelKey: 'Data', valueKey: 'Data', min: 'Data', max: 'Data',
  keyboard: 'Field', required: 'Field', minLength: 'Field', maxLength: 'Field', pattern: 'Field', secure: 'Field', rows: 'Field',
  spacing: 'Layout', alignment: 'Layout', width: 'Layout', height: 'Layout', maxHeight: 'Layout', columns: 'Layout', rowHeight: 'Layout', axis: 'Layout',
  padding: 'Layout', paddingHorizontal: 'Layout', paddingVertical: 'Layout', pin: 'Layout', overlap: 'Layout', contentMode: 'Layout', iconPosition: 'Layout', iconPadding: 'Layout',
  group: 'Choice', toggle: 'Choice', selectState: 'Choice', initialSelection: 'Choice', selectedColor: 'Choice', tip: 'Choice', selectedBackground: 'Choice', selectedForeground: 'Choice', selectedIconBackground: 'Choice', selectedIconForeground: 'Choice',
  a11yLabel: 'Accessibility', a11yId: 'Accessibility',
  visibleWhen: 'State', disabledWhen: 'State', maskedWhen: 'State', transition: 'State'
}
const FORM_FIELDS = new Set(['textField', 'textArea', 'picker'])
/// The inspector group of a prop of a component type (Style for anything not listed).
export function groupOf(type: string, key: string): FieldGroup {
  // a form field's `name` is the key its value is sent under, not content
  if (key === 'name' && FORM_FIELDS.has(type)) return 'Field'
  if (type === 'button' && key === 'value') return 'Choice'
  // a button's icon is design (the template's), not content
  if (type === 'button' && key === 'systemName') return 'Style'
  return GROUP[key] ?? 'Style'
}

// action editor: the named target of each action type, and its picker list
const TARGETS: Record<string, [field: string, list: 'screens' | 'requests' | 'links' | 'commands']> = {
  navigate: ['screen', 'screens'], api: ['request', 'requests'], openURL: ['link', 'links'], native: ['command', 'commands']
}
/// action targets picked from a list: field, list, the "none" option, the label of a value not in the list
type Picked = [field: string, list: 'screens' | 'requests' | 'sources' | 'links', none: string, foreign: string]
const PICKED: Record<string, Picked> = {
  navigate: ['screen', 'screens', '— choose a page —', 'not a template'],
  api: ['request', 'requests', '— choose a request —', 'unknown request'],
  openURL: ['link', 'links', '— choose a link —', 'unknown link']
}
/// what an action without a target does, in the editor
const ACTION_TIPS: Record<string, string> = {
  dismiss: 'Closes this page (back in a browser, closes the sheet in the app). Ends the chain.',
  refresh: 'Reloads this page: the latest release, and its load requests run again. Ends the chain.',
  openURL: 'Opens the link in a new tab (https only; names from the app\'s link list). Ends the chain.'
}
const STARTERS: Record<string, RawAction> = {
  navigate: { type: 'navigate', screen: 'next' }, api: { type: 'api', request: 'myRequest' }, dismiss: { type: 'dismiss' },
  refresh: { type: 'refresh' }, openURL: { type: 'openURL', link: 'helpCenter' }, toast: { type: 'toast', message: 'Done', level: 'success' },
  native: { type: 'native', command: 'biometricConfirm' }
}
/// nested onSuccess/onError editors: 1 + 3 = the default `maxChainDepth` (4)
const MAX_NESTED = 3
const DRAG_MIME = 'application/x-sdui'

const CSS = STUDIO_CSS
const NOTE_PROP = BUILDER_NOTE_PROP

/// sdui-r — the **Template Builder** (admin / template designer): the Studio with a
/// component palette whose output is a template — readable component ids (renameable in
/// the inspector), `order` from the position, a release version and a palette title.
/// `onSave` / `onPublish` receive the template document.
export function mountTemplateBuilder(target: HTMLElement, options: StudioOptions = {}): MountedStudio {
  const document = options.document ?? new EditorDocument({ factory: options.factory, mode: 'template' })
  if (document.mode !== 'template') throw new TypeError('mountTemplateBuilder needs an EditorDocument in template mode')
  return mountStudio(target, { ...options, document })
}

/// A payload, a template document, or a bare screen → the screen JSON `diff` compares.
function asScreenJSON(value: unknown): unknown {
  const v = value as { template?: unknown; schemaVersion?: unknown } | undefined
  if (v && typeof v === 'object' && v.template !== undefined && v.schemaVersion !== undefined) {
    try { return compose(TemplateSpec.decode(v.template)).toJSON() } catch { return undefined }
  }
  return value
}

/// Mount the Studio into an element. With an EditorDocument in `template` mode this is
/// the Template Builder (see `mountTemplateBuilder`).
export function mountStudio(target: HTMLElement, options: StudioOptions = {}): MountedStudio {
  const doc = options.document ?? new EditorDocument({ factory: options.factory })
  const factory = options.factory ?? doc.factory
  const templateMode = doc.mode === 'template'
  /// sdui-r 2.6 — a page: the template's components, nothing added / removed / moved
  const pageMode = doc.locked
  const d = target.ownerDocument
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: Array<Node | string>) => {
    const e = d.createElement(tag)
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v)
    e.append(...kids)
    return e
  }
  const button = (label: string, onClick: () => void, cls = 'btn') => {
    const b = el('button', { type: 'button', class: cls }, label)
    b.addEventListener('click', onClick)
    return b
  }
  const selectOf = (values: readonly string[], current: unknown, labelFor: (v: string) => string = (v) => v || '—') => {
    const select = el('select', {}, ...values.map((v) => el('option', { value: v }, labelFor(v)))) as HTMLSelectElement
    if (typeof current === 'string' && !values.includes(current)) select.append(el('option', { value: current }, current))
    select.value = typeof current === 'string' ? current : ''
    return select
  }

  const opts: StudioOptions = { ...options }
  const detachStyles = attachStyles(target, CSS, opts.stylesheet)
  const root = el('div', { class: 'sdui-studio' })
  target.append(root)

  let width = 375
  let jsonOpen = true
  let jsonEditing = false
  let previewMode = false
  /// spec 2.3 — simulated state values and request results for the canvas and the try mode
  const sim: Record<string, string> = {}
  const requestSim: Record<string, string> = {}
  let trial: { view: MountedScreen; payload: string } | undefined
  let message = ''
  let status: { text: string; ok: boolean } | undefined
  let statusTimer: ReturnType<typeof setTimeout> | undefined
  let drag: Drag | undefined

  // datalists for the action editor's named targets (one set per Studio)
  const uid = Math.random().toString(36).slice(2, 8)
  const listId = (name: string) => `sdui-${uid}-${name}`
  const LISTS = ['screens', 'requests', 'sources', 'links', 'commands', 'assets', 'symbols', 'states'] as const
  const datalists = new Map(LISTS.map((name) => [name, el('datalist', { id: listId(name) })] as const))
  const namesOf = (name: typeof LISTS[number]): readonly string[] => {
    if (name === 'symbols') return Symbols.names
    if (name === 'states') return stateNames(doc.root, doc.state)
    const own = (name === 'assets' ? undefined : opts[name]) ?? opts.catalog?.[name]
    // not split by the app: charts pick from the one request list, as before
    return own ?? (name === 'sources' ? namesOf('requests') : [])
  }
  /// the picker of an action type's named target
  const pickedFor = (type: string): Picked | undefined => PICKED[type]
  const fillLists = () => {
    for (const [name, list] of datalists) list.replaceChildren(...namesOf(name).map((v) => el('option', { value: v })))
  }
  root.append(...datalists.values())
  fillLists()

  // toolbar
  const keyInput = el('input', { 'aria-label': templateMode ? 'Template key' : 'Screen key', class: 'key' }) as HTMLInputElement
  keyInput.addEventListener('change', () => doc.setKey(keyInput.value.trim()))
  // template mode: release version + the title makers see in the Screen Builder palette
  const versionInput = el('input', { 'aria-label': 'Template version', type: 'number', min: '1', class: 'ver' }) as HTMLInputElement
  versionInput.addEventListener('change', () => doc.setVersion(Number(versionInput.value)))
  const tplTitleInput = el('input', { 'aria-label': 'Template title', placeholder: 'Template title', class: 'key' }) as HTMLInputElement
  tplTitleInput.addEventListener('change', () => doc.setTitle(tplTitleInput.value.trim()))
  const templateFields = templateMode && !pageMode ? [el('span', { class: 'lbl' }, 'v'), versionInput, tplTitleInput] : []
  if (pageMode) { keyInput.readOnly = true; keyInput.setAttribute('aria-label', 'Page key') }
  const undo = button('↶ Undo', () => doc.undo())
  const redo = button('↷ Redo', () => doc.redo())
  const widthSel = el('select', { 'aria-label': 'Preview width', class: 'btn' }, el('option', { value: '375' }, 'Compact 375'), el('option', { value: '768' }, 'Wide 768')) as HTMLSelectElement
  widthSel.addEventListener('change', () => { width = Number(widthSel.value); paint() })
  const previewBtn = button('Preview', () => { previewMode = !previewMode; paint() })
  const statusEl = el('span', { class: 'st', role: 'status' })
  const titleEl = el('span', { class: 'ttl' })
  const showStatus = (text: string, ok: boolean) => {
    status = { text, ok }
    clearTimeout(statusTimer)
    if (ok) statusTimer = setTimeout(() => { status = undefined; paint() }, 2500)
  }
  const emit = async (fn: StudioOptions['onSave'], done: string, failed: string) => {
    try {
      const json = JSON.parse(doc.exportJSON())
      await fn?.(json)
      showStatus(done, true)
    } catch (error) {
      showStatus(`${failed}: ${error instanceof Error ? error.message : String(error)}`, false)
    }
    paint()
  }
  const importBtn = button('Import', () => {
    const text = globalThis.prompt?.(templateMode ? 'Paste a template (or a spec payload) JSON' : 'Paste a spec payload (or a legacy page) JSON')
    if (!text) return
    try { doc.importJSON(text); message = '' } catch (error) { message = String(error instanceof Error ? error.message : error) }
    paint()
  })
  const saving: HTMLElement[] = [
    ...(options.onSave ? [button('Save draft', () => void emit(options.onSave, 'Saved ✔', 'Save failed'))] : []),
    ...(options.onPublish ? [button('Publish', () => void emit(options.onPublish, 'Published ✔', 'Publish failed'), 'btn pri')] : [])]
  // template mode: deprecation — a banner when deprecated (with Restore), else a Deprecate… form
  const depBar = el('div', { class: 'dep', role: 'region', 'aria-label': 'Deprecation' })
  let depFormOpen = false
  const depReason = el('input', { 'aria-label': 'Deprecation reason', placeholder: 'Why (required)', class: 'note' }) as HTMLInputElement
  const depReplace = el('select', { 'aria-label': 'Replaced by', class: 'btn' }) as HTMLSelectElement
  const runDeprecation = async (fn: () => void | Promise<void> | undefined, done: string, failed: string) => {
    try { await fn(); depFormOpen = false; showStatus(done, true) } catch (error) { showStatus(`${failed}: ${error instanceof Error ? error.message : String(error)}`, false) }
    paint()
  }
  const depConfirm = button('Deprecate', () => {
    const reason = depReason.value.trim()
    if (!reason) { showStatus('Deprecate: give a reason', false); paint(); return }
    void runDeprecation(() => opts.onDeprecate?.({ reason, ...(depReplace.value ? { replacedBy: depReplace.value } : {}) }), 'Deprecated ✔', 'Deprecate failed')
  }, 'btn pri')
  const depOpen = button('Deprecate…', () => { depFormOpen = !depFormOpen; paint() })
  const paintDeprecation = () => {
    const dep = opts.deprecation
    const canAct = templateMode && !pageMode
    depOpen.hidden = !canAct || !!dep || !opts.onDeprecate
    if (!canAct || (!dep && !depFormOpen)) { depBar.hidden = true; return }
    depBar.hidden = false
    if (dep) {
      depBar.replaceChildren(el('strong', {}, 'Deprecated'), el('span', {}, deprecationText(doc.key, dep)),
        ...(opts.onRestore && canAct ? [button('Restore', () => void runDeprecation(() => opts.onRestore?.(), 'Restored ✔', 'Restore failed'))] : []))
      return
    }
    // the templates that may replace this one (`catalog.templates`; else the screens: a page IS its template)
    const others = (opts.catalog?.templates ?? namesOf('screens')).filter((k) => k !== doc.key && !(opts.catalog?.deprecated ?? []).includes(k))
    const current = depReplace.value
    depReplace.replaceChildren(el('option', { value: '' }, '— no replacement —'), ...others.map((k) => el('option', { value: k }, `use ${k}`)))
    depReplace.value = others.includes(current) ? current : ''
    depBar.replaceChildren(el('strong', {}, 'Deprecate this template?'),
      el('span', {}, 'Makers can no longer start new pages from it; live pages keep working.'),
      depReason, depReplace, depConfirm, button('Cancel', () => { depFormOpen = false; paint() }))
  }

  const toolbar = el('div', { class: 'tb' },
    el('strong', {}, pageMode ? 'Page' : templateMode ? 'Template Builder' : 'SDUI Studio'), titleEl,
    keyInput, ...templateFields, undo, redo, widthSel, previewBtn, el('span', { class: 'sp' }), statusEl,
    ...(pageMode ? [] : [importBtn]),
    button('Export DSL', () => { void navigator.clipboard?.writeText(doc.exportDSL()); message = 'DSL copied to clipboard'; paint() }),
    ...saving,
    depOpen
  )

  // drag & drop: palette → canvas/outline (insert), canvas/outline node → elsewhere (move)
  const startDrag = (event: DragEvent, next: Drag) => {
    drag = next
    try {
      event.dataTransfer?.setData(DRAG_MIME, JSON.stringify(next))
      event.dataTransfer?.setData('text/plain', next.kind === 'type' ? next.type : next.id)
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'copyMove'
    } catch { /* some engines restrict dataTransfer; the in-memory drag still works */ }
  }
  const currentDrag = (event: DragEvent): Drag | undefined => {
    if (drag) return drag
    try {
      const raw = event.dataTransfer?.getData(DRAG_MIME)
      return raw ? JSON.parse(raw) as Drag : undefined
    } catch {
      return undefined
    }
  }
  /// before / inside / after from the pointer position over `el`
  const zoneOf = (target: Element, event: DragEvent, id: string): Zone => {
    const rect = target.getBoundingClientRect()
    const y = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5
    if (doc.isContainer(id)) return id === doc.root.id || (y > 0.25 && y < 0.75) ? 'inside' : y <= 0.25 ? 'before' : 'after'
    return y < 0.5 ? 'before' : 'after'
  }
  let marked: Element | undefined
  const mark = (target: Element | undefined, zone?: Zone) => {
    if (marked && marked !== target) marked.removeAttribute('data-drop')
    marked = target
    if (target && zone) target.setAttribute('data-drop', zone)
  }
  const drop = (next: Drag, id: string, zone: Zone) => {
    const at = doc.placement(id, zone)
    if (!at) return
    if (next.kind === 'type') doc.add(next.type, at)
    else if (next.id !== id && doc.reparent(next.id, at.parentId, at.index)) doc.select(next.id)
  }
  /// wire a drop surface whose node elements carry the node id in `attr`
  const dropSurface = (surface: HTMLElement, attr: string, fallbackToRoot: boolean) => {
    const resolve = (event: DragEvent): [Element, string] | undefined => {
      const hit = (event.target as Element).closest?.(`[${attr}]`)
      if (hit && surface.contains(hit)) return [hit, hit.getAttribute(attr)!]
      return fallbackToRoot ? [surface, doc.root.id!] : undefined
    }
    surface.addEventListener('dragover', (event) => {
      const next = currentDrag(event)
      const at = next && !previewMode && !pageMode ? resolve(event) : undefined
      if (!at) return
      const zone = zoneOf(at[0], event, at[1])
      if (!doc.placement(at[1], zone) || (next!.kind === 'node' && next!.id === at[1])) { mark(undefined); return }
      event.preventDefault()
      mark(at[0], zone)
    })
    surface.addEventListener('dragleave', (event) => {
      if (!surface.contains(event.relatedTarget as Node | null)) mark(undefined)
    })
    surface.addEventListener('drop', (event) => {
      const next = currentDrag(event)
      const at = next && !previewMode ? resolve(event) : undefined
      mark(undefined)
      drag = undefined
      if (!at) return
      event.preventDefault()
      drop(next!, at[1], zoneOf(at[0], event, at[1]))
    })
  }
  const endDrag = () => { drag = undefined; mark(undefined) }

  // columns
  const palette = el('div', { class: 'pal' })
  for (const info of factory.palette()) {
    const item = button(info.type, () => doc.add(info.type), '')
    item.draggable = true
    item.addEventListener('dragstart', (event) => startDrag(event, { kind: 'type', type: info.type }))
    item.addEventListener('dragend', endDrag)
    palette.append(item)
  }
  const outline = el('div', { role: 'tree' })
  /// outline nodes whose children are folded away (survives repaints)
  const folded = new Set<string>()
  let revealed: string | undefined
  const twisty =(n: SduiNode, repaint: () => void) => outlineTwisty(d, n, folded, repaint)
  dropSurface(outline, 'data-sdui-row', false)
  const device = el('div', { class: 'device' })
  device.addEventListener('click', (event) => {
    if (previewMode) return
    const hit = (event.target as Element).closest?.('[data-sdui-node]')
    if (hit) doc.select(hit.getAttribute('data-sdui-node') ?? undefined)
  })
  device.addEventListener('dragstart', (event) => {
    const hit = (event.target as Element).closest?.('[data-sdui-node]')
    const id = hit?.getAttribute('data-sdui-node')
    if (id && id !== doc.root.id && !pageMode) startDrag(event, { kind: 'node', id })
  })
  device.addEventListener('dragend', endDrag)
  dropSurface(device, 'data-sdui-node', true)
  const inspector = el('div', { class: 'insp' })
  const paletteBox = pageMode
    ? el('div', { class: 'tip' }, 'The components come from the template: change their content, look and actions here. Adding, removing or moving one is done in the template.')
    : el('div', {}, el('h3', {}, 'Components'), el('div', { class: 'tip' }, 'Click to insert, or drag onto the canvas / outline.'), palette)
  // spec 2.3 — the page's states: declare one (and its initial value), and try values on the canvas
  const statePanel = el('div', { class: 'state', 'aria-label': 'Screen state' })
  const main = el('div', { class: 'main' },
    el('div', { class: 'col' }, paletteBox, foldSection(d, `sdui-${uid}-outline`, 'Outline', outline), foldSection(d, `sdui-${uid}-state`, 'State', statePanel)),
    el('div', { class: 'col canvas' }, device),
    el('div', { class: 'col' }, el('h3', {}, 'Inspector'), inspector)
  )
  root.append(toolbar, depBar, main)

  // JSON panel (collapsible; the selected node is highlighted and scrolled to)
  const LINE = 18
  const PAD = 8
  const jsonText = el('textarea', { spellcheck: 'false', wrap: 'off', 'aria-label': templateMode ? 'Template JSON' : 'Payload JSON' }) as HTMLTextAreaElement
  const band = el('div', { class: 'band' })
  const jsonBody = el('div', { class: 'body' }, band, jsonText)
  const badge = el('span', { class: 'badge' })
  const toggle = button('▾', () => { jsonOpen = !jsonOpen; paint() })
  toggle.setAttribute('aria-expanded', 'true')
  const issues = el('div', { class: 'issues' })
  // review: what the draft changes against the baseline (active release)
  const changesEl = el('div', { class: 'changes', 'aria-label': 'Changes against the active release' })
  // collapsed: the warnings and changes fold away too; their count stays in the header
  const foldedCount = el('span', { class: 'folded' })
  const jsonPanel = el('div', { class: 'json' }, el('div', { class: 'hd' }, toggle, el('span', {}, 'JSON (2-way)'), badge, foldedCount), jsonBody, issues, changesEl)
  root.append(jsonPanel)
  let editTimer: ReturnType<typeof setTimeout> | undefined
  jsonText.addEventListener('input', () => {
    jsonEditing = true
    clearTimeout(editTimer)
    editTimer = setTimeout(() => {
      // template mode: the JSON editor cannot rename a component id (value sets are keyed by it)
      try { doc.importJSON(jsonText.value, { keepIds: templateMode }); message = '' } catch (error) { message = `JSON: ${error instanceof Error ? error.message : error}` }
      jsonEditing = false
      paint()
    }, 500)
  })
  jsonText.addEventListener('scroll', () => placeBand())
  const placeBand = () => {
    const range = findNodeJsonRange(jsonText.value, doc.selection)
    band.style.display = range ? 'block' : 'none'
    if (range) {
      band.style.top = `${PAD + range.startLine * LINE - jsonText.scrollTop}px`
      band.style.height = `${(range.endLine - range.startLine + 1) * LINE}px`
    }
    return range
  }

  /// A chart's data source (its own action, `api` only): pick a source (or none = its static
  /// `data`) and its params. No other action type and no follow-up steps: a chart never runs
  /// an action, it only reads the source.
  const sourceEditor = (node: SduiNode, commit: (next: RawAction | undefined) => void): HTMLElement => {
    const box = el('div', { class: 'act' })
    const raw = node.action?.toJSON() as RawAction | undefined
    const current = raw?.type === 'api' && typeof raw.request === 'string' ? raw.request : ''
    const names = namesOf('sources')
    const select = el('select', { 'aria-label': 'data source' }, el('option', { value: '' }, '— static data (no source) —'),
      ...names.map((n) => el('option', { value: n }, n))) as HTMLSelectElement
    if (current && !names.includes(current)) select.append(el('option', { value: current }, `${current} (not a data source)`))
    select.value = current
    select.addEventListener('change', () => commit(select.value ? { type: 'api', request: select.value, ...(raw?.type === 'api' && raw.params !== undefined ? { params: raw.params } : {}) } : undefined))
    box.append(el('label', {}, 'source', select))
    if (raw && raw.type !== 'api') {
      box.append(el('div', { class: 'tip warn' }, `A chart only reads an api data source; this ${String(raw.type)} action is ignored.`), button('Remove action', () => commit(undefined)))
      return box
    }
    box.append(el('div', { class: 'tip' }, current
      ? `Loaded when the page opens: a { items: [{ key, label, value }] } summary.`
      : 'No source: the chart draws its static data (Data group).'))
    if (current) {
      const area = el('textarea', { 'aria-label': 'params' }) as HTMLTextAreaElement
      area.value = raw?.params === undefined ? '' : JSON.stringify(raw.params)
      area.addEventListener('change', () => { try { commit({ type: 'api', request: current, ...(area.value.trim() ? { params: JSON.parse(area.value) } : {}) }) } catch { /* keep editing */ } })
      box.append(el('label', {}, 'params (JSON)', area))
    }
    return box
  }

  /// A structured action editor: type, its named target (picked from the app's
  /// allow-list or typed), presentation / message / level, params, and the
  /// onSuccess / onError chain. Edits the raw JSON form; `commit` decodes it.
  const actionEditor = (raw: RawAction | undefined, commit: (next: RawAction | undefined) => void, depth: number): HTMLElement => {
    const box = el('div', { class: 'act' })
    const typeSel = selectOf(['', ...ActionType.allCases], raw?.type, (v) => v || '— none —')
    typeSel.addEventListener('change', () => {
      const starter: RawAction | undefined = typeSel.value ? { ...STARTERS[typeSel.value] } : undefined
      // a new navigate / api points at a real page / request / source (the first one), not a placeholder
      const picked = starter && pickedFor(String(starter.type))
      if (starter && picked && namesOf(picked[1]).length > 0) starter[picked[0]] = namesOf(picked[1])[0]
      commit(starter)
    })
    box.append(el('label', {}, 'type', typeSel))
    if (!raw) return box
    const set = (key: string, value: unknown) => {
      const next = { ...raw }
      if (value === undefined || value === '') delete next[key]
      else next[key] = value
      commit(next)
    }
    const type = String(raw.type)
    const textField = (key: string, list?: string) => {
      const input = el('input', list ? { list } : {}) as HTMLInputElement
      input.value = typeof raw[key] === 'string' ? raw[key] as string : ''
      input.addEventListener('change', () => set(key, input.value.trim()))
      return el('label', {}, key, input)
    }
    const target = TARGETS[type]
    const uses = ACTION_USES[type] ?? { params: true, chain: ['onSuccess', 'onError'] }
    if (ACTION_TIPS[type]) box.append(el('div', { class: 'tip' }, ACTION_TIPS[type]))
    const picked = pickedFor(type)
    if (picked && namesOf(picked[1]).length > 0) {
      // pages (the templates), requests (what a button sends) and data sources (what a chart
      // reads) are picked, not typed: no typo reaches a payload
      const [field, list, none, foreign] = picked
      const names = namesOf(list)
      const current = typeof raw[field] === 'string' ? raw[field] as string : ''
      const deprecated = list === 'screens' ? new Set(opts.catalog?.deprecated ?? []) : new Set<string>()
      const select = el('select', { 'aria-label': field }, el('option', { value: '' }, none),
        ...names.map((p) => el('option', { value: p }, deprecated.has(p) ? `${p} (deprecated)` : p))) as HTMLSelectElement
      // spec 2.6 — a navigate / openURL target may come from a list row: {{item.target}}
      const tokenTarget = (field === 'screen' || field === 'link') && (inListRow || /^\{\{.+\}\}$/.test(current))
      const isToken = /^\{\{.+\}\}$/.test(current)
      if (current && !names.includes(current) && !isToken) select.append(el('option', { value: current }, `${current} (${foreign})`))
      if (tokenTarget) select.append(el('option', { value: '{{}}' }, 'from the data (a row field)…'))
      select.value = isToken ? '{{}}' : current
      const token = el('input', { 'aria-label': `${field} token`, placeholder: '{{item.target}}' }) as HTMLInputElement
      token.value = isToken ? current : ''
      token.hidden = !isToken
      token.addEventListener('change', () => { if (/^\{\{\s*[A-Za-z_$][A-Za-z0-9_.$]*\s*\}\}$/.test(token.value.trim())) set(field, token.value.replace(/\s+/g, '')) })
      select.addEventListener('change', () => {
        if (select.value === '{{}}') { token.hidden = false; token.focus() } else set(field, select.value)
      })
      box.append(el('label', {}, field, select, ...(tokenTarget ? [token] : [])))
    } else if (target) box.append(textField(target[0], listId(target[1])))
    if (type === 'navigate') {
      const select = selectOf(['', 'push', 'sheet', 'fullScreen'], raw.presentation)
      select.addEventListener('change', () => set('presentation', select.value))
      box.append(el('label', {}, 'presentation', select))
    }
    if (type === 'toast') {
      box.append(textField('message'))
      const select = selectOf(['', 'info', 'success', 'warning', 'error'], raw.level)
      select.addEventListener('change', () => set('level', select.value))
      box.append(el('label', {}, 'level', select))
    }
    // only what the engine reads: params where they are sent, follow-up steps that can run.
    // A field the type ignores stays visible while it holds something, so it can be removed.
    if (uses.params || raw.params !== undefined) {
      const area = el('textarea', { 'aria-label': 'params' }) as HTMLTextAreaElement
      area.value = raw.params === undefined ? '' : JSON.stringify(raw.params)
      area.addEventListener('change', () => { try { set('params', area.value.trim() ? JSON.parse(area.value) : undefined) } catch { /* keep editing */ } })
      box.append(el('label', {}, uses.params ? 'params (JSON)' : `params (ignored by ${type}: clear it)`, area))
    }
    if (depth < MAX_NESTED) {
      for (const key of ['onSuccess', 'onError'] as const) {
        const nested = raw[key] as RawAction | undefined
        const runs = uses.chain.includes(key)
        if (!runs && !nested) continue
        const details = el('details', nested ? { open: '' } : {}, el('summary', {}, runs ? key : `${key} (never runs after ${type}: remove it)`), actionEditor(nested, (v) => set(key, v), depth + 1))
        box.append(details)
      }
    }
    return box
  }

  /// spec 2.2 — upload a picture as an image's default `name`
  const uploadPicture = async (id: string, file: File) => {
    try {
      if (!IMAGE_TYPES.includes(file.type)) throw new Error(`${file.type || 'this file'} is not a picture (PNG, JPEG, WebP or GIF)`)
      showStatus('Uploading…', true)
      paint()
      const name = await opts.uploadAsset!({ file })
      doc.setProp(id, 'name', name)
      showStatus('Picture saved ✔', true)
    } catch (error) {
      showStatus(`Picture: ${error instanceof Error ? error.message : String(error)}`, false)
    }
    paint()
  }

  /// inspector groups the author folded (survive repaints and selection changes)
  const foldedGroups = new Set<string>()

  /// spec 2.6 — a list's columns: the fields its row components read (`{{item.title}}` …) and
  /// any field a row already has
  const itemColumns = (list: SduiNode, rows: readonly unknown[]): string[] => {
    const as = list.string('as') || 'item'
    const found = new Set<string>()
    const scan = (v: unknown): void => {
      if (typeof v === 'string') for (const m of v.matchAll(/\{\{\s*([A-Za-z_$][A-Za-z0-9_$]*)\.([A-Za-z0-9_$]+)/g)) { if (m[1] === as) found.add(m[2]!) }
      else if (Array.isArray(v)) v.forEach(scan)
      else if (v && typeof v === 'object') Object.values(v).forEach(scan)
    }
    for (const child of list.children) for (const [n] of flatten(child)) { scan(n.props); scan(n.action?.toJSON()) }
    for (const row of rows) if (row && typeof row === 'object' && !Array.isArray(row)) Object.keys(row).forEach((k) => found.add(k))
    return [...found]
  }
  /// spec 2.6 — a list's rows typed in the inspector: one line per row (card), one column per field
  const rowsTable = (list: SduiNode, key: string, rows: readonly unknown[]): HTMLElement => {
    const columns = itemColumns(list, rows)
    const objects = rows.map((r) => (r && typeof r === 'object' && !Array.isArray(r) ? r as Record<string, SduiValue> : {}))
    const commit = (next: Array<Record<string, SduiValue>>) => doc.setProp(list.id!, key, next)
    const table = el('table', { class: 'rows', 'aria-label': `${key} rows` })
    table.append(el('tr', {}, ...columns.map((c) => el('th', {}, c)), el('th', {}, '')))
    objects.forEach((row, i) => {
      const cells = columns.map((c) => {
        const input = el('input', { 'aria-label': `row ${i + 1} ${c}` }) as HTMLInputElement
        const v = row[c]
        input.value = v === undefined || v === null ? '' : typeof v === 'string' ? v : JSON.stringify(v)
        input.addEventListener('change', () => commit(objects.map((r, j) => (j === i ? { ...r, [c]: input.value } : r))))
        return el('td', {}, input)
      })
      const up = button('↑', () => { if (i > 0) { const next = [...objects]; [next[i - 1], next[i]] = [next[i]!, next[i - 1]!]; commit(next) } }, 'btn mini')
      const remove = button('✕', () => commit(objects.filter((_, j) => j !== i)), 'btn mini')
      remove.setAttribute('aria-label', `Remove row ${i + 1}`)
      table.append(el('tr', {}, ...cells, el('td', {}, up, remove)))
    })
    const add = button('+ row', () => commit([...objects, Object.fromEntries(columns.map((c) => [c, '']))]), 'btn mini')
    const column = el('input', { 'aria-label': 'New column', placeholder: 'new field' }) as HTMLInputElement
    column.addEventListener('change', () => {
      const name = column.value.trim()
      if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) commit(objects.map((r) => ({ ...r, [name]: r[name] ?? '' })))
    })
    return el('div', {}, table, el('div', { class: 'srow' }, add, column), el('div', { class: 'tip' }, `Each row is one ${list.children[0]?.type ?? 'item'}; its components read {{${list.string('as') || 'item'}.<field>}}.`))
  }

  // sdui-r 2.6 — a page: its template's components by id (to mark what the page sets differently)
  let baseCache: { raw: unknown; nodes: Map<string, SduiNode> } | undefined
  const baseNodes = (): Map<string, SduiNode> => {
    if (baseCache && baseCache.raw === opts.pageTemplate) return baseCache.nodes
    const nodes = new Map<string, SduiNode>()
    try {
      if (opts.pageTemplate) for (const [n] of flatten(TemplateDocument.decode(opts.pageTemplate).template.root)) if (n.id) nodes.set(n.id, n)
    } catch { /* not a template: nothing to compare with */ }
    baseCache = { raw: opts.pageTemplate, nodes }
    return nodes
  }
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
  /// a page's component that sets a prop or its action differently from the template
  const overridden = (n: SduiNode): boolean => {
    const base = n.id ? baseNodes().get(n.id) : undefined
    if (!base) return false
    const keys = new Set([...Object.keys(n.props), ...Object.keys(base.props)])
    if ([...keys].some((k) => !same(n.props[k], base.props[k]))) return true
    return n.action && base.action ? !n.action.equals(base.action) : n.action !== base.action
  }
  /// the inspected component sits in a list row: its targets may come from the row's data
  let inListRow = false
  const inspectorFor = (node: SduiNode) => {
    const id = node.id!
    inListRow = ancestorsOf(doc.root, id).some((a) => find(doc.root, a)?.type === 'list')
    const props = node.props
    // a chart shows only what its kind reads; values its kind ignores are listed, never dropped silently
    const chartKind = node.type === 'chart' ? node.string('kind') || 'bar' : undefined
    const unused = chartKind ? (FIELDS.chart ?? []).map(([k]) => k).filter((k) => !chartReads(chartKind, k) && props[k] !== undefined) : []
    // spec 2.7 — `overlap` only means something on a vstack child (kept, and warned about, elsewhere)
    const inVstack = flatten(doc.root).find(([n]) => n.children.some((c) => c.id === id))?.[0].type === 'vstack'
    const fields = [...(FIELDS[node.type] ?? []), ...SHARED].filter(([k]) => (!chartKind || chartReads(chartKind, k)) && (k !== 'overlap' || inVstack || props.overlap !== undefined))
    // a page: the template's value of each prop, to mark (and take back) what the page sets differently
    const base = pageMode ? baseNodes().get(id) : undefined
    const marked = (key: string, box: HTMLElement): HTMLElement => {
      if (!base || same(props[key], base.props[key])) return box
      box.classList.add('ovr')
      const back = button('↺ template', () => doc.setProp(id, key, base.props[key] ?? undefined), 'btn mini')
      back.setAttribute('aria-label', `Take the template's ${key} back`)
      back.title = `Template: ${base.props[key] === undefined ? '(not set)' : JSON.stringify(base.props[key])}`
      box.append(back)
      return box
    }
    const control = (key: string, kind: FieldKind): HTMLElement => marked(key, field(key, kind))
    const field = (key: string, kind: FieldKind): HTMLElement => {
      const current = props[key]
      if (kind === 'bool') {
        const input = el('input', { type: 'checkbox' }) as HTMLInputElement
        const onByDefault = DEFAULT_TRUE.has(key)
        input.checked = onByDefault ? current !== false : current === true
        input.addEventListener('change', () => doc.setProp(id, key, onByDefault ? (input.checked ? undefined : false) : input.checked || undefined))
        return el('label', { class: 'chk' }, input, key === 'markup' ? 'markup (**bold** / *italic*)' : key)
      }
      if (kind === 'textarea') {
        return multilineText(d, {
          label: key, value: typeof current === 'string' ? current : '', rows: 3,
          // live: the canvas follows every keystroke (one undo step per typing session)
          onChange: (v) => doc.setProp(id, key, v === '' ? undefined : v, { typing: true }),
          onCommit: () => doc.endTyping(),
          // a text's value: bold / italic buttons (they switch `markup` on)
          ...(node.type === 'text' && key === 'value' ? { onMarkup: () => doc.setProp(id, 'markup', true), markupOn: props.markup === true } : {})
        })
      }
      if (kind === 'color') return colorField(d, key, current, (v) => doc.setProp(id, key, v))
      // spec 2.3 — a condition: picked (state / request → operator → value), never typed
      if (kind === 'condition') {
        return conditionEditor(d, key, current, {
          states: stateNames(doc.root, doc.state),
          requests: requestNames(doc.root),
          valuesOf: (source, name) => source === 'request' ? REQUEST_VALUES : stateValues(doc.root, name)
        }, (v) => doc.setProp(id, key, v))
      }
      if (kind === 'transition') {
        const t = current && typeof current === 'object' && !Array.isArray(current) ? (current as { visible?: unknown }).visible : undefined
        const select = selectOf(['', 'fade', 'collapse'], typeof t === 'string' ? t : '', (v) => v || 'none')
        select.setAttribute('aria-label', 'transition')
        select.addEventListener('change', () => doc.setProp(id, key, select.value ? { visible: select.value } : undefined))
        return el('label', {}, 'transition (appear / disappear)', select)
      }
      // spec 2.3 — a font: a name the app maps (built-ins + `catalog.fonts`), never CSS
      if (kind === 'font') {
        const fonts = ['', ...new Set([...Object.keys(FONT_STACKS), ...(opts.catalog?.fonts ?? [])])]
        const select = selectOf(fonts, current, (v) => v || 'default')
        select.setAttribute('aria-label', 'font')
        select.addEventListener('change', () => doc.setProp(id, key, select.value || undefined))
        return el('label', {}, 'font', select)
      }
      if (kind === 'state') {
        const input = el('input', { list: listId('states'), 'aria-label': key, placeholder: 'state name' }) as HTMLInputElement
        input.value = typeof current === 'string' ? current : ''
        input.addEventListener('change', () => doc.setProp(id, key, input.value.trim() || undefined))
        return el('label', {}, node.type === 'chart' ? `${key} (a tapped item writes its key here)` : `${key} (a tap switches this state on / off)`, input)
      }
      // spec 2.4 — the chart's tip: {{item.x}} of the picked bar; picking one turns on selectState
      if (kind === 'tip') {
        const fields = chartFields(node)
        const box = multilineText(d, {
          label: key, value: typeof current === 'string' ? current : '', rows: 2,
          onChange: (v) => {
            doc.setProp(id, key, v === '' ? undefined : v, { typing: true })
            if (v && !props.selectState) doc.setProp(id, 'selectState', `${id}Bar`, { typing: true })
          },
          onCommit: () => doc.endTyping()
        })
        box.append(el('div', { class: 'tip' }, fields.length
          ? `Fields of the picked bar: ${fields.map((f) => `{{item.${f}}}`).join(' ')} · **bold** · new line = line break`
          : 'Fields of the picked bar: {{item.label}} {{item.value}} (and any other field of the data)'))
        return box
      }
      if (kind === 'pick') {
        const keys = chartKeys(node)
        const select = selectOf(['', 'last', 'first', 'none', ...keys], current, (v) => v === '' ? '— none —' : keys.includes(v) ? `item ${v}` : v)
        select.setAttribute('aria-label', key)
        select.addEventListener('change', () => doc.setProp(id, key, select.value || undefined))
        return el('label', {}, `${key} (picked until a tap)`, select)
      }
      if (kind === 'options') return optionsTable(d, key, current, (v) => doc.setProp(id, key, v))
      if (kind === 'items') {
        // a list repeats over an array in the screen data: a `screen.load` result, or a key path —
        // or (spec 2.6) rows typed here, one per card (`[]`)
        const loads = doc.load.map((l) => l.request)
        const rows = Array.isArray(current) ? current : undefined
        const value = typeof current === 'string' ? current : ''
        const select = selectOf(['', ...loads], rows ? '[]' : loads.includes(value) ? value : value ? '#' : '', (v) => v === '' ? '— none —' : v === '#' ? 'key path…' : `load: ${v}`)
        if (!select.querySelector('option[value="#"]')) select.append(el('option', { value: '#' }, 'key path…'))
        if (!select.querySelector('option[value="[]"]')) select.append(el('option', { value: '[]' }, 'rows typed here'))
        select.value = rows ? '[]' : loads.includes(value) ? value : value ? '#' : ''
        const path = el('input', { 'aria-label': `${key} key path`, placeholder: 'e.g. catalog.items' }) as HTMLInputElement
        path.value = loads.includes(value) || rows ? '' : value
        path.hidden = select.value !== '#'
        select.addEventListener('change', () => {
          if (select.value === '#') { path.hidden = false; path.focus() }
          else if (select.value === '[]') doc.setProp(id, key, [Object.fromEntries(itemColumns(node, []).map((c) => [c, '']))])
          else doc.setProp(id, key, select.value || undefined)
        })
        path.addEventListener('change', () => doc.setProp(id, key, path.value.trim() || undefined))
        return el('label', {}, key, select, path, ...(rows ? [rowsTable(node, key, rows)] : []))
      }
      if (Array.isArray(kind)) {
        const select = selectOf(kind, current)
        select.addEventListener('change', () => doc.setProp(id, key, select.value || undefined))
        return el('label', {}, key, select)
      }
      if (kind === 'json') {
        const area = el('textarea', {}) as HTMLTextAreaElement
        area.value = current === undefined ? '' : JSON.stringify(current)
        area.addEventListener('change', () => { try { doc.setProp(id, key, area.value ? JSON.parse(area.value) : undefined) } catch { /* keep editing */ } })
        return el('label', {}, key, area)
      }
      const list = node.type === 'image' && key === 'name' ? 'assets' : key === 'systemName' ? 'symbols' : undefined
      const input = el('input', { type: kind === 'number' ? 'number' : 'text', ...(list ? { list: listId(list) } : {}) }) as HTMLInputElement
      input.value = current === undefined || current === null ? '' : String(current)
      // live: the canvas follows every keystroke; a half-typed number waits
      input.addEventListener('input', () => {
        if (kind === 'number' && input.value !== '' && !Number.isFinite(Number(input.value))) return
        doc.setProp(id, key, input.value === '' ? undefined : kind === 'number' ? Number(input.value) : input.value, { typing: true })
      })
      input.addEventListener('change', () => doc.endTyping())
      // a pie / donut's height is its diameter
      const label = chartKind && key === 'height' && (chartKind === 'pie' || chartKind === 'donut') ? 'height (diameter)' : key
      // spec 2.2 — an image's default picture: upload a file (the maker can still replace it)
      if (node.type === 'image' && key === 'name' && opts.uploadAsset) {
        const picker = el('input', { type: 'file', accept: IMAGE_TYPES.join(','), 'aria-label': 'Upload a picture' }) as HTMLInputElement
        picker.addEventListener('change', () => { const file = picker.files?.[0]; if (file) void uploadPicture(id, file) })
        return el('label', {}, key, input, picker)
      }
      return el('label', {}, label, input)
    }
    // one foldable section per group, in a fixed order
    const groups = new Map<FieldGroup, HTMLElement[]>()
    // spec 2.3 — State reads top-down: shown when → how it appears → disabled when → masked when
    const STATE_ORDER = ['visibleWhen', 'transition', 'disabledWhen', 'maskedWhen']
    const isState = ([key]: [string, FieldKind]) => groupOf(node.type, key) === 'State'
    const ordered = [...fields.filter((f) => !isState(f)), ...fields.filter(isState).sort((a, b) => STATE_ORDER.indexOf(a[0]) - STATE_ORDER.indexOf(b[0]))]
    const corners: HTMLElement[] = []
    for (const [key, kind] of ordered) {
      if (key.startsWith('cornerRadius') && key !== 'cornerRadius') { corners.push(control(key, kind)); continue }
      const g = groupOf(node.type, key)
      groups.set(g, [...(groups.get(g) ?? []), control(key, kind)])
    }
    // spec 2.7 — the four corners, 2×2 under cornerRadius; folded while none is set
    if (corners.length) {
      const set = CORNER_KEYS.some((k) => props[k] !== undefined)
      const box = el('details', set ? { class: 'corners', open: '' } : { class: 'corners' },
        el('summary', {}, 'corners (each overrides cornerRadius)'), el('div', { class: 'grid2' }, ...corners))
      const style = groups.get('Style') ?? []
      const at = style.findIndex((c) => c.querySelector('[aria-label="cornerRadius"]') !== null || c.textContent?.startsWith('cornerRadius'))
      style.splice(at < 0 ? style.length : at + 1, 0, box)
      groups.set('Style', style)
    }
    const section = (name: string, ...body: Node[]) => {
      const box = el('details', foldedGroups.has(name) ? { class: 'grp' } : { class: 'grp', open: '' }, el('summary', {}, name), ...body) as HTMLDetailsElement
      box.addEventListener('toggle', () => { if (box.open) foldedGroups.delete(name); else foldedGroups.add(name) })
      return box
    }
    const controls = GROUPS.filter((g) => groups.has(g)).map((g) => section(g, ...groups.get(g)!))
    const notes: Node[] = []
    if (unused.length) {
      const remove = button('Remove', () => { const next = { ...props }; for (const k of unused) delete next[k]; doc.setProps(id, next) })
      remove.setAttribute('aria-label', `Remove ${unused.join(', ')}`)
      notes.push(el('div', { class: 'tip warn unused' }, `Not used by a ${chartKind} chart: ${unused.join(', ')} (kept — switching back uses them again). `, remove))
    }

    // parent picker (moves the node to the end of another container)
    const placement: Node[] = []
    const candidates = pageMode ? [] : doc.parentCandidates(id)
    if (candidates.length) {
      const parentId = flatten(doc.root).find(([n]) => n.children.some((c) => c.id === id))?.[0].id ?? ''
      const select = selectOf(candidates.map((c) => c.id!), parentId, (v) => {
        const n = find(doc.root, v)!
        return `${outlineLabel(n)}${isGeneratedId(v) ? '' : ` #${v}`}${v === doc.root.id ? ' (root)' : ''}`
      })
      select.addEventListener('change', () => { if (doc.reparent(id, select.value)) doc.select(id) })
      placement.push(el('label', {}, 'parent', select))
    }

    // action: what the component does with it — a tap (structured editor + raw JSON), a data
    // source (the chart: an api request only), or nothing (shown only to clear a leftover)
    const commitAction = (raw: RawAction | undefined) => {
      try {
        doc.setAction(id, raw ? ActionSpec.decode(raw) : undefined)
      } catch (error) {
        message = `Action: ${error instanceof Error ? error.message : String(error)}`
        paint()
      }
    }
    const actionJSON = el('textarea', { 'aria-label': 'Action JSON' }) as HTMLTextAreaElement
    actionJSON.value = node.action ? JSON.stringify(node.action.toJSON(), null, 1) : ''
    actionJSON.addEventListener('change', () => { try { commitAction(actionJSON.value ? JSON.parse(actionJSON.value) : undefined) } catch { /* keep editing */ } })
    const use: ActionUse = actionUseOf(node.type, factory)
    const actionSection: Node[] = []
    // a page: an action that differs from the template's, and the way back
    const actionBack: Node[] = base && !(node.action && base.action ? node.action.equals(base.action) : node.action === base.action)
      ? [el('div', { class: 'tip warn' }, 'This page sets its own action (the template has another). ', button('↺ template', () => doc.setAction(id, base.action), 'btn mini'))]
      : []
    if (use === 'tap') {
      actionSection.push(section('Interaction', ...actionBack,
        ...(node.type === 'card' && node.action && holdsControl(node) ? [el('div', { class: 'tip warn' }, 'This card holds a button, a field or another tappable, so its own action never runs (a button cannot hold a button).')] : []),
        actionEditor(node.action?.toJSON(), commitAction, 0), el('details', {}, el('summary', {}, 'Action JSON'), actionJSON)))
    } else if (use === 'source') {
      actionSection.push(section('Data source', ...actionBack, sourceEditor(node, commitAction)))
    } else if (node.action) {
      actionSection.push(section('Action (ignored)',
        el('div', { class: 'tip warn' }, `A ${node.type} does nothing when tapped: this action never runs.`),
        button('Remove action', () => commitAction(undefined))))
    }

    const propsJSON = el('textarea', { 'aria-label': 'Props JSON' }) as HTMLTextAreaElement
    propsJSON.value = JSON.stringify(props)
    propsJSON.addEventListener('change', () => { try { doc.setProps(id, JSON.parse(propsJSON.value) as SduiProps) } catch { /* keep editing */ } })

    // template mode: the component id is what makers' value sets are keyed by — generated
    // once (`text1`, `button2` …) and never edited, so a released value set never loses its key
    const identity: Node[] = []
    if (pageMode) {
      const note = typeof props[NOTE_PROP] === 'string' ? props[NOTE_PROP] as string : ''
      identity.push(el('div', { class: 'tip' }, `component ${id} (from the template)`),
        ...(note ? [el('div', { class: 'tip fn' }, `Note: ${note}`)] : []),
        el('div', { class: 'tip fn' }, describeComponent(node, factory).join(' · ')),
        ...(base && overridden(node) ? [button('↺ Everything back to the template', () => { doc.setProps(id, base.props); doc.setAction(id, base.action) }, 'btn mini')] : []))
    } else if (templateMode) {
      const idInput = el('input', { 'aria-label': 'Component id', class: 'cid', readonly: '', tabindex: '-1' }) as HTMLInputElement
      idInput.value = id
      idInput.readOnly = true
      idInput.title = 'Generated; value sets are keyed by it, so it cannot be changed'
      const order = ordersOf(doc.root).get(id) ?? 0
      const noteInput = el('textarea', { 'aria-label': 'Note for makers', placeholder: 'e.g. "Buy ticket — goes to checkout"', rows: '2' }) as HTMLTextAreaElement
      noteInput.value = typeof props[NOTE_PROP] === 'string' ? props[NOTE_PROP] as string : ''
      noteInput.addEventListener('change', () => doc.setProp(id, NOTE_PROP, noteInput.value.trim() || undefined))
      identity.push(el('label', {}, 'component id', idInput),
        el('div', { class: 'tip' }, `order ${order} (place in the page, top to bottom) · ↑ ↓ or drag to reorder`),
        el('label', {}, 'note for makers', noteInput),
        el('div', { class: 'tip fn' }, describeComponent(node, factory).join(' · ')))
    }

    inspector.replaceChildren(
      el('fieldset', {}, el('legend', {}, `${node.type}${node.id && !isGeneratedId(node.id) ? ` #${node.id}` : ''}`), ...identity, ...placement),
      ...notes,
      ...controls,
      ...actionSection,
      section('Props (JSON)', propsJSON),
      ...(pageMode ? [] : [el('div', { class: 'acts' },
        button('↑', () => doc.move(id, -1)), button('↓', () => doc.move(id, 1)),
        button('Duplicate', () => doc.duplicate(id)), button('Delete', () => doc.delete(id)))])
    )
  }

  /// Edit-mode affordances on the rendered preview: draggable nodes, empty
  /// container hints, and a label on the selected node.
  const decorate = () => {
    const nodes = new Map(flatten(doc.root).map(([n]) => [n.id!, n]))
    for (const element of device.querySelectorAll('[data-sdui-node]')) {
      const id = element.getAttribute('data-sdui-node')!
      const node = nodes.get(id)
      if (!node) continue
      if (id !== doc.root.id && !pageMode) (element as HTMLElement).draggable = true
      element.setAttribute('title', `${node.type}${isGeneratedId(id) ? '' : ` #${id}`}`)
      if (id === doc.selection) element.setAttribute('data-label', element.getAttribute('title')!)
      if (!pageMode && doc.isContainer(id) && node.children.length === 0) element.append(el('div', { class: 'hint' }, `Empty ${node.type} — drop components here`))
      // an image without a picture is a frame the maker fills in the Screen Builder
      if (element.hasAttribute('data-sdui-frame')) element.setAttribute('data-frame-label', element.getAttribute('data-sdui-frame') === 'missing'
        ? `unknown image "${node.string('name')}"` : 'Image frame — the maker uploads the picture')
    }
  }

  /// spec 2.4 — a chart's items: its static `data`, or the sample answer of its data source
  const chartItems = (node: SduiNode): Array<Record<string, unknown>> => {
    const request = node.action?.type === 'api' ? node.action.request : undefined
    const raw = request ? opts.sampleData?.[request] : node.props.data
    const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' && Array.isArray((raw as { items?: unknown }).items) ? (raw as { items: unknown[] }).items : []
    return list.filter((i): i is Record<string, unknown> => !!i && typeof i === 'object' && !Array.isArray(i))
  }
  const chartFields = (node: SduiNode): string[] => [...new Set(chartItems(node).flatMap((i) => Object.keys(i)))]
  const chartKeys = (node: SduiNode): string[] => chartItems(node).map((i) => i.key).filter((k): k is string => typeof k === 'string')

  /// spec 2.3 — the sample data plus the simulated state (`$selected`) and request results
  const canvasData = (): Record<string, SduiValue> => {
    const data = new DataContext(opts.sampleData ?? {})
    return { ...(opts.sampleData ?? {}), $selected: simulatedState(doc.root, doc.state, sim, (t) => data.resolve(t)), $request: { ...requestSim } }
  }

  const paintState = () => {
    const names = stateNames(doc.root, doc.state)
    const current = canvasData().$selected as Record<string, string>
    const charts = flatten(doc.root).map(([n]) => n).filter((n) => n.type === 'chart')
    const rows: Node[] = names.map((name) => {
      const declared = doc.state[name]
      // a chart's pick: its items' keys (static data or the source's sample), the initial pick, or none
      const picker = charts.find((c) => c.string('selectState') === name)
      const values = picker
        ? ['', NO_PICK, ...new Set([...chartKeys(picker), ...stateValues(doc.root, name).filter(Boolean)])]
        : [...new Set([...stateValues(doc.root, name), current[name] ?? ''])]
      const value = selectOf(values, current[name] ?? '', (v) => v === '' ? (picker ? '(initial pick)' : '(empty)') : v === NO_PICK ? '(no pick)' : v)
      value.setAttribute('aria-label', `try ${name}`)
      value.addEventListener('change', () => { sim[name] = value.value; paint() })
      const initial = el('input', { class: 'ini', 'aria-label': `${name} initial`, placeholder: 'initial, e.g. {{insight.feedback}}', title: 'Initial value (tokens allowed): until a tap sets it' }) as HTMLInputElement
      initial.value = declared?.initial ?? ''
      initial.addEventListener('change', () => {
        const v = initial.value.trim()
        doc.setScreenState({ ...doc.state, [name]: v ? { initial: v } : {} })
      })
      const remove = declared && !pageMode ? [button('✕', () => { const next = { ...doc.state }; delete next[name]; delete sim[name]; doc.setScreenState(next) })] : []
      remove.forEach((b) => b.setAttribute('aria-label', `Remove state ${name}`))
      // a chart's pick starts from its initialSelection: no initial value here
      if (pageMode) initial.readOnly = true
      const extra = picker && !declared ? [el('div', { class: 'tip' }, `picked by chart #${picker.id}`)] : [initial]
      return el('div', { class: 'srow' }, el('strong', {}, name), ...remove, el('label', {}, 'try', value), ...extra)
    })
    const requests = requestNames(doc.root).map((name) => {
      const select = selectOf(REQUEST_VALUES, requestSim[name] ?? '', (v) => v === '' ? '(not sent)' : v)
      select.setAttribute('aria-label', `try request ${name}`)
      select.addEventListener('change', () => { if (select.value) requestSim[name] = select.value; else delete requestSim[name]; paint() })
      return el('div', { class: 'srow' }, el('span', {}, `request ${name}`), select)
    })
    const add = el('input', { 'aria-label': 'New state name', placeholder: 'new state, e.g. balanceShown' }) as HTMLInputElement
    const addBtn = button('Add state', () => {
      const name = add.value.trim()
      if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(name)) { message = `State: "${name}" is not a name (letters, digits, _)`; paint(); return }
      doc.setScreenState({ ...doc.state, [name]: doc.state[name] ?? {} })
    })
    statePanel.replaceChildren(
      el('div', { class: 'tip' }, names.length ? 'Pick a value to see the canvas in that state. Preview runs the page for real (taps, requests, animations); a request answers as picked here.' : 'No state yet: a button with a group or a toggle makes one, or add one here.'),
      ...rows, ...requests, ...(pageMode ? [] : [el('div', { class: 'srow' }, add, addBtn)]))
  }

  /// Preview = the page running for real (the client engine; requests answered as simulated)
  const paintTrial = () => {
    const payload = templateMode ? doc.templateDocument().toJSON() : doc.payload().toJSON()
    const json = JSON.stringify(payload)
    if (trial?.payload === json) return
    trial?.view.destroy()
    device.replaceChildren()
    const perform = (request: { rawValue: string }) => new Promise<Uint8Array>((resolve, reject) => {
      const outcome = requestSim[request.rawValue]
      if (outcome === 'pending') return
      setTimeout(() => outcome === 'error'
        ? reject(new Error('simulated error'))
        : resolve(new TextEncoder().encode(JSON.stringify(opts.sampleData?.[request.rawValue] ?? {}))), 600)
    })
    const engine = createEngine({ security: PayloadSecurity.insecureDevelopment, assetURL: opts.assetURL, actionDispatcher: new ActionDispatcher({ network: { perform } }) })
    trial = { view: mount(device, { engine, source: { payload }, seed: opts.sampleData }), payload: json }
  }
  const endTrial = () => { trial?.view.destroy(); trial = undefined }

  const paint = () => {
    keyInput.value = doc.key
    versionInput.value = String(doc.version)
    tplTitleInput.value = doc.title ?? ''
    undo.disabled = !doc.canUndo
    redo.disabled = !doc.canRedo
    titleEl.textContent = opts.title ?? ''
    titleEl.style.display = opts.title ? '' : 'none'
    previewBtn.textContent = previewMode ? 'Edit' : 'Preview'
    previewBtn.className = previewMode ? 'btn on' : 'btn'
    previewBtn.setAttribute('aria-pressed', String(previewMode))
    main.classList.toggle('pv', previewMode)
    jsonPanel.style.display = previewMode ? 'none' : ''
    paintDeprecation()
    statusEl.textContent = status?.text ?? ''
    statusEl.className = `st${status ? (status.ok ? ' ok' : ' err') : ''}`
    // outline
    // a NEW selection (e.g. a canvas click) inside a folded branch unfolds its parents;
    // folding the branch of the current selection afterwards stays folded
    if (doc.selection && doc.selection !== revealed) for (const id of ancestorsOf(doc.root, doc.selection)) folded.delete(id)
    revealed = doc.selection
    const stateData = canvasData()
    outline.replaceChildren(...flattenVisible(doc.root, folded).map(([n, depth]) => {
      const text = outlineLabel(n)
      // spec 2.3 — a state-bound component: ◐, and dimmed while the simulated state hides it
      const when = n.props.visibleWhen !== undefined ? describeCondition(n.props.visibleWhen) : undefined
      const hidden = when !== undefined && evaluate(n.props.visibleWhen, (k) => new DataContext(stateData).value(k)) === false
      const cls = `row${n.id === doc.selection ? ' sel' : ''}${hidden ? ' dim' : ''}`
      const row = el('div', { class: cls, role: 'treeitem', 'aria-level': String(depth + 1), 'data-sdui-row': n.id!, title: templateMode ? `${text} #${n.id}` : text },
        twisty(n, () => paint()), text, ...(when ? [el('span', { class: 'cnd', title: `Shown only when ${when}` }, ' ◐')] : []))
      if (n.children.length > 0) row.setAttribute('aria-expanded', String(!folded.has(n.id!)))
      row.style.paddingLeft = `${4 + depth * 14}px`
      row.addEventListener('click', () => doc.select(n.id))
      if (pageMode && overridden(n)) row.append(el('span', { class: 'ovm', title: 'Set differently from the template' }, ' •'))
      if (n.id !== doc.root.id && !pageMode) {
        row.draggable = true
        row.addEventListener('dragstart', (event) => startDrag(event, { kind: 'node', id: n.id! }))
        row.addEventListener('dragend', endDrag)
      }
      return row
    }))
    // canvas
    device.style.width = `${width}px`
    if (previewMode) {
      paintTrial()
    } else {
      endTrial()
      const preview = renderPreview(factory, doc.root, { data: stateData, selected: doc.selection, assetURL: opts.assetURL })
      device.replaceChildren(...(preview ? [renderNodeDOM(preview, undefined, undefined, d)] : []))
      decorate()
    }
    paintState()
    // bounded containers that clip their content (measured on the canvas)
    const clipped = previewMode ? [] : clippedContainers(device, doc.root)
    // inspector (rebuilt on every edit: the field being typed into keeps focus and caret)
    const selected = doc.selected
    const keep = focusOf(inspector, selected?.id)
    if (selected) inspectorFor(selected)
    else inspector.replaceChildren(el('p', { class: 'empty' }, 'Select a node'))
    restoreFocus(inspector, keep, selected?.id)
    // JSON
    toggle.textContent = jsonOpen ? '▾' : '▸'
    toggle.setAttribute('aria-expanded', String(jsonOpen))
    jsonBody.style.display = jsonOpen ? 'block' : 'none'
    // the panel shows editor ids too, so the selected node can be located
    const withIds = templateMode
      ? JSON.stringify(doc.templateDocument().toJSON(), null, 2)
      : JSON.stringify({ schemaVersion: SPEC_VERSION, screen: { key: doc.key, root: doc.root.toJSON() } }, null, 2)
    if (!jsonEditing) jsonText.value = withIds
    const range = jsonOpen ? placeBand() : null
    badge.textContent = selected ? `${selected.type}${range ? ` · lines ${range.startLine + 1}–${range.endLine + 1}` : ''}` : ''
    badge.style.display = selected ? 'inline-block' : 'none'
    if (range && jsonOpen) {
      const top = PAD + range.startLine * LINE
      if (top < jsonText.scrollTop || top > jsonText.scrollTop + jsonText.clientHeight - LINE) jsonText.scrollTop = Math.max(0, top - LINE * 2)
      placeBand()
    }
    const problems = doc.issues().map((i) => i.message)
    issues.replaceChildren(
      ...[message, ...problems].filter(Boolean).map((m) => el('div', {}, `⚠ ${m}`)),
      ...clipped.map((w) => el('div', { class: 'warn' }, `⚠ ${w}`)),
      // an api action naming the wrong kind (a chart reading a button's request, a button sending a data source)
      ...actionWarnings(doc.root, { requests: namesOf('requests'), sources: opts.sources ?? opts.catalog?.sources, links: namesOf('links') }, factory)
        .map((w) => el('div', { class: 'warn' }, `⚠ ${w}`)),
      // spec 2.3 — conditions no button can change, states nothing writes, …
      ...stateWarnings(doc.root, doc.state).map((w) => el('div', { class: 'warn' }, `⚠ ${w}`)),
      // spec 2.7 — an overlap the client ignores
      ...layoutWarnings(doc.root).map((w) => el('div', { class: 'warn' }, `⚠ ${w}`)),
      ...doc.importWarnings.map((w) => el('div', { class: 'warn' }, `↳ ${w}`)),
      // a page: sample texts of the template still in it ([Insight Title]) — published as they are
      ...(pageMode ? placeholders(doc.root) : []).map((w) => el('div', { class: 'warn' }, `⚠ ${w}: still the template's sample text`))
    )
    issues.hidden = !jsonOpen
    const warned = issues.childElementCount
    foldedCount.textContent = !jsonOpen && warned ? `⚠ ${warned}` : ''
    foldedCount.title = !jsonOpen && warned ? `${warned} warning${warned === 1 ? '' : 's'} (expand to see)` : ''
    const payload = templateMode ? doc.templateDocument().toJSON() : doc.payload().toJSON()
    paintChanges(opts.baseline === undefined ? undefined : diff(asScreenJSON(opts.baseline), asScreenJSON(payload)))
    options.onChange?.(payload)
  }

  const paintChanges = (changes: ScreenChange[] | undefined) => {
    changesEl.hidden = changes === undefined || !jsonOpen
    if (!changes) return
    const show = (v: unknown) => { const s = v === undefined ? '∅' : JSON.stringify(v); return s.length > 40 ? `${s.slice(0, 39)}…` : s }
    changesEl.replaceChildren(
      el('div', { class: 'hd' }, changes.length ? `${changes.length} change${changes.length === 1 ? '' : 's'} vs. the active release` : 'No changes vs. the active release'),
      ...changes.map((c) => el('div', { class: c.kind },
        `${c.kind} · ${c.type ?? 'screen'} ${c.path}${c.field ? ` · ${c.field}` : ''}${c.kind === 'changed' || c.kind === 'moved' ? `: ${show(c.before)} → ${show(c.after)}` : ''}`))
    )
  }

  const unsubscribe = doc.subscribe(paint)
  paint()

  return {
    document: doc,
    update(next) {
      Object.assign(opts, next)
      fillLists()
      paint()
    },
    destroy() {
      unsubscribe()
      endTrial()
      clearTimeout(editTimer)
      clearTimeout(statusTimer)
      root.remove()
      detachStyles()
    }
  }
}

/// The focused field of a panel that is about to be rebuilt: its position among the panel's
/// fields, the component it belongs to, and the caret / selection.
export interface KeptFocus { owner: string | undefined; index: number; start: number | null; end: number | null }

const FIELDS_SELECTOR = 'input, textarea, select'

export function focusOf(panel: HTMLElement, owner: string | undefined): KeptFocus | undefined {
  const active = panel.ownerDocument.activeElement
  if (!active || !panel.contains(active)) return undefined
  const index = [...panel.querySelectorAll(FIELDS_SELECTOR)].indexOf(active)
  if (index < 0) return undefined
  const field = active as HTMLInputElement
  let start: number | null = null
  let end: number | null = null
  try { start = field.selectionStart; end = field.selectionEnd } catch { /* number inputs have no selection */ }
  return { owner, index, start, end }
}

/// Put the focus (and caret) back on the same field after the panel was rebuilt — only for
/// the same component, so selecting another one never steals the focus.
export function restoreFocus(panel: HTMLElement, kept: KeptFocus | undefined, owner: string | undefined): void {
  if (!kept || kept.owner !== owner) return
  const field = panel.querySelectorAll(FIELDS_SELECTOR)[kept.index] as HTMLInputElement | undefined
  if (!field) return
  field.focus()
  if (kept.start !== null && kept.end !== null) {
    try { field.setSelectionRange(kept.start, kept.end) } catch { /* not a text field */ }
  }
}

/// The fold toggle at the start of an outline row: ▾ / ▸ for a node with children (folds
/// its subtree in `folded`), an empty slot of the same width for a leaf so labels line up.
export function outlineTwisty(doc: Document, node: SduiNode, folded: Set<string>, repaint: () => void): HTMLElement {
  const tw = doc.createElement('span')
  if (node.children.length === 0 || node.id === undefined) {
    tw.className = 'tw leaf'
    tw.setAttribute('aria-hidden', 'true')
    return tw
  }
  const id = node.id
  const open = !folded.has(id)
  tw.className = 'tw'
  tw.setAttribute('role', 'button')
  tw.setAttribute('aria-label', open ? `Collapse ${node.type}` : `Expand ${node.type}`)
  tw.title = open ? `Collapse (${node.children.length} children)` : `Expand (${node.children.length} children)`
  tw.textContent = open ? '▾' : '▸'
  // fold only: selecting the row is the row's own click
  tw.addEventListener('click', (event) => {
    event.stopPropagation()
    if (open) folded.add(id)
    else folded.delete(id)
    repaint()
  })
  return tw
}

/// A column section with a collapse button in its header (`▾ Title` / `▸ Title`). It folds
/// on its own — repaints of the builder never reopen it.
export function foldSection(doc: Document, id: string, title: string, ...body: Node[]): HTMLElement {
  const content = doc.createElement('div')
  content.id = id
  content.append(...body)
  const toggle = doc.createElement('button')
  toggle.type = 'button'
  toggle.className = 'fold'
  toggle.setAttribute('aria-controls', id)
  let open = true
  const paint = () => {
    const arrow = doc.createElement('span')
    arrow.setAttribute('aria-hidden', 'true')
    arrow.textContent = open ? '▾' : '▸'
    toggle.replaceChildren(arrow, title)
    toggle.setAttribute('aria-expanded', String(open))
    toggle.title = open ? `Collapse ${title}` : `Expand ${title}`
    content.hidden = !open
  }
  toggle.addEventListener('click', () => { open = !open; paint() })
  paint()
  const header = doc.createElement('h3')
  header.className = 'fold-h'
  header.append(toggle)
  const section = doc.createElement('div')
  section.append(header, content)
  return section
}

/// Install the stylesheet without an inline `<style>` (strict CSP): a constructable
/// stylesheet adopted by the target's document or shadow root. `external`: the app links
/// `@fajekrina/sdui-r/builder/studio.css` itself. Engines without constructable stylesheets
/// (Safari < 16.4) fall back to a `<style>` element, which a strict CSP would block.
export function attachStyles(target: HTMLElement, css: string, mode: StudioOptions['stylesheet'] = 'adopt'): () => void {
  if (mode === 'external') return () => undefined
  const scope = target.getRootNode() as Document | ShadowRoot
  const Sheet = target.ownerDocument.defaultView?.CSSStyleSheet
  if (Sheet && 'adoptedStyleSheets' in scope && typeof Sheet.prototype.replaceSync === 'function') {
    const sheet = new Sheet()
    sheet.replaceSync(css)
    scope.adoptedStyleSheets = [...scope.adoptedStyleSheets, sheet]
    return () => { scope.adoptedStyleSheets = scope.adoptedStyleSheets.filter((x) => x !== sheet) }
  }
  const style = target.ownerDocument.createElement('style')
  style.textContent = css
  target.append(style)
  return () => style.remove()
}

export { find }
