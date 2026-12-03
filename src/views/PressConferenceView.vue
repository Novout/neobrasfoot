<script setup lang="ts">
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import TeamBadge from '../components/TeamBadge.vue'
import { pressTotals, SKIP_PENALTY, type PressAnswer, type PressQuestion } from '../data/pressConference'
import { useGameStore } from '../stores/game'

/** Coletiva de imprensa depois de um jogo importante: uma resposta por pergunta, depois encerra. */
const game = useGameStore()
const router = useRouter()

const conf = computed(() => game.pressConference)
const team = computed(() => (conf.value ? game.getTeam(conf.value.teamId) : null))
const opponent = computed(() => (conf.value ? game.getTeam(conf.value.opponentId) : null))
const allAnswered = computed(() => !!conf.value && conf.value.questions.every((q) => q.chosen !== undefined))

/** Efeitos da resposta, em etiquetas: "Elenco +3", "Diretoria −2"... */
function effectChips(q: PressQuestion, a: PressAnswer) {
  const playerName = q.playerId ? team.value?.players.find((p) => p.id === q.playerId)?.name : undefined
  const chips: { label: string; value: number }[] = []
  if (a.effect.morale) chips.push({ label: 'Moral do elenco', value: a.effect.morale })
  if (a.effect.playerMorale && playerName) chips.push({ label: `Moral de ${playerName}`, value: a.effect.playerMorale })
  // Na seleção, diretoria e torcida do clube não entram.
  if (!conf.value?.national) {
    if (a.effect.board) chips.push({ label: 'Diretoria', value: a.effect.board })
    if (a.effect.club) chips.push({ label: 'Torcida', value: a.effect.club })
  }
  return chips
}

const signed = (v: number) => (v > 0 ? `+${v}` : `−${Math.abs(v)}`)

/** Saldo de tudo o que foi respondido até agora. */
const totals = computed(() => (conf.value ? pressTotals(conf.value) : null))

function finish() {
  game.finishPress()
  router.push({ name: 'dashboard' })
}
function skip() {
  game.skipPress()
  router.push({ name: 'dashboard' })
}
</script>

<template>
  <div v-if="conf" class="press">
    <section class="card press__head">
      <div class="press__title">
        <h2>🎤 Coletiva de imprensa</h2>
        <span class="reason">{{ conf.reason }}</span>
      </div>
      <p class="muted">{{ conf.label }}</p>
      <div class="press__match">
        <TeamBadge v-if="team" :team="team" :size="32" />
        <strong>{{ team?.name }}</strong>
        <span class="scoreline">{{ conf.scoreline }}</span>
        <strong>{{ conf.opponentName }}</strong>
        <TeamBadge v-if="opponent" :team="opponent" :size="32" />
      </div>
      <p class="muted hint">
        Os jornalistas esperam suas respostas. Cada resposta mexe no moral
        <template v-if="!conf.national">e na confiança da diretoria e da torcida</template><template v-else>dos convocados</template>.
      </p>
    </section>

    <section v-for="(q, qi) in conf.questions" :key="qi" class="card question" :class="{ 'question--done': q.chosen !== undefined }">
      <p class="reporter">🗞️ {{ q.reporter }}</p>
      <p class="question__text">“{{ q.text }}”</p>
      <div class="answers">
        <button
          v-for="(a, ai) in q.answers"
          :key="ai"
          class="answer"
          :class="{ 'answer--chosen': q.chosen === ai, 'answer--other': q.chosen !== undefined && q.chosen !== ai }"
          :disabled="q.chosen !== undefined"
          @click="game.answerPress(qi, ai)"
        >
          {{ a.text }}
        </button>
      </div>
      <div v-if="q.chosen !== undefined" class="reaction">
        <p>{{ q.answers[q.chosen]!.reaction }}</p>
        <div class="chips">
          <span v-for="c in effectChips(q, q.answers[q.chosen]!)" :key="c.label" class="chip" :class="c.value > 0 ? 'chip--up' : 'chip--down'">
            {{ c.label }} {{ signed(c.value) }}
          </span>
        </div>
      </div>
    </section>

    <section class="card press__actions">
      <p v-if="allAnswered && totals" class="muted">
        Saldo: moral do elenco {{ signed(totals.morale) }}<template v-if="!conf.national">
          · diretoria {{ signed(totals.board) }} · torcida {{ signed(totals.club) }}</template
        >.
      </p>
      <p v-else class="muted">Responda as {{ conf.questions.length }} perguntas para encerrar a coletiva.</p>
      <div class="buttons">
        <button class="btn" :disabled="!allAnswered" @click="finish">Encerrar coletiva</button>
        <button
          v-if="!conf.questions.some((q) => q.chosen !== undefined)"
          class="btn btn--ghost"
          :title="conf.national ? 'Sem efeito' : `Diretoria ${signed(SKIP_PENALTY.board)} · Torcida ${signed(SKIP_PENALTY.club)}`"
          @click="skip"
        >
          Não ir à coletiva
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.press {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  max-width: 760px;
  margin: 0 auto;
}
.press__title {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  flex-wrap: wrap;
}
.press__title h2 {
  margin: 0;
}
.reason {
  padding: 0.1rem 0.5rem;
  border-radius: 999px;
  background: rgba(249, 115, 22, 0.18);
  color: #fdba74;
  font-size: 0.75rem;
  font-weight: 700;
}
.press__head > p {
  margin: 0.25rem 0 0;
}
.press__match {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.6rem;
  flex-wrap: wrap;
  margin: 0.6rem 0 0.2rem;
}
.scoreline {
  padding: 0.1rem 0.6rem;
  border-radius: 6px;
  background: var(--surface-2);
  font-size: 1.2rem;
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}
.hint {
  font-size: 0.8rem;
  text-align: center;
}
.question--done {
  opacity: 0.92;
}
.reporter {
  margin: 0;
  font-size: 0.75rem;
  color: var(--muted);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.question__text {
  margin: 0.3rem 0 0.6rem;
  font-size: 1.02rem;
  font-weight: 600;
}
.answers {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
}
.answer {
  text-align: left;
  padding: 0.55rem 0.75rem;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--text);
  font: inherit;
  cursor: pointer;
  transition: border-color 0.15s, background-color 0.15s;
}
.answer:hover:not(:disabled) {
  border-color: var(--accent);
}
.answer:disabled {
  cursor: default;
}
.answer--chosen {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.answer--other {
  opacity: 0.45;
}
.reaction {
  margin-top: 0.6rem;
  padding-top: 0.5rem;
  border-top: 1px solid var(--border);
  font-size: 0.85rem;
}
.reaction p {
  margin: 0 0 0.35rem;
}
.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.3rem;
}
.chip {
  padding: 0.05rem 0.45rem;
  border-radius: 999px;
  font-size: 0.75rem;
  font-weight: 700;
}
.chip--up {
  background: rgba(34, 197, 94, 0.15);
  color: var(--good);
}
.chip--down {
  background: rgba(239, 68, 68, 0.15);
  color: var(--bad);
}
.press__actions p {
  margin: 0 0 0.5rem;
}
.buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
</style>
