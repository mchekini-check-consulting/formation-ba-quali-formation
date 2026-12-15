import { afterEach, describe, expect, it, vi } from 'vitest'
import { lireActions, lireIndicateurs } from './serviceTableauDeBord'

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
