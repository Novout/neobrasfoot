<script setup lang="ts">
import { computed } from 'vue'
import { orderLine } from '../data/feet'
import { clockLabel } from '../data/stoppage'
import { playingPosition, POSITION_ORDER } from '../data/tactics'
import { useGameStore } from '../stores/game'
import { useMatchStore } from '../stores/match'
import type { LiveMatch, MatchEvent, MatchEventType, Player, Position } from '../types/game'
import { clamp, createRng, hashString } from '../utils/random'

/**
 * Campo ao vivo do jogo principal: os 22 em campo, nas linhas da formação, avançando quando o time ataca e
 * recuando quando defende. O simulador só decide gols, cartões e lesões; o "lance" de cada minuto é uma
 * encenação sorteada (sempre igual para o mesmo minuto) pesando ataque contra defesa. Os eventos reais
 * do minuto mandam na cena: gol leva a bola para a rede, cartão e lesão marcam o jogador.
 */
const props = defineProps<{ match: LiveMatch }>()

const game = useGameStore()
const live = useMatchStore()

// Campo em metros (105 x 68): o mandante ataca da esquerda para a direita.
const L = 105
const W = 68

/** Profundidade de cada linha no próprio campo (0 = a própria linha de fundo, 1 = a do adversário), no pontapé inicial. */
const BASE_DEPTH: Record<Position, number> = { GOL: 0.035, DEF: 0.2, MEI: 0.36, ATA: 0.46 }
/** Limites de cada linha: até onde sobe no ataque e até onde recua na defesa. */
const DEPTH_RANGE: Record<Position, [number, number]> = { GOL: [0.02, 0.12], DEF: [0.07, 0.6], MEI: [0.14, 0.78], ATA: [0.22, 0.93] }

const EVENT_ICONS: Record<MatchEventType, string> = { gol: '⚽', amarelo: '🟨', vermelho: '🟥', lesao: '🩹', sub: '🔄', 'penalti-perdido': '❌' }

type Side = 'home' | 'away'

interface Dot {
  id: string
  side: Side
  x: number
  y: number
  label: string
  name: string
  keeper: boolean
}

function hexToRgb(hex: string) {
  const h = hex.replace('#', '')
  const full = h.length === 3 ? [...h].map((c) => c + c).join('') : h.padEnd(6, '0')
  const n = parseInt(full.slice(0, 6), 16) || 0
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255] as const
}
const distance = (a: string, b: string) => {
  const [r1, g1, b1] = hexToRgb(a)
  const [r2, g2, b2] = hexToRgb(b)
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2)
}
/** Número legível sobre a camisa: preto em cores claras, branco nas escuras. */
const ink = (hex: string) => {
  const [r, g, b] = hexToRgb(hex)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 150 ? '#111' : '#fff'
}

const home = computed(() => game.getTeam(props.match.homeId))
const away = computed(() => game.getTeam(props.match.awayId))

/** Camisas: o visitante usa a segunda cor quando a principal se confunde com a do mandante. */
const kits = computed(() => {
  const homeColor = home.value?.primaryColor ?? '#2563eb'
  const awayPrimary = away.value?.primaryColor ?? '#dc2626'
  const awaySecondary = away.value?.secondaryColor ?? '#f5f5f5'
  const awayColor = distance(homeColor, awayPrimary) < 90 && distance(homeColor, awaySecondary) > distance(homeColor, awayPrimary) ? awaySecondary : awayPrimary
  return {
    home: { fill: homeColor, ink: ink(homeColor), keeper: '#f59e0b' },
    away: { fill: awayColor, ink: ink(awayColor), keeper: '#a855f7' },
  }
})

/** Eventos do minuto que está na tela (o último manda na cena). */
const frameEvents = computed<MatchEvent[]>(() =>
  props.match.events.filter((e) => e.minute === live.minute && (e.extra ?? 0) === live.extra),
)
const sceneEvent = computed(() => frameEvents.value.at(-1) ?? null)

