# Halftone for DTF

Turns a photo into one-ink dots on a transparent background, sized for a transfer.

```bash
render-kit halftone photo.jpg --width-in 11 --ink '#ffffff' --on dark --out print.png
```

`--on` is the garment's tone. On a dark garment the ink prints the bright parts of the photo and the cloth supplies the shadows. On a light garment it is the reverse.

| Option | Default | Use it to |
|---|---|---|
| `--lpi` | 20 | Set how many dots fit in an inch. Lower is bolder |
| `--angle` | 45 | Turn the rows of dots |
| `--cutoff` | 0.1 | Leave faint tones bare. Raise it to clear speckle from a dark background |
| `--gamma` | 1 | Print less ink in the midtones (above 1) or more (below 1) |
| `--min-dot` | 0.02 | Set the smallest inked spot, in inches |

The file is a 300 DPI PNG that records its own size, so `render-kit mockup` can place it with no extra settings.

## What the file guarantees

- Every pixel is full ink or nothing. Stahls' [DTF art guide](https://assets.stahls.com/stahls/content/pdf/ultracolor-max/UltraColorMax-ArtSpecs.pdf) says artwork should have hard edges, with no transparency or fading at the edges.
- No inked spot is thinner than `--min-dot`. [Ninja Transfers](https://ninjatransfers.com/pages/top-10-dtf-design-tips-for-beginners) says to avoid elements under 0.02 in, and Stahls asks for lines of at least 0.018 in. Neither gives a number for halftone dots, so the default applies their general minimum.

If `--lpi` is too fine for the minimum dot, the command stops and names the highest value that works.

## Limits

- One ink per file.
- Small gaps between dots are not protected, so the darkest areas may fill in when pressed.
- The background prints too. A dark gym drops out on a dark garment, but it prints as a solid block on a light one. Cut the subject out first; transparent areas stay bare.
- No pressed sample has been tested. Order a small one before a full run.
