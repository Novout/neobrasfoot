import type { Competition } from '../types/game'
import { createRng, hashString } from '../utils/random'
import { WARNING_CONFIDENCE } from './confidence'

/**
 * Coletiva de imprensa depois dos jogos importantes do técnico: três perguntas sobre o jogo, cada uma com
 * respostas que mexem no moral do elenco (ou de um jogador) e na confiança da diretoria e da torcida.
 * Não há resposta certa: elogiar o elenco agrada o vestiário, provocar o rival agrada a torcida e irrita a
 * diretoria, cobrar o elenco agrada a diretoria e derruba o moral.
 */

/** Efeito de uma resposta (aplicado quando a coletiva termina). */
export interface PressEffect {
  /** Moral de todo o elenco. */
  morale?: number
  /** Moral do jogador citado na pergunta. */
  playerMorale?: number
  /** Confiança da diretoria. */
  board?: number
  /** Confiança da torcida e do vestiário. */
  club?: number
}

export interface PressAnswer {
  text: string
  effect: PressEffect
  /** Como a resposta repercute (mostrada depois de responder). */
  reaction: string
}

export interface PressQuestion {
  reporter: string
  text: string
  /** Jogador citado na pergunta (recebe o `playerMorale`). */
  playerId?: string
  answers: PressAnswer[]
  /** Resposta escolhida (índice), quando já respondida. */
  chosen?: number
}

export interface PressConference {
  id: string
  season: number
  round: number
  /** Por que o jogo pediu coletiva: "Final", "Goleada", "Confronto direto"... */
  reason: string
  /** Competição e fase: "Copa do Brasil · Final". */
  label: string
  /** Time que o técnico dirigiu no jogo (o clube ou a seleção). */
  teamId: string
  opponentId: string
  opponentName: string
  /** Placar do ponto de vista do técnico: "2 x 1 (pên. 4 x 3)". */
  scoreline: string
  /** Jogo da seleção: a coletiva mexe no moral dos convocados, não na confiança do clube. */
  national: boolean
  questions: PressQuestion[]
}

export interface PressPlayer {
  id: string
  name: string
}

/** O que a coletiva precisa saber do jogo que acabou. */
export interface PressInput {
  season: number
  round: number
  label: string
  competition: Competition
  knockout: boolean
  national: boolean
  teamId: string
  opponentId: string
  opponentName: string
  goalsFor: number
  goalsAgainst: number
  /** Disputa de pênaltis do mata-mata (do ponto de vista do técnico). */
  penalties?: { for: number; against: number } | null
  /** Campeonato: posição dos dois antes da rodada, tamanho da série e rodadas que faltam depois desta. */
  position?: number
  opponentPosition?: number
  divisionSize?: number
  roundsLeft?: number
  /** Gols de cada jogador do técnico no jogo. */
  scorers: (PressPlayer & { goals: number })[]
  /** Jogadores do técnico expulsos no jogo. */
  sentOff: PressPlayer[]
  confidence: { board: number; club: number }
}

/** Diferença de gols a partir da qual o jogo é goleada (e pede coletiva em qualquer competição). */
export const PRESS_ROUT_MARGIN = 3
/** Reta final do campeonato: rodadas restantes (depois desta) em que todo jogo pede coletiva. */
export const FINAL_STRETCH_ROUNDS = 3
/** Confronto direto: os dois entre os primeiros (ou os últimos) desta quantidade de posições. */
export const DIRECT_CLASH_SPOTS = 4
/** Confiança abaixo disto: a imprensa pergunta se o cargo está ameaçado. */
export const PRESSURE_CONFIDENCE = WARNING_CONFIDENCE + 10

const REPORTERS = ['Rádio Arquibancada', 'Jornal do Apito', 'TV Gramado', 'Portal Escanteio', 'Revista Camisa 10', 'Podcast Linha de Fundo']

const isFinal = (label: string) => /(^|·\s*)Final$/.test(label.trim())

/** Resultado do técnico: 1 venceu (inclusive nos pênaltis), 0 empate, -1 perdeu. */
export function pressResult(input: Pick<PressInput, 'goalsFor' | 'goalsAgainst' | 'penalties'>) {
  if (input.goalsFor !== input.goalsAgainst) return Math.sign(input.goalsFor - input.goalsAgainst)
  if (input.penalties) return Math.sign(input.penalties.for - input.penalties.against)
  return 0
}