/** Jogo parado no meio-campo: antes de começar, no intervalo, no fim ou nos pênaltis. */
const atKickoff = computed(() => live.minute === 0 || live.halftime || live.isFinished || !!live.shootout)

const sideOf = (teamId: string): Side => (teamId === props.match.homeId ? 'home' : 'away')
const other = (s: Side): Side => (s === 'home' ? 'away' : 'home')

/** Lance do minuto: quem ataca, até onde a bola chegou (0 a 1, no sentido do ataque) e quem está com ela. */
const scene = computed(() => {
  const m = props.match
  const rng = createRng(hashString(`${m.id}:${live.period}:${live.minute}:${live.extra}`))
  if (atKickoff.value) return { attacker: null as Side | null, depth: 0.5, carrierId: null as string | null, goal: false, rng }
  const e = sceneEvent.value
  if (e?.type === 'gol') return { attacker: sideOf(e.teamId), depth: 1, carrierId: e.playerId ?? null, goal: true, rng }
  if (e?.type === 'penalti-perdido') return { attacker: sideOf(e.teamId), depth: 0.89, carrierId: e.playerId ?? null, goal: false, rng }
  if (e?.type === 'amarelo' || e?.type === 'vermelho') {
    // Falta: quem levou o cartão estava defendendo.
    return { attacker: other(sideOf(e.teamId)), depth: 0.35 + rng.next() * 0.4, carrierId: null, goal: false, rng }
  }
  // Sem evento: o time mais forte no ataque (contra a defesa do outro) fica mais com a bola e chega mais perto do gol.
  const homePush = m.homeAttack / Math.max(1, m.awayDefense)
  const awayPush = m.awayAttack / Math.max(1, m.homeDefense)
  const attacker: Side = rng.next() < homePush / (homePush + awayPush) ? 'home' : 'away'
  const push = attacker === 'home' ? homePush : awayPush
  const depth = clamp(0.18 + rng.next() * 0.62 * clamp(push, 0.75, 1.3), 0.15, 0.88)
  return { attacker, depth, carrierId: null, goal: false, rng }
})

/** Posição em campo de um jogador, pela profundidade no sentido do ataque do time e pela faixa lateral. */
function toPitch(side: Side, depth: number, lane: number) {
  const x = side === 'home' ? depth * L : L - depth * L
  // Faixa 0 = esquerda de quem ataca: em cima para o mandante (ataca para a direita), embaixo para o visitante.
  const y = side === 'home' ? lane * W : W - lane * W
  return { x, y }
}

const dots = computed<Dot[]>(() => {
  const { attacker, depth, rng } = scene.value
  const list: Dot[] = []
  for (const side of ['home', 'away'] as const) {
    const teamId = side === 'home' ? props.match.homeId : props.match.awayId
    const onPitch = live.lineups[teamId] ?? []
    // Quanto o bloco se desloca: sobe atacando, recua defendendo (profundidade da bola no sentido deste time).
    const ballDepth = attacker === null ? 0.5 : attacker === side ? depth : 1 - depth
    const shift = attacker === null ? 0 : attacker === side ? (ballDepth - 0.5) * 0.6 : (ballDepth - 0.5) * 0.5
    // A bola puxa o time para o lado dela.
    const ballLane = attacker === null ? 0.5 : 0.2 + rng.next() * 0.6
    for (const pos of POSITION_ORDER) {
      const line = orderLine(onPitch.filter((p) => playingPosition(p) === pos))
      line.forEach((p, i) => {
        const [min, max] = DEPTH_RANGE[pos]
        const jitter = attacker === null ? 0 : (rng.next() - 0.5) * 0.04
        const lineDepth = pos === 'GOL' ? BASE_DEPTH.GOL + Math.max(0, shift) * 0.15 : BASE_DEPTH[pos] + shift + jitter
        const baseLane = pos === 'GOL' ? 0.5 : (i + 1) / (line.length + 1)
        const lane = attacker === null || pos === 'GOL' ? baseLane : baseLane + (ballLane - baseLane) * 0.18 + (rng.next() - 0.5) * 0.05
        const { x, y } = toPitch(side, clamp(lineDepth, min, max), clamp(lane, 0.05, 0.95))
        list.push({ id: p.id, side, x, y, label: shirtLabel(p), name: p.name, keeper: pos === 'GOL' })
      })
    }
  }
  return list
})

