# Architecture Decisions

## D-006: Dağ gerçek ölçüm ve hava fotoğrafı (2026-12-22)
**Karar**: Üretilen arazi bırakıldı; Jungfrau'nun batı yamacı swisstopo ve Copernicus verisinden gelir, yakın plan dokuları Poly Haven taramaları.
**Gerekçe**: v0.2 görüntüsü beklentiyi karşılamadı; "varlık dosyası yok" kuralını kullanıcı istememişti.
**Etki**: İlk açılışta 22 MB iner. Kaynak notları zorunlu (`public/world/CREDITS.md`). Kar, seçilen "soğuk kuzey" havası için sonradan eklenir.

## D-005: Görsel yön "soğuk kuzey", kapalı kask (2026-12-22)
**Karar**: Koyu kaya, bol kar, soğuk ışık, kırmızı kıyafet. Kullanıcı üç yönün karşılaştırmasından seçti.

## D-004: Pilot SDF'ten bir kez üretilir, GPU'da skinning yapılır (2026-12-22)
**Gerekçe**: Omuz ve kalça doğal birleşir; CPU'da kare başına mesh kurmak üçgen sayısıyla ölçeklenmiyordu.
**Etki**: Kanatlar ayrı: vertex shader'da eklemlerden hesaplanır. Paraşüt hâlâ CPU'da.

## D-003: Uçuş baştan sona önceden hesaplanır (2026-12-22)
**Karar**: Simülasyon açılışta bir kez koşar, film kaydı oynatır.
**Gerekçe**: Kameralar pilotun gideceği yeri bilir; ağır çekim ve sarma bedava gelir.
**Etki**: Kullanıcı uçuşu yönetemez. Oynanabilir mod istenirse `simulate` adım adım çalışacak şekilde bölünmeli.

## D-002: Three.js yok, kendi WebGL2 motorumuz (2026-12-22)
**Gerekçe**: Projenin amacı buydu; tek sahne için gereken motor küçük.

## D-001: Oyun değil film (2026-12-22)
**Gerekçe**: İstek "izlemek". Serbest kameralar ek olarak var.
