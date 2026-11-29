# NEXUS RAAHAT 360 · Release 1.2.5

## Changes
- Command Centre map is exclusively the independent live Leaflet map and is invalidated on view activation. If the Leaflet library is unavailable, the page reports the limitation rather than showing a schematic substitute.
- Improved light-mode muted and soft text contrast; primary buttons retain a dark teal background and white text in both themes. Weather source starts as CONNECTING. Architecture arrows now use a rightward arrow on desktop.
- Added a browser-location opt-in button to the optional incident pin selector. Geolocation is requested only after the reporter clicks the button.
- Added reviewer-only GeoJSON incident export. The export omits contact information and report descriptions, and does not fabricate geometry for reports without a pin.
- Added reviewer-only Audit Trail covering incident_events, resource_movements and task_events.
- Renamed the Command Centre action to Print SitRep.

## Privacy and security
- Reviewer API routes use the existing authenticated session middleware.
- Existing CSRF protection remains on write operations. New routes are read-only.
- Public incident coordinates remain rounded; GeoJSON exposes exact supplied pins only to an authenticated reviewer.
- No reporter names, phone numbers, email addresses or free-text descriptions are included in the GeoJSON export.
- No sample/demo records are seeded. Existing database and environment configuration are preserved.

## Verification
The release test suite is checked with `npm run check` and `npm test`. Install dependencies first using `npm install`.