function shirtLabel(p: Player) {
  return p.number !== undefined ? String(p.number) : p.name.slice(0, 1)
}

/** Quem conduz a bola no lance (e onde ela está). */
const ball = computed(() => {
  const { attacker, depth, carrierId, goal, rng } = scene.value
  if (!attacker) return { x: L / 2, y: W / 2, carrierId: null as string | null }
  const team = dots.value.filter((d) => d.side === attacker && !d.keeper)
  // Conduz a bola quem está na faixa do lance: defensores na saída, meias no meio, atacantes perto do gol.
  const wanted: Position = depth < 0.3 ? 'DEF' : depth < 0.62 ? 'MEI' : 'ATA'
  const teamId = attacker === 'home' ? props.match.homeId : props.match.awayId
  const inLine = team.filter((d) => {
    const p = (live.lineups[teamId] ?? []).find((x) => x.id === d.id)
    return p && playingPosition(p) === wanted
  })
  const carrier = team.find((d) => d.id === carrierId) ?? rng.pick(inLine.length ? inLine : team.length ? team : [null])
  if (!carrier) return { x: L / 2, y: W / 2, carrierId: null as string | null, carrierAt: null }
  const dir = attacker === 'home' ? 1 : -1
  if (goal) {
    // Artilheiro dentro da área e a bola na rede, um pouco para o lado de onde ele chutou.
    const at = { x: attacker === 'home' ? L - 9 : 9, y: clamp(W / 2 + (carrier.y - W / 2) * 0.3, 22, 46) }
    return { x: attacker === 'home' ? L + 0.8 : -0.8, y: clamp(W / 2 + (at.y - W / 2) * 0.12, W / 2 - 3, W / 2 + 3), carrierId: carrier.id, carrierAt: at }
  }
  // Quem conduz vai até a altura do lance, na faixa em que já estava (puxada para dentro perto da área).
  const lane = depth > 0.8 ? W / 2 + (carrier.y - W / 2) * 0.6 : carrier.y
  const at = { x: toPitch(attacker, depth, 0).x, y: lane }
  return { x: at.x + dir * 1.6, y: at.y + 0.8, carrierId: carrier.id, carrierAt: at }
})

/** Quem está com a bola sai da linha dele e vai até o lance. */
const placedDots = computed(() => {
  const { carrierId, carrierAt } = ball.value
  if (!carrierId || !carrierAt) return dots.value
  return dots.value.map((d) => (d.id === carrierId ? { ...d, ...carrierAt } : d))
})

/** Marcas sobre os jogadores envolvidos nos eventos do minuto. */
const markers = computed(() => {
  const byId = new Map(placedDots.value.map((d) => [d.id, d]))
  return frameEvents.value.flatMap((e, i) => {
    const d = e.playerId ? byId.get(e.playerId) : undefined
    return d ? [{ key: `${e.type}-${i}`, x: d.x, y: d.y - 3.6, icon: EVENT_ICONS[e.type] }] : []
  })
})

/** Minutos em que a faixa do último lance continua na tela. */
const BANNER_MINUTES = 3

/**
 * Faixa sobre o campo com o último lance (aparece também para quem já saiu de campo, como o expulso).
 * Fica alguns minutos de jogo, para dar tempo de ler mesmo na velocidade mais alta.
 */
