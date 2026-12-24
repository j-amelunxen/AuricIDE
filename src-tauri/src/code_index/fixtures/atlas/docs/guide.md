# Guide

Größe und Farbe: the file is `ui/StatusIcon.tsx`, and `StatusIcon()` is
called wherever a status is shown.

Messages leave through `client.send()`. The report is put together by
`tools.report.render_report`.
