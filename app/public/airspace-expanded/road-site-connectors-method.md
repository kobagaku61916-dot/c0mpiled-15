# Provisional site-to-road connectors

The blue markers represent demand-proxy building sites. Orange routes terminate at separate points above modeled carriageways. `road-site-connectors.json` screens a direct 3D link between each pair; it does **not** establish an operable port or an authorized flight path.

The connector starts 5 m above the building's modeled height, climbs vertically to a study altitude if needed, crosses horizontally, and descends vertically to the road route attachment. The blue marker itself remains at the modeled building height. The missing first 5 m is deliberately not certified as a rooftop takeoff or landing segment. The path's horizontal projection must avoid the distributed official reference zones with a 2 m envelope. Every vertical or horizontal segment is checked against the PLATEAU footprint model using a 2 m horizontal envelope and 5 m vertical clearance. No target building is exempted. The search tests altitudes at 5 m increments up to 145 m above an assumed flat datum.

The short site-to-road transfer is an exception to the road-overhead corridor assumption: its horizontal segment may pass above land outside the carriageway. The road-overhead condition begins at the orange attachment. Property access, third-party exposure, and any resulting operating restrictions need separate review.

The original 40-site snapshot yields 38 direct model-clear candidates and 2 blocked at the site's clearance point. The expanded 120-site snapshot yields 117 candidates and 3 such blocks. `model_clear_candidate` means only that this particular screen found no intersection in the available reference data. A blocked straight link might admit a routed connection; this generator does not search for one.

The JSON includes exact input SHA-256 hashes, each candidate's screen flags, and explicit unresolved items. Actual terrain and AGL, roof shape and launch rights, building bases, wires, trees, traffic, population risk, weather, aircraft climb and turn capability, emergency landing, and current restrictions remain unverified. The 2 m and 5 m values are study assumptions, not certified aircraft margins. **All records have `flight_authorized: false`.**

Regenerate from the repository root with Python containing NumPy, SciPy, PyYAML, and Shapely 2 (the shared road geometry loader imports these packages):

```powershell
python app/scripts/road_site_connectors.py --data-dir app/public/airspace
python app/scripts/road_site_connectors.py --data-dir app/public/airspace-expanded
python -m unittest discover -s app/scripts -p road_site_connectors_test.py
```

The original dataset uses `app/public/plateau_buildings.json`; the expanded dataset uses its own `plateau_buildings.json`. This explains why both snapshots must be screened independently.
