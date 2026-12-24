# Architecture Decisions

## D-016: Işık yöne bağlı, gölge iki haritada (2026-12-24)
**Karar**: Sabit `SKYLIGHT` yerine gökyüzünün kendi formülünden 9 katsayı (`gfx/skylight.ts`) ve zeminin geniş alan rengi; ağaç, kaya ve evlerin gölgesi 60 ve 300 m'lik iki haritadan (`scene/casts.ts`). Sabit yalnız yönü olmayan şeylerde (duman, serpinti) kaldı.
**Gerekçe**: Ekran gölgesi, gölgeyi yapan şey kadrajdan çıkınca siliniyordu; ağaçların gölge tarafı siyahtı.
**Etki**: 18 MB ekran belleği (Yüksek). Duvardan çıkan kaya parçaları (`crags`) haritada yok, onlar ekran gölgesinde kaldı.

## D-015: Rota saf veri, değişince sayfa yeniden açılır (2026-12-24)
**Karar**: Atlayış yeri, çizgi, hedef ve duvar dosyası `world/routes.ts`'te; `?route=` seçer. B'nin filmi yok, ormanı A'nınkiyle aynı.
**Gerekçe**: Duvarlar, taşlar ve gölgeler rotaya göre açılışta kurulur (D-012 ile aynı sebep). Ormanın yerleri A'nın inişine göre dosyada; bir ağaç eksilse arkasındakilerin hepsi kayar.
**Etki**: Her ziyarette yalnız seçilen rotanın duvarı iner. Seçim ekranının açılış görseli A'nındır, B'de kullanılmaz.

## D-014: Puan ve paylaşım tuş kaydından, sunucusuz (2026-12-24)
**Karar**: Koşu, 240 Hz adım numarasıyla girdi değişimleridir (`play/record.ts`); puan yalnız kayıttan hesaplanır. Bağlantı kaydı taşır, açan tarayıcı uçuşu yeniden simüle eder. Rekorlar `localStorage`'da; hayalet, saklanan duruşlardan uçar.
**Gerekçe**: Sunucu, hesap ve maliyet istenmedi. Chrome, Firefox ve WebKit aynı kaydı en çok 3e-12 m farkla uçuruyor.
**Etki**: Fizik, kapı, kaya ya da ağaç yeri değişirse eski bağlantılar başka yere iner: `record.ts` `VERSION` artırılmalı (`record.test.ts` yakalar).

## D-013: W ile A/D birlikte dönerek dalış yapar, kamera dönüşün dışına bakmaz (2026-12-23)
**Karar**: W basılıyken dönüşte pilot 22 derece daha fazla yatar ve dönmeye yetecek kaldırmayı korur (`flight.ts` `CARVE`). Oyuncu kameraları ileri yönü hesaplarken yatışı çıkarır; Chase dönüşün iç yanına kayar.
**Gerekçe**: Dalış kaldırmayı 0,2 g'ye indiriyordu, yatan gövdenin dönecek kuvveti kalmıyordu; iki kamera da dönüşün ilk saniyesinde ters yöne kayıyordu. Oyuncu bunu "tek tuşum çalışıyor" diye anlattı.
**Etki**: Tek başına W ve D v0.9'daki gibi (`test/turn.test.ts`). W+D'nin hızı v0.9'dakinden biraz düşük: sert dönüş sürükleme demek. Film değişmedi.

## D-012: Üç görüntü seviyesi tek tabloda, değişince sayfa yeniden açılır (2026-12-23)
**Karar**: `gfx/quality.ts` seviyeye bağlı her sayıyı tutar (`Q`). Seviyeyi ilk ziyarette kısa bir test (`gfx/level.ts`) ya da kullanıcı seçer. Uçuş, çarpışma ve ağaçların yeri seviyeye göre değişmez. Fotoğraflar ve bake'ler GPU'da sıkıştırılır; oyulmuş duvarlar ve ağaç yerleri dosyadan gelir (`walls.bin`, `wood.bin`), duvar dosyası yoksa tarayıcıda hesaplanır.
**Gerekçe**: Pikseli dokuzda bire indirmek ağır kareyi yalnız 1,5 kat hızlandırıyordu; yük ağaç, taş ve çizim çağrılarındaydı. Uçarken seviye değiştirmek bütün dokuları yeniden kurmak demekti.
**Etki**: Kareler gecikirse önce sahnenin çözünürlüğü düşer, yetmezse sonraki ziyaret bir alt seviyede başlar. Düşük'te duvar 2 m'lik yüzeyle çizilir, çarpışma 1 m'lik yüzeyde kalır. AVIF açamayan tarayıcı oyunu açamaz.

