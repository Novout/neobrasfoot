<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { orderLine } from '../data/feet'
import { clockLabel } from '../data/stoppage'
import { playingPosition, POSITION_ORDER } from '../data/tactics'
import { useGameStore } from '../stores/game'
import { useMatchStore } from '../stores/match'
import type { LiveMatch, MatchEvent, MatchEventType, Player, Position } from '../types/game'
import { clamp, createRng, hashString } from '../utils/random'

/**
 * Campo ao vivo do jogo principal: os 22 em campo, nas linhas da formação.
 *
 * O simulador decide gols, faltas, pênaltis, cartões e lesões; o resto é encenação sorteada (sempre igual para o
 * mesmo minuto), pesando ataque contra defesa. Cada minuto vira um lance:
 * - jogo corrido: quem ataca sobe em bloco atrás da bola (laterais apoiando pelos lados); quem defende fecha o
 *   espaço entre a bola e o próprio gol;
 * - falta (as do simulador): bola parada no lugar da falta; perto da área, barreira a 9,15 m e os altos na área;
 * - pênalti (os do simulador): bola na marca, goleiro na linha, todos fora da área; depois, gol, defesa ou para fora;
 * - escanteio (encenado nos ataques mais fundos): atacantes e zagueiros na área, cada um com o seu marcador;
 * - defesa do goleiro (encenada nos ataques fundos que não viraram gol): chute de dentro da área e o goleiro
 *   saindo da linha para espalmar; também nos pênaltis defendidos.
 */
const props = defineProps<{ match: LiveMatch }>()

const game = useGameStore()
const live = useMatchStore()

// Campo em metros (105 x 68): no 1º tempo o mandante ataca da esquerda para a direita; no 2º, os lados trocam.
const L = 105
const W = 68
/** Distância da barreira até a bola. */
const WALL_DISTANCE = 9.15
/** Marca do pênalti, em profundidade (0 a 1) no sentido do ataque. */
const PENALTY_DEPTH = (L - 11) / L
/** Distância do marcador ao atacante na área (entre ele e o gol), em metros: perto, sem esconder a camisa. */
const MARK_GAP = 2.2
/** Raio da camisa no campo, em metros. */
const SHIRT_RADIUS = 2
/** Distância mínima entre dois jogadores (centro a centro): as camisas não se sobrepõem. */
const MIN_GAP = SHIRT_RADIUS * 2 + 0.3
/** Passadas do ajuste que afasta jogadores colados (poucas bastam para 22). */
const SEPARATION_PASSES = 16
/** Chance de um ataque bem fundo virar escanteio (encenação). */
const CORNER_CHANCE = 0.3
/**
 * Chance de um ataque fundo (sem gol) terminar num chute defendido pelo goleiro. Cresce com a defesa de quem
 * defende em relação ao ataque de quem chuta.
 */
const SAVE_CHANCE = 0.32
/** Profundidade mínima do ataque para virar chute a gol. */
const SHOT_DEPTH = 0.7
/** Parte dos gols de jogo corrido mostrada como cabeçada depois de escanteio. */
const HEADER_GOAL_SHARE = 0.3

/** Profundidade de cada linha no próprio campo (0 = a própria linha de fundo, 1 = a do adversário), no pontapé inicial. */
const BASE_DEPTH: Record<Position, number> = { GOL: 0.035, DEF: 0.2, MEI: 0.36, ATA: 0.46 }

const EVENT_ICONS: Record<MatchEventType, string> = { gol: '⚽', amarelo: '🟨', vermelho: '🟥', lesao: '🩹', sub: '🔄', 'penalti-perdido': '❌' }

type Side = 'home' | 'away'
type Rng = ReturnType<typeof createRng>
type Point = { x: number; y: number }
type Lines = Record<Position, Player[]>

type Scene =
  | { kind: 'kickoff' }
  | { kind: 'play'; attacker: Side; depth: number; lane: number }
  | { kind: 'goal'; attacker: Side; scorerId: string | null; header: boolean; depth: number; lane: number }
  | { kind: 'corner'; attacker: Side; top: boolean }
  | { kind: 'save'; attacker: Side; lane: number; shotLane: number }
  | { kind: 'freekick'; attacker: Side; depth: number; lane: number }
  | { kind: 'penalty'; attacker: Side; takerId: string | null; outcome: 'pending' | 'goal' | 'saved' | 'wide' }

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