const banner = computed(() => {
  const e = props.match.events.at(-1)
  if (!e || atKickoff.value) return null
  const elapsed = live.minute + live.extra - (e.minute + (e.extra ?? 0))
  if (elapsed < 0 || elapsed >= BANNER_MINUTES) return null
  const team = game.getTeam(e.teamId)?.shortName ?? ''
  const text: Record<MatchEventType, string> = {
    gol: e.penalty ? 'GOL DE PÊNALTI!' : 'GOL!',
    amarelo: 'Cartão amarelo',
    vermelho: e.secondYellow ? 'Expulso (2º amarelo)' : 'Expulso',
    lesao: 'Lesão',
    sub: 'Substituição',
    'penalti-perdido': 'Pênalti perdido',
  }
  return { key: `${e.minute}-${e.extra ?? 0}-${e.type}`, type: e.type, icon: EVENT_ICONS[e.type], title: text[e.type], detail: `${clockLabel(e.minute, e.extra)} ${e.playerName} · ${team}` }
})

/** Duração da animação: acompanha a velocidade da partida (cada minuto é um passo). */
const moveMs = computed(() => Math.max(70, Math.round(live.tickMs * 0.9)))

const attackLabel = computed(() => {
  const a = scene.value.attacker
  if (!a) return null
  return a === 'home' ? `${home.value?.shortName ?? ''} ataca →` : `← ${away.value?.shortName ?? ''} ataca`
})
</script>

