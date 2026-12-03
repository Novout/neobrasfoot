<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import PosTag from '../components/PosTag.vue'
import StarMark from '../components/StarMark.vue'
import StatBar from '../components/StatBar.vue'
import { injuryGames } from '../data/discipline'
import { POSITION_ORDER } from '../data/tactics'
import {
  PERFECT_BONUS,
  targetWindowMs,
  TRAINING_DRILLS,
  TRAINING_GOAL,
  TRAINING_GRID,
  TRAINING_TARGETS,
  trainingPointsPerHit,
  type TrainingResult,
} from '../data/training'
import { canTrain, trainingEnergyCost, useGameStore } from '../stores/game'
import type { Player } from '../types/game'

/**
 * Treino individual: escolha um jogador e acerte os botões que acendem antes que apaguem.
 * Cada acerto rende pontos de evolução ao jogador treinado; a cada 100 pontos ele sobe 1 de OVR.
 */
const game = useGameStore()

const squad = computed(() =>
  [...(game.managedTeam?.players ?? [])].sort(
    (a, b) => POSITION_ORDER.indexOf(a.position) - POSITION_ORDER.indexOf(b.position) || b.overall - a.overall,
  ),
)

/** Por que o jogador não pode treinar agora (null = pode). */
function blocker(p: Player) {
  if (game.trainedThisRound.includes(p.id)) return 'Já treinou nesta rodada'
  if (injuryGames(p) > 0) return 'Lesionado'
  if (!canTrain(p)) return 'Sem energia'
  return null
}

const selectedId = ref<string | null>(squad.value.find((p) => !blocker(p))?.id ?? squad.value[0]?.id ?? null)
const selected = computed(() => squad.value.find((p) => p.id === selectedId.value) ?? null)
const drill = computed(() => (selected.value ? TRAINING_DRILLS[selected.value.position] : null))

// --- Minigame ---
type Phase = 'idle' | 'playing' | 'done'
const phase = ref<Phase>('idle')
/** Alvo atual (0 a TRAINING_TARGETS − 1). */
const target = ref(0)
/** Botão aceso (null entre um alvo e outro). */
const lit = ref<number | null>(null)
const hits = ref(0)
/** Retorno visual do último alvo: acertou, errou o botão ou deixou apagar. */
const flash = ref<{ cell: number; kind: 'hit' | 'miss' } | null>(null)
const result = ref<TrainingResult | null>(null)
/** Jogador do treino em andamento (fica fixo mesmo se a seleção mudar). */
const trainingId = ref<string | null>(null)
let timer: ReturnType<typeof setTimeout> | null = null
/** Quando o botão aceso apaga: alimenta a barra de tempo. */
const litUntil = ref(0)
const litWindow = ref(1)
const now = ref(0)
let raf = 0

const GAP_MS = 280

function clearTimer() {
  if (timer) clearTimeout(timer)
  timer = null
}

function tick() {
  now.value = performance.now()
  raf = requestAnimationFrame(tick)
}
const timeLeft = computed(() => (lit.value === null ? 0 : Math.max(0, (litUntil.value - now.value) / litWindow.value)))

function start() {
  const p = selected.value
  if (!p || phase.value === 'playing' || !game.startTraining(p.id)) return
  trainingId.value = p.id
  phase.value = 'playing'
  target.value = 0
  hits.value = 0
  result.value = null
  flash.value = null
  lightNext()
}

function lightNext() {
  clearTimer()
  if (target.value >= TRAINING_TARGETS) return finish()
  let cell = Math.floor(Math.random() * TRAINING_GRID)
  if (cell === lit.value || cell === flash.value?.cell) cell = (cell + 1 + Math.floor(Math.random() * (TRAINING_GRID - 1))) % TRAINING_GRID
  const ms = targetWindowMs(target.value)
  lit.value = cell
  litWindow.value = ms
  litUntil.value = performance.now() + ms
  timer = setTimeout(() => resolve(null), ms)
}

/** Fecha o alvo atual: `cell` é o botão clicado (null = o tempo acabou). */
function resolve(cell: number | null) {
  if (phase.value !== 'playing' || lit.value === null) return
  clearTimer()
  const hit = cell === lit.value
  if (hit) hits.value++
  flash.value = { cell: cell ?? lit.value, kind: hit ? 'hit' : 'miss' }
  lit.value = null
  target.value++
  timer = setTimeout(lightNext, GAP_MS)
}

function finish() {
  clearTimer()
  lit.value = null
  flash.value = null
  if (trainingId.value) result.value = game.finishTraining(trainingId.value, hits.value)
  trainingId.value = null
  phase.value = 'done'
}

function pick(p: Player) {
  if (phase.value === 'playing') return
  selectedId.value = p.id
  phase.value = 'idle'
  result.value = null
  flash.value = null
}

