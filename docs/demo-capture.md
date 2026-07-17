# Demo Capture State

## Final State

- Capture date: `2026-07-17`.
- Final PNG: absent.
- Final GIF: absent.
- README media markup: absent.
- Docker: not used.
- Temporary rendering frames: deleted.

Media preparation stopped before final raster rendering. No placeholder, staged
mock output, or unreviewed image remains in the repository.

## Verified Live Source

One local MCP stdio session completed successfully against the built server.
It initialized `world-bank-indicators` version `0.1.0`, called `tools/list`, and
received these five tools:

```text
find_countries
get_indicator_metadata
get_indicator_data
compare_countries
get_country_profile
```

The same session called `compare_countries` with `CAN`, `MEX`, and `USA` for
`NY.GDP.MKTP.CD`. The live World Bank Indicators API response was:

```text
CAN  2025   2319899772425.92
MEX  2025   1832641364775.52
USA  2025  30769700000000
```

Values are dated source observations and can be revised by the data provider.
No credentials, account details, private paths, or local environment values
appeared in the sanitized source transcript.

## Remaining Capture Step

After separate media approval, capture a fresh MCP session at 1200x675 showing
`tools/list` and one `compare_countries` call. Review every frame for private
data and verify dimensions, legibility, and live-output provenance before
adding either of these paths:

```text
docs/assets/world-bank-indicators-demo.gif
docs/assets/world-bank-indicators-result.png
```
