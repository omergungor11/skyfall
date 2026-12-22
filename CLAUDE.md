# Skyfall

[1-2 cümle proje açıklaması]

- **GitHub**: [repo URL]

## Workspace

```
# CUSTOMIZE: proje dizin yapısı (apps/, packages/, portlar)
```

## Komutlar

```bash
# CUSTOMIZE: dev / build / typecheck / lint / test komutları
```

Bir işi bitmiş saymadan önce typecheck + lint + ilgili testler geçmeli.

## Conventions

- Commit: `feat|fix|refactor|docs|chore|test(scope): açıklama` — attribution satırı YOK
- Branch: `main` production-ready; feature işleri `feat/<kısa-açıklama>`
- Kod standartları → `sky-config/conventions.md`, teknolojiler → `sky-config/tech-stack.md`

## Proje durumu ve hafıza

- `sky-tasks/task-index.md` — phase'ler ve task listesi; task bitince durumunu güncelle
- `sky-tasks/phases/` — task detayları ve acceptance criteria
- `sky-docs/MEMORY.md` — gotcha'lar ve öğrenilen pattern'ler; keşfedince güncelle, eskiyeni sil
- `sky-docs/DECISIONS.md` — mimari kararlar (tarih + gerekçe)
- `sky-plans/` — uygulama planları

Session'a başlarken durumu `/cold-start` ile al; session'ı devrederken `handoff` skill'ini kullan.

## Büyük işler

Subagent'lar `.claude/agents/` altında (backend, frontend, database, devops, docs) — her birinin
scope dizini tanımında yazılı. Bağımsız işler paralel, bağımlılar sıralı gider. Çok adımlı bir
hedef için `/goal`, geniş çaplı paralel iş (çok modüllü feature, toplu review) için workflow
(`ultracode`) kullanılabilir.