/** Teclado: 1 a 9 como no teclado numérico (7 8 9 em cima). */
const KEY_CELLS: Record<string, number> = { '7': 0, '8': 1, '9': 2, '4': 3, '5': 4, '6': 5, '1': 6, '2': 7, '3': 8 }
function onKey(e: KeyboardEvent) {
  if (phase.value !== 'playing') return
  const cell = KEY_CELLS[e.key]
  if (cell !== undefined) {
    e.preventDefault()
    resolve(cell)
  }
}

onMounted(() => {
  window.addEventListener('keydown', onKey)
  raf = requestAnimationFrame(tick)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey)
  cancelAnimationFrame(raf)
  // Saiu no meio: o treino vale com os acertos até ali.
  if (phase.value === 'playing') finish()
  clearTimer()
})

const progressOf = (p: Player) => p.trainingProgress ?? 0
const accuracy = computed(() => (result.value ? Math.round((result.value.hits / result.value.targets) * 100) : 0))
</script>

<template>
  <div v-if="game.managedTeam" class="training">
    <section class="card roster">
      <h2>🏋️ Treinamento</h2>
      <p class="muted hint">
        Cada jogador treina separado, uma vez por rodada. Acerte os botões que acendem: cada acerto vira pontos de
        evolução e, a cada {{ TRAINING_GOAL }} pontos, o jogador ganha +1 de OVR.
      </p>
      <ul class="roster__list">
        <li v-for="p in squad" :key="p.id">
          <button
            class="row"
            :class="{ 'row--active': p.id === selectedId, 'row--blocked': blocker(p) }"
            :disabled="phase === 'playing'"
            @click="pick(p)"
          >
            <PosTag :player="p" />
            <span class="row__name">{{ p.name }}<StarMark :star="p.star" /></span>
            <span class="row__ovr">{{ p.overall }}</span>
            <span class="progress" :title="`${progressOf(p)}/${TRAINING_GOAL} pontos para o próximo OVR`">
              <span class="progress__fill" :style="{ width: `${(progressOf(p) / TRAINING_GOAL) * 100}%` }" />
            </span>
            <span v-if="blocker(p)" class="row__status">{{ game.trainedThisRound.includes(p.id) ? '✓' : '—' }}</span>
          </button>
        </li>
      </ul>
    </section>

    <section v-if="selected && drill" class="card drill">
      <header class="drill__head">
        <div>
          <p class="muted drill__label">{{ drill.icon }} Treino de {{ drill.name.toLowerCase() }}</p>
          <h3>
            <PosTag :player="selected" /> {{ selected.name }}<StarMark :star="selected.star" />
          </h3>
        </div>
        <div class="drill__ovr">
          <span class="muted">OVR</span>
          <strong>{{ selected.overall }}</strong>
        </div>
      </header>

      <div class="drill__stats">
        <div>
          <span class="muted">Evolução</span>
          <span class="progress progress--big">
            <span class="progress__fill" :style="{ width: `${(progressOf(selected) / TRAINING_GOAL) * 100}%` }" />
          </span>
          <small class="muted">{{ progressOf(selected) }}/{{ TRAINING_GOAL }}</small>
        </div>
        <div>
          <span class="muted">Energia</span>
          <StatBar :value="selected.energy" />
          <small class="muted">−{{ trainingEnergyCost(selected) }} no treino</small>
        </div>
        <div>
          <span class="muted">Por acerto</span>
          <strong>+{{ trainingPointsPerHit(selected.age) }}</strong>
          <small class="muted">{{ selected.age }} anos</small>
        </div>
      </div>

      <div class="board-wrap">
        <div class="board" :class="{ 'board--off': phase !== 'playing' }">
          <button
            v-for="cell in TRAINING_GRID"
            :key="cell"
            class="cell"
            :class="{
              'cell--lit': lit === cell - 1,
              'cell--hit': flash?.cell === cell - 1 && flash.kind === 'hit' && lit === null,
              'cell--miss': flash?.cell === cell - 1 && flash.kind === 'miss' && lit === null,
            }"
            :disabled="phase !== 'playing'"
            :aria-label="lit === cell - 1 ? 'Botão aceso' : 'Botão'"
            @pointerdown.prevent="resolve(cell - 1)"
          >
            <span v-if="lit === cell - 1">{{ drill.icon }}</span>
          </button>
        </div>
        <div v-if="phase === 'playing'" class="timer">
          <span class="timer__fill" :style="{ width: `${timeLeft * 100}%` }" />
        </div>
      </div>

      <div v-if="phase === 'playing'" class="drill__live">
        <span>Alvo {{ Math.min(target + 1, TRAINING_TARGETS) }}/{{ TRAINING_TARGETS }}</span>
        <strong>{{ hits }} {{ drill.verb }}</strong>
      </div>

      <div v-else-if="phase === 'done' && result" class="result">
        <p class="result__title">
          {{ result.hits }}/{{ result.targets }} {{ drill.verb }} · {{ accuracy }}% de acerto
        </p>
        <p>
          +{{ result.points }} pontos de evolução<template v-if="result.hits === result.targets"> (inclui +{{ PERFECT_BONUS }} pelo treino perfeito)</template>.
        </p>
        <p v-if="result.overallGained" class="result__up">⬆️ {{ selected.name }} subiu para OVR {{ selected.overall }}!</p>
        <p v-else class="muted">Faltam {{ TRAINING_GOAL - result.progress }} pontos para o próximo OVR.</p>
      </div>

      <div v-if="phase !== 'playing'" class="drill__actions">
        <button class="btn" :disabled="!!blocker(selected)" @click="start">Começar treino</button>
        <span v-if="blocker(selected)" class="muted">{{ blocker(selected) }}.</span>
        <span v-else class="muted">
          {{ TRAINING_TARGETS }} alvos, cada vez mais rápidos. Clique no botão aceso (ou use as teclas 1–9).
        </span>
      </div>
    </section>
  </div>
