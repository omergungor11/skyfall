# Project Memory

- Eksenler: x batı, z kuzey. Uçulan şerit (`STRIP`) metrede bir örnekli; dışı 4 m. Uçuş çizgisini şeridin dışına taşıma, kaya kabalaşır.
- Atlama noktası uçuşu taşımalı: ilk 130 m'de zemin en az 236 m düşmüyorsa pilot yamaca çarpar.
- Dik duvarda uzaktan yüzey normalini üçgenden alma; duvar dikey çizgi çizgi olur. Yumuşatılmış normal kullan.
- Kaynak dosya değişince Vite sayfayı yeniler ve betikler bir kez "Failed to fetch" yazar; ikinci yükleme çalışıyorsa hata değildir.

- Arazi yüksekliği CPU'da (`heightAt`) ve GPU'da (`cubicH`) aynı formülle okunur; birini değiştirirsen diğerini de değiştir.
- Kübik enterpolasyon uçurum kenarında taşıp sahte tepe yapıyordu; `cr` bu yüzden sınırlı.
- Arazi ya da pilot ayarı değişince uçuş çizgisi de değişir: kamera testleri (`test/director.test.ts`) bozulanı gösterir.
- Arazi kabartması yalnız görseldir ve yalnız içeri doğru iter: fizik ve kameralar `heightAt` kullanır, taşın içinde kalmazlar.
- Kabartma ve yakınlık geçişleri halka seviyesine değil konuma bağlı olmalı, yoksa clipmap halkaları arasında çatlak açılır.
- Gölge geçişinin shader'ı `uShadow` okumamalı; okursa GPU çizimi sessizce reddeder ve gölge kaybolur.
- Yarım çözünürlük geçişleri derinliği `texelFetch` ile okumalı; piksel kenarından okumak çizgi çizgi bozulma yapar.
- Malzemeler alfa kanalına "bu pikselin ne kadarı doğrudan güneş" yazar (`sunShare`); ekran gölgesi yalnız o payı siler. Yeni malzeme eklerken alfayı 1 bırakma.
- `perf` sonucu makine yüküne çok duyarlı: önce `uptime` bak, eski sürümle dönüşümlü ölç.
- Harita düzleminden (xz) okunan gürültüyle dik duvarda desen bükme: aşağı uzar, zikzak olur. Duvar boyunca (x+z, y) oku.
- Dik duvar haritada 1-2 örnek genişliktedir; "çevresi düz mü" sorusunu bake'ten değil çizilen yüzeyin normalinden (`cross(gX,gY)`) sor.
- Birkaç hücreden ince mesh kabartması sivri piramitlere katlanır; ince ayrıntı fragment shader'a.
- Katman deseni yumuşak eğimde kontur çizgisi gibi görünür, dikliğe bağla.
- Bulut kapsaması yalnız `CLOUDCOVER` içinde değişir; bulut ve yerdeki gölgesi oradan okur.
- `uTime`'ı yüzeyde değişen bir hızla çarpma, doku çizgi çizgi kayar.
- Fragment shader'larda `texture` ve `textureGrad` makrodur, TAA'nın mip kaydırmasını taşır (`gl.ts`); `textureLod` taşımaz.
- Kendi başına hareket eden şey `Hero.drawVelocity`'ye hız yazmazsa TAA'da arkasında iz bırakır.
- Ekran gölgesinin eşikleri çizilen çözünürlüğe bağlıdır (`uCoarse`); unutulursa kar koyulaşır.
- İki sürümü aynı çözünürlükte değil aynı hızda karşılaştır: oyun yetişemeyince görüntüyü küçültüyor (`pnpm motion`).
- Duvar tepesinde bake eğimi (`F.y`) duvarı yarı düz sanır, çim ve foto oradan akar. Dikliği çizilen yüzeyden, yönü ve ışığı yumuşak normalden al; ~600 m'den sonra bırak, yoksa uzak zirvede kar kaybolur.
- Dik duvarda çizilen mesh ile `heightAt` metrelerce ayrışır: duvara oturan her şeyi çizilen mesh'e göre yerleştir.
- Kaya parçaları (`crags.ts`) duvarın rengini `LIMESTONE`'dan alır; duvarı değiştirirken oradan değiştir. Arazi ya da uçuş değişince yerleri de değişir, `test/crags.test.ts` korur.
- Arazi shader'ında çok `textureGrad` pahalıdır; duvar gürültüsünü `textureLod` ile oku.