const sideOf = (teamId: string): Side => (teamId === props.match.homeId ? 'home' : 'away')
const other = (s: Side): Side => (s === 'home' ? 'away' : 'home')
const teamIdOf = (s: Side) => (s === 'home' ? props.match.homeId : props.match.awayId)
const shortOf = (s: Side) => (s === 'home' ? home.value?.shortName : away.value?.shortName) ?? ''

/**
 * Lado de cada time: no 1º tempo o mandante ataca para a direita; no 2º os times trocam de campo.
 * No intervalo a tela ainda mostra o 1º tempo (os times trocam ao começar o 2º, deslizando pelo campo).
 */
const secondHalf = computed(() => live.period === 2)
const attacksRight = (side: Side) => (side === 'home') !== secondHalf.value
/** Sentido do ataque no eixo x: +1 para a direita, -1 para a esquerda. */
const dirOf = (side: Side) => (attacksRight(side) ? 1 : -1)
/** Time que está do lado esquerdo da tela (as etiquetas do topo seguem o campo). */
const leftSide = computed<Side>(() => (secondHalf.value ? 'away' : 'home'))

/** Minuto na tela (tempo, minuto e acréscimo). */
const stampKey = computed(() => `${live.period}:${live.minute}:${live.extra}`)

/** Eventos do minuto que está na tela (o último manda na cena). */
const frameEvents = computed<MatchEvent[]>(() =>
  props.match.events.filter((e) => e.minute === live.minute && (e.extra ?? 0) === live.extra),
)

/**
 * Faltas do simulador, por minuto: quem sofreu (e cobra). O placar de faltas só guarda o total, então a
 * tela anota o minuto em que cada uma aconteceu.
 */
const fouls = ref(new Map<string, Side>())
watch(
  () => [props.match.fouls?.home ?? 0, props.match.fouls?.away ?? 0] as const,
  ([homeFouls, awayFouls], before) => {
    if (!before) return
    const next = new Map(fouls.value)
    if (homeFouls > before[0]) next.set(stampKey.value, 'away')
    if (awayFouls > before[1]) next.set(stampKey.value, 'home')
    fouls.value = next
  },
)

/** Jogo parado no meio-campo: antes de começar, no intervalo, no fim ou na disputa de pênaltis. */
const atKickoff = computed(() => live.minute === 0 || live.halftime || live.isFinished || !!live.shootout)

const rngFor = () => createRng(hashString(`${props.match.id}:${stampKey.value}`))

/** O lance do minuto. */
const scene = computed<Scene>(() => {
  if (atKickoff.value) return { kind: 'kickoff' }
  const rng = rngFor()
  // Pênalti a seu favor esperando você escolher o batedor.
  if (live.penaltyBreak && game.lineupTeamId) return { kind: 'penalty', attacker: sideOf(game.lineupTeamId), takerId: null, outcome: 'pending' }
  const e = [...frameEvents.value].reverse().find((x) => x.type === 'gol' || x.type === 'penalti-perdido') ?? frameEvents.value.at(-1)
  if (e?.type === 'gol' && e.penalty) return { kind: 'penalty', attacker: sideOf(e.teamId), takerId: e.playerId ?? null, outcome: 'goal' }
  if (e?.type === 'penalti-perdido') return { kind: 'penalty', attacker: sideOf(e.teamId), takerId: e.playerId ?? null, outcome: e.savedBy ? 'saved' : 'wide' }
  if (e?.type === 'gol') {
    return { kind: 'goal', attacker: sideOf(e.teamId), scorerId: e.playerId ?? null, header: rng.next() < HEADER_GOAL_SHARE, depth: 0.9, lane: 0.3 + rng.next() * 0.4 }
  }
  // Falta (com ou sem cartão): cobra quem sofreu.
  const fouled = fouls.value.get(stampKey.value) ?? (e?.type === 'amarelo' || e?.type === 'vermelho' ? other(sideOf(e.teamId)) : null)
  if (fouled) return { kind: 'freekick', attacker: fouled, depth: 0.3 + rng.next() * 0.52, lane: 0.15 + rng.next() * 0.7 }
  // Jogo corrido: o time mais forte no ataque (contra a defesa do outro) fica mais com a bola e chega mais perto do gol.
  const m = props.match
  const homePush = m.homeAttack / Math.max(1, m.awayDefense)
  const awayPush = m.awayAttack / Math.max(1, m.homeDefense)
  const attacker: Side = rng.next() < homePush / (homePush + awayPush) ? 'home' : 'away'
  const push = attacker === 'home' ? homePush : awayPush
  const depth = clamp(0.15 + rng.next() * 0.72 * clamp(push, 0.75, 1.3), 0.12, 0.9)
  if (depth > 0.74 && rng.next() < CORNER_CHANCE) return { kind: 'corner', attacker, top: rng.next() < 0.5 }
  // Chute de dentro ou da entrada da área: o goleiro defende (o gol, quando sai, vem do simulador).
  const wall = attacker === 'home' ? m.awayDefense / Math.max(1, m.homeAttack) : m.homeDefense / Math.max(1, m.awayAttack)
  if (depth > SHOT_DEPTH && rng.next() < SAVE_CHANCE * clamp(wall, 0.7, 1.3)) {
    return { kind: 'save', attacker, lane: 0.3 + rng.next() * 0.4, shotLane: 0.42 + rng.next() * 0.16 }
  }
  return { kind: 'play', attacker, depth, lane: 0.12 + rng.next() * 0.76 }
})