</template>

<style scoped>
.training {
  display: grid;
  grid-template-columns: minmax(260px, 340px) minmax(0, 1fr);
  gap: 0.75rem;
  align-items: start;
}
.roster h2 {
  margin: 0;
}
.hint {
  font-size: 0.8rem;
  margin: 0.3rem 0 0.6rem;
}
.roster__list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  max-height: 70vh;
  overflow-y: auto;
}
.row {
  width: 100%;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) 2rem 54px 1rem;
  align-items: center;
  gap: 0.5rem;
  padding: 0.35rem 0.5rem;
  border: 1px solid transparent;
  border-radius: 6px;
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.row:hover:not(:disabled) {
  background: var(--surface-2);
}
.row:disabled {
  cursor: default;
}
.row--active {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.row--blocked .row__name,
.row--blocked .row__ovr {
  opacity: 0.55;
}
.row__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.row__ovr {
  font-weight: 800;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.row__status {
  color: var(--muted);
  font-size: 0.8rem;
  text-align: center;
}
.progress {
  position: relative;
  display: block;
  height: 6px;
  border-radius: 999px;
  background: var(--surface-2);
  overflow: hidden;
}
.progress--big {
  width: 120px;
  height: 10px;
}
.progress__fill {
  position: absolute;
  inset: 0 auto 0 0;
  background: var(--accent);
  transition: width 0.4s;
}
.drill__head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 1rem;
}
.drill__label {
  margin: 0;
  font-size: 0.8rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.drill__head h3 {
  margin: 0.2rem 0 0;
  display: flex;
  align-items: center;
  gap: 0.4rem;
}
.drill__ovr {
  display: flex;
  flex-direction: column;
  align-items: center;
}
.drill__ovr strong {
  font-size: 2rem;
  line-height: 1;
  color: var(--accent);
}
.drill__stats {
  display: flex;
  flex-wrap: wrap;
  gap: 1.25rem;
  margin: 0.75rem 0;
}
.drill__stats > div {
  display: flex;
  flex-direction: column;
  gap: 0.2rem;
  font-size: 0.85rem;
}
.board-wrap {
  width: min(100%, 360px);
  margin: 0.5rem auto;
}
.board {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 0.5rem;
  padding: 0.6rem;
  border-radius: 12px;
  background: linear-gradient(#1f6f3a, #17552c);
  touch-action: manipulation;
}
.board--off {
  opacity: 0.6;
}
.cell {
  aspect-ratio: 1;
  border-radius: 10px;
  border: 2px solid rgba(255, 255, 255, 0.25);
  background: rgba(0, 0, 0, 0.18);
  font-size: 2rem;
  cursor: pointer;
  user-select: none;
  transition: background-color 0.08s, transform 0.08s;
}
.cell:disabled {
  cursor: default;
}
.cell--lit {
  background: #facc15;
  border-color: #fff;
  transform: scale(1.04);
  box-shadow: 0 0 18px rgba(250, 204, 21, 0.7);
}
.cell--hit {
  background: rgba(34, 197, 94, 0.75);
}
.cell--miss {
  background: rgba(239, 68, 68, 0.7);
}
.timer {
  position: relative;
  height: 6px;
  margin-top: 0.4rem;
  border-radius: 999px;
  background: var(--surface-2);
  overflow: hidden;
}
.timer__fill {
  position: absolute;
  inset: 0 auto 0 0;
  background: var(--warn);
}
.drill__live {
  display: flex;
  justify-content: space-between;
  width: min(100%, 360px);
  margin: 0 auto;
  font-variant-numeric: tabular-nums;
}
.result {
  text-align: center;
  margin: 0.5rem 0;
}
.result p {
  margin: 0.2rem 0;
}
.result__title {
  font-size: 1.1rem;
  font-weight: 800;
}
.result__up {
  color: var(--good);
  font-weight: 800;
}
.drill__actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.6rem;
  margin-top: 0.5rem;
  font-size: 0.85rem;
}
@media (max-width: 760px) {
  .training {
    grid-template-columns: 1fr;
  }
  .roster__list {
    max-height: 40vh;
  }
}
</style>
