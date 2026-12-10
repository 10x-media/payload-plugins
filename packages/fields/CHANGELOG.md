# @10x-media/fields

## 4.0.0-alpha.5

### Minor Changes

- Single lucide and tabler icons render from shards of the bundled node-data instead of one module per icon. The tabler import map held 4,936 `import()` calls and `lucide-react/dynamic` 1,473, and a bundler compiles and caches every one of them as a chunk of its own in each graph that renders an icon. Now each library is tens of small shards (33 for tabler, 12 for lucide), and showing an icon loads the one shard that holds it. In a Next.js app with both libraries this took the admin's client chunks from 6,667 to 1,777 and its first cold `/admin` compile from about 79 s to 49 s. The admin `Icon`, `lucideRenderer()` and `tablerRenderer()` render the same markup as before, classes included (`lucide lucide-<name>`, `tabler-icon tabler-icon-<name>`), checked for every icon against the libraries' own components. `lucide-react` and `@tabler/icons-react` are no longer peer dependencies: nothing in the package imports them. Tabler's six glyphs that still carried the invisible 24x24 canvas box (cookie, cookie-man, copy-check, copy-minus, copy-plus, copy-x) now draw without it in the drawer too, as `@tabler/icons-react` always did. The icon codegen takes `shards: true` on a source with node-data to emit the same shards for a custom library (`shards.ts` plus `shards/`). Stored values, the drawer and radix are unchanged. The package now ships `THIRD_PARTY_NOTICES.md` with the Lucide, Tabler and Radix licenses for the glyph data it bundles, every generated file of a bundled library names its source, and a codegen source may set `attribution` to do the same.

## 4.0.0-alpha.4

### Patch Changes

- The icon picker sizes its columns from the grid's width without the vertical scrollbar. At some widths, common in a nested drawer, it counted one column too many, so the last column was cut off and the grid scrolled sideways.

## 4.0.0-alpha.3

### Patch Changes

- Requires Payload `4.0.0-beta.10`: the `payload` and `@payloadcms/*` peers are `^4.0.0-beta.10`, and the plugins are built and tested against it.

## 4.0.0-alpha.2

### Patch Changes

- Measurement: an empty major part next to a typed minor part of a compound unit now reads as zero, so inches typed into an empty `ft in` field (or pounds into an empty `st lb` field) commit on blur. `5` in the inches input saves as `0 ft 5 in` instead of being dropped while the form turned dirty. Clearing the feet of a stored value while its inches are still shown likewise keeps those inches. Clearing both parts still clears the value.

## 4.0.0-alpha.1

### Major Changes