## D-011: Yakın duvarlar hacimden oyulur, oyuncu görünene çarpar (2026-12-23)
**Karar**: Uçuşa 120 m'den yakın duvarlar açılışta worker'larda hacimden oyulur (`world/cliff.ts`) ve arazi ızgarasının yerine çizilir. Oyuncu, çizilen üçgenlere çarpar (`play/hit.ts`, `play/walls.ts`); gövde sekiz küre, ağaç gövdesi silindirdir. Duvar yoksa `heightAt` geçerlidir.
**Gerekçe**: Yükseklik haritası çıkıntı ve basamak yapamıyor, duvarlar perde gibi katlanıyordu. Çarpışma `heightAt`'te kalsaydı oyuncu geri çekilmiş kayanın 5 m önünde görünmez duvara çarpardı.
**Etki**: Film uçuşu ve `heightAt` değişmedi (`test/pin.test.ts`). Worker'lar yüklenemezse oyun eski ızgarayla açılır. Açılış yarım ile bir saniye arası uzadı.

## D-010: Oyuncu kameraları ağırlıklı, etkiler kayıttan hesaplanır (2026-12-22)
**Karar**: Dalış (`play/dive.ts`) ve yakınlık (`play/near.ts`) kamerayı, sesi ve tozu kaydedilmiş uçuştan türetir; kareler arasında state tutmaz. Sıra: temel kamera, dalış, yakınlık, en son kayadan kaçınma. Dalış fiziği (toplanan vücut, daha az alan ve sürükleme) yalnız `input` varken geçerli.
**Gerekçe**: Hareket bulanıklığı bir önceki anı da sorar; gizli state kare hızına bağlı sıçrama yapardı. Film uçuşu `test/pin.test.ts` ile bit bit sabit.
**Etki**: Dalıştan sonra kazanılan yükseklik için sağlam kaynak yok (`aero.ts`: `wideArea`, `wideGain`). Film yeni pozu ve sesi alır, kameraları aynı kalır.

## D-009: Canlı görüntü TAA kullanır, film saf kalır (2026-12-22)
**Karar**: Oyunda ve canlı oynayan filmde kareler zaman içinde birikir (sahne eksende %75, çıktı tam). `seek`, `shots`, `pure` ve `render` geçmiş kullanmaz; video her kareyi 8 kaydırılmış çizimin ortalamasıyla alır.
**Gerekçe**: v0.5 tam çözünürlükte 60 kareyi tutturamayıp görüntüyü küçültüyordu. Aynı hızda ölçülünce TAA'nın hareketli karedeki hatası sahneye göre %33-62 daha az. Tam çözünürlüklü 4x MSAA hızlı sahnede hâlâ biraz daha iyi, ama o hıza yetişmiyor.
**Etki**: Canlı görüntü ile video birebir aynı değil. Kendi başına hareket eden her yeni şey hız geçişine (`Hero.drawVelocity`) yazmalı. Paraşüt ipleri en sonda ayrı çizilir. "Titreşim yarıya insin" ölçütü bırakıldı: kusursuz görüntü bile ona ulaşmıyor; ölçüt artık `pnpm motion`.

## D-008: Kumanda hızlandı, film aynı kaldı (2026-12-22)
**Karar**: Yatış ve burun tepkisi yaklaşık iki kat hızlı; kısa basış yarım, basılı tutma tam yatış. Ayarlar yalnız `input` verildiğinde geçerli, film otopilotu eski değerlerle uçar.
**Gerekçe**: Kullanıcı "daha hassas ama gerçekçi" istedi. Dönüş hâlâ kuvvetlerden doğar ve dönüşte yük artar.
**Etki**: Zaman geçmişi (TAA) bu sürümde yoktu (bkz. D-009); kenarlar MSAA + tek karelik kenar geçişiyle yumuşar, titreşim deseni ekrana sabittir. Su, zemine serilmiş görsel şerittir, `heightAt` değişmez.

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
