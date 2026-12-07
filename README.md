# LocalNotebook

[![GitHub](https://img.shields.io/badge/GitHub-qwqaqnqmq%2FLocalNotebook-indigo?logo=github)](https://github.com/qwqaqnqmq/LocalNotebook)

> Local-first academic study workbench for **Windows Desktop (Electron)** and **Android (Capacitor)** — combining PDF/Markdown reading, **Section-Level Static KV-Cache (up to 97% cache hit rate)**, **Agentic Book-Flipping RAG**, **Persistent Learning Memory**, **LaTeX-first Academic Typography**, and **Local CLI Agent Collaboration**.

## Highlights

- **Section-Level Static KV-Cache (`📌 锁节缓存`)**: Automatically parses textbook chapters & sections on import (PDF bookmark outlines + strict monotonic heading parser), locks a section or custom page range into an immutable prefix for **85%–97% Prefix KV-Cache hit rate** on DeepSeek / DashScope / Gemini / OpenAI-compatible APIs.
- **Cross-Chapter / Cross-Page / Cross-Book Supplement**: While a section is locked, mentioning another chapter, page number (`P.210`), or another textbook automatically appends targeted context at the end of the user turn without breaking the static KV-Cache.
- **Real API Token & Cache Telemetry**: Reads real `prompt_tokens`, `cached_tokens`, and `completion_tokens` via `stream_options.include_usage` and displays actual per-turn cost & cache hit rate.
- **PDF & Markdown Selection Quick Q&A**: Highlight any text or formula in PDF or Markdown documents to trigger one-click AI actions (`精讲推导`, `通俗解释`, `公式拆解`, `举一反三`, `中英精译`, `存笔记`, `加入考点`).
- **6× Concurrent PDF → LaTeX Markdown Converter**: Reconstructs textbook PDFs into clean LaTeX Markdown using text models in parallel and organizes outputs in a dedicated **MD 文档** shelf.
- **Dedicated AI MD Notes & Interactive User Guide**: Global sidebar views for browsing, searching, editing, and exporting all AI-generated Markdown notes, plus a built-in searchable feature guide.
- **LaTeX Academic Typography**: Offline-bundled `KaTeX_Main` (Computer Modern) + `Newsreader` paired with slender CJK serif fallbacks, with zero-token local LaTeX auto-fixing and KaTeX error-free rendering.
- **100% Local & Privacy-First**: All notebooks, full-text indexes, section maps, and learning memories live in local SQLite (`sql.js`) / IndexedDB — zero cloud lock-in, with optional LAN sync between Desktop and Android.

## Quick Start

### Prerequisites
- Node.js 20+
- (Optional for Android build) JDK 17 + Android SDK

### Development
```bash
npm install
npm run dev
```

### Build Desktop (Windows Portable)
```bash
npm run build:electron
npm run build:web
npx electron-builder --win portable
```

### Build Android APK
```bash
npm run build:web
npx cap sync android
cd android && ./gradlew assembleDebug
```

## License

MIT License — see [LICENSE](./LICENSE).