<template>
  <div class="live-pitch" :style="{ '--move-ms': `${moveMs}ms` }">
    <svg :viewBox="`-3 -3 ${L + 6} ${W + 6}`" role="img" :aria-label="`Campo ao vivo: ${home?.name} x ${away?.name}`">
      <!-- Gramado listrado -->
      <rect x="-3" y="-3" :width="L + 6" :height="W + 6" class="grass" />
      <rect v-for="i in 7" :key="i" :x="(i - 1) * 15" y="0" width="7.5" :height="W" class="stripe" />
      <!-- Marcações -->
      <g class="lines">
        <rect x="0" y="0" :width="L" :height="W" />
        <line :x1="L / 2" y1="0" :x2="L / 2" :y2="W" />
        <circle :cx="L / 2" :cy="W / 2" r="9.15" />
        <circle :cx="L / 2" :cy="W / 2" r="0.4" class="spot" />
        <rect x="0" :y="W / 2 - 20.15" width="16.5" height="40.3" />
        <rect :x="L - 16.5" :y="W / 2 - 20.15" width="16.5" height="40.3" />
        <rect x="0" :y="W / 2 - 9.15" width="5.5" height="18.3" />
        <rect :x="L - 5.5" :y="W / 2 - 9.15" width="5.5" height="18.3" />
        <circle cx="11" :cy="W / 2" r="0.4" class="spot" />
        <circle :cx="L - 11" :cy="W / 2" r="0.4" class="spot" />
        <rect x="-1.6" :y="W / 2 - 3.66" width="1.6" height="7.32" class="goal" />
        <rect :x="L" :y="W / 2 - 3.66" width="1.6" height="7.32" class="goal" />
      </g>

      <!-- Jogadores: cada um desliza até a posição do lance do minuto. -->
      <g
        v-for="d in placedDots"
        :key="d.id"
        class="player"
        :class="{ 'player--ball': d.id === ball.carrierId }"
        :style="{ transform: `translate(${d.x}px, ${d.y}px)` }"
      >
        <title>{{ d.name }}</title>
        <circle r="2" :fill="d.keeper ? kits[d.side].keeper : kits[d.side].fill" class="shirt" />
        <text y="0.7" :fill="d.keeper ? '#111' : kits[d.side].ink">{{ d.label }}</text>
      </g>

      <g class="ball" :style="{ transform: `translate(${ball.x}px, ${ball.y}px)` }">
        <circle r="0.85" />
      </g>

      <g v-for="mk in markers" :key="mk.key" class="marker" :style="{ transform: `translate(${mk.x}px, ${mk.y}px)` }">
        <text>{{ mk.icon }}</text>
      </g>
    </svg>

    <div class="live-pitch__top">
      <span class="team-tag" :style="{ background: kits.home.fill, color: kits.home.ink }">{{ home?.shortName }}</span>
      <span v-if="attackLabel" class="attack">{{ attackLabel }}</span>
      <span v-else class="attack muted">{{ live.halftime ? 'Intervalo' : live.isFinished ? 'Fim de jogo' : 'Pontapé inicial' }}</span>
      <span class="team-tag" :style="{ background: kits.away.fill, color: kits.away.ink }">{{ away?.shortName }}</span>
    </div>

    <Transition name="banner">
      <div v-if="banner" :key="banner.key" class="banner" :class="`banner--${banner.type}`">
        <strong>{{ banner.icon }} {{ banner.title }}</strong>
        <small>{{ banner.detail }}</small>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.live-pitch {
  position: relative;
  border-radius: 8px;
  overflow: hidden;
  background: #14532d;
}
svg {
  display: block;
  width: 100%;
  height: auto;
}
.grass {
  fill: #166534;
}
.stripe {
  fill: rgba(255, 255, 255, 0.035);
}
.lines {
  fill: none;
  stroke: rgba(255, 255, 255, 0.7);
  stroke-width: 0.3;
}
.lines .spot {
  fill: rgba(255, 255, 255, 0.8);
  stroke: none;
}
.lines .goal {
  fill: rgba(255, 255, 255, 0.25);
}
.player,
.ball,
.marker {
  transition: transform var(--move-ms) ease-in-out;
}
.shirt {
  stroke: rgba(0, 0, 0, 0.55);
  stroke-width: 0.3;
}
.player--ball .shirt {
  stroke: #fef08a;
  stroke-width: 0.55;
}
.player text {
  font-size: 2px;
  font-weight: 800;
  text-anchor: middle;
  pointer-events: none;
}
.ball circle {
  fill: #fff;
  stroke: #111;
  stroke-width: 0.25;
}
.marker text {
  font-size: 3px;
  text-anchor: middle;
  animation: pop 0.5s ease-out;
}
@keyframes pop {
  from {
    opacity: 0;
    transform: translateY(1.5px) scale(0.6);
  }
}
.live-pitch__top {
  position: absolute;
  top: 0.35rem;
  left: 0.5rem;
  right: 0.5rem;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  pointer-events: none;
  font-size: 0.72rem;
}
.team-tag {
  padding: 0.05rem 0.4rem;
  border-radius: 4px;
  font-weight: 700;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.5);
}
.attack {
  padding: 0.05rem 0.45rem;
  border-radius: 4px;
  background: rgba(0, 0, 0, 0.45);
  color: #fff;
  font-weight: 600;
}
.banner {
  position: absolute;
  left: 50%;
  bottom: 0.5rem;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  align-items: center;
  max-width: 90%;
  padding: 0.25rem 0.8rem;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.72);
  color: #fff;
  text-align: center;
  pointer-events: none;
  border-bottom: 3px solid var(--border);
}
.banner strong {
  font-size: 0.85rem;
}
.banner small {
  font-size: 0.7rem;
  opacity: 0.85;
}
.banner--gol {
  border-bottom-color: var(--good);
}
.banner--gol strong {
  font-size: 1.1rem;
  color: #bbf7d0;
}
.banner--amarelo {
  border-bottom-color: var(--warn);
}
.banner--vermelho,
.banner--penalti-perdido {
  border-bottom-color: var(--bad);
}
.banner--lesao {
  border-bottom-color: #f97316;
}
.banner--sub {
  border-bottom-color: #60a5fa;
}
.banner-enter-active {
  transition: opacity 0.2s, transform 0.2s;
}
.banner-leave-active {
  transition: opacity 0.6s;
}
.banner-enter-from {
  opacity: 0;
  transform: translate(-50%, 6px);
}
.banner-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .player,
  .ball,
  .marker {
    transition: none;
  }
}
</style>
