# Skyfall

Tarayıcıda çalışan, gerçek aerodinamikle hesaplanan sinematik wingsuit uçuşu. Runtime bağımlılığı yok.

- **GitHub**: https://github.com/omergungor11/skyfall (public)
- Her sürümde README'nin "Versions" bölümünü ve gerekiyorsa docs/ görsellerini güncelle, `vX.Y` tag'i at.

## Workspace

```
src/world     arazi üretimi (worker'da)      src/physics  uçuş simülasyonu
src/gfx       WebGL2 motoru, post            src/scene    arazi, pilot, ağaç, duman, bulut çizimi
src/play      oyuncu, dalış ve yakınlık hissi
src/film      planlar ve kameralar           src/audio    sentezlenen ses
scripts       map, fly, shots, play, render  out/         üretilmiş çıktı (git dışında)
```

## Komutlar

```bash
pnpm dev | pnpm build | pnpm typecheck | pnpm test
pnpm exec vite --port 4181 --strictPort   # shots / render / play bu portu bekler
pnpm exec tsx scripts/fly.ts              # uçuşu sayı olarak döker
```

İş bitmeden önce typecheck ve test geçmeli; görsel değişiklikte `pnpm shots` karelerine bak.

## Conventions

- Commit: `feat|fix|refactor|docs|chore|test(scope): açıklama`, attribution satırı YOK
- Kurallar `sky-config/`, kararlar `sky-docs/DECISIONS.md`, tuzaklar `sky-docs/MEMORY.md`, işler `sky-tasks/task-index.md`, grafik planı `sky-docs/GRAFIK.html`
