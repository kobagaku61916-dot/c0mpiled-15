# Historical road-route candidate video

`shibuya-road-routes.mp4` is a 48-second visualisation of the earlier expanded study: 120 candidate sites, 4,971 primary routes, and the selected ramp `RAMP140-P01-P03`. It predates the smoothing update and is separate from the former G/F/T/H station-line demonstration. Use the current viewer or offline HTML for the latest geometry.

The selected route follows a hypothetical 100 -> 140 -> 100 m height profile. Its aircraft is a display model, enlarged and accelerated for visibility. This is neither real-flight footage nor an aircraft-performance simulation, and it does not demonstrate simultaneous use of every candidate.

The recording's snapshot had 4,448 ramps (2,138 at 60 m cruise and 2,310 at 140 m), with the overview limited to 100 displayed routes. The current smoothed dataset has 4,127 ramps; do not relabel the old video with current geometry claims. The 10% grade, 2 m horizontal envelope and 5 m building clearance are design assumptions. Actual AGL, aircraft capability, permissions, landing connections, weather, turns and simultaneous operation remain unverified. [Current evidence and counts](../../../docs/evidence/ROUTE_DECISIONS.md).

To record again from the repository root, install Chrome, Playwright's recording FFmpeg, and an MP4-conversion FFmpeg on PATH:

```powershell
npx playwright install ffmpeg
node app/scripts/record_tour.mjs
```

The script starts Vite when needed. Set `KURO_VIEWER_URL` to use an existing server, or `FFMPEG` to select a converter. Raw WebM, MP4, and an input-SHA-256 recording manifest are written to `factory/logs/video/`. Review a new recording before replacing the fixed-name MP4 in this directory. The historical station-line recorder is selected with `node app/scripts/record_tour.mjs --legacy`; it requires compatible historical input data.
