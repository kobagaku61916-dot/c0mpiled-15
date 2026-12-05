# Sources and limits: original airspace mesh

Reviewed December 5, 2026. This is a planning mesh for investigating candidate routes, not certification of individual operations. Counts below describe the original study; see [the expanded dataset](../airspace-expanded/README.md) for the later extent and counts.

## Primary-source rules

- Category II/III distinctions concern third-party overflight and access control. DID or absence of observers alone does not determine Category III. Category III operations require the applicable first-class pilot qualification, first-class aircraft certification, and individual permission/approval. [MLIT procedures](https://www.mlit.go.jp/koku/koku_fr10_000042.html).
- Flying within 30 m of third-party people/property is an approval condition, not a universal prohibition of every 30 m building buffer. The 150 m rule is also a permission condition, not an absolute altitude ceiling. [MLIT application portal](https://www.mlit.go.jp/koku/permitapproval/).
- The amendment effective July 14, 2026 expanded designated areas around important facilities to approximately 1,000 m. Boundaries are designated by official notice. [NPA amendment information](https://www.npa.go.jp/bureau/security/kogatamujinki/kouhou.html).
- Statutory exceptions can depend on consent and other conditions. Check facility lists and boundary maps. [Tokyo Metropolitan Police guidance](https://www.keishicho.metro.tokyo.lg.jp/kurashi/heion/drone.html).
- Police notification for exception flights is generally required at least 48 hours in advance. Akasaka Imperial Grounds also require notification to the Imperial Guard Headquarters. [NPA notification procedure](https://www.npa.go.jp/bureau/security/kogatamujinki/tsuhou.html).
- Daytime is based on sunrise/sunset published by the National Astronomical Observatory of Japan. [MLIT interpretation](https://www.mlit.go.jp/common/001303820.pdf).
- Weather provisions in standard manuals can allow aircraft-specific conditions established in the operating manual. Do not generalize the 5 m/s event-overflight criterion to all Category III flights. [MLIT standard manual](https://www.mlit.go.jp/common/001521377.pdf), [Category II assessment document](https://www.mlit.go.jp/common/001521484.pdf). Check the applicable document version and scope for an actual operation.

## Calculations and assumptions

- **Inference/unverified:** A circle around a representative facility point is a warning proxy, not the designated polygon. Adding an estimated facility radius does not guarantee coverage of the true zone. Outside the circle is not necessarily available airspace.
- **Calculated/model choice:** Building footprints and heights plus planning margins filter candidates. The margins are model parameters, not universal statutory exclusion distances.
- **Inference:** Water and transport/storage land use are investigation hints. They do not prove absence of ships, trains, or pedestrians, effective access control, or agreement with the land manager.
- **Inference:** Nearby-cell checks with a fall-distance proxy comparable to altitude are screening only, not aircraft-specific Category III risk assessment.
- **Inference:** Wind, rain, sunset, events, and temporary designations depend on date and time. Hypothetical inputs are not a live operational decision.

Unverified inputs include exact gazette boundaries and facility-list completeness; terrain and AGL conversion; airport surfaces; current emergency/temporary airspace; DID; third-party distribution; access control; landing sites; communications; certification/permission conditions; aircraft weather limits; and failure dispersion. Simple ballistic or parachute-drift calculations are not certified aircraft guarantees. A candidate-colored cell with missing inputs means further review, not permission to fly.

## Land-use coding and coverage

The archive `13113_shibuya-ku_pref_2025_citygml_1_op.zip` contains `codelists/Common_landUseType.xml`, checked against the [MLIT land-use code list](https://www.mlit.go.jp/plateaudocument01-01/Contents/コードリスト/Common_landUseType.html): 204 is water, 216 transport/storage facilities, and 231 unknown. Code 216 does not mean railways exclusively.

**Calculation limit:** `airspace_luse.py` classifies 25 m cells at their centers rather than checking full-cell containment. Boundary cells may mix uses. Matching nearby classifications does not establish a continuously controllable ground corridor.

**Historical coverage limit:** Selecting facilities only within 3 km of Shibuya could not cover the approximately 3.65 × 6.45 km original mesh: zones around more distant facilities can intersect it. The subsequent polygon acquisition below improves that specific limitation, without establishing complete current regulation coverage.

## Official reference polygons acquired December 5, 2026

To improve on facility circles, [GSI layer definitions](https://maps.gsi.go.jp/layers_txt/layers7.txt) were used to download [yellow-zone](https://maps.gsi.go.jp/xyz/drone_yz/8/227/100.geojson) and [red-zone](https://maps.gsi.go.jp/xyz/drone_rz/8/227/100.geojson) tiles. The original `official-zones.geojson` retains **20 polygons for 10 facilities** whose bounding boxes overlap the mesh. In addition to the initial seven facilities, the selection includes the Ministry of Defense Ichigaya complex, the Embassy of Israel, and Akasaka Green Cross (Cabinet Secretariat). Bounding-box selection does not itself establish polygon intersection with every cell (calculated).

`official-zones.provenance.json` records acquisition time, URLs, SHA-256, and HTTP modification times. The November 6, 2026 HTTP timestamp is not the gazette designation date for each facility. GSI warns that displayed boundaries may contain errors; treat these as official distributed reference geometry and check gazette maps and applicable exceptions.

The [temporary-event tile](https://maps.gsi.go.jp/xyz/drone_yz_rz_event/2/3/1.geojson) returned HTTP 404 during acquisition. This means unavailable, not “no temporary restrictions.” Permanent-zone data does not cover all temporary designations, emergency airspace, or aviation requirements.

Rerun with `python app/scripts/airspace_zones.py`. The script derives bounds from the mesh manifest and requests all necessary tiles at the official native zoom. A permanent-zone download failure preserves prior outputs and exits with an error.

## Road geometry acquired December 5, 2026

The original `roads.geojson` contains **5,709 carriageway/intersection polygons from 3,343 roads**, excluding sidewalks, tunnels, and underpasses (calculated). The archive's 30 `udx/tran/` files distinguish carriageway and sidewalk TrafficAreas at LOD2. `TrafficArea_function.xml` and the GML codeSpace references identify 1000 as carriageway, 1020 as carriageway intersection, and 2000 as sidewalk. Before tunnel exclusion, the totals were 5,712 polygons and 3,346 roads (calculated).

Regenerate with `python app/scripts/airspace_roads.py`. Provenance records code-list hashes, GML CRCs/sizes, counts, and filters. LOD1 road parcels are not substituted for carriageways. Missing coverage means “carriageway classification unavailable,” not “no road.” Vehicles, crossing pedestrians, and elevated structures can occupy road space; classification alone does not establish flight availability or ground control. Source heights are discarded, leaving terrain and under-structure clearance unverified.

LOD2 road height zero is a representation convention, not a surveyed zero elevation: [MLIT LOD2 road definition](https://www.mlit.go.jp/plateaudocument/toc4/toc4_03/toc4_03_01/toc4_03_01_03/交通道路モデル_lod2の定義_/) and [road-model LOD guidance](https://www.mlit.go.jp/plateaudocument02/tocD/tocD_02/交通道路モデルの_lod/). LOD0–2 geometry is intended for use with terrain data.

**Inference:** A 2D union can make roads at different vertical levels appear connected. Full-segment containment in that union validates planar carriageway containment only, not 3D clearance from bridges, tunnels, wires, or elevated roads. Building `measuredHeight` also excludes ground elevation, so comparing it with model height does not establish absolute elevation on site.

After checking `RoadStructureAttribute_sectionType.xml`, type 5 (underpass) and type 6 (tunnel) were excluded; three tunnel roads/polygons were removed. Types 2 (elevated bridge), 3 (bridge), and 7 (bridge/elevated structure) carry `vertical_structure_unverified`. They are not treated as measured road surfaces or verified vertical passage relationships.
