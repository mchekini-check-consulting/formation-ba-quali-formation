import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// SCRUM-241 « Rétablir le modèle d'origine d'un questionnaire » (RG45, RG62) : GET /formulaires/…, /origine,
// POST /formulaires/<id>/reinitialiser et PUT /formulaires/<id>/ simulés ; le faux serveur garde l'état du questionnaire
const ORIGINE = { introduction: 'Merci', sections: [{ titre: '1. Avant', questions: [
  { texte: 'Les informations étaient claires', type: 'echelle_1_5', options: [], obligatoire: true }] }] }
const MODIFIE = { introduction: 'Merci', sections: [{ titre: '1. Avant', questions: [
  { texte: 'Version de l’organisme', type: 'echelle_1_5', options: [], obligatoire: true }] }] }
const SATISFACTION = { id: 12, code_origine: 'SATISFACTION_CHAUD', type: 'QUESTIONNAIRE', nom: 'Satisfaction à chaud',
  statut: 'PERSONNALISE', contenu: MODIFIE, date_maj: '2026-12-01T10:00:00Z', nom_fichier_importe: null, variables: [],
  nombre_questions: 1, parametres: null }
const ok = (json, status = 200) => ({ ok: status < 400, status, json: async () => json })
const MESSAGE = 'Vos modifications du questionnaire « Satisfaction à chaud » seront remplacées par la version fournie par l’application. Les questionnaires déjà dupliqués pour une formation ne changent pas.'

