# Garment mockups

Puts a real print file on a garment photo at true size. The artwork is never redrawn.

```bash
render-kit mockup spec.json --out-dir ./mockups
```

```json
{
  "garment": "crewneck-front",
  "chestInches": 24,
  "mockups": [
    {
      "name": "courtline-black",
      "color": "#171719",
      "prints": [{ "art": "courtline-dark-garments.png", "topInches": 3 }]
    }
  ]
}
```

Art paths are relative to the spec file.

| Field | Meaning |
|---|---|
| `garment` | `crewneck-front`, `tee-front`, `tee-back`, or a path to your own garment `.json` |
| `chestInches` | The real garment laid flat, armpit to armpit. Required, because it sets the scale |
| `background` | Optional hex color behind the garment |
| `color` | Garment color, as hex |
| `topInches` | Collar seam down to the top edge of the print file |
| `offsetInches` | Optional. Moves the print from center; positive is right in the picture |
| `widthInches` | Optional. Defaults to the size recorded in the PNG's DPI |

`--scale` sets output size from 1 to 4 times the garment photo. The default is 2 (1856 × 2304).

## What it refuses

The command writes nothing if any mockup in the spec has one of these problems:

- `chestInches` is missing, or is the measurement around the body.
- The print crosses a side seam or runs off the garment.
- The art is blank, or has no recorded DPI and no `widthInches`.

It prints a note, but still renders, when `widthInches` differs from the file's own size or drops it below 300 DPI.

## Limits

- Sleeve, hood and pocket prints are not supported.
- Fabric is solid color only: no heather or camo.
- The bundled photos are generic blanks made with an image model, not a specific brand. Collar shape and body length will differ from the garment you order.
- Screen color is not a press proof.

## Add a garment

Lay a plain white garment flat on an evenly lit green background. Shoot from straight above with the whole garment in frame. Then run:

```bash
render-kit mockup prep photo.jpg --name hoodie-front --collar-y 310 --out-dir templates/mockup/garments
```

`--collar-y` is the pixel row where the collar meets the body at the center. The command cuts out the garment and measures the chest from the photo. Check `chest` in the JSON it writes before relying on it.
