# Code Conventions

- Birimler SI: metre, saniye, radyan. y yukarı, uçuş +x yönünde.
- Pilot eksenleri: x sağ, y sırt, z baş.
- GPU konumları kameraya göre verilir; dünya koordinatını doğrudan shader matrisine sokma.
- Kare, zamanın saf fonksiyonudur: önceki kareye bağlı state ekleme, yoksa sarma ve video işleme bozulur.
