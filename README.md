# PokeDeck

App de PC (Windows e Linux) para o **Pokehunt**: suas contas do jogo num lugar só, com o tempo pro próximo nível e os recordes de XP/h por local já embutidos.

## Recursos

- **Contas:** até 4 contas, cada uma com o login separado (guardado só neste PC). Todas continuam caçando mesmo quando você está vendo outra ou com o app na bandeja.
- **Início:** um cartão por conta com nível, XP/h, XP que falta, tempo e horário do próximo nível, local da caçada e pokémon em campo. Mostra também se você está batendo o recorde daquele local.
- **Tempo pro próximo nível:** aparece no HUD do treinador dentro do jogo (⏱), nas abas e no Início.
- **Recordes de XP/h:** depois de 5 min caçando num local, guarda o maior XP/h e o pokémon em campo. Cada conta tem os seus. Aparece nos cartões da lista de caçadas, no painel da sessão e na aba Recordes (filtro por conta, busca, ordenação, exportar e importar).
- **Avisos do Windows:** subiu de nível, shiny capturado (só os das suas contas) e conta que saiu do jogo.
- **Bandeja e abrir com o Windows:** fechar a janela esconde na bandeja; dá para abrir escondido junto com o PC.
- **Por conta:** zoom, som ligado/desligado, recarregar, renomear e mudar a ordem.

## Desenvolvimento

```bash
npm install
npm start          # roda o app
npm run dist       # instalador e versão portátil para Windows em dist/
```

### Estrutura

| Arquivo | O que faz |
|---|---|
| `main.js` | Janela, bandeja, contas (uma sessão por conta), avisos e onde os recordes ficam |
| `game/game-preload.js` | Roda dentro do jogo: tempo pro próximo nível, recordes e a leitura para o Início |
| `game/overlay.css` | Visual das etiquetas dentro do jogo |
| `renderer/` | A tela do app |

O app só lê a tela do jogo e acrescenta etiquetas; ele nunca clica nem joga por você. Se o Pokehunt mudar a tela e algo sumir, os seletores ficam em `game/game-preload.js`.

Projeto independente, sem ligação com o Pokehunt. Licença MIT.