/** Por que o jogo merece coletiva (ou null: jogo comum, sem coletiva). */
export function pressReason(input: PressInput): string | null {
  const margin = Math.abs(input.goalsFor - input.goalsAgainst)
  if (isFinal(input.label)) return 'Final'
  if (input.national) return 'Jogo da seleção'
  if (input.competition !== 'league' && input.knockout) return 'Mata-mata'
  if (margin >= PRESS_ROUT_MARGIN) return 'Goleada'
  if (input.competition !== 'league') return null
  const size = input.divisionSize ?? 0
  const top = (p?: number) => p !== undefined && p <= DIRECT_CLASH_SPOTS
  const bottom = (p?: number) => p !== undefined && size > 0 && p > size - DIRECT_CLASH_SPOTS
  if (top(input.position) && top(input.opponentPosition)) return 'Confronto direto pelo topo'
  if (bottom(input.position) && bottom(input.opponentPosition)) return 'Confronto direto contra o rebaixamento'
  if (input.roundsLeft !== undefined && input.roundsLeft < FINAL_STRETCH_ROUNDS) return 'Reta final do campeonato'
  return null
}

/** Multiplica os efeitos: final pesa mais. */
function scaled(answers: PressAnswer[], weight: number): PressAnswer[] {
  if (weight === 1) return answers
  const s = (v?: number) => (v === undefined ? undefined : Math.round(v * weight))
  return answers.map((a) => ({
    ...a,
    effect: { morale: s(a.effect.morale), playerMorale: s(a.effect.playerMorale), board: s(a.effect.board), club: s(a.effect.club) },
  }))
}

/** Pergunta sobre o resultado. */
function resultQuestion(input: PressInput, result: number, reason: string): Omit<PressQuestion, 'reporter'> {
  const opp = input.opponentName
  const final = isFinal(input.label)
  const rout = Math.abs(input.goalsFor - input.goalsAgainst) >= PRESS_ROUT_MARGIN
  if (result > 0) {
    const text = final
      ? `Campeão em cima do ${opp}! O que esse título significa para você?`
      : rout
        ? `Goleada sobre o ${opp}. Foi a melhor atuação do time na temporada?`
        : input.knockout && input.competition !== 'league'
          ? `Classificação garantida contra o ${opp}. Qual foi a chave do jogo?`
          : `Vitória importante sobre o ${opp}. Qual foi o segredo?`
    return {
      text,
      answers: [
        { text: 'O mérito é todo dos jogadores. Eles deram a vida em campo.', effect: { morale: 4, club: 1 }, reaction: 'O vestiário adorou ouvir o elogio do técnico.' },
        { text: 'Essa vitória é da torcida, que empurrou o time do início ao fim.', effect: { morale: 1, club: 4 }, reaction: 'A torcida comemorou a dedicatória nas redes sociais.' },
        { text: 'O plano de jogo funcionou exatamente como treinamos. É o trabalho aparecendo.', effect: { board: 3, morale: -1 }, reaction: 'A diretoria gostou; alguns jogadores acharam que o técnico puxou o mérito para si.' },
      ],
    }
  }
  if (result === 0) {
    return {
      text: `Empate com o ${opp}${reason.startsWith('Confronto') ? ' num confronto direto' : ''}. Foi um bom resultado?`,
      answers: [
        { text: 'Foi um ponto importante, contra um adversário forte. Vamos valorizar.', effect: { morale: 2, board: 1 }, reaction: 'Resposta equilibrada: ninguém se incomodou.' },
        { text: 'Faltou capricho. O elenco sabe que pode render mais do que isso.', effect: { morale: -3, board: 2, club: 1 }, reaction: 'A diretoria aprovou a cobrança; no vestiário, o clima ficou mais pesado.' },
        { text: 'A arbitragem tirou a vitória da gente hoje.', effect: { club: 2, board: -2 }, reaction: 'A torcida comprou a briga; a diretoria não gostou da polêmica.' },
      ],
    }
  }
  const eliminated = input.knockout && input.competition !== 'league'
  const text = final
    ? `O título escapou para o ${opp}. Como fica o elenco depois dessa final?`
    : eliminated
      ? `Eliminação diante do ${opp}. O que faltou?`
      : rout
        ? `Derrota pesada para o ${opp}. Como explicar esse placar?`
        : `Derrota para o ${opp}. O que deu errado?`
  return {
    text,
    answers: [
      { text: 'A responsabilidade é minha. Os jogadores fizeram o que pedi.', effect: { morale: 4, board: -1, club: 1 }, reaction: 'O elenco ficou do lado do técnico; a diretoria anotou o mea-culpa.' },
      { text: 'Alguns jogadores não renderam o esperado, e isso vai ser cobrado.', effect: { morale: -5, board: 2, club: 2 }, reaction: 'Diretoria e torcida aprovaram a cobrança; o vestiário não gostou de ser exposto.' },
      { text: 'Fomos prejudicados pela arbitragem. Está todo mundo vendo.', effect: { club: 3, board: -3 }, reaction: 'A torcida engrossou o coro; a diretoria ficou constrangida com a polêmica.' },
    ],
  }
}

