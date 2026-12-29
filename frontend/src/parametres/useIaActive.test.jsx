import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { lireIaActive, oublierIaActive, useIaActive } from './useIaActive'

// SCRUM-307 (RG9) : « IA activée » lue une seule fois dans GET /organisme/parametres/ (identite.ia_active)
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const simuler = (reponse) => {
  const fetchMock = vi.fn(async () => reponse)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
function BoutonIa() {
  return useIaActive() ? <button type="button">✨ Proposer avec l’IA</button> : <p>sans IA</p>
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); oublierIaActive() })

describe('useIaActive (SCRUM-307)', () => {
  it('option activée : le bouton IA apparaît, une seule lecture pour toute la page', async () => {
    const fetchMock = simuler(ok({ identite: { ia_active: true } }))
    render(<><BoutonIa /><BoutonIa /></>)
    expect(screen.getAllByText('sans IA')).toHaveLength(2)
    expect(await screen.findAllByRole('button', { name: '✨ Proposer avec l’IA' })).toHaveLength(2)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/organisme\/parametres\/$/)
  })

  it('option désactivée, compte non gestionnaire (403) ou serveur injoignable : pas de bouton IA', async () => {
    for (const reponse of [ok({ identite: { ia_active: false } }), ok({ code: 'RESERVE_GESTIONNAIRE' }, 403)]) {
      simuler(reponse)
      expect(await lireIaActive()).toBe(false)
      oublierIaActive()
    }
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('réseau') }))
    render(<BoutonIa />)
    await Promise.resolve()
    expect(await lireIaActive()).toBe(false)
    expect(screen.getByText('sans IA')).toBeTruthy()
  })
})
