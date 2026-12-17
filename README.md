# Lawmate (오늘의 대법원 판례)

A calm, senior-friendly Korean-language Progressive Web App (PWA) for staying current on newly published Supreme Court of Korea (대법원) and Constitutional Court (헌법재판소) rulings and sharing key holdings in one tap.

## Highlights
- **Classic Legal Journal aesthetic:** Editorial Korean serif typography (`Noto Serif KR`), warm ivory paper light mode, low-glare charcoal dark mode, and 1-tap 3-step font size toggle (`기본` · `크게` · `아주 크게`).
- **Landmark-first curation:** Prioritizes **전원합의체 (En Banc)** rulings and practice-area filters (`전원합의체` · `민사` · `형사` · `행정` · `상사·조세` · `가사` · `내 판례함`).
- **1-Tap Share & Korean Audio Read-Aloud:** Copy or share executive-ready summaries (사건번호 + 선고일자 + 핵심 판결요지 + `law.go.kr` 원문 링크) and listen via Web Speech API (`ko-KR`).
- **100% Local & Offline-Ready:** `IndexedDB` personal precedent library (`내 판례함`) with folders, notes, offline search, JSON export/import backup, and Service Worker caching.
- **Static-Friendly `law.go.kr` Sync Pipeline:** Scheduled GitHub Actions job normalizes official National Law Information Center Open API XML into static JSON feeds (`public/feeds/latest.json`) without exposing API keys.

See `docs/architecture.md` and `docs/TESTING.md` for architecture and verification details.
