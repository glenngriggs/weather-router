// Writes one file per 256 characters, named the way MapLibre asks for them.
// Usage: node make_glyphs.cjs font.ttf output-folder
const fontnik = require("fontnik");
const fs = require("node:fs");
const path = require("node:path");

const RANGE_SIZE = 256;
const [, , fontFile, outputFolder] = process.argv;
const font = fs.readFileSync(fontFile);

fontnik.load(font, (error, faces) => {
  if (error) throw error;
  const rangeStarts = new Set(
    faces[0].points.map((point) => point - (point % RANGE_SIZE)),
  );
  for (const start of rangeStarts) {
    const end = start + RANGE_SIZE - 1;
    fontnik.range({ font, start, end }, (rangeError, glyphs) => {
      if (rangeError) throw rangeError;
      fs.writeFileSync(path.join(outputFolder, `${start}-${end}.pbf`), glyphs);
    });
  }
});