/** Posição em campo pela profundidade no sentido do ataque do time e pela faixa lateral (0 = esquerda de quem ataca). */
function toPitch(side: Side, depth: number, lane: number): Point {
  return {
    x: attacksRight(side) ? depth * L : L - depth * L,
    // Esquerda de quem ataca: em cima para quem ataca para a direita, embaixo para quem ataca para a esquerda.
    y: attacksRight(side) ? lane * W : W - lane * W,
  }
}
/** Ponto do gol que o time ataca. */
const goalOf = (attacker: Side): Point => toPitch(attacker, 1, 0.5)

function linesOf(side: Side): Lines {
  const onPitch = live.lineups[teamIdOf(side)] ?? []
  return Object.fromEntries(POSITION_ORDER.map((pos) => [pos, orderLine(onPitch.filter((p) => playingPosition(p) === pos))])) as Lines
}
const spread = (i: number, n: number) => (i + 1) / (n + 1)
/** Laterais: as pontas de uma linha de 4 ou mais defensores. */
const isFullback = (lines: Lines, p: Player) => lines.DEF.length >= 4 && (lines.DEF[0] === p || lines.DEF.at(-1) === p)
/** Zagueiros: os defensores do meio da linha (sobem para a área nas bolas paradas). */
const centerBacks = (lines: Lines) => lines.DEF.filter((p) => !isFullback(lines, p))

interface Layout {
  spots: Map<string, Point>
  ball: Point
  carrierId: string | null
}

/** Formação do pontapé inicial: cada time no seu campo. */
function kickoffLayout(): Layout {
  const spots = new Map<string, Point>()
  for (const side of ['home', 'away'] as const) {
    const lines = linesOf(side)
    for (const pos of POSITION_ORDER) {
      lines[pos].forEach((p, i) => spots.set(p.id, toPitch(side, BASE_DEPTH[pos], pos === 'GOL' ? 0.5 : spread(i, lines[pos].length))))
    }
  }
  return { spots, ball: { x: L / 2, y: W / 2 }, carrierId: null }
}

/**
 * Jogo corrido: o time com a bola sobe junto (defesa, meio e ataque acompanham a bola, mantendo o bloco
 * compacto); quem defende recua e fecha o meio entre a bola e o próprio gol.
 */