- Payload 4 support, on Next.js and TanStack Start. Every field now takes the native Payload 4 input look (row height, `--field-*` tokens, borders and focus states) in light and dark mode. Helper fields the factories add are hidden from list columns and filters through `admin.disabled` instead of `disableListColumn` / `disableListFilter`, and encrypted fields emit `jsonSchema` (Payload 4's name for `typescriptSchema`). Icon-library lookups against an upload collection and the measurement preference read pass `overrideAccess: true`, keeping their Payload 3 behaviour under Payload 4's access-by-default Local API.

## 0.1.0-beta.9

### Minor Changes

- `ColorInput` and `MeasurementInput` (`/client`) render the color and measurement rows without a form: controlled `value`/`onChange`, options and presets passed as props, and the same commit, salvage, preset-chip and unit-conversion behavior as the fields, which now wrap them with `useField`. Each reports its own format or bound errors unless the caller passes `error` or `showError`, and `MeasurementInput` defaults `units` and `preferenceKey` from `storageUnit` alone.

## 0.1.0-beta.8

### Minor Changes

- Add `phoneNumberField()`: an international phone number field with a searchable country picker, live as-you-type formatting, and validation and metadata sized to the install via `libphonenumber-js`.

  - Two storage shapes: `storage: 'object'` (default) is a `group` of `number` + `country`, plus five `virtual: true` subfields (`national`, `international`, `callingCode`, `uri`, `type`) recomputed on every read by a single `afterRead` hook; `storage: 'e164'` is a plain `text` field holding the E.164 string alone. Virtual subfields can't be queried or sorted; filter and sort on `number` or `country` instead.
  - Three validation modes (`'possible'`, `'valid'`, `'mobile'`) and three metadata sets (`'max'`, `'min'`, `'mobile'`) trading bundle size for classification detail. `validation: 'mobile'` needs metadata `'max'` or `'mobile'`; pairing it with `'min'` is rejected as a configuration error rather than silently failing every number, at plugin build time when set on the plugin and at validation time when set on a field.
  - Country handling: `countries` scopes the picker without restricting what parses, validates, and saves; `priorityCountries` pins a subset above the alphabetized rest, optionally headed by `priorityCountriesLabel` (a string or per-locale map; no label means no heading, only the picker's own group divider); `defaultCountry` seeds the picker and calling-code prefix.
  - Flag artwork: `flags: 'svg'` (default) serves real country flags from a new, unauthenticated `/10x-fields/flags/:code` endpoint; `'emoji'` draws a Unicode regional-indicator pair instead (renders as two separate letters on Windows, which ships no flag emoji font); `'none'` shows the ISO code. `fields({ phoneNumber: { serveFlags: false } })` skips mounting the endpoint. `@10x-media/fields/phone` exports `countryFlagSrc(serverURL, apiRoute, code)` so a frontend can build the same URL without hand-rolling its lowercasing and `.svg` suffix.
  - `fields({ phoneNumber: {...} })` sets install-wide defaults (`defaultCountry`, `countries`, `priorityCountries`, `priorityCountriesLabel`, `validation`, `flags`, `cellFormat`, `metadata`, `serveFlags`); a field's own option always wins.
  - `@10x-media/fields/phone/utils` exports the parsing, formatting, and validation engine standalone for frontend use (`parsePhone`, `formatPhone`, `phoneUri`, `detectCountry`, `salvagePhone`, `checkPhone`, `formatAsYouType`, `countryOptions`, `callingCodeFor`, `emojiFlag`, `isKnownCountry`, `isSupported`, `loadMetadata`).

  Additive: new phone number field family; no changes to any existing field, option, export, or storage shape.

## 0.1.0-beta.7

### Minor Changes

- Add `measurementField()`: a number field storing a canonical value in one storage unit while each admin edits and reads in their own preferred unit. Eight presets ship built in (body weight, person height, distance, mass, length, volume, temperature, speed) as spreadable option bundles, or declare `storageUnit`/`units`/`preferenceKey` directly for anything else; units are constrained only by dimension, and generics narrow those options to the storage unit's dimension when it's a literal. Compound entry (feet and inches, stone and pounds) stays display-only.

  - Display unit resolves per viewer: a payload-preferences pick keyed by `preferenceKey` (shipped presets keep their own bucket, free-form fields default to the storage unit's dimension) that follows the viewer across devices and flips every field sharing that key at once, then the field's own `fallbackUnit`, then the plugin's `fields({ measurement: { defaultUnits } })`, then the field's `localeDefaults`, then a per-dimension locale-default table (vendored CLDR data for US/Liberia and UK/Myanmar imperial units, metric everywhere else), then the field's first unit.
  - Custom units and dimensions: serializable linear or affine unit definitions (`custom: { units, dimensions }`) travel with the field's client props, so a frontend can rebuild the same engine with `createEngine(custom)`. A unit with no `Intl.NumberFormat` identifier (`intlUnit: null`) formats as a plain decimal plus its short label.
  - The editable input's round-trip behavior is controlled by `precision` (see below); readable mode's default draft policy repaints at display digits, exact mode's faithful draft policy shows the shortest string that round-trips to the exact stored value.
  - The unit affordance is now the value's adjacent chip, doubling as the popup trigger, rather than a separate far-right badge.
  - The stored value is a plain number column: native sort, filter, and group-by, and zero-migration adoption on an existing numeric column by matching `storageUnit` to what's already there.
  - `min`/`max` are expressed in the storage unit and enforced by Payload's native number validation; the edit view shows bounds converted to the display unit.
  - `@10x-media/fields/measurement/utils` exports the conversion and formatting engine (`convert`, `formatMeasurement`, `decompose`/`compose`, `resolveDisplayUnit`, `systemForLocale`, `createEngine`, `unitLabel`, `unitsOfDimension`, `UNITS`) standalone for frontend use.
  - The list view's cell is now a server component too, so `fields({ measurement: { defaultUnits } })` reaches list cells the same way it reaches the edit view; `defaultUnits` also accepts a per-request resolver function for tenant-aware policy, called with `req` undefined from cells since Payload's cell components carry no request.
  - `fields({ measurement: { persistPreferences: false } })` makes the unit preference provider session-only, for kiosk or shared-account admins: it skips both the read on mount and every write.

  `precision` controls how a value round-trips between storage and the edit view, via two modes and four knobs. Pass a bare `'readable' | 'exact'`, or a `{ mode?, storage?, entry?, draft?, display? }` object to override individual knobs on top of a mode's defaults. `storage` (integer 0-12, default 6) is the fraction digits kept in the storage unit, applied to every write path including the REST and Local API; it is the same universal granularity contract regardless of mode, and can deliberately break entered-unit round-tripping while healing import noise. `entry` (`'quantize'` default in readable mode, `'free'` in exact mode) rounds a typed value at its own display digits, in the unit it was typed in, before converting. `draft` (`'display'` in readable, `'faithful'` in exact) controls whether a saved value repaints straight at display digits or escalates digits until it round-trips exactly. `display` is the per-unit fraction-digit map the field's old top-level `precision` option used to be, now nested here. A field's own `precision` wins over `fields({ measurement: { precision } })`, which wins over the engine default (`readable`, `storage: 6`); merging is per knob, and `display` merges per unit key. A dirty guard backs readable mode's WYSIWYG contract: only an input the viewer actually typed into ever commits its displayed value, so an untouched compound part, or a field re-rendered after a display-unit switch, always commits the exact value already on disk.

  Additive: new measurement field family; no changes to existing families or stored data. Precision defaults (`readable`, `storage: 6`) reproduce this changeset's originally shipped behavior for every knob except two: the draft-repaint default, which now truncates to display digits instead of always showing a faithful full-precision draft, and the entry default, which now quantizes a typed value at its own display digits instead of always keeping it free; both are new in this same unreleased change, so nothing published has to migrate.

### Patch Changes

- Fix icon drawer rail and footer text contrast to WCAG AA (elevation-600 to elevation-700). The drawer axe scan now waits for the grid to settle before analyzing, which is what surfaced the miss; the search test gains the same wait, removing a load-dependent flake.

  Behavioral: the rail and footer text in the icon picker render one elevation step darker (lighter in dark mode). No API changes.

## 0.1.0-beta.6

### Minor Changes

- More built-in locales for the `fields:` strings.

  - Added: `es`, `fr`, `id`, `pt`, `ru`, `zh`, `uk`, `ar`, `ko`. Every key is covered in each.

## 0.1.0-beta.5

### Minor Changes

- New `aadScope` option on `encryptedField` pins the first component of the ciphertext's AAD binding, which otherwise is the collection or global slug. The slug is the right binding until it can change: a plugin-owned collection whose slug the consumer configures, or a collection renamed with its data kept in place, turns every stored value into an authentication failure that no utility can recover, because reads resolve the binding from the current slug too. A pinned scope survives the rename.

  The scope flows through every construction site (sealing, document reads, `decryptFieldValue`, `readEncryptedField`, key rotation, the removal utility), must not contain `.` (the AAD component separator; rejected at the factory), and should be unique per logical schema. Decide it before data exists: changing it later is the re-keying event it exists to prevent.

- `readEncryptedField` now takes a `req`. Given one, the read joins that request's transaction and locale, so a secret written earlier in the same operation is visible to the code that needs it; without one the read still runs on its own request, outside any transaction in progress. The request is restored exactly as it was handed over.

  New `withRawEncrypted(req, read)` for recovering an encrypted field across many rows. `readEncryptedField` issues one query per document, which is the wrong shape for a hook or a job that needs the same secret on every row a query returns, and the rest of each row with it. Inside the window the write-only response strip and the decrypt-on-read step both stand down, so the caller's own `find` returns each encrypted field as its stored wire string for `decryptFieldValue`. The previous mode is restored on the way out, so windows nest, and the request's dataloader is isolated for the duration: its cache key does not include the context, so a related document pulled in at `depth > 0` would otherwise be cached as ciphertext and served that way to an ordinary read later in the same request.

  `CorruptPlaintextError` is now exported alongside the other decrypt failures, so a caller can tell authenticated-but-corrupt data (non-retryable) from a wrong key or a malformed wire string.

  Encrypted field scans are cached per schema. `decryptFieldValue` walks the field tree to find its marker, so decrypting a page of rows used to repeat that walk once per row.

- An encrypted field's identification `hint` may now expose up to 32 characters, up from 8. Every credential format in use carries a constant prefix (`sk_live_`, `whsec_`, `ghp_`, `xoxb-`), and a budget of 8 was spent on that prefix before reaching anything that identifies a particular key.

  The cap was doing a job it cannot do, so the real guard is now the value being sliced rather than the config asking for the slice: a hint is stored only when the plaintext keeps at least as many characters hidden as the hint exposes, and at least 8 hidden characters regardless. One field can therefore serve a collection holding both long tokens and short ones, hinting the first and declining the second instead of exposing half of it. No configuration valid before this release changes behaviour, since 8 exposed already required 8 hidden.

  The bullet run stays exactly `maskDots` wide, with the hint's ends added around it, so a hinted value shows the same run as every other concealed span and the count remains a pure presentation choice. A hint too wide for a narrow field clamps with an ellipsis, in the input and in the list cell, with the lock badge held at its size.

  `admin.width` and `admin.style` now reach encrypted fields. A custom Field component short-circuits the path where Payload applies them, so an encrypted field in a row ignored its width while a native sibling honoured it, and the two rendered at different widths.

- Add `protection: 'writeOnly'` to `encryptedField`: a mode for credentials that are written and used server-side but never returned to any API caller. Read results (REST, GraphQL, Local API) omit the field entirely; a virtual `<name>_set` sibling exposes set-ness only. The admin renders one always-editable input at native height: a stored value is only a placeholder, typing stages a replacement, an isClearable-style `×` clears (with undo), and `clearable`/`required` govern the `×`. `queryable` and `richText` are rejected on write-only fields.

  Two write-only companions: `hint` stores an identification slice (`sk_l····9d3f`) beside the ciphertext at seal time, shown in the admin, list cells, and API responses as `<name>_hint`, capped and length-guarded so it can identify a key but never reconstruct a short secret. `generate` adds a crypto-random generate/rotate action (default 32-char base62, configurable length/prefix/charset) whose value is visible and copyable exactly until the save succeeds, the GitHub-token reveal-once model.

  New server-side helpers `readEncryptedField` and `decryptFieldValue` make reading a stored secret a deliberate act: fetch a handle with cacheable ciphertext and on-demand `decrypt()`, or decrypt a cached wire string given only the field path. Both work on every encrypted field, collections and globals, with locale support.

  The response strip now also covers globals, closing a gap where a global's encrypted richText ciphertext sibling (and blind-index hashes) surfaced in read results. Boot key validation now scans globals too.

## 0.1.0-beta.4

### Patch Changes

- `colorField` no longer overflows its input border when squeezed by `admin.width` in a row. The chip, text entry, and format badge now live in a clipping region that fades out at the right edge when (and only when) the run actually overflows, and the clear control keeps its place inside the border at every width. The fade is a CSS mask rather than a background-colored overlay, so it renders correctly over the error, read-only, and hover backgrounds in both themes.

## 0.1.0-beta.3

### Minor Changes

- Linked color references carry opacity: `preset:<key>/<alpha>` stores a preset reference at 0-100 percent, and the picker's alpha slider rewrites the suffix instead of flattening the reference to a concrete color. Resolution applies the alpha in the field's configured format on both scheme members, the chip and list cell surface the percentage, `alpha: false` strips suffixes on commit, and the new `parsePresetReference` export (`/color` and `/color/utils`) parses stored references for presentation code.

## 0.1.0-beta.2

### Patch Changes

- Fix generated icon manifests whose data disagreed with their own type annotation.

  `generateIconManifest` emitted `label` in the manifest data but the emitted annotation
  still described the pre-label shape, so a manifest that used the field produced one TS2353
  per labelled icon in a strict consumer. The nodes module had the same latent mismatch one
  field over: its annotation only allowed flat tuples while glyph nodes may nest children.

  Both annotations now mirror the full contract, and the emitters are covered by tests that
  typecheck their own output with the compiler rather than inspecting strings. Regenerate
  your manifests to pick up the corrected annotations; the data is unchanged.

## 0.1.0-beta.1

### Minor Changes

- `colorField` presets can carry a light/dark pair, so one linked reference stays mode-responsive wherever it renders.

  - `ColorSchemeValue` widens a preset's `value` to `string | { light, dark }`. Flat and scheme presets mix freely in one palette; a pair with one member filled in behaves as that color in both schemes.
  - `linked.resolve` chooses the virtual sibling's shape: `'value'` (default) keeps it a text field, `'schemes'` makes it a JSON field carrying the pair. `linked.fallback` accepts a pair too. A field configured before this release is unaffected, and flattens to `light` if its resolver starts returning pairs.
  - `presetsFromArray()` builds presets from a repeatable array field, one row per color, with flat or paired value columns.
  - `lightDark()` and `isColorSchemeValue()` ship from `./color` and `./color/utils` for rendering and narrowing a resolved value.
  - Scheme presets render as a diagonal split swatch in the picker, the chip, and the list cell. A non-linked field stores a scheme preset's `light` member, since a text column holds one color.
  - Fixed: a list cell showed no swatch and falsely reported a missing preset whenever the resolved sibling was not a plain string.

- Icon field: library-supplied labels, fallback parity, and layered libraries.

  **Fixes**

  - `createIcon` rendered nothing when an adapter resolved an icon to `null`, while
    `createRscIcon` returned the caller's `fallback`. The documented contract is the latter,
    so both factories now honour it.
  - An icon's display label could only be derived from its name, so a library keyed by code
    showed `HUN` as `Hun` and a screen reader announced that for every cell.

  **Added**

  - `IconMeta.label` (optional, accepts a per-locale record) replaces the derived label.
    Where a library supplies one, the accessible name carries the label alone and the tooltip
    shows the raw name beside it, so an editor can still discover the stored value.
  - `IconAdapter.resolveMeta` / `resolveMetaMany`: one exact lookup serving validation and
    labels, never cached, so a runtime-backed library stays correct where a cached manifest
    cannot. Lookups issued in a tick coalesce into a single batched call.
  - `IconAdapter.layers`: ordered sources under one slug, later winning by name, each
    declaring its own render strategy and cache policy.
  - Render strategies `nodes` (with a declarable canvas), `svg` (sanitised and sprited
    client-side), `url`, and `component`. `IconNode` accepts nested children.
  - `uploadIconLayer`, backing a library with a Payload upload collection so editors can add
    icons without a deploy. Defaults to the `url` strategy, which is inert; inlining uploaded
    SVG is opt-in.
  - A plugin-registered manifest endpoint at `/10x-fields/icon-manifest/:slug`, mounted only
    when a server layer exists, auth-gated and availability-filtered.
  - `IconRendererAdapter.layers` for frontend override resolution.
  - Radix now renders from bulk node-data in the drawer instead of a dynamic import per icon.

  **Possible breaking change for third-party manifests**

  `generateIconManifest` no longer requires kebab-case names, which unblocks libraries keyed
  by code. It does now reject two names differing only by case, because drawer search
  normalises case and an editor cannot tell them apart. A hand-written manifest holding such
  a pair will fail generation until one is renamed. The bundled libraries are unaffected.

  Everything else is additive. An adapter that sets none of the new fields behaves exactly as
  before, verified by characterization hashes over every glyph in all three bundled libraries.

## 0.1.0-beta.0

### Minor Changes

- Initial release: a library of Payload v3 fields that look and behave native.

  - **Color field**: full picker in a constant-height row (saturation/hue/alpha, eyedropper, presets), accepts any CSS color as input, stores one configured format (`hex`/`rgb`/`hsl`/`oklch`). Presets can be static or resolved from your data per request, and linked mode stores `preset:<key>` references with a resolved virtual sibling so palette changes propagate on read. Zero-dependency color utilities exported at `./color/utils`.
  - **Icon field**: drawer browser with search, category rail, recents, and full keyboard navigation over pluggable icon libraries. Lucide, Radix, and Tabler adapters ship first-party (optional peers); `defineIconAdapter()` and `./icon/codegen` cover any other library or SVG set. Values are stable `library:name` strings; per-icon lazy loading keeps icon datasets out of every eager bundle; `createIcon()` and `createRscIcon()` render stored values on your frontend as a client component or RSC. Multi-tenant selection restriction via `resolveAvailable` with graceful degradation for disabled libraries.
  - **Encrypted fields**: AES-256-GCM at rest with authenticated binding to collection and field, for text, textarea, email, number, checkbox, date, select/radio (incl. `hasMany`), code, json, point, and richText. Keys derive from `PAYLOAD_SECRET` by default or come from explicit multi-key config with async providers; rotation runs online via `rotateEncryptedFields`. Opt-in blind indexing restores `equals`/`in` queries and `unique`. Masked admin UX with reveal toggle; masked fields never expose plaintext in list cells. Adoption and removal utilities included.
  - Optional `fields()` plugin for app-wide defaults; every factory also works standalone. Typed translations (en, de). Per-family bundle isolation verified on the built output.
