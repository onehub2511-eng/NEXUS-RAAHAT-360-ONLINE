# NEXUS RAAHAT 360 — Release 1.2.4

## Changes
- Replaced the Command Centre schematic map with its own Leaflet map instance, independent of the Overview and full Map views. Added a map status indicator and explicit size invalidation after rendering/navigation.
- Corrected primary-button contrast in light and dark themes; strengthened muted/soft text colors; corrected architecture arrow direction; changed initial Open-Meteo status label to UNAVAILABLE rather than NOT CONFIGURED.
- Added Generate SitRep · Print/PDF. The report is assembled from currently loaded platform records and provider statuses, and includes a strong non-official / non-emergency disclaimer. Browser print dialog supports Save as PDF.
- Added optional click-to-place and drag-to-adjust incident location pin. The server validates coordinates within a broad India reference envelope. Coordinates are stored in SQLite; public responses round to two decimal places. Existing databases receive automatic nullable-column migrations.

## Verification
Run `npm run check` and `npm test` after `npm install` on Node.js >=22.13.0. The smoke test now verifies coordinate validation and public coordinate rounding.