function playLayout(attacker: Side, depth: number, lane: number, rng: Rng): Layout {
  const spots = new Map<string, Point>()
  let carrierId: string | null = null
  for (const side of ['home', 'away'] as const) {
    const lines = linesOf(side)
    const attacking = side === attacker
    // Bola na visão deste time (profundidade e faixa).
    const b = attacking ? depth : 1 - depth
    const ballLane = attacking ? lane : 1 - lane
    const lineDepth: Record<Position, number> = attacking
      ? { GOL: 0.035 + Math.max(0, b - 0.5) * 0.3, DEF: Math.max(b - 0.3, 0.1), MEI: Math.max(b - 0.1, 0.3), ATA: clamp(Math.max(b + 0.05, 0.45), 0, 0.93) }
      : { GOL: 0.025, DEF: clamp(b - 0.2, 0.05, 0.4), MEI: clamp(b - 0.05, 0.15, 0.52), ATA: clamp(b + 0.1, 0.28, 0.62) }
    // Com a bola o time abre o campo; sem ela, fecha e vai para o lado da bola.
    const width = attacking ? 1 : 0.7
    const pull = attacking ? 0.15 : 0.35
    for (const pos of POSITION_ORDER) {
      const line = lines[pos]
      line.forEach((p, i) => {
        if (pos === 'GOL') {
          spots.set(p.id, toPitch(side, lineDepth.GOL, 0.5 + (ballLane - 0.5) * 0.2))
          return
        }
        let l = 0.5 + (spread(i, line.length) - 0.5) * width
        l += (ballLane - l) * pull + (rng.next() - 0.5) * 0.06
        // Laterais apoiam o ataque pelos lados.
        const overlap = attacking && isFullback(lines, p) ? 0.1 : 0
        const d = lineDepth[pos] + overlap + (rng.next() - 0.5) * 0.05
        spots.set(p.id, toPitch(side, clamp(d, 0.03, 0.95), clamp(l, 0.04, 0.96)))
      })
    }
    if (attacking) {
      // Com a bola: o jogador da faixa do lance mais perto dela (defensores na saída, meias no meio, atacantes no fim).
      const wanted: Position = depth < 0.3 ? 'DEF' : depth < 0.62 ? 'MEI' : 'ATA'
      const pool = lines[wanted].length ? lines[wanted] : [...lines.MEI, ...lines.ATA, ...lines.DEF]
      const target = toPitch(side, depth, lane)
      const carrier = [...pool].sort((a, b2) => dist(spots.get(a.id)!, target) - dist(spots.get(b2.id)!, target))[0]
      if (carrier) {
        carrierId = carrier.id
        spots.set(carrier.id, target)
      }
    }
  }
  const dir = dirOf(attacker)
  const at = carrierId ? spots.get(carrierId)! : toPitch(attacker, depth, lane)
  return { spots, ball: { x: at.x + dir * 1.4, y: at.y + 0.6 }, carrierId }
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

/** Escanteio: bola na bandeira, atacantes e zagueiros na área, cada um com o seu marcador. */
function cornerLayout(attacker: Side, top: boolean, rng: Rng): Layout {
  const spots = new Map<string, Point>()
  const defender = other(attacker)
  const att = linesOf(attacker)
  const def = linesOf(defender)
  const at = (d: number, l: number) => toPitch(attacker, d, l)
  // Bandeira: faixa 0/1 na visão de quem ataca (em cima ou embaixo na tela).
  const flagLane = attacksRight(attacker) === top ? 0 : 1
  const flag = at(1, flagLane)
  const ball = { x: flag.x - dirOf(attacker) * 0.6, y: flag.y + (flag.y < W / 2 ? 0.6 : -0.6) }

  // Cobrador: um meia (ou quem houver); fica atrás da bola.
  const taker = att.MEI[0] ?? att.ATA[0] ?? att.DEF[0]
  if (taker) spots.set(taker.id, { x: ball.x - dirOf(attacker) * 1.4, y: ball.y + (ball.y < W / 2 ? -0.8 : 0.8) })
  // Na área: atacantes, os outros meias (menos um, que fica na entrada da área) e os zagueiros.
  const mids = att.MEI.filter((p) => p !== taker)
  const edge = mids.pop()
  const inBox = [...att.ATA.filter((p) => p !== taker), ...mids, ...centerBacks(att).filter((p) => p !== taker)]
  const boxSpots = inBox.map((p, i) => {
    const pt = at(0.87 + rng.next() * 0.08, 0.32 + spread(i, inBox.length) * 0.36 + (rng.next() - 0.5) * 0.06)
    spots.set(p.id, pt)
    return pt
  })
  if (edge) spots.set(edge.id, at(0.8, 0.5 + (rng.next() - 0.5) * 0.2))
  // Laterais seguram o contra-ataque; o goleiro adiantado.
  att.DEF.filter((p) => isFullback(att, p) && p !== taker).forEach((p, i) => spots.set(p.id, at(0.56, i ? 0.75 : 0.25)))
  att.GOL.forEach((p) => spots.set(p.id, at(0.3, 0.5)))

  // Defesa: goleiro na linha, perto da trave do lado da bola; defensores e meias marcando (entre o atacante e o gol).
  def.GOL.forEach((p) => spots.set(p.id, at(0.985, 0.5 + (flagLane - 0.5) * 0.08)))
  const markers = [...def.DEF, ...def.MEI]
  const toward = dirOf(attacker) * MARK_GAP
  markers.forEach((p, i) => {
    const target = boxSpots[i]
    // Quem sobra protege a pequena área.
    spots.set(p.id, target ? { x: target.x + toward, y: target.y + (rng.next() < 0.5 ? -1.6 : 1.6) } : at(0.94 + rng.next() * 0.03, 0.4 + rng.next() * 0.2))
  })
  // Atacantes de quem defende ficam para o contra-ataque.
  def.ATA.forEach((p, i) => spots.set(p.id, at(i ? 0.5 : 0.72, 0.4 + i * 0.2)))
  return { spots, ball, carrierId: taker?.id ?? null }
}

/** Falta: bola parada no lugar; perto da área, barreira a 9,15 m e os altos na área. */
function freeKickLayout(attacker: Side, depth: number, lane: number, rng: Rng): Layout {
  const layout = playLayout(attacker, depth, lane, rng)
  const { spots } = layout
  const ball = toPitch(attacker, depth, lane)
  const att = linesOf(attacker)
  const def = linesOf(other(attacker))
  const at = (d: number, l: number) => toPitch(attacker, d, l)
  // Cobrador: um meia, logo atrás da bola.
  const kicker = att.MEI[0] ?? att.ATA[0] ?? att.DEF[0]
  const back = -dirOf(attacker) * 1.6
  if (kicker) spots.set(kicker.id, { x: ball.x + back, y: ball.y - 0.6 })
  if (depth >= 0.6) {
    // Barreira entre a bola e o gol, de quem defende no meio e no ataque.
    const goal = goalOf(attacker)
    const len = dist(goal, ball) || 1
    const ux = (goal.x - ball.x) / len
    const uy = (goal.y - ball.y) / len
    const wallSize = depth >= 0.75 ? 4 : 3
    const wall = [...def.MEI, ...def.ATA].slice(0, wallSize)
    wall.forEach((p, i) => {
      const off = (i - (wall.length - 1) / 2) * MIN_GAP
      spots.set(p.id, { x: ball.x + ux * WALL_DISTANCE - uy * off, y: ball.y + uy * WALL_DISTANCE + ux * off })
    })
    // Na área: atacantes e zagueiros de quem cobra, marcados pela defesa.
    const inBox = [...att.ATA, ...centerBacks(att)].filter((p) => p !== kicker)
    const boxSpots = inBox.map((p, i) => {
      const pt = at(0.86 + rng.next() * 0.05, 0.3 + spread(i, inBox.length) * 0.4)
      spots.set(p.id, pt)
      return pt
    })
    const toward = dirOf(attacker) * MARK_GAP
    const markers = [...def.DEF, ...[...def.MEI, ...def.ATA].slice(wallSize)]
    markers.forEach((p, i) => {
      const target = boxSpots[i]
      spots.set(p.id, target ? { x: target.x + toward, y: target.y + (rng.next() < 0.5 ? -1.6 : 1.6) } : at(0.9, 0.35 + rng.next() * 0.3))
    })
    def.GOL.forEach((p) => spots.set(p.id, at(0.985, 0.5 + (0.5 - lane) * 0.15)))
  }
  // Regra: quem defende fica a pelo menos 9,15 m da bola (a barreira já está nessa distância).
  for (const p of [...def.DEF, ...def.MEI, ...def.ATA]) {
    const pt = spots.get(p.id)
    if (!pt) continue
    const d = dist(pt, ball)
    if (d >= WALL_DISTANCE - 0.05) continue
    const goal = goalOf(attacker)
    const [vx, vy] = d > 0.1 ? [(pt.x - ball.x) / d, (pt.y - ball.y) / d] : [(goal.x - ball.x) / (dist(goal, ball) || 1), (goal.y - ball.y) / (dist(goal, ball) || 1)]
    spots.set(p.id, { x: clamp(ball.x + vx * WALL_DISTANCE, 0.5, L - 0.5), y: clamp(ball.y + vy * WALL_DISTANCE, 0.5, W - 0.5) })
  }
  return { spots, ball, carrierId: kicker?.id ?? null }
}

/** Pênalti: bola na marca, goleiro na linha, todos fora da área (os zagueiros de quem cobra mais atrás). */
function penaltyLayout(attacker: Side, takerId: string | null, outcome: 'pending' | 'goal' | 'saved' | 'wide', rng: Rng): Layout {
  const spots = new Map<string, Point>()
  const att = linesOf(attacker)
  const def = linesOf(other(attacker))
  const at = (d: number, l: number) => toPitch(attacker, d, l)
  const spot = at(PENALTY_DEPTH, 0.5)
  const outfield = [...att.ATA, ...att.MEI, ...att.DEF]
  const taker = outfield.find((p) => p.id === takerId) ?? att.ATA[0] ?? outfield[0]
  const toGoal = dirOf(attacker)
  if (taker) spots.set(taker.id, outcome === 'pending' ? { x: spot.x - toGoal * 2.6, y: spot.y + 1.2 } : { x: spot.x + toGoal * 1, y: spot.y })
  att.GOL.forEach((p) => spots.set(p.id, at(0.04, 0.5)))
  // Zagueiros de quem cobra ficam para trás; os demais na entrada da área, dos dois times, intercalados.
  const stayBack = centerBacks(att).filter((p) => p !== taker)
  stayBack.forEach((p, i) => spots.set(p.id, at(0.6, spread(i, stayBack.length))))
  const attackers = outfield.filter((p) => p !== taker && !stayBack.includes(p))
  const defenders = [...def.DEF, ...def.MEI, ...def.ATA]
  const crowd: Player[] = []
  for (let i = 0; i < Math.max(attackers.length, defenders.length); i++) {
    if (defenders[i]) crowd.push(defenders[i]!)
    if (attackers[i]) crowd.push(attackers[i]!)
  }
  // Duas fileiras irregulares na entrada da área (fora dela e da meia-lua).
  crowd.forEach((p, i) =>
    spots.set(p.id, at(0.805 - (i % 2) * 0.045 + (rng.next() - 0.5) * 0.01, 0.06 + spread(i, crowd.length) * 0.88)),
  )
  // Goleiro na linha; na defesa, caído para o lado da bola.
  const diveLane = rng.next() < 0.5 ? 0.45 : 0.55
  const keeperAt = outcome === 'saved' ? at(0.985, diveLane) : at(0.99, 0.5)
  def.GOL.forEach((p) => spots.set(p.id, keeperAt))
  const goalLine = at(1, 0.5)
  const ball =
    outcome === 'pending'
      ? spot
      : outcome === 'goal'
        ? { x: goalLine.x + toGoal * 0.8, y: W / 2 + (rng.next() < 0.5 ? -2.2 : 2.2) }
        : outcome === 'saved'
          ? { x: keeperAt.x - toGoal * 1.8, y: keeperAt.y + (keeperAt.y < W / 2 ? -1.2 : 1.2) }
          : { x: goalLine.x + toGoal * 1.5, y: W / 2 + (rng.next() < 0.5 ? -6 : 6) }
  return { spots, ball, carrierId: taker?.id ?? null }
}

/**
 * Defesa do goleiro: o atacante chuta de dentro da área e o goleiro sai da linha, esticado para o lado do chute;
 * a bola volta espalmada para o lado.
 */
function saveLayout(attacker: Side, lane: number, shotLane: number, rng: Rng): Layout {
  const layout = playLayout(attacker, 0.84 + rng.next() * 0.04, lane, rng)
  const keeper = linesOf(other(attacker)).GOL[0]
  if (!keeper) return layout
  // Goleiro um pouco à frente da linha, no canto do chute.
  const keeperAt = toPitch(attacker, 0.965, shotLane)
  layout.spots.set(keeper.id, keeperAt)
  const toGoal = dirOf(attacker)
  const wide = keeperAt.y < W / 2 ? -1 : 1
  return {
    spots: layout.spots,
    // Bola espalmada: sai do goleiro para o lado e de volta ao campo.
    ball: { x: keeperAt.x - toGoal * 2.2, y: keeperAt.y + wide * 3 },
    carrierId: keeper.id,
  }
}

/** Goleiro de quem defende (para marcar as defesas). */
const keeperOf = (side: Side) => linesOf(side).GOL[0] ?? null

/** Gol de jogo corrido: o artilheiro na área e a bola na rede; às vezes de cabeça, depois de um escanteio. */
function goalLayout(attacker: Side, scorerId: string | null, header: boolean, depth: number, lane: number, rng: Rng): Layout {
  const layout = header ? cornerLayout(attacker, rng.next() < 0.5, rng) : playLayout(attacker, depth, lane, rng)
  const att = linesOf(attacker)
  const outfield = [...att.ATA, ...att.MEI, ...att.DEF]
  const scorer = outfield.find((p) => p.id === scorerId) ?? att.ATA[0] ?? outfield[0]
  const shotLane = header ? 0.42 + rng.next() * 0.16 : clamp(lane, 0.3, 0.7)
  const at = header ? toPitch(attacker, 0.94, shotLane) : toPitch(attacker, (L - 9) / L, shotLane)
  if (scorer) layout.spots.set(scorer.id, at)
  const goalLine = goalOf(attacker)
  const toGoal = dirOf(attacker)
  return {
    spots: layout.spots,
    ball: { x: goalLine.x + toGoal * 0.8, y: clamp(W / 2 + (at.y - W / 2) * 0.12, W / 2 - 3, W / 2 + 3) },
    carrierId: scorer?.id ?? null,
  }
}

const layout = computed<Layout>(() => {
  const s = scene.value
  const rng = rngFor()
  switch (s.kind) {
    case 'kickoff':
      return kickoffLayout()
    case 'play':
      return playLayout(s.attacker, s.depth, s.lane, rng)
    case 'goal':
      return goalLayout(s.attacker, s.scorerId, s.header, s.depth, s.lane, rng)
    case 'corner':
      return cornerLayout(s.attacker, s.top, rng)
    case 'save':
      return saveLayout(s.attacker, s.lane, s.shotLane, rng)
    case 'freekick':
      return freeKickLayout(s.attacker, s.depth, s.lane, rng)
    case 'penalty':
      return penaltyLayout(s.attacker, s.takerId, s.outcome, rng)
  }
  return kickoffLayout()
})

function shirtLabel(p: Player) {
  return p.number !== undefined ? String(p.number) : p.name.slice(0, 1)
}

/**
 * Afasta jogadores colados até ficarem a pelo menos MIN_GAP um do outro (cada lance arma as posições sem
 * olhar os vizinhos: marcador em cima do atacante, barreira, fila do pênalti). Quem está com a bola e os
 * goleiros ficam onde estão; os outros abrem espaço. Determinístico: mesma cena, mesmo resultado.
 */
function separate(list: Dot[], pinned: Set<string>) {
  for (let pass = 0; pass < SEPARATION_PASSES; pass++) {
    let moved = false
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i]!
        const b = list[j]!
        let dx = b.x - a.x
        let dy = b.y - a.y
        let d = Math.hypot(dx, dy)
        if (d >= MIN_GAP) continue
        if (d < 0.01) {
          // Exatamente no mesmo ponto: separa num ângulo fixo pelo par.
          const angle = ((i * 7 + j * 13) % 360) * (Math.PI / 180)
          dx = Math.cos(angle)
          dy = Math.sin(angle)
          d = 1
        }
        const push = MIN_GAP - Math.max(d, 0.01)
        const aFixed = pinned.has(a.id)
        const bFixed = pinned.has(b.id)
        if (aFixed && bFixed) continue
        const shareA = aFixed ? 0 : bFixed ? 1 : 0.5
        const shareB = 1 - shareA
        a.x -= (dx / d) * push * shareA
        a.y -= (dy / d) * push * shareA
        b.x += (dx / d) * push * shareB
        b.y += (dy / d) * push * shareB
        moved = true
      }
    }
    // Ninguém sai do campo (o goleiro pode ficar sobre a linha do gol).
    for (const d of list) {
      d.x = clamp(d.x, 0.5, L - 0.5)
      d.y = clamp(d.y, SHIRT_RADIUS * 0.5, W - SHIRT_RADIUS * 0.5)
    }
    if (!moved) break
  }
  return list
}