/** Pergunta sobre um jogador: o destaque (artilheiro do jogo) ou o expulso. */
function playerQuestion(input: PressInput, result: number): Omit<PressQuestion, 'reporter'> | null {
  const red = input.sentOff[0]
  if (red) {
    return {
      text: `${red.name} foi expulso e deixou o time com um a menos. Ele prejudicou a equipe?`,
      playerId: red.id,
      answers: [
        { text: 'Acontece no futebol. Ele tem todo o meu apoio.', effect: { playerMorale: 8, board: -1 }, reaction: `${red.name} agradeceu o apoio; a diretoria esperava mais firmeza.` },
        { text: 'Foi uma atitude infantil e ele sabe disso. Vai ser multado.', effect: { playerMorale: -12, board: 2, club: 1 }, reaction: `A diretoria aprovou a punição; ${red.name} ficou abalado.` },
        { text: 'Isso a gente resolve internamente, não aqui.', effect: { playerMorale: 2, board: 1 }, reaction: 'Resposta protocolar: o assunto morreu ali.' },
      ],
    }
  }
  const star = [...input.scorers].sort((a, b) => b.goals - a.goals)[0]
  if (!star || (star.goals < 2 && !(result > 0 && input.goalsFor === 1))) return null
  const did = star.goals >= 2 ? `marcou ${star.goals} gols` : 'marcou o gol da vitória'
  return {
    text: `${star.name} ${did}. Ele é o grande nome do seu time?`,
    playerId: star.id,
    answers: [
      { text: `${star.name} é craque e decide jogos. Merece todos os elogios.`, effect: { playerMorale: 10, morale: -1 }, reaction: `${star.name} adorou; alguns companheiros acharam o elogio exagerado.` },
      { text: 'Aqui ninguém é maior que o grupo. O gol é do coletivo.', effect: { morale: 3, playerMorale: -2 }, reaction: 'O grupo gostou do discurso; o artilheiro esperava um elogio.' },
      { text: 'Ele fez o mínimo. Ainda pode render muito mais.', effect: { playerMorale: -6, board: 1 }, reaction: `${star.name} não gostou da cobrança pública.` },
    ],
  }
}

