# Architecture Decisions

## D-008: Kumanda hızlandı, film aynı kaldı (2026-12-22)
**Karar**: Yatış ve burun tepkisi yaklaşık iki kat hızlı; kısa basış yarım, basılı tutma tam yatış. Ayarlar yalnız `input` verildiğinde geçerli, film otopilotu eski değerlerle uçar.
**Gerekçe**: Kullanıcı "daha hassas ama gerçekçi" istedi. Dönüş hâlâ kuvvetlerden doğar ve dönüşte yük artar.
**Etki**: Zaman geçmişi (TAA) hâlâ yok; kenarlar MSAA + tek karelik kenar geçişiyle yumuşar, titreşim deseni ekrana sabittir. Su, zemine serilmiş görsel şerittir, `heightAt` değişmez.

## D-007: Hem oyun hem film, aynı simülasyon (2026-12-22)
**Karar**: `createSim` tek adım ilerler. Film otopilotla baştan koşar (`simulate`), oyuncu aynı çekirdeği tuşlarla uçurur (`src/play/player.ts`). D-001'in yerine geçer, D-003 yalnız film için geçerli.
**Gerekçe**: Kullanıcı atlamayı, uçuşu ve paraşütü kendi yönetmek istedi.
**Etki**: Olmamış olay `NEVER` ile gösterilir. Oyuncu kamerası yalnız geçmişi bilir. Tulum dolmadan tuşların etkisi zayıf; yoksa ilk saniyelerde her tuş duvara çarptırıyor.

## D-006: Dağ gerçek ölçüm ve hava fotoğrafı (2026-12-22)
**Karar**: Üretilen arazi bırakıldı; Jungfrau'nun batı yamacı swisstopo ve Copernicus verisinden gelir, yakın plan dokuları Poly Haven taramaları.
**Gerekçe**: v0.2 görüntüsü beklentiyi karşılamadı; "varlık dosyası yok" kuralını kullanıcı istememişti.
**Etki**: İlk açılışta 22 MB iner. Kaynak notları zorunlu (`public/world/CREDITS.md`). Kar, seçilen "soğuk kuzey" havası için sonradan eklenir.

## D-005: Görsel yön "soğuk kuzey", kapalı kask (2026-12-22)
**Karar**: Koyu kaya, bol kar, soğuk ışık, kırmızı kıyafet. Kullanıcı üç yönün karşılaştırmasından seçti.

## D-004: Pilot SDF'ten bir kez üretilir, GPU'da skinning yapılır (2026-12-22)
**Gerekçe**: Omuz ve kalça doğal birleşir; CPU'da kare başına mesh kurmak üçgen sayısıyla ölçeklenmiyordu.
**Etki**: Kanatlar ayrı: vertex shader'da eklemlerden hesaplanır. Paraşüt de v0.4 ile GPU'ya taşındı.

## D-003: Uçuş baştan sona önceden hesaplanır (2026-12-22)
**Karar**: Simülasyon açılışta bir kez koşar, film kaydı oynatır.
**Gerekçe**: Kameralar pilotun gideceği yeri bilir; ağır çekim ve sarma bedava gelir.
**Etki**: Kullanıcı uçuşu yönetemez. Oynanabilir mod istenirse `simulate` adım adım çalışacak şekilde bölünmeli.

## D-002: Three.js yok, kendi WebGL2 motorumuz (2026-12-22)
**Gerekçe**: Projenin amacı buydu; tek sahne için gereken motor küçük.

## D-001: Oyun değil film (2026-12-22)
**Gerekçe**: İstek "izlemek". Serbest kameralar ek olarak var.
