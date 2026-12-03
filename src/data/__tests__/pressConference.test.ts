import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it } from 'vitest'
import { buildPressConference, pressReason, pressResult, pressTotals, SKIP_PENALTY, type PressInput } from '../pressConference'
import { useGameStore } from '../../stores/game'
import type { LiveMatch } from '../../types/game'

const base: PressInput = {
  season: 1,
  round: 5,
  label: 'Série A · Rodada 5',
  competition: 'league',
  knockout: false,
  national: false,
  teamId: 'me',
  opponentId: 'them',
  opponentName: 'Rival',
  goalsFor: 1,
  goalsAgainst: 0,
  position: 6,
  opponentPosition: 9,
  divisionSize: 20,
  roundsLeft: 20,
  scorers: [],
  sentOff: [],
  confidence: { board: 60, club: 60 },
}

describe('coletiva de imprensa: quando acontece', () => {
  it('jogo comum do campeonato não tem coletiva', () => {
    expect(pressReason(base)).toBeNull()
    expect(buildPressConference(base)).toBeNull()
  })

  it('final, mata-mata, seleção, goleada, confronto direto e reta final pedem coletiva', () => {
    expect(pressReason({ ...base, competition: 'cup', knockout: true, label: 'Copa do Brasil · Final' })).toBe('Final')
    expect(pressReason({ ...base, competition: 'cup', knockout: true, label: 'Copa do Brasil · Semifinal' })).toBe('Mata-mata')
    expect(pressReason({ ...base, competition: 'worldcup', national: true, label: 'Copa do Mundo · Fase de grupos · 1ª rodada' })).toBe('Jogo da seleção')
    expect(pressReason({ ...base, goalsFor: 4, goalsAgainst: 1 })).toBe('Goleada')
    expect(pressReason({ ...base, position: 1, opponentPosition: 3 })).toBe('Confronto direto pelo topo')
    expect(pressReason({ ...base, position: 18, opponentPosition: 20 })).toBe('Confronto direto contra o rebaixamento')
    expect(pressReason({ ...base, roundsLeft: 1 })).toBe('Reta final do campeonato')
    // Fase de grupos de torneio sem goleada: jogo comum.
    expect(pressReason({ ...base, competition: 'libertadores', label: 'Libertadores · Fase de grupos · 2ª rodada' })).toBeNull()
  })

  it('vitória nos pênaltis conta como vitória', () => {
    expect(pressResult({ goalsFor: 1, goalsAgainst: 1, penalties: { for: 5, against: 4 } })).toBe(1)
    expect(pressResult({ goalsFor: 1, goalsAgainst: 1, penalties: null })).toBe(0)
  })
})

describe('coletiva de imprensa: perguntas', () => {
  it('pergunta sobre o resultado, o destaque do jogo e o que vem pela frente', () => {
    const conf = buildPressConference({ ...base, goalsFor: 4, goalsAgainst: 0, scorers: [{ id: 'p9', name: 'Centroavante', goals: 3 }] })!
    expect(conf.questions).toHaveLength(3)
    expect(conf.questions[0]!.text).toContain('Goleada')
    expect(conf.questions[1]!.playerId).toBe('p9')
    for (const q of conf.questions) expect(q.answers).toHaveLength(3)
  })

  it('expulso do time vira pergunta; cargo ameaçado também', () => {
    const conf = buildPressConference({
      ...base,
      goalsFor: 0,
      goalsAgainst: 3,
      sentOff: [{ id: 'p4', name: 'Zagueiro' }],
      confidence: { board: 20, club: 50 },
    })!
    expect(conf.questions[1]!.text).toContain('Zagueiro foi expulso')
    expect(conf.questions[2]!.text).toContain('cargo')
  })

  it('na final as respostas pesam mais', () => {
    const final = buildPressConference({ ...base, competition: 'cup', knockout: true, label: 'Copa do Brasil · Final' })!
    const semi = buildPressConference({ ...base, competition: 'cup', knockout: true, label: 'Copa do Brasil · Semifinal' })!
    expect(final.questions[0]!.answers[0]!.effect.morale!).toBeGreaterThan(semi.questions[0]!.answers[0]!.effect.morale!)
  })

  it('soma os efeitos das respostas escolhidas', () => {
    const conf = buildPressConference({ ...base, goalsFor: 3, goalsAgainst: 0, scorers: [{ id: 'p9', name: 'Centroavante', goals: 2 }] })!
    conf.questions.forEach((q) => (q.chosen = 0))
    const total = pressTotals(conf)
    const sum = (k: 'morale' | 'board' | 'club') => conf.questions.reduce((s, q) => s + (q.answers[0]!.effect[k] ?? 0), 0)
    expect(total.morale).toBe(sum('morale'))
    expect(total.board).toBe(sum('board'))
    expect(total.club).toBe(sum('club'))
    expect(total.players.get('p9')).toBe(conf.questions[1]!.answers[0]!.effect.playerMorale)
  })
})

describe('coletiva de imprensa: no jogo', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
  })

  /** Goleada do seu time na rodada atual (um jogo importante em qualquer competição). */
  function rout(game: ReturnType<typeof useGameStore>): LiveMatch {
    const me = game.managedTeam!
    const fixture = game.currentFixtures.find((f) => f.homeId === me.id || f.awayId === me.id)!
    const isHome = fixture.homeId === me.id
    const scorer = me.players.find((p) => p.starter && p.position === 'ATA')!
    return {
      id: 'teste', competition: 'league', penalties: null, homeId: fixture.homeId, awayId: fixture.awayId,
      homeGoals: isHome ? 4 : 0, awayGoals: isHome ? 0 : 4, homeAttack: 70, homeDefense: 70, awayAttack: 70, awayDefense: 70,
      events: [1, 2].map((minute) => ({ minute, teamId: me.id, type: 'gol' as const, playerName: scorer.name, playerId: scorer.id })),
    }
  }

  it('abre depois do jogo importante; responder e encerrar mexe no moral e na confiança', () => {
    const game = useGameStore()
    game.startCareer('flamengo', 'Técnico')
    game.openPressConference(rout(game))
    const conf = game.pressConference!
    expect(conf.reason).toBe('Goleada')
    const moraleBefore = game.managedTeam!.players.map((p) => p.morale)
    const before = { ...game.confidence }
    conf.questions.forEach((_, i) => game.answerPress(i, 1))
    // Não troca a resposta depois de escolhida.
    game.answerPress(0, 2)
    expect(game.pressConference!.questions[0]!.chosen).toBe(1)
    const total = pressTotals(game.pressConference!)
    game.finishPress()
    expect(game.pressConference).toBeNull()
    expect(game.confidence.board).toBe(Math.max(0, Math.min(100, before.board + total.board)))
    expect(game.confidence.club).toBe(Math.max(0, Math.min(100, before.club + total.club)))
    const changed = game.managedTeam!.players.some((p, i) => p.morale !== moraleBefore[i])
    expect(changed).toBe(true)
    expect(game.headlines.some((h) => h.kind === 'coletiva')).toBe(true)
  })

  it('faltar à coletiva custa um pouco de confiança', () => {
    const game = useGameStore()
    game.startCareer('flamengo', 'Técnico')
    game.openPressConference(rout(game))
    const before = { ...game.confidence }
    game.skipPress()
    expect(game.pressConference).toBeNull()
    expect(game.confidence.board).toBe(before.board + SKIP_PENALTY.board)
    expect(game.confidence.club).toBe(before.club + SKIP_PENALTY.club)
  })
})
