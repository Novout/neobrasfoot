import type { Player, Position } from '../types/game'
import { MAX_PLAYER_OVERALL } from './divisions'

/**
 * Treino individual (minigame): os botões acendem um de cada vez e o técnico precisa acertar o aceso antes de apagar.
 * Cada acerto vale pontos de evolução; a cada TRAINING_GOAL pontos o jogador ganha +1 de OVR.
 * O progresso fica guardado no próprio jogador, então o treino é separado de jogador para jogador.
 */

/** Pontos de evolução para subir 1 de OVR. */
export const TRAINING_GOAL = 100
/** Alvos (botões acesos) por sessão de treino. */
export const TRAINING_TARGETS = 12
/** Botões no tabuleiro do minigame (grade 3×3). */
export const TRAINING_GRID = 9
/** Tempo que o primeiro botão fica aceso; os seguintes apagam mais rápido, até o mínimo. */
export const TRAINING_START_MS = 1300
export const TRAINING_MIN_MS = 550
/** Bônus por acertar todos os alvos da sessão (10). */
export const PERFECT_BONUS = 20

/** Exercício de cada posição: nome e ícone do botão aceso. */
export const TRAINING_DRILLS: Record<Position, { name: string; icon: string; verb: string }> = {
  GOL: { name: 'Defesas', icon: '🧤', verb: 'defesas' },
  DEF: { name: 'Desarmes', icon: '🛡️', verb: 'desarmes' },
  MEI: { name: 'Passes', icon: '🎯', verb: 'passes certos' },
  ATA: { name: 'Finalizações', icon: '⚽', verb: 'gols' },
}

/** Pontos por acerto: os jovens evoluem mais rápido; os veteranos, devagar. Valores anteriores: 5, 4, 3, 2, 1. */
export function trainingPointsPerHit(age: number) {
  if (age <= 21) return 8
  if (age <= 25) return 6
  if (age <= 29) return 5
  if (age <= 32) return 3
  return 2
}

/** Pontos da sessão: acertos × pontos por acerto, mais o bônus se acertou tudo. */
export function trainingPoints(age: number, hits: number, targets = TRAINING_TARGETS) {
  const safeHits = Math.max(0, Math.min(targets, Math.floor(hits)))
  return safeHits * trainingPointsPerHit(age) + (safeHits === targets && targets > 0 ? PERFECT_BONUS : 0)
}

/** Tempo que o botão `index` (0 = primeiro) fica aceso. */
export function targetWindowMs(index: number, targets = TRAINING_TARGETS) {
  const step = (TRAINING_START_MS - TRAINING_MIN_MS) / Math.max(1, targets - 1)
  return Math.round(Math.max(TRAINING_MIN_MS, TRAINING_START_MS - step * index))
}

export interface TrainingResult {
  hits: number
  targets: number
  points: number
  /** Quanto de OVR subiu nesta sessão. */
  overallGained: number
  /** Progresso guardado depois da sessão (0 a TRAINING_GOAL − 1). */
  progress: number
}

/** Aplica os pontos ao jogador: soma no progresso e converte cada TRAINING_GOAL em +1 de OVR (até o máximo). */
export function applyTraining(player: Player, hits: number, targets = TRAINING_TARGETS): TrainingResult {
  const points = trainingPoints(player.age, hits, targets)
  let progress = (player.trainingProgress ?? 0) + points
  let overallGained = 0
  while (progress >= TRAINING_GOAL && player.overall < MAX_PLAYER_OVERALL) {
    progress -= TRAINING_GOAL
    player.overall++
    overallGained++
  }
  // No OVR máximo não há para onde subir: o progresso para no limite.
  if (player.overall >= MAX_PLAYER_OVERALL) progress = Math.min(progress, TRAINING_GOAL - 1)
  player.trainingProgress = progress
  return { hits: Math.max(0, Math.min(targets, Math.floor(hits))), targets, points, overallGained, progress }
}
