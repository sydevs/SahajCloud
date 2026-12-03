# Custom Block Icons (Lexical Editor)

Page blocks live in `src/lib/richEditor/blocks/`. Icons appear in the Lexical
editor's slash menu (typing `/`) and in the block-inserter toolbar button.
Configure an icon via the `imageURL` property on the Block config, as an
inline base64 data URL.

## Icon specs

| Property     | Value                                            |
| ------------ | ------------------------------------------------ |
| ViewBox      | `0 0 20 20` (20×20 px)                           |
| Format       | SVG encoded as a base64 data URL                 |
| Color        | `#6B7280` (gray-500)                             |
| Style        | Stroked outline preferred                        |
| Stroke attrs | `stroke-linecap="round" stroke-linejoin="round"` |

**Critical**: do not use `currentColor`. It renders as black in data-URL
images, because there is no CSS context there.

## Templates

```svg
<!-- Stroked (preferred) -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" width="20" height="20"
     fill="none" stroke="#6B7280" stroke-linecap="round" stroke-linejoin="round">
  <!-- icon elements -->
</svg>

<!-- Filled -->
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" width="20" height="20"
     fill="#6B7280">
  <!-- icon elements -->
</svg>
```

## Workflow

```bash
# Encode an icon
echo '<svg ...></svg>' | base64
```

```typescript
import { Block } from 'payload'

export const MyBlock: Block = {
  slug: 'my-block',
  // Icon: Rounded button shape (20x20, gray stroked)
  imageURL: 'data:image/svg+xml;base64,PHN2Zy...',
  labels: { singular: 'My Block', plural: 'My Blocks' },
  // ... rest of config
}
```

Always add a descriptive `// Icon:` comment above `imageURL`, so a later edit
can tell what the icon shows without decoding the base64.

## Common pitfalls

| Don't                       | Do                                      |
| --------------------------- | --------------------------------------- |
| `stroke="currentColor"`     | `stroke="#6B7280"`                      |
| External icon URLs          | Inline base64 data URLs                 |
| Omit the `// Icon:` comment | Describe the icon in a one-line comment |
| `viewBox` other than 20×20  | `viewBox="0 0 20 20"`                   |

## Reference examples

- `src/lib/richEditor/blocks/ButtonBlock.ts` — stroked rounded rectangle with a text line
- `src/lib/richEditor/blocks/QuoteBlock.ts` — filled quotation marks
- `src/lib/richEditor/blocks/ShowcaseBlock.ts` — filled star with stroked lines

## Testing

1. Start the dev server (`/workflow:dev-server`).
2. Go to Admin → Pages → edit any page.
3. Type `/` in the editor and confirm your block's icon appears.
4. Confirm the block renders correctly in both the light and dark admin themes.

## Key files

- `src/lib/richEditor/blocks/index.ts` — barrel export and the `pageBlocks` array
- `src/lib/richEditor/index.ts` — Lexical editor configuration presets
- `src/collections/Pages/Pages.ts` — the collection that consumes the blocks

## Field gotchas

- `TextBoxBlock.textColor` names the TEXT: `light` means light text on a dark image (#516).
- `TextBoxBlock.wisdomStyle` shows for the side layouts and hides for `overlay`. Its condition
  reads `imagePosition`; `position` is the legacy EditorJS name, live only inside `importData`
  (#989).
- **A field `onlyForType` guards must not carry a `defaultValue`.** Payload re-applies a
  default in the afterRead field pass, after the field hooks, to any value that came out
  undefined — so the hook deletes the stale value and the default puts it straight back, and the
  block publishes a filter setting its type does not use.
  `ContentIndexBlock.userChoiceFeatured` has none for that reason (#1257).
- **A `relationship` field inside a block inherits the target collection's `admin.baseFilter`.**
  `BlocksFeature` ANDs it into the field's `filterOptions` (`applyBaseFilterToFields`), and the
  field validates in the normal pass, so a value outside the filter refuses the save. `events` and
  `regions` carry one — relating a block to either would stop an Atlas manager saving rich text
  that points outside their own region subtree (`docs/rules/access.md`, region-subtree scoping).
