# Expanding within the existing Shibuya archive

```powershell
python app/scripts/airspace_expand.py ../13113_shibuya-ku_pref_2025_citygml_1_op.zip
```

This uses the Python standard library and Node.js. Refreshing GSI reference zones requires network access. Output goes to `app/public/airspace-expanded/`; the original `app/public/airspace/` dataset is preserved. Use `--output-dir` to select another output directory.

The rectangle is x=[-4800,2500] m east and z=[-2900,4600] m north of the Shibuya reference point. A 25 m grid has 292 x 300 cells. Buildings are re-extracted from the archive using measured height and the first LOD0 ring; land use is rasterised across the same rectangle. This does not supply missing data from neighbouring municipalities. Uncovered land-use cells remain NO_DATA. The existing whole-archive road extraction is reused.

`expanded-region.json` retains relative file references, input SHA-256 hashes and extraction counts for later port/route generation. Heights assume flat ground. DEM, elevated-road relationships and complete building geometry remain unverified. Official reference zones require comparison with gazetted boundaries. Failure to retrieve temporary restrictions does not establish that no restrictions apply.

For current route counts, clearance assumptions, narrow-road limitations and the measured finer-grid experiment, see the [evidence index](../../docs/evidence/README.md) and [expansion feasibility](../../docs/evidence/EXPANSION_FEASIBILITY.md).
