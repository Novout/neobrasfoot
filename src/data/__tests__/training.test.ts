import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { applyTraining, PERFECT_BONUS, targetWindowMs, TRAINING_GOAL, TRAINING_MIN_MS, TRAINING_START_MS, TRAINING_TARGETS, trainingPoints } from '../training'
import { MAX_PLAYER_OVERALL } from '../divisions'
import { useGameStore } from '../../stores/game'
import type { Player } from '../../types/game'

const player = (over: Partial<Player> = {}): Player => ({
  id: 'p1', name: 'Treinado', position: 'MEI', age: 20, overall: 70, energy: 100, morale: 70, salary: 1, starter: true, forSale: false, ...over,
})

describe('treino individual: regras', () => {
  it('jovem evolui mais por acerto que veterano; treino perfeito ganha bônus', () => {
    expect(trainingPoints(20, 6)).toBeGreaterThan(trainingPoints(34, 6))
    expect(trainingPoints(20, TRAINING_TARGETS)).toBe(TRAINING_TARGETS * 8 + PERFECT_BONUS)
    expect(trainingPoints(20, 0)).toBe(0)
    expect(trainingPoints(20, 999)).toBe(trainingPoints(20, TRAINING_TARGETS))
  })

  it('os botões apagam cada vez mais rápido', () => {
    expect(targetWindowMs(0)).toBe(TRAINING_START_MS)
    expect(targetWindowMs(TRAINING_TARGETS - 1)).toBe(TRAINING_MIN_MS)
    expect(targetWindowMs(5)).toBeLessThan(targetWindowMs(4))
  })

  it('o progresso acumula e vira +1 de OVR ao chegar na meta', () => {
    const p = player({ trainingProgress: TRAINING_GOAL - 10 })
    const r = applyTraining(p, 3) // 3 acertos × 8 = 24
    expect(r.overallGained).toBe(1)
    expect(p.overall).toBe(71)
    expect(p.trainingProgress).toBe(14)
  })

  it('não passa do OVR máximo', () => {
    const p = player({ overall: MAX_PLAYER_OVERALL, trainingProgress: 90 })
    applyTraining(p, TRAINING_TARGETS)
    expect(p.overall).toBe(MAX_PLAYER_OVERALL)
    expect(p.trainingProgress).toBeLessThan(TRAINING_GOAL)
  })
})

describe('treino individual: no jogo', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  it('cada jogador treina separado, uma vez por rodada, gastando energia', () => {
    const game = useGameStore()
    game.startCareer('flamengo', 'Técnico')
    const [a, b] = game.managedTeam!.players.filter((p) => !p.injury)
    a!.energy = b!.energy = 100
    expect(game.startTraining(a!.id)).toBe(true)
    expect(a!.energy).toBeLessThan(100)
    const r = game.finishTraining(a!.id, TRAINING_TARGETS)!
    expect(r.points).toBeGreaterThan(0)
    expect(a!.trainingProgress ?? 0).toBe(r.progress)
    // B não foi afetado pelo treino de A.
    expect(b!.trainingProgress ?? 0).toBe(0)
    // A não treina de novo na mesma rodada; nem dá para "terminar" um treino que não começou.
    expect(game.startTraining(a!.id)).toBe(false)
    expect(game.finishTraining(a!.id, TRAINING_TARGETS)).toBeNull()
    expect(game.startTraining(b!.id)).toBe(true)
  })
})