function simulerBackend(autres = []) {
  let satisfaction = SATISFACTION
  const fetchMock = vi.fn(async (url, options = {}) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/variables/')) return ok([])
    if (url.endsWith('/formulaires/?type=QUESTIONNAIRE')) return ok({ formulaires: [satisfaction, ...autres] })
    if (url.endsWith('/formulaires/12/origine')) return ok({ ...SATISFACTION, id: 'origine-SATISFACTION_CHAUD', statut: 'ORIGINE', contenu: ORIGINE })
    if (url.endsWith('/formulaires/12/reinitialiser')) {
      satisfaction = { ...satisfaction, statut: 'ORIGINE', contenu: ORIGINE }
      return ok(satisfaction)
    }
    if (url.endsWith('/formulaires/12/')) {
      if (options.method === 'PUT') satisfaction = { ...satisfaction, statut: 'PERSONNALISE', contenu: JSON.parse(options.body).contenu }
      return ok(satisfaction)
    }
    return ok([])
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function afficher(adresse, autres) {
  const fetchMock = simulerBackend(autres)
  const router = createMemoryRouter(routes, { initialEntries: [adresse] })
  render(<RouterProvider router={router} />)
  return { fetchMock, router }
}
const envois = (fetchMock) => fetchMock.mock.calls.filter(([, o]) => o?.method === 'POST' || o?.method === 'PUT')
const LIEN = 'Rétablir le modèle d’origine'
const confirmation = () => screen.findByRole('dialog', { name: 'Rétablir le modèle d’origine ?' })

describe('Rétablir le modèle d’origine d’un questionnaire (SCRUM-241)', () => {
  it('CA1 : carte « Personnalisé » › confirmer : message, plus d’étiquette ni de lien « Rétablir »', async () => {
    const { fetchMock } = afficher('/bibliotheque/questionnaires')
    const carte = await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    expect(within(carte).getByText('Personnalisé')).toBeTruthy()
    fireEvent.click(within(carte).getByRole('button', { name: LIEN }))
    const fenetre = await confirmation()
    expect(fenetre.querySelector('p').textContent).toBe(MESSAGE)
    expect(within(fenetre).getAllByRole('button').map((b) => b.textContent)).toEqual(['Annuler', LIEN])
    fireEvent.click(within(fenetre).getByRole('button', { name: LIEN }))
    expect(await screen.findByText('Modèle d’origine rétabli.')).toBeTruthy()
    await waitFor(() => expect(within(carte).queryByRole('button', { name: LIEN })).toBeNull())
    expect(carte.querySelector('.mod-statut-pastille')).toBeNull()
    expect(carte.textContent).toContain('Les informations étaient claires') // vignette : les questions d'origine
    expect(screen.queryByRole('dialog')).toBeNull()
    // CA3 (RG62) : seul le questionnaire de la Bibliothèque est rétabli, aucune copie de formation n'est touchée
    expect(envois(fetchMock).map(([adresse]) => adresse)).toEqual([expect.stringMatching(/\/formulaires\/12\/reinitialiser$/)])
  })

  it('CA2 : « Annuler » ferme la fenêtre sans rien modifier', async () => {
    const { fetchMock } = afficher('/bibliotheque/questionnaires')
    const carte = await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    fireEvent.click(within(carte).getByRole('button', { name: LIEN }))
    fireEvent.click(within(await confirmation()).getByRole('button', { name: 'Annuler' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(envois(fetchMock)).toHaveLength(0)
    expect(within(carte).getByText('Personnalisé')).toBeTruthy()
    expect(within(carte).getByRole('button', { name: LIEN })).toBeTruthy()
  })

  it('CA4 : pas de lien sur « Modèle d’origine », « Créé par vous », un quiz ou un import seul ; lien sur « Mon questionnaire »', async () => {
    const base = { contenu: ORIGINE, variables: [], date_maj: null, nom_fichier_importe: null, type: 'QUESTIONNAIRE' }
    afficher('/bibliotheque/questionnaires', [
      { ...base, id: 'origine-AVIS_FORMATEUR', code_origine: 'AVIS_FORMATEUR', nom: 'Avis du formateur', statut: 'ORIGINE' },
      { ...base, id: 20, code_origine: null, nom: 'Mon point d’étape', statut: 'CREE' },
      { ...base, id: 21, code_origine: null, nom: 'Mon import', statut: 'IMPORTE', nom_fichier_importe: 'import.docx' },
      { ...base, id: 22, code_origine: null, nom: 'Mon quiz', statut: 'CREE', type: 'QUIZ' },
      { ...base, id: 23, code_origine: 'AVIS_ENTREPRISE', nom: 'Avis de l’entreprise', statut: 'IMPORTE', nom_fichier_importe: 'avis.docx' },
    ])
    await screen.findByRole('article', { name: 'Avis du formateur' })
    for (const nom of ['Avis du formateur', 'Mon point d’étape', 'Mon import', 'Mon quiz']) {
      expect(within(screen.getByRole('article', { name: nom })).queryByRole('button', { name: LIEN }), nom).toBeNull()
    }
    expect(within(screen.getByRole('article', { name: 'Avis de l’entreprise' })).getByRole('button', { name: LIEN })).toBeTruthy()
  })

  it('CA5 : depuis « Voir le modèle d’origine » : on reste sur la page, sans modification en attente ; « ← Retour » quitte sans fenêtre', async () => {
    const { router } = afficher('/bibliotheque/questionnaires/12')
    await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    // Une modification non enregistrée est aussi remplacée par le rétablissement
    fireEvent.change(screen.getByRole('textbox', { name: 'Question 1' }), { target: { value: 'Brouillon' } })
    expect(screen.getByText('Modifications non enregistrées')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Voir le modèle d’origine' }))
    const fenetre = await screen.findByRole('dialog', { name: 'Modèle d’origine · Satisfaction à chaud' })
    fireEvent.click(within(fenetre).getByRole('button', { name: LIEN }))
    fireEvent.click(within(await confirmation()).getByRole('button', { name: LIEN }))
    expect(await screen.findByText('Modèle d’origine rétabli.')).toBeTruthy()
    expect(router.state.location.pathname).toBe('/bibliotheque/questionnaires/12')
    expect(screen.getByRole('textbox', { name: 'Question 1' }).value).toBe('Les informations étaient claires')
    expect(screen.queryByText('Modifications non enregistrées')).toBeNull()
    expect(document.querySelector('.frm-meta').textContent).not.toContain('Personnalisé')
    // La fenêtre ne propose plus que « Fermer »
    fireEvent.click(screen.getByRole('button', { name: 'Voir le modèle d’origine' }))
    const encore = await screen.findByRole('dialog', { name: 'Modèle d’origine · Satisfaction à chaud' })
    expect(within(encore).getAllByRole('button').map((b) => b.textContent)).toEqual(['Fermer'])
    fireEvent.click(within(encore).getByRole('button', { name: 'Fermer' }))
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/questionnaires'), { timeout: 5000 })
    expect(screen.queryByRole('dialog', { name: 'Quitter sans enregistrer ?' })).toBeNull()
  })

  it('rétablir, modifier puis « Quitter sans enregistrer » : on retrouve la version rétablie', async () => {
    const { fetchMock, router } = afficher('/bibliotheque/questionnaires/12')
    await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    fireEvent.click(screen.getByRole('button', { name: 'Voir le modèle d’origine' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Modèle d’origine · Satisfaction à chaud' }))
      .getByRole('button', { name: LIEN }))
    fireEvent.click(within(await confirmation()).getByRole('button', { name: LIEN }))
    expect(await screen.findByText('Modèle d’origine rétabli.')).toBeTruthy()
    fireEvent.change(screen.getByRole('textbox', { name: 'Question 1' }), { target: { value: 'Brouillon' } })
    fireEvent.click(screen.getByRole('button', { name: '← Retour' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Quitter sans enregistrer ?' }))
      .getByRole('button', { name: 'Quitter sans enregistrer' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/bibliotheque/questionnaires'))
    const carte = await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    expect(carte.textContent).toContain('Les informations étaient claires')
    expect(carte.textContent).not.toContain('Brouillon')
    expect(carte.querySelector('.mod-statut-pastille')).toBeNull()
    expect(envois(fetchMock).filter(([, o]) => o.method === 'PUT')).toHaveLength(0)
  })

  it('rétabli puis enregistré à nouveau : il redevient « Personnalisé »', async () => {
    afficher('/bibliotheque/questionnaires/12')
    await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    fireEvent.click(screen.getByRole('button', { name: 'Voir le modèle d’origine' }))
    fireEvent.click(within(await screen.findByRole('dialog', { name: 'Modèle d’origine · Satisfaction à chaud' }))
      .getByRole('button', { name: LIEN }))
    fireEvent.click(within(await confirmation()).getByRole('button', { name: LIEN }))
    expect(await screen.findByText('Modèle d’origine rétabli.')).toBeTruthy()
    fireEvent.change(screen.getByRole('textbox', { name: 'Question 1' }), { target: { value: 'Nouvelle version' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText('Questionnaire enregistré.')).toBeTruthy()
    await waitFor(() => expect(document.querySelector('.frm-meta').textContent).toContain('Personnalisé'))
  })

  it('erreur du serveur : message dans la fenêtre, rien ne change', async () => {
    afficher('/bibliotheque/questionnaires')
    const carte = await screen.findByRole('article', { name: 'Satisfaction à chaud' })
    // Refus seulement pour « Rétablir » (POST …/reinitialiser) : une autre requête de l'écran (notifications…) partie
    // entre-temps ne doit pas recevoir ce refus à sa place
    const normal = vi.mocked(fetch).getMockImplementation()
    vi.mocked(fetch).mockImplementation(async (url, options) => (url.endsWith('/formulaires/12/reinitialiser')
      ? ok({ code: 'FORMULAIRE_INTROUVABLE', detail: 'Questionnaire introuvable' }, 404) : normal(url, options)))
    fireEvent.click(within(carte).getByRole('button', { name: LIEN }))
    const fenetre = await confirmation()
    fireEvent.click(within(fenetre).getByRole('button', { name: LIEN }))
    expect((await within(fenetre).findByRole('alert')).textContent).toBe('Questionnaire introuvable')
    expect(within(carte).getByText('Personnalisé')).toBeTruthy()
  })
})
