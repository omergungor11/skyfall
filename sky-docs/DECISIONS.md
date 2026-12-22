# Architecture Decisions

## D-003: Uçuş baştan sona önceden hesaplanır (2026-12-22)
**Karar**: Simülasyon açılışta bir kez koşar, film kaydı oynatır.
**Gerekçe**: Kameralar pilotun gideceği yeri bilir; ağır çekim ve sarma bedava gelir.
**Etki**: Kullanıcı uçuşu yönetemez. Oynanabilir mod istenirse `simulate` adım adım çalışacak şekilde bölünmeli.

## D-002: Three.js yok, kendi WebGL2 motorumuz (2026-12-22)
**Gerekçe**: Projenin amacı buydu; tek sahne için gereken motor küçük.

## D-001: Oyun değil film (2026-12-22)
**Gerekçe**: İstek "izlemek". Serbest kameralar ek olarak var.
