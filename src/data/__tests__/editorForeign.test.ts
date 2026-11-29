import { createPinia, setActivePinia } from 'pinia'
import { describe, expect, it } from 'vitest'
import { baseLeagueFile, leagueTeams, setLeagueBase, setLeagueFormat } from '../league'
import { parseLeagueFile, saveCustomLeague } from '../leagueFile'
import { useGameStore } from '../../stores/game'

describe('editor de times: ligas estrangeiras', () => {
  it('a liga base no 2×20 abre no editor com La Liga, Premier League e Bundesliga, e volta válida', () => {
    const file = baseLeagueFile('brasileirao', '2x20')
    const count = (d: string) => file.teams.filter((t) => t.division === d).length
    expect(count('ESP')).toBe(20)
    expect(count('ENG')).toBe(20)
    expect(count('GER')).toBe(18)
    const { league, errors } = parseLeagueFile(JSON.stringify(file))
    expect(errors).toEqual([])
    expect(league!.teams.find((t) => t.id === 'en-arsenal')?.crest).toBe('escudos/en-arsenal.png')
  })

  it('liga estrangeira precisa do número certo de clubes, ou nenhum; e só no 2×20', () => {
    const file = baseLeagueFile('brasileirao', '2x20')
    // Um clube a menos na Bundesliga: inválido.
    const missingOne = { ...file, teams: file.teams.filter((t) => t.id !== 'de-bayern') }
    expect(parseLeagueFile(JSON.stringify(missingOne)).errors.some((e) => e.includes('Bundesliga precisa ter exatamente 18'))).toBe(true)
    // Sem a Premier League inteira: válido (a liga fica de fora).
    const withoutEngland = { ...file, teams: file.teams.filter((t) => t.division !== 'ENG') }
    expect(parseLeagueFile(JSON.stringify(withoutEngland)).errors).toEqual([])
    // Ligas estrangeiras no 4×8: inválido.
    const in4x8 = { ...baseLeagueFile('brasileirao', '4x8') }
    in4x8.teams = [...in4x8.teams, ...file.teams.filter((t) => t.division === 'ESP')]
    expect(parseLeagueFile(JSON.stringify(in4x8)).errors.some((e) => e.includes('La Liga só existe no formato'))).toBe(true)
  })

  it('um clube da La Liga editado e salvo vale nas próximas carreiras', () => {
    setLeagueBase('brasileirao')
    setLeagueFormat('2x20')
    const file = baseLeagueFile('brasileirao', '2x20')
    const madrid = file.teams.find((t) => t.id === 'es-real-madrid')!
    madrid.name = 'Real Madrid Editado'
    madrid.stadiumName = 'Estádio Novo'
    madrid.players![0]!.name = 'Goleiro Editado'
    const { league } = parseLeagueFile(JSON.stringify(file))
    saveCustomLeague(league!)

    const teams = leagueTeams()
    const edited = teams.find((t) => t.id === 'es-real-madrid')!
    expect(edited.name).toBe('Real Madrid Editado')
    expect(edited.division).toBe('ESP')

    setActivePinia(createPinia())
    const game = useGameStore()
    game.startCareer('es-real-madrid', 'Técnico')
    expect(game.managedTeam?.name).toBe('Real Madrid Editado')
    expect(game.stadium?.name).toBe('Estádio Novo')
    expect(game.managedTeam?.players.some((p) => p.name === 'Goleiro Editado')).toBe(true)
    // A liga estrangeira continua sendo disputada (e a Liga dos Campeões existe).
    expect(game.divisionStandings('ESP')).toHaveLength(20)
    expect(game.champions).not.toBeNull()
  })
})
