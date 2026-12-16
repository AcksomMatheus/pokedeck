# PokeDeck

App de PC (Windows e Linux) para o **Pokehunt**: suas contas do jogo num lugar só, com o tempo pro próximo nível e os recordes de XP/h por local já embutidos.

## Baixar

Pegue o **PokeDeck-Setup.exe** na [última versão](https://github.com/AcksomMatheus/pokedeck/releases/latest) e instale. O PokeDeck instalado se atualiza sozinho: quando sai uma versão nova, ele baixa em segundo plano e mostra uma faixa no topo com **Atualizar agora** (fecha, instala e abre de novo, com as contas logadas). Também tem o **PokeDeck-portatil**, que roda sem instalar, mas não se atualiza sozinho: ele só avisa que saiu versão nova.

## Recursos

- **Contas:** até 4 contas, cada uma com o login separado (guardado só neste PC). Todas continuam caçando mesmo quando você está vendo outra ou com o app na bandeja.
- **Início:** um cartão por conta com nível, XP/h, XP que falta, tempo e horário do próximo nível, local da caçada e pokémon em campo. Mostra também se você está batendo o recorde daquele local.
- **Tempo pro próximo nível:** aparece no HUD do treinador dentro do jogo (⏱), nas abas e no Início.
- **Recordes de XP/h:** depois de 5 min caçando num local, guarda o maior XP/h e o pokémon em campo. Cada conta tem os seus. Aparece nos cartões da lista de caçadas, no painel da sessão e na aba Recordes (filtro por conta, busca, ordenação, exportar e importar).
- **Shinys vistos e pegos:** cada cartão do Início mostra quantos shinys apareceram pra conta hoje (pela aba Sistema do chat, "Um X SHINY apareceu pro <nick>") e quantos ela pegou, e o total da semana. O Diário, o Bom dia e o Wrapped também mostram vistos x pegos e a taxa de captura.
- **Avisos do Windows:** subiu de nível, shiny capturado (só os das suas contas, pelo contador ✦ da sessão e pela aba Sistema do chat), conta sem ganhar XP, conta reaberta e conta que saiu do jogo.
- **Tela dividida:** todas as contas ao mesmo tempo, em dois jeitos: **Dividir tela** (todas do mesmo tamanho: 2 lado a lado, 3 ou 4 em grade) ou **Destaque** (a conta principal ★ grande e as outras empilhadas no canto; ⇱ põe outra no lugar grande). Botões Uma conta / Dividir tela / Destaque no canto das abas.
- **Conta principal (★):** fica sempre em primeiro e é a que abre selecionada. As outras abas mudam de ordem arrastando.
- **Diário:** horas logadas por conta (hoje, na semana e agora), XP, níveis ganhos, shinys e locais caçados, dia a dia (últimos 90 dias, em `diario.json`).
- **Bom dia:** quando você volta pro PC depois de pelo menos 3 h longe, o Início mostra o que cada conta fez nesse tempo: horas caçando, XP, níveis, shinys, locais e se alguma caiu e voltou. O botão ☀ Bom dia abre o último de novo.
- **Wrapped:** o resumo da semana ou do mês (no total ou por conta): horas, XP, níveis, shinys, local favorito, melhor recorde e o dia mais forte, num cartão que dá para salvar como PNG ou copiar e colar no Discord ou no WhatsApp.
- **Vigia:** avisa a conta que está caçando sem ganhar XP há X min, reabre sozinho a página que travou ou fechou e volta pro jogo quando a conexão cai ("Jogar grátis" → "Continuar").
- **🧹 Limpar memória:** limpa o cache e recarrega a conta sem perder o login (ela volta a caçar sozinha). Automático quando passa de um limite de memória ou a cada algumas horas, uma conta por vez (Ajustes › Economia).
- **🔋 Economia de energia:** por conta (botão 🔋) ou sozinha nas contas que estão no fundo (Ajustes). A página do jogo mostra só a Equipe, a Esta Sessão e a caçada, centralizadas num fundo escuro, sem o mapa e com o desenho do jogo bem mais lento. A caçada continua normal; desligando, tudo volta como estava.
- **Economia:** contas que não estão na tela ficam sem som e sem animações; dá para reabrir sozinha a conta que passar de X MB.
- **Atualização automática:** procura versão nova ao abrir e a cada 2 h (Ajustes › Procurar atualização).
- **Bandeja e abrir com o Windows:** fechar a janela esconde na bandeja; dá para abrir escondido junto com o PC.
- **Por conta:** zoom, som ligado/desligado, recarregar e renomear.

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

O app lê a tela do jogo e acrescenta etiquetas; ele não joga por você. O único clique é para voltar pro jogo quando a conexão cai ("Jogar grátis" e depois "Continuar", só no cartão do treinador daquela conta), e dá para desligar em Ajustes. Ele nunca digita senha. Se o Pokehunt mudar a tela e algo sumir, os seletores ficam em `game/game-preload.js`.

Projeto independente, sem ligação com o Pokehunt. Licença MIT.