const dots = computed<Dot[]>(() => {
  const list: Dot[] = []
  for (const side of ['home', 'away'] as const) {
    const lines = linesOf(side)
    for (const pos of POSITION_ORDER) {
      for (const p of lines[pos]) {
        const at = layout.value.spots.get(p.id) ?? toPitch(side, BASE_DEPTH[pos], 0.5)
        list.push({ id: p.id, side, x: at.x, y: at.y, label: shirtLabel(p), name: p.name, keeper: pos === 'GOL' })
      }
    }
  }
  const pinned = new Set(list.filter((d) => d.keeper).map((d) => d.id))
  if (layout.value.carrierId) pinned.add(layout.value.carrierId)
  return separate(list, pinned)
})

const ball = computed(() => ({ ...layout.value.ball, carrierId: layout.value.carrierId }))

/** Marcas sobre os jogadores envolvidos nos eventos do minuto. */
const markers = computed(() => {
  const byId = new Map(dots.value.map((d) => [d.id, d]))
  const list = frameEvents.value.flatMap((e, i) => {
    const d = e.playerId ? byId.get(e.playerId) : undefined
    return d ? [{ key: `${e.type}-${i}`, x: d.x, y: d.y - 3.6, icon: EVENT_ICONS[e.type] }] : []
  })
  const saver = savingKeeper.value
  const d = saver ? byId.get(saver.id) : undefined
  if (d) list.push({ key: `defesa-${stampKey.value}`, x: d.x, y: d.y - 3.6, icon: '🧤' })
  return list
})

