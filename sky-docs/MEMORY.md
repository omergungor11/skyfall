# Project Memory

- Arazi yüksekliği CPU'da (`heightAt`) ve GPU'da (`cubicH`) aynı formülle okunur; birini değiştirirsen diğerini de değiştir.
- Kübik enterpolasyon uçurum kenarında taşıp sahte tepe yapıyordu; `cr` bu yüzden sınırlı.
- Arazi ya da pilot ayarı değişince uçuş çizgisi de değişir: kamera testleri (`test/director.test.ts`) bozulanı gösterir.
