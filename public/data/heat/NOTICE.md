# Heat map demo data

Cropped to 0–12°E, 54–64°N (the kriged grid to 10°W–30°E, 50–72°N) by `npm run generate-heat-data` (scripts/generate-heat-data.js).

## globsed-north-sea.bin, globsed-north-sea.json

Total sediment thickness, metres. GlobSed v3 total sediment thickness: Straume, E. O., et al. (2019), GlobSed: Updated total sediment thickness in the world’s oceans, Geochemistry, Geophysics, Geosystems, 20, https://doi.org/10.1029/2018GC008115. Data: NOAA National Centers for Environmental Information, https://doi.org/10.25921/xs0z-z845. CC0 1.0.

## ghfdb-north-sea.json

Heat flow, mW/m². Global Heat Flow Data Assessment Group et al. (2024): The Global Heat Flow Database: Release 2024. V. 2026.03. GFZ Data Services. https://doi.org/10.5880/fidgeo.2024.014. CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Cropped to 0–12°E, 54–64°N; site, latitude, longitude and heat flow kept.

## ghfdb-kriged.bin, ghfdb-kriged.json

Heat flow, mW/m², interpolated by kriging on a grid of half a degree. Petrunin, A., et al. (2026): IHFC 2024 Global Heat Flow Database (GHFDB v2024): Quality-Assessed Measurements, Gridded Products and Kriging Interpolation. GFZ Data Services. https://doi.org/10.5880/gfz.khag.2026.004. CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). The 0.5° kriged grid, cropped to 10°W–30°E, 50–72°N.

The data was cropped and reduced to the fields named; nothing else was changed.
