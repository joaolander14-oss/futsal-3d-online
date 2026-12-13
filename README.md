# Futsal 3D Online

Three.js + servidor proprio (Node + WebSocket). Ate 8 jogadores por sala (4x4), bots completam os times.

## Rodar
    npm install
    npm start        # ou de dois cliques em iniciar.bat
Abra http://localhost:3000 . Amigos na mesma rede usam o IP mostrado no console. Mesma "Sala" = mesma partida.

## Controles
Linha: WASD mover, Shift correr, J/clique chute (segure = forca), K/clique dir. passe, L cavadinha,
Z roleta, X elastico, C chapeu (dribles so com a bola), E desarme, Espaco carrinho.
Goleiro: Espaco mergulho, E agarrar, Z fechar angulo, L soco, K lancar com a mao, J chutao (maos so na area).
V camera, B mostrar ossos, H ajuda.

## Esqueleto
public/js/character.js: o modelo original e uma malha unica sem ossos; o jogo cria um esqueleto humano de 65 ossos
(quadril, coluna, pescoco, cabeca, olhos, clavicula, braco, antebraco, mao, 15 dedos por mao, coxa, canela, pe, antepe)
e calcula os pesos de pele automaticamente. Animacao procedural por osso.

## Creditos
Modelo "Roblox-Boy" por Roblox (https://sketchfab.com/Robloxs), CC-BY-4.0 - ver public/models/license.txt.
