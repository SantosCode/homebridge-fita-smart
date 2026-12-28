# homebridge-fita-smart

Expõe a **Fita Smart** (Tuya categoria `dd`, AMBILHITH 2.0 — marcada como não
suportada pelo homebridge-tuya) no app Casa como lâmpada com **liga/desliga,
brilho e cor (matiz/saturação)**, via datapoints customizados do thing-model
(`Strip_power`, `RGB_value`, `Strip_Brightness`, `machine_mode=color_mode`).

É um plugin de **acessório** (não plataforma): entra na ponte principal do
Homebridge, que já está pareada — **não precisa parear nada novo no Casa**;
o acessório aparece sozinho após reiniciar o Homebridge.

## Instalação no Pi (192.168.31.114)

Opção A — terminal SSH no Pi:
```bash
# copiar esta pasta p/ o Pi (scp a partir do Mac) e então:
cd /var/lib/homebridge
npm install /caminho/para/fita-smart-homebridge
```
Opção B — UI do Homebridge (https://192.168.31.114): Plugins → instalar a
partir de arquivo/pasta local, se a versão da UI oferecer; senão, opção A.

## Configuração

Na UI: Plugins → homebridge-fita-smart → Configurações, preencher:
- Nome: `Fita Smart`
- Device ID: `eb49c983bcd72f7128b59j`
- Access ID / Access Secret: o par do projeto Tuya "Muse" (o mesmo do
  conector; digitar direto na UI, nunca no chat)
- Endpoint: `https://openapi.tuyaus.com`

Equivalente em `config.json` (bloco `accessories`):
```json
{
  "accessory": "FitaSmart",
  "name": "Fita Smart",
  "deviceId": "eb49c983bcd72f7128b59j",
  "accessId": "<digitar na UI>",
  "accessSecret": "<digitar na UI>",
  "endpoint": "https://openapi.tuyaus.com",
  "pollSeconds": 30
}
```

Reiniciar o Homebridge. A Fita Smart aparece no Casa (provavelmente no cômodo
padrão — arrastar p/ Entrada/Sala). Testar: ligar, mudar cor e brilho pelo Casa
e confirmar fisicamente; o estado também é relido a cada 30 s (mudanças pelo
app Tuya/Painel da Casa refletem no Casa).

## Notas
- Cor: HomeKit manda Hue+Saturation separados; o plugin agrupa (300 ms) e
  envia `machine_mode=color_mode` + `RGB_value` hex — mesma sequência provada
  em 25/12/2026 (azul `0000ff` confirmado fisicamente).
- Brilho mapeia 1–100 direto (`Strip_Brightness`).
- Não toca calibração (`hled_num`, `vled_num`, etc.).
- Validado em 28/12/2026 fora do Pi: leitura ao vivo (desligada, `0000ff`,
  brilho 1, `color_mode`) e issue inofensivo `Strip_power=false` aceito.