/** Pergunta sobre o que vem pela frente: cargo ameaçado, próxima fase, briga na tabela ou o rival. */
function nextQuestion(input: PressInput, result: number, reason: string): Omit<PressQuestion, 'reporter'> {
  const pressured = !input.national && Math.min(input.confidence.board, input.confidence.club) <= PRESSURE_CONFIDENCE
  if (pressured) {
    return {
      text: 'Seu cargo está ameaçado? Há rumores de que a diretoria já procura outro técnico.',
      answers: [
        { text: 'Confio no meu trabalho e no apoio da diretoria. Os resultados vão aparecer.', effect: { board: 2, morale: 1 }, reaction: 'A diretoria gostou da serenidade.' },
        { text: 'Preciso de tempo e de reforços. Sem isso, ninguém faz milagre.', effect: { board: -3, club: 2 }, reaction: 'A torcida concordou; a diretoria se sentiu cobrada em público.' },
        { text: 'Se o time não reagir, eu mesmo saio. Não sou apegado ao cargo.', effect: { club: 3, morale: -2, board: 1 }, reaction: 'A torcida respeitou a postura; o elenco ficou inseguro.' },
      ],
    }
  }
  if (input.competition !== 'league' && input.knockout && result > 0 && !isFinal(input.label)) {
    return {
      text: 'Depois dessa classificação, o time é favorito ao título?',
      answers: [
        { text: 'Um jogo de cada vez. Pensar no título agora seria um erro.', effect: { board: 1, morale: 1 }, reaction: 'Discurso cauteloso, bem recebido pela diretoria.' },
        { text: 'Viemos para ser campeões. Ninguém vai nos parar.', effect: { club: 4, morale: 2, board: -2 }, reaction: 'A torcida foi à loucura; a diretoria preferia menos promessas.' },
        { text: 'Os outros têm mais elenco. Chegar até aqui já é muito.', effect: { board: 2, morale: -2, club: -1 }, reaction: 'A diretoria achou realista; torcida e elenco esperavam mais ambição.' },
      ],
    }
  }
  if (reason === 'Confronto direto pelo topo' || (reason === 'Reta final do campeonato' && (input.position ?? 99) <= DIRECT_CLASH_SPOTS)) {
    return {
      text: 'O time está na briga pelo título?',
      answers: [
        { text: 'Estamos brigando, mas com os pés no chão.', effect: { board: 1, morale: 1 }, reaction: 'Resposta equilibrada.' },
        { text: 'O título é nosso. Pode escrever.', effect: { club: 4, morale: 2, board: -2 }, reaction: 'A torcida adorou a confiança; a diretoria temeu a cobrança.' },
        { text: 'Nosso objetivo é a vaga continental. O título é lucro.', effect: { board: 2, club: -1 }, reaction: 'A diretoria gostou da meta realista; a torcida queria mais.' },
      ],
    }
  }
  if (reason === 'Confronto direto contra o rebaixamento' || (reason === 'Reta final do campeonato' && input.divisionSize && (input.position ?? 0) > input.divisionSize - DIRECT_CLASH_SPOTS)) {
    return {
      text: 'Dá para escapar do rebaixamento?',
      answers: [
        { text: 'Vamos lutar até o último minuto. Esse grupo não desiste.', effect: { morale: 3, club: 1 }, reaction: 'O vestiário abraçou a mensagem.' },
        { text: 'Quem não estiver comprometido vai ficar de fora.', effect: { morale: -3, board: 2, club: 1 }, reaction: 'Diretoria aprovou a dureza; alguns jogadores sentiram o recado.' },
        { text: 'Precisamos que a torcida lote o estádio. Sozinhos não dá.', effect: { club: 3, board: -1 }, reaction: 'A torcida atendeu ao chamado; a diretoria achou o discurso fraco.' },
      ],
    }
  }
  return {
    text: `Algum recado para o ${input.opponentName}?`,
    answers: [
      { text: 'Só respeito. Grande adversário, grande jogo.', effect: { board: 1 }, reaction: 'Elegante: ninguém tem do que reclamar.' },
      { text: result >= 0 ? 'Que eles se acostumem: o futebol mudou de dono.' : 'Na próxima, a história vai ser outra. Podem esperar.', effect: { club: 4, morale: 1, board: -2 }, reaction: 'A provocação viralizou entre os torcedores; a diretoria pediu calma.' },
      { text: 'Sem comentários. Estou focado no meu time.', effect: { morale: 1 }, reaction: 'Resposta curta, sem repercussão.' },
    ],
  }
}

/** Monta a coletiva do jogo (ou null quando o jogo não pede coletiva). */
export function buildPressConference(input: PressInput): PressConference | null {
  const reason = pressReason(input)
  if (!reason) return null
  const result = pressResult(input)
  const rng = createRng(hashString(`${input.season}:${input.round}:${input.label}:${input.teamId}:${input.opponentId}`))
  const weight = isFinal(input.label) ? 1.5 : 1
  const reporters = [...REPORTERS].sort(() => rng.next() - 0.5)
  const questions = [resultQuestion(input, result, reason), playerQuestion(input, result), nextQuestion(input, result, reason)]
    .filter((q): q is Omit<PressQuestion, 'reporter'> => !!q)
    .map((q, i) => ({ ...q, reporter: reporters[i % reporters.length]!, answers: scaled(q.answers, weight) }))
  const pens = input.penalties ? ` (pên. ${input.penalties.for} x ${input.penalties.against})` : ''
  return {
    id: `${input.season}-${input.round}-${input.label}-${input.opponentId}`,
    season: input.season,
    round: input.round,
    reason,
    label: input.label,
    teamId: input.teamId,
    opponentId: input.opponentId,
    opponentName: input.opponentName,
    scoreline: `${input.goalsFor} x ${input.goalsAgainst}${pens}`,
    national: input.national,
    questions,
  }
}

/** Soma dos efeitos das respostas dadas. */
export function pressTotals(conf: PressConference) {
  const total = { morale: 0, board: 0, club: 0, players: new Map<string, number>() }
  for (const q of conf.questions) {
    const a = q.chosen !== undefined ? q.answers[q.chosen] : undefined
    if (!a) continue
    total.morale += a.effect.morale ?? 0
    total.board += a.effect.board ?? 0
    total.club += a.effect.club ?? 0
    if (q.playerId && a.effect.playerMorale) total.players.set(q.playerId, (total.players.get(q.playerId) ?? 0) + a.effect.playerMorale)
  }
  return total
}

/** Confiança perdida ao faltar à coletiva de um jogo importante. */
export const SKIP_PENALTY = { board: -1, club: -2 }
