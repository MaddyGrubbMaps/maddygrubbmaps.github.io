// Barrier-type symbols for field photos. Solid white pictograms on a coloured
// disc: the colour groups the types (vegetation, built, terrain, water, other)
// and the pictogram tells them apart, so colour is never the only cue.
const ICON_GROUPS = {
  vegetation: "#3f7a3a", built: "#8a5a2b", terrain: "#56636c",
  water: "#1f7a8c", other: "#b9770e", none: "#77756d",
};

// pictograms on a 24 x 24 grid. d = filled shape (even-odd, so inner shapes cut
// holes); line = a stroked shape for the few that read better as lines.
const BARRIER_ICONS = {
  "Tree": { group: "vegetation", d: "M12 2.5 17 9.5h-2.4L19 16h-5.7v5.5h-2.6V16H5l4.4-6.5H7Z" },
  "Brush": { group: "vegetation", d: "M12 21C8.6 15.500 8.6 8.500 12 2.500 15.400 8.500 15.400 15.500 12 21ZM6 21C3.300 17 4 12 7.300 7.500 9 12 8.600 17 6 21ZM18 21c2.700-4 2-9-1.300-13.500C15 12 15.400 17 18 21Z" },
  "Roots": { group: "vegetation", line: "M12 3v8M12 11c-4 .500-6 3.500-6.500 9.500M12 11c4 .500 6 3.500 6.500 9.500M12 11v9.500" },
  "Boardwalk / Wood Feature": { group: "built", d: "M2.500 5.500h19v3.600h-19ZM2.500 10.200h19v3.600h-19ZM2.500 14.900h19v3.600h-19Z" },
  "Gate": { group: "built", line: "M4.500 4v16M19.500 4v16M4.500 8h15M4.500 16h15M4.500 16l15-8" },
  "Stairs": { group: "built", d: "M2.500 21v-4.500h4.700V12h4.700V7.500h4.700V3h4.900v18Z" },
  "Parking": { group: "built", d: "M6.500 3h7a5.500 5.500 0 0 1 0 11H9.800v7H6.500ZM9.800 6.200v4.600h3.400a2.300 2.300 0 0 0 0-4.600Z" },
  "Signage": { group: "built", d: "M4 3h16v9h-6.700v9.500h-2.600V12H4Z" },
  "2\" lip": { group: "built", d: "M2.500 21v-5.500h9.500V10h9.500v11ZM7 2.500l4 5H8.300v4H5.700v-4H3Z" },
  "Rocks": { group: "terrain", d: "M2.500 20.500 5.300 11.500l5-3.500 4.200 3.800 1.300 8.700ZM14.700 20.500l.900-5.300 3.600-1.700 2.300 3.300v3.700Z" },
  "Surface Type": { group: "terrain", d: "M2.500 16.500h19v4h-19ZM6 7.500a1.700 1.700 0 1 0 .010 0ZM12 4.500a1.700 1.700 0 1 0 .010 0ZM18 7.500a1.700 1.700 0 1 0 .010 0ZM9 11a1.700 1.700 0 1 0 .010 0ZM15 11a1.700 1.700 0 1 0 .010 0Z" },
  "Cross Slope": { group: "terrain", d: "M2.500 20V17l19-11.500V20Z" },
  "Pinch Point": { group: "terrain", d: "M2.500 4h2.800v16H2.500ZM18.700 4h2.800v16h-2.800ZM6.800 7.500l5 4.500-5 4.500ZM17.200 7.500l-5 4.500 5 4.500Z" },
  "Clearance": { group: "terrain", d: "M2.500 3.500h19v3.800h-19ZM12 9.500l5.500 6.500h-4v5h-3v-5h-4Z" },
  "Water": { group: "water", d: "M12 2.500c4.200 5 6.800 8.300 6.800 12a6.800 6.800 0 0 1-13.600 0c0-3.700 2.600-7 6.800-12Z" },
  "Other Trail Obstruction": { group: "other", d: "M12 2.500 22.500 20.500h-21ZM10.800 9h2.400v6h-2.400ZM10.800 16.300h2.400v2.400h-2.400Z" },
  "Mapping Issue": { group: "other", d: "M12 2a7 7 0 0 1 7 7c0 4.800-7 13-7 13S5 13.800 5 9a7 7 0 0 1 7-7ZM12 6a3 3 0 1 0 .010 0Z" },
  "none": { group: "none", d: "M3.500 7h4.300l1.500-2.500h5.400L16.200 7h4.300v12.500h-17ZM12 9.500a3.700 3.700 0 1 0 .010 0Z" },
};

function barrierIconKey(types) {
  const first = (types || []).find((t) => BARRIER_ICONS[t]);
  return first || "none";
}

function barrierIconSvg(key, size = 44) {
  const ic = BARRIER_ICONS[key] || BARRIER_ICONS.none;
  const fill = ICON_GROUPS[ic.group];
  const glyph = ic.line
    ? `<path d="${ic.line}" fill="none" stroke="#fff" stroke-width="2.700" stroke-linecap="round" stroke-linejoin="round"/>`
    : `<path d="${ic.d}" fill="#fff" fill-rule="evenodd"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 36 36">` +
    `<circle cx="18" cy="18" r="16.500" fill="${fill}"/>` +
    `<g transform="translate(8.400 8.400) scale(.800)">${glyph}</g></svg>`;
}
