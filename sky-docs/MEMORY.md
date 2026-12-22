# Project Memory

- Arazi yüksekliği CPU'da (`heightAt`) ve GPU'da (`cubicH`) aynı formülle okunur; birini değiştirirsen diğerini de değiştir.
- Kübik enterpolasyon uçurum kenarında taşıp sahte tepe yapıyordu; `cr` bu yüzden sınırlı.
- Arazi ya da pilot ayarı değişince uçuş çizgisi de değişir: kamera testleri (`test/director.test.ts`) bozulanı gösterir.
- Arazi kabartması yalnız görseldir ve yalnız içeri doğru iter: fizik ve kameralar `heightAt` kullanır, taşın içinde kalmazlar.
- Kabartma ve yakınlık geçişleri halka seviyesine değil konuma bağlı olmalı, yoksa clipmap halkaları arasında çatlak açılır.
- Gölge geçişinin shader'ı `uShadow` okumamalı; okursa GPU çizimi sessizce reddeder ve gölge kaybolur.
- Yarım çözünürlük geçişleri derinliği `texelFetch` ile okumalı; piksel kenarından okumak çizgi çizgi bozulma yapar.