/** Goleiro que fez a defesa no lance (chute defendido ou pênalti defendido). */
const savingKeeper = computed(() => {
  const s = scene.value
  if (s.kind === 'save' || (s.kind === 'penalty' && s.outcome === 'saved')) return keeperOf(other(s.attacker))
  return null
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

/** Faixa do topo: quem ataca ou a bola parada do lance, com a seta para o lado do ataque. */
const attackLabel = computed(() => {
  const s = scene.value
  if (s.kind === 'kickoff') return null
  const team = shortOf(s.attacker)
  const arrow = (text: string) => (attacksRight(s.attacker) ? `${text} →` : `← ${text}`)
  if (s.kind === 'corner') return { text: arrow(`⛳ Escanteio para ${team}`), setPiece: true }
  if (s.kind === 'freekick') return { text: arrow(`Falta para ${team}`), setPiece: true }
  if (s.kind === 'penalty') {
    if (s.outcome === 'saved') return { text: `🧤 Pênalti defendido por ${savingKeeper.value?.name ?? 'goleiro'}`, setPiece: true, save: true }
    return { text: arrow(`Pênalti para ${team}`), setPiece: true }
  }
  if (s.kind === 'save') return { text: `🧤 Defesa de ${savingKeeper.value?.name ?? 'goleiro'}!`, setPiece: false, save: true }
  return { text: arrow(`${team} ataca`), setPiece: false }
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
        v-for="d in dots"
        :key="d.id"
        class="player"
        :class="{ 'player--ball': d.id === ball.carrierId, 'player--save': d.id === savingKeeper?.id }"
        :style="{ transform: `translate(${d.x}px, ${d.y}px)` }"
      >
        <title>{{ d.name }}</title>
        <circle :r="SHIRT_RADIUS" :fill="d.keeper ? kits[d.side].keeper : kits[d.side].fill" class="shirt" />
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
      <span class="team-tag" :style="{ background: kits[leftSide].fill, color: kits[leftSide].ink }">{{ shortOf(leftSide) }}</span>
      <span v-if="attackLabel" class="attack" :class="{ 'attack--set': attackLabel.setPiece, 'attack--save': 'save' in attackLabel }">{{ attackLabel.text }}</span>
      <span v-else class="attack muted">{{ live.halftime ? 'Intervalo' : live.isFinished ? 'Fim de jogo' : 'Pontapé inicial' }}</span>
      <span class="team-tag" :style="{ background: kits[other(leftSide)].fill, color: kits[other(leftSide)].ink }">{{ shortOf(other(leftSide)) }}</span>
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
/* Bola parada (escanteio, falta, pênalti) em destaque. */
.attack--set {
  background: rgba(234, 179, 8, 0.85);
  color: #1a1200;
}
/* Defesa do goleiro: label em azul. */
.attack--save {
  background: rgba(14, 165, 233, 0.9);
  color: #fff;
}
/* Goleiro que defendeu: anel pulsando em volta da camisa. */
.player--save .shirt {
  stroke: #fff;
  stroke-width: 0.6;
  animation: save-pulse 0.7s ease-out;
}
@keyframes save-pulse {
  from {
    stroke-width: 1.6;
    stroke: #38bdf8;
  }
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
