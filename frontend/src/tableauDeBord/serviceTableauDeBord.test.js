import { afterEach, describe, expect, it, vi } from 'vitest'
import { lireActions, lireGraphiqueChiffreAffaires, lireIndicateurs, lireQualiopi } from './serviceTableauDeBord'

// SCRUM-281 : appel de GET /tableau-de-bord/indicateurs?periode=… (relais local /api, avec le cookie de connexion)
afterEach(() => vi.unstubAllGlobals())

describe('lireIndicateurs', () => {
  it('appelle la route de la période, avec la connexion, et renvoie la réponse', async () => {
    const corps = { periode: 'trois', remplissage: { valeur: 75 } }
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => corps }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await lireIndicateurs('trois')).toEqual(corps)
    expect(fetchMock).toHaveBeenCalledWith('/api/tableau-de-bord/indicateurs?periode=trois', { credentials: 'include' })
  })

  it('réponse en erreur : lève une erreur (la page affiche un message simple)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })))
    await expect(lireIndicateurs('mois')).rejects.toThrow('HTTP 500')
  })
})

describe('lireActions (SCRUM-282)', () => {
  it('appelle la route des actions, avec la connexion ; erreur levée si le serveur refuse', async () => {
    const corps = { total: 0, categories: [] }
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => corps }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await lireActions()).toEqual(corps)
    expect(fetchMock).toHaveBeenCalledWith('/api/tableau-de-bord/actions', { credentials: 'include' })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 401, json: async () => ({}) })))
    await expect(lireActions()).rejects.toThrow('HTTP 401')
  })
})

describe('lireQualiopi (SCRUM-283)', () => {
  it('appelle la route de la conformité, avec la connexion ; erreur levée si le serveur refuse', async () => {
    const corps = { valides: 0, total: 32 }
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => corps }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await lireQualiopi()).toEqual(corps)
    expect(fetchMock).toHaveBeenCalledWith('/api/tableau-de-bord/qualiopi', { credentials: 'include' })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })))
    await expect(lireQualiopi()).rejects.toThrow('HTTP 500')
  })
})

describe('lireGraphiqueChiffreAffaires (SCRUM-300)', () => {
  it('appelle la route du graphique, avec la connexion, et rend [libellé, réalisé, prévu] ; erreur levée si refus', async () => {
    const corps = [{ mois: '2026-11', libelle: 'Nov.', realise: 1500, prevu: 0 }, { mois: '2026-12', libelle: 'Déc.', realise: 300, prevu: 700 }]
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => corps }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await lireGraphiqueChiffreAffaires()).toEqual([['Nov.', 1500, 0], ['Déc.', 300, 700]])
    expect(fetchMock).toHaveBeenCalledWith('/api/tableau-de-bord/graphique-chiffre-affaires', { credentials: 'include' })
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })))
    await expect(lireGraphiqueChiffreAffaires()).rejects.toThrow('HTTP 500')
    // réponse inutilisable (pas une liste, ou moins de deux mois) : erreur, la page affiche « Graphique indisponible »
    for (const reponse of [{}, [], [corps[0]]]) {
      vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => reponse })))
      await expect(lireGraphiqueChiffreAffaires()).rejects.toThrow('Graphique incomplet')
    }
  })
})
