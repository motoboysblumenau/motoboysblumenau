# Sistema Motoboys Blumenau — App, Rastreio e Admin

Tudo conectado ao Firebase `motoboys-blumenau-aa9b0` (plano Spark, gratuito).

| Parte | Onde fica | Endereço |
|---|---|---|
| App Android (APK) | `_android/` (telas em `_source/web/app`) | `_android/Motoboys-Blumenau.apk` |
| Rastreio do cliente | `_source/web/rastreio` → gera `/rastreio/` | https://www.motoboysblumenau.com.br/rastreio/?c=CODIGO |
| Painel admin | `_source/web/admin` → gera `/admin/` | https://www.motoboysblumenau.com.br/admin/ |
| Código compartilhado | `_source/web/shared` | mapa, rotas, etapas, Firebase |

Pastas que começam com `_` não são publicadas pelo GitHub Pages.
As páginas antigas do site (início, orçamento, cadastro) continuam vindo do bundle já existente em `assets/`.

## Fluxo de uma entrega

1. **Entrada**: orçamento do site (aba *Novos* no app) **ou** entrega manual (botão *+ Nova entrega* no app ou no admin).
2. **Gerar rota**: calcula a rota (OSRM) e cria o link de rastreio com um código aleatório.
3. Etapas no app, com o botão grande:
   `Rota gerada → Indo para a coleta → Na coleta → (📷 foto) Indo para a entrega → No destino → (📷 foto) Entregue`
4. **Abrir GPS** leva até a coleta nas primeiras etapas e até a entrega depois da coleta (Google Maps ou Waze, escolha em *Ajustes*).
5. **Enviar rastreio ao cliente** abre o WhatsApp do cliente com o link pronto.
6. Durante a entrega o APK envia a posição a cada ~10 s (serviço em primeiro plano, funciona com a tela desligada).

## Aba Fixo (extras em restaurante) — `web/app/fixo/`

- Entrar no fixo: nome do restaurante + "precisa devolver a comanda?".
- **Foto da comanda** → leitor de texto do Google (ML Kit via Play Services, no celular) → `parse.js` acha rua, número, bairro, complemento, total, dinheiro/cartão/pago e troco → tela de conferência.
- Pagamento: maquininha (valor), dinheiro (valor + troco para) ou já pago.
- **Sair para entregar**: testa todas as ordens (até 8 pedidos) com tempos reais de moto (OSRM) e escolhe o menor tempo total incluindo a volta; começa pela mais perta. Dá para trocar a ordem com as setas.
- Abrir GPS usa o endereço escrito (Google Maps/Waze acham o número melhor que o OpenStreetMap).
- Aviso de chegada: notificação de alarme do Android (funciona com o Maps aberto). Se o mapa tem o número → avisa a ~120 m da casa; se não → avisa ao **entrar na rua** do cliente.
- Ao entregar a última: GPS automático de volta ao ponto onde a foto da comanda foi tirada (o restaurante) + resumo de dinheiro/maquininha/comandas a devolver.
- Tudo fica só no celular (localStorage), não usa o Firebase.

## Dados no Firestore

- `deliveries/{protocolo}` — dados completos (somente admin / celular aprovado). Campos novos: `stage`, `stageTimes`, `trackingToken`, `routeGeometry`, `photos`. O campo antigo `status` continua sendo atualizado (Novo / Em andamento / Finalizado / Cancelado).
- `tracking/{codigo}` — dados públicos do rastreio (sem telefone/preço) + `courier` (posição ao vivo).
- `tracking/{codigo}/photos/{coleta|entrega}` — fotos comprimidas (JPEG base64, < 700 KB). O plano Spark não tem Storage.
- `appDevices/{uid}` — celulares com o APK. Login anônimo + aprovação única em *Admin → Aparelhos*.

## Regras de segurança (publicadas em 18/12/2026)

- Admin = conta `motoboysblumenau@gmail.com` **ou** celular aprovado em `appDevices`.
- Login anônimo não ganha mais acesso a nada que exigia "usuário logado" (`isSignedIn()`).
- Removida a leitura pública de `deliveries` pelo protocolo de 4 dígitos (expunha telefone e endereço de qualquer pedido).
- O histórico de versões das regras fica no console do Firebase (Firestore → Regras).

## Como gerar de novo

Ferramentas em `D:\dev-tools` (JDK 17, Android SDK, Gradle, Git).

```powershell
npm install --prefix _source          # só na primeira vez
npm run build:site --prefix _source   # gera /admin, /rastreio e /v2
powershell -ExecutionPolicy Bypass -File _android\build-apk.ps1   # gera o APK
```

Prévia local do site completo: `node _source/scripts/serve-root.mjs` → http://127.0.0.1:5190

## Serviços gratuitos usados

- Mapa: OpenFreeMap (tiles do OpenStreetMap) com MapLibre — sem chave.
- Rotas: OSRM público (`router.project-osrm.org`).
- Endereços: Nominatim (OpenStreetMap).
