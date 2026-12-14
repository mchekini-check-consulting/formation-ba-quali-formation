import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// SCRUM-207 « Visualiser un document d'un envoi programmé » : backend simulé (un document d'un autre centre est refusé
// par le backend : CA4, vérifié par test_envois.py)
const EXCEL = {
  id: 5, formation_intitule: 'Excel avancé', date_debut: '2026-12-03', date_fin: '2026-12-05', modalite: 'PRESENTIEL',
  lieu: 'Lyon', nombre_places: 8, formateurs: [{ id: 1, prenom: 'Nadia', nom: 'Haddad' }], entreprises: [],
  nombre_apprenants: 1, nombre_formateurs: 1, nombre_entreprises: 0, nombre_jours: 3,
}
const ENVOI = {
  id: 7, date: '2026-12-02', heure: '09:00', mode: 'AUTOMATIQUE',
  elements: [{ type: 'DOCUMENT', reference: 'CONVOCATION', nom: 'Convocation' },
    { type: 'QUESTIONNAIRE', reference: 'origine-SAT', nom: 'Satisfaction à chaud' },
    { type: 'DOCUMENT', reference: 'PROGRAMME', nom: 'Programme de la formation' }],
  destinataires: [{ categorie: 'APPRENANT', id: 11, nom: 'Sophie Leroy', email: 's@b.fr' }],
}
const CONVOCATION = {
  type: 'DOCUMENT', nom: 'Convocation', importe: false, contenu: '<p>Bonjour {{apprenant_nom}}, vous êtes convoqué.</p>',
  variables: [{ code: 'apprenant_nom', libelle: 'Nom de l’apprenant' }],
}
const SATISFACTION = {
  type: 'QUESTIONNAIRE', nom: 'Satisfaction à chaud', importe: false, variables: [],
  contenu: { introduction: 'Votre avis compte.', sections: [{ titre: 'La formation', questions: [
    { texte: 'Êtes-vous satisfait ?', type: 'OUI_NON', options: [], obligatoire: true }] }] },
}
const PROGRAMME = { type: 'DOCUMENT', nom: 'Programme de la formation', importe: true, contenu: '<p>Mon programme</p>', variables: [] }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json, blob: async () => new Blob(['docx']) })

beforeEach(() => {
  URL.createObjectURL = vi.fn(() => 'blob:fichier')
  URL.revokeObjectURL = vi.fn()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function ouvrirOnglet() {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/sessions/5/')) return ok(EXCEL)
    if (url.endsWith('/sessions/5/envois/')) return ok({ envois: [ENVOI] })
    if (url.endsWith('/envois/7/elements/1/')) return ok(CONVOCATION)
    if (url.endsWith('/envois/7/elements/2/')) return ok(SATISFACTION)
    if (url.endsWith('/envois/7/elements/3/')) return ok(PROGRAMME)
    if (url.endsWith('/envois/7/elements/3/export.docx')) return ok(null)
    return ok([])
  }))
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ['/sessions/5'] })} />)
  fireEvent.click(await screen.findByRole('tab', { name: 'Documents' }))
  await screen.findByRole('heading', { name: 'Envois programmés · 1 envoi' })
}
const fenetre = (nom) => screen.findByRole('dialog', { name: nom })
const appelsElements = () => fetch.mock.calls.map(([u]) => u).filter((u) => u.includes('/elements/'))

describe('Visualiser un document d’un envoi programmé (SCRUM-207)', () => {
  it('CA1 : clic sur le nom d’un document -> il s’ouvre en lecture seule, sans personnalisation', async () => {
    await ouvrirOnglet()
    fireEvent.click(screen.getByRole('button', { name: 'Convocation' }))
    const f = await fenetre('Convocation')
    expect(await within(f).findByText('Nom de l’apprenant')).toBeTruthy() // variable affichée en étiquette
    expect(within(f).getByText(/vous êtes convoqué/)).toBeTruthy()
    // Lecture seule : aucun champ ni bouton autre que la croix
    expect(within(f).queryAllByRole('textbox')).toHaveLength(0)
    expect(within(f).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Fermer'])
    expect(appelsElements()).toEqual([expect.stringMatching(/\/sessions\/5\/envois\/7\/elements\/1\/$/)])
  })

  it('CA2 : envoi avec plusieurs documents, clic sur le second -> c’est le second qui s’ouvre (questionnaire en lecture)', async () => {
    await ouvrirOnglet()
    expect(document.querySelector('.te-noms').textContent).toBe('Convocation + Satisfaction à chaud + Programme de la formation')
    fireEvent.click(screen.getByRole('button', { name: 'Satisfaction à chaud' }))
    const f = await fenetre('Satisfaction à chaud')
    expect(await within(f).findByText(/Êtes-vous satisfait/)).toBeTruthy()
    expect(within(f).queryByText(/vous êtes convoqué/)).toBeNull()
    expect(appelsElements()).toEqual([expect.stringMatching(/\/elements\/2\/$/)])
  })

  it('CA3 : clic sur la croix -> fenêtre fermée, frise inchangée', async () => {
    await ouvrirOnglet()
    const frise = document.querySelector('.te-tableau').textContent
    fireEvent.click(screen.getByRole('button', { name: 'Convocation' }))
    const f = await fenetre('Convocation')
    fireEvent.click(within(f).getByRole('button', { name: 'Fermer' }))
    expect(screen.queryByRole('dialog', { name: 'Convocation' })).toBeNull()
    expect(document.querySelector('.te-tableau').textContent).toBe(frise)
    expect(screen.getByRole('heading', { name: 'Envois programmés · 1 envoi' })).toBeTruthy()
  })

  it('Échap ferme la fenêtre de lecture, comme la croix ; frise inchangée', async () => {
    await ouvrirOnglet()
    const frise = document.querySelector('.te-tableau').textContent
    fireEvent.click(screen.getByRole('button', { name: 'Convocation' }))
    await within(await fenetre('Convocation')).findByText(/vous êtes convoqué/)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Convocation' })).toBeNull()
    expect(document.querySelector('.te-tableau').textContent).toBe(frise)
  })

  it('document importé depuis Word -> téléchargé en Word au lieu d’être affiché', async () => {
    await ouvrirOnglet()
    fireEvent.click(screen.getByRole('button', { name: 'Programme de la formation' }))
    await waitFor(() => expect(appelsElements()).toContainEqual(expect.stringMatching(/\/elements\/3\/export\.docx$/)))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Programme de la formation' })).toBeNull())
    expect(URL.createObjectURL).toHaveBeenCalled()
    expect(screen.queryByText('Mon programme')).toBeNull()
  })

  it('CA4 : document inaccessible (autre centre) -> message d’erreur, rien n’est affiché', async () => {
    await ouvrirOnglet()
    fetch.mockImplementationOnce(async () => ok({ code: 'SESSION_INTROUVABLE', detail: 'Session introuvable' }, 404))
    fireEvent.click(screen.getByRole('button', { name: 'Convocation' }))
    const f = await fenetre('Convocation')
    expect(await within(f).findByText(/Session introuvable/)).toBeTruthy()
    expect(within(f).queryByText(/vous êtes convoqué/)).toBeNull()
  })
})
